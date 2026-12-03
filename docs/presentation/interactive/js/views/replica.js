/*
 * The Angular dashboard as the user sees it, rendered from world.browser only (what the page last received),
 * never from the server's truth. Structure and wording follow dashboard.html; behaviour follows dashboard.ts.
 */
(function (g) {
  'use strict';
  const PW = g.PW;
  const h = PW.h;
  const C = PW.C;

  let els = {};
  let handlers = {};
  let lastBalance = null;
  let tweenId = 0; // a newer render cancels a running count

  function mount(container, opts) {
    handlers = opts || {};
    container.innerHTML = '';
    els = {};
    els.cells = {};
    const grid = h('div', { class: 'grid', role: 'group', 'aria-label': 'Parking spaces' });
    for (let id = 1; id <= C.spaces; id++) {
      const no = h('span', { class: 'space-no' }, id);
      const info = h('span', { class: 'space-info' }, 'Free');
      const b = h('button', { type: 'button', class: 'space available', 'data-space': id }, no, info);
      b.addEventListener('click', () => handlers.onSpaceClick && handlers.onSpaceClick(id));
      els.cells[id] = { b, info };
      grid.appendChild(b);
    }
    els.grid = grid;
    els.poll = h('span', { class: 'annot', title: 'Presenter note, not part of the app' }, h('i', { class: 'ring' }), h('span', null, ''));
    els.msg = h('div');
    els.balance = h('p', { class: 'balance' }, '…');
    els.walletCard = h('section', { class: 'card' },
      h('h2', null, 'Wallet'), els.balance,
      h('form', { class: 'inline', onsubmit: (e) => e.preventDefault() },
        h('input', { name: 'amount', type: 'number', placeholder: 'Amount ($)', disabled: true }),
        h('button', { type: 'submit', class: 'primary', disabled: true }, 'Deposit')),
      h('p', { class: 'hint' }, 'Up to $1,000 per deposit. A reservation costs $10 per day.'));
    els.vehicles = h('div');
    els.reservations = h('div');
    els.boardP = h('p');
    els.loading = h('p', { class: 'hint' }, 'Loading…');
    els.overlay = h('div');
    const app = h('div', { class: 'app' },
      h('header', { class: 'topbar' }, h('h1', null, 'Parking Reservation'),
        h('div', { class: 'topbar-user' }, h('span', null, 'Signed in as ', h('strong', null, 'alice')), h('button', { type: 'button', class: 'link', tabindex: -1 }, 'Log out'))),
      h('main', { class: 'content' },
        els.msg,
        h('div', { class: 'cards' },
          els.walletCard,
          h('section', { class: 'card' }, h('h2', null, 'My vehicles'), els.vehicles,
            h('form', { class: 'inline', onsubmit: (e) => e.preventDefault() },
              h('input', { name: 'plate', placeholder: 'License plate, e.g. 51F-123.45', disabled: true }),
              h('button', { type: 'submit', disabled: true }, 'Add'))),
          h('section', { class: 'card' }, h('h2', null, 'My reservations'), els.reservations)),
        h('section', { class: 'card board-card' },
          h('div', { class: 'board-header' }, h('h2', null, 'Parking spaces'), els.boardP),
          h('div', { class: 'legend' },
            h('span', null, h('i', { class: 'swatch available' }), 'Available'),
            h('span', null, h('i', { class: 'swatch reserved' }), 'Reserved'),
            h('span', null, h('i', { class: 'swatch mine' }), 'Mine')),
          els.loading, grid)),
      els.overlay);
    els.app = app;
    const frame = h('div', { class: 'browser' },
      h('div', { class: 'chrome' },
        h('div', { class: 'dots' }, h('i'), h('i'), h('i')),
        h('div', { class: 'addr' }, h('b', null, 'parking-app'), '/#/'),
        els.poll,
        h('span', { class: 'persona' }, 'Alice\'s browser')),
      app);
    container.appendChild(frame);
  }

  /** Counts the wallet from the old to the new amount (the "money moved" moment). Resolves when done. */
  function tween(el, from, to, ms) {
    const reduce = g.matchMedia && g.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduce || !g.requestAnimationFrame) {
      el.textContent = PW.money(to);
      return Promise.resolve();
    }
    const id = tweenId;
    return new Promise((done) => {
      const t0 = performance.now();
      const tick = (now) => {
        if (id !== tweenId) return done();
        const f = Math.min(1, (now - t0) / ms);
        const e = 1 - Math.pow(1 - f, 3);
        el.textContent = PW.money(Math.round(from + (to - from) * e));
        if (f < 1) g.requestAnimationFrame(tick);
        else done();
      };
      g.requestAnimationFrame(tick);
    });
  }

  function restart(el, cls) {
    el.classList.remove(cls);
    void el.offsetWidth; // restart the CSS animation
    el.classList.add(cls);
  }

  /**
   * @param w world
   * @param step current step (focus hints) or null
   * @param opts { suggest: space id to mark, animate: boolean, idle: boolean }
   */
  function render(w, step, opts = {}) {
    const b = w.browser;
    const focus = (step && step.focus) || {};
    const rf = focus.replica;

    // Message banner (role=status, like the real page).
    els.msg.innerHTML = '';
    if (b.message) els.msg.appendChild(h('p', { class: `message ${b.message.kind}`, role: 'status' }, b.message.text));

    // Wallet.
    const balTxt = b.balanceCents == null ? '…' : PW.money(b.balanceCents);
    tweenId += 1;
    let done = Promise.resolve();
    if (opts.animate && focus.wallet && lastBalance != null && b.balanceCents != null && lastBalance !== b.balanceCents) {
      restart(els.walletCard, 'wallet-changed');
      done = tween(els.balance, lastBalance, b.balanceCents, 900 / (opts.speed || 1));
    } else els.balance.textContent = balTxt;
    lastBalance = b.balanceCents;

    // Vehicles.
    els.vehicles.innerHTML = '';
    if (!b.vehicles.length) {
      els.vehicles.appendChild(h('p', { class: 'hint' }, b.board ? 'No vehicle yet. Register a license plate to reserve a space.' : '…'));
    } else {
      const sel = h('select', { name: 'vehicle', disabled: b.busy || !opts.idle });
      for (const v of b.vehicles) {
        const o = h('option', { value: v.id }, v.plate);
        if (v.id === b.selectedVehicleId) o.selected = true;
        sel.appendChild(o);
      }
      sel.addEventListener('change', () => handlers.onVehicle && handlers.onVehicle(Number(sel.value)));
      els.vehicles.appendChild(h('label', null, 'Reserve with', sel));
    }

    // Reservations.
    els.reservations.innerHTML = '';
    if (!b.reservations.length) els.reservations.appendChild(h('p', { class: 'hint' }, b.board ? 'No reservations yet.' : '…'));
    else {
      els.reservations.appendChild(h('ul', { class: 'list' }, b.reservations.map((r) => h('li', null, 'Space ', h('strong', null, r.spaceId), ` · ${r.date} · ${r.plate}`))));
    }

    // Board header and grid.
    els.boardP.innerHTML = '';
    els.loading.style.display = b.board ? 'none' : '';
    els.grid.style.display = b.board ? '' : 'none';
    if (b.board) {
      const free = b.board.spaces.filter((s) => !s.reserved).length;
      els.boardP.append('Reserving for ', h('strong', null, b.board.date), ' · ',
        b.board.open ? h('span', { class: 'badge open' }, 'Open') : h('span', { class: 'badge closed' }, `Opens at ${b.board.opensAt} (${b.board.timezone})`),
        ` · ${free} of ${b.board.spaces.length} available`);
      const changed = new Set(opts.animate && focus.changed ? focus.changed : []);
      const focusCell = rf && typeof rf === 'object' ? rf.cell : null;
      for (const s of b.board.spaces) {
        const c = els.cells[s.id];
        c.b.className = 'space ' + (s.mine ? 'mine' : s.reserved ? 'reserved' : 'available');
        c.b.disabled = s.reserved || b.busy;
        c.b.title = s.reserved ? `Reserved (…${s.plateSuffix})` : `Reserve space ${s.id}`;
        c.info.textContent = s.reserved ? '…' + s.plateSuffix : 'Free';
        if (changed.has(s.id)) restart(c.b, 'changed');
        if (focusCell === s.id) c.b.classList.add('focus');
        else if (opts.idle && opts.suggest === s.id && !s.reserved) c.b.classList.add('suggest');
      }
    }

    // Browser confirm() dialog.
    els.overlay.innerHTML = '';
    if (b.confirm) {
      els.overlay.append(h('div', { class: 'app-dim' }),
        h('div', { class: 'confirm', role: 'dialog' }, h('div', { class: 'from' }, 'parking-app says'), h('div', { class: 'msg' }, b.confirm.text),
          h('div', { class: 'btns' }, h('span', null, 'Cancel'), h('span', { class: 'ok' }, 'OK'))));
    }

    // Presenter note: when the page will refresh the board next (setInterval 15 s).
    if (b.lastPollAt != null) {
      const left = Math.max(0, b.lastPollAt + C.pollMs - w.t);
      els.poll.style.display = '';
      els.poll.style.setProperty('--p', `${Math.round((1 - left / C.pollMs) * 100)}%`);
      els.poll.lastChild.textContent = `next board refresh in ${Math.ceil(left / 1000)} s`;
      els.poll.classList.toggle('flash', !!(opts.animate && rf === 'poll'));
    } else {
      els.poll.style.display = 'none';
    }
    return done;
  }

  PW.Replica = { mount, render };
})(globalThis);
