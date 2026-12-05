/*
 * Sequence page v2 only (sequence-v2.html): visual state panel for chapters 3A and 3B.
 * Extends PW.SeqState in place (app.js keeps a reference to that object), so the player, the diagram and the
 * original state items stay exactly as they are. Nothing here changes the simulation: every value shown is read from
 * the scenario's steps and the snapshots the player already keeps (PW.seq.state()).
 *
 *   PW.SeqViz.events(steps, snaps, idxs)   pure: what the steps of one Next press did (tryLock, unlock + message,
 *                                          tryAcquire / tryRelease, cache freshness, local copy reused or queried…)
 *   PW.SeqViz.ident(who)                   the identities of one request: user, server, Redisson client, thread, owner
 *   items / render                         the original items, with widget data (state only) and the press's events
 *
 * Redisson 4.8 facts used (checked in the sources): fair-lock unlock publishes LockPubSub.UNLOCK_MESSAGE = 0 to
 * redisson_lock__channel:{lock}:<client>:<thread> of the queue head; an ended lease sends no message; the
 * redisson_lock_timeout score is a cleanup time (lease end or the score of the waiter ahead, + the 10 s wait), not the
 * caller's deadline; a plain RLock with wait 0 makes one attempt and never subscribes.
 */
(function (g) {
  'use strict';
  const PW = g.PW;
  const ST = PW.SeqState;
  const R = PW.Redis;
  const C = PW.C;
  const T = PW.time;
  const W = PW.World;
  const base = { context: ST.context, items: ST.items };

  const ms = (n) => `${Math.round(n).toLocaleString('en-US').replace(/,/g, ' ')} ms`;
  const alive = (k, t) => k && (k.expireAt == null || k.expireAt > t);
  const keyOf = (w, name) => (alive(w.redis.keys[name], w.t) ? w.redis.keys[name] : null);
  const lockHeld = (k, t) => (k && k.holder && !(k.holderUntil != null && k.holderUntil <= t) ? k.holder : null);
  const semOf = (w) => w.redis.keys[R.semName(C.permits[w.profile])] || null;
  const livePermits = (k, t) => (k ? Object.entries(k.permits).filter(([, until]) => until > t) : []);

  // ------------------------------------------------------------------------------------------- identities
  /** User, Cloud Run instance, Redisson client id, Java thread id and the lock owner (client:thread) of a request. */
  function ident(who) {
    const owner = ST.owner(who);
    const cut = owner.lastIndexOf(':');
    return {
      name: who.label, userId: who.user != null ? who.user : null, inst: who.inst, crashed: !!who.crashed,
      client: owner.slice(0, cut), thread: owner.slice(cut + 1), owner,
    };
  }

  // ------------------------------------------------------------------------------------------- events (pure)
  /**
   * What the steps idxs (one Next press) did, for the panel. Read-only on steps and snapshots.
   * Each event: { item, kind, tone: ok | wait | bad | info, plain, tech, pub? }
   */
  function events(steps, snaps, idxs) {
    const out = [];
    for (const i of idxs) {
      const s = steps[i];
      const b = snaps[i];
      const a = snaps[i + 1];
      if (!s || !b || !a) continue;
      const who = s.req.label;
      const date = W.targetDate(b);
      const ev = (item, kind, tone, plain, tech, more) => out.push(Object.assign({ item, kind, tone, plain, tech, step: i, req: s.req }, more));
      const redis0 = (s.redis && s.redis[0]) || '';

      // ---- 3A: cache freshness, reload lock, local copy
      if (s.branch === 'd.fresh') {
        const k = keyOf(b, R.hashName(date));
        const complete = k && k.fields.complete != null ? Number(k.fields.complete) : null;
        const age = complete == null ? null : s.t - complete;
        if (complete == null) ev('cache', 'cache-nostamp', 'wait', 'No refresh stamp: not trusted, refresh it first', 'complete = (nil) → isFresh = false');
        else if (age < C.cacheRefreshMs) ev('cache', 'cache-fresh', 'ok', `Fresh: refreshed ${T.dur(age)} ago (under 60 s), so it is used`, `isFresh: now − complete = ${ms(age)} < 60 000 ms → true`, { age });
        else ev('cache', 'cache-stale', 'wait', `Stale: refreshed ${T.dur(age)} ago (over 60 s). Never shown, refresh first`, `isFresh: now − complete = ${ms(age)} ≥ 60 000 ms → false`, { age });
      }
      if (s.branch === 'd.reloadLock') {
        if (s.result === 'yes') ev('reload', 'reload-acquired', 'ok', `${who}'s request on server ${s.req.inst} tried once and got it`, 'tryLock(0 s, 10 s) → true');
        else {
          const k = keyOf(b, R.reloadName(date));
          const hd = k ? k.holder : { label: '?', inst: '?' };
          ev('reload', 'reload-busy', 'wait', `Tried once: server ${hd.inst} holds it. No waiting: ask PostgreSQL`, `tryLock(0 s, 10 s) → false  (owner ${ST.owner(hd)})`, { holder: hd });
        }
      }
      if (s.branch === 'd.redis' && s.result === 'full') ev('reload', 'reload-refused', 'bad', 'Redis is full: the refresh lock is refused. Ask PostgreSQL', 'tryLock → RedisOutOfMemoryException');
      if (/^EVAL unlock .*:reload/.test(redis0)) {
        const ok = !/error/.test(redis0);
        ev('reload', 'reload-released', ok ? 'ok' : 'bad', ok ? `${who}'s request released it` : 'Could not release it: the 10 s lease ends it', ok ? 'unlock() → lock key deleted' : 'unlock() → error');
      }
      if (/^HMSET .*complete=/.test(redis0)) ev('cache', 'cache-written', 'ok', `Refreshed from PostgreSQL by server ${s.req.inst}: new refresh stamp`, `HMSET … complete="${s.t}"  (new refresh stamp)`);
      if (s.branch === 'd.fallback') {
        const I = s.req.inst;
        const m = b.inst[I].memo && b.inst[I].memo.date === date ? b.inst[I].memo : null;
        const age = m ? s.t - m.at : null;
        if (s.result === 'memo') ev(`mem${I}`, 'local-reuse', 'ok', `Reused this server's copy (${T.dur(age)} old, under 1 s). No PostgreSQL query`, '1st check: databaseFallback.isFreshFor(date) → true', { age, inst: I });
        else ev(`mem${I}`, 'local-query', 'info', m ? `Its copy is ${T.dur(age)} old (over 1 s): PostgreSQL queried again` : 'No copy on this server: PostgreSQL queried, kept for 1 s',
          'both checks false → findOccupancy(date) → stored', { age, inst: I, pg: true });
      }

      // ---- 3B: booking conflict, cache write, repair
      if (s.sql && s.sql[0] === C.sql.insertIfFree && s.outcome === 'warn') {
        const tx = [...a.pg.txs].reverse().find((t) => t.req === s.req.id && t.conflict);
        if (tx) {
          const space = tx.conflict === 'uk_reservations_space_date';
          ev('res', 'pg-conflict', 'bad', space ? `PostgreSQL refused a second row for space ${s.req.spaceId}: one booking per space per day` : 'PostgreSQL refused: this car already has a booking that day',
            `INSERT … ON CONFLICT DO NOTHING → 0 rows  (${tx.conflict}: ${C.constraints[tx.conflict]})`);
        }
      }
      if (s.branch === 'r.cache') {
        if (s.result === 'written') ev('cache', 'cache-record', 'ok', `${who}'s booking written to the cache`, `HMSET s:${s.req.spaceId} v:${s.req.vehicleId}`);
        else ev('cache', 'cache-failed', 'bad', 'The cache write failed: the booking is only in PostgreSQL', 'HMSET → RedisException (logged, not retried)');
      }
      if (s.branch === 'r.repair') ev('cache', 'cache-repair', 'wait', 'The cache missed a committed booking: refresh it from PostgreSQL', 'catch SPACE_ALREADY_RESERVED → reloadQuietly(date)');

      // ---- 3B: fair lock
      if (s.branch === 'r.lock') {
        const sp = s.req.spaceId;
        const name = R.lockName(date, sp);
        const kb = b.redis.keys[name];
        const ka = a.redis.keys[name];
        const item = `lock${sp}`;
        if (s.result === 'acquired') {
          if ((s.redis || []).some((x) => x.startsWith('(PUBLISH'))) ev(item, 'lock-woken', 'ok', `${who} got the message: first in line, takes the lock`, 'own channel received 0 → acquire script → true');
          else if (kb && kb.holder && kb.holderUntil != null && kb.holderUntil <= s.t) {
            ev(item, 'lock-lease', 'ok', `${kb.holder.label}'s 20 s lease ended (no message is sent). ${who} takes the lock`, 'lock key expired → tryLock(10 s, 20 s) → true', { from: kb.holder });
          } else ev(item, 'lock-acquired', 'ok', `${who}: tryLock, nobody ahead, takes the lock`, 'tryLock(10 s, 20 s) → true');
        } else if (s.result === 'queued') {
          const pos = ka ? ka.queue.findIndex((q) => q.id === s.req.id) + 1 : 0;
          ev(item, 'lock-queued', 'wait', `${who}: tryLock, busy. Waits in line, position ${pos}`, 'tryLock(10 s, 20 s): RPUSH + ZADD, SUBSCRIBE own channel', { pos });
        } else if (s.result === 'timeout') ev(item, 'lock-timeout', 'bad', `${who} waited 10 s without reaching the front: leaves the line (503)`, 'tryLock → false after 10 s; LREM + ZREM own entry');
        else if (s.result === 'error') ev(item, 'lock-error', 'bad', 'Redis refused the lock request', redis0);
      }
      if (s.branch === 'r.unlock') {
        const name = R.lockName(date, s.req.spaceId);
        const kb = b.redis.keys[name];
        const item = `lock${s.req.spaceId}`;
        if (s.result !== 'released') ev(item, 'lock-unlock-failed', 'bad', `${who} could not unlock: the 20 s lease will end it`, 'unlock() → error');
        else {
          const next = kb && kb.queue.length ? kb.queue[0] : null;
          if (next) {
            const channel = `redisson_lock__channel:{${name}}:${ST.owner(next)}`;
            ev(item, 'lock-unlock', 'ok', `${who} unlocks: message sent to ${next.label}, first in line`, `unlock(): DEL lock key; PUBLISH ${channel} 0`, { pub: { channel, message: '0', to: next } });
          } else ev(item, 'lock-unlock', 'ok', `${who} unlocks: nobody waiting, the lock is gone`, 'unlock(): DEL lock key; queue empty, no PUBLISH');
        }
      }

      // ---- 3B: database permits
      if (s.ph === 'permit') {
        const kb = semOf(b);
        const ka = semOf(a);
        const ids = (k) => Object.keys(k ? k.permits : {});
        const n = C.permits[a.profile];
        const free = ka ? n - livePermits(ka, a.t).length : 0;
        if (s.branch === 'r.permit') {
          const id = ids(ka).find((x) => !ids(kb).includes(x));
          ev('permits', 'permit-granted', 'ok', `${who}: tryAcquire, got a permit (${free} of ${n} left)`, `tryAcquire(3 s, 15 s) → "${id}"`, { id });
        } else if (/trySetPermits/.test(s.method || '')) {
          if (s.outcome === 'reject') ev('permits', 'permit-none', 'bad', `${who} waited 3 s: no permit came free. 503, PostgreSQL untouched`, `tryAcquire(3 s, 15 s) → null; trySetPermits(${n}): counter exists, no change; tryAcquire(0) → null`);
          else ev('permits', 'permit-recreated', 'wait', `The counter was missing: re-created with ${n} permits`, `trySetPermits(${n}) → created`);
        } else if (/tryRelease/.test(s.method || '')) {
          const id = ids(kb).find((x) => !ids(ka).includes(x));
          const ok = /^Give/.test(s.title);
          ev('permits', 'permit-released', ok ? 'ok' : 'bad', ok ? `${who}: tryRelease, permit back (${free} of ${n} free)` : `${who}: the permit had expired, release ignored`, `tryRelease("${id || '?'}") → ${ok}`, { id });
        }
      }
    }
    return out;
  }

  /** Permit id → the request holding it, after step upto (from the tryAcquire / tryRelease steps). */
  function permitOwners(steps, snaps, upto) {
    const own = {};
    for (const e of events(steps, snaps, steps.map((_, i) => i).filter((i) => i <= upto))) {
      if (e.kind === 'permit-granted' && e.id) own[e.id] = e.req;
      if (e.kind === 'permit-released' && e.id) delete own[e.id];
    }
    return own;
  }

  // ------------------------------------------------------------------------------------------- items (state only)
  function context(sc, steps, w0) {
    const ctx = base.context(sc, steps, w0);
    ctx.reloads = steps.some((s) => s.branch === 'd.reloadLock');
    ctx.reqs = [...new Map(steps.map((s) => [s.req.id, s.req])).values()];
    return ctx;
  }

  /** The original items plus widget data (`viz`), read from the world only. view (optional) names permit holders. */
  function items(ctx, w, view) {
    const res = base.items(ctx, w);
    const list = res.list;
    const date = ctx.date;
    const byReq = (id) => (ctx.reqs || []).find((r) => r.id === id);
    const full = (who) => Object.assign({}, who, byReq(who.id) ? { user: byReq(who.id).user } : null);

    // reservation cache: age against the 60 s refresh interval
    const cache = list.find((it) => it.id === 'cache');
    const hk = keyOf(w, R.hashName(date));
    if (cache && hk && hk.fields.complete != null && !('final' in hk.fields) && (ctx.ch === '3a' || ctx.reloads)) {
      const age = w.t - Number(hk.fields.complete);
      cache.viz = { kind: 'age', age, limit: C.cacheRefreshMs, what: 'Last refresh', tag: age < C.cacheRefreshMs ? 'fresh' : 'stale', unit: 's' };
      cache.plain = cache.plain.slice(1); // the meter says it
    }

    // reload lock: 3A, and 3B while the cache repair holds it or uses it on this press
    const name0 = R.reloadName(date);
    const usedNow = !!(view && view.evs && view.evs.some((e) => e.item === 'reload'));
    if (ctx.ch === '3a' || (ctx.reloads && (keyOf(w, name0) || usedNow))) {
      const name = name0;
      const k = keyOf(w, name);
      const it = {
        id: 'reload', group: 'redis', title: 'Cache refresh lock',
        plain: [],
        tech: k ? [`${name}   HASH`,`  "${ST.owner(k.holder)}" = 1   lock owner, hold count`] : [`${name}  (no key)`],
        why: 'Plain RLock, not fair: no LIST, no ZSET. With wait 0, tryLock makes one attempt and returns false without subscribing to any channel. The 10 s lease frees it even if the holder crashes.',
        viz: { kind: 'reload', holder: k ? full(k.holder) : null, left: k ? k.expireAt - w.t : 0, lease: C.reloadLeaseMs },
      };
      const at = list.findIndex((x) => x.id === 'reload');
      if (at >= 0) list[at] = it;
      else list.splice(list.findIndex((x) => x.id === 'cache') + 1, 0, it);
    }

    // local copy per server (3A): age against the 1 s fallback interval
    for (const it of list.filter((x) => x.group === 'mem')) {
      const inst = w.inst[it.id.slice(3)];
      const memo = inst.memo && inst.memo.date === date ? inst.memo : null;
      it.title = `Server ${it.id.slice(3)} memory (local copy)`;
      it.viz = { kind: 'local', inst: it.id.slice(3), age: memo ? w.t - memo.at : null, limit: C.dbFallbackTtlMs };
      it.plain = it.plain.slice(0, 1); // the meter shows the PostgreSQL answer's age
    }

    // space locks (3B): holder, FIFO line, deadlines
    for (const it of list.filter((x) => x.id.startsWith('lock'))) {
      const sp = Number(it.id.slice(4));
      const name = R.lockName(date, sp);
      const k = w.redis.keys[name];
      const held = lockHeld(k, w.t);
      const queue = k ? k.queue : [];
      const qn = `redisson_lock_queue:{${name}}`;
      const tn = `redisson_lock_timeout:{${name}}`;
      const tech = [held ? `${name}   HASH` : `${name}  (no key)`];
      if (held) tech.push(`  "${ST.owner(held)}" = 1   lock owner, hold count`);
      tech.push(queue.length ? `${qn}   LIST` : `${qn}  (no key)`);
      queue.forEach((q, i) => tech.push(`  [${i}] "${ST.owner(q)}"`));
      tech.push(queue.length ? `${tn}   ZSET` : `${tn}  (no key)`);
      for (const q of queue) tech.push(`  "${ST.owner(q)}" → ${q.zscore}   cleanup time (entry dropped then if still here)`);
      if (queue.length) tech.push(`next unlock would PUBLISH 0 to redisson_lock__channel:{${name}}:${ST.owner(queue[0])}`);
      it.plain = [];
      it.tech = tech;
      it.why = 'HASH = the owner; LIST = the line in arrival order; ZSET score = Redisson\'s cleanup time for a waiter that disappeared (set when queued: the holder\'s lease end, or the score of the waiter ahead, + 10 s; lowered by 10 s for those behind when a waiter takes the lock). It is not the caller\'s deadline: each caller gives up by itself after its own 10 s wait. Unlock publishes 0 to the first waiter\'s own channel; an ended lease sends no message.';
      it.viz = {
        kind: 'lock', lease: C.lockLeaseMs,
        holder: held ? Object.assign(full(held), { left: k.holderUntil - w.t }) : null,
        queue: queue.map((q) => Object.assign(full(q), { left: q.deadline - w.t, wait: q.wait })),
      };
    }

    // database permits (3B)
    const pm = list.find((it) => it.id === 'permits');
    if (pm) {
      const n = C.permits[w.profile];
      const name = R.semName(n);
      const k = keyOf(w, name);
      if (k) {
        const live = livePermits(k, w.t);
        const own = (view && view.permitOwner) || {};
        const mine = live.filter(([id]) => own[id]).map(([id, until]) => ({ id, left: until - w.t, who: own[id] }));
        const others = live.filter(([id]) => !own[id]);
        pm.plain = [];
        pm.tech = [`${name}   STRING = "${n - live.length}"   available permits`, `{${name}}:timeout   ZSET   ${live.length} permit${live.length === 1 ? '' : 's'} in use`,
          ...mine.map((p) => `  "${p.id}" → ${w.t + p.left}   lease end, ${p.who.label}'s request`),
          others.length ? `  … ${others.length} more, held by other reservations` : null].filter(Boolean);
        pm.why = 'One RPermitExpirableSemaphore for every server: at most 10 reservation transactions at once (GCP; 4 by default). tryAcquire waits up to 3 s; a permit\'s 15 s lease frees it if its holder never returns it. The size is in the name, so a new size is a new semaphore.';
        pm.viz = {
          kind: 'permits', n, used: live.length, lease: C.permitLeaseMs, mine,
          others: others.length, othersLeft: others.length ? Math.max(...others.map(([, until]) => until - w.t)) : 0,
        };
      }
    }
    return res;
  }

  // ------------------------------------------------------------------------------------------- the player's view
  function viewOf(ctx) {
    const st = PW.seq && PW.seq.state && PW.seq.state();
    const empty = { evs: [], upto: -1, permitOwner: {}, steps: [], tech: false };
    if (!st || st.kind !== 'seq' || !st.steps.length) return empty;
    const idxs = st.overview || st.cur < 0 ? [] : PW.seq.groups().find((gr) => gr[gr.length - 1] === st.cur) || [st.cur];
    const upto = st.overview ? st.steps.length - 1 : st.cur;
    const evs = events(st.steps, st.snaps, idxs);
    // a press that takes and releases the refresh lock (one presentation step): show who held it during the press
    const took = evs.find((e) => e.kind === 'reload-acquired');
    let reloadDuring = null;
    if (took) {
      const w1 = st.snaps[took.step + 1];
      const k = keyOf(w1, R.reloadName(ctx.date));
      if (k) reloadDuring = { holder: Object.assign({}, k.holder, { user: took.req.user }), left: k.expireAt - w1.t };
    }
    return { evs, upto, permitOwner: permitOwners(st.steps, st.snaps, upto), steps: st.steps, tech: st.tech, ctx, reloadDuring };
  }

  // ------------------------------------------------------------------------------------------- widgets (DOM)
  const h = PW.h;
  const color = (who) => (who && who.user != null && PW.SeqDiagram ? PW.SeqDiagram.colorOf(who.user) : '#8a96a6');
  const both = (plain, tech) => [h('span', { class: 'pl' }, plain), h('span', { class: 'tk' }, tech)];
  const pct = (x) => `${Math.max(0, Math.min(100, x)).toFixed(1)}%`;

  /** One bar: what is left (or how old), against a limit; a tick marks the limit when the bar can pass it. */
  function meter(frac, tone, value, tick) {
    return h('div', { class: ['vz-meter', `t-${tone}`] },
      h('span', { class: 'vz-track' }, h('i', { style: `width:${pct(frac * 100)}` }), tick != null ? h('b', { style: `left:${pct(tick * 100)}` }) : null),
      h('span', { class: 'vz-val' }, value));
  }
  const person = (who, extra) => h('span', { class: 'vz-who' }, h('i', { class: 'vz-dot', style: `background:${color(who)}` }),
    h('b', null, who.label), h('span', { class: 'vz-srv' }, `server ${who.inst}${who.crashed ? ' (crashed)' : ''}`), extra || null);

  function widget(it, view) {
    const v = it.viz;
    if (!v) return null;
    if (v.kind === 'reload' && !v.holder && view && view.reloadDuring) {
      const d = view.reloadDuring;
      return h('div', { class: 'vz' },
        h('div', { class: 'vz-row past' }, person(d.holder), meter(d.left / v.lease, 'ok', both('held, then released', 'acquired → unlocked'))));
    }
    if (v.kind === 'age') {
      const scale = Math.max(v.limit * 1.5, v.age * 1.1);
      return h('div', { class: 'vz' }, h('div', { class: 'vz-cap' }, both(`${v.what}: ${T.dur(v.age)} ago (refreshed every 60 s)`, `now − complete = ${ms(v.age)}  (fresh while < ${ms(v.limit)})`)),
        meter(v.age / scale, v.tag === 'fresh' ? 'ok' : 'wait', v.tag, v.limit / scale));
    }
    if (v.kind === 'reload') {
      return h('div', { class: 'vz' },
        v.holder ? h('div', { class: 'vz-row' }, person(v.holder), meter(v.left / v.lease, 'ok', both(`${T.dur(v.left)} left`, `PTTL ${T.dur(v.left)}`)))
          : h('div', { class: 'vz-free' }, 'Free: the next server to try gets it'),
        view && view.evs.some((e) => e.item === 'reload') && h('p', { class: 'vz-note' }, both('One try, never a line: a server that finds it taken answers from PostgreSQL at once, instead of waiting for a refresh someone else is already doing.',
          'tryLock(wait 0 s, lease 10 s): a waiting server would only repeat the holder\'s refresh, so a busy lock means "use PostgreSQL now".')));
    }
    if (v.kind === 'local') {
      const fresh = v.age != null && v.age < v.limit;
      return h('div', { class: 'vz' },
        v.age == null ? h('div', { class: 'vz-free' }, 'No PostgreSQL answer kept')
          : [h('div', { class: 'vz-cap' }, both(`Last PostgreSQL answer: ${T.dur(v.age)} old (reused for 1 s)`, `isFreshFor(date): age < DATABASE_FALLBACK_TTL = ${ms(v.limit)}`)),
            meter(Math.min(v.age, v.limit * 2) / (v.limit * 2), fresh ? 'ok' : 'wait', fresh ? 'reusable' : 'expired', 0.5)]);
    }
    if (v.kind === 'lock') {
      if (!v.holder && !v.queue.length) return h('div', { class: 'vz' }, h('div', { class: 'vz-free' }, 'Free: nobody holds it, nobody waiting'));
      const rows = [h('div', { class: 'vz-lab' }, 'Holds the lock')];
      rows.push(v.holder ? h('div', { class: 'vz-row' }, person(v.holder), meter(v.holder.left / v.lease, 'ok', both(`${T.dur(v.holder.left)} left`, `PTTL ${T.dur(v.holder.left)}`)))
        : h('div', { class: 'vz-free' }, 'Nobody'));
      rows.push(h('div', { class: 'vz-lab' }, v.queue.length ? 'Waiting in line (first come, first served)' : 'Waiting in line: nobody'));
      v.queue.forEach((q, i) => rows.push(h('div', { class: 'vz-row q' }, h('span', { class: 'vz-pos' }, `#${i + 1}`), person(q),
        meter(q.left / q.wait, 'wait', both(`gives up in ${T.dur(q.left)}`, `own wait ${T.dur(q.left)}`)))));
      return h('div', { class: 'vz' }, rows);
    }
    if (v.kind === 'permits') {
      return h('div', { class: 'vz' },
        h('div', { class: 'slots', 'aria-hidden': 'true' }, Array.from({ length: v.n }, (_, i) => h('i', { class: i < v.used ? 'on' : null }))),
        h('div', { class: 'vz-cap' }, `${v.used} in use · ${v.n - v.used} free (of ${v.n}, shared by all servers)`),
        v.mine.map((p) => h('div', { class: 'vz-row' }, person(p.who, h('code', { class: 'tk vz-id' }, p.id)), meter(p.left / v.lease, 'ok', both(`${T.dur(p.left)} left`, `lease ${T.dur(p.left)}`)))),
        v.others ? h('div', { class: 'vz-cap dim' }, `${v.others} held by other reservations; their leases end within ${T.dur(v.othersLeft)}`) : null);
    }
    return null;
  }

  /** Technical layer: the ReentrantLock + double check of databaseOccupancy, with the path this press took. */
  function fallbackCode(e) {
    const reuse = e.kind === 'local-reuse';
    const line = (n, text, mark, on) => h('li', { class: on ? 'on' : 'off' }, h('b', null, n), h('span', null, text), mark ? h('em', null, mark) : null);
    return h('div', { class: 'vz-code tk' },
      h('div', { class: 'vz-lab' }, 'databaseOccupancy(date): this request\'s path'),
      h('ol', null,
        line('1', 'databaseFallback fresh for date (< 1 s)?', reuse ? 'yes → return it' : 'no', true),
        line('2', 'databaseFallbackLock.lock()   ReentrantLock, this server only', null, !reuse),
        line('3', 'fresh now? (another thread may have stored it)', reuse ? null : 'no', !reuse),
        line('4', 'parkingSpaces.findOccupancy(date); store rows + nanoTime', null, !reuse),
        line('5', 'unlock()   finally', null, !reuse)),
      h('p', null, 'Many board requests on one server can miss at the same moment: the lock lets one thread query, the others wait and find its answer at step 3. Not simulated here: one request at a time, so step 3 never finds a new copy.'));
  }

  /** Technical layer: who is who. Client and thread ids are illustrative; user and permit ids come from the model. */
  function legend(ctx, w, view) {
    const holders = [];
    for (const k of Object.values(w.redis.keys)) {
      const hd = k.type === 'lock' ? k.holder : k.type === 'fairlock' ? lockHeld(k, w.t) : null;
      if (hd && !(ctx.reqs || []).some((r) => r.id === hd.id) && !holders.some((x) => x.id === hd.id)) holders.push(hd);
    }
    const permitOf = (id) => Object.entries(view.permitOwner).filter(([, r]) => r.id === id).map(([p]) => p).join(' ') || '—';
    const row = (who, setup) => {
      const d = ident(who);
      return h('tr', null, h('td', null, h('i', { class: 'vz-dot', style: `background:${color(who)}` }), who.label, h('small', null, d.userId != null ? ` user ${d.userId}` : setup ? ' (set up)' : '')),
        h('td', null, d.inst), h('td', null, d.client), h('td', null, d.thread), h('td', null, permitOf(who.id)));
    };
    return h('section', { class: 'vz-ids tk', 'aria-label': 'Identities' },
      h('table', null,
        h('thead', null, h('tr', null, h('th', null, 'User'), h('th', null, 'Instance'), h('th', null, 'Redisson client'), h('th', null, 'Thread'), h('th', null, 'Permit id'))),
        h('tbody', null, (ctx.reqs || []).map((r) => row(r, false)), holders.map((hd) => row(hd, true)))),
      h('ul', { class: 'vz-idx' },
        h('li', null, h('b', null, 'User'), ' the person (users.id); one user can send several requests.'),
        h('li', null, h('b', null, 'Instance'), ' the Cloud Run server that handles the request.'),
        h('li', null, h('b', null, 'Redisson client'), ' one per instance (a random UUID at startup); every lock owner on that instance starts with it.'),
        h('li', null, h('b', null, 'Thread'), ' the Java thread running the request; lock owner = "client : thread".'),
        h('li', null, h('b', null, 'Permit id'), ' a random id the semaphore makes for each permit; it names no user or thread.')),
      h('p', null, 'Client and thread ids are illustrative; user and permit ids come from the simulation.'));
  }

  /** Now / Requests / Next: who acts on this press, every request's state, and what the next press shows. */
  const PLACE = (id) => (id === 'redis' ? 'Redis' : id === 'pg' ? 'PostgreSQL' : /^b\d/.test(id) ? 'browser' : `server ${id}`);
  /**
   * Who is doing what. Plain layer: one compact row of request badges (the footer already names who acts now).
   * Technical layer: the "Now" line, one row per request with its server and a short note, and the next press.
   */
  function requestsBlock(ctx, tech) {
    const st = PW.seq && PW.seq.state && PW.seq.state();
    if (!st || st.kind !== 'seq' || !st.steps.length || !PW.SeqFocus) return null;
    const grs = PW.seq.groups();
    const gi = grs.findIndex((gr) => gr[gr.length - 1] === st.cur);
    const idxs = st.overview || gi < 0 ? [] : grs[gi];
    const F = PW.SeqFocus.states(st.steps, st.snaps, idxs, st.cur, { overview: st.overview });
    const out = h('section', { class: ['vz-now', !tech && 'plain'], 'aria-label': 'Requests' });
    if (tech && idxs.length) {
      const who = [...new Map(idxs.map((i) => [st.steps[i].req.id, st.steps[i].req])).values()];
      const to = new Set();
      const from = new Set();
      for (const i of idxs) {
        const s = st.steps[i];
        const a = s.actor === 'browser' ? 'b' : s.actor;
        from.add(a === 'b' ? 'browser' : PLACE(a));
        for (const m of s.moves || []) for (const x of [m.from, m.to]) { const nm = x === 'browser' ? 'browser' : PLACE(x); if (!from.has(nm)) to.add(nm); }
      }
      out.append(h('div', { class: 'vz-nowl' }, h('b', null, 'Now'), ...who.map((q) => h('i', { class: 'vz-dot', style: `background:${color(q)}` })),
        `${who.map((q) => q.label).join(', ')} · ${[...from].join(', ')}${to.size ? ` → ${[...to].join(', ')}` : ''}`));
    }
    // the small line adds only what the badge does not say: which lock a waiter waits for, what a worker did last
    const reqNote = (e) => (e.state === 'waiting' ? e.detail.replace(/^waiting in line #\d+ /, '')
      : e.state === 'notified' ? e.detail
        : e.state === 'working' && !/^holds /.test(e.short) ? e.detail : null);
    const rows = F.reqs.map((e) => h('li', { class: [`s-${e.state}`, e.now && 'now'], 'data-req': e.id, title: e.detail },
      h('i', { class: 'vz-dot', style: `background:${color(e.req)}` }), h('b', null, e.label), tech ? h('span', { class: 'vz-srv' }, `server ${e.inst}`) : null,
      h('em', null, e.state === 'active' ? 'now' : e.short), tech && reqNote(e) ? h('small', null, reqNote(e)) : null));
    for (const c of F.crashed) rows.push(h('li', { class: 's-crashed' }, h('i', { class: 'vz-dot', style: 'background:#7b889a' }), h('b', null, c.who.label),
      h('span', { class: 'vz-srv' }, `server ${c.who.inst}`), h('em', null, 'crashed'), tech ? h('small', null, `still holds ${c.what} until its lease ends`) : null));
    out.append(h('div', { class: 'vz-lab' }, st.overview ? 'Requests at the end' : 'Requests'), h('ul', { class: 'vz-reqs' }, rows));
    if (tech && !st.overview && gi < grs.length - 1) {
      const nx = grs[gi + 1];
      const s = st.steps[nx[nx.length - 1]];
      out.append(h('div', { class: 'vz-next' }, h('b', null, 'Next'), `${s.req.label}: ${s.say || s.title}`));
    }
    return out;
  }
  const fold = (title, cls, ...children) => h('details', { class: ['vz-fold', cls] }, h('summary', null, title), ...children);

  function render(el, ctx, w, prev, opts) {
    const view = viewOf(ctx);
    const now = items(ctx, w, view);
    const before = prev ? items(ctx, prev, view) : null;
    const sig = (it) => JSON.stringify([it.plain, it.tech]);
    const was = before ? Object.fromEntries(before.list.map((it) => [it.id, sig(it)])) : {};
    el.innerHTML = '';
    const evsOf = (it) => view.evs.filter((e) => e.item === it.id);
    const isChanged = (it) => !!before && was[it.id] !== sig(it);
    const isUsed = (it) => !isChanged(it) && evsOf(it).length > 0;
    const STORE = { redis: 'Redis', mem: 'Server memory', pg: 'PostgreSQL' };
    // technical layer, an item this press did not touch: its title and its keys only (the picture is in the plain layer)
    const KEY = /(?:\{parking:[^\s"}]+\}[^\s"]*|parking:[^\s"]+|redisson_[^\s"]+)/g;
    const brief = (it) => {
      const keys = [...new Set(it.tech.flatMap((x) => x.match(KEY) || []))];
      return h('section', { class: ['item', 'brief'], 'data-id': it.id }, h('h4', null, it.title),
        keys.length ? h('div', { class: 'vz-keys' }, ...keys.map((k) => h('code', null, k))) : null,
        fold('Values', 'val-f', h('ul', { class: 'tk code' }, it.tech.map((x) => h('li', null, x)))));
    };
    const item = (it, tag) => {
      const evs = evsOf(it);
      const fb = opts.tech && evs.find((e) => e.kind === 'local-reuse' || e.kind === 'local-query');
      const queries = it.viz && it.viz.kind === 'local'
        ? view.steps.filter((s, i) => i <= view.upto && s.req.inst === it.viz.inst && ((s.branch === 'd.fallback' && s.result === 'query') || (s.branch === 'd.reload' && s.result === 'yes'))).length : null;
      return h('section', { class: ['item', tag === 'changed' && 'chg', tag === 'used' && 'used'], 'data-id': it.id },
        h('h4', null, it.title, tag ? h('em', null, `${tag} · ${STORE[it.group]}`) : null),
        evs.length ? h('ul', { class: 'vz-evs' }, evs.map((e) => h('li', { class: [`t-${e.tone}`, e.pub && 'pub'] },
          both(e.plain, e.tech), e.pub ? h('span', { class: 'tk vz-pub' }, `message "${e.pub.message}" to ${e.pub.to.label} (server ${e.pub.to.inst}, thread ${ident(e.pub.to).thread})`) : null))) : null,
        widget(it, view),
        it.permits && !it.viz ? h('div', { class: 'slots', 'aria-hidden': 'true' }, Array.from({ length: it.permits.n }, (_, i) => h('i', { class: i < it.permits.n - it.permits.free ? 'on' : null }))) : null,
        queries != null ? h('div', { class: 'vz-cap' }, `Board queries to PostgreSQL from server ${it.viz.inst} so far: ${queries}`) : null,
        it.plain.length ? h('ul', { class: 'pl' }, it.plain.map((x) => h('li', null, x))) : null,
        h('ul', { class: 'tk code' }, it.tech.map((x) => h('li', null, x))),
        fb ? fallbackCode(fb) : null,
        opts.tech && it.why ? fold('Why it works this way', 'why-f', h('p', { class: 'why' }, it.why)) : null);
    };
    // plain layer: the header status lines already say who acts, waits or is done; the panel stays as before
    const reqBlock = opts.tech ? requestsBlock(ctx, true) : null;
    if (reqBlock) el.append(reqBlock);
    if (opts.tech && ctx.reqs) el.append(fold('Who is who: User, Instance, Redisson client, Thread, Permit id', 'ids-f', legend(ctx, w, view)));
    // what this step changed comes first, then what it only used (a lock it tried, a copy it read); the rest follows
    const changedList = now.list.filter(isChanged);
    const usedList = now.list.filter(isUsed);
    if (changedList.length || usedList.length) {
      el.append(h('h3', { class: 'sec' }, changedList.length ? 'Changed by this step' : 'Used by this step'));
      for (const it of changedList) el.append(item(it, 'changed'));
      for (const it of usedList) el.append(item(it, 'used'));
    }
    const top = changedList.length + usedList.length;
    const sec = (group, title, note) => {
      const list = now.list.filter((it) => it.group === group && !isChanged(it) && !isUsed(it));
      if (!list.length && !note) return;
      const head = h('h3', { class: ['sec', note && 'bad'] }, top && !note ? `${title}: unchanged` : title, note ? h('small', null, note) : null);
      // technical layer: Redis and server memory that this press did not touch show their keys only; unchanged
      // PostgreSQL tables are folded away (one click opens them)
      if (opts.tech && !note && list.length) {
        if (group === 'pg') { el.append(fold(`${title}: ${top ? 'unchanged' : 'tables'} (${list.length})`, 'unch-f', ...list.map((it) => item(it, null)))); return; }
        el.append(head);
        for (const it of list) el.append(brief(it));
        return;
      }
      el.append(head);
      for (const it of list) el.append(item(it, null));
    };
    sec('redis', 'Redis', now.redisNote);
    sec('mem', 'Server memory', null);
    sec('pg', 'PostgreSQL', now.pgNote);
  }

  Object.assign(ST, { context, items, render });
  PW.SeqViz = { events, permitOwners, ident, items, context };
})(globalThis);
