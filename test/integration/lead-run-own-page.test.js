/**
 * A FIT THAT PUBLISHES ITS OWN ADDRESS IS WRITTEN TO, WITH NO PAID DATABASE (backend/services/sales/lead-run-people.js,
 * address-check.js confirmOnOwnPage). Measured on the live house, 2026-11-27: 117 fits stood with […] while 26 of them published an address on their own site. A fit that waited from an earlier run was handed no
 * site, so its pages were never read for an address again; and the only confirmation was a paid database, two of
 * three out of credits. Founder: […]
 *
 * Rule 0: a real house on tmp disk, the real seat, stores and acts. NO lead-data key is attached: nothing here can be
 * paid for. The company pages are handed to the run as the house's reader returns them; […]
 * is asked over real DNS of a name server on loopback. No model is asked: one stands by and must count nothing.
 */
import { describe, test, expect, beforeAll, afterAll } from 'vitest';
import fs from 'fs/promises';
import path from 'path';
import http from 'node:http';
import process from 'node:process';
import express from 'express';
import request from 'supertest';
import { createTempDir } from '../helpers/temp-fs.js';
import { useTempRealm } from '../helpers/temp-realm.js';
import { fullAuth } from '../helpers/audit-auth.js';
import { startMxServer } from '../helpers/mx-server.js';
import workspace, { setWorkspacesRoot, getWorkspacesRoot } from '../../core/workspace/neuma-workspace.js';
import revenueRouter from '../../backend/routes/revenue-routes.js';
import { fileSegment, setSegmentState, addProspects, listScreened, settleProspect, noteAddressSettled, readProspects, readAddressChecks, readContactLookups } from '../../backend/services/sales/sales-store.js';
import { makeSegment } from '../../backend/services/sales/segment-shape.js';
import { makeProspect } from '../../backend/services/sales/prospect-shape.js';
import { startLeadRun } from '../../backend/services/sales/lead-run.js';
import { atOwnDomain, readsMail } from '../../backend/services/sales/lead-run-people.js';
import { addressesOn } from '../../backend/services/sales/company-reader.js';
import { pagesToAsk } from '../../backend/services/sales/own-page-address.js';
import { checkBeforeSending, OWN_PAGE } from '../../backend/services/sales/address-check.js';
import { leadLedgerFor } from '../../backend/services/leads/lead-ledger.js';
import { readResearch } from '../../backend/services/sales/research-store.js';
import { salesIntents } from '../../backend/services/intents/sales-acts.js';
import { getConfig, setConfig } from '../../backend/services/llm-provider.js';
import { setRoute } from '../../backend/services/neuma-routes-store.js';

const KEYS = ['DNA_ENCRYPTION_KEY', 'NEUMA_TEST_DNS', 'HUNTER_API_KEY', 'TOMBA_API_KEY', 'TOMBA_API_SECRET', 'APOLLO_API_KEY'];
const prior = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
const PRIOR_ROOT = getWorkspacesRoot();
const about = (name, more) => `<html><head><title>${name}</title></head><body><p>${`${name} builds software for working crews. `.repeat(12)}</p>${more}</body></html>`;
const PAGES = {
  'https://quiet.example/': about('Quiet', '<p>Write to us: <a href="mailto:%20hello@quiet.example">hello@quiet.example</a>. Jobs: careers@quiet.example</p>'),
  'https://nomail.example/': about('No Mail', '<p>Write to us: info@nomail.example</p>'),
  'https://webmail.example/': about('Web Mail', '<p>Write to us: webmailfounder@zoho.com</p>'),
  'https://silent.example/': about('Silent', '<p>We publish no address at all.</p>'),
};
const fetchPage = async (url) => (PAGES[url] ? { ok: true, url, html: PAGES[url] } : { ok: false, why: 'the address does not exist' });

describe('a fit that publishes its own address becomes a lead with nothing paid', () => {
  let me, llm, mx, priorConfig, segment;
  let asked = 0;
  const as = (req) => req.set('Authorization', `Bearer ${me.token}`);
  const fit = (domain, name) => makeProspect({ domain, name, segment, country: 'US', source: `https://${domain}/`, by: 'merc', now: new Date().toISOString(),
    scores: [{ criterion: segment.positiveCriteria[0], score: 5, reasoning: 'its page says it builds software' }] });

  beforeAll(async () => {
    for (const k of KEYS) delete process.env[k];
    process.env.DNA_ENCRYPTION_KEY = 'lead-run-own-page-test-key';
    useTempRealm();
    const tmp = await createTempDir('lead-run-own-page');
    setWorkspacesRoot(path.join(tmp, 'workspaces'));
    me = await fullAuth();
    await workspace.create('merc');
    await fs.writeFile(path.join(tmp, 'workspaces', 'merc', 'owner.json'), JSON.stringify({ wallet: me.address, claimedAt: 1 }));
    await fs.mkdir(path.join(tmp, 'workspaces', 'merc', 'identity'), { recursive: true });
    await fs.writeFile(path.join(tmp, 'workspaces', 'merc', 'identity', 'onchain-seal.json'), JSON.stringify({ soulAddress: `0x${'e'.repeat(40)}` }));
    const app = express();
    app.use(express.json());
    app.use('/api/v1/revenue', revenueRouter);
    expect((await request(app).put('/api/v1/revenue/seat').use(as).send({ laneId: 'merc' })).status).toBe(200);
    llm = http.createServer((req, res) => { asked += 1; res.writeHead(500); res.end('no model is asked in this test'); });
    await new Promise((resolve) => llm.listen(0, '127.0.0.1', resolve));
    priorConfig = getConfig();
    setConfig({ provider: 'lm-studio', endpoint: `http://127.0.0.1:${llm.address().port}`, apiKey: '', model: 'screen-model' });
    await setRoute('merc', { provider: 'lm-studio', model: 'screen-model' });
    mx = await startMxServer(['quiet.example', 'zoho.com']);
    process.env.NEUMA_TEST_DNS = mx.address;
    segment = makeSegment({ name: 'Builders', offer: 'One-to-one sessions to build with AI tools', company: 'ignis', customerProblem: 'They cannot build what they know',
      targetRole: 'Founder', targetGeography: 'United States', countries: ['US'], positiveCriteria: ['Building a software product'], why: 'Raw AI tools leave them stuck', by: 'merc', now: new Date().toISOString() });
    await fileSegment(me.address, segment);
    await setSegmentState(me.address, segment.id, 'approved', 'operator');
  });

  afterAll(async () => {
    await new Promise((resolve) => llm.close(resolve));
    await mx.close();
    setConfig(priorConfig);
    setWorkspacesRoot(PRIOR_ROOT);
    for (const k of KEYS) { if (prior[k] === undefined) delete process.env[k]; else process.env[k] = prior[k]; }
  });

  test('pure: an address written "mailto:%20info@" is info@, and an address is the company\'s own only at its own domain', () => {
    expect(addressesOn('<a href="mailto:%20info@alpha.example">write</a>', 'alpha.example')).toEqual(['info@alpha.example']);
    expect(atOwnDomain('hello@quiet.example', { domain: 'quiet.example', name: 'Quiet' })).toBe(true);
    expect(atOwnDomain('hello@mail.quiet.example', { domain: 'quiet.example', name: 'Quiet' })).toBe(true);
    expect(atOwnDomain('admin@beta.capital.example', { domain: 'beta.vc.example', name: 'Beta' }, { movedTo: 'beta.capital.example' })).toBe(true);
    expect(atOwnDomain('webmailfounder@zoho.com', { domain: 'webmail.example', name: 'Web Mail' })).toBe(false);
    expect(atOwnDomain('neil@other.example', { domain: 'abcde.example', name: 'ABCDE' })).toBe(false);
    // A mailbox no person reads a first email at is never the one written to.
    expect(['tax@vendor.example', 'noreply@quiet.example', 'careers@quiet.example', 'privacy@quiet.example'].map(readsMail)).toEqual([false, false, false, false]);
    expect(['hello@quiet.example', 'info@quiet.example', 'partnerships@partner.example', 'admin@maker.example', 'ada@quiet.example'].map(readsMail)).toEqual([true, true, true, true, true]);
  });

  test('fits that waited from an earlier run: the one that publishes an address at its own domain is filed, free; the others say exactly why not', async () => {
    const { added } = await addProspects(me.address, [fit('quiet.example', 'Quiet'), fit('nomail.example', 'No Mail'), fit('webmail.example', 'Web Mail'), fit('silent.example', 'Silent')]);
    await listScreened(me.address, segment.id, added.map((p) => p.id), 'merc');
    const started = await startLeadRun(me.address, { segmentId: segment.id, want: 5, from: 'validate' }, { intents: salesIntents, fetchPage, width: 1 });
    expect(started.ok, started.reason).toBe(true);
    const ended = await started.done;
    const lines = ended.last.join('\n');

    // Quiet: its site is read by this run, its own address is confirmed by its own page and its mail domain, and it is a lead.
    expect(lines, lines).toMatch(/LEAD Quiet — Quiet team <hello@quiet\.example> · the address on its own page/);
    expect(ended.counts).toMatchObject({ leads: 1, ownPage: 1, people: 3, noAddress: 3 });
    const quiet = (await readProspects(me.address)).find((p) => p.domain === 'quiet.example');
    expect(quiet.stage).toBe('promoted');
    const lead = (await (await leadLedgerFor(me.address)).load()).find((l) => l.id === quiet.leadId);
    expect(lead).toMatchObject({ contact: 'hello@quiet.example', status: 'cold' });

    // On record as what it is: confirmed by their own page, live, nothing spent.
    const check = (await readAddressChecks(me.address)).find((c) => c.email === 'hello@quiet.example');
    expect(check).toMatchObject({ status: 'valid', checker: OWN_PAGE, confirmedBy: [OWN_PAGE], live: true });
    expect((await readContactLookups(me.address)).reduce((n, l) => n + (Number(l.spent) || 0), 0)).toBe(0);
    expect(ended.spent).toBe(0);
    // And SEND takes it: a first email goes only to a confirmed address, and this one is.
    const send = await checkBeforeSending(me.address, ['hello@quiet.example'], { requireConfirmed: true });
    expect(send).toEqual({ refusal: null, notes: ['hello@quiet.example is published on the company\'s own page, and its domain takes mail'] });

    // No Mail: on its own page, but its domain names no mail server — never a lead on the page's word alone.
    expect(lines).toMatch(/No Mail: info@nomail\.example is on its own page but was not confirmed free — nomail\.example takes no mail \(the domain does not exist\)/);
    // Web Mail: a public mailbox is not the company's own domain; with no database attached it is not confirmed.
    expect(lines).not.toMatch(/webmailfounder@gmail\.com is on its own page/);
    expect((await readAddressChecks(me.address)).map((c) => c.email)).toEqual(['hello@quiet.example']);
    expect((await readProspects(me.address)).filter((p) => p.stage === 'found').map((p) => p.domain).sort()).toEqual(['nomail.example', 'silent.example', 'webmail.example']);
    expect(mx.asked).toEqual(['quiet.example', 'nomail.example']);
    // Each fit nobody could be found at RESTS with why, and the next run does not read and ask for it again (two weeks).
    const rest = new Map((await readProspects(me.address)).filter((p) => p.stage === 'found').map((p) => [p.domain, p.sought?.why]));
    expect(rest.get('silent.example')).toBe('its own pages publish no address; no provider with credits could be asked');
    expect(rest.get('nomail.example')).toBe('no address found for it could be confirmed; no provider with credits could be asked');
    expect(rest.get('webmail.example')).toBe('no address found for it could be confirmed; no provider with credits could be asked');
    const next = await (await startLeadRun(me.address, { segmentId: segment.id, want: 5, from: 'validate' }, { intents: salesIntents, fetchPage, width: 1 })).done;
    expect(next.last.join('\n')).toContain('0 fit(s) wait for a person');
    expect(next.counts).toMatchObject({ people: 0, noAddress: 0, leads: 0 });
    expect(mx.asked).toHaveLength(2);
    expect(asked).toBe(0);
  }, 60000);

  // 24 cold leads stood on the live house at an address no database would confirm (19 of them settled for good), 2 at none.
  test('a lead whose own address no database confirmed is rescued by its company\'s own page: confirmed there, or moved to the mailbox the page publishes', async () => {
    PAGES['https://named.example/'] = about('Named', '<p>Our founder reads ada@named.example</p>');
    PAGES['https://moved.example/'] = about('Moved', '<p>Write to hello@moved.example. Jobs: careers@moved.example</p>');
    PAGES['https://mute.example/'] = about('Mute', '<p>No address here.</p>');
    const { added } = await addProspects(me.address, [fit('named.example', 'Named'), fit('moved.example', 'Moved'), fit('mute.example', 'Mute')]);
    const ledger = await leadLedgerFor(me.address);
    const lead = async (p, name, contact) => { const l = await ledger.add({ name, contact, channelId: 'email', kind: 'buyer', status: 'cold', addedBy: 'merc', source: `lead engine [${segment.id}]` }); await settleProspect(me.address, p.id, { type: 'promoted', leadId: l.id, by: 'merc' }); return l; };
    const named = await lead(added[0], 'Ada Stone, Founder at Named', 'ada@named.example');
    const moved = await lead(added[1], 'Bo Reed, Partner at Moved', 'bo.reed@moved.example');
    const mute = await lead(added[2], 'Cy Park, Owner at Mute', 'cy@mute.example');
    // What a database left behind: Bo's address settled as one nobody can confirm.
    await noteAddressSettled(me.address, { email: 'bo.reed@moved.example', outcome: 'unconfirmable', checkedBy: ['Apollo'], findersAsked: [], tried: [], why: null, by: 'merc' });
    await mx.close();
    mx = await startMxServer(['quiet.example', 'named.example', 'moved.example', 'mute.example', 'smallprint.example', 'hidden.example']);
    process.env.NEUMA_TEST_DNS = mx.address;

    const ended = await (await startLeadRun(me.address, { segmentId: segment.id, want: 5, from: 'write' }, { intents: salesIntents, fetchPage, width: 1 })).done;
    const lines = ended.last.join('\n');
    expect(lines, lines).toContain('3 lead(s) stand at an address no database confirmed, or at none: each company\'s own pages are read for the address it publishes itself');
    expect(lines).toContain('CONFIRMED Named <ada@named.example>: its own page publishes it, and its domain takes mail');
    expect(lines).toContain('MOVED Moved: no database could confirm <bo.reed@moved.example> — it is written to at <hello@moved.example>, which its own page publishes');
    expect(ended.counts.rescued).toBe(2);
    const after = await ledger.load();
    expect(after.find((l) => l.id === named.id).contact).toBe('ada@named.example');
    expect(after.find((l) => l.id === moved.id)).toMatchObject({ contact: 'hello@moved.example', status: 'cold' });
    expect(after.find((l) => l.id === moved.id).touches.at(-1)).toMatchObject({ contactFrom: 'bo.reed@moved.example', note: expect.stringMatching(/^moved to a confirmed address: hello@moved\.example \(its own page found it, Their own page confirmed it\)/) });
    const checks = new Map((await readAddressChecks(me.address)).map((c) => [c.email, c]));
    expect(checks.get('ada@named.example')).toMatchObject({ status: 'valid', checker: OWN_PAGE });
    expect(checks.get('hello@moved.example')).toMatchObject({ status: 'valid', checker: OWN_PAGE });
    expect(checks.has('careers@moved.example')).toBe(false);
    // Mute publishes nothing: said once on the lead, and its pages are not read for it again by the next run.
    expect(after.find((l) => l.id === mute.id).touches.at(-1).note).toMatch(/^its own pages publish no address to write to \(read \d{4}-\d\d-\d\d\); <cy@mute\.example> stays unconfirmed — reach it by hand, or close it$/);
    const again = await (await startLeadRun(me.address, { segmentId: segment.id, want: 5, from: 'write' }, { intents: salesIntents, fetchPage, width: 1 })).done;
    expect(again.last.join('\n')).not.toMatch(/stand at an address no database confirmed/);
    expect(again.counts.rescued).toBeUndefined();
    expect(asked).toBe(0);
  }, 60000);

  // Live, 2026-11-27: […], five
  // runs in a row — the validate step took its quote from the page it read (drawn in a browser) and the act read the
  // address again, undrawn. The act is handed the page the run holds, for what a company IS and for what an audience requires.
  test('what a company IS is checked on the page the run read: the act is handed that page and never asks the network', async () => {
    const act = salesIntents.find((i) => i.name === 'sales/entity');
    const connection = { walletAddress: me.address, companion: { neumaId: 'merc', name: 'merc' } };
    const quote = 'Quiet invests in early software teams and backs them for a decade.';
    const checked = await act.validate({ domain: 'quiet.example', name: 'Quiet', entityType: 'vc-fund', quote, source: 'https://quiet.example/' }, { connection });
    expect(checked.ok, checked.reason).toBe(true);
    const drawn = [{ url: 'https://www.quiet.example/', html: `<html><body><div id="app"><p>${quote}</p></div></body></html>` }];
    expect((await act.execute(checked.value, { pagesRead: drawn })).ok).toBe(true);
    expect((await readResearch(me.address)).entities.get('quiet.example')).toMatchObject({ entityType: 'vc-fund', verified: true });
    // Words that are not on the page the run holds are refused, as they always were.
    const wrong = await act.validate({ domain: 'quiet.example', name: 'Quiet', entityType: 'vc-fund', quote: 'Quiet manages a two billion dollar fund for its LPs.', source: 'https://quiet.example/' }, { connection });
    expect(wrong.ok, wrong.reason).toBe(true);
    expect(await act.execute(wrong.value, { pagesRead: drawn })).toMatchObject({ ok: false, reason: expect.stringMatching(/^the quote is not on https:\/\/quiet\.example\//) });
  });

  // Of 87 live fits whose first pages publish no address, 6 name one a person reads in their small print.
  test('a company that names its mailbox only in its small print is found there: the pages its home links to, then the usual ones, stopping at the first that names it', async () => {
    expect(pagesToAsk('<a href="/legal/privacy">Privacy</a> <a href="https://elsewhere.example/contact">x</a> <a href="/blog/post">Blog</a> <a href="/terms#top">Terms</a>', 'https://smallprint.example/', 'smallprint.example'))
      .toEqual(['https://smallprint.example/legal/privacy', 'https://smallprint.example/terms', 'https://smallprint.example/contact', 'https://smallprint.example/contact-us', 'https://smallprint.example/privacy-policy', 'https://smallprint.example/privacy', 'https://smallprint.example/legal', 'https://smallprint.example/imprint', 'https://smallprint.example/impressum', 'https://smallprint.example/about']);
    PAGES['https://smallprint.example/'] = about('Small Print', '<p>No address on the front page.</p><a href="/legal/privacy">Privacy</a>');
    PAGES['https://smallprint.example/legal/privacy'] = about('Small Print privacy', '<p>Questions about your data: privacy@smallprint.example. Anything else: info@smallprint.example</p>');
    PAGES['https://smallprint.example/terms'] = about('Small Print terms', '<p>Never reached: other@smallprint.example</p>');
    PAGES['https://hidden.example/'] = about('Hidden', '<p>Nothing here.</p>');
    PAGES['https://hidden.example/privacy'] = about('Hidden privacy', '<p>Only the law is named: privacy@hidden.example</p>');
    const read = [];
    const counting = async (url) => { read.push(url); return fetchPage(url); };
    const { added } = await addProspects(me.address, [fit('smallprint.example', 'Small Print'), fit('hidden.example', 'Hidden')]);
    await listScreened(me.address, segment.id, added.map((p) => p.id), 'merc');
    const ended = await (await startLeadRun(me.address, { segmentId: segment.id, want: 5, from: 'validate' }, { intents: salesIntents, fetchPage: counting, width: 1 })).done;
    const lines = ended.last.join('\n');
    expect(lines, lines).toContain('Small Print: its first pages name no address — info@smallprint.example stands on https://smallprint.example/legal/privacy');
    expect(lines).toMatch(/LEAD Small Print — Small Print team <info@smallprint\.example> · the address on its own page/);
    expect(ended.counts).toMatchObject({ leads: 1, ownPage: 1, smallPrint: 1 });
    // It stopped at the page that named it: the terms page was never asked for.
    expect(read).toContain('https://smallprint.example/legal/privacy');
    expect(read).not.toContain('https://smallprint.example/terms');
    // Hidden names only a mailbox no person reads: not a lead, and it rests with why.
    expect((await readProspects(me.address)).find((p) => p.domain === 'hidden.example')).toMatchObject({ stage: 'found', sought: { why: 'its own pages publish no address; no provider with credits could be asked', asked: false } });
    expect((await readAddressChecks(me.address)).some((c) => c.email === 'privacy@hidden.example' || c.email === 'privacy@smallprint.example')).toBe(false);
    expect(asked).toBe(0);
  }, 60000);
});
