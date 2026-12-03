/**
 * 3D MODELS — the desk's door to Tripo, the paid image→3D fallback (Design note, 2026-11-23: the local pipeline
 * first, Tripo […]).
 *
 * Starting a job spends the install owner's Tripo credits, so starting one and reading the balance are
 * the install owner's acts at this computer's own desk. Reading jobs and their files needs a signed-in
 * desk. A file is served only by a name its own job lists, never by a path the caller sends.
 */
import express from 'express';
import multer from 'multer';
import { requireAuth } from '../services/auth.js';
import { requireInstallOwner } from '../services/install-owner.js';
import { createLogger } from '../services/logger.js';
import { TripoError } from '../services/tripo/tripo-api.js';
import {
  startJob, readJob, listJobs, jobFilePath, tripoBalance, tripoBlocker,
} from '../services/tripo/tripo-jobs.js';

const log = createLogger('Model3D.Routes');
const router = express.Router();
router.use(requireAuth);

// One image per view, held in memory only until the job folder keeps it.
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024, files: 4 } });
const views = upload.fields(['front', 'left', 'back', 'right'].map((name) => ({ name, maxCount: 1 })));

const flag = (v) => v === true || v === 'true' || v === '1';
const int = (v) => (v == null || v === '' ? null : Number(v));

const fail = (res, err) => {
  if (err instanceof TripoError) {
    const status = err.code === 'TRIPO_OFF' || err.code === 'TRIPO_NO_KEY' ? 409 : err.status >= 400 && err.status < 500 ? 400 : 502;
    return res.status(status).json({ error: err.message, code: err.code, suggestion: err.suggestion });
  }
  log.error('model3d request failed', { error: err.message });
  return res.status(500).json({ error: err.message });
};

// Can Tripo be called right now? (connection on, key attached) — the desk greys the button with the reason.
router.get('/tripo/ready', async (req, res) => {
  try {
    const blocker = await tripoBlocker();
    res.json(blocker ? { ready: false, ...blocker } : { ready: true });
  } catch (err) { fail(res, err); }
});

router.get('/tripo/balance', requireInstallOwner, async (req, res) => {
  try { res.json(await tripoBalance()); } catch (err) { fail(res, err); }
});

// Fields: front (required), left, back, right; mode detail|game, quad, faceLimit, texture, textureQuality,
// delight; rig (true to rig), rigType, rigSpec, rigFormat.
router.post('/tripo/jobs', requireInstallOwner, views, async (req, res) => {
  try {
    const images = Object.fromEntries(Object.entries(req.files || {}).map(([view, [file]]) => [view, { buffer: file.buffer, mimetype: file.mimetype }]));
    const b = req.body || {};
    const options = {
      mode: b.mode || 'detail',
      quad: flag(b.quad),
      faceLimit: int(b.faceLimit),
      texture: b.texture == null ? true : flag(b.texture),
      textureQuality: b.textureQuality || 'standard',
      delight: flag(b.delight),
    };
    const rig = flag(b.rig) ? { rigType: b.rigType || 'biped', spec: b.rigSpec || 'mixamo', format: b.rigFormat || 'glb' } : null;
    res.status(202).json(await startJob(images, options, rig));
  } catch (err) { fail(res, err); }
});

router.get('/tripo/jobs', async (req, res) => {
  try { res.json({ jobs: await listJobs() }); } catch (err) { fail(res, err); }
});

router.get('/tripo/jobs/:id', async (req, res) => {
  try {
    const job = await readJob(req.params.id);
    return job ? res.json(job) : res.status(404).json({ error: 'No such job' });
  } catch (err) { return fail(res, err); }
});

router.get('/tripo/jobs/:id/files/:name', async (req, res) => {
  try {
    const path = await jobFilePath(req.params.id, req.params.name);
    if (!path) return res.status(404).json({ error: 'No such file in this job' });
    return res.download(path, req.params.name);
  } catch (err) { return fail(res, err); }
});

export default router;
