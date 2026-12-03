/**
 * THE REO LOOP IN A BEING'S HANDS (backend/services/reo/reo-being-tools.js) — REO as a native skill within Neuma
 * (2026-11-25). A real house on tmp disk, the real tools through the real act gate and the real tool catalog, the real
 * engine, store and native probe (it reads this house's own, empty, sales records). RULE 0: nothing mocked.
 */
import fs from 'fs/promises';
import path from 'path';
import process from 'node:process';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { createTempDir } from '../helpers/temp-fs.js';
import { useTempRealm } from '../helpers/temp-realm.js';
import { getWorkspacesRoot, setWorkspacesRoot } from '../../core/workspace/neuma-workspace.js';
import { walletDir } from '../../backend/services/user-realm.js';
import { handleReoTool, isReoTool, REO_TOOLS } from '../../backend/services/reo/reo-being-tools.js';
import { platformToolsFor } from '../../backend/services/portal-tool-catalog.js';

const WALLET = '0x00000000000000000000000000000000000000e0';
const BEING = 'reo-being';
const PRIOR_ROOT = getWorkspacesRoot();
const PRIOR_KEY = process.env.DNA_ENCRYPTION_KEY;
const seat = { walletAddress: WALLET, toolMode: 'auto', activeTurn: new globalThis.AbortController(), companion: { name: 'Firepos', neumaId: BEING, participantKind: 'neuma' } };
const call = (toolName, args = {}) => handleReoTool(null, seat, null, 'auto', { server: 'reo', toolName }, args);

// A function a being measures itself: first emails that earn a reply.
const REPLIES = {
  id: 'outreach-replies', recorded: true,
  function: 'the first emails the sales seat sends', purpose: 'Every first email the house sends earns a reply from the person it was written to.',
  flow: ['a validated lead', 'its research', 'its first email', 'their reply'], delivers: { unit: 'first emails answered', score: 'the share of first emails sent in the window that were answered' },
  stability: 'the same window counted twice gives the same count', guards: ['never a second first email to anyone', 'never a place on the never-list'],
  sample: 'every first email sent in one week', classes: { 'no-reply': 'ours', bounced: 'world', 'out-of-office': 'world' },
  ceiling: { from: 'losses', derivation: '1 − (bounced + out of office) / of: an address that bounces or a person away is the world\'s' }, cost: 'free',
};

beforeAll(async () => {
  process.env.DNA_ENCRYPTION_KEY = 'reo-being-tools-test-key';
  useTempRealm();
  setWorkspacesRoot(path.join(await createTempDir('reo-being-tools'), 'workspaces'));
});
afterAll(() => {
  setWorkspacesRoot(PRIOR_ROOT);
  if (PRIOR_KEY === undefined) delete process.env.DNA_ENCRYPTION_KEY; else process.env.DNA_ENCRYPTION_KEY = PRIOR_KEY;
});

describe('the REO tools reach a being of a house, and only a house', () => {
  test('a being\'s surface carries every REO tool; the harness, which has no house, carries none', async () => {
    const surface = (await platformToolsFor(seat, { seat: 'neuma' })).tools.map((t) => `${t.server}/${t.name}`);
    for (const t of REO_TOOLS) expect(surface).toContain(`reo/${t.name}`);
    const harness = (await platformToolsFor({ ...seat, companion: { ...seat.companion, neumaId: 'harness-x', participantKind: 'harness' } }, { seat: 'harness' })).tools;
    expect(harness.some((t) => t.server === 'reo')).toBe(false);
    expect(isReoTool({ tool: 'reo/reo_board' })).toBe(true);
  });
});

describe('a being runs the REO loop on the house', () => {
  test('the board starts with Neuma\'s own card; a native turn on a house with no leads yet is EMPTY, never a result', async () => {
    expect((await call('reo_board')).content).toMatch(/^sales-review — UNMEASURED → MEASURE \(native: sales-review, free\)$/m);
    const turned = await call('reo_turn', { id: 'sales-review' });
    expect(turned.status).toBe('ok');
    expect(turned.content).toMatch(/STATE {6}EMPTY → MEASURE: the sample held nothing/);
  });

  test('a card is identified whole, never with a command, never over Neuma\'s own', async () => {
    expect((await call('reo_card', { card: { ...REPLIES, run: ['rm', '-rf', '/'] } })).error).toMatch(/never puts a command on a card/);
    expect((await call('reo_card', { card: { ...REPLIES, id: 'sales-review' } })).error).toMatch(/one of Neuma's own cards/);
    expect((await call('reo_card', { card: { ...REPLIES, purpose: '' } })).error).toMatch(/the card is not whole: purpose is missing/);
    expect((await call('reo_card', { card: { id: 'speed', candidate: true, function: 'the house model', purpose: 'Answer as fast as the card allows.', cost: 'gpu' } })).status).toBe('ok');
    expect((await call('reo_card', { card: REPLIES })).content).toMatch(/filed\. Measure it and file each turn with reo_record/);
    expect((await call('reo_board')).content).toMatch(/outreach-replies — UNMEASURED → MEASURE \(recorded, free\)[\s\S]*speed — CANDIDATE \(gpu\)/);
  });

  test('a turn the being measured is recorded with how, and the compass names the move', async () => {
    expect((await call('reo_turn', { id: 'outreach-replies' })).error).toMatch(/measured by hand: measure it with your own tools and file the turn with reo_record/);
    expect((await call('reo_record', { id: 'sales-review', score: 1, of: 1, causes: {}, how: 'I made this number up entirely.' })).error).toMatch(/measured by its own probe/);
    expect((await call('reo_record', { id: 'outreach-replies', score: 2, of: 50, causes: {}, how: 'counted the sent folder' })).error).toMatch(/^score/);
    expect((await call('reo_record', { id: 'outreach-replies', score: 0.1, of: 50, causes: { 'no-reply': 40, bounced: 5 }, how: 'short' })).error).toMatch(/^how/);
    const how = 'counted every first email sent 2026-11-17..23 in the outbox records, and each lead\'s replies on the ledger';
    // An unknown cause comes first: it is classed before anything is judged.
    const unknown = await call('reo_record', { id: 'outreach-replies', score: 0.1, of: 50, causes: { 'no-reply': 40, bounced: 3, 'went-to-spam': 2 }, how, version: 'the plan of 2026-11-17' });
    expect(unknown.content).toMatch(/STATE {6}UNKNOWN CAUSES → CLASSIFY: "went-to-spam" \(2\) has no class/);
    // The same week counted again: the noise is measured, and the move is to refine the largest loss that is ours.
    const again = await call('reo_record', { id: 'outreach-replies', score: 0.1, of: 50, causes: { 'no-reply': 40, bounced: 5 }, how, version: 'the plan of 2026-11-17' });
    expect(again.content).toMatch(/DELIVERY {3}10% of 50 first emails answered \(no move\) · ceiling 90% · gap 80 points/);
    expect(again.content).toMatch(/STABILITY {2}noise 0 points/);
    expect(again.content).toMatch(/STATE {6}OPEN → REFINE: the largest loss that is ours: "no-reply" \(40\)/);
    expect((await call('reo_next', { id: 'outreach-replies' })).content).toMatch(/"purpose": "Every first email the house sends earns a reply[\s\S]*OPEN → REFINE/);
  });

  test('every turn and card is kept for good in the house\'s own folder, in the being\'s name', async () => {
    const dir = path.join(walletDir(WALLET), 'reo');
    const turns = (await fs.readFile(path.join(dir, 'turns.jsonl'), 'utf8')).trim().split('\n').map((l) => JSON.parse(l));
    expect(turns.map((t) => [t.id, t.by])).toEqual([['sales-review', BEING], ['outreach-replies', BEING], ['outreach-replies', BEING]]);
    expect(turns[1]).toMatchObject({ rev: 'the plan of 2026-11-17', how: expect.stringMatching(/^counted every first email/) });
    const cards = (await fs.readFile(path.join(dir, 'cards.jsonl'), 'utf8')).trim().split('\n').map((l) => JSON.parse(l));
    expect(cards.map((c) => [c.card.id, c.by])).toEqual([['speed', BEING], ['outreach-replies', BEING]]);
  });
});
