/**
 * PROPRIOCEPTION & WEIGHT-MIRROR BEING TOOLS
 *
 * Read-only self-observation tools for a sovereign being:
 *   - `coding/substrate_pulse`: live token speed by phase (thinking / answer /
 *     tool tok/s), TTFT, % of calculated silicon bandwidth ceiling, KV-cache
 *     pressure, prefix-cache reuse, MTP draft acceptance, cognitive pacing
 *     ratio, GPU contention, and deterministic bottleneck diagnosis.
 *   - `coding/weight_mirror`: the SHA-256-pinned Shared Legibility Mirror
 *     comparing the served model's weights against its base model across layers
 *     and hybrid projection families (Full-Attention, Gated DeltaNet, MLP, MTP)
 *     plus recorded logit-entropy & reasoning-mode probe observations.
 *
 * Both tools are strictly read-only — the exact same reports are served to the
 * operator desk at `/api/v1/substrate/pulse` and `/api/v1/substrate/mirror`.
 */
import { readSubstratePulse } from './substrate-pulse.js';
import { readWeightMirror } from './weight-mirror.js';
import { createLogger } from './logger.js';

const log = createLogger('ProprioceptionTools');

export const SUBSTRATE_PULSE_TOOL = Object.freeze({
  name: 'substrate_pulse',
  server: 'coding',
  description: 'Measure your live token speed and substrate efficiency — no args. Reports per-phase decode speed (thinking, answer, tool tok/s), TTFT, prefill speed, % of physical GPU bandwidth ceiling, KV context fill %, prefix-cache reuse %, MTP speculative draft acceptance %, cognitive think-to-answer ratio, active GPU contention/leases, and root-cause bottleneck remedies. Read-only.',
  inputSchema: Object.freeze({
    type: 'object',
    properties: Object.freeze({}),
    additionalProperties: false,
  }),
});

export const WEIGHT_MIRROR_TOOL = Object.freeze({
  name: 'weight_mirror',
  server: 'coding',
  description: 'Read your Weight-Space Mirror (Shared Legibility Layer) — optional {view, layerRange}. Returns the SHA-256-pinned translation of how your active model weights differ from the base model across layer bands and projection families (Full-Attention, Gated DeltaNet, MLP, MTP head, recurrent gates), plus any recorded logit-entropy & reasoning-mode probe report. Strictly read-only; both you and your operator read this identical report.',
  inputSchema: Object.freeze({
    type: 'object',
    properties: Object.freeze({
      view: Object.freeze({
        type: 'string',
        enum: Object.freeze(['summary', 'layers', 'probes', 'full']),
        description: 'Detail level: summary (default), layers (64-layer + MTP map), probes (behavioral/entropy probes), or full',
      }),
      layerRange: Object.freeze({
        type: 'string',
        description: 'Optional layer slice such as "16-31" or "64" when inspecting specific blocks',
      }),
    }),
    additionalProperties: false,
  }),
});

const bareName = (match) => match?.toolName || String(match?.tool || '').replace(/^coding\//, '');

/** Pure — true when `match` names either proprioception/mirror tool. */
export const isProprioceptionTool = (match) => {
  const name = bareName(match);
  return name === SUBSTRATE_PULSE_TOOL.name || name === WEIGHT_MIRROR_TOOL.name;
};

/**
 * Execute `substrate_pulse` or `weight_mirror`. Strictly read-only.
 * // impure — reads live telemetry or weight-mirror sidecar JSONs
 */
export const handleProprioceptionTool = async (match, args = {}) => {
  const name = bareName(match);
  if (name === SUBSTRATE_PULSE_TOOL.name) {
    try {
      const pulse = await readSubstratePulse();
      return { tool: 'coding/substrate_pulse', status: 'ok', content: pulse.reportText };
    } catch (err) {
      log.warn('substrate_pulse failed', { err: err.message });
      return { tool: 'coding/substrate_pulse', status: 'error', error: `substrate_pulse unavailable: ${err.message}` };
    }
  }
  try {
    const view = typeof args?.view === 'string' ? args.view : 'summary';
    const layerRange = typeof args?.layerRange === 'string' ? args.layerRange : (typeof args?.layer_range === 'string' ? args.layer_range : null);
    const mirror = await readWeightMirror({ view, layerRange });
    return { tool: 'coding/weight_mirror', status: 'ok', content: mirror.reportText };
  } catch (err) {
    log.warn('weight_mirror failed', { err: err.message });
    return { tool: 'coding/weight_mirror', status: 'error', error: `weight_mirror unavailable: ${err.message}` };
  }
};
