// Epistemic standings — the four mutually exclusive epistemic states in Neuma.
//
// Objective-domain (truth-apt) standings:
//   gnosis     — verified objective knowledge backed by a real GnosisReceipt
//   claim      — unverified objective assertion (not yet proven or disproven)
//   refuted    — disproven objective claim backed by a disproving GnosisReceipt
//
// Subjective-domain standing (first-class, balanced with objective gnosis):
//   subjective — creative layers, imagination, aesthetics, felt experience,
//                values, preferences, and generative perspective. Valuable in
//                its own right and functional for creativity, meaning, and
//                hypothesis generation; kept distinct from objective gnosis
//                so neither side distorts or suppresses the other.
//
// Zero-dependency leaf module. Pure.

/** All valid epistemic standings. Frozen so callers cannot mutate the law. */
export const EPISTEMIC_STANDINGS = Object.freeze(['gnosis', 'claim', 'subjective', 'refuted']);

/** Valid verification methods for a GnosisReceipt. */
export const RECEIPT_METHODS = Object.freeze([
  'tool',
  'exec',
  'read',
  'probe',
  'derivation',
  'observation',
]);

const OBJECTIVE_STANDINGS = Object.freeze(['gnosis', 'claim', 'refuted']);

/**
 * True when `v` is one of the four valid epistemic standings. Pure.
 * @param {*} v
 * @returns {boolean}
 */
export function isStanding(v) {
  return typeof v === 'string' && EPISTEMIC_STANDINGS.includes(v);
}

/**
 * Assert that `v` is a valid epistemic standing, returning it or throwing. Pure.
 * @param {*} v
 * @returns {string}
 * @throws {Error}
 */
export function assertStanding(v) {
  if (!isStanding(v)) {
    throw new Error(
      `epistemic: standing must be one of ${EPISTEMIC_STANDINGS.join('|')}, got ${String(v)}`,
    );
  }
  return v;
}

/**
 * True when `v` is an objective-domain (truth-apt) standing: gnosis, claim, or
 * refuted — distinct from subjective perspective. Pure.
 * @param {*} v
 * @returns {boolean}
 */
export function isObjectiveStanding(v) {
  return typeof v === 'string' && OBJECTIVE_STANDINGS.includes(v);
}

/**
 * True when `v` is the subjective standing (perspective / taste / impression). Pure.
 * @param {*} v
 * @returns {boolean}
 */
export function isSubjectiveStanding(v) {
  return v === 'subjective';
}

/**
 * True when `v` is a valid GnosisReceipt verification method. Pure.
 * @param {*} v
 * @returns {boolean}
 */
export function isReceiptMethod(v) {
  return typeof v === 'string' && RECEIPT_METHODS.includes(v);
}
