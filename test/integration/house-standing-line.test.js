/**
 * THE STANDING LINE (Design note, 2026-11-23: housemates talk in the background, with no chat window open, on ONE chat
 * per pair that both keep building on — never a new chat per message.
 *
 * NO CHARTER IS NEEDED (Founder, same day, after the first build refused him on his real house: […]). Every test but the PAUSE one runs in a house with no charter at all.
 *
 * Real everything: the staff-office fixture's lanes on disk and the real wake turn (streamConsciousness on its
 * synthetic connection) against a loopback OpenAI-wire provider. No mocks.
 */
import path from 'path';
import { describe, test, expect, beforeEach, afterEach } from 'vitest';
import { createStaffOfficeFixture, WALLET, OPTIO, HOUSEMATE, BYSTANDER } from '../helpers/staff-office-fixture.js';
import { startLocalProvider } from '../helpers/local-provider.js';
import neumaWorkspace from '../../core/workspace/neuma-workspace.js';
import { setConfig } from '../../backend/services/llm-provider.js';
import { connectFilesystemServer } from '../../backend/services/mcp-filesystem.js';
import { writeCharter, approveCharter, setCharterPaused } from '../../backend/services/house-clock/charter-store.js';
import { runInWake } from '../../backend/services/house-clock/wake-signal.js';
import { readWakeLedger } from '../../backend/services/house-clock/wake-ledger.js';
import { runWakeTurn } from '../../backend/services/house-clock/wake-turn.js';
import { LINK_HEAD } from '../../backend/services/chat-link.js';
import { lineSessionOf, lineTitle } from '../../backend/services/house-lines.js';
import { sendOnStandingLine, housemateFor, setLineRunner, whenLineIdle, LINE_CHAIN_MAX } from '../../backend/services/house-line-send.js';
import { chatSendIntent } from '../../backend/services/intents/chat-send.js';
import { getChatLabels } from '../../backend/services/user-chat-labels.js';

const NAMES = { [OPTIO]: 'Optio', [HOUSEMATE]: 'Quae', [BYSTANDER]: 'Cosi' };
const ENV = ['NEUMA_ROUTES_PATH', 'NEUMA_PROVIDER_CREDENTIALS_PATH', 'NEUMA_TEAM_DELIVERY_PATH', 'NEUMA_CMO_PATH', 'NEUMA_WEB_ACCESS_PATH'];

const until = async (check, ms = 20000) => {
  const end = Date.now() + ms;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > end) throw new Error('timed out waiting');
    await new Promise((r) => setTimeout(r, 25));
  }
};

// A chat of this being's that is NOT open on the desk: the sender's side of any background send.
const chatOf = (lane, sessionId = 'closed-chat-1') => ({ walletAddress: WALLET, companion: { neumaId: lane, name: NAMES[lane] }, sessionId, _houseTurn: true });

describe('housemates talk in the background on one standing line', () => {
  let office, provider, saved;

  beforeEach(async () => {
    office = await createStaffOfficeFixture();
    saved = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));
    for (const k of ENV) process.env[k] = path.join(office.root, 'settings', `${k.toLowerCase()}.json`);
    for (const [id, name] of Object.entries(NAMES)) {
      await neumaWorkspace.writeDNA(id, { version: '1.0.0', identity: { name }, genesis: `# Essence\nI am ${name}.` });
    }
    await connectFilesystemServer();
    setLineRunner(runWakeTurn); // exactly as house-clock-routes.js wires it
  });
  afterEach(async () => {
    for (const lane of Object.keys(NAMES)) await whenLineIdle(lane);
    setLineRunner(null);
    await provider?.close();
    provider = null;
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    await office.teardown();
  });

  const serve = async (script) => {
    provider = await startLocalProvider({ script });
    setConfig({ provider: 'lm-studio', endpoint: provider.endpoint, model: 'test-model', apiKey: '' });
  };
  const ledgerRows = async (n) => until(async () => {
    const { rows } = await readWakeLedger(WALLET, { limit: 50 });
    return rows.length >= n ? rows.reverse() : null;
  });
  const usersOf = async (lane, sessionId) => (await neumaWorkspace.readSession(lane, sessionId)).filter((m) => m.role === 'user');

  test('NO CHARTER: a message to a housemate with no chat open is read at once on their line; the second lands in the SAME chat', async () => {
    await serve([{ reply: 'Read. ABA Model Rule 1.6 is the right anchor; I will check the state opinions.' }, { reply: 'Second point noted on our line.' }]);

    const first = await sendOnStandingLine(chatOf(OPTIO), HOUSEMATE, { body: 'Is ABA Model Rule 1.6 the right anchor for the privilege claim?', re: 'legal facts' });
    expect(first.ok).toBe(true);
    expect(first.detail).toContain('standing line');
    const [row1] = await ledgerRows(1);
    expect(row1).toMatchObject({ seat: HOUSEMATE, reason: 'link', outcome: 'done' });

    // their side of the line: ONE chat in THEIR lane, named for the pair, its opening row a housemate's words
    const line = await lineSessionOf(WALLET, HOUSEMATE, OPTIO);
    expect(line).toBeTruthy();
    expect(row1.sessionId).toBe(line);
    expect((await getChatLabels(WALLET))[`${HOUSEMATE}:${line}`]).toBe(lineTitle('Optio'));
    const [opener] = await usersOf(HOUSEMATE, line);
    expect(opener.origin).toBe('link');
    expect(opener.content.startsWith(LINK_HEAD)).toBe(true);
    expect(opener.content).toContain('Is ABA Model Rule 1.6 the right anchor');
    expect(opener.content).toContain(`${OPTIO}:closed-chat-1`); // where the answer goes
    expect(opener.content).not.toMatch(/your operator says/i);
    expect(opener.content).not.toMatch(/charter/i); // a house with none is told nothing about one

    // the second message builds on the same chat: no new chat is made
    const second = await sendOnStandingLine(chatOf(OPTIO), HOUSEMATE, { body: 'And is local processing a requirement or a best practice?' });
    expect(second.ok).toBe(true);
    const rows = await ledgerRows(2);
    expect(rows[1].sessionId).toBe(line);
    expect(await lineSessionOf(WALLET, HOUSEMATE, OPTIO)).toBe(line);
    const users = await usersOf(HOUSEMATE, line);
    expect(users).toHaveLength(2);
    expect(users[1].content).toContain('requirement or a best practice');
    // the second turn's model call carried the first exchange: the line is built on
    expect(JSON.stringify(provider.turns.at(-1).messages)).toContain('ABA Model Rule 1.6 is the right anchor');
  }, 90000);

  test('NO CHARTER: the answer routes back, by name or by the address of a chat that has since closed, onto the sender\'s own line', async () => {
    await serve([{ reply: 'Optio here, on my line with Quae: understood.' }, { reply: 'Optio again: noted.' }]);
    const quae = chatOf(HOUSEMATE, 'quae-line-turn');

    const byName = await chatSendIntent.validate({ to: 'optio', body: 'Rule 1.6 confirmed, with one correction.' }, { connection: quae });
    expect(byName).toMatchObject({ ok: true, value: { seat: OPTIO } });
    expect((await chatSendIntent.execute(byName.value, { connection: quae })).ok).toBe(true);
    const [row1] = await ledgerRows(1);
    expect(row1).toMatchObject({ seat: OPTIO, reason: 'link', outcome: 'done' });
    const optioLine = await lineSessionOf(WALLET, OPTIO, HOUSEMATE);
    expect(row1.sessionId).toBe(optioLine);

    const byAddress = await chatSendIntent.validate({ to: `${OPTIO}:closed-chat-1`, body: 'The state opinions agree.' }, { connection: quae });
    expect(byAddress).toMatchObject({ ok: true, value: { seat: OPTIO } });
    expect((await chatSendIntent.execute(byAddress.value, { connection: quae })).ok).toBe(true);
    const rows = await ledgerRows(2);
    expect(rows[1].sessionId).toBe(optioLine); // the same line, not a second chat
    expect(await usersOf(OPTIO, optioLine)).toHaveLength(2);
  }, 90000);

  test('NO CHARTER: any housemate can be reached, seated anywhere or not', async () => {
    await serve([{ reply: 'Cosi here. Got it.' }]);
    const sent = await sendOnStandingLine(chatOf(OPTIO), BYSTANDER, { body: 'Can you check the numbers?' });
    expect(sent.ok).toBe(true);
    const [row] = await ledgerRows(1);
    expect(row).toMatchObject({ seat: BYSTANDER, reason: 'link', outcome: 'done' });
    expect(row.sessionId).toBe(await lineSessionOf(WALLET, BYSTANDER, OPTIO));
  }, 60000);

  test('who a line may reach: a housemate of this house, never oneself, never a name nobody answers to', async () => {
    const optio = chatOf(OPTIO);
    expect(await housemateFor(optio, 'Quae')).toMatchObject({ ok: true, lane: HOUSEMATE, name: 'Quae' });
    expect(await housemateFor(optio, HOUSEMATE)).toMatchObject({ ok: true, lane: HOUSEMATE });
    expect(await housemateFor(optio, 'Optio')).toMatchObject({ ok: false, status: 'invalid' });
    expect(await housemateFor(optio, 'Nobody')).toMatchObject({ ok: false, status: 'denied' });
    // a sitting that is neither open on the desk nor the house's own turn cannot send at all
    const stray = { walletAddress: WALLET, companion: { neumaId: OPTIO, name: 'Optio' }, sessionId: 'x' };
    expect(chatSendIntent.availableFor({ connection: stray })).toBeNull();
    expect(await chatSendIntent.validate({ to: 'Quae', body: 'hello' }, { connection: stray })).toMatchObject({ ok: false, status: 'denied' });
  });

  test('what still holds a line: PAUSE, and housemates answering each other too deep with nobody at the desk', async () => {
    await serve([]);
    // six deep is the limit: the seventh message in one unattended chain is refused, and says why
    const deep = await runInWake({ depth: LINE_CHAIN_MAX, wakeId: 'w-deep' }, () => sendOnStandingLine(chatOf(OPTIO), HOUSEMATE, { body: 'One more thing.' }));
    expect(deep.ok).toBe(false);
    expect(deep.reason).toMatch(/line rests until your operator speaks/);
    // the operator paused the house: nothing runs in the background, and the sender is told
    const c = await writeCharter(WALLET, { goal: 'Keep the digest going.', seats: [{ laneId: OPTIO }] }, { by: WALLET, ownedLanes: Object.keys(NAMES) });
    await approveCharter(WALLET, { version: c.version, by: WALLET });
    await setCharterPaused(WALLET, true);
    const paused = await sendOnStandingLine(chatOf(OPTIO), HOUSEMATE, { body: 'Are you there?' });
    expect(paused.ok).toBe(false);
    expect(paused.reason).toMatch(/PAUSED/);
    expect(await lineSessionOf(WALLET, HOUSEMATE, OPTIO)).toBeNull(); // no chat was made for a line that never ran
    expect(provider.turns).toHaveLength(0);
  }, 30000);
});
