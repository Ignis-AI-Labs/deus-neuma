/**
 * THE SERVING GATE'S LAW — who goes in to the house's model next, from any process on this machine.
 *
 * Design note, 2026-11-28: […] and […]. The serving log of 2026-11-27 is why: one stream ~120 tok/s alone, ~107 each at 3-4 at once, ~43 each
 * at six, the total falling past four; and 2026-11-28 01:05, two long prompts outgrew the 404K pool and the server
 * fell to batches of 16 (~300 tok/s prefill) until it gave up.
 *
 * The law, in one pure function:
 *   - At most `cap` requests generate at once — the capacity benchmark's measured ceiling for the model served —
 *     and never more than `max` (the house's maximum, 4), whoever asks.
 *   - The operator's chat ('turn') goes first, and the house's own work never takes its last place: everything else
 *     (members, wakes, background, and any caller that names no kind) runs `cap - 1` at most, unless cap is 1.
 *   - A request goes in only when its context fits the pool beside what is already generating. Parked chats are the
 *     server's to clear; requests in flight are not, so the gate never lets them outgrow the pool together.
 *     A request alone always goes in (the server answers for one that can never fit).
 *   - One head at a time: the first waiter in priority order goes in or nothing does — a long prompt waiting for room
 *     is never starved by smaller ones slipping past it.
 *   - The capacity benchmark ('scan') measures up to the house's maximum, never past it, and the house waits while
 *     it measures.
 *   - Background work goes only when no one else waits.
 *
 * Pure.
 */

/** @typedef {'turn'|'member'|'wake'|'background'|'bench'|'scan'|'external'} GateKind */

export const GATE_KINDS = Object.freeze(['turn', 'member', 'wake', 'background', 'bench', 'scan']);
const KNOWN = new Set(GATE_KINDS);

/**
 * The kind a request carries (the `x-neuma-line` header), or 'external' — any caller that names none is held like
 * the house's own work: it can never take the operator's place.
 * @param {unknown} header
 * @returns {GateKind}
 */
export const gateKindOf = (header) => (KNOWN.has(header) ? header : 'external');

const OPERATOR = 'turn';
const SCAN = 'scan';
export const rankOf = (kind) => (kind === SCAN ? 0 : kind === OPERATOR ? 1 : (kind === 'background' || kind === 'bench') ? 3 : 2);
const rank = rankOf;

/**
 * The one waiter that may go in next, in priority order: the benchmark's scan, the operator's chat, everyone else,
 * then background; first come, first served within each.
 * @param {ReadonlyArray<{kind: GateKind}>} waiting
 * @returns {number} its index in `waiting`, or -1
 */
const headOf = (waiting) => {
  let best = -1;
  for (let i = 0; i < waiting.length; i += 1) {
    if (best < 0 || rank(waiting[i].kind) < rank(waiting[best].kind)) best = i;
  }
  return best;
};

/**
 * Whether the head of the line goes in now.
 * @param {{ cap: number, max?: number, pool?: number|null,
 *   running: ReadonlyArray<{kind: GateKind, tokens: number}>, waiting: ReadonlyArray<{kind: GateKind, tokens: number}> }} state
 * @returns {number} the index in `waiting` to let through now, or -1
 */
export const nextThrough = ({ cap, max = 4, pool = null, running, waiting }) => {
  const head = headOf(waiting);
  if (head < 0) return -1;
  const w = waiting[head];
  const width = Math.max(1, Math.min(cap, max));
  if (w.kind === SCAN) {
    if (running.some((r) => r.kind !== SCAN)) return -1; // the benchmark measures a quiet server
    if (running.length >= max) return -1;
  } else {
    if (running.some((r) => r.kind === SCAN)) return -1;
    if (running.length >= width) return -1;
    if (w.kind !== OPERATOR && width > 1 && running.filter((r) => r.kind !== OPERATOR).length >= width - 1) return -1;
  }
  if (Number.isFinite(pool) && pool > 0 && running.length > 0) {
    const used = running.reduce((sum, r) => sum + r.tokens, 0);
    if (used + w.tokens > pool) return -1;
  }
  return head;
};

/** Conservative token reserve per multimodal image block (vision payloads are encoded into image patches, not raw base64 text). */
export const IMAGE_TOKENS_ESTIMATE = 1200;

/**
 * A request's room in the pool, from its body: the prompt (an over-estimate, a token per three characters, so the
 * gate errs toward waiting), any multimodal image blocks, and the answer it may write.
 * @param {{ promptChars: number, imageCount?: number, maxTokens?: number|null }} request
 * @param {number} [answerReserve] the answer's room when the request names none
 * @param {number} [imageTokens] tokens reserved per image block
 * @returns {number} tokens
 */
export const tokensOf = (
  { promptChars, imageCount = 0, maxTokens = null },
  answerReserve = 8192,
  imageTokens = IMAGE_TOKENS_ESTIMATE,
) => Math.ceil(Math.max(0, promptChars) / 3)
  + Math.max(0, Number.isInteger(imageCount) ? imageCount : 0) * imageTokens
  + (Number.isInteger(maxTokens) && maxTokens > 0 ? maxTokens : answerReserve);
