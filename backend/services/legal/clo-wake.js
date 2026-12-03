// CLO WAKE — autonomous legal oversight wake & matter-filing leaf.
//
// Mirror of security/cso-wake.js for the house's seated Chief Legal Officer (Praetor):
// bridges concurrent agent actions touching legal subjects (campaigns, outreach,
// never-list / sanctions hits, fundraising/raises, invoices, regulated markets,
// public marketing posts) to the seated CLO via `signalWake()`, with per-(house, ref)
// cooldowns so high-volume concurrent work never causes a wake storm.
//
// impure — reads CLO seat, writes matter ledger, emits wake signals.

import { cloDesignation } from './clo-designation.js';
import { matterLedgerFor } from './matter-ledger.js';
import { signalWake } from '../house-clock/wake-signal.js';
import { createLogger } from '../logger.js';

const log = createLogger('Legal.CloWake');
const COOLDOWN_MS = 5 * 60 * 1000;
const lastWakeByKey = new Map();

/** Clear cooldown state (test helper). */
export const resetCloWakeCooldowns = () => { lastWakeByKey.clear(); };

/**
 * Wake a house's seated CLO for a legal oversight event, bounded by a 5-minute cooldown per ref.
 * Never wakes the CLO for its own actions (`actorLaneId === officer.laneId`). Never throws. impure.
 * @param {string} wallet - house wallet address
 * @param {{ ref: string, severity?: string, title?: string, actor?: string, detail?: object, nowMs?: number }} event
 * @returns {Promise<{ woken: boolean, seat?: string, reason?: string }>}
 */
export const wakeClo = async (wallet, { ref, severity = 'medium', title = '', actor = null, detail = {}, nowMs = Date.now() } = {}) => {
  if (!wallet || !ref) return { woken: false, reason: 'missing wallet or ref' };
  const key = `${String(wallet).toLowerCase()}|${ref}`;
  const prev = lastWakeByKey.get(key) || 0;
  if (nowMs - prev < COOLDOWN_MS) return { woken: false, reason: 'cooldown' };
  try {
    const officer = await cloDesignation.getOfficer(wallet).catch(() => null);
    if (!officer?.laneId) return { woken: false, reason: 'no seated CLO' };
    if (actor && officer.laneId === actor) return { woken: false, reason: 'self-action' };
    lastWakeByKey.set(key, nowMs);
    if (lastWakeByKey.size > 500) lastWakeByKey.delete(lastWakeByKey.keys().next().value);
    signalWake({
      seat: officer.laneId,
      reason: 'legal',
      ref: String(ref).slice(0, 120),
      detail: {
        severity,
        title: String(title || '').slice(0, 180),
        ...(actor ? { actor } : {}),
        ...detail,
      },
    });
    return { woken: true, seat: officer.laneId };
  } catch (err) {
    log.warn('CLO wake failed', { wallet, ref, error: err.message });
    return { woken: false, reason: err.message };
  }
};

/**
 * File a legal oversight matter into one house's matter ledger and wake the seated CLO
 * when a new or reopened oversight matter lands. Never throws. impure.
 * @param {string} wallet
 * @param {object} matter - valid matter-ledger entry
 * @param {{ wake?: boolean, actor?: string }} [opts]
 */
export const fileLegalMatterAndWake = async (wallet, matter, { wake = true, actor = null } = {}) => {
  if (!wallet || !matter) return { added: [], woken: false };
  try {
    const ledger = await matterLedgerFor(wallet);
    const { added = [], reopened = [] } = await ledger.ingest([matter]);
    const noteworthy = [...new Set([...added, ...reopened])];
    let woken = false;
    const first = noteworthy[0] ?? null;
    if (wake && first) {
      const res = await wakeClo(wallet, {
        ref: `matter:${first.externalId || first.id}`,
        severity: first.severity || 'medium',
        title: first.title,
        actor,
        detail: { area: first.area, source: first.source, matterId: first.id },
      });
      woken = res.woken;
    }
    return { added, reopened, woken };
  } catch (err) {
    log.warn('legal oversight matter filing failed', { wallet, externalId: matter?.externalId, error: err.message });
    return { added: [], reopened: [], woken: false, error: err.message };
  }
};
