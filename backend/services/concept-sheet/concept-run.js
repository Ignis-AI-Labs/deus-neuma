// CONCEPT RUN — one approved design in, the package out: every view drawn on the forge's own engine, measured,
// checked, and laid out as five sheets. A package is a folder: brief.json, views/<id>.png, sheets/<nn>-<id>.png,
// report.json (every job's seed and prompt, every view's measurements and problems).
//
// The engine is the forge's supervised ComfyUI (loopback). If this run starts it, this run stops it at the end,
// so the card is handed back as it was found. impure — engine, browser, disk.

import fs from 'fs/promises';
import { randomUUID } from 'crypto';
import { join, extname } from 'path';
import { resolveComfyConfig, ensureComfyReady, isComfyServing, freeComfy, stopComfy } from '../image-forge/comfyui-supervisor.js';
import { submitPrompt, getHistory, uploadImage } from '../image-forge/comfyui-client.js';
import { buildQwenEditGraph } from './qwen-edit-graph.js';
import { buildFlux3Edit, FLUX3_MODELS } from '../image-forge/pipelines-flux3.js';
import { checkBrief, packageJobs, orbitSlots, SHEETS, VIEWS } from './concept-package.js';
import { viewProblems, pairProblems, OPPOSITE_PAIRS } from './view-checks.js';
import { PAGE, NORMALIZED, normalizedWidth, pickAccent, heroSheet, turnaroundSheet, detailsSheet, componentsSheet, specSheet, orbitSheet, normalizedView } from './sheet-layout.js';
import { measureViews, rasterizeSheet, mirrorPairScores } from './measure-views.js';

const MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' };

const waitForOutput = async (cfg, promptId, { timeoutMs = 20 * 60_000 } = {}) => {
  const start = Date.now();
  for (;;) {
    const h = await getHistory(cfg, promptId);
    if (h?.statusStr === 'error') throw new Error(`the engine refused the job: ${JSON.stringify(h.messages).slice(0, 400)}`);
    const img = h?.completed ? Object.values(h.outputs).flatMap((o) => o.images || [])[0] : null;
    if (img) return join(cfg.outputDir, img.subfolder || '', img.filename);
    if (Date.now() - start > timeoutMs) throw new Error(`no picture after ${timeoutMs / 60_000} minutes`);
    await new Promise((r) => setTimeout(r, 2000));
  }
};

// The clean plate may be drawn by FLUX 3 Image Klein (Founder's reference model): its own editing graph, the source as
// <ref_image_0>, 16 steps at cfg 1 (the forge's still.flux3.edit recipe).
const flux3Plate = (job, uploaded, stamp) => {
  const m = FLUX3_MODELS['flux3-klein'];
  return buildFlux3Edit({
    positive: job.prompt, seed: job.seed, steps: 16, imageNames: [uploaded[job.from]], filenamePrefix: `concept/${stamp}/${job.id}`,
    unetName: m.unetName, clipName: m.clipName, clipType: m.clipType, vaeName: m.vaeName,
  });
};

const draw = async (cfg, job, uploaded, brief, stamp) => {
  const graph = job.model === 'flux3-klein-edit' ? flux3Plate(job, uploaded, stamp) : buildQwenEditGraph({
    imageName: uploaded[job.from], refs: (job.refs || []).map((id) => uploaded[id]), canvas: job.canvas || 'reference',
    prompt: job.prompt, seed: job.seed, quality: brief.quality, angles: job.angles,
    filenamePrefix: `concept/${stamp}/${job.id}`,
  });
  const sent = await submitPrompt(cfg, { prompt: graph, promptId: randomUUID(), clientId: `concept-${stamp}` });
  if (!sent.ok) throw new Error(`the engine refused ${job.id}: ${JSON.stringify(sent.error).slice(0, 400)}`);
  return waitForOutput(cfg, sent.promptId);
};

const upload = async (cfg, path) => (await uploadImage(cfg, {
  bytes: await fs.readFile(path), filename: `concept-${Date.now()}${extname(path)}`, mime: MIME[extname(path).toLowerCase()] || 'image/png',
})).name;

/** Lay out the sheets from measured views. Pure apart from the data it is given. */
export const composeSheets = (brief, measured, checks) => {
  const front = measured.front;
  const accent = pickAccent(front?.palette || []);
  const labels = { front: 'FRONT', ...Object.fromEntries(VIEWS.map((v) => [v.id, v.label])) };
  const regions = brief.regions.map((label, i) => {
    const n = String(i + 1).padStart(2, '0');
    return { number: n, label: label.toUpperCase(), images: [measured[`detail-${n}-a`], measured[`detail-${n}-b`]].filter(Boolean) };
  }).filter((r) => r.images.length);
  const parts = brief.parts.map((label, i) => {
    const n = String(i + 1).padStart(2, '0');
    return { number: n, label: label.toUpperCase(), image: measured[`part-${n}`] };
  }).filter((p) => p.image);
  const sheets = SHEETS.filter((s) => (s.id !== 'components' || parts.length) && (!s.id.startsWith('orbit') || brief.orbit));
  const ctx = { brief, count: sheets.length, accent, images: measured, labels, regions, parts, palette: front?.palette || [], checks, slots: orbitSlots() };
  const build = { hero: heroSheet, turnaround: turnaroundSheet, details: detailsSheet, components: componentsSheet, spec: specSheet,
    'orbit-eye': (c) => orbitSheet({ ...c, elevationDeg: 0 }), 'orbit-high': (c) => orbitSheet({ ...c, elevationDeg: 30 }) };
  return sheets.map((sheet, i) => {
    const numbered = { ...sheet, number: String(i + 1).padStart(2, '0') };
    return { id: sheet.id, number: numbered.number, svg: build[sheet.id]({ ...ctx, sheet: numbered }) };
  });
};

/**
 * @param {{sourcePath: string, brief: object, outRoot: string, log?: (line: string) => void}} opts
 * @returns {Promise<{dir: string, sheets: string[], problems: number}>}
 */
export const runConceptPackage = async ({ sourcePath, brief: rawBrief, outRoot, log = () => {} }) => {
  const brief = checkBrief(rawBrief);
  const stamp = `${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}`;
  const dir = join(outRoot, `${brief.code.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '')}-${stamp}`);
  await fs.mkdir(join(dir, 'views'), { recursive: true });
  await fs.mkdir(join(dir, 'sheets'), { recursive: true });
  await fs.copyFile(sourcePath, join(dir, `source${extname(sourcePath).toLowerCase()}`));
  await fs.writeFile(join(dir, 'brief.json'), JSON.stringify(brief, null, 2));

  const cfg = resolveComfyConfig(process.env);
  const wasServing = await isComfyServing(cfg);
  await ensureComfyReady(cfg);
  const jobs = packageJobs(brief);
  const report = { brief, jobs: [], views: {} };
  try {
    // The engine's names for the pictures later jobs read: the source, the clean plate, and the side view.
    const uploaded = { source: await upload(cfg, sourcePath) };
    for (const job of jobs) {
      const t0 = Date.now();
      log(`drawing ${job.id} (${job.label}) …`);
      const out = await draw(cfg, job, uploaded, brief, stamp);
      const kept = join(dir, 'views', `${job.id}.png`);
      await fs.copyFile(out, kept);
      if (job.id === 'front' || job.id === 'right') uploaded[job.id] = await upload(cfg, kept);
      report.jobs.push({ ...job, seconds: Math.round((Date.now() - t0) / 1000) });
    }
  } finally {
    // Hand the card back: unload the models, and stop the engine if this run started it.
    await freeComfy(cfg).catch(() => {});
    if (!wasServing) await stopComfy().catch(() => {});
  }

  return layoutPackage({ dir, brief, jobs, report, log });
};

/**
 * Measure the drawn views, check them, lay out the sheets and write the per-view files. Split from the drawing so a
 * package can be laid out again (better measuring, a new sheet) without the card. impure — browser, disk.
 */
export const layoutPackage = async ({ dir, brief, jobs, report, log = () => {} }) => {
  log('measuring and checking views …');
  const measured = await measureViews(jobs.map((j) => ({ id: j.id, path: join(dir, 'views', `${j.id}.png`) })));
  const checks = jobs.map((j) => ({ id: j.id, problems: viewProblems(j.id, measured[j.id], j.id === 'front' ? null : measured.front) }));
  for (const [id, m] of Object.entries(measured)) report.views[id] = { width: m.width, height: m.height, bbox: m.bbox, bgSpread: m.bgSpread, palette: m.palette, problems: checks.find((c) => c.id === id)?.problems || [] };

  // One file per full-body view for a builder that measures: same canvas, same figure height, one ground line;
  // transparent and on a flat chroma green (no green in the design palette, so silhouettes cut cleanly).
  log('writing normalized views …');
  await fs.mkdir(join(dir, 'views-normalized'), { recursive: true });
  const fullBody = ['front', ...VIEWS.map((v) => v.id), ...orbitSlots().map((o) => o.job)].filter((id, i, a) => a.indexOf(id) === i && measured[id]);
  const width = normalizedWidth(fullBody.map((id) => measured[id]));
  for (const id of fullBody) {
    await rasterizeSheet(normalizedView(measured[id], { width, background: null }), join(dir, 'views-normalized', `${id}.png`), { width, height: NORMALIZED.height, transparent: true });
    await rasterizeSheet(normalizedView(measured[id], { width }), join(dir, 'views-normalized', `${id}-flat.png`), { width, height: NORMALIZED.height });
  }
  report.normalized = { ...NORMALIZED, width, views: fullBody };
  // Do the drawings agree as ONE object? Opposite eye-level views must show mirrored outlines.
  const eye = Object.fromEntries(orbitSlots().filter((o) => o.elevationDeg === 0).map((o) => [o.azimuth, o.job]));
  const pairs = OPPOSITE_PAIRS.filter(([x, y]) => fullBody.includes(eye[x]) && fullBody.includes(eye[y]))
    .map(([x, y]) => ({ key: `${x}-${y}`, a: join(dir, 'views-normalized', `${eye[x]}.png`), b: join(dir, 'views-normalized', `${eye[y]}.png`) }));
  const scores = await mirrorPairScores(pairs);
  const pairChecks = pairProblems(scores);
  report.consistency = { method: 'silhouette IoU of each eye-level view with its opposite, mirrored', pairs: scores, floor: 0.75 };
  checks.push({ id: 'opposite views', problems: pairChecks });

  log('laying out sheets …');
  const files = [];
  for (const s of composeSheets(brief, measured, checks)) {
    const file = join(dir, 'sheets', `${s.number}-${s.id}.png`);
    await rasterizeSheet(s.svg, file, { width: PAGE.width, height: PAGE.height });
    files.push(file);
  }

  await fs.writeFile(join(dir, 'report.json'), JSON.stringify(report, null, 2));
  return { dir, sheets: files, problems: checks.reduce((n, c) => n + c.problems.length, 0) };
};

/** Lay out an existing package again from its own brief and drawn views; nothing is drawn. impure — disk, browser. */
export const relayoutPackage = async ({ dir, log = () => {} }) => {
  const brief = checkBrief(JSON.parse(await fs.readFile(join(dir, 'brief.json'), 'utf8')));
  const report = JSON.parse(await fs.readFile(join(dir, 'report.json'), 'utf8'));
  const jobs = packageJobs(brief);
  return layoutPackage({ dir, brief, jobs, report: { ...report, views: {} }, log });
};
