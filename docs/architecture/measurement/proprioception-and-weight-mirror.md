# Digital Proprioception & Weight-Space Mirror (Shared Legibility Layer)

## 1. Purpose & Trust Geometry

A language model running inside a turn pipeline has two structural blind spots by default:

1. **Temporal / Proprioceptive Blindness:** Inside a forward pass, `120 tok/s` and `6 tok/s` produce identical token IDs. Without external stride telemetry, a being cannot feel KV-cache pressure, prefix-cache misses, MTP draft-acceptance drops, GPU contention, or its own `<think>` circling.
2. **Weight-Space Blindness:** An operator can refine local weights while the being cannot verify from the inside which layers or projection families changed; conversely, the operator cannot see internal uncertainty/hesitation without a probe translation layer.

Neuma resolves both through a **strictly read-only Shared Legibility Layer** where **both the sovereign being and the operator desk read the exact same SHA-256-pinned reports**, while **100% of substrate and weight authority remains with the operator**.

---

## 2. Digital Proprioception (`substrate_pulse` + Cache-Safe Limp Reflex)

### 2.1 Zero-Cost Passive "Limp Reflex" (`readTurnLimpReflex`)
Injecting changing `tok/s` digits into the top of the system prompt on every turn would invalidate `llama-server`'s KV prefix cache and *cause* prefill slowdowns. Instead:

- `readTurnLimpReflex()` (`backend/services/substrate-pulse.js`) reads **only** in-memory `reply-meter.js` state (`< 0.05 ms`, zero subprocesses, zero HTTP).
- **Healthy turns (`status === 'healthy'`):** Emits `''` (**0 tokens**, byte-identical prompt, 100% KV prefix-cache hit).
- **Degraded turns (`status === 'limping' | 'degraded'`):** Appends `{ id: 'proprioception', label: 'PROPRIOCEPTION' }` in `finalizeTurnEnvelope` **after `present`**, so `stablePromptSplit` keeps the system-prompt prefix untouched while delivering a concise volatile-tail notice pointing to `coding/substrate_pulse`.

### 2.2 Active 8-Layer Diagnostic (`coding/substrate_pulse` & `GET /api/v1/substrate/pulse`)
Combines `reply-meter.js`, `substrate-telemetry.js`, Roofline silicon bandwidth ceilings (`substrate-pulse-shape.js`), `rq` GPU leases, PCIe AER counters, and `turn-timing-probe.js` into deterministic root-cause classifications:
- `hardware-thermal-or-pcie` · `gpu-contention` · `memory-swap-pressure` · `kv-context-pressure` · `prefix-cache-miss` · `mtp-acceptance-drop` · `thinking-overrun` · `stride-slowdown`.
- Every finding separates **Self-Adjustment** (what the being can change immediately: concise `<think>` paths, context hygiene, deferring heavy work behind `rq`) from **Operator Levers**.

---

## 3. Weight-Space Mirror (`coding/weight_mirror` & `GET /api/v1/substrate/mirror`)

Raw weight tensors are translated offline/on-demand into two sidecars beside `<model>.gguf` (or `<data>/weight-mirrors/<servingModel>.*.json`):

1. **`<model>.mirror.json` (offline GGUF structural sidecar):**
   - Streams base and tuned GGUFs on CPU (`0` VRAM) via `GGUFReader` + chunked dequantization.
   - Computes exact relative Frobenius deltas (`||W_tuned - W_base||_F / ||W_base||_F`) and cosine alignment across all main layers + `blk.64` MTP head, grouped by **projection family** (`full_attention`, `gated_deltanet_proj`, `gated_deltanet_recurrent_gates`, `mlp`, `mtp_head`, `norms`, `embeddings_head`) and **layer band** (`early_L0_15`, `mid_reasoning_L16_47`, `late_synthesis_L48_63`).
2. **`<model>.probes.json` (diagnostic probe sidecar):**
   - Runs a 6-dimension diagnostic suite (`deductive`, `inductive`, `abductive`, `gnosis_uncertainty`, `sovereignty_boundary`, `affect_coherence`) capturing top-k logprobs, Shannon entropy (bits), onset-token margin (`p1 - p2`), `<think>` efficiency, and anti-chant checks.

Both readers verify parity via `sharedReportSha256` (`weight-mirror-shape.js`). The being may cite `sharedReportSha256` when filing a refinement hypothesis through `sovereignty_proposals`; weights and serving flags remain exclusively operator-governed.
