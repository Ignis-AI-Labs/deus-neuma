// SHEET LAYOUT — the five concept sheets as SVG. The pictures come from the model; everything else (title bar,
// numbers, labels, guide lines, swatches, tables) is drawn here, so it is exact and the same on every package.
//
// Each picture is cropped to its own figure (the measured bounding box) before it is placed. On the turnaround
// every view is scaled so the figures stand the same height on one ground line, with guide lines at every
// eighth of that height across all of them: a shoulder or knee that sits at a different line in one view is a
// view to redraw. Pure: data in, SVG text out.

export const PAGE = Object.freeze({ width: 2560, height: 1600 });
const INK = '#16161a';
const PAPER = '#ececee';
const MUTED = '#6b6b75';
const FONT = "'Inter', 'DejaVu Sans', sans-serif";
const DISPLAY = "'Inter Display', 'Inter', sans-serif";

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const text = (x, y, s, { size = 24, weight = 500, fill = INK, anchor = 'start', family = FONT, spacing = 0 } = {}) => (
  `<text x="${x}" y="${y}" font-family="${family}" font-size="${size}" font-weight="${weight}" fill="${fill}" text-anchor="${anchor}" letter-spacing="${spacing}">${esc(s)}</text>`
);

const hexToRgb = (hex) => { const n = parseInt(hex.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };

/** The sheets' accent: the front's most saturated colour that covers at least 3% of the figure. Pure. */
export const pickAccent = (palette, fallback = '#e0245e') => {
  const scored = palette.filter((c) => c.share >= 0.03).map((c) => {
    const [r, g, b] = hexToRgb(c.hex).map((v) => v / 255);
    const max = Math.max(r, g, b); const min = Math.min(r, g, b);
    return { hex: c.hex, sat: max === 0 ? 0 : (max - min) / max, val: max };
  }).filter((c) => c.val > 0.25);
  scored.sort((a, b) => b.sat - a.sat);
  return scored[0]?.sat > 0.35 ? scored[0].hex : fallback;
};

/**
 * Place the figure inside a picture (its bbox, padded) into a box, scaled to fit, keeping its shape.
 * align 'bottom' stands it on the box's floor; 'center' centres it. Returns the SVG and where it landed. Pure.
 */
export const placeFigure = (img, box, { pad = 0.03, align = 'center', scale = null } = {}) => {
  const b = img.bbox || { x0: 0, y0: 0, x1: img.width, y1: img.height };
  const p = Math.round(Math.max(b.x1 - b.x0, b.y1 - b.y0) * pad);
  const cx = Math.max(0, b.x0 - p); const cy = Math.max(0, b.y0 - p);
  const cw = Math.min(img.width, b.x1 + p) - cx; const ch = Math.min(img.height, b.y1 + p) - cy;
  const s = scale ?? Math.min(box.w / cw, box.h / ch);
  const w = cw * s; const h = ch * s;
  const x = box.x + (box.w - w) / 2;
  const y = align === 'bottom' ? box.y + box.h - h : box.y + (box.h - h) / 2;
  const svg = `<svg x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" viewBox="${cx} ${cy} ${cw} ${ch}" preserveAspectRatio="none">`
    + `<image href="${img.href}" x="0" y="0" width="${img.width}" height="${img.height}"/></svg>`;
  return { svg, x, y, w, h, figureTop: y + (b.y0 - cy) * s, figureBottom: y + (b.y1 - cy) * s };
};

const frame = (brief, sheet, count, accent, body) => {
  const { width: W, height: H } = PAGE;
  const corner = (x, y, dx, dy) => `<path d="M${x} ${y + dy * 28} L${x} ${y} L${x + dx * 28} ${y}" stroke="${INK}" stroke-width="2" fill="none"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">`
    + `<rect width="${W}" height="${H}" fill="${PAPER}"/>`
    + corner(24, 24, 1, 1) + corner(W - 24, 24, -1, 1) + corner(24, H - 24, 1, -1) + corner(W - 24, H - 24, -1, -1)
    + text(60, 78, brief.code, { size: 30, weight: 700, family: DISPLAY, spacing: 2 })
    + text(60 + 14 * brief.code.length + 60, 78, `${sheet.number}  ${sheet.title}`, { size: 22, weight: 600, fill: MUTED, spacing: 3 })
    + text(W - 60, 78, brief.name.toUpperCase(), { size: 22, weight: 600, fill: MUTED, anchor: 'end', spacing: 3 })
    + `<line x1="60" y1="100" x2="${W - 60}" y2="100" stroke="${INK}" stroke-width="1.5"/>`
    + body
    + `<rect x="60" y="${H - 64}" width="${W - 120}" height="6" fill="${accent}"/>`
    + text(60, H - 80, brief.subtitle || 'CONCEPT PACKAGE', { size: 18, weight: 500, fill: MUTED, spacing: 2 })
    + text(W - 60, H - 80, `SHEET ${sheet.number} / ${String(count).padStart(2, '0')}`, { size: 18, weight: 600, fill: MUTED, anchor: 'end', spacing: 2 })
    + '</svg>';
};

const badge = (x, y, n, accent) => `<rect x="${x}" y="${y}" width="58" height="40" fill="${accent}"/>` + text(x + 29, y + 29, n, { size: 24, weight: 800, fill: '#fff', anchor: 'middle', family: DISPLAY });

/** 01 HERO: the three-quarter view over an accent block, the name, and the four views as a strip. */
export const heroSheet = ({ brief, sheet, count, accent, images }) => {
  const hero = images.quarter || images.front;
  const block = `<rect x="60" y="140" width="1340" height="1330" fill="${accent}"/>`
    + text(1360, 1440, sheet.number, { size: 900, weight: 900, fill: '#ffffff', anchor: 'end', family: DISPLAY }).replace('<text', '<text opacity="0.22"');
  const fig = placeFigure(hero, { x: 100, y: 170, w: 1260, h: 1270 }, { align: 'bottom' }).svg;
  const strip = ['front', 'right', 'back', 'left'].filter((id) => images[id]).map((id, i) => (
    `<rect x="${1480 + i * 250}" y="1040" width="230" height="400" fill="#fff"/>`
    + placeFigure(images[id], { x: 1490 + i * 250, y: 1050, w: 210, h: 360 }, { align: 'bottom' }).svg
  )).join('');
  const info = text(1480, 330, brief.name.toUpperCase(), { size: 120, weight: 800, family: DISPLAY })
    + text(1480, 400, brief.code, { size: 40, weight: 600, fill: accent, spacing: 4 })
    + (brief.subtitle ? text(1480, 470, brief.subtitle, { size: 30, weight: 500, fill: MUTED }) : '')
    + text(1480, 1010, 'VIEWS', { size: 20, weight: 700, fill: MUTED, spacing: 3 });
  return frame(brief, sheet, count, accent, block + fig + info + strip);
};

/** 02 TURNAROUND: the views at one height on one ground line, with eighth-of-height guide lines. */
export const turnaroundSheet = ({ brief, sheet, count, accent, images, labels }) => {
  // Front, side and back, as in Ken Li's sheet; the left side joins only for a design that is not symmetric.
  const ids = ['front', 'right', 'back', ...(brief.asymmetric ? ['left'] : [])].filter((id) => images[id]);
  const colW = (PAGE.width - 240) / ids.length;
  const dims = (img) => ({ fw: (img.bbox?.x1 ?? img.width) - (img.bbox?.x0 ?? 0), fh: (img.bbox?.y1 ?? img.height) - (img.bbox?.y0 ?? 0) });
  // One figure height for every view: as tall as the page allows, but short enough that the widest view (hair or
  // arms out) still fits its column.
  const ground = 1370;
  const height = Math.min(1120, ...ids.map((id) => { const { fw, fh } = dims(images[id]); return (colW * 0.96 * fh) / fw; }));
  const top = ground - height;
  let guides = '';
  for (let i = 0; i <= 8; i++) {
    const y = top + (height * i) / 8;
    guides += `<line x1="140" y1="${y}" x2="${PAGE.width - 60}" y2="${y}" stroke="${i === 0 || i === 8 ? INK : '#b9b9c2'}" stroke-width="${i === 0 || i === 8 ? 1.5 : 1}" stroke-dasharray="${i === 0 || i === 8 ? '' : '6 8'}"/>`
      + text(120, y + 8, String(8 - i), { size: 20, weight: 600, fill: MUTED, anchor: 'end' });
  }
  const views = ids.map((id, i) => {
    const img = images[id];
    const box = { x: 140 + i * colW, y: top, w: colW, h: height };
    const placed = placeFigure(img, box, { pad: 0, align: 'bottom', scale: height / dims(img).fh });
    return placed.svg + text(box.x + colW / 2, ground + 56, labels[id] || id.toUpperCase(), { size: 26, weight: 700, anchor: 'middle', spacing: 4 });
  }).join('');
  const note = text(140, ground + 100, 'Every view is scaled to the same figure height. Lines divide that height in eighths: a part that crosses a different line in one view does not match.', { size: 18, fill: MUTED });
  return frame(brief, sheet, count, accent, guides + views + note);
};

const grid = (n, cols, area) => {
  const rows = Math.ceil(n / cols);
  const gap = 24;
  const w = (area.w - gap * (cols - 1)) / cols; const h = (area.h - gap * (rows - 1)) / rows;
  return Array.from({ length: n }, (_, i) => ({ x: area.x + (i % cols) * (w + gap), y: area.y + Math.floor(i / cols) * (h + gap), w, h }));
};

/** 03 DETAIL CALLOUTS: one numbered card per region, its front and three-quarter close-ups side by side. */
export const detailsSheet = ({ brief, sheet, count, accent, regions }) => {
  const cols = regions.length > 4 ? 4 : Math.max(regions.length, 1);
  const cards = grid(regions.length, cols, { x: 60, y: 130, w: PAGE.width - 120, h: 1360 }).map((c, i) => {
    const r = regions[i];
    const pics = r.images.map((img, k) => placeFigure(img, { x: c.x + 16 + k * ((c.w - 48) / 2 + 16), y: c.y + 70, w: (c.w - 48) / 2, h: c.h - 90 }).svg).join('');
    return `<rect x="${c.x}" y="${c.y}" width="${c.w}" height="${c.h}" fill="#fff" stroke="${INK}" stroke-width="1"/>`
      + badge(c.x, c.y, r.number, accent) + text(c.x + 76, c.y + 29, r.label, { size: 22, weight: 700, spacing: 2 }) + pics;
  }).join('');
  return frame(brief, sheet, count, accent, cards);
};

/** 04 COMPONENTS: one numbered card per exploded part. */
export const componentsSheet = ({ brief, sheet, count, accent, parts }) => {
  const cols = parts.length > 3 ? 3 : Math.max(parts.length, 1);
  const cards = grid(parts.length, cols, { x: 60, y: 130, w: PAGE.width - 120, h: 1360 }).map((c, i) => {
    const p = parts[i];
    return `<rect x="${c.x}" y="${c.y}" width="${c.w}" height="${c.h}" fill="#fff" stroke="${INK}" stroke-width="1"/>`
      + badge(c.x, c.y, p.number, accent) + text(c.x + 76, c.y + 29, p.label, { size: 22, weight: 700, spacing: 2 })
      + placeFigure(p.image, { x: c.x + 20, y: c.y + 64, w: c.w - 40, h: c.h - 84 }).svg;
  }).join('');
  return frame(brief, sheet, count, accent, cards);
};

/** 05 SPEC: the measured palette (named by the brief), the joint ranges, and every view's check. */
export const specSheet = ({ brief, sheet, count, accent, images, palette, checks }) => {
  // Measured colours carry only what was measured: a name from the brief is listed apart, never pinned to a
  // swatch by list order (it would land on the wrong colour).
  const swatches = palette.slice(0, 8).map((c, i) => {
    const y = 180 + i * 140;
    return `<rect x="60" y="${y}" width="110" height="110" fill="${c.hex}" stroke="${INK}" stroke-width="1"/>`
      + text(200, y + 48, c.hex.toUpperCase(), { size: 30, weight: 700, family: "'DejaVu Sans Mono', monospace" })
      + text(200, y + 86, `${(c.share * 100).toFixed(0)}% of the figure`, { size: 22, fill: MUTED });
  }).join('');
  const named = brief.colours.length
    ? text(560, 150, 'COLOURS NAMED IN THE BRIEF', { size: 20, weight: 700, fill: MUTED, spacing: 3 })
      + brief.colours.map((n, i) => text(560, 210 + i * 48, n, { size: 26, weight: 600 })).join('')
    : '';
  const joints = brief.joints.length
    ? brief.joints.map((j, i) => text(1040, 210 + i * 56, j.name.toUpperCase(), { size: 26, weight: 700 }) + text(1480, 210 + i * 56, j.range, { size: 26, weight: 500, fill: accent, anchor: 'end' })).join('')
    : text(1040, 210, 'No joint ranges given in the brief.', { size: 24, fill: MUTED });
  const checkRows = checks.map((c, i) => text(1580, 210 + i * 42, c.id.toUpperCase(), { size: 19, weight: 700 })
    + text(1800, 210 + i * 42, c.problems.length ? c.problems.join('; ') : 'passes', { size: 19, fill: c.problems.length ? '#c0392b' : MUTED })).join('');
  const thumb = images.front ? placeFigure(images.front, { x: 1040, y: 820, w: 440, h: 640 }, { align: 'bottom' }).svg : '';
  return frame(brief, sheet, count, accent,
    text(60, 150, 'PALETTE (MEASURED FROM THE FRONT VIEW)', { size: 20, weight: 700, fill: MUTED, spacing: 3 }) + swatches + named
    + text(1040, 150, 'JOINT RANGES', { size: 20, weight: 700, fill: MUTED, spacing: 3 }) + joints + thumb
    + text(1580, 150, 'VIEW CHECKS', { size: 20, weight: 700, fill: MUTED, spacing: 3 }) + checkRows);
};

/**
 * The 16-view orbit, one sheet per height (eye level; elevated 30°): eight azimuths in two rows of four, every view
 * scaled to one figure height and standing on its row's ground line, so the turn reads as a turntable. Pure.
 * @param {{slots: {key: string, azimuth: number, elevationDeg: number, job: string}[], elevationDeg: number}} p plus the shared context
 */
export const orbitSheet = ({ brief, sheet, count, accent, images, slots, elevationDeg }) => {
  const views = slots.filter((s) => s.elevationDeg === elevationDeg);
  const colW = (PAGE.width - 200) / 4;
  const height = 560;
  const fit = Math.min(height, ...views.filter((s) => images[s.job]).map((s) => {
    const b = images[s.job].bbox || { x0: 0, y0: 0, x1: images[s.job].width, y1: images[s.job].height };
    return (colW * 0.94 * (b.y1 - b.y0)) / (b.x1 - b.x0);
  }));
  const body = [views.slice(0, 4), views.slice(4)].map((row, r) => {
    const ground = 150 + fit + r * (fit + 120);
    const line = `<line x1="140" y1="${ground}" x2="${PAGE.width - 60}" y2="${ground}" stroke="${INK}" stroke-width="1.5"/>`;
    return line + row.map((s, i) => {
      const img = images[s.job];
      const x = 140 + i * colW;
      const deg = text(x + colW / 2, ground + 44, `${s.azimuth}°`, { size: 26, weight: 700, anchor: 'middle' });
      if (!img) return deg + text(x + colW / 2, ground - 40, 'not drawn', { size: 18, fill: MUTED, anchor: 'middle' });
      const fh = (img.bbox?.y1 ?? img.height) - (img.bbox?.y0 ?? 0);
      return placeFigure(img, { x, y: ground - fit, w: colW, h: fit }, { pad: 0, align: 'bottom', scale: fit / fh }).svg + deg;
    }).join('');
  }).join('');
  const label = text(60, 130, elevationDeg === 0 ? 'EYE LEVEL — EIGHT AZIMUTHS, ONE HEIGHT, ONE GROUND LINE PER ROW' : `ELEVATED ${elevationDeg}° — EIGHT AZIMUTHS`, { size: 20, weight: 700, fill: MUTED, spacing: 3 });
  return frame(brief, sheet, count, accent, label + body);
};

/**
 * One view alone, for a builder that MEASURES: a fixed canvas, the figure scaled to one height and standing on one
 * ground line in every file, on a flat colour (or transparent when `background` is null). The canvas WIDTH is shared
 * by every view of a package and wide enough for its widest one (`normalizedWidth`), so spread wings are never cut
 * off at the sides. Pure.
 */
export const NORMALIZED = Object.freeze({ height: 2048, figure: 1800, ground: 1960, background: '#00b140' });

/** The one canvas width a package's normalized views share: its widest figure at 1800 px tall, plus 4%, to 64 px. Pure. */
export const normalizedWidth = (images) => {
  const widest = Math.max(0.5, ...images.map((img) => {
    const b = img.bbox || { x0: 0, y0: 0, x1: img.width, y1: img.height };
    return (b.x1 - b.x0) / (b.y1 - b.y0);
  }));
  return Math.ceil((widest * NORMALIZED.figure * 1.04) / 64) * 64;
};

export const normalizedView = (img, { width, background = NORMALIZED.background } = {}) => {
  const { height: H, figure, ground } = NORMALIZED;
  const W = width;
  const b = img.bbox || { x0: 0, y0: 0, x1: img.width, y1: img.height };
  const scale = figure / (b.y1 - b.y0);
  const placed = placeFigure(img, { x: 0, y: ground - figure, w: W, h: figure }, { pad: 0, align: 'bottom', scale });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">`
    + (background ? `<rect width="${W}" height="${H}" fill="${background}"/>` : '') + placed.svg + '</svg>';
};
