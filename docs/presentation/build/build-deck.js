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

const OUT = path.resolve(HERE, '..', 'parking-presentation.pptx');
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
  slide.addNotes(`[${n.time}]${n.cue ? `\n(${n.cue})` : ''}\n\n${n.say}`);
  scriptEntries.push({ noteId, kicker, title: title || '', ...n });
  return slide;
}
const scriptEntries = [];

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
  // 1. Title
  pres.addSection({ title: 'Introduction' });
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

  // Demo 1
  pres.addSection({ title: 'Demo 1' });
  await demoSlide('Demo 1', 'LIVE DEMO 1  ·  ABOUT 4 MINUTES', 'Reserve a parking space', [
    ['Register and log in', 'A new account. The board shows all 80 spaces for tomorrow.'],
    ['Add a car, deposit $15', 'The plate is normalized and must be unique.'],
    ['Reserve a green space', '$10 is taken at once. The space shows the last 3 plate characters.'],
    ['Try to break the rules', 'A space just taken, same car twice, too little money: rejected, no charge.'],
  ], 'If the live site is unreachable: run the same demo on the local app (demo-guide.md, Demo 1 fallback).', 'd1');

  // 4. High-level architecture
  pres.addSection({ title: 'Architecture' });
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
      { shape: S.ROUNDED_RECTANGLE, rectRadius: 0.06, x: 3.85, y: 2.42, w: 3.95, h: 0.85, fill: { color: CREAM }, line: noLine(), fontSize: 14, color: NAVY, margin: 8, valign: 'middle' });
    slide.addText([{ text: 'Spring Boot REST API', options: { bold: true, breakLine: true } }, { text: 'business rules · login tokens', options: { fontSize: 12, color: SLATE } }],
      { shape: S.ROUNDED_RECTANGLE, rectRadius: 0.06, x: 3.85, y: 3.42, w: 3.95, h: 0.85, fill: { color: CREAM }, line: noLine(), fontSize: 14, color: NAVY, margin: 8, valign: 'middle' });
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
    text(slide, 'Helper only: coordinates the servers (slide 10)', { x: 9.6, y: 3.8, w: 3.0, h: 0.6, fontSize: 13, color: SLATE });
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

  // 5. GCP architecture
  {
    const slide = newSlide('CONTENT', 'Architecture', '03 · GOOGLE CLOUD', 'Public front door, private back end', 's05');
    await iconCircle(slide, X0 + 0.15, 2.72, 0.8, 'FaUsers');
    text(slide, 'Users', { x: X0 - 0.1, y: 3.58, w: 1.3, h: 0.3, fontSize: 13, align: 'center', color: SLATE });
    arrow(slide, 1.65, 3.12, 0.7, 0);
    text(slide, 'HTTPS', { x: 1.6, y: 2.75, w: 0.8, h: 0.3, fontSize: 12, color: GRAY, align: 'center' });
    card(slide, 2.4, 2.0, 2.8, 2.25, { fill: TEAL, shadow: true });
    text(slide, 'Cloud Run', { x: 2.65, y: 2.15, w: 2.6, h: 0.4, fontSize: 18, bold: true, color: WHITE });
    text(slide, [
      { text: 'asia-southeast1', options: { breakLine: true } },
      { text: '2 vCPU · 2 GiB · 200 concurrent', options: { breakLine: true } },
      { text: 'min 4 · max 10 instances', options: { breakLine: true } },
      { text: 'public HTTPS endpoint' },
    ], { x: 2.6, y: 2.62, w: 2.55, h: 1.5, fontSize: 13, color: WHITE, paraSpaceAfter: 3 });
    arrow(slide, 5.25, 3.12, 1.1, 0);
    text(slide, 'Direct VPC\negress', { x: 5.2, y: 2.5, w: 1.2, h: 0.56, fontSize: 12, color: GRAY, align: 'center' });
    text(slide, 'private link', { x: 5.2, y: 3.2, w: 1.2, h: 0.3, fontSize: 12, color: GRAY, align: 'center' });
    card(slide, 6.4, 1.65, XR - 6.4, 3.55, { fill: null, line: STEEL, dash: 'dash' });
    text(slide, 'VPC parking-vpc · private IPs only', { x: 6.62, y: 1.74, w: 5.5, h: 0.3, fontSize: 12, bold: true, color: STEEL });
    card(slide, 6.62, 2.12, 2.95, 1.55, { fill: CREAM });
    await iconCircle(slide, 6.8, 2.28, 0.45, 'FaDatabase');
    text(slide, 'Cloud SQL', { x: 7.35, y: 2.32, w: 2.1, h: 0.35, fontSize: 15, bold: true });
    text(slide, 'PostgreSQL 17 · 2 vCPU · 7.5 GB\nmax 300 connections · TLS only', { x: 6.8, y: 2.85, w: 2.7, h: 0.75, fontSize: 12, color: SLATE });
    card(slide, 9.72, 2.12, XR - 9.72 - 0.22, 1.55, { fill: CREAM });
    await iconCircle(slide, 9.9, 2.28, 0.45, 'FaMemory');
    text(slide, 'Memorystore', { x: 10.45, y: 2.32, w: 2.0, h: 0.35, fontSize: 15, bold: true });
    text(slide, 'Redis 7.2 · Basic 1 GB\npassword (AUTH) · no replica', { x: 9.9, y: 2.85, w: 2.6, h: 0.75, fontSize: 12, color: SLATE });
    card(slide, 6.62, 3.85, XR - 6.62 - 0.22, 1.13, { fill: CREAM });
    await iconCircle(slide, 6.8, 4.08, 0.45, 'FaTerminal', SLATE);
    text(slide, 'Admin VM (bastion) · no public IP', { x: 7.4, y: 4.0, w: 5.0, h: 0.35, fontSize: 14, bold: true });
    text(slide, "Reached only through Google's IAP tunnel, for admin and audits", { x: 7.4, y: 4.38, w: 5.0, h: 0.35, fontSize: 12, color: SLATE });
    const svc = [
      ['FaKey', 'Secret Manager', '3 secrets: database, JWT key, Redis AUTH'],
      ['FaLock', 'Cloud KMS', 'password-key encrypts password hashes'],
      ['FaBox', 'Cloud Build', 'builds the image; Artifact Registry stores it'],
      ['FaChartLine', 'Logging + Monitoring', 'logs, metrics and autoscaling data'],
    ];
    const w = 2.88, gap = (CW - 4 * w) / 3;
    for (const [i, [ic, head, body]] of svc.entries()) {
      const x = X0 + i * (w + gap);
      card(slide, x, 5.45, w, 1.25, { fill: WHITE, line: SEA });
      await iconCircle(slide, x + 0.18, 5.62, 0.45, ic, STEEL);
      text(slide, head, { x: x + 0.75, y: 5.6, w: w - 0.9, h: 0.32, fontSize: 14, bold: true });
      text(slide, body, { x: x + 0.75, y: 5.94, w: w - 0.9, h: 0.7, fontSize: 12, color: SLATE });
    }
  }

  // 6. Security and deployment
  {
    const slide = newSlide('CONTENT', 'Architecture', '03 · GOOGLE CLOUD', 'Security and one-command deployment', 's06');
    text(slide, 'Security layers', { x: X0, y: 1.65, w: 5.9, h: 0.4, fontSize: 20, bold: true });
    const sec = [
      ['FaNetworkWired', 'Private networking', 'Database and Redis have private IPs only; TLS enforced.'],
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

  // 7. Journey
  pres.addSection({ title: 'Journey' });
  {
    const slide = newSlide('CONTENT', 'Journey', '04 · DEVELOPMENT JOURNEY', 'Correctness first, then scale', 's07');
    const ms = [
      ['25 NOV', 'M1 · Foundation', 'Scaffold, Docker image, GCP setup, first deploy'],
      ['26 NOV', 'M2 · Features', 'Auth + KMS, cars, wallet, booking, UI; rules in PostgreSQL'],
      ['26 NOV', 'Hardening', 'Safe retries, clear "busy, retry" answers, layered JPA refactor'],
      ['26 NOV', 'M3 · Redis', 'Queue per space, global permits, cache; local load tests'],
      ['27–28 NOV', 'M3 on GCP', 'Memorystore, bigger Cloud SQL, GCP load and race tests'],
    ];
    const w = 2.25, gap = (CW - 5 * w) / 4;
    slide.addShape(S.LINE, { x: X0 + w / 2, y: 1.95, w: CW - w, h: 0, line: { color: TEAL, width: 3 } });
    ms.forEach(([date, head, body], i) => {
      const x = X0 + i * (w + gap);
      slide.addShape(S.OVAL, { x: x + w / 2 - 0.14, y: 1.81, w: 0.28, h: 0.28, fill: { color: i === 4 ? CORAL : TEAL }, line: { color: WHITE, width: 2 } });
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
  pres.addSection({ title: 'Concurrency' });
  {
    const slide = newSlide('CONTENT', 'Concurrency', '05 · THE CORE CHALLENGE', 'Two clicks, one space', 's08');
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

  // 9. Layer 1
  {
    const slide = newSlide('CONTENT', 'Concurrency', '05 · CONCURRENCY', 'Layer 1: PostgreSQL decides who wins', 's09');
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
    const slide = newSlide('CONTENT', 'Concurrency', '05 · CONCURRENCY', 'Layer 2: Redis keeps it fair and calm', 's10');
    const steps = [
      ['Time window', 'Before 20:00 → closed. No I/O.'],
      ['Confirmed cache', 'Space already taken? Usually answered without the transaction.'],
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

  // 11. Scaling and cost
  pres.addSection({ title: 'Scale and cost' });
  {
    const slide = newSlide('CONTENT', 'Scale and cost', '06 · AUTOSCALING · CAPACITY · COST', 'What limits scale, and what it costs', 's11');
    const w = 3.84, gap = (CW - 3 * w) / 2, y = 1.7, h = 4.95;
    const xs = [0, 1, 2].map((i) => X0 + i * (w + gap));
    // Column 1
    card(slide, xs[0], y, w, h);
    await iconCircle(slide, xs[0] + 0.25, y + 0.25, 0.55, 'FaServer');
    text(slide, 'Cloud Run autoscaling', { x: xs[0] + 0.95, y: y + 0.33, w: 2.8, h: 0.4, fontSize: 16, bold: true });
    text(slide, [
      { text: '2 vCPU · 2 GiB per instance', options: { bullet: true, breakLine: true } },
      { text: 'Up to 200 requests at once each', options: { bullet: true, breakLine: true } },
      { text: 'min 4 · max 10 (quota: 20 vCPU)', options: { bullet: true, breakLine: true } },
      { text: 'CPU billed only while serving', options: { bullet: true } },
    ], { x: xs[0] + 0.25, y: y + 1.0, w: w - 0.5, h: 1.9, fontSize: 14, paraSpaceAfter: 8 });
    text(slide, EV.v7.instances.replace(/->/g, '→'), { x: xs[0] + 0.25, y: y + 3.25, w: w - 0.5, h: 0.75, fontSize: 36, bold: true, color: TEAL, fontFace: '+mj-lt' });
    text(slide, 'instances in the latest 1,500 req/s test', { x: xs[0] + 0.25, y: y + 4.0, w: w - 0.5, h: 0.6, fontSize: 13, color: SLATE });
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
    text(slide, `Observed peak: ${EV.v7.sqlConnectionsPeak} connections, ${EV.v7.sqlCpuPeakPct}% CPU`, { x: bx, y: by + 0.95, w: bw, h: 0.35, fontSize: 13, color: SLATE });
    text(slide, 'Today the quota (max 10) binds first; the budget would at 15 instances. The deploy script checks it.', { x: bx, y: by + 1.35, w: bw, h: 0.75, fontSize: 13, color: SLATE, italic: true });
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
    text(slide, `Now, at min 4: ~$${cost.totalStanding + cost.min4ExtraEstimate}/month (my estimate). Back to min 1 after tests, or raise it only around 20:00.`, { x: xs[2] + 0.25, y: y + 3.4, w: w - 0.5, h: 0.95, fontSize: 13, bold: true, color: CORAL });
    text(slide, 'Excl. bastion VM, logs, registry.\nSource: docs/m3-gcp-setup.md', { x: xs[2] + 0.25, y: y + 4.35, w: w - 0.5, h: 0.4, fontSize: 11, color: GRAY });
  }

  // Demo 2
  pres.addSection({ title: 'Demo 2' });
  await demoSlide('Demo 2', 'LIVE DEMO 2  ·  ABOUT 3 MINUTES', 'The 8 PM race on my laptop', [
    ['Fresh app and database', 'Same code as on GCP; booking window open for the demo.'],
    ['1,000 virtual drivers', 'Each registers, deposits $10 and adds a car (k6).'],
    ['Everyone clicks at once', 'Random spaces; a loser retries a free one, up to 5 times.'],
    ['Check the result', 'Exactly 80 winners. Audit SQL: 0 violations.'],
  ], 'Rehearsed 28 Nov with 10 permits, as on GCP: 80 won · 0 unexpected · p95 1.40 s · audit 0 violations. Fallback: recorded output.', 'd2');

  // 13. Results
  pres.addSection({ title: 'Results' });
  {
    const v7 = EV.v7;
    const slide = newSlide('CONTENT', 'Results', '07 · RESULTS', 'Correct under load; targets not met', 's13');
    const labels = v7.series.t.map(String);
    slide.addChart(pres.charts.LINE, [
      { name: 'Completed requests/s', labels, values: v7.series.http_rps },
      { name: 'Target 1,500/s', labels, values: labels.map(() => v7.targetRps) },
    ], {
      ...chartBase(), x: X0, y: 1.6, w: 7.45, h: 2.7,
      title: `Throughput, 5-s samples: avg ${fmt(v7.avgRps)} req/s = ${v7.achievementPct.toFixed(1)}% (my bar: ≥ 99%)`, chartColors: [HEX.accent1, HEX.accent6],
      lineSize: 2, lineDataSymbol: 'none', valAxisMinVal: 0, valAxisMaxVal: 2000, valAxisMajorUnit: 1000,
      catAxisLabelFrequency: 6, showLegend: true, legendPos: 'r',
    });
    // Where the latency is measured: laptop -> internet -> Cloud Run
    text(slide, 'Why two latency numbers?', { x: X0, y: 4.4, w: 7.4, h: 0.32, fontSize: 14, bold: true });
    card(slide, X0, 4.85, 1.9, 0.75, { fill: STEEL });
    text(slide, 'My laptop (k6)', { x: X0, y: 4.85, w: 1.9, h: 0.75, fontSize: 13, bold: true, color: WHITE, align: 'center', valign: 'middle' });
    arrow(slide, X0 + 1.95, 5.22, 2.0, 0, { color: GRAY });
    text(slide, 'internet → Singapore', { x: X0 + 1.95, y: 4.88, w: 2.0, h: 0.3, fontSize: 12, color: GRAY, align: 'center' });
    card(slide, X0 + 4.0, 4.85, 3.45, 0.75, { fill: TEAL });
    text(slide, 'Cloud Run (inside Google)', { x: X0 + 4.0, y: 4.85, w: 3.45, h: 0.75, fontSize: 13, bold: true, color: WHITE, align: 'center', valign: 'middle' });
    slide.addShape(S.LINE, { x: X0, y: 5.78, w: 7.45, h: 0, line: { color: CORAL, width: 2, beginArrowType: 'triangle', endArrowType: 'triangle' } });
    text(slide, `k6 p95 = ${(v7.reserveP95 / 1000).toFixed(2)} s: the whole trip, plus queueing on the laptop`, { x: X0, y: 5.84, w: 7.45, h: 0.3, fontSize: 12, bold: true, color: CORAL });
    slide.addShape(S.LINE, { x: X0 + 4.0, y: 6.22, w: 3.45, h: 0, line: { color: TEAL, width: 2, beginArrowType: 'triangle', endArrowType: 'triangle' } });
    text(slide, 'Cloud Run p95: 10–24 ms steady,\n1.16 s in the first (burst) minute', { x: X0 + 4.0, y: 6.27, w: 3.45, h: 0.5, fontSize: 12, bold: true, color: TEAL, align: 'center' });
    text(slide, 'p95 = 95 of 100 requests were faster · k6 = load-test tool', { x: X0, y: 6.28, w: 3.9, h: 0.3, fontSize: 12, color: GRAY });
    text(slide, `Spaces sell out in seconds: only ${EV.v7.bookingsCreated} of ${fmt(EV.v7.reserveRequests)} booking requests created a booking.`, { x: 8.35, y: 6.2, w: XR - 8.35, h: 0.5, fontSize: 11, color: GRAY });
    const tiles = [
      ['0', 'double bookings, wrong charges or balance errors', 'PASSED', true],
      [`${v7.achievementPct.toFixed(1)}%`, `of 1,500 req/s (avg ${fmt(v7.avgRps)}); my proposed bar: ≥ 99%`, 'FAILED', false],
      [`${(v7.reserveP95 / 1000).toFixed(2)} s`, `booking p95 (k6), target < 1 s; ${fmt(v7.noResponse)} requests got no answer`, 'FAILED', false],
      ['4→7→4', 'Cloud Run instances: scaled out and back in', 'DEMONSTRATED', true],
    ];
    tiles.forEach(([big, label, status, ok], i) => {
      const x = 8.35, y = 1.6 + i * 1.15, w = XR - 8.35, h = 1.0;
      card(slide, x, y, w, h, ok ? { fill: CREAM } : { fill: CORAL, transparency: 88 });
      text(slide, big, { x: x + 0.2, y: y + 0.15, w: 1.75, h: 0.7, fontSize: 28, bold: true, color: ok ? TEAL : CORAL, valign: 'middle', fontFace: '+mj-lt' });
      text(slide, label, { x: x + 2.0, y: y + 0.08, w: w - 2.15, h: 0.6, fontSize: 12, color: NAVY });
      text(slide, status, { x: x + 2.0, y: y + 0.68, w: w - 2.15, h: 0.28, fontSize: 12, bold: true, color: ok ? TEAL : CORAL });
    });
  }

  // 14. Evidence comparison
  {
    const slide = newSlide('CONTENT', 'Results', '07 · RESULTS', 'Reading the evidence honestly', 's14');
    const pass = (t) => td(t, { bold: true, color: TEAL });
    const fail = (t) => td(t, { bold: true, color: CORAL });
    const rows = [
      [th('Run'), th('Date · setup'), th('Result'), th('Reserve p95 (k6)'), th('Audit'), th('Verdict')],
      [td('500 req/s · 10 s'), td('27 Nov · min 8'), td(`${fmt(EV.r500.avgRps)} req/s`), td(`${EV.r500.reserveP95} ms`), pass('0 violations'), pass('PASSED all thresholds')],
      [td('1,500 req/s · 180 s (best)', { bold: true }), td('27 Nov · min 4'), td(`${fmt(EV.v2.avgRps)} req/s · 0 errors`), td(`${EV.v2.reserveP95} ms`), pass('0 violations'), fail(`FAILED: ${EV.v2.dropped} sent late (limit 270)`)],
      [td('1,500 req/s · 180 s (latest)', { bold: true }), td('28 Nov · min 4'), td(`${fmt(EV.v7.avgRps)} req/s (98.9%)`), td(`${fmt(EV.v7.reserveP95)} ms`), pass('0 violations'), fail('FAILED: latency, 925 dropped, 1,269 no answer')],
      [td('1,000-user race'), td('27 Nov · min 4'), td(`${EV.race.won} won · ${EV.race.lost} lost`), td(`${fmt(EV.race.reserveP95)} ms`), pass('0 violations'), fail('FAILED: p95 > 2 s')],
    ];
    slide.addTable(rows, { ...tableOpts(X0, 1.6, CW, [2.75, 1.55, 2.3, 1.55, 1.3, 2.683]), rowH: 0.44 });
    const concl = [
      ['FaCheckCircle', TEAL, 'Correctness: proven', '0 violations in every audited run, including 1,000 racers for 80 spaces.'],
      ['FaWifi', AMBER, 'Steady latency: likely my client', `No backend change since the best run, but my laptop resent ${Math.round(EV.v7.generator.tcpRetransAvgPct)}% of packets (vs ${EV.v2.generator.tcpRetransAvgPct}%); 1,265 requests timed out in k6 while Cloud Run p99 stayed ≤ 63 ms. Not proven yet.`],
      ['FaHourglassHalf', CORAL, 'Opening burst: slow at full rate', `First-10-s p95 > 1 s in all 9 full-rate runs (≈ 2.3 s above); race p95 5 s. Hypothesis: 1,000 requests at once exceed 4 warm servers × 200; the per-space queue adds waiting. Next: pre-warm, measure on GCP.`],
    ];
    const w = 3.84, gap = (CW - 3 * w) / 2;
    for (const [i, [ic, col, head, body]] of concl.entries()) {
      const x = X0 + i * (w + gap);
      card(slide, x, 4.15, w, 2.25, { fill: WHITE, line: SEA, shadow: true });
      await iconCircle(slide, x + 0.25, 4.35, 0.55, ic, col, col === AMBER ? HEX.dk1 : HEX.lt1);
      text(slide, head, { x: x + 0.95, y: 4.38, w: w - 1.15, h: 0.55, fontSize: 15, bold: true, valign: 'middle' });
      text(slide, body, { x: x + 0.25, y: 5.08, w: w - 0.5, h: 1.45, fontSize: 13, color: SLATE });
    }
  }

  // Demo 3
  pres.addSection({ title: 'Demo 3' });
  await demoSlide('Demo 3', 'LIVE DEMO 3  ·  ABOUT 2.5 MINUTES', 'GCP Console: the recorded run', [
    ['Cloud Run revision', '2 vCPU · 2 GiB · concurrency 200 · min 4 / max 10 · secrets as references.'],
    ['Cloud Run metrics', '28 Nov, around 10:53: instances 4 → 7 → 4, about 1,500 req/s.'],
    ['Cloud SQL insights', `Private IP only; peak ${EV.v7.sqlConnectionsPeak} connections and ${EV.v7.sqlCpuPeakPct}% CPU.`],
    ['Memorystore and secrets', 'Private Redis with AUTH; 3 secrets, names only.'],
  ], 'Fallback: the per-minute monitoring table in evidence/gcp-1500-180s-min4-v7.monitoring.txt.', 'd3');

  // 16. AI
  pres.addSection({ title: 'AI and lessons' });
  {
    const slide = newSlide('CONTENT', 'AI and lessons', '08 · AI-ASSISTED DEVELOPMENT', 'AI wrote drafts; I made the decisions', 's16');
    const cw2 = (CW - 0.3) / 2;
    const cols = [
      ['FaRobot', 'What Claude Code did', ['Plans, test strategy, code reviews', 'Backend, Angular UI and 154 tests', 'GCP, deploy and load-test scripts', 'Documentation and decision records'], STEEL],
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
    ];
    const iw = (CW - 0.6) / 3;
    for (const [i, [ic, t]] of caught.entries()) {
      const x = X0 + 0.3 + i * iw;
      await iconCircle(slide, x, 5.6, 0.45, ic, STEEL);
      text(slide, t, { x: x + 0.6, y: 5.55, w: iw - 0.75, h: 0.75, fontSize: 13, valign: 'middle' });
    }
    text(slide, 'Full record: docs/ai-log.md', { x: XR - 3.3, y: 6.38, w: 3.1, h: 0.28, fontSize: 11, color: GRAY, align: 'right' });
  }

  // 17. Lessons
  {
    const slide = newSlide('CONTENT', 'AI and lessons', '09 · LESSONS', 'Lessons, limits and next steps', 's17');
    text(slide, 'What I learned', { x: X0, y: 1.65, w: 6, h: 0.4, fontSize: 18, bold: true });
    const lessons = [
      'Put correctness in the database; use Redis only to coordinate.',
      'Measure the measurer: check the load generator first.',
      'The first seconds are the hard part: measure the burst separately.',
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
      'Latency targets not met → rerun from inside GCP',
      'Opening burst (race p95 ≈ 5 s) → pre-warm before 20:00, measure',
      'No high availability: zonal DB, Redis without replica',
      'No per-user rate limiting',
      'Mentor decisions pending: timezone, several cars per user, cancellation, KMS password rule',
      'Cost: back to min 1 outside test sessions',
    ];
    for (const [i, t] of open.entries()) {
      const y = 2.35 + i * 0.7;
      badge(slide, 7.3, y + 0.02, 0.36, i + 1, AMBER, NAVY, 12);
      text(slide, t, { x: 7.85, y, w: 4.7, h: 0.62, fontSize: 14 });
    }
  }

  // 18. Conclusion
  {
    const slide = newSlide('SECTION_DARK', 'AI and lessons', 'SUMMARY', 'Correct, cloud-native, honest about gaps', 's18');
    const items = [
      ['FaCheckCircle', 'Correct', '0 double bookings and 0 wrong charges in every audited test and load run.'],
      ['FaCloud', 'Cloud-native', 'Private networking, managed secrets and KMS, autoscaling Cloud Run.'],
      ['FaRoute', 'Clear next steps', 'Latency targets not met yet. Next: load tests from inside GCP, tune the race.'],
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

  // ---------- backup ----------
  pres.addSection({ title: 'Backup' });
  // B1 request flow
  {
    const slide = newSlide('BACKUP', 'Backup', 'BACKUP · CONCURRENCY', 'One reservation request, step by step', 'b01');
    const rows = [
      [th('#'), th('Step'), th('Where'), th('Limit · answer')],
      [td('1'), td('Booking window (no I/O)'), td('ReservationWindow'), td('closed → 409 RESERVATION_CLOSED')],
      [td('2'), td('Unknown space id'), td('ids loaded once'), td('404 SPACE_NOT_FOUND')],
      [td('3'), td('Committed-booking check'), td('Redis hash per date'), td('decided → answer with 0 SQL')],
      [td('4'), td('Fair lock (date, space)'), td('Redisson RFairLock'), td('wait 10 s, lease 20 s · else 503')],
      [td('5'), td('Recheck under the lock'), td('Redis hash'), td('taken meanwhile → answer, release')],
      [td('6'), td('Global permit (10)'), td('RPermitExpirableSemaphore'), td('wait 3 s, lease 15 s · else 503')],
      [td('7'), td('Claim · pay · record'), td('PostgreSQL transaction'), td('pool wait 3 s · else 503')],
      [td('8'), td('Release permit, cache, unlock'), td('Redis (best effort)'), td('cache failure never fails a booking')],
    ];
    slide.addTable(rows, { ...tableOpts(X0, 1.6, CW, [0.55, 3.6, 3.6, 4.383]), rowH: 0.48 });
    text(slide, 'No database connection is held while waiting for Redis: ReservationService.reserve() runs with propagation NEVER; the transaction is ReservationBookingService.book().', { x: X0, y: 6.15, w: CW, h: 0.6, fontSize: 13, color: SLATE });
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
      card(slide, x, 1.7, cw2, 4.2, { fill: CREAM });
      text(slide, head, { x: x + 0.3, y: 1.85, w: cw2 - 0.6, h: 0.4, fontSize: 18, bold: true, color: col });
      text(slide, items.map((t, k) => ({ text: t, options: { bullet: true, breakLine: k < items.length - 1 } })), { x: x + 0.3, y: 2.4, w: cw2 - 0.6, h: 3.35, fontSize: 14, paraSpaceAfter: 10 });
    });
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
        'FIFO across instances; global permit budget; 300 waiters',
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
    text(slide, `Last full run: ${EV.tests.date} (gradlew test integrationTest --rerun). The deploy script runs both suites before every deploy.`, { x: X0, y: 6.3, w: CW, h: 0.4, fontSize: 13, color: SLATE });
  }
  // B7 method
  {
    const slide = newSlide('BACKUP', 'Backup', 'BACKUP · LOAD TESTING', 'How the GCP load tests work', 'b07');
    const steps = [
      ['Seed', '5,000 users registered through the public API: car + $100 each'],
      ['Connect', '20 s: every virtual user opens its connection (not measured)'],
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
      [td('Race (1,000 users)'), td('80 winners · checks OK · p95 < 2 s')],
    ];
    slide.addTable(rows, { ...tableOpts(X0, 4.3, 8.2, [4.6, 3.6]), rowH: 0.38 });
    text(slide, 'Business rejections (409 space or vehicle taken) are expected answers, not failures. 503 and 429 count as failures.', { x: 9.1, y: 4.35, w: XR - 9.1, h: 2.2, fontSize: 13, color: SLATE });
  }
  // B8 run history
  {
    const slide = newSlide('BACKUP', 'Backup', 'BACKUP · RESULTS', 'GCP runs at 1,500 req/s for 180 s', 'b08');
    const R = (a) => a.map((t, i) => td(t, i === 5 ? { color: CORAL } : {}));
    const rows = [
      [th('Start (UTC+7)'), th('Setup'), th('Req/s'), th('Reserve p95'), th('Audit'), th('Thresholds crossed')],
      R(['27 Nov 09:18', 'min 8 · phone hotspot', '1,456', '1,091 ms', '0 violations', 'dropped 7,630; latency; failures']),
      R(['27 Nov 12:40', 'min 8 · wired', '1,495', '134 ms', '0 violations', 'dropped 739; 3 failures']),
      R(['27 Nov 15:22', 'min 4', '1,466', '966 ms', '0 violations', 'dropped 5,846; latency; failures']),
      R(['27 Nov 20:04', 'min 4 · wired', '1,490', '412 ms', '0 violations', 'dropped 1,602; failures']),
      R(['27 Nov 20:28', 'min 4 · connect phase', '1,489', '416 ms', '0 violations', 'dropped 1,834; failures']),
      R(['27 Nov 21:40', 'min 4 · v2 (best)', '1,497', '338 ms', '0 violations', 'dropped 293 only']),
      R(['27 Nov 22:49', 'min 4 · v3', '1,490', '419 ms', '0 violations', 'dropped; failures']),
      R(['28 Nov 07:07', 'min 4 · v4', 'no report', '409 ms', 'not run', 'dropped 3,101; failures; p99 latency']),
      R(['28 Nov 07:18', 'min 4 · v5', 'no report', '401 ms', 'not run', 'dropped 2,014; p95/p99 latency']),
      R(['28 Nov 07:30', 'min 4 · v6', '1,462', '415 ms', '0 violations', 'dropped; p99 latency; started']),
      R(['28 Nov 10:52', 'min 4 · v7 (latest)', '1,484', '1,252 ms', '0 violations', 'latency; dropped 925; failures']),
    ];
    slide.addTable(rows, { ...tableOpts(X0, 1.5, CW, [1.75, 2.45, 1.05, 1.3, 1.45, 4.133]), fontSize: 12, rowH: 0.355 });
    text(slide, 'All runs: pool 10, permits 10, 2 vCPU / 2 GiB, concurrency 200, max 10. v4 and v5 ended without audit or report (figures from the k6 summary); one Cloud Build attempt did not complete. No backend change in git between v2 and v7 (images not compared). Source: infra/load-test/gcp/results/.', { x: X0, y: 5.95, w: CW, h: 0.7, fontSize: 12, color: GRAY });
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
      ['Load tests', 'min 8 → 4; a 20 s connect phase removed the "unexpected EOF" errors'],
    ];
    items.forEach(([head, body], i) => {
      const y = 1.7 + i * 0.69;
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
      [td('Extra idle instances at min 4', { color: CORAL }), td('–'), td('≈ 3 × $0.050/h × 730 h ≈ $110/mo', { color: CORAL }), td('my estimate', { color: CORAL })],
    ];
    slide.addTable(rows, { ...tableOpts(X0, 1.6, CW, [3.6, 2.6, 4.1, 1.833]), rowH: 0.5 });
    text(slide, 'Source: docs/m3-gcp-setup.md (list prices, November 2026); not the billing report. Excludes the bastion VM, logs and Artifact Registry. The $150/month budget alert (if configured) is below the standing cost.', { x: X0, y: 5.85, w: CW, h: 0.6, fontSize: 12, color: GRAY });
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
  // B12 race detail
  {
    const r = EV.race;
    const slide = newSlide('BACKUP', 'Backup', 'BACKUP · RESULTS', 'The 1,000-user race on GCP, in detail', 'b12');
    slide.addChart(pres.charts.BAR, [{
      name: 'p95 latency (ms)',
      labels: ['Board read', 'Race moment → won', 'Reserve, all attempts', 'Reserve, first click', 'Race moment → lost'],
      values: [r.boardP95, r.wonP95, r.reserveP95, r.firstClickP95, r.lostP95],
    }], {
      ...chartBase(), x: X0, y: 1.65, w: 7.4, h: 4.6, barDir: 'bar', title: 'p95 latency in ms (race-1000-min4, 27 Nov); target for reserve: < 2,000 ms',
      chartColors: [HEX.accent1, HEX.accent5, HEX.accent3, HEX.accent3, HEX.accent6], showValue: true, dataLabelPosition: 'outEnd',
      dataLabelFontSize: 11, dataLabelColor: HEX.dk1, dataLabelFormatCode: '#,##0', showLegend: false, valAxisMinVal: 0, valAxisMaxVal: 8000, valAxisMajorUnit: 2000,
    });
    const stats = [['80 / 920', 'won / lost (lot full)'], ['0', 'unexpected outcomes · 0% failed requests'], ['1,624', 'retries on a space that was just taken'], ['0', 'audit violations · board checks OK']];
    stats.forEach(([big, label], i) => {
      const y = 1.65 + i * 1.18;
      card(slide, 8.35, y, XR - 8.35, 1.02, { fill: CREAM });
      text(slide, big, { x: 8.55, y: y + 0.15, w: 1.9, h: 0.7, fontSize: 26, bold: true, color: TEAL, valign: 'middle', fontFace: '+mj-lt' });
      text(slide, label, { x: 10.5, y: y + 0.15, w: XR - 10.65, h: 0.72, fontSize: 13, valign: 'middle' });
    });
    text(slide, 'Cause not proven: no server-side or load-generator metrics were recorded for the race. Seeded plates in this batch shared the suffix "503" (a unique-suffix check was added afterwards).', { x: X0, y: 6.3, w: CW, h: 0.45, fontSize: 12, color: GRAY });
  }

  await pres.writeFile({ fileName: OUT });
  await applyTheme(OUT, THEME);
  writeScript();
  console.log(`wrote ${OUT}\nwrote ${SCRIPT_MD}`);
}

function writeScript() {
  const toSeconds = (t) => { const m = /^(\d+):(\d+)$/.exec(t); return m ? +m[1] * 60 + +m[2] : 0; };
  const main = scriptEntries.filter((e) => !e.noteId.startsWith('b'));
  let clock = 0;
  const lines = [
    '# Speaking script',
    '',
    '> Generated from `build/notes.js` by `build/build-deck.js`; the same text is in the PowerPoint speaker notes.',
    '> Edit `build/notes.js` and rebuild, so the two never drift apart.',
    '',
    `Target: 30 minutes including three live demos. Planned: ${Math.round(main.reduce((s, e) => s + toSeconds(e.time), 0) / 60)} minutes of talk and demos, plus about 1.5 minutes for six switches between slides and demos. Questions come after the 30 minutes; backup slides are for questions only. At a nervous pace (~120 words per minute) the talk runs long: on slides 14 and 17, say the headlines only.`,
    '',
    '| # | Slide | Time | Starts at |',
    '|---|---|---|---|',
  ];
  main.forEach((e, i) => {
    const mm = String(Math.floor(clock / 60)).padStart(2, '0'), ss = String(clock % 60).padStart(2, '0');
    lines.push(`| ${i + 1} | ${e.title || 'Title'} | ${e.time} | ${mm}:${ss} |`);
    clock += toSeconds(e.time);
  });
  lines.push('');
  main.forEach((e, i) => {
    lines.push(`## ${i + 1}. ${e.title || 'Parking Space Reservation System'}  (${e.time})`, '');
    if (e.cue) lines.push(`*Do:* ${e.cue}`, '');
    lines.push(e.say, '');
  });
  lines.push('## Backup slides (questions only)', '');
  scriptEntries.filter((e) => e.noteId.startsWith('b')).forEach((e) => lines.push(`- **${e.title}**: ${e.say}`));
  lines.push('');
  fs.writeFileSync(SCRIPT_MD, lines.join('\n'), 'utf8');
}

build().catch((err) => { console.error(err); process.exit(1); });
