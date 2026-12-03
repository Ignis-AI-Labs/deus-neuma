/**
 * THE IDLE RE-FIT (Design note, 2026-11-24, […]).
 *
 * The house's pool is fitted once, at ignition, to what the card had free then
 * (serving-fit.js). A house lit while something else held the card keeps that
 * small pool after the card frees: across nine starts on 11-23/24 the pool ran
 * from 49,408 to 234,496 tokens by what else was on the card at boot. This
 * watch relights it — the same server and model, fitted afresh — at an idle
 * moment, once the card gives a clearly bigger pool under the operator's share.
 *
 * Every guard must hold, and a relight says which one opened it:
 *   · re-fit on — the saved `autoRefit` (serving-fit.json; on unless false),
 *     and NEUMA_SERVING_REFIT=0 holds it off at launch;
 *   · no machine-lane job running or waiting: a heavy job takes the card
 *     through its own lane (machine-lease.js) and is never raced for it;
 *   · no turn holding or waiting for the model, no slot answering, and no
 *     inference for REFIT_IDLE_MS;
 *   · REFIT_COOLDOWN_MS since the last fit of any kind, so it never loops;
 *   · standby (standby-settings.js) not due to rest the house within the
 *     idle window: a rested house's next summon fits afresh anyway;
 *   · it only grows, by at least REFIT_MIN_GAIN tokens, and only a pool under
 *     the floor or under REFIT_BELOW_RATIO of what fits now.
 * What fits now is asked of the last fit's own basis with the card as it is
 * (planFromLastFit) — the server is stopped only to relight it, and the
 * relight fits for real.
 *
 * impure (one watch per process; the decision is pure).
 */
import { createLogger } from './logger.js';
import { getConfig } from './llm-provider.js';
import { supervisorStatus } from './llama-server-supervisor.js';
import { activeLaunchConfig } from './supervisor-launch-config.js';
import { substrateBusy } from './substrate-lifecycle.js';
import { readClaim } from './substrate-claim-registry.js';
import { lastActivity } from './substrate-idle.js';
import { standbySettings } from './standby-settings.js';
import { substrateLine } from './substrate-lease.js';
import { hasExternalGpuExclusive } from './resource-arbiter.js';
import { SERVING_SERVER_SLOTS } from './serving-launch-config.js';
import {
  gpuMiBOfPid, launchedPool, planFromLastFit, readGpuMemory, readServingFit, shareFrom, workingContextFrom,
} from './serving-fit.js';
import { growServingPool } from './serving-refit.js';

const log = createLogger('ServingRefitWatch');

/** No inference this long before the house is relit: a chat paused to read is not an idle house. */
export const REFIT_IDLE_MS = 10 * 60_000;
/** At least this long between fits of any kind (an ignition, a relight, a re-fit). */
export const REFIT_COOLDOWN_MS = 30 * 60_000;
/** A relight costs every warm chat one re-read; less room than this is not worth it (~2 GB of KV here). */
export const REFIT_MIN_GAIN = 32_768;
/** A pool at the floor still re-fits when it is under this share of what fits now. */
export const REFIT_BELOW_RATIO = 0.75;
const REFIT_EVERY_MS = 60_000;

/** pure — the re-fit switch: on unless the saved choice turns it off or the launch holds it off. */
export const refitEnabled = (saved, env) => env?.NEUMA_SERVING_REFIT !== '0' && saved?.autoRefit !== false;

/**
 * pure — why this moment is not idle enough to look at the card, or null when it is. The cheap half of
 * refitDecision: nothing here asks the server or the card.
 */
export const refitWindowClosed = ({ enabled, machineBusy, lineBusy, quietForMs, sinceFitMs, restInMs = Infinity, idleMs = REFIT_IDLE_MS, cooldownMs = REFIT_COOLDOWN_MS }) => {
  if (!enabled) return 're-fit is switched off';
  if (machineBusy) return 'a heavy job holds the machine lane';
  if (lineBusy) return 'a turn holds or waits for the model';
  if (!(quietForMs >= idleMs)) return `quiet ${Math.floor(quietForMs / 60_000)} min, under the ${idleMs / 60_000} an idle moment needs`;
  if (!(sinceFitMs >= cooldownMs)) return `fitted ${Math.floor(sinceFitMs / 60_000)} min ago, under the ${cooldownMs / 60_000} between relights`;
  // a house standby rests soon is not relit first: its next summon fits afresh anyway
  if (!(restInMs > idleMs)) return `standby rests the house within ${Math.max(0, Math.ceil(restInMs / 60_000))} min, and its next summon fits afresh`;
  return null;
};

/**
 * pure — should the house relight now for a bigger pool? The first guard that fails is the reason.
 * @param {{enabled: boolean, machineBusy: boolean, lineBusy: boolean, quietForMs: number, sinceFitMs: number,
 *   restInMs?: number, serving: boolean, owned: boolean, slotBusy: boolean, launched: {pool: number|null, slots: number|null},
 *   fitNow: {fits: boolean, contextLength?: number, slots?: number, floor: number}|null,
 *   idleMs?: number, cooldownMs?: number, minGain?: number, belowRatio?: number}} s
 * @returns {{refit: boolean, reason: string}}
 */
export const refitDecision = (s) => {
  const no = (reason) => Object.freeze({ refit: false, reason });
  const closed = refitWindowClosed(s);
  if (closed) return no(closed);
  if (!s.serving || !s.owned) return no('no house server of ours is serving');
  if (s.slotBusy) return no('a slot is answering');
  const pool = s.launched?.pool;
  if (!(pool > 0)) return no('the live pool is unknown');
  if (!s.fitNow?.fits) return no('what fits now is unknown, or nothing does');
  const { minGain = REFIT_MIN_GAIN, belowRatio = REFIT_BELOW_RATIO } = s;
  const { contextLength, slots, floor } = s.fitNow;
  const gain = contextLength - pool;
  if (gain < minGain) return no(`a relight would gain ${gain} tokens, under the ${minGain} worth one`);
  const pct = Math.round(belowRatio * 100);
  const belowFloor = pool < floor;
  if (!belowFloor && pool >= belowRatio * contextLength) return no(`the pool of ${pool} meets the floor of ${floor} and ${pct}% of the ${contextLength} that fits now`);
  const why = belowFloor ? `under the floor of ${floor}` : `under ${pct}% of what fits now`;
  return Object.freeze({ refit: true, reason: `the pool lit at ${pool} tokens on ${s.launched.slots ?? '?'} slots, ${why}; the share now gives ${contextLength} tokens on ${slots} slots` });
};

// impure — one look: the cheap guards first; the server and the card only once the moment is idle.
const look = async (env) => {
  const saved = readServingFit();
  const lastFit = saved.lastFit ?? null;
  const line = substrateLine.snapshot();
  const now = Date.now();
  const quietForMs = now - lastActivity();
  const standbyMs = await standbySettings.idleMs().catch(() => 0);
  const externalGpuBusy = await hasExternalGpuExclusive(env);
  const window = {
    enabled: refitEnabled(saved, env),
    machineBusy: externalGpuBusy || [...line.running, ...line.waiting].some((entry) => entry.kind === 'machine'),
    lineBusy: line.running.length > 0 || line.waiting.length > 0 || line.paused > 0,
    quietForMs,
    sinceFitMs: lastFit?.at ? now - Date.parse(lastFit.at) : Infinity,
    restInMs: standbyMs > 0 ? standbyMs - quietForMs : Infinity,
  };
  if (refitWindowClosed(window) || getConfig().provider !== 'llama-server') return null;
  const launchCfg = activeLaunchConfig(env);
  const status = await supervisorStatus(launchCfg);
  const pid = readClaim()?.pid ?? null;
  const [slotBusy, gpu, serverMiB] = status.serving && pid
    ? await Promise.all([substrateBusy(launchCfg), readGpuMemory(), gpuMiBOfPid(pid)])
    : [false, null, null];
  const livePool = status.serving && pid ? launchedPool(pid) : null;
  const othersMiB = gpu && Number.isFinite(serverMiB) ? gpu.usedMiB - serverMiB : null;
  // the last fit speaks for the live server only when it lit that very pool
  const fitNow = othersMiB !== null && livePool === lastFit?.pool
    ? planFromLastFit(lastFit, { totalMiB: gpu.totalMiB, othersMiB, share: shareFrom(saved), workingContext: workingContextFrom(saved), slots: SERVING_SERVER_SLOTS })
    : null;
  const decision = refitDecision({
    ...window, serving: status.serving, owned: status.owned, slotBusy, launched: { pool: livePool, slots: lastFit?.slots ?? null }, fitNow,
  });
  return { decision, launchCfg, othersMiB };
};

/**
 * Start the idle re-fit watch; returns its stop. Never throws out of a tick — a watch that
 * crashed would silently stop. Impure.
 * @param {Record<string, string|undefined>} [env]
 */
export const startServingRefitWatch = (env = process.env) => {
  let looking = false;
  const tick = async () => {
    if (looking) return;
    looking = true;
    try {
      const seen = await look(env);
      if (!seen?.decision.refit) return;
      log.info('the house relights for a bigger pool at an idle moment', { why: seen.decision.reason, othersMiB: seen.othersMiB });
      const result = await growServingPool(seen.launchCfg);
      if (result.status !== 'igniting') log.info('the re-fit stood down at the door', result);
    } catch (err) {
      log.warn('re-fit look failed — the watch carries on', { err: err.message });
    } finally {
      looking = false;
    }
  };
  log.info('re-fit watch armed', { enabled: refitEnabled(readServingFit(), env), idleMinutes: REFIT_IDLE_MS / 60_000, everySeconds: REFIT_EVERY_MS / 1000 });
  const timer = setInterval(tick, REFIT_EVERY_MS);
  timer.unref?.();
  return () => clearInterval(timer);
};
