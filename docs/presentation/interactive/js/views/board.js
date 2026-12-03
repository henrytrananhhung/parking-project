/*
 * State board: what each instance keeps in memory, what Redis holds (shared), what PostgreSQL holds (the truth).
 * Plain words by default; the technical layer (T) shows the real key names, field encodings and constraint names.
 */
(function (g) {
  'use strict';
  const PW = g.PW;
  const h = PW.h;
  const C = PW.C;
  const T = PW.time;
  const R = PW.Redis;
  const Wd = PW.World;

  let cols = {};
  let prev = null;

  function mount(container) {
    container.innerHTML = '';
    cols = {};
    const mk = (id, title, sub) => {
      const body = h('div', { class: 'col-b' });
      const col = h('section', { class: 'col', 'data-col': id }, h('div', { class: 'col-h' }, title, h('small', null, sub)), body);
      cols[id] = { col, body };
      return col;
    };
    container.append(mk('mem', 'Instance memory', 'per instance'), mk('redis', 'Redis', 'shared'), mk('pg', 'PostgreSQL', 'source of truth'));
    prev = null;
  }

  const both = (plain, tech) => [h('span', { class: 'pl' }, plain), h('span', { class: 'tk' }, tech)];

  // ------------------------------------------------------------------------------------------ memory
  function renderMemory(w, step, opts) {
    const body = cols.mem.body;
    body.innerHTML = '';
    const date = Wd.targetDate(w);
    const focusMem = (step && step.focus.mem) || [];
    const ids = ['A', 'B', 'C'];
    const used = opts.usedInstances || new Set(ids);
    const actor = step && step.actor;
    const ROWS = [
      ['knownSpaces', 'Space ids', 'knownSpaces', () => '80'],
      ['finalDays', 'Sold out', 'finalDays', (inst) => (inst.finalDays[date] ? 'yes' : '—')],
      ['memo', 'DB answer', 'memo (1 s)', (inst) => {
        const memo = inst.memo && inst.memo.date === date ? inst.memo : null;
        if (!memo) return '—';
        const age = w.t - memo.at;
        return age < C.dbFallbackTtlMs ? T.dur(age) : 'old';
      }],
    ];
    const head = h('tr', null, h('th'), ids.map((id) => h('th', { class: [actor === id && 'on', !used.has(id) && 'idle'] }, id)));
    const rows = ROWS.map(([key, plain, tech, fn]) => h('tr', null,
      h('td', { class: 'rl' }, ...both(plain, tech)),
      ids.map((id) => h('td', { class: [actor === id && 'on', !used.has(id) && 'idle', actor === id && opts.animate && focusMem.includes(key) && 'flash'] }, fn(w.inst[id])))));
    body.append(h('table', { class: 'memtbl' }, h('thead', null, head), h('tbody', null, rows)),
      h('p', { class: 'memnote' }, 'Each Cloud Run instance keeps its own copy. Nothing here is shared.'));
  }

  // ------------------------------------------------------------------------------------------ redis
  function fieldRow(w, f, v, cls) {
    let plain;
    if (f.startsWith('s:')) {
      const hd = Wd.parseHolder(v);
      plain = v == null ? `Space ${f.slice(2)}: no entry` : `Space ${f.slice(2)} → …${hd.plateSuffix} · ${Wd.nameOf(w, hd.userId)}`;
    } else if (f.startsWith('v:')) {
      const r = Wd.parseReservation(v);
      plain = v == null ? `Car ${f.slice(2)}: no entry` : `Car ${f.slice(2)} → space ${r.spaceId} · ${Wd.nameOf(w, r.userId)}`;
    } else plain = `${f}: ${v}`;
    return h('div', { class: ['field', cls, v == null && 'missing'] },
      h('span', { class: 'fk' }, h('span', { class: 'pl' }, plain), h('span', { class: 'tk' }, `${f} = ${v == null ? '(none)' : v}`)),
      h('span', { class: 'fv' }));
  }

  function renderRedis(w, step, opts) {
    const body = cols.redis.body;
    body.innerHTML = '';
    R.purge(w);
    const date = Wd.targetDate(w);
    const focusKeys = (step && step.focus.redis) || [];
    const keys = w.redis.keys;
    const hashName = R.hashName(date);
    const hash = keys[hashName];

    // Reservation cache (HASH).
    {
      const focus = focusKeys.includes(hashName);
      const item = h('div', { class: ['key', focus && 'focus'] });
      const ttl = hash && hash.expireAt ? `expires in ${T.dur(hash.expireAt - w.t)}` : '';
      item.append(h('div', { class: 'key-h' }, h('span', { class: 'nm' }, 'Reservation cache'), h('span', { class: 'type' }, 'HASH'), h('span', { class: 'ttl' }, ttl)),
        h('div', { class: 'raw' }, hashName));
      if (!hash) {
        item.append(h('div', { class: 'fields' }, h('div', { class: 'field missing' }, h('span', { class: 'fk' }, 'Key does not exist'), h('span'))));
      } else {
        const f = hash.fields;
        const complete = f.complete != null ? Number(f.complete) : null;
        const age = complete == null ? null : w.t - complete;
        const fresh = age != null && age < C.cacheRefreshMs;
        const taken = Object.keys(f).filter((k) => k.startsWith('s:')).length;
        const meta = h('div', { class: 'fields' },
          h('div', { class: ['field', focusFieldCls(step, 'complete', opts)] },
            h('span', { class: 'fk' }, ...both(complete == null ? 'Never fully reloaded' : `Last full reload ${T.dur(age)} ago`, `complete = ${f.complete ?? '(none)'}`)),
            h('span', { class: 'fv', style: { color: fresh ? 'var(--green)' : 'var(--amber-deep)' } }, complete == null ? '' : fresh ? 'fresh' : 'stale')),
          h('div', { class: ['field', focusFieldCls(step, 'final', opts)] },
            h('span', { class: 'fk' }, ...both(`${taken} spaces recorded for ${T.shortDate(date)}${'final' in f ? ' · sold out' : ''}`, `final = ${'final' in f ? f.final : '(none)'} · ${Object.keys(f).length} fields`)),
            h('span', { class: 'fv' })));
        item.append(meta);
        // Fields this step is about, plus fields written since the last render.
        const show = [];
        const stepFields = ((step && step.focus.fields) || []).filter((x) => x.startsWith('s:') || x.startsWith('v:'));
        for (const x of stepFields) show.push(x);
        if (prev && prev.hash) for (const x of Object.keys(f)) if ((x.startsWith('s:') || x.startsWith('v:')) && !(x in prev.hash) && !show.includes(x)) show.push(x);
        const list = h('div', { class: 'fields' });
        for (const x of show.slice(0, 4)) {
          const isNew = opts.animate && prev && prev.hash && !(x in prev.hash) && x in f;
          list.append(fieldRow(w, x, f[x], [stepFields.includes(x) && 'focus', isNew && 'new']));
        }
        const rest = Object.keys(f).filter((x) => x.startsWith('s:') || x.startsWith('v:')).length - show.filter((x) => x in f).length;
        if (rest > 0) list.append(h('div', { class: 'more' }, `+ ${rest} more space and car entries`));
        item.append(list);
      }
      body.append(item);
    }

    // Locks.
    for (const [name, k] of Object.entries(keys)) {
      if (k.type === 'fairlock') {
        const space = name.split(':').pop();
        const left = k.holderUntil != null ? k.holderUntil - w.t : null;
        const item = h('div', { class: ['key', focusKeys.includes(name) && 'focus'] },
          h('div', { class: 'key-h' }, h('span', { class: 'nm' }, `Lock · space ${space}`), h('span', { class: 'type' }, 'FAIR LOCK'),
            h('span', { class: 'ttl' }, left != null ? `lease ${T.dur(left)}` : 'free')),
          h('div', { class: 'raw' }, `${name}  ·  redisson_lock_queue:{${name}} (LIST)  ·  redisson_lock_timeout:{${name}} (ZSET)`),
          h('div', { class: 'queue' },
            k.holder ? h('span', { class: 'qchip holder' }, `${k.holder.label} · ${k.holder.inst} holds it`) : h('span', null, 'Nobody holds it'),
            k.queue.length ? h('span', null, 'waiting:') : null,
            k.queue.map((q, i) => h('span', { class: 'qchip' }, `${i + 1}. ${q.label} · ${q.inst}`))),
          left != null ? h('div', { class: 'lease' }, h('i', { style: { width: `${Math.max(0, (left / C.lockLeaseMs) * 100)}%` } })) : null);
        body.append(item);
      } else if (k.type === 'lock') {
        const left = k.expireAt - w.t;
        body.append(h('div', { class: ['key', focusKeys.includes(name) && 'focus'] },
          h('div', { class: 'key-h' }, h('span', { class: 'nm' }, 'Reload lock'), h('span', { class: 'type' }, 'LOCK'), h('span', { class: 'ttl' }, `lease ${T.dur(left)}`)),
          h('div', { class: 'raw' }, name),
          h('div', { class: 'queue' }, h('span', { class: 'qchip holder' }, `Instance ${k.holder.inst} is reloading`)),
          h('div', { class: 'lease' }, h('i', { style: { width: `${Math.max(0, (left / C.reloadLeaseMs) * 100)}%` } }))));
      }
    }

    // Permits (semaphore).
    const n = C.permits[w.profile];
    const semName = R.semName(n);
    const sem = keys[semName];
    const semItem = h('div', { class: ['key', focusKeys.includes(semName) && 'focus'] },
      h('div', { class: 'key-h' }, h('span', { class: 'nm' }, 'Database permits'), h('span', { class: 'type' }, 'SEMAPHORE'),
        h('span', { class: 'ttl none' }, sem ? `${sem.available} of ${sem.size} free` : 'missing')),
      h('div', { class: 'raw' }, sem ? `${semName} = ${sem.available} (STRING, no TTL)  ·  {${semName}}:timeout ${Object.entries(sem.permits).map(([id, until]) => `${id}→+${T.dur(until - w.t)}`).join(' ') || '(empty)'}` : `${semName} (lost with Redis data; re-created on next use)`));
    if (sem) {
      const used = Object.keys(sem.permits).length;
      semItem.append(h('div', { class: 'slots' }, Array.from({ length: sem.size }, (_, i) => h('i', { class: ['slot', i < used && 'used'], title: i < used ? 'In use (15 s lease)' : 'Free' }))));
    }
    body.append(semItem);

    body.classList.toggle('down', !w.redis.up);
    if (!w.redis.up) body.append(h('div', { class: 'redis-down' }, h('span', null, 'Redis unreachable', h('small', null, 'Its contents cannot be read or changed'))));
  }

  function focusFieldCls(step, f, opts) {
    return step && (step.focus.fields || []).includes(f) ? 'focus' : '';
  }

  // ------------------------------------------------------------------------------------------ postgres
  function renderPg(w, step, opts) {
    const body = cols.pg.body;
    body.innerHTML = '';
    const date = Wd.targetDate(w);
    const focusPg = (step && step.focus.pg) || [];
    const cons = (step && step.focus.constraints) || [];
    const sinceTx = opts.sinceTx || 0;
    const tx = [...w.pg.txs].reverse().find((t) => t.id > sinceTx);

    if (tx) {
      const cls = tx.state === 'committed' ? 'committed' : tx.state === 'rolled back' ? 'rolled' : '';
      const justEnded = step && step.focus.tx === tx.id && (step.outcome === 'commit' || step.outcome === 'rollback');
      body.append(h('div', { class: ['tx', cls] },
        h('div', { class: 'tx-h' }, `Transaction · ${tx.label}`, h('span', { class: ['tx-state', justEnded && opts.animate && 'stamp'] }, tx.state === 'open' ? 'open' : tx.state === 'committed' ? 'COMMIT' : 'ROLLBACK')),
        h('div', { class: 'tx-stmts' }, tx.stmts.map((s) => h('span', null, s.text)))));
    }

    // reservations
    const rows = w.pg.reservations.filter((r) => r.reservation_date === date);
    const prevIds = prev ? prev.resIds : null;
    const gone = prev ? prev.resRows.filter((r) => !rows.some((x) => x.id === r.id)) : [];
    const recent = [...rows].sort((a, b) => b.id - a.id).slice(0, tx ? 2 : 3).reverse();
    const shown = [...recent, ...gone].sort((a, b) => a.id - b.id);
    const plate = (vid) => (PW.Pg.vehicle(w, vid) || { plate: '?' }).plate;
    const consChip = (key, plain) => h('span', { class: ['con', cons.includes(key) && 'lit', cons.includes(key) && tx && tx.conflict === key && 'hit'] },
      h('span', { class: 'pl' }, plain), h('span', { class: 'tk' }, `${key} ${C.constraints[key]}`));
    body.append(h('div', { class: ['tblock', focusPg.includes('reservations') && 'focus'] },
      h('table', { class: 'tbl' },
        h('caption', null, 'reservations ', h('small', null, `${rows.filter((r) => r.tx == null).length} committed for ${T.shortDate(date)}`)),
        h('thead', null, h('tr', null, ['id', 'space', 'car', 'user', 'date'].map((c) => h('th', null, c)))),
        h('tbody', null, shown.map((r) => h('tr', { class: [r.tx != null && 'pending', gone.includes(r) && 'gone', opts.animate && prevIds && !prevIds.has(r.id) && 'new'] },
          h('td', null, r.id), h('td', { class: 'num' }, r.space_id), h('td', null, plate(r.vehicle_id)), h('td', null, Wd.nameOf(w, r.user_id)), h('td', null, r.reservation_date))))),
      h('div', { class: 'cons' }, consChip('uk_reservations_space_date', 'one car per space per day'), consChip('uk_reservations_vehicle_date', 'one space per car per day'))));

    // wallets
    const people = [1, 2].map((id) => w.pg.wallets.find((x) => x.user_id === id));
    body.append(h('div', { class: ['tblock', focusPg.includes('wallets') && 'focus'] },
      h('table', { class: 'tbl' }, h('caption', null, 'wallets'),
        h('thead', null, h('tr', null, ['user', 'balance', 'version'].map((c) => h('th', null, c)))),
        h('tbody', null, people.map((wl) => h('tr', { class: [wl.tx != null && 'pending', opts.animate && prev && prev.wallets[wl.user_id] !== wl.balance_cents && 'new'] },
          h('td', null, Wd.nameOf(w, wl.user_id)), h('td', { class: 'num' }, PW.money(wl.balance_cents)), h('td', { class: 'num' }, wl.version))))),
      h('div', { class: 'cons' },
        h('span', { class: ['con', cons.includes('debit_where') && 'lit'] }, h('span', { class: 'pl' }, 'pay only if balance ≥ $10'), h('span', { class: 'tk' }, C.constraints.debit_where)),
        h('span', { class: 'con' }, h('span', { class: 'pl' }, 'never below $0'), h('span', { class: 'tk' }, `ck_wallets_balance_non_negative ${C.constraints.ck_wallets_balance_non_negative}`)))));

    // ledger
    const led = w.pg.ledger.filter((l) => l.user_id === 1 || l.user_id === 2).sort((a, b) => b.id - a.id).slice(0, 2).reverse();
    body.append(h('div', { class: ['tblock', focusPg.includes('ledger') && 'focus'] },
      h('table', { class: 'tbl' }, h('caption', null, 'wallet_transactions'),
        h('thead', null, h('tr', null, ['id', 'user', 'type', 'amount', 'reservation'].map((c) => h('th', null, c)))),
        h('tbody', null, led.map((l) => h('tr', { class: [l.tx != null && 'pending', opts.animate && prev && !prev.ledgerIds.has(l.id) && 'new'] },
          h('td', null, l.id), h('td', null, Wd.nameOf(w, l.user_id)), h('td', null, l.type), h('td', { class: 'num' }, (l.amount_cents < 0 ? '−' : '+') + PW.money(Math.abs(l.amount_cents))), h('td', null, l.reservation_id ?? '—')))))));
  }

  function render(w, step, opts = {}) {
    renderMemory(w, step, opts);
    renderRedis(w, step, opts);
    renderPg(w, step, opts);
    const a = step && step.actor;
    cols.redis.col.classList.toggle('hot', !!(step && (step.moves || []).some((m) => m.to === 'redis' || m.from === 'redis')));
    cols.pg.col.classList.toggle('hot', !!(step && (step.moves || []).some((m) => m.to === 'pg')));
    cols.mem.col.classList.toggle('hot', !!(step && (step.focus.mem || []).length && a && a !== 'browser'));
    const date = Wd.targetDate(w);
    const hash = w.redis.keys[R.hashName(date)];
    prev = {
      hash: hash ? { ...hash.fields } : {},
      resIds: new Set(w.pg.reservations.map((r) => r.id)),
      resRows: w.pg.reservations.filter((r) => r.reservation_date === date).map((r) => ({ ...r })),
      ledgerIds: new Set(w.pg.ledger.map((l) => l.id)),
      wallets: Object.fromEntries(w.pg.wallets.map((x) => [x.user_id, x.balance_cents])),
    };
  }

  /** Forget the comparison base (after reset / jump), so nothing is marked as new. */
  function resetDiff(w) {
    prev = null;
    if (w) render(w, null, {});
  }

  PW.BoardView = { mount, render, resetDiff };
})(globalThis);
