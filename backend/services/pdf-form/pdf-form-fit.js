// DOES IT FIT, AND DOES IT SIT RIGHT — the measure of a value against the space its field gives it.
//
// Design note, 2026-11-25: […]
//
// A form sets its own look: each field carries the font, the size, the alignment, and whether it is a row of one-letter
// boxes (a "comb"). A filled value is drawn by those, so a correct fill already matches the form's own print. What can
// still go wrong is a value LONGER than its space: a viewer clips it, or shrinks it to something unlike its neighbours.
// So every value is measured before it is written, at the size the form sets, and one that would not fit whole is
// refused with how much does fit. Nothing is ever shrunk to squeeze in, and nothing is cut.
// The widths are Helvetica Bold's (the widest of the faces forms use), so the measure errs toward "does not fit".
// PURE.

// Helvetica Bold advance widths, in thousandths of the font size, for the printable ASCII range (32 to 126).
const W = [278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611,
  975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556,
  333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584];
const OTHER = 722;   // a letter outside that range is counted wide
export const PAD = 4; // the space a field keeps clear inside its edges, both sides together
const LEADING = 1.15;

/** pure — how wide a run of text is, in points, at a font size. */
export const widthOf = (text, size) => [...String(text ?? '')].reduce((n, ch) => { const c = ch.codePointAt(0); return n + (c >= 32 && c <= 126 ? W[c - 32] : OTHER); }, 0) * size / 1000;

/** pure — a value as it should stand in a form: no stray space at its ends, none doubled, no line breaks in a one-line field. */
export const tidy = (text, multiLine = false) => (multiLine
  ? String(text ?? '').split(/\r?\n/).map((l) => l.replace(/[ \t]+/g, ' ').trim()).join('\n').trim()
  : String(text ?? '').replace(/\s+/g, ' ').trim());

// pure — the lines a text takes in a width, breaking at spaces
const wrap = (text, size, width) => text.split('\n').flatMap((para) => {
  const lines = [];
  let line = '';
  for (const word of para.split(' ')) {
    const next = line ? `${line} ${word}` : word;
    if (line && widthOf(next, size) > width) { lines.push(line); line = word; } else line = next;
  }
  return [...lines, line];
});

/**
 * pure — why a value does not sit whole in its field, or null when it does.
 * @param {{fontSize?: number, width?: number, height?: number, multiLine?: boolean, comb?: boolean, maxLength?: number}} field
 *   fontSize 0 or absent: the form sizes the text itself to the space (nothing to measure)
 * @param {string} text - already tidied
 */
export const fitProblem = (field, text) => {
  const size = Number(field?.fontSize) || 0;
  if (field?.comb) return field.maxLength && [...text].length > field.maxLength ? `it is a row of ${field.maxLength} boxes, one character each, and this is ${[...text].length}` : null;
  if (!size || !field?.width) return null;
  const room = field.width - PAD;
  if (field.multiLine) {
    const lines = wrap(text, size, room);
    const can = Math.max(1, Math.floor(((field.height ?? size) - PAD) / (size * LEADING)));
    const wide = lines.find((l) => widthOf(l, size) > room);
    if (wide) return `a word in it is wider than the field: "${wide.slice(0, 30)}"`;
    return lines.length > can ? `it takes ${lines.length} lines at the form's ${size} pt and the field holds ${can}` : null;
  }
  if (widthOf(text, size) <= room) return null;
  let fits = '';
  for (const ch of text) { if (widthOf(fits + ch, size) > room) break; fits += ch; }
  return `it is too long for the space at the form's own ${size} pt: about ${[...fits].length} of its ${[...text].length} characters fit ("${fits.trimEnd().slice(-24)}" is where it would be cut). Shorten it, or use the form's own abbreviation; nothing is shrunk or cut to fit`;
};

/** pure — how the form sets its filled text, in words: one line for all the fields filled. */
export const lookWords = (fields) => {
  const text = fields.filter((f) => f.kind === 'text' || f.kind === 'choice');
  if (!text.length) return '';
  const sizes = [...new Set(text.map((f) => (Number(f.fontSize) ? `${f.fontSize} pt` : 'sized by the form to its space')))];
  const faces = [...new Set(text.map((f) => f.fontName).filter(Boolean))];
  return `Set as the form sets it: ${faces.length ? faces.join(', ') : 'the form\'s own face'}, ${sizes.join(' and ')}${text.some((f) => f.comb) ? '; digit boxes take one character a box' : ''}.`;
};
