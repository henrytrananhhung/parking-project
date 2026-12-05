/*
 * Sequence page v2 only: a small Redis-level model for the interactive Redis demos of chapter 2.
 *
 * Why a second model: the shared simulation (js/model/stores.js) is app-level. It keeps a lock holder, a queue and
 * a permit map, which is all the diagrams need, but it has no keys, no channels and no Lua script details. The
 * demos show the Redis structures themselves, so this file follows the Redisson 4.8.0 Lua scripts step by step:
 *   RedissonFairLock   tryLockInnerAsync, acquireFailedAsync, unlockInnerAsync      (fair space lock)
 *   RedissonLock       tryLockInnerAsync, unlockInnerAsync                          (reload lock)
 *   RedissonPermitExpirableSemaphore  trySetPermits, tryAcquireAsync, tryReleaseAsync (reservation permits)
 *   ReservationStateCache  HMGET / HMSET / PEXPIREAT / final                        (reservation cache)
 * Tests (tests/model/sequence-v2-demos.test.mjs) cross-check it with the shared model and the 3B FIFO run.
 * Known differences of the shared model are listed there and in the README; nothing in the shared model changes.
 *
 * A store: { t, keys: { name: { type: 'hash'|'list'|'zset'|'string', v, at } }, subs: { channel: [who] } }
 *   at = absolute expiry time (PEXPIRE / PEXPIREAT), or null.
 * Every operation returns { ret, cmds: [text], pubs: [{ channel, message, receivers }] } and changes the store in place.
 */
(function (g) {
  'use strict';
  const PW = g.PW;

  const create = (t = 0) => ({ t, keys: {}, subs: {} });
  const clone = (S) => JSON.parse(JSON.stringify(S));

  /** Keys whose PEXPIRE time has passed are gone (Redis expires them; reads never see them). */
  function expire(S, t) {
    if (t != null) S.t = t;
    const gone = [];
    for (const [k, v] of Object.entries(S.keys)) if (v.at != null && v.at <= S.t) { delete S.keys[k]; gone.push(k); }
    return gone;
  }
  const get = (S, name) => {
    const k = S.keys[name];
    return k && (k.at == null || k.at > S.t) ? k : null;
  };
  const exists = (S, name) => !!get(S, name);
  const pttl = (S, name) => {
    const k = get(S, name);
    return !k ? -2 : k.at == null ? -1 : k.at - S.t;
  };
  /** Redis deletes a hash, list or sorted set when its last element goes. */
  function tidy(S, name) {
    const k = S.keys[name];
    if (!k) return;
    const n = k.type === 'list' ? k.v.length : k.type === 'hash' || k.type === 'zset' ? Object.keys(k.v).length : 1;
    if (!n) delete S.keys[name];
  }
  const ensure = (S, name, type) => {
    let k = get(S, name);
    if (!k) k = S.keys[name] = { type, v: type === 'list' ? [] : type === 'string' ? '0' : {}, at: null };
    return k;
  };
  function publish(S, channel, message) {
    const receivers = (S.subs[channel] || []).slice();
    return { channel, message: String(message), receivers };
  }
  const subscribe = (S, channel, who) => {
    const list = (S.subs[channel] = S.subs[channel] || []);
    if (!list.includes(who)) list.push(who);
  };
  const unsubscribe = (S, channel, who) => {
    if (!S.subs[channel]) return;
    S.subs[channel] = S.subs[channel].filter((x) => x !== who);
    if (!S.subs[channel].length) delete S.subs[channel];
  };
  /** A client that disappears (crash) loses every subscription with its connection. */
  const dropClient = (S, who) => { for (const ch of Object.keys(S.subs)) unsubscribe(S, ch, who); };

  // ------------------------------------------------------------------------------------------- fair lock
  /** Redisson key names of a fair lock (prefixName wraps the lock name in {} for cluster hash slots). */
  const fairNames = (name) => ({
    lock: name, queue: `redisson_lock_queue:{${name}}`, timeout: `redisson_lock_timeout:{${name}}`,
    channel: `redisson_lock__channel:{${name}}`, latch: (requestId) => `redisson_unlock_latch:{${name}}:${requestId}`,
  });
  const ownChannel = (name, owner) => `${fairNames(name).channel}:${owner}`;

  /** Head-only stale cleanup, run first by the acquire and unlock scripts: drop waiters whose score has passed. */
  function fairStale(S, N, cmds) {
    const dropped = [];
    for (;;) {
      const q = get(S, N.queue);
      const head = q && q.v[0];
      if (head == null) break;
      const z = get(S, N.timeout);
      const score = z ? z.v[head] : undefined;
      if (score != null && score > S.t) break;
      if (z) { delete z.v[head]; tidy(S, N.timeout); }
      q.v.shift();
      tidy(S, N.queue);
      dropped.push(head);
      cmds.push(`ZREM ${N.timeout} "${head}"; LPOP ${N.queue}   (stale: score ${score} ≤ now ${S.t})`);
    }
    return dropped;
  }

  /**
   * RedissonFairLock.tryLockInnerAsync (wait > 0). ret: null = acquired (or re-entered), else a ttl in ms:
   * the holder's PTTL (already queued) or the time until the waiter ahead is cleaned up (new waiter).
   */
  function fairTryLock(S, name, owner, waitMs, leaseMs) {
    const N = fairNames(name);
    const cmds = [];
    const stale = fairStale(S, N, cmds);
    const q = get(S, N.queue);
    if (!exists(S, N.lock) && (!q || q.v[0] === owner)) {
      if (q) { q.v.shift(); tidy(S, N.queue); cmds.push(`LPOP ${N.queue}`); }
      const z = get(S, N.timeout);
      const lowered = {};
      if (z) {
        if (owner in z.v) { delete z.v[owner]; cmds.push(`ZREM ${N.timeout} "${owner}"`); }
        for (const m of Object.keys(z.v)) {
          lowered[m] = [z.v[m], z.v[m] - waitMs];
          z.v[m] -= waitMs;
          cmds.push(`ZINCRBY ${N.timeout} -${waitMs} "${m}"`);
        }
        tidy(S, N.timeout);
      }
      const h = ensure(S, N.lock, 'hash');
      h.v[owner] = 1;
      h.at = S.t + leaseMs;
      cmds.push(`HSET ${N.lock} "${owner}" 1`, `PEXPIRE ${N.lock} ${leaseMs}`);
      return { ret: null, kind: 'acquired', cmds, pubs: [], stale, lowered };
    }
    const h = get(S, N.lock);
    if (h && owner in h.v) {
      h.v[owner] += 1;
      h.at = S.t + leaseMs;
      cmds.push(`HINCRBY ${N.lock} "${owner}" 1`, `PEXPIRE ${N.lock} ${leaseMs}`);
      return { ret: null, kind: 'reentered', cmds, pubs: [], stale };
    }
    const z0 = get(S, N.timeout);
    if (z0 && owner in z0.v) {
      const ttl = Math.max(0, pttl(S, N.lock));
      cmds.push(`ZSCORE ${N.timeout} "${owner}" → queued already; PTTL ${N.lock} → ${ttl}`);
      return { ret: ttl, kind: 'still-queued', cmds, pubs: [], stale };
    }
    const last = q ? q.v[q.v.length - 1] : null;
    const lastScore = last != null && last !== owner && z0 ? z0.v[last] : undefined;
    const ttl = lastScore != null ? lastScore - S.t : pttl(S, N.lock);
    const score = ttl + waitMs + S.t;
    const z = ensure(S, N.timeout, 'zset');
    const added = !(owner in z.v);
    z.v[owner] = score;
    if (added) ensure(S, N.queue, 'list').v.push(owner);
    cmds.push(lastScore != null ? `ttl = ZSCORE(last waiter) ${lastScore} − now ${S.t} = ${ttl}` : `ttl = PTTL ${N.lock} = ${ttl}`,
      `ZADD ${N.timeout} ${score} "${owner}"   (ttl + wait ${waitMs} + now)`, `RPUSH ${N.queue} "${owner}"`);
    return { ret: ttl, kind: 'queued', cmds, pubs: [], stale, score, calc: { ttl, wait: waitMs, now: S.t, score, from: lastScore != null ? 'last' : 'lease', last } };
  }

  /** RedissonFairLock.acquireFailedAsync: the caller's own wait ended. Waiters behind it get −wait; it leaves. */
  function fairAcquireFailed(S, name, owner, waitMs) {
    const N = fairNames(name);
    const cmds = [];
    const q = get(S, N.queue);
    const z = get(S, N.timeout);
    const lowered = {};
    if (q && z) {
      const i = q.v.indexOf(owner);
      if (i >= 0) for (const m of q.v.slice(i + 1)) if (m in z.v) {
        lowered[m] = [z.v[m], z.v[m] - waitMs];
        z.v[m] -= waitMs;
        cmds.push(`ZINCRBY ${N.timeout} -${waitMs} "${m}"`);
      }
    }
    if (z && owner in z.v) { delete z.v[owner]; tidy(S, N.timeout); }
    if (q) { q.v = q.v.filter((x) => x !== owner); tidy(S, N.queue); }
    cmds.push(`ZREM ${N.timeout} "${owner}"`, `LREM ${N.queue} 0 "${owner}"`);
    return { ret: null, cmds, pubs: [], lowered };
  }

  /**
   * RedissonFairLock.unlockInnerAsync. ret: 1 released (or nothing to release), 0 still held (re-entry),
   * null = not the owner (Redisson throws IllegalMonitorStateException). The latch key is set for the length of
   * the call (PX = (timeout + retryDelay) × retryAttempts) and deleted right after it: it is never left behind.
   */
  function fairUnlock(S, name, owner, leaseMs, requestId, latchMs) {
    const N = fairNames(name);
    const cmds = [];
    const pubs = [];
    const stale = fairStale(S, N, cmds);
    const notify = () => {
      const q = get(S, N.queue);
      const next = q && q.v[0];
      if (next != null) {
        const ch = ownChannel(name, next);
        pubs.push(publish(S, ch, 0));
        cmds.push(`PUBLISH ${ch} 0`);
      }
      return next;
    };
    const latch = (v) => cmds.push(`SET ${N.latch(requestId)} ${v} PX ${latchMs}   (deleted again when the call ends)`);
    if (!exists(S, N.lock)) {
      const next = notify();
      latch(1);
      return { ret: 1, kind: 'absent', cmds, pubs, stale, next };
    }
    const h = get(S, N.lock);
    if (!(owner in h.v)) {
      cmds.push(`HEXISTS ${N.lock} "${owner}" → 0`);
      return { ret: null, kind: 'not-owner', cmds, pubs, stale };
    }
    h.v[owner] -= 1;
    cmds.push(`HINCRBY ${N.lock} "${owner}" -1 → ${h.v[owner]}`);
    if (h.v[owner] > 0) {
      h.at = S.t + leaseMs;
      cmds.push(`PEXPIRE ${N.lock} ${leaseMs}`);
      latch(0);
      return { ret: 0, kind: 'still-held', cmds, pubs, stale };
    }
    delete S.keys[N.lock];
    cmds.push(`DEL ${N.lock}`);
    latch(1);
    const next = notify();
    return { ret: 1, kind: 'released', cmds, pubs, stale, next };
  }

  // ------------------------------------------------------------------------------------------- plain lock
  /** RedissonLock.tryLockInnerAsync: free or mine → HINCRBY + PEXPIRE (null); else the holder's PTTL. */
  function plainTryLock(S, name, owner, leaseMs) {
    const cmds = [];
    const h = get(S, name);
    if (!h || owner in h.v) {
      const k = ensure(S, name, 'hash');
      k.v[owner] = (k.v[owner] || 0) + 1;
      k.at = S.t + leaseMs;
      cmds.push(`HINCRBY ${name} "${owner}" 1`, `PEXPIRE ${name} ${leaseMs}`);
      return { ret: null, kind: 'acquired', cmds, pubs: [] };
    }
    const ttl = pttl(S, name);
    cmds.push(`PTTL ${name} → ${ttl}`);
    return { ret: ttl, kind: 'busy', cmds, pubs: [] };
  }
  /** tryLock(waitTime 0, lease): one attempt. With no time left Redisson neither subscribes nor waits. */
  function plainTryLockNoWait(S, name, owner, leaseMs) {
    const r = plainTryLock(S, name, owner, leaseMs);
    return Object.assign(r, { ok: r.ret === null, subscribed: false });
  }
  /** RedissonLock.unlockInnerAsync: last hold → DEL + PUBLISH 0 to redisson_lock__channel:{name}. */
  function plainUnlock(S, name, owner, leaseMs, requestId, latchMs) {
    const cmds = [];
    const pubs = [];
    const latchKey = `redisson_unlock_latch:{${name}}:${requestId}`;
    const h = get(S, name);
    if (!h || !(owner in h.v)) {
      cmds.push(`HEXISTS ${name} "${owner}" → 0`);
      return { ret: null, kind: 'not-owner', cmds, pubs };
    }
    h.v[owner] -= 1;
    if (h.v[owner] > 0) {
      h.at = S.t + leaseMs;
      cmds.push(`HINCRBY ${name} "${owner}" -1`, `PEXPIRE ${name} ${leaseMs}`, `SET ${latchKey} 0 PX ${latchMs}`);
      return { ret: 0, kind: 'still-held', cmds, pubs };
    }
    delete S.keys[name];
    const ch = `redisson_lock__channel:{${name}}`;
    pubs.push(publish(S, ch, 0));
    cmds.push(`HINCRBY ${name} "${owner}" -1 → 0`, `DEL ${name}`, `PUBLISH ${ch} 0`, `SET ${latchKey} 1 PX ${latchMs}   (deleted again when the call ends)`);
    return { ret: 1, kind: 'released', cmds, pubs };
  }

  // ------------------------------------------------------------------------------------------- permits
  const semNames = (name) => ({ value: name, timeout: `{${name}}:timeout`, channel: `redisson_sc:{${name}}` });

  /** trySetPermits: SET the counter only if it is missing (then PUBLISH the value). ret true = created. */
  function semTrySetPermits(S, name, n) {
    const N = semNames(name);
    if (exists(S, N.value)) return { ret: false, cmds: [`GET ${N.value} → exists: no change`], pubs: [] };
    S.keys[N.value] = { type: 'string', v: String(n), at: null };
    return { ret: true, cmds: [`SET ${N.value} ${n}`, `PUBLISH ${N.channel} ${n}`], pubs: [publish(S, N.channel, n)] };
  }

  /**
   * RPermitExpirableSemaphore.tryAcquireAsync for the given ids (one per permit asked for). First returns at most
   * ids.length ended permits (ZRANGEBYSCORE 0..now LIMIT 0 n → ZREM + INCRBY + PUBLISH), then takes the permits if
   * enough are free. ret: the ids, or { nearest } (the earliest lease end), or null when nothing is held at all.
   */
  function semTryAcquire(S, name, ids, leaseMs) {
    const N = semNames(name);
    const cmds = [];
    const pubs = [];
    const z = get(S, N.timeout);
    const ended = z ? Object.entries(z.v).filter(([, at]) => at <= S.t).sort((a, b) => a[1] - b[1]).slice(0, ids.length).map(([id]) => id) : [];
    cmds.push(`ZRANGEBYSCORE ${N.timeout} 0 ${S.t} LIMIT 0 ${ids.length} → ${ended.length ? ended.map((x) => `"${x}"`).join(' ') : '(empty)'}`);
    if (ended.length) {
      for (const id of ended) delete z.v[id];
      tidy(S, N.timeout);
      const k = ensure(S, N.value, 'string');
      k.v = String(Number(k.v) + ended.length);
      cmds.push(`ZREM ${N.timeout} ${ended.map((x) => `"${x}"`).join(' ')}`, `INCRBY ${N.value} ${ended.length} → ${k.v}`);
      if (Number(k.v) > 0) { pubs.push(publish(S, N.channel, k.v)); cmds.push(`PUBLISH ${N.channel} ${k.v}`); }
    }
    const k = get(S, N.value);
    if (k && Number(k.v) >= ids.length) {
      k.v = String(Number(k.v) - ids.length);
      const zz = ensure(S, N.timeout, 'zset');
      for (const id of ids) zz.v[id] = S.t + leaseMs;
      cmds.push(`DECRBY ${N.value} ${ids.length} → ${k.v}`, ...ids.map((id) => `ZADD ${N.timeout} ${S.t + leaseMs} "${id}"`));
      return { ret: ids.slice(), cmds, pubs, reclaimed: ended };
    }
    const z2 = get(S, N.timeout);
    const nearest = z2 ? Math.min(...Object.values(z2.v)) : null;
    cmds.push(nearest != null ? `none free: ZRANGE ${N.timeout} 0 0 WITHSCORES → ${nearest}` : 'none free, none held');
    return { ret: nearest != null ? { nearest } : null, cmds, pubs, reclaimed: ended };
  }

  /** tryReleaseAsync: ZREM the id; if it was there, INCRBY 1 and PUBLISH the new value. ret false if it had ended. */
  function semTryRelease(S, name, id) {
    const N = semNames(name);
    const z = get(S, N.timeout);
    const at = z ? z.v[id] : undefined;
    if (at == null) return { ret: false, counted: false, cmds: [`ZREM ${N.timeout} "${id}" → 0 (not there)`], pubs: [] };
    delete z.v[id];
    tidy(S, N.timeout);
    const k = ensure(S, N.value, 'string');
    k.v = String(Number(k.v) + 1);
    const pubs = [publish(S, N.channel, k.v)];
    return { ret: at > S.t, counted: true, cmds: [`ZREM ${N.timeout} "${id}" → 1`, `INCRBY ${N.value} 1 → ${k.v}`, `PUBLISH ${N.channel} ${k.v}`], pubs };
  }

  // ------------------------------------------------------------------------------------------- reservation cache
  function hmget(S, name, fields) {
    const h = get(S, name);
    const out = fields.map((f) => (h && f in h.v ? h.v[f] : null));
    return { ret: out, cmds: [`HMGET ${name} ${fields.join(' ')} → ${out.map((x) => (x == null ? '(nil)' : `"${x}"`)).join(', ')}`], pubs: [] };
  }
  /** HMSET (merge: fields not named are kept) + PEXPIREAT. fail = the write is refused (RedisException). */
  function hmset(S, name, values, expireAt, fail) {
    const list = Object.entries(values).map(([f, v]) => `${f} "${v}"`).join(' ');
    if (fail) return { ret: false, cmds: [`HMSET ${name} ${list} → RedisException (logged, not retried)`], pubs: [] };
    const h = ensure(S, name, 'hash');
    Object.assign(h.v, values);
    const cmds = [`HMSET ${name} ${list}`];
    if (expireAt != null) { h.at = expireAt; cmds.push(`PEXPIREAT ${name} ${expireAt}`); }
    return { ret: true, cmds, pubs: [] };
  }

  PW.RedisV2 = {
    create, clone, expire, get, pttl, exists, subscribe, unsubscribe, dropClient, publish,
    fairNames, ownChannel, fairTryLock, fairAcquireFailed, fairUnlock,
    plainTryLock, plainTryLockNoWait, plainUnlock,
    semNames, semTrySetPermits, semTryAcquire, semTryRelease,
    hmget, hmset,
    /** Unlock latch PX: (timeout 500 ms + retryDelay 100 ms) × retryAttempts 3 (Redisson config, application.yaml). */
    LATCH_MS: (500 + 100) * 3,
  };
})(globalThis);
