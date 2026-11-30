// Episodic layer — […] Retrieval over the episodic log.
//
// Episodes are observations scoped to a SPACE (a project / working context).
// Re-entering a space recalls THAT space's relevant + recent episodes, not
// everything the being has ever lived — resolution control is the whole point.
//
// Retrieval is dependency-free (reuses the pure BM25 engine, no `natural`), so
// it runs inside a portable skill over any StoreAdapter — a neuma's encrypted
// workspace or Claude's plain /memory directory alike.
//
// Two signals, relevance-primary with bounded recency boost:
//   1. relevance — BM25 over the filler-stripped query
//   2. recency   — a bounded boost/tiebreaker over the relevant set (newest first)
// Recency never overrides a stronger lexical match or injects an off-topic
// episode; among equally-relevant episodes, the newer strictly ranks first.
//
// See docs/planning/proposals/memory/continuity-ecosystem.md and experiential-graph.md (Layer 1).

import { createBM25Index, bm25Search } from '../../memory/bm25-engine.js';
import { recallQuery } from '../../memory/query-words.js';
import { standingOf } from '../../epistemic/index.js';
import { GENERAL_SPACE } from '../record.js';
import { recordToText, byRecencyDesc } from './record-util.js';

const DEFAULT_K = 5;          // default resolution budget — episodes per recall
const RECENCY_BOOST = 0.25;   // bounded boost so exact lexical hits win P@1 while updates beat stale copies

const isActiveStanding = (record, includeRefuted) =>
  includeRefuted || standingOf(record) !== 'refuted';

/**
 * Recall episodes relevant to a query, scoped to a space and bounded by a
 * budget. Relevance (BM25) is primary with a bounded recency boost over the
 * relevant set. When in-space hits are thin for a project space, optionally
 * pad ONLY from the general space (never from another project space). Refuted
 * records are excluded by default (pass `{ includeRefuted: true }` for audit).
 * Impure (reads the adapter).
 *
 * @param {Object} adapter - a StoreAdapter (must implement list('episodic', opts))
 * @param {string} query - the recall query
 * @param {Object} [opts]
 * @param {string} [opts.space='general'] - the active space
 * @param {number} [opts.k=5] - max episodes returned (resolution budget)
 * @param {string} [opts.asOf] - time-travel: recall as the record set stood then
 * @param {boolean} [opts.fallbackCrossSpace=true] - pad from general when a project space is thin
 * @param {boolean} [opts.includeRefuted=false] - opt-in audit read of refuted records
 * @returns {Promise<Array<{record: Object, score: number, scope: 'in-space'|'cross-space'}>>}
 */
// impure — reads the adapter (disk IO)
export async function recallEpisodic(adapter, query, opts = {}) {
  const space = typeof opts.space === 'string' && opts.space ? opts.space : GENERAL_SPACE;
  const k = Number.isInteger(opts.k) && opts.k > 0 ? opts.k : DEFAULT_K;
  const fallbackCrossSpace = opts.fallbackCrossSpace !== false;
  const includeRefuted = opts.includeRefuted === true;
  if (typeof query !== 'string' || !query.trim()) return [];

  const inSpace = (await adapter.list('episodic', { space, asOf: opts.asOf }))
    .filter((rec) => isActiveStanding(rec, includeRefuted));
  const ranked = rankByRelevanceAndRecency(inSpace, query, k);
  const result = ranked.map((r) => ({ ...r, scope: 'in-space' }));

  // Pad ONLY from general when a non-general (project) space is thin — never
  // pull episodes from another project space (CORE-005 cross-space isolation).
  if (result.length < k && fallbackCrossSpace && space !== GENERAL_SPACE) {
    const seen = new Set(result.map((r) => r.record.id));
    const general = (await adapter.list('episodic', { space: GENERAL_SPACE, asOf: opts.asOf }))
      .filter((rec) => !seen.has(rec.id) && isActiveStanding(rec, includeRefuted));
    const pad = rankByRelevanceAndRecency(general, query, k - result.length);
    for (const r of pad) result.push({ ...r, scope: 'cross-space' });
  }

  return result;
}

/**
 * Most-recent episodes in a space, regardless of query — the always-loaded
 * […] tail (the design's in-space recent ≤ R).
 * Refuted records are excluded by default (`{ includeRefuted: true }` for audit).
 * Impure (reads the adapter).
 * @param {Object} adapter - a StoreAdapter
 * @param {Object} [opts]
 * @param {string} [opts.space='general']
 * @param {number} [opts.limit=5]
 * @param {string} [opts.asOf]
 * @param {boolean} [opts.includeRefuted=false]
 * @returns {Promise<Object[]>} records, newest first
 */
// impure — reads the adapter (disk IO)
export async function recentEpisodes(adapter, opts = {}) {
  const space = typeof opts.space === 'string' && opts.space ? opts.space : GENERAL_SPACE;
  const limit = Number.isInteger(opts.limit) && opts.limit > 0 ? opts.limit : DEFAULT_K;
  const includeRefuted = opts.includeRefuted === true;
  const inSpace = (await adapter.list('episodic', { space, asOf: opts.asOf }))
    .filter((rec) => isActiveStanding(rec, includeRefuted));
  return [...inSpace].sort(byRecencyDesc).slice(0, limit);
}

const hasValidTimestamp = (rec) => !Number.isNaN(Date.parse(rec?.recordedAt ?? ''));

// pure — rank by BM25 relevance over the filler-stripped query with a bounded
// recency boost over the relevant set only. Returns [] when nothing scores.
function rankByRelevanceAndRecency(records, query, k) {
  if (!records.length) return [];
  const cleanQuery = recallQuery(query);
  const byId = new Map(records.map((r) => [r.id, r]));
  const index = createBM25Index(records.map((r) => ({ id: r.id, text: recordToText(r) })));
  const relevance = bm25Search(index, cleanQuery, records.length); // every scoring doc
  if (relevance.length === 0) return [];

  // Rank the relevant set newest-first so recency applies a bounded multiplicative
  // boost [0, RECENCY_BOOST]: exact lexical matches win P@1 while equally-relevant
  // or updated facts still prefer the newer record.
  const recencyOrder = relevance
    .map((hit) => byId.get(hit.id))
    .sort(byRecencyDesc);
  const recencyRank = new Map(recencyOrder.map((rec, idx) => [rec.id, idx]));
  const denom = Math.max(1, recencyOrder.length - 1);

  const scored = relevance
    .map((hit) => {
      const record = byId.get(hit.id);
      const valid = hasValidTimestamp(record);
      const normRecency = valid
        ? (recencyOrder.length === 1 ? 1 : (denom - recencyRank.get(hit.id)) / denom)
        : 0;
      const score = hit.score * (1 + RECENCY_BOOST * normRecency);
      return { record, score };
    })
    .sort((a, b) => {
      const d = b.score - a.score;
      if (Math.abs(d) > 1e-9) return d;
      return byRecencyDesc(a.record, b.record);
    });
  return scored.slice(0, k);
}

