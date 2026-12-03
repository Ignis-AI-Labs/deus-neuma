/**
 * The house's model server, started behind its gate (gate-server.js, gate-main.js).
 *
 * spawnGatedServingArtifacts stands where the supervisor spawned the prepared server: the server goes up on a private
 * loopback port the OS hands out, the gate goes up on the public port every caller already uses, and the owner the
 * supervisor gets back is the server's own, naming the public port — so its claim, its health wait, its ownership
 * checks and every attestation read exactly what they read before (the wiring map, docs/work/serving-gate.md).
 * Stopping the owner stops both; a gate that dies takes the server down with it, so the supervisor's own relight
 * path brings both back; the gate leaves by itself when the server is gone.
 *
 * NEUMA_SERVING_GATE=0 (read at launch) starts the server bare on the public port, as before.
 *
 * impure (processes, ports).
 */
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import net from 'node:net';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { preparedServingLaunch, spawnPreparedServingArtifacts } from '../refinement-artifact-staging.js';
import { createLogger } from '../logger.js';
import { clearGateLineToken, generateGateLineToken, writeGateLineToken } from './gate-token.js';

const log = createLogger('serving-gate');
const GATE_MAIN = path.join(path.dirname(fileURLToPath(import.meta.url)), 'gate-main.js');
const GATE_READY_MS = 15_000;

/** Whether launches go behind the gate. The default is yes. */
const gateEnabled = (env = process.env) => env.NEUMA_SERVING_GATE !== '0';

// impure — a loopback port nothing holds now (the OS's ephemeral range, clear of the fixed port blocks)
const freeLoopbackPort = () => new Promise((resolve, reject) => {
  const probe = net.createServer();
  probe.once('error', reject);
  probe.listen(0, '127.0.0.1', () => { const { port } = probe.address(); probe.close(() => resolve(port)); });
});

// impure — wait until something accepts on host:port, or the deadline, or the gate's own exit
const waitListening = (host, port, exited) => new Promise((resolve, reject) => {
  const until = Date.now() + GATE_READY_MS;
  const attempt = () => {
    if (exited.code !== undefined) { reject(new Error(`the serving gate exited before it listened (code ${exited.code})`)); return; }
    const socket = net.connect({ host, port }, () => { socket.destroy(); resolve(); });
    socket.once('error', () => {
      socket.destroy();
      if (Date.now() > until) reject(new Error(`the serving gate did not listen on ${host}:${port} within ${GATE_READY_MS} ms`));
      else setTimeout(attempt, 100);
    });
  };
  attempt();
});

/**
 * Spawn the prepared server behind its gate.
 * @param {object} prepared prepareServingArtifacts' handle
 * @param {{ stdio: Array, gpuAuthority: object, operation: object }} opts
 * @returns {Promise<object>} the server's owner, naming the public port, with `gatePid`
 */
export const spawnGatedServingArtifacts = async (prepared, { stdio, gpuAuthority, operation }) => {
  const launch = preparedServingLaunch(prepared);
  if (!gateEnabled() || !launch) return spawnPreparedServingArtifacts(prepared, { stdio, gpuAuthority, operation });
  const upstreamPort = await freeLoopbackPort();
  // The key only the gate holds: the server refuses a generation without it, so its private port answers the gate
  // alone. It rides the two processes' environments, never a command line, a claim or a log.
  const gateKey = randomBytes(32).toString('hex');
  // The line token: only NEUMA processes holding this launch's 0o600 token file may claim priority x-neuma-line kinds.
  const lineToken = generateGateLineToken();
  const owner = await spawnPreparedServingArtifacts(prepared, { stdio, gpuAuthority, operation, upstreamPort, gateKey });
  writeGateLineToken(lineToken);
  const gate = spawn(process.execPath, [
    GATE_MAIN, '--listen', `${launch.host}:${launch.port}`, '--server-pid', String(owner.pid),
    ...(launch.model ? ['--model', launch.model] : []),
    ...(launch.contextLength ? ['--pool', String(launch.contextLength)] : []),
    ...(Number.isInteger(launch.slots) && launch.slots > 0 ? ['--slots', String(launch.slots)] : []),
  ], {
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      NEUMA_GATE_UPSTREAM: `127.0.0.1:${upstreamPort}`,
      NEUMA_GATE_KEY: gateKey,
      NEUMA_GATE_LINE_TOKEN: lineToken,
    },
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  const exited = {};
  let stopping = false;
  const gateGone = new Promise((resolve) => gate.once('exit', (code, signal) => {
    exited.code = code ?? signal;
    clearGateLineToken(lineToken);
    resolve();
  }));
  gate.once('exit', (code, signal) => {
    if (stopping) return;
    log.error('the serving gate stopped — the model server goes down with it, so both come back together', { code, signal });
    try { owner.kill('SIGTERM'); } catch { /* already gone */ }
  });
  try {
    await waitListening(launch.host, launch.port, exited);
  } catch (error) {
    stopping = true;
    clearGateLineToken(lineToken);
    gate.kill('SIGTERM');
    try { owner.kill('SIGTERM'); } catch { /* already gone */ }
    throw error;
  }
  log.info('model server behind its gate', { public: `${launch.host}:${launch.port}`, serverPid: owner.pid, gatePid: gate.pid });
  return Object.freeze({
    ...owner,
    port: launch.port,
    gatePid: gate.pid,
    kill: (signal) => {
      stopping = true;
      gate.kill(signal);
      return owner.kill(signal);
    },
    // The server closed: the gate follows at once, and never holds the public port past a bounded wait.
    waitClosed: async () => {
      await owner.waitClosed();
      stopping = true;
      if (exited.code === undefined) gate.kill('SIGTERM');
      await Promise.race([gateGone, new Promise((r) => { setTimeout(r, 5000).unref?.(); })]);
      if (exited.code === undefined) gate.kill('SIGKILL');
    },
  });
};
