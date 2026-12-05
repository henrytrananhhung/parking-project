/*
 * Sequence page v2 only (sequence-v2.html): the one simulation change of the improved page.
 * "Refresh already running elsewhere" gets a third board request on the same server, 1.5 s after the first, so the
 * 1 s local copy (ReservationStateCache.databaseFallback) is seen expiring:
 *   1st request: no local copy        -> PostgreSQL is queried
 *   2nd request: local copy ~400 ms   -> reused
 *   3rd request: local copy over 1 s  -> PostgreSQL is queried again
 * The third request is Alice's page again (reloaded): the setup's reload-lock holder is already labelled Bob.
 * The reload lock (held by server B until +9.6 s) and the stale Redis copy are untouched: nobody reloads.
 * Everything runs through the existing flows (PW.SeqFlows.boardFlow -> F.poll -> F.occupancy -> F.databaseOccupancy).
 * Also: wording fixes for two blurbs and four step texts ("no booking transaction"), and in plain mode the read-only
 * car check after "space already taken" is hidden (technical layer only); see the end of the file.
 */
(function (g) {
  'use strict';
  const PW = g.PW;
  const sc = PW.seqScenario('busy');
  const specs = sc.specs;
  sc.specs = (w) => [...specs(w), { req: PW.makeReq(1, 'A'), flow: PW.SeqFlows.boardFlow, at: w.t + 1500 }];
  sc.blurb = 'Another server holds the refresh lock: this one asks PostgreSQL, reuses that answer for 1 second, then asks again once it is older than 1 s.';

  // Wording only (v2): a request that loses still runs one read-only query of its car (findDayStatus) unless the
  // cache alone decides, so "no transaction" becomes "no booking transaction". No step, order or outcome changes.
  PW.seqScenario('same').blurb = "Bob's request reaches Redis 2 ms before Alice's. Alice waits in line, then hears \"taken\": no booking transaction, one read-only check of her car.";
  PW.seqScenario('taken').blurb = "Bob took space 22 after Alice's last board refresh. The server refuses with no booking transaction: one read-only check of her car.";
  const WORDING = [
    ['Someone committed while we waited: no transaction needed', 'Someone committed while we waited: no booking transaction needed'],
    ['After the reload, the next requests are answered without a transaction.', 'After the reload, the next requests are answered without a booking transaction.'],
    ['Return the original reservation and charge nothing. No transaction.', 'Return the original reservation and charge nothing. No booking transaction, no SQL.'],
    ['Anyone queued for this space now gets the answer without a transaction.', 'Anyone queued for this space now gets the answer without a booking transaction.'],
  ];
  const reword = (x) => (typeof x === 'string' ? WORDING.reduce((t, [from, to]) => t.split(from).join(to), x) : x);
  const Sched = PW.Sched;
  PW.Sched = function SchedV2(world, specs) {
    const sched = Sched(world, specs);
    const next = sched.next.bind(sched);
    // Plain mode: after "Space N is already taken", the read-only check of the car (findDayStatus) and its "space taken:
    // 409" verdict only confirm that decision, so both become technical-layer steps (tier 'tech', the page's own
    // visibility flag): no row, arrow or PostgreSQL activity in plain mode, every detail in the technical layer. The
    // steps still run and keep their order, SQL, snapshots and outcome. Hidden only when the check gives the same answer
    // (r.db 'taken'): if it finds something else (not your car, the car holds another space, a repeat), that check is
    // the reason for the answer and stays visible. Set once the verdict is known: the player runs the whole scenario
    // before the first draw.
    const pending = new Map(); // request id -> { select: its findDayStatus step, once seen }
    const carCheck = (s) => {
      const p = pending.get(s.req.id);
      if (s.branch === 'r.facts' && s.result === 'taken') { pending.set(s.req.id, { select: null }); return; }
      if (!p) return;
      if (!p.select && /^vehicles\.findDayStatus\(/.test(s.method || '')) { p.select = s; return; }
      if (p.select && s.branch === 'r.db' && s.outcome === 'reject' && s.result === 'taken') {
        for (const x of [p.select, s]) { x.tier = 'tech'; x.hiddenInPlain = 'car-check'; }
      }
      pending.delete(s.req.id);
    };
    sched.next = () => {
      const s = next();
      if (s) for (const k of ['title', 'say', 'note', 'sayNote']) if (s[k]) s[k] = reword(s[k]);
      // the ZSET score is Redisson's cleanup time for a vanished waiter, not the caller's deadline
      if (s && s.redis) s.redis = s.redis.map((x) => x.replace('<deadline>', '<cleanup time>'));
      if (s) carCheck(s);
      return s;
    };
    return sched;
  };
})(globalThis);
