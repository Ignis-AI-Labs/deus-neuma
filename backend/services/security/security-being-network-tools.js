// SECURITY BEING NETWORK & HARDWARE TOOLS — read-only tool formatters for the CSO
// (`security_network_map`, `security_network_history`, `security_hardware_health`).
//
// Split as a leaf module from security-being-tools.js to stay well under the 500-line
// size law and keep dependency flow acyclic (leaf ← orchestrator).

import { readNetwork } from '../network/network-watch.js';
import { readEvents, historyOf, auditOf } from '../network/network-log.js';
import { readMachineThermals } from '../machine-thermals.js';
import { readPcieAer, readDiskStats, recentHardwareAlerts } from '../hardware/pcie-health.js';

const fmtBytes = (n) => {
  const b = Number(n || 0);
  if (b >= 1024 * 1024) return `${(b / (1024 * 1024)).toFixed(2)} MiB`;
  if (b >= 1024) return `${(b / 1024).toFixed(1)} KiB`;
  return `${b} B`;
};

/** Execute `security_network_map`: live sockets, byte counters, NICs, firewall, and telemetry classification. impure. */
export const runSecurityNetworkMap = async () => {
  const net = await readNetwork();
  if (!net.measured) {
    return { summary: 'socket table unmeasured', content: `Network map unavailable: ${net.why}` };
  }
  const c = net.counts || {};
  const eg = net.egressSummary || {};
  const fw = net.firewall || {};
  const nics = net.nics?.interfaces?.filter((i) => !i.loopback) || [];
  const switchesOn = (net.selfRunning || []).filter((s) => s.control === 'switch' && s.on === true).map((s) => s.id);
  const topTalkers = (eg.topExternalTalkers || []).slice(0, 15).map((t) =>
    `- [${t.risk}/${t.category}] ${t.process}(pid ${t.pid ?? '?'}) → ${t.address}:${t.port}/${t.proto} · sent ${fmtBytes(t.bytesSent)} recv ${fmtBytes(t.bytesReceived)} · ${t.canSilenceWithoutStopping ? 'silencable' : 'core-service'} — ${t.shutoffHint}`);
  const openListeners = (net.listening || []).filter((l) => l.reach !== 'machine' && l.reach !== 'firewalled').slice(0, 15).map((l) =>
    `- ${l.proto} ${l.address}:${l.port} (${l.reach}) ${l.process || 'unknown'}${l.owner ? ` [${l.owner}]` : ''}`);
  const content = [
    `Network map at ${net.readAt}:`,
    `Firewall: ${fw.read ? `${fw.backend || 'firewalld'} (${fw.zones?.length || 0} zone(s))` : `unread (${fw.why || 'unknown'})`} · tailnet ${fw.tailnet ? 'UP' : 'off'}.`,
    `Counts: ${c.leaving || 0} internet outbound (${c.leavingOurs || 0} platform, ${c.leavingThirdParty || 0} third-party, ${c.telemetryDaemons || 0} telemetry daemon(s)) · ${c.inFromOutside || 0} inbound from outside · ${c.open || 0} open port(s) beyond machine.`,
    `Live outbound volume: sent ${fmtBytes(c.bytesSent)} · recv ${fmtBytes(c.bytesReceived)}.`,
    `Platform switches currently ON: ${switchesOn.length ? switchesOn.join(', ') : 'none (all switched connections quiet)'}.`,
    nics.length ? `NIC counters:\n${nics.map((n) => `- ${n.name} (${n.addresses.join(', ') || 'no ip'}): tx ${fmtBytes(n.txBytes)} / rx ${fmtBytes(n.rxBytes)} · drops tx=${n.txDrop} rx=${n.rxDrop}`).join('\n')}` : 'NIC counters: unavailable.',
    topTalkers.length ? `Top external talkers:\n${topTalkers.join('\n')}` : 'External talkers: none.',
    openListeners.length ? `Reachable open ports:\n${openListeners.join('\n')}` : 'Reachable open ports beyond loopback/firewall: none.',
  ].join('\n');
  return { summary: `${c.leaving || 0} external out (${c.telemetryDaemons || 0} telemetry daemons), ${c.open || 0} open`, content };
};

/** Execute `security_network_history`: recent connection history & audited anomalies. impure. */
export const runSecurityNetworkHistory = async ({ days = 2, limit = 30 } = {}) => {
  const safeDays = Math.min(Math.max(Number(days) || 2, 1), 14);
  const safeLimit = Math.min(Math.max(Number(limit) || 30, 1), 100);
  const events = await readEvents({ days: safeDays });
  const history = historyOf(events);
  const audit = auditOf(history);
  const content = [
    `Network history (${safeDays} day(s)): ${history.length} conversation(s), ${audit.length} audited finding(s).`,
    audit.length
      ? `Audited findings (top ${Math.min(audit.length, safeLimit)}):\n${audit.slice(0, safeLimit).map((a) => `- [${a.weight}] ${a.kind} (x${a.times}, last ${a.lastAt}): ${a.what}`).join('\n')}`
      : 'Audited findings: none.',
  ].join('\n');
  return { summary: `${audit.length} audited network finding(s) in ${safeDays}d`, content };
};

/** Execute `security_hardware_health`: multi-GPU thermals, PCIe AER counters/alerts, and disk I/O stats. impure. */
export const runSecurityHardwareHealth = async () => {
  const [thermals, pcie, disks] = await Promise.all([
    readMachineThermals().catch(() => null),
    readPcieAer(),
    readDiskStats(),
  ]);
  const alerts = recentHardwareAlerts();
  const gpus = thermals?.gpus?.length ? thermals.gpus : (thermals?.gpu ? [thermals.gpu] : []);
  const aerHot = (pcie.devices || []).filter((d) => d.correctable.total > 0 || d.nonfatal.total > 0 || d.fatal.total > 0 || d.link?.downgraded);
  const content = [
    `Hardware health at ${pcie.readAt}:`,
    gpus.length
      ? `GPUs (${gpus.length}):\n${gpus.map((g, i) => `- GPU ${i} ${g.name || 'GPU'}: ${g.tempC ?? '?'}°C · util ${g.utilPct ?? '?'}% · VRAM ${g.vramUsedMiB ?? '?'}/${g.vramTotalMiB ?? '?'} MiB · ${g.powerW ?? '?'}W`).join('\n')}`
      : 'GPUs: none detected or nvidia-smi unavailable.',
    thermals?.cpu ? `CPU: ${thermals.cpu.tempC ?? '?'}°C · load ${thermals.cpu.load1m ?? '?'}` : null,
    pcie.read
      ? `PCIe AER (${pcie.devices.length} device(s)): totals correctable=${pcie.totals.correctable}, nonfatal=${pcie.totals.nonfatal}, fatal=${pcie.totals.fatal}.`
      : `PCIe AER: unavailable (${pcie.why || 'unknown'}).`,
    aerHot.length ? `PCIe devices with non-zero AER or link downgrade:\n${aerHot.map((d) => `- ${d.slot}: cor=${d.correctable.total} nonfatal=${d.nonfatal.total} fatal=${d.fatal.total} link=${d.link.currentSpeed || '?'} x${d.link.currentWidth || '?'} (max ${d.link.maxSpeed || '?'} x${d.link.maxWidth || '?'})`).join('\n')}` : 'PCIe AER errors: all zero.',
    alerts.length ? `Recent rising AER alerts:\n${alerts.slice(0, 10).map((a) => `- [${a.severity}] ${a.at}: ${a.summary}`).join('\n')}` : 'Recent rising AER alerts: none.',
    disks.read && disks.disks.length
      ? `Disks (${disks.disks.length}):\n${disks.disks.map((d) => `- ${d.name}: read ${d.readsCompleted} ops (${d.readSectors} sectors), write ${d.writesCompleted} ops (${d.writeSectors} sectors), in-flight=${d.ioInProgress}`).join('\n')}`
      : 'Disks: unavailable.',
  ].filter(Boolean).join('\n');
  return { summary: `${gpus.length} GPU(s), PCIe AER cor=${pcie.totals.correctable}/nf=${pcie.totals.nonfatal}/f=${pcie.totals.fatal}`, content };
};
