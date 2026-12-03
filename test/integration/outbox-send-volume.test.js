/**
 * HUNDREDS OF EMAILS LEAVE IN ONE SITTING (backend/services/sales/email-outbox.js sendDraft, the operator's
 * /outbox/send route, company-line/outbox-send.js) — Design note, 2026-11-27: […] Until now nothing sent more than four emails in a row, and none of them through a mail server.
 *
 * Rule 0: a real house on tmp disk; every recipient a real lead on the ledger, screened a fit for an approved
 * audience, with an approved facts sheet; the desk's own batch sender through the real route, one request an email;
 * a REAL SMTP sender over real TLS to a real mail server on loopback; the address checker (Hunter's verifier) a real
 * server on loopback. Under proof: every email arrives exactly once, each lead records it, none is sent twice when
 * the whole batch is pressed again, and an email late in the batch costs no more than one early in it.
 */
import { describe, test, expect, beforeAll, afterAll } from 'vitest';
import fs from 'fs';
import http from 'node:http';
import os from 'os';
import path from 'path';
import process from 'node:process';
import express from 'express';
import request from 'supertest';
import { createSessionToken } from '../../backend/services/auth.js';
import { emailBinding } from '../../backend/services/email/email-binding.js';
import { setEmailCredential } from '../../backend/services/email/email-credentials.js';
import { leadLedgerFor } from '../../backend/services/leads/lead-ledger.js';
import { fileSalesFacts, reviewSalesFacts } from '../../backend/services/sales/sales-store.js';
import { setSpend } from '../../backend/services/sales/lead-spend.js';
import { makeSalesSheet } from '../../backend/services/sales/sales-facts.js';
import { screened } from '../helpers/sales-formula-kit.js';
import { startTlsSmtp } from '../helpers/smtp-tls-kit.js';
import { readOutbox, stageDraft } from '../../backend/services/sales/email-outbox.js';
import { usePositionHouse, ownLane, POSITION_HOUSE } from '../helpers/position-house.js';
import workspace from '../../core/workspace/neuma-workspace.js';
import revenueRouter from '../../backend/routes/revenue-routes.js';
import { runSendBatch } from '../../frontend/app/RelinkShell/company-line/outbox-send.js';

const LANE = 'mercvolume';
const N = Number(process.env.VOLUME_N) || 300;
const ENV = ['WORKSPACES_ROOT', 'NEUMA_EMAIL_CREDENTIALS_PATH', 'NEUMA_EMAIL_BINDING_PATH', 'NEUMA_LEAD_SOURCE_HUNTER', 'HUNTER_API_KEY', 'TOMBA_API_KEY', 'TOMBA_API_SECRET', 'APOLLO_API_KEY'];
const saved = {};
let dir; let position; let smtp; let hunter; let me; let app;

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'outbox-volume-'));
  for (const k of ENV) { saved[k] = process.env[k]; delete process.env[k]; }
  process.env.WORKSPACES_ROOT = dir;
  process.env.NEUMA_EMAIL_CREDENTIALS_PATH = path.join(dir, 'email-credentials.json');
  process.env.NEUMA_EMAIL_BINDING_PATH = path.join(dir, 'email-binding.json');
  position = usePositionHouse(dir);
  await workspace.create(LANE);
  await ownLane(LANE);
  smtp = await startTlsSmtp(dir);
  hunter = http.createServer((req, res) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ data: { status: 'valid', score: 96, mx_records: true, smtp_check: true } })); });
  await new Promise((resolve) => { hunter.listen(0, '127.0.0.1', resolve); });
  process.env.NEUMA_LEAD_SOURCE_HUNTER = `http://127.0.0.1:${hunter.address().port}`;
  process.env.HUNTER_API_KEY = 'the-houses-hunter-key';
  await setEmailCredential(POSITION_HOUSE, { address: 'sales@tidewater.example', username: 'sales@tidewater.example', password: 'test-app-password', sendAs: 'ignis = hello@ignis.example', smtpHost: 'localhost', smtpPort: String(smtp.port), imapHost: 'localhost', imapPort: '1' });
  await emailBinding.bind(POSITION_HOUSE, 'email', { neumaId: LANE });
  const sheet = makeSalesSheet({ by: LANE, now: new Date().toISOString(), facts: [
    { company: 'ignis', claim: 'One-to-one sessions with the founder, 60 minutes', figure: { value: 60, unit: 'minutes' }, source: 'https://ignislabs.ai/sessions' },
    { company: 'ignis', claim: 'A session costs 250 US dollars an hour', figure: { value: 250, unit: 'USD' }, source: 'https://ignislabs.ai/sessions' },
    { company: 'ignis', claim: 'A marine electrician built and launched his own product after the sessions', source: 'https://ignislabs.ai/testimonials' },
  ] });
  await fileSalesFacts(POSITION_HOUSE, sheet);
  expect(await reviewSalesFacts(POSITION_HOUSE, { sheetId: sheet.id, verdict: 'approved' })).toEqual({ ok: true });
  me = { token: createSessionToken(POSITION_HOUSE) };
  // Each address is checked before it is written to, and a check counts against the month's limit for paid lead data
  // (100 credits unless the operator raises it): at half a credit a check, 300 first emails need it raised.
  expect((await setSpend(POSITION_HOUSE, { mode: 'on', cap: N * 2 })).ok).toBe(true);
  app = express();
  app.use(express.json());
  app.use('/api/v1/revenue', revenueRouter);
}, 120000);

afterAll(async () => {
  await smtp?.close();
  await new Promise((resolve) => { if (hunter) hunter.close(resolve); else resolve(); });
  position?.restore();
  for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  fs.rmSync(dir, { recursive: true, force: true });
});

describe(`${N} first emails to ${N} leads, sent in one batch`, () => {
  test('every one arrives once, every lead records it, a second press sends nothing twice, and the last costs no more than the first', async () => {
    const ledger = await leadLedgerFor(POSITION_HOUSE);
    const to = Array.from({ length: N }, (_, i) => `founder${i}@company${i}.example`);
    for (let i = 0; i < N; i += 1) {
      await screened(POSITION_HOUSE, LANE, await ledger.add({ name: `Founder ${i}, Founder at Company ${i}`, contact: to[i], channelId: 'email', kind: 'buyer', status: 'cold', addedBy: LANE }));
      const staged = await stageDraft(POSITION_HOUSE, { to: [to[i]], subject: 'Your build', text: `Hi Founder ${i},\n\nCompany ${i} builds a field app for working crews. A 60 minute session is 250 dollars, one to one.\n\nMay I send two short written ideas?\n\nThe Mercator`, promise: 'two short written ideas on their field app', by: LANE });
      expect(staged.ok, staged.reason).toBe(true);
    }
    const drafts = (await readOutbox(POSITION_HOUSE)).drafts.filter((d) => d.state === 'waiting');
    expect(drafts).toHaveLength(N);
    const took = [];
    const send = async (ids) => { const t0 = Date.now(); const body = (await request(app).post('/api/v1/revenue/lead-engine/outbox/send').set('Authorization', `Bearer ${me.token}`).send({ ids })).body; took.push(Date.now() - t0); return body; };
    const began = Date.now();
    const end = await runSendBatch({ ids: drafts, send, onStep: () => {}, stopped: () => false });
    const seconds = (Date.now() - began) / 1000;
    const refused = Object.values(end.results).filter((r) => r.state !== 'sent');
    expect(refused.slice(0, 3), JSON.stringify(refused.slice(0, 3))).toEqual([]);
    // Every email arrived at the mail server, once, each to its own lead.
    expect(smtp.received).toHaveLength(N);
    expect(new Set(smtp.received.map((m) => m.to.join(','))).size).toBe(N);
    // Every lead records it: contacted, the house wrote last.
    const after = await ledger.load();
    expect(after.filter((l) => l.status === 'contacted')).toHaveLength(N);
    expect((await readOutbox(POSITION_HOUSE)).drafts.filter((d) => d.state === 'sent')).toHaveLength(N);
    // Pressed again, with the same list: nothing waits, and nothing leaves twice.
    const again = await runSendBatch({ ids: drafts, send, onStep: () => {}, stopped: () => false });
    expect(Object.values(again.results).every((r) => r.state !== 'sent')).toBe(true);
    expect(smtp.received).toHaveLength(N);
    // AT VOLUME THE COST OF ONE EMAIL DOES NOT GROW: the last fifty take no more than three times the first fifty.
    const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
    const first = mean(took.slice(0, 50)), last = mean(took.slice(N - 50, N));
    // The measure, kept where a person can read it when asked for (VOLUME_OUT=/path).
    if (process.env.VOLUME_OUT) fs.writeFileSync(process.env.VOLUME_OUT, `${N} emails in ${seconds.toFixed(1)} s — ${(seconds / N * 1000).toFixed(0)} ms an email; first fifty ${first.toFixed(0)} ms each, last fifty ${last.toFixed(0)} ms each\n`);
    expect(last).toBeLessThan(first * 3 + 50);
  }, 900000);
});
