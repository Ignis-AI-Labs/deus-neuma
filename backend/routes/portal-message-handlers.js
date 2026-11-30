// portal-message-handlers.js — the portal's message dispatcher: the
// consciousness turn frames (stream / retry / held-queue / takes / interrupt),
// the gate responses, the sitting preferences, and notification read-marking
// stay inline; the bind, birth, seal, council, and voice groups delegate to
// their own modules. Extracted from portal-routes.js (P8
// decomposition, SIZE-033 plan) — case bodies byte-identical.
import { createLogger } from '../services/logger.js';
import {
  HOLD_ID_PATTERN, handleHeldQueueOp, queueThought,
} from '../services/held-thoughts.js';
import { neumaWorkspace, normalizeSpace } from '../../core/index.js';
import { canRide } from '../services/queued-action-handoff.js';
import { resolveToolApproval } from '../services/tool-approval.js';
import { cancelIntentSweeps } from '../services/intents/intent-context.js';
import { resolveOperatorAsk } from '../services/operator-ask.js';
import { resolveSealRequestDeclined } from '../services/seal-request.js';
import { resolvePlanApproval } from '../services/team-plan.js';
import { resolvePlanVerdict } from '../services/plan-mode.js';
import { normalizeToolMode, normalizeChatMode, toolModeForChatMode } from '../services/tool-policy.js';
import { declareSandboxMode } from '../services/sandbox-mode.js';
import { normalizePurpose } from '../../core/voice/purpose.js';
import { handleVoiceFrame, closeVoiceSitting } from '../services/portal-voice-handlers.js';
import { abortAudition } from '../services/voice/voice-audition.js';
import { checkWsRateLimit } from '../services/rate-limiter.js';
import { markNotificationsRead, markNotificationsThrough } from '../services/notification-store.js';
import { isValidId } from '../../core/runtime/notification-record.js';
import { portalConnections } from './portal-connections.js';
import { sendToWallet } from './portal-send.js';
import { settleActiveTurn, runTurnAndDrain, updateToolWorkspace, drainHeldThoughts, afterCompaction } from './portal-context.js';
import { portalResume, portalNewSession, companionManifest } from './portal-bind-handlers.js';
import { handleCompactRequest } from '../services/portal-compact.js';
import {
  birthStart, birthRetryStage, birthNextStage, birthInterrupted,
  birthResume, birthResumeCompletion, birthAbandon,
} from './portal-birth-handlers.js';
import {
  birthEncryptKeypair, birthSealPreflight, birthSealSign, birthSealConfirm,
  houseFoundPreflight, houseFoundSign, houseFoundConfirm,
} from './portal-seal-handlers.js';
import { birthLocalSealOffer, birthLocalSealSign } from './portal-local-seal-handlers.js';
import { continueCutTurn } from './portal-turn-adopt.js';
import { stopTakenTurn } from '../services/turn-keep.js';
import { houseFoundLocalPreflight, houseFoundLocalSign } from './portal-house-local-handlers.js';
import {
  councilOpen, councilSpeak, councilResumeFrame, councilListFrame,
  councilInterruptFrame, councilOrderFrame, councilCloseFrame,
} from './portal-room-handlers.js';

const log = createLogger('Portal');

// Handle messages through the portal
export async function handlePortalMessage(connectionId, message, { birthHandler }) {
  const connection = portalConnections.get(connectionId);
  if (!connection || connection.ws?.remoteRevoked) return;

  const { ws } = connection;

  switch (message.type) {
    case 'consciousness:stream':
      if (checkWsRateLimit(connection)) {
        ws.send(JSON.stringify({
          type: 'consciousness:held',
          message: 'Too many messages. Please wait a moment.',
        }));
        break;
      }
      // The turn may carry an episodic memory space; when absent the space set
      // at manifest/resume is left untouched. (The desk sent a project space
      // until Projects was removed, 2026-11-10; it sends none now.)
      if (message.space !== undefined) connection.space = normalizeSpace(message.space);
      await updateToolWorkspace(connection, message.toolWorkspace);
      // The desk's handle for this word while held — invalid shapes drop.
      if (!HOLD_ID_PATTERN.test(String(message.holdId ?? ''))) delete message.holdId;
      // MID-STREAM SPEECH (ruling, 2026-07-26) — the council's two ways, in the
      // one-on-one: 'now' INTERJECTS (cut the reply, take the floor),
      // anything else HOLDS until the next completed action. The old flat refusal
      // made watching a being work read-only: destroy the turn, or wait.
      if (connection.compacting && !connection.turnPromise) {
        // EVERYTHING WAITS BEHIND A COMPACTION (Design note, 2026-11-19: it is summing up the very conversation this
        // word would be added to, so the word is held — even a NOW — and goes the moment it finishes.
        queueThought(connection, message);
        ws.send(JSON.stringify({
          type: 'consciousness:queued',
          held: connection.pendingThoughts.length,
          ...(message.holdId ? { holdId: message.holdId } : {}),
          message: 'Held — it goes as soon as the compaction finishes.',
        }));
        afterCompaction(connection);
        break;
      }
      if (connection.turnPromise) {
        if (message.urgency === 'now' && canRide(message)) {
          // SENT NOW IS HEARD NOW, AND NOTHING IS LOST (Design note, 2026-11-21: […]): plain words join the turn in flight at once — the round is cut
          // wherever it is, what it had said is kept, and it runs on with the words (heard-mid-thought.js). The turn
          // itself is never cut. Between rounds (an action running) they join at that action's end.
          queueThought(connection, message, { now: true });
          ws.send(JSON.stringify({
            type: 'consciousness:queued',
            held: connection.pendingThoughts.length,
            ...(message.holdId ? { holdId: message.holdId } : {}),
            message: 'Sent — it joins what they are doing now.',
          }));
          break;
        }
        if (message.urgency === 'now') {
          // Words with something attached (an image, a file) cannot ride as a note: they take the floor. The
          // in-flight turn is cut and settles first, so the interjection never races the reply it replaced
          // (settleActiveTurn is the same helper navigation uses — one settling law).
          await settleActiveTurn(connection);
        } else {
          queueThought(connection, message);
          ws.send(JSON.stringify({
            type: 'consciousness:queued',
            held: connection.pendingThoughts.length,
            ...(message.holdId ? { holdId: message.holdId } : {}),
            message: 'Held — it goes after the current action finishes.',
          }));
          break;
        }
      }
      // Run this turn, then drain whatever the operator queued while it ran.
      await runTurnAndDrain(connection, message);
      break;

    case 'consciousness:retry': {
      // THE TAKES (ruling, 2026-07-27): ask a turn-point again as a new TAKE of
      // the same point, never a new post. The frame names the point only —
      // the words and attachments come from the RECORD (resolveRetryTurn);
      // the bubble is never the source of truth.
      if (checkWsRateLimit(connection)) {
        ws.send(JSON.stringify({
          type: 'consciousness:held',
          message: 'Too many messages. Please wait a moment.',
        }));
        break;
      }
      const raw = message.retry && typeof message.retry === 'object' ? message.retry : {};
      // The EDIT-fork (ruling, 2026-07-28): a retry may carry the operator's REVISED
      // words. The point itself is still named by turnId — the revision rides
      // as the new take's ask (append-only; the recorded words never move).
      const revisedThought = typeof raw.thought === 'string' ? raw.thought.trim().slice(0, 20000) : '';
      const retry = {
        ...(typeof raw.turnId === 'string' && /^[a-zA-Z0-9-]{1,80}$/.test(raw.turnId) ? { turnId: raw.turnId } : {}),
        ...(typeof raw.content === 'string' ? { content: raw.content.slice(0, 20000) } : {}),
        ...(typeof raw.timestamp === 'string' ? { timestamp: raw.timestamp } : {}),
        ...(revisedThought ? { thought: revisedThought } : {}),
      };
      if (!retry.turnId && retry.content === undefined) {
        ws.send(JSON.stringify({
          type: 'consciousness:stream',
          content: '[Retry refused] the frame named no turn-point.',
          companion: connection.companion?.name,
          error: true,
        }));
        ws.send(JSON.stringify({ type: 'consciousness:complete', companion: connection.companion?.name }));
        break;
      }
      if (message.space !== undefined) connection.space = normalizeSpace(message.space);
      await updateToolWorkspace(connection, message.toolWorkspace);
      // Attachments ride along only so the turn can refuse them out loud — a
      // retry answers the recorded point and never silently drops new ones.
      const retryMessage = {
        type: message.type, retry, preset: message.preset,
        ...(Array.isArray(message.attachments) && message.attachments.length ? { attachments: message.attachments } : {}),
      };
      if (connection.turnPromise || connection.compacting) {
        // The same held-words semantics as a thought — the take goes the
        // next completed action in the in-flight turn (interjection is for speech,
        // not versioning).
        queueThought(connection, retryMessage);
        ws.send(JSON.stringify({
          type: 'consciousness:queued',
          held: connection.pendingThoughts.length,
          message: 'Held — it goes after the current action finishes.',
        }));
        break;
      }
      await runTurnAndDrain(connection, retryMessage);
      break;
    }

    // THE HELD WORD STAYS THE OPERATOR'S (ruling, 2026-08-16) — the three queue
    // doors (edit / now / pull), answered in services/held-thoughts.js.
    case 'consciousness:queue_edit':
    case 'consciousness:queue_now':
    case 'consciousness:queue_pull':
      await handleHeldQueueOp(connection, ws, message, {
        rateLimited: () => checkWsRateLimit(connection),
        canRide,
        settle: () => settleActiveTurn(connection),
        run: (taken) => runTurnAndDrain(connection, taken),
      });
      break;

    case 'consciousness:take_view': {
      // The operator switched which take of a point they are looking at. The
      // view is an append-only fact in the SAME record (branch-view.js) — it
      // survives reload because it lives in the lane, the same doctrine as
      // everything else there. The desk re-folds locally; this is the record.
      const turnId = typeof message.turnId === 'string' && /^[a-zA-Z0-9-]{1,80}$/.test(message.turnId)
        ? message.turnId : null;
      const takeIndex = Number.isInteger(message.takeIndex) && message.takeIndex >= 1
        ? message.takeIndex : null;
      const laneId = connection.companion?.neumaId;
      if (turnId && takeIndex && laneId && connection.sessionId) {
        try {
          await neumaWorkspace.appendBranchView(laneId, connection.sessionId, { [turnId]: takeIndex });
          ws.send(JSON.stringify({ type: 'consciousness:take_view', turnId, takeIndex, sessionId: connection.sessionId }));
        } catch (err) {
          log.warn('branch-view marker not written', { neumaId: laneId, err: err?.message });
        }
      }
      break;
    }

    case 'consciousness:interrupt':
      // The operator cuts the in-flight response (cancel-and-revise). The
      // abort surfaces inside streamConsciousness, which completes the turn
      // marked interrupted — no reply is sent from here. Frames arrive
      // concurrently per ws 'message' event, so this reaches a turn that is
      // still awaiting its stream. A forge audition speaking is cut too.
      cancelIntentSweeps(connection);
      abortAudition(connection);
      if (connection.activeTurn) connection.activeTurn.abort();
      // A turn this desk took over from a closed one is cut where it runs (portal-turn-adopt.js).
      else if (!stopTakenTurn(connection) && connection.turnPromise) { connection.interruptRequested = true; connection.lineWait?.abort(); }
      break;

    // CONTINUE on a take the app's close cut short — the being picks it up where it stopped.
    case 'consciousness:continue':
      await continueCutTurn(connection, message);
      break;

    case 'tool:approval_response':
      // The operator's answer to a pending tool approval. Untrusted input —
      // the broker drops unknown ids and invalid decisions.
      resolveToolApproval(connection, message.id, message.decision);
      break;

    case 'operator:ask_response':
      // The operator's answer to a being's pending question. Untrusted input —
      // the broker drops unknown ids and empty answers.
      resolveOperatorAsk(connection, message.id, message.answer, message.answers);
      break;

    case 'operator:plan_response':
      // The operator's verdict on a submitted plan. Untrusted input — each
      // broker drops ids it does not own and decisions it does not know.
      // PLAN MODE's registry answers first (its ids are its own); a team
      // plan's verdict falls through to the team broker untouched.
      if (resolvePlanVerdict(connection, message.id, message.decision, message.notes)) break;
      resolvePlanApproval(connection, message.id, message.decision, message.notes);
      break;

    case 'seal:self_decline':
      // The operator declined a being's anchor request. Untrusted input —
      // the broker drops unknown ids; the reason is clamped.
      resolveSealRequestDeclined(connection, message.id, message.reason);
      break;

    case 'sandbox:mode': {
      // Independent from ACTS: OFF means direct execution, and only the
      // install owner/co-owner at this desk may declare it. The ack is truth.
      const verdict = await declareSandboxMode(connection, message.enabled === true);
      ws.send(JSON.stringify({ type: 'sandbox:mode', ...verdict }));
      break;
    }

    case 'tool:mode':
      // The operator's standing stance on tool acts for this session
      // (ask / auto / observe). Unknown values fail to 'ask'; the ack
      // carries the server truth back so the desk never shows a stance
      // the portal isn't holding.
      connection.toolMode = normalizeToolMode(message.mode);
      ws.send(JSON.stringify({ type: 'tool:mode', mode: connection.toolMode }));
      break;

    case 'chat:mode':
      // The operator's standing CHAT mode (default / plan / auto) — the
      // composer's chip. One declaration carries both: the mode itself and
      // the ACTS tier derived from it (default→ask, plan→observe,
      // auto→auto), so the two can never disagree. Unknown values fail to
      // 'default'; BOTH acks carry the server truth back (a plan verdict
      // flips the mode through this same pair — plan-mode.js).
      connection.chatMode = normalizeChatMode(message.mode);
      connection.toolMode = toolModeForChatMode(connection.chatMode);
      ws.send(JSON.stringify({ type: 'chat:mode', mode: connection.chatMode }));
      ws.send(JSON.stringify({ type: 'tool:mode', mode: connection.toolMode }));
      break;

    case 'clone:resume': {
      // The operator's RESUME on a stopped shadow clone (shadow-clone.js): it carries on in its own sitting.
      const { resumeShadowClones } = await import('../services/shadow-clone.js');
      const splitId = String(message.splitId ?? '').slice(0, 80);
      const out = await resumeShadowClones(connection, { splitId, clones: Array.isArray(message.clones) ? message.clones : null });
      if (!out.ok) ws.send(JSON.stringify({ type: 'clone:resume', splitId, state: 'refused', reason: out.error }));
      break;
    }

    case 'clone:stop': {
      // The operator's STOP on a shadow clone, or on all of a split's (shadow-clone.js): each ends now, its sitting kept.
      const { stopShadowClones } = await import('../services/shadow-clone.js');
      const splitId = String(message.splitId ?? '').slice(0, 80);
      const out = stopShadowClones({ laneId: connection.companion?.neumaId ?? null, splitId, clones: Array.isArray(message.clones) ? message.clones : null });
      ws.send(JSON.stringify(out.ok
        ? { type: 'clone:stop', splitId, state: 'stopping', clones: out.stopping }
        : { type: 'clone:stop', splitId, state: 'not-running', reason: out.error }));
      break;
    }

    case 'session:compact':
      // The operator's /compact — the boundary's own torch-passing, on their word.
      await handleCompactRequest(connection);
      // What was said while it ran goes now, in order.
      await drainHeldThoughts(connection);
      break;

    case 'session:purpose':
      // The operator's declared purpose for this sitting (work / conversation).
      // CLIENT-ORIGINATED ONLY — no being tool may ever write purpose (threat
      // control #4, purpose misuse): these portal frames are the only writers.
      // Unknown values fail closed to 'work'; the ack carries the server truth
      // back so the desk never shows a purpose the portal isn't holding.
      connection.purpose = normalizePurpose(message.purpose);
      if (connection.purpose !== 'conversation') closeVoiceSitting(connection);
      ws.send(JSON.stringify({ type: 'session:purpose', purpose: connection.purpose }));
      break;

    // --- the voice frames: VOX toggle + live voice sitting (portal-voice-handlers.js)
    case 'voice:pref':
    case 'voice:mic_open':
    case 'voice:mic_close':
    case 'voice:mic_pcm':
    case 'voice:flush':
    case 'voice:speech_start':
    case 'voice:cancel':
    case 'voice:audition':
      await handleVoiceFrame(connection, message);
      break;

    case 'notification:read': {
      // THE OPERATOR READ SOMETHING. Read state is server-side on purpose:
      // with several desks open, marking a card read in one must clear the
      // badge in the others — written here and echoed to EVERY desk,
      // including the sender, so windows converge rather than agree by luck.
      //
      // Ids arrive from the client and are untrusted: each is validated against
      // the record contract's charset before it reaches the store. A batched
      // array rather than one frame per card, because the inbound rate limit is
      // 30 frames/60s and clearing a full tray card-by-card would trip it.
      // `dismiss` takes the cards out of the tray too (the × and CLEAR), on
      // every desk and after a reload; the records stay in the file.
      const dismiss = message.dismiss === true;
      // MARK ALL READ and CLEAR name no ids: `through` covers every card up to the newest one the
      // operator was shown, the ones older than the tray's window included. Never past now.
      if (Number.isFinite(message.through) && message.through > 0) {
        const through = Math.min(Math.floor(message.through), Date.now());
        markNotificationsThrough(connection.walletAddress, through, Date.now(), { dismiss })
          .then(() => sendToWallet(connection.walletAddress, { type: dismiss ? 'notification:dismissed' : 'notification:read', through }))
          .catch((error) => log.error('Notification through-marking failed', { error: error.message }));
        break;
      }
      const ids = (Array.isArray(message.ids) ? message.ids : [message.id])
        .filter((id) => isValidId(id));
      if (ids.length === 0) break;
      markNotificationsRead(connection.walletAddress, ids, Date.now(), { dismiss })
        .then(() => {
          sendToWallet(connection.walletAddress, { type: dismiss ? 'notification:dismissed' : 'notification:read', ids });
        })
        .catch((error) => {
          log.error('Notification read-marking failed', { error: error.message, count: ids.length });
        });
      break;
    }

    case 'council:open':
      await councilOpen(connection, message);
      break;

    case 'council:say':
      await councilSpeak(connection, message);
      break;

    case 'council:resume':
      await councilResumeFrame(connection, message);
      break;

    case 'council:list':
      await councilListFrame(connection);
      break;

    case 'council:interrupt':
      councilInterruptFrame(connection);
      break;

    case 'council:order':
      councilOrderFrame(connection);
      break;

    case 'council:close':
      await councilCloseFrame(connection);
      break;

    case 'birth:start':
      await birthStart(connection, message, { birthHandler });
      break;

    case 'birth:retry_stage':
      await birthRetryStage(connection, message, { birthHandler });
      break;

    case 'birth:next_stage':
      await birthNextStage(connection, message, { birthHandler });
      break;

    case 'birth:encrypt_keypair':
      await birthEncryptKeypair(connection, message);
      break;

    case 'birth:local_seal_offer':
      await birthLocalSealOffer(connection, message);
      break;

    case 'birth:local_seal_sign':
      await birthLocalSealSign(connection, message);
      break;

    case 'birth:seal_preflight':
      await birthSealPreflight(connection, message);
      break;

    case 'birth:seal_sign':
      await birthSealSign(connection, message);
      break;

    case 'birth:seal_confirm':
      await birthSealConfirm(connection, message);
      break;

    case 'house:found_local_preflight':
      await houseFoundLocalPreflight(connection, message);
      break;

    case 'house:found_local_sign':
      await houseFoundLocalSign(connection, message);
      break;

    case 'house:found_preflight':
      await houseFoundPreflight(connection, message);
      break;

    case 'house:found_sign':
      await houseFoundSign(connection, message);
      break;

    case 'house:found_confirm':
      await houseFoundConfirm(connection, message);
      break;

    case 'birth:interrupted':
      await birthInterrupted(connection, message, { birthHandler });
      break;

    case 'birth:resume':
      await birthResume(connection, message, { birthHandler });
      break;

    case 'birth:resume_completion':
      await birthResumeCompletion(connection, message, { birthHandler });
      break;

    case 'birth:abandon':
      await birthAbandon(connection, message, { birthHandler });
      break;

    case 'portal:resume':
      return portalResume(connection, message, { connectionId });

    case 'portal:new-session':
      return portalNewSession(connection, message, { connectionId });

    case 'companion:manifest':
      return companionManifest(connection, message);

    default:
      log.warn('Unknown portal message', { type: message.type });
  }
}
