// Builds docs/presentation/checkpoint-2/checkpoint-2.pptx: the second-checkpoint deck (editable, 16:9) with pptxgenjs.
// It extends the cost-optimization deck. That deck's generator (docs/presentation/cost-optimization/build/build-deck.js)
// is not changed. Its fourteen appendix slides are copied here verbatim (labels A1–A14 → G2–G15; one corrected A7 bullet,
// N6). Its five main slides were redesigned for checkpoint 2 (approved 4 Dec revision: slides 6–10); every number they
// showed is still in this deck with its metric, unit, test and configuration (checked by check_preserved.py).
// New: recap, agenda, the overview picture, the live walkthrough (four chapters), guarantees and limits, summary,
// a zone index and appendix zones A–G (D1 = the fair-lock detail picture). The two pictures are corrected copies
// made by fix_diagrams.py (assets/), never the originals.
// Numbers: evidence.json (extract_evidence.py: the cost evidence) and checkpoint.json (extract_checkpoint.py:
// checkpoint-1 results, test counts, code facts). Speaker notes: notes.js. Run through build.sh.
'use strict';

const path = require('path');
const fs = require('fs');
const PptxGenJS = require('pptxgenjs');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const sharp = require('sharp');
const fa = require('react-icons/fa');

const HERE = __dirname;
const ROOT = path.resolve(HERE, '..', '..', '..', '..');
const { applyTheme } = require(path.join(ROOT, '.claude', 'skills', 'pptx', 'scripts', 'apply_theme.js'));
const EV = require('./evidence.json');
const CK = require('./checkpoint.json');
const NOTES = require('./notes.js');
const OUT = process.env.DECK_OUT ? path.resolve(process.env.DECK_OUT) : path.resolve(HERE, '..', 'checkpoint-2.pptx');
// The live walkthrough, relative to the deck (no #fragment: some shells treat "file.html#fifo" as the file name).
const DEMO_HTML = '../interactive/dist/parking-sequence-diagram-v2.html';
if (!fs.existsSync(path.resolve(path.dirname(OUT), DEMO_HTML))) throw new Error(`demo page not found next to the deck: ${DEMO_HTML}`);
// Slide 3: the user's current overview picture, exactly as placed in PowerPoint on 4 Dec (bytes, position, size, in front of
// the title), kept unchanged. D1: the corrected copy made by fix_diagrams.py (the originals are never changed).
const OVERVIEW = { path: path.join(HERE, 'assets', 'overview-current.png'), w: 1622, h: 970 };
const DETAIL = { path: path.join(HERE, 'assets', 'fair-lock-detail.png'), w: 1448, h: 986 };
for (const p of [OVERVIEW, DETAIL]) if (!fs.existsSync(p.path)) throw new Error(`picture missing (D1: run fix_diagrams.py first): ${p.path}`);
// The date the interactive page and the pictures use.
const DEMO_DATE = '2026-12-04';

// ---------- deck order ----------
const MAIN = ['recap', 'agenda', 'overview', 'demo', 'limits', 'cost', 'sqlWhy', 'sqlVal', 'run15', 'rec', 'summary'];
// Appendix zones: always a letter and a name, never colour alone.
const ZONES = {
  A: { name: 'Redis Key Design', fill: '2D8B8B', ink: 'FFFFFF', kicker: '2D8B8B', pale: 'E3F1F1' },
  B: { name: 'Redis & PostgreSQL Structures', fill: '4A6FA5', ink: 'FFFFFF', kicker: '4A6FA5', pale: 'E4EAF3' },
  C: { name: 'Reservation Flow & Concurrency', fill: 'D1603D', ink: 'FFFFFF', kicker: 'B9502F', pale: 'F8E3DC' },
  D: { name: 'FIFO / FCFS', fill: 'E9B44C', ink: '1A2332', kicker: '9A6A12', pale: 'FBF0D9' },
  E: { name: 'Cache Management & Consistency', fill: '6B4E8C', ink: 'FFFFFF', kicker: '6B4E8C', pale: 'ECE6F2' },
  F: { name: 'Failure Handling', fill: '66758A', ink: 'FFFFFF', kicker: '5A6779', pale: 'E8EBEF' },
  G: { name: 'Performance & Cost Evidence', fill: '2B3A4F', ink: 'FFFFFF', kicker: '2B3A4F', pale: 'E6E9EE' },
};
// [id, title, zone, G sub-group, short label for the index]
const APPENDIX = [
  ['aKeys', 'Redis keys: names, scope, lifetime, alternatives', 'A', null, 'Keys: names, scope, lifetime'],
  ['aRedis', 'Redis data structures, with example values', 'B', null, 'Redis data structures'],
  ['aSchema', 'PostgreSQL tables and constraints', 'B', null, 'PostgreSQL tables, constraints'],
  ['aSeq', 'Reservation sequence, step by step', 'C', null, 'Sequence, step by step'],
  ['aLimits', 'Lock, permits, pool and transaction', 'C', null, 'Lock, permits, pool, transaction'],
  ['aFifoPic', 'How the fair lock keeps the line', 'D', null, 'Inside the lock: picture'],
  ['aFifo', 'FIFO / FCFS: what is guaranteed, what is not', 'D', null, 'Guaranteed vs not guaranteed'],
  ['aCacheLife', 'Cache lifecycle: reads, writes, refresh', 'E', null, 'Reads, writes, refresh'],
  ['aCacheCons', 'Cache consistency: cases, limits, improvements', 'E', null, 'Cases, limits, improvements'],
  ['aFail', 'Failure handling: behaviour and test status', 'F', null, 'Failures: behaviour and tests'],
  ['aPerf', 'Performance evidence and configuration', 'G', 'Performance & config', 'Results and configuration'],
  ['aSqlTs', 'Cloud SQL on 2 vCPU: per-minute monitoring', 'G', 'Cloud SQL', '2 vCPU: per-minute monitoring'],
  ['aSqlRuns', 'Cloud SQL on 2 vCPU: every load test', 'G', 'Cloud SQL', '2 vCPU: every load test'],
  ['aSizing', 'Cloud SQL sizing calculation', 'G', 'Cloud SQL', 'Sizing calculation'],
  ['aSqlMem', 'Cloud SQL on 1 vCPU: memory and swap samples', 'G', 'Cloud SQL', '1 vCPU: memory and swap'],
  ['aSqlTable', 'Cloud SQL: all before-and-after results', 'G', 'Cloud SQL', 'All before-and-after results'],
  ['aSqlSpike', 'Cloud SQL: where the spike regression is', 'G', 'Cloud SQL', 'Where the spike regression is'],
  ['aRunTable', 'Cloud Run 2 GiB vs 1.5 GiB: all results', 'G', 'Cloud Run', '2 GiB vs 1.5 GiB: all results'],
  ['aRunOpening', 'Cloud Run 1.5 GiB: opening and garbage collection', 'G', 'Cloud Run', 'Opening and garbage collection'],
  ['aRouting', 'Cloud Run 1.5 GiB: the routing drop', 'G', 'Cloud Run', 'The routing drop'],
  ['aCosts', 'Cost calculation and list prices', 'G', 'Costs & status', 'Cost calculation, list prices'],
  ['aPricing', 'Cost cross-check: Google Cloud Pricing Calculator', 'G', 'Costs & status', 'Pricing Calculator cross-check'],
  ['aRejected', 'Rejected Cloud Run experiments', 'G', 'Costs & status', 'Rejected Cloud Run tests'],
  ['aOpen', 'Open issues, labels and evidence', 'G', 'Costs & status', 'Open issues and evidence'],
  ['aVideo04', 'Video 04: the Video 03 test on 1 vCPU / 3.75 GB', 'G', 'Cloud SQL', 'Video 04: Video 03 test re-run'],
];
const DECK_ORDER = [...MAIN, 'aidx', ...APPENDIX.map((a) => a[0])];
const NUM = Object.fromEntries(DECK_ORDER.map((id, i) => [id, i + 1]));
const APX = (() => {
  const seen = {};
  return Object.fromEntries(APPENDIX.map(([id, title, zone, sub, short]) => {
    seen[zone] = (seen[zone] || 0) + 1;
    return [id, { label: `${zone}${seen[zone]}`, title, zone, sub, short, group: sub || ZONES[zone].name }];
  }));
})();
const ZONE_FIRST = Object.fromEntries(Object.keys(ZONES).map((k) => [k, APPENDIX.find((a) => a[2] === k)[0]]));
const R = (s) => s.replace(/\{#(\w+)\}/g, (_, id) => {
  if (!NUM[id]) throw new Error(`unknown slide id ${id}`);
  return String(NUM[id]);
}).replace(/\{@(\w+)\}/g, (_, id) => {
  if (!APX[id]) throw new Error(`unknown appendix id ${id}`);
  return `${APX[id].label} (slide ${NUM[id]})`;
});

// ---------- theme (same as the probation deck) ----------
const THEME = {
  name: 'Ocean Depths Engineering',
  headFontFace: 'Arial',
  bodyFontFace: 'Calibri',
  colors: {
    dk1: '1A2332', lt1: 'FFFFFF', dk2: '2B3A4F', lt2: 'F1FAEE',
    accent1: '2D8B8B', accent2: 'A8DADC', accent3: 'D1603D', accent4: 'E9B44C', accent5: '4A6FA5', accent6: '66758A',
    hlink: '2D8B8B', folHlink: '4A6FA5',
  },
};
const HEX = THEME.colors;
const GRID_HEX = 'D9E2EA';
const PALE_TEAL = 'E3F1F1', PALE_AMBER = 'FBF0D9', PALE_CORAL = 'F8E3DC';

const pres = new PptxGenJS();
pres.layout = 'LAYOUT_WIDE'; // 13.333 x 7.5 in
pres.theme = { headFontFace: THEME.headFontFace, bodyFontFace: THEME.bodyFontFace };
pres.title = 'Parking Space Reservation System · checkpoint 2';
pres.subject = 'Second checkpoint: answers to the mentor feedback (sequence, Redis keys, structures, FIFO, cache, cost)';
pres.author = 'Henry Tran';

const C = pres.SchemeColor;
const NAVY = C.text1, SLATE = C.text2, WHITE = C.background1, CREAM = C.background2;
const TEAL = C.accent1, SEA = C.accent2, CORAL = C.accent3, AMBER = C.accent4, STEEL = C.accent5, GRAY = C.accent6;
const S = pres.shapes;

const W = 13.333;
const X0 = 0.6;
const CW = W - 2 * X0;
const XR = X0 + CW;
const PALE_STEEL = 'E4EAF3';

// ---------- layouts ----------
const FOOTER = 'Parking Space Reservation System · checkpoint 2';
function layout(name, o) {
  pres.defineSlideMaster({
    title: name,
    background: { color: o.bg ?? WHITE },
    objects: [
      { placeholder: { options: { name: 'kicker', type: 'body', x: X0, y: 0.32, w: o.titleW ?? CW, h: 0.3, fontSize: 12, bold: true, color: o.kicker, margin: 0, valign: 'top' }, text: '' } },
      { placeholder: { options: { name: 'title', type: 'title', x: X0, y: 0.62, w: o.titleW ?? CW, h: 0.8, fontSize: o.titleSize ?? 34, bold: true, color: o.titleColor ?? NAVY, margin: 0, valign: 'top', align: 'left' }, text: '' } },
      { text: { text: o.footer, options: { x: X0, y: 6.98, w: 6.4, h: 0.3, fontSize: 10, color: o.footerColor ?? GRAY, margin: 0, valign: 'middle' } } },
    ],
    slideNumber: { x: 12.13, y: 6.98, w: 0.6, h: 0.3, fontSize: 10, color: o.footerColor ?? GRAY, align: 'right' },
  });
}
layout('CONTENT', { footer: FOOTER, kicker: TEAL });
layout('DEMO', { footer: `${FOOTER} · live walkthrough`, kicker: SEA, bg: NAVY, titleColor: WHITE, footerColor: SEA });
layout('INDEX', { footer: 'Appendix · technical detail for questions', kicker: STEEL });
for (const [k, z] of Object.entries(ZONES)) {
  layout(`ZONE ${k}`, { footer: `Appendix · Zone ${k} · ${z.name}`, kicker: z.kicker, titleW: 10.55, titleSize: 28 });
}

// ---------- helpers ----------
const iconCache = new Map();
async function icon(name, hex) {
  const key = `${name}:${hex}`;
  if (!iconCache.has(key)) {
    const Comp = fa[name];
    if (!Comp) throw new Error(`Unknown icon ${name}`);
    const svg = renderToStaticMarkup(React.createElement(Comp, { color: `#${hex}`, size: 256 }));
    const png = await sharp(Buffer.from(svg)).png().toBuffer();
    iconCache.set(key, `image/png;base64,${png.toString('base64')}`);
  }
  return iconCache.get(key);
}
const shadow = () => ({ type: 'outer', color: HEX.dk1, opacity: 0.12, blur: 6, offset: 2, angle: 90 });
const noLine = () => ({ type: 'none' });
function text(slide, value, o) {
  slide.addText(value, { isTextBox: true, margin: 0, valign: 'top', fontSize: 14, color: NAVY, ...o });
}
function card(slide, x, y, w, h, o = {}) {
  slide.addShape(S.ROUNDED_RECTANGLE, {
    x, y, w, h, rectRadius: o.radius ?? 0.08,
    fill: { color: o.fill ?? CREAM }, line: o.line ? { color: o.line, width: o.lineWidth ?? 1.25 } : noLine(),
    shadow: o.shadow ? shadow() : undefined, objectName: o.name,
  });
}
async function iconCircle(slide, x, y, d, iconName, fill = TEAL, iconHex = HEX.lt1) {
  slide.addShape(S.OVAL, { x, y, w: d, h: d, fill: { color: fill }, line: noLine(), objectName: `icon-${iconName}` });
  const p = d * 0.24;
  slide.addImage({ data: await icon(iconName, iconHex), x: x + p, y: y + p, w: d - 2 * p, h: d - 2 * p, altText: iconName.replace(/^Fa/, '') });
}
function chip(slide, x, y, w, h, label, fill, color = WHITE, fontSize = 13, align = 'center') {
  slide.addText(label, { shape: S.ROUNDED_RECTANGLE, rectRadius: 0.08, x, y, w, h, fill: { color: fill }, line: noLine(), color, bold: true, fontSize, align, valign: 'middle', margin: 4 });
}
const bulletRuns = (items, o = {}) => items.map((t, k) => ({ text: t, options: { bullet: true, breakLine: k < items.length - 1, ...o } }));
const jump = (label, id, o = {}) => ({ text: label, options: { hyperlink: { slide: NUM[id], tooltip: `Go to slide ${NUM[id]}` }, ...o } });
const fmt = (n, d = 0) => Number(n).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
const usd = (n) => `$${fmt(n, 2)}`;
const pct = (n, d = 1) => `${Number(n).toFixed(d)}%`;

const tableOpts = (x, y, w, colW, extra = {}) => ({ x, y, w, colW, border: { type: 'solid', pt: 0.75, color: GRID_HEX }, margin: [2, 5, 2, 5], fontSize: 12, color: NAVY, valign: 'middle', ...extra });
const th = (t, o = {}) => ({ text: t, options: { bold: true, color: WHITE, fill: { color: NAVY }, ...o } });
const td = (t, o = {}) => ({ text: t, options: o });
const tdFill = (t, fill, o = {}) => ({ text: t, options: { fill: { color: fill }, ...o } });
const OK = (t = 'PASS') => tdFill(t, PALE_TEAL, { bold: true, color: TEAL, align: 'center' });
const WARN = (t) => tdFill(t, PALE_AMBER, { bold: true, color: NAVY, align: 'center' });
const BAD = (t = 'FAIL') => tdFill(t, PALE_CORAL, { bold: true, color: CORAL, align: 'center' });
const SAME = (t = '=') => tdFill(t, PALE_TEAL, { bold: true, color: TEAL, align: 'center' });

const chartBase = () => ({
  titleFontFace: '+mn-lt', titleFontSize: 13, titleColor: HEX.dk1, showTitle: true,
  catAxisLabelFontFace: '+mn-lt', valAxisLabelFontFace: '+mn-lt', dataLabelFontFace: '+mn-lt', legendFontFace: '+mn-lt',
  catAxisLabelColor: HEX.accent6, valAxisLabelColor: HEX.accent6, catAxisLabelFontSize: 11, valAxisLabelFontSize: 11,
  valGridLine: { color: GRID_HEX, size: 0.75 }, catGridLine: { style: 'none' },
  catAxisLineShow: false, valAxisLineShow: false, legendFontSize: 11, legendColor: HEX.dk1,
  dataLabelFontSize: 10, dataLabelColor: HEX.dk1,
});
const BEFORE = HEX.accent5, AFTER = HEX.accent1, LIMIT = HEX.accent3;

function caption(slide, value, y, o = {}) {
  text(slide, value, { x: X0, y, w: CW, h: 0.3, fontSize: 11, color: GRAY, ...o });
}

// Links on coloured buttons and chips: a transparent picture carries the link, so the button keeps its colours
// (pptxgenjs links only text runs and pictures, not shapes).
let CLEAR_PNG = null;
async function linkArea(slide, x, y, w, h, target, tooltip) {
  if (!CLEAR_PNG) {
    const buf = await sharp({ create: { width: 8, height: 8, channels: 4, background: { r: 255, g: 255, b: 255, alpha: 0 } } }).png().toBuffer();
    CLEAR_PNG = `image/png;base64,${buf.toString('base64')}`;
  }
  const hyperlink = typeof target === 'string' && NUM[target] ? { slide: NUM[target], tooltip: tooltip ?? `Go to slide ${NUM[target]}` } : { url: target, tooltip };
  slide.addImage({ data: CLEAR_PNG, x, y, w, h, hyperlink, altText: `Link: ${tooltip ?? target}` });
}
const zoneLink = (id, o = {}) => jump(`${APX[id].label}`, id, { bold: true, ...o });
function badge(slide, label, z) {
  slide.addShape(S.ROUNDED_RECTANGLE, { x: 11.36, y: 0.14, w: 1.47, h: 1.13, rectRadius: 0.1, fill: { color: z.pale }, line: noLine(), objectName: 'zone-band' });
  slide.addText(label, { shape: S.ROUNDED_RECTANGLE, rectRadius: 0.08, x: 11.48, y: 0.25, w: 1.23, h: 0.91, fill: { color: z.fill }, line: noLine(), color: z.ink, bold: true, fontSize: 32, align: 'center', valign: 'middle', margin: 0, fontFace: '+mj-lt', objectName: `badge-${label}` });
}
function footerLinks(slide, color) {
  slide.addText([jump('◂ Appendix index', 'aidx'), { text: '      ' }, jump('Back to Q&A ▸', 'summary')], { x: 7.2, y: 6.98, w: 4.75, h: 0.3, fontSize: 11, bold: true, color, align: 'right', valign: 'middle', margin: 0, isTextBox: true });
}
const PALE_PLUM = 'ECE6F2';

// ---------- speaker notes ----------
const wordsOf = (lines) => lines.join(' ').replace(/\[[^\]]*\]/g, ' ').split(/\s+/).filter(Boolean).length; // [stage directions] are not spoken
const mmss = (t) => { const s = Math.round(t); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
const secs = (t) => { const [m, s] = t.split(':').map(Number); return m * 60 + s; };
const RUNNING = (() => {
  let t = 0;
  return Object.fromEntries(MAIN.map((id) => { t += secs(NOTES[id].time); return [id, mmss(t)]; }));
})();
function notesText(id, n) {
  const out = [];
  const section = (head, lines) => { if (lines && lines.length) out.push('', head, ...lines); };
  const bullets = (a) => (a || []).map((t) => `• ${t}`);
  if (id === 'aidx') {
    out.push('APPENDIX INDEX — for questions only, not part of the main talk');
    section('USE', [n.use]);
    section('HOW', bullets(n.points));
    section('BACK', ['Click "Back to Q&A ▸" (bottom right), or type {#summary} and Enter.']);
    return R(out.join('\n'));
  }
  if (APX[id]) {
    const a = APX[id];
    out.push(`APPENDIX ${a.label} · ZONE ${a.zone} · ${ZONES[a.zone].name.toUpperCase()}${a.sub ? ` · ${a.sub.toUpperCase()}` : ''} — for questions only, not part of the main talk`);
    section('QUESTIONS IT ANSWERS', bullets(n.questions || [n.use]));
    section('SHORT ANSWER (15–30 s, plain)', [n.short]);
    section('TECHNICAL ANSWER', bullets(n.technical || n.points));
    section('SOURCES', bullets(n.sources || n.evidence));
    section('INTERACTIVE SCENARIO', [n.scenario || 'None: this slide is evidence only.']);
    section('MORE QUESTIONS (15–30 s answers)', (n.qa || []).flatMap(([q, ans], i) => [...(i ? [''] : []), `Q: ${q}`, `A: ${ans}`]));
    section('BACK', ['Click "◂ Appendix index" or "Back to Q&A ▸" (bottom right). Or type {#aidx} and Enter for the index, {#summary} and Enter for the summary slide.']);
    return R(out.join('\n'));
  }
  out.push(`MAIN SLIDE {#${id}} OF ${MAIN.length}`);
  section('PURPOSE', [n.purpose]);
  section('SAY', n.say);
  section('SHOW', bullets(n.show));
  section('KEY MESSAGE', [n.key]);
  section('TRANSITION', [n.transition]);
  section('TIME', [`${n.time} target · running total ${RUNNING[id]} of about 20:00${n.timeNote ? ` · ${n.timeNote}` : ''}`]);
  section('WHAT IS MEASURED, ESTIMATED OR A HYPOTHESIS', bullets(n.labels));
  out.push('', '────────────────────────────────────────');
  section('Q&A REFERENCES — NOT PART OF THE MAIN TALK', (n.qa || []).flatMap(([q, a], i) => [...(i ? [''] : []), `Q: ${q}`, `A: ${a}`]));
  section('EVIDENCE (local files)', bullets(n.evidence));
  return R(out.join('\n'));
}

let slideCount = 0;
let currentSection = null;
function newSlide(layoutName, section, kicker, title, id) {
  const expected = DECK_ORDER[slideCount];
  slideCount += 1;
  if (id !== expected) throw new Error(`Slide ${slideCount}: expected ${expected}, built ${id}`);
  if (section !== currentSection) { pres.addSection({ title: section }); currentSection = section; }
  const slide = pres.addSlide({ masterName: layoutName, sectionTitle: section });
  slide.addText(kicker, { placeholder: 'kicker' });
  slide.addText(title, { placeholder: 'title' });
  if (!NOTES[id]) throw new Error(`No notes for ${id}`);
  slide.addNotes(notesText(id, NOTES[id]));
  return slide;
}
function appendixSlide(id) {
  const a = APX[id];
  const z = ZONES[a.zone];
  const kicker = `ZONE ${a.zone}  ·  ${z.name.toUpperCase()}${a.sub ? `  ·  ${a.sub.toUpperCase()}` : ''}`;
  const slide = newSlide(`ZONE ${a.zone}`, `Appendix · Zone ${a.zone}`, kicker, a.title, id);
  badge(slide, a.label, z);
  footerLinks(slide, z.kicker);
  return slide;
}

// ---------- data helpers ----------
const K = EV.k6;
const CO = EV.costs;
const OLD = EV.oldTier;
const NEW = EV.newTier;
const CRM = EV.cloudRunMem;

// Google Cloud Pricing Calculator cross-check (3 Dec 2026): read from the calculator's own CSV exports.
const PC_DIR = path.join(ROOT, 'docs', 'presentation', 'evidence', 'pricing-calculator');
const PC = (() => {
  const res = JSON.parse(fs.readFileSync(path.join(PC_DIR, 'calculator-results.json'), 'utf8'));
  const out = {};
  for (const k of ['A', 'B', 'C']) {
    const svc = { sql: 0, run: 0, redis: 0 };
    let total = null;
    for (const line of fs.readFileSync(path.join(PC_DIR, `estimate-${k}.csv`), 'utf8').split(/\r?\n/)) {
      const cells = line.match(/("([^"]|"")*"|[^,]*)(,|$)/g).map((c) => c.replace(/,$/, '').replace(/^"|"$/g, ''));
      if (cells[5] === 'Total Price:') total = Number(cells[6]);
      else if (cells[0] && cells[6] && !Number.isNaN(Number(cells[6])) && cells[0] !== 'service_display_name') {
        const key = cells[0].startsWith('Cloud Run') ? 'run' : cells[0].includes('Cloud SQL') ? 'sql' : 'redis';
        svc[key] += Number(cells[6]);
      }
    }
    const e = res.estimates[k];
    if (!e.share_link || e.reopen.signin_redirect || Math.abs(e.reopen.total - total) > 0.005) throw new Error(`pricing calculator estimate ${k} not verified`);
    out[k] = { ...svc, total, link: e.share_link, shot: path.join(PC_DIR, `estimate-${k}-breakdown.png`) };
  }
  const half = (out.B.run - out.C.run) / 2; // linear per GiB-s: 1.5 GiB = midpoint of 2 GiB (B) and 1 GiB (C)
  out.opt = { total: out.B.total - half, run: out.B.run - half };
  out.date = new Date(res.captured_utc).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  const r2 = (n) => Math.round(n * 100) / 100;
  out.diff = { A: r2(out.A.total - CO.original), B: r2(out.B.total - CO.current), opt: r2(out.opt.total - CO.optional) };
  out.save = { sql: r2(out.A.sql - out.B.sql), run: r2(half), total: r2(out.A.total - out.opt.total) };
  // the deck keeps our own figures; the calculator must agree within the $0.02 backup estimate
  for (const [k, d] of Object.entries(out.diff)) if (Math.abs(d) > 0.025) throw new Error(`calculator ${k} differs by ${d}`);
  if (out.save.sql !== CO.saveSql || out.save.run !== CO.saveRun || out.save.total !== CO.saveTotal) throw new Error('calculator savings differ');
  return out;
})();
async function cropShot(file) {
  // the summary card, page header and Google's "estimates only" notice of the share page (1440-px-wide capture)
  const buf = await sharp(file).extract({ left: 60, top: 90, width: 1320, height: 330 }).png().toBuffer();
  return `image/png;base64,${buf.toString('base64')}`;
}

const LOAD_LABEL = (run) => {
  if (run.startsWith('vm-1000')) return '1,000/s × 30 s';
  if (run.includes('spike') || run.startsWith('conc')) return '1,500/s spike';
  return '1,500/s × 180 s';
};
const SHORT_DATE = (d) => {
  const [ymd, hm] = d.split(' ');
  const day = Number(ymd.slice(8, 10));
  return `${day} ${ymd.slice(5, 7) === '11' ? 'Nov' : 'Dec'} ${hm}`;
};
// Minutes around the opening: index 0 = the minute that contains the window opening
function aroundOpening(ts, metric, before = 1, after = 4) {
  const i = ts.findIndex((r) => (r.stage || '').includes('open'));
  const out = [];
  for (let k = i - before; k <= i + after; k += 1) out.push(ts[k] && ts[k][metric] != null ? Math.round(ts[k][metric] * 10) / 10 : 0);
  return out;
}
const MIN_LABELS = (before = 1, after = 4) => Array.from({ length: before + after + 1 }, (_, k) => `${k - before >= 0 ? '+' : '−'}${Math.abs(k - before)} min`);
const RACE = CK.race;
const SUS = CK.sustained;
const TESTS = CK.tests;
const TEST_TOTAL = TESTS.unit.tests + TESTS.integration.tests;
const CFG = CK.config;
const DEP = CK.deploy;
const dur = (s) => s.replace(/s$/, ' s');

// ---------- slides ----------
async function build() {
  // ===== M1. Recap: the project and what checkpoint 1 proved =====
  {
    const slide = newSlide('CONTENT', 'Main', 'CHECKPOINT 2  ·  WHAT CHECKPOINT 1 ALREADY PROVED', 'Parking Space Reservation System', 'recap');
    text(slide, 'THE PROJECT BRIEF', { x: X0, y: 1.5, w: 4, h: 0.28, fontSize: 11, bold: true, color: GRAY });
    const goals = ['80 spaces · $10 a day', '8 PM race for tomorrow', '1,000 users at once', 'First come, first served', 'Pay now · no double booking', '1,500 TPS for 3 min'];
    const room = CW - (goals.length - 1) * 0.12, chars = goals.reduce((a, g) => a + g.length + 3, 0);
    let gx0 = X0;
    goals.forEach((g) => { const gw = room * (g.length + 3) / chars; chip(slide, gx0, 1.8, gw, 0.48, g, CREAM, NAVY, 12.5); gx0 += gw + 0.12; });

    text(slide, `PROVEN AT CHECKPOINT 1  ·  LOAD TESTS ON GCP, ${RACE.date.toUpperCase()}`, { x: X0, y: 2.55, w: 8, h: 0.28, fontSize: 11, bold: true, color: GRAY });
    const p95max = Math.max(...Object.values(SUS.p95));
    const p99 = Object.values(SUS.p99);
    const sec = (ms) => (ms / 1000).toFixed(1);
    const tiles = [
      ['FaFlagCheckered', TEAL, `${RACE.won} / ${RACE.lotFull} / ${RACE.techErrors}`, `${fmt(RACE.racers)}-user race: won / lot full / final errors`,
        `${RACE.busy503} “busy” answers, each retried successfully · ${RACE.completionS.toFixed(2)} s`],
      ['FaTachometerAlt', STEEL, `${fmt(SUS.tps, 1)} req/s`, `${SUS.pct}% of the brief’s 1,500 TPS, for 180 s`,
        `nothing dropped · p95 ≤ ${p95max} ms · p99 ${sec(Math.min(...p99))}–${sec(Math.max(...p99))} s`],
      ['FaBalanceScale', CORAL, '0 violations', 'money and booking audit',
        `${TEST_TOTAL} automated tests pass (${TESTS.unit.tests} unit + ${TESTS.integration.tests} integration)`],
      ['FaCloud', GRAY, SUS.scaling.replace(/->/g, '→'), 'Cloud Run instances, autoscaled',
        `Cloud SQL peak ${SUS.sqlCpuPeak}% CPU, ${SUS.sqlConnPeak} connections`],
    ];
    const tw = (CW - 3 * 0.2) / 4, ty = 2.88, thh = 2.62;
    for (let i = 0; i < tiles.length; i += 1) {
      const [ic, col, big, label, note] = tiles[i];
      const x = X0 + i * (tw + 0.2);
      card(slide, x, ty, tw, thh, { fill: CREAM });
      await iconCircle(slide, x + 0.2, ty + 0.2, 0.55, ic, col);
      text(slide, big, { x: x + 0.2, y: ty + 0.85, w: tw - 0.3, h: 0.6, fontSize: 28, bold: true, color: NAVY, fontFace: '+mj-lt' });
      text(slide, label, { x: x + 0.2, y: ty + 1.45, w: tw - 0.3, h: 0.55, fontSize: 14, bold: true, color: SLATE });
      text(slide, note, { x: x + 0.2, y: ty + 2.0, w: tw - 0.3, h: 0.55, fontSize: 12, color: GRAY });
    }
    card(slide, X0, 5.78, CW, 0.98, { fill: PALE_AMBER });
    chip(slide, X0 + 0.2, 6.07, 2.15, 0.4, 'SINCE CHECKPOINT 1', AMBER, NAVY, 12);
    text(slide, [
      { text: 'Cloud SQL downsized: ', options: { bold: true } },
      { text: `about −$${Math.round(CO.saveSql)} a month (list-price estimate, not a bill), re-validated with the same tests.   ` },
      { text: 'Interactive walkthrough built.', options: { bold: true } },
    ], { x: X0 + 2.6, y: 5.78, w: CW - 2.8, h: 0.98, fontSize: 15, valign: 'middle' });
  }

  // ===== M2. Agenda =====
  {
    const slide = newSlide('CONTENT', 'Main', 'AGENDA  ·  YOUR SIX FEEDBACK POINTS', 'Today: two parts, then questions', 'agenda');
    const parts = [
      ['1', TEAL, PALE_TEAL, 'How a reservation works', 'One picture  ·  live walkthrough  ·  guarantees and limits', 'about 10 min',
        [['Sequence diagram', 'C'], ['Redis keys', 'A'], ['Data structures', 'B'], ['FIFO / FCFS', 'D'], ['Cache management', 'E']]],
      ['2', STEEL, PALE_STEEL, 'Cost optimization', 'Cloud SQL  ·  Cloud Run  ·  recommendation', 'about 7 min', [['Cost optimization', 'G']]],
    ];
    const ph = 2.05;
    parts.forEach(([n, col, fill, head, sub, time, tags], i) => {
      const y = 1.6 + i * (ph + 0.25);
      card(slide, X0, y, CW, ph, { fill });
      chip(slide, X0 + 0.3, y + 0.3, 0.9, 0.9, n, col, WHITE, 36);
      text(slide, head, { x: X0 + 1.5, y: y + 0.25, w: 7.5, h: 0.55, fontSize: 26, bold: true, fontFace: '+mj-lt' });
      text(slide, sub, { x: X0 + 1.5, y: y + 0.82, w: 8.5, h: 0.4, fontSize: 16, color: SLATE });
      text(slide, time, { x: XR - 2.5, y: y + 0.3, w: 2.2, h: 0.45, fontSize: 16, bold: true, color: col, align: 'right' });
      let tx = X0 + 1.5;
      tags.forEach(([t, z]) => { const tw = 0.55 + t.length * 0.1; chip(slide, tx, y + 1.38, tw, 0.42, t, ZONES[z].fill, ZONES[z].ink, 12.5); tx += tw + 0.12; });
    });
    text(slide, 'Then: summary and questions. Every detail is one click away in the appendix (zones A–G).', { x: X0, y: 6.38, w: CW, h: 0.38, fontSize: 15, color: SLATE });
  }

  // ===== M3. Overview picture: fair lock + global semaphore + PostgreSQL =====
  {
    const slide = newSlide('CONTENT', 'Main', 'PART 1  ·  HOW A RESERVATION WORKS', 'Redis coordinates, PostgreSQL decides', 'overview');
    const EMU = 914400;
    text(slide, [ // the appendix links, bottom right
      { text: 'Step by step', options: { color: GRAY, breakLine: true } }, zoneLink('aSeq', { breakLine: true }),
      { text: ' ', options: { fontSize: 6, breakLine: true } },
      { text: 'Inside the lock', options: { color: GRAY, breakLine: true } }, zoneLink('aFifoPic'),
    ], { x: 10492878 / EMU, y: 5120640 / EMU, w: 1424497 / EMU, h: 1143000 / EMU, fontSize: 12, color: NAVY, valign: 'bottom' });
    // the user's placement (EMU): in front of the kicker and title, which stay on the slide for navigation and links
    slide.addImage({ path: OVERVIEW.path, x: 362147 / EMU, y: 102637 / EMU, w: 9888521 / EMU, h: 5913604 / EMU, altText: 'Alice (instance A), Bob (instance B) and Carol (instance C) want space 15. One fair lock per space and date: Bob holds it, Alice waits 1st, Carol 2nd. Only the lock holder continues to the global semaphore of 10 permits shared by all spaces and instances, then one PostgreSQL transaction reserves the space, deducts the balance and records the payment. FIFO in action: Bob releases the lock, Redis notifies Alice (message 0), Alice retries and acquires the lock, Carol becomes first in line. Redis badges mark the fair lock and the semaphore.' });
  }

  // ===== M4. Live walkthrough: four chapters =====
  {
    const slide = newSlide('DEMO', 'Main', 'LIVE WALKTHROUGH  ·  INTERACTIVE SEQUENCE DIAGRAM', 'Live: one reservation, step by step', 'demo');
    const chapters = [
      ['1', 'Redis key design', 'Four key families; one hash per day holds the bookings', '#keys', '1:15'],
      ['2', 'Redis & PostgreSQL structures', 'Alice’s booking in Redis, then in PostgreSQL with its rules', '#structures', '1:15'],
      ['3A', 'Reading spaces', 'A stale board copy: one server refreshes it from PostgreSQL', '#stale', '0:45'],
      ['3B', 'Reserving a space', 'Alice, Bob and Carol queue for space 15 (FIFO). Optional: a lost cache write', '#fifo  ·  #lost', '3:15 + 0:45'],
    ];
    const cw = (CW - 3 * 0.2) / 4, cy = 1.6, chh = 3.15;
    chapters.forEach(([n, head, body, tab, time], i) => {
      const x = X0 + i * (cw + 0.2);
      card(slide, x, cy, cw, chh, { fill: SLATE });
      chip(slide, x + 0.22, cy + 0.25, 0.85, 0.62, n, AMBER, NAVY, 22);
      text(slide, time, { x: x + cw - 1.9, y: cy + 0.3, w: 1.7, h: 0.5, fontSize: 13, bold: true, color: SEA, align: 'right', valign: 'middle' });
      text(slide, head, { x: x + 0.22, y: cy + 1.05, w: cw - 0.4, h: 0.75, fontSize: 19, bold: true, color: WHITE });
      text(slide, body, { x: x + 0.22, y: cy + 1.8, w: cw - 0.4, h: 0.95, fontSize: 14, color: SEA });
      text(slide, `tab ${tab}`, { x: x + 0.22, y: cy + chh - 0.42, w: cw - 0.4, h: 0.3, fontSize: 11, color: GRAY, fontFace: 'Consolas' });
    });
    const by = 5.0;
    chip(slide, X0, by, 3.4, 0.55, '▶  Open the live walkthrough', TEAL, WHITE, 16);
    await linkArea(slide, X0, by, 3.4, 0.55, DEMO_HTML, 'Open the live walkthrough (offline page)');
    text(slide, [
      { text: 'Offline page · → or Enter = next.   If the demo fails:  ' },
      jump(R('{@aSeq} static flow'), 'aSeq', { bold: true, color: WHITE }),
      { text: '  ·  ' },
      jump(R('{@aFifoPic} FIFO picture'), 'aFifoPic', { bold: true, color: WHITE }),
    ], { x: X0 + 3.65, y: by, w: CW - 3.65, h: 0.55, fontSize: 13, color: SEA, valign: 'middle' });
    card(slide, X0, 5.95, CW, 0.8, { fill: SLATE });
    text(slide, [
      { text: 'First in line gets the first chance, not a guaranteed space. ', options: { bold: true, color: WHITE } },
      { text: 'PostgreSQL has the final word.', options: { color: SEA, bold: true } },
    ], { x: X0 + 0.3, y: 5.95, w: CW - 0.6, h: 0.8, fontSize: 18, valign: 'middle' });
  }

  // ===== M5. Guarantees and limits =====
  {
    const slide = newSlide('CONTENT', 'Main', 'PART 1  ·  CACHE AND COORDINATION', 'What is guaranteed, and where the limits are', 'limits');
    const gw = 4.35, gy = 1.5, gh = 4.78;
    card(slide, X0, gy, gw, gh, { fill: NAVY });
    await iconCircle(slide, X0 + 0.25, gy + 0.25, 0.62, 'FaShieldAlt', SEA, HEX.dk1);
    text(slide, 'Guaranteed by PostgreSQL', { x: X0 + 1.05, y: gy + 0.22, w: gw - 1.2, h: 0.7, fontSize: 19, bold: true, color: WHITE, valign: 'middle' });
    text(slide, 'whatever the cache says', { x: X0 + 0.3, y: gy + 1.0, w: gw - 0.5, h: 0.32, fontSize: 14, color: SEA });
    text(slide, bulletRuns(['No double booking', 'One space per vehicle per day', 'No negative balance', 'Booking + payment + ledger: all or nothing']), { x: X0 + 0.3, y: gy + 1.45, w: gw - 0.5, h: 2.9, fontSize: 17, color: WHITE, paraSpaceAfter: 12 });

    const lx = X0 + gw + 0.25, lw = XR - lx;
    const limits = [
      ['A wrong “taken” in the cache refuses a valid booking', 'A refresh only adds entries, and nothing compares Redis with PostgreSQL continuously. Normal operation should not create one; a manual change or a restore could. Fix: clear Redis, restart the servers.', 'aCacheCons'],
      ['Cache repair after a failed write is best-effort', 'The customer keeps the space. The copy catches up only when a later refresh succeeds (or after a refused attempt on that space): no retry, no time bound.', 'aCacheCons'],
      ['Fair per space and day, by arrival at Redis', 'Not click order, and no single line across spaces. First in line gets the first chance, not a guaranteed space.', 'aFifo'],
      ['Redis down: bookings pause', '“Busy, try again” (503) instead of guessing. The board and deposits keep working from PostgreSQL.', 'aFail'],
    ];
    const lh = 1.12;
    limits.forEach(([head, body, ref], i) => {
      const y = gy + i * (lh + 0.1);
      card(slide, lx, y, lw, lh, { fill: i < 2 ? PALE_PLUM : CREAM });
      chip(slide, lx + 0.15, y + 0.15, 0.42, 0.42, String(i + 1), i < 2 ? ZONES.E.fill : GRAY, WHITE, 14);
      text(slide, head, { x: lx + 0.72, y: y + 0.08, w: lw - 1.55, h: 0.36, fontSize: 15, bold: true });
      text(slide, body, { x: lx + 0.72, y: y + 0.44, w: lw - 1.55, h: lh - 0.48, fontSize: 12, color: SLATE });
      text(slide, [zoneLink(ref)], { x: lx + lw - 0.75, y: y + 0.1, w: 0.6, h: 0.32, fontSize: 13, align: 'right' });
    });
    text(slide, [
      { text: '10 permits normally limit bookings across all instances, not absolutely: ', options: { bold: true } },
      { text: 'an expired permit lease or lost Redis data can briefly let more in. Hikari caps database connections per instance (' },
      zoneLink('aLimits'), { text: ', ' }, zoneLink('aFail'), { text: ').' },
    ], { x: X0, y: 6.36, w: CW, h: 0.45, fontSize: 13, color: SLATE, valign: 'middle' });
  }

  // ===== 6. Infrastructure cost optimization: the financial result first (redesigned for checkpoint 2) =====
  // Approved 4 Dec revision: slides 6–10 are redesigned for a mixed audience. Every number of the cost deck's five
  // main slides is still in this deck with its metric, unit, test and configuration (check_preserved.py, FACTS).
  const SHARE = (n) => (n / CO.original * 100).toFixed(1);
  const YEAR = (n) => Math.round(n * 12 * 100) / 100;
  {
    const slide = newSlide('CONTENT', 'Main', 'PART 2  ·  YOUR FEEDBACK: REDUCE COST, KEEP PERFORMANCE AND STABILITY', 'Infrastructure cost optimization', 'cost');
    const lw = 6.35, ch = 2.08;
    // adopted (green)
    card(slide, X0, 1.5, lw, ch, { fill: PALE_TEAL, name: 'card-adopted' });
    chip(slide, X0 + 0.25, 1.68, 2.9, 0.42, 'ADOPTED  ·  CLOUD SQL', TEAL, WHITE, 14);
    text(slide, [
      { text: `−${usd(CO.saveSql)} / month`, options: { fontSize: 44, color: TEAL, fontFace: '+mj-lt', breakLine: true } },
      { text: `${usd(CO.saveSqlYear)} / year  ·  −${SHARE(CO.saveSql)}%`, options: { fontSize: 22, color: NAVY } },
    ], { x: X0 + 0.25, y: 2.17, w: lw - 0.5, h: 1.3, bold: true, valign: 'middle', paraSpaceAfter: 4 });
    // potential (amber)
    const py = 1.5 + ch + 0.2;
    card(slide, X0, py, lw, ch + 0.35, { fill: PALE_AMBER, name: 'card-potential' });
    chip(slide, X0 + 0.25, py + 0.18, 4.1, 0.42, 'POTENTIAL  ·  + CLOUD RUN 1.5 GiB', AMBER, NAVY, 14);
    text(slide, [
      { text: `−${usd(CO.saveTotal)} / month`, options: { fontSize: 40, bold: true, fontFace: '+mj-lt', breakLine: true } },
      { text: `${usd(YEAR(CO.saveTotal))} / year  ·  −${SHARE(CO.saveTotal)}% in total`, options: { fontSize: 20, bold: true, breakLine: true } },
      { text: `+${usd(CO.saveRun)} / month more, only after further performance validation`, options: { fontSize: 16, color: SLATE } },
    ], { x: X0 + 0.25, y: py + 0.67, w: lw - 0.5, h: 1.72, color: NAVY, valign: 'middle', paraSpaceAfter: 4 });

    // right: original → current → potential (one series, one colour per bar)
    slide.addChart(pres.charts.BAR, [{
      name: 'Estimated monthly standing cost', labels: ['Original', 'Current (adopted)', 'Potential'],
      values: [CO.original, CO.current, CO.optional],
    }], {
      ...chartBase(), x: 7.2, y: 1.5, w: XR - 7.2, h: 4.5, barDir: 'col', title: 'Estimated standing cost per month',
      titleFontSize: 16, chartColors: [HEX.accent6, HEX.accent1, HEX.accent4], showValue: true, dataLabelPosition: 'outEnd',
      dataLabelFormatCode: '$#,##0.00', dataLabelFontSize: 18, dataLabelFontBold: true, catAxisLabelFontSize: 16, catAxisLabelColor: HEX.dk1,
      valAxisHidden: true, valGridLine: { style: 'none' }, valAxisMinVal: 0, valAxisMaxVal: 340, showLegend: false, barGapWidthPct: 45,
    });
    text(slide, [
      { text: 'Estimated standing cost at public list prices, not billing charges: ', options: { bold: true } },
      { text: 'asia-southeast1, 730 h/month; Cloud SQL + 3 idle Cloud Run min instances + Redis. Not included: bastion VM, disks, network, active request time. Cross-checked with Google’s Pricing Calculator → ' },
      zoneLink('aPricing'), { text: ' · per-service prices → ' }, zoneLink('aCosts'),
    ], { x: X0, y: 6.2, w: CW, h: 0.62, fontSize: 13, color: SLATE, valign: 'middle' });
  }

  // ===== Slides 7–9: side-by-side comparisons (5 Dec revision) =====
  // One table style on all three slides: the original column in grey, the current (adopted) column in teal, the
  // tested 1.5 GiB column in amber (the colours of slide 6). Values 18 pt bold; measured cells carry the letter of
  // their test set, so unmatched runs are never shown as like-for-like pairs.
  const CMP = {
    orig: { head: GRAY, ink: WHITE, fill: 'EEF1F5' },
    cur: { head: TEAL, ink: WHITE, fill: PALE_TEAL },
    test: { head: AMBER, ink: NAVY, fill: 'FDF5E4' },
  };
  const cmpHead = (top, sub, c) => ({
    text: [{ text: top, options: { fontSize: 13, breakLine: true } }, { text: sub, options: { fontSize: 18 } }],
    options: { bold: true, color: c.ink, fill: { color: c.head }, align: 'center', valign: 'middle' },
  });
  const cmpLabelHead = (t) => th(t, { fontSize: 16, valign: 'bottom' });
  const cmpMetric = (name, tag) => ({
    text: tag ? [{ text: name }, { text: `  ${tag}`, options: { fontSize: 12, color: GRAY, bold: false } }] : name,
    options: { bold: true, fontSize: 18 },
  });
  const cmpVal = (t, c, set) => ({
    text: set ? [{ text: t, options: { align: 'center' } }, { text: `  ${set}`, options: { fontSize: 12, color: GRAY, align: 'center' } }] : t,
    options: { bold: true, fontSize: 18, align: 'center', fill: { color: c.fill } },
  });
  const cmpChange = (t, regression) => tdFill(t, regression ? PALE_AMBER : 'FFFFFF', { bold: true, align: 'center', fontSize: 16, color: regression ? NAVY : TEAL });
  const cmpTable = (slide, rows, x, y, colW, headH, rowH) => slide.addTable(rows, {
    ...tableOpts(x, y, colW.reduce((a, b) => a + b, 0), colW), rowH: [headH, ...rows.slice(1).map(() => rowH)], fontSize: 18, margin: [2, 8, 2, 8],
  });
  const sqlRun = (tier, run) => tier.runs.find((r) => r.run === run);

  // ===== 7. Cloud SQL: original vs current resources =====
  {
    const slide = newSlide('CONTENT', 'Main', '1 · CLOUD SQL  ·  WHAT THE MEASUREMENTS SAID', 'Cloud SQL: why did we downsize?', 'sqlWhy');
    const peakCpuAfter = Math.max(...NEW.runs.map((r) => r.sqlCpuMax));
    const memPctAfter = Math.round((NEW.memPeakTests / NEW.quotaMiB) * 100);
    const CONN_AFTER = 100; // peak connections on 1 vCPU, race run ds-a1-race-1 (G4; Cloud Monitoring, not in the monitoring CSVs)
    const rows = [
      [cmpLabelHead('Resource'), cmpHead('ORIGINAL', '2 vCPU / 7.5 GB', CMP.orig), cmpHead('CURRENT', '1 vCPU / 3.75 GB', CMP.cur)],
      [cmpMetric('CPU allocation'), cmpVal('2 vCPU', CMP.orig), cmpVal('1 vCPU', CMP.cur)],
      [cmpMetric('Memory allocation'), cmpVal('7.5 GB', CMP.orig), cmpVal('3.75 GB', CMP.cur)],
      [cmpMetric('Peak CPU', 'measured'), cmpVal(pct(OLD.cpuMax), CMP.orig, 'A'), cmpVal(pct(peakCpuAfter), CMP.cur, 'B')],
      [cmpMetric('Peak memory under load', 'measured'), cmpVal(`${EV.docOnly.sqlMemOldPeakMiB.pct}%`, CMP.orig, 'A'), cmpVal(`${memPctAfter}%`, CMP.cur, 'B')],
      [cmpMetric('shared_buffers', 'cache'), cmpVal(`${fmt(parseInt(EV.pg.old.shared_buffers, 10))} MB`, CMP.orig), cmpVal(`${fmt(parseInt(EV.pg.new.shared_buffers, 10))} MB`, CMP.cur)],
      [cmpMetric('Peak connections', 'measured'), cmpVal(String(OLD.connMax), CMP.orig, 'A'), cmpVal(String(CONN_AFTER), CMP.cur, 'B')],
      [cmpMetric('Connection limit'), cmpVal(EV.pg.old.max_connections, CMP.orig), cmpVal(EV.pg.new.max_connections, CMP.cur)],
      [cmpMetric('Monthly cost', 'estimate'), cmpVal(usd(CO.sqlOld), CMP.orig), cmpVal(usd(CO.sqlNew), CMP.cur)],
    ];
    const tx = X0, ty = 1.45, colW = [3.75, 1.85, 2.05], headH = 0.66, rowH = 0.41;
    cmpTable(slide, rows, tx, ty, colW, headH, rowH);
    const tw = colW.reduce((a, b) => a + b, 0);
    const sy = ty + headH + (rows.length - 1) * rowH + 0.1;
    chip(slide, tx, sy, tw, 0.44, `Saving: −${usd(CO.saveSql)} / month  ·  −${CO.saveSqlPct}% of Cloud SQL (estimate)`, TEAL, WHITE, 17);

    // right: the CPU monitoring chart (kept), then the sizing estimate made before the change
    const rx = tx + tw + 0.3, rw = XR - rx;
    const runs = [...OLD.runs].sort((a, b) => (a.date < b.date ? 1 : -1));
    const kind = (run) => (LOAD_LABEL(run) === '1,500/s spike' ? 'spike' : LOAD_LABEL(run) === '1,500/s × 180 s' ? 'sustained' : '1,000/s, 30 s');
    slide.addChart(pres.charts.BAR, [{ name: 'Peak CPU', labels: runs.map((r) => `${SHORT_DATE(r.date)} · ${kind(r.run)}`), values: runs.map((r) => r.sqlCpuMax) }], {
      ...chartBase(), x: rx, y: ty, w: rw, h: 3.35, barDir: 'bar', catAxisLabelFrequency: 1, title: `Peak CPU in each of ${OLD.runs.length} load tests (1-minute max, % of 2 vCPU)`,
      titleFontSize: 12, chartColors: runs.map((r) => (r.sqlCpuMax === OLD.cpuMax ? HEX.accent3 : HEX.accent1)), showValue: true, dataLabelPosition: 'outEnd',
      dataLabelFormatCode: '0.0"%"', dataLabelFontSize: 9, catAxisLabelFontSize: 9, catAxisLabelColor: HEX.dk1,
      valAxisMinVal: 0, valAxisMaxVal: 100, valAxisMajorUnit: 50, valAxisLabelFormatCode: '0"%"', valAxisLabelFontSize: 10, showLegend: false, barGapWidthPct: 30,
    });
    const ey = ty + 3.42, eh = sy + 0.44 - ey;
    card(slide, rx, ey, rw, eh, { fill: PALE_AMBER });
    chip(slide, rx + 0.12, ey + 0.08, 2.75, 0.26, 'ESTIMATE  ·  BEFORE THE CHANGE', AMBER, NAVY, 11);
    text(slide, [
      { text: `${pct(OLD.cpuMax)} × 2 vCPU ≈ 0.5 vCPU → ≈ 50% of 1 vCPU`, options: { bold: true, fontSize: 14, breakLine: true } },
      { text: `if the work stays the same. ${EV.pg.old.db_size_mb} MB database, ${fmt(parseInt(EV.pg.new.shared_buffers, 10))} MB cache (38×); 300 connections ≈ 1.75 GiB of 3.75 GB → ` },
      zoneLink('aSizing'),
    ], { x: rx + 0.12, y: ey + 0.38, w: rw - 0.24, h: eh - 0.42, fontSize: 11.5, paraSpaceAfter: 2 });

    const sus0 = sqlRun(OLD, K.susOld.run), sus1 = sqlRun(NEW, K.susNew.run);
    text(slide, [
      { text: 'Measured on different test sets, not like-for-like pairs. ', options: { bold: true } },
      { text: `A = ${OLD.runs.length} load tests on 2 vCPU (run files of 27 Nov – 2 Dec; memory: Cloud Monitoring read of 2 Dec, not archived). B = validation runs on 1 vCPU, 2 Dec (one 76% memory sample during a revision swap → ` },
      zoneLink('aSqlMem'),
      { text: `). Same sustained test on both: CPU ${pct(sus0.sqlCpuMax)} → ${pct(sus1.sqlCpuMax)}, connections ${sus0.sqlConnMax} → ${sus1.sqlConnMax} → ` },
      zoneLink('aSqlTable'),
    ], { x: X0, y: sy + 0.52, w: CW, h: 0.42, fontSize: 11.5, color: SLATE, valign: 'middle' });
    card(slide, X0, 6.48, CW, 0.42, { fill: NAVY });
    text(slide, 'Monitoring justified testing a smaller configuration. Load testing was required before adopting it.', { x: X0 + 0.25, y: 6.48, w: CW - 0.5, h: 0.42, fontSize: 16, bold: true, color: WHITE, valign: 'middle' });
  }

  // ===== 8. Cloud SQL: performance comparison after downsizing =====
  {
    const slide = newSlide('CONTENT', 'Main', '1 · CLOUD SQL  ·  VALIDATION', 'Validation after Cloud SQL downsizing', 'sqlVal');
    const so = K.susOld, sn = K.susNew, ro = K.raceOld, rn = K.raceNew, po = K.spikeOld, p1 = K.spikeNew1, p2 = K.spikeNew2;
    const steady = (...rs) => Math.max(...rs.flatMap((r) => ['reserve', 'spaces', 'deposit'].map((e) => r.lat[e].steadyP99)));
    const rows = [
      [cmpLabelHead('Same test, fresh data'), cmpHead('ORIGINAL', '2 vCPU', CMP.orig), cmpHead('CURRENT', '1 vCPU', CMP.cur), cmpLabelHead('Change')],
      [cmpMetric('Sustained throughput'), cmpVal(`${so.throughputPct}%`, CMP.orig), cmpVal(`${sn.throughputPct}%`, CMP.cur), cmpChange('=')],
      [cmpMetric('Race: won · lot full · errors'), cmpVal(`${ro.won} / ${ro.rejected} / ${ro.techErrors}`, CMP.orig), cmpVal(`${rn.won} / ${rn.rejected} / ${rn.techErrors}`, CMP.cur), cmpChange('=')],
      [cmpMetric('Race duration'), cmpVal(`${ro.completionS.toFixed(2)} s`, CMP.orig), cmpVal(`${rn.completionS.toFixed(2)} s`, CMP.cur), cmpChange(`+${Math.round((rn.completionS / ro.completionS - 1) * 100)}% ▲`, true)],
      [cmpMetric('Spike opening throughput'), cmpVal(pct(po.openingPct), CMP.orig), cmpVal(`${p1.openingPct.toFixed(1)} / ${pct(p2.openingPct)}`, CMP.cur), cmpChange('−2 pts ▲', true)],
      [cmpMetric('Sustained reservation p99'), cmpVal(`${fmt(so.lat.reserve.p99)} ms`, CMP.orig), cmpVal(`${fmt(sn.lat.reserve.p99)} ms`, CMP.cur), cmpChange(`+${Math.round((sn.lat.reserve.p99 / so.lat.reserve.p99 - 1) * 100)}% ▲`, true)],
      [cmpMetric('Steady spike p99', 'max'), cmpVal(`${steady(po)} ms`, CMP.orig), cmpVal(`${steady(p1, p2)} ms`, CMP.cur), cmpChange('≈')],
      [cmpMetric('Data correctness'), cmpVal('Consistent', CMP.orig), cmpVal('Consistent', CMP.cur), cmpChange('=')],
    ];
    const tx = X0, ty = 1.45, colW = [3.65, 1.75, 2.05, 1.15], headH = 0.66, rowH = 0.44;
    cmpTable(slide, rows, tx, ty, colW, headH, rowH);
    const tw = colW.reduce((a, b) => a + b, 0);
    const cy = ty + headH + (rows.length - 1) * rowH + 0.06;
    text(slide, [
      { text: '▲ = regression, reported. ', options: { bold: true } },
      { text: 'Original: checkpoint baselines on 2 vCPU (spike run once). Current: validation runs of 2 Dec (spike run twice). Dropped iterations and 503 errors: notes and ' },
      zoneLink('aSqlTable'),
    ], { x: tx, y: cy, w: tw, h: 0.44, fontSize: 11.5, color: SLATE });

    // right: database CPU in the sustained test, then the Video 04 reminder (recorded spike: a separate run)
    const rx = tx + tw + 0.3, rw = XR - rx;
    const labels = MIN_LABELS(1, 4);
    slide.addChart(pres.charts.LINE, [
      { name: 'Before · 2 vCPU', labels, values: aroundOpening(OLD.tsSustained, 'sql_cpu') },
      { name: 'After · 1 vCPU', labels, values: aroundOpening(NEW.tsSustained, 'sql_cpu') },
    ], {
      ...chartBase(), x: rx, y: ty, w: rw, h: 2.2, title: 'Cloud SQL CPU per minute, sustained (%)', titleFontSize: 12,
      chartColors: [HEX.accent6, AFTER], lineSize: 2.5, lineDataSymbol: 'circle', lineDataSymbolSize: 6, valAxisMinVal: 0, valAxisMaxVal: 100, valAxisMajorUnit: 50,
      showLegend: true, legendPos: 'b', legendFontSize: 10, catAxisLabelFontSize: 10, valAxisLabelFontSize: 10,
    });
    const peakCpuAfter = Math.max(...NEW.runs.map((r) => r.sqlCpuMax));
    const memPct = Math.round((NEW.memPeakTests / NEW.quotaMiB) * 100);
    text(slide, [
      { text: 'After: ', options: { bold: true } },
      { text: `peak CPU ${pct(peakCpuAfter, 0)} (Video 04: ${pct(EV.video04.after.sql.cpuPct, 0)}) · memory ${memPct}%` },
    ], { x: rx, y: ty + 2.2, w: rw, h: 0.4, fontSize: 11, color: SLATE });
    const vy = ty + 2.66, vh = cy + 0.44 - vy;
    card(slide, rx, vy, rw, vh, { fill: NAVY, name: 'video04-reminder' });
    await iconCircle(slide, rx + 0.15, vy + 0.15, 0.48, 'FaPlay', AMBER, HEX.dk1);
    text(slide, 'Video 04 — Cloud SQL downgrade validation (1:53)', { x: rx + 0.75, y: vy + 0.1, w: rw - 0.85, h: 0.62, fontSize: 14, bold: true, color: WHITE, valign: 'middle' });
    text(slide, [
      { text: 'Recorded spike test, a separate run (the Video 03 test on 1 vCPU). Different starting conditions: not proof it is faster.', options: { breakLine: true } },
      { text: 'Details → ' }, zoneLink('aVideo04', { color: WHITE }),
    ], { x: rx + 0.15, y: vy + 0.78, w: rw - 0.3, h: vh - 0.85, fontSize: 11, color: SEA });

    // bottom: why we adopted it anyway
    const by = cy + 0.56;
    card(slide, X0, by, CW, 6.88 - by, { fill: PALE_TEAL });
    text(slide, [
      { text: 'Why we adopted it anyway:  ', options: { bold: true, color: TEAL } },
      { text: `correctness and sustained load unchanged · race still ${rn.won} / ${rn.rejected} / ${rn.techErrors}, inside our 10 s bound · spike opening still above our 90% bar · ` },
      { text: `−${usd(CO.saveSql)} / month (estimate)`, options: { bold: true } },
      { text: ' · regressions re-checked later' },
    ], { x: X0 + 0.25, y: by, w: CW - 0.5, h: 6.88 - by, fontSize: 16, valign: 'middle' });
  }

  // ===== 9. Cloud Run: 2 GiB (current) vs 1.5 GiB (tested) =====
  // Assessments in plain language next to the real numbers; the automated verdicts stay in G8 and the notes.
  {
    const slide = newSlide('CONTENT', 'Main', '2 · CLOUD RUN  ·  OPTIONAL FURTHER SAVING', 'Cloud Run: further savings, with trade-offs', 'run15');
    card(slide, X0, 1.42, CW, 0.5, { fill: NAVY });
    text(slide, [
      { text: '2 vCPU / 2 GiB   →   2 vCPU / 1.5 GiB', options: { bold: true, color: WHITE } },
      { text: `      +${usd(CO.saveRun)} / month more  ·  −${SHARE(CO.saveTotal)}% in total (estimate)`, options: { color: AMBER, bold: true } },
    ], { x: X0 + 0.25, y: 1.42, w: CW - 0.5, h: 0.5, fontSize: 19, valign: 'middle' });

    const keys = ['race', 'sustained', 'spike1', 'spike2'];
    const memRange = (g) => { const v = keys.map((k) => Math.round(CRM[g][k].pct)); return `${Math.min(...v)}–${Math.max(...v)}%`; };
    const s2 = K.susNew, s15 = K.susMem15, r2 = K.raceNew, r15 = K.raceMem15, a2 = K.spikeNew1, b2 = K.spikeNew2, a15 = K.spikeMem15a, b15 = K.spikeMem15b;
    const EPS = ['reserve', 'spaces', 'deposit'];
    const p99max = (r) => Math.max(...EPS.map((e) => r.lat[e].p99));
    const steady = (...rs) => Math.max(...rs.flatMap((r) => EPS.map((e) => r.lat[e].steadyP99)));
    const met = (t = 'Met') => tdFill(t, PALE_TEAL, { bold: true, color: TEAL, align: 'center', fontSize: 16 });
    const open = (t) => tdFill(t, PALE_AMBER, { bold: true, color: NAVY, align: 'center', fontSize: 16 });
    const rows = [
      [cmpLabelHead('Same tests, same Cloud SQL'), cmpHead('CURRENT', '2 GiB', CMP.cur), cmpHead('TESTED', '1.5 GiB', CMP.test), cmpLabelHead('Assessment')],
      [cmpMetric('Peak memory', '4 runs'), cmpVal(memRange('2GiB'), CMP.cur), cmpVal(memRange('1.5GiB'), CMP.test), met('Met (≤ 85%)')],
      [cmpMetric('Out-of-memory errors'), cmpVal('0', CMP.cur), cmpVal('0', CMP.test), met()],
      [cmpMetric('Race duration'), cmpVal(`${r2.completionS.toFixed(2)} s`, CMP.cur), cmpVal(`${r15.completionS.toFixed(2)} s`, CMP.test), met()],
      [cmpMetric('Sustained throughput'), cmpVal(`${s2.throughputPct}%`, CMP.cur), cmpVal(`${s15.throughputPct}%`, CMP.test), open('Needs validation')],
      [cmpMetric('Sustained p99', 'max endpoint'), cmpVal(`${fmt(p99max(s2))} ms`, CMP.cur), cmpVal(`${fmt(p99max(s15))} ms`, CMP.test), open('Needs validation')],
      [cmpMetric('Spike opening throughput'), cmpVal(`${a2.openingPct.toFixed(1)} / ${pct(b2.openingPct)}`, CMP.cur), cmpVal(`${a15.openingPct.toFixed(1)} / ${pct(b15.openingPct)}`, CMP.test), open('Needs review')],
      [cmpMetric('Steady spike p99', 'max'), cmpVal(`${steady(a2, b2)} ms`, CMP.cur), cmpVal(`${steady(a15, b15)} ms`, CMP.test), open('Needs review')],
      [cmpMetric('Data correctness'), cmpVal('Consistent', CMP.cur), cmpVal('Consistent', CMP.test), met()],
      [cmpMetric('Monthly cost', 'estimate'), cmpVal(usd(CO.run2GiB), CMP.cur), cmpVal(usd(CO.run15GiB), CMP.test), tdFill(`−${usd(CO.saveRun)}`, 'FFFFFF', { bold: true, color: TEAL, align: 'center', fontSize: 16 })],
    ];
    const tx = X0, ty = 2.04, colW = [3.4, 1.75, 1.85, 1.95], headH = 0.62, rowH = 0.39;
    cmpTable(slide, rows, tx, ty, colW, headH, rowH);
    const tw = colW.reduce((a, b) => a + b, 0);
    const tEnd = ty + headH + (rows.length - 1) * rowH;

    // right: why we tried it (measured → estimated → measured), then the memory chart (kept)
    const rx = tx + tw + 0.25, rw = XR - rx;
    const max15 = Math.round(Math.max(...keys.map((k) => CRM['1.5GiB'][k].pct)));
    card(slide, rx, ty, rw, 1.62, { fill: CREAM });
    text(slide, [
      { text: 'Why we tried it', options: { bold: true, color: TEAL, fontSize: 14, breakLine: true } },
      { text: `2 GiB: ≈ ${EV.cloudRunMem2GiBCurrentMax}% peak`, options: { bold: true, breakLine: true } },
      { text: 'measured, broader test set', options: { fontSize: 11, color: GRAY, breakLine: true } },
      { text: '1.5 GiB: ≈ 63% estimated', options: { bold: true, breakLine: true } },
      { text: `measured max ${max15}% · our limit 85%`, options: { fontSize: 13 } },
    ], { x: rx + 0.15, y: ty + 0.06, w: rw - 0.25, h: 1.52, fontSize: 15, valign: 'middle' });
    const cats = ['Race', 'Sustained', 'Spike 1', 'Spike 2'];
    slide.addChart([
      { type: pres.charts.BAR, data: [
        { name: '2 GiB', labels: cats, values: keys.map((k) => Math.round(CRM['2GiB'][k].pct)) },
        { name: '1.5 GiB', labels: cats, values: keys.map((k) => Math.round(CRM['1.5GiB'][k].pct)) },
      ], options: { barGrouping: 'clustered', chartColors: [HEX.accent1, HEX.accent4], barGapWidthPct: 50, showValue: true, dataLabelPosition: 'outEnd', dataLabelFormatCode: '0"%"' } },
      { type: pres.charts.LINE, data: [{ name: 'Our limit (85%)', labels: cats, values: cats.map(() => 85) }], options: { chartColors: [LIMIT], lineSize: 2, lineDash: 'dash', lineDataSymbol: 'none', showValue: false } },
    ], {
      ...chartBase(), x: rx, y: ty + 1.7, w: rw, h: tEnd - ty - 1.7, title: 'Container memory peak (% of the limit)', titleFontSize: 11,
      dataLabelFontSize: 9, catAxisLabelFontSize: 10, catAxisLabelColor: HEX.dk1, valAxisLabelFontSize: 9, legendFontSize: 9,
      valAxisMinVal: 0, valAxisMaxVal: 100, valAxisMajorUnit: 50, valAxisLabelFormatCode: '0"%"', showLegend: true, legendPos: 'b',
    });

    const by = tEnd + 0.1;
    card(slide, X0, by, CW, 6.9 - by, { fill: NAVY });
    text(slide, [
      { text: 'Feasible with performance trade-offs — not currently adopted.', options: { bold: true, color: WHITE, fontSize: 18, breakLine: true } },
      { text: 'Memory and correctness met; latency and opening throughput worse or inconsistent, so performance needs more validation. Details → ', options: { color: SEA } },
      zoneLink('aRunTable', { color: WHITE }),
    ], { x: X0 + 0.25, y: by, w: CW - 0.5, h: 6.9 - by, fontSize: 13, valign: 'middle' });
  }

  // ===== 10. Final optimization decisions =====
  {
    const slide = newSlide('CONTENT', 'Main', '3 · DECISIONS', 'Final optimization decisions', 'rec');
    const k2 = K.m2, k2b = K.m2p14, k2c = K.m2p14c250, c3 = K.conc300;
    const opens = [k2.openingPct, k2b.openingPct, k2c.openingPct];
    const dec = (t, fill, color) => tdFill(t, fill, { bold: true, color });
    const rows = [
      [th('Optimization'), th('Decision'), th('Why'), th('Detail', { align: 'center' })],
      [td('Cloud SQL 2 → 1 vCPU', { bold: true }), dec('Adopted', PALE_TEAL, TEAL), td(`Validated with the same tests; −${usd(CO.saveSql)} / month (estimate)`), td('')],
      [td('Cloud Run 2 → 1.5 GiB', { bold: true }), dec('Optional — needs further validation', PALE_AMBER, NAVY), td(`+${usd(CO.saveRun)} / month possible; performance inconsistent`), td('')],
      [td('Minimum instances 3 → 2', { bold: true }), dec('Not adopted', CREAM, SLATE), td(`−$36.79 / month possible, but opening only ${Math.round(Math.min(...opens))}–${Math.round(Math.max(...opens))}% (our bar: 90%)`), td('')],
      [td('Concurrency 200 → 300', { bold: true }), dec('Not adopted', CREAM, SLATE), td(`A setting, not a price cut; opening ${Math.round(c3.openingPct)}% vs ${Math.round(K.spikeOld.openingPct)}% at 200`), td('')],
      [td('Redis Basic 1 GB', { bold: true }), dec('Retained', CREAM, SLATE), td(`Smallest Memorystore for Redis size; ≤ ${EV.docOnly.redisMemPct.value}% memory used`), td('')],
    ];
    const colW = [2.85, 2.7, 5.7, 0.88];
    const ty = 1.5, hh = 0.5, rh = 0.72;
    slide.addTable(rows, { ...tableOpts(X0, ty, CW, colW), rowH: [hh, rh, rh, rh, rh, rh], fontSize: 16, margin: [3, 8, 3, 8] });
    const dx = X0 + CW - colW[3];
    ['aSqlTable', 'aRunTable', 'aRejected', 'aRejected', null].forEach((id, i) => {
      const y = ty + hh + i * rh;
      if (id) text(slide, [zoneLink(id)], { x: dx, y, w: colW[3], h: rh, fontSize: 16, align: 'center', valign: 'middle' });
      else text(slide, '—', { x: dx, y, w: colW[3], h: rh, fontSize: 16, align: 'center', valign: 'middle', color: GRAY });
    });

    card(slide, X0, 5.75, CW, 1.08, { fill: NAVY });
    text(slide, [
      { text: 'Measure  →  Optimize  →  Validate  →  Decide', options: { bold: true, color: WHITE, fontSize: 26, breakLine: true } },
      { text: 'Reduce cost without sacrificing correctness or required performance.', options: { color: SEA, fontSize: 17 } },
    ], { x: X0 + 0.3, y: 5.75, w: CW - 0.6, h: 1.08, valign: 'middle', align: 'center', fontFace: '+mj-lt' });
  }

  // ===== M11. Summary and questions =====
  {
    const slide = newSlide('CONTENT', 'Main', 'SUMMARY  ·  QUESTIONS WELCOME', 'Summary and questions', 'summary');
    const take = [
      ['FaShieldAlt', TEAL, 'Correct by design', 'PostgreSQL rules decide every booking and payment: no double booking, no wrong charge, all or nothing.'],
      ['FaUserClock', STEEL, 'Orderly and fast at 8 PM', 'Redis lines requests up per space, limits database work and answers from its copy. Shown live with Alice, Bob and Carol.'],
      ['FaCoins', AMBER, 'Cheaper, and proven', `−${usd(CO.saveSql)} a month (−${usd(CO.saveSqlYear)} a year), estimated at list prices, with the same tests and audits passing. Risky savings rejected.`],
    ];
    for (let i = 0; i < take.length; i += 1) {
      const [ic, col, head, body] = take[i];
      const y = 1.5 + i * 1.18;
      card(slide, X0, y, 7.35, 1.05, { fill: CREAM });
      await iconCircle(slide, X0 + 0.2, y + 0.24, 0.57, ic, col, col === AMBER ? HEX.dk1 : HEX.lt1);
      text(slide, head, { x: X0 + 0.95, y: y + 0.1, w: 6.25, h: 0.35, fontSize: 16, bold: true });
      text(slide, body, { x: X0 + 0.95, y: y + 0.45, w: 6.25, h: 0.55, fontSize: 13, color: SLATE });
    }
    // The "Next steps · not built yet" card was removed by the presenter in PowerPoint (saved 4 Dec 20:57); kept removed here.

    text(slide, 'APPENDIX  ·  EVERY DETAIL IS ONE CLICK AWAY', { x: X0, y: 5.1, w: 8, h: 0.28, fontSize: 11, bold: true, color: GRAY });
    const by = 5.45, bh = 1.32;
    slide.addText([{ text: 'Appendix', options: { breakLine: true } }, { text: 'index ▸' }], { shape: S.ROUNDED_RECTANGLE, rectRadius: 0.08, x: X0, y: by, w: 2.5, h: bh, fill: { color: NAVY }, line: noLine(), color: WHITE, bold: true, fontSize: 22, align: 'center', valign: 'middle', margin: 4, objectName: 'button-appendix-index' });
    await linkArea(slide, X0, by, 2.5, bh, 'aidx', 'Appendix index');
    const zx = X0 + 2.7, zw = (XR - zx - 6 * 0.12) / 7;
    const keys = Object.keys(ZONES);
    for (let i = 0; i < keys.length; i += 1) {
      const k = keys[i], z = ZONES[k], x = zx + i * (zw + 0.12);
      slide.addText([{ text: k, options: { fontSize: 26, bold: true, breakLine: true, fontFace: '+mj-lt' } }, { text: z.name, options: { fontSize: 10, bold: true } }], { shape: S.ROUNDED_RECTANGLE, rectRadius: 0.08, x, y: by, w: zw, h: bh, fill: { color: z.fill }, line: noLine(), color: z.ink, align: 'center', valign: 'middle', margin: 3, objectName: `zone-${k}` });
      await linkArea(slide, x, by, zw, bh, ZONE_FIRST[k], `Zone ${k} · ${z.name} (slide ${NUM[ZONE_FIRST[k]]})`);
    }
  }

  // ===== Appendix index =====
  {
    const slide = newSlide('INDEX', 'Appendix', 'APPENDIX  ·  ZONES A–G  ·  CLICK ANY ENTRY', 'Appendix index: technical detail by topic', 'aidx');
    slide.addText([jump('Back to Q&A ▸', 'summary')], { x: 9.2, y: 6.98, w: 2.75, h: 0.3, fontSize: 11, bold: true, color: STEEL, align: 'right', valign: 'middle', margin: 0, isTextBox: true });
    const cw3 = (5.95 - 0.2) / 2, chh = 1.65;
    const header = async (k, x, y, w, fs = 12.5) => {
      const z = ZONES[k];
      slide.addText([{ text: `${k}  `, options: { fontSize: 22, fontFace: '+mj-lt' } }, { text: z.name, options: { fontSize: fs } }], { shape: S.ROUNDED_RECTANGLE, rectRadius: 0.06, x, y, w, h: 0.52, fill: { color: z.fill }, line: noLine(), color: z.ink, bold: true, align: 'left', valign: 'middle', margin: [10, 6, 0, 0], objectName: `index-zone-${k}` });
      await linkArea(slide, x, y, w, 0.52, ZONE_FIRST[k], `Zone ${k} · ${z.name}`);
    };
    const entry = (id, last, fs = 12.5) => [
      jump(`${APX[id].label}  ${APX[id].short}`, id, { bold: true, breakLine: true, fontSize: fs }),
      { text: `slide ${NUM[id]}`, options: { fontSize: 10, color: GRAY, breakLine: !last } },
    ];
    const small = ['A', 'B', 'C', 'D', 'E', 'F'];
    for (let i = 0; i < small.length; i += 1) {
      const k = small[i], x = X0 + (i % 2) * (cw3 + 0.2), y = 1.5 + Math.floor(i / 2) * (chh + 0.2);
      card(slide, x, y, cw3, chh, { fill: ZONES[k].pale });
      await header(k, x, y, cw3, 10.5);
      const ids = APPENDIX.filter((a) => a[2] === k).map((a) => a[0]);
      text(slide, ids.flatMap((id, j) => entry(id, j === ids.length - 1)), { x: x + 0.2, y: y + 0.62, w: cw3 - 0.3, h: chh - 0.7, fontSize: 12.5, paraSpaceAfter: 2 });
    }
    const gx = X0 + 5.95 + 0.25, gw = XR - gx, gh = 3 * chh + 0.4;
    card(slide, gx, 1.5, gw, gh, { fill: ZONES.G.pale });
    await header('G', gx, 1.5, gw);
    const sub = (name) => APPENDIX.filter((a) => a[2] === 'G' && a[3] === name).map((a) => a[0]);
    const colG = (groups) => groups.flatMap(([name, ids], gi) => [
      { text: name.toUpperCase(), options: { bold: true, fontSize: 11.5, color: ZONES.G.kicker, breakLine: true, paraSpaceBefore: gi ? 12 : 0 } },
      ...ids.flatMap((id, j) => [
        jump(`${APX[id].label}  ${APX[id].short}`, id, { breakLine: false, fontSize: 12 }),
        { text: `  ${NUM[id]}`, options: { fontSize: 10, color: GRAY, breakLine: !(gi === groups.length - 1 && j === ids.length - 1) } },
      ]),
    ]);
    const icw = (gw - 0.5) / 2;
    text(slide, colG([['Performance & config', sub('Performance & config')], ['Cloud SQL', sub('Cloud SQL')]]), { x: gx + 0.2, y: 2.2, w: icw, h: gh - 0.85, fontSize: 13, paraSpaceAfter: 7 });
    text(slide, colG([['Cloud Run', sub('Cloud Run')], ['Costs & status', sub('Costs & status')]]), { x: gx + 0.3 + icw, y: 2.2, w: icw, h: gh - 0.85, fontSize: 13, paraSpaceAfter: 7 });
    caption(slide, 'G2–G15 are the cost-optimization appendix (formerly A1–A14), unchanged.', 6.62, { x: gx + 0.2, w: gw - 0.4, h: 0.25, fontSize: 10 });
  }

  // ===== A1. Redis key design =====
  {
    const slide = appendixSlide('aKeys');
    const code = (t, o = {}) => td(t, { fontFace: 'Consolas', fontSize: 10.5, ...o });
    const rows = [
      [th('Key pattern'), th('Example'), th('Redis type'), th('Scope'), th('Lifetime'), th('Why this design')],
      [code('parking:reservations:{date}', { bold: true }), code(`parking:reservations:${DEMO_DATE}`), td('Hash: s:, v:, complete, final'), td('one per day'), td('expires 00:00 UTC, 3 days after the date'), td('whole board in one read; one expiry; s: and v: written in one command')],
      [code('parking:lock:{date}:{space}', { bold: true }), code(`parking:lock:${DEMO_DATE}:15`), td('Redisson fair lock'), td('one per space per day'), td(`wait ≤ ${dur(CFG.lockWait)} · lease ${dur(CFG.lockLease)} · no watchdog`), td('only requests for the same space wait for each other')],
      [code('parking:permits:reservation:{n}', { bold: true }), code(`parking:permits:reservation:${DEP.permits}`), td('Redisson permit-expirable semaphore'), td('whole system'), td(`wait ≤ ${dur(CFG.permitWait)} · each permit's lease ${dur(CFG.permitLease)}`), td('one budget for every instance; the size is in the name')],
      [code('parking:reservations:{date}:reload', { bold: true }), code(`…:${DEMO_DATE}:reload`), td('Redisson lock (not fair)'), td('one per day'), td('tryLock(0 s) · lease 10 s'), td('one instance reloads; the others never wait for it')],
    ];
    slide.addTable(rows, { ...tableOpts(X0, 1.5, CW, [2.65, 2.55, 1.75, 1.15, 1.85, 2.183]), rowH: [0.34, 0.56, 0.56, 0.56, 0.56], fontSize: 11 });
    text(slide, 'ALTERNATIVES WE CONSIDERED', { x: X0, y: 4.2, w: 6, h: 0.28, fontSize: 11, bold: true, color: ZONES.A.kicker });
    const alt = [
      [th('Alternative'), th('What it would give'), th('Why we did not choose it')],
      [td('One string key per space and per vehicle', { bold: true }), td('MGET or a pipeline also reads them in one round trip'), td('160 keys and 160 expiries a day; s: and v: not written together without MULTI or Lua; no whole-day snapshot in one command')],
      [td('One global lock for the whole lot', { bold: true }), td('the simplest strict order'), td('every request for any of the 80 spaces would wait in one line')],
      [td('JSON values instead of a:b:c', { bold: true }), td('self-describing values'), td('bigger and slower to parse, for 3–4 fixed numeric fields')],
      [td('Permit count not in the key name', { bold: true }), td('a name that never changes'), td('trySetPermits ignores a new size on an existing semaphore, so instances could run with different budgets')],
    ];
    slide.addTable(alt, { ...tableOpts(X0, 4.5, CW, [3.0, 3.4, 5.733]), rowH: [0.32, 0.46, 0.4, 0.4, 0.46], fontSize: 11 });
    caption(slide, 'Sources: ReservationStateCache (cache and reload lock), SpaceLocks.lockName, DbPermits.semaphoreName, application.yaml (parking.concurrency).', 6.6, { h: 0.28, fontSize: 10 });
  }

  // ===== B1. Redis data structures =====
  {
    const slide = appendixSlide('aRedis');
    const code = (t, o = {}) => td(t, { fontFace: 'Consolas', fontSize: 10.5, ...o });
    const lw = 6.15;
    text(slide, [{ text: 'Reservation cache  ·  Hash  ', options: { bold: true } }, { text: `parking:reservations:${DEMO_DATE}`, options: { fontFace: 'Consolas', color: ZONES.B.kicker } }], { x: X0, y: 1.5, w: lw, h: 0.3, fontSize: 13 });
    const hrows = [
      [th('Field'), th('Example'), th('Meaning')],
      [code('s:15', { bold: true }), code('7:1:345'), td('space 15 → vehicle 7, user 1 (Alice), plate ends “345”')],
      [code('v:7', { bold: true }), code('15:1:524:1000'), td('vehicle 7 → space 15, user 1, reservation 524, 1000 cents')],
      [code('complete', { bold: true }), code(String(Date.UTC(2026, 11, 4, 13, 0))), td('time of the last full reload (ms); the board reloads when it is older than 60 s')],
      [code('final', { bold: true }), code('1'), td('present only when a reload saw all 80 spaces taken')],
    ];
    slide.addTable(hrows, { ...tableOpts(X0, 1.85, lw, [1.05, 1.65, lw - 2.7]), rowH: [0.32, 0.5, 0.5, 0.56, 0.5], fontSize: 11 });
    card(slide, X0, 4.4, lw, 2.35, { fill: ZONES.B.pale });
    text(slide, 'Who writes what', { x: X0 + 0.2, y: 4.5, w: lw - 0.4, h: 0.3, fontSize: 13, bold: true });
    text(slide, bulletRuns([
      'After a commit, still holding the space lock: s: and v: in one HSET, plus the expiry. Nothing else.',
      'complete and final are written only by a reload from PostgreSQL (merge: fields are added or overwritten, never removed).',
      'When a write brings the hash to 160 fields (80 spaces + 80 vehicles), it triggers that reload, which confirms the day is sold out.',
      'Example values are Alice’s booking in the interactive page; formats are from ReservationStateCache.',
    ]), { x: X0 + 0.2, y: 4.85, w: lw - 0.35, h: 1.85, fontSize: 11.5, paraSpaceAfter: 3 });

    const rx = X0 + lw + 0.3, rw = XR - rx;
    text(slide, [{ text: 'Space lock  ·  Redisson fair lock  ', options: { bold: true } }, { text: 'Redisson internals', options: { color: GRAY } }], { x: rx, y: 1.5, w: rw, h: 0.3, fontSize: 13 });
    card(slide, rx, 1.85, rw, 2.25, { fill: ZONES.D.pale });
    text(slide, [
      { text: 'Four small structures per space and date: ', options: { bold: true, breakLine: true } },
      { text: 'a holder HASH (owner → hold count), a waiting LIST in arrival order, a ZSET with a timeout timestamp per waiter, and one wake-up channel per waiter.', options: { breakLine: true } },
      { text: ' ', options: { fontSize: 6, breakLine: true } },
      { text: 'Shown with Alice, Bob and Carol on space 15: ' }, zoneLink('aFifoPic'),
    ], { x: rx + 0.2, y: 1.95, w: rw - 0.4, h: 2.05, fontSize: 13 });
    text(slide, [{ text: 'Permits  ·  Redisson permit-expirable semaphore  ', options: { bold: true } }, { text: 'Redisson internals', options: { color: GRAY } }], { x: rx, y: 4.3, w: rw, h: 0.3, fontSize: 13 });
    const prows = [
      [th('Key'), th('Type'), th('Holds')],
      [code(`parking:permits:reservation:${DEP.permits}`), td('String'), td(`free permits (${DEP.permits} → ${DEP.permits - 1} → …)`)],
      [code(`{…}:timeout`), td('Sorted set'), td('permit id → lease end; expired permits are reclaimed')],
      [code('(channel)'), td('Pub/sub'), td('wakes a waiter when a permit is released')],
    ];
    slide.addTable(prows, { ...tableOpts(rx, 4.65, rw, [2.6, 0.95, rw - 3.55]), rowH: [0.32, 0.42, 0.46, 0.42], fontSize: 11 });
    caption(slide, 'Internals are created and removed by Redisson, never by our code. The interactive page shows them live in technical mode (T).', 6.4, { x: rx, w: rw, h: 0.4, fontSize: 10 });
  }

  // ===== B2. PostgreSQL tables =====
  {
    const slide = appendixSlide('aSchema');
    const box = (x, y, w, name, lines) => {
      const lh = 0.215, h = 0.4 + lines.length * lh + 0.1;
      slide.addShape(S.RECTANGLE, { x, y, w, h, fill: { color: WHITE }, line: { color: ZONES.B.fill, width: 1.25 }, objectName: `table-${name}` });
      slide.addText(name, { shape: S.RECTANGLE, x, y, w, h: 0.4, fill: { color: ZONES.B.fill }, line: noLine(), color: WHITE, bold: true, fontSize: 12, margin: [8, 4, 0, 0], valign: 'middle', fontFace: 'Consolas' });
      text(slide, lines.map(([col, tag], i) => [
        { text: col, options: { fontFace: 'Consolas', breakLine: false } },
        { text: tag ? `  ${tag}` : '', options: { bold: true, color: tag && tag.startsWith('FK') ? ZONES.B.kicker : CORAL, breakLine: i < lines.length - 1 } },
      ]).flat(), { x: x + 0.1, y: y + 0.45, w: w - 0.15, h: lines.length * lh, fontSize: 10, lineSpacing: 15.5 });
      return h;
    };
    const tw = 2.55;
    box(X0, 1.5, tw, 'users', [['id', 'PK'], ['username', 'UNIQUE'], ['password_cipher', ''], ['created_at, version', '']]);
    box(X0 + 2.8, 1.5, tw, 'vehicles', [['id', 'PK'], ['user_id', 'FK users'], ['plate', 'UNIQUE'], ['created_at, version', '']]);
    box(X0 + 5.6, 1.5, 2.25, 'parking_spaces', [['id 1–80', 'PK'], ['version', '']]);
    box(X0, 3.75, tw, 'wallets', [['id', 'PK'], ['user_id', 'FK users, UNIQUE'], ['balance_cents', 'CHECK ≥ 0'], ['updated_at, version', '']]);
    box(X0 + 2.8, 3.75, tw, 'reservations', [['id', 'PK'], ['space_id', 'FK spaces'], ['vehicle_id', 'FK vehicles'], ['user_id', 'FK users'], ['reservation_date', ''], ['price_cents', ''], ['UNIQUE (space_id, date)', ''], ['UNIQUE (vehicle_id, date)', '']]);
    box(X0 + 5.6, 3.75, 2.25, 'wallet_transactions', [['id', 'PK'], ['user_id', 'FK users'], ['type', 'CHECK'], ['amount_cents', ''], ['reservation_id', 'FK'], ['idempotency_key', ''], ['UNIQUE (user, key)', '']]);
    const ln = (x1, y1, x2, y2) => slide.addShape(S.LINE, { x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1) || 0.001, h: Math.abs(y2 - y1) || 0.001, line: { color: GRAY, width: 1.25 }, flipH: x2 < x1 && y2 > y1 });
    ln(X0 + tw, 1.8, X0 + 2.8, 1.8); // users → vehicles
    ln(X0 + 1.2, 2.9, X0 + 1.2, 3.75); // users → wallets
    ln(X0 + 4.0, 2.9, X0 + 4.0, 3.75); // vehicles → reservations
    ln(X0 + 6.0, 2.37, X0 + 6.0, 3.3); ln(X0 + 6.0, 3.3, X0 + 5.0, 3.3); ln(X0 + 5.0, 3.3, X0 + 5.0, 3.75); // spaces → reservations
    ln(X0 + 2.8 + tw, 4.5, X0 + 5.6, 4.5); // reservations → wallet_transactions
    caption(slide, 'Flyway V1–V4. Lines = foreign keys (user_id → users on every table not drawn). Red = unique or check constraint; teal-blue = foreign key.', 6.45, { w: 7.9, h: 0.4, fontSize: 10 });

    const rx = 8.75, rw = XR - rx;
    text(slide, 'Where each fact lives', { x: rx, y: 1.5, w: rw, h: 0.3, fontSize: 13, bold: true });
    const rows = [
      [th('Fact'), th('PostgreSQL'), th('Redis')],
      [td('Who has space 15', { bold: true }), td('source of truth'), td('copy (s:, v:)')],
      [td('Money and ledger', { bold: true }), td('only here'), td('never')],
      [td('Day sold out', { bold: true }), td('from the rows'), td('final + server memory')],
      [td('Waiting line', { bold: true }), td('—'), td('fair lock queue')],
      [td('Concurrent bookings', { bold: true }), td('pool: 10 per instance'), td('permits: 10 in total')],
      [td('Deposit retries', { bold: true }), td('UNIQUE (user, key)'), td('—')],
    ];
    slide.addTable(rows, { ...tableOpts(rx, 1.85, rw, [1.45, 1.35, rw - 2.8]), rowH: 0.4, fontSize: 11 });
    card(slide, rx, 4.85, rw, 1.9, { fill: ZONES.B.pale });
    text(slide, bulletRuns([
      'A reservation retry needs no extra table: the (vehicle, date) row is found and returned as a replay, charged once.',
      'Indexes: user_id on vehicles, reservations and wallet transactions; the unique constraints index the rest.',
      'V5 exists on an unmerged branch and is not shown.',
    ]), { x: rx + 0.18, y: 4.95, w: rw - 0.3, h: 1.75, fontSize: 11, paraSpaceAfter: 3 });
  }

  // ===== C1. Reservation sequence =====
  {
    const slide = appendixSlide('aSeq');
    const APP = GRAY, RED = TEAL, PG = NAVY;
    const steps = [
      [APP, 'Window open?', 'reservations for tomorrow, from 8 PM', '409 closed'],
      [APP, 'Known space (1–80)?', 'checked in memory', '404 unknown space'],
      [RED, 'Check the cache', 'HMGET s:{space}, v:{vehicle}, final', 'taken → 409 (plus one vehicle read)'],
      [RED, 'Take the space lock', `fair lock per (date, space): wait ≤ ${dur(CFG.lockWait)}, lease ${dur(CFG.lockLease)}`, 'timeout → 503'],
      [RED, 'Check the cache again', 'someone may have committed while we waited', 'taken → 409, no transaction'],
      [RED, 'Take a permit', `global: wait ≤ ${dur(CFG.permitWait)}, lease ${dur(CFG.permitLease)} (${DEP.permits} on Cloud Run)`, 'timeout → 503'],
      [PG, 'One transaction', 'SELECT vehicle → INSERT … ON CONFLICT DO NOTHING → UPDATE wallet WHERE balance ≥ $10 → INSERT ledger', 'conflict or no money → rollback, 409'],
      [PG, 'Commit', 'booking, payment and ledger together', ''],
      [RED, 'Release the permit', '', ''],
      [RED, 'Write the cache', 'HSET s:, v: + expiry, still holding the lock', 'failure → logged only'],
      [RED, 'Unlock', 'wakes the next in line', '201 Created'],
    ];
    const hs = steps.map((s, i) => (i === 6 ? 0.56 : 0.38));
    const x0 = X0 + 0.95, sx = 9.45;
    const ys = [];
    let y = 1.5;
    hs.forEach((h) => { ys.push(y); y += h + 0.04; });
    // transaction box
    slide.addShape(S.ROUNDED_RECTANGLE, { x: x0 - 0.08, y: ys[6] - 0.03, w: sx - x0 + 0.05, h: hs[6] + hs[7] + 0.1, rectRadius: 0.05, fill: { color: 'E6E9EE' }, line: { color: NAVY, width: 1, dashType: 'dash' }, objectName: 'transaction' });
    steps.forEach(([col, head, detail, outcome], i) => {
      chip(slide, x0, ys[i] + (hs[i] - 0.34) / 2, 0.34, 0.34, String(i + 1), col, WHITE, 11);
      text(slide, [{ text: head, options: { bold: true } }, { text: detail ? `   ${detail}` : '', options: { color: SLATE, fontSize: 11 } }], { x: x0 + 0.45, y: ys[i], w: 5.55, h: hs[i], fontSize: 12.5, valign: 'middle' });
      if (outcome) text(slide, outcome, { x: x0 + 6.1, y: ys[i], w: sx - x0 - 6.15, h: hs[i], fontSize: 11, bold: true, color: i === 10 ? TEAL : CORAL, valign: 'middle' });
    });
    const bracket = (x, i1, i2, label, col) => {
      const top = ys[i1] + 0.05, bot = ys[i2] + hs[i2] - 0.05;
      slide.addShape(S.RECTANGLE, { x, y: top, w: 0.07, h: bot - top, fill: { color: col }, line: noLine() });
      slide.addText(label, { x: x - 0.33, y: top, w: 0.3, h: bot - top, fontSize: 10, bold: true, color: col, align: 'center', valign: 'middle', vert: 'vert270', margin: 0, isTextBox: true });
    };
    bracket(X0 + 0.38, 3, 10, 'space lock held', CORAL);
    bracket(X0 + 0.78, 5, 8, 'permit held', '9A6A12');
    const cx = sx + 0.2, cwid = XR - cx;
    card(slide, cx, 1.5, cwid, 3.75, { fill: ZONES.C.pale });
    text(slide, 'HTTP answers', { x: cx + 0.18, y: 1.58, w: cwid - 0.3, h: 0.32, fontSize: 14, bold: true });
    text(slide, [
      { text: '201 Created', options: { bold: true, color: TEAL, breakLine: true } },
      { text: 'booked and paid; also a retry of a successful booking (replay, charged once)', options: { breakLine: true } },
      { text: ' ', options: { fontSize: 5, breakLine: true } },
      { text: '409 Conflict', options: { bold: true, color: CORAL, breakLine: true } },
      { text: 'business answers: taken · lot full · vehicle already booked · not enough money · window closed', options: { breakLine: true } },
      { text: ' ', options: { fontSize: 5, breakLine: true } },
      { text: '503 + Retry-After: 1', options: { bold: true, color: STEEL, breakLine: true } },
      { text: 'busy: lock or permit wait ran out, Redis or database error. Safe to retry.' },
    ], { x: cx + 0.18, y: 1.95, w: cwid - 0.3, h: 3.2, fontSize: 12 });
    text(slide, [
      { text: '● ', options: { color: APP } }, { text: 'app   ' }, { text: '● ', options: { color: RED } }, { text: 'Redis   ' }, { text: '● ', options: { color: PG } }, { text: 'PostgreSQL' },
    ], { x: cx, y: 5.35, w: cwid, h: 0.3, fontSize: 11, align: 'center' });
    caption(slide, 'reserve() runs with propagation NEVER: the only transaction is steps 7–8 (ReservationBookingService.book, PostgreSQL default READ COMMITTED). Live version: slide ' + NUM.demo + '.', 6.55, { w: 8.85, h: 0.4, fontSize: 10 });
  }

  // ===== C2. Lock, permits, pool, transaction =====
  {
    const slide = appendixSlide('aLimits');
    const lw = 6.75;
    const rows = [
      [th('Limit'), th('Scope'), th('Size'), th('When it is full')],
      [td('Space lock', { bold: true }), td('one space, one day'), td('1 holder'), td(`wait ≤ ${dur(CFG.lockWait)}, then 503`)],
      [td('Permits', { bold: true }), td('all instances'), td(`${DEP.permits} (normal limit)`), td(`wait ≤ ${dur(CFG.permitWait)}, then 503`)],
      [td('Hikari pool', { bold: true }), td('one instance'), td(`${DEP.pool} connections`), td('503 before anything is touched')],
      [td('Cloud Run', { bold: true }), td('one instance'), td(`${DEP.concurrency} requests; max ${DEP.maxInstances} instances`), td('requests queue; a new instance starts')],
      [td('Cloud SQL', { bold: true }), td('the database'), td('max_connections 300'), td('budget keeps us below it')],
    ];
    slide.addTable(rows, { ...tableOpts(X0, 1.5, lw, [1.3, 1.5, 1.85, 2.1]), rowH: 0.4, fontSize: 11.5 });
    card(slide, X0, 4.1, lw, 1.08, { fill: PALE_TEAL });
    text(slide, `${DEP.maxInstances} × ${DEP.pool} × 2 + 10 = ${DEP.maxInstances * DEP.pool * 2 + 10} ≤ 300`, { x: X0 + 0.2, y: 4.15, w: lw - 0.4, h: 0.45, fontSize: 20, bold: true, color: TEAL, fontFace: '+mj-lt' });
    text(slide, 'max instances × pool × 2 (the old and the new revision both run during a deploy) + 10 admin connections. The deploy script refuses a pool smaller than the permits.', { x: X0 + 0.2, y: 4.58, w: lw - 0.35, h: 0.58, fontSize: 11 });
    card(slide, X0, 5.3, lw, 1.5, { fill: PALE_AMBER });
    text(slide, bulletRuns([
      `Lock lease (${dur(CFG.lockLease)}) runs out early: the next waiter may enter while the holder still works. PostgreSQL's unique constraints keep it correct. Tested.`,
      `Permit lease (${dur(CFG.permitLease)}) runs out early: one more transaction may start for a moment. Hikari still caps each instance at ${DEP.pool} connections. Tested.`,
      `Why ${DEP.permits} permits: the best local load test (decision 33); not re-tuned on GCP.`,
    ]), { x: X0 + 0.2, y: 5.36, w: lw - 0.35, h: 1.4, fontSize: 11, paraSpaceAfter: 2 });

    const rx = X0 + lw + 0.3, rw = XR - rx;
    text(slide, 'READ COMMITTED: two claims on space 15', { x: rx, y: 1.5, w: rw, h: 0.32, fontSize: 13, bold: true });
    text(slide, 'Normally the space lock prevents this overlap. When it does not (lease ran out), the database still decides:', { x: rx, y: 1.82, w: rw, h: 0.45, fontSize: 11, color: SLATE });
    const laneW = (rw - 0.5) / 2;
    text(slide, 'Alice', { x: rx + 0.5, y: 2.3, w: laneW, h: 0.28, fontSize: 12, bold: true, align: 'center', color: TEAL });
    text(slide, 'Bob', { x: rx + 0.5 + laneW, y: 2.3, w: laneW, h: 0.28, fontSize: 12, bold: true, align: 'center', color: STEEL });
    const tl = [
      ['t1', 'INSERT space 15 (not committed yet)', ''],
      ['t2', '', 'INSERT space 15 … waits on the unique index'],
      ['t3', 'pay $10, ledger, COMMIT', ''],
      ['t4', '', 'insert does nothing (0 rows) → 409 taken, rollback'],
    ];
    tl.forEach(([t, a, b], i) => {
      const y = 2.65 + i * 0.6;
      text(slide, t, { x: rx, y, w: 0.4, h: 0.5, fontSize: 11, bold: true, color: GRAY, valign: 'middle' });
      if (a) { card(slide, rx + 0.5, y, laneW - 0.08, 0.5, { fill: PALE_TEAL }); text(slide, a, { x: rx + 0.58, y, w: laneW - 0.22, h: 0.5, fontSize: 10.5, valign: 'middle' }); }
      if (b) { card(slide, rx + 0.5 + laneW, y, laneW - 0.05, 0.5, { fill: PALE_STEEL }); text(slide, b, { x: rx + 0.58 + laneW, y, w: laneW - 0.2, h: 0.5, fontSize: 10.5, valign: 'middle' }); }
    });
    card(slide, rx, 5.15, rw, 1.65, { fill: CREAM });
    text(slide, bulletRuns([
      'If Alice rolls back instead, Bob’s waiting insert goes ahead (NativeQueryIT).',
      'Same vehicle on two spaces: UNIQUE (vehicle_id, date) refuses the second → 409 vehicle already booked.',
      'A retry for the same space and vehicle → 201 replay, charged once.',
    ]), { x: rx + 0.18, y: 5.22, w: rw - 0.3, h: 1.55, fontSize: 11, paraSpaceAfter: 3 });
  }

  // ===== D1. The fair lock inside (picture) =====
  {
    const slide = appendixSlide('aFifoPic');
    const h = 5.3, w = h * DETAIL.w / DETAIL.h, x = (W - w) / 2, y = 1.27;
    slide.addImage({ path: DETAIL.path, x, y, w, h, altText: 'Redis structures of the fair lock for space 15 on 2026-12-04: HASH parking:lock:2026-12-04:15 with owner client-B:73 and hold count 1; LIST redisson_lock_queue with client-A:72 then client-C:74; ZSET redisson_lock_timeout with a timeout timestamp per waiter; Pub/Sub channel redisson_lock__channel:{…}:client-A:72 receiving message 0 when B unlocks, which wakes A, who must retry the lock.' });
    caption(slide, 'A full unlock deletes the lock key; the message only wakes Alice, who must acquire the lock herself. Ids are illustrative (the live page shows Redisson client UUIDs, e.g. a83f27b4-…:73).', 6.62, { x: X0, w: CW, h: 0.3, fontSize: 10.5, align: 'center' });
  }

  // ===== D2. FIFO / FCFS: what the design gives =====
  {
    const slide = appendixSlide('aFifo');
    const c3 = (CW - 0.4) / 3, h1 = 2.75;
    card(slide, X0, 1.5, c3, h1, { fill: PALE_TEAL });
    text(slide, 'What the design gives  ·  tested', { x: X0 + 0.18, y: 1.58, w: c3 - 0.3, h: 0.3, fontSize: 13, bold: true, color: TEAL });
    text(slide, bulletRuns([
      'Per space and day, waiters get the lock in the order Redis received their requests, across all instances, as long as they keep waiting',
      'If the first in line cannot pay, the next waiter gets the opportunity to reserve it',
      'Waiters behind a successful booking are refused without a booking transaction',
    ]), { x: X0 + 0.18, y: 1.95, w: c3 - 0.3, h: h1 - 0.55, fontSize: 12.5, paraSpaceAfter: 4 });
    const x2 = X0 + c3 + 0.2;
    card(slide, x2, 1.5, c3, h1, { fill: PALE_CORAL });
    text(slide, 'Not guaranteed', { x: x2 + 0.18, y: 1.58, w: c3 - 0.3, h: 0.3, fontSize: 13, bold: true, color: CORAL });
    text(slide, bulletRuns([
      'Click order: network, load balancer, the instance and the cache check all come before Redis',
      'Order across different spaces: there is no global line',
      'Order for database permits: no fairness claim',
      `A place in line after a timeout: the ${dur(CFG.lockWait)} wait ends with 503, and the retry joins the back`,
    ]), { x: x2 + 0.18, y: 1.95, w: c3 - 0.3, h: h1 - 0.55, fontSize: 12.5, paraSpaceAfter: 4 });
    const x3 = x2 + c3 + 0.2;
    card(slide, x3, 1.5, c3, h1, { fill: CREAM });
    text(slide, `Race evidence  ·  ${RACE.source.split('/').pop().replace('.report.txt', '')}`, { x: x3 + 0.18, y: 1.58, w: c3 - 0.3, h: 0.3, fontSize: 13, bold: true });
    text(slide, `${RACE.wonByFirst} of 80`, { x: x3 + 0.18, y: 1.95, w: c3 - 0.3, h: 0.55, fontSize: 28, bold: true, color: ZONES.D.kicker, fontFace: '+mj-lt' });
    text(slide, bulletRuns([
      'spaces won by the first request Cloud Run received for them',
      `the other ${80 - RACE.wonByFirst}: the winner arrived ${RACE.winnerLagMedianMs.toFixed(1)} ms later (median; max ${RACE.winnerLagMaxMs} ms); ${RACE.earlier409} earlier requests got 409`,
      'so arrival at Cloud Run ≠ arrival at Redis',
    ]), { x: x3 + 0.18, y: 2.52, w: c3 - 0.3, h: 1.7, fontSize: 12, paraSpaceAfter: 3 });

    const h2 = 1.6, y2 = 4.45, hw = (CW - 0.2) / 2;
    card(slide, X0, y2, hw, h2, { fill: ZONES.D.pale });
    text(slide, 'Why wait 10 s, and what a timeout does', { x: X0 + 0.18, y: y2 + 0.1, w: hw - 0.3, h: 0.3, fontSize: 13, bold: true });
    text(slide, 'Locally, 1,000 simultaneous requests for one space drained in about 3 s. A 3 s wait gave 53% 503s; 10 s gives about 3× headroom. A lost Redis reply while queued is retried once and keeps the same place in line.', { x: X0 + 0.18, y: y2 + 0.45, w: hw - 0.3, h: h2 - 0.5, fontSize: 12.5 });
    const tx = X0 + hw + 0.2;
    card(slide, tx, y2, hw, h2, { fill: CREAM });
    text(slide, 'Integration tests', { x: tx + 0.18, y: y2 + 0.1, w: hw - 0.3, h: 0.3, fontSize: 13, bold: true });
    text(slide, bulletRuns([
      'ConcurrencyControlIT.spaceLockGrantsWaitersInArrivalOrderAcrossInstances',
      'ReservationCoordinationIT.waitersAreServedInArrivalOrderUntilOneCanPay, …nextInLineGetsTheSpaceWhenTheHolderCannotPay',
      'ConcurrencyControlIT.lostReplyWhileQueuedResumesTheQueuedRequest',
    ]), { x: tx + 0.18, y: y2 + 0.45, w: hw - 0.3, h: h2 - 0.5, fontSize: 11, paraSpaceAfter: 2 });
    text(slide, [
      { text: 'Live: “Queue order (FIFO)” (27 presses), “Same space, same moment”, “Lock wait timeout”.   The Redis structures behind the line: ' },
      zoneLink('aFifoPic'),
    ], { x: X0, y: 6.2, w: CW, h: 0.4, fontSize: 12, color: SLATE, valign: 'middle' });
  }

  // ===== E1. Cache lifecycle =====
  {
    const slide = appendixSlide('aCacheLife');
    const cols = [
      ['READ', 'When the cache is read', [
        'Before the lock: HMGET s:{space}, v:{vehicle}, final',
        'Under the lock: the same, again',
        'Board (GET /api/spaces): the whole day in one read',
        'Sold-out day: kept in each server’s memory, no Redis call',
      ]],
      ['WRITE', 'When the cache is written', [
        'After a commit, still holding the lock: HSET s:, v: + expiry',
        'If the day now looks sold out (160 fields): a reload confirms it and sets final',
        'Write fails: logged “committed but not cached”, no retry',
      ]],
      ['REFRESH', 'When the cache is reloaded', [
        `Board read finds “complete” missing or older than ${dur(CFG.cacheRefresh)}`,
        'PostgreSQL refused a space the cache thought free',
        'After a write that brings the hash to 160 fields',
        'Reload = read every confirmed booking of the day, then add or overwrite fields: never delete',
      ]],
    ];
    const cw4 = (CW - 0.4) / 3, chh = 3.75;
    cols.forEach(([tag, head, items], i) => {
      const x = X0 + i * (cw4 + 0.2);
      card(slide, x, 1.5, cw4, chh, { fill: ZONES.E.pale });
      chip(slide, x + 0.18, 1.65, 1.15, 0.34, tag, ZONES.E.fill, WHITE, 11);
      text(slide, head, { x: x + 1.45, y: 1.65, w: cw4 - 1.6, h: 0.34, fontSize: 13, bold: true, valign: 'middle' });
      text(slide, items.map((t, k) => ({ text: t, options: { bullet: { type: 'number' }, breakLine: k < items.length - 1 } })), { x: x + 0.18, y: 2.15, w: cw4 - 0.3, h: chh - 0.75, fontSize: 13.5, paraSpaceAfter: 8 });
    });
    card(slide, X0, 5.42, CW, 1.38, { fill: CREAM });
    text(slide, [
      { text: 'Lifetime: ', options: { bold: true } },
      { text: 'each day’s hash expires at 00:00 UTC three days after the date.', options: { breakLine: true } },
      { text: 'Stampede protection: ', options: { bold: true } },
      { text: 'one reload lock per day, tryLock(0 s, lease 10 s). Losers do not wait: they use a 1-second per-server copy from PostgreSQL behind a local lock, so at most one board query per server per second. The same path serves the board when Redis is down.' },
    ], { x: X0 + 0.22, y: 5.45, w: CW - 0.44, h: 1.32, fontSize: 13, valign: 'middle' });
  }

  // ===== E2. Cache consistency and limits =====
  {
    const slide = appendixSlide('aCacheCons');
    const cls = (t, fill, color = WHITE) => tdFill(t, fill, { bold: true, color, align: 'center', fontSize: 10 });
    const lw = 8.25;
    const rows = [
      [th('Case'), th('What happens'), th('Class', { align: 'center' })],
      [td('Bookings and money, whatever the cache says', { bold: true }), td('PostgreSQL’s unique constraints and the conditional debit decide; the cache never books or charges'), cls('GUARANTEED', HEX.accent1)],
      [td('Cache misses a booking, or says “free”', { bold: true }), td('PostgreSQL refuses the second booking (safe, extra work). The reload that follows is cache repair: best-effort, see the next row'), cls('GUARANTEED', HEX.accent1)],
      [td('Commit OK, cache write failed', { bold: true }), td('201; logged only, no retry. Repaired only by a later reload that succeeds (board: hash > 60 s old, reload lock won; or a refused attempt on that space). A failed reload repairs nothing'), cls('BEST-EFFORT', HEX.accent4, HEX.dk1)],
      [td('Cache wrongly says “taken”', { bold: true }), td('valid requests refused until the key expires (date + 3 days) or Redis is flushed; a refresh never removes it; no continuous comparison'), cls('KNOWN LIMIT', HEX.accent3)],
      [td('Day marked sold out', { bold: true }), td('answered from Redis or each server’s memory without PostgreSQL; set only by a reload that read all 80 bookings'), cls('KNOWN LIMIT', HEX.accent3)],
      [td('Board shows a free space that is taken', { bold: true }), td('PostgreSQL refuses the booking; the board catches up at the next reload that succeeds'), cls('EVENTUAL', HEX.accent5)],
      [td('Redis unavailable', { bold: true }), td('bookings 503 without touching PostgreSQL; board and deposits from PostgreSQL'), cls('FAIL-SAFE', HEX.accent6)],
    ];
    slide.addTable(rows, { ...tableOpts(X0, 1.5, lw, [2.35, 4.6, 1.3]), rowH: [0.32, 0.5, 0.5, 0.62, 0.62, 0.55, 0.45, 0.45], fontSize: 10.5 });
    caption(slide, 'Wrong “taken” entries should not appear in normal operation: the cache is written only after a commit and reloaded only from committed rows, and there is no cancellation. Possible causes: a manual delete, a restore or reset outside the app, a bug. Runbook: flush Redis and restart the instances (each server may also keep a sold-out day in memory, which a flush does not clear).', 5.68, { w: lw, h: 0.78, fontSize: 10.5 });
    caption(slide, 'Tests: ReservationCoordinationIT.lostCacheWriteIsRepairedFromPostgreSql, …soldOutDateIsTrustedOnlyWhenItsSnapshotIsComplete; RedisUnavailableIT.', 6.5, { w: lw, h: 0.32, fontSize: 10 });

    const rx = X0 + lw + 0.3, rw = XR - rx;
    card(slide, rx, 1.5, rw, 5.3, { fill: ZONES.E.pale });
    chip(slide, rx + 0.18, 1.62, 1.1, 0.32, 'FUTURE', ZONES.E.fill, WHITE, 11);
    text(slide, 'Improvements, not built', { x: rx + 1.38, y: 1.62, w: rw - 1.5, h: 0.32, fontSize: 13, bold: true, valign: 'middle' });
    text(slide, bulletRuns([
      'Retry or outbox for a failed cache write',
      'Alert on “committed but not cached”',
      'A reload that also removes entries (replace the day atomically)',
      'Periodic Redis ↔ PostgreSQL comparison',
      'Before cancellation: invalidation alone is not enough. A reload in flight can write the old entry back, and the final flag and each server’s sold-out copy must be cleared too. Needs versioned or atomic updates.',
    ]), { x: rx + 0.18, y: 2.08, w: rw - 0.3, h: 4.6, fontSize: 13, paraSpaceAfter: 8 });
  }

  // ===== F1. Failure handling =====
  {
    const slide = appendixSlide('aFail');
    const T = () => tdFill('Tested', PALE_TEAL, { bold: true, color: TEAL, align: 'center' });
    const U = () => tdFill('Untested', PALE_CORAL, { bold: true, color: CORAL, align: 'center' });
    const H = () => tdFill('Handled, not tested end to end', PALE_AMBER, { bold: true, color: NAVY, align: 'center', fontSize: 9.5 });
    const rows = [
      [th('Failure'), th('What the user gets'), th('Recovery'), th('Status', { align: 'center' }), th('Evidence')],
      [td('Redis unavailable', { bold: true }), td('bookings 503 (fail closed); board and deposits keep working'), td('automatic when Redis returns'), T(), td('RedisUnavailableIT')],
      [td(`Lock wait > ${dur(CFG.lockWait)}`, { bold: true }), td('503 + Retry-After: 1; leaves the line'), td('client retries, joins the back'), T(), td('ConcurrencyControlIT')],
      [td(`Permit wait > ${dur(CFG.permitWait)}`, { bold: true }), td('503; the transaction never runs'), td('client retries'), T(), td('ConcurrencyControlIT')],
      [td('Connection pool exhausted', { bold: true }), td('503 before anything is touched'), td('client retries'), T(), td('PoolExhaustionIT')],
      [td('Lock holder or waiter crashes', { bold: true }), td('others wait at most lease + wait'), td(`lease ends after ${dur(CFG.lockLease)}`), T(), td('ConcurrencyControlIT')],
      [td('Permit holder crashes', { bold: true }), td('nothing visible'), td(`permit lease ends after ${dur(CFG.permitLease)}`), T(), td('ConcurrencyControlIT')],
      [td('Redis loses the semaphore', { bold: true }), td(`first requests wait the full ${dur(CFG.permitWait)}, then go on; briefly more than ${DEP.permits} transactions can run`), td(`re-created with ${DEP.permits} permits; holders still running are not counted (Hikari still caps each instance at ${DEP.pool}); never grows past ${DEP.permits}`), T(), td('ConcurrencyControlIT')],
      [td('Redis reply lost during tryLock', { bold: true }), td('nothing visible'), td('retried once, same place in line'), T(), td('ConcurrencyControlIT')],
      [td('Winner cannot pay, or any SQL error', { bold: true }), td('409 or 503; nothing booked or charged'), td('rollback; next waiter gets the opportunity to reserve it'), T(), td('ReservationConcurrencyIT')],
      [td('Commit OK, cache write fails', { bold: true }), td('201'), td('best-effort repair (E2)'), T(), td('ReservationCoordinationIT')],
      [td('Client retries a successful booking', { bold: true }), td('201 replay, charged once'), td('—'), T(), td('ReservationIdempotencyIT')],
      [td('Full PostgreSQL outage', { bold: true }), td('503 from the error handler'), td('automatic when it returns'), H(), td('GlobalExceptionHandler')],
      [td('Redis memory full (noeviction)', { bold: true }), td('expected: Redis write errors → 503'), td('free memory'), U(), td('interactive scenario only')],
      [td('PostgreSQL disk full', { bold: true }), td('HTTP status not verified'), td('grow the disk'), U(), td('interactive scenario only')],
    ];
    slide.addTable(rows, { ...tableOpts(X0, 1.5, CW, [2.75, 3.6, 2.75, 1.25, 1.783]), rowH: [0.3, 0.3, 0.3, 0.3, 0.3, 0.3, 0.3, 0.48, 0.3, 0.3, 0.3, 0.3, 0.3, 0.3, 0.3], fontSize: 10.5, margin: [1, 5, 1, 5] });
    card(slide, X0, 6.5, CW, 0.4, { fill: CREAM });
    text(slide, [{ text: 'Not in place: ', options: { bold: true } }, { text: 'alerts, a Redis replica (Basic tier has none), Redis TLS. Redis down = bookings paused until it is back.' }], { x: X0 + 0.2, y: 6.5, w: CW - 0.4, h: 0.4, fontSize: 11.5, valign: 'middle' });
  }

  // ===== G1. Performance evidence and configuration =====
  {
    const slide = appendixSlide('aPerf');
    const lw = 6.3;
    const so = K.susOld, sn = K.susNew;
    const rows = [
      [th('Result'), th('Before · Cloud SQL 2 vCPU\ncheckpoint-1 runs'), th('Current · Cloud SQL 1 vCPU\nre-runs, 2 Dec')],
      [td('Sustained 1,500/s × 180 s', { bold: true }), td(`${pct(so.throughputPct, 2)} (${fmt(SUS.tps, 1)} req/s)`), td(pct(sn.throughputPct, 2))],
      [td('dropped · technical errors', { bold: true }), td(`${so.dropped} · ${so.techErrors}`), td(`${sn.dropped} · ${sn.techErrors}`)],
      [td('p95 / p99 reserve (ms)', { bold: true }), td(`${so.lat.reserve.p95} / ${fmt(so.lat.reserve.p99)}`), td(`${sn.lat.reserve.p95} / ${fmt(sn.lat.reserve.p99)}`)],
      [td('Race, 1,000 users', { bold: true }), td(`${RACE.won} / ${RACE.lotFull} / ${RACE.techErrors} in ${RACE.completionS.toFixed(2)} s (race-1000-vm, min 4)`), td(`${K.raceNew.won} / ${K.raceNew.rejected} / ${K.raceNew.techErrors} in ${K.raceNew.completionS.toFixed(2)} s (min 3)`)],
      [td('Race baseline of the cost study', { bold: true }), td(`${K.raceOld.completionS.toFixed(2)} s (demo-race-1, min 3)`), td('+42%, accepted provisionally')],
      [td('Spike opening, first 10 s', { bold: true }), td(pct(K.spikeOld.openingPct)), td(`${pct(K.spikeNew1.openingPct)} / ${pct(K.spikeNew2.openingPct)}`)],
      [td('Audit', { bold: true }), td('consistent'), td('consistent, every run')],
    ];
    slide.addTable(rows, { ...tableOpts(X0, 1.5, lw, [2.05, 2.15, 2.1]), rowH: [0.5, 0.42, 0.36, 0.36, 0.58, 0.46, 0.36, 0.36], fontSize: 11 });
    caption(slide, 'Sustained and race-1000-vm ran on 29 Nov, the spike baseline on 2 Dec. Two race baselines: the checkpoint-1 headline (race-1000-vm) and the cost-study baseline (demo-race-1). Technical errors = final errors after retries.', 5.0, { w: lw, h: 0.45, fontSize: 10 });
    card(slide, X0, 5.55, lw, 1.25, { fill: CREAM });
    text(slide, bulletRuns([
      `Sustained run detail: ${fmt(SUS.ok2xx)} × 2xx + ${fmt(SUS.biz409)} × 409 (expected “taken”) = ${fmt(SUS.answered)} answered of ${fmt(SUS.sent)} sent; 0 × 503/429, 0 unexpected, 0 without a response.`,
      `${TESTS.unit.tests} unit + ${TESTS.integration.tests} integration tests, 0 failures (last runs ${TESTS.unit.lastRunUtc.slice(0, 10)} and ${TESTS.integration.lastRunUtc.slice(0, 10)}).`,
    ]), { x: X0 + 0.18, y: 5.6, w: lw - 0.3, h: 1.15, fontSize: 10.5, paraSpaceAfter: 2 });

    const rx = X0 + lw + 0.3, rw = XR - rx;
    const crow = [
      [th('Setting'), th('Value'), th('Why')],
      [td('Cloud Run instances', { bold: true }), td(`min 3 · max ${DEP.maxInstances}`), td('min 2: opening 51–63% (need ≥ 90%)')],
      [td('Concurrency', { bold: true }), td(String(DEP.concurrency)), td('opening needs ≈ 163 per instance; 300 was worse; < 200 untested')],
      [td('Instance size', { bold: true }), td('2 vCPU / 2 GiB'), td('1.5 GiB feasible, not adopted (G8–G10)')],
      [td('DB pool per instance', { bold: true }), td(String(DEP.pool)), td('budget 210 ≤ 300; must be ≥ permits')],
      [td('Reservation permits', { bold: true }), td(`${DEP.permits} in total`), td(`best local test; yaml default ${CFG.permitsDefault}`)],
      [td('Space lock', { bold: true }), td(`wait ${dur(CFG.lockWait)} · lease ${dur(CFG.lockLease)}`), td('≈ 3× the local drain time of one space')],
      [td('Permit', { bold: true }), td(`wait ${dur(CFG.permitWait)} · lease ${dur(CFG.permitLease)}`), td('a crashed holder frees its permit')],
      [td('Cache refresh', { bold: true }), td(dur(CFG.cacheRefresh)), td('the board reloads when its copy is older')],
      [td('Cloud SQL', { bold: true }), td('1 vCPU / 3.75 GB'), td('−$69.02 a month (G2–G7)')],
      [td('Redis', { bold: true }), td('Basic 1 GB'), td('smallest Memorystore tier')],
    ];
    slide.addTable(crow, { ...tableOpts(rx, 1.5, rw, [1.65, 1.45, rw - 3.1]), rowH: 0.42, fontSize: 10.5 });
    caption(slide, 'Values read from infra/gcp/deploy-cloud-run.ps1 and application.yaml when the deck is built.', 6.2, { x: rx, w: rw, h: 0.3, fontSize: 10 });
  }

  // ===== A1. Cloud SQL per-minute monitoring =====
  {
    const slide = appendixSlide('aSqlTs');
    const labels = MIN_LABELS(1, 4);
    const series = [
      [`Sustained baseline · 29 Nov`, OLD.tsSustained],
      [`Spike baseline · 2 Dec`, OLD.tsSpike],
      [`Busiest minute · 27 Nov`, OLD.tsPeakTps],
    ];
    const opts = (x, title, max, unit) => ({
      ...chartBase(), x, y: 1.5, w: 5.95, h: 4.3, title, chartColors: [HEX.accent1, HEX.accent5, HEX.accent4], lineSize: 2.5, lineDataSymbol: 'circle', lineDataSymbolSize: 6,
      valAxisMinVal: 0, valAxisMaxVal: max, valAxisLabelFormatCode: unit, showLegend: true, legendPos: 'b', catAxisLabelFontSize: 10,
    });
    slide.addChart(pres.charts.LINE, series.map(([name, ts]) => ({ name, labels, values: aroundOpening(ts, 'sql_cpu') })), { ...opts(X0, 'Cloud SQL CPU per minute (% of 2 vCPU)', 100, '0"%"'), valAxisMajorUnit: 25 });
    slide.addChart(pres.charts.LINE, series.map(([name, ts]) => ({ name, labels, values: aroundOpening(ts, 'sql_tps').map(Math.round) })), { ...opts(XR - 5.95, 'Cloud SQL transactions per second', 500, '0'), valAxisMajorUnit: 100, showValue: false });
    text(slide, bulletRuns([
      'Minute 0 contains the start of the load (the opening). Steady transactions are the 10% deposit share: once the lot is full, reservations need no SQL.',
      `Highest transactions/s on the old machine: ${OLD.tpsMax}/s (busiest minute, 27 Nov, warm-up plus opening). The cost document said "≤ 317/s"; this deck uses the raw peak.`,
      'One-minute values cannot show saturation that lasts a few seconds, so the decision was validated with the full tests.',
    ]), { x: X0, y: 5.9, w: CW, h: 0.95, fontSize: 12, color: SLATE, paraSpaceAfter: 2 });
  }

  // ===== A2. Every old-tier run =====
  {
    const slide = appendixSlide('aSqlRuns');
    const runs = [...OLD.runs].sort((a, b) => (a.date < b.date ? -1 : 1));
    const rows = [[th('Start (UTC)'), th('Run'), th('Load'), th('CPU max', { align: 'right' }), th('Transactions/s max', { align: 'right' }), th('Connections max', { align: 'right' })]];
    for (const r of runs) {
      const hi = (v, m) => (v === m ? { bold: true, color: TEAL, align: 'right' } : { align: 'right' });
      rows.push([td(SHORT_DATE(r.date)), td(r.run), td(LOAD_LABEL(r.run)), td(pct(r.sqlCpuMax), hi(r.sqlCpuMax, OLD.cpuMax)), td(fmt(r.sqlTpsMax), hi(r.sqlTpsMax, OLD.tpsMax)), td(fmt(r.sqlConnMax), hi(r.sqlConnMax, OLD.connMax))]);
    }
    slide.addTable(rows, { ...tableOpts(X0, 1.5, 8.6, [1.45, 2.55, 1.35, 1.0, 1.25, 1.0]), rowH: 0.3, fontSize: 11 });
    const x = 9.5, w = XR - x;
    card(slide, x, 1.5, w, 1.6, { fill: CREAM });
    text(slide, 'Highest values (bold)', { x: x + 0.2, y: 1.62, w: w - 0.4, h: 0.32, fontSize: 14, bold: true });
    text(slide, bulletRuns([`CPU ${pct(OLD.cpuMax)} of 2 vCPU`, `${OLD.tpsMax} transactions/s (1 minute)`, `${OLD.connMax} connections of ${EV.pg.old.max_connections}`]), { x: x + 0.2, y: 2.0, w: w - 0.4, h: 1.0, fontSize: 13, paraSpaceAfter: 4 });
    card(slide, x, 3.3, w, 2.3, { fill: PALE_AMBER });
    text(slide, 'Memory on the old machine', { x: x + 0.2, y: 3.42, w: w - 0.4, h: 0.32, fontSize: 14, bold: true });
    text(slide, bulletRuns([
      `Peak ${fmt(EV.docOnly.sqlMemOldPeakMiB.value)} MiB (${EV.docOnly.sqlMemOldPeakMiB.pct}%), idle about ${fmt(EV.docOnly.sqlMemOldIdleMiB.value)} MiB; no swap, no OOM.`,
      'From a Cloud Monitoring read on 2 Dec; the raw series was not archived, so it is not drawn as a chart.',
    ]), { x: x + 0.2, y: 3.8, w: w - 0.4, h: 1.7, fontSize: 13, paraSpaceAfter: 4 });
  }

  // ===== A3. Sizing calculation =====
  {
    const slide = appendixSlide('aSizing');
    const idle = NEW.memIdleMin, peak = NEW.memPeakTests;
    const rows = [
      [th('Resource'), th('Measured on 2 vCPU / 7.5 GB'), th('Calculation for 1 vCPU / 3.75 GB'), th('Measured after the change')],
      [td('CPU', { bold: true }), td(`peak ${pct(OLD.cpuMax)} of 2 vCPU (1-minute max, 14 runs)`), td(`${pct(OLD.cpuMax)} × 2 vCPU ≈ 0.50 vCPU → ≈ 50% of 1 vCPU [E]`), td(`peak ${pct(Math.max(...NEW.runs.map((r) => r.sqlCpuMax)))} in the same tests`)],
      [td('Memory', { bold: true }), td(`peak ${fmt(EV.docOnly.sqlMemOldPeakMiB.value)} MiB (51%); shared_buffers ${fmt(parseInt(EV.pg.old.shared_buffers, 10))} MB (Cloud SQL default ≈ 33% of RAM); database ${EV.pg.old.db_size_mb} MB`),
        td(`shared_buffers → ${fmt(parseInt(EV.pg.new.shared_buffers, 10))} MB (still ${Math.round(parseInt(EV.pg.new.shared_buffers, 10) / EV.pg.old.db_size_mb)}× the database). Idle ≈ 1 GiB + ≈ 2.5 MiB per connection: 300 connections ≈ 1.75 GiB of ${fmt(NEW.quotaMiB)} MiB [E]`),
        td(`${fmt(idle)}–${fmt(NEW.memIdleMax)} MiB right after the resize; peak ${fmt(peak)} MiB (${Math.round((peak / NEW.quotaMiB) * 100)}%) at 100 connections; 30 → 100 connections added ≈ 200 MiB (≈ 2.8 MiB each)`)],
      [td('Connections', { bold: true }), td(`peak ${OLD.connMax} incl. admin; 0 refused`), td('deploy budget 10 instances × pool 10 × 2 + 10 = 210 ≤ max_connections 300 (kept)'), td('peak 100 (race); 0 "too many clients"')],
      [td('Transactions', { bold: true }), td(`150–185/s steady (deposits); ≤ ${OLD.tpsMax}/s in the busiest minute`), td('small single-row writes; covered by the CPU calculation'), td(`≤ ${Math.max(...NEW.runs.map((r) => r.sqlTpsMax))}/s`)],
      [td('Disk', { bold: true }), td('writes capped at ≈ 300 ops/s = 10 GB SSD × 30 IOPS/GB'), td('set by disk size, not machine size: unchanged'), td('same ≈ 300 ops/s ceiling')],
    ];
    slide.addTable(rows, { ...tableOpts(X0, 1.5, CW, [1.35, 3.4, 4.0, 3.383]), rowH: [0.34, 0.6, 1.05, 0.6, 0.6, 0.6], fontSize: 12 });
    caption(slide, '[E] estimate · per-connection memory and the old-machine memory peak come from the Cloud Monitoring read of 2 Dec (not archived) · after-change values: raw samples in sql-downgrade/*-memory.txt and the run CSVs.', 5.45, { h: 0.5 });
    card(slide, X0, 6.0, CW, 0.75, { fill: PALE_TEAL });
    text(slide, 'Why 1 vCPU / 3.75 GB: the smallest machine with a dedicated core. The shared-core 1.7 GB option has no SLA, cannot hold the 210-connection budget beside its buffers, and swapped in this project before.', { x: X0 + 0.25, y: 6.0, w: CW - 0.5, h: 0.75, fontSize: 13, valign: 'middle' });
  }

  // ===== A4. Cloud SQL memory and swap after the downgrade =====
  {
    const slide = appendixSlide('aSqlMem');
    const ms = NEW.memSeries;
    const labels = ms.map((m) => m.t);
    slide.addChart(pres.charts.LINE, [
      { name: 'Memory usage (MiB)', labels, values: ms.map((m) => m.usageMiB) },
      { name: `Quota ${fmt(NEW.quotaMiB)} MiB`, labels, values: ms.map(() => NEW.quotaMiB) },
    ], {
      ...chartBase(), x: X0, y: 1.5, w: 8.1, h: 4.0, title: 'Cloud SQL memory on 1 vCPU / 3.75 GB, every raw sample, 2 Dec (UTC)', chartColors: [HEX.accent1, HEX.accent3],
      lineSize: 2, lineDataSymbol: 'circle', lineDataSymbolSize: 4, valAxisMinVal: 0, valAxisMaxVal: 4000, valAxisMajorUnit: 1000, valAxisLabelFormatCode: '#,##0',
      catAxisLabelFrequency: 6, catAxisLabelFontSize: 10, showLegend: true, legendPos: 'b',
    });
    caption(slide, 'Samples are 1 minute apart; gaps (12:29–12:36, 12:58–13:00, 13:19–13:28) are minutes that were not read.', 5.55, { w: 8.1, h: 0.4 });
    const swaps = [[th('UTC'), th('Pages out', { align: 'right' }), th('What happened')], [td('12:31'), td('22', { align: 'right' }), td('cleanup: revision swap, 30 connections closed')]];
    ms.filter((m) => m.swapOut > 0).forEach((m) => swaps.push([td(m.t), td(String(m.swapOut), { align: 'right' }), td(m.t === '12:41' ? 'sustained test: scale-in after the opening' : m.t === '12:51' ? 'reset: revision swap (the 2,789 MiB sample)' : 'connections falling 30 → 25')]));
    swaps.splice(swaps.length - 1, 0, [td('13:28'), td('4', { align: 'right' }), td('connections falling')]);
    swaps.push([td('Total', { bold: true }), td(String(EV.docOnly.swapPagesOut.value), { bold: true, align: 'right' }), td(`${EV.docOnly.swapPagesOut.in} pages in; swap in use 0 bytes in all samples`, { bold: true })]);
    const x = 8.95, w = XR - x;
    slide.addTable(swaps, { ...tableOpts(x, 1.5, w, [0.65, 0.85, w - 1.5]), rowH: 0.36, fontSize: 11 });
    card(slide, x, 4.35, w, 2.4, { fill: PALE_AMBER });
    text(slide, 'The 76% sample (12:51)', { x: x + 0.2, y: 4.45, w: w - 0.4, h: 0.3, fontSize: 13, bold: true });
    text(slide, bulletRuns([
      `${fmt(NEW.memOutlier.usageMiB)} MiB once, during a revision swap; minutes before and after ≤ 1,122 MiB.`,
      'Other memory metrics in the same sample show 82% free. Cause unexplained; not treated as a measurement error.',
      'Swap-outs correlate with about 30 connections closing (not a proven cause). The 7.5 GB machine never swapped.',
    ]), { x: x + 0.2, y: 4.78, w: w - 0.35, h: 1.95, fontSize: 11, paraSpaceAfter: 3 });
  }

  // ===== A5. Full before/after table =====
  {
    const slide = appendixSlide('aSqlTable');
    const so = K.susOld, sn = K.susNew, ro = K.raceOld, rn = K.raceNew, po = K.spikeOld, p1 = K.spikeNew1, p2 = K.spikeNew2;
    const l3 = (l, k) => `${fmt(l.reserve[k])} / ${fmt(l.spaces[k])} / ${fmt(l.deposit[k])}`;
    const s3 = (p, k) => `${fmt(p.lat.reserve[k])} / ${fmt(p.lat.spaces[k])} / ${fmt(p.lat.deposit[k])}`;
    const oldRun = (n) => OLD.runs.find((r) => r.run === n);
    const newRun = (n) => NEW.runs.find((r) => r.run === n);
    const rows = [
      [th('Test'), th('Metric'), th('Before · db-custom-2-7680'), th('After · db-custom-1-3840'), th('Change', { align: 'center' })],
      [td('Sustained 1,500/s × 180 s\nvm-1500-180s-min3 → ds-a1-sus-1', { bold: true, rowspan: 5 }), td('throughput, full 180 s'), td(`${so.throughputPct}%`), td(`${sn.throughputPct}%`), SAME()],
      [td('dropped · technical errors'), td(`${so.dropped} · ${so.techErrors}`), td(`${sn.dropped} · ${sn.techErrors}`), SAME()],
      [td('p95 reserve / spaces / deposit (ms)'), td(l3(so.lat, 'p95')), td(l3(sn.lat, 'p95')), SAME('≈')],
      [td('p99 reserve / spaces / deposit (ms)'), td(l3(so.lat, 'p99')), td(l3(sn.lat, 'p99')), WARN('+9 / +16 / +1%')],
      [td('SQL CPU max · connections max'), td(`${pct(oldRun('vm-1500-180s-min3').sqlCpuMax)} · ${oldRun('vm-1500-180s-min3').sqlConnMax}`), td(`${pct(newRun('ds-a1-sus-1').sqlCpuMax)} · ${newRun('ds-a1-sus-1').sqlConnMax}`), WARN('CPU ×1.5')],
      [td('Race, 1,000 users\ndemo-race-1 → ds-a1-race-1', { bold: true, rowspan: 3 }), td('won · lot full · technical errors'), td(`${ro.won} · ${ro.rejected} · ${ro.techErrors}`), td(`${rn.won} · ${rn.rejected} · ${rn.techErrors}`), SAME()],
      [td('completion'), td(`${ro.completionS.toFixed(2)} s`), td(`${rn.completionS.toFixed(2)} s`), WARN('+42%')],
      [td('first-click p95 / p99 (ms)'), td(`${fmt(ro.firstClickP95)} / ${fmt(ro.firstClickP99)}`), td(`${fmt(rn.firstClickP95)} / ${fmt(rn.firstClickP99)}`), WARN('+37 / +36%')],
      [td('Prepared spike 1,500/s × 180 s\nconc200-n2s8 → ds-a1-spike-1 / -2', { bold: true, rowspan: 5 }), td('throughput full / opening / steady'), td(`${po.overallPct} / ${po.openingPct} / ${po.steadyPct}%`), td(`${p1.overallPct} / ${p1.openingPct} / ${p1.steadyPct}% · ${p2.overallPct} / ${p2.openingPct} / ${p2.steadyPct}%`), WARN('opening −2 pts')],
      [td('dropped iterations'), td(fmt(po.dropped)), td(`${p1.dropped} · ${p2.dropped}`), WARN('about ×2')],
      [td('technical errors (Hikari 503, first ≈ 3 s)'), td(String(po.techErrors)), td(`${p1.techErrors} · ${p2.techErrors}`), WARN('+40 / +140%')],
      [td('p99 reserve / spaces / deposit (ms)'), td(s3(po, 'p99')), td(`${s3(p1, 'p99')} · ${s3(p2, 'p99')}`), WARN('+3 to 13%')],
      [td('steady p99 reserve / spaces / deposit (ms)'), td(s3(po, 'steadyP99')), td(`${s3(p1, 'steadyP99')} · ${s3(p2, 'steadyP99')}`), SAME('≈')],
      [td('Correctness, every run', { bold: true }), td('audit · 80 bookings · demo data'), td('consistent'), td('consistent'), SAME()],
    ];
    slide.addTable(rows, { ...tableOpts(X0, 1.5, CW, [2.75, 3.0, 2.25, 3.0, 1.133]), rowH: 0.33, fontSize: 11 });
    caption(slide, 'Load generators matched each baseline (n2-standard-4 sustained and race, n2-standard-8 spikes). The new race ran on 2-minute-old instances; the baseline on hours-old ones.', 6.68, { h: 0.28, fontSize: 10 });
  }

  // ===== A6. Spike regression =====
  {
    const slide = appendixSlide('aSqlSpike');
    const cats = ['by 1 s', 'by 3 s', 'by 5 s', 'by 10 s'];
    const by = (p) => ['1', '3', '5', '10'].map((k) => p.completedBy[k]);
    slide.addChart(pres.charts.BAR, [
      { name: 'Scheduled', labels: cats, values: [1.5, 4.5, 7.5, 15] },
      { name: 'Before · 2 vCPU', labels: cats, values: by(K.spikeOld).map((v) => v / 1000) },
      { name: 'After · 1 vCPU, run 1', labels: cats, values: by(K.spikeNew1).map((v) => v / 1000) },
      { name: 'After · 1 vCPU, run 2', labels: cats, values: by(K.spikeNew2).map((v) => v / 1000) },
    ], {
      ...chartBase(), x: X0, y: 1.5, w: 6.6, h: 4.4, barDir: 'col', barGrouping: 'clustered', title: 'Spike opening: requests completed (thousands, cumulative)',
      chartColors: ['C9D3DD', BEFORE, AFTER, '7FBFBF'], showValue: true, dataLabelPosition: 'outEnd', dataLabelFormatCode: '0.0', dataLabelFontSize: 9,
      valAxisMinVal: 0, valAxisMaxVal: 16, valAxisMajorUnit: 4, valAxisLabelFormatCode: '0', showLegend: true, legendPos: 'b', barGapWidthPct: 40,
    });
    const labels = MIN_LABELS(1, 4);
    slide.addChart(pres.charts.LINE, [
      { name: 'Before · 2 vCPU', labels, values: aroundOpening(OLD.tsSpike, 'sql_cpu') },
      { name: 'After, run 1', labels, values: aroundOpening(NEW.tsSpike1, 'sql_cpu') },
      { name: 'After, run 2', labels, values: aroundOpening(NEW.tsSpike2, 'sql_cpu') },
    ], {
      ...chartBase(), x: 7.45, y: 1.5, w: XR - 7.45, h: 4.4, title: 'Cloud SQL CPU per minute in the spike (%)', chartColors: [BEFORE, AFTER, '7FBFBF'],
      lineSize: 2.5, lineDataSymbol: 'circle', lineDataSymbolSize: 6, valAxisMinVal: 0, valAxisMaxVal: 100, valAxisMajorUnit: 25, showLegend: true, legendPos: 'b', catAxisLabelFontSize: 10,
    });
    text(slide, bulletRuns([
      'The downgraded runs fall behind in seconds 3–5 and nearly catch up by second 10; the steady state is unchanged. Both runs agree, so it is a real regression (one baseline run).',
      'Database CPU is higher on 1 vCPU (about 30% vs 20% per minute) but not saturated at 1-minute resolution. The opening bottleneck is connection hold time in the application [H].',
    ]), { x: X0, y: 6.0, w: CW, h: 0.85, fontSize: 12, color: SLATE, paraSpaceAfter: 2 });
  }

  // ===== A7. Cloud Run full results =====
  {
    const slide = appendixSlide('aRunTable');
    const s2 = K.susNew, s15 = K.susMem15, r2 = K.raceNew, r15 = K.raceMem15, a2 = K.spikeNew1, b2 = K.spikeNew2, a15 = K.spikeMem15a, b15 = K.spikeMem15b;
    const st = (o) => `${o.reserve} / ${o.spaces} / ${o.deposit}`;
    const sp = (p, k) => `${fmt(p.lat.reserve[k])} / ${fmt(p.lat.spaces[k])} / ${fmt(p.lat.deposit[k])}`;
    const rows = [
      [th('Run (1.5 GiB)'), th('1.5 GiB result'), th('2 GiB baseline'), th('Thresholds missed'), th('Verdict', { align: 'center' })],
      [td('mem15-race-1', { bold: true }), td(`${r15.completionS} s · ${r15.won}/${r15.rejected} · ${r15.techErrors} errors · first-click p95 / p99 ${fmt(r15.firstClickP95)} / ${fmt(r15.firstClickP99)} ms · memory ${CRM['1.5GiB'].race.pct}%`),
        td(`${r2.completionS.toFixed(2)} s · ${r2.won}/${r2.rejected} · ${r2.techErrors} errors · ${fmt(r2.firstClickP95)} / ${fmt(r2.firstClickP99)} ms · memory ${CRM['2GiB'].race.pct}%`), td('none'), OK('PASS')],
      [td('mem15-sus-1', { bold: true }), td(`throughput ${s15.throughputPct}% · dropped ${s15.dropped} · ${s15.techErrors} × 503 · p99 ${fmt(s15.lat.reserve.p99)} / ${fmt(s15.lat.spaces.p99)} / ${fmt(s15.lat.deposit.p99)} ms · steady p99 ${st(s15.steadyP99)} ms · memory ${Math.round(CRM['1.5GiB'].sustained.pct)}%`),
        td(`${s2.throughputPct}% · dropped ${s2.dropped} · ${s2.techErrors} errors · p99 ${fmt(s2.lat.reserve.p99)} / ${fmt(s2.lat.spaces.p99)} / ${fmt(s2.lat.deposit.p99)} ms · steady ${st(s2.steadyP99)} ms · memory ${Math.round(CRM['2GiB'].sustained.pct)}%`),
        td('k6 p99 < 2 s (all endpoints); dropped ≤ 270'), BAD()],
      [td('mem15-spike-1', { bold: true }), td(`overall ${a15.overallPct}% · opening ${a15.openingPct.toFixed(1)}% · dropped ${a15.dropped} · ${a15.techErrors} failures (${a15.noResponse} no-response) · steady p99 ${sp(a15, 'steadyP99')} ms · memory ${Math.round(CRM['1.5GiB'].spike1.pct)}%`),
        td(`spike-1: ${a2.openingPct}% · ${a2.dropped} · ${a2.techErrors} · steady ${sp(a2, 'steadyP99')} ms`), td('steady p99 ≤ 100 ms'), BAD()],
      [td('mem15-spike-2', { bold: true }), td(`overall ${b15.overallPct}% · opening ${b15.openingPct}% · dropped ${fmt(b15.dropped)} · ${b15.techErrors} × 503 · steady p99 ${sp(b15, 'steadyP99')} ms · memory ${Math.round(CRM['1.5GiB'].spike2.pct)}%`),
        td(`spike-2: ${b2.openingPct}% · ${b2.dropped} · ${b2.techErrors} · steady ${sp(b2, 'steadyP99')} ms`), td('opening ≥ 90%; dropped ≤ 1,000; steady p99 ≤ 100 ms'), BAD()],
    ];
    slide.addTable(rows, { ...tableOpts(X0, 1.5, CW, [1.55, 4.6, 3.3, 1.75, 0.933]), rowH: [0.34, 0.85, 0.95, 0.85, 0.85], fontSize: 11 });
    card(slide, X0, 5.5, CW, 1.05, { fill: PALE_TEAL });
    text(slide, bulletRuns([
      `Functional requirements met in all 4 runs (audit consistent, exactly 80 reservations, demo data unchanged, 0 OOM, memory ≤ 85%). N6 not shown: the 3-minute run averaged ${s15.throughputPct}% of 1,500/s but dropped ${s15.dropped} and had ${s15.techErrors} × 503.`,
      'Configuration: 2 vCPU / 1,536 MiB, explicit G1 (Java chooses G1 by itself only from about 1,792 MiB), heap max 1,152 MiB; everything else as the 2 GiB baseline.',
      'Spike-1 technical failures include 13 requests that never reached an instance (k6 30 s timeout) [H: lost in front of the instances].',
    ]), { x: X0 + 0.25, y: 5.57, w: CW - 0.5, h: 0.92, fontSize: 12, paraSpaceAfter: 2 });
  }

  // ===== A8. Opening and GC =====
  {
    const slide = appendixSlide('aRunOpening');
    const cats = ['by 1 s', 'by 3 s', 'by 5 s', 'by 10 s'];
    const by = (p) => ['1', '3', '5', '10'].map((k) => p.completedBy[k]);
    slide.addChart(pres.charts.BAR, [
      { name: 'Scheduled', labels: cats, values: [1500, 4500, 7500, 15000] },
      { name: '2 GiB · spike-1', labels: cats, values: by(K.spikeNew1) },
      { name: '2 GiB · spike-2', labels: cats, values: by(K.spikeNew2) },
      { name: '1.5 GiB · spike-1', labels: cats, values: by(K.spikeMem15a) },
      { name: '1.5 GiB · spike-2', labels: cats, values: by(K.spikeMem15b) },
    ], {
      ...chartBase(), x: X0, y: 1.5, w: 6.7, h: 4.5, barDir: 'col', barGrouping: 'clustered', title: 'Spike opening: requests completed by second (cumulative)',
      chartColors: ['C9D3DD', BEFORE, '8FA7CC', AFTER, '7FBFBF'], showValue: false, valAxisMinVal: 0, valAxisMaxVal: 16000, valAxisMajorUnit: 4000,
      valAxisLabelFormatCode: '#,##0', showLegend: true, legendPos: 'b', barGapWidthPct: 35,
    });
    const g = EV.gc;
    const runs = [['Race', 'mem15-race-1'], ['Sustained', 'mem15-sus-1'], ['Spike 1', 'mem15-spike-1'], ['Spike 2', 'mem15-spike-2']];
    const rows = [[th('1.5 GiB run'), th('Full GCs', { align: 'right' }), th('Opening max pause', { align: 'right' }), th('Heap after GC max', { align: 'right' })]];
    for (const [label, id] of runs) {
      const ph = g[id].phases;
      const after = Math.max(ph.opening.maxAfterGcMiB, ph.steady.maxAfterGcMiB);
      rows.push([td(label), td(String(g[id].fullGCs), { align: 'right' }), td(`${ph.opening.maxPauseMs} ms`, { align: 'right' }), td(`${after} MiB`, { align: 'right' })]);
    }
    const x = 7.6, w = XR - x;
    slide.addTable(rows, { ...tableOpts(x, 1.5, w, [1.35, 0.9, 1.45, w - 3.7]), rowH: 0.36, fontSize: 12 });
    card(slide, x, 3.5, w, 2.5, { fill: CREAM });
    text(slide, bulletRuns([
      `Heap limit 1,152 MiB; heap after GC never above ${EV.gcSummary.heapAfterGcMax} MiB, committed heap ≤ ${EV.gcSummary.committedMax} MiB. 0 full GCs, 0 evacuation failures.`,
      'Pauses under load stay below about 100 ms. Pauses of 1.3–9.2 s occur only on idle, CPU-throttled instances that served no test traffic.',
      'GC is too small to explain the slower openings; why 1.5 GiB would worsen them is unproven [H].',
    ]), { x: x + 0.2, y: 3.62, w: w - 0.35, h: 2.3, fontSize: 12, paraSpaceAfter: 4 });
    caption(slide, 'Opening at 1.5 GiB varies: spike-1 was ahead of both 2 GiB runs, spike-2 was behind. The run-to-run variance is unexplained.', 6.15, { h: 0.35 });
  }

  // ===== A9. Routing drop =====
  {
    const slide = appendixSlide('aRouting');
    const shares = (rt) => {
      const ids = [];
      rt.slots.forEach((s) => Object.keys(s.counts).forEach((k) => { if (!ids.includes(k)) ids.push(k); }));
      const labels = rt.slots.map((s) => `+${s.slot}`);
      return ids.map((id) => ({
        name: `…${id}`, labels,
        values: rt.slots.map((s) => {
          const tot = Object.values(s.counts).reduce((a, b) => a + b, 0);
          return Math.round(((s.counts[id] || 0) / tot) * 1000) / 10;
        }),
      }));
    };
    const opts = (x, title) => ({
      ...chartBase(), x, y: 1.5, w: 5.95, h: 3.85, title, chartColors: [HEX.accent1, HEX.accent5, HEX.accent4, HEX.accent3, HEX.accent6],
      lineSize: 2.25, lineDataSymbol: 'circle', lineDataSymbolSize: 5, valAxisMinVal: 0, valAxisMaxVal: 60, valAxisMajorUnit: 20, valAxisLabelFormatCode: '0"%"',
      showLegend: true, legendPos: 'b', catAxisLabelFontSize: 9,
    });
    slide.addChart(pres.charts.LINE, shares(EV.routing['ds-a1-spike-1']), opts(X0, '2 GiB, spike-1: share of traffic per instance, by 10-s slot'));
    slide.addChart(pres.charts.LINE, shares(EV.routing['mem15-spike-2']), opts(XR - 5.95, '1.5 GiB, spike-2: one instance drops to 0% after +60 s'));
    text(slide, bulletRuns([
      'Share = each instance\'s part of the first 1,000 Cloud Run request-log entries in every 10-second slot. Instances that served nothing in the sample are left out.',
      '1.5 GiB: a healthy min instance stopped receiving traffic in all 3 load runs (spike-1 at +85 s, spike-2 at +66 s, sustained at about +70 s); a cold instance took over and its first requests were slow (up to 2.3 s). 2 GiB: 0 of 3 runs.',
      'The dropped instance logged no error, shutdown or memory-limit line, and memory stayed below our 85% limit. Cause not logged; the link to 1.5 GiB is a hypothesis.',
    ]), { x: X0, y: 5.45, w: CW, h: 1.35, fontSize: 12, color: SLATE, paraSpaceAfter: 3 });
  }

  // ===== A10. Costs =====
  {
    const slide = appendixSlide('aCosts');
    const rows = [
      [th('Item'), th('Formula (730 h/month)'), th('Estimate / month', { align: 'right' })],
      [td('Cloud SQL 2 vCPU / 7.5 GB'), td('(2 × $0.0578 + 7.5 × $0.0098) × 730 + 10 GiB SSD $2.38 + backup ≈ $0.02'), td(usd(CO.sqlOld), { align: 'right' })],
      [td('Cloud SQL 2 vCPU / 3.75 GB'), td('(2 × $0.0578 + 3.75 × $0.0098) × 730 + storage'), td(usd(CO.sql2_3840), { align: 'right' })],
      [tdFill('Cloud SQL 1 vCPU / 3.75 GB', PALE_TEAL, { bold: true }), tdFill('(1 × $0.0578 + 3.75 × $0.0098) × 730 + storage', PALE_TEAL), tdFill(usd(CO.sqlNew), PALE_TEAL, { bold: true, align: 'right' })],
      [td('Cloud Run, 3 idle min instances, 2 vCPU / 2 GiB'), td('3 × (2 vCPU + 2 GiB) × $0.0000035/s × 3,600 × 730'), td(usd(CO.run2GiB), { align: 'right' })],
      [td('Cloud Run, 3 idle min instances, 2 vCPU / 1.5 GiB'), td('3 × (2 vCPU + 1.5 GiB) × $0.0000035/s × 3,600 × 730'), td(usd(CO.run15GiB), { align: 'right' })],
      [td('Memorystore Redis Basic 1 GB'), td('1 GiB × $0.065/h × 730'), td(usd(CO.redis), { align: 'right' })],
      [td('Original · current · optional', { bold: true }), td('Cloud SQL + Cloud Run idle + Redis'), td(`${usd(CO.original)} · ${usd(CO.current)} · ${usd(CO.optional)}`, { bold: true, align: 'right' })],
      [td('Savings', { bold: true }), td('Cloud SQL confirmed · Cloud Run 1.5 GiB possible · combined'), td(`${usd(CO.saveSql)} · ${usd(CO.saveRun)} · ${usd(CO.saveTotal)}`, { bold: true, align: 'right' })],
    ];
    slide.addTable(rows, { ...tableOpts(X0, 1.5, CW, [3.9, 5.6, 2.633]), rowH: 0.42, fontSize: 12 });
    text(slide, bulletRuns([
      'Estimates at public list prices, not billing charges: asia-southeast1, Cloud Billing Catalog read 2 Dec 2026; Cloud Run request-based billing, Tier 2 (idle minimum instance $0.0000035 per vCPU-s and per GiB-s).',
      'Not included: bastion VM (≈ $8), load-generator disk (≈ $2–3 while stopped), network, active request time (about $0.06–0.10 per stress event). Min 2 (−$36.79) was tested and rejected; scheduled minimum instances (≈ $70, estimate) are not started.',
    ]), { x: X0, y: 5.4, w: CW, h: 0.92, fontSize: 12, color: SLATE, paraSpaceAfter: 3 });
    await iconCircle(slide, X0, 6.38, 0.36, 'FaCheck', TEAL);
    text(slide, [
      { text: 'Cross-checked with the official Google Cloud Pricing Calculator: ', options: { bold: true } },
      { text: 'identical unit prices, totals within $0.02 → ' },
      jump(`${APX.aPricing.label} (slide ${NUM.aPricing})`, 'aPricing', { bold: true }),
    ], { x: X0 + 0.5, y: 6.36, w: CW - 0.5, h: 0.4, fontSize: 12, color: SLATE, valign: 'middle' });
  }

  // ===== Pricing Calculator cross-check =====
  {
    const slide = appendixSlide('aPricing');
    const link = (label, url) => [{ text: label, options: { hyperlink: { url, tooltip: 'Open the official estimate (no sign-in needed)' }, color: TEAL, bold: true } }];
    const diff = (d) => (d === 0 ? '0' : `${d < 0 ? '−' : '+'}$${Math.abs(d).toFixed(2)}`);
    const lw = 6.75;
    const rows = [
      [th('Configuration'), th('Ours', { align: 'right' }), th('Calculator', { align: 'right' }), th('Diff.', { align: 'right' }), th('Official estimate')],
      [td('A  Original'), td(usd(CO.original), { align: 'right' }), td(usd(PC.A.total), { align: 'right' }), td(diff(PC.diff.A), { align: 'right' }), td(link('Open estimate A ↗', PC.A.link))],
      [tdFill('B  Current (adopted)', PALE_TEAL, { bold: true }), tdFill(usd(CO.current), PALE_TEAL, { bold: true, align: 'right' }), tdFill(usd(PC.B.total), PALE_TEAL, { bold: true, align: 'right' }), tdFill(diff(PC.diff.B), PALE_TEAL, { align: 'right' }), tdFill(link('Open estimate B ↗', PC.B.link), PALE_TEAL)],
      [td('Optional: Cloud Run 1.5 GiB'), td(usd(CO.optional), { align: 'right' }), td(`${usd(PC.opt.total)}*`, { align: 'right' }), td(diff(PC.diff.opt), { align: 'right' }), td('* derived (below)', { color: GRAY })],
      [tdFill('C  1 GiB: price reference only', CREAM, { color: GRAY, italic: true }), tdFill('–', CREAM, { align: 'right', color: GRAY }), tdFill(usd(PC.C.total), CREAM, { align: 'right', color: GRAY }), tdFill('–', CREAM, { align: 'right', color: GRAY }), tdFill(link('Open estimate C ↗', PC.C.link), CREAM)],
      [td('Savings / month', { bold: true }), { text: `Cloud SQL ${usd(CO.saveSql)} · 1.5 GiB ${usd(CO.saveRun)} · both ${usd(CO.saveTotal)}: identical`, options: { colspan: 4, bold: true, align: 'center' } }],
    ];
    slide.addTable(rows, { ...tableOpts(X0, 1.5, lw, [2.4, 0.95, 1.0, 0.7, lw - 5.05]), rowH: 0.4, fontSize: 11.5 });

    card(slide, X0, 4.12, lw, 0.88, { fill: CREAM });
    text(slide, [
      { text: `Why $${Math.abs(PC.diff.A).toFixed(2)} lower: `, options: { bold: true } },
      { text: 'our Cloud SQL figure adds one on-demand backup (≈ 0.2 GiB × $0.112 ≈ $0.02, estimate); the calculator estimates use backup size 0. Cloud SQL compute and SSD, Cloud Run and Redis match to the cent, with identical unit prices in the calculator CSVs.' },
    ], { x: X0 + 0.18, y: 4.17, w: lw - 0.36, h: 0.78, fontSize: 11.5, valign: 'middle' });
    card(slide, X0, 5.1, lw, 1.68, { fill: PALE_AMBER });
    text(slide, 'How 1.5 GiB was priced (the calculator has no 1.5 GiB option)', { x: X0 + 0.18, y: 5.16, w: lw - 0.36, h: 0.3, fontSize: 12.5, bold: true });
    text(slide, bulletRuns([
      `C differs from B only in Cloud Run memory: 1 GiB instead of 2 GiB. C is a price reference only — 1 GiB was not tested and is not recommended.`,
      `Idle memory is billed linearly per GiB-second, so 1.5 GiB = the midpoint: ${usd(PC.B.total)} − (${usd(PC.B.total)} − ${usd(PC.C.total)}) ÷ 2 = ${usd(PC.opt.total)}.`,
      'Min 3 was entered as two Cloud Run lines, min 2 + min 1 (the list has no 3); billing is per instance, so the price is the same.',
    ]), { x: X0 + 0.18, y: 5.47, w: lw - 0.36, h: 1.28, fontSize: 11.5, paraSpaceAfter: 2 });

    // right: the calculator's own share pages (cropped), each clickable
    const x = X0 + lw + 0.3, w = XR - x, ih = w * 330 / 1320;
    const shots = [['A', 'Original'], ['B', 'Current (adopted)'], ['C', 'Price reference only — not a candidate']];
    for (let i = 0; i < shots.length; i += 1) {
      const [k, label] = shots[i];
      const y = 1.5 + i * (ih + 0.4);
      text(slide, [{ text: `Estimate ${k} · `, options: { bold: true } }, { text: label, options: { color: k === 'C' ? GRAY : SLATE } }], { x, y, w, h: 0.3, fontSize: 12, valign: 'middle' });
      slide.addImage({ data: await cropShot(PC[k].shot), x, y: y + 0.32, w, h: ih, hyperlink: { url: PC[k].link, tooltip: `Open estimate ${k}` }, altText: `Google Cloud Pricing Calculator share page, estimate ${k}: total ${usd(PC[k].total)} per month` });
      slide.addShape(S.RECTANGLE, { x, y: y + 0.32, w, h: ih, fill: { color: WHITE, transparency: 100 }, line: { color: GRID_HEX, width: 0.75 } });
    }
    caption(slide, `Public calculator, no sign-in, captured ${PC.date}: Singapore, 730 h, no discounts. Links reopen without sign-in. Evidence: docs/presentation/evidence/pricing-calculator/.`, 6.48, { x, w, h: 0.42, fontSize: 9.5 });
  }

  // ===== A11. Rejected Cloud Run experiments =====
  {
    const slide = appendixSlide('aRejected');
    const runs = [
      ['Min 3 · 2 GiB (baseline)', 'live', K.spikeNew1],
      ['Concurrency 300', 'old SQL tier', K.conc300],
      ['Min 2 (T0)', '−$36.79/mo', K.m2],
      ['Min 2 + pool 14 (T1)', '−$36.79/mo', K.m2p14],
      ['Min 2 + pool 14 + conc. 250 (T2)', '−$36.79/mo', K.m2p14c250],
    ];
    slide.addChart(pres.charts.BAR, [{ name: 'Opening throughput', labels: runs.map((r) => r[0]), values: runs.map((r) => r[2].openingPct) }], {
      ...chartBase(), x: X0, y: 1.5, w: 5.2, h: 4.6, barDir: 'bar', title: 'Spike opening throughput, 0–10 s (% of 1,500/s; our threshold 90%)',
      chartColors: [HEX.accent1, HEX.accent3, HEX.accent3, HEX.accent3, HEX.accent3], showValue: true, dataLabelPosition: 'outEnd', dataLabelFormatCode: '0.0"%"',
      valAxisMinVal: 0, valAxisMaxVal: 100, valAxisMajorUnit: 25, valAxisLabelFormatCode: '0"%"', showLegend: false, catAxisLabelFontSize: 10, catAxisOrientation: 'maxMin',
    });
    const x = 6.1, w = XR - x;
    const rows = [[th('Run'), th('Opening', { align: 'right' }), th('Dropped', { align: 'right' }), th('Tech. errors', { align: 'right' }), th('Steady p99 deposit', { align: 'right' }), th('Status', { align: 'center' })]];
    runs.forEach(([name, , r], i) => rows.push([td(name), td(pct(r.openingPct), { align: 'right' }), td(fmt(r.dropped), { align: 'right' }), td(fmt(r.techErrors), { align: 'right' }), td(`${fmt(r.lat.deposit.steadyP99)} ms`, { align: 'right' }), i === 0 ? OK('live') : BAD('rejected')]));
    slide.addTable(rows, { ...tableOpts(x, 1.5, w, [2.35, 0.8, 0.8, 0.85, 1.0, w - 5.8]), rowH: 0.42, fontSize: 11 });
    card(slide, x, 4.2, w, 1.2, { fill: CREAM });
    text(slide, 'Why: at the opening, one 2-vCPU instance serves about 470–480 requests/s and new instances are ready only after 11–19 s, so two instances cannot reach 1,350/s. Concurrency 250–300 moved the waiting into the instances.', { x: x + 0.2, y: 4.25, w: w - 0.4, h: 1.1, fontSize: 12, valign: 'middle' });
    caption(slide, 'All prepared spikes, n2-standard-8, n = 1 per variant. Concurrency 300 ran on the old SQL tier with a larger ledger. Audits consistent in every run.', 6.25, { h: 0.35 });
  }

  // ===== A12. Open issues =====
  {
    const slide = appendixSlide('aOpen');
    const rows = [
      [th('Open item'), th('Status')],
      [td('Cloud SQL race (+42%) and spike-opening regressions'), td('accepted provisionally; re-check in the combined validation')],
      [td('Cloud SQL swap-outs (129 pages, 0 bytes in use) and the single 76% memory sample'), td('provisional exception; unexplained')],
      [td('Routing drop of a healthy instance at 1.5 GiB (3 of 3 runs)'), td('cause not logged; not seen at 2 GiB (0 of 3)')],
      [td('Min instances failing to start for 6 minutes (seen once, at 1.5 GiB)'), td('cause unknown; matters for scheduled capacity')],
      [td('Opening run-to-run variance (78–98% at the same settings)'), td('unexplained')],
      [td('Connection hold time in the application at the opening'), td('root bottleneck of every opening; cause unproven [H]')],
      [td('Missing observability: Query Insights, pg_stat_statements, Hikari metrics, per-second DB CPU'), td('not enabled; would sharpen future decisions')],
      [td('Combined validation on the final configuration'), td('pending')],
    ];
    slide.addTable(rows, { ...tableOpts(X0, 1.5, 8.3, [4.9, 3.4]), rowH: 0.47, fontSize: 12 });
    const x = 9.2, w = XR - x;
    card(slide, x, 1.5, w, 2.45, { fill: CREAM });
    text(slide, 'Labels used in the notes', { x: x + 0.2, y: 1.6, w: w - 0.4, h: 0.3, fontSize: 14, bold: true });
    [['M', 'measured (result file or GCP read)', TEAL], ['D', 'documentation or price list', STEEL], ['E', 'estimate', AMBER], ['H', 'hypothesis, not proven', CORAL]].forEach(([k, label, col], i) => {
      chip(slide, x + 0.2, 2.02 + i * 0.47, 0.45, 0.36, k, col, col === AMBER ? NAVY : WHITE, 13);
      text(slide, label, { x: x + 0.8, y: 2.02 + i * 0.47, w: w - 1.0, h: 0.36, fontSize: 12, valign: 'middle' });
    });
    card(slide, x, 4.1, w, 2.65, { fill: CREAM });
    text(slide, 'Evidence', { x: x + 0.2, y: 4.2, w: w - 0.4, h: 0.3, fontSize: 14, bold: true });
    text(slide, bulletRuns([
      'docs/cost-optimization.md (source of truth)',
      'Local only: infra/load-test/vm-gcp/results/ (sql-downgrade/, mem15-study/, min2-study/, prepared-spike/, run CSVs and reports)',
      'Pricing Calculator: docs/presentation/evidence/pricing-calculator/',
      'Every number on the slides is re-read from those files when the deck is built.',
    ]), { x: x + 0.2, y: 4.55, w: w - 0.35, h: 2.1, fontSize: 11, paraSpaceAfter: 3 });
  }

  // ===== A14. Video 04: the Video 03 test re-run on the smaller Cloud SQL =====
  {
    const slide = appendixSlide('aVideo04');
    const V = EV.video04, b = V.before, a = V.after;
    const tierText = (t) => { const m = t.match(/^db-custom-(\d+)-(\d+)$/); return `${t} · ${m[1]} vCPU / ${Number(m[2]) / 1024} GB`; };
    const l3 = (r, k) => `${fmt(r.lat.reserve[k])} / ${fmt(r.lat.spaces[k])} / ${fmt(r.lat.deposit[k])}`;
    const rows = [
      [th('Metric (prepared spike, 1,500/s × 180 s)'), th(`Before · Video 03 · ${b.date}`), th(`After · Video 04 · ${a.date}`)],
      [td('Cloud SQL', { bold: true }), td(tierText(b.tier)), td(tierText(a.tier), { bold: true })],
      [td('Throughput full 180 s / opening 0–10 s / steady'), td(`${b.overallPct} / ${b.openingPct} / ${b.steadyPct}%`), td(`${a.overallPct} / ${a.openingPct} / ${a.steadyPct}%`)],
      [td('Sent · dropped (no free VU)'), td(`${fmt(b.sent)} · ${fmt(b.dropped)}`), td(`${fmt(a.sent)} · ${fmt(a.dropped)}`)],
      [td('Technical errors (no response · 503/429)'), td(`${fmt(b.techErrors)} (${b.techPct}%) · ${b.noResponse} · ${b.capacity}`), td(`${fmt(a.techErrors)} (${a.techPct}%) · ${a.noResponse} · ${a.capacity}`)],
      [td('p95 reserve / board / deposit (ms)'), td(l3(b, 'p95')), td(l3(a, 'p95'))],
      [td('p99 reserve / board / deposit (ms)'), td(l3(b, 'p99')), td(l3(a, 'p99'))],
      [td('p99 opening 0–10 s (ms)'), td(l3(b, 'openP99')), td(l3(a, 'openP99'))],
      [td('p99 after the first 10 s (ms)'), td(l3(b, 'steadyP99')), td(l3(a, 'steadyP99'))],
      [td('Cloud SQL CPU max · tx/s max (1-minute)'), td(`${pct(b.sql.cpuPct)} of 2 vCPU · ${fmt(b.sql.tpsMax)}`), td(`${pct(a.sql.cpuPct)} of 1 vCPU · ${fmt(a.sql.tpsMax)}`)],
      [td('Cloud SQL memory max · connections max'), td(`${fmt(b.sql.memMiB)} of ${fmt(b.sql.quotaMiB)} MiB (${pct(b.sql.memMiB / b.sql.quotaMiB * 100, 0)}) · ${b.sql.connMax}`), td(`${fmt(a.sql.memMiB)} of ${fmt(a.sql.quotaMiB)} MiB (${pct(a.sql.memMiB / a.sql.quotaMiB * 100, 0)}) · ${a.sql.connMax}`)],
      [td('Swap pages out in the run minutes'), td(String(b.sql.swapPagesOut)), td(String(a.sql.swapPagesOut))],
      [td('Database audit · demo data'), td(`${b.consistent ? 'consistent' : 'NOT consistent'} · ${b.demoUnchanged ? 'unchanged' : 'changed'}`), td(`${a.consistent ? 'consistent' : 'NOT consistent'} · ${a.demoUnchanged ? 'unchanged' : 'changed'}`)],
    ];
    slide.addTable(rows, { ...tableOpts(X0, 1.5, 8.55, [3.15, 2.7, 2.7]), rowH: 0.34, fontSize: 11 });
    caption(slide, `k6 values per run report; Cloud SQL values are 1-minute Cloud Monitoring points of each run's minutes (${V.sqlSource}). One run each.`, 6.0, { w: 8.55, h: 0.45, fontSize: 10 });
    const x = 9.4, w = XR - x;
    card(slide, x, 1.5, w, 3.55, { fill: PALE_AMBER });
    text(slide, 'Differences in test conditions', { x: x + 0.2, y: 1.6, w: w - 0.4, h: 0.32, fontSize: 14, bold: true });
    const ready = (r) => { const m = r.readiness.match(/(\d+) active \/ (\d+) idle/); return `${Number(m[1]) + Number(m[2])} (${r.readiness})`; };
    text(slide, bulletRuns([
      `Instances up before the window: ${ready(b)} vs ${ready(a)}; min 3 in both.`,
      `Reset to test start: ${b.resetToStartMin} vs ${a.resetToStartMin} min.`,
      `Revision ${b.revision.replace('parking-reservation-', '')} vs ${a.revision.replace('parking-reservation-', '')}: same image and settings.`,
      `Same: load generator ${b.generator} (CPU peak ${pct(b.genCpuPeak, 0)} / ${pct(a.genCpuPeak, 0)} in the opening), command, workload, fresh seed of 5,000 users.`,
    ]), { x: x + 0.2, y: 1.98, w: w - 0.35, h: 3.0, fontSize: 11, paraSpaceAfter: 3 });
    card(slide, x, 5.2, w, 1.55, { fill: CREAM });
    text(slide, 'The video', { x: x + 0.2, y: 5.28, w: w - 0.4, h: 0.3, fontSize: 13, bold: true });
    text(slide, bulletRuns([
      V.file.replace('docs/presentation/demo/', ''),
      'Shows the GCP config read, the run, the report, Cloud Monitoring and the audit; the detail is on this slide.',
    ]), { x: x + 0.2, y: 5.6, w: w - 0.35, h: 1.1, fontSize: 11, paraSpaceAfter: 3 });
  }

  if (slideCount !== DECK_ORDER.length) throw new Error(`built ${slideCount} slides, expected ${DECK_ORDER.length}`);
  await pres.writeFile({ fileName: OUT });
  await applyTheme(OUT, THEME);
  const n = await splitNotesParagraphs(OUT);
  console.log(`wrote ${OUT} (${slideCount} slides: ${MAIN.length} main + index + ${APPENDIX.length} appendix; ${n} notes pages)`);
  printTiming();
}

// ---------- timing: SAY word counts at 130 words per minute ----------
function printTiming() {
  const WPM = 130;
  let target = 0, est = 0;
  const lines = ['slide  id           target  words  spoken@130  estimate'];
  for (const id of MAIN) {
    const n = NOTES[id];
    const w = wordsOf(n.say);
    const spoken = (w / WPM) * 60;
    const e = spoken + (n.extraSeconds || 0);
    target += secs(n.time); est += e;
    lines.push(`${String(NUM[id]).padStart(5)}  ${id.padEnd(11)}  ${n.time.padStart(6)}  ${String(w).padStart(5)}  ${mmss(spoken).padStart(10)}  ${mmss(e).padStart(8)}`);
  }
  lines.push(`total               ${mmss(target).padStart(6)}                     ${mmss(est).padStart(8)}`);
  const file = path.join(HERE, 'qa', 'timing.txt');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${lines.join('\n')}\n(estimate = spoken words at ${WPM} wpm + extraSeconds for the demo clicks and switching)\n`);
  console.log(lines.join('\n'));
}

// ---------- notes: one <a:p> per line (same as the probation deck) ----------
function loadJSZip() {
  return require(require.resolve('jszip', { paths: [require.resolve('pptxgenjs')] }));
}
async function splitNotesParagraphs(file) {
  const JSZip = loadJSZip();
  const zip = await JSZip.loadAsync(fs.readFileSync(file));
  const names = Object.keys(zip.files).filter((f) => /^ppt\/notesSlides\/notesSlide\d+\.xml$/.test(f));
  const body = /(<p:ph type="body" idx="1"\/>[\s\S]*?<p:txBody><a:bodyPr\/><a:lstStyle\/>)<a:p><a:r>(<a:rPr[^>]*\/>)<a:t>([\s\S]*?)<\/a:t><\/a:r>(<a:endParaRPr[^>]*\/>)<\/a:p>(<\/p:txBody>)/;
  for (const name of names) {
    const xml = await zip.file(name).async('string');
    const m = body.exec(xml);
    if (!m) throw new Error(`${name}: notes body is not in the expected pptxgenjs form`);
    const [, head, rPr, txt, endPr, tail] = m;
    const paras = txt.split(/\r?\n/).map((line) => (line === '' ? `<a:p>${endPr}</a:p>` : `<a:p><a:r>${rPr}<a:t>${line}</a:t></a:r>${endPr}</a:p>`)).join('');
    zip.file(name, xml.replace(body, () => `${head}${paras}${tail}`));
  }
  for (const f of Object.keys(zip.files)) if (zip.files[f].dir) delete zip.files[f];
  fs.writeFileSync(file, await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }));
  return names.length;
}

build().catch((e) => { console.error(e); process.exit(1); });
