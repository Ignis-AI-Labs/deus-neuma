// MEASURE VIEWS — read each drawn picture's pixels: where the figure is (its bounding box against the plain
// background), how plain that background is, and the figure's main colours. Runs inside headless Chromium
// (already in the app for brand cards), so no image library is added. impure — browser, disk.

import fs from 'fs/promises';
import { chromium } from 'playwright';

// Runs in the page. The picture is read at most 512 px on its long side; the box is scaled back to full size.
const ANALYSE = async ({ src, k }) => {
  const img = new globalThis.Image();
  img.src = src;
  await img.decode();
  const s = Math.min(1, 512 / Math.max(img.width, img.height));
  const w = Math.max(1, Math.round(img.width * s)); const h = Math.max(1, Math.round(img.height * s));
  const c = globalThis.document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0, w, h);
  const d = g.getImageData(0, 0, w, h).data;
  const px = (x, y) => { const i = (y * w + x) * 4; return [d[i], d[i + 1], d[i + 2]]; };
  const border = [];
  for (let x = 0; x < w; x += 2) { border.push(px(x, 0), px(x, h - 1)); }
  for (let y = 0; y < h; y += 2) { border.push(px(0, y), px(w - 1, y)); }
  const med = [0, 1, 2].map((ch) => border.map((p) => p[ch]).sort((a, b) => a - b)[border.length >> 1]);
  const dist = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
  const bgSpread = Math.sqrt(border.reduce((t, p) => t + dist(p, med) ** 2, 0) / border.length);
  // Background = everything reachable from the edge through background-like colour (a flood fill), so a white
  // part INSIDE the figure stays figure even on a light grey background. The fill grows step by step: a pixel joins
  // when it is close to the background pixel beside it (a soft gradient or vignette is followed) and not too far
  // from the overall background colour (so the fill cannot walk into the figure). Every edge pixel starts as
  // background: a drawn view's frame edge is background by construction.
  const bg = new Uint8Array(w * h);
  const stack = [];
  const take = (i) => { bg[i] = 1; stack.push(i); };
  const grow = (from, x, y) => {
    const i = y * w + x;
    if (bg[i]) return;
    const p = px(x, y);
    if (dist(p, px(from % w, (from / w) | 0)) < 10 && dist(p, med) < 70) take(i);
  };
  for (let x = 0; x < w; x++) { take(x); take((h - 1) * w + x); }
  for (let y = 1; y < h - 1; y++) { take(y * w); take(y * w + w - 1); }
  while (stack.length) {
    const i = stack.pop(); const x = i % w; const y = (i / w) | 0;
    if (x > 0) grow(i, x - 1, y); if (x < w - 1) grow(i, x + 1, y); if (y > 0) grow(i, x, y - 1); if (y < h - 1) grow(i, x, y + 1);
  }
  // Pockets of background trapped inside the figure (between strands of hair, between an arm and the body) are
  // background too when they match it closely and are big enough not to be a highlight.
  const seen = new Uint8Array(w * h);
  for (let start = 0; start < w * h; start++) {
    if (bg[start] || seen[start] || dist(px(start % w, (start / w) | 0), med) >= 12) continue;
    const comp = [start]; seen[start] = 1;
    for (let n = 0; n < comp.length; n++) {
      const i = comp[n]; const x = i % w; const y = (i / w) | 0;
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1]) {
        if (j >= 0 && !seen[j] && !bg[j] && dist(px(j % w, (j / w) | 0), med) < 12) { seen[j] = 1; comp.push(j); }
      }
    }
    if (comp.length >= 150) for (const i of comp) bg[i] = 1;
  }
  const rows = new Array(h).fill(0); const cols = new Array(w).fill(0); const fg = [];
  const mask = g.createImageData(w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (!bg[i]) { rows[y]++; cols[x]++; mask.data[i * 4 + 3] = 255; if ((x + y) % 3 === 0) fg.push(px(x, y)); }
  }
  // The cut-out: the full-size picture with the background made transparent. The small mask is scaled up with
  // smoothing, which softens the edge by a pixel or two instead of leaving a jagged fringe.
  const mc = globalThis.document.createElement('canvas'); mc.width = w; mc.height = h; mc.getContext('2d').putImageData(mask, 0, 0);
  const full = globalThis.document.createElement('canvas'); full.width = img.width; full.height = img.height;
  const fgx = full.getContext('2d'); fgx.drawImage(img, 0, 0);
  fgx.globalCompositeOperation = 'destination-in'; fgx.imageSmoothingEnabled = true; fgx.drawImage(mc, 0, 0, img.width, img.height);
  const cutout = full.toDataURL('image/png');
  // A row or column counts as figure only past a sliver, so a stray speck does not stretch the box.
  const span = (arr, min) => { const a = arr.findIndex((v) => v > min); const b = arr.length - 1 - [...arr].reverse().findIndex((v) => v > min); return a < 0 ? null : [a, b]; };
  const ys = span(rows, Math.max(1, w * 0.004)); const xs = span(cols, Math.max(1, h * 0.004));
  const bbox = ys && xs ? { x0: Math.floor(xs[0] / s), y0: Math.floor(ys[0] / s), x1: Math.ceil((xs[1] + 1) / s), y1: Math.ceil((ys[1] + 1) / s) } : null;
  // k-means on the figure's pixels for its main colours.
  let centres = fg.filter((_, i) => i % Math.max(1, Math.floor(fg.length / k)) === 0).slice(0, k);
  let counts = [];
  for (let it = 0; it < 12 && centres.length; it++) {
    const sums = centres.map(() => [0, 0, 0]); counts = centres.map(() => 0);
    for (const p of fg) {
      let best = 0; let bd = Infinity;
      centres.forEach((cc, j) => { const dd = dist(p, cc); if (dd < bd) { bd = dd; best = j; } });
      sums[best][0] += p[0]; sums[best][1] += p[1]; sums[best][2] += p[2]; counts[best]++;
    }
    centres = centres.map((cc, j) => (counts[j] ? sums[j].map((v) => v / counts[j]) : cc));
  }
  const hex = (p) => `#${p.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
  const total = fg.length || 1;
  const palette = centres.map((cc, j) => ({ hex: hex(cc), share: counts[j] / total })).filter((p) => p.share > 0.01).sort((a, b) => b.share - a.share);
  return { width: img.width, height: img.height, bbox, bgSpread, palette, cutout };
};

/**
 * Render one sheet's SVG to a PNG at its own pixel size. The sheet nests an <svg> per picture, so the page is
 * shot whole rather than by selecting one svg element. impure — browser, disk.
 */
export const rasterizeSheet = async (svg, out, { width, height, transparent = false }) => {
  const browser = await chromium.launch({ args: ['--disable-gpu'] });
  try {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
    await page.setContent(`<style>html,body{margin:0;padding:0;background:transparent}svg{display:block}</style>${svg}`);
    await page.evaluate(() => globalThis.document.fonts.ready);
    await page.screenshot({ path: out, clip: { x: 0, y: 0, width, height }, omitBackground: transparent });
  } finally {
    await browser.close();
  }
};

/**
 * Measure every picture: {id → {width, height, bbox, bgSpread, palette, href}}. The href is the figure cut out
 * of its background (a transparent PNG data URL), ready for the sheet SVG. impure — browser, disk.
 * @param {{id: string, path: string}[]} pictures
 */
export const measureViews = async (pictures, { k = 6 } = {}) => {
  const browser = await chromium.launch({ args: ['--disable-gpu'] });
  try {
    const page = await browser.newPage();
    const out = {};
    for (const { id, path } of pictures) {
      const src = `data:image/png;base64,${(await fs.readFile(path)).toString('base64')}`;
      const { cutout, ...m } = await page.evaluate(ANALYSE, { src, k });
      out[id] = { ...m, href: cutout };
    }
    return out;
  } finally {
    await browser.close();
  }
};

// Runs in the page: silhouette IoU of two same-size transparent pictures, the second mirrored left-right. Read at 384 px
// wide (enough for a silhouette, cheap). Opaque = alpha over half.
const PAIR_IOU = async ({ a, b }) => {
  const load = async (src) => { const img = new globalThis.Image(); img.src = src; await img.decode(); return img; };
  const [ia, ib] = await Promise.all([load(a), load(b)]);
  const w = 384; const h = Math.round((ia.height * w) / ia.width);
  const mask = (img, mirror) => {
    const c = globalThis.document.createElement('canvas'); c.width = w; c.height = h;
    const g = c.getContext('2d', { willReadFrequently: true });
    if (mirror) { g.translate(w, 0); g.scale(-1, 1); }
    g.drawImage(img, 0, 0, w, h);
    const d = g.getImageData(0, 0, w, h).data;
    const m = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) m[i] = d[i * 4 + 3] > 128 ? 1 : 0;
    return m;
  };
  const ma = mask(ia, false); const mb = mask(ib, true);
  let both = 0; let either = 0;
  for (let i = 0; i < ma.length; i++) { both += ma[i] & mb[i]; either += ma[i] | mb[i]; }
  return either ? both / either : 0;
};

/**
 * How well opposite views agree as one object: for each pair, the IoU of view A's silhouette with view B's mirrored
 * (seen from the opposite side, any object's outline is the mirror image). Both pictures must share one canvas,
 * scale and ground line (the normalized views do). impure — browser, disk.
 * @param {{key: string, a: string, b: string}[]} pairs paths to transparent normalized views
 */
export const mirrorPairScores = async (pairs) => {
  const browser = await chromium.launch({ args: ['--disable-gpu'] });
  try {
    const page = await browser.newPage();
    const out = {};
    for (const { key, a, b } of pairs) {
      const read = async (p) => `data:image/png;base64,${(await fs.readFile(p)).toString('base64')}`;
      out[key] = await page.evaluate(PAIR_IOU, { a: await read(a), b: await read(b) });
    }
    return out;
  } finally {
    await browser.close();
  }
};
