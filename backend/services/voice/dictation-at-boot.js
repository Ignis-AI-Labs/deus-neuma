// dictation-at-boot.js — impure: in a source checkout, the live dictation lane loads with the desk.
//
// ALWAYS LOADED (Design note, 2026-11-28: […]). A checkout's dictation is the Python speech
// sidecar (voice-engines/whisper/server.py, Nemotron on the processor). It used to start at the first held
// key and stop after 30 idle minutes, so a hold could wait on a cold load. It now starts when the backend
// does and is never reaped (engines.json serve.idleTtlMs 0); a desk launched later adopts the one running.
// An installed app's dictation is managed-stt.js (startSttAtBoot), not this.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ensureReady } from './engine-manager.js';
import { engineFiles } from './engine-registry.js';
import { createLogger } from '../logger.js';

const log = createLogger('dictation-at-boot');
const ENGINES_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../voice-engines');

/**
 * pure — whether this backend should load the checkout's dictation lane at boot. Only the desk (the backend
 * inside Electron, where a person holds the key): a bare `node backend/server.js` — a probe booting it in a
 * sandbox, a harness — must not load a 3 GB model it will never hear through.
 * @param {{managed: boolean, desk: boolean, env: Record<string, string|undefined>, liveFilesPresent: boolean}} facts
 * @returns {boolean}
 */
export const loadsDictationAtBoot = ({ managed, desk, env, liveFilesPresent }) => !managed
  && desk
  && liveFilesPresent
  && env.NODE_ENV !== 'test'
  && !env.VITEST;

// impure — every pinned file of the live model is on disk (a checkout that never downloaded it starts nothing)
const liveFilesOnDisk = () => {
  const live = engineFiles('whisper').filter((f) => f.use === 'live');
  return live.length > 0 && live.every((f) => fs.existsSync(path.join(ENGINES_DIR, f.dest)));
};

/**
 * impure — start (or adopt) the dictation lane now; never throws, never blocks the boot.
 * @param {{managed: boolean}} opts - whether an installed app's managed speech server owns dictation
 * @returns {Promise<unknown>|null}
 */
export const startDictationAtBoot = ({ managed }) => {
  const desk = Boolean(process.versions.electron);
  if (!loadsDictationAtBoot({ managed, desk, env: process.env, liveFilesPresent: liveFilesOnDisk() })) return null;
  return ensureReady('whisper').catch((err) => {
    log.warn('the dictation lane did not load at boot; the first held key starts it', { error: err.message });
    return null;
  });
};
