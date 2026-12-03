// WRITING BESIDE A PRINTED LABEL (pdf-form.js) — a form's blank that is NOT a field.
// Many forms print "Date" beside an empty stretch of line and give it no field (a W-9's date is one): a being asked
// to […] then finds nothing to fill. Here the being names the printed label and the text is set on
// that label's own line, just after it, in the size the form's fields use, measured so it stops before the next
// print on the line. It is drawn onto the copy as a text note any viewer shows and prints.
// A signature is never written: a typed name is not a signature, and signing is the person's own act.
// Design note, 2026-11-25: […]
// All pure.
import { tidy, widthOf } from './pdf-form-fit.js';

const one = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();
const bare = (v) => one(v).replace(/[:._\s]+$/, '').toLowerCase();
const BLANK_LABELS = /^(?:date|dated|date signed|title|print(?:ed)? name|name|phone|telephone|email|e-mail)$/;
const SIGNING = /\bsign(?:ature|ed|ing)?\b|\bsign here\b|\binitials?\b/i;
const MARGIN = 36;

/**
 * pure — the printed labels on a page that stand beside a blank with no field ("Date" on a signature line).
 * @param {number} page @param {Array<{str, x, y, w}>} words @param {object[]} fields - the form's fields ({page, rect})
 * @returns {Array<{page: number, label: string}>}
 */
export const printedBlanks = (page, words, fields) => {
  const taken = (w) => fields.some((f) => f.page === page && f.rect[0] < w.x + w.w + 220 && f.rect[2] > w.x - 4 && f.rect[1] < w.y + 14 && f.rect[3] > w.y - 30);
  const seen = new Set();
  return words.filter((w) => BLANK_LABELS.test(bare(w.str)) && !taken(w))
    .map((w) => ({ page, label: one(w.str) })).filter((b) => !seen.has(b.label) && seen.add(b.label));
};

/**
 * pure — where a text goes when it is written after a printed label, or why it cannot be.
 * @param {Array<{str, x, y, w}>} words - the page's print
 * @param {{after: string, text: string, nth?: number}} ask
 * @param {{size: number, pageWidth: number}} page
 * @returns {{rect: number[], text: string, label: string}|{error: string}}
 */
export const placeAfter = (words, { after, text, nth }, { size, pageWidth }) => {
  const want = bare(after);
  const clean = tidy(typeof text === 'number' ? String(text) : text);
  if (!want) return { error: 'after: the printed label the text goes beside, e.g. "Date"' };
  if (typeof text !== 'string' && typeof text !== 'number' || !clean) return { error: 'text: what to write there' };
  if (SIGNING.test(after)) return { error: 'a signature or initials are the person\'s own to make: they are never written for them' };
  const exact = words.filter((w) => bare(w.str) === want);
  const hits = (exact.length ? exact : words.filter((w) => bare(w.str).endsWith(` ${want}`))).sort((a, b) => b.y - a.y || a.x - b.x);
  if (!hits.length) return { error: `no printed "${one(after)}" on that page: give the label as the page prints it, on the page it is on` };
  if (hits.length > 1 && !Number.isInteger(nth)) return { error: `"${one(after)}" is printed ${hits.length} times on that page: add "nth" (1 is the highest on the page, ${hits.length} the lowest)` };
  const label = hits[(Number.isInteger(nth) ? nth : 1) - 1];
  if (!label) return { error: `"${one(after)}" is printed ${hits.length} time(s) on that page: nth ${nth} is not one of them` };
  const from = label.x + label.w + Math.max(4, size * 0.5);
  // The text stops before the next print on its line, else before the page's margin.
  const next = words.filter((w) => w !== label && w.str.trim() && Math.abs(w.y - label.y) <= 3 && w.x > label.x + label.w + 1).map((w) => w.x);
  const room = (next.length ? Math.min(...next) - 4 : pageWidth - MARGIN) - from;
  const needs = widthOf(clean, size);
  if (needs > room) {
    let fits = clean.length;
    while (fits > 0 && widthOf(clean.slice(0, fits), size) > room) fits -= 1;
    return { error: `it is too long for the space after "${one(label.str)}" at ${size} pt: about ${fits} of its ${clean.length} characters fit. Shorten it` };
  }
  return { rect: [from, label.y - size * 0.2, from + needs + 4, label.y + size], text: clean, label: one(label.str) };
};

/** pure — the size the form's own fields set their text in on this page (the commonest), else 10 pt. */
export const sizeOn = (page, fields) => {
  const counts = new Map();
  for (const f of fields) if (f.fontSize > 0 && !f.comb) counts.set(f.fontSize, (counts.get(f.fontSize) ?? 0) + (f.page === page ? 3 : 1));
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 10;
};
