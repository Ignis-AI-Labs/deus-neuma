// card-charts — the chart a card draws from NUMBERS (Design note, 2026-11-24: […]).
//
// Until this file a card was text in fixed seats: a figure could be SAID on a card, never SHOWN. A chart is a
// field like any other, declared in the card's sidecar with its seat and its limits:
//
//   "fields": { "rows": { "required": true, "label": "...",
//       "chart": { "kind": "bars", "x": 96, "y": 330, "width": 1408, "height": 380, "max": 6, "labelMax": 22 } } }
//
// and placed in the design with {{chart.rows}}. The data is numbers; this module draws them. Same law as the
// rest of the card (card-svg.js): PURE (no IO, no clock, no randomness: same numbers, same bytes) and REFUSE,
// NEVER DEFORM: a value that is not a number, a row too many, a label past its length refuses BY NAME with the
// numbers, and nothing is drawn. A chart is never scaled to flatter: bars start at zero, and a line's range is
// its data's own unless the card's data gives one.
//
// KINDS
//   bars   ranked horizontal bars     data: [{label, value, show?, mark?}]      mark: true = the row that matters;
//                                     rule.stack: label and value on a line, the bar full width under them (tall cards)
//   line   one series over time       data: {points: [n, ...], from?, to?, floor?, ceil?}
//   ring   one share of a whole       data: {value: 0..100, show?}
//
// Colours and faces come from the brand's own tokens, never from the data.

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));
const num = (v) => Math.round(v * 100) / 100;
const finite = (v) => typeof v === 'number' && Number.isFinite(v);
const KINDS = Object.freeze(['bars', 'line', 'ring']);

/** A sidecar's chart rule, checked once when a design is saved or loaded. Pure. */
export const chartRuleRefusals = (name, rule) => {
  const out = [];
  if (!rule || typeof rule !== 'object') return [`field "${name}": chart is an object ({"kind": "bars", "x", "y", "width", "height"})`];
  if (!KINDS.includes(rule.kind)) out.push(`field "${name}": chart kind "${rule.kind}" is not one of ${KINDS.join(', ')}`);
  for (const k of ['x', 'y', 'width', 'height']) {
    if (!finite(rule[k]) || rule[k] < 0 || rule[k] > 8000) out.push(`field "${name}": chart ${k} is a number of card units, 0 to 8000`);
  }
  if (rule.max !== undefined && !(Number.isInteger(rule.max) && rule.max >= 1 && rule.max <= 48)) out.push(`field "${name}": chart max is a whole number, 1 to 48`);
  return out;
};

const show = (row, rule) => (typeof row.show === 'string' && row.show.trim() ? row.show.trim() : `${num(row.value)}${rule.suffix ?? ''}`);

/**
 * Why this chart's data may not be drawn, or [] when it may. Pure.
 * @param {string} name the field
 * @param {object} rule the sidecar's chart rule
 * @param {unknown} value the card's data for it
 * @returns {Array<string>}
 */
export const chartRefusals = (name, rule, value) => {
  const out = [];
  if (rule.kind === 'bars') {
    const max = rule.max ?? 6;
    const labelMax = rule.labelMax ?? 20;
    if (!Array.isArray(value) || value.length === 0) return [`"${name}" is a list of rows: [{"label": "…", "value": 42}], 1 to ${max}`];
    if (value.length > max) out.push(`"${name}" has ${value.length} rows and this card holds ${max} — choose the ${max} that matter`);
    value.forEach((row, i) => {
      const at = `"${name}" row ${i + 1}`;
      if (!row || typeof row !== 'object') { out.push(`${at} is not {label, value}`); return; }
      if (typeof row.label !== 'string' || !row.label.trim()) out.push(`${at} has no label`);
      else if (row.label.length > labelMax) out.push(`${at} label is ${row.label.length} characters and the card holds ${labelMax}`);
      if (!finite(row.value) || row.value < 0) out.push(`${at} value is "${row.value}": a number, zero or more (a bar starts at zero)`);
      else if (show(row, rule).length > (rule.showMax ?? 9)) out.push(`${at} reads "${show(row, rule)}", ${show(row, rule).length} characters, and the card holds ${rule.showMax ?? 9}`);
    });
    if (value.filter((r) => r?.mark).length > 1) out.push(`"${name}" marks ${value.filter((r) => r?.mark).length} rows as the one that matters — mark one`);
    return out;
  }
  if (rule.kind === 'line') {
    const max = rule.max ?? 24;
    const points = value?.points;
    if (!value || typeof value !== 'object' || !Array.isArray(points)) return [`"${name}" is {"points": [1, 2, 3], "from": "…", "to": "…"}: 2 to ${max} numbers in order of time`];
    if (points.length < 2) out.push(`"${name}" has ${points.length} point: a line needs at least 2`);
    if (points.length > max) out.push(`"${name}" has ${points.length} points and this card holds ${max}`);
    points.forEach((p, i) => { if (!finite(p)) out.push(`"${name}" point ${i + 1} is "${p}", not a number`); });
    for (const k of ['from', 'to']) {
      if (value[k] !== undefined && (typeof value[k] !== 'string' || value[k].length > (rule.labelMax ?? 14))) out.push(`"${name}" ${k} is words, at most ${rule.labelMax ?? 14} characters`);
    }
    for (const k of ['floor', 'ceil']) if (value[k] !== undefined && !finite(value[k])) out.push(`"${name}" ${k} is a number`);
    if (finite(value.floor) && finite(value.ceil) && value.floor >= value.ceil) out.push(`"${name}" floor is not below its ceil`);
    return out;
  }
  if (rule.kind === 'ring') {
    if (!value || typeof value !== 'object' || !finite(value.value) || value.value < 0 || value.value > 100) return [`"${name}" is {"value": 0 to 100} — a share of a whole`];
    if (value.show !== undefined && (typeof value.show !== 'string' || value.show.length > (rule.showMax ?? 6))) out.push(`"${name}" show is words, at most ${rule.showMax ?? 6} characters`);
    return out;
  }
  return [`"${name}": no chart of kind "${rule.kind}"`];
};

const role = (tokens, key, fallback) => tokens?.colors?.[key] ?? tokens?.colors?.[fallback] ?? '#FFFFFF';

// ---- bars: a label, a track of cells, the bar as lit cells, the value at its end. The marked row burns in the
// accent with a glow; the rest stand in ink, so the eye lands on the one that matters and reads the others after.
const bars = (id, rule, rows, tokens) => {
  const { x, y, width, height } = rule;
  const accent = role(tokens, 'accent'); const ink = role(tokens, 'ink'); const muted = role(tokens, 'muted', 'ink'); const line = role(tokens, 'hairline', 'muted');
  const face = tokens?.type?.data ?? 'monospace';
  const n = rows.length; const rowH = height / n; const barH = Math.min(rowH * 0.42, 46);
  const labelW = rule.labelWidth ?? Math.round(width * 0.27); const valueW = rule.valueWidth ?? Math.round(width * 0.13);
  const trackX = x + labelW; const trackW = width - labelW - valueW;
  const top = Math.max(...rows.map((r) => r.value), 0) || 1;
  const cell = rule.cell ?? 14; const gap = 4; const cells = Math.max(4, Math.floor(trackW / (cell + gap)));
  const fs = Math.min(rule.fontSize ?? 30, rowH * 0.5);
  const out = [`<g font-family="${esc(face)}">`, `<defs><filter id="${id}-glow" x="-10%" y="-80%" width="120%" height="260%"><feGaussianBlur stdDeviation="7"/></filter></defs>`];
  rows.forEach((row, i) => {
    const cy = y + rowH * i + rowH / 2; const lit = Math.round((row.value / top) * cells); const hot = Boolean(row.mark);
    const colour = hot ? accent : ink;
    // STACKED (a tall card): the label and its value share a line, the bar runs the full width under them.
    if (rule.stack) {
      const full = Math.max(4, Math.floor(width / (cell + gap))); const litS = Math.round((row.value / top) * full); const ty = y + rowH * i + fs * 1.15; const by = ty + fs * 0.55; const bh = Math.min(rowH - fs * 2.2, 44);
      out.push(`<text x="${num(x)}" y="${num(ty)}" font-size="${num(fs)}" fill="${hot ? accent : ink}" opacity="${hot ? 1 : 0.85}" font-weight="${hot ? 700 : 400}" letter-spacing="0.04em">${esc(row.label.toUpperCase())}</text>`,
        `<text x="${num(x + width)}" y="${num(ty)}" text-anchor="end" font-size="${num(fs * 1.15)}" font-weight="700" fill="${hot ? accent : ink}">${esc(show(row, rule))}</text>`);
      if (hot) out.push(`<rect x="${num(x)}" y="${num(by)}" width="${num(litS * (cell + gap) - gap)}" height="${num(bh)}" fill="${accent}" opacity="0.55" filter="url(#${id}-glow)"/>`);
      for (let c = 0; c < full; c += 1) out.push(`<rect x="${num(x + c * (cell + gap))}" y="${num(by)}" width="${cell}" height="${num(bh)}" fill="${c < litS ? colour : line}" opacity="${c < litS ? (hot ? 1 : 0.62) : 0.5}"/>`);
      return;
    }
    out.push(`<text x="${num(x)}" y="${num(cy + fs * 0.35)}" font-size="${num(fs)}" fill="${hot ? accent : ink}" opacity="${hot ? 1 : 0.82}" font-weight="${hot ? 700 : 400}" letter-spacing="0.04em">${esc(row.label.toUpperCase())}</text>`);
    if (hot) out.push(`<rect x="${num(trackX)}" y="${num(cy - barH / 2)}" width="${num(lit * (cell + gap) - gap)}" height="${num(barH)}" fill="${accent}" opacity="0.55" filter="url(#${id}-glow)"/>`);
    for (let c = 0; c < cells; c += 1) {
      const on = c < lit;
      out.push(`<rect x="${num(trackX + c * (cell + gap))}" y="${num(cy - barH / 2)}" width="${cell}" height="${num(barH)}" fill="${on ? colour : line}" opacity="${on ? (hot ? 1 : 0.62) : 0.5}"/>`);
    }
    out.push(`<text x="${num(x + width)}" y="${num(cy + fs * 0.38)}" text-anchor="end" font-size="${num(fs * 1.12)}" font-weight="700" fill="${hot ? accent : ink}">${esc(show(row, rule))}</text>`);
    if (i < n - 1) out.push(`<line x1="${num(x)}" y1="${num(y + rowH * (i + 1))}" x2="${num(x + width)}" y2="${num(y + rowH * (i + 1))}" stroke="${line}" stroke-width="1" opacity="0.7"/>`);
  });
  if (rule.stack) { out.push('</g>'); return out.join(''); }
  out.push(`<text x="${num(trackX)}" y="${num(y + height + fs * 0.9)}" font-size="${num(fs * 0.6)}" fill="${muted}" letter-spacing="0.12em">0</text>`,
    `<text x="${num(trackX + cells * (cell + gap) - gap)}" y="${num(y + height + fs * 0.9)}" text-anchor="end" font-size="${num(fs * 0.6)}" fill="${muted}" letter-spacing="0.12em">${esc(`${num(top)}${rule.suffix ?? ''}`)}</text>`, '</g>');
  return out.join('');
};

// ---- line: the series, its area, a grid with its true range written on it, and the last point marked.
const line = (id, rule, data, tokens) => {
  const { x, y, width, height } = rule;
  const accent = role(tokens, 'accent'); const ink = role(tokens, 'ink'); const muted = role(tokens, 'muted', 'ink'); const hair = role(tokens, 'hairline', 'muted');
  const face = tokens?.type?.data ?? 'monospace'; const pts = data.points;
  const lo = finite(data.floor) ? data.floor : Math.min(...pts); const hi = finite(data.ceil) ? data.ceil : Math.max(...pts);
  const span = hi - lo || 1; const fs = rule.fontSize ?? 24; const padL = rule.bare ? 0 : fs * 3.4; const padB = rule.bare ? 0 : fs * 1.7;
  const w = width - padL; const h = height - padB;
  const px = (i) => x + padL + (w * i) / (pts.length - 1); const py = (v) => y + h - ((Math.min(Math.max(v, lo), hi) - lo) / span) * h;
  const path = pts.map((v, i) => `${i ? 'L' : 'M'}${num(px(i))} ${num(py(v))}`).join(' ');
  const out = [`<g font-family="${esc(face)}">`,
    `<defs><linearGradient id="${id}-area" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="${accent}" stop-opacity="0.34"/><stop offset="100%" stop-color="${accent}" stop-opacity="0"/></linearGradient>`
    + `<filter id="${id}-glow" x="-5%" y="-30%" width="110%" height="160%"><feGaussianBlur stdDeviation="6"/></filter></defs>`];
  if (!rule.bare) {
    for (let g = 0; g <= 4; g += 1) {
      const gy = y + (h * g) / 4; const v = hi - (span * g) / 4;
      out.push(`<line x1="${num(x + padL)}" y1="${num(gy)}" x2="${num(x + width)}" y2="${num(gy)}" stroke="${hair}" stroke-width="1" stroke-dasharray="${g === 4 ? '0' : '3 9'}" opacity="0.8"/>`,
        `<text x="${num(x + padL - fs * 0.5)}" y="${num(gy + fs * 0.34)}" text-anchor="end" font-size="${num(fs * 0.8)}" fill="${muted}">${esc(`${num(v)}${rule.suffix ?? ''}`)}</text>`);
    }
    pts.forEach((_, i) => out.push(`<line x1="${num(px(i))}" y1="${num(y + h)}" x2="${num(px(i))}" y2="${num(y + h + 8)}" stroke="${muted}" stroke-width="1.5" opacity="0.7"/>`));
    if (data.from) out.push(`<text x="${num(x + padL)}" y="${num(y + h + fs * 1.5)}" font-size="${num(fs * 0.8)}" fill="${muted}" letter-spacing="0.1em">${esc(data.from.toUpperCase())}</text>`);
    if (data.to) out.push(`<text x="${num(x + width)}" y="${num(y + h + fs * 1.5)}" text-anchor="end" font-size="${num(fs * 0.8)}" fill="${muted}" letter-spacing="0.1em">${esc(data.to.toUpperCase())}</text>`);
  }
  const lastX = px(pts.length - 1); const lastY = py(pts[pts.length - 1]);
  out.push(`<path d="${path} L${num(lastX)} ${num(y + h)} L${num(px(0))} ${num(y + h)} Z" fill="url(#${id}-area)"/>`,
    `<path d="${path}" fill="none" stroke="${accent}" stroke-width="${rule.bare ? 5 : 9}" opacity="0.5" filter="url(#${id}-glow)"/>`,
    `<path d="${path}" fill="none" stroke="${accent}" stroke-width="${rule.bare ? 3 : 4}" stroke-linejoin="round" stroke-linecap="round"/>`);
  if (!rule.bare) pts.forEach((v, i) => out.push(`<rect x="${num(px(i) - 4)}" y="${num(py(v) - 4)}" width="8" height="8" fill="${i === pts.length - 1 ? accent : ink}" opacity="${i === pts.length - 1 ? 1 : 0.75}"/>`));
  out.push(`<circle cx="${num(lastX)}" cy="${num(lastY)}" r="${rule.bare ? 7 : 15}" fill="none" stroke="${accent}" stroke-width="2.5"/>`, '</g>');
  return out.join('');
};

// ---- ring: one share of a whole, as lit ticks round a dial, the figure in its middle.
const ring = (id, rule, data, tokens) => {
  const { x, y, width, height } = rule;
  const accent = role(tokens, 'accent'); const ink = role(tokens, 'ink'); const hair = role(tokens, 'hairline', 'muted');
  const face = tokens?.type?.numeral ?? tokens?.type?.data ?? 'monospace';
  const cx = x + width / 2; const cy = y + height / 2; const r = Math.min(width, height) / 2 - 6; const ticks = rule.ticks ?? 60; const lit = Math.round((data.value / 100) * ticks);
  const out = [`<g font-family="${esc(face)}">`, `<defs><filter id="${id}-glow" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="8"/></filter></defs>`,
    `<circle cx="${num(cx)}" cy="${num(cy)}" r="${num(r * 0.66)}" fill="none" stroke="${hair}" stroke-width="1" stroke-dasharray="2 8"/>`];
  const arc = (width_, colour, opacity, extra = '') => {
    const parts = [];
    for (let t = 0; t < lit; t += 1) {
      const a = (-90 + (360 * t) / ticks) * (Math.PI / 180);
      parts.push(`<line x1="${num(cx + Math.cos(a) * r * 0.78)}" y1="${num(cy + Math.sin(a) * r * 0.78)}" x2="${num(cx + Math.cos(a) * r)}" y2="${num(cy + Math.sin(a) * r)}"/>`);
    }
    return `<g stroke="${colour}" stroke-width="${width_}" opacity="${opacity}"${extra}>${parts.join('')}</g>`;
  };
  const rest = [];
  for (let t = lit; t < ticks; t += 1) {
    const a = (-90 + (360 * t) / ticks) * (Math.PI / 180);
    rest.push(`<line x1="${num(cx + Math.cos(a) * r * 0.86)}" y1="${num(cy + Math.sin(a) * r * 0.86)}" x2="${num(cx + Math.cos(a) * r)}" y2="${num(cy + Math.sin(a) * r)}"/>`);
  }
  const words = typeof data.show === 'string' && data.show.trim() ? data.show.trim() : `${num(data.value)}%`;
  out.push(`<g stroke="${hair}" stroke-width="3" opacity="0.9">${rest.join('')}</g>`, arc(9, accent, 0.5, ` filter="url(#${id}-glow)"`), arc(5, accent, 1),
    `<text x="${num(cx)}" y="${num(cy + r * 0.16)}" text-anchor="middle" font-size="${num(r * 0.46)}" font-weight="700" fill="${ink}">${esc(words)}</text>`, '</g>');
  return out.join('');
};

/**
 * Draw one chart. Pure. Call only with data chartRefusals passed.
 * @param {string} name the field (its ids are scoped by it, so two charts on a card never collide)
 * @param {object} rule the sidecar's chart rule
 * @param {unknown} value the card's data
 * @param {object} tokens the brand's tokens
 * @returns {string} an SVG fragment
 */
export const renderChart = (name, rule, value, tokens) => {
  const id = `chart-${String(name).replace(/[^a-zA-Z0-9_-]/g, '')}`;
  if (rule.kind === 'bars') return bars(id, rule, value, tokens);
  if (rule.kind === 'line') return line(id, rule, value, tokens);
  if (rule.kind === 'ring') return ring(id, rule, value, tokens);
  return '';
};
