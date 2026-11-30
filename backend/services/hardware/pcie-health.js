// PCIE HEALTH & DISK STATS — real Linux hardware fault monitoring.
//
// Reads kernel-exposed PCIe Advanced Error Reporting (AER) sysfs counters
// (`/sys/bus/pci/devices/*/aer_dev_{correctable,nonfatal,fatal}`), PCIe link
// negotiation (`current_link_speed`/`width` vs `max_link_speed`/`width`), and
// `/proc/diskstats` block device I/O metrics.
//
// On hardware with marginal PCIe root ports (e.g., 00:06.0 preceding GPU Xid 79
// fall-off-the-bus hangs), rising AER correctable/nonfatal counts give early
// warning BEFORE a hard lockup. Pure parsers + thin impure readers & 30s watcher.

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileSecurityIncidentToServedHouses } from '../security/cso-wake.js';
import { createLogger } from '../logger.js';

const log = createLogger('Hardware.PcieHealth');
const PCI_DEVICES_DIR = '/sys/bus/pci/devices';
const WATCH_INTERVAL_MS = 30_000;
const PHYSICAL_DISK_RE = /^(nvme\d+n\d+|sd[a-z]+|vd[a-z]+|hd[a-z]+|mmcblk\d+)$/;

/**
 * pure — parse a single sysfs `aer_dev_{correctable,nonfatal,fatal}` file.
 * Lines look like `RxErr 2`, `BadTLP 0`, `TOTAL_ERR_COR 2`.
 * @param {string} text
 * @returns {{ total: number, counters: Record<string, number> }}
 */
export const parseAerCounters = (text) => {
  const counters = {};
  let explicitTotal = null;
  let sum = 0;
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const parts = line.trim().split(/\s+/);
    if (parts.length < 2) continue;
    const key = parts[0];
    const val = Number(parts[1]);
    if (!Number.isFinite(val)) continue;
    if (key.startsWith('TOTAL_ERR_')) explicitTotal = val;
    else {
      counters[key] = val;
      sum += val;
    }
  }
  return { total: explicitTotal !== null ? explicitTotal : sum, counters };
};

/**
 * pure — diff two PCIe AER snapshots and return alerts for any slot with rising errors.
 * Severity: fatalDelta > 0 → critical; nonfatalDelta > 0 or correctableDelta >= 5 → high;
 * correctableDelta > 0 → medium.
 * @param {Array<{slot: string, correctable?: {total: number}, nonfatal?: {total: number}, fatal?: {total: number}}>} prev
 * @param {Array<{slot: string, correctable?: {total: number}, nonfatal?: {total: number}, fatal?: {total: number}}>} next
 * @returns {{ alerts: Array<{slot: string, severity: 'critical'|'high'|'medium', correctableDelta: number, nonfatalDelta: number, fatalDelta: number, summary: string}> }}
 */
export const diffAerSnapshots = (prev = [], next = []) => {
  const bySlot = new Map(prev.map((d) => [d.slot, d]));
  const alerts = [];
  for (const cur of next) {
    const old = bySlot.get(cur.slot);
    if (!old) continue;
    const correctableDelta = Math.max(0, (cur.correctable?.total ?? 0) - (old.correctable?.total ?? 0));
    const nonfatalDelta = Math.max(0, (cur.nonfatal?.total ?? 0) - (old.nonfatal?.total ?? 0));
    const fatalDelta = Math.max(0, (cur.fatal?.total ?? 0) - (old.fatal?.total ?? 0));
    if (correctableDelta === 0 && nonfatalDelta === 0 && fatalDelta === 0) continue;
    const severity = fatalDelta > 0 ? 'critical' : (nonfatalDelta > 0 || correctableDelta >= 5 ? 'high' : 'medium');
    alerts.push({
      slot: cur.slot,
      severity,
      correctableDelta,
      nonfatalDelta,
      fatalDelta,
      summary: `PCIe ${cur.slot} AER errors rose (+${correctableDelta} correctable, +${nonfatalDelta} nonfatal, +${fatalDelta} fatal)`,
    });
  }
  return { alerts };
};

/**
 * pure — parse `/proc/diskstats` into structured block device I/O rows.
 * @param {string} text
 * @returns {Array<{major: number, minor: number, name: string, readsCompleted: number, readSectors: number, readMs: number, writesCompleted: number, writeSectors: number, writeMs: number, ioInProgress: number}>}
 */
export const parseDiskStats = (text) => String(text ?? '')
  .split(/\r?\n/)
  .map((line) => {
    const f = line.trim().split(/\s+/);
    if (f.length < 14) return null;
    const name = f[2];
    if (!PHYSICAL_DISK_RE.test(name)) return null;
    return {
      major: Number(f[0]),
      minor: Number(f[1]),
      name,
      readsCompleted: Number(f[3]),
      readSectors: Number(f[5]),
      readMs: Number(f[6]),
      writesCompleted: Number(f[7]),
      writeSectors: Number(f[9]),
      writeMs: Number(f[10]),
      ioInProgress: Number(f[11]),
    };
  })
  .filter(Boolean);

const readTrim = (file) => fs.readFile(file, 'utf8').then((s) => s.trim()).catch(() => null);

/**
 * impure — read PCIe AER counters and link negotiation across all `/sys/bus/pci/devices/*` entries.
 * Never throws.
 */
export const readPcieAer = async () => {
  const readAt = new Date().toISOString();
  if (process.platform !== 'linux') {
    return { readAt, read: false, why: `PCIe AER sysfs requires Linux (platform: ${process.platform})`, devices: [], totals: { correctable: 0, nonfatal: 0, fatal: 0 } };
  }
  try {
    const slots = (await fs.readdir(PCI_DEVICES_DIR)).sort();
    const devices = [];
    for (const slot of slots) {
      const base = path.join(PCI_DEVICES_DIR, slot);
      const [corRaw, nonfatalRaw, fatalRaw] = await Promise.all([
        readTrim(path.join(base, 'aer_dev_correctable')),
        readTrim(path.join(base, 'aer_dev_nonfatal')),
        readTrim(path.join(base, 'aer_dev_fatal')),
      ]);
      if (corRaw === null && nonfatalRaw === null && fatalRaw === null) continue;
      const [curSpeed, maxSpeed, curWidth, maxWidth] = await Promise.all([
        readTrim(path.join(base, 'current_link_speed')),
        readTrim(path.join(base, 'max_link_speed')),
        readTrim(path.join(base, 'current_link_width')),
        readTrim(path.join(base, 'max_link_width')),
      ]);
      const correctable = parseAerCounters(corRaw || '');
      const nonfatal = parseAerCounters(nonfatalRaw || '');
      const fatal = parseAerCounters(fatalRaw || '');
      const downgraded = Boolean(
        (curWidth && maxWidth && Number(curWidth) < Number(maxWidth))
        || (curSpeed && maxSpeed && curSpeed !== maxSpeed && !curSpeed.includes('Unknown')),
      );
      devices.push({
        slot,
        correctable,
        nonfatal,
        fatal,
        link: { currentSpeed: curSpeed, maxSpeed, currentWidth: curWidth ? Number(curWidth) : null, maxWidth: maxWidth ? Number(maxWidth) : null, downgraded },
      });
    }
    const totals = devices.reduce((acc, d) => ({
      correctable: acc.correctable + d.correctable.total,
      nonfatal: acc.nonfatal + d.nonfatal.total,
      fatal: acc.fatal + d.fatal.total,
    }), { correctable: 0, nonfatal: 0, fatal: 0 });
    return { readAt, read: true, devices, totals };
  } catch (err) {
    return { readAt, read: false, why: err.message, devices: [], totals: { correctable: 0, nonfatal: 0, fatal: 0 } };
  }
};

/**
 * impure — read physical disk I/O stats from `/proc/diskstats`. Never throws.
 */
export const readDiskStats = async () => {
  if (process.platform !== 'linux') return { read: false, disks: [] };
  try {
    const raw = await fs.readFile('/proc/diskstats', 'utf8');
    return { read: true, disks: parseDiskStats(raw) };
  } catch (err) {
    return { read: false, why: err.message, disks: [] };
  }
};

let latestAlerts = [];

/** Recent PCIe AER delta alerts recorded by the background fault watch. */
export const recentHardwareAlerts = () => [...latestAlerts];

/**
 * impure — poll PCIe AER counters every 30s and file a `'hardware'` threat + wake CSO
 * whenever AER errors rise (early warning before a GPU fall-off-the-bus / Xid 79 hang).
 * @returns {() => void} stop
 */
export const startHardwareFaultWatch = ({ intervalMs = WATCH_INTERVAL_MS, read = readPcieAer } = {}) => {
  let prev = null;
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      const snap = await read();
      if (!snap?.read) return;
      if (prev) {
        const { alerts } = diffAerSnapshots(prev, snap.devices);
        if (alerts.length) {
          latestAlerts = [...alerts.map((a) => ({ ...a, at: snap.readAt })), ...latestAlerts].slice(0, 50);
          for (const alert of alerts.filter((a) => a.severity === 'high' || a.severity === 'critical')) {
            log.warn('PCIe AER fault delta detected', alert);
            await fileSecurityIncidentToServedHouses({
              layer: 'hardware',
              source: 'hardware',
              externalId: `pcie-aer:${alert.slot}`,
              title: alert.summary,
              severity: alert.severity,
              summary: `${alert.summary}. Rising PCIe AER receiver/TLP errors precede GPU fall-off-the-bus (Xid 79) hard hangs.`,
              remedy: 'Pause heavy GPU workloads, check PCIe link speed/seating, and inspect dmesg for AER/Xid events.',
            });
          }
        }
      }
      prev = snap.devices;
    } catch (err) {
      log.warn('hardware fault watch tick failed', { error: err.message });
    } finally {
      busy = false;
    }
  };
  const timer = setInterval(tick, intervalMs);
  timer.unref?.();
  tick();
  return () => clearInterval(timer);
};
