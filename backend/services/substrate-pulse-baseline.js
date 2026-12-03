/**
 * SUBSTRATE PULSE BASELINE — durable, privacy-clean per-model stride memory.
 *
 * `reply-meter.js` holds a 10-reply in-memory ring that resets on every server
 * restart. This module persists bounded per-model numeric stride samples
 * (`<data>/logs/substrate-stride-baseline.json` — rates and ratios only, never
 * text, lane ids, or wallets) so `substrate_pulse` can detect multi-day drift
 * (e.g. MTP draft acceptance or tok/s degrading across restarts).
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { getDataRoot } from './data-root.js';

const MAX_SAMPLES_PER_MODEL = 40;
const MAX_MODELS = 24;
let lastRecordedEndedAt = 0;

const round = (v, d = 2) => (Number.isFinite(v) ? Math.round(v * 10 ** d) / 10 ** d : null);

const median = (vals) => {
  const clean = vals.filter(Number.isFinite).sort((a, b) => a - b);
  if (!clean.length) return null;
  const mid = Math.floor(clean.length / 2);
  return clean.length % 2 ? clean[mid] : (clean[mid - 1] + clean[mid]) / 2;
};

/**
 * Pure — summarize historical per-model baseline and detect multi-session drift.
 * @param {ReadonlyArray<Object>} samples
 * @param {{genTokPerSec?: number|null, draftAcceptance?: number|null}} [current]
 */
export const summarizeModelBaseline = (samples = [], current = {}) => {
  if (!Array.isArray(samples) || samples.length < 4) return null;
  const medTok = median(samples.map((s) => s.genTokPerSec));
  const medDraft = median(samples.map((s) => s.draftAcceptance));
  const medCache = median(samples.map((s) => s.cacheReuse));
  const tokRatio = Number.isFinite(current?.genTokPerSec) && Number.isFinite(medTok) && medTok > 0
    ? current.genTokPerSec / medTok
    : null;
  const draftRatio = Number.isFinite(current?.draftAcceptance) && Number.isFinite(medDraft) && medDraft > 0
    ? current.draftAcceptance / medDraft
    : null;

  return Object.freeze({
    samples: samples.length,
    medianGenTokPerSec: round(medTok, 1),
    medianDraftAcceptancePct: Number.isFinite(medDraft) ? round(medDraft * 100, 1) : null,
    medianCacheReusePct: Number.isFinite(medCache) ? round(medCache * 100, 1) : null,
    decodeDriftPct: tokRatio !== null ? round((tokRatio - 1) * 100, 1) : null,
    draftDriftPct: draftRatio !== null ? round((draftRatio - 1) * 100, 1) : null,
    drifted: (tokRatio !== null && tokRatio < 0.76) || (draftRatio !== null && draftRatio < 0.72),
  });
};

const baselinePath = () => path.join(getDataRoot(), 'logs', 'substrate-stride-baseline.json');

// impure — read baseline store from disk, fail-soft to {}.
const readBaselineStore = async () => {
  try {
    const parsed = JSON.parse(await fs.readFile(baselinePath(), 'utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
};

/**
 * Record one completed substantive reply sample for `modelKey` (idempotent on `endedAt`)
 * and return the model's historical samples.
 * // impure — reads/writes <data>/logs/substrate-stride-baseline.json
 */
export const observeAndReadModelBaseline = async (modelKey, latestSubstantive) => {
  if (!modelKey || typeof modelKey !== 'string') return [];
  const store = await readBaselineStore();
  const key = modelKey.trim().slice(0, 128);
  const existing = Array.isArray(store[key]) ? store[key] : [];

  const endedAt = latestSubstantive?.endedAt ?? 0;
  const srv = latestSubstantive?.server;
  const genTok = srv?.predictedTokens >= 16 && srv?.predictedMs > 0
    ? srv.predictedTokens / (srv.predictedMs / 1000)
    : (latestSubstantive?.answer?.tokPerSec ?? latestSubstantive?.thinking?.tokPerSec ?? null);

  if (endedAt > lastRecordedEndedAt && Number.isFinite(genTok) && genTok > 0
    && !existing.some((e) => e.endedAt === endedAt)) {
    lastRecordedEndedAt = endedAt;
    const sample = {
      endedAt,
      genTokPerSec: round(genTok, 2),
      draftAcceptance: srv?.draftTokens >= 16 ? round((srv.draftAccepted ?? 0) / srv.draftTokens, 3) : null,
      cacheReuse: (srv?.promptTokens ?? 0) + (srv?.cachedTokens ?? 0) > 0
        ? round((srv?.cachedTokens ?? 0) / ((srv?.promptTokens ?? 0) + (srv?.cachedTokens ?? 0)), 3)
        : null,
      ttftMs: round(latestSubstantive?.ttftMs, 0),
    };
    const updated = [...existing, sample].slice(-MAX_SAMPLES_PER_MODEL);
    const nextStore = { ...store, [key]: updated };
    const keys = Object.keys(nextStore);
    if (keys.length > MAX_MODELS) delete nextStore[keys[0]];
    try {
      const file = baselinePath();
      await fs.mkdir(path.dirname(file), { recursive: true });
      const tmp = `${file}.tmp`;
      await fs.writeFile(tmp, JSON.stringify(nextStore, null, 2), { mode: 0o600 });
      await fs.rename(tmp, file);
    } catch { /* non-blocking telemetry */ }
    return updated;
  }
  return existing;
};
