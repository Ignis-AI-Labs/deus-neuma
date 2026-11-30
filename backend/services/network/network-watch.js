// THE NETWORK WATCH — every connection this machine holds right now, read as it is: what is going OUT, what came
// IN, what is LISTENING, by which program, to which address.
//
// Design note, 2026-11-22: […]
//
// What it reads: the machine's own socket table (`ss`, the kernel's list — the same one host-probe.js reads for
// what is listening), so it shows what IS connected, not what a program says it does. Each connection is placed by
// WHERE its other end is:
//   this machine   loopback: a program here talking to a program here; nothing leaves
//   your tailnet   only your own devices reach it
//   your network   a private address on your LAN (the router, another computer in the room)
//   the internet   a public address: this is what leaves
// and by WHOSE it is: the platform's own (this desk, its engine, its sidecars — by process and by the ports the
// platform owns) or another program's on the machine (a browser, an editor), which is shown apart so the platform's
// own traffic is never lost among it.
// No name is looked up for an address: asking would itself be a connection going out. The address is shown as it is.
// Beside what is connected stands what MAY connect by itself: the platform's own list of self-running connections
// (connections/connection-switches.js), each on or off.
// A machine whose socket table cannot be read says so; it never reports a network it did not measure.
// The reading of the table is PURE; the watch is impure (one command, the switches).

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import process from 'node:process';
import { bindScope } from '../security/host-probe.js';
import { readPlatformPorts, portOwner } from '../security/platform-ports.js';
import { connectionStates } from '../connections/connection-switches.js';
import { openReach, readFirewall } from './firewall-read.js';
import { readNicStats } from './nic-stats.js';
import { classifyOutboundRow, summarizeThirdPartyEgress } from './telemetry-classifier.js';
import { createLogger } from '../logger.js';

const log = createLogger('NetworkWatch');
const execFileP = promisify(execFile);
const COMMAND_TIMEOUT_MS = 8000;

// pure — "192.168.1.5:443", "[2001:db8::1]:443", "*:80", "192.168.1.5%wlan0:68" → {address, port}.
const endOf = (text) => {
  const at = String(text ?? '').lastIndexOf(':');
  if (at < 0) return { address: String(text ?? ''), port: null };
  const port = Number(text.slice(at + 1));
  return { address: text.slice(0, at).split('%')[0].replace(/^\[|\]$/g, ''), port: Number.isInteger(port) ? port : null };
};
/** pure — a port the kernel hands out for a program's own outgoing sockets (Linux's ip_local_port_range, 32768–60999). */
export const passingPort = (port) => Number.isInteger(port) && port >= 32768 && port <= 60999;
const MULTICAST_V4 = (a) => { const first = Number(a.split('.')[0]); return a.split('.').length === 4 && first >= 224 && first <= 239; };
const PRIVATE_V4 = (a) => { const o = a.split('.').map(Number); return o.length === 4 && (o[0] === 10 || (o[0] === 172 && o[1] >= 16 && o[1] <= 31) || (o[0] === 192 && o[1] === 168) || (o[0] === 169 && o[1] === 254)); };

/**
 * pure — where an address is, as the operator would say it.
 * @returns {'machine'|'tailnet'|'lan'|'internet'|'any'}
 */
export const placeOf = (address) => {
  const a = String(address ?? '').replace(/^::ffff:/, '').toLowerCase();
  if (a === '*' || a === '0.0.0.0' || a === '::' || a === '') return 'any';
  const scope = bindScope(a);
  if (scope === 'loopback') return 'machine';
  if (scope === 'tailnet') return 'tailnet';
  // A private address, or one only this network segment hears (multicast: device discovery), never leaves the room.
  if (PRIVATE_V4(a) || MULTICAST_V4(a) || /^(fe80|fc|fd|ff)[0-9a-f]*:/.test(a)) return 'lan';
  return 'internet';
};

/**
 * pure — `ss -H -t -u -n -p -a -i` lines → sockets with per-socket byte counters.
 * Continuation lines (indented) carry TCP info like `bytes_sent:8192 bytes_received:65536`.
 * A socket another user owns carries no users:(…): process and pid are null.
 * @returns {Array<{proto: string, state: string, local: {address, port}, peer: {address, port}, process: ?string, pid: ?number, bytesSent: number, bytesReceived: number}>}
 */
export const parseSockets = (text) => {
  const out = [];
  for (const line of String(text ?? '').split('\n')) {
    if (!line.trim()) continue;
    // Indented continuation line from `ss -i`: attach byte counters to the preceding socket.
    if (/^\s/.test(line) && out.length > 0) {
      const prev = out[out.length - 1];
      const sent = /\bbytes_sent:(\d+)/.exec(line);
      const acked = /\bbytes_acked:(\d+)/.exec(line);
      const recv = /\bbytes_received:(\d+)/.exec(line);
      if (sent) prev.bytesSent = Number(sent[1]);
      else if (acked && prev.bytesSent === 0) prev.bytesSent = Number(acked[1]);
      if (recv) prev.bytesReceived = Number(recv[1]);
      continue;
    }
    const cells = line.trim().split(/\s+/);
    if (cells.length < 6 || !/^(tcp|udp)$/.test(cells[0])) continue;
    const who = /users:\(\("([^"]+)",pid=(\d+)/.exec(line);
    out.push({
      proto: cells[0], state: cells[1], local: endOf(cells[4]), peer: endOf(cells[5]),
      process: who ? who[1] : null, pid: who ? Number(who[2]) : null,
      bytesSent: 0, bytesReceived: 0,
    });
  }
  return out;
};

/**
 * pure — the network as the operator reads it.
 * @param {object[]} sockets - parseSockets' answer
 * @param {{ports?: object[], pids?: Set<number>, firewall?: object}} platform - ports: the platform's own port registry · pids:
 *   its own processes · firewall: readFirewall's answer — an open port's reach is what the firewall admits (firewall-read.js)
 * @returns {{listening: object[], out: object[], in: object[], counts: object, egressSummary: object}}
 */
export const networkOf = (sockets, { ports = [], pids = new Set(), firewall = null } = {}) => {
  const listens = sockets.filter((s) => s.state === 'LISTEN' || (s.proto === 'udp' && s.state === 'UNCONN'));
  const open = new Set(listens.map((s) => `${s.proto}:${s.local.port}`));
  const oursLocal = (s, localPort) => Boolean((s.pid && pids.has(s.pid)) || portOwner(ports, localPort));
  const oursPidOnly = (s) => Boolean(s.pid && pids.has(s.pid));
  const listening = listens.map((s) => ({ proto: s.proto, address: s.local.address, port: s.local.port, reach: openReach({ place: placeOf(s.local.address), proto: s.proto, port: s.local.port }, firewall), process: s.process, pid: s.pid, owner: portOwner(ports, s.local.port), ours: oursLocal(s, s.local.port) }))
    .sort((a, b) => Number(b.ours) - Number(a.ours) || a.port - b.port);
  // One line a program and a far end: twenty sockets to one address are one conversation, counted + bytes summed.
  const group = (rows) => {
    const by = new Map();
    for (const r of rows) {
      const k = `${r.process}|${r.pid}|${r.address}|${r.port}|${r.proto}`;
      const g = by.get(k) ?? { ...r, sockets: 0, bytesSent: 0, bytesReceived: 0 };
      g.sockets += 1;
      g.bytesSent += Number(r.bytesSent ?? 0) || 0;
      g.bytesReceived += Number(r.bytesReceived ?? 0) || 0;
      by.set(k, g);
    }
    return [...by.values()];
  };
  const order = { internet: 0, lan: 1, tailnet: 2, machine: 3, any: 4 };
  const sorted = (rows) => group(rows).sort((a, b) => order[a.place] - order[b.place] || Number(b.ours) - Number(a.ours) || b.bytesSent - a.bytesSent || String(a.process).localeCompare(String(b.process)) || String(a.address).localeCompare(String(b.address)));
  const live = sockets.filter((s) => s.state === 'ESTAB' && s.peer.port);
  // It came IN when its own end is a port something here listens on; otherwise this machine reached out. UDP has no
  // handshake: a program's own socket on a passing (ephemeral) port that exchanges packets with a server reached out —
  // only a fixed UDP port can be said to have been come in to.
  const cameIn = (s) => open.has(`${s.proto}:${s.local.port}`) && !(s.proto === 'udp' && passingPort(s.local.port));
  // Outbound sockets NEVER match remote peer.port against our local platform ports: only a platform PID owns outbound traffic.
  const row = (s, inward) => ({
    proto: s.proto, process: s.process, pid: s.pid, address: s.peer.address,
    port: inward ? s.local.port : s.peer.port,
    place: placeOf(s.peer.address),
    owner: inward ? portOwner(ports, s.local.port) : null,
    ours: inward ? oursLocal(s, s.local.port) : oursPidOnly(s),
    bytesSent: Number(s.bytesSent ?? 0) || 0,
    bytesReceived: Number(s.bytesReceived ?? 0) || 0,
  });
  const out = sorted(live.filter((s) => !cameIn(s)).map((s) => row(s, false)))
    .map((r) => ({ ...r, classification: classifyOutboundRow(r) }));
  const inward = sorted(live.filter(cameIn).map((s) => row(s, true)));
  const leaving = out.filter((r) => r.place === 'internet');
  const egressSummary = summarizeThirdPartyEgress(out);
  return {
    listening, out, in: inward, egressSummary,
    counts: {
      leaving: leaving.length, leavingOurs: leaving.filter((r) => r.ours).length,
      leavingThirdParty: leaving.filter((r) => !r.ours).length,
      telemetryDaemons: egressSummary.telemetryDaemonCount,
      addresses: new Set(leaving.map((r) => r.address)).size,
      bytesSent: egressSummary.totalBytesSent,
      bytesReceived: egressSummary.totalBytesReceived,
      lan: out.filter((r) => r.place === 'lan').length, onMachine: out.filter((r) => r.place === 'machine').length + inward.filter((r) => r.place === 'machine').length,
      inFromOutside: inward.filter((r) => r.place !== 'machine').length,
      // Open = reachable from beyond this machine as the firewall says; a port it admits no one to is not.
      open: listening.filter((l) => l.reach !== 'machine' && l.reach !== 'firewalled').length, listening: listening.length,
    },
  };
};

// impure — this desk's own processes: itself, what started it, and what it started.
const platformPids = async () => {
  const pids = new Set([process.pid, process.ppid].filter(Boolean));
  try {
    const { stdout } = await execFileP('ps', ['-eo', 'pid=,ppid='], { timeout: COMMAND_TIMEOUT_MS });
    const rows = stdout.split('\n').map((l) => l.trim().split(/\s+/).map(Number)).filter((r) => r.length === 2 && r.every(Number.isInteger));
    // Children of the desk, to any depth; and the shell around it (its parent's other children are the app's own windows).
    for (let grew = true; grew;) { grew = false; for (const [pid, ppid] of rows) if (pids.has(ppid) && !pids.has(pid)) { pids.add(pid); grew = true; } }
  } catch { /* the two it knows by itself stand */ }
  return pids;
};

/**
 * The network, read now. Never throws.
 * @returns {Promise<{readAt: string, measured: boolean, why?: string, listening: object[], out: object[], in: object[], counts: object, selfRunning: object[]}>}
 */
export const readNetwork = async () => {
  const readAt = new Date().toISOString();
  const selfRunning = (await connectionStates().catch(() => [])).map((c) => ({ id: c.id, name: c.name, to: c.to, when: c.when, sends: c.sends, control: c.control, on: c.on ?? null }));
  if (process.platform !== 'linux') return { readAt, measured: false, why: `the socket table is read on Linux today; on ${process.platform} this watch is not built yet`, listening: [], out: [], in: [], counts: {}, selfRunning };
  try {
    const [{ stdout }, pids, firewall, nics] = await Promise.all([
      execFileP('ss', ['-H', '-t', '-u', '-n', '-p', '-a', '-i'], { timeout: COMMAND_TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024 }),
      platformPids(),
      readFirewall(),
      readNicStats(),
    ]);
    // What the firewall admits stands beside the table, so a reader sees why a port reads as it does.
    const firewallSeen = { read: firewall.read, backend: firewall.backend ?? null, why: firewall.why ?? null, tailnet: firewall.tailnet, zones: firewall.zones.map(({ name, interfaces, services, ports }) => ({ name, interfaces, services, ports })) };
    return { readAt, measured: true, ...networkOf(parseSockets(stdout), { ports: readPlatformPorts(), pids, firewall }), firewall: firewallSeen, nics, selfRunning };
  } catch (err) {
    log.warn('The socket table could not be read', { error: err.message });
    return { readAt, measured: false, why: `the machine's socket table could not be read (${err.code === 'ENOENT' ? 'the ss command is not installed' : err.message})`, listening: [], out: [], in: [], counts: {}, selfRunning };
  }
};
