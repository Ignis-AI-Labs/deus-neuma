import {
  startSupervised, stopSupervised, supervisorStatus,
} from './llama-server-supervisor.js';
import { substrateBusy } from './substrate-lifecycle.js';
import { expireRuntimeModelCaches } from './llm-provider.js';
import { markActivity } from './substrate-idle.js';
import { saveServingShare } from './serving-fit.js';
import { createLogger } from './logger.js';

const log = createLogger('ServingRefit');
let refitInflight = false;

/**
 * Impure — restart the SAME supervised server so fittedLaunch measures a new
 * pool; the context flag cannot change in place. One relaunch at a time; never
 * a server NEUMA does not own or one mid-generation. `before` runs once the
 * restart is cleared to go, and its answer rides the reply. No selection or
 * provider changes; no second server or port.
 */
const relaunchForFit = async (launchCfg, { before, onlyWhileServing = false }) => {
  if (refitInflight) return { status: 'busy', reason: 'relaunch-in-flight' };
  refitInflight = true;
  const refuse = (status) => {
    refitInflight = false;
    return { status };
  };
  try {
    const state = await supervisorStatus(launchCfg);
    if (state.serving && !state.owned) return refuse('unowned');
    if (state.serving && await substrateBusy(launchCfg)) return refuse('busy');
    if (onlyWhileServing && !state.serving) return refuse('not-serving');
    const settled = before();
    expireRuntimeModelCaches();
    const boot = (async () => {
      if (state.serving || state.booting) await stopSupervised();
      return startSupervised(launchCfg);
    })();
    boot.then((result) => {
      refitInflight = false;
      log.info('same-server context refit settled', result);
    }).catch((err) => {
      refitInflight = false;
      log.error('same-server context refit failed', { err: err.message });
    });
    return { status: 'igniting', ...settled };
  } catch (err) {
    refitInflight = false;
    throw err;
  }
};

/** Impure — the operator's refit: save the share, then relaunch so the pool is fitted to it. */
export const refitServing = (launchCfg, sharePct) => relaunchForFit(launchCfg, {
  before: () => {
    const savedShare = saveServingShare(sharePct);
    markActivity();
    return { sharePct: savedShare };
  },
});

/**
 * Impure — the idle re-fit's relaunch (serving-refit-watch.js): the house is
 * relit only while it serves — a house at rest stays at rest, its next summon
 * fits afresh — and the idle clock is left as it was, since a relight is not a
 * turn: standby still rests a house nobody uses.
 */
export const growServingPool = (launchCfg) => relaunchForFit(launchCfg, { before: () => ({}), onlyWhileServing: true });
