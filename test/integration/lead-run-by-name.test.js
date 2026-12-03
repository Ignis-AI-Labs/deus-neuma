/**
 * A PERSON THE PAGE NAMES IS LOOKED UP AT A PROVIDER THAT STILL ANSWERS (backend/services/sales/lead-run-people.js).
 * Read from the live runs, 2026-11-27, the hour after the desk restarted: […], thirty-seven times,
 * while Apollo, with credits, was never asked. The find-address act was given no source and took the first provider
 * attached.
 *
 * Rule 0: a real house on tmp disk, the real seat, stores and acts; Hunter and Apollo are real HTTP servers on
 * loopback (Hunter refuses every call as out of credits; Apollo holds nobody by company and one person by name); the
 * house's model is a real server on loopback that screens the page a fit and names the person the page names.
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
import { fileSegment, setSegmentState, addCandidates, readProspects, readAddressChecks } from '../../backend/services/sales/sales-store.js';
import { setSpend } from '../../backend/services/sales/lead-spend.js';
import { makeSegment } from '../../backend/services/sales/segment-shape.js';
import { startLeadRun } from '../../backend/services/sales/lead-run.js';
import { salesIntents } from '../../backend/services/intents/sales-acts.js';
import { leadLedgerFor } from '../../backend/services/leads/lead-ledger.js';
import { getConfig, setConfig } from '../../backend/services/llm-provider.js';
import { setCredential } from '../../backend/services/provider-credentials.js';
import { setRoute } from '../../backend/services/neuma-routes-store.js';

const KEYS = ['DNA_ENCRYPTION_KEY', 'NEUMA_CONNECTIONS_PATH', 'NEUMA_LEAD_SOURCE_HUNTER', 'NEUMA_LEAD_SOURCE_APOLLO', 'NEUMA_LEAD_SOURCE_TOMBA', 'HUNTER_API_KEY', 'TOMBA_API_KEY', 'TOMBA_API_SECRET', 'APOLLO_API_KEY', 'NEUMA_TEST_DNS'];
const prior = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
const PRIOR_ROOT = getWorkspacesRoot();
const PAGE = `<html><head><title>Northwind</title></head><body><p>${'Northwind builds software for working crews in the field. '.repeat(8)}</p><p>Our founder is Ada Stone, Founder and CEO.</p></body></html>`;

describe('a person named on the page is looked up where credits are left', () => {
  let me, llm, providers, priorConfig, segment;
  const hits = [];
  const as = (req) => req.set('Authorization', `Bearer ${me.token}`);

  beforeAll(async () => {
    for (const k of KEYS) delete process.env[k];
    process.env.DNA_ENCRYPTION_KEY = 'lead-run-by-name-test-key';
    useTempRealm();
    const tmp = await createTempDir('lead-run-by-name');
    process.env.NEUMA_CONNECTIONS_PATH = path.join(tmp, 'connections.json');
    await fs.writeFile(process.env.NEUMA_CONNECTIONS_PATH, JSON.stringify({ 'lead-sources': true }));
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
    const list = express();
    list.use(express.json());
    list.use((req, res, next) => { hits.push(`${req.method} ${decodeURIComponent(req.url)}`); next(); });
    list.use('/hunter', (req, res) => res.status(429).json({ errors: [{ details: 'out of credits' }] })); // Hunter: every call refused
    // By company Apollo holds nobody at Northwind, and one person at Stored Only, handed over as verified from its own records.
    list.post('/apollo/mixed_people/api_search', (req, res) => res.json([req.query.q_organization_domains_list].flat()[0] === 'storedonly.example' ? { people: [{ id: 's1', title: 'Founder', has_email: true }] } : { people: [] }));
    // Apollo's LIVE address check: accepted, then asked for; an address beginning "maybe" is not validated.
    const verifying = new Map();
    list.post('/apollo/enrich', (req, res) => { const id = String(7000 + verifying.size); verifying.set(id, req.body?.input_attributes?.[0]?.email); res.status(202).json({ request_id: id, status: 'accepted', total_submitted: 1, accepted_count: 1, rejected_count: 0, results: [{ status: 'accepted', record_id: `r${id}`, errors: null }] }); });
    list.get('/apollo/webhook_result/:id', (req, res) => { const email = verifying.get(req.params.id); res.json({ request_id: req.params.id, webhook_status: 'skipped', request_type: 'email', webhook_result: { status: 'success', results: [{ id: `r${req.params.id}`, email, validation_status: /^maybe/.test(email) ? 'not_validated' : 'validated', validator: 'leadmagic' }] } }); });
    list.post('/apollo/people/match', (req, res) => res.json(req.query.id === 's1' ? { person: { name: 'Maybe Person', title: 'Founder', email: 'maybe@storedonly.example', email_status: 'verified', linkedin_url: 'http://www.linkedin.com/in/maybe', match_confidence: 'high', organization: { primary_domain: 'storedonly.example' } } }
      : req.query.name === 'Ada Stone' && req.query.domain === 'northwind.example'
      ? { person: { name: 'Ada Stone', title: 'Founder and CEO', email: 'ada@northwind.example', email_status: 'verified', linkedin_url: 'http://www.linkedin.com/in/ada-stone', match_confidence: 'high', organization: { primary_domain: 'northwind.example' } } } : {}));
    list.post('/apollo/usage_stats/credit_usage_stats', (req, res) => res.json({ credit_usage_stats: { lead_credit: { limit: 100, consumed: 10, left_over: 90 } } }));
    list.use((req, res) => res.status(404).json({}));
    providers = http.createServer(list);
    await new Promise((resolve) => providers.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${providers.address().port}`;
    Object.assign(process.env, { NEUMA_LEAD_SOURCE_HUNTER: `${base}/hunter`, NEUMA_LEAD_SOURCE_APOLLO: `${base}/apollo`, HUNTER_API_KEY: 'hk', APOLLO_API_KEY: 'apollo-key' });
    llm = http.createServer((req, res) => {
      if (req.method === 'GET') { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ data: [{ id: 'screen-model', type: 'llm', max_context_length: 32768, loaded_context_length: 32768 }] })); return; }
      let raw = '';
      req.on('data', (c) => { raw += c; });
      req.on('end', () => {
        const prompt = JSON.parse(raw).messages.at(-1).content;
        const answer = prompt.startsWith('Company: ') ? 'Ada Stone | Founder and CEO'
          : JSON.stringify({ name: 'Northwind', what: 'Software for working crews.', country: 'US', scores: { F1: { score: 5, why: 'its page says it builds software for crews' } } });
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: answer } }] })}\n\n`);
        res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}\n\n`);
        res.end('data: [DONE]\n\n');
      });
    });
    await new Promise((resolve) => llm.listen(0, '127.0.0.1', resolve));
    priorConfig = getConfig();
    setConfig({ provider: 'lm-studio', endpoint: `http://127.0.0.1:${llm.address().port}`, apiKey: '', model: 'screen-model' });
    await setCredential('lm-studio', { apiKey: 'fixture-only', endpoint: getConfig().endpoint });
    await setRoute('merc', { provider: 'lm-studio', model: 'screen-model' });
    expect((await setSpend(me.address, { mode: 'on', cap: 50 })).ok).toBe(true);
    segment = makeSegment({ name: 'Crew software', offer: 'One-to-one sessions to build with AI tools', company: 'ignis', customerProblem: 'They cannot build what they know', targetRole: 'Founder', targetGeography: 'United States', countries: ['US'], positiveCriteria: ['Building a software product'], why: 'Raw AI tools leave them stuck', by: 'merc', now: new Date().toISOString() });
    await fileSegment(me.address, segment);
    await setSegmentState(me.address, segment.id, 'approved', 'operator');
  });

  afterAll(async () => {
    await new Promise((resolve) => llm.close(resolve));
    await new Promise((resolve) => providers.close(resolve));
    setConfig(priorConfig);
    setWorkspacesRoot(PRIOR_ROOT);
    for (const k of KEYS) { if (prior[k] === undefined) delete process.env[k]; else process.env[k] = prior[k]; }
  });

  test('Hunter is out of credits: the person the page names is asked of Apollo, found, and filed as the lead — Hunter is never asked for her', async () => {
    await addCandidates(me.address, segment.id, [{ source: 'apollo-discover', domain: 'northwind.example', name: 'Northwind' }], 'merc');
    const ended = await (await startLeadRun(me.address, { segmentId: segment.id, want: 1, credits: 20 }, { intents: salesIntents, fetchPage: async (url) => ({ ok: true, url, html: PAGE }), width: 1 })).done;
    const lines = ended.last.join('\n');
    expect(lines, lines).toMatch(/Northwind: its own page names Ada Stone \(Founder and CEO\) — Ada Stone at northwind\.example: ada@northwind\.example/);
    expect(lines).not.toMatch(/not looked up: Hunter could not be asked/);
    expect(lines).toMatch(/LEAD Northwind — Ada Stone <ada@northwind\.example>/);
    expect(ended.counts).toMatchObject({ leads: 1, byName: 1 });
    // Asked of Apollo by her name; Hunter's finder never asked.
    expect(hits.some((h) => h.startsWith('POST /apollo/people/match') && h.includes('name=Ada Stone'))).toBe(true);
    expect(hits.some((h) => h.includes('/hunter/email-finder'))).toBe(false);
    const lead = (await (await leadLedgerFor(me.address)).load()).at(-1);
    expect(lead).toMatchObject({ contact: 'ada@northwind.example', status: 'cold' });
    expect((await readProspects(me.address)).find((p) => p.domain === 'northwind.example')).toMatchObject({ stage: 'promoted' });
  }, 60000);

  // Live, 2026-11-27: leads were filed on a provider's stored "verified", and their emails were then refused — […] — so each stood with no email while its company's own published mailbox was never tried.
  test('a provider\'s stored "verified" is asked live before the lead is filed: not confirmed, the company\'s own published mailbox is the lead instead', async () => {
    const mx = await startMxServer(['storedonly.example']);
    process.env.NEUMA_TEST_DNS = mx.address;
    try {
      await addCandidates(me.address, segment.id, [{ source: 'apollo-discover', domain: 'storedonly.example', name: 'Stored Only' }], 'merc');
      const page = `<html><head><title>Stored Only</title></head><body><p>${'Stored Only builds software for working crews in the field. '.repeat(8)}</p><p>Write to hello@storedonly.example</p></body></html>`;
      const ended = await (await startLeadRun(me.address, { segmentId: segment.id, want: 1, credits: 20 }, { intents: salesIntents, fetchPage: async (url) => ({ ok: true, url, html: page }), width: 1 })).done;
      const lines = ended.last.join('\n');
      expect(lines, lines).toMatch(/(?:Stored Only|Northwind): maybe@storedonly\.example was given as verified and is not confirmed live \(Apollo: unknown\) — the next address is tried/);
      expect(lines).toMatch(/LEAD (?:Stored Only|Northwind) — (?:Stored Only|Northwind) team <hello@storedonly\.example> · the address on its own page/);
      expect((await (await leadLedgerFor(me.address)).load()).at(-1)).toMatchObject({ contact: 'hello@storedonly.example', status: 'cold' });
      const checks = new Map((await readAddressChecks(me.address)).map((c) => [c.email, c]));
      expect(checks.get('maybe@storedonly.example')).toMatchObject({ status: 'unknown', live: true });
      expect(checks.get('hello@storedonly.example')).toMatchObject({ status: 'valid', checker: 'Their own page' });
    } finally {
      delete process.env.NEUMA_TEST_DNS;
      await mx.close();
    }
  }, 60000);
});
