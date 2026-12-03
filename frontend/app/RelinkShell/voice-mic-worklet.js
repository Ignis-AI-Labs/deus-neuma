// voice-mic-worklet.js — the AudioWorklet asset handle + re-export barrel for
// the pure PCM pipeline (voice-mic-pcm.js, SPEECH SYSTEM Phase A / F-01).
//
// The processor ships as a real same-origin ASSET (`?url`) so `script-src 'self'`
// CSP stays intact without widening to `blob:` or `data:`.
import workletAssetUrl from './voice-mic-worklet-processor.js?url';

export {
  PCM_FRAME_SAMPLES, PCM_SAMPLE_RATE, WORKLET_NAME,
  downsampleTo16k, createResamplerTo16k, floatToS16le, createPcmFramer, bytesToBase64,
} from './voice-mic-pcm.js';

/**
 * The worklet module's URL — a REAL same-origin asset emitted by the bundler.
 * Browser-only by construction.
 * @returns {string}
 */
export const createWorkletUrl = () => workletAssetUrl;
