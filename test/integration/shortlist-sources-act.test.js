/**
 * THE FILTER STEP, THROUGH ITS OWN ACT (backend/services/intents/sales-pool-acts.js sales/shortlist) — the live case of
 * 2026-11-25 rebuilt: an audience holding a wide-net source measured poor and a small source that gives fits. A seat
 * kept the poor one wholesale saying it was "the good sources"; here the act refuses that, undoes it in one call, and
 * the next sites read are the good source's.
 * Rule 0: a real house's records on tmp disk, the real stores, the act's own execute. No page is fetched from the web:
 * the reader is handed the pages of this test.
 */
import { describe, test, expect, beforeAll } from 'vitest';
import process from 'node:process';
import { URL } from 'node:url';
import { useTempRealm } from '../helpers/temp-realm.js';
import { fileSegment, setSegmentState, addCandidates, addProspects, readCandidates, noteSites, noteShortlist } from '../../backend/services/sales/sales-store.js';
import { makeSegment } from '../../backend/services/sales/segment-shape.js';
import { makeProspect } from '../../backend/services/sales/prospect-shape.js';
import { poolFilter } from '../../backend/services/sales/pool-view.js';
import { readAudienceSites } from '../../backend/services/sales/site-reads.js';
import { salesPoolIntents } from '../../backend/services/intents/sales-pool-acts.js';

const WALLET = '0x00000000000000000000000000000000000000a1';
const shortlist = salesPoolIntents.find((i) => i.name === 'sales/shortlist');

describe('the filter step keeps to what its sources have shown', () => {
  let segment;
  // The act's own value, as its validate builds it (the seat's seating is the route's business, proven elsewhere).
  const run = (payload) => {
    const from = ['kept', 'passed'].includes(payload.from) ? payload.from : 'unsorted';
    return shortlist.execute({ context: { wallet: WALLET, laneId: 'merc' }, segment, why: payload.why, pass: payload.pass === true,
      domains: payload.domains ?? null, all: payload.all === true,
      filter: { ...poolFilter({ ...payload, segment: segment.id, state: 'waiting', shortlist: from, site: from === 'unsorted' ? 'any' : 'unread' }), limit: payload.all ? 10000 : 200, offset: 0 } });
  };
  const company = (domain, source, addresses = 0) => ({ source, domain, name: domain.split('.')[0], description: '', site: `https://${domain}`, hunterEmails: { personal: addresses, generic: 0 } });

  beforeAll(async () => {
    process.env.DNA_ENCRYPTION_KEY = 'shortlist-sources-test-key';
    useTempRealm();
    segment = makeSegment({ name: 'Token projects on Base', offer: 'Deeper liquidity for a token', company: 'umbrae', customerProblem: 'Thin liquidity',
      targetRole: 'Founder', targetGeography: 'Anywhere', countries: ['US'], positiveCriteria: ['Runs a token on Base', 'Has an active community'], why: 'They need depth', by: 'merc', now: new Date().toISOString() });
    await fileSegment(WALLET, segment);
    await setSegmentState(WALLET, segment.id, 'approved', 'operator');
    // 24 wide-net companies already read and scored: one fit (4 in 100 — POOR). 30 more wait. Six from the token list: two scored, both fits.
    const wide = Array.from({ length: 54 }, (_, i) => company(`wide${i}.example`, 'hunter-discover', 60 - i));
    const tokens = Array.from({ length: 6 }, (_, i) => company(`token${i}.example`, 'base-tokens', 1));
    await addCandidates(WALLET, segment.id, [...wide, ...tokens], 'merc');
    const scored = [...wide.slice(0, 24), ...tokens.slice(0, 2)];
    await noteSites(WALLET, scored.map((c) => ({ domain: c.domain, site: { alive: true, description: 'a page' } })), 'merc');
    const score = (c, n) => makeProspect({ domain: c.domain, name: c.name, segment, source: c.site, by: 'merc', now: new Date().toISOString(),
      scores: segment.positiveCriteria.map((criterion) => ({ criterion, score: n, reasoning: 'read on its own page, in its own words' })) });
    await addProspects(WALLET, scored.map((c, i) => score(c, c.source === 'base-tokens' || i === 0 ? 4 : 0)));
  });

  test('a poor source is not kept wholesale, by any wording; its record and the mix are said', async () => {
    const out = await run({ why: 'Good sources for this audience. Keeping for verification and scoring.' });
    expect(out.ok).toBe(false);
    expect(out.reason).toMatch(/^30 of those come from hunter-discover: 1 of 24 scored were a fit \(4 in 100\) — POOR\. A poor source is not kept wholesale/);
    expect((await run({ source: 'hunter-discover', why: 'the same source, named' })).ok).toBe(false);
    expect((await readCandidates(WALLET)).filter((c) => c.shortlist === 'kept')).toHaveLength(0);
  });

  test('the good source is kept by name, and the answer counts it beside every source\'s record', async () => {
    const out = await run({ source: 'base-tokens', all: true, why: 'the token list: both scored so far were fits' });
    expect(out.ok).toBe(true);
    expect(out.detail).toContain('4 companies of "Token projects on Base" kept on the shortlist');
    expect(out.detail).toContain('Where they came from: 4 from base-tokens: 2 of 2 scored were a fit (100 in 100).');
    expect(out.detail).toContain('This audience\'s sources on record — base-tokens: 2 of 2 scored were a fit (100 in 100) · hunter-discover: 1 of 24 scored were a fit (4 in 100) — POOR.');
  });

  test('a wrong keep is taken back in ONE call, whole; then the sites of the good source are read first', async () => {
    // What stood on 2026-11-25: the poor source kept in bulk (written straight to the record, as the old act allowed).
    const wideWaiting = (await readCandidates(WALLET)).filter((c) => c.source === 'hunter-discover' && c.state === 'waiting' && !c.siteRead).map((c) => c.domain);
    await noteShortlist(WALLET, { segmentId: segment.id, domains: wideWaiting, verdict: 'kept', why: 'good sources', by: 'merc' });
    const read = [];
    const first = await readAudienceSites(WALLET, segment.id, { count: 3, by: 'merc', shortlistOnly: true, fetchPage: async (url) => { read.push(new URL(url).hostname); return { ok: false, why: 'not served in this test' }; } });
    expect(first.read.map((r) => r.source)).toEqual(['base-tokens', 'base-tokens', 'base-tokens']); // never the 60-address wide-net company first
    const undone = await run({ from: 'kept', source: 'hunter-discover', all: true, pass: true, why: 'wide net: 1 of 24 scored were a fit' });
    expect(undone.ok).toBe(true);
    expect(undone.detail).toContain('30 companies of "Token projects on Base" passed over');
    const pool = await readCandidates(WALLET);
    expect(pool.filter((c) => c.source === 'hunter-discover' && c.shortlist === 'kept')).toHaveLength(0);
    expect(pool.filter((c) => c.shortlist === 'kept' && !c.siteRead).map((c) => c.source)).toEqual(['base-tokens']);
  });

  test('after a batch is read, the plain non-fits leave in one call and count against their source', async () => {
    const [left] = (await readCandidates(WALLET)).filter((c) => c.shortlist === 'kept' && !c.siteRead);
    await noteSites(WALLET, [{ domain: left.domain, site: { alive: true, description: 'A law firm' } }], 'merc');
    const out = await run({ domains: [left.domain], pass: true, why: 'a law firm on its own page, not a token project' });
    expect(out.detail).toContain('This audience\'s sources on record — base-tokens: 2 of 3 scored were a fit (67 in 100)');
  });
});
