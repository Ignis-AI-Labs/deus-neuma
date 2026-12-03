// Gnosis gate — fail-closed enforcement of epistemic invariants.
//
// Invariants enforced here:
//   1. `gnosis` MUST carry a valid GnosisReceipt (throws in makeEpistemicMeta;
//      explicitly downgrades to `claim` in admitEpistemic).
//   2. `refuted` MUST carry a valid disproving GnosisReceipt.
//   3. `subjective` MUST NOT carry a gnosis receipt pretending to be proof.
//   4. `subjective` perspective can NEVER be promoted directly to `gnosis`.
//
// Pure leaf module — zero external dependencies.

import { assertStanding, isStanding } from './standing.js';
import { deepFreeze, validateGnosisReceipt } from './receipt.js';

function readStanding(record) {
  const s = record?.epistemic?.standing ?? record?.meta?.epistemic?.standing ?? null;
  return isStanding(s) ? s : null;
}

function normalizeOptionalFields(input, strict) {
  const out = {};
  if (input.rationale !== undefined && input.rationale !== null) {
    if (typeof input.rationale === 'string' && input.rationale.trim()) out.rationale = input.rationale.trim();
    else if (strict) throw new Error('makeEpistemicMeta: rationale must be a non-empty string when provided');
  }
  if (input.basis !== undefined && input.basis !== null) {
    if (typeof input.basis === 'string' && input.basis.trim()) {
      out.basis = input.basis.trim();
    } else if (Array.isArray(input.basis)) {
      const cleaned = input.basis.filter((b) => typeof b === 'string' && b.trim()).map((b) => b.trim());
      if (strict && (!input.basis.length || cleaned.length !== input.basis.length)) {
        throw new Error('makeEpistemicMeta: basis array must contain only non-empty strings');
      }
      if (cleaned.length) out.basis = cleaned;
    } else if (strict) {
      throw new Error('makeEpistemicMeta: basis must be a non-empty string or string array');
    }
  }
  if (input.downgradedFrom !== undefined) out.downgradedFrom = input.downgradedFrom;
  if (typeof input.reason === 'string' && input.reason.trim()) out.reason = input.reason.trim();
  return out;
}

function buildSupersedingPayload(priorRecord, epistemic, extraMeta, opts) {
  const space = opts.space ?? priorRecord.space;
  const source = opts.source ?? priorRecord.source;
  return deepFreeze({
    layer: opts.layer ?? priorRecord.layer ?? 'semantic',
    content: opts.content !== undefined ? opts.content : priorRecord.content,
    ...(space !== undefined ? { space } : {}),
    ...(typeof priorRecord.id === 'string' && priorRecord.id ? { supersedes: priorRecord.id } : {}),
    ...(source ? { source } : {}),
    epistemic,
    meta: {
      ...(priorRecord.meta && typeof priorRecord.meta === 'object' ? priorRecord.meta : {}),
      ...(opts.meta && typeof opts.meta === 'object' ? opts.meta : {}),
      ...extraMeta,
    },
  });
}

/** Build a frozen epistemic metadata block with fail-closed invariants. Pure.
 * @param {{standing:string, receipt?:Object, rationale?:string, basis?:string|string[]}} input
 * @returns {Readonly<Object>} deeply frozen epistemic metadata
 */
export function makeEpistemicMeta(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('makeEpistemicMeta: input object required');
  }
  const standing = assertStanding(input.standing);
  const hasReceipt = input.receipt !== undefined && input.receipt !== null;

  if (standing === 'subjective' && hasReceipt) {
    throw new Error('makeEpistemicMeta: subjective standing must not carry a gnosis receipt pretending to be objective proof');
  }

  let validatedReceipt;
  if (standing === 'gnosis' || standing === 'refuted') {
    const check = validateGnosisReceipt(input.receipt);
    if (!check.ok) {
      throw new Error(`makeEpistemicMeta: ${standing} requires a valid GnosisReceipt (${check.reason})`);
    }
    validatedReceipt = check.receipt;
  } else if (hasReceipt) {
    throw new Error(`makeEpistemicMeta: ${standing} standing must not carry a gnosis receipt (use gnosis or refuted)`);
  }

  return deepFreeze({
    standing,
    ...(validatedReceipt ? { receipt: validatedReceipt } : {}),
    ...normalizeOptionalFields(input, true),
  });
}

/** Non-throwing epistemic admission gate: downgrades unverified `gnosis`/`refuted`
 * to `claim` with explicit `downgradedFrom` + `reason`, and strips fake receipts from `subjective`. Pure.
 * @param {Object} input
 * @returns {Readonly<Object>} deeply frozen epistemic metadata
 */
export function admitEpistemic(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return deepFreeze({ standing: 'claim', downgradedFrom: null, reason: 'input must be an object' });
  }
  const extras = normalizeOptionalFields(input, false);
  const { standing, receipt } = input;

  if (!isStanding(standing)) {
    return deepFreeze({
      ...extras,
      standing: 'claim',
      downgradedFrom: standing === undefined || standing === null ? null : String(standing),
      reason: `invalid epistemic standing: ${String(standing)}`,
    });
  }
  if (standing === 'gnosis' || standing === 'refuted') {
    const check = validateGnosisReceipt(receipt);
    if (!check.ok) {
      return deepFreeze({
        ...extras,
        standing: 'claim',
        downgradedFrom: standing,
        reason: `${standing} downgraded to claim: ${check.reason}`,
      });
    }
    return deepFreeze({ ...extras, standing, receipt: check.receipt });
  }
  if (standing === 'subjective') {
    const stripped = receipt !== undefined && receipt !== null;
    return deepFreeze({
      ...extras,
      standing: 'subjective',
      ...(stripped ? { reason: 'stripped receipt: subjective standing cannot carry objective proof' } : {}),
    });
  }
  return deepFreeze({ ...extras, standing: 'claim' });
}

/** Promote a `claim` record into a superseding `gnosis` payload backed by a
 * validated GnosisReceipt. Refuses to promote `subjective` perspective directly. Pure.
 * @param {Object} claimRecord
 * @param {Object} receipt
 * @param {Object} [opts]
 * @returns {Readonly<Object>} deeply frozen payload ready for makeRecord()
 */
export function promoteClaimToGnosis(claimRecord, receipt, opts = {}) {
  if (!claimRecord || typeof claimRecord !== 'object') {
    throw new Error('promoteClaimToGnosis: claimRecord object required');
  }
  const priorStanding = readStanding(claimRecord);
  if (priorStanding === 'subjective') {
    throw new Error('promoteClaimToGnosis: subjective perspective cannot be promoted to objective gnosis — verify an objective proposition and create an independent gnosis record');
  }
  if (priorStanding !== 'claim') {
    throw new Error(`promoteClaimToGnosis: only records with standing "claim" can be promoted, got ${String(priorStanding)}`);
  }
  const epistemic = makeEpistemicMeta({
    standing: 'gnosis',
    receipt,
    rationale: opts.rationale ?? claimRecord.epistemic?.rationale,
    basis: opts.basis ?? claimRecord.epistemic?.basis,
  });
  return buildSupersedingPayload(claimRecord, epistemic, { promotedFrom: claimRecord.id ?? null }, opts);
}

/** Create a superseding `refuted` payload with a validated disproving receipt.
 * Refuses to refute `subjective` perspective or already-refuted records. Pure.
 * @param {Object} priorRecord
 * @param {Object} receipt
 * @param {Object} [opts]
 * @returns {Readonly<Object>} deeply frozen payload ready for makeRecord()
 */
export function refuteEpistemicRecord(priorRecord, receipt, opts = {}) {
  if (!priorRecord || typeof priorRecord !== 'object') {
    throw new Error('refuteEpistemicRecord: priorRecord object required');
  }
  const priorStanding = readStanding(priorRecord);
  if (priorStanding === 'subjective') {
    throw new Error('refuteEpistemicRecord: subjective perspective cannot be refuted as an objective claim');
  }
  if (priorStanding === 'refuted') {
    throw new Error('refuteEpistemicRecord: record is already refuted');
  }
  const epistemic = makeEpistemicMeta({
    standing: 'refuted',
    receipt,
    rationale: opts.rationale ?? priorRecord.epistemic?.rationale,
    basis: opts.basis ?? priorRecord.epistemic?.basis,
  });
  return buildSupersedingPayload(priorRecord, epistemic, { refutes: priorRecord.id ?? null, priorStanding }, opts);
}
