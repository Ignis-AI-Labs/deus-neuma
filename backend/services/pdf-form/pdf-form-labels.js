// WHAT A FIELD IS CALLED (pdf-form.js) — the printed words that label a form's field, found by where they stand.
// A form rarely names its fields for a reader (a W-9 calls line 1 "f1_01"), so the label is read off the page:
//   - a line to write on: the words hard against its left (a row of leader dots is walked across), else the print
//     that starts over it, else words further along its line;
//   - a box to tick: the words on whichever side stands closer;
//   - a label that wraps over two or three lines is taken whole, from its first line;
//   - a number split into boxes (an SSN in 3 + 2 + 4) takes the heading over the whole row, and says which boxes.
// Keir, House Aldmere, 2026-11-25, after filling a W-9: […] All pure.

const NEAR = 260;   // how far (in points) a label is looked for beside a field
const ABOVE = 26;   // …and above it
const GAP = 9;      // a label ends where the next thing on its line begins
const HARD = 40;    // "hard against" a field
const LONG = 180;
const one = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();
const said = (w) => /[\p{L}\p{N}]/u.test(w.str);
const words = (list) => one([...list].sort((a, b) => a.x - b.x).map((w) => w.str).join(' '));

// The words that follow one another on one line with no wide gap, from the one nearest the field.
const run = (list, toward) => {
  if (!list.length) return [];
  const first = list[0];
  const kept = [first];
  for (const w of list.filter((x) => x !== first && Math.abs(x.y - first.y) <= 2)) {
    const last = kept.at(-1);
    if ((toward === 'left' ? last.x - (w.x + w.w) : w.x - (last.x + last.w)) > GAP) break;
    kept.push(w);
  }
  return kept;
};

// A label that wraps: the lines printed straight above this one, a line's spacing apart, joined from the top.
const whole = (kept, all) => {
  if (!kept.length) return '';
  const lines = [kept];
  for (let n = 0; n < 3; n += 1) {
    const top = lines[0];
    const y = top[0].y;
    const from = Math.min(...top.map((w) => w.x));
    const to = Math.max(...top.map((w) => w.x + w.w));
    const step = (top[0].h || 8) * 1.3 + 0.5;
    const up = all.filter((w) => said(w) && w.y > y + 2 && w.y - y <= step && w.x < to && w.x + w.w > from - 30);
    if (!up.length) break;
    const lineY = Math.min(...up.map((w) => w.y));
    const row = all.filter((w) => w.str.trim() && Math.abs(w.y - lineY) <= 2).sort((a, b) => a.x - b.x);
    // the stretch of that line this label belongs to (another column's print on the same line is left out)
    const parts = row.reduce((acc, w) => { const last = acc.at(-1)?.at(-1); if (last && w.x - (last.x + last.w) <= GAP) acc.at(-1).push(w); else acc.push([w]); return acc; }, []);
    // …and a wrapped label's lines start at one left edge (a line number may hang a little further out)
    const part = parts.find((p) => p.some((w) => up.includes(w)))?.filter((w) => w.x >= from - 30);
    if (!part?.length) break;
    lines.unshift(part);
  }
  return one(lines.map(words).join(' ')).slice(0, LONG);
};

/**
 * pure — the printed words that label a field.
 * @param {number[]} rect - the field's [x1, y1, x2, y2] on the page (origin bottom-left)
 * @param {Array<{str: string, x: number, y: number, w: number, h?: number}>} all - the page's text, each with where it stands
 * @param {'tick'|'one-of'|string} kind
 */
export const labelOf = (rect, all, kind) => {
  const [x1, y1, x2, y2] = rect;
  const mid = (y1 + y2) / 2;
  const line = all.filter((w) => w.str.trim() && (Math.abs(w.y - y1) <= Math.max(6, (y2 - y1) * 0.8) || (w.y <= mid + 3 && w.y >= y1 - 4)));
  const right = line.filter((w) => w.x >= x2 - 1 && w.x - x2 <= NEAR).sort((a, b) => a.x - b.x);
  const left = line.filter((w) => w.x + w.w <= x1 + 1 && x1 - (w.x + w.w) <= NEAR).sort((a, b) => b.x - a.x);
  const above = all.filter((w) => said(w) && w.y > y2 - 2 && w.y - y2 <= ABOVE && w.x < x2 && w.x + w.w > x1 - 4).sort((a, b) => a.y - b.y || a.x - b.x);
  const rightSaid = right.filter(said);
  const leftSaid = left.filter(said);
  const pick = (...tries) => { for (const [list, toward] of tries) { const got = whole(run(list, toward), all); if (got) return got; } return ''; };
  if (kind === 'tick' || kind === 'one-of') {
    const gapRight = right.length ? right[0].x - x2 : Infinity;
    const gapLeft = left.length ? x1 - (left[0].x + left[0].w) : Infinity;
    return gapLeft + 2 < gapRight
      ? pick([leftSaid, 'left'], [rightSaid, 'right'], [above, 'right'])
      : pick([rightSaid, 'right'], [leftSaid, 'left'], [above, 'right']);
  }
  // Leader dots lead the eye from a label to its field: walk across them, then take what stands hard against that.
  let reach = x1;
  for (const w of left) { if (said(w) || reach - (w.x + w.w) > HARD) break; reach = w.x; }
  const hardLeft = leftSaid.filter((w) => reach - (w.x + w.w) <= HARD);
  const over = above.filter((w) => w.x >= x1 - 6);
  return pick([hardLeft, 'left'], [over, 'right'], [leftSaid, 'left'], [above, 'right'], [rightSaid, 'right']);
};

/**
 * pure — when the words beside a field say almost nothing, the nearest line of print above it, so it is still told apart.
 */
export const contextOf = (rect, all) => {
  const [x1, , x2, y2] = rect;
  const above = all.filter((w) => w.str.replace(/[^\p{L}\p{N}]/gu, '').length >= 3 && w.y > y2 - 2 && w.y - y2 <= 90 && w.x < x2 + 40 && w.x + w.w > x1 - 200)
    .sort((a, b) => a.y - b.y || a.x - b.x);
  if (!above.length) return '';
  return one(above.filter((w) => Math.abs(w.y - above[0].y) <= 2).map((w) => w.str).join(' ')).slice(0, 140);
};

/**
 * pure — a number split into boxes across several fields on one row: each takes the heading printed over the whole
 * row and says which boxes it is. A field the form itself names (`said`) keeps its name.
 * @param {object[]} fields - one page's fields ({rect, comb, maxLength, label, said})
 * @returns {object[]} the same fields, the split rows relabelled
 */
export const combRowLabels = (fields, all) => {
  const rows = [];
  for (const f of fields.filter((x) => x.comb && x.maxLength)) {
    const row = rows.find((r) => Math.abs(r[0].rect[1] - f.rect[1]) <= 2 && Math.abs(r[0].rect[3] - f.rect[3]) <= 2);
    if (row) row.push(f); else rows.push([f]);
  }
  const named = new Map();
  for (const row of rows.filter((r) => r.length > 1)) {
    row.sort((a, b) => a.rect[0] - b.rect[0]);
    const span = [row[0].rect[0], row[0].rect[1], row.at(-1).rect[2], row[0].rect[3]];
    const over = all.filter((w) => said(w) && w.y > span[3] - 2 && w.y - span[3] <= ABOVE && w.x < span[2] && w.x + w.w > span[0] - 4).sort((a, b) => a.y - b.y || a.x - b.x);
    const head = over.length ? words(over.filter((w) => Math.abs(w.y - over[0].y) <= 2)) : '';
    if (!head) continue;
    const total = row.reduce((sum, f) => sum + f.maxLength, 0);
    let at = 0;
    for (const f of row) { if (!f.said) named.set(f, `${head} (boxes ${at + 1}–${at + f.maxLength} of ${total})`); at += f.maxLength; }
  }
  return fields.map((f) => (named.has(f) ? { ...f, label: named.get(f) } : f));
};

const SCAN = 110;   // a label is a handle to scan, not the form's instructions
// pure — a long label kept to its first sentence, else cut at a word and marked as cut
const brief = (label) => {
  if (label.length <= SCAN) return label;
  const stop = label.slice(0, SCAN + 1).search(/[.?:)]\s(?=\S)/);
  if (stop >= 24) return label.slice(0, stop + 1);
  return `${label.slice(0, SCAN).replace(/\s+\S*$/, '')}…`;
};

/**
 * pure — every label short enough to scan, and no two fields of one page under one label: where a box to tick and
 * a space to write share their words ("Other (see instructions)"), the space to write says that it is one; fields
 * still alike are numbered along the page.
 * @param {object[]} fields - in reading order ({page, kind, label})
 */
export const tidyLabels = (fields) => {
  const short = fields.map((f) => ({ ...f, label: brief(f.label ?? '') }));
  const alike = (f) => short.filter((g) => g.page === f.page && g.label === f.label);
  const told = short.map((f) => {
    if (!f.label || alike(f).length < 2) return f;
    const boxed = (g) => g.kind === 'tick' || g.kind === 'one-of';
    return !boxed(f) && alike(f).some(boxed) ? { ...f, label: `${f.label} — the space to write in` } : f;
  });
  return told.map((f) => {
    const same = told.filter((g) => g.page === f.page && g.label === f.label);
    return f.label && same.length > 1 ? { ...f, label: `${f.label} (${same.indexOf(f) + 1} of ${same.length})` } : f;
  });
};
