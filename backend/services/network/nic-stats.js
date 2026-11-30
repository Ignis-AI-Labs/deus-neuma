// NIC STATS — per-interface byte, packet, error, and drop counters from /proc/net/dev
// paired with interface addresses from os.networkInterfaces().
//
// Gives the operator and CSO true wire-level visibility into how much data is leaving
// or entering every network interface (NIC, Wi-Fi, Tailscale, WireGuard, loopback).
// Pure parser (`parseProcNetDev`) + thin impure reader (`readNicStats`).

import fs from 'node:fs/promises';
import os from 'node:os';

/**
 * pure — parse `/proc/net/dev` text into per-interface counter rows.
 * Format: `iface: rxBytes rxPackets rxErr rxDrop rxFifo rxFrame rxCompressed rxMulticast txBytes txPackets txErr txDrop ...`
 * @param {string} text
 * @returns {Array<{name: string, rxBytes: number, rxPackets: number, rxErr: number, rxDrop: number, txBytes: number, txPackets: number, txErr: number, txDrop: number}>}
 */
export const parseProcNetDev = (text) => String(text ?? '')
  .split(/\r?\n/)
  .map((line) => {
    const colon = line.indexOf(':');
    if (colon < 0) return null;
    const name = line.slice(0, colon).trim();
    if (!name || name === 'face' || name.startsWith('Inter-')) return null;
    const nums = line.slice(colon + 1).trim().split(/\s+/).map(Number);
    if (nums.length < 12 || nums.some((n) => !Number.isFinite(n))) return null;
    return {
      name,
      rxBytes: nums[0],
      rxPackets: nums[1],
      rxErr: nums[2],
      rxDrop: nums[3],
      txBytes: nums[8],
      txPackets: nums[9],
      txErr: nums[10],
      txDrop: nums[11],
    };
  })
  .filter(Boolean);

/**
 * impure — read live NIC counters and interface addresses. Never throws.
 * @returns {Promise<{read: boolean, why?: string, interfaces: object[], totalRxBytes: number, totalTxBytes: number}>}
 */
export const readNicStats = async () => {
  const osIfaces = os.networkInterfaces();
  if (process.platform !== 'linux') {
    const interfaces = Object.entries(osIfaces).map(([name, addrs]) => ({
      name,
      loopback: (addrs || []).some((a) => a.internal),
      addresses: (addrs || []).map((a) => a.address),
      rxBytes: null,
      txBytes: null,
    }));
    return { read: false, why: `byte counters require Linux /proc/net/dev (platform: ${process.platform})`, interfaces, totalRxBytes: 0, totalTxBytes: 0 };
  }
  try {
    const raw = await fs.readFile('/proc/net/dev', 'utf8');
    const parsed = parseProcNetDev(raw);
    const interfaces = parsed.map((row) => {
      const addrs = osIfaces[row.name] || [];
      return {
        ...row,
        loopback: row.name === 'lo' || addrs.some((a) => a.internal),
        tailnet: row.name.startsWith('tailscale'),
        addresses: addrs.map((a) => a.address),
      };
    });
    const external = interfaces.filter((i) => !i.loopback);
    return {
      read: true,
      interfaces,
      totalRxBytes: external.reduce((sum, i) => sum + i.rxBytes, 0),
      totalTxBytes: external.reduce((sum, i) => sum + i.txBytes, 0),
    };
  } catch (err) {
    return { read: false, why: err.message, interfaces: [], totalRxBytes: 0, totalTxBytes: 0 };
  }
};
