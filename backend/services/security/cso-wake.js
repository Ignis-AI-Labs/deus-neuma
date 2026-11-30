// CSO WAKE — autonomous security wake & incident filing leaf.
//
// Bridges real-time security producers (security-scheduler, tripwire-filing,
// traffic-monitor auto-containment, network-recorder anomalies, PCIe AER fault watch)
// to the house's seated CSO via `signalWake()`, with per-(house, ref) cooldowns so
// bursts never wake-storm, and fail-soft house resolution via `readServed()`.
//
// impure — reads CSO seat, writes threat ledger, emits wake signals.

import { csoDesignation } from './cso-designation.js';
import { threatLedgerFor } from './threat-ledger.js';
import { alertOnNewCriticals } from './security-alerts.js';
import { signalWake } from '../house-clock/wake-signal.js';
import { readServed } from '../house-served.js';
import { installDeskHouse } from '../install-owner.js';
import { createLogger } from '../logger.js';

const log = createLogger('Security.CsoWake');
const COOLDOWN_MS = 5 * 60 * 1000;
const lastWakeByKey = new Map();

/** Clear cooldown state (test helper). */
export const resetCsoWakeCooldowns = () => { lastWakeByKey.clear(); };

/**
 * Wake a house's seated CSO for a security event, bounded by a 5-minute cooldown per ref.
 * Never throws. impure.
 * @param {string} wallet - house wallet address
 * @param {{ ref: string, severity?: string, title?: string, detail?: object, nowMs?: number }} event
 * @returns {Promise<{ woken: boolean, seat?: string, reason?: string }>}
 */
export const wakeCso = async (wallet, { ref, severity = 'high', title = '', detail = {}, nowMs = Date.now() } = {}) => {
  if (!wallet || !ref) return { woken: false, reason: 'missing wallet or ref' };
  const key = `${String(wallet).toLowerCase()}|${ref}`;
  const prev = lastWakeByKey.get(key) || 0;
  if (nowMs - prev < COOLDOWN_MS) return { woken: false, reason: 'cooldown' };
  try {
    const officer = await csoDesignation.getOfficer(wallet).catch(() => null);
    if (!officer?.laneId) return { woken: false, reason: 'no seated CSO' };
    lastWakeByKey.set(key, nowMs);
    if (lastWakeByKey.size > 500) lastWakeByKey.delete(lastWakeByKey.keys().next().value);
    signalWake({
      seat: officer.laneId,
      reason: 'security',
      ref: String(ref).slice(0, 120),
      detail: { severity, title: String(title || '').slice(0, 180), ...detail },
    });
    return { woken: true, seat: officer.laneId };
  } catch (err) {
    log.warn('CSO wake failed', { wallet, ref, error: err.message });
    return { woken: false, reason: err.message };
  }
};

/**
 * Resolve every house served by this backend (served lanes + install desk house). impure.
 * @returns {Promise<string[]>}
 */
export const activeSecurityHouses = async () => {
  const served = await readServed().catch(() => ({ houses: [] }));
  const desk = await installDeskHouse().catch(() => null);
  return [...new Set([...(served.houses || []), ...(desk ? [desk] : [])])];
};

/**
 * File a single security finding into one house's threat ledger, alert the operator
 * on critical/high additions, and wake the house's seated CSO. Never throws. impure.
 */
export const fileSecurityIncident = async (wallet, finding, { wake = true } = {}) => {
  if (!wallet || !finding) return { added: [], woken: false };
  try {
    const ledger = await threatLedgerFor(wallet);
    const { added = [], reopened = [], escalated = [] } = await ledger.ingest([finding]);
    const noteworthy = [...new Set([...added, ...reopened, ...escalated])];
    if (noteworthy.length) {
      await alertOnNewCriticals(noteworthy, wallet, { ledger }).catch(() => {});
    }
    let woken = false;
    const urgent = noteworthy.find((e) => e.severity === 'critical' || e.severity === 'high');
    if (wake && urgent) {
      const res = await wakeCso(wallet, {
        ref: `threat:${urgent.externalId || urgent.id}`,
        severity: urgent.severity,
        title: urgent.title,
        detail: { source: urgent.source, layer: urgent.layer, threatId: urgent.id },
      });
      woken = res.woken;
    }
    return { added, reopened, escalated, woken };
  } catch (err) {
    log.warn('security incident filing failed', { wallet, externalId: finding?.externalId, error: err.message });
    return { added: [], woken: false, error: err.message };
  }
};

/**
 * File a machine-level security finding (traffic attack, network anomaly, PCIe AER fault)
 * into every served house on this desk. Never throws. impure.
 */
export const fileSecurityIncidentToServedHouses = async (finding, opts = {}) => {
  const houses = await activeSecurityHouses();
  const results = [];
  for (const wallet of houses) {
    results.push(await fileSecurityIncident(wallet, finding, opts));
  }
  return results;
};
