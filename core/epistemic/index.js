// Epistemic & Gnosis Runtime Layer — public barrel.
//
// Zero-dependency pure leaf package enforcing the structural separation between
// verified objective knowledge (gnosis), unverified claims, subjective
// perspective, and disproven claims (refuted).

export {
  EPISTEMIC_STANDINGS,
  RECEIPT_METHODS,
  isStanding,
  assertStanding,
  isObjectiveStanding,
  isSubjectiveStanding,
  isReceiptMethod,
} from './standing.js';

export {
  makeGnosisReceipt,
  validateGnosisReceipt,
} from './receipt.js';

export {
  makeEpistemicMeta,
  admitEpistemic,
  promoteClaimToGnosis,
  refuteEpistemicRecord,
} from './gnosis-gate.js';

export {
  standingOf,
  partitionByStanding,
  formatEpistemicChannels,
} from './partition.js';
