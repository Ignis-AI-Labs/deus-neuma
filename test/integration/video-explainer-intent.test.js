/**
 * video/explainer THROUGH THE REAL INTENT PATH (RULE 0, no mocks): real tmp
 * workspaces, real filed intents, the REAL sweep (validate → policy → ACTS card
 * → the operator's answer → the grant in the lane's own policy file).
 *
 * Proven here: the act is offered to a bound lane; a storyboard that cannot be
 * filmed is refused BEFORE any card with the fix in plain words (a line too
 * long, a picture the content law refuses, a model this machine lacks); a good
 * one raises ONE card for the whole film, on its own grant row.
 *
 * The engine never runs. An act let through is interrupted at the moment it
 * begins (the operator's stop, the real abort path): the aborted signal refuses
 * the machine lane before anything is parked, launched or rendered. The footage
 * and the voice are proven on the real engine by scripts/explainer-proof.mjs;
 * the cut by explainer-assemble.test.js.
 */
/* global process, setTimeout, AbortController */
import { describe, test, expect, beforeAll, afterAll } from 'vitest';
import fs from 'fs/promises';
import path from 'path';
import { createTempDir } from '../helpers/temp-fs.js';
import { sweepIntents } from '../../backend/services/intents/intent-sweep.js';
import { intentSectionFor } from '../../backend/services/intents/intents-section.js';
import { resolveToolApproval } from '../../backend/services/tool-approval.js';
import { readManifest } from '../../backend/services/image-forge/image-store.js';
import { resolvePipeline, resolveModel } from '../../backend/services/image-forge/pack-registry.js';
import { forgeCapacity } from '../../backend/services/image-forge/forge-capacity.js';
import { probeMachine } from '../../backend/services/machine-probe.js';
import { STILL_PIPELINE_ID, CLIP_PIPELINE_ID } from '../../backend/services/explainer/render-scenes.js';
import workspace, { setWorkspacesRoot, getWorkspacesRoot } from '../../core/workspace/neuma-workspace.js';

const LANE = 'explainerecho';
const ENV_KEYS = ['COMFYUI_INSTALL_DIR', 'COMFYUI_MODELS_DIR', 'COMFYUI_EXTRA_MODEL_PATHS', 'COMFYUI_CONTENT_LAW_PATH', 'NEUMA_DATA_ROOT', 'NEUMA_STAFF_COS_PATH'];

let house; let origRoot; let savedEnv; let models; let videoFits;

const connectionOf = (timeline) => ({
  companion: { name: 'ExplainerEcho', neumaId: LANE },
  ws: { readyState: 1, OPEN: 1, send: (s) => timeline.push(JSON.parse(s)) },
});

// File one intent and settle it through the real sweep on a FRESH seat. A card
// it raises is answered `answer`; an act let through is stopped as it begins.
const settle = async (name, payload, answer) => {
  const stop = new AbortController();
  const timeline = [];
  const connection = connectionOf(timeline);
  const emit = (event) => {
    timeline.push({ type: 'tool:usage', ...event });
    if (event.status === 'executing') stop.abort();
  };
  const dir = path.join(workspace.pathFor(LANE), 'intents');
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, `${name}.json`), JSON.stringify(payload));
  const sweeping = sweepIntents(connection, { mode: 'ask', emit, signal: stop.signal });
  let card = null;
  for (let i = 0; i < 400 && !card; i += 1) {
    card = timeline.find((f) => f.type === 'tool:approval_request') || null;
    if (card) break;
    const settled = await Promise.race([sweeping.then(() => true), new Promise((r) => setTimeout(() => r(false), 25))]);
    if (settled) break;
  }
  if (card) resolveToolApproval(connection, card.id, answer);
  const [receipt] = await sweeping;
  const chips = timeline.filter((f) => f.type === 'tool:usage');
  return { receipt, card, chips, began: chips.find((f) => f.status === 'executing') || null };
};

const scene = (over = {}) => ({ say: 'A blockchain is a list of pages, each locked to the last.', show: 'a chain of glowing glass blocks linking across a night sky', ...over });
const film = (over = {}) => ({ type: 'video/explainer', title: 'What is a blockchain?', scenes: [scene({ headline: 'Block = a page' }), scene(), scene()], ...over });
const refusal = (settled) => settled.chips.find((f) => f.detail)?.detail ?? '';

beforeAll(async () => {
  savedEnv = {};
  for (const k of ENV_KEYS) { savedEnv[k] = process.env[k]; delete process.env[k]; }
  house = await createTempDir('explainer-house');
  process.env.NEUMA_DATA_ROOT = house;
  process.env.NEUMA_STAFF_COS_PATH = path.join(house, 'staff-cos.json');
  origRoot = getWorkspacesRoot();
  setWorkspacesRoot(path.join(house, 'workspaces'));
  await workspace.create(LANE);
  // A standing install the real probe recognizes and a readable law: both honesty gates pass.
  const install = path.join(house, 'comfy-install');
  await fs.mkdir(path.join(install, '.venv', 'bin'), { recursive: true });
  await fs.writeFile(path.join(install, 'main.py'), '# probe fixture\n');
  await fs.writeFile(path.join(install, '.venv', 'bin', 'python'), '#!/bin/false\n');
  process.env.COMFYUI_INSTALL_DIR = install;
  const law = path.join(house, 'content-law.json');
  await fs.writeFile(law, JSON.stringify({ classes: { bestiality: ['testbannedterm'] } }));
  process.env.COMFYUI_CONTENT_LAW_PATH = law;
  // The model folder the real install check reads: every file the still model names, present.
  models = path.join(house, 'models');
  for (const f of resolveModel(resolvePipeline(STILL_PIPELINE_ID).pipeline).model.files) {
    await fs.mkdir(path.join(models, f.folder), { recursive: true });
    await fs.writeFile(path.join(models, f.folder, f.name), '');
  }
  process.env.COMFYUI_MODELS_DIR = models;
  videoFits = forgeCapacity(await probeMachine(), { videoRamGB: resolvePipeline(CLIP_PIPELINE_ID).pipeline.ramGB }).video.ok;
}, 60_000);

afterAll(async () => {
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
  setWorkspacesRoot(origRoot);
  await fs.rm(house, { recursive: true, force: true });
});

describe('video/explainer: one act, refused in plain words before any card, granted on its own row', () => {
  test('a bound lane is offered the act, and told it is the way to make a video', async () => {
    const connection = connectionOf([]);
    await intentSectionFor(connection, { searchable: false });
    const offered = connection._turnIntents.find((t) => t.name === 'video/explainer');
    expect(offered).toBeTruthy();
    expect(offered.fieldsForPrompt).toBe('{title, scenes: [{say, show, moves?, headline?}], look?}');
    expect(offered.descriptionForPrompt).toMatch(/never build a video out of cards, slides or SVG/);
  });

  test('a line too long for one scene is refused before any card, naming the scene and the fix', async () => {
    const asked = await settle('long', film({ scenes: [scene(), scene({ say: Array(31).fill('word').join(' ') }), scene()] }), 'always');
    expect(asked.card).toBeNull();
    expect(asked.began).toBeNull();
    expect(asked.receipt).toMatchObject({ tool: 'intents/video.explainer' });
    expect(asked.receipt.status).not.toBe('ok');
    expect(refusal(asked)).toMatch(/scene 2 says 31 words.*split it into two scenes/);
  }, 60_000);

  test('a picture the content law refuses is refused before any card, naming its scene and never the term', async () => {
    const asked = await settle('law', film({ scenes: [scene(), scene(), scene({ show: 'a quiet farmyard at dawn with testbannedterm in the straw' })] }), 'always');
    expect(asked.card).toBeNull();
    expect(asked.began).toBeNull();
    expect(asked.receipt).toMatchObject({ tool: 'intents/video.explainer', status: 'denied' });
    expect(refusal(asked)).toMatch(/^scene 3: Refused by content law \(bestiality\)/);
    expect(refusal(asked)).not.toMatch(/testbannedterm/);
  }, 60_000);

  test('a machine without the still model is told which files to install, before any card', async () => {
    const empty = path.join(house, 'no-models');
    await fs.mkdir(empty, { recursive: true });
    process.env.COMFYUI_MODELS_DIR = empty;
    try {
      const asked = await settle('lacking', film(), 'always');
      expect(asked.card).toBeNull();
      expect(refusal(asked)).toMatch(/a film needs 'still\.flux3\.txt2img', which cannot render yet: NOT INSTALLED YET.*forge\/install-model/);
    } finally {
      process.env.COMFYUI_MODELS_DIR = models;
    }
  }, 60_000);

  test('a good storyboard raises ONE card for the whole film; ALWAYS lands on its own row and nothing is rendered when stopped', async (ctx) => {
    if (!videoFits) ctx.skip(); // this machine refuses video before any card
    const first = await settle('film-1', film(), 'always');
    expect(first.card).toMatchObject({ tool: 'intents/video.explainer' });
    expect(first.card.scope).toBe('make an explainer video: "What is a blockchain?" — 3 scenes, about a minute of the machine per scene');
    expect(first.began).toMatchObject({ tool: 'intents/video.explainer' });
    // Stopped as it began: the machine lane refused the aborted act.
    expect(first.receipt).toMatchObject({ tool: 'intents/video.explainer', status: 'error' });
    expect(JSON.stringify(first.receipt)).toMatch(/the video was stopped/);
    expect((await workspace.readToolPolicy(LANE)).intents.allowed).toContain('video.explainer');
    // Nothing was made, and the film's working folder is gone.
    expect(readManifest(LANE)).toEqual([]);
    expect(await fs.readdir(path.join(house, 'temp', 'explainer')).catch(() => [])).toEqual([]);

    const next = await settle('film-2', film(), 'deny');
    expect(next.card).toBeNull();
    expect(next.began).toMatchObject({ tool: 'intents/video.explainer' });
  }, 60_000);

  test('a single clip\'s grant does not cover a film', async (ctx) => {
    if (!videoFits) ctx.skip();
    await workspace.writeToolPolicy(LANE, { intents: { allowed: ['image.generate', 'video.generate'] } });
    const asked = await settle('film-3', film(), 'deny');
    expect(asked.card).toMatchObject({ tool: 'intents/video.explainer' });
    expect(asked.began).toBeNull();
    expect(asked.receipt).toMatchObject({ tool: 'intents/video.explainer', status: 'denied' });
  }, 60_000);
});
