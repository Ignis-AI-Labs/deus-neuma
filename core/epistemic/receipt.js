// Gnosis receipt — immutable proof of direct verification (Rule 0 in data).
//
// Every `gnosis` (verified knowledge) or `refuted` (disproven claim) record must
// carry a validated GnosisReceipt naming how verification occurred, what was
// directly observed, and when it was verified. Pure, zero external dependencies.

import { RECEIPT_METHODS, isReceiptMethod } from './standing.js';

const ISO_TIMESTAMP_RE = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;
const SHA256_HEX_RE = /^[a-f0-9]{64}$/i;

function isIsoTimestamp(value) {
  return typeof value === 'string'
    && ISO_TIMESTAMP_RE.test(value)
    && !Number.isNaN(Date.parse(value));
}

export function deepFreeze(obj, seen = new WeakSet()) {
  if (obj === null || typeof obj !== 'object') return obj;
  if (seen.has(obj)) return obj;
  seen.add(obj);
  for (const val of Object.values(obj)) deepFreeze(val, seen);
  return Object.freeze(obj);
}

function validateOptionalString(value, fieldName) {
  if (value === undefined || value === null) return { ok: true, value: undefined };
  if (typeof value !== 'string' || !value.trim()) {
    return { ok: false, reason: `${fieldName} must be a non-empty string when provided` };
  }
  return { ok: true, value: value.trim() };
}

function validateEvidenceRef(value) {
  if (value === undefined || value === null) return { ok: true, value: undefined };
  if (typeof value === 'string') {
    if (!value.trim()) return { ok: false, reason: 'evidenceRef must be a non-empty string or string array' };
    return { ok: true, value: value.trim() };
  }
  if (Array.isArray(value)) {
    if (!value.length || value.some((item) => typeof item !== 'string' || !item.trim())) {
      return { ok: false, reason: 'evidenceRef array must contain only non-empty strings' };
    }
    return { ok: true, value: value.map((item) => item.trim()) };
  }
  return { ok: false, reason: 'evidenceRef must be a non-empty string or string array' };
}

function validateArtifactSha256(value) {
  if (value === undefined || value === null) return { ok: true, value: undefined };
  if (typeof value !== 'string' || !SHA256_HEX_RE.test(value.trim())) {
    return { ok: false, reason: 'artifactSha256 must be a 64-character hex SHA-256 digest' };
  }
  return { ok: true, value: value.trim().toLowerCase() };
}

/**
 * Validate a candidate GnosisReceipt without throwing. Pure.
 *
 * @param {*} receipt
 * @returns {Readonly<{ok: true, receipt: Readonly<Object>} | {ok: false, reason: string}>}
 */
export function validateGnosisReceipt(receipt) {
  if (!receipt || typeof receipt !== 'object' || Array.isArray(receipt)) {
    return Object.freeze({ ok: false, reason: 'receipt must be an object' });
  }
  if (!isReceiptMethod(receipt.method)) {
    return Object.freeze({
      ok: false,
      reason: `method must be one of ${RECEIPT_METHODS.join('|')}, got ${String(receipt.method)}`,
    });
  }
  if (typeof receipt.observed !== 'string' || !receipt.observed.trim()) {
    return Object.freeze({ ok: false, reason: 'observed must be a non-empty string' });
  }
  if (!isIsoTimestamp(receipt.verifiedAt)) {
    return Object.freeze({
      ok: false,
      reason: `verifiedAt must be a valid ISO timestamp, got ${String(receipt.verifiedAt)}`,
    });
  }

  const scope = validateOptionalString(receipt.scope, 'scope');
  if (!scope.ok) return Object.freeze(scope);

  const toolName = validateOptionalString(receipt.toolName, 'toolName');
  if (!toolName.ok) return Object.freeze(toolName);

  const evidenceRef = validateEvidenceRef(receipt.evidenceRef);
  if (!evidenceRef.ok) return Object.freeze(evidenceRef);

  const artifactSha256 = validateArtifactSha256(receipt.artifactSha256);
  if (!artifactSha256.ok) return Object.freeze(artifactSha256);

  const normalized = {
    method: receipt.method,
    observed: receipt.observed.trim(),
    verifiedAt: receipt.verifiedAt,
  };
  if (scope.value !== undefined) normalized.scope = scope.value;
  if (evidenceRef.value !== undefined) normalized.evidenceRef = evidenceRef.value;
  if (toolName.value !== undefined) normalized.toolName = toolName.value;
  if (artifactSha256.value !== undefined) normalized.artifactSha256 = artifactSha256.value;

  return Object.freeze({ ok: true, receipt: deepFreeze(normalized) });
}

/**
 * Construct and deeply freeze a validated GnosisReceipt. Pure.
 *
 * @param {Object} input
 * @param {string} input.method - one of RECEIPT_METHODS (required)
 * @param {string} input.observed - direct observation summary (required, non-empty)
 * @param {string} input.verifiedAt - ISO timestamp of verification (required)
 * @param {string} [input.scope] - bounded scope/space of verification
 * @param {string|string[]} [input.evidenceRef] - reference(s) to source artifact/ids
 * @param {string} [input.toolName] - tool or command that produced the evidence
 * @param {string} [input.artifactSha256] - optional 64-hex SHA-256 of verified artifact
 * @returns {Readonly<Object>} deeply frozen receipt
 * @throws {Error} when any required or optional field is invalid
 */
export function makeGnosisReceipt(input) {
  const check = validateGnosisReceipt(input);
  if (!check.ok) {
    throw new Error(`makeGnosisReceipt: ${check.reason}`);
  }
  return check.receipt;
}
