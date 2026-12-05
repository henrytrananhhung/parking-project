// Builds docs/presentation/checkpoint-1/parking-presentation.pptx (editable, 16:9) with pptxgenjs.
// Run through build.sh, which sets NODE_PATH to the isolated packages in %USERPROFILE%\.claude-skill-deps.
// Numbers come from evidence.json; speaker notes from notes.js. Also writes speaking-script.md.
//
// Structure: 13 main slides (MAIN: 10 content slides + 3 live demo slides), one appendix index, then the appendix
// groups A–F (APPENDIX). Every slide number
// comes from DECK_ORDER; slide text and notes refer to slides with tokens, resolved by R():
//   {#id} -> the slide number, e.g. "12"      {@id} -> the appendix label and number, e.g. "A2 (slide 13)"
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

// DECK_OUT: write a QA copy elsewhere (e.g. while the deck is open in PowerPoint).
const OUT = process.env.DECK_OUT ? path.resolve(process.env.DECK_OUT) : path.resolve(HERE, '..', 'parking-presentation.pptx');
const SCRIPT_MD = path.resolve(HERE, '..', 'speaking-script.md');

// ---------- deck order ----------
const MAIN = ['s01', 'agenda', 'req', 'arch', 'd1', 'chal', 'corr', 'conc', 'd2', 'verify', 'ops', 'd3', 'own'];
// Appendix groups: [id, slide title, short label for the index]
const APPENDIX = [
  { key: 'A', name: 'Architecture and technology', items: [
    ['tech', 'Technology decisions in detail', 'Technology decisions'],
    ['s05', 'GCP architecture in detail', 'GCP architecture'],
    ['b01', 'One reservation request, step by step', 'Reservation flow, step by step'],
    ['b05', 'Tables and the constraints that matter', 'Database schema and constraints'],
  ] },
  { key: 'B', name: 'Correctness and data consistency', items: [
    ['s08', 'Two clicks, one space', 'Double booking: two clicks'],
    ['s09', 'PostgreSQL decides who wins', 'The booking transaction'],
    ['b04', 'Safe retries and double clicks', 'Idempotency: safe retries'],
    ['b02', 'First come, first served: what is guaranteed', 'FCFS guarantees and limits'],
    ['b03', 'When things go wrong', 'Failure handling'],
  ] },
  { key: 'C', name: 'Concurrency and performance', items: [
    ['s10', 'Redis keeps it fair and calm', 'Redis coordination pipeline'],
    ['lock', 'The fair lock per space', 'Redisson fair lock'],
    ['permit', 'The permit lifecycle', 'Semaphore and permit lifecycle'],
    ['b14', 'Three places an answer can come from', 'Caching and cache consistency'],
    ['b09', 'What I tuned, and why', 'What I tuned, and why'],
  ] },
  { key: 'D', name: 'Verification and performance', items: [
    ['b06', `${EV.tests.unit + EV.tests.integration} automated tests, 0 failures`, 'Automated tests'],
    ['b07', 'How the GCP load tests work', 'Benchmark method'],
    ['s13', '1,500 TPS: throughput and latency', 'Throughput and latency'],
    ['b13', 'The benchmark, minute by minute', 'Benchmark minute by minute'],
    ['race', 'The 1,000-user race on GCP: passed', 'The 1,000-user race on GCP'],
  ] },
  { key: 'E', name: 'Operations, security and cost', items: [
    ['config', 'Configuration: code, deploy, benchmark', 'Configuration by source'],
    ['s06', 'Security and one-command deployment', 'Security and deployment'],
    ['s11', 'What limits scale, and what it costs', 'Scale limits and cost'],
    ['b10', 'Cost at list prices (asia-southeast1)', 'Cost at list prices'],
  ] },
  { key: 'F', name: 'Requirements and ownership', items: [
    ['reqs', 'Requirement verification', 'Requirement verification'],
    ['b11', 'Decisions waiting for mentor confirmation', 'Pending mentor decisions'],
    ['s07', 'Correctness first, then scale', 'Development journey'],
    ['s16', 'AI wrote drafts; I made the decisions', 'AI-assisted development'],
    ['s17', 'Lessons, limits and next steps', 'Lessons, limits, next steps'],
  ] },
];
const DECK_ORDER = [...MAIN, 'aidx', ...APPENDIX.flatMap((g) => g.items.map(([id]) => id))];
const NUM = Object.fromEntries(DECK_ORDER.map((id, i) => [id, i + 1]));
const APX = {};
for (const g of APPENDIX) g.items.forEach(([id, title, short], i) => { APX[id] = { label: `${g.key}${i + 1}`, group: g, title, short }; });

// Resolves {#id} and {@id} slide references (see the header comment).
function R(s) {
  return s.replace(/\{([#@])([a-z0-9]+)\}/g, (m, kind, id) => {
    const n = NUM[id];
    if (!n) throw new Error(`Unknown slide reference ${m}`);
    if (kind === '#') return String(n);
    return APX[id] ? `${APX[id].label} (slide ${n})` : `slide ${n}`;
  });
}

// Theme: "Ocean Depths" from the theme-factory skill (navy, teal, seafoam, cream), with Office-safe fonts
// (Arial headings, Calibri body) instead of DejaVu Sans, plus coral/amber accents for failed/at-risk results.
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

const pres = new PptxGenJS();
pres.layout = 'LAYOUT_WIDE'; // 13.333 x 7.5 in
pres.theme = { headFontFace: THEME.headFontFace, bodyFontFace: THEME.bodyFontFace };
pres.title = 'Parking Space Reservation System';
pres.subject = 'Probation project review';
pres.author = 'Henry Tran';

const C = pres.SchemeColor;
const NAVY = C.text1, SLATE = C.text2, WHITE = C.background1, CREAM = C.background2;
const TEAL = C.accent1, SEA = C.accent2, CORAL = C.accent3, AMBER = C.accent4, STEEL = C.accent5, GRAY = C.accent6;
const S = pres.shapes;

const W = 13.333;
const X0 = 0.6;            // left margin
const CW = W - 2 * X0;     // content width 12.133
const XR = X0 + CW;        // right edge

// ---------- layouts ----------
pres.defineSlideMaster({
  title: 'TITLE_DARK',
  background: { color: NAVY },
  objects: [
    { placeholder: { options: { name: 'title', type: 'title', x: 0.7, y: 1.7, w: 7.4, h: 2.2, fontSize: 44, bold: true, color: WHITE, valign: 'bottom', align: 'left', margin: 0 }, text: '' } },
    { placeholder: { options: { name: 'body', type: 'body', x: 0.7, y: 4.1, w: 7.4, h: 1.1, fontSize: 20, color: SEA, valign: 'top', margin: 0 }, text: '' } },
  ],
});
pres.defineSlideMaster({
  title: 'DEMO_DARK',
  background: { color: NAVY },
  objects: [
    { placeholder: { options: { name: 'kicker', type: 'body', x: X0, y: 0.55, w: CW, h: 0.4, fontSize: 14, bold: true, color: SEA, margin: 0, valign: 'top' }, text: '' } },
    { placeholder: { options: { name: 'title', type: 'title', x: X0, y: 0.95, w: CW, h: 1.25, fontSize: 36, bold: true, color: WHITE, margin: 0, valign: 'top', align: 'left' }, text: '' } },
  ],
  slideNumber: { x: 12.13, y: 6.95, w: 0.6, h: 0.3, fontSize: 10, color: SEA, align: 'right' },
});
function contentLayout(name, footer, kickerColor) {
  pres.defineSlideMaster({
    title: name,
    background: { color: WHITE },
    objects: [
      { placeholder: { options: { name: 'kicker', type: 'body', x: X0, y: 0.32, w: CW, h: 0.3, fontSize: 12, bold: true, color: kickerColor, margin: 0, valign: 'top' }, text: '' } },
      { placeholder: { options: { name: 'title', type: 'title', x: X0, y: 0.62, w: CW, h: 0.8, fontSize: 34, bold: true, color: NAVY, margin: 0, valign: 'top', align: 'left' }, text: '' } },
      { text: { text: footer, options: { x: X0, y: 6.95, w: 8, h: 0.3, fontSize: 10, color: GRAY, margin: 0, valign: 'middle' } } },
    ],
    slideNumber: { x: 12.13, y: 6.95, w: 0.6, h: 0.3, fontSize: 10, color: GRAY, align: 'right' },
  });
}
contentLayout('CONTENT', 'Parking Space Reservation System · probation review', TEAL);
contentLayout('APPENDIX', 'Appendix · for questions', STEEL);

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
    fill: o.fill === null ? undefined : { color: o.fill ?? CREAM, ...(o.transparency ? { transparency: o.transparency } : {}) },
    line: o.line ? { color: o.line, width: o.lineWidth ?? 1.25, ...(o.dash ? { dashType: o.dash } : {}) } : noLine(),
    shadow: o.shadow ? shadow() : undefined,
    objectName: o.name,
  });
}
async function iconCircle(slide, x, y, d, iconName, fill = TEAL, iconHex = HEX.lt1) {
  slide.addShape(S.OVAL, { x, y, w: d, h: d, fill: { color: fill }, line: noLine(), objectName: `icon-${iconName}` });
  const p = d * 0.24;
  slide.addImage({ data: await icon(iconName, iconHex), x: x + p, y: y + p, w: d - 2 * p, h: d - 2 * p, altText: iconName.replace(/^Fa/, '') });
}
function badge(slide, x, y, d, label, fill = TEAL, color = WHITE, fontSize = 14) {
  slide.addText(String(label), { shape: S.OVAL, x, y, w: d, h: d, fill: { color: fill }, line: noLine(), color, bold: true, fontSize, align: 'center', valign: 'middle', margin: 0 });
}
function arrow(slide, x, y, w, h, o = {}) {
  slide.addShape(S.LINE, { x, y, w, h, line: { color: o.color ?? GRAY, width: o.width ?? 2, endArrowType: 'triangle', ...(o.dash ? { dashType: o.dash } : {}) } });
}
function chip(slide, x, y, w, h, label, fill, color = WHITE, fontSize = 13, align = 'left') {
  slide.addText(label, { shape: S.ROUNDED_RECTANGLE, rectRadius: 0.08, x, y, w, h, fill: { color: fill }, line: noLine(), color, bold: true, fontSize, align, valign: 'middle', margin: 8 });
}
// A text run that jumps to another slide when clicked (also in the slide show).
const jump = (label, id, o = {}) => ({ text: label, options: { hyperlink: { slide: NUM[id], tooltip: `Go to slide ${NUM[id]}` }, ...o } });
const bulletRuns = (items, o = {}) => items.map((t, k) => ({ text: t, options: { bullet: true, breakLine: k < items.length - 1, ...o } }));

let slideCount = 0;
let currentSection = null;
const scriptEntries = [];
function newSlide(layout, section, kicker, title, noteId) {
  const expected = DECK_ORDER[slideCount];
  slideCount += 1;
  if (noteId !== expected) throw new Error(`Slide ${slideCount}: expected ${expected} (DECK_ORDER), built ${noteId}`);
  if (section !== currentSection) { pres.addSection({ title: section }); currentSection = section; }
  const slide = pres.addSlide({ masterName: layout, sectionTitle: section });
  if (kicker) slide.addText(kicker, { placeholder: 'kicker' });
  if (title) slide.addText(title, { placeholder: 'title' });
  const n = NOTES[noteId];
  if (!n) throw new Error(`No notes for ${noteId}`);
  slide.addNotes(notesText(noteId, n));
  scriptEntries.push({ noteId, kicker, title: title || '', ...n });
  return slide;
}
// Appendix slide: kicker, section and title from APPENDIX; a link back to the index next to the slide number.
function appendixSlide(id) {
  const a = APX[id];
  const slide = newSlide('APPENDIX', `${a.group.key} · ${a.group.name}`, `APPENDIX ${a.label}  ·  ${a.group.name.toUpperCase()}`, a.title, id);
  slide.addText([jump('◂ Appendix index', 'aidx')], { x: 9.4, y: 6.95, w: 2.6, h: 0.3, fontSize: 11, bold: true, color: STEEL, align: 'right', valign: 'middle', margin: 0 });
  return slide;
}

// Live demo slide: four step cards and a caption, on the dark master. The demo itself is in the slide's notes.
async function demoSlide(noteId, kicker, title, steps, caption) {
  const slide = newSlide('DEMO_DARK', `Demo ${noteId.slice(1)}`, kicker, title, noteId);
  const w = 2.85, gap = (CW - 4 * w) / 3, y = 2.45, h = 2.85;
  steps.forEach(([head, body], i) => {
    const x = X0 + i * (w + gap);
    card(slide, x, y, w, h, { fill: SLATE });
    badge(slide, x + 0.25, y + 0.25, 0.55, i + 1, TEAL, WHITE, 18);
    text(slide, head, { x: x + 0.25, y: y + 0.92, w: w - 0.5, h: 0.66, fontSize: 18, bold: true, color: WHITE, valign: 'bottom' });
    text(slide, body, { x: x + 0.25, y: y + 1.68, w: w - 0.5, h: 1.1, fontSize: 16, color: SEA });
  });
  await iconCircle(slide, X0, 5.75, 0.5, 'FaLifeRing', SLATE, HEX.accent2);
  text(slide, caption, { x: X0 + 0.7, y: 5.55, w: CW - 0.7, h: 0.9, fontSize: 16, color: WHITE, valign: 'middle' });
  return slide;
}

// ---------- speaker notes ----------
// Rendered as plain text, one line per paragraph (splitNotesParagraphs() turns the lines into real <a:p> paragraphs
// after the file is written). Spoken parts are marked "· say"; operational parts are in [brackets] and never spoken.
const PRIORITY = new Set(['chal', 'corr', 'conc', 'verify']); // slides 5-8: keep complete even when running behind
const SPOKEN_WPM = 130;
const SWITCH_SECONDS = 10; // per switch between PowerPoint and a demo (two per demo)
const isAppendix = (id) => id === 'aidx' || Boolean(APX[id]);
const isDemo = (id) => /^d\d$/.test(id);
const bullet = (t) => `• ${t}`;

const slideSpoken = (n) => [n.open, ...(n.points || []), ...(n.why || []), n.next].filter(Boolean).join(' ');
const demoSpoken = (d) => [d.open, ...(d.steps || []).map((s) => s.say || ''), ...(d.waiting || []), d.next].filter(Boolean).join(' ');
const spoken = (id, n) => (isDemo(id) ? demoSpoken(n) : slideSpoken(n));
const wordCount = (t) => t.split(/\s+/).filter(Boolean).length;
const mmss = (sec) => `${Math.floor(sec / 60)}:${String(Math.round(sec % 60)).padStart(2, '0')}`;
const toSeconds = (t) => { const m = /^(\d+):(\d+)$/.exec(t || ''); return m ? +m[1] * 60 + +m[2] : 0; };

function notesText(id, n) {
  const out = [];
  const section = (head, lines) => { if (lines && lines.length) out.push('', head, ...lines); };
  const qaLines = (pairs) => pairs.flatMap(([q, a], i) => [...(i ? [''] : []), `Q: ${q}`, `A: ${a}`]);

  if (isAppendix(id)) {
    out.push(id === 'aidx' ? 'APPENDIX INDEX — for questions only, not part of the main talk' : `APPENDIX ${APX[id].label} — for questions only, not part of the main talk`);
    section('USE WHEN ASKED', [n.use]);
    section('ANSWER · say', (n.points || []).map(bullet));
    if (n.qa) section('FOLLOW-UPS — IF ASKED', qaLines(n.qa));
    section('[BACK — not spoken]', [id === 'aidx'
      ? 'Click an entry to open it. Type {#own} and press Enter to return to the conclusion.'
      : 'Click "◂ Appendix index" (bottom right), or type {#aidx} and press Enter. Type {#own} and press Enter for the conclusion.']);
    return R(out.join('\n'));
  }

  const tag = PRIORITY.has(id) ? ' · PRIORITY: keep complete' : n.shorten ? ' · CAN BE SHORTENED' : '';
  const ifAsked = () => {
    if (!n.qa) return;
    out.push('', '────────────────────────────────────────');
    section('IF ASKED — NOT PART OF THE MAIN TALK', qaLines(n.qa));
  };
  if (isDemo(id)) {
    out.push(`TARGET TIME  ${n.time} for this live demo, including the actions (guidance, not a strict limit)${tag}`);
    if (n.shorten) out.push(`[If running behind] ${n.shorten}`);
    section('[PREPARE BEFORE THE TALK — not spoken]', n.prep.map(bullet));
    section('OPENING · say', [n.open]);
    section('[SWITCH — not spoken]', ['Say the opening on this slide, then Alt+Tab to the demo. The slideshow stays on this slide.']);
    const lines = [];
    n.steps.forEach((st, i) => {
      if (i) lines.push('');
      lines.push(`${i + 1}. [DO] ${st.do}`);
      if (st.see) lines.push(`    → [SEE] ${st.see}`);
      if (st.say) lines.push(`    → SAY: ${st.say}`);
    });
    section('DEMO SEQUENCE', lines);
    if (n.commands) section('[COMMANDS — copy exactly, not spoken]', n.commands.flatMap(([label, cmd], i) => [...(i ? [''] : []), `${label}:`, cmd]));
    if (n.waiting) section('WHILE IT RUNS · say', n.waiting.map(bullet));
    if (n.expect) section('[EXPECTED RESULT]', [n.expect]);
    section('[FALLBACK — not spoken]', n.fallback.map(bullet));
    section('[BACK TO POWERPOINT]', [n.back]);
    section('TRANSITION · say', [n.next]);
    ifAsked();
    return R(out.join('\n'));
  }
  out.push(`TARGET TIME  ${n.time} (guidance, not a strict limit)${tag}`);
  if (n.shorten) out.push(`[If running behind] ${n.shorten}`);
  section('OPENING · say', [n.open]);
  section('KEY POINTS · say', (n.points || []).map(bullet));
  section('RATIONALE AND TRADE-OFFS · say', (n.why || []).map(bullet));
  section('TRANSITION · say', [n.next]);
  if (n.tip) section('[PRESENTER TIP — not spoken]', [n.tip]);
  ifAsked();
  return R(out.join('\n'));
}

// pptxgenjs writes each notes text as ONE <a:p> with raw line breaks inside <a:t>. Split it into one <a:p> per line
// (empty lines become empty paragraphs), keeping the run and end-paragraph properties, the body placeholder and the
// slide-image and slide-number placeholders exactly as they were.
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
    // A replacer function: the notes contain "$" (e.g. "$10.00"), which a replacement string would treat as "$1".
    zip.file(name, xml.replace(body, () => `${head}${paras}${tail}`));
  }
  // Folder entries ("ppt/slides/") are not parts; JSZip re-creates them on load. Remove them, as apply_theme.js does.
  for (const f of Object.keys(zip.files)) if (zip.files[f].dir) delete zip.files[f];
  fs.writeFileSync(file, await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }));
  return names.length;
}

// Table helpers
const th = (t, o = {}) => ({ text: t, options: { bold: true, color: WHITE, fill: { color: NAVY }, fontSize: 13, valign: 'middle', ...o } });
const td = (t, o = {}) => ({ text: t, options: { color: NAVY, fontSize: 13, valign: 'middle', ...o } });
const tableOpts = (x, y, w, colW, extra = {}) => ({ x, y, w, colW, border: { type: 'solid', pt: 0.75, color: GRID_HEX }, margin: [3, 6, 3, 6], fontSize: 13, color: NAVY, ...extra });

const chartBase = () => ({
  titleFontFace: '+mn-lt', titleFontSize: 13, titleColor: HEX.dk1, showTitle: true,
  catAxisLabelFontFace: '+mn-lt', valAxisLabelFontFace: '+mn-lt', dataLabelFontFace: '+mn-lt', legendFontFace: '+mn-lt',
  catAxisLabelColor: HEX.accent6, valAxisLabelColor: HEX.accent6, catAxisLabelFontSize: 11, valAxisLabelFontSize: 11,
  valGridLine: { color: GRID_HEX, size: 0.75 }, catGridLine: { style: 'none' },
  catAxisLineShow: false, valAxisLineShow: false, legendFontSize: 11, legendColor: HEX.dk1,
});

const fmt = (n) => n.toLocaleString('en-US');

// ---------- slides ----------
async function build() {
  const BM = EV.vm.benchmark;
  const RV = EV.raceVm;

  // ===== 1. Introduction =====
  {
    const slide = newSlide('TITLE_DARK', 'Introduction', null, null, 's01');
    slide.addText('Parking Space Reservation System', { placeholder: 'title' });
    slide.addText('Objective: a fair, correct 8 PM booking race for 1,000 drivers and 80 spaces on Google Cloud, verified at 1,500 TPS', { placeholder: 'body' });
    text(slide, 'Senior Software Engineer probation review  ·  Henry Tran  ·  December 2026', { x: 0.7, y: 5.55, w: 7.4, h: 0.4, fontSize: 16, color: WHITE });
    // 80-space board motif: 8 rows x 10 columns
    const cell = 0.36, g = 0.06, gx = XR - (10 * cell + 9 * g), gy = 1.95;
    let seed = 7;
    const rnd = () => { seed = (seed * 9301 + 49297) % 233280; return seed / 233280; };
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 10; c++) {
        const reserved = rnd() < 0.62;
        slide.addShape(S.ROUNDED_RECTANGLE, {
          x: gx + c * (cell + g), y: gy + r * (cell + g), w: cell, h: cell, rectRadius: 0.05,
          fill: reserved ? { color: TEAL } : { color: NAVY }, line: reserved ? noLine() : { color: SEA, width: 1 },
          objectName: `space-${r * 10 + c + 1}`,
        });
      }
    }
    text(slide, '80 spaces  ·  1,000 drivers  ·  20:00', { x: gx, y: gy + 8 * (cell + g) + 0.1, w: 10 * cell + 9 * g, h: 0.35, fontSize: 14, color: SEA, align: 'center' });
  }

  // ===== 2. Agenda =====
  {
    const slide = newSlide('CONTENT', 'Introduction', 'AGENDA', 'Agenda', 'agenda');
    const items = [
      ['Requirements and capabilities', `What did we need to build?  ·  slide ${NUM.req}`],
      ['Architecture and technology decisions', `Why these technologies?  ·  slide ${NUM.arch}  ·  Live demo 1: slide ${NUM.d1}`],
      ['Engineering challenges and solutions', `What was hard, and how I solved it  ·  slides ${NUM.chal}–${NUM.conc}  ·  Live demo 2: slide ${NUM.d2}`],
      ['Verification and performance', `How do we know it works?  ·  slide ${NUM.verify}`],
      ['Cloud operations and engineering ownership', `Running it, cost, my contributions  ·  slides ${NUM.ops} and ${NUM.own}  ·  Live demo 3: slide ${NUM.d3}`],
    ];
    items.forEach(([head, sub], i) => {
      const y = 1.68 + i * 0.94;
      badge(slide, X0, y + 0.08, 0.62, i + 1, TEAL, WHITE, 20);
      text(slide, head, { x: X0 + 0.9, y, w: 6.9, h: 0.44, fontSize: 22, bold: true, valign: 'middle' });
      text(slide, sub, { x: X0 + 0.9, y: y + 0.46, w: 6.9, h: 0.34, fontSize: 16, color: GRAY });
    });
    const cx = 8.55, cw = XR - cx;
    card(slide, cx, 1.7, cw, 4.75);
    text(slide, 'For every decision', { x: cx + 0.3, y: 1.88, w: cw - 0.6, h: 0.42, fontSize: 20, bold: true, color: TEAL });
    const thread = ['The problem', 'Why a simpler way fails', 'The decision', 'The trade-off', 'The proof'];
    thread.forEach((t, i) => {
      const y = 2.5 + i * 0.76;
      chip(slide, cx + 0.3, y, cw - 0.6, 0.5, t, i === 4 ? TEAL : WHITE, i === 4 ? WHITE : NAVY, 18);
      if (i < thread.length - 1) arrow(slide, cx + cw / 2, y + 0.52, 0, 0.22, { color: TEAL });
    });
    slide.addText([jump(`Appendix for questions: slide ${NUM.aidx}`, 'aidx')], { x: X0, y: 6.45, w: 7.0, h: 0.36, fontSize: 16, bold: true, color: STEEL, margin: 0, valign: 'middle' });
  }

  // ===== 3. Requirements and capabilities =====
  {
    const slide = newSlide('CONTENT', 'Requirements and architecture', '1 · REQUIREMENTS AND CAPABILITIES', 'What we had to build, and what I added', 'req');
    const head = (t, o = {}) => th(t, { fontSize: 16, ...o });
    const area = (t) => td(t, { fontSize: 18, bold: true, fill: { color: CREAM } });
    const brief = (t) => td(t, { fontSize: 18 });
    const added = (t) => td(t, { fontSize: 18, color: STEEL });
    const rows = [
      [head('Area'), head('Required by the brief'), head('Added by me (engineering)', { fill: { color: STEEL } })],
      [area('Users and money'), brief('Login with encrypted passwords · license plates · deposits by text input'), added('A retried deposit is credited once')],
      [area('Booking'), brief('Board of 80 spaces with plate suffix · book at 8 PM, $10 paid at once'), added('A retried booking is never charged twice')],
      [area('Fairness and integrity'), brief('First come, first served by the backend · one space per vehicle · no duplicates'), added('Balance never negative · audit after every test and load run')],
      [area('Scale'), brief('1,000 users at once · 1,500 TPS for 3 minutes · autoscaling'), added('Database load bounded at any instance count')],
      [area('Security'), brief('Cloud SQL with private IP and SSL only · KMS'), added('Secrets in Secret Manager · least-privilege account')],
      [area('Operations'), brief('Cloud Run, Cloud SQL, KMS · k6 stress test · AI-assisted'), added('One-command deploy with test gate · fails closed without Redis')],
    ];
    slide.addTable(rows, { ...tableOpts(X0, 1.55, CW, [2.45, 5.5, 4.183]), rowH: [0.42, 0.72, 0.72, 0.72, 0.72, 0.72, 0.72], margin: [4, 8, 4, 8] });
    const chips = [
      ['✓ 21 of 21 verified', TEAL, WHITE, 2.3],
      ['Your reading pending: A passwords · B window', AMBER, NAVY, 4.75],
      ['Known gap: Redis TLS', CREAM, CORAL, 2.4],
    ];
    let x = X0;
    for (const [label, fill, color, w] of chips) { chip(slide, x, 6.4, w, 0.42, label, fill, color, 15); x += w + 0.12; }
    slide.addText([jump('Full matrix: F1 ▸', 'reqs')], { x, y: 6.4, w: XR - x, h: 0.42, fontSize: 15, bold: true, color: STEEL, align: 'right', valign: 'middle', margin: 0 });
  }

  // ===== 4. Architecture and technology decisions (live demo 1 follows) =====
  {
    const slide = newSlide('CONTENT', 'Requirements and architecture', '2 · ARCHITECTURE AND TECHNOLOGY DECISIONS', 'One container, one source of truth', 'arch');
    // Users
    card(slide, X0, 1.7, 1.85, 1.3, { fill: WHITE, line: SEA, shadow: true });
    await iconCircle(slide, X0 + 0.15, 1.85, 0.5, 'FaUsers');
    text(slide, 'Users', { x: X0 + 0.75, y: 1.88, w: 1.05, h: 0.42, fontSize: 18, bold: true, valign: 'middle' });
    text(slide, 'browser, HTTPS', { x: X0 + 0.15, y: 2.45, w: 1.65, h: 0.38, fontSize: 16, color: SLATE });
    arrow(slide, X0 + 1.9, 2.35, 0.42, 0, { color: TEAL });
    // Cloud Run container
    const rx = 2.95, rw = 3.65;
    card(slide, rx, 1.6, rw, 2.6, { fill: WHITE, line: TEAL, lineWidth: 1.75 });
    text(slide, 'Cloud Run · one service', { x: rx + 0.2, y: 1.68, w: rw - 0.4, h: 0.42, fontSize: 18, bold: true, color: TEAL, valign: 'middle' });
    const inner = [['Angular UI', CREAM, null], ['Spring Boot API · Java 21', CREAM, null], ['Memory cache', WHITE, SEA]];
    inner.forEach(([t, fill, dashed], i) => {
      slide.addText(t, { shape: S.ROUNDED_RECTANGLE, rectRadius: 0.06, x: rx + 0.2, y: 2.17 + i * 0.64, w: rw - 0.4, h: 0.54, fill: { color: fill }, line: dashed ? { color: dashed, width: 1.25, dashType: 'dash' } : noLine(), fontSize: 16, bold: i < 2, color: NAVY, margin: 6, valign: 'middle' });
    });
    // Managed services
    card(slide, X0, 3.2, 1.85, 1.05, { fill: CREAM });
    text(slide, 'Secret Manager\nCloud KMS\nMonitoring', { x: X0 + 0.12, y: 3.25, w: 1.65, h: 0.95, fontSize: 16, color: SLATE, valign: 'middle' });
    slide.addShape(S.LINE, { x: X0 + 1.87, y: 3.72, w: rx - X0 - 1.89, h: 0, line: { color: GRAY, width: 1.25, dashType: 'dash' } });
    // Data stores, private
    arrow(slide, 3.3, 4.22, 0, 0.42, { color: TEAL });
    arrow(slide, 5.55, 4.22, 0, 0.42, { color: TEAL, dash: 'dash' });
    text(slide, 'private IPs', { x: 3.55, y: 4.26, w: 1.75, h: 0.34, fontSize: 16, color: GRAY, align: 'center' });
    card(slide, X0, 4.68, 2.95, 1.5, { fill: TEAL, shadow: true });
    await iconCircle(slide, X0 + 0.18, 4.85, 0.52, 'FaDatabase', SLATE);
    text(slide, 'PostgreSQL', { x: X0 + 0.82, y: 4.86, w: 2.05, h: 0.45, fontSize: 18, bold: true, color: WHITE, valign: 'middle' });
    text(slide, 'Cloud SQL · decides every booking', { x: X0 + 0.18, y: 5.45, w: 2.65, h: 0.65, fontSize: 16, color: WHITE });
    card(slide, 3.7, 4.68, rx + rw - 3.7, 1.5, { fill: WHITE, line: SEA, lineWidth: 1.75, dash: 'dash' });
    await iconCircle(slide, 3.88, 4.85, 0.52, 'FaStream');
    text(slide, 'Redis', { x: 4.52, y: 4.86, w: 2.0, h: 0.45, fontSize: 18, bold: true, valign: 'middle' });
    text(slide, 'Memorystore · only coordinates', { x: 3.88, y: 5.45, w: 2.65, h: 0.65, fontSize: 16, color: SLATE });
    slide.addText([jump('Full GCP diagram: A2 ▸', 's05'), { text: '     ' }, jump('All technology decisions: A1 ▸', 'tech')], { x: X0, y: 6.35, w: 6.0, h: 0.35, fontSize: 14, bold: true, color: STEEL, margin: 0, valign: 'middle' });
    // Four kinds of decisions
    const dx = 7.0, dw = XR - dx;
    text(slide, 'Four kinds of decisions', { x: dx, y: 1.6, w: dw, h: 0.45, fontSize: 20, bold: true });
    const kinds = [
      ['REQUIRED BY THE BRIEF', GRAY, WHITE, 'Cloud Run · Cloud SQL (private IP, SSL only) · Cloud KMS'],
      ['SELECTED BY ME', TEAL, WHITE, 'Java 21 + Spring Boot · PostgreSQL · Angular · Redis + Redisson'],
      ['MY ARCHITECTURE DECISIONS', STEEL, WHITE, 'One container · the database decides · Redis only coordinates and fails closed'],
      ['SET FROM MEASUREMENTS', AMBER, NAVY, 'Pool 10 and 10 permits · lock wait 10 s · 2-vCPU Cloud SQL'],
    ];
    kinds.forEach(([label, fill, color, body], i) => {
      const y = 2.12 + i * 1.18;
      chip(slide, dx, y, 3.5, 0.4, label, fill, color, 14);
      text(slide, body, { x: dx + 0.05, y: y + 0.46, w: dw - 0.05, h: 0.64, fontSize: 18 });
    });
  }

  // ===== 5. Live demo 1 =====
  await demoSlide('d1', 'LIVE DEMO 1  ·  ABOUT 2 MINUTES', 'Live Demo 1: Application Functionality', [
    ['Register and log in', 'A new account. The board shows all 80 spaces for tomorrow.'],
    ['Add a car, deposit $15', 'The plate is normalized; a retried deposit is credited once.'],
    ['Reserve a green space', '$10 is taken at once; the space shows the last 3 plate characters.'],
    ['Try to break the rules', 'A space just taken, the same car twice: rejected, no charge.'],
  ], 'Live on Cloud Run in demo mode: the booking window is open all day, every other rule is the same. Fallback: the same demo on the local app (demo-guide.md, Demo 1).');

  // ===== 6. Key engineering challenges =====
  {
    const slide = newSlide('CONTENT', 'Challenges and solutions', '3 · ENGINEERING CHALLENGES', 'Why 8 PM is hard in a distributed system', 'chal');
    const items = [
      ['FaUsers', '1,000 clicks at once', 'They land within 30 ms, spread over several instances.', 'conc'],
      ['FaBan', 'Double booking', 'Check, then insert: two requests both see "free" and both win.', 'corr'],
      ['FaListOl', 'First come, first served', 'No instance sees all requests, so there is no single queue.', 'conc'],
      ['FaWallet', 'Money and caches', 'Booking and charge succeed or fail together; caches must match the database.', 'corr'],
      ['FaBolt', 'Sudden burst', 'Quiet, then 1,500 requests per second; new instances need time to start.', 'conc'],
      ['FaDatabase', 'Database overload', 'Each new instance brings its own connection pool.', 'conc'],
    ];
    const w = 3.84, gap = (CW - 3 * w) / 2, h = 2.3;
    for (const [i, [ic, head, body, target]] of items.entries()) {
      const x = X0 + (i % 3) * (w + gap), y = 1.58 + Math.floor(i / 3) * (h + 0.1);
      card(slide, x, y, w, h, { fill: WHITE, line: SEA, shadow: true });
      await iconCircle(slide, x + 0.22, y + 0.22, 0.55, ic, target === 'corr' ? TEAL : STEEL);
      text(slide, head, { x: x + 0.92, y: y + 0.18, w: w - 1.1, h: 0.62, fontSize: 20, bold: true, valign: 'middle' });
      text(slide, body, { x: x + 0.22, y: y + 0.9, w: w - 0.44, h: 0.95, fontSize: 18, color: SLATE });
      const tag = i === 3 ? `→ solved on slides ${NUM.corr}–${NUM.conc}` : `→ solved on slide ${NUM[target]}`;
      slide.addText([jump(tag, target)], { x: x + 0.22, y: y + 1.92, w: w - 0.44, h: 0.3, fontSize: 16, bold: true, color: TEAL, margin: 0, valign: 'middle' });
    }
    card(slide, X0, 6.36, CW, 0.5, { fill: CREAM });
    text(slide, 'The rule I designed for: correctness must not depend on timing, instance count, retries or failures.', { x: X0 + 0.25, y: 6.36, w: CW - 0.5, h: 0.5, fontSize: 18, bold: true, valign: 'middle' });
  }

  // ===== 7. Solution: correctness and data consistency =====
  {
    const slide = newSlide('CONTENT', 'Challenges and solutions', '3 · SOLUTION — CORRECTNESS AND DATA CONSISTENCY', 'PostgreSQL makes double booking impossible', 'corr');
    const lw = 5.6;
    card(slide, X0, 1.6, lw, 4.25, { fill: WHITE, line: TEAL, lineWidth: 1.75 });
    text(slide, 'One transaction per booking', { x: X0 + 0.25, y: 1.7, w: lw - 0.5, h: 0.45, fontSize: 20, bold: true, color: TEAL, valign: 'middle' });
    const steps = [
      ['Claim the space', 'Unique per space and per vehicle, per day'],
      ['Charge $10', 'Only if the balance is at least $10'],
      ['Write the ledger', 'One row per payment, then commit'],
    ];
    steps.forEach(([head, body], i) => {
      const y = 2.3 + i * 0.9;
      badge(slide, X0 + 0.25, y + 0.08, 0.52, i + 1, TEAL, WHITE, 18);
      text(slide, head, { x: X0 + 0.95, y, w: lw - 1.15, h: 0.4, fontSize: 18, bold: true, valign: 'middle' });
      text(slide, body, { x: X0 + 0.95, y: y + 0.4, w: lw - 1.15, h: 0.36, fontSize: 16, color: SLATE });
    });
    card(slide, X0 + 0.25, 5.0, lw - 0.5, 0.65, { fill: CORAL, transparency: 85 });
    await iconCircle(slide, X0 + 0.38, 5.08, 0.48, 'FaUndo', CORAL);
    text(slide, 'Any failure → full rollback:\nno booking, no charge', { x: X0 + 0.98, y: 5.0, w: lw - 1.3, h: 0.65, fontSize: 16, bold: true, valign: 'middle' });
    // Why the simple way fails
    const rx = X0 + lw + 0.35, rw = XR - rx;
    text(slide, 'Why the simple way fails', { x: rx, y: 1.6, w: rw, h: 0.45, fontSize: 20, bold: true, valign: 'middle' });
    const cmp = [
      ['✗  Check, then insert → two winners', '✓  Unique constraints decide; a conflict is an answer'],
      ['✗  Read the balance, then write → lost update', '✓  Conditional update: only if the balance is ≥ $10'],
      ['✗  Plain retry → booked or paid twice', '✓  Booking: natural key · Deposit: required key'],
    ];
    cmp.forEach(([bad, good], i) => {
      const y = 2.15 + i * 1.25;
      card(slide, rx, y, rw, 1.12, { fill: CREAM });
      text(slide, bad, { x: rx + 0.2, y: y + 0.1, w: rw - 0.4, h: 0.4, fontSize: 16, bold: true, color: CORAL, valign: 'middle' });
      text(slide, good, { x: rx + 0.2, y: y + 0.52, w: rw - 0.4, h: 0.5, fontSize: 18, bold: true, valign: 'middle' });
    });
    // Proof and trade-off
    const vw = 7.3;
    card(slide, X0, 6.0, vw, 0.8, { fill: TEAL, transparency: 85 });
    text(slide, [{ text: 'Verified  ', options: { bold: true, color: TEAL } }, { text: '20 users, 1 space → 1 winner · $30, 10 parallel bookings → exactly 3 · retries charged once · audit: 0 violations' }], { x: X0 + 0.2, y: 6.0, w: vw - 0.4, h: 0.8, fontSize: 16, valign: 'middle' });
    card(slide, X0 + vw + 0.2, 6.0, CW - vw - 0.2, 0.8, { fill: AMBER, transparency: 75 });
    text(slide, [{ text: 'Trade-off  ', options: { bold: true } }, { text: `every attempt costs a transaction → bounded on slide ${NUM.conc}` }], { x: X0 + vw + 0.4, y: 6.0, w: CW - vw - 0.6, h: 0.8, fontSize: 16, valign: 'middle' });
  }

  // ===== 8. Solution: concurrency and performance (live demo 2 follows) =====
  {
    const slide = newSlide('CONTENT', 'Challenges and solutions', '3 · SOLUTION — CONCURRENCY AND PERFORMANCE', 'Redis turns the burst into fair, bounded work', 'conc');
    const stages = [
      ['Cloud Run + virtual threads', 'Absorb the burst; waiting is cheap'],
      ['Memory + Redis cache', '"Taken" answered with no SQL'],
      ['Fair lock per space', 'First come, first served, all instances'],
      ['10 global permits', 'Fixed database load at any scale'],
      ['HikariCP pool', 'Hard cap per instance, else 503 + retry'],
      ['PostgreSQL', 'Final word on every booking'],
    ];
    const gap = 0.25, w = (CW - 5 * gap) / 6, y = 1.6, h = 2.45;
    stages.forEach(([head, body], i) => {
      const x = X0 + i * (w + gap);
      const last = i === stages.length - 1;
      card(slide, x, y, w, h, { fill: last ? TEAL : CREAM, shadow: last });
      badge(slide, x + 0.12, y + 0.12, 0.4, i + 1, last ? SLATE : TEAL, WHITE, 14);
      text(slide, head, { x: x + 0.12, y: y + 0.6, w: w - 0.24, h: 0.62, fontSize: 16, bold: true, color: last ? WHITE : NAVY });
      text(slide, body, { x: x + 0.12, y: y + 1.3, w: w - 0.24, h: 1.05, fontSize: 16, color: last ? WHITE : SLATE });
      if (!last) arrow(slide, x + w + 0.02, y + h / 2, gap - 0.04, 0, { color: TEAL });
    });
    const cw2 = (CW - 0.3) / 2, by = 4.22, bh = 2.12;
    card(slide, X0, by, cw2, bh, { fill: WHITE, line: SEA, shadow: true });
    text(slide, 'Why not JVM locks or HikariCP alone?', { x: X0 + 0.25, y: by + 0.12, w: cw2 - 0.5, h: 0.42, fontSize: 18, bold: true, color: TEAL, valign: 'middle' });
    text(slide, bulletRuns([
      'A JVM lock orders one instance only; with 3–10 instances, FCFS is lost.',
      'HikariCP caps each instance; the total grows with instances and ignores order.',
    ]), { x: X0 + 0.25, y: by + 0.62, w: cw2 - 0.5, h: 1.42, fontSize: 18, paraSpaceAfter: 6 });
    const x2 = X0 + cw2 + 0.3;
    card(slide, x2, by, cw2, bh, { fill: WHITE, line: SEA, shadow: true });
    text(slide, 'Trade-offs', { x: x2 + 0.25, y: by + 0.12, w: cw2 - 0.5, h: 0.42, fontSize: 18, bold: true, color: CORAL, valign: 'middle' });
    text(slide, bulletRuns([
      'Bookings need Redis: without it they answer 503; deposits and the board still work.',
      'A lease can expire under a slow holder; PostgreSQL still decides.',
    ]), { x: x2 + 0.25, y: by + 0.62, w: cw2 - 0.5, h: 1.42, fontSize: 18, paraSpaceAfter: 6 });
    text(slide, 'Deploy default: min 1 / max 10 instances  ·  benchmark: min 3 / max 10  ·  pool 10 per instance  ·  10 permits  ·  lock wait 10 s, permit wait 3 s', { x: X0, y: 6.45, w: CW, h: 0.35, fontSize: 14, color: GRAY, valign: 'middle' });
  }

  // ===== 9. Live demo 2 =====
  await demoSlide('d2', 'LIVE DEMO 2  ·  ABOUT 2.5 MINUTES', 'Live Demo 2: 1,000 Concurrent Users', [
    ['Fresh app and database', 'Same code as on GCP, 10 permits; booking window open.'],
    ['1,000 virtual drivers', 'Each registers, deposits $10 and adds a car (k6).'],
    ['Everyone clicks at once', 'Random spaces; a loser retries a free one, up to 5 times.'],
    ['Check the result', 'Exactly 80 winners. Audit SQL: 0 violations.'],
  ], 'On my laptop: Docker, Spring Boot and k6. Rehearsed 28 Nov with 10 permits: 80 won · 0 unexpected · audit 0 violations. Fallback: the recorded output.');

  // ===== 10. Verification and performance =====
  {
    const slide = newSlide('CONTENT', 'Verification', '4 · VERIFICATION AND PERFORMANCE', 'Proven on Google Cloud: fair race, 1,500 TPS', 'verify');
    const y = 1.6, h = 4.25;
    const ws = [3.85, 4.75, CW - 3.85 - 4.75 - 0.6];
    const xs = [X0, X0 + ws[0] + 0.3, X0 + ws[0] + ws[1] + 0.6];
    const header = async (i, ic, head, status) => {
      card(slide, xs[i], y, ws[i], h, { fill: CREAM });
      await iconCircle(slide, xs[i] + 0.2, y + 0.2, 0.5, ic);
      text(slide, head, { x: xs[i] + 0.8, y: y + 0.2, w: ws[i] - 0.95 - (status ? 1.25 : 0), h: 0.5, fontSize: 18, bold: true, valign: 'middle' });
      if (status) chip(slide, xs[i] + ws[i] - 1.35, y + 0.26, 1.15, 0.38, status, TEAL, WHITE, 13, 'center');
    };
    // Race
    await header(0, 'FaFlagCheckered', '1,000-user race', 'PASS');
    [[String(RV.won), 'bookings', TEAL], [String(RV.lost), '"lot full" answers', STEEL]].forEach(([big, label, col], k) => {
      const x = xs[0] + 0.2 + k * 1.75;
      text(slide, big, { x, y: y + 0.85, w: 1.6, h: 0.7, fontSize: 40, bold: true, color: col, fontFace: '+mj-lt' });
      text(slide, label, { x, y: y + 1.55, w: 1.7, h: 0.6, fontSize: 16, color: SLATE });
    });
    text(slide, bulletRuns([`${RV.technicalErrors} technical errors · ${RV.completionS} s`, `FCFS: ${RV.fcfsTests.length} integration tests`, 'Audit: 0 violations']), { x: xs[0] + 0.2, y: y + 2.25, w: ws[0] - 0.4, h: 1.4, fontSize: 18, paraSpaceAfter: 4 });
    text(slide, `${RV.name} · 29 Nov · min ${RV.minInstances} instances`, { x: xs[0] + 0.2, y: y + 3.8, w: ws[0] - 0.4, h: 0.3, fontSize: 14, color: GRAY });
    // Benchmark
    await header(1, 'FaTachometerAlt', '1,500 TPS for 180 s', 'VERIFIED');
    text(slide, fmt(BM.avgRps), { x: xs[1] + 0.2, y: y + 0.82, w: 2.3, h: 0.7, fontSize: 40, bold: true, color: TEAL, fontFace: '+mj-lt' });
    text(slide, `requests/s\n${BM.achievementPct.toFixed(2)}% of the target`, { x: xs[1] + 2.5, y: y + 0.88, w: ws[1] - 2.65, h: 0.62, fontSize: 16, color: SLATE });
    const labels = BM.series.t.map(String);
    slide.addChart(pres.charts.LINE, [
      { name: 'Requests/s', labels, values: BM.series.http_rps },
      { name: 'Target', labels, values: labels.map(() => BM.targetRps) },
    ], {
      x: xs[1] + 0.15, y: y + 1.55, w: ws[1] - 0.3, h: 0.95, chartColors: [HEX.accent1, HEX.accent6], lineSize: 2, lineDataSymbol: 'none',
      valAxisMinVal: 0, valAxisMaxVal: 2000, valAxisHidden: true, catAxisHidden: true, valGridLine: { style: 'none' }, catGridLine: { style: 'none' },
      showLegend: false, showTitle: false,
    });
    const p95 = Math.max(...Object.values(BM.p95)), p99 = Math.max(...Object.values(BM.p99));
    text(slide, bulletRuns([
      `p95 ≤ ${p95} ms · p99 ≤ ${(p99 / 1000).toFixed(1)} s (limits 1 s / 2 s)`,
      `${BM.thresholds.passed}/${BM.thresholds.total} k6 limits · ${BM.dropped} dropped · ${BM.unexpected} errors`,
      `Instances ${BM.instances.replace(/ -> /g, ' → ')} · SQL ${BM.sqlConnectionsPeak} connections`,
    ]), { x: xs[1] + 0.2, y: y + 2.55, w: ws[1] - 0.35, h: 1.25, fontSize: 16, paraSpaceAfter: 3 });
    text(slide, `${BM.name} · 29 Nov · min ${BM.minInstances} instances`, { x: xs[1] + 0.2, y: y + 3.8, w: ws[1] - 0.4, h: 0.3, fontSize: 14, color: GRAY });
    // Tests
    await header(2, 'FaFlask', 'Tests', null);
    text(slide, String(EV.tests.unit + EV.tests.integration), { x: xs[2] + 0.2, y: y + 0.82, w: ws[2] - 0.4, h: 0.75, fontSize: 44, bold: true, color: TEAL, fontFace: '+mj-lt' });
    text(slide, 'automated tests, 0 failures', { x: xs[2] + 0.2, y: y + 1.6, w: ws[2] - 0.4, h: 0.65, fontSize: 18 });
    text(slide, bulletRuns([`${EV.tests.unit} unit · ${EV.tests.integration} integration`, 'Real PostgreSQL + Redis', 'Gate for every deploy']), { x: xs[2] + 0.2, y: y + 2.3, w: ws[2] - 0.35, h: 1.4, fontSize: 16, paraSpaceAfter: 4 });
    // Throughput is not bookings
    chip(slide, X0, 6.02, 2.75, 0.76, 'HTTP throughput ≠ bookings', AMBER, NAVY, 15, 'center');
    text(slide, `${fmt(BM.answered)} HTTP requests → ${fmt(BM.reserveRequests)} booking attempts → ${BM.bookingsCreated} bookings, because the lot is full. Every other attempt got the correct "taken" answer.`, { x: X0 + 2.95, y: 6.0, w: CW - 2.95, h: 0.8, fontSize: 18, valign: 'middle' });
  }

  // ===== 11. Cloud operations, security and cost (live demo 3 follows) =====
  {
    const slide = newSlide('CONTENT', 'Cloud operations', '5 · CLOUD OPERATIONS, SECURITY AND COST', 'Secure by default, scaled only when needed', 'ops');
    card(slide, X0, 1.58, CW, 0.72, { fill: CREAM });
    await iconCircle(slide, X0 + 0.18, 1.68, 0.5, 'FaCloud', STEEL);
    text(slide, [{ text: 'Cloud Run (required) fits: ', options: { bold: true } }, { text: 'one stateless service with a daily spike gets autoscaling, HTTPS and revisions, with no cluster to run.' }], { x: X0 + 0.85, y: 1.58, w: CW - 1.05, h: 0.72, fontSize: 18, valign: 'middle' });
    const cols = [
      ['FaShieldAlt', 'Security', ['Private IPs; SSL-only database', 'Secrets in Secret Manager', 'Passwords: BCrypt + KMS', 'Least-privilege account']],
      ['FaRocket', 'Deploy and rollback', [`One script: checks, ${EV.tests.unit + EV.tests.integration} tests, deploy`, 'Rollback: previous revision', 'Backward-compatible schema']],
      ['FaChartLine', 'Capacity and monitoring', ['DB budget: 210 of 300', 'Checked at every deploy', `Peak: ${BM.sqlConnectionsPeak} connections`, 'Metrics in every report']],
    ];
    const w = 3.84, gap = (CW - 3 * w) / 2, y = 2.42, h = 2.65;
    for (const [i, [ic, head, items]] of cols.entries()) {
      const x = X0 + i * (w + gap);
      card(slide, x, y, w, h, { fill: WHITE, line: SEA, shadow: true });
      await iconCircle(slide, x + 0.2, y + 0.18, 0.5, ic);
      text(slide, head, { x: x + 0.82, y: y + 0.18, w: w - 1.0, h: 0.5, fontSize: 20, bold: true, valign: 'middle' });
      text(slide, bulletRuns(items), { x: x + 0.2, y: y + 0.78, w: w - 0.3, h: 1.82, fontSize: 18, paraSpaceAfter: 2 });
    }
    // Cost
    const cost = EV.cost;
    const bx = X0, bw = 7.35, by = 5.2;
    text(slide, `About $${cost.totalStanding} per month at list prices, with min 1 instance`, { x: bx, y: by, w: bw, h: 0.4, fontSize: 18, bold: true, valign: 'middle' });
    const parts = [['Cloud SQL', cost.cloudSql, TEAL], ['Memorystore', cost.redis, STEEL], ['Cloud Run', cost.cloudRunMin1, SEA], ['disk', cost.disk, GRAY]];
    const total = parts.reduce((s, p) => s + p[1], 0);
    let px = bx;
    for (const [name, v, col] of parts) {
      const pw = bw * v / total;
      slide.addShape(S.RECTANGLE, { x: px, y: by + 0.48, w: pw, h: 0.34, fill: { color: col }, line: { color: WHITE, width: 1 }, objectName: `cost-${name}` });
      px += pw;
    }
    text(slide, `Cloud SQL $${cost.cloudSql} · Memorystore $${cost.redis} · Cloud Run $${cost.cloudRunMin1} · disk $${Math.round(cost.disk)}`, { x: bx, y: by + 0.88, w: bw, h: 0.32, fontSize: 16, color: SLATE });
    text(slide, `Min 3 all month: about +$${cost.min3ExtraEstimate} (my estimate), so raise it only near 8 PM`, { x: bx, y: by + 1.22, w: bw, h: 0.36, fontSize: 16, bold: true, color: CORAL });
    const gx = bx + bw + 0.3, gw = XR - gx;
    card(slide, gx, by, gw, 1.62, { fill: WHITE, line: AMBER, lineWidth: 1.75 });
    text(slide, 'Known gaps', { x: gx + 0.2, y: by + 0.06, w: gw - 0.4, h: 0.34, fontSize: 16, bold: true, color: CORAL, valign: 'middle' });
    text(slide, bulletRuns(['No alert policies yet', 'Manual rollback, all traffic at once', 'Redis: no TLS, no replica', 'Scaling at 8 PM: not automated yet']), { x: gx + 0.2, y: by + 0.42, w: gw - 0.3, h: 1.16, fontSize: 16, paraSpaceAfter: 0 });
  }

  // ===== 12. Live demo 3 =====
  await demoSlide('d3', 'LIVE DEMO 3  ·  ABOUT 1:40', 'Live Demo 3: GCP Infrastructure and Performance Monitoring', [
    ['Cloud Run revision', '2 vCPU · 2 GiB · concurrency 200 · secrets as references.'],
    ['Cloud Run metrics', `29 Nov, 14:52–14:55: ~1,500 req/s; instances ${BM.instances.replace(/ -> /g, ' → ')}.`],
    ['Cloud SQL insights', `Private IP only; peak ${BM.sqlConnectionsPeak} connections, ${BM.sqlCpuPeakPct}% CPU.`],
    ['VMs, Redis, secrets', 'lt-k6 and the bastion: no public way in. Private Redis; 3 secret names.'],
  ], `Read-only, in the GCP Console: the recorded benchmark ${BM.name}. Fallback: evidence/${BM.name}.monitoring.txt and the rehearsal screenshots.`);

  // ===== 13. Engineering ownership, lessons and conclusion =====
  {
    const slide = newSlide('CONTENT', 'Ownership and conclusion', '5 · ENGINEERING OWNERSHIP AND CONCLUSION', 'What I owned, what I learned, what is next', 'own');
    const cols = [
      ['FaUserTie', 'My decisions', TEAL, ['Database decides, Redis coordinates', 'Fail closed without Redis', 'Sizes measured, then enforced', 'Built the test tooling']],
      ['FaRobot', 'AI, verified', STEEL, ['Claude Code drafted code, tests, scripts', 'I set limits, reviewed, decided', 'Trusted evidence, not AI']],
      ['FaLightbulb', 'Lessons and next', AMBER, ['Correctness first, then scale', 'Measure the measurer', 'Next: alerts, Redis HA + TLS, CI']],
    ];
    const w = 3.84, gap = (CW - 3 * w) / 2, y = 1.58, h = 3.25;
    for (const [i, [ic, head, col, items]] of cols.entries()) {
      const x = X0 + i * (w + gap);
      card(slide, x, y, w, h, { fill: CREAM });
      await iconCircle(slide, x + 0.2, y + 0.2, 0.55, ic, col, col === AMBER ? HEX.dk1 : HEX.lt1);
      text(slide, head, { x: x + 0.9, y: y + 0.2, w: w - 1.05, h: 0.55, fontSize: 20, bold: true, valign: 'middle' });
      text(slide, bulletRuns(items), { x: x + 0.2, y: y + 0.88, w: w - 0.3, h: 2.3, fontSize: 18, paraSpaceAfter: 4 });
    }
    text(slide, 'Brief requirements: all met and verified  ·  (A) awaits your confirmation of the KMS reading', { x: X0, y: 4.95, w: CW, h: 0.32, fontSize: 16, bold: true, color: TEAL, valign: 'middle' });
    const reqs = ['✓ 1,000 users · FCFS', '✓ One space per vehicle', '✓ No duplicate bookings', '✓ Autoscaling', '✓ 1,500 TPS for 3 min', '✓ Private IP, SSL only', '✓ Cloud Run · SQL · KMS', '✓ Encrypted passwords (A)'];
    const cw4 = (CW - 3 * 0.13) / 4;
    reqs.forEach((t, i) => chip(slide, X0 + (i % 4) * (cw4 + 0.13), 5.33 + Math.floor(i / 4) * 0.47, cw4, 0.4, t, CREAM, NAVY, 15, 'left'));
    slide.addShape(S.LINE, { x: X0, y: 6.3, w: CW, h: 0, line: { color: SEA, width: 1 } });
    text(slide, 'Thank you. Questions?', { x: X0, y: 6.36, w: 7.0, h: 0.45, fontSize: 24, bold: true, valign: 'middle', fontFace: '+mj-lt' });
    slide.addText([jump(`Appendix index: slide ${NUM.aidx} ▸`, 'aidx')], { x: 8.0, y: 6.36, w: XR - 8.0, h: 0.45, fontSize: 16, bold: true, color: STEEL, align: 'right', valign: 'middle', margin: 0 });
  }

  // ===== Appendix index =====
  {
    const slide = newSlide('APPENDIX', 'Appendix', 'APPENDIX  ·  FOR QUESTIONS', 'Appendix index', 'aidx');
    const w = 3.84, gap = (CW - 3 * w) / 2, h = 2.48;
    APPENDIX.forEach((g, gi) => {
      const x = X0 + (gi % 3) * (w + gap), y = 1.55 + Math.floor(gi / 3) * (h + 0.15);
      card(slide, x, y, w, h, { fill: CREAM });
      text(slide, `${g.key} · ${g.name}`, { x: x + 0.2, y: y + 0.1, w: w - 0.4, h: 0.38, fontSize: 15, bold: true, color: TEAL, valign: 'middle' });
      g.items.forEach(([id], k) => {
        const a = APX[id];
        slide.addText([jump(`${a.label}  ${a.short}`, id, { color: NAVY }), { text: `   ${NUM[id]}`, options: { color: GRAY } }],
          { x: x + 0.2, y: y + 0.55 + k * 0.37, w: w - 0.4, h: 0.34, fontSize: 14, margin: 0, valign: 'middle' });
      });
    });
    slide.addText([jump('◂ Back to the conclusion', 'own')], { x: 9.4, y: 6.95, w: 2.6, h: 0.3, fontSize: 11, bold: true, color: STEEL, align: 'right', valign: 'middle', margin: 0 });
  }

  // ===== A · Architecture and technology =====
  // A1 technology decisions
  {
    const slide = appendixSlide('tech');
    const kind = (t, col) => td(t, { bold: true, color: col });
    const rows = [
      [th('Technology'), th('Kind'), th('Why this project needs it'), th('Alternatives and their status')],
      [td('Cloud Run'), kind('Required', GRAY), td('Autoscaling HTTPS service with revisions; no cluster to run'), td('GKE, Compute Engine: reasoning only, not prototyped')],
      [td('Cloud SQL for PostgreSQL 17'), kind('Required · engine selected', GRAY), td('Unique constraints, INSERT … ON CONFLICT, CHECK; private IP, SSL only'), td('MySQL: not evaluated')],
      [td('Cloud KMS'), kind('Required', GRAY), td('Encrypts the BCrypt hash (AES-256-GCM, username as extra data)'), td('Reading of "AES/RSA" pending mentor decision A')],
      [td('Java 21 + Spring Boot 4'), kind('Selected', TEAL), td('Declarative transactions, JWT resource server, JPA; virtual threads make waiting cheap'), td('Other stacks: not evaluated (the brief allows any)')],
      [td('Angular, in the same container'), kind('Selected · architecture', TEAL), td('One URL, no CORS, one deploy (decision 1)'), td('Cloud Storage + CDN: option if the UI grows')],
      [td('Redis 7.2 (Memorystore Basic) + Redisson 4.8'), kind('Selected', TEAL), td('Fair lock, expiring semaphore and a shared cache across instances'), td('Spring Data Redis: not used (decision 27) · Standard tier: not needed for correctness')],
      [td('HikariCP pool'), kind('Default · size measured', AMBER), td('Hard limit per instance; 3 s wait, then 503 + Retry-After'), td('Separate pools or semaphores per use: tried and removed (decision 27)')],
      [td('k6 on a Compute Engine VM'), kind('Selected · measured', AMBER), td('Same region as Cloud Run; checks its own CPU, memory and TCP'), td('Cloud Build runner: tried, tops out near 500 req/s')],
    ];
    slide.addTable(rows, { ...tableOpts(X0, 1.55, CW, [2.75, 2.1, 3.95, 3.333]), fontSize: 12, rowH: [0.38, 0.55, 0.55, 0.55, 0.55, 0.55, 0.62, 0.55, 0.55] });
    text(slide, 'Kinds: Required = probation brief · Selected = my choice · measured = set or replaced after a measurement. "Tried" and decision numbers are recorded in docs/decisions.md and docs/ai-log.md; "reasoning only" was not built or prototyped.', { x: X0, y: 6.42, w: CW, h: 0.45, fontSize: 11, color: GRAY });
  }

  // A2 GCP architecture: the whole system in one picture, with four numbered flows.
  {
    const slide = appendixSlide('s05');
    const line = (x, y, w, h, color, o = {}) => slide.addShape(S.LINE, { x, y, w, h, line: { color, width: o.width ?? 2.25, ...(o.dash ? { dashType: o.dash } : {}), ...(o.end ? { endArrowType: 'triangle' } : {}), ...(o.begin ? { beginArrowType: 'triangle' } : {}) } });
    const flowBadge = (x, y, n, col) => badge(slide, x, y, 0.28, n, col, col === AMBER ? NAVY : WHITE, 11);
    // Legend
    const flows = [['1', 'User request', TEAL], ['2', 'Deploy', STEEL], ['3', 'Load test', AMBER], ['4', 'Admin', GRAY]];
    flows.forEach(([n, label, col], i) => {
      const x = 8.75 + (i % 2) * 2.0, y = 0.74 + Math.floor(i / 2) * 0.36;
      flowBadge(x, y, n, col);
      text(slide, label, { x: x + 0.36, y: y - 0.01, w: 1.55, h: 0.3, fontSize: 12, color: SLATE, valign: 'middle' });
    });
    // Outside Google Cloud
    card(slide, X0, 1.95, 1.6, 1.2, { fill: WHITE, line: SEA, shadow: true });
    await iconCircle(slide, X0 + 0.12, 2.07, 0.45, 'FaUsers');
    text(slide, 'Users', { x: X0 + 0.65, y: 2.1, w: 0.9, h: 0.35, fontSize: 15, bold: true });
    text(slide, 'browser, any network', { x: X0 + 0.12, y: 2.62, w: 1.4, h: 0.45, fontSize: 11, color: SLATE });
    card(slide, X0, 3.7, 1.6, 2.85, { fill: WHITE, line: SEA, shadow: true });
    await iconCircle(slide, X0 + 0.12, 3.82, 0.45, 'FaLaptopCode', STEEL);
    text(slide, 'My laptop', { x: X0 + 0.12, y: 4.35, w: 1.4, h: 0.32, fontSize: 14, bold: true });
    text(slide, 'PowerShell scripts + gcloud: deploy, load tests, audits', { x: X0 + 0.12, y: 4.7, w: 1.4, h: 1.1, fontSize: 11, color: SLATE });
    // Google Cloud boundary
    card(slide, 2.72, 1.55, XR - 2.72, 5.2, { fill: null, line: STEEL, dash: 'dash' });
    text(slide, 'Google Cloud · asia-southeast1 (Singapore)', { x: 2.95, y: 1.6, w: 4.2, h: 0.28, fontSize: 12, bold: true, color: STEEL });
    // Cloud Run
    card(slide, 2.95, 1.95, 3.1, 1.45, { fill: TEAL, shadow: true });
    text(slide, 'Cloud Run', { x: 3.15, y: 2.02, w: 2.8, h: 0.36, fontSize: 16, bold: true, color: WHITE });
    text(slide, 'parking-reservation · public HTTPS\n2 vCPU · 2 GiB · 1–10 instances\n(3–10 in the benchmark) · parking-run-sa\neach instance: own memory cache', { x: 3.15, y: 2.38, w: 2.85, h: 0.98, fontSize: 12, color: WHITE });
    line(2.22, 2.55, 0.71, 0, TEAL, { end: true });
    flowBadge(2.3, 2.41, '1', TEAL);
    // Managed services used by Cloud Run
    const svc = [['FaKey', 'Secret Manager', '3 secrets'], ['FaLock', 'Cloud KMS', 'password key'], ['FaChartLine', 'Logging, Monitoring', '']];
    for (const [i, [ic, head, sub]] of svc.entries()) {
      const y = 1.95 + i * 0.5;
      card(slide, 9.55, y, XR - 0.2 - 9.55, 0.45, { fill: CREAM });
      await iconCircle(slide, 9.63, y + 0.06, 0.33, ic, STEEL);
      text(slide, [{ text: head, options: { bold: true } }, ...(sub ? [{ text: `  ${sub}`, options: { color: SLATE } }] : [])], { x: 10.05, y, w: XR - 0.25 - 10.05, h: 0.45, fontSize: 12, valign: 'middle' });
    }
    line(6.07, 2.17, 3.23, 0, GRAY, { dash: 'dash', width: 1.25 });
    line(9.3, 2.17, 0, 1.0, GRAY, { dash: 'dash', width: 1.25 });
    [2.17, 2.67, 3.17].forEach((y) => line(9.3, y, 0.23, 0, GRAY, { dash: 'dash', width: 1.25, end: true }));
    text(slide, 'secrets · password encryption · logs', { x: 6.2, y: 1.88, w: 3.05, h: 0.27, fontSize: 11, color: GRAY });
    // Request path into the private network
    line(6.07, 2.95, 2.83, 0, TEAL);
    line(8.9, 2.95, 0, 2.0, TEAL, { end: true });
    text(slide, 'Direct VPC egress (private)', { x: 6.2, y: 2.64, w: 2.65, h: 0.28, fontSize: 11, bold: true, color: TEAL });
    // Deploy path
    card(slide, 2.95, 3.75, 1.4, 0.58, { fill: CREAM });
    text(slide, [{ text: 'Cloud Build', options: { bold: true, breakLine: true } }, { text: 'builds the image', options: { color: SLATE, fontSize: 10 } }], { x: 3.03, y: 3.75, w: 1.3, h: 0.58, fontSize: 12, valign: 'middle' });
    line(4.37, 4.04, 0.26, 0, STEEL, { end: true });
    card(slide, 4.65, 3.75, 1.4, 0.58, { fill: CREAM });
    text(slide, [{ text: 'Artifact Registry', options: { bold: true, breakLine: true } }, { text: 'stores images', options: { color: SLATE, fontSize: 10 } }], { x: 4.73, y: 3.75, w: 1.3, h: 0.58, fontSize: 12, valign: 'middle' });
    line(5.35, 3.42, 0, 0.32, STEEL, { begin: true });
    line(2.22, 4.04, 0.71, 0, STEEL, { end: true });
    flowBadge(2.3, 3.9, '2', STEEL);
    // VPC
    card(slide, 2.88, 4.6, XR - 0.2 - 2.88, 2.0, { fill: CREAM, line: STEEL, lineWidth: 1 });
    text(slide, 'VPC parking-vpc · inbound: IAP SSH only', { x: 3.1, y: 4.65, w: 3.9, h: 0.28, fontSize: 11, bold: true, color: STEEL });
    // Takeaway in the free space on the right
    await iconCircle(slide, 9.6, 3.72, 0.42, 'FaShieldAlt', TEAL);
    text(slide, 'Only Cloud Run accepts traffic from the internet. Database and Redis: private IPs only.', { x: 10.12, y: 3.66, w: XR - 0.25 - 10.12, h: 0.6, fontSize: 12, bold: true, color: NAVY, valign: 'middle' });
    const vm = async (y, ic, col, head, sub) => {
      card(slide, 3.1, y, 3.15, 0.65, { fill: WHITE, line: SEA });
      await iconCircle(slide, 3.2, y + 0.12, 0.41, ic, col, col === AMBER ? HEX.dk1 : HEX.lt1);
      text(slide, head, { x: 3.72, y: y + 0.05, w: 2.5, h: 0.28, fontSize: 13, bold: true });
      text(slide, sub, { x: 3.72, y: y + 0.33, w: 2.5, h: 0.28, fontSize: 11, color: SLATE });
    };
    await vm(5.05, 'FaTachometerAlt', AMBER, 'lt-k6 · load-test VM', 'k6 · only for tests · outbound IP');
    await vm(5.85, 'FaTerminal', GRAY, 'parking-bastion · admin VM', 'no public IP · psql, audits');
    line(2.22, 5.37, 0.86, 0, AMBER, { end: true });
    flowBadge(2.3, 5.23, '3', AMBER);
    line(2.22, 6.17, 0.86, 0, GRAY, { end: true });
    flowBadge(2.3, 6.03, '4', GRAY);
    text(slide, 'IAP', { x: 2.6, y: 5.42, w: 0.45, h: 0.22, fontSize: 10, bold: true, color: SLATE });
    text(slide, 'IAP', { x: 2.6, y: 6.22, w: 0.45, h: 0.22, fontSize: 10, bold: true, color: SLATE });
    // Load test: the VM calls the public URL, like a user
    line(6.27, 5.37, 0.93, 0, AMBER);
    line(7.2, 3.25, 0, 2.12, AMBER);
    line(6.07, 3.25, 1.13, 0, AMBER, { begin: true });
    text(slide, 'k6 → public\nHTTPS URL', { x: 7.3, y: 3.62, w: 1.45, h: 0.5, fontSize: 11, bold: true, color: SLATE });
    // Admin: the bastion reaches the private data stores
    line(6.27, 6.17, 1.91, 0, GRAY, { end: true });
    text(slide, 'psql · redis-cli', { x: 6.4, y: 5.86, w: 1.7, h: 0.27, fontSize: 11, color: SLATE });
    // Private data stores (Private Services Access)
    card(slide, 8.2, 4.95, XR - 0.38 - 8.2, 1.5, { fill: WHITE, line: SEA, dash: 'dash' });
    text(slide, 'Private Services Access', { x: 9.1, y: 4.99, w: XR - 0.5 - 9.1, h: 0.26, fontSize: 10, bold: true, color: SLATE, align: 'right' });
    const store = async (x, ic, head, sub) => {
      const w = (XR - 0.38 - 8.2 - 0.45) / 2;
      card(slide, x, 5.3, w, 1.05, { fill: TEAL });
      await iconCircle(slide, x + 0.1, 5.38, 0.36, ic, SLATE);
      text(slide, head, { x: x + 0.52, y: 5.4, w: w - 0.55, h: 0.3, fontSize: 13, bold: true, color: WHITE });
      text(slide, sub, { x: x + 0.1, y: 5.8, w: w - 0.15, h: 0.5, fontSize: 11, color: WHITE });
      return w;
    };
    const sw = await store(8.35, 'FaDatabase', 'Cloud SQL', 'PostgreSQL 17 · private IP\nTLS only · max 300 conn.');
    await store(8.35 + sw + 0.15, 'FaMemory', 'Memorystore', 'Redis 7.2 · private IP\nAUTH · no replica');
  }

  // A3 request flow
  {
    const slide = appendixSlide('b01');
    const rows = [
      [th('#'), th('Step'), th('Where'), th('Limit · answer')],
      [td('1'), td('Booking window (no I/O)'), td('ReservationWindow'), td('closed → 409 RESERVATION_CLOSED')],
      [td('2'), td('Unknown space id'), td('instance memory (ids at start)'), td('404 SPACE_NOT_FOUND')],
      [td('3'), td('Committed-booking check'), td('Redis hash; memory if sold out'), td('decided → answer with 0 SQL')],
      [td('4'), td('Fair lock (date, space)'), td('Redisson RFairLock'), td('wait 10 s, lease 20 s · else 503')],
      [td('5'), td('Recheck under the lock'), td('Redis hash'), td('taken meanwhile → answer, release')],
      [td('6'), td('Global permit (10)'), td('RPermitExpirableSemaphore'), td('wait 3 s, lease 15 s · else 503')],
      [td('7'), td('Claim · pay · record'), td('PostgreSQL transaction'), td('pool wait 3 s · else 503')],
      [td('8'), td('Release permit, cache, unlock'), td('Redis (best effort)'), td('cache failure never fails a booking')],
    ];
    slide.addTable(rows, { ...tableOpts(X0, 1.6, CW, [0.55, 3.6, 3.6, 4.383]), rowH: 0.48 });
    text(slide, 'No database connection is held while waiting for Redis: ReservationService.reserve() runs with propagation NEVER; the transaction is ReservationBookingService.book().', { x: X0, y: 6.15, w: CW, h: 0.6, fontSize: 13, color: SLATE });
  }

  // A4 data model
  {
    const slide = appendixSlide('b05');
    const tables = [
      ['users', 'UNIQUE username · password_cipher (KMS)'],
      ['vehicles', 'UNIQUE plate (normalized) · owner user_id'],
      ['wallets', 'CHECK balance_cents ≥ 0 · UNIQUE user_id'],
      ['wallet_transactions', 'DEPOSIT / RESERVATION ledger · UNIQUE (user_id, idempotency_key)'],
      ['parking_spaces', 'spaces 1–80 (seeded by V2)'],
      ['reservations', 'UNIQUE (space_id, date) · UNIQUE (vehicle_id, date)'],
    ];
    const w = 3.84, gap = (CW - 3 * w) / 2;
    tables.forEach(([name, cons], i) => {
      const x = X0 + (i % 3) * (w + gap), y = 1.75 + Math.floor(i / 3) * 2.05;
      const key = name === 'reservations' || name === 'wallets';
      card(slide, x, y, w, 1.8, { fill: key ? TEAL : CREAM });
      text(slide, name, { x: x + 0.25, y: y + 0.2, w: w - 0.5, h: 0.4, fontSize: 17, bold: true, fontFace: 'Courier New', color: key ? WHITE : NAVY });
      text(slide, cons, { x: x + 0.25, y: y + 0.7, w: w - 0.5, h: 0.95, fontSize: 14, color: key ? WHITE : SLATE });
    });
    text(slide, 'Every table: BIGINT id + version for @Version (V4, backward compatible). Flyway V1–V4; migrations are immutable once deployed.', { x: X0, y: 6.0, w: CW, h: 0.6, fontSize: 13, color: SLATE });
  }

  // ===== B · Correctness and data consistency =====
  // B1 the core problem
  {
    const slide = appendixSlide('s08');
    card(slide, X0, 1.7, 6.75, 4.95);
    text(slide, 'A naive backend at 20:00:00', { x: X0 + 0.3, y: 1.85, w: 6, h: 0.35, fontSize: 15, bold: true });
    await iconCircle(slide, 2.55, 2.32, 0.45, 'FaUser', STEEL);
    text(slide, 'Alice', { x: 3.1, y: 2.38, w: 1.2, h: 0.35, fontSize: 15, bold: true });
    await iconCircle(slide, 4.95, 2.32, 0.45, 'FaUser', STEEL);
    text(slide, 'Bob', { x: 5.5, y: 2.38, w: 1.2, h: 0.35, fontSize: 15, bold: true });
    const box = (x, y, t, fill = WHITE, color = NAVY) => slide.addText(t, { shape: S.ROUNDED_RECTANGLE, rectRadius: 0.06, x, y, w: 2.2, h: 0.72, fill: { color: fill }, line: noLine(), fontSize: 14, color, align: 'center', valign: 'middle', margin: 4 });
    text(slide, '1. Read', { x: X0 + 0.3, y: 3.12, w: 1.4, h: 0.35, fontSize: 14, bold: true, color: SLATE });
    box(2.45, 2.95, 'Space 7 free?  → yes');
    box(4.85, 2.95, 'Space 7 free?  → yes');
    text(slide, '2. Write', { x: X0 + 0.3, y: 4.07, w: 1.4, h: 0.35, fontSize: 14, bold: true, color: SLATE });
    box(2.45, 3.9, 'Save booking  ✓');
    box(4.85, 3.9, 'Save booking  ✓');
    slide.addText('Space 7 sold twice  ✗', { shape: S.ROUNDED_RECTANGLE, rectRadius: 0.06, x: 2.45, y: 4.88, w: 4.6, h: 0.65, fill: { color: CORAL }, line: noLine(), fontSize: 16, bold: true, color: WHITE, align: 'center', valign: 'middle' });
    text(slide, 'At 8 PM this can happen hundreds of times per second, on up to 10 servers. A lock inside one server cannot help.', { x: X0 + 0.3, y: 5.75, w: 6.15, h: 0.75, fontSize: 13, color: SLATE });
    text(slide, 'Three goals', { x: 7.75, y: 1.65, w: 4.9, h: 0.4, fontSize: 18, bold: true });
    const goals = [
      ['FaCheckCircle', 'Correctness', 'Never double-book; charge exactly once.', `PostgreSQL · slide ${NUM.corr}`, TEAL],
      ['FaListOl', 'Fairness', 'First come, first served for each space.', `Redis fair lock · slide ${NUM.conc}`, STEEL],
      ['FaTachometerAlt', 'Capacity', 'Stay responsive during the burst.', `Permits, caches, autoscaling · slide ${NUM.conc}`, AMBER],
    ];
    for (const [i, [ic, head, body, tag, col]] of goals.entries()) {
      const y = 2.2 + i * 1.5;
      card(slide, 7.75, y, XR - 7.75, 1.35, { fill: WHITE, line: SEA, shadow: true });
      await iconCircle(slide, 7.95, y + 0.25, 0.6, ic, col);
      text(slide, head, { x: 8.75, y: y + 0.15, w: 3.8, h: 0.35, fontSize: 16, bold: true });
      text(slide, body, { x: 8.75, y: y + 0.5, w: 3.8, h: 0.35, fontSize: 13, color: SLATE });
      text(slide, `→ ${tag}`, { x: 8.75, y: y + 0.88, w: 3.8, h: 0.32, fontSize: 12, bold: true, color: TEAL });
    }
  }

  // B2 the transaction
  {
    const slide = appendixSlide('s09');
    card(slide, X0, 1.7, 7.55, 4.95, { fill: WHITE, line: TEAL, lineWidth: 1.75 });
    text(slide, 'One database transaction', { x: X0 + 0.3, y: 1.83, w: 6, h: 0.35, fontSize: 16, bold: true, color: TEAL });
    const steps = [
      ['Claim the space', 'INSERT … ON CONFLICT DO NOTHING', 'UNIQUE (space, date) and UNIQUE (vehicle, date): only one insert can win.'],
      ['Take the money', 'UPDATE wallets … WHERE balance_cents >= 1000', 'No row updated means the balance is too low.'],
      ['Record it', 'INSERT INTO wallet_transactions …', 'A ledger row records the payment.'],
    ];
    steps.forEach(([head, code, body], i) => {
      const y = 2.35 + i * 1.08;
      badge(slide, X0 + 0.3, y + 0.05, 0.5, i + 1, TEAL, WHITE, 16);
      text(slide, head, { x: X0 + 1.0, y, w: 6.3, h: 0.32, fontSize: 15, bold: true });
      text(slide, code, { x: X0 + 1.0, y: y + 0.33, w: 6.3, h: 0.3, fontSize: 12, fontFace: 'Courier New', color: SLATE, bold: true });
      text(slide, body, { x: X0 + 1.0, y: y + 0.62, w: 6.3, h: 0.32, fontSize: 13, color: SLATE });
    });
    card(slide, X0 + 0.3, 5.68, 6.95, 0.75, { fill: CORAL, transparency: 85 });
    await iconCircle(slide, X0 + 0.45, 5.8, 0.5, 'FaUndo', CORAL);
    text(slide, 'Any failure → full rollback: no booking, no charge', { x: X0 + 1.1, y: 5.85, w: 6.0, h: 0.4, fontSize: 15, bold: true, valign: 'middle' });
    text(slide, 'Possible answers', { x: 8.5, y: 1.65, w: 4.2, h: 0.4, fontSize: 18, bold: true });
    const answers = [
      ['201 · Reserved', TEAL, WHITE],
      ['409 · Space already reserved', CREAM, NAVY],
      ['409 · Vehicle already reserved', CREAM, NAVY],
      ['409 · Insufficient balance', CREAM, NAVY],
      ['503 · Busy, retry (Retry-After: 1)', AMBER, NAVY],
    ];
    answers.forEach(([t, f, c], i) => chip(slide, 8.5, 2.2 + i * 0.62, XR - 8.5, 0.5, t, f, c, 13));
    card(slide, 8.5, 5.4, XR - 8.5, 1.25, { fill: WHITE, line: SEA });
    text(slide, 'Retry-safe', { x: 8.75, y: 5.5, w: 3.8, h: 0.32, fontSize: 15, bold: true, color: TEAL });
    text(slide, 'The same request again returns the same reservation, with no second charge.', { x: 8.75, y: 5.85, w: 3.85, h: 0.7, fontSize: 13 });
  }

  // B3 idempotency
  {
    const slide = appendixSlide('b04');
    const cw2 = (CW - 0.3) / 2;
    const blocks = [
      ['FaParking', 'Reservations: natural key', [
        'Key = vehicle + date (+ space); no idempotency table',
        'INSERT … ON CONFLICT DO NOTHING, then look up the conflict',
        'Same vehicle, same space, same user → 201 with the original reservation, no charge',
        'Otherwise → 409 VEHICLE_ALREADY_RESERVED or SPACE_ALREADY_RESERVED',
      ]],
      ['FaWallet', 'Deposits: Idempotency-Key header', [
        'Client sends a UUID; Angular keeps it until the deposit succeeds',
        'UNIQUE (user_id, idempotency_key) in the ledger (V3)',
        'Repeated key → current balance, no second credit',
        'Same key, different amount → 422; missing key → 400',
      ]],
    ];
    for (const [i, [ic, head, items]] of blocks.entries()) {
      const x = X0 + i * (cw2 + 0.3);
      card(slide, x, 1.7, cw2, 3.9, { fill: CREAM });
      await iconCircle(slide, x + 0.3, 1.9, 0.55, ic);
      text(slide, head, { x: x + 1.05, y: 1.98, w: cw2 - 1.3, h: 0.4, fontSize: 17, bold: true });
      text(slide, bulletRuns(items), { x: x + 0.3, y: 2.7, w: cw2 - 0.6, h: 2.75, fontSize: 14, paraSpaceAfter: 10 });
    }
    text(slide, 'Why not an idempotency-key table for reservations? The natural key already identifies a retry (decision 14). Deposits have no natural key, so their key is required, not optional (decision 17).', { x: X0, y: 5.8, w: CW, h: 0.7, fontSize: 13, color: SLATE });
  }

  // B4 FCFS
  {
    const slide = appendixSlide('b02');
    const cw2 = (CW - 0.3) / 2;
    const blocks = [
      ['Guaranteed', TEAL, [
        'PostgreSQL, any number of instances: at most one booking per (space, date) and per (vehicle, date)',
        'A claim that fails (balance, error) rolls back and frees the space',
        'No charge without a booking; never two charges',
        'Redis fair lock: FIFO per space, in the order Redis receives the lock requests; if the holder cannot pay, the next in line gets the space',
      ]],
      ['Not guaranteed', CORAL, [
        'Order before the lock request reaches Redis: network, load balancer, cold starts',
        'The 20:00 gate: each instance uses its own NTP-synced clock',
        'A global order across different spaces (permits are not fair across spaces)',
        'Order after a wait timeout (503), Redis data loss or an expired lease',
      ]],
    ];
    blocks.forEach(([head, col, items], i) => {
      const x = X0 + i * (cw2 + 0.3);
      card(slide, x, 1.7, cw2, 4.0, { fill: CREAM });
      text(slide, head, { x: x + 0.3, y: 1.85, w: cw2 - 0.6, h: 0.4, fontSize: 18, bold: true, color: col });
      text(slide, bulletRuns(items), { x: x + 0.3, y: 2.4, w: cw2 - 0.6, h: 3.2, fontSize: 14, paraSpaceAfter: 10 });
    });
    text(slide, [
      { text: 'Evidence: ', options: { bold: true, color: NAVY } },
      { text: R(`${RV.fcfsTests.length} integration tests passed on 29 Nov: FIFO across instances for one space; waiters served in arrival order until one can pay; the next in line gets the space when the holder cannot pay; waiters behind a booking are answered without a transaction. The GCP race, {@race}, is consistent with this; request logs alone cannot show the Redis queue order.`) },
    ], { x: X0, y: 5.85, w: CW, h: 0.9, fontSize: 12, color: SLATE });
  }

  // B5 failure handling
  {
    const slide = appendixSlide('b03');
    const rows = [
      [th('Situation'), th('Behaviour'), th('Why it stays correct')],
      [td('Redis unreachable'), td('Bookings 503; deposits, login and board keep working'), td('No uncoordinated booking writes')],
      [td('Redis loses its data'), td('Semaphore re-created; up to 2× the budget briefly'), td('PostgreSQL still decides')],
      [td('Lease expires under a slow holder'), td('Next request proceeds'), td('PostgreSQL serializes both')],
      [td('Connection pool exhausted'), td('503 + Retry-After: 1 within 3 s'), td('Retries are idempotent')],
      [td('Instance dies while queued'), td('Its space waits ≤ ~30 s (lease + wait)'), td('Queue entry expires')],
      [td('Redis reply lost (client timeout)'), td('Same thread retries and resumes its queue entry'), td('Counted by a metric; tested')],
    ];
    slide.addTable(rows, { ...tableOpts(X0, 1.6, CW, [3.4, 5.0, 3.733]), rowH: 0.62 });
    text(slide, 'Source: docs/architecture.md (Reservation coordination) and the M3 integration tests (RedisUnavailableIT, ConcurrencyControlIT, PoolExhaustionIT).', { x: X0, y: 6.15, w: CW, h: 0.6, fontSize: 12, color: GRAY });
  }

  // ===== C · Concurrency and performance =====
  // C1 the Redis pipeline
  {
    const slide = appendixSlide('s10');
    const steps = [
      ['Time window', 'Before 20:00 → closed. No I/O.'],
      ['Confirmed cache', 'Taken? Answered from Redis, or from instance memory once sold out.'],
      ['Queue per space', 'A "fair lock": first in, first out, shared by all servers. Wait ≤ 10 s.'],
      ['10 permits', 'Like 10 cashier desks: at most 10 bookings at once. Wait ≤ 3 s.'],
      ['PostgreSQL', 'Decides the winner: constraints + one transaction.'],
    ];
    const w = 2.15, gap = (CW - 5 * w) / 4, y = 1.85, h = 2.3;
    steps.forEach(([head, body], i) => {
      const x = X0 + i * (w + gap);
      const last = i === 4;
      card(slide, x, y, w, h, { fill: last ? TEAL : CREAM, shadow: last });
      badge(slide, x + 0.18, y + 0.18, 0.45, i + 1, last ? SLATE : TEAL, WHITE, 14);
      text(slide, head, { x: x + 0.18, y: y + 0.8, w: w - 0.36, h: 0.38, fontSize: 16, bold: true, color: last ? WHITE : NAVY });
      text(slide, body, { x: x + 0.18, y: y + 1.22, w: w - 0.36, h: 0.95, fontSize: 13, color: last ? WHITE : SLATE });
      if (i < 4) arrow(slide, x + w + 0.04, y + h / 2, gap - 0.08, 0, { color: TEAL });
    });
    const cw2 = (CW - 0.3) / 2;
    card(slide, X0, 4.45, cw2, 2.1, { fill: WHITE, line: SEA, shadow: true });
    await iconCircle(slide, X0 + 0.25, 4.7, 0.6, 'FaParking');
    text(slide, 'Picture it', { x: X0 + 1.05, y: 4.72, w: cw2 - 1.3, h: 0.38, fontSize: 16, bold: true });
    text(slide, 'Every space has its own queue at the gate, and the whole car park has only 10 cashier desks.', { x: X0 + 1.05, y: 5.15, w: cw2 - 1.3, h: 1.3, fontSize: 15 });
    const x2 = X0 + cw2 + 0.3;
    card(slide, x2, 4.45, cw2, 2.1, { fill: WHITE, line: SEA, shadow: true });
    await iconCircle(slide, x2 + 0.25, 4.7, 0.6, 'FaExclamationTriangle', AMBER, HEX.dk1);
    text(slide, 'If Redis fails (the trade-off)', { x: x2 + 1.05, y: 4.72, w: cw2 - 1.3, h: 0.38, fontSize: 16, bold: true });
    text(slide, 'Bookings answer 503 "try again" and never skip the queue; deposits and the board keep working. Our Redis has no replica, so an outage would pause all bookings.', { x: x2 + 1.05, y: 5.12, w: cw2 - 1.3, h: 1.35, fontSize: 14 });
  }

  // C2 the fair lock
  {
    const slide = appendixSlide('lock');
    ['Instance A', 'Instance B', 'Instance C'].forEach((t, i) => {
      chip(slide, X0, 1.7 + i * 0.6, 1.75, 0.48, t, CREAM, NAVY, 14, 'center');
      arrow(slide, X0 + 1.8, 1.94 + i * 0.6, 0.6, 0, { color: TEAL });
    });
    card(slide, 3.05, 1.6, 5.3, 1.75, { fill: WHITE, line: STEEL, lineWidth: 1.75 });
    text(slide, 'Redis fair lock  ·  parking:lock:{date}:{space}', { x: 3.25, y: 1.66, w: 5.0, h: 0.36, fontSize: 14, bold: true, color: STEEL });
    ['B', 'A', 'C', 'A'].forEach((t, i) => chip(slide, 3.3 + i * 1.05, 2.15, 0.9, 0.6, `${i + 1} · ${t}`, i === 0 ? TEAL : SEA, i === 0 ? WHITE : NAVY, 14, 'center'));
    text(slide, 'first in, first out, across all instances', { x: 3.25, y: 2.85, w: 5.0, h: 0.35, fontSize: 13, color: SLATE });
    arrow(slide, 8.4, 2.47, 0.45, 0, { color: TEAL });
    chip(slide, 8.9, 2.1, 1.75, 0.75, 'Holder: 1 permit', CREAM, NAVY, 14, 'center');
    arrow(slide, 10.7, 2.47, 0.35, 0, { color: TEAL });
    chip(slide, 11.1, 2.1, XR - 11.1, 0.75, 'PostgreSQL decides', TEAL, WHITE, 14, 'center');
    const rows = [
      [th('Topic'), th('Behaviour (SpaceLocks, Redisson RFairLock)')],
      [td('Order', { bold: true }), td('FIFO in the order Redis receives the lock requests, from every instance')],
      [td('Wait', { bold: true }), td('≤ 10 s, then 503 "busy, retry". One space drains ~3 ms per waiter; a 3 s wait gave 53% 503s in a local test (decision 30)')],
      [td('Lease', { bold: true }), td('20 s, explicit (no watchdog); an unlock after the lease expired is logged and counted, the booking still stands')],
      [td('Unlock', { bold: true }), td('Redisson Lua script: deletes the lock only for its owner (library behaviour)')],
      [td('Crash', { bold: true }), td('A request whose instance crashes while queued blocks its space for at most lease + wait')],
      [td('Lost reply', { bold: true }), td('Ambiguous Redis error: the same thread retries once; a double hold is dropped')],
    ];
    slide.addTable(rows, { ...tableOpts(X0, 3.6, CW, [1.8, 10.333]), rowH: 0.36 });
    text(slide, 'Tests: ConcurrencyControlIT (FIFO across instances, 300 waiters on one space, bounded waits, crashed waiter) and ReservationCoordinationIT (the next in line gets the space when the holder cannot pay).', { x: X0, y: 6.25, w: CW, h: 0.55, fontSize: 12, color: GRAY });
  }

  // C3 the permit lifecycle
  {
    const slide = appendixSlide('permit');
    const states = [
      ['Create', 'At startup: trySetPermits(10). The name contains the size, so all instances share one budget'],
      ['Acquire', 'Wait ≤ 3 s, while holding the space lock'],
      ['Hold', 'Lease 15 s: one booking transaction'],
      ['Release', 'In finally; a failed release is counted, never thrown'],
    ];
    const w = 2.75, gap = (CW - 4 * w) / 3, y = 1.6, h = 2.0;
    states.forEach(([head, body], i) => {
      const x = X0 + i * (w + gap);
      card(slide, x, y, w, h, { fill: CREAM });
      badge(slide, x + 0.18, y + 0.18, 0.45, i + 1, TEAL, WHITE, 14);
      text(slide, head, { x: x + 0.75, y: y + 0.18, w: w - 0.9, h: 0.45, fontSize: 17, bold: true, valign: 'middle' });
      text(slide, body, { x: x + 0.18, y: y + 0.75, w: w - 0.36, h: 1.2, fontSize: 13, color: SLATE });
      if (i < 3) arrow(slide, x + w + 0.03, y + h / 2, gap - 0.06, 0, { color: TEAL });
    });
    text(slide, 'When something goes wrong', { x: X0, y: 3.8, w: CW, h: 0.4, fontSize: 16, bold: true });
    const fails = [
      ['Wait times out', 'Re-create the semaphore (in case Redis lost it), one try with 0 wait, else 503 "busy, retry"'],
      ['Instance crashes', 'Its permit expires with the 15 s lease: a crash cannot leak permits'],
      ['Redis loses its data', 'Re-created on the next wait; briefly up to 2× the budget; old releases are ignored, so the count never inflates'],
    ];
    const fw = 3.84, fg = (CW - 3 * fw) / 2;
    fails.forEach(([head, body], i) => {
      const x = X0 + i * (fw + fg);
      card(slide, x, 4.25, fw, 1.45, { fill: WHITE, line: AMBER, lineWidth: 1.5 });
      text(slide, head, { x: x + 0.2, y: 4.33, w: fw - 0.4, h: 0.36, fontSize: 15, bold: true, color: CORAL });
      text(slide, body, { x: x + 0.2, y: 4.72, w: fw - 0.4, h: 0.92, fontSize: 13, color: SLATE });
    });
    text(slide, 'Why a global budget: booking transactions stay at 10 whatever the instance count. Each instance\'s pool (10) must be at least the permits, because one instance can hold all 10 (decision 32).', { x: X0, y: 5.85, w: CW, h: 0.45, fontSize: 13 });
    text(slide, 'Tests: ConcurrencyControlIT (the budget is global across instances; bounded waits; an expired lease admits the next holder; a re-created semaphore never inflates). Source: DbPermits.java; decisions 27, 30, 32.', { x: X0, y: 6.32, w: CW, h: 0.5, fontSize: 12, color: GRAY });
  }

  // C4 caching
  {
    const slide = appendixSlide('b14');
    const levels = [
      ['1', 'Instance memory', 'each instance, no network call', TEAL],
      ['2', 'Redis hash', 'shared by all instances', STEEL],
      ['3', 'PostgreSQL', 'source of truth, decides bookings', NAVY],
    ];
    const lw = 3.6, lg = (CW - 3 * lw) / 2;
    levels.forEach(([n, head, sub, col], i) => {
      const x = X0 + i * (lw + lg);
      card(slide, x, 1.6, lw, 0.85, { fill: col });
      badge(slide, x + 0.18, 1.79, 0.46, n, WHITE, NAVY, 14);
      text(slide, head, { x: x + 0.8, y: 1.66, w: lw - 0.9, h: 0.36, fontSize: 16, bold: true, color: WHITE });
      text(slide, sub, { x: x + 0.8, y: 2.02, w: lw - 0.9, h: 0.3, fontSize: 12, color: WHITE });
      if (i < 2) arrow(slide, x + lw + 0.05, 2.02, lg - 0.1, 0, { color: GRAY });
    });
    const rows = [
      [th('Kept'), th('Where'), th('Filled'), th('Why it cannot be wrong')],
      [td('Space ids 1–80'), td('memory, each instance'), td('at startup'), td('spaces change only with a migration and a restart')],
      [td('Vehicle owner and plate (up to 100,000)'), td('memory, each instance'), td('newest at startup, others on first use'), td('a vehicle never changes owner or plate')],
      [td('Sold-out day: all 80 bookings', { bold: true }), td('memory, each instance', { bold: true }), td('when one database read shows every space taken'), td('UNIQUE (space, date): no booking can be added')],
      [td('Committed bookings per date'), td('Redis hash, shared'), td('after each commit; board reload every 60 s'), td('only committed facts; a missing entry proves nothing')],
      [td('Board while Redis is down'), td('memory, each instance, 1 s'), td('from PostgreSQL'), td('at most 1 query per second per instance')],
    ];
    slide.addTable(rows, { ...tableOpts(X0, 2.75, CW, [3.2, 2.35, 3.1, 3.483]), fontSize: 12, rowH: 0.48 });
    text(slide, "After a date sells out, a booking request is answered from the instance's memory: no Redis call, no SQL (one owner lookup per unseen vehicle per instance). Instances can know different amounts, never different facts. Source: ReservationStateCache.java.", { x: X0, y: 6.05, w: CW, h: 0.6, fontSize: 12, color: SLATE });
  }

  // C5 tuning history
  {
    const slide = appendixSlide('b09');
    const items = [
      ['Phase 1', '1 vCPU, max 2 instances, db-g1-small (50 connections), pool 5'],
      ['Hidden cap', 'A service-level max of 3 limited the revision → max set at both levels (decision 34)'],
      ['Lock wait', '3 s gave 53% 503s locally → 10 s (one space drains ~3 ms per waiter)'],
      ['Redisson retries', '1 retry left lock waiters asleep during bursts → 3'],
      ['Semaphores', 'Separate deposit and read semaphores tried, then removed: Hikari limits them'],
      ['Quota', 'First M3 deploy at max 12 hit the regional quota → max 10'],
      ['Load tests', 'A 20 s connect phase opens the connections before the measured window; min instances 8 → 4 → 3'],
      ['Load generator', "Cloud Build's default 2 vCPU machine tops out near 500 req/s → a VM n2-standard-4, 4,000 virtual users"],
    ];
    items.forEach(([head, body], i) => {
      const y = 1.7 + i * 0.62;
      badge(slide, X0, y + 0.05, 0.42, i + 1, STEEL, WHITE, 13);
      text(slide, head, { x: X0 + 0.6, y: y + 0.07, w: 2.2, h: 0.4, fontSize: 15, bold: true });
      text(slide, body, { x: X0 + 2.85, y: y + 0.07, w: CW - 2.85, h: 0.45, fontSize: 14, color: SLATE });
    });
  }

  // ===== D · Verification and performance =====
  // D1 tests
  {
    const slide = appendixSlide('b06');
    const cw2 = (CW - 0.3) / 2;
    const blocks = [
      ['FaFlask', `Unit · ${EV.tests.unit}`, 'JUnit 5 + Mockito, Clock.fixed; no Docker or network', [
        'Every reservation outcome, including replay',
        'Answers from the cache, rule by rule',
        'Window edges: 20:00 and midnight, timezone',
        '503 mapping; architecture rules (ArchitectureTest)',
      ]],
      ['FaDocker', `Integration · ${EV.tests.integration}`, 'Testcontainers PostgreSQL 17 + Redis 7.2, real HTTP', [
        '150-user race; 100 users on one space over HTTP',
        'FIFO across instances and next-in-line handoff; permit budget; 300 waiters',
        'Redis down, pool exhaustion, expired leases, crashed waiter',
        'Money and booking audit after every test',
      ]],
    ];
    for (const [i, [ic, head, sub, items]] of blocks.entries()) {
      const x = X0 + i * (cw2 + 0.3);
      card(slide, x, 1.7, cw2, 4.0, { fill: CREAM });
      await iconCircle(slide, x + 0.3, 1.9, 0.55, ic);
      text(slide, head, { x: x + 1.05, y: 1.92, w: cw2 - 1.3, h: 0.38, fontSize: 17, bold: true });
      text(slide, sub, { x: x + 1.05, y: 2.3, w: cw2 - 1.3, h: 0.32, fontSize: 12, color: SLATE });
      text(slide, bulletRuns(items), { x: x + 0.3, y: 2.9, w: cw2 - 0.6, h: 2.7, fontSize: 14, paraSpaceAfter: 10 });
    }
    text(slide, `Recorded runs: unit tests ${EV.tests.unitDate}, integration tests ${EV.tests.integrationDate}, 0 failures (backend/build/test-results). The deploy script runs both suites before every deploy.`, { x: X0, y: 6.3, w: CW, h: 0.4, fontSize: 13, color: SLATE });
  }

  // D2 method
  {
    const slide = appendixSlide('b07');
    const steps = [
      ['Seed', '5,000 users registered through the public API: car + $100 each'],
      ['Connect', '20 s: k6 on VM lt-k6 opens its connections (not measured)'],
      ['Measure', '1,500 req/s for 180 s: 70% reserve, 20% board, 10% deposit'],
      ['Audit', 'SQL: double bookings, duplicates, charges, balances vs ledger'],
      ['Observe', 'Cloud Monitoring per minute + load-generator CPU, memory, TCP'],
    ];
    const w = 2.15, gap = (CW - 5 * w) / 4;
    steps.forEach(([head, body], i) => {
      const x = X0 + i * (w + gap);
      card(slide, x, 1.75, w, 2.3, { fill: CREAM });
      badge(slide, x + 0.18, 1.93, 0.45, i + 1);
      text(slide, head, { x: x + 0.18, y: 2.5, w: w - 0.36, h: 0.35, fontSize: 16, bold: true });
      text(slide, body, { x: x + 0.18, y: 2.88, w: w - 0.36, h: 1.1, fontSize: 13, color: SLATE });
      if (i < 4) arrow(slide, x + w + 0.03, 2.9, gap - 0.06, 0, { color: TEAL });
    });
    const rows = [
      [th('Threshold (per run)'), th('Value')],
      [td('Iterations started'), td('≥ 99% of scheduled')],
      [td('Dropped iterations'), td('≤ 0.1% (270 of 270,000)')],
      [td('Failed requests'), td('< 1% and no unexpected failure')],
      [td('Latency per endpoint (k6, network included)'), td('p95 < 1 s · p99 < 2 s')],
      [td('Race (1,000 users)'), td('80 winners · 920 clean rejections · 0 errors')],
    ];
    slide.addTable(rows, { ...tableOpts(X0, 4.3, 8.2, [4.6, 3.6]), rowH: 0.38 });
    const gen = BM.generator;
    text(slide, [
      { text: 'Load generator', options: { bold: true, color: NAVY, breakLine: true } },
      { text: `k6 on VM lt-k6 (n2-standard-4, same region as Cloud Run), driven over IAP SSH; 4,000 virtual users. Its CPU, memory and TCP are checked after each run (bar: below 70%). Benchmark: CPU peak ${gen.machineCpuPeakPct}%, memory ${gen.memoryPeakPct}%, ${gen.tcpRetransAvgPct}% packets resent.`, options: { breakLine: true } },
      { text: ' ', options: { breakLine: true, fontSize: 6 } },
      { text: 'Business rejections (409 space or vehicle taken) are expected answers, not failures. 503 and 429 count as failures.' },
    ], { x: 9.1, y: 4.3, w: XR - 9.1, h: 2.45, fontSize: 12, color: SLATE });
  }

  // D3 throughput and latency
  {
    const r = BM;
    const slide = appendixSlide('s13');
    const labels = r.series.t.map(String);
    slide.addChart(pres.charts.LINE, [
      { name: 'Completed requests/s', labels, values: r.series.http_rps },
      { name: 'Target 1,500/s', labels, values: labels.map(() => r.targetRps) },
    ], {
      ...chartBase(), x: X0, y: 1.55, w: 7.45, h: 2.75,
      title: `Throughput, 5-s samples, k6 on a VM in GCP: avg ${fmt(r.avgRps)} req/s = ${r.achievementPct.toFixed(2)}%`, chartColors: [HEX.accent1, HEX.accent6],
      lineSize: 2, lineDataSymbol: 'none', valAxisMinVal: 0, valAxisMaxVal: 2500, valAxisMajorUnit: 500,
      catAxisLabelFrequency: 6, showCatAxisTitle: true, catAxisTitle: 'seconds into the 3-minute window', catAxisTitleFontSize: 11, catAxisTitleColor: HEX.accent6, catAxisTitleFontFace: '+mn-lt',
      showLegend: true, legendPos: 'r',
    });
    // Latency per endpoint, measured by k6 on the client (network included), against the k6 limits.
    text(slide, 'Latency per endpoint (k6, network included)', { x: X0, y: 4.42, w: 7.45, h: 0.32, fontSize: 14, bold: true });
    const ok = (t) => td(t, { color: TEAL, bold: true });
    const ms = (n) => `${fmt(n)} ms`;
    const rows = [
      [th('Endpoint'), th('p95 (limit < 1 s)'), th('p99 (limit < 2 s)'), th('Result')],
      [td('Reservation'), td(ms(r.p95.reserve)), td(ms(r.p99.reserve)), ok('PASSED')],
      [td('Spaces'), td(ms(r.p95.spaces)), td(ms(r.p99.spaces)), ok('PASSED')],
      [td('Deposit'), td(ms(r.p95.deposit)), td(ms(r.p99.deposit)), ok('PASSED')],
    ];
    slide.addTable(rows, { ...tableOpts(X0, 4.8, 7.45, [2.15, 1.95, 1.95, 1.4]), fontSize: 12, rowH: 0.3 });
    text(slide, `Workload: 70% bookings, 20% board reads, 10% deposits. Cloud Run 2 vCPU / 2 GiB, concurrency 200, min ${r.minInstances} / max ${r.maxInstances}, pool 10, permits 10. k6 on VM lt-k6 (n2-standard-4, same region), ${fmt(r.vus)} virtual users; 29 Nov, 14:52–14:55 (UTC+7). p95 = 95 of 100 requests were faster.`, { x: X0, y: 6.1, w: 7.45, h: 0.72, fontSize: 11, color: GRAY });
    const tiles = [
      [fmt(r.avgRps), `requests/s for ${r.durationS} s · ${r.achievementPct.toFixed(2)}% of the 1,500 target`, 'VERIFIED'],
      [`${r.thresholds.passed} / ${r.thresholds.total}`, 'k6 thresholds passed (exit 0)', 'PASSED'],
      [`${r.dropped} · ${r.noResponse} · ${r.capacity503}`, 'dropped iterations · unanswered requests · HTTP 503', 'PASSED'],
      [r.instances.replace(/ -> /g, '→'), `Cloud Run instances · database peak ${r.sqlConnectionsPeak} connections, ${r.sqlCpuPeakPct}% CPU`, 'DEMONSTRATED'],
      ['0', 'double bookings, wrong charges or balance errors (audit)', 'PASSED'],
    ];
    tiles.forEach(([big, label, status], i) => {
      const x = 8.35, y = 1.6 + i * 0.99, w = XR - 8.35, h = 0.89;
      card(slide, x, y, w, h, { fill: CREAM });
      text(slide, big, { x: x + 0.18, y: y + 0.1, w: 1.8, h: 0.68, fontSize: big.length > 6 ? 21 : 24, bold: true, color: TEAL, valign: 'middle', fontFace: '+mj-lt' });
      text(slide, label, { x: x + 2.0, y: y + 0.06, w: w - 2.12, h: 0.55, fontSize: 12, color: NAVY });
      text(slide, status, { x: x + 2.0, y: y + 0.6, w: w - 2.12, h: 0.25, fontSize: 12, bold: true, color: TEAL });
    });
    text(slide, `Spaces sell out in seconds: ${fmt(r.reserveRequests)} booking requests, ${r.bookingsCreated} bookings.`, { x: 8.35, y: 6.55, w: XR - 8.35, h: 0.3, fontSize: 11, color: GRAY });
  }

  // D4 the benchmark, minute by minute (Cloud Monitoring)
  {
    const b = BM;
    const slide = appendixSlide('b13');
    const rows = [[th('Minute (UTC+7)'), th('Stage'), th('Instances'), th('Req/s'), th('Server p95 / p99'), th('CPU p99'), th('Requests per instance (p99, limit 200)'), th('Cloud SQL CPU'), th('Cloud SQL connections')]];
    b.minutes.forEach((m) => {
      const peak = m.instances > b.minInstances;
      const o = peak ? { bold: true } : {};
      rows.push([
        td(m.minute, o), td(m.stage, o), td(String(m.instances), o), td(fmt(m.rps), o), td(`${m.p95} / ${m.p99} ms`, o),
        td(`${m.cpuP99}%`, o), td(String(m.concP99), o), td(`${m.sqlCpu}%`, o), td(String(m.sqlConn), o),
      ]);
    });
    slide.addTable(rows, { ...tableOpts(X0, 1.55, CW, [1.45, 1.75, 1.0, 0.9, 1.55, 0.9, 1.95, 1.2, 1.433]), fontSize: 12, rowH: 0.42 });
    const facts = [
      ['FaServer', 'Autoscaling', `Opening minute: ${b.minInstances} → 5 instances (CPU p99 ${b.scaleUpMinute.cpuP99Pct}%, ${b.scaleUpMinute.concurrencyP99} of 200 requests per instance). Then ${b.steadyMinutes.instances} instances carried 1,500 req/s at a server p95 of ${b.steadyMinutes.serverP95Ms} ms.`],
      ['FaDatabase', 'Database headroom', `Cloud SQL peak ${b.sqlCpuPeakPct}% CPU, ${b.sqlConnectionsPeak} of 300 connections, ${Math.round(b.sqlTxPeak)} transactions/s. Redis: ${b.redisRejected} rejected connections.`],
      ['FaTachometerAlt', 'Load generator', `VM lt-k6: CPU peak ${b.generator.machineCpuPeakPct}%, memory ${b.generator.memoryPeakPct}%, ${b.generator.tcpRetransAvgPct}% packets resent, ${b.generator.connectionFailures} connection failures: not the bottleneck.`],
    ];
    const w = 3.84, gap = (CW - 3 * w) / 2;
    for (const [i, [ic, head, body]] of facts.entries()) {
      const x = X0 + i * (w + gap);
      card(slide, x, 4.35, w, 1.85, { fill: CREAM });
      await iconCircle(slide, x + 0.2, 4.5, 0.5, ic, STEEL);
      text(slide, head, { x: x + 0.85, y: 4.55, w: w - 1.0, h: 0.4, fontSize: 15, bold: true, valign: 'middle' });
      text(slide, body, { x: x + 0.2, y: 5.1, w: w - 0.4, h: 1.05, fontSize: 12, color: SLATE });
    }
    text(slide, `Cloud Monitoring 1-minute points of revision ${b.revision} (CPU and concurrency: p99 across instances). Cloud Run aims at about 60% of CPU and of the concurrency limit; 1-minute data cannot show its exact trigger. Source: evidence/vm-1500-180s-min3.monitoring.txt and capacity.txt.`, { x: X0, y: 6.3, w: CW, h: 0.45, fontSize: 11, color: GRAY });
  }

  // D5 race detail
  {
    const r = RV;
    const slide = appendixSlide('race');
    const cols = [
      ['FaFlagCheckered', 'Functional result', [
        `${fmt(r.racers)} racers, all ready before the race moment`,
        `${r.won} won · ${r.lost} rejected cleanly (lot full)`,
        `${r.technicalErrors} technical errors in the final outcomes`,
        'Board: 80/80 reserved, 80 distinct plate suffixes',
      ]],
      ['FaListOl', 'First come, first served', [
        `${r.fcfsTests.length} integration tests passed (29 Nov)`,
        'FIFO per space, across instances',
        'Next in line gets the space if the holder cannot pay',
        'Waiters behind a booking: answered without a transaction',
      ]],
      ['FaClipboardCheck', 'Data consistency', [
        'Money and booking audit: 0 violations',
        `${r.raceChecksPassed} race checks passed: winners charged $10 once, losers never`,
        'Board = PostgreSQL for all 80 spaces',
        `${r.redisContradictions} Redis entries contradict PostgreSQL`,
      ]],
    ];
    const w = 3.84, gap = (CW - 3 * w) / 2;
    for (const [i, [ic, head, items]] of cols.entries()) {
      const x = X0 + i * (w + gap);
      card(slide, x, 1.6, w, 3.75, { fill: CREAM });
      await iconCircle(slide, x + 0.25, 1.8, 0.55, ic);
      text(slide, head, { x: x + 0.95, y: 1.85, w: w - 1.15, h: 0.45, fontSize: 16, bold: true, valign: 'middle' });
      text(slide, bulletRuns(items), { x: x + 0.25, y: 2.5, w: w - 0.5, h: 2.3, fontSize: 13, paraSpaceAfter: 8 });
      chip(slide, x + 0.25, 4.9, 0.85, 0.32, 'PASS', TEAL, WHITE, 12);
    }
    const stats = [
      [`${r.clickSpreadMs} ms`, `all ${fmt(r.racers)} first clicks sent`],
      [`${r.completionS} s`, 'until the last racer had a final answer'],
      [`${(r.wonMedianMs / 1000).toFixed(1)} s`, 'median time for a winner to know'],
      ['1,481', 'booking requests, every one answered'],
    ];
    const sw = (CW - 3 * 0.2) / 4;
    stats.forEach(([big, label], i) => {
      const x = X0 + i * (sw + 0.2);
      card(slide, x, 5.5, sw, 0.75, { fill: WHITE, line: SEA });
      text(slide, big, { x: x + 0.15, y: 5.55, w: 1.15, h: 0.65, fontSize: 20, bold: true, color: TEAL, valign: 'middle', fontFace: '+mj-lt' });
      text(slide, label, { x: x + 1.3, y: 5.55, w: sw - 1.4, h: 0.65, fontSize: 12, valign: 'middle' });
    });
    text(slide, `${r.name}: k6 on VM lt-k6 in the same region, 29 Nov 08:54 (UTC+7); Cloud Run min ${r.minInstances} / max 10. A simulated opening: the 20:00 rule itself is covered by ReservationWindowTest and ReservationWindowIT. Source: evidence/race-1000-vm.report.txt.`, { x: X0, y: 6.35, w: CW, h: 0.45, fontSize: 11, color: GRAY });
  }

  // ===== E · Operations, security and cost =====
  // E1 configuration by source
  {
    const slide = appendixSlide('config');
    const same = (t = 'same') => td(t, { color: GRAY });
    const hi = (t) => td(t, { bold: true, color: TEAL });
    const rows = [
      [th('Setting'), th('Code default'), th('Deploy default'), th('Benchmark, 29 Nov'), th('Race, 29 Nov')],
      [td('Cloud Run CPU · memory · concurrency'), same('–'), td('2 vCPU · 2 GiB · 200'), same(), same()],
      [td('Min / max instances', { bold: true }), same('–'), hi('1 / 10'), hi(`${BM.minInstances} / ${BM.maxInstances}`), hi(`${RV.minInstances} / 10`)],
      [td('Connection pool per instance'), td('10'), td('10'), same(), same()],
      [td('Reservation permits (global)', { bold: true }), hi('4'), hi('10'), same('10'), same('10')],
      [td('Lock wait · lease'), td('10 s · 20 s'), same(), same(), same()],
      [td('Permit wait · lease · pool wait'), td('3 s · 15 s · 3 s'), same(), same(), same()],
      [td('Java virtual threads'), td('on'), same(), same(), same()],
      [td('Cloud SQL'), same('–'), td('db-custom-2-7680 · 300 conn. · zonal'), same(), same()],
      [td('Memorystore'), same('–'), td('Basic 1 GB · Redis 7.2 · AUTH'), same(), same()],
      [td('Revision'), same('–'), td('new one per deploy'), td(BM.revision.replace('parking-reservation-', '')), td(RV.revision.replace('parking-reservation-', ''))],
    ];
    slide.addTable(rows, { ...tableOpts(X0, 1.55, CW, [3.3, 1.75, 3.25, 1.95, 1.883]), fontSize: 12, rowH: 0.37 });
    text(slide, `Code default: backend/src/main/resources/application.yaml. Deploy default: infra/gcp/deploy-cloud-run.ps1 (sets pool and permits to 10). Benchmark: evidence/${BM.name}.env.txt; race: evidence/${RV.name}.env.txt. Settings the deploy script does not set are application.yaml defaults, unchanged since the runs. The live service is not shown here: its minimum changes between sessions, so check it with "gcloud run services describe" before quoting it.`, { x: X0, y: 5.95, w: CW, h: 0.8, fontSize: 11, color: GRAY });
  }

  // E2 security and deployment
  {
    const slide = appendixSlide('s06');
    text(slide, 'Security layers', { x: X0, y: 1.65, w: 5.9, h: 0.4, fontSize: 20, bold: true });
    const sec = [
      ['FaNetworkWired', 'Private networking', 'Private IPs only; database TLS-only; Redis AUTH, no TLS yet.'],
      ['FaKey', 'Secrets outside the code', 'Secret Manager values, read when each instance starts.'],
      ['FaLock', 'Passwords: BCrypt + Cloud KMS', 'The BCrypt hash is encrypted with a KMS key.'],
      ['FaUserShield', 'Stateless JWT, 12 hours', 'Logins stay off the 8 PM hot path.'],
      ['FaShieldAlt', 'Least privilege', 'One runtime service account; no secrets in logs.'],
    ];
    for (const [i, [ic, head, body]] of sec.entries()) {
      const y = 2.22 + i * 0.88;
      await iconCircle(slide, X0, y, 0.55, ic);
      text(slide, head, { x: X0 + 0.75, y: y - 0.02, w: 5.2, h: 0.32, fontSize: 15, bold: true });
      text(slide, body, { x: X0 + 0.75, y: y + 0.3, w: 5.2, h: 0.32, fontSize: 13, color: SLATE });
    }
    card(slide, 6.95, 1.6, XR - 6.95, 5.1, { fill: CREAM });
    text(slide, 'One deploy script', { x: 7.25, y: 1.75, w: 5.2, h: 0.4, fontSize: 20, bold: true });
    const steps = [
      'Check quotas, Redis and the connection budget',
      `Run ${EV.tests.unit} unit + ${EV.tests.integration} integration tests`,
      'gcloud run deploy --source (Cloud Build)',
      'New version starts; schema migrates (Flyway)',
      'After the script (manual): smoke test',
      'Rollback (manual): move traffic back',
    ];
    slide.addShape(S.LINE, { x: 7.46, y: 2.55, w: 0, h: 3.6, line: { color: SEA, width: 2 } });
    steps.forEach((s, i) => {
      const y = 2.3 + i * 0.72;
      badge(slide, 7.25, y, 0.42, i + 1, i >= 4 ? STEEL : TEAL, WHITE, 13);
      text(slide, s, { x: 7.85, y: y + 0.04, w: 4.75, h: 0.36, fontSize: 14 });
    });
  }

  // E3 scaling and cost
  {
    const slide = appendixSlide('s11');
    const w = 3.84, gap = (CW - 3 * w) / 2, y = 1.7, h = 4.95;
    const xs = [0, 1, 2].map((i) => X0 + i * (w + gap));
    card(slide, xs[0], y, w, h);
    await iconCircle(slide, xs[0] + 0.25, y + 0.25, 0.55, 'FaServer');
    text(slide, 'Cloud Run autoscaling', { x: xs[0] + 0.95, y: y + 0.33, w: 2.8, h: 0.4, fontSize: 16, bold: true });
    text(slide, bulletRuns(['2 vCPU · 2 GiB per instance', 'Up to 200 requests at once each', 'max 10 (quota: 20 vCPU); min 3 in the benchmark', 'CPU billed only while serving']), { x: xs[0] + 0.25, y: y + 1.0, w: w - 0.5, h: 1.9, fontSize: 14, paraSpaceAfter: 8 });
    text(slide, BM.instances.replace(/ -> /g, '→'), { x: xs[0] + 0.25, y: y + 3.1, w: w - 0.5, h: 0.75, fontSize: 36, bold: true, color: TEAL, fontFace: '+mj-lt' });
    text(slide, `instances in the 1,500 req/s benchmark. Scale-up minute: CPU p99 ${BM.scaleUpMinute.cpuP99Pct}%, ${BM.scaleUpMinute.concurrencyP99} of 200 requests per instance`, { x: xs[0] + 0.25, y: y + 3.85, w: w - 0.5, h: 0.95, fontSize: 13, color: SLATE });
    card(slide, xs[1], y, w, h);
    await iconCircle(slide, xs[1] + 0.25, y + 0.25, 0.55, 'FaDatabase');
    text(slide, 'Connection budget', { x: xs[1] + 0.95, y: y + 0.33, w: 2.8, h: 0.4, fontSize: 16, bold: true });
    const rows = [['10 instances × 10 connections', '100'], ['× 2 while two revisions overlap', '200'], ['+ 10 for admin tools', '210']];
    rows.forEach(([l, v], i) => {
      text(slide, l, { x: xs[1] + 0.25, y: y + 1.0 + i * 0.45, w: 2.65, h: 0.4, fontSize: 14 });
      text(slide, v, { x: xs[1] + 2.9, y: y + 1.0 + i * 0.45, w: 0.7, h: 0.4, fontSize: 14, bold: true, align: 'right' });
    });
    const bx = xs[1] + 0.25, bw = w - 0.5, by = y + 2.55;
    slide.addShape(S.RECTANGLE, { x: bx, y: by, w: bw, h: 0.42, fill: { color: WHITE }, line: { color: GRAY, width: 1 }, objectName: 'budget-300' });
    slide.addShape(S.RECTANGLE, { x: bx, y: by, w: bw * 200 / 300, h: 0.42, fill: { color: TEAL }, line: noLine(), objectName: 'budget-app-200' });
    slide.addShape(S.RECTANGLE, { x: bx + bw * 200 / 300, y: by, w: bw * 10 / 300, h: 0.42, fill: { color: STEEL }, line: noLine(), objectName: 'budget-admin-10' });
    text(slide, 'app 200 · admin 10 · free 90 (of 300)', { x: bx, y: by + 0.5, w: bw, h: 0.35, fontSize: 13, bold: true });
    text(slide, `Benchmark peak: ${BM.sqlConnectionsPeak} connections, ${BM.sqlCpuPeakPct}% CPU`, { x: bx, y: by + 0.95, w: bw, h: 0.35, fontSize: 13, color: SLATE });
    text(slide, 'Today the quota (max 10) binds first; the budget would bind at 15 instances. The deploy script checks it.', { x: bx, y: by + 1.35, w: bw, h: 0.75, fontSize: 13, color: SLATE, italic: true });
    card(slide, xs[2], y, w, h);
    await iconCircle(slide, xs[2] + 0.25, y + 0.25, 0.55, 'FaMoneyBillWave');
    text(slide, 'Cost (list prices)', { x: xs[2] + 0.95, y: y + 0.33, w: 2.8, h: 0.4, fontSize: 16, bold: true });
    const cost = EV.cost;
    const cr = [['Cloud SQL 2 vCPU', `~$${cost.cloudSql}`], ['Memorystore 1 GB', `~$${cost.redis}`], ['Cloud Run, min 1', `~$${cost.cloudRunMin1}`], ['Per month, min 1', `~$${cost.totalStanding}`]];
    cr.forEach(([l, v], i) => {
      const last = i === cr.length - 1;
      text(slide, l, { x: xs[2] + 0.25, y: y + 1.0 + i * 0.45, w: 2.3, h: 0.4, fontSize: 14, bold: last });
      text(slide, v, { x: xs[2] + 2.55, y: y + 1.0 + i * 0.45, w: 1.05, h: 0.4, fontSize: 14, bold: true, align: 'right', color: last ? TEAL : NAVY });
    });
    slide.addShape(S.LINE, { x: xs[2] + 0.25, y: y + 2.3, w: w - 0.5, h: 0, line: { color: GRAY, width: 0.75 } });
    text(slide, 'One load-test hour: ~$2–3', { x: xs[2] + 0.25, y: y + 2.95, w: w - 0.5, h: 0.35, fontSize: 13 });
    text(slide, `At min 3, as in the benchmark: ~$${cost.totalStanding + cost.min3ExtraEstimate}/month (my estimate). So min 1, and raise it only around 20:00.`, { x: xs[2] + 0.25, y: y + 3.4, w: w - 0.5, h: 0.95, fontSize: 13, bold: true, color: CORAL });
    text(slide, 'Excl. VMs (load-test VM ~$0.24/h), logs, registry.\nSource: docs/m3-gcp-setup.md', { x: xs[2] + 0.25, y: y + 4.35, w: w - 0.5, h: 0.4, fontSize: 11, color: GRAY });
  }

  // E4 cost table
  {
    const slide = appendixSlide('b10');
    const rows = [
      [th('Resource'), th('Phase 1'), th('M3 (today)'), th('Change')],
      [td('Cloud SQL'), td('db-g1-small ~$36/mo'), td('2 vCPU / 7.5 GB ~$138/mo'), td('+$102/mo')],
      [td('Cloud SQL disk 10 GB + backup'), td('~$2.40/mo'), td('unchanged + ~$0.01'), td('–')],
      [td('Memorystore Basic 1 GB'), td('–'), td('~$47/mo (cannot pause)'), td('+$47/mo')],
      [td('Cloud Run, min 1 idle'), td('~$18/mo'), td('~$37/mo'), td('+$18/mo')],
      [td('Total standing', { bold: true }), td('~$57/mo', { bold: true }), td('~$225/mo', { bold: true, color: TEAL }), td('')],
      [td('Cloud Run during a load test'), td('–'), td('~$0.27/h per busy instance (8 ≈ $2.14/h)'), td('per test hour')],
      [td('Extra idle instances at min 3 (benchmark)', { color: CORAL }), td('–'), td(`≈ 2 × $0.050/h × 730 h ≈ $${EV.cost.min3ExtraEstimate}/mo`, { color: CORAL }), td('my estimate', { color: CORAL })],
    ];
    slide.addTable(rows, { ...tableOpts(X0, 1.6, CW, [3.6, 2.6, 4.1, 1.833]), rowH: 0.5 });
    text(slide, 'Source: docs/m3-gcp-setup.md (list prices, November 2026); not the billing report. Excludes the bastion VM, the load-test VM (~$0.24/h while running), logs and Artifact Registry. The $150/month budget alert (if configured) is below the standing cost.', { x: X0, y: 5.85, w: CW, h: 0.6, fontSize: 12, color: GRAY });
  }

  // ===== F · Requirements and ownership =====
  // F1 requirement verification
  {
    const slide = appendixSlide('reqs');
    const ok = (t = 'Verified') => td(t, { bold: true, color: TEAL, fontSize: 12 });
    const note = (t) => td(t, { bold: true, color: STEEL, fontSize: 12 });
    const r = (id, t, s) => [td(id, { bold: true, fontSize: 12 }), td(t, { fontSize: 12 }), s];
    const business = [
      [th('#', { fontSize: 12 }), th('Business requirement', { fontSize: 12 }), th('Status', { fontSize: 12 })],
      r('R1', '80 spaces, numbered 1–80', ok()),
      r('R2', 'Each space costs $10 per day', ok()),
      r('R3', 'Pay at once; too little balance fails', ok()),
      r('R4', 'No space booked twice on a day', ok()),
      r('R5', 'One space per vehicle per day', ok()),
      r('R6', 'First come, first served, by the backend', ok('Verified · limits')),
      r('R7', 'Opens 20:00 for the next day', note('Verified · B')),
      r('R8', 'Board: 80 spaces, last 3 plate characters', ok()),
      r('R9', 'Deposits by text input, no withdrawal', ok()),
      r('R10', 'Register license plates', ok()),
      r('R11', '1,000 users competing at 20:00', ok()),
    ];
    const tech = [
      [th('#', { fontSize: 12 }), th('Architecture and non-functional', { fontSize: 12 }), th('Status', { fontSize: 12 })],
      r('N1', 'Database-level protection against double booking', ok()),
      r('N2', 'Redis distributed locking (owner-checked unlock)', ok()),
      r('N3', 'Idempotent retries', ok()),
      r('N4', 'Autoscaling for the 20:00 spike', ok()),
      r('N5', 'Database capacity when scaling out', ok()),
      r('N6', '1,500 TPS for 180 seconds', ok()),
      r('N7', 'Passwords encrypted (AES/RSA)', note('Verified · A')),
      r('N8', 'Secure deployment', note('Verified · gap')),
      r('N9', 'One-command deploy with a test gate', ok()),
      r('N10', 'Architecture docs and AI usage log', ok()),
    ];
    const tw = (CW - 0.3) / 2;
    slide.addTable(business, { ...tableOpts(X0, 1.55, tw, [0.6, 3.75, tw - 4.35]), fontSize: 12, rowH: 0.37 });
    slide.addTable(tech, { ...tableOpts(X0 + tw + 0.3, 1.55, tw, [0.6, 3.75, tw - 4.35]), fontSize: 12, rowH: 0.37 });
    text(slide, 'limits = within the documented FCFS limits (B4) · A, B = implemented with a default, awaiting the mentor\'s reading (F2) · gap = Redis has AUTH but no TLS. Evidence for every row: docs/presentation/requirement-verification.md.', { x: X0, y: 6.15, w: CW, h: 0.6, fontSize: 12, color: GRAY });
  }

  // F2 pending decisions
  {
    const slide = appendixSlide('b11');
    const rows = [
      [th(''), th('Question'), th('Current behaviour'), th('If the answer differs')],
      [td('A', { bold: true }), td('Is BCrypt + Cloud KMS encryption of the hash "passwords encrypted with AES/RSA"?'), td('stored = KMS.encrypt(BCrypt(pw), aad = "parking-user:" + username)'), td('Change PasswordCipher / AuthService only')],
      [td('B', { bold: true }), td('Booking window and timezone'), td('20:00 Asia/Ho_Chi_Minh, for tomorrow, until midnight'), td('RESERVATION_OPEN_TIME, RESERVATION_TIMEZONE')],
      [td('C', { bold: true }), td('Strict arrival order or database competition?'), td('Resolved by M3: FIFO per space (Redis fair lock)'), td('–')],
      [td('D', { bold: true }), td('One user, several cars, same day?'), td('Allowed: the limit is per vehicle'), td('Add UNIQUE (user_id, date) in a new migration')],
      [td('E', { bold: true }), td('Cancellation and refunds?'), td('Not supported'), td('New feature')],
    ];
    slide.addTable(rows, { ...tableOpts(X0, 1.6, CW, [0.5, 4.2, 4.0, 3.433]), rowH: 0.72 });
    text(slide, 'Source: docs/decisions.md, "Pending mentor confirmation".', { x: X0, y: 6.2, w: CW, h: 0.4, fontSize: 12, color: GRAY });
  }

  // F3 journey
  {
    const slide = appendixSlide('s07');
    const ms = [
      ['25 NOV', 'M1 · Foundation', 'Scaffold, Docker image, GCP setup, first deploy'],
      ['26 NOV', 'M2 · Features', 'Auth + KMS, cars, wallet, booking, UI; rules in PostgreSQL'],
      ['26 NOV', 'Hardening', 'Safe retries, clear "busy, retry" answers, layered JPA refactor'],
      ['26 NOV', 'M3 · Redis', 'Queue per space, global permits, cache; local load tests'],
      ['27–29 NOV', 'M3 on GCP', 'Memorystore, bigger Cloud SQL; k6 on a VM in GCP: race and benchmark passed'],
    ];
    const w = 2.25, gap = (CW - 5 * w) / 4;
    slide.addShape(S.LINE, { x: X0 + w / 2, y: 1.95, w: CW - w, h: 0, line: { color: TEAL, width: 3 } });
    ms.forEach(([date, head, body], i) => {
      const x = X0 + i * (w + gap);
      slide.addShape(S.OVAL, { x: x + w / 2 - 0.14, y: 1.81, w: 0.28, h: 0.28, fill: { color: i === 4 ? STEEL : TEAL }, line: { color: WHITE, width: 2 } });
      card(slide, x, 2.3, w, 2.05);
      text(slide, date, { x: x + 0.2, y: 2.42, w: w - 0.4, h: 0.3, fontSize: 12, bold: true, color: TEAL });
      text(slide, head, { x: x + 0.2, y: 2.72, w: w - 0.4, h: 0.35, fontSize: 15, bold: true });
      text(slide, body, { x: x + 0.2, y: 3.12, w: w - 0.4, h: 1.15, fontSize: 13, color: SLATE });
    });
    const th_ = EV.testHistory;
    slide.addChart(pres.charts.BAR, [
      { name: 'Unit', labels: th_.labels, values: th_.unit },
      { name: 'Integration', labels: th_.labels, values: th_.integration },
    ], {
      ...chartBase(), x: X0, y: 4.55, w: 6.5, h: 2.2, barDir: 'col', barGrouping: 'stacked',
      title: 'Automated tests at each step (all passing)', chartColors: [HEX.accent1, HEX.accent2],
      showValue: true, dataLabelPosition: 'ctr', dataLabelFontSize: 10, dataLabelColor: HEX.dk1,
      showLegend: true, legendPos: 'r', valAxisHidden: true, valGridLine: { style: 'none' }, barGapWidthPct: 60,
    });
    card(slide, 7.4, 4.55, XR - 7.4, 2.2, { fill: WHITE, line: SEA });
    text(slide, 'Infrastructure evolution', { x: 7.65, y: 4.66, w: 4.8, h: 0.35, fontSize: 15, bold: true });
    text(slide, [
      { text: 'Phase 1 · 26 Nov', options: { bold: true, color: TEAL, breakLine: true } },
      { text: '1 vCPU, max 2 instances; Cloud SQL shared core (50 connections)', options: { breakLine: true } },
    ], { x: 7.65, y: 5.05, w: 4.85, h: 0.7, fontSize: 13 });
    text(slide, [
      { text: 'M3 · 27 Nov', options: { bold: true, color: TEAL, breakLine: true } },
      { text: '2 vCPU, max 10; Cloud SQL 2 vCPU (300 connections); + Memorystore' },
    ], { x: 7.65, y: 5.85, w: 4.85, h: 0.75, fontSize: 13 });
  }

  // F4 AI
  {
    const slide = appendixSlide('s16');
    const cw2 = (CW - 0.3) / 2;
    const cols = [
      ['FaRobot', 'What Claude Code did', ['Plans, test strategy, code reviews', `Backend, Angular UI and ${EV.tests.unit + EV.tests.integration} tests`, 'GCP, deploy and load-test scripts (laptop and VM)', 'Documentation and decision records'], STEEL],
      ['FaUserTie', 'What I did', ['Set limits: no key export, only the health endpoint public, no data reset without approval', 'Reviewed each plan, often in 2–3 revisions', 'Asked for fixes: no secrets in logs, timezone, immutable migrations, atomic registration', 'Ran every GCP command myself'], TEAL],
    ];
    for (const [i, [ic, head, items, col]] of cols.entries()) {
      const x = X0 + i * (cw2 + 0.3);
      card(slide, x, 1.7, cw2, 3.1, { fill: CREAM });
      await iconCircle(slide, x + 0.25, 1.92, 0.6, ic, col);
      text(slide, head, { x: x + 1.05, y: 2.02, w: cw2 - 1.3, h: 0.4, fontSize: 17, bold: true });
      text(slide, bulletRuns(items), { x: x + 0.3, y: 2.7, w: cw2 - 0.6, h: 2.05, fontSize: 14, paraSpaceAfter: 4 });
    }
    card(slide, X0, 4.95, CW, 1.75, { fill: WHITE, line: SEA, shadow: true });
    text(slide, 'Decisions I made along the way', { x: X0 + 0.3, y: 5.07, w: 6, h: 0.35, fontSize: 15, bold: true, color: TEAL });
    const caught = [
      ['FaCloud', 'First deploy at max 12 hit the regional quota: lowered to 10'],
      ['FaTerminal', 'IAP bastion for SQL and Redis access, not the Cloud SQL Data API'],
      ['FaFlask', 'A check that the tests really ran before each deploy'],
      ['FaTachometerAlt', 'Load generator on a VM next to the service, not on my laptop'],
    ];
    const iw = (CW - 0.6) / 4;
    for (const [i, [ic, t]] of caught.entries()) {
      const x = X0 + 0.3 + i * iw;
      await iconCircle(slide, x, 5.6, 0.45, ic, STEEL);
      text(slide, t, { x: x + 0.6, y: 5.55, w: iw - 0.75, h: 0.75, fontSize: 13, valign: 'middle' });
    }
    text(slide, 'Record: docs/ai-log.md', { x: XR - 3.3, y: 6.38, w: 3.1, h: 0.28, fontSize: 11, color: GRAY, align: 'right' });
  }

  // F5 lessons
  {
    const slide = appendixSlide('s17');
    text(slide, 'What I learned', { x: X0, y: 1.65, w: 6, h: 0.4, fontSize: 18, bold: true });
    const lessons = [
      'Put correctness in the database; use Redis only to coordinate.',
      'Measure the measurer: check the load generator in every run.',
      'Scaling out is not instant: running instances carry the first seconds.',
      'Cloud limits shape the design: quotas, an instance limit, connections.',
      'AI makes me fast; evidence makes me right.',
    ];
    lessons.forEach((t, i) => {
      const y = 2.2 + i * 0.88;
      badge(slide, X0, y, 0.48, i + 1, TEAL, WHITE, 15);
      text(slide, t, { x: X0 + 0.7, y: y - 0.02, w: 5.5, h: 0.55, fontSize: 15, valign: 'middle' });
    });
    card(slide, 7.0, 1.65, XR - 7.0, 5.0, { fill: CREAM });
    text(slide, 'Still open, by priority', { x: 7.3, y: 1.8, w: 5, h: 0.4, fontSize: 18, bold: true });
    const open = [
      'No high availability: zonal database, Redis without replica',
      'No per-user rate limiting',
      'App metrics (lock and permit waits) not yet in Cloud Monitoring; no alert policies',
      'Deploys from my laptop: no CI pipeline, all traffic switches at once',
      'Mentor decisions pending: timezone, several cars per user, cancellation, KMS password rule',
      'Cost: min 1 outside 20:00; delete the load-test VM after testing',
    ];
    for (const [i, t] of open.entries()) {
      const y = 2.35 + i * 0.7;
      badge(slide, 7.3, y + 0.02, 0.36, i + 1, AMBER, NAVY, 12);
      text(slide, t, { x: 7.85, y, w: 4.7, h: 0.62, fontSize: 14 });
    }
  }

  if (slideCount !== DECK_ORDER.length) throw new Error(`Built ${slideCount} slides, DECK_ORDER has ${DECK_ORDER.length}`);
  await pres.writeFile({ fileName: OUT });
  await applyTheme(OUT, THEME);
  const notesSlides = await splitNotesParagraphs(OUT);
  writeScript();
  console.log(`wrote ${OUT} (${slideCount} slides: ${MAIN.length} main incl. ${MAIN.filter(isDemo).length} live demo slides, 1 index, ${slideCount - MAIN.length - 1} appendix; ${notesSlides} notes pages split into paragraphs)\nwrote ${SCRIPT_MD}`);
}

// speaking-script.md: the same notes as the PowerPoint, as a document to rehearse with.
function writeScript() {
  const main = scriptEntries.filter((e) => !isAppendix(e.noteId));
  const appx = scriptEntries.filter((e) => isAppendix(e.noteId));
  const demos = main.filter((e) => isDemo(e.noteId));
  const content = main.filter((e) => !isDemo(e.noteId));
  const sum = (list) => list.reduce((acc, e) => acc + toSeconds(e.time), 0);
  const slideSec = sum(content), demoSec = sum(demos), switchSec = demos.length * 2 * SWITCH_SECONDS;
  const list = (ids) => ids.map((id) => `${NUM[id]} (${scriptEntries.find((e) => e.noteId === id).title})`).join(', ');
  const shortenIds = main.filter((e) => e.shorten).map((e) => e.noteId);
  const md = (t) => R(t).replace(/\|/g, '\\|');
  const bullets = (arr) => arr.map((t) => `- ${R(t)}`);
  const qa = (pairs) => pairs.flatMap(([q, a]) => [`- **Q:** ${R(q)}  `, `  **A:** ${R(a)}`]);

  const lines = [
    '# Speaking script',
    '',
    '> Generated from `build/notes.js` by `build/build-deck.js`; the same notes are in the PowerPoint speaker notes (Presenter View).',
    '> Edit `build/notes.js` and rebuild, so the two never drift apart.',
    '',
    `**Target: about 23 minutes including the three live demos and switching, excluding Q&A.** Planned: ${mmss(slideSec)} on the ${content.length} content slides + ${mmss(demoSec)} on the ${demos.length} live demo slides (${demos.map((e) => NUM[e.noteId]).join(', ')}) + ${mmss(switchSec)} for ${demos.length * 2} switches between PowerPoint and the demos ≈ **${mmss(slideSec + demoSec + switchSec)}**. Times are guidance, not strict limits. The appendix (slides ${NUM.aidx}–${DECK_ORDER.length}) is for questions only.`,
    '',
    `- **Priority, keep complete:** slides ${list([...PRIORITY])}.`,
    `- **Can be shortened if running behind:** ${list(shortenIds)}; each note says how.`,
    `- **Spoken time** counts only what is meant to be said: opening, key points, rationale and transition; on the demo slides the opening, the "SAY" lines, "while it runs" and the transition, at ${SPOKEN_WPM} words per minute. "If asked", commands, preparation, expected results and fallbacks are not counted. A demo's target time also covers its actions; each demo adds two switches of about ${SWITCH_SECONDS} s.`,
    '',
    '| # | Slide | Target | Spoken words | Spoken time | Starts at | |',
    '|---|---|---|---|---|---|---|',
  ];
  let clock = 0;
  for (const e of main) {
    const words = wordCount(spoken(e.noteId, e));
    const demo = isDemo(e.noteId);
    const flag = demo ? `live demo${e.shorten ? ', can be shortened' : ''}` : PRIORITY.has(e.noteId) ? 'priority' : e.shorten ? 'can be shortened' : '';
    lines.push(`| ${NUM[e.noteId]} | ${demo ? '**' : ''}${md(e.title || 'Title')}${demo ? '**' : ''} | ${e.time} | ${words} | ${mmss(words / SPOKEN_WPM * 60)} | ${mmss(clock)} | ${flag} |`);
    clock += toSeconds(e.time) + (demo ? 2 * SWITCH_SECONDS : 0);
  }
  lines.push(`| | **End** | | | | ${mmss(clock)} | |`, '');

  for (const e of main) {
    const demo = isDemo(e.noteId);
    const kind = demo ? ' · live demo' : PRIORITY.has(e.noteId) ? ' · priority' : e.shorten ? ' · can be shortened' : '';
    lines.push(`## ${NUM[e.noteId]}. ${e.title || 'Parking Space Reservation System'}  (${e.time}${kind})`, '');
    if (e.shorten) lines.push(`*If running behind:* ${R(e.shorten)}`, '');
    if (demo) {
      lines.push('**Prepare before the talk (not spoken):**', '', ...bullets(e.prep), '');
      lines.push(`**Opening (on the demo slide, then switch):** ${R(e.open)}`, '', '**Demo sequence:**', '');
      e.steps.forEach((st, k) => {
        lines.push(`${k + 1}. **Do:** ${R(st.do)}${st.see ? `  \n   **See:** ${R(st.see)}` : ''}${st.say ? `  \n   **Say:** ${R(st.say)}` : ''}`);
      });
      lines.push('');
      if (e.commands) {
        lines.push('**Commands (copy exactly):**', '', '```powershell');
        e.commands.forEach(([label, cmd]) => lines.push(`# ${label}`, cmd));
        lines.push('```', '');
      }
      if (e.waiting) lines.push('**While it runs (say):**', '', ...bullets(e.waiting), '');
      if (e.expect) lines.push(`**Expected result:** ${R(e.expect)}`, '');
      lines.push('**Fallback (not spoken):**', '', ...bullets(e.fallback), '');
      lines.push(`**Back to PowerPoint:** ${R(e.back)}`, '', `**Transition:** ${R(e.next)}`, '');
    } else {
      lines.push(`**Opening:** ${R(e.open)}`, '');
      if (e.points) lines.push('**Key points:**', '', ...bullets(e.points), '');
      if (e.why) lines.push('**Rationale and trade-offs:**', '', ...bullets(e.why), '');
      lines.push(`**Transition:** ${R(e.next)}`, '');
      if (e.tip) lines.push(`*Presenter tip:* ${R(e.tip)}`, '');
    }
    if (e.qa) lines.push('#### If asked — not part of the main talk', '', ...qa(e.qa), '');
  }

  lines.push('## Appendix (questions only)', '');
  for (const g of APPENDIX) lines.push(`- **${g.key} · ${g.name}:** ${g.items.map(([id]) => `${APX[id].label} ${APX[id].short} (slide ${NUM[id]})`).join(' · ')}`);
  lines.push('');
  for (const e of appx) {
    if (e.noteId === 'aidx') continue;
    lines.push(`### ${APX[e.noteId].label} · slide ${NUM[e.noteId]}. ${e.title}`, '', `*Use when asked:* ${R(e.use)}`, '', ...bullets(e.points || []), '');
    if (e.qa) lines.push(...qa(e.qa), '');
  }
  fs.writeFileSync(SCRIPT_MD, lines.join('\n'), 'utf8');
}

build().catch((err) => { console.error(err); process.exit(1); });
