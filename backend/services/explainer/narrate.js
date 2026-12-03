/**
 * THE NARRATION — each scene's line spoken in the being's own sealed voice, kept
 * as a file the cut reads. impure (the voice sidecar, the disk).
 *
 * It is the one voice pipeline (tts-provider.js): the same clip and the same
 * tier that speak a being's turns speak its films, so a film sounds like the
 * one who made it. A being with no voice in force narrates nothing: the film is
 * then carried by its captions, and the receipt says so.
 */
import { writeFileSync } from 'node:fs';
import { synthesize } from '../tts-provider.js';
import { resolveTurnVoice } from '../voice/speech-turn.js';
import { speakableText } from '../voice/speakable-text.js';

const BYTES_PER_SAMPLE = Object.freeze({ pcm_f32le: 4, pcm_s16le: 2 });

/**
 * The voice a lane narrates in, or null when it has none in force.
 * @param {string} laneId
 * @returns {Promise<object|null>}
 */
export const narratorOf = async (laneId) => (await resolveTurnVoice(laneId))?.voice ?? null;

/**
 * Speak one line into `file` as raw samples.
 * @param {{voice: object, text: string, file: string, signal?: AbortSignal}} p
 * @returns {Promise<{file: string, format: string, sampleRate: number, seconds: number}>}
 */
export const narrateLine = async ({ voice, text, file, signal }) => {
  const pcm = [];
  let format = 'pcm_f32le';
  let sampleRate = 24_000;
  let channels = 1;
  for await (const chunk of synthesize({ text: speakableText(text), voice, signal })) {
    if (chunk.bytes.length === 0) continue;
    ({ format, sampleRate, channels } = chunk);
    pcm.push(Buffer.from(chunk.bytes));
  }
  const width = BYTES_PER_SAMPLE[format];
  if (!width || channels !== 1) throw new Error(`the voice engine answered in a shape the cut cannot read (${format}, ${channels} channel(s))`);
  const bytes = Buffer.concat(pcm);
  if (bytes.length === 0) throw new Error('the voice engine spoke nothing for this line');
  writeFileSync(file, bytes);
  return { file, format, sampleRate, seconds: bytes.length / width / sampleRate };
};
