// Semantic layer — […] The distilled through-line
// of a being's experience, consolidated from its episodes.
//
// Consolidation is two-phase, by design:
//   1. DETERMINISTIC clustering — group related episodes (community-detection,
//      pure, no model).
//   2. LLM summarization — write each cluster's through-line in the being's own
//      voice. The summarizer is INJECTED (`summarize(snippets, ctx) => text`), so
//      the engine is model-agnostic: a neuma plugs its own conduit, the portable
//      skill plugs the host model, a rig plugs a small local model (gemma-3-4b).
//      The engine is provable end-to-end with a deterministic summarizer (the
//      injection seam IS the contract — not a mock of an execution boundary); the
//      LLM half is proven separately against a real model.
//
// Idempotence + refinement (supersede-not-delete):
//   - each semantic record carries meta.memberHash (stable cluster identity) and
//     meta.memberIds (the episodes it summarizes).
//   - a cluster whose member set is UNCHANGED (same hash) is skipped — no
//     re-summarization, no churn.
//   - a cluster that EVOLVED (shares a majority of members with a prior semantic
//     record but isn't identical) SUPERSEDES that prior record — the old
//     through-line is retired, never deleted.
//
// Dependency-light: reuses the pure community-detection + BM25 engines. See
// docs/planning/proposals/memory/continuity-ecosystem.md and experiential-graph.md (Stage C).

import { createHash } from 'crypto';
import { buildCommunities } from '../../memory/community-detection.js';
import { createBM25Index, bm25Search } from '../../memory/bm25-engine.js';
import {
  assertStanding,
  makeGnosisReceipt,
  makeEpistemicMeta,
  standingOf,
} from '../../epistemic/index.js';
import { makeRecord, GENERAL_SPACE } from '../record.js';
import { recordToText, byRecencyDesc } from './record-util.js';

const DEFAULT_K = 5;
const MIN_CLUSTER_SIZE = 2;          // a through-line needs ≥2 episodes
const SUPERSEDE_OVERLAP = 0.5;       // share >50% of members ⇒ the same evolving cluster
const CONSOLIDATION_STANDINGS = Object.freeze(['gnosis', 'claim', 'subjective', null]);

/** Stable identity of a cluster: sha256 of its sorted member ids (short).
 *  Internal — pure. */
function memberHash(memberIds) {
  const canonical = [...memberIds].map(String).sort().join('|');
  return createHash('sha256').update(canonical).digest('hex').slice(0, 16);
}

/** Overlap coefficient |A∩B| / min(|A|,|B|) between two id lists. Pure. */
function overlap(a, b) {
  if (!a.length || !b.length) return 0;
  const setB = new Set(b);
  let inter = 0;
  for (const x of a) if (setB.has(x)) inter += 1;
  return inter / Math.min(a.length, b.length);
}

const spaceOf = (record) =>
  (typeof record?.space === 'string' && record.space.trim() ? record.space.trim() : GENERAL_SPACE);

/** Partition episodes by (space, epistemic standing) before clustering so
 *  separate project spaces never merge into general and disproven claims
 *  (`refuted`) never consolidate into semantic truths. Pure. */
function partitionConsolidationBuckets(episodes) {
  const bySpace = new Map();
  for (const ep of episodes) {
    const standing = standingOf(ep);
    if (standing === 'refuted') continue;
    const epSpace = spaceOf(ep);
    let standingMap = bySpace.get(epSpace);
    if (!standingMap) {
      standingMap = new Map(CONSOLIDATION_STANDINGS.map((s) => [s, []]));
      bySpace.set(epSpace, standingMap);
    }
    standingMap.get(standing).push(ep);
  }
  const buckets = [];
  for (const [epSpace, standingMap] of bySpace) {
    for (const standing of CONSOLIDATION_STANDINGS) {
      const list = standingMap.get(standing);
      if (list.length > 0) buckets.push([epSpace, standing, list]);
    }
  }
  return buckets;
}

/** Build epistemic metadata for a consolidated semantic record. For gnosis,
 *  attaches a derivation receipt referencing the verified member episode ids. Pure. */
function buildSemanticEpistemic(standing, cluster, space, verifiedAt) {
  if (standing === null) return undefined;
  if (standing === 'gnosis') {
    const evidenceRef = [...cluster.memberIds].map(String).sort();
    const receipt = makeGnosisReceipt({
      method: 'derivation',
      observed: `Consolidated semantic gnosis from ${evidenceRef.length} verified gnosis episodes (${cluster.label})`,
      verifiedAt,
      scope: space || GENERAL_SPACE,
      evidenceRef,
    });
    return makeEpistemicMeta({ standing: 'gnosis', receipt });
  }
  return makeEpistemicMeta({ standing });
}

/** Rank a pre-filtered list of semantic records by BM25 relevance. Pure. */
function rankSemanticRecords(records, query, k) {
  if (!records.length) return [];
  const byId = new Map(records.map((r) => [r.id, r]));
  const index = createBM25Index(records.map((r) => ({ id: r.id, text: recordToText(r) })));
  const hits = bm25Search(index, query, k);
  return hits.map((h) => ({ record: byId.get(h.id), score: h.score }));
}

// impure — the CURRENT semantic records: superseded ones removed via their
// `supersedes` links, regardless of adapter behavior, and refuted records
// excluded by default (opt-in `{ includeRefuted: true }` for audit).
async function currentSemantic(adapter, opts = {}) {
  const includeRefuted = opts?.includeRefuted === true;
  const all = await adapter.list('semantic', { space: opts?.space, asOf: opts?.asOf });
  const supersededIds = new Set(all.map((r) => r.supersedes).filter(Boolean));
  return all.filter((r) => !supersededIds.has(r.id) && (includeRefuted || standingOf(r) !== 'refuted'));
}

/**
 * Consolidate episodes into semantic through-lines. Clusters deterministically,
 * summarizes each NEW or EVOLVED cluster via the injected summarizer, and writes
 * the result as a semantic record (superseding a prior through-line when a
 * cluster evolved). Unchanged clusters are skipped (idempotent). Impure (reads +
 * writes the adapter, calls the summarizer).
 *
 * @param {Object} adapter - a StoreAdapter
 * @param {Object} opts
 * @param {(snippets: string[], ctx: {label: string}) => Promise<string>} opts.summarize
 *   REQUIRED. Given a cluster's episode snippets (and its keyword label), returns
 *   its through-line text.
 * @param {string} [opts.space] - scope the episodes/semantics to a space
 * @param {number} [opts.minClusterSize=2]
 * @param {number} [opts.threshold=0.1] - community-detection similarity threshold
 * @param {string} [opts.now] - injectable timestamp (deterministic tests)
 * @returns {Promise<{written: Object[], skipped: Array<{reason: string, hash: string}>, clusters: number}>}
 */
// impure — reads + writes the adapter and calls the injected summarizer
export async function consolidate(adapter, opts = {}) {
  opts = opts || {};
  const { summarize, space, now } = opts;
  if (typeof summarize !== 'function') {
    throw new Error('consolidate: a summarize(snippets, ctx) => text function is required');
  }
  const minClusterSize = Number.isInteger(opts.minClusterSize) && opts.minClusterSize > 0 ? opts.minClusterSize : MIN_CLUSTER_SIZE;
  const threshold = typeof opts.threshold === 'number' ? opts.threshold : 0.1;

  const episodes = await adapter.list('episodic', { space });
  const byId = new Map(episodes.map((e) => [e.id, e]));
  const buckets = partitionConsolidationBuckets(episodes);
  if (!buckets.length) return { written: [], skipped: [], clusters: 0 };

  // current (non-superseded, non-refuted) semantic records, indexed by (space, hash) for idempotence
  const existing = (await currentSemantic(adapter, { space })).filter((r) => r.meta && r.meta.memberHash);
  const hashKey = (sp, h) => `${sp}::${h}`;
  const byHash = new Map(existing.map((r) => [hashKey(spaceOf(r), r.meta.memberHash), r]));

  const written = [];
  const skipped = [];
  let totalClusters = 0;

  for (const [bucketSpace, standing, bucketEpisodes] of buckets) {
    const docs = bucketEpisodes.map((e) => ({ id: e.id, text: recordToText(e) })).filter((d) => d.text);
    if (!docs.length) continue;

    const clusters = buildCommunities(docs, { threshold }).filter((c) => c.size >= minClusterSize);
    totalClusters += clusters.length;

    for (const cluster of clusters) {
      const hash = memberHash(cluster.memberIds);
      if (byHash.has(hashKey(bucketSpace, hash))) { skipped.push({ reason: 'unchanged', hash }); continue; } // idempotent

      const snippets = cluster.memberIds.map((id) => recordToText(byId.get(id))).filter(Boolean);
      if (!snippets.length) { skipped.push({ reason: 'no-text', hash }); continue; }

      const summary = String(await summarize(snippets, { label: cluster.label, standing, space: bucketSpace }) || '').trim();
      if (!summary) { skipped.push({ reason: 'empty-summary', hash }); continue; }

      // an evolved cluster (majority-overlap within the SAME space & standing) supersedes its prior through-line
      const prior = existing.find(
        (r) => spaceOf(r) === bucketSpace
          && standingOf(r) === standing
          && overlap(cluster.memberIds, r.meta.memberIds || []) > SUPERSEDE_OVERLAP,
      );
      const stamp = now || new Date().toISOString();
      const epistemic = buildSemanticEpistemic(standing, cluster, bucketSpace, stamp);
      const rec = makeRecord({
        layer: 'semantic',
        content: summary,
        space: bucketSpace,
        supersedes: prior ? prior.id : undefined,
        ...(epistemic ? { epistemic } : {}),
        meta: { memberHash: hash, memberIds: cluster.memberIds, label: cluster.label },
      }, { now: stamp });
      await adapter.append(rec);
      written.push(rec);
    }
  }

  return { written, skipped, clusters: totalClusters };
}

/**
 * Recall semantic through-lines relevant to a query (BM25 over the distilled
 * summaries). Refuted records are excluded by default (`{ includeRefuted: true }`
 * for audit). Impure (reads the adapter).
 * @param {Object} adapter
 * @param {string} query
 * @param {{k?: number, space?: string, asOf?: string, includeRefuted?: boolean}} [opts]
 * @returns {Promise<Array<{record: Object, score: number}>>}
 */
// impure — reads the adapter
export async function recallSemantic(adapter, query, opts = {}) {
  opts = opts || {};
  if (typeof query !== 'string' || !query.trim()) return [];
  const k = Number.isInteger(opts.k) && opts.k > 0 ? opts.k : DEFAULT_K;
  const records = await currentSemantic(adapter, {
    space: opts.space,
    asOf: opts.asOf,
    includeRefuted: opts.includeRefuted === true,
  });
  return rankSemanticRecords(records, query, k);
}

/**
 * Recall semantic through-lines strictly filtered to a single epistemic standing
 * (`gnosis`, `claim`, `subjective`, or `refuted`) before BM25 ranking. Impure.
 * @param {Object} adapter
 * @param {string} query
 * @param {string} standing - one of EPISTEMIC_STANDINGS
 * @param {{k?: number, space?: string, asOf?: string, includeRefuted?: boolean}} [opts]
 * @returns {Promise<Array<{record: Object, score: number}>>}
 */
// impure — reads the adapter
export async function recallSemanticByStanding(adapter, query, standing, opts = {}) {
  assertStanding(standing);
  opts = opts || {};
  if (typeof query !== 'string' || !query.trim()) return [];
  const k = Number.isInteger(opts.k) && opts.k > 0 ? opts.k : DEFAULT_K;
  const records = (await currentSemantic(adapter, {
    space: opts.space,
    asOf: opts.asOf,
    includeRefuted: standing === 'refuted' || opts.includeRefuted === true,
  })).filter((r) => standingOf(r) === standing);
  return rankSemanticRecords(records, query, k);
}

/**
 * The biographical arc — the always-on through-line (the current semantic
 * records, newest first), bounded. Refuted records are excluded by default
 * (`{ includeRefuted: true }` for audit). Impure (reads the adapter).
 * @param {Object} adapter
 * @param {{space?: string, limit?: number, asOf?: string, includeRefuted?: boolean}} [opts]
 * @returns {Promise<Object[]>}
 */
// impure — reads the adapter
export async function biography(adapter, opts = {}) {
  opts = opts || {};
  const limit = Number.isInteger(opts.limit) && opts.limit > 0 ? opts.limit : 10;
  const records = await currentSemantic(adapter, {
    space: opts.space,
    asOf: opts.asOf,
    includeRefuted: opts.includeRefuted === true,
  });
  return [...records].sort(byRecencyDesc).slice(0, limit);
}
