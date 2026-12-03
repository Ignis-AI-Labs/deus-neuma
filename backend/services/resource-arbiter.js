/**
 * THE GLOBAL RESOURCE ARBITER BRIDGE — cohesion between Neuma and `~/.ignis/resource-queue/` (`rq`).
 *
 * Unifies the workstation's cross-agent hardware queue and unified RAM/VRAM/Swap/Thermal/AER
 * sentinel with Neuma's internal substrate supervisor, machine lane, re-fit watch, and RAM keeper:
 *   - Neuma yields (`runPreflight`, `serving-refit-watch`, `whenMachineFree`) while an external
 *     agent holds `gpu-exclusive` in `rq`, preventing 45+ GiB VRAM collisions on top of benchmarks;
 *   - when `rq` cooperatively parks an idle `:8089` house substrate (`parked-neuma.json`) and
 *     subsequently drains its `gpu-exclusive` queue (`relight_ready: true`), Neuma automatically
 *     relights its standing focus model;
 *   - new RAM, VRAM, collision, swap, thermal, and PCIe AER transitions + emergency breaker actions
 *     from resident `rq-sentinel.service` (`alerts.jsonl`) surface on the operator's desk without
 *     duplicating `ram-keeper` cards.
 *
 * Leaf module (imports only stdlib + logger) so every substrate service can import it cycle-free.
 */
import fs from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createLogger } from './logger.js';

const log = createLogger('ResourceArbiter');
const WAITER_STALE_SEC = 180;
const DEFAULT_SENTINEL_FRESH_SEC = 90;

/** pure — resolve the shared `rq` directory (`IGNIS_RQ_DIR` overrides; Vitest without override stays isolated from host queue). */
export const resolveQueueRoot = (env = process.env) => {
  const custom = env?.IGNIS_RQ_DIR?.trim();
  if (custom) return custom;
  if (env?.VITEST) return path.join(os.tmpdir(), `neuma-vitest-isolated-rq-${process.pid}`);
  return path.join(os.homedir(), '.ignis', 'resource-queue');
};

/** pure — extract Linux `/proc/<pid>/stat` field 22 (`starttime` ticks), or null. */
export const parseProcStartTicks = (statText) => {
  const raw = String(statText ?? '');
  const rparen = raw.lastIndexOf(')');
  if (rparen < 0) return null;
  const fields = raw.slice(rparen + 2).trim().split(/\s+/);
  if (fields.length < 20) return null;
  const ticks = Number(fields[19]);
  return Number.isSafeInteger(ticks) ? ticks : null;
};

// impure — verify a PID is alive and its start_ticks have not recycled.
export const isQueuePidLive = (pid, expectedTicks = null, procRoot = '/proc') => {
  if (!Number.isInteger(pid) || pid <= 1) return false;
  try {
    process.kill(pid, 0);
  } catch (err) {
    if (err?.code !== 'EPERM') return false;
  }
  if (expectedTicks !== null && expectedTicks !== undefined && process.platform === 'linux') {
    try {
      const actual = parseProcStartTicks(readFileSync(path.join(procRoot, String(pid), 'stat'), 'utf8'));
      if (actual === null || actual !== Number(expectedTicks)) return false;
    } catch {
      return false;
    }
  }
  return true;
};

/**
 * pure — evaluate live external `gpu-exclusive` leases and waiters from `state.json`.
 * Ignores Neuma's own internal `neuma-machine` leases (`selfPid`) so Neuma never deadlocks on itself.
 */
export const activeExternalGpuExclusive = (
  rqState,
  { nowSec = Date.now() / 1000, selfPid = process.pid, isPidLive = () => true } = {},
) => {
  const leases = Array.isArray(rqState?.leases) ? rqState.leases : [];
  const waiters = Array.isArray(rqState?.waiters) ? rqState.waiters : [];

  const leased = leases.filter((l) => (
    l?.resource === 'gpu-exclusive'
    && l?.pid !== selfPid
    && l?.agent !== 'neuma-machine'
    && Number(l?.expires_at ?? 0) > nowSec
    && isPidLive(Number(l?.pid), l?.start_ticks ?? null)
  ));

  const waiting = waiters.filter((w) => (
    w?.resource === 'gpu-exclusive'
    && w?.pid !== selfPid
    && w?.agent !== 'neuma-machine'
    && (nowSec - Number(w?.last_seen_at ?? w?.queued_at ?? 0)) <= WAITER_STALE_SEC
    && isPidLive(Number(w?.pid), w?.start_ticks ?? null)
  ));

  return Object.freeze({
    leased: Object.freeze(leased),
    waiting: Object.freeze(waiting),
    busy: leased.length > 0,
    queued: waiting.length > 0,
  });
};

/** pure — should Neuma relight a substrate that `rq` cooperatively parked? */
export const shouldRelightParkedNeuma = (parkedDoc, gpuExcl) =>
  Boolean(parkedDoc?.parked && parkedDoc?.relight_ready && !gpuExcl?.busy && !gpuExcl?.queued);

/** pure — is `rq sentinel`'s `health.json` fresh enough to act as the authoritative RAM/VRAM alerter? */
export const isSentinelHealthFresh = (healthDoc, nowSec = Date.now() / 1000, maxAgeSec = DEFAULT_SENTINEL_FRESH_SEC) =>
  Boolean(healthDoc && Number.isFinite(healthDoc.at) && (nowSec - Number(healthDoc.at)) <= maxAgeSec);

/** pure — select actionable sentinel alert rows from newly appended JSONL text. */
export const parseSentinelAlertLines = (text) => String(text ?? '')
  .split('\n')
  .map((l) => l.trim())
  .filter(Boolean)
  .map((line) => { try { return JSON.parse(line); } catch { return null; } })
  .filter((row) => row && ['warn', 'critical', 'emergency'].includes(row.severity));

const readJsonQuiet = async (filePath) => {
  try {
    return JSON.parse(await fs.readFile(filePath, 'utf8'));
  } catch {
    return null;
  }
};

/** impure — read `state.json`, `health.json`, `parked-neuma.json`, and recent `alerts.jsonl` rows. */
export const readResourceQueueSnapshot = async (env = process.env, { alertTail = 20 } = {}) => {
  const root = resolveQueueRoot(env);
  const [state, health, parked] = await Promise.all([
    readJsonQuiet(path.join(root, 'state.json')),
    readJsonQuiet(path.join(root, 'health.json')),
    readJsonQuiet(path.join(root, 'parked-neuma.json')),
  ]);
  const alertsRaw = await fs.readFile(path.join(root, 'alerts.jsonl'), 'utf8').catch(() => '');
  const recentAlerts = alertsRaw
    .split('\n')
    .filter(Boolean)
    .slice(-Math.max(1, alertTail))
    .map((line) => { try { return JSON.parse(line); } catch { return null; } })
    .filter(Boolean);

  const nowSec = Date.now() / 1000;
  const gpuExclusive = activeExternalGpuExclusive(state, { nowSec, isPidLive: isQueuePidLive });
  return Object.freeze({
    queueDir: root,
    present: Boolean(state || health || existsSync(root)),
    gpuExclusive,
    leases: state?.leases ?? [],
    waiters: state?.waiters ?? [],
    parkedNeuma: parked?.parked ? parked : null,
    sentinelFresh: isSentinelHealthFresh(health, nowSec),
    health,
    recentAlerts,
  });
};

/** impure — true when an external `rq` `gpu-exclusive` lease or waiter holds/claims the GPU. */
export const hasExternalGpuExclusive = async (env = process.env) => {
  const root = resolveQueueRoot(env);
  const state = await readJsonQuiet(path.join(root, 'state.json'));
  if (!state) return false;
  const excl = activeExternalGpuExclusive(state, { isPidLive: isQueuePidLive });
  return excl.busy || excl.queued;
};

/** impure — wait until no external `rq` `gpu-exclusive` lease holds the GPU. */
export const whenExternalGpuFree = async ({ env = process.env, pollMs = 2000, signal = null } = {}) => {
  for (;;) {
    if (signal?.aborted) throw signal.reason ?? new Error('aborted waiting for external GPU lease');
    const root = resolveQueueRoot(env);
    const state = await readJsonQuiet(path.join(root, 'state.json'));
    const excl = activeExternalGpuExclusive(state, { isPidLive: isQueuePidLive });
    if (!excl.busy) return;
    await new Promise((resolve, reject) => {
      const t = setTimeout(resolve, pollMs);
      t.unref?.();
      signal?.addEventListener('abort', () => { clearTimeout(t); reject(signal.reason ?? new Error('aborted')); }, { once: true });
    });
  }
};

/** impure — true when `rq sentinel` has written a fresh `health.json` within `maxAgeSec`. */
export const sentinelHealthFresh = async (env = process.env, maxAgeSec = DEFAULT_SENTINEL_FRESH_SEC) => {
  const health = await readJsonQuiet(path.join(resolveQueueRoot(env), 'health.json'));
  return isSentinelHealthFresh(health, Date.now() / 1000, maxAgeSec);
};

/**
 * impure — background cohesion loop:
 *   1. Relights Neuma's substrate when a cooperative `rq` park finishes (`relight_ready: true`).
 *   2. Forwards new `rq sentinel` RAM/VRAM/Swap/Thermal/AER alerts into Neuma's desk feed.
 */
export const startResourceArbiterWatch = ({
  relight = null,
  notifyAlert = null,
  intervalMs = 15_000,
  env = process.env,
} = {}) => {
  let busy = false;
  let alertsOffset = null;

  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      const root = resolveQueueRoot(env);
      const parkedPath = path.join(root, 'parked-neuma.json');
      const [state, parked] = await Promise.all([
        readJsonQuiet(path.join(root, 'state.json')),
        readJsonQuiet(parkedPath),
      ]);
      const gpuExcl = activeExternalGpuExclusive(state, { isPidLive: isQueuePidLive });

      if (relight && shouldRelightParkedNeuma(parked, gpuExcl)) {
        await fs.rm(parkedPath, { force: true }).catch(() => {});
        log.info('external gpu-exclusive queue drained — relighting parked substrate', {
          port: parked.port,
          model: parked.serving_model || parked.model,
        });
        await relight().catch((err) => {
          log.warn('parked substrate relight deferred to next summon', { error: err.message });
        });
      }

      if (notifyAlert) {
        const alertsPath = path.join(root, 'alerts.jsonl');
        const buf = await fs.readFile(alertsPath).catch(() => null);
        if (buf) {
          if (alertsOffset === null) {
            alertsOffset = buf.length; // Adopt current EOF at boot — never replay historical alerts
          } else {
            if (buf.length < alertsOffset) alertsOffset = 0;
            if (buf.length > alertsOffset) {
              const delta = buf.subarray(alertsOffset).toString('utf8');
              alertsOffset = buf.length;
              for (const alert of parseSentinelAlertLines(delta)) {
                await notifyAlert(alert).catch(() => {});
              }
            }
          }
        }
      }
    } catch (err) {
      log.warn('resource arbiter watch tick failed', { error: err.message });
    } finally {
      busy = false;
    }
  };

  tick();
  const timer = setInterval(tick, intervalMs);
  timer.unref?.();
  return () => clearInterval(timer);
};
