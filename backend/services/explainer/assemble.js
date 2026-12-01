/**
 * THE CUT — the scenes' clips, the narration and the words on screen become one
 * 1080x1920 file a short-video platform takes as it is (H.264 + AAC, 24 fps,
 * the index at the front so it plays while it uploads).
 *
 * One ffmpeg run. Each clip is scaled to the frame and held for exactly its
 * scene's length; a scene whose line outlasts the longest clip the model renders
 * slows that clip a little, and is never cut short. The sound is the narration,
 * each line starting on its scene; with no voice, the clips' own sound when they
 * all have one, else silence. The whole is levelled to about -16 LUFS.
 *
 * The argument builder is pure; only the two runners touch the machine.
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { assScript, FRAME } from './captions.js';
import { LINE_LEAD_S } from './storyboard.js';
import { probeEnvironment } from '../agent-terminal-environment.js';

const execFileP = promisify(execFile);
const FFMPEG = process.env.FFMPEG_PATH || 'ffmpeg';
const FFPROBE = process.env.FFPROBE_PATH || 'ffprobe';
const FPS = 24;
const CAPTIONS_FILE = 'captions.ass';
export const FILM_FILE = 'film.mp4';

// The H.264 encoders this cut knows, best first. A machine's ffmpeg carries at
// least one of them: x264 where the build may ship it, the card's own encoder,
// or the portable OpenH264 (the only one Fedora's stock build has).
const ENCODERS = Object.freeze([
  Object.freeze({ name: 'libx264', args: Object.freeze(['-c:v', 'libx264', '-preset', 'medium', '-crf', '18']) }),
  Object.freeze({ name: 'h264_nvenc', args: Object.freeze(['-c:v', 'h264_nvenc', '-preset', 'p6', '-rc', 'vbr', '-cq', '19', '-b:v', '0', '-maxrate', '10M', '-bufsize', '20M']) }),
  Object.freeze({ name: 'libopenh264', args: Object.freeze(['-c:v', 'libopenh264', '-b:v', '9M', '-maxrate', '12M']) }),
]);

/**
 * The encoders this ffmpeg has, best first, read from its `-encoders` listing. Pure.
 * @param {string} listing
 * @returns {Array<{name: string, args: ReadonlyArray<string>}>}
 */
export const encodersIn = (listing) => ENCODERS.filter((e) => new RegExp(`\\s${e.name}\\s`).test(String(listing)));

// The raw sample formats a voice sidecar streams, as ffmpeg names them.
const RAW_FORMATS = Object.freeze({ pcm_f32le: 'f32le', pcm_s16le: 's16le' });

const n3 = (x) => (Math.round(x * 1000) / 1000).toString();

// pure — one scene's picture: slowed if its line outlasts the clip, scaled to the frame, held for the scene.
const pictureChain = (scene, i) => {
  const slow = scene.seconds / scene.clipSeconds;
  return `[${i}:v]${slow > 1.001 ? `setpts=${n3(slow)}*PTS,` : ''}fps=${FPS},scale=${FRAME.width}:${FRAME.height}:force_original_aspect_ratio=increase:flags=lanczos,crop=${FRAME.width}:${FRAME.height},setsar=1,tpad=stop_mode=clone:stop_duration=2,trim=duration=${n3(scene.seconds)},setpts=PTS-STARTPTS[v${i}]`;
};

// pure — the sound's inputs and filter chains, ending in [aout]
const soundPlan = (scenes, sound, total) => {
  const level = 'loudnorm=I=-16:TP=-1.5:LRA=11,aresample=48000';
  if (sound === 'voice') {
    const spoken = scenes.filter((s) => s.narration);
    const inputs = spoken.flatMap((s) => ['-f', RAW_FORMATS[s.narration.format], '-ar', String(s.narration.sampleRate), '-ac', '1', '-i', s.narration.file]);
    const chains = spoken.map((s, j) => `[${scenes.length + j}:a]aresample=48000,adelay=${Math.round((s.start + LINE_LEAD_S) * 1000)}:all=1[a${j}]`);
    const mixed = spoken.length === 1 ? '[a0]anull' : `${spoken.map((_, j) => `[a${j}]`).join('')}amix=inputs=${spoken.length}:normalize=0:dropout_transition=0`;
    return { inputs, chains: [...chains, `${mixed},apad=whole_dur=${n3(total)},atrim=duration=${n3(total)},${level}[aout]`] };
  }
  if (sound === 'clips') {
    const chains = scenes.map((s, i) => {
      const slow = s.seconds / s.clipSeconds;
      return `[${i}:a]${slow > 1.001 ? `atempo=${n3(1 / slow)},` : ''}aresample=48000,apad=whole_dur=${n3(s.seconds)},atrim=duration=${n3(s.seconds)},asetpts=PTS-STARTPTS[a${i}]`;
    });
    return { inputs: [], chains: [...chains, `${scenes.map((_, i) => `[a${i}]`).join('')}concat=n=${scenes.length}:v=0:a=1,${level}[aout]`] };
  }
  return { inputs: [], chains: [`anullsrc=r=48000:cl=stereo,atrim=duration=${n3(total)}[aout]`] };
};

/**
 * The ffmpeg arguments for one film. Pure. Paths are used as given; the
 * captions file is named relative to the working directory the run starts in,
 * so no path ever needs escaping inside the filter.
 * @param {object} p
 * @param {Array<{clip: string, clipSeconds: number, seconds: number, start: number,
 *   narration: {file: string, format: string, sampleRate: number}|null}>} p.scenes
 * @param {'voice'|'clips'|'silent'} p.sound
 * @param {ReadonlyArray<string>} p.encoderArgs
 * @param {string} p.title
 * @param {string} p.out
 * @returns {string[]}
 */
export const filmArgs = ({ scenes, sound, encoderArgs, title, out }) => {
  const total = scenes.reduce((sum, s) => sum + s.seconds, 0);
  const audio = soundPlan(scenes, sound, total);
  const picture = [
    ...scenes.map(pictureChain),
    `${scenes.map((_, i) => `[v${i}]`).join('')}concat=n=${scenes.length}:v=1:a=0,ass=${CAPTIONS_FILE}[vout]`,
  ];
  return [
    '-hide_banner', '-v', 'error', '-y',
    ...scenes.flatMap((s) => ['-i', s.clip]),
    ...audio.inputs,
    '-filter_complex', [...picture, ...audio.chains].join(';'),
    '-map', '[vout]', '-map', '[aout]',
    ...encoderArgs, '-pix_fmt', 'yuv420p', '-r', String(FPS), '-g', String(FPS * 2),
    '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2',
    '-movflags', '+faststart', '-metadata', `title=${title}`,
    '-t', n3(total), out,
  ];
};

// impure — does this clip carry a sound stream?
const hasSound = async (file) => {
  const { stdout } = await execFileP(FFPROBE, ['-v', 'error', '-select_streams', 'a', '-show_entries', 'stream=index', '-of', 'csv=p=0', file], { env: probeEnvironment() });
  return stdout.trim().length > 0;
};

// pure — which sound the film carries, from what there is
const soundOf = (scenes, clipsHaveSound) => {
  if (scenes.some((s) => s.narration)) return 'voice';
  return clipsHaveSound ? 'clips' : 'silent';
};

/**
 * Cut the film. Impure (writes the captions and the film into `workDir`, runs ffmpeg).
 * @param {object} p
 * @param {string} p.workDir an existing directory this film owns
 * @param {string} p.title
 * @param {Array<object>} p.scenes a planned film's scenes (storyboard.js planFilm), each with
 *   `clip` (its rendered clip's path) and `narration` ({file, format, sampleRate} or null)
 * @param {AbortSignal} [p.signal]
 * @returns {Promise<{file: string, seconds: number, sound: 'voice'|'clips'|'silent', encoder: string}>}
 */
export const assembleFilm = async ({ workDir, title, scenes, signal }) => {
  const env = probeEnvironment();
  const { stdout: listing } = await execFileP(FFMPEG, ['-hide_banner', '-encoders'], { env, maxBuffer: 4 * 1024 * 1024 });
  const encoders = encodersIn(listing);
  if (!encoders.length) throw new Error('this machine\'s ffmpeg has no H.264 encoder (libx264, h264_nvenc or libopenh264), so the film cannot be cut');
  const clipsHaveSound = (await Promise.all(scenes.map((s) => hasSound(s.clip)))).every(Boolean);
  const sound = soundOf(scenes, clipsHaveSound);
  writeFileSync(path.join(workDir, CAPTIONS_FILE), assScript(scenes));
  const out = path.join(workDir, FILM_FILE);
  // An encoder that is listed can still refuse to open (the card's encoder with no card free): the next one is tried.
  let lastError = null;
  for (const encoder of encoders) {
    try {
      await execFileP(FFMPEG, filmArgs({ scenes, sound, encoderArgs: encoder.args, title, out }), { cwd: workDir, env, signal, timeout: 15 * 60_000, maxBuffer: 16 * 1024 * 1024 });
      return { file: out, seconds: scenes.reduce((sum, s) => sum + s.seconds, 0), sound, encoder: encoder.name };
    } catch (err) {
      if (signal?.aborted) throw err;
      lastError = err;
    }
  }
  throw new Error(`the film could not be cut: ${String(lastError?.stderr || lastError?.message || 'unknown ffmpeg error').trim().slice(-400)}`);
};
