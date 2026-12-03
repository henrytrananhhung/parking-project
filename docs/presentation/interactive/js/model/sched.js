/*
 * Discrete-event scheduler: runs one or more request flows on the simulated clock. The flow whose clock is
 * earliest runs next; a flow waiting for a fair lock is parked until the unlock wakes it (Redis pub/sub), or until
 * its wait time ends: it then resumes with the value 'timeout'.
 * Deterministic: the same world and specs always give the same steps.
 */
(function (g) {
  'use strict';
  const PW = g.PW;

  /**
   * @param world shared world (mutated)
   * @param specs [{ req: {id, label, user, inst, ...}, flow: (world, req) => generator, at?: epoch ms }]
   */
  PW.Sched = function Sched(world, specs) {
    // Request ids come from the world, so replaying from a snapshot gives the same ids ("Previous" is exact).
    world.seq.req = world.seq.req || 0;
    for (const s of specs) s.req.id = `r${++world.seq.req}`;
    const flows = specs.map((s, i) => ({
      i, req: s.req, gen: s.flow(world, s.req), t: s.at != null ? s.at : world.t, parked: null, until: null, done: false, result: undefined,
    }));
    world.wakes = [];
    let count = 0;

    function next() {
      for (;;) {
        // A parked flow with a deadline is ready at that deadline (its wait timed out).
        const ready = flows.filter((f) => !f.done && (!f.parked || f.until != null));
        if (ready.length === 0) return null;
        const at = (f) => (f.parked ? f.until : f.t);
        ready.sort((a, b) => at(a) - at(b) || a.i - b.i);
        const f = ready[0];
        let resume;
        if (f.parked) {
          f.t = f.until;
          f.parked = null;
          f.until = null;
          resume = 'timeout';
        }
        if (f.t > world.t) world.t = f.t;
        const r = f.gen.next(resume);
        if (r.done) {
          f.done = true;
          f.result = r.value;
          continue;
        }
        const v = r.value;
        if (v && v.wait) {
          f.parked = v.wait;
          f.until = v.until != null ? v.until : null;
          continue;
        }
        count += 1;
        const step = Object.assign(v, { req: f.req, t: world.t, n: count });
        f.t = world.t + (step.dt || 0);
        for (const id of world.wakes) {
          const parked = flows.find((x) => x.req.id === id && x.parked);
          if (parked) {
            parked.parked = null;
            parked.until = null;
            parked.t = Math.max(parked.t, f.t);
          }
        }
        world.wakes = [];
        return step;
      }
    }

    return {
      next,
      flows,
      /** Runs to the end; returns every step. */
      drain() {
        const out = [];
        for (let s = next(); s; s = next()) out.push(s);
        if (flows.length) world.t = Math.max(world.t, ...flows.map((f) => f.t));
        return out;
      },
      get done() {
        return flows.every((f) => f.done);
      },
      /** Brings the world clock to the end of the last step. */
      settle() {
        world.t = Math.max(world.t, ...flows.map((f) => f.t));
      },
    };
  };

  /** Runs flows to completion without presenting them (scenario setup). */
  PW.runSilently = (world, specs) => {
    const s = PW.Sched(world, specs);
    const steps = s.drain();
    return { steps, results: s.flows.map((f) => f.result) };
  };
})(globalThis);
