// TRIPO API — the one client for Tripo's apiv3 (developers.tripo3d.ai), the paid image→3D service.
//
// Design note, 2026-11-23: the local pipeline is the default, and Tripo is the fallback for an asset we cannot
// yet get right ([…]). Every call
// carries the operator's own key, which is passed in per call and never kept here, and goes to TRIPO_BASE
// only. Request and response shapes follow Tripo's own SDK (tripo-python-sdk 1.x, docs/API.md and
// tripo3d/client.py, read 2026-11-23) and its v3 docs.
//
// The body builders are pure. The calls are impure (network).

export const TRIPO_BASE = 'https://openapi.tripo3d.ai/v3';

/** The two 3D families: H3.1 for high detail, P2 for clean game meshes with native quads. */
export const MODELS = Object.freeze({ detail: 'v3.1-20260211', game: 'P2-20260801' });
/** Rig v3.0 rigs humanoids best and takes every skeleton spec (VRM, Unity and Unreal included). */
export const RIG_MODEL = 'v3.0-20260909';
export const RIG_SPECS = Object.freeze(['mixamo', 'vrm', 'unreal', 'unity', 'actorcore', 'tripo']);
export const VIEW_ORDER = Object.freeze(['front', 'left', 'back', 'right']);
export const TEXTURE_QUALITIES = Object.freeze(['fast', 'standard', 'detailed', 'extreme']);

// Face caps from the model pages: P2 up to 50,000 triangles or 25,000 quads; H3.1 up to 1,500,000
// triangles or 150,000 quads. Below 150 faces the docs warn the shape falls apart.
const FACE_CAPS = Object.freeze({
  game: { tri: 50_000, quad: 25_000 },
  detail: { tri: 1_500_000, quad: 150_000 },
});
const FACE_FLOOR = 150;

const DONE = 'success';
const FAILED = new Set(['failed', 'cancelled', 'banned', 'expired', 'unknown']);

export class TripoError extends Error {
  constructor(message, { status = 0, code = null, suggestion = null } = {}) {
    super(message);
    this.name = 'TripoError';
    this.status = status;
    this.code = code;
    this.suggestion = suggestion;
  }
}

/**
 * The generation request: one image goes to image-to-model, two to four views go to multiview-to-model
 * (front required; order front, left, back, right, with a missing view sent as null). Pure.
 * @param {{tokens: Record<string,string>, mode?: 'detail'|'game', quad?: boolean, faceLimit?: number|null,
 *   texture?: boolean, textureQuality?: string, delight?: boolean}} opts
 * @returns {{path: string, body: object}}
 */
export const generationRequest = ({ tokens, mode = 'detail', quad = false, faceLimit = null, texture = true, textureQuality = 'standard', delight = false }) => {
  if (!MODELS[mode]) throw new TripoError(`mode must be ${Object.keys(MODELS).join(' or ')}`);
  if (!tokens?.front) throw new TripoError('the front view is required');
  if (!TEXTURE_QUALITIES.includes(textureQuality)) throw new TripoError(`texture quality must be one of ${TEXTURE_QUALITIES.join(', ')}`);
  const cap = FACE_CAPS[mode][quad ? 'quad' : 'tri'];
  if (faceLimit != null && (!Number.isInteger(faceLimit) || faceLimit < FACE_FLOOR || faceLimit > cap)) {
    throw new TripoError(`face limit must be a whole number from ${FACE_FLOOR} to ${cap.toLocaleString('en-US')} for ${mode}${quad ? ' quads' : ''}`);
  }
  const views = VIEW_ORDER.filter((v) => tokens[v]);
  const body = {
    model: MODELS[mode],
    texture,
    pbr: texture,
    ...(texture ? { texture_quality: textureQuality, delight } : {}),
    ...(quad ? { quad: true } : {}),
    ...(faceLimit != null ? { face_limit: faceLimit } : {}),
  };
  if (views.length === 1) return { path: '/generation/image-to-model', body: { input: tokens.front, ...body } };
  return { path: '/generation/multiview-to-model', body: { inputs: VIEW_ORDER.map((v) => tokens[v] || null), ...body } };
};

/** The rig request for a finished model task. Pure. */
export const rigRequest = ({ taskId, rigType = 'biped', spec = 'mixamo', format = 'glb' }) => {
  if (!RIG_SPECS.includes(spec)) throw new TripoError(`rig spec must be one of ${RIG_SPECS.join(', ')}`);
  if (!['glb', 'fbx'].includes(format)) throw new TripoError('rig format must be glb or fbx');
  return { path: '/animations/rig', body: { input: taskId, model: RIG_MODEL, rig_type: rigType, ...(rigType === 'biped' ? { spec } : {}), out_format: format } };
};

/** Where a task stands: 'done', 'failed', or still 'working'. Pure. */
export const taskState = (task) => {
  const status = String(task?.status || '').toLowerCase();
  if (status === DONE) return 'done';
  if (FAILED.has(status)) return 'failed';
  return 'working';
};

/**
 * Every file a finished task offers, as {field, url, ext}: each `*_url` in its output. The URLs expire
 * about five minutes after the task finishes, so they are fetched at once. Pure.
 */
export const outputFiles = (task) => Object.entries(task?.output || {})
  .filter(([field, url]) => field.endsWith('_url') && typeof url === 'string' && /^https:\/\//.test(url))
  .map(([field, url]) => {
    const ext = (new URL(url).pathname.match(/\.([a-z0-9]{2,5})$/i)?.[1] || 'bin').toLowerCase();
    return { field: field.replace(/_url$/, ''), url, ext };
  });

// impure — network
const call = async (key, method, path, { json, form } = {}) => {
  if (!key) throw new TripoError('no Tripo key is attached');
  const res = await fetch(`${TRIPO_BASE}${path}`, {
    method,
    headers: { Authorization: `Bearer ${key}`, ...(json ? { 'Content-Type': 'application/json' } : {}) },
    body: json ? JSON.stringify(json) : form,
    signal: AbortSignal.timeout(120_000),
  });
  const text = await res.text();
  let payload = null;
  try { payload = JSON.parse(text); } catch { /* answered below with the raw text */ }
  if (!res.ok || !payload || (payload.code != null && payload.code !== 0)) {
    const message = payload?.message || `Tripo answered ${res.status}: ${text.slice(0, 300)}`;
    throw new TripoError(message, { status: res.status, code: payload?.code ?? null, suggestion: payload?.suggestion ?? null });
  }
  return 'data' in payload ? payload.data : payload;
};

/** Upload one image (up to 20 MB for generation) and get its file token. impure — network. */
export const uploadImage = async (key, { bytes, filename, mimetype }) => {
  const form = new FormData();
  form.append('file', new Blob([bytes], { type: mimetype || 'application/octet-stream' }), filename);
  const data = await call(key, 'POST', '/files', { form });
  if (!data?.file_token) throw new TripoError('Tripo did not return a file token for the upload');
  return String(data.file_token);
};

/** Start a task from a {path, body} request; answers its task id. impure — network. */
export const submit = async (key, { path, body }) => {
  const data = await call(key, 'POST', path, { json: body });
  if (!data?.task_id) throw new TripoError(`Tripo did not return a task id for ${path}`);
  return String(data.task_id);
};

/** Read one task. impure — network. */
export const getTask = (key, taskId) => call(key, 'GET', `/tasks/${encodeURIComponent(taskId)}`);

/** The account's credits: {balance, frozen}. impure — network. */
export const getBalance = (key) => call(key, 'GET', '/account/balance');

/**
 * Poll a task until it finishes: every 2 s at first, growing to 10 s, up to `timeoutMs`. A failed task
 * throws with Tripo's own words. impure — network, time.
 */
export const waitForTask = async (key, taskId, { timeoutMs = 20 * 60_000, onProgress = () => {} } = {}) => {
  const start = Date.now();
  let wait = 2000;
  for (;;) {
    const task = await getTask(key, taskId);
    const state = taskState(task);
    if (state === 'done') return task;
    if (state === 'failed') throw new TripoError(`Tripo task ${taskId} ended ${task.status}${task.error_msg ? `: ${task.error_msg}` : ''}`);
    onProgress(Number(task.progress) || 0, task.status);
    if (Date.now() - start > timeoutMs) throw new TripoError(`Tripo task ${taskId} was still ${task.status} after ${Math.round(timeoutMs / 60_000)} minutes`);
    await new Promise((r) => setTimeout(r, wait));
    wait = Math.min(wait + 2000, 10_000);
  }
};

/** Fetch one result file's bytes (no key: the URLs are pre-signed). impure — network. */
export const downloadBytes = async (url) => {
  const res = await fetch(url, { signal: AbortSignal.timeout(300_000) });
  if (!res.ok) throw new TripoError(`could not fetch ${new URL(url).pathname.split('/').pop()}: ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
};
