/*
 * State panel: the Redis and PostgreSQL state the scenario touches, after the highlighted step. Plain sentences by
 * default; the technical layer shows the real keys, types, fields and values (Redisson 4.8 layouts) and the rows.
 * An item that changed on this step gets a quiet marker (no animation).
 */
(function (g) {
  'use strict';
  const PW = g.PW;
  const h = PW.h;
  const R = PW.Redis;
  const C = PW.C;
  const W = PW.World;
  const T = PW.time;
  const money = PW.money;

  // Redisson's lock owner field is "<client UUID>:<thread id>"; these ids are illustrative.
  const CLIENT = { A: '5d1c9a0e-…', B: 'a83f27b4-…', C: 'c0e4d915-…' };
  const owner = (who) => `${CLIENT[who.inst] || 'x-…'}:${who.id === 'crashed' ? 66 : 70 + Number(String(who.id).replace(/\D/g, '') || 0) % 30}`;

  /** What the scenario touches: its date, spaces, people and servers (from all its steps). */
  function context(sc, steps, w0) {
    const spaces = [...new Set(steps.map((s) => s.req.spaceId).filter(Boolean))];
    const users = [...new Set(steps.map((s) => s.req.user))];
    const vehicles = [...new Set(steps.map((s) => s.req.vehicleId).filter(Boolean))];
    const insts = [...new Set(steps.map((s) => s.req.inst))].sort();
    return { ch: sc.ch, date: W.targetDate(w0), spaces, users, vehicles, insts, sinceTx: w0.seq.tx, sinceLedger: w0.seq.ledger };
  }

  function items(ctx, w) {
    const out = [];
    const date = ctx.date;
    const keys = w.redis.keys;
    R.purge(w);
    const redisNote = !w.redis.up ? 'Unavailable: every command fails' : w.redis.oom ? 'Memory full: reads work, writes are refused (noeviction)' : null;

    // ---- reservation cache (HASH)
    {
      const name = R.hashName(date);
      const k = keys[name];
      const plain = [];
      const tech = [];
      if (!k) {
        plain.push('Nothing cached for this day');
        tech.push(`${name}  (no key)`);
      } else {
        const f = k.fields;
        const complete = f.complete != null ? Number(f.complete) : null;
        const age = complete == null ? null : w.t - complete;
        const taken = Object.keys(f).filter((x) => x.startsWith('s:')).length;
        plain.push('final' in f ? 'Sold out: all 80 recorded'
          : complete == null ? 'No refresh stamp: not trusted'
            : age < C.cacheRefreshMs ? `Fresh: refreshed ${T.dur(age)} ago` : `Stale: refreshed ${T.dur(age)} ago (over 60 s)`);
        if (ctx.ch === '3a') plain.push(`${taken} taken spaces recorded`);
        for (const sp of ctx.spaces) {
          const v = f[`s:${sp}`];
          if (v == null) plain.push(`Space ${sp}: no entry (means "unknown", not "free")`);
          else {
            const hd = W.parseHolder(v);
            plain.push(`Space ${sp}: ${W.nameOf(w, hd.userId)}'s car …${hd.plateSuffix}`);
          }
        }
        if (k.expireAt) plain.push(`Kept until ${T.iso(k.expireAt).slice(0, 10)} 00:00 UTC`);
        tech.push(`${name}   HASH   PTTL ${k.expireAt ? T.dur(k.expireAt - w.t) : '-1'}`);
        const show = [];
        for (const sp of ctx.spaces) show.push(`s:${sp}`);
        for (const v of ctx.vehicles) show.push(`v:${v}`);
        if (!show.length) show.push(...Object.keys(f).filter((x) => x.startsWith('s:')).slice(0, 2));
        for (const x of show) tech.push(`  ${x} = ${f[x] == null ? '(nil)' : `"${f[x]}"`}`);
        tech.push(`  complete = ${f.complete == null ? '(nil)' : `"${f.complete}"`}${'final' in f ? '   final = "1"' : ''}`);
        tech.push(`  ${Object.keys(f).length} fields in all`);
      }
      out.push({
        id: 'cache', group: 'redis', title: 'Reservation cache', plain, tech,
        why: 'One hash per day. s:<space> = vehicle:user:last 3 plate chars; v:<vehicle> = space:user:reservation id:price. One HMGET answers "is the space taken?" and "does this car have one?". Expires 3 days after the day, 00:00 UTC. A missing entry means "unknown".',
      });
    }
    // ---- refresh lock (3A)
    if (ctx.ch === '3a') {
      const name = R.reloadName(date);
      const k = keys[name];
      out.push({
        id: 'reload', group: 'redis', title: 'Cache refresh lock',
        plain: [k ? `Held by server ${k.holder.inst}: only it refreshes` : 'Free'],
        tech: k ? [`${name}   HASH   PTTL ${T.dur(k.expireAt - w.t)}`, `  ${owner(k.holder)} = 1`] : [`${name}  (no key)`],
        why: 'The day\'s cache key + ":reload". tryLock(0 s, lease 10 s): taken by one server, never waited for. Others ask PostgreSQL instead.',
      });
    }
    // ---- space locks (3B)
    for (const sp of ctx.ch === '3b' ? ctx.spaces : []) {
      const name = R.lockName(date, sp);
      const k = keys[name];
      const held = k && k.holder && !(k.holderUntil != null && k.holderUntil <= w.t) ? k.holder : null;
      const queue = k ? k.queue : [];
      const plain = [held ? `Held by ${held.label}'s request on server ${held.inst}${held.crashed ? ' (crashed)' : ''}` : 'Free'];
      if (held) plain.push(`Lease ends in ${T.dur(k.holderUntil - w.t)} (frees the lock only, never the space)`);
      plain.push(queue.length ? `Waiting in line: ${queue.map((q) => q.label).join(', then ')}` : 'Nobody waiting');
      const tech = [];
      tech.push(held ? `${name}   HASH   PTTL ${T.dur(k.holderUntil - w.t)}` : `${name}  (no key)`);
      if (held) tech.push(`  ${owner(held)} = 1   (hold count)`);
      const qn = `redisson_lock_queue:{${name}}`;
      const tn = `redisson_lock_timeout:{${name}}`;
      tech.push(queue.length ? `${qn}   LIST` : `${qn}  (no key)`);
      if (queue.length) tech.push(`  [${queue.map((q) => `"${owner(q)}"`).join(', ')}]`);
      tech.push(queue.length ? `${tn}   ZSET` : `${tn}  (no key)`);
      for (const q of queue) tech.push(`  "${owner(q)}" → ${q.zscore}`);
      if (queue.length) tech.push(`wake-up: PUBLISH redisson_lock__channel:{${name}}:${owner(queue[0])}`);
      out.push({
        id: `lock${sp}`, group: 'redis', title: `Lock for space ${sp}`, plain, tech,
        why: 'parking:lock:<date>:<space>: one fair lock per day and space, so other spaces never wait and tomorrow\'s competition is separate from today\'s. Wait 10 s, lease 20 s. The braces keep the queue keys on the lock\'s hash slot. Order = when each request reached Redis.',
      });
    }
    // ---- permits (3B)
    if (ctx.ch === '3b') {
      const n = C.permits[w.profile];
      const name = R.semName(n);
      const k = keys[name];
      const live = k ? Object.entries(k.permits).filter(([, until]) => until > w.t) : [];
      const free = k ? n - live.length : 0;
      out.push({
        id: 'permits', group: 'redis', title: 'Database permits', permits: { n, free },
        plain: [k ? `${free} of ${n} free (shared by all servers)` : 'Missing (lost with Redis data)'],
        tech: k ? [`${name}   STRING = "${free}"`, `{${name}}:timeout   ZSET  (${live.length} permits)`, ...live.slice(0, 3).map(([id, until]) => `  "${id}" → ${until}`), live.length > 3 ? `  … ${live.length - 3} more` : null].filter(Boolean)
          : [`${name}  (no key)`],
        why: 'One RPermitExpirableSemaphore for all servers: at most 10 reservation transactions at once (GCP; 4 by default). Wait 3 s, lease 15 s. The size is in the name, so a new size is a new semaphore.',
      });
    }
    // ---- server memory (3A)
    if (ctx.ch === '3a') {
      for (const id of ctx.insts) {
        const inst = w.inst[id];
        const memo = inst.memo && inst.memo.date === date ? inst.memo : null;
        const age = memo ? w.t - memo.at : null;
        out.push({
          id: `mem${id}`, group: 'mem', title: `Server ${id} memory`,
          plain: [inst.finalDays[date] ? 'Keeps the sold-out answer' : 'No sold-out copy', memo ? `Last PostgreSQL answer: ${T.dur(age)} old${age < C.dbFallbackTtlMs ? ' (reused for 1 s)' : ' (expired)'}` : 'No PostgreSQL answer kept'],
          tech: [`finalDays[${date}] = ${inst.finalDays[date] ? 'DaySnapshot(80)' : 'null'}`, `databaseFallback = ${memo ? `{date, rows: 80, at: −${T.dur(age)}}` : 'null'}`],
          why: 'Its own memory, not shared. Only a complete sold-out day is kept for good; the PostgreSQL answer for 1 second.',
        });
      }
    }

    // ---- PostgreSQL
    if (ctx.ch === '3b') {
      for (const u of ctx.users) {
        const wl = w.pg.wallets.find((x) => x.user_id === u);
        const pending = wl.tx != null;
        out.push({
          id: `wallet${u}`, group: 'pg', title: `${W.nameOf(w, u)}'s wallet`,
          plain: [`${money(wl.balance_cents)}${pending ? '  (not committed yet)' : ''}`],
          tech: [`wallets  user_id=${u}  balance_cents=${wl.balance_cents}  version=${wl.version}${pending ? '  (uncommitted)' : ''}`],
          why: 'Debit: UPDATE … SET balance_cents = balance_cents - 1000 WHERE user_id = ? AND balance_cents >= 1000. CHECK ck_wallets_balance_non_negative (balance_cents >= 0).',
        });
      }
      const rows = w.pg.reservations.filter((r) => r.reservation_date === date && (ctx.spaces.includes(r.space_id) || ctx.vehicles.includes(r.vehicle_id)));
      out.push({
        id: 'res', group: 'pg', title: `Reservations for ${T.shortDate(date)}`,
        plain: ctx.spaces.map((sp) => {
          const r = rows.find((x) => x.space_id === sp);
          if (!r) return `Space ${sp}: no row`;
          const v = PW.Pg.vehicle(w, r.vehicle_id);
          return `Space ${sp}: ${W.nameOf(w, r.user_id)}, car ${v ? v.plate : r.vehicle_id}${r.tx != null ? '  (not committed: only its transaction sees it)' : ''}`;
        }),
        tech: rows.length ? rows.map((r) => `id=${r.id} space_id=${r.space_id} vehicle_id=${r.vehicle_id} user_id=${r.user_id} date=${r.reservation_date} price_cents=${r.price_cents}${r.tx != null ? ' (uncommitted)' : ''}`)
          : ['(no matching rows)'],
        why: 'UNIQUE uk_reservations_space_date (space_id, reservation_date) and uk_reservations_vehicle_date (vehicle_id, reservation_date): the database itself refuses a double booking. INSERT … ON CONFLICT DO NOTHING RETURNING id.',
      });
      const tx = [...w.pg.txs].reverse().find((t) => t.id > ctx.sinceTx);
      out.push({
        id: 'tx', group: 'pg', title: 'Transaction',
        plain: [tx ? `${tx.label}'s: ${tx.state}` : 'None yet', tx && tx.state === 'open' ? 'Changes are invisible to others until commit' : null].filter(Boolean),
        tech: tx ? [`#${tx.id} ${tx.state}: BEGIN; ${tx.stmts.map((x) => x.text).join('; ')}${tx.state === 'committed' ? '; COMMIT' : tx.state === 'rolled back' ? '; ROLLBACK' : ''}`] : ['(none)'],
        why: 'ReservationBookingService.book is one @Transactional method: claim the space, debit, ledger row. Any failure rolls all of it back.',
      });
      const led = w.pg.ledger.filter((l) => l.id > ctx.sinceLedger && ctx.users.includes(l.user_id));
      out.push({
        id: 'ledger', group: 'pg', title: 'Payment records',
        plain: led.length ? led.map((l) => `${W.nameOf(w, l.user_id)}: ${money(-l.amount_cents)} paid for reservation ${l.reservation_id}${l.tx != null ? ' (not committed)' : ''}`) : ['No new payment'],
        tech: led.length ? led.map((l) => `wallet_transactions id=${l.id} user_id=${l.user_id} type=${l.type} amount_cents=${l.amount_cents} reservation_id=${l.reservation_id}`) : ['(no new rows)'],
        why: 'wallet_transactions: one row per money movement (DEPOSIT or RESERVATION).',
      });
    } else {
      const n = w.pg.reservations.filter((r) => r.reservation_date === date && r.tx == null).length;
      out.push({
        id: 'res', group: 'pg', title: `Reservations for ${T.shortDate(date)}`,
        plain: [`${n} committed rows (the truth the cache copies)`],
        tech: [`SELECT … FROM reservations r JOIN vehicles v … WHERE reservation_date = '${date}'  → ${n} rows`],
        why: 'The cache is only a copy. When in doubt the server reads PostgreSQL.',
      });
    }
    return { list: out, redisNote, pgNote: w.pg.diskFull ? 'Disk full: writes fail' : null };
  }

  const both = (plain, tech) => [h('span', { class: 'pl' }, plain), h('span', { class: 'tk' }, tech)];

  function render(el, ctx, w, prev, opts) {
    const now = items(ctx, w);
    const before = prev ? items(ctx, prev) : null;
    const sig = (it) => JSON.stringify([it.plain, it.tech]);
    const was = before ? Object.fromEntries(before.list.map((it) => [it.id, sig(it)])) : {};
    el.innerHTML = '';
    const isChanged = (it) => !!before && was[it.id] !== sig(it);
    const STORE = { redis: 'Redis', mem: 'Server memory', pg: 'PostgreSQL' };
    const item = (it, changed, tag) => h('section', { class: ['item', changed && 'chg'], 'data-id': it.id },
      h('h4', null, it.title, changed ? h('em', null, tag ? `changed · ${STORE[it.group]}` : 'changed') : null),
      it.permits ? h('div', { class: 'slots', 'aria-hidden': 'true' }, Array.from({ length: it.permits.n }, (_, i) => h('i', { class: i < it.permits.n - it.permits.free ? 'on' : null }))) : null,
      h('ul', { class: 'pl' }, it.plain.map((x) => h('li', null, x))),
      h('ul', { class: 'tk code' }, it.tech.map((x) => h('li', null, x))),
      opts.tech ? h('p', { class: 'why' }, it.why) : null);
    // what this step changed comes first; everything else follows in its usual place
    const changedList = now.list.filter(isChanged);
    if (changedList.length) {
      el.append(h('h3', { class: 'sec' }, 'Changed by this step'));
      for (const it of changedList) el.append(item(it, true, true));
    }
    const sec = (group, title, note) => {
      const list = now.list.filter((it) => it.group === group && !isChanged(it));
      if (!list.length && !note) return;
      el.append(h('h3', { class: ['sec', note && 'bad'] }, changedList.length && !note ? `${title}: unchanged` : title, note ? h('small', null, note) : null));
      for (const it of list) el.append(item(it, false, false));
    };
    sec('redis', 'Redis', now.redisNote);
    sec('mem', 'Server memory', null);
    sec('pg', 'PostgreSQL', now.pgNote);
  }

  PW.SeqState = { context, items, render, both, owner };
})(globalThis);
