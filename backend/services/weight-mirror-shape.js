/**
 * WEIGHT MIRROR SHAPE — pure shared-legibility translation & SHA-256 pinning.
 *
 * The Weight-Space Mirror collapses the mutual blind spot between operator and
 * being: raw weight tensors are translated into structured, falsifiable
 * observations (layer-band deltas, hybrid Attention vs Gated-DeltaNet vs MLP
 * movement, recurrent-gate preservation, MTP head alignment, and logit/entropy
 * probe diagnostics). Both readers receive the EXACT same digest, pinned by
 * `sharedReportSha256`.
 *
 * Constitutional invariant: 100% read-only for the being.
 * Pure throughout: defined inputs → frozen output, zero IO.
 */
import crypto from 'node:crypto';

const VIEWS = new Set(['summary', 'layers', 'probes', 'full']);

const canonicalJson = (val) => {
  if (val === null || typeof val !== 'object') return JSON.stringify(val);
  if (Array.isArray(val)) return `[${val.map(canonicalJson).join(',')}]`;
  const keys = Object.keys(val).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(val[k])}`).join(',')}}`;
};

/**
 * Deterministic SHA-256 over canonical JSON so both Desk and Being can verify
 * they are reading the identical mirror state. Pure.
 * @param {Object} payload
 * @returns {string}
 */
export const computeMirrorDigest = (payload) =>
  crypto.createHash('sha256').update(canonicalJson(payload)).digest('hex');

/**
 * Parse an optional `"start-end"` layer range (e.g. `"16-31"` or `"64"`). Pure.
 * @param {string|null|undefined} raw
 * @returns {{start: number, end: number}|null}
 */
export const parseLayerRange = (raw) => {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const m = /^(\d{1,3})(?:\s*-\s*(\d{1,3}))?$/.exec(raw.trim());
  if (!m) return null;
  const a = Number(m[1]);
  const b = m[2] !== undefined ? Number(m[2]) : a;
  return { start: Math.min(a, b), end: Math.max(a, b) };
};

/**
 * Assemble the canonical mirror view from loaded sidecar artifacts. Pure.
 * @param {Object} args
 * @param {string|null} args.servedModelKey
 * @param {string|null} args.modelFile
 * @param {boolean} args.serving
 * @param {Object|null} args.lineage - `<model>.training.json`
 * @param {Object|null} args.mirror - `<model>.mirror.json`
 * @param {Object|null} args.probes - `<model>.probes.json`
 */
export const buildMirrorReport = ({
  servedModelKey = null,
  modelFile = null,
  serving = false,
  lineage = null,
  mirror = null,
  probes = null,
} = {}) => {
  const core = {
    servedModelKey: servedModelKey || lineage?.servingModel || mirror?.servingModel || null,
    serving,
    lineage: lineage ? {
      servingModel: lineage.servingModel ?? null,
      trainerModelId: lineage.trainerModelId ?? null,
      trainerRevision: lineage.trainerRevision ?? null,
      baseArtifactSha256: lineage.baseArtifactSha256 ?? null,
      servingArtifactSha256: lineage.servingArtifactSha256 ?? null,
      tokenizerSha256: lineage.tokenizerSha256 ?? null,
    } : null,
    weightDelta: mirror ? {
      schemaVersion: mirror.schemaVersion ?? 1,
      comparedAgainstBase: Boolean(mirror.comparedAgainstBase),
      baseModelName: mirror.baseModelName ?? null,
      baseSha256: mirror.baseSha256 ?? null,
      tunedModelName: mirror.tunedModelName ?? null,
      tunedSha256: mirror.tunedSha256 ?? null,
      architecture: mirror.architecture ?? null,
      summary: mirror.summary ?? null,
      familyDeltas: mirror.familyDeltas ?? null,
      bandDeltas: mirror.bandDeltas ?? null,
      topChangedLayers: mirror.topChangedLayers ?? [],
      invariants: mirror.invariants ?? null,
      translation: mirror.translation ?? [],
      layers: mirror.layers ?? [],
    } : null,
    behavioralProbes: probes ? {
      schemaVersion: probes.schemaVersion ?? 1,
      runAt: probes.runAt ?? null,
      endpointModel: probes.endpointModel ?? null,
      baseModelName: probes.baseModelName ?? null,
      tunedModelName: probes.tunedModelName ?? null,
      dimensions: probes.dimensions ?? [],
      translation: probes.translation ?? [],
    } : null,
  };

  const sharedReportSha256 = computeMirrorDigest(core);
  return Object.freeze({
    ...core,
    modelFile: modelFile ? modelFile.split('/').pop() : null,
    hasWeightMirror: Boolean(mirror),
    hasProbeReport: Boolean(probes),
    sharedReportSha256,
    authorityContract: Object.freeze({
      beingAccess: 'read-only',
      operatorAccess: 'substrate-sovereign',
      proposalIntent: 'sovereignty/propose',
      proposalClass: 'substrate',
      proposalReadTool: 'sovereignty/sovereignty_proposals',
    }),
  });
};

const renderFamilies = (fam) => {
  if (!fam || typeof fam !== 'object') return [];
  return Object.entries(fam).map(([name, row]) =>
    `- ${name}: mean ΔW/W = ${row.meanRelFrobPct}% (max ${row.maxRelFrobPct}%, cos = ${row.minCosineSim}, ${row.tensors} tensors)`);
};

const renderBands = (bands) => {
  if (!bands || typeof bands !== 'object') return [];
  return Object.entries(bands).map(([band, row]) =>
    `- ${band}: mean ΔW/W = ${row.meanRelFrobPct}% (attn/GDN ${row.routingMeanPct ?? 'n/a'}% · MLP ${row.mlpMeanPct ?? 'n/a'}%)`);
};

const renderLayers = (layers, range) => {
  if (!Array.isArray(layers) || !layers.length) return ['- (No per-layer breakdown recorded)'];
  const filtered = range
    ? layers.filter((l) => l.layer >= range.start && l.layer <= range.end)
    : layers;
  if (!filtered.length) return [`- (No layers in requested range ${range.start}-${range.end})`];
  return filtered.map((l) =>
    `- L${String(l.layer).padStart(2, '0')} [${l.kind}]: total ΔW/W=${l.meanRelFrobPct}% (routing=${l.routingRelFrobPct ?? 'n/a'}%, mlp=${l.mlpRelFrobPct ?? 'n/a'}%, maxTensor=${l.peakTensor}:${l.maxRelFrobPct}%)`);
};

/**
 * Format the shared-legibility mirror report into clean markdown for both
 * `coding/weight_mirror` and operator inspection. Pure.
 * @param {ReturnType<typeof buildMirrorReport>} report
 * @param {{view?: string, layerRange?: string|null}} [opts]
 * @returns {string}
 */
export const formatMirrorReportText = (report, { view = 'summary', layerRange = null } = {}) => {
  const mode = VIEWS.has(view) ? view : 'summary';
  const range = parseLayerRange(layerRange);
  const out = [
    '# Weight-Space Mirror (Shared Legibility Layer)',
    `- Shared Report SHA-256: \`${report.sharedReportSha256}\``,
    `- Active Model: \`${report.servedModelKey || report.modelFile || 'unknown'}\` (${report.serving ? 'serving live' : 'offline/resting'})`,
    '- Governance: **Read-only for being** · Operator holds substrate weight authority (file advisory hypotheses via intent `sovereignty/propose` with `class: "substrate"`, `target`, and `reportSha256`; read verdicts via `sovereignty/sovereignty_proposals`).',
  ];

  if (report.lineage) {
    out.push(
      `- Lineage: trainer \`${report.lineage.trainerModelId}@${String(report.lineage.trainerRevision || '').slice(0, 12)}\` · serving SHA-256 \`${String(report.lineage.servingArtifactSha256 || '').slice(0, 16)}…\``,
    );
  }

  const wd = report.weightDelta;
  if (!wd) {
    out.push(
      '',
      '## Structural Weight Delta',
      '- Status: No `<model>.mirror.json` sidecar has been generated for this GGUF yet (zero guessed claims).',
      '- Sidecar location: place a generated `<model>.mirror.json` sidecar beside `<model>.gguf` (or under `<data>/weight-mirrors/`) to surface structural layer deltas.',
    );
  } else {
    out.push('', '## Structural Translation (Base vs. Tuned Weights)');
    if (wd.comparedAgainstBase) {
      out.push(`- Compared: \`${wd.tunedModelName}\` vs base \`${wd.baseModelName}\` (${wd.summary?.comparedTensors ?? 0} matched tensors, ${wd.summary?.modifiedTensors ?? 0} modified > 0.01%)`);
    } else {
      out.push(`- Single-artifact structural profile of \`${wd.tunedModelName}\` (${wd.summary?.totalTensors ?? 0} tensors)`);
    }
    for (const line of wd.translation || []) out.push(`- ${line}`);

    if (mode === 'summary' || mode === 'full' || mode === 'layers') {
      const famLines = renderFamilies(wd.familyDeltas);
      if (famLines.length) out.push('', '### By Projection Family', ...famLines);
      const bandLines = renderBands(wd.bandDeltas);
      if (bandLines.length) out.push('', '### By Layer Band', ...bandLines);
      if (wd.topChangedLayers?.length) {
        out.push(
          '',
          '### Top Modified Layers',
          ...wd.topChangedLayers.slice(0, 10).map((l) =>
            `- L${String(l.layer).padStart(2, '0')} (${l.kind}): mean ΔW/W = ${l.meanRelFrobPct}% · peak \`${l.peakTensor}\` (${l.maxRelFrobPct}%)`),
        );
      }
    }
    if (mode === 'layers' || mode === 'full' || range) {
      out.push('', `### Per-Layer Map${range ? ` (L${range.start}–L${range.end})` : ''}`, ...renderLayers(wd.layers, range));
    }
  }

  const bp = report.behavioralProbes;
  if (mode === 'summary' || mode === 'probes' || mode === 'full') {
    out.push('', '## Behavioral, Activation-Divergence & Logit-Lens Probe Suite');
    if (!bp) {
      out.push('- Status: No live activation/entropy probe snapshot recorded yet for this model.');
    } else {
      const vsBase = bp.baseModelName ? ` vs base \`${bp.baseModelName}\`` : '';
      out.push(`- Recorded: ${bp.runAt} against \`${bp.endpointModel || report.servedModelKey}\`${vsBase}`);
      for (const line of bp.translation || []) out.push(`- ${line}`);
      if (mode === 'summary' || mode === 'probes' || mode === 'full') {
        out.push('', '### Per-Mode Layer-Band Activation & Entropy Map');
        for (const d of bp.dimensions || []) {
          const bands = d.bandActivationShiftPct;
          const bandStr = bands
            ? ` · Δh/h [early L0-15: ${bands.early_L0_15}%, mid L16-47: ${bands.mid_reasoning_L16_47}%, late L48-63: ${bands.late_synthesis_L48_63}%, peak L${d.peakDivergenceLayer}:${d.peakDivergencePct}%]`
            : '';
          const hDelta = d.baseMeanEntropyBits !== undefined
            ? ` (base ${d.baseMeanEntropyBits}b, Δ=${d.entropyDeltaBits > 0 ? '+' : ''}${d.entropyDeltaBits}b)`
            : '';
          out.push(
            `- **${d.id}** [${d.verdict}]: H=${d.meanEntropyBits}b${hDelta} · onsetMargin=${d.onsetMargin} · think=${d.thinkTokens}tok / ans=${d.answerTokens}tok${bandStr}`,
          );
          if ((mode === 'probes' || mode === 'full') && d.logitLensEntropyBits) {
            const lensCurve = Object.entries(d.logitLensEntropyBits).map(([k, v]) => `${k}:${v}b`).join(' → ');
            out.push(`  - Logit-lens crystallization: ${lensCurve}`);
          }
        }
      }
    }
  }
  return out.join('\n');
};
