// Builds docs/presentation/parking-presentation.pptx (editable, 16:9) with pptxgenjs.
// Run through build.sh, which sets NODE_PATH to the isolated packages in %USERPROFILE%\.claude-skill-deps.
// Numbers come from evidence.json; speaker notes from notes.js. Also writes speaking-script.md.
'use strict';

const path = require('path');
const fs = require('fs');
const PptxGenJS = require('pptxgenjs');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const sharp = require('sharp');
const fa = require('react-icons/fa');

const HERE = __dirname;
const ROOT = path.resolve(HERE, '..', '..', '..');
const { applyTheme } = require(path.join(ROOT, '.claude', 'skills', 'pptx', 'scripts', 'apply_theme.js'));
const EV = require('./evidence.json');
const NOTES = require('./notes.js');

// DECK_OUT: write a QA copy elsewhere (e.g. while the deck is open in PowerPoint).
const OUT = process.env.DECK_OUT ? path.resolve(process.env.DECK_OUT) : path.resolve(HERE, '..', 'parking-presentation.pptx');
const SCRIPT_MD = path.resolve(HERE, '..', 'speaking-script.md');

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
  title: 'SECTION_DARK',
  background: { color: NAVY },
  objects: [
    { placeholder: { options: { name: 'kicker', type: 'body', x: X0, y: 0.55, w: CW, h: 0.4, fontSize: 14, bold: true, color: SEA, margin: 0, valign: 'top' }, text: '' } },
    { placeholder: { options: { name: 'title', type: 'title', x: X0, y: 0.95, w: CW, h: 0.95, fontSize: 38, bold: true, color: WHITE, margin: 0, valign: 'top', align: 'left' }, text: '' } },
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
contentLayout('BACKUP', 'Backup slide · for questions', STEEL);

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
function chip(slide, x, y, w, h, label, fill, color = WHITE, fontSize = 13) {
  slide.addText(label, { shape: S.ROUNDED_RECTANGLE, rectRadius: 0.08, x, y, w, h, fill: { color: fill }, line: noLine(), color, bold: true, fontSize, align: 'left', valign: 'middle', margin: 8 });
}
function newSlide(layout, section, kicker, title, noteId) {
  const slide = pres.addSlide({ masterName: layout, sectionTitle: section });
  if (kicker) slide.addText(kicker, { placeholder: 'kicker' });
  if (title) slide.addText(title, { placeholder: 'title' });
  const n = NOTES[noteId];
  if (!n) throw new Error(`No notes for ${noteId}`);
  slide.addNotes(notesText(noteId, n));
  scriptEntries.push({ noteId, kicker, title: title || '', ...n });
  return slide;
}
const scriptEntries = [];

// ---------- speaker notes ----------
// Rendered as plain text, one line per paragraph (splitNotesParagraphs() turns the lines into real <a:p> paragraphs
// after the file is written). Spoken parts are marked "· say"; operational parts are in [brackets] and never spoken.
const PRIORITY = new Set(['s08', 's09', 's10', 'race', 's11', 's13']); // keep complete even when running behind
const SPOKEN_WPM = 130;
const isBackup = (id) => /^b\d/.test(id);
const isDemo = (id) => /^d\d/.test(id);
const bullet = (t) => `• ${t}`;

function spokenText(n) {
  return [n.open, ...(n.points || []), ...(n.details || []), ...(n.steps || []).map((s) => s.say || ''), ...(n.waiting || []), n.next]
    .filter(Boolean).join(' ');
}
const wordCount = (t) => t.split(/\s+/).filter(Boolean).length;
const mmss = (sec) => `${Math.floor(sec / 60)}:${String(Math.round(sec % 60)).padStart(2, '0')}`;
const toSeconds = (t) => { const m = /^(\d+):(\d+)$/.exec(t || ''); return m ? +m[1] * 60 + +m[2] : 0; };

function notesText(id, n) {
  const out = [];
  const section = (head, lines) => { if (lines && lines.length) out.push('', head, ...lines); };
  const qaLines = (pairs) => pairs.flatMap(([q, a], i) => [...(i ? [''] : []), `Q: ${q}`, `A: ${a}`]);

  if (isBackup(id)) {
    out.push('BACKUP SLIDE — for questions only, not part of the main talk');
    section('USE WHEN ASKED', [n.use]);
    section('ANSWER · say', (n.points || []).map(bullet));
    if (n.qa) section('FOLLOW-UPS — IF ASKED', qaLines(n.qa));
    section('[BACK — not spoken]', ['Type 18 and press Enter to return to the summary slide.']);
    return out.join('\n');
  }

  const tag = PRIORITY.has(id) ? ' · PRIORITY: keep complete' : n.shorten ? ' · CAN BE SHORTENED' : '';
  out.push(`TARGET TIME  ${n.time}${isDemo(id) ? ' including the demo actions' : ''} (guidance, not a strict limit)${tag}`);
  if (n.shorten) out.push(`[If running behind] ${n.shorten}`);
  if (n.prep) section('[PREPARE BEFORE THE TALK — not spoken]', n.prep.map(bullet));
  section('OPENING · say', [n.open]);
  if (n.steps) {
    const lines = [];
    n.steps.forEach((s, i) => {
      if (i) lines.push('');
      lines.push(`${i + 1}. [DO] ${s.do}`);
      if (s.see) lines.push(`    → [SEE] ${s.see}`);
      if (s.say) lines.push(`    → SAY: ${s.say}`);
    });
    section('DEMO SEQUENCE', lines);
  }
  if (n.commands) section('[COMMANDS — copy exactly, not spoken]', n.commands.flatMap(([label, cmd], i) => [...(i ? [''] : []), `${label}:`, cmd]));
  if (n.waiting) section('WHILE IT RUNS · say', n.waiting.map(bullet));
  if (n.expect) section('[EXPECTED RESULT]', [n.expect]);
  section('KEY POINTS · say', (n.points || []).map(bullet));
  section('EMPHASIZE · say', (n.details || []).map(bullet));
  if (n.fallback) section('[FALLBACK — not spoken]', n.fallback.map(bullet));
  if (n.back) section('[BACK TO POWERPOINT]', [n.back]);
  section('TRANSITION · say', [n.next]);
  if (n.tip) section('[PRESENTER TIP — not spoken]', [n.tip]);
  if (n.qa) {
    out.push('', '────────────────────────────────────────');
    section('IF ASKED — NOT PART OF THE MAIN TALK', qaLines(n.qa));
  }
  return out.join('\n');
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
    const [, head, rPr, text, endPr, tail] = m;
    const paras = text.split(/\r?\n/).map((line) => (line === '' ? `<a:p>${endPr}</a:p>` : `<a:p><a:r>${rPr}<a:t>${line}</a:t></a:r>${endPr}</a:p>`)).join('');
    // A replacer function: the notes contain "$" (e.g. "$10.00"), which a replacement string would treat as "$1".
    zip.file(name, xml.replace(body, () => `${head}${paras}${tail}`));
  }
  // Folder entries ("ppt/slides/") are not parts; JSZip re-creates them on load. Remove them, as apply_theme.js does.
  for (const f of Object.keys(zip.files)) if (zip.files[f].dir) delete zip.files[f];
  fs.writeFileSync(file, await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }));
  return names.length;
}

// Four step cards on a dark demo slide.
async function demoSlide(section, kicker, title, steps, caption, noteId) {
  const slide = newSlide('SECTION_DARK', section, kicker, title, noteId);
  const w = 2.85, gap = (CW - 4 * w) / 3, y = 2.25, h = 2.75;
  steps.forEach(([head, body], i) => {
    const x = X0 + i * (w + gap);
    card(slide, x, y, w, h, { fill: SLATE });
    badge(slide, x + 0.25, y + 0.25, 0.55, i + 1, TEAL, WHITE, 18);
    text(slide, head, { x: x + 0.25, y: y + 0.98, w: w - 0.5, h: 0.62, fontSize: 18, bold: true, color: WHITE, valign: 'bottom' });
    text(slide, body, { x: x + 0.25, y: y + 1.72, w: w - 0.5, h: 0.95, fontSize: 14, color: SEA });
  });
  await iconCircle(slide, X0, 5.5, 0.5, 'FaLifeRing', SLATE, HEX.accent2);
  text(slide, caption, { x: X0 + 0.7, y: 5.5, w: CW - 0.7, h: 0.9, fontSize: 14, color: WHITE, valign: 'middle' });
  return slide;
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
  pres.addSection({ title: 'Introduction' });
  // 1. Title
  {
    const slide = newSlide('TITLE_DARK', 'Introduction', null, null, 's01');
    slide.addText('Parking Space Reservation System', { placeholder: 'title' });
    slide.addText('Fair first-come, first-served booking at 8 PM on Google Cloud', { placeholder: 'body' });
    text(slide, 'Probation project review  ·  Henry Tran  ·  November 2026', { x: 0.7, y: 5.55, w: 7.4, h: 0.4, fontSize: 16, color: WHITE });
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
    text(slide, '80 spaces  ·  1,000 drivers  ·  20:00', { x: gx, y: gy + 8 * (cell + g) + 0.1, w: 10 * cell + 9 * g, h: 0.35, fontSize: 13, color: SEA, align: 'center' });
  }

  // 2. Problem
  {
    const slide = newSlide('CONTENT', 'Introduction', '01 · THE PROBLEM', '1,000 drivers, 80 spaces, one moment', 's02');
    const stats = [['80', 'parking spaces · $10 per day'], ['1,000', 'users compete when booking opens'], ['20:00', 'booking opens daily for tomorrow']];
    const w = 3.84, gap = (CW - 3 * w) / 2;
    stats.forEach(([big, label], i) => {
      const x = X0 + i * (w + gap);
      card(slide, x, 1.7, w, 1.45);
      text(slide, big, { x: x + 0.3, y: 1.82, w: w - 0.6, h: 0.75, fontSize: 44, bold: true, color: TEAL, fontFace: '+mj-lt' });
      text(slide, label, { x: x + 0.3, y: 2.6, w: w - 0.6, h: 0.4, fontSize: 15, color: SLATE });
    });
    text(slide, 'The backend must guarantee', { x: X0, y: 3.42, w: CW, h: 0.4, fontSize: 18, bold: true });
    const rules = [
      ['FaBan', 'No double booking', 'A space is sold at most once per day, even during the burst.'],
      ['FaCar', 'One space per vehicle', 'Each vehicle holds at most one space per day.'],
      ['FaWallet', 'Pay exactly once', '$10 is taken at booking. Too little balance means no booking.'],
      ['FaListOl', 'First come, first served', 'The backend decides the order, not the browser.'],
    ];
    const rw = 2.85, rg = (CW - 4 * rw) / 3;
    for (const [i, [ic, head, body]] of rules.entries()) {
      const x = X0 + i * (rw + rg);
      card(slide, x, 3.9, rw, 2.75, { fill: WHITE, line: SEA, shadow: true });
      await iconCircle(slide, x + 0.25, 4.15, 0.62, ic);
      text(slide, head, { x: x + 0.25, y: 4.95, w: rw - 0.5, h: 0.45, fontSize: 17, bold: true });
      text(slide, body, { x: x + 0.25, y: 5.42, w: rw - 0.5, h: 1.1, fontSize: 14, color: SLATE });
    }
  }

  pres.addSection({ title: 'Architecture' });
  // 4. High-level architecture
  {
    const slide = newSlide('CONTENT', 'Architecture', '02 · ARCHITECTURE', 'One container, one source of truth', 's04');
    // Browser
    card(slide, X0, 2.45, 2.35, 1.35, { shadow: true });
    await iconCircle(slide, X0 + 0.2, 2.87, 0.5, 'FaDesktop');
    text(slide, 'Browser', { x: X0 + 0.85, y: 2.72, w: 1.4, h: 0.35, fontSize: 16, bold: true });
    text(slide, 'Angular app', { x: X0 + 0.85, y: 3.1, w: 1.4, h: 0.5, fontSize: 13, color: SLATE });
    arrow(slide, X0 + 2.4, 3.12, 0.55, 0);
    text(slide, 'HTTPS', { x: X0 + 2.3, y: 2.72, w: 0.8, h: 0.3, fontSize: 12, color: GRAY, align: 'center' });
    // Container
    card(slide, 3.6, 1.75, 4.45, 2.75, { fill: WHITE, line: TEAL, lineWidth: 1.75 });
    text(slide, 'Cloud Run container · Java 21', { x: 3.85, y: 1.88, w: 4.0, h: 0.4, fontSize: 15, bold: true, color: TEAL });
    slide.addText([{ text: 'Angular static files', options: { bold: true, breakLine: true } }, { text: 'served by Spring Boot', options: { fontSize: 12, color: SLATE } }],
      { shape: S.ROUNDED_RECTANGLE, rectRadius: 0.06, x: 3.85, y: 2.32, w: 3.95, h: 0.62, fill: { color: CREAM }, line: noLine(), fontSize: 14, color: NAVY, margin: 5, valign: 'middle' });
    slide.addText([{ text: 'Spring Boot REST API', options: { bold: true, breakLine: true } }, { text: 'business rules · login tokens', options: { fontSize: 12, color: SLATE } }],
      { shape: S.ROUNDED_RECTANGLE, rectRadius: 0.06, x: 3.85, y: 3.02, w: 3.95, h: 0.62, fill: { color: CREAM }, line: noLine(), fontSize: 14, color: NAVY, margin: 5, valign: 'middle' });
    slide.addText([{ text: 'Memory cache (each instance)', options: { bold: true, breakLine: true } }, { text: 'space ids · car owners · sold-out day', options: { fontSize: 12, color: SLATE } }],
      { shape: S.ROUNDED_RECTANGLE, rectRadius: 0.06, x: 3.85, y: 3.72, w: 3.95, h: 0.62, fill: { color: WHITE }, line: { color: SEA, width: 1.25, dashType: 'dash' }, fontSize: 14, color: NAVY, margin: 5, valign: 'middle' });
    // Data stores
    arrow(slide, 8.08, 2.4, 0.55, 0);
    arrow(slide, 8.08, 3.85, 0.55, 0, { dash: 'dash' });
    card(slide, 8.68, 1.75, XR - 8.68, 1.3, { fill: TEAL, shadow: true });
    await iconCircle(slide, 8.9, 2.12, 0.55, 'FaDatabase', SLATE);
    text(slide, 'PostgreSQL', { x: 9.6, y: 1.95, w: 2.9, h: 0.38, fontSize: 17, bold: true, color: WHITE });
    text(slide, 'Source of truth: constraints decide every booking', { x: 9.6, y: 2.35, w: 3.0, h: 0.6, fontSize: 13, color: WHITE });
    card(slide, 8.68, 3.2, XR - 8.68, 1.3, { fill: WHITE, line: SEA, lineWidth: 1.75, dash: 'dash' });
    await iconCircle(slide, 8.9, 3.57, 0.55, 'FaStream');
    text(slide, 'Redis', { x: 9.6, y: 3.4, w: 2.9, h: 0.38, fontSize: 17, bold: true });
    text(slide, 'Helper only: coordinates the servers (slide 8)', { x: 9.6, y: 3.8, w: 3.0, h: 0.6, fontSize: 13, color: SLATE });
    // Why row
    const why = [
      ['Why one container?', 'One URL, no CORS setup, one deploy command.'],
      ['Why the database decides', 'Constraints stay correct with any number of instances.'],
      ['Why Redis only coordinates', 'If Redis fails, bookings pause with 503. They never go wrong.'],
    ];
    const w = 3.84, gap = (CW - 3 * w) / 2;
    why.forEach(([head, body], i) => {
      const x = X0 + i * (w + gap);
      card(slide, x, 4.95, w, 1.7);
      text(slide, head, { x: x + 0.3, y: 5.12, w: w - 0.6, h: 0.4, fontSize: 16, bold: true, color: TEAL });
      text(slide, body, { x: x + 0.3, y: 5.55, w: w - 0.6, h: 0.95, fontSize: 14 });
    });
  }

  pres.addSection({ title: 'Demo 1' });
  // Demo 1
  await demoSlide('Demo 1', 'LIVE DEMO 1  ·  ABOUT 3 MINUTES', 'Reserve a parking space', [
    ['Register and log in', 'A new account. The board shows all 80 spaces for tomorrow.'],
    ['Add a car, deposit $15', 'The plate is normalized and must be unique.'],
    ['Reserve a green space', '$10 is taken at once. The space shows the last 3 plate characters.'],
    ['Try to break the rules', 'A space just taken, same car twice, too little money: rejected, no charge.'],
  ], 'If the live site is unreachable: run the same demo on the local app (demo-guide.md, Demo 1 fallback).', 'd1');

  pres.addSection({ title: 'Design' });
  // 7. Journey
  {
    const slide = newSlide('CONTENT', 'Design', '03 · DEVELOPMENT JOURNEY', 'Correctness first, then scale', 's07');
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

  // 8. Challenge
  {
    const slide = newSlide('CONTENT', 'Design', '04 · THE CORE CHALLENGE', 'Two clicks, one space', 's08');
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
      ['FaCheckCircle', 'Correctness', 'Never double-book; charge exactly once.', 'Layer 1 · PostgreSQL', TEAL],
      ['FaListOl', 'Fairness', 'First come, first served for each space.', 'Layer 2 · Redis', STEEL],
      ['FaTachometerAlt', 'Capacity', 'Stay responsive during the burst.', 'Layer 2 + autoscaling', AMBER],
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

  pres.addSection({ title: 'Concurrency' });
  // 9. Layer 1
  {
    const slide = newSlide('CONTENT', 'Concurrency', '04 · CONCURRENCY', 'Layer 1: PostgreSQL decides who wins', 's09');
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

  // 10. Layer 2
  {
    const slide = newSlide('CONTENT', 'Concurrency', '04 · CONCURRENCY', 'Layer 2: Redis keeps it fair and calm', 's10');
    const steps = [
      ['Time window', 'Before 20:00 → closed. No I/O.'],
      ['Confirmed cache', 'Taken? Answered from Redis, or from instance memory once sold out.'],
      ['Queue per space', 'A "fair lock": first in, first out, shared by all servers. Wait ≤ 10 s.'],
      ['10 permits', 'Like 10 cashier desks: at most 10 bookings at once. Wait ≤ 3 s.'],
      ['PostgreSQL', 'Layer 1 decides the winner.'],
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

  pres.addSection({ title: 'Demo 2' });
  // Demo 2
  await demoSlide('Demo 2', 'LIVE DEMO 2  ·  ABOUT 2.5 MINUTES', 'The 8 PM race: 1,000 users on my laptop', [
    ['Fresh app and database', 'Same code as on GCP; booking window open for the demo.'],
    ['1,000 virtual drivers', 'Each registers, deposits $10 and adds a car (k6).'],
    ['Everyone clicks at once', 'Random spaces; a loser retries a free one, up to 5 times.'],
    ['Check the result', 'Exactly 80 winners. Audit SQL: 0 violations.'],
  ], 'Rehearsed 28 Nov with 10 permits, as on GCP: 80 won · 0 unexpected · p95 1.40 s · audit 0 violations. Fallback: recorded output.', 'd2');

  pres.addSection({ title: 'Race on GCP' });
  // B12 race detail
  {
    const r = EV.raceVm;
    const slide = newSlide('CONTENT', 'Race on GCP', '05 · RACE ON GOOGLE CLOUD', 'The 1,000-user race on GCP: passed', 'race');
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
      text(slide, items.map((t, k) => ({ text: t, options: { bullet: true, breakLine: k < items.length - 1 } })), { x: x + 0.25, y: 2.5, w: w - 0.5, h: 2.3, fontSize: 13, paraSpaceAfter: 8 });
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

  pres.addSection({ title: 'Google Cloud' });
  // 5. GCP architecture: the whole system in one picture, with four numbered flows.
  {
    const slide = newSlide('CONTENT', 'Google Cloud', '06 · GOOGLE CLOUD', 'Everything on Google Cloud', 's05');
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

  // 6. Security and deployment
  {
    const slide = newSlide('CONTENT', 'Google Cloud', '06 · GOOGLE CLOUD', 'Security and one-command deployment', 's06');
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

  pres.addSection({ title: 'Scale and cost' });
  // 11. Scaling and cost
  {
    const slide = newSlide('CONTENT', 'Scale and cost', '07 · AUTOSCALING · CAPACITY · COST', 'What limits scale, and what it costs', 's11');
    const w = 3.84, gap = (CW - 3 * w) / 2, y = 1.7, h = 4.95;
    const xs = [0, 1, 2].map((i) => X0 + i * (w + gap));
    // Column 1
    card(slide, xs[0], y, w, h);
    await iconCircle(slide, xs[0] + 0.25, y + 0.25, 0.55, 'FaServer');
    text(slide, 'Cloud Run autoscaling', { x: xs[0] + 0.95, y: y + 0.33, w: 2.8, h: 0.4, fontSize: 16, bold: true });
    text(slide, [
      { text: '2 vCPU · 2 GiB per instance', options: { bullet: true, breakLine: true } },
      { text: 'Up to 200 requests at once each', options: { bullet: true, breakLine: true } },
      { text: 'max 10 (quota: 20 vCPU); min 3 in the benchmark', options: { bullet: true, breakLine: true } },
      { text: 'CPU billed only while serving', options: { bullet: true } },
    ], { x: xs[0] + 0.25, y: y + 1.0, w: w - 0.5, h: 1.9, fontSize: 14, paraSpaceAfter: 8 });
    const bm = EV.vm.benchmark;
    text(slide, bm.instances.replace(/ -> /g, '→'), { x: xs[0] + 0.25, y: y + 3.1, w: w - 0.5, h: 0.75, fontSize: 36, bold: true, color: TEAL, fontFace: '+mj-lt' });
    text(slide, `instances in the 1,500 req/s benchmark. Scale-up minute: CPU p99 ${bm.scaleUpMinute.cpuP99Pct}%, ${bm.scaleUpMinute.concurrencyP99} of 200 requests per instance`, { x: xs[0] + 0.25, y: y + 3.85, w: w - 0.5, h: 0.95, fontSize: 13, color: SLATE });
    // Column 2: connection budget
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
    text(slide, `Benchmark peak: ${EV.vm.benchmark.sqlConnectionsPeak} connections, ${EV.vm.benchmark.sqlCpuPeakPct}% CPU`, { x: bx, y: by + 0.95, w: bw, h: 0.35, fontSize: 13, color: SLATE });
    text(slide, 'Today the quota (max 10) binds first; the budget would bind at 15 instances. The deploy script checks it.', { x: bx, y: by + 1.35, w: bw, h: 0.75, fontSize: 13, color: SLATE, italic: true });
    // Column 3: cost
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
    text(slide, `One load-test hour: ~$2–3`, { x: xs[2] + 0.25, y: y + 2.95, w: w - 0.5, h: 0.35, fontSize: 13 });
    text(slide, `At min 3, as in the benchmark: ~$${cost.totalStanding + cost.min3ExtraEstimate}/month (my estimate). So min 1, and raise it only around 20:00.`, { x: xs[2] + 0.25, y: y + 3.4, w: w - 0.5, h: 0.95, fontSize: 13, bold: true, color: CORAL });
    text(slide, 'Excl. VMs (load-test VM ~$0.24/h), logs, registry.\nSource: docs/m3-gcp-setup.md', { x: xs[2] + 0.25, y: y + 4.35, w: w - 0.5, h: 0.4, fontSize: 11, color: GRAY });
  }

  pres.addSection({ title: 'Results' });
  // 13. Results
  {
    const r = EV.vm.benchmark;
    const slide = newSlide('CONTENT', 'Results', '08 · RESULTS', '1,500 TPS for 180 seconds — Verified', 's13');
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

  pres.addSection({ title: 'Demo 3' });
  // Demo 3
  await demoSlide('Demo 3', 'LIVE DEMO 3  ·  ABOUT 2 MINUTES', 'GCP Console: the benchmark run', [
    ['Cloud Run revision', '2 vCPU · 2 GiB · concurrency 200 · max 10 · secrets as references.'],
    ['Cloud Run metrics', '29 Nov, 14:52–14:55: instances 3 → 5 → 3 at 1,500 req/s.'],
    ['Cloud SQL insights', `Private IP only; peak ${EV.vm.benchmark.sqlConnectionsPeak} connections and ${EV.vm.benchmark.sqlCpuPeakPct}% CPU.`],
    ['VMs, Redis, secrets', 'lt-k6 and the bastion: no public way in. Private Redis; 3 secret names.'],
  ], 'Fallback: the per-minute monitoring table in evidence/vm-1500-180s-min3.monitoring.txt.', 'd3');

  pres.addSection({ title: 'AI and lessons' });
  // 16. AI
  {
    const slide = newSlide('CONTENT', 'AI and lessons', '09 · AI-ASSISTED DEVELOPMENT', 'AI wrote drafts; I made the decisions', 's16');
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
      text(slide, items.map((t, k) => ({ text: t, options: { bullet: true, breakLine: k < items.length - 1 } })), { x: x + 0.3, y: 2.7, w: cw2 - 0.6, h: 2.05, fontSize: 14, paraSpaceAfter: 4 });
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

  // 17. Lessons
  {
    const slide = newSlide('CONTENT', 'AI and lessons', '10 · LESSONS', 'Lessons, limits and next steps', 's17');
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
      'App metrics (lock and permit waits) not yet in Cloud Monitoring',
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

  // 18. Conclusion
  {
    const slide = newSlide('SECTION_DARK', 'AI and lessons', 'SUMMARY', 'Correct, cloud-native, and verified', 's18');
    const items = [
      ['FaCheckCircle', 'Correct', '0 double bookings and 0 wrong charges in every audited test, race and load run.'],
      ['FaCloud', 'Cloud-native', 'Private networking, managed secrets and KMS, autoscaling Cloud Run.'],
      ['FaTachometerAlt', 'Verified at scale', '1,500 req/s for 180 s with every k6 threshold passed; the 1,000-user race passed.'],
    ];
    const w = 3.84, gap = (CW - 3 * w) / 2;
    for (const [i, [ic, head, body]] of items.entries()) {
      const x = X0 + i * (w + gap);
      card(slide, x, 2.25, w, 2.75, { fill: SLATE });
      await iconCircle(slide, x + 0.3, 2.5, 0.65, ic);
      text(slide, head, { x: x + 0.3, y: 3.35, w: w - 0.6, h: 0.45, fontSize: 20, bold: true, color: WHITE });
      text(slide, body, { x: x + 0.3, y: 3.85, w: w - 0.6, h: 1.05, fontSize: 15, color: SEA });
    }
    text(slide, 'Thank you. Questions?', { x: X0, y: 5.55, w: CW, h: 0.7, fontSize: 30, bold: true, color: WHITE, fontFace: '+mj-lt' });
  }

  pres.addSection({ title: 'Backup' });
  // ---------- backup ----------

  // B1 request flow
  {
    const slide = newSlide('BACKUP', 'Backup', 'BACKUP · CONCURRENCY', 'One reservation request, step by step', 'b01');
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

  // B1b per-instance memory cache
  {
    const slide = newSlide('BACKUP', 'Backup', 'BACKUP · CACHING', 'Three places an answer can come from', 'b14');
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

  // B2 FCFS
  {
    const slide = newSlide('BACKUP', 'Backup', 'BACKUP · CONCURRENCY', 'First come, first served: what is guaranteed', 'b02');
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
      text(slide, items.map((t, k) => ({ text: t, options: { bullet: true, breakLine: k < items.length - 1 } })), { x: x + 0.3, y: 2.4, w: cw2 - 0.6, h: 3.2, fontSize: 14, paraSpaceAfter: 10 });
    });
    text(slide, [
      { text: 'Evidence: ', options: { bold: true, color: NAVY } },
      { text: `${EV.raceVm.fcfsTests.length} integration tests passed on 29 Nov: FIFO across instances for one space; waiters served in arrival order until one can pay; the next in line gets the space when the holder cannot pay; waiters behind a booking are answered without a transaction. The GCP race (slide 10) is consistent with this; request logs alone cannot show the Redis queue order.` },
    ], { x: X0, y: 5.85, w: CW, h: 0.9, fontSize: 12, color: SLATE });
  }

  // B3 failure handling
  {
    const slide = newSlide('BACKUP', 'Backup', 'BACKUP · RELIABILITY', 'When things go wrong', 'b03');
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

  // B4 idempotency
  {
    const slide = newSlide('BACKUP', 'Backup', 'BACKUP · DATA CONSISTENCY', 'Safe retries and double clicks', 'b04');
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
      text(slide, items.map((t, k) => ({ text: t, options: { bullet: true, breakLine: k < items.length - 1 } })), { x: x + 0.3, y: 2.7, w: cw2 - 0.6, h: 2.75, fontSize: 14, paraSpaceAfter: 10 });
    }
  }

  // B5 data model
  {
    const slide = newSlide('BACKUP', 'Backup', 'BACKUP · DATA MODEL', 'Tables and the constraints that matter', 'b05');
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

  // B6 tests
  {
    const slide = newSlide('BACKUP', 'Backup', 'BACKUP · TESTING', `${EV.tests.unit + EV.tests.integration} automated tests, 0 failures`, 'b06');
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
      text(slide, items.map((t, k) => ({ text: t, options: { bullet: true, breakLine: k < items.length - 1 } })), { x: x + 0.3, y: 2.9, w: cw2 - 0.6, h: 2.7, fontSize: 14, paraSpaceAfter: 10 });
    }
    text(slide, `Last runs: unit tests ${EV.tests.unitDate}, integration tests ${EV.tests.integrationDate}, 0 failures (backend/build/test-results). The deploy script runs both suites before every deploy.`, { x: X0, y: 6.3, w: CW, h: 0.4, fontSize: 13, color: SLATE });
  }

  // B7 method
  {
    const slide = newSlide('BACKUP', 'Backup', 'BACKUP · LOAD TESTING', 'How the GCP load tests work', 'b07');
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
    const gen = EV.vm.benchmark.generator;
    text(slide, [
      { text: 'Load generator', options: { bold: true, color: NAVY, breakLine: true } },
      { text: `k6 on VM lt-k6 (n2-standard-4, same region as Cloud Run), driven over IAP SSH; 4,000 virtual users. Its CPU, memory and TCP are checked after each run (bar: below 70%). Benchmark: CPU peak ${gen.machineCpuPeakPct}%, memory ${gen.memoryPeakPct}%, ${gen.tcpRetransAvgPct}% packets resent.`, options: { breakLine: true } },
      { text: ' ', options: { breakLine: true, fontSize: 6 } },
      { text: 'Business rejections (409 space or vehicle taken) are expected answers, not failures. 503 and 429 count as failures.' },
    ], { x: 9.1, y: 4.3, w: XR - 9.1, h: 2.45, fontSize: 12, color: SLATE });
  }

  // B8 the benchmark, minute by minute (Cloud Monitoring)
  {
    const b = EV.vm.benchmark;
    const slide = newSlide('BACKUP', 'Backup', 'BACKUP · RESULTS', 'The benchmark, minute by minute', 'b13');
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

  // B9 tuning history
  {
    const slide = newSlide('BACKUP', 'Backup', 'BACKUP · OPERATIONS', 'What I tuned, and why', 'b09');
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

  // B10 cost
  {
    const slide = newSlide('BACKUP', 'Backup', 'BACKUP · COST', 'Cost at list prices (asia-southeast1)', 'b10');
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

  // B11 pending decisions
  {
    const slide = newSlide('BACKUP', 'Backup', 'BACKUP · REQUIREMENTS', 'Decisions waiting for mentor confirmation', 'b11');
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

  await pres.writeFile({ fileName: OUT });
  await applyTheme(OUT, THEME);
  const notesSlides = await splitNotesParagraphs(OUT);
  writeScript();
  console.log(`wrote ${OUT} (${notesSlides} notes pages split into paragraphs)\nwrote ${SCRIPT_MD}`);
}

// speaking-script.md: the same notes as the PowerPoint, as a document to rehearse with.
function writeScript() {
  const main = scriptEntries.filter((e) => !isBackup(e.noteId));
  const backups = scriptEntries.filter((e) => isBackup(e.noteId));
  const num = (id) => main.findIndex((e) => e.noteId === id) + 1;
  const list = (ids) => ids.map((id) => `${num(id)} (${main[num(id) - 1].title})`).join(', ');
  const planned = main.reduce((s, e) => s + toSeconds(e.time), 0);
  const switches = 90;
  const shortenIds = main.filter((e) => e.shorten).map((e) => e.noteId);
  const md = (t) => t.replace(/\|/g, '\\|');

  const lines = [
    '# Speaking script',
    '',
    '> Generated from `build/notes.js` by `build/build-deck.js`; the same notes are in the PowerPoint speaker notes (Presenter View).',
    '> Edit `build/notes.js` and rebuild, so the two never drift apart.',
    '',
    `**Target: 23 minutes, excluding Q&A.** Planned: ${mmss(planned)} of slides and demos + about 1:30 for six switches between slides and demos ≈ ${mmss(planned + switches)}. Slide times are guidance, not strict limits. Backup slides ${main.length + 1}–${main.length + backups.length} are for questions only.`,
    '',
    `- **Priority, keep complete:** slides ${list([...PRIORITY])}.`,
    `- **Can be shortened if running behind:** slides ${list(shortenIds)}; each note says how.`,
    `- **Spoken time** counts only what is meant to be said (opening, key points, emphasize, transition, the demo "SAY" lines and "while it runs"), at ${SPOKEN_WPM} words per minute. "If asked", commands, preparation, expected results and fallbacks are not counted. For demos the target time also covers the actions.`,
    '',
    '| # | Slide | Target | Spoken words | Spoken time | Starts at | |',
    '|---|---|---|---|---|---|---|',
  ];
  let clock = 0;
  main.forEach((e, i) => {
    const words = wordCount(spokenText(e));
    const flag = PRIORITY.has(e.noteId) ? 'priority' : e.shorten ? 'can be shortened' : isDemo(e.noteId) ? 'live demo' : '';
    lines.push(`| ${i + 1} | ${md(e.title || 'Title')} | ${e.time} | ${words} | ${mmss(words / SPOKEN_WPM * 60)} | ${mmss(clock)} | ${flag} |`);
    clock += toSeconds(e.time);
  });
  lines.push('');

  const bullets = (arr) => arr.map((t) => `- ${t}`);
  const qa = (pairs) => pairs.flatMap(([q, a]) => [`- **Q:** ${q}  `, `  **A:** ${a}`]);
  main.forEach((e, i) => {
    const kind = isDemo(e.noteId) ? ' · live demo' : PRIORITY.has(e.noteId) ? ' · priority' : e.shorten ? ' · can be shortened' : '';
    lines.push(`## ${i + 1}. ${e.title || 'Parking Space Reservation System'}  (${e.time}${kind})`, '');
    if (e.shorten) lines.push(`*If running behind:* ${e.shorten}`, '');
    if (e.prep) lines.push('**Prepare before the talk (not spoken):**', '', ...bullets(e.prep), '');
    lines.push(`**Opening:** ${e.open}`, '');
    if (e.steps) {
      lines.push('**Demo sequence:**', '');
      e.steps.forEach((s, k) => {
        lines.push(`${k + 1}. **Do:** ${s.do}${s.see ? `  \n   **See:** ${s.see}` : ''}${s.say ? `  \n   **Say:** ${s.say}` : ''}`);
      });
      lines.push('');
    }
    if (e.commands) {
      lines.push('**Commands (copy exactly):**', '', '```powershell');
      e.commands.forEach(([label, cmd]) => lines.push(`# ${label}`, cmd));
      lines.push('```', '');
    }
    if (e.waiting) lines.push('**While it runs (say):**', '', ...bullets(e.waiting), '');
    if (e.expect) lines.push(`**Expected result:** ${e.expect}`, '');
    if (e.points) lines.push('**Key points:**', '', ...bullets(e.points), '');
    if (e.details) lines.push('**Emphasize:**', '', ...bullets(e.details), '');
    if (e.fallback) lines.push('**Fallback (not spoken):**', '', ...bullets(e.fallback), '');
    if (e.back) lines.push(`**Back to PowerPoint:** ${e.back}`, '');
    lines.push(`**Transition:** ${e.next}`, '');
    if (e.tip) lines.push(`*Presenter tip:* ${e.tip}`, '');
    if (e.qa) lines.push('#### If asked — not part of the main talk', '', ...qa(e.qa), '');
  });

  lines.push('## Backup slides (questions only)', '');
  backups.forEach((e, j) => {
    lines.push(`### ${main.length + j + 1}. ${e.title}`, '', `*Use when asked:* ${e.use}`, '', ...bullets(e.points || []), '');
    if (e.qa) lines.push(...qa(e.qa), '');
  });
  fs.writeFileSync(SCRIPT_MD, lines.join('\n'), 'utf8');
}

build().catch((err) => { console.error(err); process.exit(1); });
