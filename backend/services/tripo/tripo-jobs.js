// TRIPO JOBS — one image→3D run through Tripo, kept on this computer from the first byte to the last.
//
// A job is a folder under <data root>/model3d/tripo/<id>/: the images sent, job.json (every step, its
// Tripo task id and credits), and every file Tripo returned. Results are fetched the moment a task finishes,
// because Tripo's links expire after about five minutes. Nothing runs unless the "Tripo 3D" connection is on
// and the operator's key is attached (Settings, API, 3D models). Each run spends the operator's Tripo credits.

import fs from 'fs/promises';
import { join } from 'path';
import { randomBytes } from 'crypto';
import { getDataRoot } from '../data-root.js';
import { writeJsonAtomic } from '../user-realm.js';
import { isConnectionOn } from '../connections/connection-switches.js';
import { resolveUsableCredential } from '../oauth-token-broker.js';
import { createLogger } from '../logger.js';
import {
  VIEW_ORDER, generationRequest, rigRequest, uploadImage, submit, waitForTask, outputFiles, downloadBytes, getBalance, TripoError,
} from './tripo-api.js';

const log = createLogger('Tripo.Jobs');
export const CONNECTION_ID = 'tripo-3d';
export const PROVIDER_ID = 'tripo';
const ID_RE = /^t-[a-z0-9]+-[a-f0-9]{6}$/;
const IMAGE_TYPES = Object.freeze({ 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' });
const MAX_IMAGE_BYTES = 20 * 1024 * 1024;

/** Jobs this process is running right now; a 'running' job not in here was cut off by a restart. */
const active = new Set();

const jobsRoot = () => join(getDataRoot(), 'model3d', 'tripo');
const jobDir = (id) => join(jobsRoot(), id);
const jobFile = (id) => join(jobDir(id), 'job.json');

/** Is a job id well formed (so it can never walk out of the jobs folder)? Pure. */
export const validJobId = (id) => ID_RE.test(String(id || ''));

/** Why Tripo cannot be called right now, or null when it can. impure — switch file, credential store. */
export const tripoBlocker = async () => {
  if (!isConnectionOn(CONNECTION_ID)) return { code: 'TRIPO_OFF', error: 'The Tripo 3D connection is off. Turn it on in Settings, Connections; every model made spends your Tripo credits.' };
  const key = (await resolveUsableCredential(PROVIDER_ID).catch(() => null))?.apiKey;
  if (!key) return { code: 'TRIPO_NO_KEY', error: 'No Tripo key is attached. Add yours in Settings, API, 3D models (developers.tripo3d.ai, API keys).' };
  return null;
};

const keyOrThrow = async () => {
  const blocker = await tripoBlocker();
  if (blocker) throw new TripoError(blocker.error, { code: blocker.code });
  return (await resolveUsableCredential(PROVIDER_ID)).apiKey;
};

/**
 * Check what the desk sent: a front view at least, at most one image per view, PNG/JPEG/WebP, 20 MB
 * each, and the generation options Tripo will accept. Pure.
 * @param {Record<string, {buffer: Buffer, mimetype: string}>} images by view
 */
export const checkRequest = (images, opts) => {
  for (const [view, file] of Object.entries(images)) {
    if (!VIEW_ORDER.includes(view)) throw new TripoError(`unknown view ${view}; views are ${VIEW_ORDER.join(', ')}`);
    if (!IMAGE_TYPES[file.mimetype]) throw new TripoError(`the ${view} view must be PNG, JPEG or WebP`);
    if (file.buffer.length > MAX_IMAGE_BYTES) throw new TripoError(`the ${view} view is over 20 MB`);
  }
  // Throws on a missing front view or an option Tripo would refuse, before a credit is spent.
  generationRequest({ tokens: Object.fromEntries(Object.keys(images).map((v) => [v, 'checked'])), ...opts });
};

const save = (job) => writeJsonAtomic(jobFile(job.id), { ...job, updatedAt: new Date().toISOString() });

const step = async (job, name, fields) => {
  job.steps.push({ name, at: new Date().toISOString(), ...fields });
  await save(job);
};

const fetchOutputs = async (job, task, prefix) => {
  const files = [];
  for (const { field, url, ext } of outputFiles(task)) {
    const name = `${prefix}-${field}.${ext}`;
    await fs.writeFile(join(jobDir(job.id), name), await downloadBytes(url));
    files.push(name);
  }
  return files;
};

// impure — network, disk. Runs after startJob has answered; every outcome lands in job.json.
const run = async (job, images, key) => {
  active.add(job.id);
  try {
    const tokens = {};
    for (const view of VIEW_ORDER.filter((v) => images[v])) {
      tokens[view] = await uploadImage(key, { bytes: images[view].buffer, filename: job.inputs[view], mimetype: images[view].mimetype });
    }
    await step(job, 'uploaded', { views: Object.keys(tokens) });
    const gen = generationRequest({ tokens, ...job.options });
    job.modelTask = await submit(key, gen);
    await step(job, 'model-started', { taskId: job.modelTask, endpoint: gen.path, model: gen.body.model });
    const model = await waitForTask(key, job.modelTask);
    const modelFiles = await fetchOutputs(job, model, 'model');
    job.files.push(...modelFiles);
    await step(job, 'model-done', { taskId: job.modelTask, files: modelFiles, credits: model.credits_consumed ?? null });
    if (job.rig) {
      const rig = rigRequest({ taskId: job.modelTask, ...job.rig });
      job.rigTask = await submit(key, rig);
      await step(job, 'rig-started', { taskId: job.rigTask, spec: rig.body.spec ?? null });
      const rigged = await waitForTask(key, job.rigTask);
      const rigFiles = await fetchOutputs(job, rigged, 'rigged');
      job.files.push(...rigFiles);
      await step(job, 'rig-done', { taskId: job.rigTask, files: rigFiles, credits: rigged.credits_consumed ?? null });
    }
    job.state = 'done';
    await save(job);
  } catch (err) {
    job.state = 'failed';
    job.error = err.message;
    if (err.suggestion) job.suggestion = err.suggestion;
    await save(job);
    log.warn('tripo job failed', { id: job.id, error: err.message });
  } finally {
    active.delete(job.id);
  }
};

/**
 * Start a job: check it, keep the images, answer the job record at once, and run it in the background.
 * @param {Record<string, {buffer: Buffer, mimetype: string}>} images by view (front required)
 * @param {{mode?: 'detail'|'game', quad?: boolean, faceLimit?: number|null, texture?: boolean,
 *   textureQuality?: string, delight?: boolean}} options
 * @param {{rigType?: string, spec?: string, format?: string}|null} rig
 * impure — disk, network.
 */
export const startJob = async (images, options = {}, rig = null) => {
  checkRequest(images, options);
  if (rig) rigRequest({ taskId: 'checked', ...rig });
  const key = await keyOrThrow();
  const id = `t-${Date.now().toString(36)}-${randomBytes(3).toString('hex')}`;
  await fs.mkdir(jobDir(id), { recursive: true });
  const inputs = {};
  for (const [view, file] of Object.entries(images)) {
    inputs[view] = `input-${view}.${IMAGE_TYPES[file.mimetype]}`;
    await fs.writeFile(join(jobDir(id), inputs[view]), file.buffer);
  }
  const job = { id, createdAt: new Date().toISOString(), state: 'running', options, rig, inputs, files: [], steps: [] };
  await save(job);
  run(job, images, key).catch((err) => log.error('tripo job could not record its end', { id, error: err.message }));
  return job;
};

/** One job as kept; a 'running' job this process is not running was cut off by a restart. impure — disk. */
export const readJob = async (id) => {
  if (!validJobId(id)) return null;
  const job = JSON.parse(await fs.readFile(jobFile(id), 'utf8').catch(() => 'null'));
  if (job?.state === 'running' && !active.has(id)) return { ...job, state: 'interrupted' };
  return job;
};

/** Every job, newest first. impure — disk. */
export const listJobs = async () => {
  const ids = (await fs.readdir(jobsRoot()).catch(() => [])).filter(validJobId);
  const jobs = (await Promise.all(ids.map(readJob))).filter(Boolean);
  return jobs.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
};

/** The path of one file a job holds: only a name the job itself lists. impure — disk. */
export const jobFilePath = async (id, name) => {
  const job = await readJob(id);
  if (!job) return null;
  const listed = [...job.files, ...Object.values(job.inputs || {})];
  return listed.includes(name) ? join(jobDir(id), name) : null;
};

/** The account's Tripo credits. impure — network. */
export const tripoBalance = async () => getBalance(await keyOrThrow());
