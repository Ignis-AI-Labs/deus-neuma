/**
 * OUT OF THE BIN, BY THE ONE WHO PUT IT THERE (reply_restore_to_*) — Design note, 2026-11-25: his CMO binned eight
 * congratulations as […], could not answer them (a binned reply is refused), and had no way back:
 * […]
 * One reply, a list, or everything this member itself set aside. The set-aside stays on the record as what it
 * was (restoredBy / restoredAt say who changed their mind); nothing is published and nothing is deleted.
 * Same gates as setting aside: the house's own record, the sector crew, the ACTS card. impure.
 */
import { channelBindings } from '../social/channel-bindings.js';
import { houseOfLane } from '../social/house-positions.js';
import { firstAccountId } from '../social/account-shape.js';
import { sectorCrew, canStageForSector } from '../sector-crew.js';
import { replyCandidatesOf } from '../social/reply-candidates.js';
import { gateAct } from '../act-gate.js';
import { sendToolEvent as _sendToolEvent } from './tool-events.js';

export const RESTORE_MAX = 500;

export const handleNeumaReplyRestore = async (ws, connection, neumaPolicy, toolMode, args, channel) => {
  const toolName = `reply_restore_to_${channel.id}`;
  const tool = `social/${toolName}`;
  const { companion } = connection;
  const me = companion?.name || 'being';
  const say = (event) => _sendToolEvent(ws, companion, event);
  const refuse = (status, error, summary) => { say({ tool, status, summary: `${toolName} — ${summary}`, detail: error }); return { tool, status, error }; };

  const named = [...new Set([args?.toPostId, ...(Array.isArray(args?.toPostIds) ? args.toPostIds : [])].filter((v) => typeof v === 'string' && v.trim()).map((v) => v.trim()))];
  if (!named.length && args?.mine !== true) return refuse('error', `${toolName} needs {toPostId}, {toPostIds: [...]}, or {mine: true} for every reply you set aside yourself — replies_list {bucket:'bin'} reads the bin with its post ids`, 'invalid args');

  const house = await houseOfLane(companion?.neumaId);
  const store = replyCandidatesOf(house);
  const binned = (await store.load().catch(() => [])).filter((c) => c.dismissed);
  const wanted = args?.mine === true && !named.length ? binned.filter((c) => c.dismissedBy === me) : binned.filter((c) => named.includes(c.postId));
  const missing = named.filter((id) => !binned.some((c) => c.postId === id));
  if (!wanted.length) return refuse('denied', named.length ? `none of those is in the bin (${missing.join(', ')}) — replies_list {bucket:'bin'} shows what is` : 'you have set nothing aside that is still in the bin', 'nothing in the bin');
  if (wanted.length > RESTORE_MAX) return refuse('denied', `that is ${wanted.length} replies: restore at most ${RESTORE_MAX} in one call`, 'too many');

  const [bindings, crewStore] = await Promise.all([channelBindings.load(house).catch(() => ({})), sectorCrew.load(house).catch(() => ({}))]);
  const mayDecide = (c) => canStageForSector(crewStore, bindings, c.accountId || firstAccountId(channel.id), companion?.neumaId || null);
  const mine = wanted.filter(mayDecide);
  if (!mine.length) return refuse('denied', `you are not on the crew of the ${channel.name} account those replies came to — ask your operator to add you to that sector`, 'not on the crew');

  const gate = await gateAct(connection, {
    server: 'social', tool: toolName,
    cardArgs: { restoring: mine.length, replies: mine.slice(0, 12).map((c) => `@${c.username || 'unknown'}: ${String(c.text || '').slice(0, 80)}`), ...(mine.length > 12 ? { andMore: mine.length - 12 } : {}) },
    lanePolicy: neumaPolicy, mode: toolMode, emit: say,
  });
  if (!gate.ok) return gate.result;

  say({ tool, status: 'executing' });
  const out = await store.restoreMany(mine.map((c) => c.postId), { by: me }).catch((err) => ({ ok: false, error: err.message }));
  if (!out.ok) return refuse('error', out.error, 'failed');
  const content = [
    `Out of the bin: ${out.restored.length} repl${out.restored.length === 1 ? 'y' : 'ies'} — ${mine.slice(0, 40).map((c) => `@${c.username || 'unknown'} (${c.postId})`).join(', ')}${mine.length > 40 ? ` and ${mine.length - 40} more` : ''}.`,
    'They are answerable again and stand in the unanswered inbox: draft each answer with queue_reply_to_x.',
    missing.length ? `Not in the bin, left alone: ${missing.join(', ')}.` : '',
    wanted.length > mine.length ? `${wanted.length - mine.length} came to an account whose crew you are not on, and stay where they are.` : '',
  ].filter(Boolean).join('\n');
  say({ tool, status: 'ok', summary: `${out.restored.length} repl${out.restored.length === 1 ? 'y' : 'ies'} out of the bin (${channel.name})`, detail: content });
  return { tool, status: 'ok', content };
};
