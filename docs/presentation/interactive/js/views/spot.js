/*
 * Spotlight: one or two large cards for what the current step touches, and a row of small live chips for
 * everything else (click a chip to pin its card). Cards read the shared world, so presentation and technical
 * mode show the same state: plain words by default, key names, field encodings and SQL with the technical layer.
 */
(function (g) {
  'use strict';
  const PW = g.PW;
  const h = PW.h;
  const C = PW.C;
  const T = PW.time;
  const R = PW.Redis;
  const Wd = PW.World;
  const money = PW.money;

  let els = {};
  let handlers = {};
  let prev = null;

  const ORDER = ['memory', 'cache', 'reload', 'lock', 'permits', 'tx', 'wallet', 'reservations'];
  const both = (plain, tech) => [h('span', { class: 'pl' }, plain), h('span', { class: 'tk' }, tech)];

  function mount(container, opts) {
    handlers = opts || {};
    container.innerHTML = '';
    els = {
      cards: h('div', { class: 'cards' }),
      chips: h('div', { class: 'chips', role: 'toolbar', 'aria-label': 'All parts of the system (click to pin)' }),
      outcome: h('div', { class: 'outcome-layer' }),
    };
    container.append(els.cards, els.outcome, els.chips);
    prev = null;
  }

  // ------------------------------------------------------------------------------------------ context helpers
  function subjectOf(w, step, ctx) {
    const steps = ctx.steps;
    const lastReq = step ? step.req : steps.length ? steps[steps.length - 1].req : null;
    const inst = step && /^[ABC]$/.test(step.actor) ? step.actor
      : [...steps].reverse().map((s) => s.actor).find((a) => /^[ABC]$/.test(a)) || 'A';
    const space = (lastReq && lastReq.spaceId) || ctx.space || null;
    const user = lastReq && (lastReq.user === 1 || lastReq.user === 2) ? lastReq.user : 1;
    return { inst, space, user, date: Wd.targetDate(w) };
  }

  /** The cards for a step, most important first. */
  function choose(step, ctx) {
    const out = [];
    const add = (k) => {
      if (!out.includes(k)) out.push(k);
    };
    if (!step) return ctx.chapter === '3b' ? ['cache', 'lock'] : ['memory', 'cache'];
    const f = step.focus || {};
    const pg = f.pg || [];
    const rk = f.redis || [];
    if (f.tx) {
      add('tx');
      if (pg.includes('wallets') || (f.constraints || []).includes('debit_where') || pg.includes('ledger')) add('wallet');
      else add('reservations');
    }
    if (rk.some((k) => k.startsWith('parking:lock:'))) add('lock');
    if (rk.some((k) => k.startsWith('parking:permits:'))) add('permits');
    if (rk.some((k) => k.endsWith(':reload'))) add('reload');
    if (rk.some((k) => /^parking:reservations:[^:]+$/.test(k))) add('cache');
    if ((f.mem || []).length && step.actor !== 'browser') add('memory');
    if (!f.tx && pg.includes('reservations')) add('reservations');
    if (!f.tx && pg.includes('wallets')) add('wallet');
    if (!out.length && (step.moves || []).some((m) => m.to === 'redis' && m.fail)) add('cache');
    if (!out.length) {
      if (step.ph === 'answer' || step.ph === 'write') return ctx.chapter === '3b' ? ['wallet', 'reservations'] : ['cache', 'memory'];
      if (step.ph === 'unlock' || step.ph === 'recheck' || step.ph === 'lock') return ['lock', 'cache'];
      if (step.ph === 'tx') return ['tx', 'wallet'];
      return ctx.chapter === '3b' ? ['cache', 'lock'] : ['memory', 'cache'];
    }
    // A context card next to a lone focus card: what the step depends on, or what comes next.
    if (out.length === 1) {
      const pair = { lock: 'cache', permits: 'lock', cache: ctx.chapter === '3b' ? 'lock' : 'memory', memory: 'cache', reservations: 'memory', wallet: 'reservations', reload: 'cache', tx: 'wallet' };
      if (pair[out[0]]) add(pair[out[0]]);
    }
    return out.slice(0, 2);
  }

  function card(key, title, sub, body, cls) {
    return h('section', { class: ['card', `card-${key}`, cls], 'data-card': key },
      h('header', null, h('h3', null, title), sub ? h('span', { class: 'sub' }, sub) : null), body);
  }

  function downCover(w) {
    return !w.redis.up ? h('div', { class: 'down-cover' }, h('span', null, 'Redis unreachable', h('small', null, 'Nothing in it can be read or changed'))) : null;
  }

  // ------------------------------------------------------------------------------------------ cards
  function memoryCard(w, step, sub) {
    const inst = w.inst[sub.inst];
    const memo = inst.memo && inst.memo.date === sub.date ? inst.memo : null;
    const fm = (step && step.focus && step.focus.mem) || [];
    const age = memo ? w.t - memo.at : null;
    const row = (key, label, tech, value, tone) => h('div', { class: ['row', fm.includes(key) && 'focus', tone] },
      h('span', { class: 'k' }, ...both(label, tech)), h('span', { class: 'v' }, value));
    const other = ['A', 'B', 'C'].filter((x) => x !== sub.inst).map((x) => {
      const i = w.inst[x];
      return `${x}: ${i.finalDays[sub.date] ? 'sold-out copy' : 'no sold-out copy'}`;
    }).join('   ');
    return card('memory', `Instance ${sub.inst} memory`, 'its own, not shared',
      h('div', { class: 'body' },
        row('knownSpaces', 'Spaces it knows', 'knownSpaces', '80'),
        row('finalDays', 'Sold-out copy', 'finalDays[date]', inst.finalDays[sub.date] ? 'yes, all 80' : 'none', inst.finalDays[sub.date] ? 'good' : ''),
        row('memo', 'Last PostgreSQL answer', 'databaseFallback memo (1 s)', memo ? (age < C.dbFallbackTtlMs ? `${T.dur(age)} old` : 'expired') : 'none', memo && age < C.dbFallbackTtlMs ? 'good' : ''),
        h('p', { class: 'foot' }, `Other instances: ${other}`)));
  }

  function cacheCard(w, step, sub, opts) {
    const name = R.hashName(sub.date);
    const k = w.redis.keys[name];
    const focusFields = ((step && step.focus && step.focus.fields) || []).filter((x) => x.startsWith('s:') || x.startsWith('v:'));
    let status = 'missing';
    let statusText = 'Empty';
    let line = 'No reservation cache for this date yet';
    let reload = '';
    if (k) {
      const f = k.fields;
      const complete = f.complete != null ? Number(f.complete) : null;
      const age = complete == null ? null : w.t - complete;
      const taken = Object.keys(f).filter((x) => x.startsWith('s:')).length;
      line = `${taken} of 80 spaces recorded for ${T.shortDate(sub.date)}`;
      if ('final' in f) {
        status = 'final';
        statusText = 'Sold out';
      } else if (complete != null && age < C.cacheRefreshMs) {
        status = 'fresh';
        statusText = 'Fresh';
      } else {
        status = 'stale';
        statusText = complete == null ? 'No reload stamp' : 'Stale';
      }
      reload = complete == null ? 'Never fully reloaded' : `Last full reload ${T.dur(age)} ago · trusted for 60 s`;
    }
    if (!w.redis.up) {
      status = 'down';
      statusText = 'Unreachable';
    }
    const show = [...focusFields];
    if (prev && prev.hash && k) for (const x of Object.keys(k.fields)) if ((x.startsWith('s:') || x.startsWith('v:')) && !(x in prev.hash) && !show.includes(x)) show.push(x);
    const fields = h('div', { class: 'fields' });
    for (const x of show.slice(0, 3)) {
      const v = k ? k.fields[x] : undefined;
      const isNew = opts.animate && prev && prev.hash && k && !(x in prev.hash) && x in k.fields;
      let plain;
      if (x.startsWith('s:')) {
        const hd = Wd.parseHolder(v);
        plain = v == null ? `Space ${x.slice(2)}: no entry (unknown)` : `Space ${x.slice(2)}: taken by …${hd.plateSuffix} (${Wd.nameOf(w, hd.userId)})`;
      } else {
        const r = Wd.parseReservation(v);
        const car = PW.Pg.vehicle(w, Number(x.slice(2)));
        plain = v == null ? `Car ${car ? car.plate : x.slice(2)}: no entry` : `Car ${car ? car.plate : x.slice(2)}: holds space ${r.spaceId}`;
      }
      fields.append(h('div', { class: ['field', v == null ? 'missing' : 'set', isNew && 'new', focusFields.includes(x) && 'focus'] },
        ...both(plain, `${x} = ${v == null ? '(nil)' : v}`)));
    }
    const ttl = k && k.expireAt ? `expires in ${T.dur(k.expireAt - w.t)}` : '';
    // At a glance: which of the 80 spaces the cache has an entry for (only when no single field is in focus).
    let map = null;
    if (!fields.children.length) {
      const fresh = new Set(prev && prev.hash ? Object.keys(k ? k.fields : {}).filter((x) => !(x in prev.hash)) : []);
      map = h('div', { class: 'minimap', 'aria-label': 'Spaces with an entry in the cache' },
        Array.from({ length: 80 }, (_, i) => {
          const f = `s:${i + 1}`;
          const on = !!(k && f in k.fields);
          return h('i', { class: [on && 'on', opts.animate && fresh.has(f) && 'new', sub.space === i + 1 && 'me'], title: `Space ${i + 1}: ${on ? 'taken' : 'no entry'}` });
        }));
    }
    return card('cache', 'Reservation cache', h('span', { class: ['pill', `p-${status}`] }, statusText),
      h('div', { class: 'body' },
        h('p', { class: 'big' }, line),
        h('p', { class: 'meta' }, ...both(reload, k ? `${name} · HASH · ${Object.keys(k.fields).length} fields · ${ttl}` : `${name} (no key)`)),
        fields.children.length ? fields : map,
        h('p', { class: 'foot' }, 'Shared by every instance. A missing entry means "unknown", never "free".'),
        downCover(w)), !w.redis.up && 'down');
  }

  function reloadCard(w, step, sub) {
    const name = R.reloadName(sub.date);
    const k = w.redis.keys[name];
    const left = k ? k.expireAt - w.t : null;
    return card('reload', 'Reload lock', k ? h('span', { class: 'lease-t' }, `lease ${T.dur(left)} left`) : h('span', { class: 'sub' }, 'free'),
      h('div', { class: 'body' },
        k ? h('div', { class: 'holder' }, h('i', { class: 'av' }, k.holder.inst), `Instance ${k.holder.inst} is reloading`) : h('div', { class: 'holder none' }, 'Nobody is reloading'),
        k ? h('div', { class: 'lease' }, h('i', { style: { width: `${Math.max(0, (left / C.reloadLeaseMs) * 100)}%` } })) : null,
        h('p', { class: 'meta' }, ...both('Only one instance reloads at a time. Others never wait for it.', `${name} · tryLock(0, 10 s)`)),
        downCover(w)), !w.redis.up && 'down');
  }

  function lockCard(w, step, sub) {
    const rk = (step && step.focus && step.focus.redis) || [];
    const name = rk.find((x) => x.startsWith('parking:lock:')) || (sub.space ? R.lockName(sub.date, sub.space) : null);
    const k = name ? w.redis.keys[name] : null;
    const space = name ? name.split(':').pop() : '–';
    const left = k && k.holderUntil != null ? k.holderUntil - w.t : null;
    const queue = k ? k.queue : [];
    return card('lock', `Lock for space ${space}`, left != null ? h('span', { class: 'lease-t' }, `lease ${T.dur(left)} left`) : h('span', { class: 'sub' }, 'free'),
      h('div', { class: 'body' },
        k && k.holder ? h('div', { class: 'holder' }, h('i', { class: 'av' }, k.holder.label[0]), `${k.holder.label} holds it`, h('small', null, `instance ${k.holder.inst}`))
          : h('div', { class: 'holder none' }, 'Nobody holds it'),
        left != null ? h('div', { class: 'lease' }, h('i', { style: { width: `${Math.max(0, (left / C.lockLeaseMs) * 100)}%` } })) : null,
        h('div', { class: 'queue' }, queue.length ? [h('span', { class: 'ql' }, 'Waiting in line'), ...queue.map((q, i) => h('span', { class: 'qtok' }, h('b', null, i + 1), `${q.label} · ${q.inst}`))]
          : h('span', { class: 'ql' }, 'Nobody waiting')),
        h('p', { class: 'meta' }, ...both('One request per space at a time, first come first served. If the holder crashes, the lease frees the lock, never the space.',
          `${name || 'parking:lock:{date}:{space}'} · fair lock HASH · redisson_lock_queue LIST · redisson_lock_timeout ZSET · one channel per waiter`)),
        downCover(w)), !w.redis.up && 'down');
  }

  function permitsCard(w, step, sub) {
    const n = C.permits[w.profile];
    const name = R.semName(n);
    const k = w.redis.keys[name];
    const used = k ? Object.keys(k.permits).length : 0;
    const slots = h('div', { class: 'slots' }, Array.from({ length: n }, (_, i) => h('i', { class: ['slot', i < used && 'used'] })));
    return card('permits', 'Database permits', h('span', { class: 'sub strong' }, k ? `${k.available} of ${k.size} free` : 'missing (re-created on next use)'),
      h('div', { class: 'body' }, slots,
        h('p', { class: 'meta' }, ...both(`At most ${n} reservation transactions run at once, across all instances.`,
          `${name} = ${k ? k.available : '(nil)'} · STRING, no TTL · {${name}}:timeout ZSET ${k ? Object.entries(k.permits).map(([id, until]) => `${id}→+${T.dur(until - w.t)}`).join(' ') || '(empty)' : ''}`)),
        downCover(w)), !w.redis.up && 'down');
  }

  const STMT = {
    'SELECT vehicles': (tx) => `The car is ${tx.label}'s`,
    'UPDATE wallets': () => `Pay ${money(C.priceCents)}`,
    'INSERT wallet_transactions': () => 'Write the ledger entry',
    'SELECT reservations': () => 'Does this car already hold a space?',
  };
  function txCard(w, step, sub, ctx) {
    const id = step && step.focus && step.focus.tx;
    const tx = id != null ? w.pg.txs.find((t) => t.id === id) : [...w.pg.txs].reverse().find((t) => t.id > (ctx.sinceTx || 0));
    if (!tx) {
      return card('tx', 'Transaction', h('span', { class: 'sub' }, 'none yet'),
        h('div', { class: 'body' }, h('p', { class: 'big quiet' }, 'No database transaction has started'),
          h('p', { class: 'meta' }, 'It starts only after the lock and a permit are held.')));
    }
    const stmtSteps = ctx.steps.filter((s) => s.focus && s.focus.tx === tx.id && (s.sql || []).length && !['BEGIN', 'COMMIT', 'ROLLBACK'].includes(s.sql[0]));
    const state = tx.state === 'committed' ? 'COMMIT' : tx.state === 'rolled back' ? 'ROLLBACK' : 'open';
    const ended = step && step.focus && step.focus.tx === tx.id && (step.outcome === 'commit' || step.outcome === 'rollback');
    const rows = h('ol', { class: 'stmts' }, tx.stmts.map((s, i) => {
      const st = stmtSteps[i];
      const back = st && st.moves && st.moves[0] ? st.moves[0].back : '';
      const bad = back === '0 rows' || back === 'none';
      const plain = s.text.startsWith('INSERT reservations') ? `Claim space ${s.text.split(' ').pop()}` : (STMT[s.text] ? STMT[s.text](tx) : s.text);
      return h('li', { class: [bad && 'bad', st === step && 'now'] }, h('span', { class: 'ico' }, bad ? '✕' : '✓'),
        h('span', { class: 's' }, ...both(plain, st ? st.sql[0].replace(/\s+/g, ' ') : s.text)), h('span', { class: 'r' }, back || ''));
    }));
    const foot = tx.state === 'committed' ? 'Permanent: the space and the payment, together.'
      : tx.state === 'rolled back' ? 'Undone: nothing from this transaction stays.' : 'Invisible to everyone else until COMMIT.';
    return card('tx', `Transaction · ${tx.label}`, h('span', { class: ['stamp-pill', `t-${tx.state.replace(' ', '-')}`, ended && ctx.animate && 'stamp'] }, state),
      h('div', { class: 'body' }, rows, h('p', { class: 'foot' }, foot)), `tx-${tx.state.replace(' ', '-')}`);
  }

  function walletCard(w, step, sub, ctx) {
    const wl = w.pg.wallets.find((x) => x.user_id === sub.user);
    const name = Wd.nameOf(w, sub.user);
    const cons = (step && step.focus && step.focus.constraints) || [];
    const base = ctx.base ? ctx.base.pg.wallets.find((x) => x.user_id === sub.user) : null;
    const changed = base && base.balance_cents !== wl.balance_cents;
    const onScreen = sub.user === w.browser.user && w.browser.balanceCents != null ? w.browser.balanceCents : null;
    const isNew = ctx.animate && prev && prev.wallets && prev.wallets[sub.user] !== wl.balance_cents;
    return card('wallet', `${name}'s wallet`, h('span', { class: 'sub' }, ...both('in PostgreSQL', 'wallets.balance_cents')),
      h('div', { class: 'body' },
        h('p', { class: ['money', wl.tx != null && 'pending', isNew && 'new'] },
          changed ? h('s', null, money(base.balance_cents)) : null, changed ? h('span', { class: 'arrow' }, '→') : null, money(wl.balance_cents)),
        h('p', { class: 'meta' }, wl.tx != null ? 'Inside an open transaction: not committed yet.'
          : onScreen != null && onScreen !== wl.balance_cents ? `The page still shows ${money(onScreen)} until it refreshes.` : onScreen != null ? `The page shows ${money(onScreen)}.` : ''),
        h('div', { class: 'cons' },
          h('span', { class: ['con', cons.includes('debit_where') && 'lit'] }, ...both('pay only if the balance is at least $10', C.constraints.debit_where)),
          h('span', { class: 'con' }, ...both('never below $0', `ck_wallets_balance_non_negative ${C.constraints.ck_wallets_balance_non_negative}`)))));
  }

  function reservationsCard(w, step, sub, ctx) {
    const rows = w.pg.reservations.filter((r) => r.reservation_date === sub.date);
    const cons = (step && step.focus && step.focus.constraints) || [];
    const tx = [...w.pg.txs].reverse().find((t) => t.id > (ctx.sinceTx || 0));
    const gone = prev ? prev.resRows.filter((r) => !rows.some((x) => x.id === r.id)) : [];
    const recent = [...rows].sort((a, b) => b.id - a.id).slice(0, 3);
    const shown = [...recent, ...gone].sort((a, b) => a.id - b.id).slice(-4);
    const plate = (vid) => (PW.Pg.vehicle(w, vid) || { plate: '?' }).plate;
    const committed = rows.filter((r) => r.tx == null).length;
    const con = (key, plain) => h('span', { class: ['con', cons.includes(key) && 'lit', cons.includes(key) && tx && tx.conflict === key && 'hit'] }, ...both(plain, `${key} ${C.constraints[key]}`));
    return card('reservations', `Reservations for ${T.shortDate(sub.date)}`, h('span', { class: 'sub strong' }, `${committed} committed`),
      h('div', { class: 'body' },
        h('table', { class: 'rtbl' },
          h('thead', null, h('tr', null, h('th', null, 'space'), h('th', null, 'car'), h('th', null, 'who'), h('th', { class: 'tk-col' }, 'id'))),
          h('tbody', null, shown.map((r) => h('tr', { class: [r.tx != null && 'pending', gone.includes(r) && 'gone', ctx.animate && prev && !prev.resIds.has(r.id) && 'new'] },
            h('td', { class: 'num' }, r.space_id), h('td', null, plate(r.vehicle_id)), h('td', null, Wd.nameOf(w, r.user_id)), h('td', { class: 'tk-col' }, r.id))))),
        h('div', { class: 'cons' }, con('uk_reservations_space_date', 'one car per space per day'), con('uk_reservations_vehicle_date', 'one space per car per day'))));
  }

  const BUILD = { memory: memoryCard, cache: cacheCard, reload: reloadCard, lock: lockCard, permits: permitsCard, tx: txCard, wallet: walletCard, reservations: reservationsCard };

  // ------------------------------------------------------------------------------------------ chips
  const SHORT = {
    memory: (l) => l.replace('Memory', 'Mem'),
    reload: () => 'Reload',
    tx: () => 'Tx',
    wallet: (l) => l.replace("'s wallet", ''),
    reservations: () => 'Rows',
  };
  function chipValue(key, w, sub, ctx) {
    const inst = w.inst[sub.inst];
    switch (key) {
      case 'memory': return [`Memory ${sub.inst}`, inst.finalDays[sub.date] ? 'sold-out copy' : 'no sold-out copy'];
      case 'cache': {
        if (!w.redis.up) return ['Cache', 'unreachable'];
        const k = w.redis.keys[R.hashName(sub.date)];
        if (!k) return ['Cache', 'empty'];
        const c = k.fields.complete != null ? w.t - Number(k.fields.complete) : null;
        return ['Cache', 'final' in k.fields ? 'sold out' : c != null && c < C.cacheRefreshMs ? 'fresh' : 'stale'];
      }
      case 'reload': {
        const k = w.redis.keys[R.reloadName(sub.date)];
        return ['Reload lock', k ? `held by ${k.holder.inst}` : 'free'];
      }
      case 'lock': {
        const k = sub.space ? w.redis.keys[R.lockName(sub.date, sub.space)] : null;
        return [`Lock ${sub.space || ''}`.trim(), k && k.holder ? `${k.holder.label}${k.queue.length ? ` +${k.queue.length}` : ''}` : 'free'];
      }
      case 'permits': {
        const k = w.redis.keys[R.semName(C.permits[w.profile])];
        return ['Permits', k ? `${k.available}/${k.size} free` : 'missing'];
      }
      case 'tx': {
        const tx = [...w.pg.txs].reverse().find((t) => t.id > (ctx.sinceTx || 0));
        return ['Transaction', tx ? tx.state : 'none'];
      }
      case 'wallet': return [`${Wd.nameOf(w, sub.user)}'s wallet`, money(w.pg.wallets.find((x) => x.user_id === sub.user).balance_cents)];
      case 'reservations': return ['Reservations', String(w.pg.reservations.filter((r) => r.reservation_date === sub.date && r.tx == null).length)];
      default: return [key, ''];
    }
  }

  // ------------------------------------------------------------------------------------------ render
  /**
   * @param ctx { animate, chapter, steps, sinceTx, base, pinned: Set, tech, space }
   */
  function render(w, step, ctx) {
    R.purge(w);
    const sub = subjectOf(w, step, ctx);
    let keys = choose(step, ctx);
    const quiet = !step || !(step.focus && Object.keys(step.focus).some((k) => k !== 'replica' && k !== 'changed' && k !== 'wallet'));
    for (const p of ctx.pinned || []) if (!keys.includes(p)) keys.push(p);
    keys = keys.slice(0, 3);
    els.cards.innerHTML = '';
    els.cards.dataset.n = String(keys.length);
    els.cards.classList.toggle('quiet', quiet && !!step);
    for (const k of keys) els.cards.append(BUILD[k](w, step, sub, Object.assign({}, ctx, { animate: ctx.animate })));
    if (ctx.animate) for (const c of els.cards.children) c.classList.add('enter');
    // a card whose text does not fit gets tighter type (never cut text)
    for (const c of els.cards.children) {
      c.classList.remove('fit', 'fit2');
      if (c.scrollHeight > c.clientHeight + 2) c.classList.add('fit');
      if (c.scrollHeight > c.clientHeight + 2) c.classList.add('fit2');
    }

    els.chips.innerHTML = '';
    for (const k of ORDER) {
      if (k === 'reload' && !w.redis.keys[R.reloadName(sub.date)] && !keys.includes('reload')) continue;
      const [full, val] = chipValue(k, w, sub, ctx);
      // Technical mode adds chips, so labels get shorter there (the full label stays in the tooltip).
      const label = ctx.tech ? (SHORT[k] ? SHORT[k](full) : full) : full;
      const pinned = (ctx.pinned || new Set()).has(k);
      els.chips.append(h('button', { type: 'button', class: ['chip', keys.includes(k) && 'lit', pinned && 'pinned', k === 'cache' && !w.redis.up && 'bad'], 'aria-pressed': String(pinned), title: `${full}: ${val}. ${pinned ? 'Unpin' : 'Pin this card'}`, onclick: () => handlers.onPin && handlers.onPin(k) },
        h('span', { class: 'cl' }, label), h('span', { class: 'cv' }, val)));
    }
    if (ctx.tech) els.chips.append(h('button', { type: 'button', class: 'chip all', onclick: () => handlers.onAll && handlers.onAll() }, h('span', { class: 'cl' }, 'All state'), h('span', { class: 'cv' }, 'G')));

    const hash = w.redis.keys[R.hashName(sub.date)];
    prev = {
      hash: hash ? { ...hash.fields } : {},
      resIds: new Set(w.pg.reservations.map((r) => r.id)),
      resRows: w.pg.reservations.filter((r) => r.reservation_date === sub.date).map((r) => ({ ...r })),
      wallets: Object.fromEntries(w.pg.wallets.map((x) => [x.user_id, x.balance_cents])),
    };
  }

  function resetDiff() {
    prev = null;
  }

  PW.Spot = { mount, render, resetDiff, choose, outcomeLayer: () => els.outcome };
})(globalThis);
