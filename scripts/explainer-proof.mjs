#!/usr/bin/env node
/**
 * EXPLAINER PROOF — make one whole explainer film on the REAL engine: every
 * scene's still (FLUX 3), every scene's clip (LTX-2.5), then the cut, through
 * the same modules the video/explainer act runs (backend/services/explainer/).
 * It prints what each stage took, so the pipeline's cost per scene is measured.
 *
 *   node scripts/explainer-proof.mjs <label> [storyboard.json] [--lane <neumaId>] [--writer <file>|off] [--stills <dir>]
 *
 *   --writer  the text-encoder file the clip model's prompt writer runs on (default: the registry's), or `off`
 *   --stills  a folder of stills from an earlier run (oldest first = scene order): only the clips are made again,
 *             so two clip settings can be compared on the same pictures
 *
 * THIS LOADS MODELS ON THE GPU beside whatever is already there (a second
 * engine on the card): run it only on the operator's yes, never as routine
 * verification (AGENTS.md, the GPU rules).
 *
 * SAFETY: the engine boots on an ephemeral loopback port with its own scratch
 * data dir (never the desk's) and is stopped when the run ends. With no --lane
 * the film is not narrated (captions and the clips' own sound); --lane speaks
 * the lines in that being's sealed voice through the house's voice engine.
 * The film, its stills and its clips are kept under data/temp/explainer-proof/<label>/.
 */
/* global process, console */
import fs from 'fs';
import net from 'net';
import path from 'path';
import { fileURLToPath } from 'url';
import 'dotenv/config';
import { resolveComfyConfig, comfyInstallState, ensureComfyReady, stopComfy } from '../backend/services/image-forge/comfyui-supervisor.js';
import { readStoryboard, planFilm } from '../backend/services/explainer/storyboard.js';
import { preflightFilm, renderFilmScenes } from '../backend/services/explainer/render-scenes.js';
import { narratorOf, narrateLine } from '../backend/services/explainer/narrate.js';
import { assembleFilm } from '../backend/services/explainer/assemble.js';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const SAMPLE = Object.freeze({
  title: 'What is a blockchain?',
  scenes: [
    { say: 'What if a record could never be changed, not even by a bank?', show: 'a heavy steel ledger book lying on a stone table inside a dark bank vault, its page edges glowing', moves: 'the cover lifts open by itself and light spills out across the table while dust drifts through the beam', headline: 'Who keeps the record?' },
    { say: 'A blockchain is a list of pages. Each page is called a block.', show: 'a long row of glowing glass cubes floating above a wet city street at night', moves: 'the cubes light up one after another from the far end toward the viewer, each one bobbing as it lights', headline: 'Block = a page' },
    { say: 'Every block carries a fingerprint of the block before it.', show: 'two glass cubes joined by a bright chain link, a fingerprint of light glowing inside each cube', moves: 'a pulse of light travels along the chain from the left cube to the right cube, and the right fingerprint brightens as it arrives', headline: 'Linked by a hash' },
    { say: 'Change one page, and every fingerprint after it breaks.', show: 'a chain of blue glowing glass cubes in the dark with one cube in the middle', moves: 'the middle cube cracks and turns red, then the cubes after it flicker and turn red one by one' },
    { say: 'Thousands of computers hold the same copy, so nobody can cheat alone.', show: 'hundreds of small glowing computers spread across a dark globe, thin lines of light joining them', moves: 'the globe turns slowly while pulses of light run along the lines from computer to computer', headline: 'No single owner' },
  ],
});

// impure — a free loopback port, released before the engine binds it
const freePort = () => new Promise((resolve) => {
  const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
});

const secondsSince = (t) => Math.round((Date.now() - t) / 100) / 10;

// impure — each line in the lane's sealed voice, or null when it has none
const narrate = async (laneId, board, dir) => {
  const voice = laneId ? await narratorOf(laneId) : null;
  if (!voice) return null;
  const lines = [];
  for (const [i, scene] of board.scenes.entries()) lines.push(await narrateLine({ voice, text: scene.say, file: path.join(dir, `line-${i}.pcm`) }));
  return lines;
};

const main = async () => {
  const args = process.argv.slice(2);
  const flags = {};
  const plain = [];
  for (let i = 0; i < args.length; i += 1) {
    if (args[i].startsWith('--')) { flags[args[i].slice(2)] = args[i + 1]; i += 1; } else plain.push(args[i]);
  }
  const laneId = flags.lane ?? null;
  const [label, boardFile] = plain;
  if (!label || !/^[a-z0-9-]+$/.test(label)) { console.error('usage: explainer-proof.mjs <label> [storyboard.json] [--lane <neumaId>] [--writer <file>|off] [--stills <dir>]   (label: a-z, 0-9, -)'); process.exitCode = 2; return; }
  const board = readStoryboard(boardFile ? JSON.parse(fs.readFileSync(boardFile, 'utf8')) : SAMPLE);
  if (!board.ok) { console.error(`storyboard: ${board.reason}`); process.exitCode = 1; return; }

  const out = path.join(REPO, 'data', 'temp', 'explainer-proof', label);
  fs.mkdirSync(out, { recursive: true });
  process.env.COMFYUI_LINEAGE_PATH = path.join(out, 'lineage.jsonl'); // the proof's pieces are not a being's art
  const cfg = resolveComfyConfig({
    ...process.env,
    COMFYUI_URL: `http://127.0.0.1:${await freePort()}`,
    COMFYUI_DATA_DIR: path.join(out, 'engine'),
    COMFYUI_EXTRA_MODEL_PATHS: process.env.COMFYUI_EXTRA_MODEL_PATHS || path.join(REPO, 'data', 'comfyui', 'extra_model_paths.yaml'),
  });
  const install = comfyInstallState(cfg);
  if (!install.installed) { console.error(`engine: ${install.reason}`); process.exitCode = 1; return; }

  const t0 = Date.now();
  const lines = await narrate(laneId, board.value, out);
  const voiceS = secondsSince(t0);
  const plan = planFilm(board.value, lines?.map((l) => l.seconds) ?? []);
  const first = await preflightFilm(plan, cfg);
  if (!first.ok) { console.error(`preflight: ${first.reason ?? `scene ${first.scene} refused (${first.refusalClass})`}`); process.exitCode = 1; return; }
  // --writer names another writer file for this run, or turns the writer off.
  const pre = { value: { ...first.value } };
  if (flags.writer === 'off') pre.value.written = false;
  else if (flags.writer) { pre.value.clip = { ...first.value.clip, model: { ...first.value.clip.model, enhancerName: flags.writer } }; pre.value.written = true; }
  const stills = flags.stills
    ? fs.readdirSync(flags.stills).filter((f) => f.endsWith('.png')).map((f) => path.join(flags.stills, f)).sort((a, b) => fs.statSync(a).mtimeMs - fs.statSync(b).mtimeMs)
    : null;
  if (stills && stills.length !== plan.scenes.length) { console.error(`--stills holds ${stills.length} stills for ${plan.scenes.length} scenes`); process.exitCode = 1; return; }
  console.log(`clips: writer ${pre.value.written ? `on (${pre.value.clip.model.enhancerName})` : 'off'}${stills ? ', on the stills given' : ''}`);
  console.log(`film: "${board.value.title}" — ${plan.scenes.length} scenes, ${plan.seconds} s, ${lines ? `narrated (${voiceS} s to voice)` : 'not narrated'}`);

  try {
    const tBoot = Date.now();
    await ensureComfyReady(cfg, { waitMs: 180_000 });
    console.log(`engine ready on :${cfg.port} in ${secondsSince(tBoot)} s`);
    const tRender = Date.now();
    let mark = Date.now();
    let current = '';
    const footage = await renderFilmScenes({
      cfg, plan, lanes: pre.value, laneId: 'explainer-proof', piecesDir: path.join(out, 'pieces'), stills, stillsOnly: flags.only === 'stills',
      onStep: ({ part, scene }) => {
        const step = `${part} ${scene}`;
        if (step === current) return;
        if (current) console.log(`  ${current}: ${secondsSince(mark)} s`);
        current = step; mark = Date.now();
      },
    });
    console.log(`  ${current}: ${secondsSince(mark)} s`);
    if (!footage.ok) { console.error(`footage: ${footage.reason}`); process.exitCode = 1; return; }
    if (flags.only === 'stills') { console.log(`stills only: ${footage.stills.join(' ')}`); return; }
    console.log(`footage: ${secondsSince(tRender)} s for ${stills ? 0 : plan.scenes.length} stills and ${plan.scenes.length} clips`);
    const tCut = Date.now();
    const film = await assembleFilm({
      workDir: out, title: board.value.title,
      scenes: plan.scenes.map((s) => ({ ...s, clip: footage.clips[s.index], narration: lines?.[s.index] ?? null })),
    });
    console.log(`cut: ${secondsSince(tCut)} s (${film.encoder}, sound: ${film.sound})`);
    console.log(`whole film: ${secondsSince(t0)} s → ${film.file} (${Math.round(fs.statSync(film.file).size / 1024 / 102.4) / 10} MB)`);
  } finally {
    await stopComfy().catch(() => {});
  }
};

main().catch((err) => { console.error(err); process.exitCode = 1; });
