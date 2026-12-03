/**
 * Proprioception (`substrate_pulse` + Limp Reflex) & Weight-Space Mirror (`weight_mirror`)
 *
 * RULE 0 (GNOSIS): zero mocks, stubs, fakes, or spies. Pure classifiers and
 * translators are verified on real inputs; the live collectors and being-tool
 * handlers run against the real machine, real reply-meter, real policy tables,
 * and real mirror artifacts on disk.
 */
import { describe, expect, it } from 'vitest';
import {
  lookupGpuBandwidthGBps,
  computeSiliconCeiling,
  selectSubstantiveReplies,
  resolveLatestServerAccount,
  analyzeCognitivePacing,
  classifyStrideBottlenecks,
  formatProprioceptiveReflex,
  formatSubstratePulseText,
} from '../../backend/services/substrate-pulse-shape.js';
import { summarizeModelBaseline } from '../../backend/services/substrate-pulse-baseline.js';
import {
  computeMirrorDigest,
  parseLayerRange,
  buildMirrorReport,
  formatMirrorReportText,
} from '../../backend/services/weight-mirror-shape.js';
import { readSubstratePulse, readTurnLimpReflex } from '../../backend/services/substrate-pulse.js';
import { readWeightMirror } from '../../backend/services/weight-mirror.js';
import {
  SUBSTRATE_BEING_TOOLS,
  SUBSTRATE_PULSE_TOOL,
  WEIGHT_MIRROR_TOOL,
  isSubstrateFactsTool,
  handleSubstrateFactsTool,
} from '../../backend/services/substrate-facts-being-tool.js';
import { PROPOSAL_CLASSES } from '../../backend/services/sovereignty/proposal-store.js';
import { sovereigntyProposeIntent } from '../../backend/services/intents/sovereignty-propose.js';
import { READ_TOOLS, OBSERVATION_TOOLS } from '../../backend/services/tool-policy.js';
import { SELF_CHECK_TOOLS } from '../../backend/services/self-check/self-check-sitting.js';
import { finalizeTurnEnvelope } from '../../backend/services/turn-envelope.js';
import { stablePromptSplit } from '../../core/runtime/prompt-cache.js';

describe('substrate-pulse-shape — silicon ceiling, cognitive pacing, and limp reflex', () => {
  it('calculates physical bandwidth decode ceiling and speculative gain accurately', () => {
    expect(lookupGpuBandwidthGBps('NVIDIA RTX PRO 6000 Blackwell Workstation Edition')).toBe(1792);
    expect(lookupGpuBandwidthGBps('Unknown Virtual Adapter')).toBeNull();

    const ceiling = computeSiliconCeiling({
      modelSizeBytes: 22_533_850_848,
      bandwidthGBps: 1792,
      draftAcceptance: 0.75,
      draftK: 1,
    });
    expect(ceiling.modelSizeGB).toBe(22.53);
    expect(ceiling.rawCeilingTokPerSec).toBeGreaterThan(75);
    expect(ceiling.rawCeilingTokPerSec).toBeLessThan(85);
    expect(ceiling.effectiveCeilingTokPerSec).toBeGreaterThan(ceiling.rawCeilingTokPerSec);
  });

  it('stays completely silent (0 tokens) when stride is healthy, preserving KV prefix cache', () => {
    const healthy = classifyStrideBottlenecks({
      latest: {
        thinking: { tokens: 240, timed: 239, ms: 2100, tokPerSec: 113.8 },
        answer: { tokens: 120, timed: 120, ms: 1050, tokPerSec: 114.3 },
        tool: { tokens: 0, timed: 0, ms: 0, tokPerSec: null },
        server: { promptTokens: 400, cachedTokens: 12000, predictedTokens: 360, predictedMs: 3150, draftTokens: 180, draftAccepted: 138 },
      },
      summary: { replies: 5, genTokPerSec: 112.0, promptTokPerSec: 3400 },
      ceiling: { rawCeilingTokPerSec: 79.5, effectiveCeilingTokPerSec: 138.0 },
      pacing: analyzeCognitivePacing([{ thinking: { tokens: 240 }, answer: { tokens: 120 }, tool: { tokens: 0 } }]),
      kvUsage: 0.32,
    });
    expect(healthy.status).toBe('healthy');
    expect(healthy.findings).toHaveLength(0);
    expect(formatProprioceptiveReflex(healthy)).toBe('');
  });

  it('pinpoints contention, prefix-cache miss, MTP drop, and thinking-overrun with actionable remedies', () => {
    const recent = [{ thinking: { tokens: 1600 }, answer: { tokens: 60 }, tool: { tokens: 0 } }];
    const pacing = analyzeCognitivePacing(recent);
    expect(pacing.overrun).toBe(true);

    const degraded = classifyStrideBottlenecks({
      latest: {
        thinking: { tokens: 1600, timed: 1599, ms: 42000, tokPerSec: 38.1 },
        answer: { tokens: 60, timed: 60, ms: 1600, tokPerSec: 37.5 },
        tool: { tokens: 0, timed: 0, ms: 0, tokPerSec: null },
        server: { promptTokens: 9000, cachedTokens: 1000, predictedTokens: 1660, predictedMs: 43600, draftTokens: 400, draftAccepted: 92 },
      },
      summary: { replies: 4, genTokPerSec: 105.0 },
      ceiling: { rawCeilingTokPerSec: 79.5, effectiveCeilingTokPerSec: 135.0 },
      pacing,
      kvUsage: 0.88,
      lastTiming: { head: 'skills', promptTokens: 9000, cachedTokens: 1000 },
      gpu: { usedMB: 88000, totalMB: 97887, utilPct: 96, tempC: 72, powerW: 540 },
      rqLeases: [{ resource: 'gpu-exclusive', agent: 'peer-bench' }],
    });

    expect(degraded.status).toBe('limping');
    const codes = degraded.findings.map((f) => f.code);
    expect(codes).toContain('gpu-contention');
    expect(codes).toContain('kv-context-pressure');
    expect(codes).toContain('prefix-cache-miss');
    expect(codes).toContain('mtp-acceptance-drop');
    expect(codes).toContain('thinking-overrun');

    const reflex = formatProprioceptiveReflex(degraded);
    expect(reflex).toContain('## Proprioception (Stride Notice)');
    expect(reflex).toContain('coding/substrate_pulse');

    // Verify volatile placement: proprioception rides AFTER `present` so stable head never shifts
    const env = finalizeTurnEnvelope({
      baseSections: [
        { id: 'identity', label: 'IDENTITY', text: ' Core self ' },
        { id: 'present', label: 'PRESENT', text: '## Present Moment\nThursday' },
      ],
      proprioception: reflex,
      contextWindow: 32768,
    });
    const split = stablePromptSplit(env);
    expect(split.stable).toBe(' Core self ');
    expect(split.volatile).toContain('## Proprioception (Stride Notice)');

    const reportText = formatSubstratePulseText({
      model: 'qwen3.8-27b-neuma-t7-q6k',
      provider: 'llama-server',
      serving: true,
      gpuName: 'NVIDIA RTX PRO 6000 Blackwell',
      contextLength: 65536,
      kvTokens: 57671,
      kvUsagePct: 88.0,
      stride: { replies: 4, thinkingTokPerSec: 38.1, answerTokPerSec: 37.5, toolTokPerSec: null, rollingGenTokPerSec: 105.0, rollingPromptTokPerSec: 2900, medianTtftMs: 180 },
      ceiling: computeSiliconCeiling({ modelSizeBytes: 22_533_850_848, bandwidthGBps: 1792, draftAcceptance: 0.23 }),
      pacing,
      gpu: { usedMB: 88000, totalMB: 97887, utilPct: 96, tempC: 72, powerW: 540 },
      diagnosis: degraded,
    });
    expect(reportText).toContain('# Substrate Pulse — LIMPING');
    expect(reportText).toContain('Self-adjustment:');
    expect(reportText).toContain('Operator lever:');
  });

  it('ignores 5-token background title calls, recovers server timings across mid-turn tool cuts, and flags multi-session baseline drift', () => {
    const titleCall = { thinking: { tokens: 0 }, answer: { tokens: 5, tokPerSec: 12.0 }, tool: { tokens: 0 }, server: null };
    const toolCutRound = { thinking: { tokens: 90, tokPerSec: 102.0 }, answer: { tokens: 0 }, tool: { tokens: 24 }, server: null };
    const prevFullReply = {
      thinking: { tokens: 180, tokPerSec: 104.0 },
      answer: { tokens: 110, tokPerSec: 106.0 },
      tool: { tokens: 0 },
      server: { promptTokens: 500, cachedTokens: 8500, predictedTokens: 290, predictedMs: 2750, draftTokens: 140, draftAccepted: 105 },
    };
    const ring = [titleCall, toolCutRound, prevFullReply];
    const sub = selectSubstantiveReplies(ring);
    expect(sub).toHaveLength(2);
    expect(sub[0]).toBe(toolCutRound);
    expect(resolveLatestServerAccount(ring)).toBe(prevFullReply.server);

    const history = [
      { genTokPerSec: 108, draftAcceptance: 0.76, cacheReuse: 0.91 },
      { genTokPerSec: 110, draftAcceptance: 0.74, cacheReuse: 0.89 },
      { genTokPerSec: 106, draftAcceptance: 0.75, cacheReuse: 0.90 },
      { genTokPerSec: 109, draftAcceptance: 0.75, cacheReuse: 0.92 },
    ];
    const drifted = summarizeModelBaseline(history, { genTokPerSec: 72, draftAcceptance: 0.48 });
    expect(drifted.drifted).toBe(true);
    const diag = classifyStrideBottlenecks({
      latest: toolCutRound,
      fallbackServer: resolveLatestServerAccount(ring),
      baseline: drifted,
    });
    expect(diag.cacheReusePct).toBeCloseTo(94.4, 1);
    expect(diag.draftAcceptancePct).toBe(75);
    expect(diag.findings.map((f) => f.code)).toContain('baseline-drift');
  });
});

describe('weight-mirror-shape — deterministic shared-legibility digest & views', () => {
  it('produces identical SHA-256 digests regardless of object key insertion order and slices layers', () => {
    const d1 = computeMirrorDigest({ b: 2, a: { y: 1, x: 0 } });
    const d2 = computeMirrorDigest({ a: { x: 0, y: 1 }, b: 2 });
    expect(d1).toBe(d2);
    expect(d1).toMatch(/^[0-9a-f]{64}$/);

    expect(parseLayerRange('16-31')).toEqual({ start: 16, end: 31 });
    expect(parseLayerRange('64')).toEqual({ start: 64, end: 64 });
    expect(parseLayerRange('invalid')).toBeNull();

    const mirrorDoc = {
      schemaVersion: 1,
      comparedAgainstBase: true,
      baseModelName: 'Qwen3.8-27B-Q6_K.gguf',
      tunedModelName: 'qwen3.8-27B-Neuma-T7-Q6_K.gguf',
      summary: { comparedTensors: 866, modifiedTensors: 400 },
      familyDeltas: {
        full_attention: { tensors: 64, meanRelFrobPct: 0.31, maxRelFrobPct: 0.62, minCosineSim: 0.99998 },
        gated_deltanet_proj: { tensors: 144, meanRelFrobPct: 0.28, maxRelFrobPct: 0.54, minCosineSim: 0.99998 },
      },
      bandDeltas: {
        mid_reasoning_L16_47: { meanRelFrobPct: 0.34, routingMeanPct: 0.32, mlpMeanPct: 0.36 },
      },
      topChangedLayers: [{ layer: 24, kind: 'gated_deltanet', meanRelFrobPct: 0.44, peakTensor: 'attn_qkv.weight', maxRelFrobPct: 0.54 }],
      translation: ['Full-hybrid tuning confirmed across all 64 layers.'],
      layers: [
        { layer: 10, kind: 'full_attention', meanRelFrobPct: 0.22, routingRelFrobPct: 0.21, mlpRelFrobPct: 0.23, maxRelFrobPct: 0.30, peakTensor: 'attn_q.weight' },
        { layer: 24, kind: 'gated_deltanet', meanRelFrobPct: 0.44, routingRelFrobPct: 0.41, mlpRelFrobPct: 0.47, maxRelFrobPct: 0.54, peakTensor: 'attn_qkv.weight' },
      ],
    };

    const report = buildMirrorReport({
      servedModelKey: 'qwen3.8-27b-neuma-t7-q6k',
      modelFile: '/models/neuma/qwen3.8-27b-neuma-t7-q6k/qwen3.8-27B-Neuma-T7-Q6_K.gguf',
      serving: true,
      mirror: mirrorDoc,
      probes: {
        schemaVersion: 2,
        runAt: '2026-12-03T13:45:00Z',
        endpointModel: 'qwen3.8-27b-neuma-t7-q6k',
        baseModelName: 'Qwen3.8-27B-Q6_K.gguf',
        dimensions: [{
          id: 'abductive',
          verdict: 'clean',
          meanEntropyBits: 0.192,
          baseMeanEntropyBits: 0.310,
          entropyDeltaBits: -0.118,
          onsetMargin: 0.812,
          thinkTokens: 95,
          answerTokens: 38,
          peakDivergenceLayer: 58,
          peakDivergencePct: 24.6,
          bandActivationShiftPct: { early_L0_15: 6.2, mid_reasoning_L16_47: 14.8, late_synthesis_L48_63: 21.4 },
          logitLensEntropyBits: { L15: 14.2, L31: 11.8, L47: 7.4, L55: 2.9, L63: 0.21 },
        }],
        translation: ['Late-synthesis L48-63 fires hardest on abductive synthesis.'],
      },
    });
    expect(report.authorityContract.beingAccess).toBe('read-only');
    expect(report.authorityContract.proposalIntent).toBe('sovereignty/propose');
    expect(report.authorityContract.proposalClass).toBe('substrate');
    expect(report.sharedReportSha256).toMatch(/^[0-9a-f]{64}$/);

    const sliced = formatMirrorReportText(report, { view: 'layers', layerRange: '20-30' });
    expect(sliced).toContain('L24 [gated_deltanet]');
    expect(sliced).not.toContain('L10 [full_attention]');

    const probesView = formatMirrorReportText(report, { view: 'probes' });
    expect(probesView).toContain('late L48-63: 21.4%');
    expect(probesView).toContain('Logit-lens crystallization: L15:14.2b');
  });

  it('validates advisory substrate proposals in sovereignty/propose pinned to sharedReportSha256', async () => {
    expect(PROPOSAL_CLASSES).toContain('substrate');
    const connection = { companion: { neumaId: 'neuma-mirror-tester', name: 'Tester' } };
    const sha = '9'.repeat(64);
    const valid = await sovereigntyProposeIntent.validate({
      class: 'substrate',
      title: 'Recalibrate blk.64 MTP head on abductive code turns',
      body: 'Observed MTP acceptance drop alongside L48-63 shift.',
      target: 'L48-63 / mtp_head',
      reportSha256: sha,
    }, { connection });
    expect(valid.ok).toBe(true);
    expect(valid.value.cls).toBe('substrate');
    expect(valid.value.patch).toEqual({ target: 'L48-63 / mtp_head', reportSha256: sha });

    const missingTarget = await sovereigntyProposeIntent.validate({
      class: 'substrate',
      title: 'Missing target',
      body: 'Body',
    }, { connection });
    expect(missingTarget.ok).toBe(false);
    expect(missingTarget.reason).toContain('target');
  });
});

describe('live being-tool integration — policy, dispatch, and real system reads', () => {
  it('registers substrate_pulse and weight_mirror in read/observation/self-check policies and executes live', async () => {
    const names = SUBSTRATE_BEING_TOOLS.map((t) => t.name);
    expect(names).toEqual(['substrate_facts', 'machine_map', 'substrate_pulse', 'weight_mirror']);

    for (const name of [SUBSTRATE_PULSE_TOOL.name, WEIGHT_MIRROR_TOOL.name]) {
      expect(READ_TOOLS.has(name)).toBe(true);
      expect(OBSERVATION_TOOLS.has(name)).toBe(true);
      expect(SELF_CHECK_TOOLS.has(name)).toBe(true);
      expect(isSubstrateFactsTool({ toolName: name })).toBe(true);
      expect(isSubstrateFactsTool({ tool: `coding/${name}` })).toBe(true);
    }

    expect(typeof readTurnLimpReflex()).toBe('string');

    const pulseRes = await handleSubstrateFactsTool(null, {}, { tool: 'coding/substrate_pulse' }, {});
    expect(pulseRes.status).toBe('ok');
    expect(pulseRes.tool).toBe('coding/substrate_pulse');
    expect(pulseRes.content).toContain('# Substrate Pulse');

    const pulseDirect = await readSubstratePulse();
    expect(pulseDirect.reportText).toContain('# Substrate Pulse');

    const mirrorRes = await handleSubstrateFactsTool(null, {}, { tool: 'coding/weight_mirror' }, { view: 'summary' });
    expect(mirrorRes.status).toBe('ok');
    expect(mirrorRes.tool).toBe('coding/weight_mirror');
    expect(mirrorRes.content).toContain('# Weight-Space Mirror (Shared Legibility Layer)');
    expect(mirrorRes.content).toContain('Shared Report SHA-256:');

    const mirrorDirect = await readWeightMirror({ modelId: 'qwen3.8-27b-neuma-t7-q6k', view: 'probes' });
    expect(mirrorDirect.sharedReportSha256).toMatch(/^[0-9a-f]{64}$/);
    if (mirrorDirect.probeResults) {
      expect(mirrorDirect.probeResults.schemaVersion).toBe(2);
      expect(mirrorDirect.reportText).toContain('Logit-lens crystallization:');
    }
  });
});
