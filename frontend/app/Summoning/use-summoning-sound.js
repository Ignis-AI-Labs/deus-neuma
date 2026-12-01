// use-summoning-sound — plays a being's music (summoning-music.js through
// summoning-sound.js) in step with a playing summoning. // impure (audio)
// Scheduled from the clock's present moment whenever playback starts; any
// pause (a seek pauses too) silences it, and the next play picks it up
// exactly where the picture is.
//
// THE AUDIO CLOCK IS THE MASTER. While it sounds, the picture reads its time
// from the sound card (`now()`), never from its own frame clock — two clocks
// drift apart over ninety seconds; one clock cannot.

import { useCallback, useEffect, useMemo, useRef } from 'react';
import { musicOf } from './summoning-music.js';
import { scheduleMusic } from './summoning-sound.js';

/**
 * @param {{ score?: object|null, music?: object|null, playing: boolean, clock: { current: number }, enabled: boolean, cue: number }} args
 *   score — a film, played as its own music; or `music` — any score of the
 *   same shape (THE SUMMONING RITE's, threshold to homecoming)
 *   cue — bumped whenever the clock jumps while playing (from the top), so the music follows
 */
export const useSummoningSound = ({ score = null, music: given = null, playing, clock, enabled, cue, ducked = false }) => {
  const ctxRef = useRef(null);
  const anchor = useRef(null); // { ctxTime, scoreMs } — where the music was cued
  const handleRef = useRef(null);
  const music = useMemo(() => given ?? (score ? musicOf(score) : null), [given, score]);

  useEffect(() => {
    if (!enabled || !playing || !music) return undefined;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return undefined;
    if (!ctxRef.current) ctxRef.current = new Ctx();
    const ctx = ctxRef.current;
    let alive = true;
    const startNow = () => {
      if (!alive) return;
      handleRef.current?.stop();
      const startAt = ctx.currentTime + 0.06;
      const fromMs = clock.current;
      anchor.current = { ctxTime: startAt, scoreMs: fromMs };
      handleRef.current = scheduleMusic(ctx, music, { fromMs, startAt, gainScale: ducked ? 0.12 : 1 });
    };
    const onStateChange = () => {
      if (alive && ctx.state === 'running' && !anchor.current) startNow();
    };
    const unlock = () => { if (ctx.state === 'suspended') ctx.resume().catch(() => {}); };
    ctx.addEventListener?.('statechange', onStateChange);
    window.addEventListener('pointerdown', unlock, { passive: true });
    window.addEventListener('keydown', unlock, { passive: true });
    if (ctx.state === 'running') {
      startNow();
    } else {
      ctx.resume().then(() => { if (alive && ctx.state === 'running' && !anchor.current) startNow(); }).catch(() => {});
    }
    return () => {
      alive = false;
      ctx.removeEventListener?.('statechange', onStateChange);
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
      anchor.current = null;
      handleRef.current?.stop();
      handleRef.current = null;
    };
  }, [enabled, playing, music, clock, cue]); // ducked is applied live in the effect below without restarting audio

  useEffect(() => {
    handleRef.current?.setDuck?.(ducked);
  }, [ducked]);

  // impure — the context closes with the page's summoning
  useEffect(() => () => { ctxRef.current?.close(); ctxRef.current = null; }, []);

  /** The score time the music is sounding now, or null when it is silent. */
  return useCallback(() => {
    const a = anchor.current;
    const ctx = ctxRef.current;
    if (!a || !ctx || ctx.state !== 'running') return null;
    return a.scoreMs + Math.max(0, ctx.currentTime - a.ctxTime) * 1000;
  }, []);
};
