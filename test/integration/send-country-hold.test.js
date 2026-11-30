/**
 * COUNTRY TO CHECK — an email to a company whose pages state no country is written, and held at SEND until its country
 * stands (backend/services/sales/country-hold.js, email-outbox.js sendDraft, routes/lead-country-routes.js). Founder,
 * 2026-11-25: […]
 * Real stores, the real outbox, the operator's real route behind real wallet auth, and a real SMTP server over TLS on
 * loopback that counts what arrives (RULE 0); no provider key attached, so nothing is asked of the outside.
 */
import { describe, test, expect, beforeAll, afterAll } from 'vitest';
import process from 'node:process';
import path from 'path';
import express from 'express';
import request from 'supertest';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import { createTempDir } from '../helpers/temp-fs.js';
import { useTempRealm } from '../helpers/temp-realm.js';
import { fullAuth } from '../helpers/audit-auth.js';
import { startTlsSmtp } from '../helpers/smtp-tls-kit.js';
import { setWorkspacesRoot, getWorkspacesRoot } from '../../core/workspace/neuma-workspace.js';
import revenueRouter from '../../backend/routes/revenue-routes.js';
import { setEmailCredential } from '../../backend/services/email/email-credentials.js';
import { leadLedgerFor } from '../../backend/services/leads/lead-ledger.js';
import { fileSegment, setSegmentState, addProspects, settleProspect, noteAddressCheck, readProspects, readSegments, readCampaigns } from '../../backend/services/sales/sales-store.js';
import { makeSegment } from '../../backend/services/sales/segment-shape.js';
import { makeProspect } from '../../backend/services/sales/prospect-shape.js';
import { leadOrigins } from '../../backend/services/sales/campaign-shape.js';
import { stageDraft, sendDraft, readOutbox } from '../../backend/services/sales/email-outbox.js';
import { Outbox } from '../../frontend/app/RelinkShell/company-line/Outbox.jsx';

const KEYS = ['DNA_ENCRYPTION_KEY', 'HUNTER_API_KEY', 'TOMBA_API_KEY', 'TOMBA_API_SECRET', 'APOLLO_API_KEY'];
const SAVED = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
const PRIOR_ROOT = getWorkspacesRoot();

describe('an email to a company that states no country is written, and waits at SEND until its country stands', () => {
  let me; let smtp; let app; let segment;
  const as = (req) => req.set('Authorization', `Bearer ${me.token}`);
  // One lead of the audience: its company scored a fit with no country on its pages, the lead made from it, its address confirmed live.
  const leadOf = async (name, email) => {
    const domain = email.split('@')[1];
    const ledger = await leadLedgerFor(me.address);
    const lead = await ledger.add({ name, contact: email, channelId: 'email', kind: 'buyer', status: 'cold', addedBy: 'merc' });
    const { added: [company] } = await addProspects(me.address, [makeProspect({ domain, name: domain.split('.')[0], segment, source: `https://${domain}/`, by: 'merc', now: new Date().toISOString(),
      scores: [{ criterion: segment.positiveCriteria[0], score: 5, reasoning: 'its page says it builds software' }, { criterion: segment.positiveCriteria[1], score: 4, reasoning: 'its founder sells' }] })]);
    await settleProspect(me.address, company.id, { type: 'promoted', leadId: lead.id, by: 'merc' });
    await noteAddressCheck(me.address, { email, check: { status: 'valid', score: 99, checker: 'Apollo' }, spent: 1, by: 'merc' });
    return lead;
  };

  beforeAll(async () => {
    for (const k of KEYS) delete process.env[k];
    process.env.DNA_ENCRYPTION_KEY = 'send-country-hold-test-key';
    useTempRealm();
    const tmp = await createTempDir('send-country-hold');
    setWorkspacesRoot(path.join(tmp, 'workspaces'));
    me = await fullAuth();
    smtp = await startTlsSmtp(tmp);
    await setEmailCredential(me.address, { address: 'orrin@house.example', username: 'orrin@house.example', password: 'test-app-password', smtpHost: 'localhost', smtpPort: String(smtp.port), imapHost: 'localhost', imapPort: '1' });
    app = express();
    app.use(express.json());
    app.use('/api/v1/revenue', revenueRouter);
    // The hold leans on no audience's own country list: a place on it is refused all the same when it is on the never-list.
    segment = makeSegment({ name: 'Builders', offer: 'One-to-one sessions to build with AI tools', company: 'ignis', customerProblem: 'They cannot build what they know',
      targetRole: 'Founder', targetGeography: 'US, Germany, Iran', countries: ['US', 'DE', 'IR'], positiveCriteria: ['Building a software product', 'Founder is not a developer'], why: 'Raw AI tools leave them stuck', by: 'merc', now: new Date().toISOString() });
    await fileSegment(me.address, segment);
    await setSegmentState(me.address, segment.id, 'approved', 'operator');
  }, 60000);
  afterAll(async () => {
    await smtp?.close();
    setWorkspacesRoot(PRIOR_ROOT);
    for (const [k, v] of Object.entries(SAVED)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  });

  test('held and marked COUNTRY TO CHECK; the operator puts its country on record after a deeper look, and it goes', async () => {
    const lead = await leadOf('Ada Quay, Founder at Quay', 'ada@quay.example');
    const origins = leadOrigins({ campaigns: await readCampaigns(me.address), segments: await readSegments(me.address), prospects: await readProspects(me.address), leads: [lead] });
    expect(origins.get(lead.id)).toMatchObject({ country: null, countryOpen: true });
    // Written and staged: an unknown country stops nothing on the way to the outbox.
    const staged = await stageDraft(me.address, { to: ['ada@quay.example'], subject: 'Your build', text: 'Hello Ada, the words of the first email.', by: 'merc' });
    expect(staged.id).toBeTruthy();
    // The outbox marks it.
    const draft = (await readOutbox(me.address)).drafts.find((d) => d.id === staged.id);
    const markup = renderToStaticMarkup(createElement(Outbox, { outbox: { review: true, drafts: [draft] }, leads: [{ ...lead, origin: origins.get(lead.id) }], busy: false, onSend: () => {}, onReturn: () => {}, onEdit: () => {} }));
    expect(markup).toMatch(/data-country-check=""[^>]*>TO CHECK</);
    // SEND holds it: nothing leaves.
    const before = smtp.received.length;
    expect(await sendDraft(me.address, staged.id)).toMatchObject({ ok: false, reason: expect.stringMatching(/^COUNTRY TO CHECK — Ada Quay, Founder at Quay: its company's pages state no country\. Look deeper, then put its country on record/) });
    expect(smtp.received.length).toBe(before);
    // The operator's deeper look, put on record: two letters, only an empty country, never twice.
    const put = (country) => request(app).post(`/api/v1/revenue/lead-engine/leads/${lead.id}/country`).use(as).send({ country });
    expect((await put('USA')).status).toBe(400);
    expect((await put('us')).body).toEqual({ ok: true, country: 'US', name: 'United States', never: null });
    expect((await put('DE')).status).toBe(409);
    expect((await readProspects(me.address)).find((p) => p.leadId === lead.id).country).toBe('US');
    expect(await sendDraft(me.address, staged.id)).toMatchObject({ ok: true, to: ['ada@quay.example'] });
    expect(smtp.received.length).toBe(before + 1);
  }, 60000);

  test('a country on record in a place on the never-list is refused at SEND, whatever was checked when it was written', async () => {
    // A fresh house's never-list is the baseline (legal/never-list.js): the places under comprehensive sanctions, Iran among them.
    const lead = await leadOf('Noa Ziv, Founder at Ziv', 'noa@ziv.example');
    const staged = await stageDraft(me.address, { to: ['noa@ziv.example'], subject: 'Your build', text: 'Hello Noa, the words of the first email.', by: 'merc' });
    const said = await request(app).post(`/api/v1/revenue/lead-engine/leads/${lead.id}/country`).use(as).send({ country: 'IR' });
    expect(said.body).toMatchObject({ ok: true, country: 'IR', never: 'it is on record in Iran' });
    const before = smtp.received.length;
    expect(await sendDraft(me.address, staged.id)).toMatchObject({ ok: false, reason: 'never written to — Noa Ziv, Founder at Ziv: it is on record in Iran' });
    expect(smtp.received.length).toBe(before);
  }, 60000);

  test('someone no audience found (they wrote in) has no company on record here, and is not held', async () => {
    const ledger = await leadLedgerFor(me.address);
    await ledger.add({ name: 'Cal Walk', contact: 'cal@walkin.example', channelId: 'email', kind: 'buyer', status: 'cold', addedBy: 'operator' });
    await noteAddressCheck(me.address, { email: 'cal@walkin.example', check: { status: 'valid', score: 99, checker: 'Apollo' }, spent: 1, by: 'merc' });
    const staged = await stageDraft(me.address, { to: ['cal@walkin.example'], subject: 'Thanks for writing', text: 'Hello Cal, thank you for writing to us.', by: 'merc' });
    expect(await sendDraft(me.address, staged.id)).toMatchObject({ ok: true });
  }, 60000);
});
