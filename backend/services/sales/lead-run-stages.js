// lead-run-stages — where a run starts, and so which of its parts it does.
//
// Design note, 2026-11-25: […] The pipeline is one procedure, start to finish; a run may join it at any stage, and does that
// stage and every one after it, never one before:
//   DISCOVER  gathers more companies first (lead-run-refill.js), then everything below — the full lead run
//   FILTER    screens the companies already gathered, then everything below
//   VALIDATE  only what is already scored: validated from its own page, its person found, its address confirmed, its
//             email written — nothing new is screened
//   EMAILS    only the research and first email of leads already validated and filed
// PURE.

export const STAGE_STARTS = Object.freeze([
  Object.freeze({ id: 'discover', name: 'DISCOVER', says: 'gathers more companies first, then screens, validates, finds each person and writes' }),
  Object.freeze({ id: 'filter', name: 'FILTER', says: 'screens the companies already gathered, then validates, finds each person and writes' }),
  Object.freeze({ id: 'validate', name: 'VALIDATE', says: 'only what is already scored: validates it, finds its person and writes; nothing new is screened' }),
  Object.freeze({ id: 'write', name: 'EMAILS', says: 'only writes the research and first email of leads already validated' }),
]);
const IDS = new Set(STAGE_STARTS.map((s) => s.id));

/**
 * pure — the stage a run starts from: the one asked for, else DISCOVER when it refills itself (the daily run), else
 * FILTER (the operator's START, as it always was).
 * @param {?string} from
 * @param {boolean} [refill]
 * @returns {'discover'|'filter'|'validate'|'write'}
 */
export const startOf = (from, refill = false) => (IDS.has(String(from ?? '').toLowerCase()) ? String(from).toLowerCase() : refill ? 'discover' : 'filter');

/**
 * pure — what a run starting at a stage does.
 * @param {'discover'|'filter'|'validate'|'write'} from
 * @returns {{refill: boolean, screen: boolean, validate: boolean, people: boolean, write: boolean}}
 */
export const stageTakes = (from) => Object.freeze({
  refill: from === 'discover',
  screen: from === 'discover' || from === 'filter',
  validate: from !== 'write',
  people: from !== 'write',
  write: true,
});

/** pure — the stage in its desk name ("VALIDATE"). */
export const stageName = (from) => STAGE_STARTS.find((s) => s.id === from)?.name ?? 'FILTER';
