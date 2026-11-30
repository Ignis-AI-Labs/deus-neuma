/**
 * Chief of Staff (CoS / Optio) Exclusive Authority Gate.
 *
 * Architectural invariant (Design note, 2026-11-30:
 *   ONLY the seated Chief of Staff directs other seats, orchestrates teams,
 *   manages house programmes, and directs/bridges external models or CLI agents.
 *   CoS is the sole organizer and communicating bridge between seats and the
 *   operator. Non-CoS seats report upward to CoS (or directly to the operator
 *   in 1:1 chat/voice); they NEVER direct or wake peer seats or external models.
 *
 * Valid platform exceptions (handled outside this gate):
 *   - Autonomous CSO/CLO security & legal validation wakes (`oversight-wake.js`).
 *   - Direct operator 1:1 chat, live voice, and council with any seat.
 *   - Self-reporting/acks (`staff/ack`, own `board/*`, own `house/wake`, `team/post` inside a CoS-led run).
 *
 * Leaf module — imported by intents, tools, routes, and briefings; never imports them.
 */
import neumaWorkspace from '../../../core/workspace/neuma-workspace.js';
import { seatOf } from '../flight-check.js';
import { cosDesignation } from './cos-designation.js';

export const COS_STANDING_TOOL_NAMES = Object.freeze([
  'staff/house_state',
  'staff/board_list',
  'staff/external_roster',
  'house/post_check',
  'house/open_chats',
  'team/plan_submit',
]);

/**
 * impure — resolve the house's currently seated sovereign CoS, verified to
 * belong to `wallet`. Returns null when no valid CoS is seated (fail-closed).
 * @param {string|null|undefined} wallet
 * @returns {Promise<{laneId: string, designatedAt?: string}|null>}
 */
export const getSeatedCos = async (wallet) => {
  if (!wallet) return null;
  const officer = await cosDesignation.getOfficer(wallet).catch(() => null);
  if (!officer?.laneId) return null;
  const lanes = await neumaWorkspace.listNeumaByOwner(wallet).catch(() => []);
  const owned = lanes.some((lane) => (lane?.neumaId ?? lane) === officer.laneId);
  return owned ? officer : null;
};

/**
 * impure — true ONLY when `laneId` is a sovereign neuma AND the seated CoS of `wallet`.
 * @param {string|null|undefined} wallet
 * @param {string|null|undefined} laneId
 * @returns {Promise<boolean>}
 */
export const isSeatedCos = async (wallet, laneId) => {
  if (!wallet || !laneId) return false;
  if (seatOf(laneId) !== 'neuma') return false;
  const officer = await getSeatedCos(wallet);
  return officer?.laneId === laneId;
};

/**
 * impure — fail-closed gate for CoS-only orchestration, delegation, team runs,
 * programmes, and external-model/CLI direction. Returns null when allowed, or
 * a standardized refusal object when denied.
 * @param {object} connection
 * @param {string} [action='direct other seats or external models']
 * @returns {Promise<null | {ok: false, status: 'denied', reason: string}>}
 */
export const requireCosAuthority = async (connection, action = 'direct other seats or external models') => {
  const wallet = connection?.walletAddress;
  const laneId = connection?.companion?.neumaId;
  if (!wallet || !laneId || seatOf(connection) !== 'neuma') {
    return {
      ok: false,
      status: 'denied',
      reason: `Only the house's seated Chief of Staff may ${action}.`,
    };
  }
  const officer = await getSeatedCos(wallet);
  if (!officer) {
    return {
      ok: false,
      status: 'denied',
      reason: `No Chief of Staff is seated in this house — only the seated Chief of Staff may ${action}. Ask the operator to seat a Chief of Staff in POSITIONS.`,
    };
  }
  if (officer.laneId !== laneId) {
    return {
      ok: false,
      status: 'denied',
      reason: `Only the Chief of Staff (${officer.laneId}) may ${action} — report or propose your request upward to ${officer.laneId} instead.`,
    };
  }
  return null;
};

/**
 * impure — enforce the CoS communicating-bridge law on seat-to-seat messaging
 * (`house/post`, `chat/send`, `open_chats`).
 *   - Seated CoS may address ANY seat in the house.
 *   - Non-CoS seats may ONLY address the seated CoS (upward bridge) — never peer seats.
 *   - If no CoS is seated, cross-seat messaging fails closed.
 * @param {object} connection
 * @param {string} targetLaneId
 * @returns {Promise<{ok: true, isCos: boolean, cosLaneId: string} | {ok: false, status: 'denied', reason: string, cosLaneId: string|null}>}
 */
export const checkSeatMessagingAuthority = async (connection, targetLaneId) => {
  const wallet = connection?.walletAddress;
  const fromLaneId = connection?.companion?.neumaId;
  const target = String(targetLaneId || '').trim();
  if (!wallet || !fromLaneId || seatOf(connection) !== 'neuma') {
    return { ok: false, status: 'denied', reason: 'Only sovereign house seats may send house messages.', cosLaneId: null };
  }
  const officer = await getSeatedCos(wallet);
  if (!officer) {
    return {
      ok: false,
      status: 'denied',
      reason: 'No Chief of Staff is seated in this house — only the Chief of Staff bridges communication between seats. Speak with your operator directly or ask them to seat a Chief of Staff.',
      cosLaneId: null,
    };
  }
  if (officer.laneId === fromLaneId) {
    return { ok: true, isCos: true, cosLaneId: officer.laneId };
  }
  if (target && target === officer.laneId) {
    return { ok: true, isCos: false, cosLaneId: officer.laneId };
  }
  return {
    ok: false,
    status: 'denied',
    reason: `Only the Chief of Staff (${officer.laneId}) directs or bridges other seats — send your message to ${officer.laneId} instead of addressing ${target || 'another seat'} directly.`,
    cosLaneId: officer.laneId,
  };
};

/** impure — standing round-0 tool ids for the seated CoS alone. */
export const cosStandingTools = async (wallet, laneId) =>
  ((await isSeatedCos(wallet, laneId)) ? [...COS_STANDING_TOOL_NAMES] : []);
