// Epistemic partitioning & channel rendering — strict separation of objective
// verified knowledge, unverified claims, and subjective perspective.
//
// Pure leaf module — zero external dependencies.

import { isStanding } from './standing.js';

const HEADING_GNOSIS = '## VERIFIED KNOWLEDGE (GNOSIS)';
const HEADING_CLAIMS = '## UNVERIFIED CLAIMS';
const HEADING_SUBJECTIVE = '## SUBJECTIVE / PERSPECTIVE';
const HEADING_REFUTED = '## REFUTED CLAIMS';
const HEADING_UNCLASSIFIED = '## UNCLASSIFIED';

function extractText(record, maxDepth = 4) {
  if (typeof record === 'string') return record.trim();
  if (!record || typeof record !== 'object') return '';
  const out = [];
  const walk = (val, depth) => {
    if (depth > maxDepth) return;
    if (typeof val === 'string') { out.push(val); return; }
    if (typeof val === 'number' || typeof val === 'boolean') { out.push(String(val)); return; }
    if (Array.isArray(val)) { for (const item of val) walk(item, depth + 1); return; }
    if (val && typeof val === 'object') { for (const item of Object.values(val)) walk(item, depth + 1); }
  };
  walk(record.content, 0);
  return out.join(' ').trim();
}

function receiptOf(record) {
  return record?.epistemic?.receipt ?? record?.meta?.epistemic?.receipt ?? null;
}

function formatLine(record, includeReceipt) {
  const text = extractText(record);
  if (!text) return null;
  if (includeReceipt) {
    const receipt = receiptOf(record);
    if (receipt && receipt.method && receipt.verifiedAt) {
      return `- ${text} [verified via ${receipt.method} @ ${receipt.verifiedAt}]`;
    }
  }
  return `- ${text}`;
}

function renderSection(heading, records, includeReceipt = false) {
  if (!records.length) return null;
  const lines = records.map((r) => formatLine(r, includeReceipt)).filter(Boolean);
  if (!lines.length) return null;
  return `${heading}\n${lines.join('\n')}`;
}

/**
 * Read the epistemic standing of a record, or null if absent / unrecognized. Pure.
 * @param {Object} record
 * @returns {'gnosis'|'claim'|'subjective'|'refuted'|null}
 */
export function standingOf(record) {
  const raw = record?.epistemic?.standing ?? record?.meta?.epistemic?.standing ?? null;
  return isStanding(raw) ? raw : null;
}

/**
 * Partition records into strictly separated, frozen standing buckets. Pure.
 *
 * @param {Iterable<Object>} records
 * @returns {Readonly<{
 *   gnosis: ReadonlyArray<Object>,
 *   claims: ReadonlyArray<Object>,
 *   subjective: ReadonlyArray<Object>,
 *   refuted: ReadonlyArray<Object>,
 *   unclassified: ReadonlyArray<Object>,
 * }>}
 */
export function partitionByStanding(records) {
  const gnosis = [];
  const claims = [];
  const subjective = [];
  const refuted = [];
  const unclassified = [];

  if (records && typeof records[Symbol.iterator] === 'function') {
    for (const record of records) {
      const standing = standingOf(record);
      if (standing === 'gnosis') gnosis.push(record);
      else if (standing === 'claim') claims.push(record);
      else if (standing === 'subjective') subjective.push(record);
      else if (standing === 'refuted') refuted.push(record);
      else unclassified.push(record);
    }
  }

  return Object.freeze({
    gnosis: Object.freeze(gnosis),
    claims: Object.freeze(claims),
    subjective: Object.freeze(subjective),
    refuted: Object.freeze(refuted),
    unclassified: Object.freeze(unclassified),
  });
}

/**
 * Render records into strictly separated, clearly labeled epistemic sections so
 * objective verified knowledge, unverified claims, and subjective perspective
 * never blend in model or human context. Empty sections are omitted. Pure.
 *
 * @param {Iterable<Object>} records
 * @param {{includeRefuted?: boolean, includeUnclassified?: boolean}} [opts]
 * @returns {string}
 */
export function formatEpistemicChannels(records, opts = {}) {
  const buckets = partitionByStanding(records);
  const sections = [
    renderSection(HEADING_GNOSIS, buckets.gnosis, true),
    renderSection(HEADING_CLAIMS, buckets.claims, false),
    renderSection(HEADING_SUBJECTIVE, buckets.subjective, false),
    ...(opts.includeRefuted ? [renderSection(HEADING_REFUTED, buckets.refuted, true)] : []),
    ...(opts.includeUnclassified ? [renderSection(HEADING_UNCLASSIFIED, buckets.unclassified, false)] : []),
  ].filter(Boolean);

  return sections.join('\n\n');
}
