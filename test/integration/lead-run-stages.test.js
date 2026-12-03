/**
 * A LEAD RUN STARTS AT ANY STAGE, AND EVERY SITE IT CANNOT READ IS SETTLED WITH ITS CAUSE (backend/services/sales/
 * lead-run.js) — Design note, 2026-11-25: […]
 * That day a run's validation said […] seven times in three seconds, and
 * every run after read the same seven again.
 *
 * Rule 0: a real house on tmp disk, the real seat, the real stores and the seat's own acts; the company pages are
 * served by a real HTTP server on this machine (the web guard refuses loopback by design). No page here is read whole,
 * so no model is asked: a model server stands by and counts, and must count nothing.
 */
import { describe, test, expect, beforeAll, afterAll } from 'vitest';
import fs from 'fs/promises';
import path from 'path';
import http from 'node:http';
import { URL } from 'node:url';
import process from 'node:process';
import express from 'express';
import request from 'supertest';
import { createTempDir } from '../helpers/temp-fs.js';
import { useTempRealm } from '../helpers/temp-realm.js';
import { fullAuth } from '../helpers/audit-auth.js';
import workspace, { setWorkspacesRoot, getWorkspacesRoot } from '../../core/workspace/neuma-workspace.js';
import revenueRouter from '../../backend/routes/revenue-routes.js';
import { fileSegment, setSegmentState, addCandidates, addProspects, readProspects, readCandidates } from '../../backend/services/sales/sales-store.js';
import { makeSegment } from '../../backend/services/sales/segment-shape.js';
import { makeProspect } from '../../backend/services/sales/prospect-shape.js';
import { startLeadRun } from '../../backend/services/sales/lead-run.js';
import { salesIntents } from '../../backend/services/intents/sales-acts.js';
import { getConfig, setConfig } from '../../backend/services/llm-provider.js';
import { setRoute } from '../../backend/services/neuma-routes-store.js';

const PRIOR_KEY = process.env.DNA_ENCRYPTION_KEY;
const PRIOR_ROOT = getWorkspacesRoot();
const LANDER = '<!DOCTYPE html><html><head><script>window.onload=function(){window.location.href="/lander"}</script></head></html>';

describe('a run joins the pipeline at its stage, and settles what it cannot read', () => {
  let me, pages, llm, priorConfig, segment;
  let asked = 0;
  const served = [];
  const as = (req) => req.set('Authorization', `Bearer ${me.token}`);
  const fetchPage = async (url) => {
    const u = new URL(url);
    served.push(`${u.hostname}${u.pathname}`);
    if (u.hostname === 'slow.example') return { ok: false, why: 'it did not answer in time' };
    const res = await globalThis.fetch(`http://127.0.0.1:${pages.address().port}/${u.hostname}${u.pathname}`);
    return res.status === 200 ? { ok: true, url, html: await res.text() } : { ok: false, why: `it answered ${res.status}` };
  };
  const fit = (domain, name) => makeProspect({ domain, name, segment, source: `https://${domain}/`, by: 'merc', now: new Date().toISOString(),
    scores: [{ criterion: segment.positiveCriteria[0], score: 4, reasoning: 'its page says it builds software' }, { criterion: segment.positiveCriteria[1], score: 3, reasoning: 'its founder sells' }] });

  beforeAll(async () => {
    process.env.DNA_ENCRYPTION_KEY = 'lead-run-stages-test-key';
    useTempRealm();
    const tmp = await createTempDir('lead-run-stages');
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
    pages = http.createServer((req, res) => {
      const page = { '/defiance.vc/': LANDER, '/parked.example/': LANDER }[req.url];
      if (req.url.endsWith('/lander')) { res.writeHead(200, { 'content-type': 'text/html' }); return res.end('<html><body></body></html>'); }
      if (!page) { res.writeHead(404); return res.end('gone'); }
      res.writeHead(200, { 'content-type': 'text/html' });
      return res.end(page);
    });
    await new Promise((resolve) => pages.listen(0, '127.0.0.1', resolve));
    segment = makeSegment({ name: 'Builders', offer: 'One-to-one sessions to build with AI tools', company: 'ignis', customerProblem: 'They cannot build what they know',
      targetRole: 'Founder', targetGeography: 'United States', countries: ['US'], positiveCriteria: ['Building a software product', 'Founder is not a developer'], why: 'Raw AI tools leave them stuck', by: 'merc', now: new Date().toISOString() });
    await fileSegment(me.address, segment);
    await setSegmentState(me.address, segment.id, 'approved', 'operator');
  });

  afterAll(async () => {
    await new Promise((resolve) => llm.close(resolve));
    await new Promise((resolve) => pages.close(resolve));
    setConfig(priorConfig);
    setWorkspacesRoot(PRIOR_ROOT);
    if (PRIOR_KEY === undefined) delete process.env.DNA_ENCRYPTION_KEY; else process.env.DNA_ENCRYPTION_KEY = PRIOR_KEY;
  });

  test('from VALIDATE: a parked fit goes OUT with its cause, a site that did not answer stays for the next run, and nothing gathered is screened', async () => {
    await addProspects(me.address, [fit('defiance.vc', 'DeFiance Capital'), fit('slow.example', 'Slow Fund')]);
    await addCandidates(me.address, segment.id, [{ source: 'apollo-discover', domain: 'waiting.example', name: 'Waiting Co' }], 'merc');
    served.length = 0;
    const started = await startLeadRun(me.address, { segmentId: segment.id, want: 5, from: 'validate' }, { intents: salesIntents, fetchPage, width: 1 });
    expect(started.ok).toBe(true);
    expect(started.run.from).toBe('validate');
    const ended = await started.done;
    expect(ended.last[0]).toMatch(/starts at VALIDATE: it works only what is already scored/);
    expect(ended.counts).toMatchObject({ checked: 2, out: 1, left: 1, looked: 0, unread: { parked: 1, dead: 1 } });
    expect(ended.last).toContain(ended.last.find((l) => /OUT DeFiance Capital: its domain is parked, not its site \(it answers with a registrar's parking page \(\/lander\)\)/.test(l)));
    expect(ended.last.some((l) => /Slow Fund: nothing answers there \(it did not answer in time\) — left as it stood, for the next run/.test(l))).toBe(true);
    expect(ended.ended).toBe('it worked what waited at VALIDATE and after it');
    const after = await readProspects(me.address);
    expect(after.find((p) => p.domain === 'defiance.vc')).toMatchObject({ stage: 'dropped' });
    expect(after.find((p) => p.domain === 'slow.example')).toMatchObject({ stage: 'found' });
    // Nothing waiting at FILTER was read: a run started at VALIDATE never does a stage before its own.
    expect(served.some((s) => s.startsWith('waiting.example'))).toBe(false);
    expect((await readCandidates(me.address)).find((c) => c.domain === 'waiting.example').siteRead).toBeUndefined();
    expect(asked).toBe(0);
  });

  test('from FILTER: a gathered company whose domain is parked is not read again — it leaves FILTER with that cause', async () => {
    await addCandidates(me.address, segment.id, [{ source: 'apollo-discover', domain: 'parked.example', name: 'Parked Co' }], 'merc');
    const started = await startLeadRun(me.address, { segmentId: segment.id, want: 5, from: 'filter', screenOnly: true }, { intents: salesIntents, fetchPage: async (url) => (url.includes('waiting.example') ? { ok: false, why: 'the address does not exist' } : fetchPage(url)), width: 1 });
    const ended = await started.done;
    expect(ended.from).toBe('filter');
    // It also validates what still waits (Slow Fund, its site still not answering) before it screens.
    expect(ended.counts.unread).toEqual({ dead: 2, parked: 1 });
    expect(ended.words).toMatch(/not read: 2 dead, 1 parked · /);
    const parked = (await readCandidates(me.address)).find((c) => c.domain === 'parked.example');
    expect(parked.siteRead).toMatchObject({ alive: true, unread: 'parked' });
    expect(parked.shortlist).toBe('passed');
    expect(asked).toBe(0);
  });

  // Found in the live runs, 2026-11-27: 96 companies were dropped as "now another company", many of them plain renames
  // (vidyo.ai → quso.ai). A company that moved is gathered at the address it answers from, for the next run to read.
  test('a company that answers from another address is followed there: gathered at its new address, the old one settled', async () => {
    await addCandidates(me.address, segment.id, [{ source: 'apollo-discover', domain: 'oldname.example', name: 'Old Name' }, { source: 'apollo-discover', domain: 'soldout.example', name: 'Sold Out' }], 'merc');
    const moved = async (url) => (url.includes('oldname.example') ? { ok: true, url: 'https://brandnew.example/', html: `<html><body><p>${'Brand New builds software for working crews. '.repeat(30)}</p></body></html>` }
      : url.includes('soldout.example') ? { ok: true, url: 'https://www.microsoft.com/', html: `<html><body><p>${'Microsoft makes software. '.repeat(40)}</p></body></html>` } : { ok: false, why: 'the address does not exist' });
    const started = await startLeadRun(me.address, { segmentId: segment.id, want: 5, from: 'filter', screenOnly: true }, { intents: salesIntents, fetchPage: moved, width: 1 });
    const ended = await started.done;
    expect(ended.last.some((l) => /oldname\.example: not read — its address now answers as brandnew\.example, another company — gathered at brandnew\.example, where it answers now, for the next run/.test(l))).toBe(true);
    expect(ended.last.some((l) => /soldout\.example: not read — its address now answers as microsoft\.com, another company$/.test(l))).toBe(true);
    const pool = await readCandidates(me.address);
    expect(pool.find((c) => c.domain === 'brandnew.example')).toMatchObject({ name: 'Old Name', source: 'apollo-discover', movedFrom: 'oldname.example', state: 'waiting' });
    expect(pool.find((c) => c.domain === 'microsoft.com')).toBeUndefined(); // its buyer is not the lead
    expect(pool.find((c) => c.domain === 'oldname.example').shortlist).toBe('passed'); // settled: never read again
    expect(asked).toBe(0);
  });

  // Design note, 2026-11-26, to a member that had said […]: […] Nothing came back to the chat that started a run. The watch is real now.
  test('the chat that starts a run is told, there, when it ends: the watch is set with the run and fires with what it did', async () => {
    const prior = process.env.NEUMA_DATA_ROOT;
    process.env.NEUMA_DATA_ROOT = await createTempDir('lead-run-watch');
    const watch = await import('../../backend/services/chat-watch.js');
    const { watchRun, RUN_WATCH, RUN_LOST_WORDS } = await import('../../backend/services/sales/lead-run-watch.js');
    watch.__resetWatches();
    const told = [];
    watch.setWatchDeliverer((w) => { told.push(w); });
    try {
      const chat = { wallet: me.address, laneId: 'merc', sessionId: 'session-chat-1' };
      const started = await startLeadRun(me.address, { segmentId: segment.id, want: 5, from: 'validate' }, { intents: salesIntents, fetchPage, width: 1 });
      expect(started.ok).toBe(true);
      const armed = await watchRun({ ...chat, run: started.run });
      expect(armed).toMatchObject({ kind: RUN_WATCH, ref: started.run.id, sessionId: 'session-chat-1', label: 'The lead run for "Builders"' });
      // A wake, or any caller with no chat to be told in, gets no watch (and the act says so, never […]).
      expect(await watchRun({ wallet: me.address, laneId: 'merc', sessionId: null, run: started.run })).toBeNull();
      expect((await watch.armedWatches({ laneId: 'merc' })).map((w) => w.ref)).toEqual([started.run.id]);
      const ended = await started.done;
      // The run ended: the one chat is told, with what the run did and what to do next.
      expect(told).toHaveLength(1);
      expect(told[0]).toMatchObject({ sessionId: 'session-chat-1', kind: RUN_WATCH, ref: ended.id });
      expect(told[0].report).toMatch(/^It ended: it worked what waited at VALIDATE and after it\. .*Read sales\/run \{status: true\} for where every audience stands now, do each one's next step, and tell your operator what the run did\.$/);
      expect(await watch.armedWatches({ laneId: 'merc' })).toEqual([]);
      expect(await watch.pendingFor(chat)).toHaveLength(1); // held for that chat until it takes it
      expect(RUN_LOST_WORDS).toMatch(/^It was cut off when the app closed before it finished/);
    } finally {
      watch.setWatchDeliverer(null);
      watch.__resetWatches();
      if (prior === undefined) delete process.env.NEUMA_DATA_ROOT; else process.env.NEUMA_DATA_ROOT = prior;
    }
  });
});

