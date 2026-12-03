/**
 * THE CUT, for real (RULE 0 — no mocks): the real ffmpeg on this machine cuts
 * real clip files and a real raw-sample narration into one film, and the film
 * is then read back with ffprobe and by its own pixels.
 *
 * The clips are stand-ins for the clip model's output in SHAPE only (720x1280,
 * 24 fps, H.264, with or without a sound stream), made here by ffmpeg itself: a
 * flat dark picture, so the words burned into it can be found by their light.
 * Nothing touches the image engine or the GPU's models.
 */
/* global Buffer */
import { describe, test, expect, beforeAll, afterAll } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readStoryboard, planFilm } from '../../backend/services/explainer/storyboard.js';
import { assembleFilm } from '../../backend/services/explainer/assemble.js';

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0 && spawnSync('ffprobe', ['-version']).status === 0;
const ff = (args) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...args]);

const BOARD = readStoryboard({
  title: 'What is a blockchain?',
  scenes: [
    { say: 'What if nobody could ever change the record?', show: 'a heavy steel ledger glowing on a table in a dark vault', headline: 'Who keeps it?' },
    { say: 'A blockchain is a list of pages, each locked to the last.', show: 'a chain of glowing glass blocks linking across a night sky' },
    { say: 'Change one page and every lock after it breaks.', show: 'one cracked block flashing red in a long chain', headline: '21,000,000' },
  ],
}).value;
const SPOKEN = [2.2, 3.4, 2.8];

let dir;
const clip = (name, seconds, withSound) => {
  const file = path.join(dir, name);
  ff(['-f', 'lavfi', '-i', `color=c=0x101828:size=720x1280:rate=24:duration=${seconds + 0.05}`,
    ...(withSound ? ['-f', 'lavfi', '-i', `sine=frequency=220:duration=${seconds + 0.05}`] : []),
    '-c:v', 'libopenh264', '-b:v', '1M', ...(withSound ? ['-c:a', 'aac', '-shortest'] : []), file]);
  return file;
};
const line = (i) => {
  const file = path.join(dir, `line-${i}.pcm`);
  ff(['-f', 'lavfi', '-i', `sine=frequency=${440 + 110 * i}:sample_rate=24000:duration=${SPOKEN[i]}`, '-f', 'f32le', '-ac', '1', file]);
  return { file, format: 'pcm_f32le', sampleRate: 24000, seconds: SPOKEN[i] };
};
const probe = (file) => JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries',
  'stream=codec_type,codec_name,width,height,r_frame_rate,sample_rate,channels:format=duration:format_tags=title', '-of', 'json', file]).toString());
// The brightest pixel in a region of one frame: the dark stand-in picture stays dark, type lights it.
const brightest = (file, at, crop) => execFileSync('ffmpeg', ['-v', 'error', '-ss', String(at), '-i', file, '-frames:v', '1',
  '-vf', `crop=${crop},format=gray`, '-f', 'rawvideo', '-'], { maxBuffer: 16 * 1024 * 1024 }).reduce((max, v) => Math.max(max, v), 0);
// The loudest sample in a stretch of the film's sound, 0 to 1.
const loudest = (file, from, seconds) => {
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-ss', String(from), '-t', String(seconds), '-i', file, '-vn', '-ac', '1', '-f', 's16le', '-'], { maxBuffer: 16 * 1024 * 1024 });
  let peak = 0;
  for (let i = 0; i + 1 < raw.length; i += 2) peak = Math.max(peak, Math.abs(Buffer.from(raw.buffer, raw.byteOffset + i, 2).readInt16LE(0)));
  return peak / 32768;
};
const work = (name) => { const d = path.join(dir, name); mkdirSync(d); return d; };

beforeAll(() => { dir = mkdtempSync(path.join(os.tmpdir(), 'explainer-cut-')); });
afterAll(() => { rmSync(dir, { recursive: true, force: true }); });

describe.skipIf(!hasFfmpeg)('the cut makes one file a short-video platform takes as it is', () => {
  test('narrated: a 1080x1920 H.264 + AAC film as long as its lines, the words burned in where they are said', async () => {
    const plan = planFilm(BOARD, SPOKEN);
    const scenes = plan.scenes.map((s) => ({ ...s, clip: clip(`v${s.index}.mp4`, s.clipSeconds, true), narration: line(s.index) }));
    const film = await assembleFilm({ workDir: work('voiced'), title: BOARD.title, scenes });

    expect(film).toMatchObject({ sound: 'voice', seconds: plan.seconds });
    expect(existsSync(film.file)).toBe(true);
    const read = probe(film.file);
    const video = read.streams.find((s) => s.codec_type === 'video');
    const audio = read.streams.find((s) => s.codec_type === 'audio');
    expect(video).toMatchObject({ codec_name: 'h264', width: 1080, height: 1920, r_frame_rate: '24/1' });
    expect(audio).toMatchObject({ codec_name: 'aac', sample_rate: '48000', channels: 2 });
    expect(Math.abs(Number(read.format.duration) - plan.seconds)).toBeLessThan(0.15);
    expect(read.format.tags.title).toBe(BOARD.title);

    // The words are IN the picture: the caption band and the headline band are lit while
    // their words stand, and dark before the first word (the picture itself is near black).
    const caption = '860:160:80:1170';
    const headline = '860:260:80:240';
    expect(brightest(film.file, 0.02, caption)).toBeLessThan(90);
    expect(brightest(film.file, 1.0, caption)).toBeGreaterThan(220);
    expect(brightest(film.file, 1.0, headline)).toBeGreaterThan(150);
    // Scene 2 has no headline; scene 3 has its own.
    expect(brightest(film.file, plan.scenes[1].start + 1.5, headline)).toBeLessThan(90);
    expect(brightest(film.file, plan.scenes[2].start + 1.5, headline)).toBeGreaterThan(150);
    // Nothing is set under the platform's buttons on the right edge.
    expect(brightest(film.file, 1.0, '120:1920:960:0')).toBeLessThan(90);

    // The voice is heard on its scene and the film is quiet in the gap after a line.
    expect(loudest(film.file, plan.scenes[1].start + 0.5, 1)).toBeGreaterThan(0.05);
    expect(loudest(film.file, plan.scenes[0].start + 0.15 + SPOKEN[0] + 0.15, 0.2)).toBeLessThan(0.02);
  }, 120_000);

  test('no voice: the clips\' own sound carries it when every clip has one, else the film is silent but whole', async () => {
    const plan = planFilm(BOARD);
    const withSound = plan.scenes.map((s) => ({ ...s, clip: clip(`s${s.index}.mp4`, s.clipSeconds, true), narration: null }));
    const kept = await assembleFilm({ workDir: work('clips'), title: BOARD.title, scenes: withSound });
    expect(kept.sound).toBe('clips');
    expect(loudest(kept.file, 1, 1)).toBeGreaterThan(0.05);

    const oneMute = withSound.map((s, i) => (i === 1 ? { ...s, clip: clip('mute.mp4', s.clipSeconds, false) } : s));
    const silent = await assembleFilm({ workDir: work('silent'), title: BOARD.title, scenes: oneMute });
    expect(silent.sound).toBe('silent');
    const read = probe(silent.file);
    expect(read.streams.map((s) => s.codec_type).sort()).toEqual(['audio', 'video']);
    expect(Math.abs(Number(read.format.duration) - plan.seconds)).toBeLessThan(0.15);
    expect(loudest(silent.file, 1, 1)).toBeLessThan(0.001);
  }, 120_000);

  test('a line that outlasts its clip is never cut: the scene runs its full length', async () => {
    const [first] = planFilm(BOARD, SPOKEN).scenes;
    const scenes = [{ ...first, start: 0, clipSeconds: 3, seconds: 3.9, clip: clip('short.mp4', 3, true), narration: { ...line(0), seconds: 3.3 } }];
    const film = await assembleFilm({ workDir: work('stretched'), title: BOARD.title, scenes });
    expect(Math.abs(Number(probe(film.file).format.duration) - 3.9)).toBeLessThan(0.15);
  }, 120_000);
});
