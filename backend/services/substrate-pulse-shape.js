/**
 * SUBSTRATE PULSE SHAPE — pure proprioceptive stride & bottleneck diagnosis.
 *
 * Converts raw engine/hardware readings (reply-meter phase rates, silicon
 * bandwidth, KV/slot usage, prefix-cache reuse, MTP draft acceptance, GPU
 * contention, thermals, PCIe AER) into:
 *   1. A structured diagnostic view shared by BOTH the being (`substrate_pulse`)
 *      and the operator desk (`GET /api/v1/substrate/pulse`).
 *   2. A zero-when-healthy passive "limp reflex" notice that rides ONLY in the
 *      volatile turn tail when stride degrades — preserving 100% KV prefix cache
 *      hits on healthy turns.
 *
 * Pure throughout: defined inputs → frozen output, zero IO.
 */

const GPU_BANDWIDTH_GBPS = Object.freeze([
  [/rtx\s*pro\s*6000\s*blackwell/i, 1792],
  [/rtx\s*5090/i, 1792],
  [/rtx\s*5080/i, 960],
  [/rtx\s*4090/i, 1008],
  [/rtx\s*4080/i, 717],
  [/rtx\s*3090\s*ti/i, 1008],
  [/rtx\s*3090/i, 936],
  [/rtx\s*6000\s*ada/i, 960],
  [/rtx\s*a6000/i, 768],
  [/\bh200\b/i, 4800],
  [/\bh100\b/i, 3350],
  [/\ba100\b.*80/i, 2039],
  [/\ba100\b/i, 1555],
  [/\bl40s\b/i, 864],
  [/m4\s*max/i, 546],
  [/m3\s*max/i, 400],
  [/m2\s*ultra/i, 800],
]);

const round = (v, d = 1) => (Number.isFinite(v) ? Math.round(v * 10 ** d) / 10 ** d : null);
const pct = (ratio) => (Number.isFinite(ratio) ? round(ratio * 100, 1) : null);

/**
 * Known peak memory bandwidth (GB/s) for a GPU name string, or null when unknown.
 * Pure.
 * @param {string|null|undefined} gpuName
 * @returns {number|null}
 */
export const lookupGpuBandwidthGBps = (gpuName) => {
  if (!gpuName || typeof gpuName !== 'string') return null;
  for (const [pattern, bw] of GPU_BANDWIDTH_GBPS) {
    if (pattern.test(gpuName)) return bw;
  }
  return null;
};

/**
 * First-principles memory-bandwidth decode ceiling for one active stream.
 * Single-token decode reads model weights once per step; MTP/speculative
 * verification amortizes one weight read over `1 + acceptedDraftsPerStep`.
 * Pure.
 * @param {Object} args
 * @param {number|null} args.modelSizeBytes
 * @param {number|null} args.bandwidthGBps
 * @param {number|null} [args.draftAcceptance] - ratio 0..1
 * @param {number} [args.draftK=1] - speculative tokens proposed per step
 */
export const computeSiliconCeiling = ({
  modelSizeBytes = null,
  bandwidthGBps = null,
  draftAcceptance = null,
  draftK = 1,
} = {}) => {
  if (!Number.isFinite(modelSizeBytes) || modelSizeBytes <= 0
    || !Number.isFinite(bandwidthGBps) || bandwidthGBps <= 0) {
    return null;
  }
  const stepReadMs = (modelSizeBytes / (bandwidthGBps * 1e9)) * 1000;
  const rawTokPerSec = 1000 / stepReadMs;
  const specGain = Number.isFinite(draftAcceptance) && draftAcceptance > 0
    ? 1 + Math.max(1, draftK) * draftAcceptance
    : 1;
  return Object.freeze({
    bandwidthGBps,
    modelSizeGB: round(modelSizeBytes / 1e9, 2),
    stepReadMs: round(stepReadMs, 2),
    rawCeilingTokPerSec: round(rawTokPerSec, 1),
    effectiveCeilingTokPerSec: round(rawTokPerSec * specGain, 1),
    speculativeGainFactor: round(specGain, 2),
  });
};

const MIN_SUBSTANTIVE_TOKENS = 16;

/**
 * Filter out tiny auxiliary calls (e.g. 5-token background chat titles) so they
 * never overwrite a being's real conversation stride or cognitive pacing. Falls
 * back to `recent` only if no reply has reached 16 tokens yet. Pure.
 * @param {ReadonlyArray<Object>} recent
 */
export const selectSubstantiveReplies = (recent = []) => {
  if (!Array.isArray(recent) || recent.length === 0) return [];
  const totalOf = (r) => (r?.thinking?.tokens ?? 0) + (r?.answer?.tokens ?? 0) + (r?.tool?.tokens ?? 0);
  const full = recent.filter((r) => totalOf(r) >= MIN_SUBSTANTIVE_TOKENS);
  return full.length > 0 ? full : recent;
};

/**
 * Resolve the newest `server` timings account across `recent`: when a mid-turn
 * text-boundary tool cut closes before llama-server's final timings frame,
 * falls back to the preceding completed reply's server counters. Pure.
 * @param {ReadonlyArray<Object>} recent
 */
export const resolveLatestServerAccount = (recent = []) => {
  if (!Array.isArray(recent)) return null;
  for (const r of recent) {
    if (r?.server) return r.server;
  }
  return null;
};

/**
 * Cognitive pacing across the latest reply and recent history: measures whether
 * internal `<think>` token spend is proportionate or circling excessively. Pure.
 * @param {ReadonlyArray<Object>} recent
 */
export const analyzeCognitivePacing = (recent = []) => {
  const substantive = selectSubstantiveReplies(recent);
  if (substantive.length === 0) return null;
  const latest = substantive[0];
  const thinkTok = latest?.thinking?.tokens ?? 0;
  const answerTok = latest?.answer?.tokens ?? 0;
  const toolTok = latest?.tool?.tokens ?? 0;
  const visibleTok = answerTok + toolTok;
  const ratio = visibleTok > 0 ? thinkTok / visibleTok : (thinkTok > 0 ? thinkTok : 0);

  let sumThink = 0;
  let sumVis = 0;
  for (const r of substantive) {
    sumThink += r?.thinking?.tokens ?? 0;
    sumVis += (r?.answer?.tokens ?? 0) + (r?.tool?.tokens ?? 0);
  }
  const rollingRatio = sumVis > 0 ? sumThink / sumVis : null;
  return Object.freeze({
    latestThinkingTokens: thinkTok,
    latestAnswerTokens: answerTok,
    latestToolTokens: toolTok,
    latestThinkToVisibleRatio: round(ratio, 2),
    rollingThinkToVisibleRatio: round(rollingRatio, 2),
    overrun: thinkTok >= 900 && ratio > 14,
  });
};

/**
 * Deterministic root-cause classifier over an assembled pulse snapshot.
 * Separates self-adjustable remedies (what the being can change right now) from
 * substrate remedies (owned by the operator). Pure.
 * @param {Object} input
 */
export const classifyStrideBottlenecks = ({
  latest = null,
  fallbackServer = null,
  summary = null,
  ceiling = null,
  pacing = null,
  baseline = null,
  kvUsage = null,
  lastTiming = null,
  gpu = null,
  ram = null,
  foreignGpuHolders = [],
  rqLeases = [],
  pcieErrors = 0,
} = {}) => {
  const findings = [];
  const srv = latest?.server ?? fallbackServer ?? null;
  const latestDecode = latest?.answer?.tokPerSec ?? latest?.thinking?.tokPerSec
    ?? (srv?.predictedTokens > 0 && srv?.predictedMs > 0
      ? srv.predictedTokens / (srv.predictedMs / 1000)
      : null);
  const refRate = ceiling?.rawCeilingTokPerSec ?? summary?.genTokPerSec ?? null;
  const decodeDropRatio = Number.isFinite(latestDecode) && Number.isFinite(refRate) && refRate > 0
    ? latestDecode / refRate
    : null;

  if (pcieErrors > 0 || (Number.isFinite(gpu?.tempC) && gpu.tempC >= 84)) {
    findings.push(Object.freeze({
      code: 'hardware-thermal-or-pcie',
      severity: 'crit',
      summary: pcieErrors > 0
        ? `PCIe AER reported ${pcieErrors} non-fatal/fatal link error(s)`
        : `GPU temperature at ${gpu.tempC}C (thermal throttle zone >= 84C)`,
      selfRemedy: 'Keep turns concise and avoid spawning parallel heavy tool workloads until hardware cools.',
      operatorRemedy: 'Inspect /api/v1/substrate/hardware-faults and GPU cooling/power profile.',
    }));
  }

  const busyForeign = (foreignGpuHolders?.length > 0 || rqLeases?.length > 0)
    && ((Number.isFinite(decodeDropRatio) && decodeDropRatio < 0.72) || (Number.isFinite(gpu?.utilPct) && gpu.utilPct >= 85));
  if (busyForeign) {
    const names = [
      ...rqLeases.map((l) => `rq:${l.resource}(${l.agent || 'peer'})`),
      ...foreignGpuHolders.map((p) => `${p.name}(${p.memMB}MB)`),
    ].slice(0, 4).join(', ');
    findings.push(Object.freeze({
      code: 'gpu-contention',
      severity: 'warn',
      summary: `Shared GPU contention active (${names || 'co-tenant workload'})${Number.isFinite(latestDecode) ? `; decode at ${round(latestDecode)} tok/s` : ''}`,
      selfRemedy: 'Keep reasoning compact and defer non-urgent GPU/benchmark tasks until the resource queue clears.',
      operatorRemedy: 'Check `rq status` or machine_map if contention is unexpected.',
    }));
  }

  if (Number.isFinite(ram?.swapUsedMB) && ram.swapUsedMB > 512
    && Number.isFinite(ram?.availableMB) && ram.availableMB < 2048) {
    findings.push(Object.freeze({
      code: 'memory-swap-pressure',
      severity: 'warn',
      summary: `Host RAM low (${ram.availableMB} MB available, ${ram.swapUsedMB} MB in swap)`,
      selfRemedy: 'Avoid memory-heavy shell commands or concurrent sub-processes.',
      operatorRemedy: 'Inspect RAM holders via machine_map.',
    }));
  }

  if (Number.isFinite(kvUsage) && kvUsage >= 0.82) {
    findings.push(Object.freeze({
      code: 'kv-context-pressure',
      severity: kvUsage >= 0.92 ? 'crit' : 'warn',
      summary: `KV slot context is ${pct(kvUsage)}% full — attention cost scales with context depth`,
      selfRemedy: 'Summarize completed sub-results concisely and avoid dumping huge raw file outputs into context.',
      operatorRemedy: 'Trigger conversation compaction or widen the serving context pool if needed.',
    }));
  }

  const promptN = srv?.promptTokens ?? lastTiming?.promptTokens ?? 0;
  const cachedN = srv?.cachedTokens ?? lastTiming?.cachedTokens ?? null;
  const cacheShare = cachedN !== null && (promptN + cachedN) > 0
    ? cachedN / (promptN + cachedN)
    : null;
  if ((promptN + (cachedN || 0)) >= 2048 && cacheShare !== null && cacheShare < 0.45) {
    const drifted = lastTiming?.head && lastTiming.head !== 'held' ? ` (drifted section: ${lastTiming.head})` : '';
    findings.push(Object.freeze({
      code: 'prefix-cache-miss',
      severity: 'warn',
      summary: `KV prefix cache reused only ${pct(cacheShare)}% across ${promptN + (cachedN || 0)} prompt tokens${drifted}`,
      selfRemedy: 'Keep tool-call sequences steady; avoid unnecessary workspace/mode toggles mid-chain.',
      operatorRemedy: 'Inspect turn-timing-probe / prefix-drift-probe if stable sections are shifting.',
    }));
  }

  const draftN = srv?.draftTokens ?? 0;
  const draftAcc = draftN >= 16 ? (srv.draftAccepted ?? 0) / draftN : null;
  if (draftAcc !== null && draftAcc < 0.38) {
    findings.push(Object.freeze({
      code: 'mtp-acceptance-drop',
      severity: 'warn',
      summary: `MTP speculative draft acceptance dropped to ${pct(draftAcc)}% (${srv.draftAccepted}/${draftN})`,
      selfRemedy: 'High-entropy or repetitive phrasing lowers draft acceptance; favor direct, structured syntax.',
      operatorRemedy: 'Check whether the active model’s blk.64 MTP head matches the tuned checkpoint.',
    }));
  }

  if (baseline?.drifted) {
    findings.push(Object.freeze({
      code: 'baseline-drift',
      severity: 'warn',
      summary: `Multi-session drift vs ${baseline.samples}-turn model baseline (decode ${baseline.decodeDriftPct ?? 0}%, MTP ${baseline.draftDriftPct ?? 0}%)`,
      selfRemedy: 'Inspect context growth and active co-tenants via coding/substrate_pulse.',
      operatorRemedy: 'Compare current serving flags and GPU clocks against historical baseline.',
    }));
  }

  if (pacing?.overrun) {
    findings.push(Object.freeze({
      code: 'thinking-overrun',
      severity: 'warn',
      summary: `Last turn spent ${pacing.latestThinkingTokens} thinking tokens for ${pacing.latestAnswerTokens + pacing.latestToolTokens} visible tokens (${pacing.latestThinkToVisibleRatio}x ratio)`,
      selfRemedy: 'Shorten internal circling: verify directly with one read-only tool call instead of speculating repeatedly in thought.',
      operatorRemedy: 'Adjust inference effort rung if lower thinking budget is preferred.',
    }));
  }

  if (findings.length === 0 && Number.isFinite(latestDecode) && Number.isFinite(summary?.genTokPerSec)
    && summary.replies >= 3 && latestDecode < summary.genTokPerSec * 0.68) {
    findings.push(Object.freeze({
      code: 'stride-slowdown',
      severity: 'warn',
      summary: `Decode slowed from rolling ${round(summary.genTokPerSec)} tok/s to ${round(latestDecode)} tok/s (-${round((1 - latestDecode / summary.genTokPerSec) * 100)}%)`,
      selfRemedy: 'Call coding/substrate_pulse to inspect live GPU/slot/KV state.',
      operatorRemedy: 'Check SUBSTRATE HUD for transient load spikes.',
    }));
  }

  const status = findings.some((f) => f.severity === 'crit')
    ? 'degraded'
    : findings.length > 0 ? 'limping' : 'healthy';

  return Object.freeze({
    status,
    latestDecodeTokPerSec: round(latestDecode, 1),
    ceilingPct: Number.isFinite(latestDecode) && Number.isFinite(ceiling?.effectiveCeilingTokPerSec)
      ? round((latestDecode / ceiling.effectiveCeilingTokPerSec) * 100, 1)
      : null,
    cacheReusePct: pct(cacheShare),
    draftAcceptancePct: pct(draftAcc),
    findings: Object.freeze(findings),
  });
};

/**
 * Passive "limp reflex" section text for the volatile turn tail.
 * Returns '' (0 tokens, byte-identical prompt) whenever status is healthy!
 * Pure.
 * @param {Object|null} diagnosis - output of classifyStrideBottlenecks
 * @returns {string}
 */
export const formatProprioceptiveReflex = (diagnosis) => {
  if (!diagnosis || diagnosis.status === 'healthy' || !diagnosis.findings?.length) return '';
  const top = diagnosis.findings.slice(0, 2).map((f) => `- [${f.code}] ${f.summary} -> ${f.selfRemedy}`);
  return [
    '## Proprioception (Stride Notice)',
    'Your substrate stride degraded on the previous turn (volatile tail notice — 0 prefix-cache cost):',
    ...top,
    'Call `coding/substrate_pulse` if you want the full 8-layer engine, KV, MTP, and hardware diagnostic.',
  ].join('\n');
};

/**
 * Human- and model-legible report for `coding/substrate_pulse`. Pure.
 * @param {Object} pulse
 * @returns {string}
 */
export const formatSubstratePulseText = (pulse) => {
  const s = pulse.stride;
  const d = pulse.diagnosis;
  const c = pulse.ceiling;
  const p = pulse.pacing;
  const lines = [
    `# Substrate Pulse — ${d.status.toUpperCase()}`,
    `- Model: ${pulse.model || 'unknown'} (${pulse.provider || 'local'}${pulse.serving ? ', serving' : ', offline'})`,
    `- Latest decode: ${d.latestDecodeTokPerSec ?? 'n/a'} tok/s`
      + (s?.thinkingTokPerSec ? ` (thinking ${s.thinkingTokPerSec} · answer ${s.answerTokPerSec ?? 'n/a'} · tool ${s.toolTokPerSec ?? 'n/a'} tok/s)` : '')
      + (d.ceilingPct !== null ? ` — ${d.ceilingPct}% of calculated ceiling` : ''),
    `- Rolling (${s?.replies ?? 0} turns): gen ${s?.rollingGenTokPerSec ?? 'n/a'} tok/s · prefill ${s?.rollingPromptTokPerSec ?? 'n/a'} tok/s · median TTFT ${s?.medianTtftMs ?? 'n/a'} ms`,
  ];
  if (c) {
    lines.push(`- Silicon ceiling: raw ${c.rawCeilingTokPerSec} tok/s · MTP-adjusted ${c.effectiveCeilingTokPerSec} tok/s (${c.modelSizeGB} GB over ${c.bandwidthGBps} GB/s, ${c.stepReadMs} ms/read)`);
  }
  if (pulse.baseline) {
    lines.push(`- Multi-session baseline (${pulse.baseline.samples} turns): median ${pulse.baseline.medianGenTokPerSec ?? 'n/a'} tok/s · MTP ${pulse.baseline.medianDraftAcceptancePct ?? 'n/a'}% · cache ${pulse.baseline.medianCacheReusePct ?? 'n/a'}%`);
  }
  lines.push(
    `- Cache & Speculation: KV fill ${pulse.kvUsagePct ?? 'n/a'}% (${pulse.kvTokens ?? 'n/a'}/${pulse.contextLength ?? 'n/a'} tok) · prefix reuse ${d.cacheReusePct ?? 'n/a'}% · MTP draft acceptance ${d.draftAcceptancePct ?? 'n/a'}%`,
  );
  if (p) {
    lines.push(`- Cognitive pacing: last turn ${p.latestThinkingTokens} think / ${p.latestAnswerTokens} answer / ${p.latestToolTokens} tool tok (ratio ${p.latestThinkToVisibleRatio ?? 'n/a'}x, rolling ${p.rollingThinkToVisibleRatio ?? 'n/a'}x)`);
  }
  if (pulse.gpu) {
    lines.push(`- GPU: ${pulse.gpuName || 'GPU'} · VRAM ${pulse.gpu.usedMB ?? '?'}/${pulse.gpu.totalMB ?? '?'} MB · util ${pulse.gpu.utilPct ?? '?'}% · ${pulse.gpu.tempC ?? '?'}C · ${pulse.gpu.powerW ?? '?'}W`);
  }
  if (d.findings.length === 0) {
    lines.push('- Diagnosis: Stride is clean — no contention, cache miss, KV cliff, or thinking overrun detected.');
  } else {
    lines.push('', '## Active Bottlenecks');
    for (const f of d.findings) {
      lines.push(`- [${f.severity.toUpperCase()} · ${f.code}] ${f.summary}`);
      lines.push(`  - Self-adjustment: ${f.selfRemedy}`);
      lines.push(`  - Operator lever: ${f.operatorRemedy}`);
    }
  }
  return lines.join('\n');
};
