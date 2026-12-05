/*
 * Sequence page v2 only: four interactive Redis demos in chapter 2, each right after the slide it explains.
 *   Cache demo      after "Redis: the reservation"      reservation cache HASH (s:/v:, complete, final)
 *   Fair-lock demo  after "Redis: lock and waiting line" HASH + LIST + ZSET + one Pub/Sub channel per waiter
 *   Reload demo     after the fair-lock demo            plain RLock, tryLock(0, 10 s): no LIST, no ZSET, no waiting
 *   Permits demo    after "Redis: permits"              STRING counter + ZSET of permit ids + one channel
 * Each demo is a list of frames, one Redis operation each, computed by PW.RedisV2 (the Lua scripts of Redisson
 * 4.8.0). A frame keeps the Redis state before and after, the callers, the Pub/Sub message and the text.
 * The fair-lock main example takes its times from the 3B "Queue order (FIFO)" run, so its values equal that run.
 * Times are shown on a relative clock that starts at 0 s (illustrative); the actual values are in an expandable box.
 *
 * Controls: each demo has its own Previous / Next / Reset / Play buttons and example tabs. On a demo slide the arrow
 * keys step the demo first; at the last step → moves to the next slide (at the first, ← to the previous one).
 * The footer buttons always move between slides. Nothing in the shared player or the shared chapters file changes:
 * this file adds slides to PW.SeqChapters and replaces two slide renderers, as v2-state.js extends PW.SeqState.
 */
(function (g) {
  'use strict';
  const PW = g.PW;
  const RV = PW.RedisV2;
  const C = PW.C;
  const T = PW.time;
  const W = PW.World;
  const R = PW.Redis;

  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const secs = (ms) => `${Math.round(ms / 1000)} s`;
  const pl = (x) => `<span class="pl">${x}</span>`;
  const tk = (x) => `<span class="tk">${x}</span>`;
  const both = (plain, tech) => pl(plain) + tk(tech);
  const V = (text) => ({ kind: 'verified', text });
  const I = (text) => ({ kind: 'impl', text });
  const EXD = { kind: 'example', text: 'Times are illustrative, on a relative clock from 0 s; the Redis operations follow the Redisson 4.8.0 scripts' };

  // ------------------------------------------------------------------------------------------- people
  const PEOPLE = {
    Alice: { label: 'Alice', user: 1, inst: 'A', id: 'r1' }, Bob: { label: 'Bob', user: 2, inst: 'B', id: 'r2' },
    Carol: { label: 'Carol', user: 3, inst: 'C', id: 'r3' }, Dan: { label: 'Dan', user: 4, inst: 'C', id: 'r9' },
    Eve: { label: 'Eve', user: 0, inst: 'B', id: 'r5' },
  };
  const ownerOf = (p) => PW.SeqState.owner(p);
  const tok = (p, extra) => `<span class="tok u${p.user}">${esc(p.label)}${extra ? ` <small>${esc(extra)}</small>` : ''}</span>`;

  // ------------------------------------------------------------------------------------------- the FIFO run
  let fifoMemo = null;
  /** The 3B "Queue order (FIFO)" run: when each lock operation happened (ms after the first click) and who it was. */
  function fifoRun() {
    if (fifoMemo) return fifoMemo;
    const sc = PW.seqScenario('fifo');
    const w = sc.setup();
    const specs = sc.specs(w);
    const w0 = PW.clone(w);
    const sched = PW.Sched(w, specs);
    const steps = [];
    for (let s = sched.next(); s; s = sched.next()) steps.push(s);
    const at = (label, branch, result) => {
      const s = steps.find((x) => x.req.label === label && x.branch === branch && (result == null || x.result === result));
      return s ? s.t - w0.t : null;
    };
    const reqs = Object.fromEntries([...new Map(steps.map((s) => [s.req.label, s.req])).values()].map((r) => [r.label, r]));
    fifoMemo = {
      t0: w0.t, date: W.targetDate(w0), name: R.lockName(W.targetDate(w0), 15), reqs,
      t: {
        bob: at('Bob', 'r.lock', 'acquired'), alice: at('Alice', 'r.lock', 'queued'), carol: at('Carol', 'r.lock', 'queued'),
        bobOff: at('Bob', 'r.unlock'), aliceOn: at('Alice', 'r.lock', 'acquired'), aliceOff: at('Alice', 'r.unlock'), carolOn: at('Carol', 'r.lock', 'acquired'),
      },
    };
    return fifoMemo;
  }

  // ------------------------------------------------------------------------------------------- frames
  /**
   * A demo: frames in tracks (the main example and the extra cases). Each frame: { track, title, tag, t, before,
   * after, r, callers, pub, subs, what, why, result, cmds, calc, atomic, explain, path }.
   */
  function builder(t0) {
    const frames = [];
    let S = RV.create(0);
    return {
      get S() { return S; },
      set S(v) { S = v; },
      frames,
      /** One frame: fn runs the Redis operation on the store (or nothing: an explanatory frame). */
      op(track, t, f, fn) {
        const before = RV.clone(S);
        if (t != null) RV.expire(S, t);
        const r = fn ? fn(S) : null;
        const fr = Object.assign({ track, t: S.t, before, after: RV.clone(S), r, subs: RV.clone(S.subs) }, typeof f === 'function' ? f(r) : f);
        if (fr.cmds == null) fr.cmds = r ? r.cmds : [];
        if (fr.start) fr.before = fr.after;
        fr.t0 = t0;
        frames.push(fr);
        return r;
      },
      /** Start a new track from an empty store at time 0. */
      reset() { S = RV.create(0); },
    };
  }

  // ------------------------------------------------------------------------------------------- 1. fair lock
  function fairDemo() {
    const run = fifoRun();
    const name = run.name;
    const N = RV.fairNames(name);
    const WAIT = C.lockWaitMs;
    const LEASE = C.lockLeaseMs;
    const own = { Alice: ownerOf(run.reqs.Alice), Bob: ownerOf(run.reqs.Bob), Carol: ownerOf(run.reqs.Carol), Dan: ownerOf(PEOPLE.Dan) };
    const people = { Alice: Object.assign({}, PEOPLE.Alice, run.reqs.Alice && { inst: run.reqs.Alice.inst }), Bob: Object.assign({}, PEOPLE.Bob, { inst: run.reqs.Bob.inst }), Carol: Object.assign({}, PEOPLE.Carol, { inst: run.reqs.Carol.inst }), Dan: PEOPLE.Dan };
    const byOwner = Object.fromEntries(Object.entries(own).map(([k, v]) => [v, people[k]]));
    const B = builder(run.t0);
    const t = run.t;
    const sub = (S, who) => RV.subscribe(S, RV.ownChannel(name, own[who]), people[who].inst);
    const unsub = (S, who) => RV.unsubscribe(S, RV.ownChannel(name, own[who]), people[who].inst);
    // a caller in the lane: [who, state, text, limit end (own wait), lease end]
    const cl = (who, st, text, limit, lease) => ({ p: people[who], st, text, limit, lease });
    const lim = (arrive) => arrive + WAIT;
    const scoreCalc = (r, who) => (r && r.calc ? {
      who,
      lines: r.calc.from === 'lease'
        ? [`ttl = PTTL of the lock key = ${r.calc.ttl} ms (time left on the lease)`, `score = ttl + wait + now = ${r.calc.ttl} + ${r.calc.wait} + ${r.calc.now} = ${r.calc.score} ms`]
        : [`ttl = score of the last waiter − now = ${r.calc.ttl + r.calc.now} − ${r.calc.now} = ${r.calc.ttl} ms`, `score = ttl + wait + now = ${r.calc.ttl} + ${r.calc.wait} + ${r.calc.now} = ${r.calc.score} ms`],
      shown: `${who}: ${secs(r.calc.score)}`,
    } : null);

    // ---- main: Bob, Alice, Carol (times from the FIFO run)
    const M = 'main';
    B.op(M, 0, {
      tag: 'Lock free', title: 'The lock is free',
      callers: [cl('Bob', 'none', 'not here yet'), cl('Alice', 'none', 'not here yet'), cl('Carol', 'none', 'not here yet')],
      what: 'Nobody holds space 15\'s lock and nobody waits. No lock key exists in Redis yet.',
      why: 'Redisson creates its keys only when needed, and Redis deletes a key when it becomes empty.',
      result: 'The first request to reach Redis takes the lock at once.',
      explain: true,
    });
    B.op(M, t.bob, (r) => ({
      tag: 'Bob locks', title: 'Bob\'s request takes the lock',
      callers: [cl('Bob', 'hold', 'holds the lock', null, r && t.bob + LEASE), cl('Alice', 'none', 'on the way'), cl('Carol', 'none', 'on the way')],
      what: 'Bob\'s request (server B) asks for the lock. Nobody holds it and nobody waits, so it gets it at once.',
      why: 'Bob\'s request reached Redis first. Alice clicked first, but her request arrived a few milliseconds later.',
      result: `The lock HASH holds Bob's request (count 1). Its lease ends at ${secs(t.bob + LEASE)}: if server B died, Redis would delete the key then.`,
      call: 'tryLock(wait 10 s, lease 20 s) → true',
    }), (S) => RV.fairTryLock(S, name, own.Bob, WAIT, LEASE));
    B.op(M, t.alice, (r) => ({
      tag: 'Alice waits', title: 'Alice joins the waiting line',
      callers: [cl('Bob', 'hold', 'holds the lock', null, t.bob + LEASE), cl('Alice', 'wait', 'waiting #1', lim(t.alice)), cl('Carol', 'none', 'on the way')],
      what: `The lock is taken. Alice's request goes to the end of the line (LIST) and gets a cleanup time in the ZSET: ${secs(r.score)}.`,
      why: `Cleanup time = when Bob's lease ends (${secs(t.bob + LEASE)}) + 10 s. Redis uses it only to remove Alice's entry if her server disappears.`,
      result: `Alice waits. Her own limit is separate: she gives up at ${secs(lim(t.alice))} with 503. Her server now listens on her own channel.`,
      call: `tryLock → ttl ${r.ret} ms (not acquired); then SUBSCRIBE to her own channel`, calc: scoreCalc(r, 'Alice'),
    }), (S) => { const r = RV.fairTryLock(S, name, own.Alice, WAIT, LEASE); sub(S, 'Alice'); r.cmds.push(`SUBSCRIBE ${RV.ownChannel(name, own.Alice)}   (after the script, from server ${people.Alice.inst})`); return r; });
    B.op(M, t.carol, (r) => ({
      tag: 'Carol waits', title: 'Carol joins behind Alice',
      callers: [cl('Bob', 'hold', 'holds the lock', null, t.bob + LEASE), cl('Alice', 'wait', 'waiting #1', lim(t.alice)), cl('Carol', 'wait', 'waiting #2', lim(t.carol))],
      what: `Carol's request also finds the lock taken. She joins behind Alice; her cleanup time is ${secs(r.score)}.`,
      why: 'Cleanup time = the cleanup time of the waiter ahead (Alice, 30 s) + 10 s. The line follows arrival order at Redis (FIFO).',
      result: `Line: Alice, then Carol. Carol's own limit: she gives up at ${secs(lim(t.carol))}.`,
      call: `tryLock → ttl ${r.ret} ms (not acquired); then SUBSCRIBE to her own channel`, calc: scoreCalc(r, 'Carol'),
    }), (S) => { const r = RV.fairTryLock(S, name, own.Carol, WAIT, LEASE); sub(S, 'Carol'); r.cmds.push(`SUBSCRIBE ${RV.ownChannel(name, own.Carol)}   (after the script, from server ${people.Carol.inst})`); return r; });
    // Bob unlocks: one atomic script (DEL + PUBLISH), explained in two parts
    let unlockR = null;
    B.op(M, t.bobOff, (r) => ({
      tag: 'Bob unlocks', title: 'Bob\'s request releases the lock',
      callers: [cl('Bob', 'done', 'released (409: not enough money)'), cl('Alice', 'wait', 'waiting #1', lim(t.alice)), cl('Carol', 'wait', 'waiting #2', lim(t.carol))],
      what: 'Bob\'s booking failed (not enough money) and was rolled back. His request releases the lock: Redis deletes the lock key.',
      why: 'Unlock checks that Bob\'s request is the owner, then deletes the key. The line and the cleanup times stay as they are.',
      result: 'The lock is free, but nobody has it yet. Part 2 of the same script tells the first in line.',
      atomic: [1, 2], call: 'unlock() → lock key deleted', cmds: r.cmds.filter((c) => !c.startsWith('PUBLISH')),
    }), (S) => (unlockR = RV.fairUnlock(S, name, own.Bob, LEASE, 'req-b1', RV.LATCH_MS)));
    B.op(M, null, () => ({
      tag: 'Message to Alice', title: 'Redisson tells Alice: "try now"',
      callers: [cl('Bob', 'done', 'released (409: not enough money)'), cl('Alice', 'notified', 'message received', lim(t.alice)), cl('Carol', 'wait', 'waiting #2', lim(t.carol))],
      pub: unlockR.pubs[0], pubTo: 'Alice',
      what: 'In the same script, Redis publishes the message "0" on Alice\'s own channel. Alice is first in line.',
      why: 'Only the first in line is told. Carol\'s channel gets nothing, so her server keeps waiting quietly.',
      result: 'A message gives no ownership. The lock is still free until Alice\'s request takes it.',
      atomic: [2, 2], call: `PUBLISH … 0 → ${unlockR.pubs[0].receivers.length} receiver`, cmds: unlockR.cmds.filter((c) => c.startsWith('PUBLISH')),
    }));
    B.op(M, t.aliceOn, {
      tag: 'Alice retries', title: 'Alice\'s server wakes her request',
      callers: [cl('Bob', 'done', 'released'), cl('Alice', 'run', 'tries again', lim(t.alice)), cl('Carol', 'wait', 'waiting #2', lim(t.carol))],
      what: 'Alice\'s server receives "0" and wakes her request, which runs the acquire script again.',
      why: 'A message only says "try now". Only the script can take the lock, so a late or lost message can never give two requests the lock.',
      result: 'Next: the script checks that the lock is free and that Alice is first in line.',
      call: 'latch released → tryAcquire again', explain: true,
    });
    B.op(M, null, (r) => ({
      tag: 'Alice locks', title: 'Alice takes the lock and leaves the line',
      callers: [cl('Bob', 'done', 'released'), cl('Alice', 'hold', 'holds the lock', null, t.aliceOn + LEASE), cl('Carol', 'wait', 'waiting #1', lim(t.carol))],
      what: `Alice's request now holds the lock (lease ends ${secs(t.aliceOn + LEASE)}). Her entry leaves the LIST and the ZSET.`,
      why: 'Carol\'s cleanup time moves 10 s earlier (40 s → 30 s), because the waiter ahead of her is no longer waiting.',
      result: 'Carol is first in line now. Alice goes on to book space 15.',
      call: 'tryLock → true', lowered: r.lowered,
      calc: { lines: Object.entries(r.lowered).map(([m, [a, b]]) => `${byOwner[m].label}: ZINCRBY −${WAIT} → ${a} − ${WAIT} = ${b} ms`), shown: Object.entries(r.lowered).map(([m, [a, b]]) => `${byOwner[m].label}: ${secs(a)} → ${secs(b)}`).join(', ') },
    }), (S) => { const r = RV.fairTryLock(S, name, own.Alice, WAIT, LEASE); unsub(S, 'Alice'); return r; });
    B.op(M, null, {
      tag: 'Carol waits', title: 'Carol keeps waiting', by: ['Carol'],
      callers: [cl('Bob', 'done', 'released'), cl('Alice', 'hold', 'holds the lock · booking', null, t.aliceOn + LEASE), cl('Carol', 'wait', 'waiting #1', lim(t.carol))],
      what: 'Alice books space 15 while she holds the lock: permit, transaction, commit, cache update. Nothing changes in Redis\'s lock keys.',
      why: 'Carol got no message: Alice took the lock. Carol\'s server waits for a message, or until her own limit.',
      result: `Carol still gives up at ${secs(lim(t.carol))} if no message comes. The ZSET's 30 s is only for cleanup.`,
      call: 'no lock command on this step', explain: true,
    });
    B.op(M, t.aliceOff, (r) => ({
      tag: 'Alice unlocks', title: 'Alice\'s request releases the lock',
      callers: [cl('Bob', 'done', 'released'), cl('Alice', 'done', 'released (201: space 15 is hers)'), cl('Carol', 'wait', 'waiting #1', lim(t.carol))],
      what: 'Alice\'s booking is committed. Her request releases the lock: Redis deletes the lock key.',
      why: 'The same unlock script as Bob\'s: owner check, then delete.',
      result: 'The lock is free. Part 2 tells Carol, the first in line.',
      atomic: [1, 2], call: 'unlock() → lock key deleted', cmds: r.cmds.filter((c) => !c.startsWith('PUBLISH')),
    }), (S) => (unlockR = RV.fairUnlock(S, name, own.Alice, LEASE, 'req-a1', RV.LATCH_MS)));
    B.op(M, null, () => ({
      tag: 'Message to Carol', title: 'Redisson tells Carol: "try now"',
      callers: [cl('Bob', 'done', 'released'), cl('Alice', 'done', 'released (201)'), cl('Carol', 'notified', 'message received', lim(t.carol))],
      pub: unlockR.pubs[0], pubTo: 'Carol',
      what: 'Redis publishes "0" on Carol\'s own channel. Carol\'s server receives it.',
      why: 'Carol is first in line. Nobody else is waiting.',
      result: 'Carol\'s request will try again at once.',
      atomic: [2, 2], call: `PUBLISH … 0 → ${unlockR.pubs[0].receivers.length} receiver`, cmds: unlockR.cmds.filter((c) => c.startsWith('PUBLISH')),
    }));
    B.op(M, t.carolOn, (r) => ({
      tag: 'Carol locks', title: 'Carol takes the lock: the line is empty',
      callers: [cl('Bob', 'done', 'released'), cl('Alice', 'done', 'released (201)'), cl('Carol', 'hold', 'holds the lock', null, t.carolOn + LEASE)],
      what: 'Carol\'s request takes the lock. The LIST and the ZSET are now empty, so Redis deletes both keys.',
      why: 'Lock ≠ reservation: holding the lock only means "your turn to check". PostgreSQL and the cache decide the space.',
      result: 'Carol checks the cache again, finds space 15 is Alice\'s, releases the lock and answers 409 (after one read-only check of her car, no booking transaction).',
      call: 'tryLock → true',
    }), (S) => { const r = RV.fairTryLock(S, name, own.Carol, WAIT, LEASE); unsub(S, 'Carol'); return r; });

    // ---- extra 1: a caller gives up (its own 10 s wait ends)
    const X1 = 'timeout';
    B.reset();
    B.op(X1, 0, null, (S) => RV.fairTryLock(S, name, own.Bob, WAIT, LEASE));
    B.frames.pop();
    B.op(X1, 1000, null, (S) => { const r = RV.fairTryLock(S, name, own.Alice, WAIT, LEASE); sub(S, 'Alice'); return r; });
    B.frames.pop();
    B.op(X1, 5000, (r) => ({
      tag: 'Start', title: 'Bob is slow; Alice and Carol wait', start: true,
      callers: [cl('Bob', 'hold', 'holds the lock (slow)', null, LEASE), cl('Alice', 'wait', 'waiting #1 (came at 1 s)', 11000), cl('Carol', 'wait', 'waiting #2 (came at 5 s)', 15000)],
      what: 'Bob took the lock at 0 s, but his request is slow (for example PostgreSQL is slow). Alice came at 1 s, Carol at 5 s.',
      why: `Cleanup times: Alice 30 s (Bob's lease end 20 s + 10 s), Carol ${secs(r.score)} (Alice's + 10 s). Their own limits: 11 s and 15 s.`,
      result: 'Both wait. Watch what happens when Alice\'s own 10 s run out.',
      call: 'Bob: tryLock → true (0 s); Alice: queued (1 s); Carol: queued (5 s)', calc: scoreCalc(r, 'Carol'),
    }), (S) => { const r = RV.fairTryLock(S, name, own.Carol, WAIT, LEASE); sub(S, 'Carol'); return r; });
    B.op(X1, 11000, (r) => ({
      tag: 'Alice gives up', title: '11 s: Alice gives up and leaves the line',
      callers: [cl('Bob', 'hold', 'holds the lock (slow)', null, LEASE), cl('Alice', 'fail', 'gave up: 503 "try again"'), cl('Carol', 'wait', 'waiting #1', 15000)],
      what: 'Alice\'s own 10 s wait is over. Her request removes its entry from the LIST and the ZSET, then answers 503 with Retry-After.',
      why: 'Redisson lowers the cleanup time of the waiters behind her (only them) by 10 s: Carol 40 s → 30 s.',
      result: 'Carol is first in line. Nothing was written to PostgreSQL for Alice, so retrying is safe.',
      call: 'tryLock → false after 10 s; acquireFailed', lowered: r.lowered,
      calc: { lines: Object.entries(r.lowered).map(([m, [a, b]]) => `${byOwner[m].label} (behind Alice): ZINCRBY −${WAIT} → ${a} − ${WAIT} = ${b} ms`), shown: Object.entries(r.lowered).map(([m, [a, b]]) => `${byOwner[m].label}: ${secs(a)} → ${secs(b)}`).join(', ') },
    }), (S) => { const r = RV.fairAcquireFailed(S, name, own.Alice, WAIT); unsub(S, 'Alice'); return r; });
    B.op(X1, 12000, (r) => ({
      tag: 'Bob unlocks', title: '12 s: Bob releases; Carol is told',
      callers: [cl('Bob', 'done', 'released'), cl('Alice', 'fail', '503 (gave up at 11 s)'), cl('Carol', 'notified', 'message received', 15000)],
      pub: r.pubs[0], pubTo: 'Carol',
      what: 'Bob\'s request finishes and releases the lock. The same script publishes "0" to Carol, now first in line.',
      why: 'Delete and publish run in one atomic script: no other command can run between them.',
      result: 'Carol\'s request will try again at once, 3 s before her own limit.',
      atomic: [0, 0], call: 'unlock() → true',
    }), (S) => RV.fairUnlock(S, name, own.Bob, LEASE, 'req-b2', RV.LATCH_MS));
    B.op(X1, null, () => ({
      tag: 'Carol locks', title: 'Carol takes the lock',
      callers: [cl('Bob', 'done', 'released'), cl('Alice', 'fail', '503 (gave up at 11 s)'), cl('Carol', 'hold', 'holds the lock', null, 12000 + LEASE)],
      what: 'Carol\'s request takes the lock. The line is empty, so the LIST and ZSET keys are gone.',
      why: 'A waiter that gives up never blocks the ones behind it: its entry is removed at once.',
      result: 'Each caller\'s own 10 s limit decides when it stops waiting, not the ZSET score.',
      call: 'tryLock → true',
    }), (S) => { const r = RV.fairTryLock(S, name, own.Carol, WAIT, LEASE); unsub(S, 'Carol'); return r; });

    // ---- extra 2: the lease ends (no message)
    const X2 = 'lease';
    B.reset();
    B.op(X2, 0, () => ({
      tag: 'Start', title: 'Bob holds the lock; his request gets stuck',
      callers: [cl('Bob', 'hold', 'holds the lock (stuck)', null, LEASE), cl('Alice', 'none', 'not here yet')],
      what: 'Bob\'s request took the lock at 0 s. Then it stops making progress (for example a long pause on server B).',
      why: 'The lease (20 s) is the safety net: the lock key expires even if its holder never unlocks.',
      result: `The lock key ends at ${secs(LEASE)}, whatever Bob's request does.`,
      call: 'tryLock(wait 10 s, lease 20 s) → true',
    }), (S) => RV.fairTryLock(S, name, own.Bob, WAIT, LEASE));
    B.op(X2, 12000, (r) => ({
      tag: 'Alice waits', title: '12 s: Alice joins the line',
      callers: [cl('Bob', 'hold', 'holds the lock (stuck)', null, LEASE), cl('Alice', 'wait', `waiting #1 · retries at ${secs(12000 + r.ret)}`, 22000)],
      what: `The lock is taken. Redis answers with the time left on Bob's lease: ${secs(r.ret)}. Alice's server will wait for a message or ${secs(r.ret)}, whichever comes first.`,
      why: `Her own limit leaves 10 s, so she waits min(${secs(r.ret)}, 10 s) = ${secs(Math.min(r.ret, WAIT))} and tries again at ${secs(12000 + Math.min(r.ret, WAIT))}.`,
      result: `Cleanup time ${secs(r.score)} (lease end + 10 s). Own limit: she gives up at 22 s.`,
      call: `tryLock → ttl ${r.ret} ms; latch.tryAcquire(min(ttl, time left))`, calc: scoreCalc(r, 'Alice'),
    }), (S) => { const r = RV.fairTryLock(S, name, own.Alice, WAIT, LEASE); sub(S, 'Alice'); return r; });
    B.op(X2, null, (r) => ({
      tag: 'Lease ends', title: '20 s: the lease ends; no message is sent',
      callers: [cl('Bob', 'fail', 'lease ended (still stuck)'), cl('Alice', 'wait', 'waiting #1 · retries now', 22000)],
      what: 'Redis deletes the lock key by itself: its 20 s lease is over. A key that expires publishes nothing.',
      why: 'Nobody calls unlock, so nobody publishes. Alice\'s server was already set to retry at 20 s (Bob\'s lease time).',
      result: 'The lock is free. The line still has Alice first.',
      call: 'key expired (PEXPIRE)', cmds: r.length ? [`(Redis) ${r.join(', ')} expired: no PUBLISH`] : [], explain: false,
    }), (S) => RV.expire(S, LEASE));
    B.op(X2, LEASE, (r) => ({
      tag: 'Alice locks', title: '20 s: Alice tries again and takes the lock',
      callers: [cl('Bob', 'fail', 'lease ended (still stuck)'), cl('Alice', 'hold', 'holds the lock', null, 2 * LEASE)],
      what: 'Alice\'s server retries on its own timer. The lock is free and Alice is first in line, so she gets it.',
      why: 'Waiters retry when a message comes or when the holder\'s lease time runs out, so an ended lease is never missed.',
      result: 'Alice holds the lock. Bob\'s request has not noticed anything yet.',
      call: 'tryLock → true',
    }), (S) => { const r = RV.fairTryLock(S, name, own.Alice, WAIT, LEASE); unsub(S, 'Alice'); return r; });
    B.op(X2, 25000, (r) => ({
      tag: 'Bob unlocks late', title: '25 s: Bob\'s late unlock is refused', by: ['Bob'],
      callers: [cl('Bob', 'fail', 'unlock refused (logged)'), cl('Alice', 'hold', 'holds the lock', null, 2 * LEASE)],
      what: 'Bob\'s request wakes up and tries to unlock. The lock now belongs to Alice\'s request, so Redis refuses.',
      why: 'Unlock first checks the owner. Redisson throws IllegalMonitorStateException; the backend logs it and counts it (parking.lease.expired).',
      result: 'Alice\'s lock is untouched. PostgreSQL still decides the space: if Bob\'s booking had committed, Alice would find it taken.',
      call: 'unlock() → IllegalMonitorStateException (caught)',
    }), (S) => RV.fairUnlock(S, name, own.Bob, LEASE, 'req-b3', RV.LATCH_MS));

    // ---- extra 3: a waiter's server crashes (stale entry)
    const X3 = 'stale';
    B.reset();
    B.op(X3, 0, null, (S) => RV.fairTryLock(S, name, own.Bob, WAIT, LEASE));
    B.frames.pop();
    B.op(X3, 2000, (r) => ({
      tag: 'Start', title: 'Bob holds the lock; Alice waits', start: true,
      callers: [cl('Bob', 'hold', 'holds the lock', null, LEASE), cl('Alice', 'wait', 'waiting #1 (came at 2 s)', 12000), cl('Carol', 'none', 'not here yet'), cl('Dan', 'none', 'not here yet')],
      what: 'Bob took the lock at 0 s. Alice came at 2 s and waits first in line.',
      why: `Alice's cleanup time is ${secs(r.score)}: Bob's lease end (20 s) + 10 s.`,
      result: 'Now Alice\'s server (A) crashes.',
      call: 'Bob: tryLock → true; Alice: queued + SUBSCRIBE', calc: scoreCalc(r, 'Alice'),
    }), (S) => { const r = RV.fairTryLock(S, name, own.Alice, WAIT, LEASE); sub(S, 'Alice'); return r; });
    B.op(X3, 4000, () => ({
      tag: 'Server A crashes', title: '4 s: Alice\'s server crashes',
      callers: [cl('Bob', 'hold', 'holds the lock', null, LEASE), cl('Alice', 'crash', 'server A crashed'), cl('Carol', 'none', 'not here yet'), cl('Dan', 'none', 'not here yet')],
      what: 'Server A disappears. Its connection to Redis closes, so its subscription to Alice\'s channel is gone.',
      why: 'Nobody can remove Alice\'s entry for her: it stays in the LIST and the ZSET.',
      result: 'Alice\'s entry is now stale: nobody will ever take the lock for it.',
      call: 'connection closed: subscription gone', cmds: ['(server A gone: its SUBSCRIBE ends with its connection)'], explain: false,
    }), (S) => RV.dropClient(S, people.Alice.inst));
    B.op(X3, 5000, (r) => ({
      tag: 'Bob unlocks', title: '5 s: Bob releases; the message reaches nobody',
      callers: [cl('Bob', 'done', 'released'), cl('Alice', 'crash', 'server A crashed'), cl('Carol', 'none', 'not here yet'), cl('Dan', 'none', 'not here yet')],
      pub: r.pubs[0], pubTo: 'Alice',
      what: 'Bob\'s request releases the lock. The script publishes "0" to Alice\'s channel, but nobody listens there now.',
      why: 'Redis does not keep messages: one sent to a channel without listeners is lost.',
      result: 'The lock is free, yet Alice\'s stale entry is still first in line.',
      atomic: [0, 0], call: `unlock() → true; PUBLISH → ${r.pubs[0].receivers.length} receivers`,
    }), (S) => RV.fairUnlock(S, name, own.Bob, LEASE, 'req-b4', RV.LATCH_MS));
    B.op(X3, 6000, (r) => ({
      tag: 'Carol waits', title: '6 s: Carol must wait behind the stale entry',
      callers: [cl('Bob', 'done', 'released'), cl('Alice', 'crash', 'server A crashed'), cl('Carol', 'wait', 'waiting #2', 16000), cl('Dan', 'none', 'not here yet')],
      what: 'Carol asks for the lock. Nobody holds it, but the first in line is Alice\'s entry, so Carol joins the line behind it.',
      why: `Strict FIFO: only the first in line may take a free lock. Alice's entry is removed only after its cleanup time (${secs(30000)}).`,
      result: `Carol's cleanup time: ${secs(r.score)}. Her own limit: 16 s, earlier than the stale entry goes away.`,
      call: `tryLock → ttl ${r.ret} ms (not acquired)`, calc: scoreCalc(r, 'Carol'),
    }), (S) => { const r = RV.fairTryLock(S, name, own.Carol, WAIT, LEASE); sub(S, 'Carol'); return r; });
    B.op(X3, 16000, (r) => ({
      tag: 'Carol gives up', title: '16 s: Carol gives up (503)',
      callers: [cl('Bob', 'done', 'released'), cl('Alice', 'crash', 'server A crashed'), cl('Carol', 'fail', 'gave up: 503 "try again"'), cl('Dan', 'none', 'not here yet')],
      what: 'Carol\'s own 10 s are over. Her entry leaves the line, and she answers 503 with Retry-After.',
      why: 'Nobody is behind Carol, so no cleanup time is lowered.',
      result: 'Only Alice\'s stale entry is left. It goes at 30 s.',
      call: 'tryLock → false after 10 s; acquireFailed',
    }), (S) => { const r = RV.fairAcquireFailed(S, name, own.Carol, WAIT); unsub(S, 'Carol'); return r; });
    B.op(X3, 31000, (r) => ({
      tag: 'Dan locks', title: '31 s: the next request removes the stale entry and locks',
      callers: [cl('Bob', 'done', 'released'), cl('Alice', 'crash', 'server A crashed'), cl('Carol', 'fail', '503 (gave up at 16 s)'), cl('Dan', 'hold', 'holds the lock', null, 31000 + LEASE)],
      what: 'Dan\'s request runs the acquire script. Its first part removes the first entry whose cleanup time has passed (Alice, 30 s). Then the lock is free and the line is empty: Dan takes it.',
      why: 'Cleanup is lazy: it happens inside the next lock or unlock script, never on a timer, and only from the front of the line.',
      result: 'Back to normal. A crashed waiter can block a free lock until its cleanup time; every caller\'s own 10 s limit keeps the wait bounded.',
      call: 'tryLock → true (stale entry dropped first)', stale: r.stale,
    }), (S) => RV.fairTryLock(S, name, own.Dan, WAIT, LEASE));

    return {
      kind: 'fair', frames: B.frames, people, byOwner, names: N, name,
      tracks: [
        { id: 'main', title: 'Bob → Alice → Carol' }, { id: 'timeout', title: 'A caller gives up' },
        { id: 'lease', title: 'The lease ends' }, { id: 'stale', title: 'A waiter\'s server crashes' },
      ],
      actual: (fr) => (fr.track === 'main' ? { t0: run.t0, note: 'from the 3B "Queue order (FIFO)" run' } : null),
    };
  }

  // ------------------------------------------------------------------------------------------- 2. reload lock
  function reloadDemo() {
    const d = PW.seqChapterData();
    const name = d.reloadName;
    const LEASE = C.reloadLeaseMs;
    const srv = (id) => ({ label: `Server ${id}`, user: id === 'A' ? 1 : id === 'B' ? 2 : 3, inst: id, id: `s${id}` });
    const S3 = { A: srv('A'), B: srv('B'), C: srv('C') };
    const own = { A: ownerOf({ inst: 'A', id: 'rl1' }), B: ownerOf({ inst: 'B', id: 'rl2' }), C: ownerOf({ inst: 'C', id: 'rl3' }) };
    const byOwner = { [own.A]: S3.A, [own.B]: S3.B, [own.C]: S3.C };
    const cacheName = d.hashName;
    const B = builder(d.t);
    const cl = (id, st, text, lease) => ({ p: S3[id], st, text, lease });
    const stale0 = -70000;
    const setStamp = (S, at) => { const k = S.keys[cacheName] || (S.keys[cacheName] = { type: 'hash', v: {}, at: null }); k.v.complete = String(at); };
    const M = 'main';
    B.op(M, 0, (r) => ({
      tag: 'Stale', title: 'The cache is stale; nobody refreshes yet',
      callers: [cl('A', 'none', 'board request'), cl('B', 'none', 'board request'), cl('C', 'none', 'idle')],
      what: 'The cache\'s last refresh was 70 s ago (over 60 s). Board requests on servers A and B arrive at the same moment.',
      why: 'A stale copy is never shown: one server must read PostgreSQL and refresh it.',
      result: 'No reload lock key exists yet.',
      call: 'isFresh(date) → false (age 70 s ≥ 60 s)', explain: true,
    }), (S) => setStamp(S, stale0));
    B.op(M, 0, (r) => ({
      tag: 'A locks', title: 'Server A takes the reload lock',
      callers: [cl('A', 'hold', 'holds it · reads PostgreSQL', LEASE), cl('B', 'none', 'board request'), cl('C', 'none', 'idle')],
      what: 'Server A tries once and gets it. It starts reading every reservation of the day from PostgreSQL.',
      why: 'One writer at a time: two servers never rewrite the same cache at once.',
      result: `A HASH with server A's owner, count 1. Lease ${secs(LEASE)}: it ends by itself if A crashes.`,
      call: 'tryLock(wait 0 s, lease 10 s) → true',
    }), (S) => RV.plainTryLockNoWait(S, name, own.A, LEASE));
    B.op(M, 1000, (r) => ({
      tag: 'B: busy', title: 'Server B tries once: taken, so it does not wait',
      callers: [cl('A', 'hold', 'holds it · reads PostgreSQL', LEASE), cl('B', 'run', 'lock taken: no waiting'), cl('C', 'none', 'idle')],
      what: `Redis answers with the time left on A's lease (${secs(r.ret)}). With a wait of 0, tryLock returns false at once.`,
      why: 'No line and no message: B neither joins a LIST nor subscribes. Waiting would only repeat A\'s refresh.',
      result: 'Server B answers this board request from PostgreSQL instead.',
      call: `tryLock(0 s, 10 s) → false (PTTL ${r.ret} ms)`,
    }), (S) => RV.plainTryLockNoWait(S, name, own.B, LEASE));
    B.op(M, 1000, {
      tag: 'B: PostgreSQL', title: 'Server B reads the board from PostgreSQL',
      callers: [cl('A', 'hold', 'holds it · reads PostgreSQL', LEASE), cl('B', 'done', 'answered from PostgreSQL'), cl('C', 'none', 'idle')],
      what: 'Server B runs one read-only query for the board and keeps the answer for 1 s in its own memory.',
      why: 'Other board requests on B in that second reuse the answer instead of querying again.',
      result: 'No Redis key changes on this step.',
      call: 'parkingSpaces.findOccupancy(date), kept 1 s (databaseFallback)', cmds: ['(no Redis command: PostgreSQL read on server B)'], explain: true,
    });
    B.op(M, 2000, () => ({
      tag: 'A writes', title: 'Server A writes the fresh copy', by: ['Server A'],
      callers: [cl('A', 'hold', 'holds it · writes the cache', LEASE), cl('B', 'done', 'answered from PostgreSQL'), cl('C', 'none', 'idle')],
      what: 'Server A merges every reservation into the cache hash and writes a new refresh stamp. Nothing is deleted first.',
      why: 'The stamp is server A\'s clock at the refresh; the next board requests see a copy younger than 60 s.',
      result: 'The cache is fresh again.',
      call: 'HMSET … complete (merge) + PEXPIREAT', cmds: [`HMSET ${cacheName} s:… v:… complete "${d.t + 2000}"`, `PEXPIREAT ${cacheName} ${d.expireAt}`],
    }), (S) => setStamp(S, 2000));
    B.op(M, 2000, (r) => ({
      tag: 'A unlocks', title: 'Server A releases the reload lock',
      callers: [cl('A', 'done', 'released'), cl('B', 'done', 'answered from PostgreSQL'), cl('C', 'none', 'idle')],
      pub: r.pubs[0],
      what: 'Server A releases: Redis deletes the lock key and publishes "0" on the lock\'s channel.',
      why: 'Nobody listens on that channel: with a wait of 0, no server ever subscribes.',
      result: 'The lock is free. One atomic script did the delete and the publish.',
      atomic: [0, 0], call: `unlock() → true; PUBLISH → ${r.pubs[0].receivers.length} receivers`,
    }), (S) => RV.plainUnlock(S, name, own.A, LEASE, 'req-a9', RV.LATCH_MS));
    const X = 'crash';
    B.op(X, 30000, (r) => ({
      tag: 'C locks, crashes', title: '30 s: server C takes the lock, then crashes',
      callers: [cl('A', 'none', 'idle'), cl('B', 'none', 'idle'), cl('C', 'crash', 'crashed while refreshing')],
      what: 'A later refresh: server C takes the reload lock at 30 s, then crashes before it unlocks.',
      why: 'Nobody will ever call unlock for server C.',
      result: `The lease ends the lock at ${secs(30000 + LEASE)}.`,
      call: 'tryLock(0 s, 10 s) → true; then server C is gone',
    }), (S) => RV.plainTryLockNoWait(S, name, own.C, LEASE));
    B.op(X, 35000, (r) => ({
      tag: 'A: busy', title: '35 s: server A tries once: taken',
      callers: [cl('A', 'run', 'lock taken: uses PostgreSQL'), cl('B', 'none', 'idle'), cl('C', 'crash', 'crashed')],
      what: `Redis answers with ${secs(r.ret)} left on C's lease. Server A answers from PostgreSQL, as B did before.`,
      why: 'A crashed holder delays the next refresh by at most 10 s, and nobody waits for it meanwhile.',
      result: 'Board requests keep being answered (from PostgreSQL).',
      call: `tryLock(0 s, 10 s) → false (PTTL ${r.ret} ms)`,
    }), (S) => RV.plainTryLockNoWait(S, name, own.A, LEASE));
    B.op(X, null, (r) => ({
      tag: 'Lease ends', title: '40 s: the lease ends; the key disappears',
      callers: [cl('A', 'none', 'idle'), cl('B', 'none', 'idle'), cl('C', 'crash', 'crashed')],
      what: 'Redis deletes the lock key by itself. No message is sent.',
      why: 'Nobody needs one: no server waits for this lock.',
      result: 'The next server that needs a refresh gets the lock.',
      call: 'key expired (PEXPIRE)', cmds: r.length ? [`(Redis) ${r.join(', ')} expired: no PUBLISH`] : [],
    }), (S) => RV.expire(S, 40000));
    B.op(X, 41000, (r) => ({
      tag: 'A locks', title: '41 s: server A tries again and gets it',
      callers: [cl('A', 'hold', 'holds it · refreshes', 41000 + LEASE), cl('B', 'none', 'idle'), cl('C', 'crash', 'crashed')],
      what: 'Server A tries once and gets it, then refreshes the cache as before.',
      why: 'Same rule as at the start: one try, no line.',
      result: 'The crash cost one refresh, never a wrong answer.',
      call: 'tryLock(0 s, 10 s) → true',
    }), (S) => RV.plainTryLockNoWait(S, name, own.A, LEASE));
    return {
      kind: 'reload', frames: B.frames, people: S3, byOwner, name, cacheName,
      tracks: [{ id: 'main', title: 'Two servers, one refresh' }, { id: 'crash', title: 'The holder crashes' }],
    };
  }

  // ------------------------------------------------------------------------------------------- 3. permits
  /** An illustrative permit id: 16 bytes as 32 hex characters (Redisson makes random ones on the client). */
  function pid(seed) {
    let x = (seed * 2654435761) >>> 0;
    let out = '';
    for (let i = 0; i < 4; i++) {
      x = (x ^ (x << 13)) >>> 0; x = (x ^ (x >>> 17)) >>> 0; x = (x ^ (x << 5)) >>> 0;
      out += x.toString(16).padStart(8, '0');
    }
    return out;
  }
  function permitsDemo() {
    const n = C.permits.gcp;
    const name = R.semName(n);
    const N = RV.semNames(name);
    const LEASE = C.permitLeaseMs;
    const WAITP = C.permitWaitMs;
    const others = Array.from({ length: 8 }, (_, i) => ({ label: `R${i + 1}`, user: 0, inst: 'ABC'[i % 3], id: `x${i + 1}` }));
    const P = { Alice: PEOPLE.Alice, Bob: PEOPLE.Bob, Carol: PEOPLE.Carol, Dan: PEOPLE.Dan, Eve: PEOPLE.Eve };
    const ids = { Alice: pid(1), Bob: pid(2), Carol: pid(3), Dan: pid(4), Eve: pid(5) };
    others.forEach((o, i) => { ids[o.label] = pid(11 + i); });
    const byId = Object.fromEntries(Object.entries(ids).map(([k, v]) => [v, P[k] || others.find((o) => o.label === k)]));
    const B = builder(PW.seqChapterData().t);
    const cl = (who, st, text, extra) => Object.assign({ p: P[who], st, text }, extra);
    const sub = (S, who) => RV.subscribe(S, N.channel, P[who].inst);
    const unsub = (S, who) => RV.unsubscribe(S, N.channel, P[who].inst);
    const M = 'main';
    const lane = (a, b, c, d, e) => [a, b, c, d, e].filter(Boolean);
    B.op(M, 0, (r) => ({
      tag: 'Startup', title: 'At startup the pool is created: 10 permits',
      callers: lane(cl('Alice', 'none', 'not here yet'), cl('Bob', 'none', 'not here yet'), cl('Carol', 'none', 'not here yet')),
      what: 'Each server calls trySetPermits(10) when it starts. Only the first call creates the counter; later calls change nothing.',
      why: 'One counter for every server, so 10 is the limit however many servers Cloud Run starts.',
      result: '10 free. No permit is taken yet, so the ZSET does not exist.',
      call: 'trySetPermits(10) → true (created)', pub: r.pubs[0],
    }), (S) => RV.semTrySetPermits(S, name, n));
    B.op(M, 0, () => ({
      tag: 'Alice', title: 'Alice\'s booking takes a permit',
      callers: lane(cl('Alice', 'hold', 'has a permit', { lease: LEASE }), cl('Bob', 'none', 'not here yet'), cl('Carol', 'none', 'not here yet')),
      what: 'Alice\'s request holds the space lock and is about to open its booking transaction. It takes one permit.',
      why: 'The counter goes down by 1 and the permit id is listed in the ZSET with its lease end (15 s).',
      result: '9 free. The permit id is a random 32-character id made by server A: it is not Alice\'s user id.',
      call: `tryAcquire(wait 3 s, lease 15 s) → "${ids.Alice}"`,
    }), (S) => RV.semTryAcquire(S, name, [ids.Alice], LEASE));
    B.op(M, 1000, () => {
      return {
        tag: '+8', title: 'Eight more bookings take one permit each',
        callers: lane(cl('Alice', 'hold', 'has a permit', { lease: LEASE }), cl('Bob', 'none', 'not here yet'), cl('Carol', 'none', 'not here yet')),
        others: { n: 8, text: '8 other bookings · 1 permit each' },
        what: 'Eight other booking requests, on all three servers, each take one permit.',
        why: 'The semaphore can hand out several permits in one call; the backend always asks for exactly 1.',
        result: '1 free. 9 permit ids are listed, each with its own lease end.',
        call: '8 × tryAcquire(3 s, 15 s) → an id each',
      };
    }, (S) => {
      const r = { cmds: [], pubs: [] };
      for (const o of others) { const x = RV.semTryAcquire(S, name, [ids[o.label]], LEASE); r.cmds.push(...x.cmds.slice(-2)); }
      return r;
    });
    B.op(M, 2000, () => ({
      tag: 'Bob', title: 'Bob\'s booking takes the last permit',
      callers: lane(cl('Alice', 'hold', 'has a permit', { lease: LEASE }), cl('Bob', 'hold', 'has the last permit', { lease: 2000 + LEASE }), cl('Carol', 'none', 'not here yet')),
      others: { n: 8, text: '8 other bookings' },
      what: 'Bob\'s request takes one permit. The counter reaches 0.',
      why: 'Counter + listed permits = 10, always: 0 free + 10 listed.',
      result: '0 free: the next booking request must wait.',
      call: `tryAcquire(3 s, 15 s) → "${ids.Bob}"`,
    }), (S) => RV.semTryAcquire(S, name, [ids.Bob], LEASE));
    B.op(M, 3000, (r) => ({
      tag: 'Carol waits', title: 'Carol: no permit free, so she waits (up to 3 s)',
      callers: lane(cl('Alice', 'hold', 'has a permit', { lease: LEASE }), cl('Bob', 'hold', 'has a permit', { lease: 2000 + LEASE }), cl('Carol', 'wait', 'waiting for a permit', { limit: 3000 + WAITP })),
      others: { n: 8, text: '8 other bookings' },
      what: `None free. Redis answers with the earliest lease end (${secs(r.ret.nearest)}). Carol's server listens on the pool's channel and waits.`,
      why: `She waits for a message or min(3 s left, ${secs(r.ret.nearest - 3000)} until that lease end) = 3 s. There is no line: nobody keeps her place.`,
      result: 'If no permit comes within 3 s she answers 503, before touching PostgreSQL.',
      call: `tryAcquire → none (nearest lease end ${r.ret.nearest}); SUBSCRIBE`,
    }), (S) => { const r = RV.semTryAcquire(S, name, [ids.Carol], LEASE); sub(S, 'Carol'); r.cmds.push(`SUBSCRIBE ${N.channel}   (server ${P.Carol.inst})`); return r; });
    B.op(M, 4000, (r) => ({
      tag: 'Alice returns', title: 'Alice\'s booking is done: the permit goes back',
      callers: lane(cl('Alice', 'done', 'returned it (201)'), cl('Bob', 'hold', 'has a permit', { lease: 2000 + LEASE }), cl('Carol', 'notified', 'message received', { limit: 3000 + WAITP })),
      others: { n: 8, text: '8 other bookings' },
      pub: r.pubs[0],
      what: 'Alice\'s transaction committed. Her request returns its permit: the id leaves the ZSET and the counter goes up by 1.',
      why: 'The same script publishes the new count (1) on the pool\'s channel, so waiting servers try again.',
      result: '1 free. Carol\'s server receives the message.',
      call: 'tryRelease(id) → true', atomic: [0, 0],
    }), (S) => RV.semTryRelease(S, name, ids.Alice));
    B.op(M, 4000, () => ({
      tag: 'Carol takes', title: 'Carol\'s server wakes her: she takes it',
      callers: lane(cl('Alice', 'done', 'returned it (201)'), cl('Bob', 'hold', 'has a permit', { lease: 2000 + LEASE }), cl('Carol', 'hold', 'has a permit', { lease: 4000 + LEASE })),
      others: { n: 8, text: '8 other bookings' },
      what: 'Carol\'s request tries again and takes the free permit.',
      why: 'Not first come, first served: any waiting request on any server may win the free permit. Fairness is the space lock\'s job.',
      result: '0 free again. Carol stops listening on the channel.',
      call: `tryAcquire → "${ids.Carol}"`,
    }), (S) => { const r = RV.semTryAcquire(S, name, [ids.Carol], LEASE); unsub(S, 'Carol'); return r; });
    B.op(M, 8000, () => ({
      tag: 'Dan: 503', title: 'Dan waits 3 s: no permit, so 503',
      callers: lane(cl('Bob', 'hold', 'has a permit', { lease: 2000 + LEASE }), cl('Carol', 'hold', 'has a permit', { lease: 4000 + LEASE }), cl('Dan', 'fail', 'no permit: 503 "try again"')),
      others: { n: 8, text: '8 other bookings, still running' },
      what: 'Dan\'s request came at 5 s. In 3 s no permit came back. The backend then calls trySetPermits (no change: the counter exists) and tries once with no wait.',
      why: 'The extra trySetPermits only helps after Redis lost its data. Here it changes nothing, so the last try finds none.',
      result: '503 with Retry-After. Dan\'s request never opened a transaction.',
      call: 'tryAcquire(3 s) → null; trySetPermits(10) → false; tryAcquire(0) → null',
    }), (S) => {
      const a = RV.semTryAcquire(S, name, [ids.Dan], LEASE);
      const b = RV.semTrySetPermits(S, name, n);
      const c = RV.semTryAcquire(S, name, [ids.Dan], LEASE);
      return { cmds: [...a.cmds.slice(-1), ...b.cmds, ...c.cmds.slice(-1)], pubs: [] };
    });
    const X = 'expired';
    B.op(X, null, () => ({
      tag: 'Lazy', title: 'Later: one permit is never returned',
      callers: lane(cl('Bob', 'done', 'returned it'), cl('Carol', 'done', 'returned it'), cl('Dan', 'fail', '503 at 8 s')),
      others: { n: 8, text: 'R1 crashed with its permit; 7 returned', crashed: 'R1' },
      what: 'Everyone else returned their permit. R1\'s server crashed while it held one (taken at 1 s, lease end 16 s).',
      why: 'At 16 s nothing happens: Redis has no timer for it. Its id stays listed, so it still counts as taken.',
      result: '9 free + 1 listed (already ended) = 10. The counter is still 9, not 10.',
      call: '9 × tryRelease(id) → true (R1 never calls it)',
    }), (S) => {
      const r = { cmds: [], pubs: [] };
      RV.expire(S, 9000);
      for (const k of ['Bob', 'Carol', ...others.slice(1).map((o) => o.label)]) { const x = RV.semTryRelease(S, name, ids[k]); r.cmds.push(x.cmds[0]); }
      r.cmds.push('… each release (at about 9 s): INCRBY 1 + PUBLISH');
      RV.expire(S, 17000);
      return r;
    });
    B.op(X, 17000, (r) => ({
      tag: 'Eve reclaims', title: '17 s: Eve\'s request first returns the ended permit',
      callers: lane(cl('Eve', 'hold', 'has a permit', { lease: 17000 + LEASE })),
      others: { n: 1, text: 'R1\'s ended permit returned by Eve\'s script', crashed: 'R1' },
      pub: r.pubs[0],
      what: 'Eve\'s acquire script first looks for permits whose lease has ended. It returns R1\'s (at most as many as Eve asks for: 1), then takes one for Eve.',
      why: 'This is how a crashed server\'s permit comes back: lazily, at the next acquire, never on a timer.',
      result: '9 free + 1 listed (Eve\'s) = 10.',
      call: `tryAcquire → "${ids.Eve}" (1 ended permit returned first)`,
    }), (S) => RV.semTryAcquire(S, name, [ids.Eve], LEASE));
    return {
      kind: 'sem', frames: B.frames, people: P, byId, name, names: N, n, ids,
      tracks: [{ id: 'main', title: 'Ten permits, eleven bookings' }, { id: 'expired', title: 'A permit is never returned' }],
    };
  }

  // ------------------------------------------------------------------------------------------- 4. reservation cache
  function cacheDemo() {
    const d = PW.seqChapterData();
    const name = d.hashName;
    const sc = PW.seqScenario('success');
    const w0 = sc.setup();
    const base = PW.clone(w0.redis.keys[name].fields);
    const t0 = w0.t;
    const ageAt0 = t0 - Number(base.complete);
    const s15 = d.s15;
    const v7 = d.v7;
    const carol = W.person(3);
    const bob = W.person(2);
    const s16 = W.holderValue(carol.vehicles[0][0], 3, carol.vehicles[0][1]);
    const v12 = W.reservationValue(16, 3, d.res.id + 1, C.priceCents);
    const B = builder(t0);
    const shown = ['s:15', 'v:7', 's:16', `v:${carol.vehicles[0][0]}`, 'complete', 'final'];
    const extra = Object.keys(base).filter((f) => !shown.includes(f));
    const P = { Alice: PEOPLE.Alice, Bob: PEOPLE.Bob, Carol: PEOPLE.Carol };
    const ask = (who, text, st) => ({ p: P[who], st: st || 'run', text });
    const path = (kind) => ({ kind, text: { cache: 'Answered from the cache alone', select: 'One read-only SELECT · no booking transaction', tx: 'Booking transaction in PostgreSQL', board: 'Board request', none: '' }[kind] });
    const M = 'main';
    B.op(M, 0, () => ({
      tag: 'The day\'s hash', title: `The cache for ${d.day}: ${extra.length / 2} reservations`,
      callers: [], path: path('none'),
      what: `One hash for the whole day. Each reservation is two fields: s:<space> and v:<car>. The refresh stamp says it was refreshed ${secs(ageAt0)} ago.`,
      why: 'Space 15 and car 7 have no fields yet: nobody has reserved them.',
      result: 'Missing fields will mean "unknown", never "free".',
      call: `${extra.length} other fields + complete`, explain: true,
    }), (S) => { S.keys[name] = { type: 'hash', v: PW.clone(base), at: d.expireAt }; return null; });
    B.op(M, 1000, (r) => ({
      tag: 'Alice: unknown', title: 'Alice asks for space 15 with car 7: nothing known',
      callers: [ask('Alice', 'space 15 · car 7: competes')], path: path('tx'),
      what: 'Alice\'s request reads three fields at once: who has space 15, does car 7 have a space, is the day sold out. All three are missing.',
      why: 'Missing means "not known yet", not "available": a booking may have just committed and not reached the cache.',
      result: 'Alice competes: space lock, read again, permit, then the booking transaction in PostgreSQL.',
      call: 'lookup → nothing decides it: compete',
    }), (S) => RV.hmget(S, name, ['s:15', 'v:7', 'final']));
    B.op(M, 1100, () => ({
      tag: 'Write after commit', title: 'Alice\'s booking commits; then the cache is told',
      callers: [ask('Alice', '201: space 15 is hers', 'done')], path: path('tx'),
      what: 'After the commit and after returning the permit, still holding the space lock, Alice\'s request writes both fields together.',
      why: 's:15 answers "who has space 15?", v:7 answers "where is car 7?". The key keeps its end: 3 days after the day, 00:00 UTC.',
      result: 'PostgreSQL decided; the cache now remembers it for the next requests.',
      call: 'recordConfirmed: HMSET s:15 v:7, PEXPIREAT', parts: { 's:15': 'holder', 'v:7': 'res' },
    }), (S) => RV.hmset(S, name, { 's:15': s15, 'v:7': v7 }, d.expireAt));
    B.op(M, 2000, (r) => ({
      tag: 'Cache-only answer', title: 'Alice tries space 16 with the same car: 409 from the cache',
      callers: [ask('Alice', 'space 16 · car 7: 409', 'fail')], path: path('cache'),
      what: 'v:7 says car 7 already has space 15 for Alice that day. That decides it: one car, one space per day.',
      why: 'No lock, no permit, no SQL: the stored fact can never become false (no cancellations, cars never change owner).',
      result: '409 "This vehicle already has a reservation for that date."',
      call: 'lookup → v:7 = space 15 → VEHICLE_ALREADY_RESERVED',
    }), (S) => RV.hmget(S, name, ['s:16', 'v:7', 'final']));
    B.op(M, 3000, (r) => ({
      tag: 'Read-only SELECT', title: `Bob asks for space 15 (car ${bob.vehicles[0][0]}): one read-only check`,
      callers: [ask('Bob', 'space 15: 409 after one SELECT', 'fail')], path: path('select'),
      what: `s:15 shows space 15 is taken. v:${bob.vehicles[0][0]} is missing, and the day is not sold out.`,
      why: 'The cache cannot tell whether Bob\'s car already has another space (that error would come first). One read-only query of his car decides.',
      result: '409 "space already reserved", with no lock, no permit and no booking transaction.',
      call: 'lookup → s:15 only, not final → findDayStatus (read-only)',
    }), (S) => RV.hmget(S, name, ['s:15', `v:${bob.vehicles[0][0]}`, 'final']));
    B.op(M, 4000, (r) => ({
      tag: 'Write fails', title: 'Carol books space 16, but the cache write fails',
      callers: [ask('Carol', '201: space 16 is hers', 'done')], path: path('tx'),
      what: 'Carol\'s booking commits in PostgreSQL. Then Redis refuses the write (for example a network error).',
      why: 'The write is best effort: the error is logged ("committed but not cached") and Carol still gets 201.',
      result: 'Only PostgreSQL knows that space 16 is Carol\'s. The cache has no s:16.',
      call: 'recordConfirmed → RedisException (logged, not retried)',
    }), (S) => RV.hmset(S, name, { 's:16': s16, [`v:${carol.vehicles[0][0]}`]: v12 }, d.expireAt, true));
    B.op(M, 5000, () => ({
      tag: 'Repair', title: 'Bob asks for space 16: PostgreSQL refuses, the cache is repaired',
      callers: [ask('Bob', 'space 16: 409', 'fail')], path: path('tx'),
      what: 'No s:16, so Bob competes: lock, permit, transaction. The INSERT finds Carol\'s row (unique space + date): 0 rows, 409.',
      why: 'This shows a lost write. Bob\'s request refreshes the cache from PostgreSQL (reload lock, one read, merge).',
      result: 's:16 and the car\'s field are back, with a new refresh stamp. The next requests for 16 need no transaction.',
      call: 'SPACE_ALREADY_RESERVED → reloadQuietly(date)',
    }), (S) => RV.hmset(S, name, { 's:16': s16, [`v:${carol.vehicles[0][0]}`]: v12, complete: String(t0 + 5000) }, d.expireAt));
    B.op(M, 70000, () => ({
      tag: 'Stale refresh', title: '70 s later: a board request refreshes the stale copy',
      callers: [], path: path('board'),
      what: 'A board request finds the refresh stamp older than 60 s. It refreshes from PostgreSQL before answering.',
      why: 'Only the board checks the age. Reservations never wait for it: a stored fact stays true however old it is.',
      result: 'Every field is merged again (nothing is deleted); the refresh stamp is new.',
      call: 'isFresh → false → reload: HMSET (merge) + complete',
    }), (S) => RV.hmset(S, name, { complete: String(t0 + 70000) }, d.expireAt));
    B.op(M, 90000, () => ({
      tag: 'Sold out', title: 'All 80 spaces taken: the day is marked final',
      callers: [], path: path('board'),
      what: 'A refresh reads all 80 spaces taken in one read, so it adds final = "1". Each server also keeps the sold-out day in its own memory.',
      why: 'Sold out can never change (no cancellations). Later requests for that day can answer without Redis or PostgreSQL.',
      result: 'With final set, a missing v:<car> means "this car has no space", so a taken space gives 409 from the cache alone.',
      call: 'reload: complete DaySnapshot → HSET final "1"; finalDays in memory',
    }), (S) => RV.hmset(S, name, { complete: String(t0 + 90000), final: '1' }, d.expireAt));
    return { kind: 'cache', frames: B.frames, name, shown, extra, d, t0, carolCar: carol.vehicles[0][0], bobCar: bob.vehicles[0][0], tracks: [{ id: 'main', title: 'One day, ten requests' }] };
  }

  // ------------------------------------------------------------------------------------------- rendering
  const DEMOS = {
    'demo-cache': { build: cacheDemo },
    'demo-fair': { build: fairDemo },
    'demo-reload': { build: reloadDemo },
    'demo-permits': { build: permitsDemo },
  };
  const state = {};
  /**
   * Steps where a time explains what happens (a timeout, a lease, an expiry, a stale entry, cache freshness). Only
   * these show the clock, the "What happens when" axis and the callers' time limits; every other step hides them.
   * The model keeps every time; only the display is reduced.
   */
  const TIMED = {
    fair: (f) => f.track !== 'main',
    reload: (f) => f.track !== 'main' || f.tag === 'Stale',
    sem: (f) => f.track !== 'main' || f.tag === 'Carol waits' || f.tag === 'Dan: 503',
    cache: (f) => f.tag === 'Stale refresh',
  };
  /** Per step: timed or not; who acts (a caller whose state changes, or the step's own "by"); any Redis change. */
  function annotate(m) {
    let prev = null;
    for (const f of m.frames) {
      f.timed = TIMED[m.kind](f);
      const before = prev && prev.track === f.track ? prev.callers || [] : [];
      f.acting = f.by || (f.callers || []).filter((c) => {
        if (c.st === 'none') return false;
        const p = before.find((x) => x.p.label === c.p.label);
        return p ? p.st !== c.st : prev && prev.track === f.track;
      }).map((c) => c.p.label);
      f.changed = JSON.stringify(f.before.keys) !== JSON.stringify(f.after.keys);
      f.chan = chanEvents(f);
      prev = f;
    }
    return m;
  }
  /**
   * Pub/Sub activity of a step, read from the step itself: SUBSCRIBE / UNSUBSCRIBE are the listeners that appear or
   * disappear between the store before and after (a crashed server's subscription disappears too); PUBLISH is the
   * step's own message (`pub`, with the servers that received it). Nothing is added for the picture.
   */
  function chanEvents(f) {
    const b = (f.before && f.before.subs) || {};
    const a = (f.after && f.after.subs) || {};
    const sub = [];
    const unsub = [];
    for (const [ch, list] of Object.entries(a)) for (const x of list) if (!(b[ch] || []).includes(x)) sub.push([ch, x]);
    for (const [ch, list] of Object.entries(b)) for (const x of list) if (!(a[ch] || []).includes(x)) unsub.push([ch, x]);
    const pub = f.pub || null;
    return { sub, unsub, pub, any: !!(sub.length || unsub.length || pub) };
  }
  const model = (id) => (DEMOS[id].m = DEMOS[id].m || annotate(DEMOS[id].build()));
  const secsOrMs = (t) => (t > 0 && t < 1000 ? `${t} ms` : secs(t));
  let paintFr = null; // the frame being drawn (cards dim what this step did not change)
  const pos = (id) => (state[id] = state[id] || { i: 0, playing: false, timer: null });

  /** Field-level difference of one key between two stores: { field: 'new' | 'chg' | 'del' } and old values. */
  function diff(a, b, name) {
    const ka = a.keys[name];
    const kb = b.keys[name];
    const out = { key: !ka && kb ? 'new' : ka && !kb ? 'del' : '', f: {}, old: {} };
    const va = ka ? ka.v : null;
    const vb = kb ? kb.v : null;
    if (Array.isArray(va) || Array.isArray(vb)) {
      const A = va || [];
      const Bv = vb || [];
      for (const x of Bv) if (!A.includes(x)) out.f[x] = 'new';
      for (const x of A) if (!Bv.includes(x)) out.f[x] = 'del';
      return out;
    }
    if (typeof va === 'string' || typeof vb === 'string') {
      if (va !== vb) { out.f.value = va == null ? 'new' : vb == null ? 'del' : 'chg'; out.old.value = va; }
      return out;
    }
    for (const f of new Set([...Object.keys(va || {}), ...Object.keys(vb || {})])) {
      const x = va && f in va ? va[f] : undefined;
      const y = vb && f in vb ? vb[f] : undefined;
      if (x === undefined && y !== undefined) out.f[f] = 'new';
      else if (x !== undefined && y === undefined) { out.f[f] = 'del'; out.old[f] = x; }
      else if (x !== y) { out.f[f] = 'chg'; out.old[f] = x; }
    }
    if (ka && kb && ka.at !== kb.at) out.ttl = 'chg';
    return out;
  }
  const TAG = { new: 'new', chg: 'changed', del: 'removed' };
  /** Did this step change the key at all (created, deleted, a field or member, its expiry)? */
  const touched = (d) => !!d.key || Object.keys(d.f).length > 0 || !!d.ttl;
  const tagOf = (st) => (st ? `<em class="dm-tag ${st}">${TAG[st]}</em>` : '');

  /** One Redis structure card. rows: [{ k, v, st, old, sub }]; empty: the key does not exist. */
  function card(o) {
    const hit = o.changed != null ? o.changed : !!o.state || (o.rows || []).some((r) => r.st);
    const mark = paintFr && (paintFr.changed || (paintFr.chan && paintFr.chan.any)) ? (hit ? 'chg' : 'same') : '';
    const cls = ['dm-card', o.cls || '', o.state ? `k-${o.state}` : '', o.empty ? 'empty' : '', o.secondary ? 'sec' : '', mark].join(' ');
    return `<section class="${cls}">
      <header><b class="dm-type">${o.type}</b><span class="dm-name">${o.title}</span>${o.ttl ? `<span class="dm-ttl">${o.ttl}</span>` : ''}${tagOf(o.state)}</header>
      ${o.key ? `<div class="dm-key tk"><code>${esc(o.key)}</code></div>` : ''}
      ${o.empty ? `<div class="dm-none">${o.empty}</div>` : ''}
      ${o.body || ''}
      ${o.rows && o.rows.length ? `<table class="dm-rows">${o.rows.map((r) => `<tr class="${r.st || ''}"><th>${r.k}</th><td>${r.old != null ? `<s>${r.old}</s> → ` : ''}${r.v}${r.sub ? `<div class="dm-sub">${r.sub}</div>` : ''}</td><td class="dm-t">${tagOf(r.st)}</td></tr>`).join('')}</table>` : ''}
      ${o.foot ? `<p class="dm-foot">${o.foot}</p>` : ''}
    </section>`;
  }

  const STATE_WORD = { none: '', hold: 'holds', wait: 'waiting', notified: 'notified', run: 'acting', done: 'done', fail: 'failed', crash: 'crashed' };
  function callersLane(fr, m) {
    if (!fr.callers || (!fr.callers.length && !fr.others)) return '';
    const rel = (x) => secs(x);
    const acting = new Set(fr.acting || []);
    const items = fr.callers.map((c) => {
      const bits = [];
      if (c.limit != null) bits.push(`<span class="dm-lim">own limit: ${rel(c.limit)}</span>`);
      if (c.lease != null) bits.push(`<span class="dm-lease">${m.kind === 'sem' ? 'permit ends' : 'lease ends'} ${rel(c.lease)}</span>`);
      const timeCls = fr.timed ? '' : 'tk';
      return `<div class="dm-caller s-${c.st}${acting.has(c.p.label) ? ' now' : ''}" data-who="${esc(c.p.label)}"${acting.has(c.p.label) ? ' aria-current="true"' : ''}><div class="dm-cwho">${tok(c.p)}<span class="dm-srv">${/^Server/.test(c.p.label) ? '' : `server ${c.p.inst}`}</span></div>
        <div class="dm-cst">${c.st !== 'none' ? `<b>${STATE_WORD[c.st]}</b> · ` : ''}${esc(c.text)}</div>${bits.length ? `<div class="dm-cbits ${timeCls}">${bits.join('')}</div>` : ''}</div>`;
    });
    if (fr.others) items.push(`<div class="dm-caller s-others"><div class="dm-cwho"><span class="tok u0">${fr.others.n} other${fr.others.n === 1 ? '' : 's'}</span></div><div class="dm-cst">${esc(fr.others.text)}</div></div>`);
    return `<div class="dm-callers">${items.join('')}</div>`;
  }

  function pubsubLane(fr, m) {
    const subs = fr.subs || {};
    const chans = Object.entries(subs);
    const pub = fr.pub;
    const label = (ch) => {
      if (m.kind === 'fair') {
        const who = Object.entries(m.byOwner).find(([o]) => ch.endsWith(`:${o}`));
        return both(who ? `${who[1].label}'s own channel` : 'a waiter\'s channel', esc(ch));
      }
      if (m.kind === 'sem') return both('the pool\'s channel', esc(ch));
      return both('the lock\'s channel', esc(ch));
    };
    // this step's channel activity (SUBSCRIBE, UNSUBSCRIBE, PUBLISH and who received it); a channel whose last
    // listener left on this step is still drawn once, marked removed
    const ev = fr.chan || { sub: [], unsub: [], pub: null, any: false };
    const gone = ev.unsub.filter(([ch]) => !subs[ch]).map(([ch]) => ch);
    const all = [...chans, ...[...new Set(gone)].map((ch) => [ch, []])];
    const has = (list, ch, x) => list.some(([c, w]) => c === ch && (x == null || w === x));
    const chips = all.map(([ch, list]) => {
      const isPub = !!(pub && pub.channel === ch);
      const isSub = has(ev.sub, ch);
      const isUnsub = has(ev.unsub, ch);
      const tags = [isSub && '<em class="dm-tag new">SUBSCRIBE</em>', isUnsub && '<em class="dm-tag del">UNSUBSCRIBE</em>',
        isPub && `<em class="dm-tag pub">PUBLISH "${esc(pub.message)}"</em>`].filter(Boolean).join('');
      const who = (x) => {
        if (isPub && pub.receivers.includes(x)) return `<b class="dm-rcv">server ${x}: received, tries again</b>`;
        if (has(ev.sub, ch, x)) return `<b class="dm-new">server ${x}</b>`;
        return `server ${x}`;
      };
      const left = ev.unsub.filter(([c]) => c === ch).map(([, x]) => `<s>server ${x}</s>`);
      const listen = [...list.map(who), ...left];
      const cls = ['dm-chan', (isPub || isSub || isUnsub) && 'ch-on', isPub && 'ch-pub', isSub && !isPub && 'ch-sub', isUnsub && !isPub && !isSub && 'ch-unsub', !list.length && 'gone'].filter(Boolean).join(' ');
      return `<div class="${cls}" data-chan="${esc(ch)}"><span class="dm-cname">${label(ch)}${tags}</span><span class="dm-listen">${list.length ? 'listening' : 'nobody listening now'}: ${listen.join(', ')}</span></div>`;
    });
    let msg = '';
    if (pub) {
      const n = pub.receivers.length;
      // a message only wakes a server up: it hands over no lock and no permit (the receiver's own try decides)
      const only = n && m.kind === 'fair' ? '<small>a wake-up only: the receiver must still take the lock</small>'
        : n && m.kind === 'sem' ? '<small>a wake-up only: the receiver must still take a permit</small>' : '';
      msg = `<div class="dm-msg ${n ? '' : 'lost'}"><span class="dm-bubble">message "${esc(pub.message)}"</span><span>→ ${label(pub.channel)}</span><b>${n ? `${n} receiver${n === 1 ? '' : 's'}: ${pub.receivers.map((x) => `server ${x}`).join(', ')}` : 'nobody listening: the message is lost'}</b>${only}</div>`;
    }
    const empty = !chips.length && !msg;
    // the same rule as the structure cards: involved in this step = filled; otherwise dimmed when something else acts
    const mark = ev.any ? 'active' : paintFr && paintFr.changed ? 'same' : '';
    return `<section class="dm-pubsub ${empty ? 'empty' : ''} ${mark}"><header><b class="dm-type">PUB/SUB</b><span class="dm-name">Channels</span><span class="dm-ttl">a channel stores nothing: a message reaches only those listening right now</span></header>
      <div class="dm-chans">${msg}${chips.join('')}${empty ? '<div class="dm-none">Nobody is listening, no message on this step</div>' : ''}</div></section>`;
  }

  // ---- structure cards per demo
  function fairCards(fr, m) {
    const N = m.names;
    const a = fr.before;
    const b = fr.after;
    const who = (o) => m.byOwner[o] || { label: '?', user: 0, inst: '?' };
    const person = (o) => tok(who(o));
    const lk = RV.get(b, N.lock);
    const dl = diff(a, b, N.lock);
    const lockRows = lk ? Object.entries(lk.v).map(([o, c]) => ({ k: person(o), v: `count ${c}`, st: dl.f[o] })) : [];
    const lockCard = card({ cls: 'c-lock', changed: touched(dl),
      type: 'HASH', title: 'The lock', key: N.lock, state: dl.key, empty: lk ? '' : dl.key === 'del' ? 'deleted: nobody holds the lock' : 'no key: nobody holds the lock',
      ttl: lk ? `lease ends ${secs(lk.at)}` : '', rows: lockRows,
      foot: lk ? both('Who holds it, and how many times (re-entry).', 'field = lock owner "client id : thread id", value = hold count; PEXPIRE = lease') : '',
    });
    const q = RV.get(b, N.queue);
    const dq = diff(a, b, N.queue);
    const qa = RV.get(a, N.queue);
    const removed = qa ? qa.v.filter((x) => !(q ? q.v : []).includes(x)) : [];
    const qBody = q || removed.length ? `<div class="dm-queue"><span class="dm-qend">front</span>${(q ? q.v : []).map((o, i) => `<span class="dm-qi ${dq.f[o] || ''}">${tok(who(o), `#${i + 1}`)}</span>`).join('<i>→</i>')}${removed.map((o) => `<span class="dm-qi del">${tok(who(o))}</span>`).join('')}<span class="dm-qend">back</span></div>` : '';
    const listCard = card({ cls: 'c-list', changed: touched(dq),
      type: 'LIST', title: 'Waiting line (FIFO)', key: N.queue, state: dq.key, body: qBody,
      empty: q ? '' : removed.length ? '' : 'no key: nobody waits', foot: both('Arrival order at Redis. New waiters join at the back.', 'RPUSH to join, LPOP when the front takes the lock, LREM when a waiter gives up'),
    });
    const z = RV.get(b, N.timeout);
    const dz = diff(a, b, N.timeout);
    const za = RV.get(a, N.timeout);
    const zRows = [];
    if (z) for (const [o, s] of Object.entries(z.v).sort((x, y) => x[1] - y[1])) zRows.push({ k: person(o), v: `<b>${secs(s)}</b>`, old: dz.old[o] != null ? secs(dz.old[o]) : null, st: dz.f[o] });
    if (za) for (const o of Object.keys(za.v)) if (!z || !(o in z.v)) zRows.push({ k: person(o), v: `<s>${secs(za.v[o])}</s>`, st: 'del' });
    const zCard = card({ cls: 'c-zset', changed: touched(dz),
      type: 'ZSET', title: 'Waiting queue timeout tracking', key: N.timeout, state: dz.key, rows: zRows,
      empty: zRows.length ? '' : 'no key: nobody waits',
      foot: both('Cleanup time for each waiter: its entry is removed then if its server has disappeared. Not when the caller gives up.', 'score = epoch ms; head-only cleanup inside the lock and unlock scripts when score ≤ now'),
    });
    return `<div class="dm-cards three">${lockCard}${listCard}${zCard}</div>`;
  }

  function reloadCards(fr, m) {
    const a = fr.before;
    const b = fr.after;
    const lk = RV.get(b, m.name);
    const dl = diff(a, b, m.name);
    const who = (o) => m.byOwner[o];
    const rows = lk ? Object.entries(lk.v).map(([o, c]) => ({ k: tok(who(o)), v: `count ${c}`, st: dl.f[o] })) : [];
    const lockCard = card({ cls: 'c-lock', changed: touched(dl),
      type: 'HASH', title: 'The reload lock', key: m.name, state: dl.key, rows, ttl: lk ? `lease ends ${secs(lk.at)}` : '',
      empty: lk ? '' : dl.key === 'del' ? 'deleted: free' : 'no key: free',
      foot: both('Plain lock: one owner, a lease, nothing else.', 'RLock: HINCRBY + PEXPIRE; tryLock(0, 10 s) makes one attempt'),
    });
    const ch = RV.get(b, m.cacheName);
    const dc = diff(a, b, m.cacheName);
    const age = ch && ch.v.complete != null ? b.t - Number(ch.v.complete) : null;
    const cacheCard = card({ cls: 'c-cache', changed: touched(dc),
      type: 'HASH', title: 'Reservation cache (refresh stamp only)', key: m.cacheName, state: '', secondary: !dc.f.complete,
      rows: ch ? [{ k: '<code>complete</code>', v: `refreshed ${age == null ? '?' : secs(age)} ago`, sub: age != null ? (age < C.cacheRefreshMs ? 'fresh (under 60 s)' : 'stale (60 s or older)') : '', st: dc.f.complete }] : [],
      empty: ch ? '' : 'no key',
    });
    const none = card({ changed: false,
      type: 'LIST · ZSET', title: 'No waiting line', cls: 'ghost', secondary: true,
      body: `<p class="dm-ghost">${both('Nobody ever waits for this lock, so Redis holds no line and no cleanup times.', 'wait 0: one attempt, no RPUSH/ZADD (a plain RLock has none anyway), no SUBSCRIBE')}</p>`,
    });
    return `<div class="dm-cards three">${lockCard}${none}${cacheCard}</div>`;
  }

  function semCards(fr, m) {
    const N = m.names;
    const a = fr.before;
    const b = fr.after;
    const s = RV.get(b, N.value);
    const ds = diff(a, b, N.value);
    const z = RV.get(b, N.timeout);
    const dz = diff(a, b, N.timeout);
    const za = RV.get(a, N.timeout);
    const free = s ? Number(s.v) : null;
    const listed = z ? Object.keys(z.v).length : 0;
    const holder = (id) => m.byId[id] || { label: '?', user: 0 };
    const ended = (at) => at <= b.t;
    const entries = z ? Object.entries(z.v).sort((x, y) => x[1] - y[1]) : [];
    const slotCls = (i) => {
      if (i < entries.length) {
        const [id, at] = entries[i];
        const p = holder(id);
        return `u${p.user} ${ended(at) ? 'ended' : ''} ${dz.f[id] === 'new' ? 'newly' : ''}`;
      }
      return 'free';
    };
    const slots = `<div class="dm-slots">${Array.from({ length: m.n }, (_, i) => `<i class="${slotCls(i)}"></i>`).join('')}</div>`;
    const counter = card({ cls: 'c-count', changed: touched(ds),
      type: 'STRING', title: 'Free permits', key: N.value, state: ds.key,
      body: s ? `<div class="dm-count ${ds.f.value || ''}">${ds.old.value != null ? `<s>${ds.old.value}</s> → ` : ''}<b>${esc(s.v)}</b><span>free of ${m.n}</span>${tagOf(ds.f.value)}</div>${slots}
        <div class="dm-inv">${free} free + ${listed} listed = <b>${free + listed}</b></div>` : '',
      empty: s ? '' : 'no key yet', foot: both('One counter for every server. Coloured slots = listed permits (ended ones striped).', 'DECRBY on acquire, INCRBY on release or when an ended permit is reclaimed; never expires'),
    });
    const rows = [];
    const named = entries.filter(([id]) => !/^R\d/.test(holder(id).label) || dz.f[id] || ended(z.v[id]));
    for (const [id, at] of named.slice(0, 3)) {
      const p = holder(id);
      rows.push({ k: tok(p), v: `${ended(at) ? '<span class="dm-ended">ended</span> ' : ''}${secs(at)}`, st: dz.f[id] });
    }
    const hiddenN = entries.length - Math.min(named.length, 3);
    if (za) for (const id of Object.keys(za.v)) if (!z || !(id in z.v)) if (rows.length < 4 && (!/^R\d/.test(holder(id).label) || ended(za.v[id]))) rows.push({ k: tok(holder(id)), v: `<s>${secs(za.v[id])}</s>`, st: 'del' });
    const removedOthers = za ? Object.keys(za.v).filter((id) => (!z || !(id in z.v)) && /^R\d/.test(holder(id).label) && !ended(za.v[id])).length : 0;
    const zCard = card({ cls: 'c-zset', changed: touched(dz),
      type: 'ZSET', title: 'Permits taken (lease end)', key: N.timeout, state: dz.key, rows,
      empty: z || rows.length ? '' : 'no key: no permit taken',
      foot: [hiddenN > 0 ? `+ ${hiddenN} more listed` : '', removedOthers ? `${removedOthers} returned` : ''].filter(Boolean).join(' · ') || both('Permit id → when its lease ends. Ended ones stay until the next acquire returns them.', 'member = permit id (16 random bytes, hex), score = lease end in epoch ms'),
    });
    return `<div class="dm-cards two">${counter}${zCard}</div>`;
  }

  function cacheCards(fr, m) {
    const a = fr.before;
    const b = fr.after;
    const k = RV.get(b, m.name);
    const dk = diff(a, b, m.name);
    const PARTS = {
      s: (v) => { const p = W.parseHolder(v); return p ? `<span class="vparts"><span class="vp c1"><code>${p.vehicleId}</code><small>car</small></span><code class="colon">:</code><span class="vp c2"><code>${p.userId}</code><small>user</small></span><code class="colon">:</code><span class="vp c3"><code>${esc(p.plateSuffix)}</code><small>plate end</small></span></span>` : esc(v); },
      v: (v) => { const p = W.parseReservation(v); return p ? `<span class="vparts"><span class="vp c4"><code>${p.spaceId}</code><small>space</small></span><code class="colon">:</code><span class="vp c2"><code>${p.userId}</code><small>user</small></span><code class="colon">:</code><span class="vp c5"><code>${p.reservationId}</code><small>reservation</small></span><code class="colon">:</code><span class="vp c6"><code>${p.priceCents}</code><small>cents</small></span></span>` : esc(v); },
    };
    const looked = fr.r && fr.r.cmds && /^HMGET/.test(fr.r.cmds[0]) ? fr.r.cmds[0].split(' → ')[0].split(' ').slice(2) : [];
    const rows = [];
    for (const f of [...m.shown, ...looked.filter((x) => !m.shown.includes(x))]) {
      const v = k && f in k.v ? k.v[f] : null;
      const st = dk.f[f];
      const read = looked.includes(f);
      if (v == null && !read && !st) continue;
      let show;
      if (f === 'complete') show = v == null ? '(nil)' : `<code>${esc(v)}</code> <span class="dm-age">${both(`refreshed ${secs(m.t0 + b.t - Number(v))} ago`, `= ${T.clock(Number(v), true)}, ${secs(m.t0 + b.t - Number(v))} old`)}</span>`;
      else if (f === 'final') show = v == null ? '<span class="dm-nil">(nil): not sold out</span>' : `<code>"${esc(v)}"</code> sold out`;
      else show = v == null ? '<span class="dm-nil">(nil): unknown</span>' : PARTS[f[0]](v);
      rows.push({ k: `<code>${f}</code>${read ? '<span class="dm-read">read</span>' : ''}`, v: show, old: dk.old[f] != null && f === 'complete' ? `${secs(m.t0 + b.t - Number(dk.old[f]))} ago` : null, st });
    }
    const hash = card({ cls: 'c-cache', changed: touched(dk),
      type: 'HASH', title: `Reservation cache for ${m.d.day}`, key: m.name, state: dk.key, rows,
      ttl: k ? `expires ${Number(T.plusDays(m.d.date, 3).slice(8))} Dec, 00:00 UTC` : '',
      foot: `+ ${m.extra.length} other fields: ${m.extra.length / 2} other reservations, two fields each`,
    });
    const p = fr.path || {};
    const routes = [['cache', 'Cache only', 'no lock, no SQL'], ['select', 'Read-only SELECT', 'no lock, no permit, no booking transaction'], ['tx', 'Booking transaction', 'lock + permit + PostgreSQL transaction'], ['board', 'Board refresh', 'GET /api/spaces']];
    const route = `<section class="dm-card dm-route"><header><b class="dm-type">ANSWER</b><span class="dm-name">How this request is answered</span></header><ul>${routes.map(([kind, t1, t2]) => `<li class="${p.kind === kind ? 'on' : ''}"><b>${t1}</b><span>${t2}</span></li>`).join('')}</ul></section>`;
    return `<div class="dm-cards cache">${hash}${route}</div>`;
  }

  /**
   * The times that matter on this step, on one axis: now, lease ends, each caller's own limit, cleanup times,
   * permit ends, the cache's refresh stamp. Labels above the axis for Redis times, below for callers and now.
   */
  function timeline(fr, m) {
    const mk = [];
    const add = (at, label, kind) => mk.push({ at, label, kind });
    add(fr.t, 'now', 'now');
    const callers = fr.callers || [];
    if (m.kind === 'fair') {
      const lk = RV.get(fr.after, m.names.lock);
      if (lk) add(lk.at, `${(m.byOwner[Object.keys(lk.v)[0]] || {}).label}'s lease ends`, 'lease');
      const z = RV.get(fr.after, m.names.timeout);
      if (z) for (const [o, s] of Object.entries(z.v)) add(s, `${m.byOwner[o].label}: cleanup time`, 'cleanup');
      for (const c of callers) if (c.limit != null && (c.st === 'wait' || c.st === 'notified' || c.st === 'run')) add(c.limit, `${c.p.label} gives up`, 'limit');
    } else if (m.kind === 'reload') {
      const lk = RV.get(fr.after, m.name);
      if (lk) add(lk.at, `${m.byOwner[Object.keys(lk.v)[0]].label}'s lease ends`, 'lease');
    } else if (m.kind === 'sem') {
      const z = RV.get(fr.after, m.names.timeout);
      if (z) for (const [id, at] of Object.entries(z.v)) { const p = m.byId[id]; if (p && (!/^R\d/.test(p.label) || at <= fr.t)) add(at, `${p.label}'s permit ends`, at <= fr.t ? 'ended' : 'lease'); }
      if (z && Object.entries(z.v).some(([id]) => /^R\d/.test(m.byId[id].label) && z.v[id] > fr.t)) add(Math.max(...Object.entries(z.v).filter(([id]) => /^R\d/.test(m.byId[id].label)).map(([, at]) => at)), 'other permits end', 'lease');
      for (const c of callers) if (c.limit != null && (c.st === 'wait' || c.st === 'notified')) add(c.limit, `${c.p.label} gives up`, 'limit');
    } else {
      const k = RV.get(fr.after, m.name);
      if (k && k.v.complete != null) {
        const at = Number(k.v.complete) - m.t0;
        add(at, 'last refresh', 'cleanup');
        add(at + C.cacheRefreshMs, 'stale from here', 'lease');
      }
    }
    // same second, same kind: one label
    const merged = [];
    for (const x of mk.sort((a, b) => a.at - b.at)) {
      const y = merged.find((q) => q.kind === x.kind && Math.round(q.at / 1000) === Math.round(x.at / 1000));
      if (y) y.label = y.label.replace(/^(.*?)( gives up|: cleanup time|'s permit ends)$/, (all, who, rest) => `${who} and ${x.label.replace(rest, '')}${rest === ' gives up' ? ' give up' : rest === "'s permit ends" ? ': permits end' : rest}`);
      else merged.push(Object.assign({}, x));
    }
    const lo = Math.min(0, ...merged.map((x) => x.at)) - 1000;
    const hi = Math.max(...merged.map((x) => x.at)) + 4000;
    const span = hi - lo;
    const step = span > 90000 ? 30000 : span > 40000 ? 10000 : 5000;
    const pct = (at) => ((at - lo) / span) * 100;
    const ticks = [];
    for (let s = Math.ceil(lo / step) * step; s <= hi; s += step) ticks.push(`<i class="dm-tick" style="left:${pct(s).toFixed(2)}%"><span>${s < 0 ? `−${secs(-s)}` : secs(s)}</span></i>`);
    // greedy rows so labels never overlap (width estimated from the text: 8.6 px per character at 15 px)
    const PX = 1240;
    const rows = { up: [[], []], down: [[], []] };
    const out = [];
    for (const x of merged) {
      const side = x.kind === 'limit' || x.kind === 'now' ? 'down' : 'up';
      const w = x.label.length * 8.6 + 26;
      const cx = (pct(x.at) / 100) * PX;
      const left = Math.max(0, Math.min(PX - w, cx - w / 2));
      let row = rows[side].findIndex((r) => r.every(([a, b]) => left + w < a - 6 || left > b + 6));
      if (row < 0) row = rows[side].length - 1;
      rows[side][row].push([left, left + w]);
      out.push(`<i class="dm-pin k-${x.kind}" style="left:${pct(x.at).toFixed(2)}%"></i><span class="dm-lab k-${x.kind} ${side} r${row}" data-x="${pct(x.at).toFixed(3)}" style="left:${((left / PX) * 100).toFixed(2)}%">${esc(x.label)} · ${x.at < 0 ? `${secs(-x.at)} before` : x.at < 1000 && x.at !== 0 ? `${x.at} ms` : secs(x.at)}</span>`);
    }
    return `<section class="dm-tl"><header><b class="dm-type">TIME</b><span class="dm-name">What happens when</span><span class="dm-ttl">illustrative clock, 0 s = the first request</span></header>
      <div class="dm-axis"><div class="dm-line"></div>${ticks.join('')}${out.join('')}</div></section>`;
  }

  function cards(fr, m) {
    if (m.kind === 'fair') return fairCards(fr, m);
    if (m.kind === 'reload') return reloadCards(fr, m);
    if (m.kind === 'sem') return semCards(fr, m);
    return cacheCards(fr, m);
  }

  /** The right column: which step, what happened, why, the result; technical: the commands and the details. */
  function explain(fr, m, i, frames) {
    const track = m.tracks.find((x) => x.id === fr.track);
    const inTrack = frames.filter((x) => x.track === fr.track);
    const k = inTrack.indexOf(fr);
    const dots = inTrack.map((x, j) => `<button type="button" class="dm-dot ${j === k ? 'on' : j < k ? 'past' : ''}" data-go="${frames.indexOf(x)}" title="${esc(x.tag)}" aria-label="Step ${j + 1}: ${esc(x.tag)}">${j + 1}</button>`).join('');
    const atomic = fr.atomic ? `<div class="dm-atomic">${fr.atomic[1] ? `One atomic Lua script, explained in parts · part ${fr.atomic[0]} of ${fr.atomic[1]}` : 'One atomic Lua script: no other command runs in between'}</div>` : '';
    const calc = fr.calc ? `<details class="tk dm-det"><summary>How the score is calculated (${esc(fr.calc.shown)})</summary><ul>${fr.calc.lines.map((x) => `<li><code>${esc(x)}</code></li>`).join('')}</ul><p>Redisson rule: a new waiter's score = (the holder's lease end, or the last waiter's score) + the 10 s wait. When a waiter takes the lock, every remaining score −10 s; when one gives up, only those behind it −10 s.</p></details>` : '';
    const act = m.actual && m.actual(fr);
    const actual = act ? `<details class="tk dm-det"><summary>Actual values in Redis</summary><p>Redis stores epoch milliseconds. ${esc(act.note)}: 0 s = ${T.clock(act.t0, true)} (${act.t0}). This step: ${T.clock(act.t0 + fr.t, true)} (${act.t0 + fr.t}).</p>${(() => { const z = RV.get(fr.after, m.names.timeout); return z ? `<ul>${Object.entries(z.v).map(([o, s]) => `<li><code>ZSCORE ${esc(o)} = ${act.t0 + s}</code></li>`).join('')}</ul>` : ''; })()}${(() => { const l = RV.get(fr.after, m.names.lock); return l ? `<p><code>lock key expires at ${act.t0 + l.at} (${T.clock(act.t0 + l.at, true)})</code></p>` : ''; })()}</details>` : '';
    // long command lists (eight acquisitions, a release round) show their first lines; the rest is one click away
    const MAXC = 6;
    const cl = fr.cmds || [];
    const more = cl.length > MAXC + 1 ? `<details class="dm-more"><summary>${cl.length - MAXC} more commands</summary>${cl.slice(MAXC).map((c) => `<code>${esc(c)}</code>`).join('')}</details>` : '';
    const shown = more ? cl.slice(0, MAXC) : cl;
    const cmds = cl.length ? `<div class="tk dm-cmds"><div class="dm-call">${esc(fr.call || '')}</div><details class="dm-det dm-lua"><summary>Redis commands of this step (${cl.length})</summary>${shown.map((c) => `<code>${esc(c)}</code>`).join('')}${more}</details></div>` : fr.call ? `<div class="tk dm-cmds"><div class="dm-call">${esc(fr.call)}</div></div>` : '';
    const ids = identities(fr, m);
    return `<div class="dm-right">
      <div class="dm-head"><span class="dm-track">${esc(track.title)}</span><span class="dm-dots">${dots}</span></div>
      ${fr.explain || fr.timed ? `<div class="dm-time">${fr.explain ? '<span class="dm-xp">explanation: no Redis change</span>' : ''}${fr.timed ? `<span>time ${secsOrMs(fr.t)} <small>(illustrative clock)</small></span>` : ''}</div>` : ''}
      <h3 class="dm-title">${esc(fr.title)}</h3>
      ${atomic}
      <dl class="dm-say"><dt>What happens</dt><dd>${esc(fr.what)}</dd><dt>Why</dt><dd>${esc(fr.why)}</dd><dt>Result</dt><dd>${esc(fr.result)}</dd></dl>
      ${cmds}${calc}${ids}${actual}
    </div>`;
  }

  /** Technical layer, folded: who is behind each name on this step (lock owner ids or permit ids, and the server). */
  function identities(fr, m) {
    const rows = [];
    if (m.kind === 'fair' || m.kind === 'reload') {
      const names = m.kind === 'fair' ? [m.names.lock, m.names.queue, m.names.timeout] : [m.name];
      const owners = new Set();
      for (const S of [fr.before, fr.after]) for (const n of names) {
        const k = RV.get(S, n);
        if (k) for (const o of Array.isArray(k.v) ? k.v : Object.keys(k.v)) owners.add(o);
      }
      for (const o of owners) {
        const p = m.byOwner[o];
        if (p) rows.push(`<li>${tok(p)} <code>${esc(o)}</code><small>${/^Server/.test(p.label) ? '' : `server ${esc(p.inst)}, `}owner = Redisson client id : thread id</small></li>`);
      }
    } else if (m.kind === 'sem') {
      const ids = new Set();
      for (const S of [fr.before, fr.after]) { const z = RV.get(S, m.names.timeout); if (z) Object.keys(z.v).forEach((x) => ids.add(x)); }
      let others = 0;
      for (const id of ids) {
        const p = m.byId[id];
        if (!p) continue;
        if (/^R\d/.test(p.label)) { others++; continue; }
        rows.push(`<li>${tok(p)} <code class="pid">${esc(id)}</code><small>permit id: 16 random bytes made by ${/^Server/.test(p.label) ? esc(p.label) : `server ${esc(p.inst || '?')}`}; not the user, not the thread</small></li>`);
      }
      if (others) rows.push(`<li><span class="tok u0">${others} others</span><small>${others} more permit ids, one per booking in progress</small></li>`);
    }
    if (!rows.length) return '';
    return `<details class="tk dm-det dm-ids"><summary>Who is who (${m.kind === 'sem' ? 'permit ids' : 'lock owner ids'})</summary><ul>${rows.join('')}</ul></details>`;
  }

  function demoHTML(id) {
    const m = model(id);
    const p = pos(id);
    const frames = m.frames;
    p.i = Math.max(0, Math.min(p.i, frames.length - 1));
    const fr = frames[p.i];
    paintFr = fr;
    const tabs = m.tracks.map((tr) => `<button type="button" class="dm-tab" data-track="${tr.id}" aria-pressed="${tr.id === fr.track}">${esc(tr.title)}</button>`).join('');
    const ctl = `<div class="dm-ctl" role="toolbar" aria-label="Demo steps (the buttons at the bottom change slides)">
        <button type="button" data-act="prev" ${p.i === 0 ? 'disabled' : ''} title="Previous demo step (←)">◀ Step</button>
        <button type="button" data-act="next" class="primary" ${p.i === frames.length - 1 ? 'disabled' : ''} title="Next demo step (→)">Step ▶</button>
        <button type="button" data-act="reset" title="Back to the first demo step">⟲ Reset</button>
        <button type="button" data-act="play" aria-pressed="${p.playing}" title="Play the demo steps">${p.playing ? 'Pause' : 'Play'}</button>
      </div>`;
    return `<div class="demo d-${m.kind}" data-demo="${id}" data-i="${p.i}">
      <div class="dm-top"><div class="dm-tabs" role="group" aria-label="Examples">${tabs}</div><div class="dm-nav"><span class="dm-hint"><b>Demo step ${p.i + 1} of ${frames.length}</b><small>${p.i === frames.length - 1 ? '→ key: next slide' : '← → keys: demo steps first'}</small></span>${ctl}</div></div>
      <div class="dm-main">
        <div class="dm-left">${callersLane(fr, m)}${cards(fr, m)}${m.kind === 'cache' ? '' : pubsubLane(fr, m)}${fr.timed ? timeline(fr, m) : ''}</div>
        ${explain(fr, m, p.i, frames)}
      </div>
    </div>`;
  }

  /**
   * Place the timeline labels from their real widths: centred on their pin, kept inside the axis, and moved to
   * the next row (up to three a side) when they would touch a label already placed. Runs after every paint.
   */
  function layoutTimeline() {
    const axis = document.querySelector('#slide .demo .dm-axis');
    if (!axis) return;
    const W = axis.clientWidth;
    const rows = { up: [[], [], []], down: [[], [], []] };
    for (const lab of axis.querySelectorAll('.dm-lab')) {
      const side = lab.classList.contains('up') ? 'up' : 'down';
      const w = lab.offsetWidth;
      const left = Math.max(0, Math.min(W - w, (Number(lab.dataset.x) / 100) * W - w / 2));
      let row = rows[side].findIndex((r) => r.every(([a, b]) => left + w + 8 <= a || left >= b + 8));
      if (row < 0) row = rows[side].length - 1;
      rows[side][row].push([left, left + w]);
      lab.style.left = `${left}px`;
      lab.classList.remove('r0', 'r1', 'r2');
      lab.classList.add(`r${row}`);
    }
  }
  if (typeof window !== 'undefined') window.addEventListener('resize', layoutTimeline);

  /** Redraw only the demo (not the slide), keep the scroll and focus calm. */
  function paint(id) {
    const el = document.querySelector(`#slide .demo[data-demo="${id}"]`);
    if (!el) return;
    const openDet = [...el.querySelectorAll('details[open] summary')].map((s) => s.textContent.replace(/\(.*\)$/, ''));
    el.outerHTML = demoHTML(id);
    const now = document.querySelector(`#slide .demo[data-demo="${id}"]`);
    for (const s of now.querySelectorAll('details summary')) if (openDet.includes(s.textContent.replace(/\(.*\)$/, ''))) s.parentElement.open = true;
    layoutTimeline();
  }
  function go(id, i) {
    const m = model(id);
    const p = pos(id);
    p.i = Math.max(0, Math.min(i, m.frames.length - 1));
    if (p.i === m.frames.length - 1) stopPlay(id, true);
    paint(id);
  }
  function stopPlay(id, quiet) {
    const p = pos(id);
    p.playing = false;
    clearTimeout(p.timer);
    if (!quiet) paint(id);
  }
  function play(id) {
    const p = pos(id);
    if (p.playing) return stopPlay(id);
    const m = model(id);
    if (p.i >= m.frames.length - 1) p.i = 0;
    p.playing = true;
    const tick = () => {
      if (!p.playing || !document.querySelector(`#slide .demo[data-demo="${id}"]`)) { p.playing = false; return; }
      if (p.i >= m.frames.length - 1) return stopPlay(id);
      go(id, p.i + 1);
      p.timer = setTimeout(tick, 3200 / (PW.seq && PW.seq.state ? PW.seq.state().speed || 1 : 1));
    };
    paint(id);
    p.timer = setTimeout(tick, 1200 / (PW.seq && PW.seq.state ? PW.seq.state().speed || 1 : 1));
  }

  // ---- slide bookkeeping: a demo starts at its first step whenever its slide is opened (not on a redraw)
  let shownSlide = null;
  const curSlide = () => {
    const st = PW.seq && PW.seq.state && PW.seq.state();
    return st && st.kind === 'deck' ? st.deck.slides[st.slide] : null;
  };
  function onSlide(id) {
    if (shownSlide !== id) {
      for (const k of Object.keys(state)) if (k !== id) stopPlay(k, true);
      const p = pos(id);
      stopPlay(id, true);
      const st = PW.seq && PW.seq.state && PW.seq.state();
      const list = st && st.deck ? st.deck.slides.map((s) => s.id) : [];
      const back = shownSlide != null && list.indexOf(shownSlide) === list.indexOf(id) + 1;
      p.i = back ? model(id).frames.length - 1 : 0;
    }
  }
  function onClick(e) {
    const b = e.target && e.target.closest && e.target.closest('#slide .demo button');
    if (!b) return;
    const id = b.closest('.demo').dataset.demo;
    {
      const m = model(id);
      const p = pos(id);
      if (b.dataset.act === 'next') { stopPlay(id, true); go(id, p.i + 1); }
      else if (b.dataset.act === 'prev') { stopPlay(id, true); go(id, p.i - 1); }
      else if (b.dataset.act === 'reset') { stopPlay(id, true); go(id, 0); }
      else if (b.dataset.act === 'play') play(id);
      else if (b.dataset.track) { stopPlay(id, true); go(id, m.frames.findIndex((f) => f.track === b.dataset.track)); }
      else if (b.dataset.go != null) { stopPlay(id, true); go(id, Number(b.dataset.go)); }
      else return;
      // keep keyboard focus on the page so the arrow keys keep working after a click
      b.blur();
    }
  }

  /** Arrow keys on a demo slide: step the demo first (capture phase, before the player's own handler). */
  function keys(e) {
    if (e.target && /^(SELECT|INPUT|TEXTAREA)$/.test(e.target.tagName)) return;
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === 'Enter' && e.target && e.target.tagName === 'BUTTON') return;
    const sl = curSlide();
    if (!sl || !DEMOS[sl.id]) return;
    const id = sl.id;
    const m = model(id);
    const p = pos(id);
    let to = null;
    if (e.key === 'ArrowRight' || e.key === 'Enter') to = p.i < m.frames.length - 1 ? p.i + 1 : null;
    else if (e.key === 'ArrowLeft') to = p.i > 0 ? p.i - 1 : null;
    if (to == null) return; // the player moves to the next or previous slide
    e.preventDefault();
    e.stopImmediatePropagation();
    if (PW.seq) PW.seq.stop();
    stopPlay(id, true);
    go(id, to);
  }

  /** The footer buttons say what they move: slides in chapters 1-2, steps in a scenario. */
  function footer(kind) {
    if (typeof document === 'undefined') return;
    const prev = document.querySelector('#prev');
    const next = document.querySelector('#next');
    if (!prev || !next || prev.dataset.unit === kind) return;
    prev.dataset.unit = kind;
    prev.textContent = kind === 'slide' ? '◀ Previous slide' : '◀ Previous';
    next.textContent = kind === 'slide' ? 'Next slide ▶' : 'Next ▶';
    prev.setAttribute('aria-label', kind === 'slide' ? 'Previous slide' : 'Previous step');
    next.setAttribute('aria-label', kind === 'slide' ? 'Next slide' : 'Next step');
  }

  // ------------------------------------------------------------------------------------------- slides
  const slideOf = (id, menu, title, note, evidence) => ({
    id, menu, title, note, evidence,
    render() { onSlide(id); return demoHTML(id); },
    after() { shownSlide = id; footer('slide'); layoutTimeline(); },
  });
  const demoSlides = {
    cache: slideOf('demo-cache', '2. Demo: cache reads and writes', 'Demo: reading and writing the reservation cache',
      'Step through ten requests on one day: missing fields, answers from the cache alone, a read-only check, a lost write, its repair, refresh and sold out.',
      [I('ReservationService.java:104-195 (answerFromCommittedFacts, answerFromDatabase); ReservationStateCache.java:166-206, 246-272, 489-510'), V('ReservationCoordinationIT.lostCacheWriteIsRepairedFromPostgreSql'), EXD]),
    fair: slideOf('demo-fair', '4. Demo: fair lock, step by step', 'Demo: the fair lock, one Redis operation at a time',
      'The 3B queue-order run: Bob locks, Alice and Carol wait, each unlock tells the next in line. Three more cases: giving up, lease end, crashed waiter.',
      [I('Redisson 4.8.0 RedissonFairLock.java: tryLockInnerAsync, acquireFailedAsync, unlockInnerAsync (sources jar)'), V('ConcurrencyControlIT.spaceLockGrantsWaitersInArrivalOrderAcrossInstances'), V('ConcurrencyControlIT.lockWaitIsBoundedAndATimedOutWaiterLeavesTheQueue'), EXD]),
    reload: slideOf('demo-reload', '5. Demo: reload lock', 'Demo: the reload lock never makes anyone wait',
      'tryLock with a wait of 0: one attempt, no line, no message. A server that finds it taken answers from PostgreSQL; a crashed holder\'s lease ends it.',
      [I('ReservationStateCache.reload: tryLock(0, 10 s) (java:247, 398-405); databaseOccupancy (379-396); Redisson 4.8.0 RedissonLock'), EXD]),
    permits: slideOf('demo-permits', '7. Demo: permits', 'Demo: ten permits shared by every server',
      'Eleven bookings, ten permits: one waits and wins a returned permit, one gives up with 503. Then a crashed server\'s permit is returned lazily.',
      [I('Redisson 4.8.0 RedissonPermitExpirableSemaphore: trySetPermits, tryAcquireAsync, tryReleaseAsync; DbPermits.java:78-157'), EXD]),
  };

  // ------------------------------------------------------------------------------------------- chapter 2 fixes
  const ch2 = PW.seqChapter('structures');
  const ch1 = PW.seqChapter('keys');
  const at = (deck, id) => deck.slides.findIndex((s) => s.id === id);
  const rlock = ch2.slides[at(ch2, 'rlock')];
  const rsem = ch2.slides[at(ch2, 'rsem')];
  const chanCard = (title, chan, body, why) => `<section class="rs chan">
      <header><span class="rs-name">${title}</span><span class="type">PUB/SUB</span><span class="ttl">channel · stores nothing</span></header>
      <div class="rs-key tk"><code>channel: ${esc(chan)}</code></div>${body}<p class="rs-why">${why}</p></section>`;
  rlock.note = 'Bob\'s request holds space 15\'s lock; Alice and Carol wait, in arrival order. Three small Redis structures, plus a message to the next in line.';
  rlock.render = function render(d) {
    const run = fifoRun();
    const own = { Alice: ownerOf(run.reqs.Alice), Bob: ownerOf(run.reqs.Bob), Carol: ownerOf(run.reqs.Carol) };
    const lease = run.t.bob + C.lockLeaseMs;
    const a = lease + C.lockWaitMs;
    const c = a + C.lockWaitMs;
    const who = (u, text) => `<span class="tok u${u}">${esc(text)}</span>`;
    const rs = (o) => `<section class="rs"><header><span class="rs-name">${o.title}</span><span class="type">${o.type}</span>${o.ttl ? `<span class="ttl">${o.ttl}</span>` : ''}</header><div class="rs-key tk"><code>${esc(o.key)}</code></div>${o.body}<p class="rs-why">${o.why}</p></section>`;
    return `<div class="grid4">
      ${rs({ title: 'The lock', type: 'HASH', ttl: `lease ends ${secs(lease)}`, key: run.name,
        body: `<table class="rt"><tr><th>${both(who(2, 'Bob\'s request'), `<code>${esc(own.Bob)}</code>`)}</th><td><code>1</code><div class="ex"><span class="plain-ex">holds it, once</span></div></td></tr></table>`,
        why: 'A hash counts how many times the same request took the lock (re-entry). The lease removes the key if the server dies.' })}
      ${rs({ title: 'The waiting line', type: 'LIST', key: `redisson_lock_queue:{${run.name}}`,
        body: `<div class="queue"><span class="qend">front</span>${who(1, 'Alice')}<i>→</i>${who(3, 'Carol')}<span class="qend">back</span></div><div class="tk mono-list">1) "${esc(own.Alice)}"<br>2) "${esc(own.Carol)}"</div>`,
        why: 'Arrival order at Redis: new waiters join at the back, the front goes next.' })}
      ${rs({ title: 'Waiting queue timeout tracking', type: 'ZSET', key: `redisson_lock_timeout:{${run.name}}`,
        body: `<table class="rt"><tr><th>Alice</th><td><code>${secs(a)}</code><div class="ex"><span class="plain-ex">Bob's lease end + 10 s</span></div></td></tr><tr><th>Carol</th><td><code>${secs(c)}</code><div class="ex"><span class="plain-ex">Alice's time + 10 s</span></div></td></tr></table><div class="tk mono-list">"${esc(own.Alice)}" → ${run.t0 + a}<br>"${esc(own.Carol)}" → ${run.t0 + c}</div>`,
        why: 'Cleanup times, not deadlines: a waiter whose server died is removed then. Each caller still gives up after its own 10 s.' })}
      ${chanCard('Wake-up message', `redisson_lock__channel:{${run.name}}:${own.Alice}`,
        `<div class="wake">${who(2, 'Bob')} unlocks <i>→</i> "0" on <b>Alice's own channel</b> <i>→</i> ${who(1, 'Alice')} tries again and takes the lock</div>`,
        'One channel per waiter, so only the next in line wakes up. The message gives no ownership: the lock script decides.')}
    </div>`;
  };
  rlock.evidence = rlock.evidence.concat([I('Times: the 3B "Queue order (FIFO)" run, relative to the first click')]);
  const rsemRender = rsem.render;
  rsem.render = function render(d) {
    // the base slide, with its channel line drawn as a channel (not a stored key)
    return rsemRender(d).replace(/<div class="tk code-box">channel: ([^<]*)<br>/, (m0, chan) => `<div class="chan-note"><span class="type">PUB/SUB</span> ${both('The pool\'s channel stores nothing: it only wakes servers that are waiting right now.', `channel ${chan}: stores nothing; PUBLISH reaches current subscribers only`)}</div><div class="tk code-box">`);
  };
  // insert the demos, each after the slide it explains
  ch2.slides.splice(at(ch2, 'rcache') + 1, 0, demoSlides.cache);
  ch2.slides.splice(at(ch2, 'rlock') + 1, 0, demoSlides.fair, demoSlides.reload);
  ch2.slides.splice(at(ch2, 'rsem') + 1, 0, demoSlides.permits);
  ch2.slides.forEach((s, i) => { s.menu = s.menu.replace(/^\d+\./, `${i + 1}.`); });
  // chapter 1: a pointer to the matching demo
  const POINT = { cache: 'demo-cache', lock: 'demo-fair', reload: 'demo-reload', sem: 'demo-permits' };
  for (const sl of ch1.slides) {
    const target = POINT[sl.id];
    if (!target) continue;
    const inner = sl.render;
    sl.render = function render(d) {
      const n = ch2.slides.findIndex((s) => s.id === target) + 1;
      return `${inner(d)}<p class="v2-ptr">Step through it: chapter 2, slide ${n}</p>`;
    };
  }
  // remember which slide was drawn last (a demo restarts only when its slide is opened again)
  for (const deck of [ch1, ch2]) for (const sl of deck.slides) {
    if (DEMOS[sl.id]) continue;
    const after = sl.after;
    sl.after = function afterAll(el) { shownSlide = sl.id; footer('slide'); if (after) after(el); };
  }
  if (g.addEventListener) g.addEventListener('keydown', keys, true);
  if (g.document) g.document.addEventListener('click', onClick);

  PW.SeqDemos = {
    ids: Object.keys(DEMOS), model, pos, go, html: demoHTML, diff, fifoRun, pid,
    /** For the diagram: a scenario redraw forgets the last slide (opening the chapter again restarts its demos). */
    forget() { shownSlide = null; footer('step'); },
  };
})(globalThis);
