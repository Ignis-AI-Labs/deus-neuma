// VoiceSitting — the immersion shell of a live voice sitting (SPEECH SYSTEM
// F-03, Design note, 2026-07-28: […]).
//
// Mounted by ChatBody when the pure mount decision (shouldMountVoiceSitting)
// holds: purpose === 'conversation' AND LIVE armed. The chat stream stays on
// screen as background context — dimmed and inert (pointer-events off); the
// composer is REPLACED by this panel, not hidden: nothing focusable, no
// caret, no send affordance. Leaving is a deliberate gesture — the EXIT
// button or Escape — which disarms LIVE; purpose stays conversation and the
// composer returns exactly.
//
// LINE & CYCLE: the void, one chamfered panel, «guillemets» only on the
// announcement, --signal only where voice is live. No emojis.

import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import './VoiceSitting.css';
import { VoiceVisualizer } from './VoiceVisualizer.jsx';
import {
  readMicDevice, readMicState, readHeard, isLiveArmed,
  isPushToTalk, setPushToTalk, isVoiceStreamVisible, setVoiceStreamVisible,
  requestMicRetry, subscribeVoiceSitting,
} from '../voice-purpose-state.js';
import { micReadout, speakPrompt } from './voice-sitting-model.js';

// pure — extract the latest visible dialogue lines (speech + active tool status)
// so VoiceSitting stays cohesive with the live stream without mounting a second composer.
const recentDialogueLines = (messages, companionName) => {
  if (!Array.isArray(messages) || messages.length === 0) return [];
  const out = [];
  for (let i = messages.length - 1; i >= 0 && out.length < 4; i -= 1) {
    const m = messages[i];
    if (!m || m.voicePartial || m.role === 'compact') continue;
    const segs = Array.isArray(m.segments) ? m.segments : [];
    const text = segs.filter((s) => s.kind === 'speech').map((s) => s.text || '').join('').trim();
    const tools = segs.filter((s) => s.kind === 'tool').map((s) => s.name).filter(Boolean);
    if (!text && tools.length === 0) continue;
    out.push({
      id: m.id || `${m.role}-${i}`,
      role: m.role === 'user' ? 'YOU' : (companionName || 'THE BEING').toUpperCase(),
      isUser: m.role === 'user',
      streaming: m.streaming === true,
      text: text.length > 420 ? `…${text.slice(-420)}` : text,
      tools: tools.slice(-3),
    });
  }
  return out.reverse();
};

// pure over the seam's reads — one place builds both readouts, so the initial
// values and every update can never drift apart. `capturing` is the mic path's
// own word for […]; no second seam is needed to know it.
const currentMic = () => {
  const micState = readMicState();
  const pushToTalk = isPushToTalk();
  return {
    micState,
    pushToTalk,
    showStream: isVoiceStreamVisible(),
    heard: readHeard(),
    mic: micReadout({ device: readMicDevice(), liveArmed: isLiveArmed(), micState }),
    prompt: speakPrompt({
      pushToTalk,
      holding: micState === 'capturing',
      sending: micState === 'transcribing',
    }),
  };
};

export const VoiceSitting = ({
  name, thinking, getPlaybackState, pendingGates = 0, liveMessages = [], avatarSlot = null, onExit, children,
}) => {
  const { t } = useTranslation('desk');
  const [readout, setReadout] = useState(currentMic);
  useEffect(() => subscribeVoiceSitting(() => setReadout(currentMic())), []);
  const { mic, prompt, heard, micState, pushToTalk, showStream } = readout;
  const dialogue = showStream ? recentDialogueLines(liveMessages, name) : [];
  const dialogueRef = useRef(null);
  useEffect(() => {
    if (dialogueRef.current) dialogueRef.current.scrollTop = dialogueRef.current.scrollHeight;
  }, [dialogue.length, dialogue[dialogue.length - 1]?.text]);
  // THE TAKEOVER CLAIMS FOCUS. Entering the sitting by clicking TALK leaves
  // TALK focused, and a focused button answers to Space — the same key the
  // sitting hands to hold-to-talk. The mic path refuses that default, but only
  // while it is armed; a sitting whose mic never opened would still have every
  // Space pressing whatever the desk left focused. So focus moves INTO the
  // panel on mount, the ordinary law for a surface that takes the window: the
  // desk keeps nothing operable behind it.
  const panelRef = useRef(null);
  useEffect(() => { panelRef.current?.focus(); }, []);
  // Escape is the keyboard half of the deliberate EXIT gesture. The composer
  // (and its own Escape ladder) is unmounted, so nothing else claims the key.
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onExit?.();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onExit]);

  return (
    <div className="voice-sitting">
      {/* Background context only: visible, dimmed, inert. aria-hidden because
          nothing in here is operable while the sitting stands. */}
      <div className="voice-sitting-stream" aria-hidden="true">
        {children}
      </div>
      <div className="voice-sitting-panel cham" ref={panelRef} tabIndex={-1}>
        <header className="voice-sitting-head">
          <span className="voice-sitting-title">{t('stream.voiceSitting')}</span>
          <span className="voice-sitting-name label-data">{name || t('stream.theBeing')}</span>
          <button
            type="button"
            className={`relink-snd${showStream ? ' on' : ''}`}
            aria-pressed={showStream}
            title={showStream ? 'Hide live conversation feed (pure focus)' : 'Show live conversation feed beside voice'}
            onClick={(e) => {
              setVoiceStreamVisible(!showStream);
              e.currentTarget.blur();
              panelRef.current?.focus();
            }}
          >
            {showStream ? 'STREAM' : 'FOCUS'}
          </button>
          <button
            type="button"
            className={`relink-snd${pushToTalk ? '' : ' on'}`}
            aria-pressed={!pushToTalk}
            title={pushToTalk ? 'Switch to hands-free open mic (best with headphones)' : 'Switch to hold Spacebar push-to-talk (best with speakers)'}
            onClick={(e) => {
              setPushToTalk(!pushToTalk);
              e.currentTarget.blur();
              panelRef.current?.focus();
            }}
          >
            {pushToTalk ? 'HOLD SPACE' : 'OPEN MIC'}
          </button>
          <button
            type="button"
            className="relink-snd on"
            title={t('stream.exitTitle')}
            onClick={() => onExit?.()}
          >
            {t('stream.exit')}
          </button>
        </header>
        {pendingGates > 0 ? (
          <div className="voice-sitting-gate" role="alert">
            <span className="label-data">
              {pendingGates === 1 ? 'ACTION WAITING FOR YOUR DECISION' : `${pendingGates} ACTIONS WAITING FOR YOUR DECISION`}
            </span>
            <button type="button" className="relink-snd on" onClick={() => onExit?.()}>
              REVIEW IN CHAT
            </button>
          </div>
        ) : null}
        <div className="voice-sitting-stage" data-compact={showStream && dialogue.length > 0 ? '1' : '0'}>
          {avatarSlot ? <div className="voice-sitting-avatar">{avatarSlot}</div> : null}
          <VoiceVisualizer name={name} thinking={thinking} getPlaybackState={getPlaybackState} />
        </div>
        {showStream && dialogue.length > 0 ? (
          <div className="voice-sitting-dialogue" ref={dialogueRef} aria-live="polite" aria-label="Live conversation">
            {dialogue.map((row) => (
              <div key={row.id} className="voice-sitting-turn" data-user={row.isUser ? '1' : '0'}>
                <span className="voice-sitting-turn-role label-data">{row.role}</span>
                {row.tools.length > 0 ? (
                  <span className="voice-sitting-turn-tools label-data">[{row.tools.join(' · ')}]</span>
                ) : null}
                {row.text ? <p className="voice-sitting-turn-text">{row.text}</p> : null}
              </div>
            ))}
          </div>
        ) : null}
        {/* WHAT WAS HEARD. The sitting takes the whole window, so the chat
            that renders transcripts is hidden underneath — the witness could
            not see his own words anywhere, which is most of why a slow turn
            felt like a lost one. A partial reads dim and is still changing; a
            settled line is what was actually sent. */}
        {heard.text ? (
          <p className="voice-sitting-heard" data-settled={heard.settled ? '1' : '0'}>
            {heard.text}
          </p>
        ) : null}
        <div className="voice-sitting-foot">
          <span className="voice-sitting-mic label-data" data-live={mic.live ? '1' : '0'}>
            {t(`stream.${mic.key}`, mic.args)}
          </span>
          {micState === 'error' ? (
            <button
              type="button"
              className="relink-snd on"
              onClick={() => {
                requestMicRetry();
                panelRef.current?.focus();
              }}
            >
              RETRY MIC
            </button>
          ) : null}
          <span className="voice-sitting-hint label-data" data-live={prompt.live ? '1' : '0'}>
            {t(`stream.${prompt.key}`)} {t('stream.escapeHint')}
          </span>
        </div>
      </div>
    </div>
  );
};
