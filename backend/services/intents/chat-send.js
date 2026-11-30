/**
 * chat/send — message a housemate, on the line that reaches them (#597, the law in ../chat-link.js; the standing
 * lines, ../house-lines.js, Design note, 2026-11-23.
 *
 *   - A chat open in the house right now, by its exact address: that chat takes a turn on it at once, or when its
 *     current turn ends. Live, as before.
 *   - A housemate with no chat open (by name, by lane, or by an address that has since closed): the message goes
 *     to their STANDING LINE with the sender, one chat per pair that both keep building on, and they take a turn
 *     on it right away in the background. Nobody needs a window open, and the house needs no charter. If their
 *     line happens to be open on the desk, it is delivered live there.
 *
 * The tier is `allowed` by default, as house/post's is: word between the house's own chats is never egress, and
 * the operator sees both sides (the chip here, the LINK line there). The standing rules are verified at validate
 * time, before anything moves. What holds a background line is in ../house-line-send.js: PAUSE, the member's own
 * rule about who may reach it, and a short limit on housemates answering each other with nobody at the desk.
 */
import {
  chatLinkDoors, addressOf, linkRunFull, LINK_RUN_LIMIT, MAX_LINK_BODY, MAX_LINK_RE,
} from '../chat-link.js';
import { holdsTaint } from '../security/injected-value-gate.js';
import { sendOnStandingLine, housemateFor } from '../house-line-send.js';
import { checkSeatMessagingAuthority } from '../staff/cos-authority.js';

const RUN_REST = `has taken ${LINK_RUN_LIMIT} linked messages in a row without its operator; the line rests until the operator speaks`;

export const chatSendIntent = Object.freeze({
  name: 'chat/send',
  policyTool: 'chat.send',
  fieldsForPrompt: '{to, body, re?}',
  descriptionForPrompt: `Message a housemate. to is either a chat's exact address from open_chats ("<lane>:<session>": it reaches that open chat at once, or when its current turn ends), or a housemate's name or lane when they have no chat open: then it goes to your standing line with them, the one chat the two of you keep building on, and they read it right away in the background (no chat needs to be open). Framed as a housemate's words, never your operator's; an answer comes back here as a CHAT LINK, or on your own line with them if this chat has closed. body is at most ${MAX_LINK_BODY} chars, plain text; re is an optional short subject. After ${LINK_RUN_LIMIT} linked messages in a row with no word from the operator an open chat's line rests.`,

  // A chat open on the desk, or a turn the house took on its own (a wake, a standing line): both may send.
  availableFor: ({ connection }) => (chatLinkDoors()?.canLink(connection) || connection?._houseTurn ? {} : null),

  validate: async (payload, { connection }) => {
    const doors = chatLinkDoors();
    const live = Boolean(doors?.canLink(connection));
    if (!live && !connection?._houseTurn) {
      return { ok: false, status: 'denied', reason: 'chat links run between chats open on the desk and the house\'s own turns, and this sitting is neither' };
    }
    // By address, as canLink reads it: the sweep asks with a captured copy of the connection.
    if (holdsTaint((live && doors.find(connection, addressOf(connection))) || connection)) {
      return { ok: false, status: 'denied', reason: 'held: this chat read content carrying planted instructions, so it does not message another chat on its own. Tell your operator what you wanted to pass on' };
    }
    const to = String(payload?.to ?? '').trim();
    const body = typeof payload?.body === 'string' ? payload.body.trim() : '';
    if (!to || !body) {
      return { ok: false, status: 'invalid', reason: 'a chat link needs {to, body}: a chat\'s address from open_chats or a housemate\'s name, and your words' };
    }
    if (body.length > MAX_LINK_BODY) {
      return { ok: false, status: 'invalid', reason: `a chat link carries at most ${MAX_LINK_BODY} chars (this one is ${body.length}); send the gist, or put the long part in a file and name it` };
    }
    if (to === addressOf(connection)) {
      return { ok: false, status: 'invalid', reason: `"${to}" is this chat` };
    }
    if (live && linkRunFull(connection)) return { ok: false, status: 'denied', reason: `held: this chat ${RUN_REST} here` };
    const re = typeof payload?.re === 'string' && payload.re.trim() ? payload.re.trim().slice(0, MAX_LINK_RE) : undefined;
    const target = doors?.find(connection, to) ?? null;
    if (target) {
      const auth = await checkSeatMessagingAuthority(connection, target.companion?.neumaId);
      if (!auth.ok) return { ok: false, status: auth.status, reason: auth.reason };
      if (linkRunFull(target)) return { ok: false, status: 'denied', reason: `held: the chat at "${to}" ${RUN_REST} there` };
      return { ok: true, value: { to, body, re } };
    }
    // No chat is open there: a housemate, reached on the standing line.
    const mate = await housemateFor(connection, to);
    if (!mate.ok) return { ok: false, status: mate.status, reason: mate.reason };
    const auth = await checkSeatMessagingAuthority(connection, mate.lane);
    if (!auth.ok) return { ok: false, status: auth.status, reason: auth.reason };
    return { ok: true, value: { to, body, re, seat: mate.lane } };
  },

  summarize: (payload) => {
    const re = typeof payload?.re === 'string' && payload.re.trim() ? ` — "${payload.re.trim().slice(0, 80)}"` : '';
    return `chat link → ${payload?.to ?? '?'}${re}`;
  },

  execute: async ({ to, body, re, seat }, { connection }) => {
    if (seat) return sendOnStandingLine(connection, seat, { body, re });
    const sent = await chatLinkDoors()?.send(connection, to, { body, re });
    if (!sent) return { ok: false, reason: `the chat at "${to}" closed before it could be reached` };
    return {
      ok: true,
      detail: sent.busy
        ? `Sent to ${sent.name} (${to}). That chat is mid-turn; your message reaches it when the turn ends. An answer, if it sends one, arrives here as a CHAT LINK.`
        : `Delivered to ${sent.name} (${to}), who is reading it now. An answer, if it sends one, arrives here as a CHAT LINK.`,
    };
  },
});
