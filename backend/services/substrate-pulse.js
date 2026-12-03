/**
 * SUBSTRATE PULSE — live proprioceptive sensor for both the being and the desk.
 *
 * Two doors over the same pure diagnosis (`substrate-pulse-shape.js`):
 *   1. `readTurnLimpReflex()` — synchronous, in-memory-only (<0.05 ms, zero
 *      subprocesses, zero HTTP) check over `replyPerformance()`. Emits '' on
 *      every healthy turn so prompt assembly stays byte-identical and KV prefix
 *      cache stays 100% intact; emits a compact volatile-tail notice only when
 *      the previous turn measurably limped.
 *   2. `readSubstratePulse()` — full on-demand 8-layer diagnostic snapshot
 *      combining `getSubstrateTelemetry()`, GPU silicon ceiling, `rq` queue
 *      leases, PCIe AER health, and latest `turn-timing.jsonl` drift. Shared
 *      between `coding/substrate_pulse` and `GET /api/v1/substrate/pulse`.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { getDataRoot } from './data-root.js';
import { replyPerformance } from './reply-meter.js';
import { getSubstrateTelemetry } from './substrate-telemetry.js';
import { getSubstrateProfile } from './substrate-detector.js';
import { substrateModelView } from './substrate-model-view.js';
import { readResourceQueueSnapshot } from './resource-arbiter.js';
import { readPcieAer } from './hardware/pcie-health.js';
import { readClaim } from './substrate-claim-registry.js';
import { createSharedSnapshot } from './shared-snapshot.js';
import {
  analyzeCognitivePacing,
  classifyStrideBottlenecks,
  computeSiliconCeiling,
  formatProprioceptiveReflex,
  formatSubstratePulseText,
  lookupGpuBandwidthGBps,
} from './substrate-pulse-shape.js';

const round = (v, d = 1) => (Number.isFinite(v) ? Math.round(v * 10 ** d) / 10 ** d : null);

// impure — read the last recorded JSONL line from turn-timing-probe, or null.
const readLastTurnTiming = async () => {
  try {
    const file = path.join(getDataRoot(), 'logs', 'turn-timing.jsonl');
    const raw = await fs.readFile(file, 'utf8');
    const lines = raw.trim().split('\n').filter(Boolean);
    return lines.length ? JSON.parse(lines[lines.length - 1]) : null;
  } catch {
    return null;
  }
};

/**
 * Synchronous, zero-IO passive limp reflex for `assembleTurnPrompt`.
 * Uses ONLY in-memory `replyPerformance()` so normal turns pay 0 ms and 0 tokens.
 * // impure — reads performance.now() and in-memory reply-meter registry
 * @returns {string} '' when healthy or when no local replies have completed
 */
export const readTurnLimpReflex = () => {
  const perf = replyPerformance(performance.now());
  if (!perf.recent.length) return '';
  const latest = perf.recent[0];
  const pacing = analyzeCognitivePacing(perf.recent);
  const diagnosis = classifyStrideBottlenecks({
    latest,
    summary: perf.summary,
    pacing,
  });
  return formatProprioceptiveReflex(diagnosis);
};

// impure — full live 8-layer diagnostic collector.
const collectSubstratePulse = async () => {
  const [telemetry, profile, modelView, rqSnap, pcie, lastTiming] = await Promise.all([
    getSubstrateTelemetry().catch(() => null),
    getSubstrateProfile().catch(() => null),
    substrateModelView(process.env).catch(() => null),
    Promise.resolve().then(() => readResourceQueueSnapshot(process.env)).catch(() => null),
    readPcieAer().catch(() => null),
    readLastTurnTiming(),
  ]);

  const perf = telemetry?.tokens ?? replyPerformance(performance.now());
  const recent = perf?.recent ?? [];
  const latest = recent[0] ?? null;
  const summary = perf?.summary ?? null;

  const activeEntry = (modelView?.models || []).find((m) => m.id === modelView?.active) ?? null;
  const gpuName = profile?.gpu?.name ?? null;
  const bandwidthGBps = lookupGpuBandwidthGBps(gpuName);
  const draftAcceptance = latest?.server?.draftTokens >= 16
    ? (latest.server.draftAccepted ?? 0) / latest.server.draftTokens
    : summary?.draftAcceptance ?? null;

  const ceiling = computeSiliconCeiling({
    modelSizeBytes: activeEntry?.sizeBytes ?? null,
    bandwidthGBps,
    draftAcceptance,
  });
  const pacing = analyzeCognitivePacing(recent);

  const claimPid = readClaim()?.pid ?? null;
  const NON_COMPUTE_GUI = /^(kwin|xorg|xwayland|gnome-shell|plasmashell| sway|hyprland|brave|chrome|chromium|firefox|code|electron|telegram|discord|steam)$/i;
  const foreignGpuHolders = (telemetry?.processes || []).filter((p) =>
    p.pid !== claimPid && p.memMB >= 1024 && !NON_COMPUTE_GUI.test(p.name || ''));

  const rqLeases = Array.isArray(rqSnap?.leases)
    ? rqSnap.leases.filter((l) => l.resource === 'gpu-exclusive' || l.resource === 'gpu-shared')
    : [];

  const pcieErrors = Array.isArray(pcie?.devices)
    ? pcie.devices.reduce((n, d) => n + (d.nonFatal || 0) + (d.fatal || 0), 0)
    : (pcie?.totals ? (pcie.totals.nonFatal || 0) + (pcie.totals.fatal || 0) : 0);

  const kvUsage = telemetry?.activity?.kvUsage ?? null;
  const diagnosis = classifyStrideBottlenecks({
    latest,
    summary,
    ceiling,
    pacing,
    kvUsage,
    lastTiming,
    gpu: telemetry?.gpu ?? null,
    ram: telemetry?.ram ?? null,
    foreignGpuHolders,
    rqLeases,
    pcieErrors,
  });

  const pulse = Object.freeze({
    at: telemetry?.at || new Date().toISOString(),
    provider: telemetry?.provider ?? null,
    serving: Boolean(telemetry?.serving),
    model: telemetry?.model ?? modelView?.served ?? null,
    gpuName,
    contextLength: telemetry?.contextLength ?? null,
    kvTokens: telemetry?.activity?.kvTokens ?? null,
    kvUsagePct: Number.isFinite(kvUsage) ? round(kvUsage * 100, 1) : null,
    stride: Object.freeze({
      replies: summary?.replies ?? 0,
      thinkingTokPerSec: round(latest?.thinking?.tokPerSec ?? summary?.thinking, 1),
      answerTokPerSec: round(latest?.answer?.tokPerSec ?? summary?.answer, 1),
      toolTokPerSec: round(latest?.tool?.tokPerSec ?? summary?.tool, 1),
      rollingGenTokPerSec: round(summary?.genTokPerSec, 1),
      rollingPromptTokPerSec: round(summary?.promptTokPerSec, 1),
      medianTtftMs: round(summary?.ttftMs, 0),
      latestTtftMs: round(latest?.ttftMs, 0),
    }),
    ceiling,
    pacing,
    gpu: telemetry?.gpu ?? null,
    ram: telemetry?.ram ?? null,
    foreignGpuHolders: Object.freeze(foreignGpuHolders),
    rqLeases: Object.freeze(rqLeases),
    lastTiming,
    diagnosis,
  });

  return Object.freeze({
    ...pulse,
    reportText: formatSubstratePulseText(pulse),
  });
};

/**
 * Shared 1.5s snapshot so concurrent Desk + Being reads never double-spawn probes.
 * // impure
 */
export const readSubstratePulse = createSharedSnapshot(collectSubstratePulse, 1500);
