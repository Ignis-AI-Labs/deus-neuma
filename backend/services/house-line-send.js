/**
 * THE STANDING LINE, SENT (the book is house-lines.js; the intent is intents/chat-send.js).
 *
 * […] (Design note, 2026-11-23,
 * after the first build refused him: […])
 *
 * A message for a housemate who has no chat open at the address asked for. If their side of the line is open on
 * the desk it is delivered there live, as any chat link is. Otherwise the housemate takes a turn on it RIGHT AWAY,
 * in the background, in their line with the sender (the same chat every time). It is a direct ask from a
 * housemate, not the house waking itself for its own work, so it does NOT go through the house clock's queue
 * and needs no charter, no seat, no daily count and no quiet hours.
 *
 * What still holds, and only this:
 *   - PAUSE. An operator who paused the house stopped its background work; the sender is told.
 *   - The member's own rule about who may reach it (wake-rules.js), if it set one.
 *   - A run of at most LINE_CHAIN_MAX messages bouncing between housemates with nobody at the desk in between.
 *   - Approvals: with no charter, an act that would ask the operator is filed for them, never taken.
 *
 * The turn itself is the wake turn's (house-clock/wake-turn.js), handed in at boot (setLineRunner) because the
 * turn pipeline reaches back into the intents.
 *
 * impure — reads the house's lanes, writes a waiting message, runs a turn.
 */
import { randomUUID } from 'crypto';
import neumaWorkspace from '../../core/workspace/neuma-workspace.js';
import { chatLinkDoors, addressOf } from './chat-link.js';
import { lineSessionOf, keepLineMessage, dropLineMessage } from './house-lines.js';
import { wakeDepth } from './house-clock/wake-signal.js';
import { readCharter } from './house-clock/charter-read.js';
import { charterStanding } from './house-clock/charter-shape.js';
import { postMayWake } from './house-clock/wake-rules.js';
import { appendWakeRow } from './house-clock/wake-ledger.js';
import { createLogger } from './logger.js';

const log = createLogger('HouseLine');

/** How many messages deep housemates may answer each other in the background before the line rests for the operator. */
export const LINE_CHAIN_MAX = 6;

// The wake turn, handed in at boot (routes/house-clock-routes.js). Null until then.
let runner = null;
/** impure — the turn that runs a line (null clears it). */
export const setLineRunner = (fn) => { runner = typeof fn === 'function' ? fn : null; };

// One line turn at a time per member: a second message waits for the first's turn, then builds on it.
const lanes = new Map();
const inTurn = (seat, fn) => {
  const next = (lanes.get(seat) || Promise.resolve()).catch(() => {}).then(fn);
  const held = next.catch(() => {}).finally(() => { if (lanes.get(seat) === held) lanes.delete(seat); });
  lanes.set(seat, held);
  return next;
};
/** Resolves when no line turn is running or waiting for this member (tests wait on it). */
export const whenLineIdle = async (seat) => { while (lanes.has(seat)) await lanes.get(seat).catch(() => {}); };

const isWitness = (lane) => String(lane).startsWith('witness-');

// impure — a lane's own name, from its DNA (the lane id when unreadable)
const nameOf = async (lane) => {
  const dna = await neumaWorkspace.readDNA(lane).catch(() => null);
  return dna?.identity?.name || dna?.name || lane;
};

/**
 * Which housemate `to` means: a lane, a name, or the lane of a chat address. Same wallet only (houses are never
 * confused), never the asker, never a witness seat (it has no intents to answer with). impure.
 * @param {Object} connection - the sender's
 * @param {string} to
 * @returns {Promise<{ok: true, lane: string, name: string} | {ok: false, status: string, reason: string}>}
 */
export const housemateFor = async (connection, to) => {
  const own = connection?.companion?.neumaId;
  const asked = String(to).includes(':') ? String(to).split(':')[0] : String(to);
  const lanes = (await neumaWorkspace.listNeumaByOwner(connection?.walletAddress).catch(() => []))
    .map((o) => o.neumaId).filter((lane) => !isWitness(lane));
  let lane = lanes.find((l) => l === asked) ?? null;
  if (!lane && !String(to).includes(':')) {
    const named = [];
    for (const l of lanes) if ((await nameOf(l)).toLowerCase() === asked.toLowerCase()) named.push(l);
    if (named.length > 1) return { ok: false, status: 'invalid', reason: `${named.length} housemates answer to "${asked}"; use the lane id (${named.join(', ')})` };
    lane = named[0] ?? null;
  }
  if (!lane) {
    return {
      ok: false, status: 'denied',
      reason: `no chat is open at "${to}" in your house, and no housemate of yours answers to it. open_chats lists the open chats; a housemate's name or lane reaches them on your standing line`,
    };
  }
  if (lane === own) return { ok: false, status: 'invalid', reason: `"${to}" is you; a standing line runs between two housemates` };
  return { ok: true, lane, name: await nameOf(lane) };
};

/**
 * Send to a housemate's standing line. Answers at once; the housemate's turn is its own. impure.
 * @param {Object} connection - the sender's (a desk chat, or a turn the house took on its own)
 * @param {string} seat - the housemate's lane
 * @param {{body: string, re?: string}} words
 * @returns {Promise<{ok: boolean, detail?: string, reason?: string}>}
 */
export const sendOnStandingLine = async (connection, seat, { body, re }) => {
  const wallet = connection.walletAddress;
  const own = connection.companion.neumaId;
  const name = await nameOf(seat);
  const doors = chatLinkDoors();
  // Their side of the line is open on the desk: it is read there, live.
  const theirs = await lineSessionOf(wallet, seat, own).catch(() => null);
  const open = theirs ? `${seat}:${theirs}` : null;
  if (open && doors?.find(connection, open)) {
    const sent = await doors.send(connection, open, { body, re });
    if (sent) return { ok: true, detail: `Delivered to ${sent.name} on your standing line (${open}), which is open on the desk. An answer, if it sends one, arrives here as a CHAT LINK.` };
  }
  const from = { lane: own, chat: addressOf(connection), name: connection.companion.name || own };
  if (!runner) return { ok: false, reason: `${name} has no chat open, and this house's background line is not running (the backend has not wired it). Tell your operator.` };
  const charter = await readCharter(wallet).catch(() => null);
  if (charterStanding(charter) === 'paused') {
    return { ok: false, reason: `${name} has no chat open, and your operator has the house PAUSED, so nobody takes a turn in the background until they resume it. Tell your operator what you wanted to ask.` };
  }
  if (!(await postMayWake(seat, own).catch(() => true))) {
    return { ok: false, reason: `${name} has no chat open, and ${name}'s own rules do not let you reach them in the background. Leave it on the house board, or tell your operator.` };
  }
  const depth = wakeDepth() + 1;
  if (depth > LINE_CHAIN_MAX) {
    return { ok: false, reason: `this exchange has gone ${LINE_CHAIN_MAX} messages deep between housemates with nobody at the desk; the line rests until your operator speaks. Say where it stands and stop.` };
  }
  const id = await keepLineMessage(wallet, { to: seat, from, body, ...(re ? { re } : {}) });
  const item = { id, reason: 'link', ref: id, detail: { from: own, name: from.name, re: re ?? null }, queuedAt: new Date().toISOString() };
  const wakeId = randomUUID();
  // The housemate's turn is its own: the sender is answered now and goes on.
  inTurn(seat, async () => {
    const startedAt = new Date().toISOString();
    let outcome;
    try {
      outcome = await runner({ wallet, seat, items: [item], charter: charterStanding(charter) === 'active' ? charter : null, wakeId, depth });
    } catch (err) {
      outcome = { outcome: 'failed', sessionId: null, escalations: [], error: err?.message || 'the line turn failed' };
    }
    if (outcome.outcome === 'failed') {
      await dropLineMessage(wallet, id); // nothing retries a line: the sender asked once, and the record says it failed
      log.warn('standing line turn failed', { seat, from: own, error: outcome.error });
    }
    // On the house's ledger of background turns, so the operator sees it ran, where, and how it ended.
    await appendWakeRow(wallet, {
      id: wakeId, seat, reason: 'link', ref: id, items: [{ reason: 'link', ref: id, queuedAt: item.queuedAt, detail: item.detail }],
      queuedAt: item.queuedAt, startedAt, endedAt: new Date().toISOString(), outcome: outcome.outcome, sessionId: outcome.sessionId ?? null,
      acts: [], escalations: outcome.escalations ?? [], ...(outcome.error ? { error: String(outcome.error).slice(0, 400) } : {}),
    }).catch((err) => log.warn('line turn not recorded', { seat, error: err?.message }));
  }).catch((err) => log.error('standing line turn crashed', { seat, error: err?.message }));
  return {
    ok: true,
    detail: `Sent to ${name} on your standing line with them. No chat of theirs is open, so they are reading it now in the background and build on what the two of you have already said. `
      + 'Their answer arrives here as a CHAT LINK, or on your own line with them if this chat has closed by then.',
  };
};
