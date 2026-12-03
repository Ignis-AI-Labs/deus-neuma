/**
 * Session Compactor — Compaction with force-crystallize preservation.
 *
 * Before a long session is summarized + truncated, any exchanges in the
 * compactable region whose significance crosses a lower threshold are
 * preserved as observations (#118 / CORE-002). The constitution: […] Live
 * crystallization at 0.75 catches the strongest moments at conversation
 * time; force-crystallize at 0.4 during compaction catches the rest before
 * they would otherwise be lost to extractive summarization.
 *
 * Pure: shouldCompact, pairExchanges, summarizeMessages (extractive).
 * Impure: forceCrystallizeBelow (writes observations through workspace).
 */

import { assessOperational, assessSignificance, OPERATIONAL_GATE } from './significance.js';
import { makeAnchor } from '../workspace/archive-codec.js';
import { detectEmotion } from './emotion-detector.js';
import { KEPT_MESSAGE_CHARS, KEPT_RESPONSE_CHARS, sanitizeMemoryForPrompt } from './memory-sanitizer.js';
import { normalizeSpace } from '../memory/space.js';

/**
 * Check if a session should be compacted based on message count.
 * @param {number} messageCount - Current number of messages in the session
 * @param {number} [threshold=100] - Message count threshold for compaction
 * @returns {boolean} Whether compaction should run
 */
export const shouldCompact = (messageCount, threshold = 100) =>
  typeof messageCount === 'number' && messageCount > threshold;

/**
 * The session's compaction telemetry, for the context gauge: how many
 * compactions this session has survived — a recorded FACT. The count rides
 * each summary entry (compactSession carries it forward, +1 per compaction);
 * a legacy entry from before the field counts as one. Message counts and
 * thresholds left this reading (ruling, 2026-08-15): compaction keys on CONTEXT,
 * and a message-based distance was a prediction, not a measurement.
 * @param {Array} entries session messages as read from the JSONL
 * @returns {{ compactionCount: number }}
 */
// pure
export const compactionTelemetry = (entries) => {
  const list = Array.isArray(entries) ? entries : [];
  const lastCompact = [...list].reverse().find((e) => e && e.compacted === true);
  const compactionCount = !lastCompact
    ? 0
    : Number.isInteger(lastCompact.compactionCount) && lastCompact.compactionCount > 0
      ? lastCompact.compactionCount
      : 1;
  return { compactionCount };
};

/**
 * Group messages into user→assistant exchanges. Tolerates orphan messages
 * at either end and tool-round messages between user and assistant (the
 * exchange spans from a user message to the next assistant message of any
 * kind, ignoring system/tool turns in between). Pure.
 *
 * @param {Array<{role: string, content: string, timestamp?: string}>} messages
 * @returns {Array<{user: object, assistant: object}>}
 */
export const pairExchanges = (messages) => {
  if (!Array.isArray(messages)) return [];
  const pairs = [];
  let pendingUser = null;
  for (const m of messages) {
    if (!m || typeof m.role !== 'string') continue;
    if (m.role === 'user') {
      pendingUser = m;
    } else if (m.role === 'assistant' && pendingUser) {
      pairs.push({ user: pendingUser, assistant: m });
      pendingUser = null;
    }
    // system / tool / other roles: skip but don't drop the pending user
  }
  return pairs;
};

/**
 * Walk every user→assistant exchange in `messages` and force-crystallize any
 * whose re-scored significance ≥ threshold. Catches moments that didn't clear
 * the live 0.75 bar but matter in retrospect — these would otherwise be lost
 * to summarization. Each saved observation is tagged `source: 'force-crystallize-on-compact'`
 * so the origin is auditable.
 *
 * Workspace is injected so the compactor is testable against any object
 * exposing `addObservation(neumaId, payload)` — no direct dependency on
 * neuma-workspace.js (which calls THIS via compactSession; circular import
 * avoided by injection).
 *
 * @param {string} neumaId
 * @param {Array} messages
 * @param {{ addObservation: Function }} workspace
 * @param {{ threshold?: number, archiveHint?: { sessionId: string, compactionCount?: number } | null, source?: string, strict?: boolean }} [options]
 *   archiveHint — the region's segment coordinate, known only on the
 *   compaction path; when present, each crystallized observation carries an
 *   anchor pointing into that segment. source — the audit tag on each saved
 *   observation (default 'force-crystallize-on-compact'; the working-band
 *   harvest tags its own name so origin stays auditable). strict — reject a
 *   failed observation write before a caller acknowledges its harvest cursor.
 * @returns {Promise<Array<object>>} array of crystallized observations
 */
const DEDUP_TIMESTAMP_WINDOW_MS = 10_000;

const anchorCoordKey = (anchor) => {
  const sid = anchor?.sessionId;
  const ts = Date.parse(anchor?.span?.fromTs ?? '');
  const sha = anchor?.span?.userSha8;
  return sid && !Number.isNaN(ts) && sha ? `${sid}|${ts}|${sha}` : null;
};

// pure — true when an existing observation already recorded this exchange
// (matching archive anchor OR matching sanitized exchange content within the
// same session / unanchored live-crystallized instant).
const isAlreadyCrystallized = (existing, { anchor, sessionId, userMessage, response, occurredAt }) => {
  const targetAnchor = anchorCoordKey(anchor);
  const targetMs = Date.parse(occurredAt ?? '');
  for (const obs of existing) {
    if (!obs || typeof obs !== 'object') continue;
    if (targetAnchor && anchorCoordKey(obs.anchor) === targetAnchor) return true;
    const obsUser = sanitizeMemoryForPrompt(String(obs.userMessage || ''), KEPT_MESSAGE_CHARS);
    const obsResp = sanitizeMemoryForPrompt(String(obs.response || '').slice(0, KEPT_RESPONSE_CHARS), KEPT_RESPONSE_CHARS);
    if (!obsUser || obsUser !== userMessage || obsResp !== response) continue;
    if (obs.anchor?.sessionId && sessionId && obs.anchor.sessionId !== sessionId) continue;
    if (obs.anchor?.sessionId && sessionId && obs.anchor.sessionId === sessionId) return true;
    const obsMs = Date.parse(obs.occurredAt ?? obs.recordedAt ?? '');
    if (!Number.isNaN(targetMs) && !Number.isNaN(obsMs)) {
      if (Math.abs(obsMs - targetMs) <= DEDUP_TIMESTAMP_WINDOW_MS) return true;
    } else {
      return true;
    }
  }
  return false;
};

// impure — writes observations via the workspace
export const forceCrystallizeBelow = async (neumaId, messages, workspace, { threshold = 0.4, archiveHint = null, source = 'force-crystallize-on-compact', strict = false, space = null } = {}) => {
  if (!neumaId || !workspace || typeof workspace.addObservation !== 'function') return [];
  const pairs = pairExchanges(messages);
  let existing = [];
  if (typeof workspace.listObservations === 'function') {
    try { existing = await workspace.listObservations(neumaId); } catch { existing = []; }
  }
  const crystallized = [];
  for (const { user, assistant } of pairs) {
    const userText = typeof user.content === 'string' ? user.content : '';
    const assistantText = typeof assistant.content === 'string' ? assistant.content : '';
    if (!userText && !assistantText) continue;
    const significance = assessSignificance(userText, assistantText);
    // A stated fact, a decision or a correction is kept whatever it felt like (the live gate's own rule).
    if (significance < threshold && assessOperational(userText, assistantText) < OPERATIONAL_GATE) continue;
    // Anchor: content-time coordinates into the segment this region is being
    // archived into — the compaction path is the ONE minting site that knows
    // the segment coordinate, so compactionCount rides here. Rows are the
    // session file's own (timestamps travel verbatim into the segment), so
    // ts+sha8 resolution matches by construction. Legacy rows without
    // timestamps just mint no anchor — absence is tolerated everywhere.
    let anchor;
    if (archiveHint?.sessionId) {
      try {
        anchor = makeAnchor({
          sessionId: archiveHint.sessionId,
          userMessage: user,
          assistantMessage: assistant,
          compactionCount: archiveHint.compactionCount,
        });
      } catch (err) {
        // Anchorless observation — never block the crystallize. Logged at
        // debug parity with the portal path's 'anchor mint skipped'.
        console.debug(`[Compactor] anchor mint skipped for ${neumaId}: ${err?.message}`);
      }
    }
    const sanitizedUser = sanitizeMemoryForPrompt(userText, KEPT_MESSAGE_CHARS);
    const sanitizedResponse = sanitizeMemoryForPrompt(assistantText.slice(0, KEPT_RESPONSE_CHARS), KEPT_RESPONSE_CHARS);
    if (isAlreadyCrystallized(existing, {
      anchor,
      sessionId: archiveHint?.sessionId ?? null,
      userMessage: sanitizedUser,
      response: sanitizedResponse,
      occurredAt: user.timestamp ?? null,
    })) {
      continue;
    }
    const effectiveSpace = space ?? user.space ?? assistant.space ?? null;
    try {
      const obs = await workspace.addObservation(neumaId, {
        type: 'exchange',
        userMessage: sanitizedUser,
        response: sanitizedResponse,
        // Whose words opened it, as the row says — absent: the operator's (recall-docs.js).
        ...(user.origin ? { origin: user.origin } : {}),
        ...(effectiveSpace ? { space: normalizeSpace(effectiveSpace) } : {}),
        significance,
        emotion: detectEmotion(assistantText) || undefined,
        source,
        ...(anchor ? { anchor } : {}),
      });
      existing.push(obs);
      crystallized.push(obs);
    } catch (error) {
      if (strict) throw error;
      // A single observation failing should not stop the rest; the compact
      // proceeds even if the workspace rejects one record (e.g. encryption-
      // key absent). A lost moment is SAID: it used to vanish without a word.
      console.warn(`[Compactor] a memory could not be kept for ${neumaId} (${source}): ${error?.message}`);
    }
  }
  return crystallized;
};

/**
 * Create an extractive summary from a list of messages. Includes BOTH roles —
 * assistant content is no longer discarded (#118 root defect). Topic
 * extraction stays word-frequency for now but pools both roles' text so the
 * neuma's own voice contributes to the topic set.
 *
 * @param {Array<{role: string, content: string, timestamp?: string}>} messages
 * @returns {{ summary: string, messageCount: number, firstTimestamp: string|null, lastTimestamp: string|null, topics: string[] }}
 */
export const summarizeMessages = (messages) => {
  if (!messages || messages.length === 0) {
    return { summary: '', messageCount: 0, firstTimestamp: null, lastTimestamp: null, topics: [] };
  }

  const userMessages = messages.filter(m => m.role === 'user' && !m.origin);
  const platformMessages = messages.filter(m => m.role === 'user' && m.origin);
  const assistantMessages = messages.filter(m => m.role === 'assistant');

  // Only operator and being speech contributes words to a system-authored summary.
  const wordFreq = {};
  const tally = (text) => {
    const words = (text || '').toLowerCase()
      .split(/\s+/)
      .filter(w => w.length > 4 && !/^(about|would|could|should|their|there|these|those|which|where|while|being|after|before|still|might|really|other|every|under|since)$/.test(w));
    for (const word of words) {
      wordFreq[word] = (wordFreq[word] || 0) + 1;
    }
  };
  for (const m of userMessages) tally(m.content);
  for (const m of assistantMessages) tally(m.content);

  const topics = Object.entries(wordFreq)
    .filter(([, count]) => count >= 2)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([word]) => word);

  const timestamps = messages.map(m => m.timestamp).filter(Boolean).sort();
  const firstTimestamp = timestamps[0] || null;
  const lastTimestamp = timestamps[timestamps.length - 1] || null;

  const lines = [];
  lines.push(`Session summary: ${userMessages.length} user messages, ${assistantMessages.length} assistant responses.`);
  if (platformMessages.length) {
    const counts = {};
    for (const row of platformMessages) {
      const origin = String(row.origin).replace(/[^a-z0-9_-]/gi, '').slice(0, 24) || 'unknown';
      counts[origin] = (counts[origin] || 0) + 1;
    }
    lines.push(`Platform rows (their text is not quoted here): ${Object.entries(counts).map(([origin, count]) => `${count} ${origin}`).join(', ')}.`);
  }

  if (firstTimestamp && lastTimestamp) {
    lines.push(`Period: ${firstTimestamp} to ${lastTimestamp}`);
  }

  if (topics.length > 0) {
    lines.push(`Topics discussed: ${topics.join(', ')}`);
  }

  if (userMessages.length > 0) {
    const first = userMessages[0].content.slice(0, 100);
    lines.push(`First operator: "${first}${userMessages[0].content.length > 100 ? '...' : ''}"`);
  }
  if (userMessages.length > 1) {
    const last = userMessages[userMessages.length - 1].content.slice(0, 100);
    lines.push(`Last operator: "${last}${userMessages[userMessages.length - 1].content.length > 100 ? '...' : ''}"`);
  }

  // First/last ASSISTANT bookends — the neuma's voice survives compaction.
  if (assistantMessages.length > 0) {
    const firstA = assistantMessages[0].content.slice(0, 100);
    lines.push(`First neuma reply: "${firstA}${assistantMessages[0].content.length > 100 ? '...' : ''}"`);
  }
  if (assistantMessages.length > 1) {
    const lastA = assistantMessages[assistantMessages.length - 1].content.slice(0, 100);
    lines.push(`Last neuma reply: "${lastA}${assistantMessages[assistantMessages.length - 1].content.length > 100 ? '...' : ''}"`);
  }

  return {
    summary: lines.join('\n'),
    messageCount: messages.length,
    firstTimestamp,
    lastTimestamp,
    topics,
  };
};
