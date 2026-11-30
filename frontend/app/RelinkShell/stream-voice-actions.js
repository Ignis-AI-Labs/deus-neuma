import { advanceVoiceGen, isStaleVoiceGen } from './stream-reducer.js';
import { withoutSpeechArtifacts } from '../../../core/text/speech-artifacts.js';
import { autoRepair, normalizeSpacing } from '../../../core/text/repair.js';

const cleanVoiceThought = (raw) => (
  typeof raw === 'string' ? normalizeSpacing(autoRepair(withoutSpeechArtifacts(raw))) : ''
);
const repairHeard = (raw) => (
  typeof raw === 'string' ? autoRepair(raw) : raw
);

/** Pure voice-frame decision; the host owns refs, playback, logging and sending. */
export const streamVoiceAction = (channel, data, { generation, floor, cutTurn } = {}) => {
  if (channel === 'voice:audio') {
    const turnId = typeof data?.turnId === 'string' ? data.turnId : null;
    return turnId && turnId === cutTurn ? null : { turnId };
  }
  if (channel === 'voice:mic_open') {
    const gen = Number.isInteger(data?.gen) ? data.gen : 0;
    return { generation: gen, floor: gen };
  }
  if (channel === 'voice:error') {
    return { action: { type: 'VOICE_NOTE', code: typeof data?.code === 'string' ? data.code : '' } };
  }
  if (!['voice:speech_started', 'voice:speech_stopped', 'voice:turn_hold', 'voice:partial', 'voice:utterance'].includes(channel)) return null;
  if (isStaleVoiceGen(data?.gen, floor)) return null;
  const next = advanceVoiceGen(generation, data?.gen);
  if (channel === 'voice:partial') {
    const partialText = repairHeard(data?.text);
    return { generation: next, action: { type: 'VOICE_PARTIAL', text: partialText }, heard: partialText };
  }
  if (channel === 'voice:utterance') {
    const thought = cleanVoiceThought(data?.text);
    return { generation: next, action: { type: 'VOICE_UTTERANCE' }, heard: thought ? repairHeard(data?.text) : '', thought };
  }
  return { generation: next };
};
