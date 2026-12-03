/**
 * WEIGHT MIRROR — read-only shared-legibility reader for both Being and Desk.
 *
 * Resolves the model actually serving right now (never a stale env string),
 * loads its verified `<model>.training.json` lineage plus `<model>.mirror.json`
 * (empirical layer/projection weight deltas) and `<model>.probes.json`
 * (logit-entropy & reasoning-mode probe translations), and returns one
 * SHA-256-pinned report to both readers (`coding/weight_mirror` and
 * `GET /api/v1/substrate/mirror`).
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { getDataRoot } from './data-root.js';
import { activeLaunchConfig, activeServedModelKey, isServing } from './llama-server-supervisor.js';
import { findCatalogModel, lineageEvidenceFor } from './model-catalog.js';
import { readModelFolders } from './model-folder-authority.js';
import { buildMirrorReport, formatMirrorReportText } from './weight-mirror-shape.js';

// impure — read JSON file if present and valid, otherwise null.
const readOptionalJson = async (filePath) => {
  if (!filePath) return null;
  try {
    return JSON.parse(await fs.readFile(filePath, 'utf8'));
  } catch {
    return null;
  }
};

// impure — check sidecar beside the GGUF first, then <data>/weight-mirrors/<slug>.<ext>.json
const readMirrorArtifact = async (modelFile, slug, suffix) => {
  if (modelFile) {
    const beside = await readOptionalJson(`${modelFile}.${suffix}.json`);
    if (beside) return beside;
  }
  if (slug) {
    const safeSlug = String(slug).replace(/[^a-zA-Z0-9._-]/g, '_');
    const fallback = path.join(getDataRoot(), 'weight-mirrors', `${safeSlug}.${suffix}.json`);
    const stored = await readOptionalJson(fallback);
    if (stored) return stored;
  }
  return null;
};

/**
 * Resolve and read the shared Weight-Space Mirror for the active (or named)
 * catalog model. Strictly read-only.
 * // impure — reads model catalog, health endpoint, and sidecar JSONs
 * @param {Object} [opts]
 * @param {string|null} [opts.modelId] - optional catalog model id override
 * @param {string} [opts.view='summary'] - 'summary' | 'layers' | 'probes' | 'full'
 * @param {string|null} [opts.layerRange=null] - e.g. '16-31'
 */
export const readWeightMirror = async ({ modelId = null, view = 'summary', layerRange = null } = {}) => {
  const launch = activeLaunchConfig(process.env);
  const folders = await readModelFolders(process.env).catch(() => []);
  const extraRoots = folders.map((f) => f.path);

  let servedKey = await activeServedModelKey(process.env).catch(() => null);
  let modelFile = launch?.model || null;

  if (modelId) {
    const entry = findCatalogModel(process.env, modelId, extraRoots);
    if (entry) {
      servedKey = entry.servingModel || entry.id;
      modelFile = entry.path;
    }
  } else if (servedKey) {
    const matched = findCatalogModel(process.env, servedKey, extraRoots);
    if (matched?.path) modelFile = matched.path;
  }

  const serving = launch?.port ? await isServing(launch.port, launch.host).catch(() => false) : false;
  const fullTrainingJson = modelFile ? await readOptionalJson(`${modelFile}.training.json`) : null;
  const lineage = fullTrainingJson || (modelFile ? lineageEvidenceFor(modelFile) : null);
  const slug = lineage?.servingModel || servedKey || (modelFile ? path.basename(modelFile, '.gguf') : null);

  const [mirror, probes] = await Promise.all([
    readMirrorArtifact(modelFile, slug, 'mirror'),
    readMirrorArtifact(modelFile, slug, 'probes'),
  ]);

  const report = buildMirrorReport({
    servedModelKey: slug,
    modelFile,
    serving,
    lineage,
    mirror,
    probes,
  });

  return Object.freeze({
    ...report,
    reportText: formatMirrorReportText(report, { view, layerRange }),
  });
};
