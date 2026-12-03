// PDF FORMS — a being reads the fields of a fillable PDF and fills them, so a person can hand over a form, answer
// the questions it asks, and get the form back filled.
//
// Design note, 2026-11-25: […] His sales member had been handed a W-9 and
// found no tool for it: it tried to install a Python library through the shell.
//
// The same library that reads a PDF's words (pdf-text.js: pdfjs) reads and writes its form, so nothing new is
// installed and nothing leaves the machine.
//   READ   every field a person could fill, in reading order, each with a short handle (f1, f2 …), its kind, the page,
//          what it holds now, its choices or longest length, and its LABEL. Forms name their fields for machines
//          ("f1_01[0]"), so the label is read off the page: the field's own tooltip when it has one, else the printed
//          words beside it (to the right of a box to tick, to the left of or above a line to write on).
//   FILL   the values given, by handle or by the field's own name, into a COPY. The form handed over is never
//          changed. Each value is held to its field (a tick is yes or no, a choice is one of the choices, text fits the
//          length the form allows), the copy is read back, and what stands in it is reported field by field.
// Never filled: a signature (it is the person's own act) and a field the form marks read-only.
// An XFA-only form (some government and bank forms) has no fields this can reach, and says so.
// Reading the answer is PURE; opening, saving and re-reading are impure (pdfjs).

import path from 'node:path';
import { fitProblem, tidy } from './pdf-form-fit.js';
import { combRowLabels, contextOf, labelOf, tidyLabels } from './pdf-form-labels.js';
import { placeAfter, printedBlanks, sizeOn } from './pdf-form-write.js';
export { contextOf, labelOf };
import { createRequire } from 'node:module';

export const MAX_FORM_BYTES = 30 * 1024 * 1024;
export const MAX_FIELDS = 600;
const KINDS = Object.freeze({ text: 'text', checkbox: 'tick', radiobutton: 'one-of', combobox: 'choice', listbox: 'choice', signature: 'signature' });
const one = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();

/** pure — one value held to its field: the value to store, or why it cannot stand. */
export const fitValue = (field, value) => {
  if (field.kind === 'signature') return { error: 'a signature is the person\'s own to make: it is never filled' };
  if (field.readOnly) return { error: 'the form marks this field read-only' };
  if (field.kind === 'tick') {
    const yes = value === true || /^(yes|true|on|x|1|checked)$/i.test(one(value));
    const no = value === false || value === null || /^(no|false|off|0|unchecked|)$/i.test(one(value));
    return yes ? { value: true } : no ? { value: false } : { error: 'a box to tick takes true or false' };
  }
  if (field.kind === 'one-of') {
    const yes = value === true || /^(yes|true|on|x|1|checked)$/i.test(one(value)) || one(value) === one(field.option);
    return yes ? { value: true } : { error: `one of a group: give true on the handle of the option you choose (this one is "${field.option ?? field.label}")` };
  }
  const text = typeof value === 'number' ? String(value) : typeof value === 'string' ? value : null;
  if (text === null) return { error: 'this field takes text' };
  if (field.kind === 'choice') {
    const hit = (field.options ?? []).find((o) => one(o.value) === one(text) || one(o.label) === one(text));
    return hit ? { value: hit.value } : { error: `not one of its choices: ${(field.options ?? []).map((o) => o.label).slice(0, 20).join(' | ')}` };
  }
  const clean = tidy(text, field.multiLine);
  if (field.maxLength && !field.comb && clean.length > field.maxLength) return { error: `too long: the form allows ${field.maxLength} characters here and this is ${clean.length}` };
  const misfit = fitProblem(field, clean);
  return misfit ? { error: misfit } : { value: clean };
};

const fontsDir = () => `${path.join(path.dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json')), 'standard_fonts')}${path.sep}`;
// impure (pdfjs) — open the PDF, hand it to `visit`, always release it
const withPdf = async (bytes, visit) => {
  if (bytes.length > MAX_FORM_BYTES) throw new Error(`that PDF is ${Math.round(bytes.length / 1048576)} MB: over the ${MAX_FORM_BYTES / 1048576} MB a form may be`);
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const loading = pdfjs.getDocument({ data: new Uint8Array(bytes), isEvalSupported: false, standardFontDataUrl: fontsDir(), verbosity: 0 });
  try {
    return await visit(await loading.promise);
  } catch (error) {
    if (error?.name === 'PasswordException') throw new Error('this PDF is password-protected: ask for an unlocked copy', { cause: error });
    throw error;
  } finally {
    await loading.destroy().catch(() => {});
  }
};

// impure — a page's upright print, each run with where it stands (print turned on its side labels nothing)
const wordsOf = async (page) => (await page.getTextContent()).items.filter((i) => typeof i.str === 'string' && Math.abs(i.transform[1]) < 0.01).map((i) => ({ str: i.str, x: i.transform[4], y: i.transform[5], w: i.width ?? 0, h: i.height ?? 0 }));

// impure — every fillable field of an open document, in reading order, with its handle.
const fieldsOf = async (doc) => {
  const objects = Object.values((await doc.getFieldObjects()) ?? {}).flat().filter((f) => KINDS[f.type]);
  const byId = new Map(objects.map((f) => [f.id, f]));
  const found = [];
  for (let n = 1; n <= doc.numPages && found.length < MAX_FIELDS; n += 1) {
    const page = await doc.getPage(n);
    const widgets = (await page.getAnnotations({ intent: 'display' })).filter((a) => a.subtype === 'Widget' && byId.has(a.id));
    if (!widgets.length) continue;
    const words = await wordsOf(page);
    const onPage = [];
    for (const a of widgets) {
      const f = byId.get(a.id);
      const kind = KINDS[f.type];
      const options = Array.isArray(a.options) ? a.options.map((o) => ({ value: String(o.exportValue ?? o.displayValue ?? ''), label: one(o.displayValue ?? o.exportValue) })) : null;
      onPage.push({
        id: a.id, name: a.fieldName ?? f.name ?? '', kind, page: n, rect: a.rect,
        label: one(a.alternativeText) || ((said) => (said.replace(/[^\p{L}\p{N}]/gu, '').length >= 4 ? said : one(`${contextOf(a.rect, words)} ${said}`)))(labelOf(a.rect, words, kind)),
        value: kind === 'tick' || kind === 'one-of' ? (f.value !== undefined && f.value !== 'Off' && f.value === (a.exportValue ?? f.exportValues)) : one(f.value) || '',
        ...(kind === 'one-of' || kind === 'tick' ? { option: one(a.exportValue ?? f.exportValues) || null } : {}),
        ...(options ? { options } : {}),
        ...(a.maxLen ? { maxLength: a.maxLen } : {}),
        // How the form itself sets this field's text, and the space it gives it (pdf-form-fit.js).
        ...(kind === 'text' || kind === 'choice' ? { fontSize: Number(a.defaultAppearanceData?.fontSize) || 0, fontName: one(a.defaultAppearanceData?.fontName) || null, width: a.rect[2] - a.rect[0], height: a.rect[3] - a.rect[1], multiLine: Boolean(a.multiLine), comb: Boolean(a.comb) } : {}),
        readOnly: Boolean(a.readOnly), required: Boolean(a.required), said: Boolean(one(a.alternativeText)),
      });
    }
    found.push(...combRowLabels(onPage, words).map(({ said, ...f }) => f));
  }
  // Reading order: page, then down the page, then across.
  found.sort((p, q) => p.page - q.page || q.rect[3] - p.rect[3] || p.rect[0] - q.rect[0]);
  return tidyLabels(found).map((f, i) => ({ ref: `f${i + 1}`, ...f }));
};

/**
 * impure — a PDF's form, as a being reads it.
 * @param {Buffer} bytes
 * @returns {Promise<{pages: number, fields: object[], xfaOnly: boolean}>}
 */
export const readPdfForm = (bytes) => withPdf(bytes, async (doc) => {
  const fields = await fieldsOf(doc);
  const blanks = [];
  for (let n = 1; n <= Math.min(doc.numPages, 40); n += 1) blanks.push(...printedBlanks(n, await wordsOf(await doc.getPage(n)), fields));
  return { pages: doc.numPages, xfaOnly: Boolean(doc.isPureXfa), fields, blanks };
});

/**
 * impure — fill a copy of the form. The bytes handed in are never changed.
 * @param {Buffer} bytes
 * @param {Record<string, string|number|boolean>} values - by handle (f3) or by the field's own name
 * @returns {Promise<{bytes: ?Uint8Array, set: Array<{ref, label, value}>, refused: Array<{key, why}>, fields: object[]}>}
 *   bytes null when nothing could be set
 */
export const fillPdfForm = async (bytes, values, write = []) => {
  const filled = await withPdf(bytes, async (doc) => {
    const fields = await fieldsOf(doc);
    const set = [];
    const refused = [];
    for (const [key, value] of Object.entries(values ?? {})) {
      const hits = fields.filter((f) => f.ref === key || f.name === key);
      if (!hits.length) { refused.push({ key, why: 'no field has that handle or name (read the form first: the handles are f1, f2 …)' }); continue; }
      if (hits.length > 1 && hits[0].kind !== 'one-of') { refused.push({ key, why: `${hits.length} fields share that name: use the handle of the one you mean (${hits.map((h) => h.ref).join(', ')})` }); continue; }
      // A group named as a whole takes the option's value; a handle takes true.
      const target = hits.length > 1 ? hits.find((h) => one(h.option) === one(value)) : hits[0];
      if (!target) { refused.push({ key, why: `not one of the group's options: ${hits.map((h) => h.option).join(' | ')}` }); continue; }
      const fit = fitValue(target, hits.length > 1 ? true : value);
      if (fit.error) { refused.push({ key, why: fit.error }); continue; }
      doc.annotationStorage.setValue(target.id, { value: fit.value });
      // Choosing one of a group clears the others, as a viewer does.
      if (target.kind === 'one-of' && fit.value === true) for (const other of fields.filter((f) => f.name === target.name && f.id !== target.id)) doc.annotationStorage.setValue(other.id, { value: false });
      set.push({ ref: target.ref, id: target.id, label: target.label, value: fit.value });
    }
    // WRITTEN BESIDE A PRINTED LABEL: a blank the form gave no field (pdf-form-write.js).
    const written = [];
    for (const [i, ask] of (Array.isArray(write) ? write : []).entries()) {
      const key = `write ${i + 1}${ask?.after ? ` ("${one(ask.after)}")` : ''}`;
      const n = Number.isInteger(ask?.page) ? ask.page : 1;
      if (n < 1 || n > doc.numPages) { refused.push({ key, why: `the form has ${doc.numPages} page(s): page ${n} is not one` }); continue; }
      const page = await doc.getPage(n);
      const size = sizeOn(n, fields);
      const spot = placeAfter(await wordsOf(page), ask ?? {}, { size, pageWidth: page.view[2] - page.view[0] });
      if (spot.error) { refused.push({ key, why: spot.error }); continue; }
      doc.annotationStorage.setValue(`pdfjs_internal_editor_${i}`, { annotationType: 3, color: [0, 0, 0], fontSize: size, value: spot.text, pageIndex: n - 1, rect: spot.rect, rotation: 0, structTreeParentId: null });
      written.push({ page: n, after: spot.label, text: spot.text, size });
    }
    return { set, refused, written, bytes: set.length || written.length ? await doc.saveDocument() : null };
  });
  if (!filled.bytes) return { ...filled, fields: [] };
  // …and what was written beside a label is looked for on the copy's own page.
  const onCopy = filled.written.length ? await notesOf(filled.bytes) : [];
  const written = [];
  for (const w of filled.written) {
    if (onCopy.some((a) => a.page === w.page && a.text === w.text)) written.push(w);
    else filled.refused.push({ key: `write ("${w.after}")`, why: 'it was written but the copy does not hold it: this form does not keep text set this way' });
  }
  // READ BACK: what the copy holds is what is reported, never what was asked for.
  const { fields } = await readPdfForm(Buffer.from(filled.bytes));
  const stands = new Map(fields.map((f) => [f.id, f.value]));
  const kept = [];
  for (const s of filled.set) {
    const now = stands.get(s.id);
    if (now === s.value || one(now) === one(s.value)) kept.push({ ref: s.ref, label: s.label, value: s.value });
    else filled.refused.push({ key: s.ref, why: `it was written but the copy reads back ${JSON.stringify(now ?? null)}: this form does not keep a value set this way` });
  }
  return { bytes: filled.bytes, set: kept, written, refused: filled.refused, fields };
};

// impure — the text notes a document carries, by page
const notesOf = (bytes) => withPdf(Buffer.from(bytes), async (doc) => {
  const out = [];
  for (let n = 1; n <= doc.numPages; n += 1) for (const a of await (await doc.getPage(n)).getAnnotations()) if (a.subtype === 'FreeText') out.push({ page: n, text: one(a.textContent?.join(' ') ?? a.contentsObj?.str) });
  return out;
});

/**
 * impure (canvas) — the pages of a PDF drawn as pictures, filled fields included, so the result can be LOOKED at.
 * @param {Buffer|Uint8Array} bytes @param {number[]} pages - page numbers, 1-based
 * @returns {Promise<Array<{page: number, png: Buffer}>>}
 */
export const drawPages = (bytes, pages, { longEdge = 1700 } = {}) => withPdf(Buffer.from(bytes), async (doc) => {
  const { createCanvas } = await import('@napi-rs/canvas');
  const out = [];
  for (const n of [...new Set(pages)].filter((p) => p >= 1 && p <= doc.numPages).slice(0, 6)) {
    const page = await doc.getPage(n);
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: longEdge / Math.max(base.width, base.height) });
    const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
    const context = canvas.getContext('2d');
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvas, canvasContext: context, viewport }).promise;
    out.push({ page: n, png: await canvas.encode('png') });
  }
  return out;
});

/** pure — the form in words, for a being: one line a field. */
export const formWords = ({ pages, fields, xfaOnly, blanks = [] }) => {
  if (xfaOnly) return 'This PDF is an XFA form (a format some government and bank forms use): it has no fields that can be read or filled here. It can still be read as pages, and filled by its own viewer.';
  if (!fields.length) return `This PDF has ${pages} page(s) and NO fillable fields: it is a flat document (or a scan). It can be read, and its answers written into a document of their own, but not filled in place.`;
  const line = (f) => `${f.ref} · p${f.page} · ${f.kind}${f.required ? ' · REQUIRED' : ''}${f.readOnly ? ' · read-only' : ''} · ${f.label ? `"${f.label}"` : '(no label on the page)'}${f.kind === 'choice' ? ` · choices: ${(f.options ?? []).map((o) => o.label).slice(0, 12).join(' | ')}` : ''}${f.kind === 'one-of' && f.option ? ` · option ${f.option}` : ''}${f.comb && f.maxLength ? ` · ${f.maxLength} boxes, one character each` : f.maxLength ? ` · at most ${f.maxLength} characters` : ''} · ${f.kind === 'tick' || f.kind === 'one-of' ? (f.value ? 'TICKED' : 'empty') : f.value ? `holds "${String(f.value).slice(0, 80)}"` : 'empty'}`;
  const beside = blanks.length ? `PRINTED BLANKS WITH NO FIELD (the form prints the label and leaves a space): ${blanks.map((b) => `p${b.page} "${b.label}"`).join(' · ')}. Write beside one with pdf_form_fill "write": [{"page": ${blanks[0].page}, "after": "${blanks[0].label}", "text": "…"}]. A signature is never written: it is your operator's own hand.` : '';
  return [`${fields.length} fillable field(s) on ${pages} page(s), in reading order. Fill with pdf_form_fill, by handle.`, ...fields.map(line), beside].filter(Boolean).join('\n');
};
