/**
 * The serving gate's own process — started beside the house's llama-server (serving-gate/gate-launch.js), living
 * exactly as long as it does.
 *
 *   NEUMA_GATE_UPSTREAM=127.0.0.1:<private> node backend/services/serving-gate/gate-main.js --listen 127.0.0.1:8089
 *     --server-pid <pid> [--model <served gguf>] [--pool <tokens>]
 *   (the private port rides the environment, never the command line: --upstream is for a hand run)
 *
 * Its width is the capacity benchmark's measured ceiling for the model served, read the same way the house's own line
 * reads it (team-coordinator resolveTeamCapacity → substrate-lease lineWidthFrom: never past the slots the server
 * runs, never past four), re-read every 30 s so a new scan takes effect without a relight. Its pool is the launch's
 * own context pool, kept 5% short of full. It exits when the server it fronts is gone, or on SIGTERM.
 *
 * impure (a process: argv, timers, signals).
 */
import process from 'node:process';
import { startGate } from './gate-server.js';
import { createLogger } from '../logger.js';

const log = createLogger('serving-gate');
const READ_EVERY_MS = 30_000;
const POOL_MARGIN = 0.95;

const arg = (name) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : null;
};
const hostPort = (value) => {
  const m = /^([\w.:-]+):(\d+)$/.exec(String(value || ''));
  if (!m) throw new Error(`a host:port is required, got ${value}`);
  return { host: m[1], port: Number(m[2]) };
};

const listen = hostPort(arg('listen'));
const upstream = hostPort(process.env.NEUMA_GATE_UPSTREAM || arg('upstream'));
const serverPid = Number(arg('server-pid'));
const model = arg('model');
const poolTokens = Number(arg('pool'));
const pool = Number.isFinite(poolTokens) && poolTokens > 0 ? Math.floor(poolTokens * POOL_MARGIN) : null;
const slotCount = Number(arg('slots'));
const slots = Number.isInteger(slotCount) && slotCount > 0 ? slotCount : null;

const { resolveTeamCapacity } = await import('../team-coordinator.js');
const { lineWidthFrom } = await import('../substrate-lease.js');
const { CAPACITY_MAX } = await import('../capacity-probes.js');

let cap = 1;
const readCap = async () => {
  const reading = await resolveTeamCapacity({ getProfile: () => (model ? { llm: { model } } : null) });
  const next = lineWidthFrom(reading);
  if (next !== null && next !== cap) log.info('serving gate width', { width: next, measured: reading.measured, ceiling: reading.ceiling, servedSlots: reading.servedSlots });
  if (next !== null) cap = next;
};
await readCap().catch((err) => log.warn('serving gate could not read the measured ceiling — holding one at a time', { err: err.message }));

const gate = await startGate({
  listen,
  upstream,
  upstreamKey: process.env.NEUMA_GATE_KEY || null,
  lineToken: process.env.NEUMA_GATE_LINE_TOKEN || null,
  cap: () => cap,
  max: CAPACITY_MAX,
  pool: () => pool,
  slots,
  log,
});
const readTimer = setInterval(() => { readCap().catch(() => {}); }, READ_EVERY_MS);

// The gate lives as long as the server it fronts.
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const stop = async (why) => {
  clearInterval(readTimer);
  clearInterval(watchTimer);
  log.info('serving gate closing', { why });
  await gate.close();
  process.exit(0);
};
// a quarter second: a relight finds the public port free almost at once
const watchTimer = setInterval(() => { if (Number.isInteger(serverPid) && serverPid > 0 && !alive(serverPid)) stop('the model server exited'); }, 250);
process.on('SIGTERM', () => stop('SIGTERM'));
process.on('SIGINT', () => stop('SIGINT'));
