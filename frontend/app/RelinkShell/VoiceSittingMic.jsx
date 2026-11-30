// VoiceSittingMic — the headless streaming-mic bridge for the VoiceSitting
// shell (SPEECH SYSTEM F-01/F-03 stitch). The shell REPLACES the composer, so
// the mic path cannot live inside StreamInput — it mounts HERE, at the stream
// column's level, for exactly as long as the sitting is immersed
// (purpose=conversation && LIVE armed). Mount arms the open mic; unmount
// tears it down — the hook's honest-mic law sends voice:mic_close itself.

import { useEffect, useState } from 'react';
import { useLiveVoice } from './use-live-voice.js';
import { isPushToTalk, subscribeVoiceSitting, subscribeMicRetry } from './voice-purpose-state.js';

export const PUSH_TO_TALK_DEFAULT = true;

export const VoiceSittingMic = ({ connected, wsService, onSpeechStart, getPlaybackState }) => {
  const [pushToTalk, setPushToTalkState] = useState(isPushToTalk);
  useEffect(() => subscribeVoiceSitting(() => setPushToTalkState(isPushToTalk())), []);

  const { live, state, toggleLive } = useLiveVoice({
    connected,
    purpose: 'conversation',
    wsService,
    onSpeechStart,
    getPlaybackState,
    pushToTalk,
    onUtterance: () => {},
  });

  useEffect(() => subscribeMicRetry(() => {
    if (connected && !live) toggleLive();
  }), [connected, live, toggleLive]);

  useEffect(() => {
    if (!connected || live || state === 'error') return;
    toggleLive();
  }, [connected, live, state, toggleLive]);

  return null;
};
