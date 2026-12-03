// THE FORM TOOLS for the being — read a fillable PDF's fields, fill a copy (pdf-form.js):
//
//   pdf_form_read  {path}                        the form's fields, each with a handle, its kind and its label
//   pdf_form_fill  {path, values, outputPath?}   a filled COPY; the form handed over is never changed
//
// They stand in the press's family (the same gate, the same place law: press-paths.js): every path is inside the
// operator's open folder or the being's own workspace. Reading asks nobody. Filling writes a file, so it is the
// operator's yes the first time (one ALWAYS grant persists), like a pressed document.
// What goes INTO a form is a person's own data (a tax number, an address): it is written to the copy on this
// computer and nowhere else, and the tool's own record keeps which fields were filled, never their values.

import path from 'node:path';
import fs from 'node:fs/promises';
import { neumaWorkspace } from '../../../core/index.js';
import { gateAct } from '../act-gate.js';
import { focusGroundOf } from '../focus-ground.js';
import { checkPathAccess, laneStateWriteReason, realpathOfNearestExisting } from '../sandbox-path-policy.js';
import { getWitnessesRoot, getWorkspacesRoot } from '../../../core/workspace/neuma-workspace.js';
import { getHarnessRoot } from '../../../core/workspace/lane-grounds.js';
import { readPdfForm, fillPdfForm, formWords, drawPages, MAX_FORM_BYTES } from './pdf-form.js';
import { lookWords } from './pdf-form-fit.js';
import { createLogger } from '../logger.js';

const log = createLogger('PdfFormTools');
const NEUMA_ID = /^[a-zA-Z0-9_-]+$/;
const one = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();

export const PDF_FORM_TOOLS = Object.freeze([
  Object.freeze({
    name: 'pdf_form_read',
    server: 'press',
    description: 'Read the FILLABLE FIELDS of a PDF form — args {path}. Each field comes with a handle (f1, f2 …), its kind (text, a box to tick, one of a group, a choice), its page, what it holds now, and the printed words beside it as its label. A label is read off the page and can be vague: read the PDF itself too (read the file) so you know what each field asks. Use this FIRST when your operator hands you a form; then ask them only for what the form needs and you do not know. Never guess a value.',
    inputSchema: Object.freeze({ type: 'object', properties: Object.freeze({ path: Object.freeze({ type: 'string', description: 'path of the .pdf form: absolute, or as it stands in your workspace or the open folder' }) }), required: Object.freeze(['path']) }),
  }),
  Object.freeze({
    name: 'pdf_form_fill',
    server: 'press',
    description: 'FILL a PDF form — args {path, values?, write?, outputPath?}. write puts text beside a PRINTED LABEL that has no field (a "Date" on a signature line): [{page, after: "Date", text: "11/25/2026"}], set on the label\'s own line in the form\'s size; give values, write, or both. values maps a field\'s handle (from pdf_form_read) to its value: text for a text field, true or false for a box to tick, true on the handle of the option you choose in a group, one of the listed choices for a choice. It writes a filled COPY (default: beside the form, named "-filled") and never changes the form you were given. Each value is checked against its field and read back from the copy: the answer names what stands and what was refused, and why. A value is set in the form\'s own face and size and must sit whole in its space: one too long for it is refused with how much fits (nothing is shrunk or cut), so shorten it and fill again. Afterwards the filled pages are drawn as pictures for you to LOOK at: check them before you report. A signature field is never filled: tell your operator it is theirs to sign. Fill only with what your operator told you or what stands in their own records.',
    inputSchema: Object.freeze({
      type: 'object',
      properties: Object.freeze({
        path: Object.freeze({ type: 'string', description: 'path of the .pdf form: absolute, or as it stands in your workspace or the open folder' }),
        values: Object.freeze({ type: 'object', description: 'handle → value, e.g. {"f1": "Ada Reyes", "f3": true}', additionalProperties: true }),
        write: Object.freeze({ type: 'array', description: 'text beside a printed label with no field: [{page, after, text, nth?}]', items: Object.freeze({ type: 'object', properties: Object.freeze({ page: Object.freeze({ type: 'integer', description: 'page number (default 1)' }), after: Object.freeze({ type: 'string', description: 'the printed label, as the page prints it, e.g. "Date"' }), text: Object.freeze({ type: 'string' }), nth: Object.freeze({ type: 'integer', description: 'which one, when the label is printed more than once (1 = highest on the page)' }) }), required: Object.freeze(['after', 'text']) }) }),
        outputPath: Object.freeze({ type: 'string', description: '.pdf path for the filled copy (default: beside the form, "<name>-filled.pdf"; a copy this tool already made is added to in place)' }),
      }),
      required: Object.freeze(['path']),
    }),
  }),
]);

const NAMES = new Set(PDF_FORM_TOOLS.map((t) => t.name));
const bare = (match) => [String(match.toolName || '').replace(/^press__/, ''), String(match.tool || '').replace(/^press\//, '')].find((n) => NAMES.has(n)) ?? null;
/** Does this parsed call target a form tool? (every dialect, as isPressTool) */
export const isPdfFormTool = (match) => bare(match) !== null;

const laneGrounds = () => { const house = getWorkspacesRoot(); return [house, getWitnessesRoot(), getHarnessRoot(house)]; };
// impure — one .pdf path, inside the roots or refused
const place = async (value, label, roots, write = false) => {
  if (typeof value !== 'string' || !value.trim()) return { error: `${label}: give the form's path` };
  if (path.extname(value).toLowerCase() !== '.pdf') return { error: `${label} must end in .pdf` };
  const real = await realpathOfNearestExisting(value);
  const check = checkPathAccess(real, roots);
  if (!check.allowed) return { error: `${label} ${value} is not open to you: a form must be inside your operator's open folder or your own workspace${check.reason ? ` (${check.reason})` : ''}. Ask your operator to open its folder, or to put a copy in your workspace` };
  const walled = write ? laneStateWriteReason(real, { grounds: laneGrounds() }) : null;
  return walled ? { error: `${label} ${value} cannot be written: ${walled}` } : { value: real };
};

// impure — a path given short ("forms/w9.pdf") is looked for in the being's own workspace, then in the open folder:
// the first place it stands (a copy to write goes to the workspace). An absolute path is taken as given.
const settle = async (value, roots, mustStand = true) => {
  if (typeof value !== 'string' || !value.trim() || path.isAbsolute(value)) return value;
  const tries = [...roots].reverse().map((root) => path.resolve(root, value));
  if (!mustStand) return tries[0];
  for (const full of tries) { if (await fs.stat(full).then((s) => s.isFile(), () => false)) return full; }
  return tries[0];
};

/**
 * Route a form tool call: the ACTS gate, then the real read or fill. impure.
 * @returns {Promise<{tool: string, status: string, content?: string, error?: string}>}
 */
export const handlePdfFormTool = async (ws, connection, neumaPolicy, toolMode, match, args, ports) => {
  const name = bare(match);
  const tool = `press/${name}`;
  const { companion } = connection;
  const say = (event) => ports.sendToolEvent(ws, companion, event);
  const fail = (error, summary) => { say({ tool, status: 'error', summary: `${name} — ${summary}`, detail: error }); return { tool, status: 'error', error }; };
  if (!companion?.neumaId || !NEUMA_ID.test(companion.neumaId)) { say({ tool, status: 'unavailable', summary: `${name} — no workspace` }); return { tool, status: 'unavailable', error: 'no workspace on this connection' }; }

  const gate = await gateAct(connection, { server: 'press', tool: name, args: name === 'pdf_form_fill' ? { path: args?.path, outputPath: args?.outputPath, fields: Object.keys(args?.values ?? {}).length, ...(Array.isArray(args?.write) && args.write.length ? { write: args.write.map((w) => `${one(w?.after)}: ${one(w?.text)}`.slice(0, 80)) } : {}) } : args, lanePolicy: neumaPolicy, mode: toolMode, emit: say });
  if (!gate.ok) return gate.result;

  const roots = await Promise.all([focusGroundOf(connection), neumaWorkspace.pathFor(companion.neumaId)].filter(Boolean).map((r) => realpathOfNearestExisting(r)));
  const source = await place(await settle(args?.path, roots), 'path', roots);
  if (source.error) return fail(source.error, 'path refused');
  let bytes;
  try {
    const { size } = await fs.stat(source.value);
    if (size > MAX_FORM_BYTES) return fail(`that PDF is ${Math.round(size / 1048576)} MB: over the ${MAX_FORM_BYTES / 1048576} MB a form may be`, 'too large');
    bytes = await fs.readFile(source.value);
  } catch (err) { return fail(`the form could not be read: ${err.message}`, 'unreadable'); }

  say({ tool, status: 'executing' });
  try {
    if (name === 'pdf_form_read') {
      const form = await readPdfForm(bytes);
      const content = `${path.basename(source.value)}\n${formWords(form)}`;
      say({ tool, status: 'ok', summary: `${form.fields.length} field(s) in ${path.basename(source.value)}`, detail: content });
      return { tool, status: 'ok', content };
    }
    const values = args?.values && typeof args.values === 'object' && !Array.isArray(args.values) ? args.values : {};
    const write = Array.isArray(args?.write) ? args.write.slice(0, 40) : [];
    if (!Object.keys(values).length && !write.length) return fail('give values (handle → value, e.g. {"f1": "Ada Reyes", "f3": true}), or write ([{"page": 1, "after": "Date", "text": "…"}]) for a printed blank with no field, or both', 'nothing to fill');
    // A copy this tool made is the being's own working copy: it is added to in place. The form handed over never is.
    const own = /-filled\.pdf$/i.test(source.value);
    const target = await place(args?.outputPath ? await settle(args.outputPath, roots, false) : (own ? source.value : source.value.replace(/\.pdf$/i, '-filled.pdf')), 'outputPath', roots, true);
    if (target.error) return fail(target.error, 'output refused');
    if (target.value === source.value && !own) return fail('outputPath is the form itself: a filled copy never replaces the form you were given', 'output refused');
    const done = await fillPdfForm(bytes, values, write);
    if (!done.bytes) return fail(`nothing was filled: ${done.refused.map((r) => `${r.key} — ${r.why}`).join('; ')}`, 'nothing filled');
    await fs.mkdir(path.dirname(target.value), { recursive: true });
    await fs.writeFile(target.value, done.bytes);
    // THE LOOK: each filled page drawn as a picture in the being's own workspace, so the fill is seen and not assumed.
    const filledRefs = new Set(done.set.map((x) => x.ref));
    const filledFields = done.fields.filter((f) => filledRefs.has(f.ref));
    const shots = [];
    try {
      const dir = path.join(neumaWorkspace.pathFor(companion.neumaId), 'tool-results', 'forms');
      await fs.mkdir(dir, { recursive: true });
      for (const shot of await drawPages(done.bytes, [...filledFields.map((f) => f.page), ...done.written.map((w) => w.page)])) {
        const file = path.join(dir, `${path.basename(target.value, '.pdf')}-p${shot.page}.png`);
        await fs.writeFile(file, shot.png);
        shots.push(file);
      }
    } catch (err) { log.warn('the filled pages could not be drawn', { error: err.message }); }
    const left = done.fields.filter((f) => !f.readOnly && f.kind !== 'signature' && (f.kind === 'tick' || f.kind === 'one-of' ? false : !f.value));
    const sign = done.fields.filter((f) => f.kind === 'signature');
    const content = [
      `Filled copy: ${target.value} (${Math.round(done.bytes.length / 1024)} KB). The form you were given is unchanged.`,
      `FILLED (${done.set.length}), read back from the copy: ${done.set.map((s) => `${s.ref} ${s.label ? `"${s.label.slice(0, 50)}"` : ''} = ${JSON.stringify(s.value)}`).join('; ')}.`,
      done.written.length ? `WRITTEN beside a printed label (${done.written.length}), found on the copy: ${done.written.map((w) => `p${w.page} after "${w.after}" = ${JSON.stringify(w.text)} at ${w.size} pt`).join('; ')}.` : '',
      done.refused.length ? `NOT FILLED (${done.refused.length}): ${done.refused.map((r) => `${r.key} — ${r.why}`).join('; ')}.` : '',
      left.length ? `STILL EMPTY (${left.length} text or choice field(s)): ${left.slice(0, 40).map((f) => `${f.ref}${f.label ? ` "${f.label.slice(0, 40)}"` : ''}`).join('; ')}.` : 'No text field is left empty.',
      sign.length ? `TO SIGN, by your operator's own hand: ${sign.map((f) => f.ref).join(', ')}.` : '',
      lookWords(filledFields),
      shots.length ? `LOOK AT IT before you report: the filled page(s) are drawn at ${shots.join(', ')}. Read each picture and check every value sits in its own space, on its line, whole, and in the right field. If one is in the wrong field or sits badly, fill again with it corrected.` : 'The filled pages could not be drawn as pictures: read the copy itself and check each value before you report.',
      'Tell your operator where the copy is and to look it over before it is sent anywhere.',
    ].filter(Boolean).join('\n');
    say({ tool, status: 'ok', summary: `filled ${done.set.length} field(s)${done.written.length ? `, wrote ${done.written.length} beside a label` : ''} → ${path.basename(target.value)}`, detail: content.replace(/= ("[^"]*"|true|false)/g, '= …') });
    // The record keeps WHICH fields were filled, never what was put in them.
    await neumaWorkspace.addJournalEntry(companion.neumaId, { type: 'tool_call', content: `press/pdf_form_fill — ok: ${done.set.length} field(s) of ${path.basename(source.value)} → ${target.value}`, significance: 0.4, metadata: { server: 'press', tool: 'pdf_form_fill', fields: done.set.map((s) => s.ref), status: 'ok' } }).catch((err) => log.error('form fill journal failed', { error: err.message }));
    return { tool, status: 'ok', content };
  } catch (err) {
    return fail(`the form could not be ${name === 'pdf_form_read' ? 'read' : 'filled'}: ${err.message}`, 'failed');
  }
};
