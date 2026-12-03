/**
 * PDF FORMS (backend/services/pdf-form/pdf-form.js) — a being reads a fillable PDF's fields and fills a copy.
 * RULE 0: the real library on a real form. The form is built here, byte by byte, as a minimal valid PDF with a text
 * field, a field with a length limit, a box to tick and a signature field: nothing is mocked, and no file of anyone's
 * is used.
 */
import { describe, expect, test } from 'vitest';
import { Buffer } from 'node:buffer';
import fs from 'node:fs';
import os from 'node:os';
import process from 'node:process';
import path from 'node:path';
import { handlePdfFormTool } from '../../backend/services/pdf-form/pdf-form-tools.js';
import { readPdfForm, fillPdfForm, formWords, drawPages, labelOf, contextOf, fitValue } from '../../backend/services/pdf-form/pdf-form.js';

// A one-page PDF with an AcroForm: objects written in order, the cross-reference table computed from their offsets.
const formPdf = () => {
  const text = 'BT /F1 10 Tf 60 705 Td (Full name) Tj ET BT /F1 10 Tf 60 655 Td (State) Tj ET BT /F1 10 Tf 100 606 Td (I agree to the terms) Tj ET BT /F1 10 Tf 60 555 Td (Signature) Tj ET BT /F1 10 Tf 420 555 Td (Date) Tj ET BT /F1 10 Tf 560 555 Td (x) Tj ET';
  const field = (n, extra, rect) => `${n} 0 obj\n<< /Type /Annot /Subtype /Widget /P 3 0 R /Rect [${rect}] /F 4 ${extra} >>\nendobj\n`;
  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [6 0 R 7 0 R 8 0 R 9 0 R] /DA (/Helv 10 Tf 0 g) /DR << /Font << /Helv 5 0 R >> >> >> >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> /Annots [6 0 R 7 0 R 8 0 R 9 0 R] >>\nendobj\n',
    `4 0 obj\n<< /Length ${text.length} >>\nstream\n${text}\nendstream\nendobj\n`,
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\nendobj\n',
    field(6, '/FT /Tx /T (name) /DA (/Helv 10 Tf 0 g)', '140 700 400 716'),
    field(7, '/FT /Tx /T (state) /MaxLen 2 /DA (/Helv 10 Tf 0 g)', '140 650 180 666'),
    field(8, '/FT /Btn /T (agree) /V /Off /AS /Off /AP << /N << /Yes 10 0 R /Off 11 0 R >> >>', '80 602 92 614'),
    field(9, '/FT /Sig /T (sign)', '140 550 400 570'),
    '10 0 obj\n<< /Type /XObject /Subtype /Form /BBox [0 0 12 12] /Length 28 >>\nstream\n0 0 m 12 12 l 0 12 m 12 0 l S\nendstream\nendobj\n',
    '11 0 obj\n<< /Type /XObject /Subtype /Form /BBox [0 0 12 12] /Length 0 >>\nstream\n\nendstream\nendobj\n',
  ];
  let body = '%PDF-1.7\n';
  const offsets = objects.map((o) => { const at = body.length; body += o; return at; });
  const xref = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(body, 'latin1');
};

describe('reading a field\'s label off the page (pure)', () => {
  const words = [{ str: 'Full name', x: 60, y: 705, w: 45 }, { str: 'Individual', x: 96, y: 606, w: 44 }, { str: 'C corporation', x: 210, y: 606, w: 60 }, { str: 'Enter your number here', x: 300, y: 520, w: 110 }, { str: '-', x: 352, y: 496, w: 4 }];
  test('a line to write on is labelled from its left; a box to tick from its right, up to the next thing on the line', () => {
    expect(labelOf([140, 700, 400, 716], words, 'text')).toBe('Full name');
    expect(labelOf([80, 602, 92, 614], words, 'tick')).toBe('Individual'); // never "Individual C corporation"
    expect(labelOf([500, 300, 560, 316], words, 'text')).toBe('');
  });
  test('a field whose own label is only a dash is told apart by the line of print above it', () => {
    // A dash or a row of dots is never a label: the print over the field is.
    expect(labelOf([360, 492, 400, 508], words, 'text')).toBe('Enter your number here');
    expect(contextOf([360, 492, 400, 508], words)).toBe('Enter your number here');
  });
  // Measured on a real W-9 by a being of House Aldmere (2026-11-25): line 1 was labelled with the tail of its own
  // instructions, the LLC code with the row of boxes above it, the 3b box with another column, the SSN boxes with
  // words from the paragraph beside them.
  test('a label that wraps is taken whole from its first line; a line a full gap away is not part of it', () => {
    const page = [{ str: '1 Name of entity. An entry is required. (Enter the owner\'s name on line 1, and the', x: 59, y: 690, w: 400, h: 7 }, { str: 'business name on line 2.)', x: 75, y: 681.5, w: 110, h: 7 }, { str: 'Before you begin.', x: 40, y: 704, w: 70, h: 8 }];
    expect(labelOf([59, 660, 576, 674], page, 'text')).toBe('1 Name of entity. An entry is required. (Enter the owner\'s name on line 1, and the business name on line 2.)');
  });
  test('leader dots lead from a label to its field, so the label across them wins over the print above', () => {
    const page = [{ str: 'C corporation', x: 400, y: 606, w: 60, h: 8 }, { str: 'LLC. Enter the tax classification', x: 90, y: 592, w: 230, h: 8 }, { str: '. . . . .', x: 330, y: 592, w: 80, h: 8 }];
    expect(labelOf([418, 589, 446, 600], page, 'text')).toBe('LLC. Enter the tax classification');
  });
  test('a box to tick is labelled from whichever side stands closer', () => {
    const page = [{ str: 'check this box if you have foreign partners', x: 80, y: 523, w: 300, h: 8 }, { str: '. . .', x: 385, y: 523, w: 52, h: 8 }, { str: '(Applies to accounts outside the United States.)', x: 500, y: 523, w: 110, h: 8 }, { str: 'Yes', x: 104, y: 400, w: 14, h: 8 }, { str: 'No', x: 150, y: 400, w: 10, h: 8 }];
    expect(labelOf([441, 521, 449, 529], page, 'tick')).toBe('check this box if you have foreign partners');
    expect(labelOf([92, 398, 100, 406], page, 'tick')).toBe('Yes');
  });
  test('a number split into boxes takes the heading over its whole row and says which boxes it is', async () => {
    const { combRowLabels } = await import('../../backend/services/pdf-form/pdf-form-labels.js');
    const page = [{ str: 'Social security number', x: 425, y: 424, w: 90, h: 8 }, { str: 'How to get a', x: 340, y: 404, w: 60, h: 8 }, { str: '–', x: 465, y: 404, w: 5, h: 8 }];
    const row = [{ rect: [475, 396, 504, 420], comb: true, maxLength: 2, label: '–' }, { rect: [418, 396, 461, 420], comb: true, maxLength: 3, label: 'How to get a' }, { rect: [518, 396, 576, 420], comb: true, maxLength: 4, label: '–' }, { rect: [59, 300, 300, 314], label: 'City' }];
    expect(combRowLabels(row, page).map((f) => f.label)).toEqual(['Social security number (boxes 4–5 of 9)', 'Social security number (boxes 1–3 of 9)', 'Social security number (boxes 6–9 of 9)', 'City']);
  });
});

describe('labels a being can scan and tell apart (pure)', () => {
  test('a long label keeps its first sentence; a box and the space beside it are told apart; fields still alike are numbered', async () => {
    const { tidyLabels } = await import('../../backend/services/pdf-form/pdf-form-labels.js');
    const out = tidyLabels([
      { page: 1, kind: 'text', label: '1 Name of entity/individual. An entry is required. (For a sole proprietor or disregarded entity, enter the owner\'s name on line 1.)' },
      { page: 1, kind: 'tick', label: 'Other (see instructions)' }, { page: 1, kind: 'text', label: 'Other (see instructions)' },
      { page: 1, kind: 'text', label: 'Amount' }, { page: 1, kind: 'text', label: 'Amount' }, { page: 2, kind: 'text', label: 'Amount' },
      { page: 1, kind: 'text', label: 'a label with no sentence end that simply runs on and on past what anyone would scan in a list of fields on a form today' },
    ]).map((f) => f.label);
    expect(out).toEqual(['1 Name of entity/individual.', 'Other (see instructions)', 'Other (see instructions) — the space to write in', 'Amount (1 of 2)', 'Amount (2 of 2)', 'Amount',
      'a label with no sentence end that simply runs on and on past what anyone would scan in a list of fields on a…']);
  });
});

describe('a value is held to its field (pure)', () => {
  test('a tick is yes or no; text fits the length the form allows; a signature and a read-only field are never filled', () => {
    expect(fitValue({ kind: 'tick' }, true)).toEqual({ value: true });
    expect(fitValue({ kind: 'tick' }, 'no')).toEqual({ value: false });
    expect(fitValue({ kind: 'tick' }, 'maybe').error).toMatch(/true or false/);
    expect(fitValue({ kind: 'text', maxLength: 2 }, 'WY')).toEqual({ value: 'WY' });
    expect(fitValue({ kind: 'text', maxLength: 2 }, 'Wyoming').error).toMatch(/allows 2 characters here and this is 7/);
    expect(fitValue({ kind: 'text' }, 12)).toEqual({ value: '12' });
    expect(fitValue({ kind: 'text' }, { a: 1 }).error).toMatch(/takes text/);
    expect(fitValue({ kind: 'choice', options: [{ value: 'c', label: 'C corporation' }] }, 'C corporation')).toEqual({ value: 'c' });
    expect(fitValue({ kind: 'choice', options: [{ value: 'c', label: 'C corporation' }] }, 'LLC').error).toMatch(/not one of its choices: C corporation/);
    expect(fitValue({ kind: 'signature' }, 'Ada').error).toMatch(/person's own to make/);
    expect(fitValue({ kind: 'text', readOnly: true }, 'x').error).toMatch(/read-only/);
  });
});

describe('a real form, read and filled', () => {
  test('its fields come in reading order, each with a handle, its kind and the printed words beside it', async () => {
    const form = await readPdfForm(formPdf());
    expect(form).toMatchObject({ pages: 1, xfaOnly: false });
    expect(form.fields.map((f) => [f.ref, f.name, f.kind, f.label, f.value])).toEqual([
      ['f1', 'name', 'text', 'Full name', ''], ['f2', 'state', 'text', 'State', ''], ['f3', 'agree', 'tick', 'I agree to the terms', false], ['f4', 'sign', 'signature', 'Signature', ''],
    ]);
    expect(form.fields[1].maxLength).toBe(2);
    expect(formWords(form).split('\n')).toEqual([
      '4 fillable field(s) on 1 page(s), in reading order. Fill with pdf_form_fill, by handle.',
      'f1 · p1 · text · "Full name" · empty', 'f2 · p1 · text · "State" · at most 2 characters · empty', 'f3 · p1 · tick · "I agree to the terms" · empty', 'f4 · p1 · signature · "Signature" · empty',
      'PRINTED BLANKS WITH NO FIELD (the form prints the label and leaves a space): p1 "Date". Write beside one with pdf_form_fill "write": [{"page": 1, "after": "Date", "text": "…"}]. A signature is never written: it is your operator\'s own hand.',
    ]);
  });

  test('values are written to a COPY and read back from it; what cannot stand is refused with its reason, and the form given is unchanged', async () => {
    const given = formPdf();
    const before = Buffer.from(given);
    const done = await fillPdfForm(given, { f1: 'Ada Reyes', state: 'WY', f3: true, f4: 'Ada Reyes', f9: 'x', f2: 'Wyoming' });
    expect(given.equals(before)).toBe(true);
    expect(done.set).toEqual([{ ref: 'f1', label: 'Full name', value: 'Ada Reyes' }, { ref: 'f2', label: 'State', value: 'WY' }, { ref: 'f3', label: 'I agree to the terms', value: true }]);
    expect(done.refused).toEqual([
      { key: 'f4', why: 'a signature is the person\'s own to make: it is never filled' },
      { key: 'f9', why: 'no field has that handle or name (read the form first: the handles are f1, f2 …)' },
      { key: 'f2', why: 'too long: the form allows 2 characters here and this is 7' },
    ]);
    // The copy, opened afresh, holds them.
    const copy = await readPdfForm(Buffer.from(done.bytes));
    expect(copy.fields.map((f) => f.value)).toEqual(['Ada Reyes', 'WY', true, '']);
    expect(formWords(copy)).toContain('f3 · p1 · tick · "I agree to the terms" · TICKED');
    // A tick is taken back the same way.
    expect((await readPdfForm(Buffer.from((await fillPdfForm(Buffer.from(done.bytes), { f3: false })).bytes))).fields[2].value).toBe(false);
  }, 30000);

  test('a value is tidied and set whole: one too long for its space at the form\'s own size is refused, and the filled page is drawn to be looked at', async () => {
    const done = await fillPdfForm(formPdf(), { f1: '  Ada   Reyes ', f2: 'WY' });
    expect(done.set.map((s) => s.value)).toEqual(['Ada Reyes', 'WY']);
    expect(done.fields[0]).toMatchObject({ fontSize: 10, width: 260, height: 16, multiLine: false, comb: false });
    const long = await fillPdfForm(formPdf(), { f1: 'A name that goes on and on well past the end of the line the form drew for it' });
    expect(long.bytes).toBeNull();
    expect(long.refused[0].why).toMatch(/^it is too long for the space at the form's own 10 pt: about \d+ of its 77 characters fit/);
    const [shot] = await drawPages(done.bytes, [1, 1, 9]);
    expect(shot.page).toBe(1);
    expect(shot.png.subarray(1, 4).toString('latin1')).toBe('PNG'); // a real picture of the page
    expect(shot.png.length).toBeGreaterThan(5000);
  }, 30000);

  test('nothing to fill writes nothing; a document with no fields says so', async () => {
    expect(await fillPdfForm(formPdf(), { nope: 'x' })).toMatchObject({ bytes: null, set: [] });
    expect(formWords({ pages: 3, fields: [], xfaOnly: false })).toMatch(/^This PDF has 3 page\(s\) and NO fillable fields/);
    expect(formWords({ pages: 1, fields: [], xfaOnly: true })).toMatch(/^This PDF is an XFA form/);
  });
});

// Design note, 2026-11-25, a W-9: […] The date there is a printed word beside a blank: no field. It is named when the form is read and written to.
describe('a printed blank with no field', () => {
  test('reading the form names it; the text is written after its label and found on the copy; a signature never is', async () => {
    const form = await readPdfForm(formPdf());
    expect(form.blanks).toEqual([{ page: 1, label: 'Date' }]);
    expect(formWords(form)).toContain('PRINTED BLANKS WITH NO FIELD (the form prints the label and leaves a space): p1 "Date". Write beside one with pdf_form_fill "write": [{"page": 1, "after": "Date", "text": "…"}]');
    const done = await fillPdfForm(formPdf(), { f1: 'Ada Reyes' }, [{ page: 1, after: 'Date', text: ' 11/25/2026 ' }, { after: 'Signature', text: 'Ada Reyes' }, { after: 'Witness', text: 'x' }, { page: 4, after: 'Date', text: 'x' }]);
    expect(done.written).toEqual([{ page: 1, after: 'Date', text: '11/25/2026', size: 10 }]);
    expect(done.set.map((s) => s.value)).toEqual(['Ada Reyes']);
    expect(done.refused).toEqual([
      { key: 'write 2 ("Signature")', why: 'a signature or initials are the person\'s own to make: they are never written for them' },
      { key: 'write 3 ("Witness")', why: 'no printed "Witness" on that page: give the label as the page prints it, on the page it is on' },
      { key: 'write 4 ("Date")', why: 'the form has 1 page(s): page 4 is not one' },
    ]);
    // Writing alone, with no field filled, still makes a copy.
    expect((await fillPdfForm(formPdf(), {}, [{ after: 'Date', text: '11/25/2026' }])).written).toHaveLength(1);
  }, 30000);
  test('where it goes is measured (pure): just after the label, on its line, stopping before the next print; too long is refused with how much fits', async () => {
    const { placeAfter, printedBlanks, sizeOn } = await import('../../backend/services/pdf-form/pdf-form-write.js');
    const words = [{ str: 'Date', x: 420, y: 555, w: 20 }, { str: 'x', x: 560, y: 555, w: 5 }, { str: 'Date:', x: 60, y: 300, w: 24 }];
    const spot = placeAfter(words, { after: 'date', text: '11/25/2026', nth: 1 }, { size: 10, pageWidth: 612 });
    expect(spot.label).toBe('Date');
    expect(spot.rect.map(Math.round)).toEqual([445, 553, 499, 565]);
    expect(placeAfter(words, { after: 'Date', text: 'x' }, { size: 10, pageWidth: 612 }).error).toMatch(/is printed 2 times on that page: add "nth"/);
    expect(placeAfter(words, { after: 'Date', nth: 1, text: 'the twenty-fifth day of November, two thousand and twenty-six' }, { size: 10, pageWidth: 612 }).error).toMatch(/^it is too long for the space after "Date" at 10 pt: about \d+ of its 61 characters fit/);
    expect(placeAfter(words, { after: 'Date', nth: 2, text: '' }, { size: 10, pageWidth: 612 }).error).toBe('text: what to write there');
    // A label with a field beside it is not a printed blank.
    expect(printedBlanks(1, words, [{ page: 1, rect: [90, 296, 300, 312] }])).toEqual([{ page: 1, label: 'Date' }]);
    expect(sizeOn(1, [{ page: 1, fontSize: 9 }, { page: 2, fontSize: 12 }, { page: 2, fontSize: 12 }, { page: 1, fontSize: 24, comb: true }])).toBe(9);
  });
});

// The handler for real: a real temp workspace, the real gate, the real library. The ws is a plain stand-in at the
// transport edge (as the press tools' own test).
describe('the form tools, as a being calls them', () => {
  test('a form is found by the short path a being gives it, in its own workspace; the copy and its picture land there', async () => {
    const saved = process.env.WORKSPACES_ROOT;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pdf-form-tools-'));
    process.env.WORKSPACES_ROOT = dir;
    try {
      fs.mkdirSync(path.join(dir, 'unitprobe', 'forms'), { recursive: true });
      fs.writeFileSync(path.join(dir, 'unitprobe', 'forms', 'intake.pdf'), formPdf());
      const events = [];
      const ws = { readyState: 1, OPEN: 1, send: () => {} };
      const connection = { ws, companion: { name: 'probe', neumaId: 'unitprobe' }, activeTurn: null };
      const call = (name, args) => handlePdfFormTool(ws, connection, { press: { allowed: ['pdf_form_read', 'pdf_form_fill'] } }, 'ask', { toolName: `press__${name}` }, args, { sendToolEvent: (_w, _c, e) => events.push(e) });
      const read = await call('pdf_form_read', { path: 'forms/intake.pdf' });
      expect(read).toMatchObject({ status: 'ok' });
      expect(read.content).toContain('f1 · p1 · text · "Full name"');
      const filled = await call('pdf_form_fill', { path: 'forms/intake.pdf', values: { f1: 'Ada Reyes' } });
      expect(filled.status).toBe('ok');
      const copy = await readPdfForm(fs.readFileSync(path.join(dir, 'unitprobe', 'forms', 'intake-filled.pdf')));
      expect(copy.fields[0].value).toBe('Ada Reyes');
      expect(fs.readdirSync(path.join(dir, 'unitprobe', 'tool-results', 'forms'))).toEqual(['intake-filled-p1.png']);
      // The date, added afterwards to the copy the tool made: written in place, the field kept, no second copy.
      const dated = await call('pdf_form_fill', { path: 'forms/intake-filled.pdf', write: [{ after: 'Date', text: '11/25/2026' }] });
      expect(dated.content).toContain('WRITTEN beside a printed label (1), found on the copy: p1 after "Date" = "11/25/2026" at 10 pt.');
      expect(fs.readdirSync(path.join(dir, 'unitprobe', 'forms')).sort()).toEqual(['intake-filled.pdf', 'intake.pdf']);
      expect((await readPdfForm(fs.readFileSync(path.join(dir, 'unitprobe', 'forms', 'intake-filled.pdf')))).fields[0].value).toBe('Ada Reyes');
      expect((await call('pdf_form_fill', { path: 'forms/intake.pdf' })).error).toMatch(/^give values/);
      // A path that stands nowhere is refused in words that say where a form may be.
      expect((await call('pdf_form_read', { path: '../elsewhere/x.pdf' })).error).toMatch(/is not open to you/);
      expect((await call('pdf_form_read', { path: '' })).error).toBe('path: give the form\'s path');
    } finally {
      if (saved === undefined) delete process.env.WORKSPACES_ROOT; else process.env.WORKSPACES_ROOT = saved;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 60000);
});
