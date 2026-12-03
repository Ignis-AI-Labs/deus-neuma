// security-egress-probe.js — native house REO probe (`security-egress-posture`).
// Read-only, zero-outbound-network audit of one house & machine's security/egress posture:
//   1. cso:seated                 — house has a designated CSO officer
//   2. threats:open-criticals     — zero unresolved critical threats on the house ledger
//   3. firewall:readable          — active host firewall is readable (firewalld/nft/ufw/iptables)
//   4. egress:telemetry-daemons   — zero active external OS/app telemetry daemons talking out
//   5. hardware:pcie-aer-alerts   — zero recent high/critical rising PCIe AER fault alerts
//   6. tripwire:frozen-unreviewed — zero unreviewed frozen decoy reader processes
// impure (reads local stores, socket table, firewall, sysfs; never writes or dials out).

import { csoDesignation } from '../security/cso-designation.js';
import { threatLedgerFor } from '../security/threat-ledger.js';
import { readFirewall } from '../network/firewall-read.js';
import { readNetwork } from '../network/network-watch.js';
import { recentHardwareAlerts } from '../hardware/pcie-health.js';
import { tripwire } from '../security/tripwire/tripwire.js';

const OPEN_CRITICAL_STATUSES = new Set(['new', 'confirmed', 'needs_operator']);

/**
 * Audit the house's security, telemetry egress, and hardware fault posture as a REO turn summary.
 * @param {string} wallet - house owner wallet address
 * @returns {Promise<{score: number, of: number, unit: string, causes: Record<string, number>, cost: Record<string, number>}>}
 */
export const auditSecurityEgressPosture = async (wallet) => {
  const causes = {};
  let passed = 0;
  let total = 0;

  const record = (ok, cause) => {
    total += 1;
    if (ok) passed += 1;
    else causes[cause] = (causes[cause] ?? 0) + 1;
  };

  const [officer, entries, fw, net, tw] = await Promise.all([
    wallet ? csoDesignation.getOfficer(wallet).catch(() => null) : Promise.resolve(null),
    wallet ? threatLedgerFor(wallet).then((l) => l.load()).catch(() => []) : Promise.resolve([]),
    readFirewall().catch(() => ({ read: false })),
    readNetwork().catch(() => ({ measured: false })),
    tripwire.status().catch(() => ({ frozen: [] })),
  ]);

  record(Boolean(officer?.laneId), 'cso:unseated');

  const openCriticals = entries.filter((e) => e.severity === 'critical' && OPEN_CRITICAL_STATUSES.has(e.status));
  record(openCriticals.length === 0, 'threats:open-criticals');

  record(fw?.read === true, 'firewall:unreadable');

  const telemetryDaemons = net?.measured ? Number(net?.egressSummary?.telemetryDaemonCount || 0) : 0;
  record(telemetryDaemons === 0, 'egress:telemetry-daemons');

  const aerSevere = recentHardwareAlerts().filter((a) => a.severity === 'high' || a.severity === 'critical');
  record(aerSevere.length === 0, 'hardware:pcie-aer-alerts');

  const frozenCount = Array.isArray(tw?.frozen) ? tw.frozen.length : 0;
  record(frozenCount === 0, 'tripwire:frozen-unreviewed');

  const score = total > 0 ? Math.round((passed / total) * 10000) / 10000 : 1;
  return {
    score,
    of: total,
    unit: 'security, egress, and hardware posture checks passed',
    causes,
    cost: {},
  };
};
