/**
 * THE FOOTAGE — every scene's still, then every scene's clip, on the supervised
 * image engine. impure (the engine, the disk).
 *
 * Still first, then animate: a still takes seconds and fixes the composition, and
 * image-to-video only has to move it — far more control per second of GPU than
 * asking a video model for the whole picture. ALL stills render before ANY clip,
 * so each model loads once per film instead of swapping per scene.
 *
 * The same law as a single render (intents/image-generate.js): every prompt
 * passes the content screen in `parameterize`, a clip is judged with the words
 * that made its still (image-lineage.js), and outputs are read from the engine's
 * pinned output tree, never its `/view`. The pieces land in the film's own
 * working folder, not the being's art: only the finished film is the being's work.
 */
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { resolvePipeline, resolveModel } from '../image-forge/pack-registry.js';
import { parameterize } from '../image-forge/parameterizer.js';
import { loadScreenList } from '../image-forge/prompt-screen.js';
import { contentLawPath } from '../image-forge/content-law-path.js';
import { installsWaiting, missingModelFiles } from '../image-forge/model-install.js';
import { verifyPinnedModelFiles } from '../image-forge/model-integrity.js';
import { runJob } from '../image-forge/job-lane.js';
import { uploadImage } from '../image-forge/comfyui-client.js';
import { collectOutputs } from '../image-forge/image-store.js';
import { composeLineage } from '../image-forge/image-lineage.js';

/** The two pipelines a film is made with (pack-registry.js). */
export const STILL_PIPELINE_ID = 'still.flux3.txt2img';
export const CLIP_PIPELINE_ID = 'video.ltx.i2v';
// The still canvas nearest 9:16 the still pipelines offer; the clip crops it to its own 1088x1920.
const STILL_SIZE = Object.freeze({ width: 768, height: 1344 });

const randomSeed = () => Math.floor(Math.random() * 4294967295);
const stillArgs = (scene) => ({ positive: scene.stillPrompt, ...STILL_SIZE });
// `written`: the engine's own writer expands the line into the long caption the clip model was trained on (templates-video.js).
const clipArgs = (scene, written) => ({ positive: scene.motionPrompt, seconds: scene.clipSeconds, aspect: 'portrait_hd', enhance: written ? 'on' : 'off' });

// pure — a build's refusal as {status, reason, refusalClass?}
const refusalOf = (built, n, what) => (built.refusalClass
  ? { ok: false, status: 'denied', refusalClass: built.refusalClass, refusalMatch: built.refusalMatch ?? null, scene: n }
  : { ok: false, status: 'invalid', reason: `scene ${n}'s ${what}: ${built.error}`, scene: n });

/**
 * Everything that can refuse a film before any card: both pipelines and their
 * files on this machine, and every scene's prompts against the content law and
 * the clip model's licence. impure (reads the law and the model folders).
 * @param {{scenes: Array<object>}} plan a planned film (storyboard.js planFilm)
 * @param {object} cfg the resolved engine config
 * @returns {Promise<{ok: true, value: {still: object, clip: object, written: boolean}} | {ok: false, status: string, reason?: string, refusalClass?: string, refusalMatch?: object|null, scene?: number}>}
 */
export const preflightFilm = async (plan, cfg) => {
  const lanes = {};
  for (const [key, id] of [['still', STILL_PIPELINE_ID], ['clip', CLIP_PIPELINE_ID]]) {
    const resolved = resolvePipeline(id);
    if (!resolved.ok) return { ok: false, status: 'invalid', reason: resolved.error };
    const modelRes = resolveModel(resolved.pipeline);
    if (!modelRes.ok) return { ok: false, status: 'invalid', reason: modelRes.error };
    const lacking = await installsWaiting(modelRes.model, cfg, resolved.pipeline);
    if (lacking) return { ok: false, status: 'invalid', reason: `a film needs '${id}', which cannot render yet: ${lacking.words}` };
    lanes[key] = Object.freeze({ pipeline: resolved.pipeline, model: modelRes.model });
  }
  // The writer is used wherever its file is on the machine; without it a clip is made from the line as it stands.
  const writer = lanes.clip.model.enhancerName;
  lanes.written = Boolean(writer) && (await missingModelFiles([{ folder: 'text_encoders', name: writer }], cfg)).length === 0;
  const screenList = loadScreenList(contentLawPath());
  for (const scene of plan.scenes) {
    const n = scene.index + 1;
    const still = parameterize({ ...lanes.still, args: stillArgs(scene), jobId: randomUUID(), screenList, fallbackSeed: 0 });
    if (!still.ok) return refusalOf(still, n, 'picture');
    // The clip is judged as it will run: its own words, with the still's words as its source.
    const clip = parameterize({
      ...lanes.clip, args: clipArgs(scene, lanes.written), jobId: randomUUID(), screenList, fallbackSeed: 0,
      sourceImageName: 'preflight.png', sourceLineage: composeLineage(scene.stillPrompt),
    });
    if (!clip.ok) return refusalOf(clip, n, 'clip');
  }
  return { ok: true, value: Object.freeze(lanes) };
};

// impure — one graph to its one stored output, or a reason
const renderPiece = async ({ cfg, built, jobId, laneId, piecesDir, lineage, signal, onProgress }) => {
  const outcome = await runJob(cfg, { graph: built.graph, promptId: jobId, signal, onProgress });
  if (outcome.status === 'interrupted') return { ok: false, stopped: true, reason: 'the render was stopped' };
  if (outcome.status !== 'ok') return { ok: false, reason: outcome.detail ?? 'unknown engine error' };
  const [stored] = collectOutputs({ outputDir: cfg.outputDir, outputs: outcome.outputs, laneId, jobId, laneDir: piecesDir, lineage });
  if (!stored) return { ok: false, reason: 'the engine reported success but nothing could be collected' };
  return { ok: true, file: path.join(stored.dir, stored.file), mime: stored.mime };
};

/**
 * Render a planned film's footage. The caller holds the machine and has the
 * engine ready. Resolves with each scene's clip path, in order, or the first
 * failure (naming its scene). impure.
 * @param {object} p
 * @param {object} p.cfg the resolved engine config
 * @param {{scenes: Array<object>}} p.plan
 * @param {{still: object, clip: object, written: boolean}} p.lanes from preflightFilm
 * @param {string[]} [p.stills] stills already made for these scenes, in order: only the clips are rendered
 * @param {boolean} [p.stillsOnly] stop once the stills are made (a look can be judged before any clip is paid for)
 * @param {string} p.laneId the lane the film is for
 * @param {string} p.piecesDir where the stills and clips are kept while the film is made
 * @param {AbortSignal} [p.signal]
 * @param {(step: {part: 'picture'|'clip', scene: number, of: number, percent: number|null}) => void} [p.onStep]
 * @returns {Promise<{ok: true, clips: string[], stills: string[]} | {ok: false, reason: string, stopped?: boolean}>}
 */
export const renderFilmScenes = async ({ cfg, plan, lanes, laneId, piecesDir, signal, stills: given = null, stillsOnly = false, onStep = () => {} }) => {
  const screenList = loadScreenList(contentLawPath());
  const of = plan.scenes.length;
  const progress = (part, scene) => ({ value, max }) => onStep({ part, scene, of, percent: max > 0 ? Math.round((value / max) * 100) : null });
  const failed = (piece, n, what) => ({ ok: false, stopped: piece.stopped === true, reason: piece.stopped ? piece.reason : `scene ${n}'s ${what} failed: ${piece.reason}` });

  const stills = (given ?? []).map((file) => ({ file, mime: 'image/png' }));
  for (const scene of given ? [] : plan.scenes) {
    const n = scene.index + 1;
    onStep({ part: 'picture', scene: n, of, percent: null });
    const jobId = randomUUID();
    const built = parameterize({ ...lanes.still, args: stillArgs(scene), jobId, screenList, fallbackSeed: randomSeed() });
    if (!built.ok) return { ok: false, reason: `scene ${n}'s picture: ${built.error}` };
    const pinned = await verifyPinnedModelFiles(lanes.still.model, cfg, lanes.still.pipeline);
    if (!pinned.ok) return { ok: false, reason: pinned.reason };
    const piece = await renderPiece({ cfg, built, jobId, laneId, piecesDir, lineage: composeLineage(scene.stillPrompt), signal, onProgress: progress('picture', n) });
    if (!piece.ok) return failed(piece, n, 'picture');
    stills.push(piece);
  }

  if (stillsOnly) return { ok: true, clips: [], stills: stills.map((s) => s.file) };

  const clips = [];
  for (const scene of plan.scenes) {
    const n = scene.index + 1;
    onStep({ part: 'clip', scene: n, of, percent: null });
    const jobId = randomUUID();
    const still = stills[scene.index];
    const sourceLineage = composeLineage(scene.stillPrompt);
    const uploaded = await uploadImage(cfg, { bytes: readFileSync(still.file), filename: `${jobId}${path.extname(still.file)}`, mime: still.mime });
    const built = parameterize({
      ...lanes.clip, args: clipArgs(scene, lanes.written), jobId, screenList, fallbackSeed: randomSeed(),
      sourceImageName: uploaded.name, sourceLineage,
    });
    if (!built.ok) return { ok: false, reason: `scene ${n}'s clip: ${built.error}` };
    const pinned = await verifyPinnedModelFiles(lanes.clip.model, cfg, lanes.clip.pipeline);
    if (!pinned.ok) return { ok: false, reason: pinned.reason };
    const piece = await renderPiece({ cfg, built, jobId, laneId, piecesDir, lineage: composeLineage(scene.motionPrompt, sourceLineage), signal, onProgress: progress('clip', n) });
    if (!piece.ok) return failed(piece, n, 'clip');
    clips.push(piece.file);
  }
  return { ok: true, clips, stills: stills.map((s) => s.file) };
};
