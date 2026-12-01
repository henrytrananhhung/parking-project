// Recording overlay for Video 01, injected by record_functional_demo.py with page.add_init_script().
// Draws ONLY presentation aids on top of the real application: step captions (left margin), the simulated business
// clock read from the backend (right margin), a visible mouse cursor (the screencast has none), element highlights,
// title/end cards, a keycap hint and a redraw of the browser's native confirm() text (native dialogs are not part of
// the page, so a screencast cannot capture them). Every element ignores the mouse (pointer-events: none) except the
// confirm redraw while it is shown. The application's DOM, styles and network calls are never changed.
(() => {
  if (window.top !== window || window.__rec) {
    return;
  }
  const STATE_KEY = '__rec_state';
  const state = readState() || { caption: null, clock: null, note: null };

  function readState() {
    try {
      return JSON.parse(sessionStorage.getItem(STATE_KEY));
    } catch {
      return null;
    }
  }

  function saveState() {
    try {
      sessionStorage.setItem(STATE_KEY, JSON.stringify(state));
    } catch {
      // about:blank (title card) has no storage: the recorder re-applies the state after navigating.
    }
  }

  const CSS = `
  #rec-root, #rec-root * { box-sizing: border-box; }
  #rec-root { position: fixed; inset: 0; pointer-events: none; z-index: 2147483000;
    font-family: 'Segoe UI', system-ui, -apple-system, Roboto, sans-serif; color: #0f172a; }
  .rec-panel { position: absolute; width: 392px; background: rgba(15, 23, 42, 0.94); color: #f8fafc;
    border-radius: 14px; box-shadow: 0 12px 32px rgba(15, 23, 42, 0.28); padding: 22px 24px;
    transition: opacity 260ms ease, transform 260ms ease; }
  .rec-hidden { opacity: 0; transform: translateY(8px); }
  #rec-caption { left: 32px; top: 84px; }
  #rec-caption .rec-step { font-size: 15px; font-weight: 700; letter-spacing: 0.12em; color: #fbbf24; }
  #rec-caption .rec-title { font-size: 29px; font-weight: 700; line-height: 1.2; margin-top: 8px; }
  #rec-caption .rec-body { font-size: 21px; line-height: 1.45; margin-top: 12px; color: #e2e8f0; }
  #rec-caption .rec-body b { color: #ffffff; white-space: nowrap; }
  #rec-caption .rec-progress { height: 5px; border-radius: 3px; background: rgba(248, 250, 252, 0.16);
    margin-top: 18px; overflow: hidden; }
  #rec-caption .rec-progress i { display: block; height: 100%; background: #fbbf24; transition: width 400ms ease; }
  #rec-clock { right: 32px; top: 84px; background: rgba(255, 251, 235, 0.97); color: #451a03;
    border: 2px dashed #d97706; box-shadow: 0 10px 26px rgba(120, 53, 15, 0.18); }
  #rec-clock .rec-label { font-size: 14px; font-weight: 700; letter-spacing: 0.12em; color: #b45309; }
  #rec-clock .rec-date { font-size: 21px; font-weight: 600; margin-top: 10px; }
  #rec-clock .rec-time { font-size: 56px; font-weight: 700; font-variant-numeric: tabular-nums; line-height: 1.1;
    margin-top: 2px; letter-spacing: 0.02em; }
  #rec-clock .rec-zone { font-size: 17px; color: #78350f; margin-top: 4px; }
  #rec-clock .rec-status { margin-top: 14px; padding: 9px 12px; border-radius: 9px; font-size: 18px;
    font-weight: 600; line-height: 1.35; }
  #rec-clock .rec-status.closed { background: #fee2e2; color: #991b1b; }
  #rec-clock .rec-status.open { background: #dcfce7; color: #166534; }
  #rec-clock .rec-source { font-size: 13.5px; color: #92400e; margin-top: 10px; line-height: 1.35; }
  #rec-note { position: absolute; right: 32px; bottom: 22px; font-size: 15px; color: #475569; white-space: nowrap; }
  .rec-hl { position: absolute; border: 4px solid #f59e0b; border-radius: 10px;
    box-shadow: 0 0 0 4px rgba(245, 158, 11, 0.22), 0 0 22px rgba(245, 158, 11, 0.45);
    transition: opacity 220ms ease; }
  .rec-hl-label { position: absolute; left: -4px; top: -38px; background: #f59e0b; color: #1c1917;
    font-size: 18px; font-weight: 700; padding: 4px 11px; border-radius: 6px; white-space: nowrap; }
  .rec-hl-label.below { top: auto; bottom: -38px; }
  #rec-zoom { left: 32px; background: #ffffff; color: #0f172a; border: 2px solid #f59e0b; }
  #rec-zoom .rec-label { font-size: 14px; font-weight: 700; letter-spacing: 0.12em; color: #b45309; }
  #rec-zoom .rec-zoom-stage { display: flex; justify-content: center; margin-top: 14px; }
  #rec-zoom .rec-zoom-scaler { transform-origin: top left;
    font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; color: var(--text, #1d2330); }
  #rec-zoom .rec-zoom-scaler > * { margin: 0 !important; }
  #rec-card { position: absolute; inset: 0; display: flex; flex-direction: column; justify-content: center;
    align-items: center; text-align: center; background: linear-gradient(135deg, #0f172a 0%, #1e293b 60%, #1e3a5f 100%);
    color: #f8fafc; transition: opacity 600ms ease; padding: 0 160px; }
  #rec-card .rec-kicker { font-size: 24px; font-weight: 700; letter-spacing: 0.16em; color: #fbbf24; }
  #rec-card h1 { font-size: 68px; margin: 18px 0 0; font-weight: 700; line-height: 1.15; }
  #rec-card .rec-sub { font-size: 30px; margin-top: 22px; color: #cbd5e1; }
  #rec-card .rec-meta { font-size: 22px; margin-top: 40px; color: #94a3b8; line-height: 1.6; }
  #rec-card ul { list-style: none; padding: 0; margin: 36px 0 0; text-align: left; }
  #rec-card li { font-size: 29px; line-height: 1.35; margin: 14px 0; padding-left: 52px; position: relative; color: #e2e8f0; }
  #rec-card li::before { content: '\\2713'; position: absolute; left: 0; top: 3px; width: 36px; height: 36px;
    border-radius: 50%; background: #16a34a; color: #fff; font-size: 22px; font-weight: 700; display: flex;
    align-items: center; justify-content: center; }
  #rec-confirm-backdrop { position: absolute; inset: 0; background: rgba(15, 23, 42, 0.12); pointer-events: auto;
    transition: opacity 160ms ease; }
  #rec-confirm { position: absolute; top: 18px; left: 50%; transform: translateX(-50%); width: 520px;
    background: #fff; border-radius: 12px; padding: 22px 24px 18px; pointer-events: auto;
    box-shadow: 0 2px 6px rgba(0, 0, 0, 0.2), 0 12px 32px rgba(0, 0, 0, 0.22); transition: opacity 160ms ease;
    font-family: 'Segoe UI', system-ui, sans-serif; color: #1f1f1f; }
  #rec-confirm .rec-origin { font-size: 17px; font-weight: 600; }
  #rec-confirm .rec-msg { font-size: 16.5px; margin-top: 14px; line-height: 1.45; }
  #rec-confirm .rec-buttons { display: flex; justify-content: flex-end; gap: 10px; margin-top: 22px; }
  #rec-confirm button { font: inherit; font-size: 15px; font-weight: 600; padding: 8px 22px; border-radius: 18px;
    border: 1px solid #c4c7c5; background: #fff; color: #0b57d0; cursor: pointer; }
  #rec-confirm button.rec-ok { background: #0b57d0; border-color: #0b57d0; color: #fff; }
  #rec-key { position: absolute; top: 22px; left: 50%; transform: translateX(-50%); background: rgba(15, 23, 42, 0.9);
    color: #fff; font-size: 22px; font-weight: 600; padding: 10px 20px; border-radius: 12px;
    transition: opacity 200ms ease; display: flex; gap: 12px; align-items: center; }
  #rec-key kbd { font: inherit; font-weight: 700; background: #f8fafc; color: #0f172a; border-radius: 7px;
    padding: 2px 12px; box-shadow: inset 0 -3px 0 #cbd5e1; }
  #rec-cursor { position: absolute; left: 0; top: 0; width: 30px; height: 30px; transform: translate(-200px, -200px);
    filter: drop-shadow(0 2px 2px rgba(0, 0, 0, 0.35)); }
  #rec-cursor .rec-ban { position: absolute; left: 18px; top: 20px; width: 22px; height: 22px; display: none; }
  #rec-cursor.ban .rec-ban { display: block; }
  .rec-ripple { position: absolute; width: 16px; height: 16px; margin: -8px 0 0 -8px; border-radius: 50%;
    border: 3px solid rgba(31, 111, 235, 0.85); animation: rec-ripple 520ms ease-out forwards; }
  @keyframes rec-ripple { from { transform: scale(0.6); opacity: 1; } to { transform: scale(3.2); opacity: 0; } }
  `;

  const CURSOR_SVG = `
    <svg width="30" height="30" viewBox="0 0 30 30"><path d="M4 2 L4 24 L9.6 18.8 L13.4 27.2 L17 25.6 L13.3 17.4
    L20.8 17.4 Z" fill="#fff" stroke="#111" stroke-width="1.6" stroke-linejoin="round"/></svg>
    <svg class="rec-ban" viewBox="0 0 22 22"><circle cx="11" cy="11" r="8.5" fill="#fff" stroke="#dc2626"
    stroke-width="3"/><line x1="5" y1="17" x2="17" y2="5" stroke="#dc2626" stroke-width="3"/></svg>`;

  let root = null;
  const el = {};
  const tracked = new Map();
  let following = false;

  function follow() {
    if (following) return;
    following = true;
    const step = () => {
      for (const t of tracked.values()) {
        const r = t.target.isConnected ? t.target.getBoundingClientRect() : null;
        const key = r ? `${r.x}|${r.y}|${r.width}|${r.height}` : 'gone';
        if (key === t.last) continue;
        t.last = key;
        if (!r) {
          t.box.style.display = 'none';
          continue;
        }
        const pad = 6;
        Object.assign(t.box.style, {
          display: 'block', left: `${r.x - pad}px`, top: `${r.y - pad}px`,
          width: `${r.width + 2 * pad}px`, height: `${r.height + 2 * pad}px`,
        });
      }
      if (tracked.size) {
        requestAnimationFrame(step);
      } else {
        following = false;
      }
    };
    requestAnimationFrame(step);
  }

  function make(tag, id, cls) {
    const node = document.createElement(tag);
    if (id) node.id = id;
    if (cls) node.className = cls;
    root.appendChild(node);
    return node;
  }

  function mount() {
    if (root || !document.body) {
      return;
    }
    const style = document.createElement('style');
    style.textContent = CSS;
    (document.head || document.documentElement).appendChild(style);
    root = document.createElement('div');
    root.id = 'rec-root';
    document.body.appendChild(root);
    el.hl = make('div', 'rec-highlights');
    el.caption = make('div', 'rec-caption', 'rec-panel rec-hidden');
    el.clock = make('div', 'rec-clock', 'rec-panel rec-hidden');
    el.note = make('div', 'rec-note');
    el.cursor = make('div', 'rec-cursor');
    el.cursor.innerHTML = CURSOR_SVG;
    renderCaption();
    renderClock();
    renderNote();
  }

  function esc(text) {
    return String(text).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  }

  // Captions use **bold** for the key value; everything else is escaped text.
  function rich(text) {
    return esc(text).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
  }

  function renderCaption() {
    if (!root) return;
    const c = state.caption;
    if (!c) {
      el.caption.classList.add('rec-hidden');
      return;
    }
    el.caption.innerHTML = `
      <div class="rec-step">STEP ${c.step} OF ${c.total}</div>
      <div class="rec-title">${esc(c.title)}</div>
      <div class="rec-body">${rich(c.body)}</div>
      <div class="rec-progress"><i style="width:${(100 * c.step) / c.total}%"></i></div>`;
    el.caption.classList.remove('rec-hidden');
  }

  function renderClock() {
    if (!root) return;
    const k = state.clock;
    if (!k) {
      el.clock.classList.add('rec-hidden');
      return;
    }
    const status = k.open
      ? `Booking for ${esc(k.targetDate)}: OPEN`
      : `Booking for ${esc(k.targetDate)}: CLOSED until ${esc(k.openTime)}`;
    el.clock.innerHTML = `
      <div class="rec-label">SIMULATED BUSINESS TIME</div>
      <div class="rec-date">${esc(k.dateLabel)}</div>
      <div class="rec-time">${esc(k.timeLabel)}</div>
      <div class="rec-zone">${esc(k.zone)} &middot; UTC${esc(k.utcOffset)}</div>
      <div class="rec-status ${k.open ? 'open' : 'closed'}">${status}</div>
      <div class="rec-source">Read from the backend's clock. The operating system clock is not changed.</div>`;
    el.clock.classList.remove('rec-hidden');
  }

  function renderNote() {
    if (!root) return;
    el.note.textContent = state.note || '';
  }

  function cursorAt(x, y) {
    if (!el.cursor) return;
    el.cursor.style.transform = `translate(${x - 4}px, ${y - 2}px)`;
    const target = document.elementFromPoint(x, y);
    const ban = !!target && getComputedStyle(target).cursor === 'not-allowed';
    el.cursor.classList.toggle('ban', ban);
  }

  window.addEventListener('mousemove', (e) => cursorAt(e.clientX, e.clientY), true);
  window.addEventListener('mousedown', (e) => {
    if (!root) return;
    const ripple = make('div', null, 'rec-ripple');
    ripple.style.left = `${e.clientX}px`;
    ripple.style.top = `${e.clientY}px`;
    setTimeout(() => ripple.remove(), 600);
  }, true);

  if (document.body) {
    mount();
  } else {
    document.addEventListener('DOMContentLoaded', mount);
  }

  window.__rec = {
    ready: () => {
      mount();
      return !!root;
    },
    setCaption(caption) {
      state.caption = caption;
      saveState();
      renderCaption();
    },
    setClock(clock) {
      state.clock = clock;
      saveState();
      renderClock();
    },
    setNote(note) {
      state.note = note;
      saveState();
      renderNote();
    },
    cursor(x, y) {
      cursorAt(x, y);
    },
    /** Rings an application element and follows it every frame (messages appear and shift the layout). */
    highlight(id, target, label, labelBelow) {
      mount();
      let box = document.getElementById(`rec-hl-${id}`);
      if (!box) {
        box = document.createElement('div');
        box.id = `rec-hl-${id}`;
        box.className = 'rec-hl';
        box.style.opacity = '0';
        el.hl.appendChild(box);
        requestAnimationFrame(() => requestAnimationFrame(() => (box.style.opacity = '1')));
      }
      box.innerHTML = label ? `<span class="rec-hl-label${labelBelow ? ' below' : ''}">${esc(label)}</span>` : '';
      tracked.set(id, { target, box, last: '' });
      follow();
    },
    clearHighlights() {
      tracked.clear();
      if (el.hl) {
        for (const box of [...el.hl.children]) {
          box.style.opacity = '0';
          setTimeout(() => box.remove(), 240);
        }
      }
      const zoom = document.getElementById('rec-zoom');
      if (zoom) {
        zoom.classList.add('rec-hidden');
        setTimeout(() => zoom.remove(), 280);
      }
    },
    /**
     * Magnified inset below the caption: a copy of the application's own element (same markup, same global CSS)
     * scaled up, so small text such as a plate suffix stays readable in a 1080p video. Labelled as a zoom.
     */
    zoom(target, label, scale) {
      mount();
      document.getElementById('rec-zoom')?.remove();
      const rect = target.getBoundingClientRect();
      scale = Math.min(scale, 340 / rect.width); // fit the 392 px panel (inner width 340 px)
      const copy = target.cloneNode(true);
      copy.removeAttribute('id');
      Object.assign(copy.style, { width: `${rect.width}px`, height: `${rect.height}px`, pointerEvents: 'none' });
      const panel = make('div', 'rec-zoom', 'rec-panel rec-hidden');
      const factor = `×${Number(scale.toFixed(1))}`;
      panel.innerHTML = `<div class="rec-label">ZOOM ${factor} &middot; ${esc(label)}</div><div class="rec-zoom-stage"><div
        class="rec-zoom-sizer"><div class="rec-zoom-scaler"></div></div></div>`;
      const sizer = panel.querySelector('.rec-zoom-sizer');
      Object.assign(sizer.style, { width: `${rect.width * scale}px`, height: `${rect.height * scale}px` });
      const scaler = panel.querySelector('.rec-zoom-scaler');
      scaler.style.transform = `scale(${scale})`;
      scaler.appendChild(copy);
      const captionBottom = el.caption.classList.contains('rec-hidden') ? 84 : el.caption.getBoundingClientRect().bottom;
      panel.style.top = `${captionBottom + 20}px`;
      root.insertBefore(panel, el.cursor);
      requestAnimationFrame(() => requestAnimationFrame(() => panel.classList.remove('rec-hidden')));
    },
    showCard(html, fadeIn) {
      mount();
      let card = document.getElementById('rec-card');
      if (!card) {
        card = make('div', 'rec-card');
      }
      card.innerHTML = html;
      if (fadeIn) {
        card.style.opacity = '0';
        requestAnimationFrame(() => requestAnimationFrame(() => (card.style.opacity = '1')));
      } else {
        card.style.opacity = '1';
      }
    },
    fadeCard() {
      const card = document.getElementById('rec-card');
      if (card) {
        card.style.opacity = '0';
        setTimeout(() => card.remove(), 650);
      }
    },
    showConfirm(origin, message) {
      mount();
      const backdrop = make('div', 'rec-confirm-backdrop');
      const box = make('div', 'rec-confirm');
      box.innerHTML = `<div class="rec-origin">${esc(origin)} says</div><div class="rec-msg">${esc(message)}</div>
        <div class="rec-buttons"><button class="rec-ok" id="rec-confirm-ok">OK</button><button>Cancel</button></div>`;
      // Keep the cursor on top of the dialog.
      root.appendChild(el.cursor);
      backdrop.style.opacity = box.style.opacity = '0';
      requestAnimationFrame(() => requestAnimationFrame(() => (backdrop.style.opacity = box.style.opacity = '1')));
    },
    hideConfirm() {
      for (const id of ['rec-confirm', 'rec-confirm-backdrop']) {
        document.getElementById(id)?.remove();
      }
    },
    keycap(key, text) {
      mount();
      const chip = make('div', 'rec-key');
      chip.innerHTML = `<kbd>${esc(key)}</kbd><span>${esc(text)}</span>`;
      setTimeout(() => (chip.style.opacity = '0'), 1300);
      setTimeout(() => chip.remove(), 1600);
    },
  };
})();
