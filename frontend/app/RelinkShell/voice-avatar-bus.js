// voice-avatar-bus.js — avatar-ready live voice telemetry seam.
//
// Single subscription contract for any embodiment surface — whether an avatar
// lives inside the VoiceSitting window box ("its digital home") or popped out
// into a frameless transparent desktop overlay window. Zero React churn: the
// visualizer's existing 60 fps rAF loop publishes frozen frames here only when
// subscribers exist, so idle overhead is zero.

const listeners = new Set();
let latest = Object.freeze({
  turnState: 'waiting',
  operatorLevel: 0,
  beingLevel: 0,
  speaking: false,
  thinking: false,
  listening: false,
  pauseHold: false,
  companionName: '',
});

/** Current frozen voice telemetry snapshot for avatar lip-sync & posture. */
export const readVoiceAvatarFrame = () => latest;

/** impure — publish one telemetry frame (only notifies if subscribed). */
export const publishVoiceAvatarFrame = (frame) => {
  latest = Object.freeze({
    turnState: String(frame?.turnState || 'waiting'),
    operatorLevel: Number.isFinite(frame?.operatorLevel) ? Math.max(0, Math.min(1, frame.operatorLevel)) : 0,
    beingLevel: Number.isFinite(frame?.beingLevel) ? Math.max(0, Math.min(1, frame.beingLevel)) : 0,
    speaking: frame?.speaking === true,
    thinking: frame?.thinking === true,
    listening: frame?.listening === true,
    pauseHold: frame?.pauseHold === true,
    companionName: typeof frame?.companionName === 'string' ? frame.companionName : '',
  });
  if (listeners.size === 0) return latest;
  for (const fn of listeners) {
    try { fn(latest); } catch { /* one bad consumer never breaks voice telemetry */ }
  }
  return latest;
};

/** impure — subscribe to live voice telemetry frames. Returns unsubscribe. */
export const subscribeVoiceAvatar = (fn) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};
