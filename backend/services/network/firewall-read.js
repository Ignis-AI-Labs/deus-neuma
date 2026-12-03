// THE FIREWALL'S WORD — who can actually reach a port this machine holds open.
//
// A socket bound to every address (0.0.0.0, ::) is only as open as the firewall lets it be. The watch used to read the
// bind address alone, and on 2026-11-28 it flagged 8,748 of Discord's outgoing QUIC sockets (UDP, ~5 seconds each) as
// […] while the machine's firewall (zone public: ssh and dhcpv6-client only)
// admitted no one to any of them. Founder: […] So the reach of an open port is what the firewall says:
//   machine     bound to loopback: only this machine
//   firewalled  bound beyond, but the firewall admits no one from any network to it
//   tailnet     the firewall admits no one, but the tailnet's own interface (Tailscale admits your devices) reaches it
//   lan         a firewall zone on a network interface admits it: your network can reach it (and the internet, if a
//               router forwards it there — that the machine cannot see)
//   any         the firewall could not be read: the bind address is all that is known, and it is said as such
// Reading firewalld needs no root (firewall-cmd's queries). The decision is PURE; the reading is impure.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';

const execFileP = promisify(execFile);
const TIMEOUT_MS = 4000;
const KEEP_MS = 60_000;

/**
 * pure — does a firewall zone on a network interface admit this protocol and port?
 * @param {{read: boolean, zones?: Array<{interfaces: string[], target: string, ports: string[]}>}} firewall
 * @param {string} proto 'tcp' | 'udp'
 * @param {number} port
 * @returns {boolean}
 */
export const firewallAdmits = (firewall, proto, port) => (firewall?.zones ?? []).some((zone) =>
  zone.interfaces.length > 0 && (zone.target === 'ACCEPT' || zone.ports.some((p) => {
    const m = /^(\d+)(?:-(\d+))?\/(tcp|udp)$/.exec(p);
    return Boolean(m) && m[3] === proto && port >= Number(m[1]) && port <= Number(m[2] ?? m[1]);
  })));

/**
 * pure — the reach of an open port, by where it is bound and what the firewall admits.
 * @param {{place: string, proto: string, port: number}} open - place as the watch's placeOf reads the bind address
 * @param {?object} firewall - readFirewall's answer
 * @returns {'machine'|'firewalled'|'tailnet'|'lan'|'any'|string}
 */
export const openReach = ({ place, proto, port }, firewall) => {
  if (place === 'machine') return 'machine';
  if (!firewall?.read) return place;
  if (place === 'tailnet') return 'tailnet';
  if (firewallAdmits(firewall, proto, port)) return place === 'any' ? 'lan' : place;
  return place === 'any' && firewall.tailnet ? 'tailnet' : 'firewalled';
};

// impure — run a read-only firewall probe command; null when unavailable or unprivileged.
const runCmd = async (bin, args) => {
  try { return (await execFileP(bin, args, { timeout: TIMEOUT_MS })).stdout.trim(); } catch { return null; }
};
const ask = (...args) => runCmd('firewall-cmd', args);
const words = (text) => String(text ?? '').split(/\s+/).filter(Boolean);

/**
 * pure — parse `nft list ruleset` output for inbound input-hook policy & allowed ports.
 * @param {string} text
 * @returns {{ active: boolean, defaultInbound: 'accept'|'drop'|'unknown', ports: Set<string>, zones: object[] }}
 */
export const parseNftRuleset = (text) => {
  const src = String(text ?? '');
  const ports = new Set();
  if (!/hook\s+input\b/i.test(src)) return { active: false, defaultInbound: 'unknown', ports, zones: [] };
  const policyMatch = /hook\s+input[^}]*\bpolicy\s+(accept|drop)/i.exec(src);
  const defaultInbound = policyMatch ? policyMatch[1].toLowerCase() : 'unknown';
  const re = /\b(tcp|udp)\s+dport\s+(?:\{\s*([^}]+)\s*\}|(\d+(?:-\d+)?))\s+accept\b/gi;
  for (const m of src.matchAll(re)) {
    const proto = m[1].toLowerCase();
    const list = (m[2] || m[3] || '').split(',').map((s) => s.trim()).filter(Boolean);
    for (const item of list) ports.add(`${proto}/${item}`);
  }
  const zonePorts = [...ports].map((p) => { const [pr, num] = p.split('/'); return `${num}/${pr}`; });
  const zones = [{ name: 'nftables-input', interfaces: ['*'], services: [], ports: zonePorts, target: defaultInbound === 'accept' ? 'ACCEPT' : 'DROP' }];
  return { active: true, defaultInbound, ports, zones };
};

/**
 * pure — parse `ufw status` / `ufw status verbose` output.
 * @param {string} text
 * @returns {{ active: boolean, defaultInbound: 'accept'|'drop'|'unknown', ports: Set<string>, zones: object[] }}
 */
export const parseUfwStatus = (text) => {
  const src = String(text ?? '');
  const active = /^Status:\s+active\b/mi.test(src);
  const ports = new Set();
  if (!active) return { active: false, defaultInbound: 'unknown', ports, zones: [] };
  const defMatch = /Default:\s+(allow|deny|reject)\s+\(incoming\)/i.exec(src);
  const defaultInbound = defMatch ? (defMatch[1].toLowerCase() === 'allow' ? 'accept' : 'drop') : 'drop';
  for (const line of src.split(/\r?\n/)) {
    const m = /^(\d+(?::\d+)?)(?:\/(tcp|udp))?\s+ALLOW\s+IN\b/i.exec(line.trim());
    if (!m) continue;
    const range = m[1].replace(':', '-');
    if (m[2]) ports.add(`${m[2].toLowerCase()}/${range}`);
    else { ports.add(`tcp/${range}`); ports.add(`udp/${range}`); }
  }
  const zonePorts = [...ports].map((p) => { const [pr, num] = p.split('/'); return `${num}/${pr}`; });
  const zones = [{ name: 'ufw', interfaces: ['*'], services: [], ports: zonePorts, target: defaultInbound === 'accept' ? 'ACCEPT' : 'DROP' }];
  return { active: true, defaultInbound, ports, zones };
};

/**
 * pure — parse `iptables -S INPUT` rules.
 * @param {string} text
 * @returns {{ active: boolean, defaultInbound: 'accept'|'drop'|'unknown', ports: Set<string>, zones: object[] }}
 */
export const parseIptablesRules = (text) => {
  const src = String(text ?? '');
  const ports = new Set();
  const pol = /^-P\s+INPUT\s+(ACCEPT|DROP|REJECT)\b/m.exec(src);
  if (!pol) return { active: false, defaultInbound: 'unknown', ports, zones: [] };
  const defaultInbound = pol[1] === 'ACCEPT' ? 'accept' : 'drop';
  for (const line of src.split(/\r?\n/)) {
    if (!/^-A\s+INPUT\b/.test(line) || !/-j\s+ACCEPT\b/.test(line)) continue;
    const proto = /-p\s+(tcp|udp)\b/.exec(line)?.[1];
    const dport = /--dport\s+(\d+(?::\d+)?)/.exec(line)?.[1];
    if (proto && dport) ports.add(`${proto}/${dport.replace(':', '-')}`);
  }
  const zonePorts = [...ports].map((p) => { const [pr, num] = p.split('/'); return `${num}/${pr}`; });
  const zones = [{ name: 'iptables-input', interfaces: ['*'], services: [], ports: zonePorts, target: defaultInbound === 'accept' ? 'ACCEPT' : 'DROP' }];
  return { active: true, defaultInbound, ports, zones };
};

let kept = null;

/**
 * impure — read active host firewall state (firewalld → nftables → ufw → iptables). Kept for a minute. Never throws.
 * @returns {Promise<{read: boolean, backend?: string, why?: string, zones: object[], tailnet: boolean, at: string}>}
 */
export const readFirewall = async ({ now = Date.now() } = {}) => {
  if (kept && now - kept.ms < KEEP_MS) return kept.value;
  const tailnet = fs.existsSync('/sys/class/net/tailscale0');
  const at = new Date(now).toISOString();
  const state = await ask('--state');
  if (state !== 'running') {
    const nftRaw = await runCmd('nft', ['list', 'ruleset']);
    const nft = parseNftRuleset(nftRaw);
    if (nft.active) {
      const value = { read: true, backend: 'nftables', zones: nft.zones, tailnet, at };
      kept = { ms: now, value };
      return value;
    }
    const ufwRaw = await runCmd('ufw', ['status', 'verbose']);
    const ufw = parseUfwStatus(ufwRaw);
    if (ufw.active) {
      const value = { read: true, backend: 'ufw', zones: ufw.zones, tailnet, at };
      kept = { ms: now, value };
      return value;
    }
    const iptRaw = await runCmd('iptables', ['-S', 'INPUT']);
    const ipt = parseIptablesRules(iptRaw);
    if (ipt.active) {
      const value = { read: true, backend: 'iptables', zones: ipt.zones, tailnet, at };
      kept = { ms: now, value };
      return value;
    }
    const value = { read: false, backend: 'none', why: state === null ? 'no readable firewall active (checked firewalld, nftables, ufw, iptables)' : `firewalld is ${state}`, zones: [], tailnet, at };
    kept = { ms: now, value };
    return value;
  }
  const active = await ask('--get-active-zones');
  const names = String(active ?? '').split('\n').filter((l) => l && !/^\s/.test(l)).map((l) => l.replace(/\s*\(.*\)\s*$/, '').trim());
  const serviceCache = new Map();
  const portsOfService = async (name) => {
    if (!serviceCache.has(name)) {
      const info = await ask(`--info-service=${name}`);
      serviceCache.set(name, words(/^\s*ports:\s*(.*)$/m.exec(info ?? '')?.[1]));
    }
    return serviceCache.get(name);
  };
  const zones = [];
  for (const name of names) {
    const [interfaces, services, ports, target] = await Promise.all([
      ask(`--zone=${name}`, '--list-interfaces'), ask(`--zone=${name}`, '--list-services'),
      ask(`--zone=${name}`, '--list-ports'), ask('--permanent', `--zone=${name}`, '--get-target'),
    ]);
    const servicePorts = (await Promise.all(words(services).map(portsOfService))).flat();
    zones.push({ name, interfaces: words(interfaces), services: words(services), ports: [...words(ports), ...servicePorts], target: target ?? 'default' });
  }
  const value = { read: true, backend: 'firewalld', zones, tailnet, at };
  kept = { ms: now, value };
  return value;
};
