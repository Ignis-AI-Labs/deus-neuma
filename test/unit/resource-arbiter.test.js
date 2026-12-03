// GLOBAL RESOURCE ARBITER BRIDGE (backend/services/resource-arbiter.js)
// Rule 0: zero mocks — proven against real /proc PIDs, real child processes, and real filesystem state.
import fs from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { afterEach, describe, expect, test } from 'vitest';
import {
  activeExternalGpuExclusive,
  hasExternalGpuExclusive,
  isQueuePidLive,
  isSentinelHealthFresh,
  parseProcStartTicks,
  parseSentinelAlertLines,
  readResourceQueueSnapshot,
  resolveQueueRoot,
   sentinelHealthFresh,
  shouldRelightParkedNeuma,
  startResourceArbiterWatch,
  whenExternalGpuFree,
} from '../../backend/services/resource-arbiter.js';

const cleanups = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()();
});

const makeRqDir = async () => {
  const dir = await fs.mkdtemp('/var/tmp/neuma-rq-arbiter-');
  cleanups.push(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
};

describe('pure decisions and /proc start_ticks verification', () => {
  test('reads real /proc/<pid>/stat start_ticks and rejects recycled ticks or dead PIDs', async () => {
    const stat = readFileSync(`/proc/${process.pid}/stat`, 'utf8');
    const ticks = parseProcStartTicks(stat);
    expect(Number.isSafeInteger(ticks)).toBe(true);
    expect(isQueuePidLive(process.pid, ticks)).toBe(true);
    expect(isQueuePidLive(process.pid, ticks + 999)).toBe(false);

    const shortChild = spawn('node', ['-e', 'process.exit(0)'], { stdio: 'ignore' });
    await new Promise((r) => shortChild.once('exit', r));
    expect(isQueuePidLive(shortChild.pid, null)).toBe(false);
  });

  test('Vitest default queue root never leaks onto host ~/.ignis/resource-queue unless IGNIS_RQ_DIR is explicit', () => {
    expect(resolveQueueRoot({ VITEST: 'true' })).toContain('neuma-vitest-isolated-rq-');
    expect(resolveQueueRoot({ VITEST: 'true', IGNIS_RQ_DIR: '/var/tmp/custom-rq' })).toBe('/var/tmp/custom-rq');
  });

  test('shouldRelightParkedNeuma requires parked + relight_ready + zero external gpu-exclusive leases/waiters', () => {
    expect(shouldRelightParkedNeuma({ parked: true, relight_ready: true }, { busy: false, queued: false })).toBe(true);
    expect(shouldRelightParkedNeuma({ parked: true, relight_ready: false }, { busy: false, queued: false })).toBe(false);
    expect(shouldRelightParkedNeuma({ parked: true, relight_ready: true }, { busy: true, queued: false })).toBe(false);
    expect(shouldRelightParkedNeuma({ parked: true, relight_ready: true }, { busy: false, queued: true })).toBe(false);
  });

  test('isSentinelHealthFresh and parseSentinelAlertLines filter actionable transitions cleanly', () => {
    expect(isSentinelHealthFresh({ at: 1000 }, 1045, 90)).toBe(true);
    expect(isSentinelHealthFresh({ at: 1000 }, 1120, 90)).toBe(false);

    const parsed = parseSentinelAlertLines([
      JSON.stringify({ severity: 'info', event: 'resolved', title: 'Resolved' }),
      JSON.stringify({ severity: 'warn', event: 'triggered', title: 'VRAM WARN' }),
      JSON.stringify({ severity: 'critical', event: 'escalated', title: 'RAM CRITICAL' }),
    ].join('\n'));
    expect(parsed.map((r) => r.title)).toEqual(['VRAM WARN', 'RAM CRITICAL']);
  });
});

describe('live filesystem cohesion with ~/.ignis/resource-queue', () => {
  test('hasExternalGpuExclusive and whenExternalGpuFree track real live external PID leases', async () => {
    const dir = await makeRqDir();
    const env = { IGNIS_RQ_DIR: dir };
    const holder = spawn('sleep', ['30'], { stdio: 'ignore' });
    cleanups.push(async () => holder.kill('SIGKILL'));
    const ticks = parseProcStartTicks(readFileSync(`/proc/${holder.pid}/stat`, 'utf8'));
    const nowSec = Date.now() / 1000;

    await fs.writeFile(join(dir, 'state.json'), JSON.stringify({
      version: 1,
      leases: [{
        id: 'rql_live',
        resource: 'gpu-exclusive',
        agent: 'antigravity',
        pid: holder.pid,
        start_ticks: ticks,
        expires_at: nowSec + 600,
      }],
      waiters: [],
    }));

    expect(await hasExternalGpuExclusive(env)).toBe(true);

    // Release after 120ms and verify whenExternalGpuFree resolves promptly
    setTimeout(() => {
      fs.writeFile(join(dir, 'state.json'), JSON.stringify({ version: 1, leases: [], waiters: [] })).catch(() => {});
    }, 120);

    await whenExternalGpuFree({ env, pollMs: 40 });
    expect(await hasExternalGpuExclusive(env)).toBe(false);
  });

  test('startResourceArbiterWatch relights parked Neuma once queue drains and streams new alerts without replaying boot history', async () => {
    const dir = await makeRqDir();
    const env = { IGNIS_RQ_DIR: dir };
    const nowSec = Date.now() / 1000;

    // Seed pre-existing historical alert (must NOT replay on watch boot) + parked-neuma ready to relight
    await fs.writeFile(join(dir, 'alerts.jsonl'), `${JSON.stringify({ severity: 'warn', title: 'Historical alert', detail: 'old' })}\n`);
    await fs.writeFile(join(dir, 'state.json'), JSON.stringify({ version: 1, leases: [], waiters: [] }));
    await fs.writeFile(join(dir, 'health.json'), JSON.stringify({ at: nowSec, healthy: true, active_alerts: [] }));
    await fs.writeFile(join(dir, 'parked-neuma.json'), JSON.stringify({
      parked: true,
      relight_ready: true,
      port: 8089,
      serving_model: 'qwen3.8-27b-neuma-t7-q6k',
    }));

    expect(await sentinelHealthFresh(env)).toBe(true);
    const snap = await readResourceQueueSnapshot(env);
    expect(snap.sentinelFresh).toBe(true);
    expect(snap.parkedNeuma?.serving_model).toBe('qwen3.8-27b-neuma-t7-q6k');

    let relights = 0;
    const seenAlerts = [];
    const stop = startResourceArbiterWatch({
      env,
      intervalMs: 50,
      relight: async () => { relights += 1; },
      notifyAlert: async (al) => { seenAlerts.push(al); },
    });
    cleanups.push(async () => stop());

    await delay(120);
    expect(relights).toBe(1);
    expect(seenAlerts).toEqual([]); // Historical alert was adopted as baseline, not replayed!

    // Append a fresh VRAM critical alert and verify it surfaces on the next tick
    await fs.appendFile(
      join(dir, 'alerts.jsonl'),
      `${JSON.stringify({ severity: 'critical', event: 'triggered', title: 'VRAM CRITICAL (GPU 0): 95.2%', detail: 'Holders: python3' })}\n`,
    );
    await delay(120);
    expect(seenAlerts.map((a) => a.title)).toEqual(['VRAM CRITICAL (GPU 0): 95.2%']);
    expect(activeExternalGpuExclusive({ leases: [], waiters: [] }).busy).toBe(false);
  });
});
