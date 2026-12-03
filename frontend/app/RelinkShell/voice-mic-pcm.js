// voice-mic-pcm.js — pure page-side PCM pipeline for the live voice sitting:
// downsampling to 16 kHz (one-shot and stateful fractional-phase streaming),
// 100 ms framing without zero-fill, s16le packing, and base64 encoding.

/** Samples per emitted PCM frame: 100 ms at 16 kHz — the portal's cadence. */
export const PCM_FRAME_SAMPLES = 1600;

/** The wire rate the whisper sidecar's /stream lane expects. */
export const PCM_SAMPLE_RATE = 16000;

/**
 * The registered processor name. The processor lives in its own asset file
 * (voice-mic-worklet-processor.js) and repeats this literal, because a
 * worklet's global scope cannot import from the page — voice-mic-worklet.test.js
 * asserts the two still agree.
 */
export const WORKLET_NAME = 'neuma-pcm-pump';

/**
 * Downsample a Float32 chunk to 16 kHz with a box average over each output
 * window (adequate for the speech band, and honest — no invented content).
 * Passthrough (a copy) when the source is already 16 kHz. Pure.
 * @param {Float32Array} samples - captured samples at inputRate
 * @param {number} inputRate - the AudioContext's native rate
 * @returns {Float32Array} samples at 16 kHz
 */
export const downsampleTo16k = (samples, inputRate) => {
  if (!samples || samples.length === 0) return new Float32Array(0);
  if (inputRate === PCM_SAMPLE_RATE) return samples.slice();
  const ratio = inputRate / PCM_SAMPLE_RATE;
  const outLength = Math.floor(samples.length / ratio);
  const out = new Float32Array(outLength);
  for (let i = 0; i < outLength; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(samples.length, Math.max(start + 1, Math.floor((i + 1) * ratio)));
    let sum = 0;
    for (let j = start; j < end; j++) sum += samples[j];
    out[i] = sum / (end - start);
  }
  return out;
};

/**
 * Stateful streaming resampler to 16 kHz carrying fractional phase across
 * worklet chunks so non-integer ratios (44.1 kHz → 2.75625) never drop boundary
 * samples or drift over long utterances. Pure (side-effect-free state).
 * @param {number} inputRate
 * @returns {{ push: (samples: Float32Array) => Float32Array, reset: () => void }}
 */
export const createResamplerTo16k = (inputRate) => {
  const ratio = inputRate / PCM_SAMPLE_RATE;
  let carry = new Float32Array(0);
  let phase = 0;
  return {
    push(samples) {
      if (!samples || samples.length === 0) return new Float32Array(0);
      if (inputRate === PCM_SAMPLE_RATE) return samples.slice();
      const buf = new Float32Array(carry.length + samples.length);
      buf.set(carry);
      buf.set(samples, carry.length);
      const out = [];
      let pos = phase;
      while (pos + ratio <= buf.length) {
        const start = Math.floor(pos);
        const end = Math.min(buf.length, Math.max(start + 1, Math.floor(pos + ratio)));
        let sum = 0;
        for (let j = start; j < end; j++) sum += buf[j];
        out.push(sum / (end - start));
        pos += ratio;
      }
      const consumed = Math.floor(pos);
      carry = buf.slice(consumed);
      phase = pos - consumed;
      return new Float32Array(out);
    },
    reset() {
      carry = new Float32Array(0);
      phase = 0;
    },
  };
};

/**
 * Pack Float32 samples in [-1, 1] into little-endian 16-bit PCM bytes.
 * Out-of-range samples clamp — a hot mic distorts, it never wraps. Pure.
 * @param {Float32Array} samples
 * @returns {Uint8Array} 2 bytes per sample, s16le
 */
export const floatToS16le = (samples) => {
  const out = new Uint8Array(samples.length * 2);
  const view = new DataView(out.buffer);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return out;
};

/**
 * A frame accumulator: push 16 kHz samples, get back only COMPLETE
 * 100 ms frames; the remainder is held for the next push. Stateful but
 * side-effect-free (tool-stream-filter precedent) — same inputs, same frames.
 * @param {number} [frameSamples] - samples per frame (default: 100 ms @ 16 kHz)
 * @returns {{ push: (samples: Float32Array) => Float32Array[], flush: () => Float32Array|null, pendingCount: () => number }}
 */
export const createPcmFramer = (frameSamples = PCM_FRAME_SAMPLES) => {
  let pending = new Float32Array(0);
  return {
    push(samples) {
      if (!samples || samples.length === 0) return [];
      const merged = new Float32Array(pending.length + samples.length);
      merged.set(pending);
      merged.set(samples, pending.length);
      const frames = [];
      let offset = 0;
      while (merged.length - offset >= frameSamples) {
        frames.push(merged.slice(offset, offset + frameSamples));
        offset += frameSamples;
      }
      pending = merged.slice(offset);
      return frames;
    },
    // Emit any real held tail samples on explicit PTT release without zero-filling.
    flush() {
      if (pending.length === 0) return null;
      const tail = pending;
      pending = new Float32Array(0);
      return tail;
    },
    pendingCount: () => pending.length,
  };
};

/**
 * Base64-encode bytes for the voice:mic_pcm JSON frame. Chunked so large
 * buffers never hit argument limits. Pure (btoa is a deterministic builtin).
 * @param {Uint8Array} bytes
 * @returns {string}
 */
export const bytesToBase64 = (bytes) => {
  let bin = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
  }
  return btoa(bin);
};
