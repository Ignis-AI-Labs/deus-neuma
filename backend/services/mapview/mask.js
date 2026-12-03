/**
 * mapview/mask — blank every string, comment, template literal part and regex literal of a source text, so a
 * token-matching extractor sees CODE only: `'fetch('` inside a string, `// fetch(x)` in a comment, or
 * `/fetch(x)/` is never matched as a real call. Template `${…}` interpolations are treated as CODE (not blanked),
 * so a genuine call inside one IS still seen.
 *
 * A single LEFT-TO-RIGHT stateful scan is the only correct way: a regex mask trips on an apostrophe inside a
 * comment (`// don't`), opening a bogus string span that swallows real code after it. The scan enters comment
 * state first, so such apostrophes are inert. Length- and newline-preserving (interior chars → spaces, newlines
 * kept; only string/regex delimiters are retained — comment delimiters are blanked with their body, which is
 * harmless since length holds), so a masked index maps to the exact same line/column in the original — lineOf
 * and host extraction read the original text.
 *
 * Moved out of extract.js (2026-11-26, REO card desk-apps: a cold REPO MAP open took 6.3 s, this mask was its
 * largest cost). The same scan, on UTF-16 code units instead of one string per character, with no regex test
 * per character: byte-identical output, proven over every source file of this repository. Pure.
 */

// A `/` begins a regex (not division) when the last significant code token is an expression-start: an operator,
// an open bracket, or a keyword like return/typeof.
const REGEX_PREV_CH = new Set([...'(,=:[{;!&|?+-*%<>~^'].map((ch) => ch.charCodeAt(0)));
const REGEX_PREV_KW = new Set(['return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'do', 'else', 'yield', 'await', 'case']);
// The longest keyword above: a word longer than it can never be one, so it is kept no longer than this + 1.
const KW_MAX = 10;
const NONE = -1; // no significant code token yet

const NL = 10, SPACE = 32, SLASH = 47, STAR = 42, BACKSLASH = 92, BACKTICK = 96, DOLLAR = 36;
const SQUOTE = 39, DQUOTE = 34, LBRACE = 123, RBRACE = 125, LBRACKET = 91, RBRACKET = 93;

// Exactly the characters JavaScript's \s matches.
const isSpace = (c) => c === SPACE || (c >= 9 && c <= 13) || c === 0xa0 || c === 0x1680 || (c >= 0x2000 && c <= 0x200a)
  || c === 0x2028 || c === 0x2029 || c === 0x202f || c === 0x205f || c === 0x3000 || c === 0xfeff;
// Exactly /[A-Za-z_$]/.
const isWordChar = (c) => (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95 || c === DOLLAR;

// The code units back to a string, in chunks (an argument list has a limit); lone surrogates stay as they were.
const CHUNK = 8192;
const toText = (units) => {
  const parts = [];
  for (let k = 0; k < units.length; k += CHUNK) parts.push(String.fromCharCode.apply(null, units.subarray(k, k + CHUNK)));
  return parts.join('');
};

/**
 * @param {string} text source text
 * @returns {string} the same length, every non-code character but newlines a space
 */
export const maskNonCode = (text) => {
  const n = text.length;
  const out = new Uint16Array(n);
  for (let k = 0; k < n; k++) out[k] = text.charCodeAt(k);
  const blank = (from, to) => { for (let k = from; k < to; k++) if (out[k] !== NL) out[k] = SPACE; };
  const tmpl = []; // stack: brace-depth of each open template's interpolation (0 = in literal part)
  let i = 0, prevCh = NONE, prevWord = '';
  while (i < n) {
    const c = text.charCodeAt(i), c2 = i + 1 < n ? text.charCodeAt(i + 1) : NONE;
    // Inside a template's literal part: blank text, but honor `${` (→ code) and the closing backtick.
    if (tmpl.length && tmpl[tmpl.length - 1] === 0) {
      if (c === BACKSLASH) { blank(i, Math.min(n, i + 2)); i += 2; continue; }
      if (c === BACKTICK) { tmpl.pop(); i++; prevCh = BACKTICK; prevWord = ''; continue; }
      if (c === DOLLAR && c2 === LBRACE) { tmpl[tmpl.length - 1] = 1; i += 2; prevCh = LBRACE; prevWord = ''; continue; }
      if (c !== NL) out[i] = SPACE;
      i++; continue;
    }
    // Code mode (top-of-repo, or inside a `${…}` interpolation with depth > 0).
    if (c === SLASH && c2 === SLASH) { let j = i + 2; while (j < n && text.charCodeAt(j) !== NL) j++; blank(i, j); i = j; continue; }
    if (c === SLASH && c2 === STAR) {
      let j = i + 2;
      while (j < n && !(text.charCodeAt(j) === STAR && text.charCodeAt(j + 1) === SLASH)) j++;
      j = Math.min(n, j + 2); blank(i, j); i = j; continue;
    }
    if (c === SQUOTE || c === DQUOTE) {
      let j = i + 1;
      while (j < n) { const d = text.charCodeAt(j); if (d === BACKSLASH) { j += 2; continue; } if (d === c) { j++; break; } j++; }
      blank(i + 1, j - 1); i = j; prevCh = c; prevWord = ''; continue;
    }
    if (c === BACKTICK) { tmpl.push(0); i++; prevCh = BACKTICK; prevWord = ''; continue; }
    if (c === SLASH && (prevCh === NONE || REGEX_PREV_CH.has(prevCh) || REGEX_PREV_KW.has(prevWord))) {
      let j = i + 1, inClass = false;
      while (j < n) {
        const ch = text.charCodeAt(j);
        if (ch === BACKSLASH) { j += 2; continue; }
        if (ch === NL) break; // unterminated regex can't cross a line — treat the `/` as division
        if (ch === LBRACKET) inClass = true; else if (ch === RBRACKET) inClass = false;
        else if (ch === SLASH && !inClass) { j++; break; }
        j++;
      }
      blank(i + 1, j - 1); i = j; prevCh = SLASH; prevWord = ''; continue;
    }
    // Track `${…}` brace depth so the interpolation's matching `}` returns to the template.
    if (tmpl.length) {
      if (c === LBRACE) tmpl[tmpl.length - 1]++;
      else if (c === RBRACE) { tmpl[tmpl.length - 1]--; if (tmpl[tmpl.length - 1] === 0) { i++; prevCh = RBRACE; prevWord = ''; continue; } }
    }
    if (!isSpace(c)) {
      prevCh = c;
      prevWord = !isWordChar(c) ? '' : prevWord.length > KW_MAX ? prevWord : prevWord + text[i];
    }
    i++;
  }
  return toText(out);
};
