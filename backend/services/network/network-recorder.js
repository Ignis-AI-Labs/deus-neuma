// network-recorder — the pass that keeps the network's history: every few seconds the watch is read and what
// changed is written to the log (network-log.js). Started at boot; the timer never holds the process open. It reads
// this machine's own socket table and writes to this machine's own disk: nothing it does goes out.
//
// Whenever non-baseline changes produce high-weight anomalies via auditOf() (unexpected inbound internet connections,
// newly opened network ports, active third-party telemetry daemons), they are ingested into the served houses'
// threat ledgers and wake the seated CSO (bounded by per-finding cooldown). impure.

import { readNetwork } from './network-watch.js';
import { standing, changes, keepEvents, prune, historyOf, auditOf } from './network-log.js';
import { threatLedgerFor } from '../security/threat-ledger.js';
import { alertOnNewCriticals } from '../security/security-alerts.js';
import { activeSecurityHouses, wakeCso } from '../security/cso-wake.js';
import { createLogger } from '../logger.js';

const log = createLogger('NetworkRecorder');
export const RECORD_EVERY_MS = 5000;
const PRUNE_EVERY_MS = 6 * 3600 * 1000;
const ANOMALY_COOLDOWN_MS = 15 * 60 * 1000;

// pure — turn a high-weight network audit row into a threat-ledger entry.
const auditToThreat = (item) => ({
  layer: 'hardware',
  source: 'network',
  externalId: `net:${item.key}`,
  title: item.what.slice(0, 180),
  severity: item.kind === 'brief' || item.kind === 'in' ? 'high' : 'high',
  summary: `${item.what}. Observed ${item.times} time(s); latest at ${item.lastAt}.`,
  remedy: item.kind === 'telemetryDaemon'
    ? 'Inspect in SECURITY › NETWORK to pause/stop the telemetry daemon or apply an nftables/firewalld block recipe.'
    : 'Inspect live sockets and firewall rules in SECURITY › NETWORK.',
});

/**
 * Start recording; returns the stop.
 * @param {{intervalMs?: number, read?: () => Promise<object>, now?: () => number, ingestAnomalies?: boolean}} [o]
 */
export const startNetworkRecorder = ({
  intervalMs = RECORD_EVERY_MS,
  read = readNetwork,
  now = () => Date.now(),
  ingestAnomalies = true,
} = {}) => {
  let before = new Map();
  let first = true;
  let busy = false;
  let pruned = 0;
  const recentFindings = new Map();

  const handleHighAnomalies = async (events, at) => {
    if (!ingestAnomalies || !events.length) return;
    const highs = auditOf(historyOf(events)).filter((item) => item.weight === 'high');
    const fresh = highs.filter((item) => at - (recentFindings.get(item.key) || 0) >= ANOMALY_COOLDOWN_MS);
    if (!fresh.length) return;
    for (const item of fresh) {
      recentFindings.set(item.key, at);
      if (recentFindings.size > 300) recentFindings.delete(recentFindings.keys().next().value);
    }
    const houses = await activeSecurityHouses();
    const threats = fresh.map(auditToThreat);
    for (const wallet of houses) {
      try {
        const ledger = await threatLedgerFor(wallet);
        const { added = [], reopened = [] } = await ledger.ingest(threats);
        const landed = [...new Set([...added, ...reopened])];
        if (landed.length) {
          await alertOnNewCriticals(landed, wallet, { ledger }).catch(() => {});
          await wakeCso(wallet, {
            ref: `net:${landed[0].externalId}`,
            severity: landed[0].severity || 'high',
            title: landed[0].title,
            detail: { count: landed.length, source: 'network' },
            nowMs: at,
          });
        }
      } catch (err) {
        log.warn('network anomaly ledger ingest failed', { wallet, error: err.message });
      }
    }
  };

  keepEvents([{ type: 'began', at: new Date(now()).toISOString() }], now());
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      const net = await read();
      if (!net?.measured) return;
      const at = now();
      const wasFirst = first;
      const { events, next } = changes(before, standing(net), at, { baseline: wasFirst });
      before = next;
      first = false;
      await keepEvents(events, at);
      if (!wasFirst) await handleHighAnomalies(events, at);
      if (at - pruned > PRUNE_EVERY_MS) { pruned = at; await prune(at).catch(() => 0); }
    } catch (err) {
      log.warn('a network reading was not kept', { error: err.message });
    } finally {
      busy = false;
    }
  };
  const timer = setInterval(tick, intervalMs);
  timer.unref?.();
  tick();
  return () => { clearInterval(timer); keepEvents([{ type: 'stopped', at: new Date(now()).toISOString() }], now()); };
};
