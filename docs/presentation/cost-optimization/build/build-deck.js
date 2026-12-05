// Builds docs/presentation/cost-optimization/cost-optimization.pptx (editable, 16:9) with pptxgenjs.
// Numbers come from evidence.json (written by extract_evidence.py from the local raw evidence); notes from notes.js.
// Visual style: the probation deck's "Ocean Depths" theme, layouts and helpers (docs/presentation/checkpoint-1/build/build-deck.js).
// Run through build.sh, which sets NODE_PATH to the isolated packages in %USERPROFILE%\.claude-skill-deps.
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
const NOTES = require('./notes.js');
const OUT = process.env.DECK_OUT ? path.resolve(process.env.DECK_OUT) : path.resolve(HERE, '..', 'cost-optimization.pptx');

// ---------- deck order ----------
const MAIN = ['cost', 'sqlWhy', 'sqlVal', 'run15', 'rec'];
const APPENDIX = [
  ['aSqlTs', 'Cloud SQL on 2 vCPU: per-minute monitoring', 'Cloud SQL', '2 vCPU: per-minute monitoring'],
  ['aSqlRuns', 'Cloud SQL on 2 vCPU: every load test', 'Cloud SQL', '2 vCPU: every load test'],
  ['aSizing', 'Cloud SQL sizing calculation', 'Cloud SQL', 'Sizing calculation'],
  ['aSqlMem', 'Cloud SQL on 1 vCPU: memory and swap samples', 'Cloud SQL', '1 vCPU: memory and swap'],
  ['aSqlTable', 'Cloud SQL: all before-and-after results', 'Cloud SQL', 'All before-and-after results'],
  ['aSqlSpike', 'Cloud SQL: where the spike regression is', 'Cloud SQL', 'Where the spike regression is'],
  ['aRunTable', 'Cloud Run 2 GiB vs 1.5 GiB: all results', 'Cloud Run', '2 GiB vs 1.5 GiB: all results'],
  ['aRunOpening', 'Cloud Run 1.5 GiB: opening and garbage collection', 'Cloud Run', 'Opening and garbage collection'],
  ['aRouting', 'Cloud Run 1.5 GiB: the routing drop', 'Cloud Run', 'The routing drop'],
  ['aCosts', 'Cost calculation and list prices', 'Costs and status', 'Cost calculation, list prices'],
  ['aPricing', 'Cost cross-check: Google Cloud Pricing Calculator', 'Costs and status', 'Pricing Calculator cross-check'],
  ['aRejected', 'Rejected Cloud Run experiments', 'Costs and status', 'Rejected Cloud Run tests'],
  ['aOpen', 'Open issues, labels and evidence', 'Costs and status', 'Open issues and evidence'],
  ['aVideo04', 'Video 04: the Video 03 test on 1 vCPU / 3.75 GB', 'Cloud SQL', 'Video 04: Video 03 test re-run'],
];
const DECK_ORDER = [...MAIN, 'aidx', ...APPENDIX.map((a) => a[0])];
const NUM = Object.fromEntries(DECK_ORDER.map((id, i) => [id, i + 1]));
const APX = Object.fromEntries(APPENDIX.map(([id, title, group], i) => [id, { label: `A${i + 1}`, title, group }]));
const R = (s) => s.replace(/\{#(\w+)\}/g, (_, id) => String(NUM[id])).replace(/\{@(\w+)\}/g, (_, id) => {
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
pres.title = 'Infrastructure cost optimization';
pres.subject = 'Answer to the mentor feedback: reduce infrastructure cost while keeping performance and stability';
pres.author = 'Henry Tran';

const C = pres.SchemeColor;
const NAVY = C.text1, SLATE = C.text2, WHITE = C.background1, CREAM = C.background2;
const TEAL = C.accent1, SEA = C.accent2, CORAL = C.accent3, AMBER = C.accent4, STEEL = C.accent5, GRAY = C.accent6;
const S = pres.shapes;

const W = 13.333;
const X0 = 0.6;
const CW = W - 2 * X0;
const XR = X0 + CW;

// ---------- layouts ----------
function contentLayout(name, footer, kickerColor) {
  pres.defineSlideMaster({
    title: name,
    background: { color: WHITE },
    objects: [
      { placeholder: { options: { name: 'kicker', type: 'body', x: X0, y: 0.32, w: CW, h: 0.3, fontSize: 12, bold: true, color: kickerColor, margin: 0, valign: 'top' }, text: '' } },
      { placeholder: { options: { name: 'title', type: 'title', x: X0, y: 0.62, w: CW, h: 0.8, fontSize: 34, bold: true, color: NAVY, margin: 0, valign: 'top', align: 'left' }, text: '' } },
      { text: { text: footer, options: { x: X0, y: 6.98, w: 8, h: 0.3, fontSize: 10, color: GRAY, margin: 0, valign: 'middle' } } },
    ],
    slideNumber: { x: 12.13, y: 6.98, w: 0.6, h: 0.3, fontSize: 10, color: GRAY, align: 'right' },
  });
}
contentLayout('CONTENT', 'Infrastructure cost optimization · answer to the mentor feedback', TEAL);
contentLayout('APPENDIX', 'Appendix · evidence for questions', STEEL);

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

// ---------- speaker notes ----------
function notesText(id, n) {
  const out = [];
  const section = (head, lines) => { if (lines && lines.length) out.push('', head, ...lines); };
  if (id === 'aidx' || APX[id]) {
    out.push(id === 'aidx' ? 'APPENDIX INDEX — for questions only' : `APPENDIX ${APX[id].label} — for questions only, not part of the main talk`);
    section('USE WHEN ASKED', [n.use]);
    section('ANSWER', n.points.map((t) => `• ${t}`));
    section('EVIDENCE (local files)', n.evidence.map((t) => `• ${t}`));
    section('BACK', ['Click "◂ Appendix index" (bottom right), or type {#aidx} and Enter. Type {#rec} and Enter for the recommendation.']);
    return R(out.join('\n'));
  }
  out.push(`TARGET TIME  ${n.time}`);
  section('SAY', n.say);
  section('WHAT IS MEASURED, ESTIMATED OR A HYPOTHESIS', n.labels.map((t) => `• ${t}`));
  out.push('', '────────────────────────────────────────');
  section('IF ASKED — NOT PART OF THE MAIN TALK', n.qa.flatMap(([q, a], i) => [...(i ? [''] : []), `Q: ${q}`, `A: ${a}`]));
  section('EVIDENCE (local files)', n.evidence.map((t) => `• ${t}`));
  return R(out.join('\n'));
}

let slideCount = 0;
let currentSection = null;
function newSlide(layout, section, kicker, title, id) {
  const expected = DECK_ORDER[slideCount];
  slideCount += 1;
  if (id !== expected) throw new Error(`Slide ${slideCount}: expected ${expected}, built ${id}`);
  if (section !== currentSection) { pres.addSection({ title: section }); currentSection = section; }
  const slide = pres.addSlide({ masterName: layout, sectionTitle: section });
  slide.addText(kicker, { placeholder: 'kicker' });
  slide.addText(title, { placeholder: 'title' });
  if (!NOTES[id]) throw new Error(`No notes for ${id}`);
  slide.addNotes(notesText(id, NOTES[id]));
  return slide;
}
function appendixSlide(id) {
  const a = APX[id];
  const slide = newSlide('APPENDIX', `Appendix · ${a.group}`, `APPENDIX ${a.label}  ·  ${a.group.toUpperCase()}`, a.title, id);
  slide.addText([jump('◂ Appendix index', 'aidx')], { x: 9.3, y: 6.98, w: 2.6, h: 0.3, fontSize: 11, bold: true, color: STEEL, align: 'right', valign: 'middle', margin: 0 });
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

// ---------- slides ----------
async function build() {
  // ===== 1. Infrastructure cost optimization =====
  {
    const slide = newSlide('CONTENT', 'Main', 'MENTOR FEEDBACK  ·  REDUCE COST, KEEP PERFORMANCE AND STABILITY', 'Infrastructure cost optimization', 'cost');
    // left: original standing cost
    slide.addChart(pres.charts.BAR, [{
      name: 'Monthly cost', labels: ['Redis · Basic 1 GB', 'Cloud Run · 3 idle min instances', 'Cloud SQL · 2 vCPU / 7.5 GB'],
      values: [CO.redis, CO.run2GiB, CO.sqlOld],
    }], {
      ...chartBase(), x: X0, y: 1.55, w: 6.1, h: 3.15, barDir: 'bar', title: `Estimated original standing cost: ${usd(CO.original)} / month`,
      chartColors: [HEX.accent6, HEX.accent5, HEX.accent1], showValue: true, dataLabelPosition: 'outEnd', dataLabelFormatCode: '$#,##0.00',
      dataLabelFontSize: 12, catAxisLabelFontSize: 12, valAxisHidden: true, valGridLine: { style: 'none' }, valAxisMaxVal: 175, valAxisMinVal: 0,
      showLegend: false, barGapWidthPct: 60,
    });
    caption(slide, 'Estimates at public list prices, not billing charges: asia-southeast1, 730 h/month. Not included: bastion VM, disks, network, active request time.', 4.72, { w: 6.1, h: 0.45 });

    // right: where the opportunities are
    const rows = [
      ['FaDatabase', TEAL, 'Cloud SQL — the main opportunity', `CPU peak ${pct(OLD.cpuMax)} · memory peak ${EV.docOnly.sqlMemOldPeakMiB.pct}% · database ${EV.pg.old.db_size_mb} MB`, 'Downsized'],
      ['FaServer', STEEL, 'Cloud Run — one option feasible', `Memory ≤ ${EV.cloudRunMem2GiBCurrentMax}% of 2 GiB under load · fewer instances: rejected`, 'Optional'],
      ['FaBolt', GRAY, 'Redis — no cheaper tier', `Memory ≤ ${EV.docOnly.redisMemPct.value}% used, but Basic 1 GB is the smallest Memorystore tier`, 'Unchanged'],
    ];
    const x = 7.0, w = XR - x, h = 0.98;
    for (let i = 0; i < rows.length; i += 1) {
      const [ic, col, head, body, tag] = rows[i];
      const y = 1.6 + i * (h + 0.17);
      card(slide, x, y, w, h, { fill: CREAM });
      await iconCircle(slide, x + 0.18, y + 0.19, 0.6, ic, col);
      text(slide, head, { x: x + 0.95, y: y + 0.12, w: w - 2.45, h: 0.36, fontSize: 16, bold: true });
      text(slide, body, { x: x + 0.95, y: y + 0.48, w: w - 2.45, h: 0.45, fontSize: 13, color: SLATE });
      chip(slide, x + w - 1.38, y + 0.3, 1.22, 0.38, tag, col, WHITE, 12);
    }

    // bottom: the objective
    card(slide, X0, 5.25, CW, 1.5, { fill: NAVY });
    text(slide, 'Objective: the cheapest configuration that still meets every requirement — proven, not assumed', { x: X0 + 0.3, y: 5.38, w: CW - 0.6, h: 0.4, fontSize: 17, bold: true, color: WHITE });
    const reqs = ['1,500 req/s for 180 s', '1,000-user race · exactly 80 winners', 'No double booking or wrong charge', 'No instability, exhaustion or OOM'];
    const cw = (CW - 0.6 - 3 * 0.2) / 4;
    reqs.forEach((r, i) => chip(slide, X0 + 0.3 + i * (cw + 0.2), 5.95, cw, 0.52, r, SLATE, SEA, 13));
  }

  // ===== 2. Cloud SQL: why downgrade? =====
  {
    const slide = newSlide('CONTENT', 'Main', '1 · CLOUD SQL  ·  WHAT THE MEASUREMENTS SAID', 'Cloud SQL: why downgrade to 1 vCPU / 3.75 GB?', 'sqlWhy');
    const runs = [...OLD.runs].sort((a, b) => (a.date < b.date ? 1 : -1)); // bar charts draw bottom-up: newest at the bottom
    slide.addChart(pres.charts.BAR, [{ name: 'Peak CPU', labels: runs.map((r) => `${SHORT_DATE(r.date)} · ${LOAD_LABEL(r.run)}`), values: runs.map((r) => r.sqlCpuMax) }], {
      ...chartBase(), x: X0, y: 1.5, w: 6.35, h: 4.95, barDir: 'bar', title: 'Peak Cloud SQL CPU in every load test on 2 vCPU (1-minute max, % of 2 vCPU)',
      chartColors: [HEX.accent1], showValue: true, dataLabelPosition: 'outEnd', dataLabelFormatCode: '0.0"%"', catAxisLabelFontSize: 10,
      valAxisMinVal: 0, valAxisMaxVal: 100, valAxisMajorUnit: 25, valAxisLabelFormatCode: '0"%"', showLegend: false, barGapWidthPct: 45,
    });
    caption(slide, `Source: 1-minute Cloud Monitoring values in ${OLD.runs.length} run files, 27 Nov – 2 Dec (all on the 2 vCPU machine).`, 6.5, { w: 6.35 });

    // KPI tiles
    const tiles = [
      [pct(OLD.cpuMax), 'peak CPU = about 0.5 vCPU of work → ≈ 50% of 1 vCPU (estimate)'],
      [`${EV.docOnly.sqlMemOldPeakMiB.pct}%`, `peak memory — mostly the ${fmt(parseInt(EV.pg.old.shared_buffers, 10))} MB cache, for a ${EV.pg.old.db_size_mb} MB database`],
      [`${OLD.connMax} / ${EV.pg.old.max_connections}`, 'peak connections vs. the limit (deploy budget 210)'],
      [`≤ ${OLD.tpsMax}`, 'transactions/s in the busiest minute; 150–185/s steady'],
    ];
    const tx = 7.25, tw = (XR - tx - 0.2) / 2, thh = 1.42;
    tiles.forEach(([big, label], i) => {
      const x = tx + (i % 2) * (tw + 0.2), y = 1.55 + Math.floor(i / 2) * (thh + 0.18);
      card(slide, x, y, tw, thh, { fill: CREAM });
      text(slide, big, { x: x + 0.2, y: y + 0.12, w: tw - 0.4, h: 0.55, fontSize: 28, bold: true, color: TEAL, fontFace: '+mj-lt' });
      text(slide, label, { x: x + 0.2, y: y + 0.7, w: tw - 0.35, h: 0.65, fontSize: 13, color: SLATE });
    });

    // instance choice
    const rows = [
      [th('Cloud SQL machine'), th('Est. / month', { align: 'right' }), th('Decision')],
      [td('2 vCPU / 7.5 GB'), td(usd(CO.sqlOld), { align: 'right' }), td('before', { color: GRAY })],
      [td('2 vCPU / 3.75 GB'), td(usd(CO.sql2_3840), { align: 'right' }), td('fallback, not needed')],
      [tdFill('1 vCPU / 3.75 GB', PALE_TEAL, { bold: true }), tdFill(usd(CO.sqlNew), PALE_TEAL, { bold: true, align: 'right' }), tdFill('chosen: smallest dedicated core', PALE_TEAL, { bold: true, color: TEAL })],
      [td('Shared core, 1.7 GB'), td('$38.17', { align: 'right' }), td('rejected: no SLA, too little RAM', { color: CORAL })],
    ];
    slide.addTable(rows, { ...tableOpts(tx, 4.92, XR - tx, [1.85, 1.0, XR - tx - 2.85]), rowH: 0.31, fontSize: 12 });
    caption(slide, 'Memory peak: Cloud Monitoring read, 2 Dec (raw series not archived).', 6.5, { x: tx, w: XR - tx });
  }

  // ===== 3. Cloud SQL: validation and savings =====
  {
    const slide = newSlide('CONTENT', 'Main', '1 · CLOUD SQL  ·  SAME TESTS, ONLY THE MACHINE CHANGED', 'Cloud SQL: validated, and $69 a month saved', 'sqlVal');
    const so = K.susOld, sn = K.susNew, ro = K.raceOld, rn = K.raceNew, po = K.spikeOld, p1 = K.spikeNew1, p2 = K.spikeNew2;
    const lat3 = (l) => `${fmt(l.reserve.p99)} / ${fmt(l.spaces.p99)} / ${fmt(l.deposit.p99)}`;
    const rows = [
      [th('Test'), th('Metric'), th('Before · 2 vCPU'), th('After · 1 vCPU'), th('Change', { align: 'center' })],
      [td('Sustained', { bold: true, rowspan: 2 }), td('throughput · dropped · errors'), td(`${so.throughputPct}% · ${so.dropped} · ${so.techErrors}`), td(`${sn.throughputPct}% · ${sn.dropped} · ${sn.techErrors}`), SAME()],
      [td('p99 reserve / spaces / deposit, ms'), td(lat3(so.lat)), td(lat3(sn.lat)), WARN('+1–16%')],
      [td('Race', { bold: true, rowspan: 2 }), td('won · lot full · errors'), td(`${ro.won} · ${ro.rejected} · ${ro.techErrors}`), td(`${rn.won} · ${rn.rejected} · ${rn.techErrors}`), SAME()],
      [td('completion time'), td(`${ro.completionS.toFixed(2)} s`), td(`${rn.completionS.toFixed(2)} s`), WARN(`+${Math.round((rn.completionS / ro.completionS - 1) * 100)}%`)],
      [td('Spike', { bold: true, rowspan: 3 }), td('opening throughput, 0–10 s'), td(pct(po.openingPct)), td(`${pct(p1.openingPct)} / ${pct(p2.openingPct)}`), WARN('−2 pts')],
      [td('dropped · technical errors'), td(`${po.dropped} · ${po.techErrors}`), td(`${p1.dropped} / ${p2.dropped} · ${p1.techErrors} / ${p2.techErrors}`), WARN('about ×2')],
      [td('steady p99, 10–180 s (max)'), td(`${Math.max(po.lat.reserve.steadyP99, po.lat.spaces.steadyP99, po.lat.deposit.steadyP99)} ms`), td(`${Math.max(p1.lat.deposit.steadyP99, p2.lat.deposit.steadyP99, p2.lat.reserve.steadyP99)} ms`), SAME('≈')],
      [td('Correctness', { bold: true }), td('audit · 80 bookings · demo data'), td('consistent'), td('consistent, all 4 runs'), SAME()],
    ];
    slide.addTable(rows, { ...tableOpts(X0, 1.55, 7.75, [1.1, 2.55, 1.7, 1.6, 0.8]), rowH: 0.38, fontSize: 12 });
    caption(slide, 'Sustained 1,500 req/s × 180 s · race of 1,000 users · spike 1,500 req/s from second 0 (run twice after the change).', 5.15, { w: 7.75 });

    // right: CPU per minute in the same sustained test
    const labels = MIN_LABELS(1, 4);
    slide.addChart(pres.charts.LINE, [
      { name: 'Before · 2 vCPU', labels, values: aroundOpening(OLD.tsSustained, 'sql_cpu') },
      { name: 'After · 1 vCPU', labels, values: aroundOpening(NEW.tsSustained, 'sql_cpu') },
    ], {
      ...chartBase(), x: 8.55, y: 1.5, w: XR - 8.55, h: 2.75, title: 'Cloud SQL CPU per minute, sustained test (%)',
      chartColors: [BEFORE, AFTER], lineSize: 2.5, lineDataSymbol: 'circle', lineDataSymbolSize: 6, valAxisMinVal: 0, valAxisMaxVal: 100, valAxisMajorUnit: 25,
      showLegend: true, legendPos: 'b', catAxisLabelFontSize: 10,
    });
    const peakCpuAfter = Math.max(...NEW.runs.map((r) => r.sqlCpuMax));
    const memPct = Math.round((NEW.memPeakTests / NEW.quotaMiB) * 100);
    [[pct(peakCpuAfter, 0), 'peak CPU after'], [`${memPct}%`, `peak memory after`]].forEach(([big, label], i) => {
      const w = (XR - 8.55 - 0.2) / 2, x = 8.55 + i * (w + 0.2);
      card(slide, x, 4.38, w, 0.92, { fill: CREAM });
      text(slide, big, { x: x + 0.15, y: 4.43, w: w - 0.3, h: 0.45, fontSize: 24, bold: true, color: TEAL, fontFace: '+mj-lt' });
      text(slide, label, { x: x + 0.15, y: 4.9, w: w - 0.3, h: 0.35, fontSize: 12, color: SLATE });
    });

    // bottom: savings and what we accepted
    card(slide, X0, 5.62, 4.6, 1.15, { fill: NAVY });
    text(slide, `${usd(CO.saveSql)} / month`, { x: X0 + 0.25, y: 5.68, w: 4.2, h: 0.6, fontSize: 30, bold: true, color: WHITE, fontFace: '+mj-lt' });
    text(slide, `${usd(CO.saveSqlYear)} / year · ${CO.saveSqlPct}% of Cloud SQL (${usd(CO.sqlOld)} → ${usd(CO.sqlNew)})`, { x: X0 + 0.25, y: 6.3, w: 4.2, h: 0.4, fontSize: 13, color: SEA });
    chip(slide, X0 + 3.62, 5.76, 0.85, 0.3, 'ESTIMATE', SEA, NAVY, 9);
    card(slide, X0 + 4.8, 5.62, CW - 4.8, 1.15, { fill: PALE_AMBER });
    text(slide, 'Accepted, reported, re-checked later', { x: X0 + 5.0, y: 5.68, w: CW - 5.2, h: 0.32, fontSize: 14, bold: true });
    text(slide, bulletRuns([
      'Race +42% and about twice the spike-opening drops (provisional)',
      `Swap-out ${EV.docOnly.swapPagesOut.value} pages, 0 bytes in use · one 76% memory sample, unexplained`,
    ]), { x: X0 + 5.0, y: 6.02, w: CW - 5.2, h: 0.7, fontSize: 13, paraSpaceAfter: 2 });
  }

  // ===== 4. Cloud Run 1.5 GiB =====
  {
    const slide = newSlide('CONTENT', 'Main', '2 · CLOUD RUN  ·  OPTIONAL FURTHER REDUCTION', 'Cloud Run 1.5 GiB: feasible, with trade-offs', 'run15');
    const cats = ['Race', 'Sustained', 'Spike 1', 'Spike 2'];
    const keys = ['race', 'sustained', 'spike1', 'spike2'];
    slide.addChart([
      { type: pres.charts.BAR, data: [
        { name: '2 GiB', labels: cats, values: keys.map((k) => Math.round(CRM['2GiB'][k].pct)) },
        { name: '1.5 GiB', labels: cats, values: keys.map((k) => Math.round(CRM['1.5GiB'][k].pct)) },
      ], options: { barGrouping: 'clustered', chartColors: [BEFORE, AFTER], barGapWidthPct: 70, showValue: true, dataLabelPosition: 'outEnd', dataLabelFormatCode: '0"%"' } },
      { type: pres.charts.LINE, data: [{ name: 'Our limit (85%)', labels: cats, values: cats.map(() => 85) }], options: { chartColors: [LIMIT], lineSize: 2, lineDash: 'dash', lineDataSymbol: 'none', showValue: false } },
    ], {
      ...chartBase(), x: X0, y: 1.5, w: 5.4, h: 2.8, title: 'Container memory peak (% of the limit)',
      valAxisMinVal: 0, valAxisMaxVal: 100, valAxisMajorUnit: 25, valAxisLabelFormatCode: '0"%"', showLegend: true, legendPos: 'b',
    });
    text(slide, [
      { text: 'Why test it: ', options: { bold: true } },
      { text: `2 GiB peaked at ≤ ${EV.cloudRunMem2GiBCurrentMax}% under load. Java heap limit (75% of memory): 1,536 MiB at 2 GiB → 1,152 MiB at 1.5 GiB.` },
    ], { x: X0, y: 4.4, w: 5.4, h: 0.7, fontSize: 13, color: SLATE });

    const s2 = K.susNew, s15 = K.susMem15, r2 = K.raceNew, r15 = K.raceMem15, a2 = K.spikeNew1, b2 = K.spikeNew2, a15 = K.spikeMem15a, b15 = K.spikeMem15b;
    const maxOf = (o) => Math.max(...Object.values(o));
    const rows = [
      [th('Test'), th('2 GiB (live)'), th('1.5 GiB'), th('Original\nreq.', { align: 'center' }), th('Our\nthresholds', { align: 'center' })],
      [td('Race, 1,000 users', { bold: true }), td(`${r2.completionS.toFixed(2)} s · ${r2.techErrors} errors`), td(`${r15.completionS.toFixed(2)} s · ${r15.techErrors} errors`, { bold: true, color: TEAL }), OK('Met'), OK('PASS')],
      [td('Sustained 1,500/s', { bold: true }),
        td(`dropped ${s2.dropped} · ${s2.techErrors} errors\nsteady p99 ≤ ${maxOf(s2.steadyP99)} ms\nopening p99 ≤ ${fmt(maxOf(s2.openP99) / 1000, 1)} s`),
        td(`dropped ${s15.dropped} · ${s15.techErrors} × 503\nsteady p99 ≤ ${maxOf(s15.steadyP99)} ms\nopening p99 ≤ ${fmt(maxOf(s15.openP99) / 1000, 1)} s`),
        OK('Met'), BAD('FAIL')],
      [td('Spike ×2', { bold: true }),
        td(`opening ${a2.openingPct.toFixed(1)} / ${b2.openingPct.toFixed(1)}%\ndropped ${a2.dropped} / ${b2.dropped}\nsteady p99 ≤ ${Math.max(a2.lat.deposit.steadyP99, b2.lat.deposit.steadyP99)} ms`),
        td(`opening ${a15.openingPct.toFixed(1)} / ${b15.openingPct.toFixed(1)}%\ndropped ${a15.dropped} / ${fmt(b15.dropped)}\nsteady p99 ${a15.lat.deposit.steadyP99} / ${b15.lat.deposit.steadyP99} ms`),
        OK('Met'), BAD('FAIL ×2')],
      [td('Correctness', { bold: true }), td('consistent'), td('consistent, all 4 runs'), OK('Met'), OK('PASS')],
    ];
    slide.addTable(rows, { ...tableOpts(6.25, 1.5, XR - 6.25, [1.05, 1.85, 1.85, 0.78, XR - 6.25 - 5.53]), rowH: [0.42, 0.36, 0.78, 0.78, 0.36], fontSize: 12, margin: [2, 4, 2, 4] });
    caption(slide, 'Original requirements set no latency or throughput target. Our thresholds were fixed before the runs (e.g. spike steady p99 ≤ 100 ms, opening ≥ 90%).', 4.78, { x: 6.25, w: XR - 6.25, h: 0.4 });

    // bottom tiles
    const y = 5.3, h = 1.45;
    card(slide, X0, y, 3.55, h, { fill: CREAM });
    text(slide, `+${usd(CO.saveRun)} / month`, { x: X0 + 0.2, y: y + 0.12, w: 3.2, h: 0.55, fontSize: 26, bold: true, color: TEAL, fontFace: '+mj-lt' });
    text(slide, `estimated possible saving: Cloud Run idle ${usd(CO.run2GiB)} → ${usd(CO.run15GiB)} (−12.5%)`, { x: X0 + 0.2, y: y + 0.72, w: 3.2, h: 0.65, fontSize: 13, color: SLATE });
    card(slide, X0 + 3.75, y, 3.9, h, { fill: PALE_AMBER });
    text(slide, '3 of 3  vs  0 of 3', { x: X0 + 3.95, y: y + 0.12, w: 3.5, h: 0.55, fontSize: 26, bold: true, color: NAVY, fontFace: '+mj-lt' });
    text(slide, 'load runs where Cloud Run stopped routing to a healthy instance (1.5 GiB vs 2 GiB). Cause not logged.', { x: X0 + 3.95, y: y + 0.72, w: 3.55, h: 0.65, fontSize: 13, color: SLATE });
    card(slide, X0 + 7.85, y, CW - 7.85, h, { fill: NAVY });
    text(slide, 'Feasible with performance trade-offs — not currently adopted', { x: X0 + 8.05, y: y + 0.12, w: CW - 8.25, h: 0.62, fontSize: 16, bold: true, color: WHITE });
    text(slide, 'Adopt it if cost becomes the priority and these trade-offs are acceptable. For now, 2 GiB gives more consistent performance.', { x: X0 + 8.05, y: y + 0.74, w: CW - 8.25, h: 0.65, fontSize: 13, color: SEA });
  }

  // ===== 5. Recommendation =====
  {
    const slide = newSlide('CONTENT', 'Main', '3 · RECOMMENDATION', 'Keep the savings we can prove', 'rec');
    const cats = ['Original', 'Current (adopted)', 'Optional: 1.5 GiB'];
    slide.addChart(pres.charts.BAR, [
      { name: 'Cloud SQL', labels: cats, values: [CO.sqlOld, CO.sqlNew, CO.sqlNew] },
      { name: 'Cloud Run (3 idle min instances)', labels: cats, values: [CO.run2GiB, CO.run2GiB, CO.run15GiB] },
      { name: 'Redis', labels: cats, values: [CO.redis, CO.redis, CO.redis] },
    ], {
      ...chartBase(), x: X0, y: 1.5, w: 5.75, h: 3.85, barDir: 'col', barGrouping: 'stacked', title: 'Estimated monthly standing cost by configuration ($)',
      chartColors: [HEX.accent1, HEX.accent5, HEX.accent6], showValue: true, dataLabelPosition: 'ctr', dataLabelFormatCode: '$#,##0', dataLabelColor: 'FFFFFF',
      valAxisMinVal: 0, valAxisMaxVal: 320, valAxisMajorUnit: 80, valAxisLabelFormatCode: '$#,##0', showLegend: true, legendPos: 'b', barGapWidthPct: 55, catAxisLabelFontSize: 12,
    });
    await iconCircle(slide, X0 + 0.05, 5.46, 0.45, 'FaCheck', TEAL);
    text(slide, [
      { text: 'Estimates at public list prices, not billing charges. ', options: { bold: true } },
      { text: `Cross-checked with the official Google Cloud Pricing Calculator: only $${Math.abs(PC.diff.A).toFixed(2)} lower, from our estimated backup storage → ` },
      jump(APX.aPricing.label, 'aPricing', { bold: true }),
    ], { x: X0 + 0.6, y: 5.4, w: 5.15, h: 0.6, fontSize: 12, color: SLATE, valign: 'middle' });

    const cards = [
      ['Original', usd(CO.original), 'Cloud SQL 2 vCPU / 7.5 GB · Cloud Run 2 GiB × 3 · Redis 1 GB', ['starting point', GRAY], CREAM],
      ['Current — adopted', usd(CO.current), 'Cloud SQL 1 vCPU / 3.75 GB · everything else unchanged', [`−${usd(CO.saveSql)}/mo confirmed`, TEAL], PALE_TEAL],
      ['Optional — Cloud Run 1.5 GiB', usd(CO.optional), 'only if cost is the priority and the trade-offs are acceptable', [`−${usd(CO.saveRun)} more · −${usd(CO.saveTotal)} total`, AMBER], PALE_AMBER],
    ];
    const x = 6.65, w = XR - x, h = 1.12;
    cards.forEach(([label, total, desc, delta, fill], i) => {
      const y = 1.55 + i * (h + 0.15);
      card(slide, x, y, w, h, { fill });
      text(slide, label, { x: x + 0.2, y: y + 0.1, w: 3.4, h: 0.32, fontSize: 15, bold: true });
      text(slide, `${total} / month`, { x: x + w - 2.45, y: y + 0.06, w: 2.25, h: 0.42, fontSize: 20, bold: true, color: NAVY, align: 'right', fontFace: '+mj-lt' });
      text(slide, desc, { x: x + 0.2, y: y + 0.46, w: w - 3.05, h: 0.6, fontSize: 12, color: SLATE });
      if (delta) chip(slide, x + w - 2.65, y + 0.6, 2.47, 0.38, delta[0], delta[1], delta[1] === AMBER ? NAVY : WHITE, 12);
    });
    await iconCircle(slide, x, 5.48, 0.45, 'FaBolt', GRAY);
    text(slide, `Redis unchanged: Basic 1 GB is already the smallest tier (≤ ${EV.docOnly.redisMemPct.value}% used).`, { x: x + 0.6, y: 5.43, w: w - 0.6, h: 0.55, fontSize: 13, color: SLATE, valign: 'middle' });

    card(slide, X0, 6.08, CW, 0.7, { fill: NAVY });
    text(slide, [
      { text: 'Measure → validate with the same tests and audits → report every regression. ', options: { bold: true, color: WHITE } },
      { text: 'Not the cheapest price: the cheapest configuration we can prove.', options: { color: SEA } },
    ], { x: X0 + 0.3, y: 6.08, w: CW - 0.6, h: 0.7, fontSize: 16, valign: 'middle' });
  }

  // ===== Appendix index =====
  {
    const slide = newSlide('APPENDIX', 'Appendix', 'APPENDIX  ·  FOR QUESTIONS', 'Appendix: the evidence behind each number', 'aidx');
    const groups = ['Cloud SQL', 'Cloud Run', 'Costs and status'];
    const colW = (CW - 0.6) / 3;
    groups.forEach((g, gi) => {
      const x = X0 + gi * (colW + 0.3);
      card(slide, x, 1.6, colW, 4.9, { fill: CREAM });
      text(slide, g, { x: x + 0.25, y: 1.78, w: colW - 0.5, h: 0.4, fontSize: 18, bold: true, color: gi === 1 ? STEEL : TEAL });
      const items = APPENDIX.filter((a) => a[2] === g);
      text(slide, items.flatMap(([id, , , short], k) => [
        jump(`${APX[id].label}  ${short}`, id, { bold: false, breakLine: true }),
        { text: `slide ${NUM[id]}`, options: { fontSize: 11, color: GRAY, breakLine: k < items.length - 1 } },
      ]), { x: x + 0.25, y: 2.3, w: colW - 0.5, h: 4.0, fontSize: 14, paraSpaceAfter: 6, color: NAVY });
    });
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
      'Original requirements met in all 4 runs: audit consistent, exactly 80 reservations, demo data unchanged, 0 OOM, memory ≤ 85% in every minute.',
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
  console.log(`wrote ${OUT} (${slideCount} slides, ${n} notes pages)`);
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
