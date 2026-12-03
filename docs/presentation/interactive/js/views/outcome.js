/*
 * Outcome card: the business result of a finished scenario in one sentence, with the facts that prove it
 * (money, rows, transactions, HTTP). Everything is read from the world and the steps that ran, never typed in.
 */
(function (g) {
  'use strict';
  const PW = g.PW;
  const h = PW.h;
  const Wd = PW.World;
  const money = PW.money;

  const statusOf = (s) => {
    const m = /^HTTP (\d+)/.exec(s.http || '');
    return m && (s.moves || []).some((x) => x.to === 'browser') ? Number(m[1]) : null;
  };
  const codeOf = (s) => {
    const m = /"code": "([A-Z_]+)"/.exec(s.http || '');
    return m ? m[1] : null;
  };

  /** Per request: where its board came from (chapter 3A). */
  function readSource(steps) {
    const b = (k, r) => steps.some((s) => s.branch === k && (r == null || s.result === r));
    const queries = steps.filter((s) => (s.ph === 'reload' || s.ph === 'fallback') && (s.moves || []).some((m) => m.to === 'pg')).length;
    let src;
    if (b('d.memory', 'yes')) src = 'Instance memory (sold-out copy)';
    else if (b('d.fresh', 'yes')) src = 'Redis cache, fresh';
    else if (b('d.reload')) src = 'Reloaded from PostgreSQL, cache refreshed';
    else if (b('d.fallback', 'memo')) src = 'Reused a PostgreSQL answer under 1 s old';
    else if (b('d.fallback', 'query')) src = b('d.redis', 'no') ? 'PostgreSQL directly (Redis down)' : 'PostgreSQL directly (another instance was reloading)';
    else src = 'Redis cache';
    return { src, queries };
  }

  function compute(st) {
    const w = st.world;
    const steps = st.steps;
    if (!steps.length) return null;
    const reqs = [];
    for (const s of steps) if (!reqs.some((r) => r.id === s.req.id)) reqs.push(s.req);
    if (st.chapter === '3a') {
      const free = w.browser.board ? w.browser.board.spaces.filter((s) => !s.reserved).length : null;
      const lines = reqs.map((r) => {
        const own = steps.filter((s) => s.req.id === r.id);
        const { src, queries } = readSource(own);
        return { who: `${r.label} · ${r.inst}`, what: src, n: `${queries} database ${queries === 1 ? 'query' : 'queries'}` };
      });
      const total = lines.reduce((a, l) => a + Number(l.n.split(' ')[0]), 0);
      const down = !w.redis.up;
      return {
        tone: down ? 'warn' : 'ok',
        head: down ? `Redis is down, and the board still shows ${free} of 80 free` : `The board shows ${free} of 80 spaces free`,
        facts: [
          ['Board answered from', lines.length === 1 ? lines[0].what : `${lines.length} requests, see below`],
          ['Database queries for the board', String(total)],
          ['Stale data shown', 'never'],
        ],
        lines: lines.length > 1 ? lines : [],
        takeaway: st.scenario && st.scenario.takeaway,
      };
    }
    // 3B: Alice's own request is the subject.
    const own = reqs.find((r) => r.user === w.browser.user) || reqs[0];
    const ownSteps = steps.filter((s) => s.req.id === own.id);
    const resp = [...ownSteps].reverse().find((s) => statusOf(s) != null);
    const status = resp ? statusOf(resp) : null;
    const code = resp ? codeOf(resp) : null;
    const sp = own.spaceId;
    const name = own.label;
    const before = st.base ? st.base.pg.wallets.find((x) => x.user_id === own.user).balance_cents : null;
    const after = w.pg.wallets.find((x) => x.user_id === own.user).balance_cents;
    const txs = w.pg.txs.filter((t) => t.id > st.sinceTx && t.req === own.id);
    const txText = !txs.length ? 'none needed' : txs.map((t) => t.state).join(', ');
    const holder = w.pg.reservations.find((r) => r.space_id === sp && r.reservation_date === Wd.targetDate(w) && r.tx == null);
    const holderName = holder ? Wd.nameOf(w, holder.user_id) : null;
    const replay = ownSteps.some((s) => s.result === 'replay');
    const repaired = ownSteps.some((s) => s.branch === 'r.repair');
    const wallet = before != null && before !== after ? `${money(before)} → ${money(after)}` : `${money(after)}, unchanged`;
    let tone = 'ok';
    let head;
    const facts = [];
    if (status === 201 && replay) {
      head = `${name} keeps space ${sp}, charged once`;
      facts.push(['Charged now', 'nothing'], ['Wallet', wallet], ['Transaction', txText], ['HTTP', '201, the original reservation']);
    } else if (status === 201) {
      head = `Space ${sp} is ${name}'s`;
      facts.push(['Paid', wallet], ['Transaction', txText], ['Lock and permit', 'released'], ['HTTP', '201 Created']);
    } else if (status === 503) {
      tone = 'warn';
      head = 'Redis is down: the reservation is refused safely';
      facts.push(['Written to PostgreSQL', 'nothing'], ['Wallet', wallet], ['Retry', 'after 1 s (Retry-After)'], ['HTTP', '503']);
    } else if (code === 'INSUFFICIENT_BALANCE') {
      tone = 'bad';
      head = `Not enough money: ${name} gets no space, pays nothing`;
      facts.push(['Wallet', wallet], ['Transaction', txText], ['Space ' + sp, holderName ? `${holderName}'s` : 'still free'], ['HTTP', `409 ${code}`]);
    } else if (code === 'SPACE_ALREADY_RESERVED') {
      tone = 'bad';
      head = `Space ${sp} was already ${holderName || 'someone else'}'s`;
      facts.push(['Charged', before === after ? 'nothing' : wallet], ['Transaction', txText]);
      if (repaired) facts.push(['Cache', 'repaired from PostgreSQL']);
      facts.push(['HTTP', `409 ${code}`]);
    } else if (code === 'RESERVATION_CLOSED' || (!status && ownSteps.some((s) => s.branch === 'r.client'))) {
      tone = 'bad';
      head = 'Not open yet: refused before any work';
      facts.push(['Redis and database', 'not touched'], ['Opens', '20:00 Vietnam time'], ['HTTP', status ? `409 ${code}` : 'not sent']);
    } else if (status) {
      tone = 'bad';
      head = `${status}${code ? ` ${code}` : ''}`;
      facts.push(['Wallet', wallet]);
    } else return null;
    const lines = reqs.filter((r) => r.id !== own.id).map((r) => {
      const rs = steps.filter((s) => s.req.id === r.id);
      const last = [...rs].reverse().find((s) => statusOf(s) != null);
      const t = last ? statusOf(last) : null;
      return { who: `${r.label} · ${r.inst}`, what: t === 201 ? `space ${r.spaceId}: 201 Created` : t ? `${t} ${codeOf(last) || ''}` : 'no answer yet', n: '' };
    });
    return { tone, head, facts, lines, takeaway: st.scenario && st.scenario.takeaway };
  }

  function render(layer, st, animate) {
    layer.innerHTML = '';
    if (!st.done) return;
    const o = compute(st);
    if (!o) return;
    const cardEl = h('section', { class: ['outcome-card', `o-${o.tone}`, animate && 'enter'], role: 'status', 'aria-live': 'polite' },
      h('div', { class: 'o-mark', 'aria-hidden': 'true' }, o.tone === 'ok' ? '✓' : o.tone === 'warn' ? '!' : '✕'),
      h('div', { class: 'o-main' },
        h('h3', null, o.head),
        h('dl', { class: 'o-facts' }, o.facts.map(([k, v]) => h('div', null, h('dt', null, k), h('dd', { class: String(v).length > 18 ? 'long' : null }, v)))),
        o.lines.length ? h('ul', { class: 'o-lines' }, o.lines.map((l) => h('li', null, h('b', null, l.who), h('span', null, l.what), l.n ? h('small', null, l.n) : null))) : null,
        o.takeaway ? h('p', { class: 'o-take' }, o.takeaway) : null));
    layer.append(cardEl);
  }

  PW.Outcome = { compute, render };
})(globalThis);
