/**
 * A COMPANY GATHERED FROM A LIST THAT PROVES A SIGN IS SCREENED WITH THAT RECORD (backend/services/sales/
 * lead-run-shape.js recordWords, lead-run.js). Measured on the live house, 2026-11-27: 79 companies gathered from the
 * house's own lists of protocols and tokens ON BASE were screened NO FIT with […] —
 * what the list they came from had already established. Founder: […]
 *
 * Rule 0: a real house on tmp disk, the real seat, stores and acts; pages handed to the run as the reader returns
 * them; the house's model is a real server on loopback that scores the first sign ONLY from what it is shown: 5 when
 * the question holds the record that the company is on Base, 0 when it does not.
 */
import { describe, test, expect, beforeAll, afterAll } from 'vitest';
import fs from 'fs/promises';
import path from 'path';
import http from 'node:http';
import process from 'node:process';
import { URL } from 'node:url';
import express from 'express';
import request from 'supertest';
import { createTempDir } from '../helpers/temp-fs.js';
import { useTempRealm } from '../helpers/temp-realm.js';
import { fullAuth } from '../helpers/audit-auth.js';
import workspace, { setWorkspacesRoot, getWorkspacesRoot } from '../../core/workspace/neuma-workspace.js';
import revenueRouter from '../../backend/routes/revenue-routes.js';
import { fileSegment, setSegmentState, addCandidates, addProspects, readProspects } from '../../backend/services/sales/sales-store.js';
import { makeSegment } from '../../backend/services/sales/segment-shape.js';
import { makeProspect } from '../../backend/services/sales/prospect-shape.js';
import { recordWords, screenMessages } from '../../backend/services/sales/lead-run-shape.js';
import { startLeadRun } from '../../backend/services/sales/lead-run.js';
import { salesIntents } from '../../backend/services/intents/sales-acts.js';
import { getConfig, setConfig } from '../../backend/services/llm-provider.js';
import { setCredential } from '../../backend/services/provider-credentials.js';
import { setRoute } from '../../backend/services/neuma-routes-store.js';

const PRIOR_KEY = process.env.DNA_ENCRYPTION_KEY;
const PRIOR_ROOT = getWorkspacesRoot();
const page = (name) => `<html><head><title>${name}</title></head><body><p>${`${name} lets anyone swap, lend and earn in one app, with low fees and deep markets. `.repeat(8)}</p></body></html>`;

describe('the record of the list a company came from is read with its page', () => {
  let me, llm, priorConfig, segment;
  const shown = [];
  const as = (req) => req.set('Authorization', `Bearer ${me.token}`);
  const fetchPage = async (url) => ({ ok: true, url, html: page(new URL(url).hostname.split('.')[0]) });

  beforeAll(async () => {
    process.env.DNA_ENCRYPTION_KEY = 'lead-run-record-test-key';
    useTempRealm();
    const tmp = await createTempDir('lead-run-record');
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
    llm = http.createServer((req, res) => {
      if (req.method === 'GET') { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ data: [{ id: 'screen-model', type: 'llm', max_context_length: 32768, loaded_context_length: 32768 }] })); return; }
      let raw = '';
      req.on('data', (c) => { raw += c; });
      req.on('end', () => {
        const prompt = JSON.parse(raw).messages.at(-1).content;
        shown.push(prompt);
        const onBase = /ON RECORD[^]*(trades on Base|protocol on Base)/.test(prompt);
        const answer = JSON.stringify({ name: 'A venue', what: 'An app to swap, lend and earn.', country: 'US', scores: { F1: onBase ? { score: 5, why: 'on record: it stands on a public list of what is on Base' } : { score: 0, why: 'the page does not say it is on Base' } } });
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
    segment = makeSegment({ name: 'Base projects', offer: 'A venue for their token', company: 'umbrae', customerProblem: 'Thin liquidity', targetRole: 'Founder', targetGeography: 'United States',
      countries: ['US'], positiveCriteria: ['Has a token or a project on Base'], why: 'They need a place to trade', by: 'merc', now: new Date().toISOString() });
    await fileSegment(me.address, segment);
    await setSegmentState(me.address, segment.id, 'approved', 'operator');
  });

  afterAll(async () => {
    await new Promise((resolve) => llm.close(resolve));
    setConfig(priorConfig);
    setWorkspacesRoot(PRIOR_ROOT);
    if (PRIOR_KEY === undefined) delete process.env.DNA_ENCRYPTION_KEY; else process.env.DNA_ENCRYPTION_KEY = PRIOR_KEY;
  });

  test('pure: only a list that proves a sign by itself gives a record, in plain words; the question for any other company is word for word what it was', () => {
    expect(recordWords({ source: 'base-tokens', symbol: 'xdp', pool: { name: 'xdp / USDC 0.01%', dex: 'uniswap-v3-base' }, holders: 15739, twitter: '@doppler_fi', telegram: 'doppler_finance' })).toEqual([
      'Its token XDP trades on Base: it stands on GeckoTerminal\'s public list of tokens on Base (pool xdp / USDC 0.01% on uniswap-v3-base), with 15,739 holders.', 'It has an X account: @doppler_fi.', 'It has a Telegram: doppler_finance.']);
    expect(recordWords({ source: 'base-protocols', signal: '$101,982,044 locked on Base, 78% of all it holds' })).toEqual(['It is a DeFi protocol on Base: it stands on DefiLlama\'s public list of protocols on Base ($101,982,044 locked on Base, 78% of all it holds).']);
    for (const c of [{ source: 'hunter-discover', twitter: 'x' }, { source: 'apollo-discover' }, null]) expect(recordWords(c)).toEqual([]);
    const plain = screenMessages({ segment, company: { name: 'N', domain: 'n.example' }, text: 'words', funding: false });
    expect(plain[0].content).toMatch(/^You screen one company for a sales audience\. Use ONLY the page text given: never what you know of the company from elsewhere, never a guess\. /);
    expect(plain[1].content).not.toContain('ON RECORD');
    const held = screenMessages({ segment, company: { name: 'N', domain: 'n.example' }, text: 'words', funding: false, record: ['It is a DeFi protocol on Base.'] });
    expect(held[0].content).toMatch(/^You screen one company for a sales audience\. Use ONLY the page text given and the facts under ON RECORD \(/);
    expect(held[1].content).toContain('ON RECORD (not from the page: the public list the house gathered this company from):\n  - It is a DeFi protocol on Base.\n');
    expect(held[0].content.slice(held[0].content.indexOf('never what you know'))).toBe(plain[0].content.slice(plain[0].content.indexOf('never what you know')));
  });

  test('gathered from the list of tokens on Base: a fit, though its page never says Base; the same page from a plain search is not', async () => {
    await addCandidates(me.address, segment.id, [
      { source: 'base-tokens', domain: 'listed.example', name: 'Listed', symbol: 'lst', pool: { name: 'lst / USDC', dex: 'uniswap-v3-base' }, holders: 4200, twitter: 'listed' },
      { source: 'hunter-discover', domain: 'searched.example', name: 'Searched' }], 'merc');
    const ended = await (await startLeadRun(me.address, { segmentId: segment.id, want: 5, screenOnly: true }, { intents: salesIntents, fetchPage, width: 1 })).done;
    expect(ended.counts).toMatchObject({ screened: 2, fit: 1, nofit: 1 });
    const pool = await readProspects(me.address);
    expect(pool.find((p) => p.domain === 'listed.example')).toMatchObject({ match: 3, fit: [expect.objectContaining({ score: 5, reasoning: 'on record: it stands on a public list of what is on Base' })] });
    expect(pool.find((p) => p.domain === 'searched.example')).toMatchObject({ match: 1 });
    expect(shown.find((q) => q.includes('listed.example'))).toContain('  - Its token LST trades on Base: it stands on GeckoTerminal\'s public list of tokens on Base (pool lst / USDC on uniswap-v3-base), with 4,200 holders.\n  - It has an X account: @listed.\n');
    expect(shown.find((q) => q.includes('searched.example'))).not.toContain('ON RECORD');
  }, 60000);

  test('one ruled out before its record was read is screened again by the next run, once: it ends a fit, and a plain no-fit is not asked about again', async () => {
    await addCandidates(me.address, segment.id, [{ source: 'base-protocols', domain: 'ruledout.example', name: 'Ruled Out', signal: '$2,000,000 locked on Base' }], 'merc');
    const nofit = (domain, name) => makeProspect({ domain, name, segment, country: 'US', source: `https://${domain}/`, by: 'merc', now: new Date().toISOString(), scores: [{ criterion: segment.positiveCriteria[0], score: 0, reasoning: 'the page does not say it is on Base' }] });
    await addProspects(me.address, [nofit('ruledout.example', 'Ruled Out')]);
    const before = shown.length;
    const ended = await (await startLeadRun(me.address, { segmentId: segment.id, want: 5, from: 'validate' }, { intents: salesIntents, fetchPage, width: 1 })).done;
    const lines = ended.last.join('\n');
    expect(lines, lines).toContain('1 company waits to be validated across 1 audience(s) — 1 of them were ruled out before the record of the list they came from was read, and are screened again with it');
    expect(lines).toContain('HOLDS Ruled Out — "Base projects"');
    expect((await readProspects(me.address)).find((p) => p.domain === 'ruledout.example')).toMatchObject({ match: 3, listApproved: true });
    // Searched (a plain no-fit, no record) was not asked about again; and a further run asks about nobody.
    expect(shown.slice(before).some((q) => q.includes('searched.example'))).toBe(false);
    const asked = shown.length;
    const again = await (await startLeadRun(me.address, { segmentId: segment.id, want: 5, from: 'validate' }, { intents: salesIntents, fetchPage, width: 1 })).done;
    expect(again.last.join('\n')).toContain('0 companies wait to be validated across 1 audience(s)');
    expect(shown.length).toBe(asked);
  }, 60000);
});
