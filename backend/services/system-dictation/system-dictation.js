// system-dictation — dictation in every app, the ears way (Linux): hold a key that types nothing
// (Right Ctrl by default), speak, let go, and the words are typed into whatever window has focus.
// The words go through the speech engine the desk's own dictation uses (managed-stt.js, loaded and
// kept); the microphone is open only while the key is held; nothing leaves the computer.
//
// Off until the install owner turns it on (Settings). It needs read access to the chosen keyboard
// event device (never the whole input group), a recorder (PipeWire, PulseAudio or ALSA), and a typist
// (ydotool with its daemon on Wayland, xdotool on X11); readiness names whatever is missing and
// the least-privilege step that adds it. impure (fs, child processes, the speech engine).
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { getSettingsDir } from '../data-root.js';
import { createLogger } from '../logger.js';
import { sttReadiness, transcribeWav, usesManagedStt } from '../managed-stt.js';
import { transcribeRecording } from '../voice/whisper-transcribe.js';
import { healthCheck as engineHealthCheck, isDownloaded as isEngineDownloaded } from '../voice/engine-manager.js';
import { HOLD_KEYS, parseKeyboards, parseKeyEvents } from './input-events.js';
import { HOLD_MS, IDLE, holdStep } from './hold-machine.js';
import { MIN_SPEECH_BYTES, RECORDERS, pcmToWav } from './audio.js';
import { typeableText } from './typed-text.js';
import { withoutSpeechArtifacts } from '../../../core/text/speech-artifacts.js';
import { autoRepair, normalizeSpacing } from '../../../core/text/repair.js';
import { probeEnvironment } from '../agent-terminal-environment.js';

const log = createLogger('SystemDictation');
const DEFAULTS = Object.freeze({ on: false, key: 'rightctrl' });
const settingsPath = () => path.join(getSettingsDir(), 'system-dictation.json');

/** impure — detect whether the external host `/voice` hold-to-talk daemon (`dictate.py`) is alive so Neuma never collides on `/dev/input` hotkeys. */
export const isExternalVoiceDictateRunning = (env = process.env) => {
  const stateHome = env.XDG_STATE_HOME || path.join(os.homedir(), '.local', 'state');
  const pidFile = path.join(stateHome, 'voice-dictate', 'dictate.pid');
  try {
    const pid = Number.parseInt(fs.readFileSync(pidFile, 'utf8').trim(), 10);
    if (!Number.isInteger(pid) || pid <= 1) return false;
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

const sttEngineReady = async () => {
  if (usesManagedStt()) return sttReadiness();
  try {
    const health = await engineHealthCheck('whisper');
    if (health?.ok) return { ready: true };
  } catch { /* fall through */ }
  return { ready: isEngineDownloaded('whisper') };
};

const transcribeBuffer = async (wavBuf) => {
  if (usesManagedStt()) return transcribeWav(wavBuf);
  const out = await transcribeRecording(wavBuf, 'audio/wav');
  return { text: out?.text ?? '' };
};

/** The install owner's choice: on or off, and the key. A missing or unreadable file is off. impure */
export const readSystemDictation = () => {
  try {
    const saved = JSON.parse(fs.readFileSync(settingsPath(), 'utf8'));
    return Object.freeze({ on: saved.on === true, key: HOLD_KEYS[saved.key] ? saved.key : DEFAULTS.key });
  } catch {
    return DEFAULTS;
  }
};

const writeSettings = async (settings) => {
  await fsp.mkdir(path.dirname(settingsPath()), { recursive: true });
  const tmp = `${settingsPath()}.${process.pid}.tmp`;
  await fsp.writeFile(tmp, JSON.stringify(settings, null, 2));
  await fsp.rename(tmp, settingsPath());
};

/** A program on PATH, or null. impure (fs) */
const which = (bin) => (process.env.PATH || '').split(path.delimiter).filter(Boolean)
  .map((dir) => path.join(dir, bin)).find((p) => { try { fs.accessSync(p, fs.constants.X_OK); return true; } catch { return false; } }) ?? null;

const ydotoolSocket = () => process.env.YDOTOOL_SOCKET || `/run/user/${process.getuid?.() ?? 0}/.ydotool_socket`;

/** The typist for this session, or why there is none. impure (fs, env) */
const chooseTypist = () => {
  const wayland = process.env.XDG_SESSION_TYPE === 'wayland' || Boolean(process.env.WAYLAND_DISPLAY);
  if (wayland) {
    if (!which('ydotool')) return { ok: false, why: 'typing into other apps on Wayland needs ydotool', fix: 'install ydotool (Fedora: sudo dnf install ydotool; Ubuntu: sudo apt install ydotool), then start its daemon: ydotoold' };
    if (!fs.existsSync(ydotoolSocket())) return { ok: false, why: `ydotool's daemon is not running (no socket at ${ydotoolSocket()})`, fix: 'start it: ydotoold (or set YDOTOOL_SOCKET to its socket)' };
    return { ok: true, tool: 'ydotool', cmd: 'ydotool', args: ['type', '-d', '0', '-H', '8', '--file', '-'] };
  }
  if (!which('xdotool')) return { ok: false, why: 'typing into other apps on X11 needs xdotool', fix: 'install xdotool (Fedora: sudo dnf install xdotool; Ubuntu: sudo apt install xdotool)' };
  return { ok: true, tool: 'xdotool', cmd: 'xdotool', args: ['type', '--clearmodifiers', '--file', '-'] };
};

/** The keyboards this process may read. impure (fs) */
const readableKeyboards = () => {
  let text;
  try { text = fs.readFileSync('/proc/bus/input/devices', 'utf8'); } catch { return []; }
  return parseKeyboards(text).filter((k) => { try { fs.accessSync(`/dev/input/${k.event}`, fs.constants.R_OK); return true; } catch { return false; } });
};

/**
 * What dictation in every app needs here, and the one command for each missing piece. impure
 * @returns {Promise<object>} {supported, ready, missing: [{id, why, fix}], keyboards, recorder, typist}
 */
export const systemDictationReadiness = async () => {
  if (process.platform !== 'linux') {
    return Object.freeze({ supported: false, ready: false, missing: [], reason: 'Dictation in every app is on Linux first; Windows and macOS come next.' });
  }
  const missing = [];
  const keyboards = readableKeyboards();
  if (!keyboards.length) missing.push({ id: 'input', why: 'reading the keyboard needs access to its event device', fix: 'do not join the input group: ask your administrator for a udev rule for only this keyboard event device, or use your desktop portal, then sign out and back in' });
  const recorder = Object.keys(RECORDERS).find((bin) => which(bin)) ?? null;
  if (!recorder) missing.push({ id: 'recorder', why: 'there is no recorder (PipeWire, PulseAudio or ALSA tools)', fix: 'install pipewire-utils (Fedora) or pipewire-bin (Ubuntu)' });
  const typist = chooseTypist();
  if (!typist.ok) missing.push({ id: 'typist', why: typist.why, fix: typist.fix });
  const engine = await sttEngineReady();
  if (!engine.ready) missing.push({ id: 'engine', why: 'the dictation engine is not set up', fix: 'hold to talk once in a chat with your neuma, and download it there' });
  const externalDaemonActive = isExternalVoiceDictateRunning();
  return Object.freeze({ supported: true, ready: missing.length === 0, missing, keyboards: keyboards.length, recorder, typist: typist.ok ? typist.tool : null, externalDaemonActive });
};

// ── the running listener ─────────────────────────────────────────────────────
let running = null; // { streams (the keyboards' readers), state, timer, rec, typing }

/**
 * The words, typed into the window in focus as words only (typed-text.js): no line break, which a
 * terminal reads as Enter, and no control character. impure
 * @param {string} text
 * @returns {Promise<void>} settled once the typist has finished, or could not type
 */
export const typeText = (text) => new Promise((resolve) => {
  const words = typeableText(text);
  if (!words) { resolve(); return; }
  const typist = chooseTypist();
  if (!typist.ok) { log.warn('cannot type', { why: typist.why }); resolve(); return; }
  const child = spawn(typist.cmd, typist.args, { env: { ...probeEnvironment(), YDOTOOL_SOCKET: ydotoolSocket() }, stdio: ['pipe', 'ignore', 'pipe'] });
  let err = '';
  child.stderr.on('data', (c) => { err += c; });
  child.on('error', (e) => { log.warn('typing failed', { error: e.message }); resolve(); });
  child.on('close', (code) => { if (code) log.warn('typing failed', { code, error: err.trim().slice(0, 200) }); resolve(); });
  // ears' trailing space, so one hold's words never run into the next's
  child.stdin.end(`${words} `);
});

const beginRecording = (run) => {
  const recorder = Object.keys(RECORDERS).find((bin) => which(bin));
  if (!recorder) return;
  const child = spawn(recorder, RECORDERS[recorder], { env: probeEnvironment(), stdio: ['ignore', 'pipe', 'ignore'] });
  const chunks = [];
  child.stdout.on('data', (c) => chunks.push(c));
  child.on('error', (e) => log.warn('the recorder did not start', { recorder, error: e.message }));
  run.rec = { child, chunks, closed: new Promise((r) => child.once('close', r)) };
};

const finishRecording = async (run) => {
  const rec = run.rec;
  run.rec = null;
  if (!rec) return;
  // SIGINT lets pw-record/parecord flush WAV headers cleanly; bound wait with SIGKILL fallback.
  rec.child.kill('SIGINT');
  const killTimer = setTimeout(() => { try { rec.child.kill('SIGKILL'); } catch { /* exited */ } }, 3000);
  killTimer.unref?.();
  await rec.closed;
  clearTimeout(killTimer);
  const pcm = Buffer.concat(rec.chunks);
  if (pcm.length < MIN_SPEECH_BYTES) return;
  try {
    // Strip silence hallucinations, repair mis-heard domain words, and clean spacing before typing.
    const text = normalizeSpacing(autoRepair(withoutSpeechArtifacts((await transcribeBuffer(pcmToWav(pcm))).text)));
    // one hold's words after the last's, never interleaved
    if (text) run.typing = run.typing.then(() => typeText(text));
  } catch (err) {
    log.warn('a hold could not be read', { error: err.message });
  }
};

/** Start listening for the chosen key on every readable keyboard, if it is on and ready. impure */
export const startSystemDictation = async () => {
  if (running) return true;
  const settings = readSystemDictation();
  if (!settings.on) return false;
  if (isExternalVoiceDictateRunning()) {
    log.info('external voice-dictate daemon is active — skipping duplicate Neuma keyboard listener (shared whisper sidecar remains active)');
    return false;
  }
  const ready = await systemDictationReadiness();
  if (!ready.ready) {
    log.warn('dictation in every app is on but not ready', { missing: ready.missing.map((m) => m.id) });
    return false;
  }
  const code = HOLD_KEYS[settings.key].code;
  const run = { streams: [], state: IDLE, timer: null, rec: null, typing: Promise.resolve() };
  const feed = (type) => {
    const { state, action } = holdStep(run.state, { type, at: Date.now() });
    run.state = state;
    if (action === 'arm') { clearTimeout(run.timer); run.timer = setTimeout(() => feed('timer'), HOLD_MS); }
    if (action === 'start') beginRecording(run);
    if (action === 'stop') finishRecording(run);
  };
  // ONE `cat` PER KEYBOARD. A read on an input device waits for a key; read through fs it would
  // hold one of Node's four file threads per keyboard, and with four keyboards every file read and
  // write in the backend would wait for a key press (seen in this feature's own test). A child's
  // pipe is read on the event loop like any socket; Node refuses a device fd for that itself.
  for (const keyboard of readableKeyboards()) {
    const reader = spawn('cat', [`/dev/input/${keyboard.event}`], { env: probeEnvironment(), stdio: ['ignore', 'pipe', 'ignore'] });
    const stream = reader.stdout;
    let carry;
    stream.on('data', (chunk) => {
      const read = parseKeyEvents(chunk, carry);
      carry = read.carry;
      for (const key of read.keys) {
        if (key.code !== code) continue;
        if (key.value === 1) feed('down');
        else if (key.value === 0) feed('up');
      }
    });
    reader.on('error', (e) => log.warn('a keyboard could not be read', { keyboard: keyboard.name, error: e.message }));
    run.streams.push(reader);
  }
  running = run;
  log.info('dictation in every app is listening', { key: HOLD_KEYS[settings.key].label, keyboards: run.streams.length });
  return true;
};

/** Stop listening; a recording in progress is dropped. impure */
export const stopSystemDictation = () => {
  if (!running) return;
  clearTimeout(running.timer);
  running.streams.forEach((reader) => reader.kill('SIGTERM'));
  running.rec?.child.kill('SIGTERM');
  running = null;
};

/** Is it listening now? impure (module state) */
export const systemDictationListening = () => Boolean(running);

/** The install owner turns it on or off, or picks the key; listening follows at once. impure */
export const saveSystemDictation = async ({ on, key }) => {
  const next = { on: on === true, key: HOLD_KEYS[key] ? key : readSystemDictation().key };
  await writeSettings(next);
  stopSystemDictation();
  if (next.on) await startSystemDictation();
  return Object.freeze({ ...next, listening: systemDictationListening() });
};

// the keyboards' readers and a recording never outlive the backend
process.once('exit', stopSystemDictation);
