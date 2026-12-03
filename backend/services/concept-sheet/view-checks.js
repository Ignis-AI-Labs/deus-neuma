// VIEW CHECKS — what code can tell about a drawn view without a person looking: is the whole figure in frame,
// is it big enough to read, is the background plain, and has its colour drifted from the front's. Each problem
// is named in plain words so the view can be redrawn with a new seed. Pure.

const FULL_BODY = new Set(['front', 'right', 'back', 'left', 'quarter']);

/** sRGB hex → CIE Lab (D65), for colour distances a person would agree with. Pure. */
export const hexToLab = (hex) => {
  const n = parseInt(String(hex).replace('#', ''), 16);
  const lin = (c) => { const v = c / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(lin);
  const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const x = f((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047);
  const y = f(0.2126 * r + 0.7152 * g + 0.0722 * b);
  const z = f((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
};

const deltaE = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/**
 * How far a view's colours sit from the front's: each of the view's colours (weighted by its share of the figure)
 * to the nearest front colour, in ΔE. About 10 is a lighting shift; past 20 the design's colours have changed. Pure.
 */
export const colourDrift = (palette, frontPalette) => {
  const front = frontPalette.map((c) => hexToLab(c.hex));
  const total = palette.reduce((s, c) => s + c.share, 0) || 1;
  return palette.reduce((s, c) => {
    const lab = hexToLab(c.hex);
    return s + (c.share / total) * Math.min(...front.map((f) => deltaE(lab, f)));
  }, 0);
};

/**
 * The problems with one drawn view, as plain sentences (empty = it passes).
 * @param {string} id view id ('front', 'right', 'detail-01-a', …)
 * @param {{width: number, height: number, bbox: {x0:number,y0:number,x1:number,y1:number}|null,
 *   bgSpread: number, palette: {hex: string, share: number}[]}} m measured view
 * @param {{palette: {hex: string, share: number}[]}|null} front the front's measurements
 */
export const viewProblems = (id, m, front) => {
  const out = [];
  if (!m.bbox) return ['nothing stands out from the background'];
  const edge = Math.max(2, Math.round(m.height * 0.01));
  if (FULL_BODY.has(id) || id.startsWith('orbit-')) {
    if (m.bbox.y0 <= edge) out.push('the top of the head touches the frame');
    if (m.bbox.y1 >= m.height - 1 - edge) out.push('the feet are cut off by the frame');
    if ((m.bbox.y1 - m.bbox.y0) / m.height < 0.6) out.push('the figure fills less than 60% of the height');
  }
  // A soft studio gradient spreads ~20; a busy or scenic background spreads far more (60+).
  // A close-up fills its frame on purpose, so its edge pixels are the part, not the background.
  if (m.bgSpread > 30 && !id.startsWith('detail-')) out.push('the background is not plain');
  if (front && id !== 'front') {
    const drift = colourDrift(m.palette, front.palette);
    if (drift > 20) out.push(`its colours drifted from the front (ΔE ${drift.toFixed(0)})`);
  }
  return out;
};

/** Opposite eye-level views, each pair's two azimuths (any object seen from opposite sides shows mirrored outlines). */
export const OPPOSITE_PAIRS = Object.freeze([[0, 180], [45, 225], [90, 270], [135, 315]]);

/**
 * The pairs whose outlines disagree, in plain words (empty = they agree). Two drawings of one rigid object score near
 * 1; below `floor` one of the two should be redrawn (the sentence names both). Pure.
 * @param {Record<string, number>} scores pair key ("0-180") → IoU
 */
export const pairProblems = (scores, floor = 0.75) => Object.entries(scores)
  .filter(([, iou]) => iou < floor)
  .map(([key, iou]) => { const [a, b] = key.split('-'); return `the ${a}° and ${b}° outlines disagree (IoU ${iou.toFixed(2)}); redraw one of them`; });
