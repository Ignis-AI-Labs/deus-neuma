/**
 * AN EMAIL ALWAYS NAMES WHO IT GOES TO (backend/services/intents/sales-outbox-acts.js, sales/email-outbox.js) — Founder,
 * 2026-11-26: fifteen staged emails stood on his desk with no name, no address and no campaign. The seat had put a
 * lead's id where the address goes; a lead with no address on record […] it (both read as empty), and the email
 * was kept with NO recipient. Every attempt to put one right then ran the whole chain of first-email gates.
 * Rule 0: a real house on tmp disk, the real seat filing its own acts through the real sweep, the real stores.
 * No email leaves here, so no mailbox stands by.
 */
import { describe, test, expect, beforeAll, afterAll } from 'vitest';
import fs from 'fs';
import fsp from 'fs/promises';
import os from 'os';
import path from 'path';
import process from 'node:process';
import http from 'node:http';
import { URL } from 'node:url';
import { sweepIntents } from '../../backend/services/intents/intent-sweep.js';
import { leadLedgerFor } from '../../backend/services/leads/lead-ledger.js';
import { croDesignation } from '../../backend/services/revenue/cro-designation.js';
import { officeFile } from '../../backend/services/house-office.js';
import { readOutbox, sendDraft, stageDraft, NO_ADDRESS_NOTE } from '../../backend/services/sales/email-outbox.js';
import { leadIn } from '../helpers/sales-formula-kit.js';
import { rigFor } from '../helpers/sales-mail-kit.js';
import { usePositionHouse, ownLane, POSITION_HOUSE } from '../helpers/position-house.js';
import workspace from '../../core/workspace/neuma-workspace.js';

const LANE = 'mercwho';
const WORDS = 'TAYDEX is live on Base with USDC markets. May I send two short written ideas?\n\nThe Mercator';

describe('an email always names who it goes to', () => {
  let dir; let position; let filed = 0; let tay; let handle; let dead; let checker;
  const ENV = ['WORKSPACES_ROOT', 'NEUMA_LEAD_SOURCE_HUNTER', 'HUNTER_API_KEY', 'TOMBA_API_KEY', 'TOMBA_API_SECRET'];
  const saved = {};
  const file = async (payload) => {
    filed += 1;
    const intents = path.join(workspace.pathFor(LANE), 'intents');
    await fsp.mkdir(intents, { recursive: true });
    await fsp.writeFile(path.join(intents, `act-${filed}.json`), JSON.stringify({ type: 'sales/draft-email', ...payload }));
    const [receipt] = await sweepIntents(rigFor(LANE, POSITION_HOUSE).connection, { mode: 'ask', lanePolicy: null, emit: () => {} });
    return receipt;
  };

  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sales-who-'));
    for (const k of ENV) { saved[k] = process.env[k]; delete process.env[k]; }
    process.env.WORKSPACES_ROOT = dir;
    // The house's address checker, stood in on loopback: it confirms every address but the one at deadbox.example.
    checker = http.createServer((req, res) => { const gone = /deadbox/.test(new URL(req.url, 'http://x').searchParams.get('email') ?? ''); res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ data: gone ? { status: 'invalid', score: 2, mx_records: false, smtp_check: false } : { status: 'valid', score: 96, mx_records: true, smtp_check: true } })); });
    await new Promise((resolve) => { checker.listen(0, '127.0.0.1', resolve); });
    process.env.NEUMA_LEAD_SOURCE_HUNTER = `http://127.0.0.1:${checker.address().port}`;
    process.env.HUNTER_API_KEY = 'the-houses-hunter-key';
    position = usePositionHouse(dir);
    await workspace.create(LANE);
    await ownLane(LANE);
    await croDesignation.designate(POSITION_HOUSE, LANE);
    const ledger = await leadLedgerFor(POSITION_HOUSE);
    handle = await ledger.add({ ...leadIn({ id: 's-who' }, LANE, 'Simple, Founder at Stonk', '@stonkfounder'), channelId: 'x' });
    tay = await ledger.add(leadIn({ id: 's-who' }, LANE, 'The team at Taydex', 'team@taydex.example'));
    dead = await ledger.add(leadIn({ id: 's-who' }, LANE, 'Vee at Vvveity', 'vee@deadbox.example'));
  }, 60000);
  afterAll(async () => {
    await position?.restore?.();
    await new Promise((resolve) => { checker.close(resolve); });
    for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
    fs.rmSync(dir, { recursive: true, force: true });
  });

  test('what is neither an address nor a lead is refused by name; a lead with no address says so; nothing is kept', async () => {
    expect((await file({ to: 'the taydex people', subject: 'A pool', text: WORDS, promise: 'two ideas' })).error).toMatch(/^to: "the taydex people" is neither an email address nor a lead's id/);
    expect((await file({ to: handle.id, subject: 'A pool', text: WORDS, promise: 'two ideas' })).error).toMatch(/has no email address on record \(it stands as "@stonkfounder"\)/);
    // A lead's id IS the lead: the act goes on to that lead's own gates, and names it.
    expect((await file({ to: tay.id.slice(0, 8), subject: 'A pool', text: WORDS, promise: 'two ideas' })).error).toMatch(/^this lead serves no campaign/); // judged as the lead it names, never kept blank
    expect((await readOutbox(POSITION_HOUSE)).drafts).toEqual([]);
    // The store itself keeps no email with nobody to go to, whoever asks.
    expect(await stageDraft(POSITION_HOUSE, { to: [tay.id], subject: 'A pool', text: WORDS, by: LANE })).toEqual({ ok: false, reason: 'an email needs the address it goes to: none of what was given is an email address' });
  }, 60000);

  test('one that already stands with nobody named cannot be sent, and is put right in ONE call with its words kept', async () => {
    // Written as the old act wrote it.
    await fsp.mkdir(path.dirname(officeFile(POSITION_HOUSE, 'revenue', 'email-outbox.jsonl')), { recursive: true });
    await fsp.appendFile(officeFile(POSITION_HOUSE, 'revenue', 'email-outbox.jsonl'), `${JSON.stringify({ type: 'staged', id: 'm-b1a4c0de', draft: { to: [], subject: 'Umbrae: A Pool for Taydex Traders', text: WORDS, by: LANE, at: new Date().toISOString() }, at: new Date().toISOString() })}\n`);
    // It never stands on the operator's list: it is RETURNED to the seat with the one call that fixes it, and cannot be sent.
    expect((await readOutbox(POSITION_HOUSE)).drafts.find((d) => d.id === 'm-b1a4c0de')).toMatchObject({ state: 'returned', note: NO_ADDRESS_NOTE });
    expect((await readOutbox(POSITION_HOUSE)).drafts.filter((d) => d.state === 'waiting')).toEqual([]);
    expect(await sendDraft(POSITION_HOUSE, 'm-b1a4c0de')).toMatchObject({ ok: false, reason: 'no such email waits in the outbox' });
    // An address no database confirms is not put in front of the operator: the email stays with the seat.
    expect((await file({ id: 'm-b1a4c0de', to: dead.id })).error).toMatch(/vee@deadbox\.example/);
    expect((await readOutbox(POSITION_HOUSE)).drafts.find((d) => d.id === 'm-b1a4c0de').state).toBe('returned');
    // Its id and its lead: no first-email gate is run again.
    const fixed = await file({ id: 'm-b1a4c0de', to: tay.id.slice(0, 8) });
    expect(fixed.status, fixed.error).toBe('ok');
    expect(fixed.content).toMatch(/^Email \[m-b1a4c0de\] "Umbrae: A Pool for Taydex Traders" now goes to team@taydex\.example \(it named nobody\): its words are unchanged/);
    expect((await readOutbox(POSITION_HOUSE)).drafts.find((d) => d.id === 'm-b1a4c0de')).toMatchObject({ to: ['team@taydex.example'], text: WORDS, state: 'waiting' });
    // Someone who is not a lead is still refused, and the email stays where it was.
    expect((await file({ id: 'm-b1a4c0de', to: 'stranger@nowhere.example' })).error).toMatch(/is not on the lead list/);
    expect((await file({ id: 'm-0000dead', to: tay.id })).error).toMatch(/^no email \[m-0000dead\] waits in your outbox/);
    expect((await readOutbox(POSITION_HOUSE)).drafts.find((d) => d.id === 'm-b1a4c0de').to).toEqual(['team@taydex.example']);
  }, 60000);
});
