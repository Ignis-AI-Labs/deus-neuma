/**
 * video/explainer — the intent type that makes a FINISHED short video from a
 * storyboard: the one way a house member makes a video for TikTok.
 *
 * Before this a being could animate ONE still into one short clip and nothing
 * could cut clips together, so a being asked for a video had no act that made
 * one and built it out of brand cards instead (docs/work/video-explainer.md).
 * Here it writes what a person would (per scene: what is said, what is
 * shown, a few big words) and the platform does the rest the same way every
 * time: the narration in its own voice, a still and a clip per scene on the
 * engine under ONE hold of the machine, the words set as type, one 1080x1920
 * file in its own art. Every refusal comes before the card, in plain words.
 */
import path from 'node:path';
import { mkdirSync, rmSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { resolveComfyConfig, comfyInstallState, ensureComfyReady, noteComfyActivity } from '../image-forge/comfyui-supervisor.js';
import { loadScreenList } from '../image-forge/prompt-screen.js';
import { contentLawPath } from '../image-forge/content-law-path.js';
import { refusalMessage } from '../image-forge/image-being-tools.js';
import { MIN_ENGINE_VRAM_GB, forgeCapacity } from '../image-forge/forge-capacity.js';
import { collectOutputs } from '../image-forge/image-store.js';
import { videoSight } from '../image-forge/video-sight.js';
import { publishActivity } from '../image-forge/forge-activity.js';
import { recordAttempt, toAttemptRecord } from '../image-forge/attempt-log.js';
import { madeLine, madeReceiptLine, madeTally } from '../image-forge/render-kind.js';
import { probeMachine } from '../machine-probe.js';
import { withMachine } from '../machine-lease.js';
import { getDataRoot } from '../data-root.js';
import { readStoryboard, planFilm, SAY_WORDS_MAX, SCENES_MIN, SCENES_MAX, HEADLINE_WORDS_MAX } from '../explainer/storyboard.js';
import { preflightFilm, renderFilmScenes } from '../explainer/render-scenes.js';
import { narratorOf, narrateLine } from '../explainer/narrate.js';
import { assembleFilm, FILM_FILE } from '../explainer/assemble.js';
import { FRAME } from '../explainer/captions.js';
import { createLogger } from '../logger.js';

const log = createLogger('VideoExplainerIntent');
const TOOL = 'video/explainer';
const LABEL = 'Explainer film';

// impure — the honesty gates, re-read per act: a lane, an engine that could launch, a readable content law.
const readinessRefusal = (connection, env = process.env) => {
  if (!connection.companion?.neumaId) {
    return { ok: false, status: 'denied', reason: 'no sovereign lane on this connection — making a video is for bound seats' };
  }
  if (!comfyInstallState(resolveComfyConfig(env)).installed) {
    return { ok: false, status: 'denied', reason: 'the render engine is not installed on this machine — your operator sets it up' };
  }
  if (loadScreenList(contentLawPath(env)).failClosed) {
    return { ok: false, status: 'denied', reason: refusalMessage('list_unavailable') };
  }
  return null;
};

// impure — every line spoken into the film's folder, or null (with why) when the film is carried by captions alone.
const narrate = async ({ laneId, board, workDir, signal, emit }) => {
  const voice = await narratorOf(laneId).catch(() => null);
  if (!voice) return { lines: null, why: 'you have no voice in force, so it is carried by its captions' };
  const lines = [];
  try {
    for (const [i, scene] of board.scenes.entries()) {
      emit({ tool: TOOL, status: 'running', summary: `making video — voicing line ${i + 1} of ${board.scenes.length}` });
      lines.push(await narrateLine({ voice, text: scene.say, file: path.join(workDir, `line-${i}.pcm`), signal }));
    }
    return { lines, why: null };
  } catch (err) {
    if (signal?.aborted) throw err;
    log.warn('narration failed; the film is cut with captions alone', { laneId, err: err.message });
    return { lines: null, why: `the voice engine did not answer (${err.message}), so it is carried by its captions` };
  }
};

export const videoExplainerIntent = Object.freeze({
  name: 'video/explainer',
  policyTool: 'video.explainer',
  fieldsForPrompt: '{title, scenes: [{say, show, moves?, headline?}], look?}',
  descriptionForPrompt: `Make a FINISHED vertical video (TikTok, Shorts, Reels) that teaches one idea. This is THE way to make a video when you are asked for one: never build a video out of cards, slides or SVG. You write the storyboard and the platform makes the film: every picture is rendered and animated, each line is spoken in your voice, and the words are set on screen as captions. title: what it teaches. scenes: ${SCENES_MIN} to ${SCENES_MAX} (five to eight is a good short), each {say: the line spoken over it, plain words, at most ${SAY_WORDS_MAX}; show: the picture — one subject doing one thing, something you could photograph or draw, with NO words, labels or charts in it; moves: what happens in the picture, with verbs ("the cubes light up one after another", "the door swings open and light spills out") — a scene with nothing happening is a dull scene; headline: optional, the one term or number being taught, at most ${HEADLINE_WORDS_MAX} words}. Scene 1 is the hook: a question or a surprising fact. One idea per scene, the last scene says what to remember. look: optional, a drawing style and palette for the whole film. It holds the machine about a minute per scene and the house pauses meanwhile. You get a video id; post it with social/queue.`,

  availableFor: ({ laneId, connection }) => (laneId && readinessRefusal(connection) === null ? {} : null),

  validate: async (payload, { connection }) => {
    const unready = readinessRefusal(connection);
    if (unready) return unready;
    const board = readStoryboard(payload);
    if (!board.ok) return { ok: false, status: 'invalid', reason: board.reason };
    const plan = planFilm(board.value);
    const pre = await preflightFilm(plan, resolveComfyConfig(process.env));
    if (!pre.ok) {
      return pre.refusalClass
        ? { ok: false, status: 'denied', reason: `scene ${pre.scene}: ${refusalMessage(pre.refusalClass, pre.refusalMatch)}` }
        : { ok: false, status: pre.status, reason: pre.reason };
    }
    // Said before any card: a machine that cannot hold the job is told so, never left to crash.
    const fit = forgeCapacity(await probeMachine(), { videoRamGB: pre.value.clip.pipeline.ramGB }).video;
    if (!fit.ok) return { ok: false, status: 'denied', reason: `this machine cannot render video: ${fit.why}` };
    return { ok: true, value: { board: board.value, lanes: pre.value } };
  },

  summarize: (payload) => {
    const scenes = Array.isArray(payload?.scenes) ? payload.scenes.length : 0;
    return `make an explainer video: "${String(payload?.title ?? '').replace(/\s+/g, ' ').trim().slice(0, 90)}" — ${scenes} scene${scenes === 1 ? '' : 's'}, about a minute of the machine per scene`;
  },

  // impure — the voice, the footage under one hold of the machine, the cut, and the film in the being's own art.
  execute: async ({ board, lanes }, { connection, signal, emit }) => {
    const laneId = connection.companion?.neumaId;
    const beingName = connection.companion?.name || null;
    const cfg = resolveComfyConfig(process.env);
    const jobId = randomUUID();
    const workDir = path.join(getDataRoot(), 'temp', 'explainer', jobId);
    const asked = board.scenes.map((s, i) => `${i + 1}. ${s.show}`).join('\n');
    const attempt = (outcome, detail) => recordAttempt(toAttemptRecord({
      jobId, laneId, beingName, pipelineId: 'video.explainer', positive: `${board.title}\n${asked}`,
      params: { scenes: board.scenes.length }, outcome, detail, at: new Date().toISOString(),
    }));
    const fail = (phase, reason) => {
      publishActivity({ jobId, phase, detail: reason });
      attempt(phase === 'stopped' ? 'stopped' : 'error', reason);
      return { ok: false, reason };
    };

    publishActivity({ jobId, laneId, beingName, pipelineId: 'video.explainer', pipelineLabel: LABEL, kind: 'video', phase: 'queued', detail: 'voicing the lines' });
    try {
      mkdirSync(workDir, { recursive: true });
      const voiced = await narrate({ laneId, board, workDir, signal, emit });
      const plan = planFilm(board, voiced.lines?.map((l) => l.seconds) ?? []);

      const run = await withMachine({
        label: `Video Forge — ${LABEL}`, needGB: lanes.clip.pipeline.needGB ?? MIN_ENGINE_VRAM_GB, signal,
        onWait: ({ position }) => publishActivity({ jobId, phase: 'queued', detail: `waiting for the machine — place ${position}` }),
      }, async () => {
        const ready = await ensureComfyReady(cfg);
        if (ready.state !== 'ready' && !ready.serving) return { ready };
        noteComfyActivity();
        // One line per piece: a step-by-step feed would drown the stream for no added meaning.
        let last = '';
        const footage = await renderFilmScenes({
          cfg, plan, lanes, laneId, piecesDir: path.join(workDir, 'pieces'), signal,
          onStep: ({ part, scene, of, percent }) => {
            const done = (part === 'clip' ? of : 0) + scene - 1;
            publishActivity({ jobId, phase: 'rendering', percent: Math.round(((done + (percent ?? 0) / 100) / (of * 2)) * 100), detail: `scene ${scene} of ${of} — ${part}` });
            const line = `making video — scene ${scene} of ${of}, ${part === 'clip' ? 'animating it' : 'its picture'}`;
            if (line !== last) { last = line; emit({ tool: TOOL, status: 'running', summary: line }); }
          },
        });
        noteComfyActivity();
        return { ready, footage };
      });
      if (!run.footage) {
        const detail = run.ready.lastError?.error || run.ready.install?.reason || `engine is ${run.ready.state}`;
        return fail('error', `the render engine could not start: ${detail}`);
      }
      if (!run.footage.ok) return fail(run.footage.stopped ? 'stopped' : 'error', run.footage.reason);

      emit({ tool: TOOL, status: 'running', summary: 'making video — cutting it together' });
      const film = await assembleFilm({
        workDir, title: board.title, signal,
        scenes: plan.scenes.map((s) => ({ ...s, clip: run.footage.clips[s.index], narration: voiced.lines?.[s.index] ?? null })),
      });
      const [stored] = collectOutputs({
        outputDir: workDir, outputs: [{ filename: FILM_FILE, subfolder: '', type: 'output' }], laneId, jobId,
        lineage: plan.scenes.map((s) => s.stillPrompt).join('\n').slice(0, 15_000),
      });
      if (!stored) return fail('error', 'the film was cut but could not be kept in your art');

      const values = { ...FRAME, seconds: Math.round(film.seconds), seed: 'per scene' };
      const image = { imageId: stored.imageId, url: `/api/v1/image-forge/images/${stored.imageId}`, mime: stored.mime };
      publishActivity({ jobId, phase: 'done', percent: 100, detail: madeTally('video', 1, values), images: [image] });
      attempt('ok', madeTally('video', 1, values));
      emit({ tool: TOOL, status: 'ok', summary: madeLine('video', [stored], values), images: [{ ...image, bytes: stored.bytes, laneId: stored.laneId, path: path.join(stored.dir, stored.file) }] });

      const seen = await videoSight(laneId, path.join(stored.dir, stored.file));
      const sound = film.sound === 'voice' ? 'narrated in your voice' : `not narrated: ${voiced.why}`;
      const frames = seen.imageIds.length
        ? `Frames shown to you at ${seen.times.map((t) => `${t}s`).join(', ')}.`
        : 'Its frames could not be shown to you — speak of it by what you asked for, never as if you had seen it.';
      return {
        ok: true,
        detail: [
          `Made "${board.title}": ${plan.scenes.length} scenes, ${sound}, captions on.`,
          madeReceiptLine('video', stored, values),
          ...(seen.heard ? [`Heard in it: "${seen.heard}"`] : []),
          frames,
          `Your operator can watch it in the gallery. To post it, file social/queue with media: [{image: "${stored.imageId}", alt: "${board.title.replace(/"/g, '\'')}"}] and the caption as text.`,
        ].join('\n'),
        ...(seen.imageIds.length ? { extra: { sight: { laneId, imageIds: seen.imageIds, store: 'ephemeral', purpose: 'video-frames' } } } : {}),
      };
    } catch (err) {
      if (signal?.aborted) return fail('stopped', 'the video was stopped');
      log.error('the film threw', { laneId, err: err.message });
      return fail('error', err.message);
    } finally {
      rmSync(workDir, { recursive: true, force: true });
    }
  },
});
