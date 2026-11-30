// EGRESS CONTROL — two safe, operator-controlled ways to stop unwanted outbound telemetry:
//   1. Immediate same-UID user-process control (`controlUserProcess`): SIGSTOP (pause),
//      SIGCONT (resume), or SIGTERM (stop) with strict PID + startedAtMs identity verification
//      and an absolute refusal to signal Neuma itself or any ancestor process.
//   2. Inspectable, reversible OS firewall & hosts block recipes (`buildBlockRecipes`) for
//      nftables, firewalld, and /etc/hosts, plus explicit operator-confirmed `pkexec` apply
//      (`applyFirewallBlock`) with zero shell interpolation and strict IP/port validation.
//
// Agents can inspect recipes and recommend blocks; only the install owner triggers execution.

import net from 'node:net';
import process from 'node:process';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { describeProcess, ancestorsOf } from '../security/tripwire/reader-finder.js';
import { createLogger } from '../logger.js';

const log = createLogger('EgressControl');
const execFileP = promisify(execFile);

const HOSTNAME_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;
const PROTOS = new Set(['tcp', 'udp']);
const ACTIONS = Object.freeze({ pause: 'SIGSTOP', resume: 'SIGCONT', stop: 'SIGTERM' });
const START_DRIFT_MS = 1500;
const NFT_TABLE = 'neuma_egress';
const NFT_CHAIN = 'output_block';

// pure — true if IP is loopback (never allow blocking loopback — would brick local IPC).
const isLoopbackIp = (ip) => {
  const s = String(ip || '').trim().toLowerCase();
  return s === '::1' || s === '127.0.0.1' || s.startsWith('127.') || s === '::ffff:127.0.0.1';
};

/**
 * pure — generate inspectable, copy-ready, reversible block & rollback commands for
 * nftables, firewalld, and /etc/hosts. Strictly validates IP, port, proto, and hostname.
 * @param {{ ip: string, port?: number|null, proto?: 'tcp'|'udp', process?: string, hostname?: string }} target
 */
export const buildBlockRecipes = ({ ip, port = null, proto = 'tcp', process: procName = '', hostname = '' } = {}) => {
  const cleanIp = String(ip || '').trim();
  const ipVer = net.isIP(cleanIp);
  if (!ipVer) return { ok: false, error: 'valid IPv4 or IPv6 address is required' };
  if (isLoopbackIp(cleanIp)) return { ok: false, error: 'refusing to generate block rule for loopback address' };

  const cleanProto = String(proto || 'tcp').toLowerCase();
  if (!PROTOS.has(cleanProto)) return { ok: false, error: 'proto must be tcp or udp' };

  let cleanPort = null;
  if (port !== null && port !== undefined && port !== '') {
    const p = Number(port);
    if (!Number.isInteger(p) || p < 1 || p > 65535) return { ok: false, error: 'port must be 1..65535' };
    cleanPort = p;
  }

  const family = ipVer === 6 ? 'ip6' : 'ip';
  const fwFamily = ipVer === 6 ? 'ipv6' : 'ipv4';
  const comment = `neuma-block-${String(procName || 'egress').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24)}`;
  const portClause = cleanPort ? ` ${cleanProto} dport ${cleanPort}` : '';

  const nftSetup = `sudo nft add table inet ${NFT_TABLE} && sudo nft "add chain inet ${NFT_TABLE} ${NFT_CHAIN} { type filter hook output priority 0; policy accept; }"`;
  const nftApply = `${nftSetup} && sudo nft add rule inet ${NFT_TABLE} ${NFT_CHAIN} ${family} daddr ${cleanIp}${portClause} reject comment "${comment}"`;
  const nftRollback = `sudo nft delete table inet ${NFT_TABLE}`;

  const fwRichRule = cleanPort
    ? `rule family="${fwFamily}" destination address="${cleanIp}" port port="${cleanPort}" protocol="${cleanProto}" reject`
    : `rule family="${fwFamily}" destination address="${cleanIp}" reject`;
  const firewalldApply = `sudo firewall-cmd --add-rich-rule='${fwRichRule}'`;
  const firewalldRollback = `sudo firewall-cmd --remove-rich-rule='${fwRichRule}'`;

  let hosts = null;
  const cleanHost = String(hostname || '').trim().toLowerCase();
  if (cleanHost && HOSTNAME_RE.test(cleanHost)) {
    hosts = {
      line: `0.0.0.0 ${cleanHost} # ${comment}`,
      apply: `echo "0.0.0.0 ${cleanHost} # ${comment}" | sudo tee -a /etc/hosts`,
      rollback: `sudo sed -i '/# ${comment}$/d' /etc/hosts`,
    };
  }

  return {
    ok: true,
    target: { ip: cleanIp, family: fwFamily, port: cleanPort, proto: cleanProto, process: procName || null },
    nft: { table: NFT_TABLE, chain: NFT_CHAIN, apply: nftApply, rollback: nftRollback },
    firewalld: { richRule: fwRichRule, apply: firewalldApply, rollback: firewalldRollback },
    hosts,
  };
};

/**
 * impure — pause (SIGSTOP), resume (SIGCONT), or terminate (SIGTERM) a same-UID user process.
 * Refuses Neuma itself, any ancestor process, PID <= 1, or a recycled PID whose start time shifted.
 * @param {{ pid: number, startedAtMs?: number|null, action: 'pause'|'resume'|'stop' }} req
 */
export const controlUserProcess = async ({ pid, startedAtMs = null, action } = {}) => {
  const targetPid = Number(pid);
  if (!Number.isInteger(targetPid) || targetPid <= 1) {
    return { ok: false, error: 'invalid pid' };
  }
  const sig = ACTIONS[action];
  if (!sig) return { ok: false, error: `action must be one of: ${Object.keys(ACTIONS).join(', ')}` };

  // Never allow signaling ourselves, our parent, or any ancestor up to PID 1.
  const myAncestors = new Set([process.pid, process.ppid, ...(await ancestorsOf(process.pid).catch(() => []))]);
  if (myAncestors.has(targetPid)) {
    return { ok: false, error: 'refusing to signal Neuma or an ancestor process' };
  }

  const info = await describeProcess(targetPid);
  if (!info) return { ok: false, error: `process ${targetPid} not found or not owned by this user` };

  if (startedAtMs !== null && startedAtMs !== undefined) {
    const expected = Number(startedAtMs);
    if (!Number.isFinite(expected) || Math.abs(info.startedAtMs - expected) > START_DRIFT_MS) {
      return { ok: false, error: 'process start time mismatch (PID may have been recycled)' };
    }
  }

  try {
    process.kill(targetPid, sig);
    log.warn('Operator signaled user process', { pid: targetPid, comm: info.comm, action, signal: sig });
    return { ok: true, pid: targetPid, comm: info.comm, action, signal: sig, startedAtMs: info.startedAtMs };
  } catch (err) {
    return { ok: false, error: err.message };
  }
};

/**
 * impure — apply or remove a single runtime firewalld/nftables block via OS `pkexec` prompt.
 * Never uses a shell; strictly validates IP/port via `buildBlockRecipes`. Requires `confirm: true`.
 */
export const applyFirewallBlock = async ({ backend = 'firewalld', ip, port = null, proto = 'tcp', remove = false, confirm = false } = {}) => {
  if (confirm !== true) return { ok: false, error: 'explicit operator confirm: true is required' };
  const recipes = buildBlockRecipes({ ip, port, proto });
  if (!recipes.ok) return recipes;
  if (backend !== 'firewalld') {
    return { ok: false, error: 'pkexec apply currently supports backend="firewalld"; copy the nftables recipe to apply manually' };
  }
  const flag = remove ? `--remove-rich-rule=${recipes.firewalld.richRule}` : `--add-rich-rule=${recipes.firewalld.richRule}`;
  try {
    const { stdout } = await execFileP('pkexec', ['firewall-cmd', flag], { timeout: 30_000 });
    log.warn('Operator applied firewalld egress rule via pkexec', { ip: recipes.target.ip, port: recipes.target.port, remove });
    return { ok: true, backend, remove, output: stdout.trim(), rollback: recipes.firewalld.rollback };
  } catch (err) {
    return { ok: false, error: err.stderr?.trim() || err.message };
  }
};
