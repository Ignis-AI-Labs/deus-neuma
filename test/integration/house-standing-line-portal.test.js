/**
 * THE SCREENSHOT'S CASE, on the real portal (Design note, 2026-11-23: […]).
 *
 * One member's chat is open on the desk; the other member has NO chat open, and the house has NO charter. The operator
 * asks the first to ask the second. The first files chat/send to the housemate's NAME, itself, the way a member does
 * (an intent file written with fs/write into its own lane, taken by the real intent sweep). The second reads it in the
 * background on the standing line and files its answer to the address it was given; the answer arrives live in the
 * first member's open chat as a CHAT LINK, and that chat takes a turn on it.
 *
 * Real everything: the portal's sockets, the turn pipeline, the tool dispatch and ACTS gate, the intent sweep, the
 * line's own background turn; a loopback OpenAI-wire provider plays the model. No mocks.
 */
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import fs from 'fs/promises';
import path from 'path';
import { openPortalTurnKit } from '../helpers/portal-turn-kit.js';
import { LINK_HEAD } from '../../backend/services/chat-link.js';

const ALDER = 'linealder';
const KEST = 'linekest';
let kit, chatA, mcpService, savedCosPath;
let answer = () => null;

const lastText = (body) => {
  const m = body.messages.at(-1);
  const text = typeof m?.content === 'string' ? m.content : JSON.stringify(m?.content ?? '');
  return text.split(/<\/harness-context:[^>]+>/).at(-1);
};
const whoIs = (body) => {
  const all = JSON.stringify(body.messages);
  if (all.includes('Alder, summoned') && !all.includes('Kestrel, summoned')) return 'Alder';
  if (all.includes('Kestrel, summoned') && !all.includes('Alder, summoned')) return 'Kestrel';
  return 'other';
};
const lane = (id, ...parts) => path.join(kit.workspace.pathFor(id), ...parts);
const file = (id, name, intent) => ({
  reply: `Filing it.\n[TOOL: fs/write ${JSON.stringify({ path: lane(id, 'intents', `${name}.json`), content: JSON.stringify(intent) })}]`,
});
const result = async (id, name) => JSON.parse(await fs.readFile(lane(id, 'intents', `${name}.result.json`), 'utf8').catch(() => 'null'));
const operatorTurn = (chat, thought) => chat.sendAndWait({ type: 'consciousness:stream', thought }, 'consciousness:complete', 30000);
const until = async (check, ms = 30000) => {
  const end = Date.now() + ms;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > end) throw new Error('timed out waiting');
    await new Promise((r) => setTimeout(r, 50));
  }
};

beforeAll(async () => {
  savedCosPath = process.env.NEUMA_STAFF_COS_PATH;
  kit = await openPortalTurnKit({
    label: 'standing-line',
    beings: [{ id: ALDER, name: 'Alder' }, { id: KEST, name: 'Kestrel' }],
    contextLength: 131072,
    respond: (body) => answer(body),
  });
  process.env.NEUMA_STAFF_COS_PATH = path.join(kit.root, 'settings', 'staff-cos.json');
  const { wallet } = JSON.parse(await fs.readFile(lane(ALDER, 'owner.json'), 'utf8'));
  const { cosDesignation } = await import('../../backend/services/staff/cos-designation.js');
  await cosDesignation.designate(wallet, ALDER);
  ({ mcpService } = await import('../../backend/services/mcp.js'));
  const { connectFilesystemServer } = await import('../../backend/services/mcp-filesystem.js');
  await connectFilesystemServer();
  // the line's turn, wired exactly as the backend wires it at boot (routes/house-clock-routes.js)
  await import('../../backend/routes/house-clock-routes.js');
  chatA = { ws: kit.ws, frames: kit.frames, untilFrame: kit.untilFrame, sendAndWait: kit.sendAndWait };
  await chatA.sendAndWait({ type: 'companion:manifest', companion: 'Alder', neumaId: ALDER }, 'companion:anchored');
  await operatorTurn(chatA, 'Good morning.');
  // Kestrel has no chat open, and was never spoken with: no session of its own exists yet.
}, 60000);
afterAll(async () => {
  await mcpService?.disconnect('filesystem');
  await kit?.close();
  if (savedCosPath === undefined) delete process.env.NEUMA_STAFF_COS_PATH;
  else process.env.NEUMA_STAFF_COS_PATH = savedCosPath;
});

describe('a member asks a housemate who has no chat open, and gets the answer back', () => {
  test('Alder (chat open) asks Kestrel (no chat open, no charter) by name; Kestrel answers in the background; it arrives in Alder\'s chat', async () => {
    const sessA = (await kit.workspace.listSessions(ALDER))[0];
    const addrA = `${ALDER}:${sessA}`;
    expect(await kit.workspace.listSessions(KEST)).toHaveLength(0);
    answer = (body) => {
      const text = lastText(body);
      const who = whoIs(body);
      if (who === 'Alder') {
        if (text.includes('standing line')) return { reply: 'I asked Kestrel on our line.' };
        if (text.includes(LINK_HEAD)) return { reply: 'Kestrel says Rule 1.6 is the right anchor.' };
        if (text.includes('Ask Kestrel')) return file(ALDER, 'ask-1', { type: 'chat/send', to: 'Kestrel', body: 'Is ABA Model Rule 1.6 the right anchor?', re: 'legal facts' });
      }
      if (who === 'Kestrel') {
        if (text.includes('Delivered to') || text.includes('Sent to')) return { reply: 'Answered Alder.' };
        if (text.includes(LINK_HEAD)) {
          const to = text.match(/file chat\/send to "([^"]+)"/)[1];
          return file(KEST, 'answer-1', { type: 'chat/send', to, body: 'Yes: Rule 1.6 is the right anchor.', re: 'legal facts' });
        }
      }
      return null;
    };
    const from = chatA.frames.length;
    await operatorTurn(chatA, 'Ask Kestrel whether Rule 1.6 is the right anchor.');

    // Alder's own filing was taken and sent on the line: no charter, no seat, no open chat on the other side
    const sent = await until(() => result(ALDER, 'ask-1'));
    expect(sent).toMatchObject({ status: 'done' });
    expect(JSON.stringify(sent)).toContain('standing line');

    // Kestrel read it in the background, in ONE chat of its own made for this pair, and filed its answer to Alder's address
    const answered = await until(() => result(KEST, 'answer-1'));
    expect(answered).toMatchObject({ status: 'done' });
    const kestSessions = await kit.workspace.listSessions(KEST);
    expect(kestSessions).toHaveLength(1);
    const line = await kit.workspace.readSession(KEST, kestSessions[0]);
    const opener = line.find((m) => m.role === 'user');
    expect(opener.origin).toBe('link');
    expect(opener.content).toContain('Is ABA Model Rule 1.6 the right anchor?');
    expect(opener.content).toContain(`file chat/send to "${addrA}"`);

    // the answer arrived LIVE in Alder's open chat as a housemate's words, and that chat took a turn on it
    const arrived = await until(() => chatA.frames.slice(from).find((f) => f.type === 'chatlink:arrived'));
    expect(arrived.text).toContain('Yes: Rule 1.6 is the right anchor.');
    expect(arrived.from.name).toBe('Kestrel');
    await until(() => kit.provider.turns.some((b) => whoIs(b) === 'Alder' && lastText(b).includes('Yes: Rule 1.6 is the right anchor.')));
  }, 90000);
});
