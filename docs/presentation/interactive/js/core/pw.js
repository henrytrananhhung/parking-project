/* Parking walkthrough — shared namespace and small helpers (no dependencies, works on file://). */
(function (g) {
  'use strict';
  const PW = (g.PW = g.PW || {});
  PW.version = '0.1 prototype (chapters 3A and 3B)';

  // ---- Time. The model clock is epoch ms (UTC). The business zone is Asia/Ho_Chi_Minh = UTC+7, no DST.
  const TZ_MS = 7 * 3600 * 1000;
  const pad = (n, w = 2) => String(n).padStart(w, '0');
  PW.time = {
    /** Epoch ms for a wall-clock time in the business zone. */
    ict(y, mo, d, h = 0, mi = 0, s = 0, ms = 0) {
      return Date.UTC(y, mo - 1, d, h, mi, s, ms) - TZ_MS;
    },
    parts(t) {
      const d = new Date(t + TZ_MS);
      return {
        y: d.getUTCFullYear(), mo: d.getUTCMonth() + 1, d: d.getUTCDate(),
        h: d.getUTCHours(), mi: d.getUTCMinutes(), s: d.getUTCSeconds(), ms: d.getUTCMilliseconds(),
      };
    },
    /** "20:00:03" or "20:00:03.412" in the business zone. */
    clock(t, withMs) {
      const p = PW.time.parts(t);
      return `${pad(p.h)}:${pad(p.mi)}:${pad(p.s)}` + (withMs ? '.' + pad(p.ms, 3) : '');
    },
    /** Business-zone calendar date "YYYY-MM-DD". */
    localDate(t) {
      const p = PW.time.parts(t);
      return `${p.y}-${pad(p.mo)}-${pad(p.d)}`;
    },
    plusDays(date, n) {
      const [y, m, d] = date.split('-').map(Number);
      const x = new Date(Date.UTC(y, m - 1, d + n));
      return `${x.getUTCFullYear()}-${pad(x.getUTCMonth() + 1)}-${pad(x.getUTCDate())}`;
    },
    /** 00:00 UTC of a date, epoch ms (ReservationStateCache.expiryOf uses date + 3 days at UTC midnight). */
    utcMidnight(date) {
      const [y, m, d] = date.split('-').map(Number);
      return Date.UTC(y, m - 1, d);
    },
    iso(t) {
      return new Date(t).toISOString().replace('.000Z', 'Z');
    },
    /** Short human duration: "350 ms", "12 s", "2 d 23 h". */
    dur(ms) {
      if (ms < 0) ms = 0;
      if (ms < 1000) return `${Math.round(ms)} ms`;
      if (ms < 60_000) return `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s`;
      if (ms < 3_600_000) return `${Math.floor(ms / 60_000)} min ${Math.round((ms % 60_000) / 1000)} s`;
      if (ms < 86_400_000) return `${Math.floor(ms / 3_600_000)} h ${Math.round((ms % 3_600_000) / 60_000)} min`;
      return `${Math.floor(ms / 86_400_000)} d ${Math.round((ms % 86_400_000) / 3_600_000)} h`;
    },
    /** "4 Dec" from "2026-12-04". */
    shortDate(date) {
      const [, m, d] = date.split('-').map(Number);
      return `${d} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][m - 1]}`;
    },
  };

  PW.money = (cents) => `$${(cents / 100).toFixed(2)}`;
  /** ReservationMapper.plateSuffix: the last 3 characters ("51F12345" -> "345"). */
  PW.suffix = (plate) => (plate.length <= 3 ? plate : plate.slice(plate.length - 3));
  PW.clone = (o) => (typeof structuredClone === 'function' ? structuredClone(o) : JSON.parse(JSON.stringify(o)));

  /** Tiny DOM builder for the views (browser only). h('div', {class: 'x'}, 'text', child) */
  PW.h = function h(tag, attrs, ...children) {
    const svg = tag.startsWith('svg:');
    const el = svg ? document.createElementNS('http://www.w3.org/2000/svg', tag.slice(4)) : document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v == null || v === false) continue;
        if (k === 'class') el.setAttribute('class', Array.isArray(v) ? v.flat(Infinity).filter(Boolean).join(' ') : v);
        else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
        else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
        else if (k === 'html') el.innerHTML = v;
        else el.setAttribute(k, v === true ? '' : v);
      }
    }
    for (const c of children.flat(Infinity)) {
      if (c == null || c === false) continue;
      el.appendChild(typeof c === 'object' ? c : document.createTextNode(String(c)));
    }
    return el;
  };
})(globalThis);
