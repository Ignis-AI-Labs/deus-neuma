/**
 * WHERE THE SHORTLIST COMES FROM (backend/services/sales/shortlist-sources.js). Found in the live records on
 * 2026-11-26: a seat measured a wide-net source at 2 fits in 100, then kept about 2,800 more of its companies in
 * fifteen bulk calls that each said […]. Nothing showed it where a company came from, and
 * nothing checked. Pure functions on plain records: nothing mocked.
 */
import { describe, expect, test } from 'vitest';
import { bestSourceFirst, isPoor, keepRefusal, mixWords, recordWords, sourceMix } from '../../backend/services/sales/shortlist-sources.js';
import { sourceYield } from '../../backend/services/sales/lead-run-shape.js';
import { audiencePipeline, pipelineLine, stepItems } from '../../backend/services/sales/lead-pipeline.js';
import { poolLine } from '../../backend/services/sales/pool-view.js';
import { makeProspect } from '../../backend/services/sales/prospect-shape.js';

const co = (domain, source, more = {}) => ({ id: `c-${domain}`, segmentId: 's1', state: 'waiting', name: domain, domain, source, ...more });
const yields = new Map([['hunter-discover', { scored: 367, fit: 7, rate: 0.022 }], ['base-tokens', { scored: 16, fit: 9, rate: 0.5 }], ['from-fits', { scored: 0, fit: 0, rate: 0.25 }]]);

describe('the filter step tells the truth about its sources', () => {
  const chosen = [co('a.io', 'hunter-discover'), co('b.io', 'hunter-discover'), co('c.io', 'base-tokens')];
  test('what was sorted is counted by source, each beside its record', () => {
    expect(sourceMix(chosen)).toEqual([['hunter-discover', 2], ['base-tokens', 1]]);
    expect(mixWords(chosen, yields)).toBe('2 from hunter-discover: 7 of 367 scored were a fit (2 in 100) — POOR · 1 from base-tokens: 9 of 16 scored were a fit (56 in 100)');
    expect(recordWords('from-fits', yields.get('from-fits'))).toBe('from-fits: nothing scored yet');
    expect([isPoor(yields.get('hunter-discover')), isPoor(yields.get('base-tokens')), isPoor({ scored: 5, fit: 0 })]).toEqual([true, false, false]);
  });
  test('a bulk keep across several sources is refused until the source is named; one source, named domains, or a pass stand', () => {
    // The live case: every company matched was of the one source the seat had measured at 2 in 100.
    expect(keepRefusal(chosen.slice(0, 2), { named: false, source: 'hunter-discover' }, yields)).toMatch(/^2 of those come from hunter-discover: 7 of 367 scored were a fit \(2 in 100\) — POOR\. A poor source is not kept wholesale.*pass: true, source: "hunter-discover", all: true/);
    expect(keepRefusal(chosen, { named: false, source: null }, yields)).toMatch(/^2 of those come from hunter-discover/);
    expect(keepRefusal([chosen[2], co('d.io', 'from-fits')], { named: false, source: null }, yields)).toMatch(/^those 2 companies come from 2 sources.*Keep one source at a time: add source: "<name>"/);
    expect(keepRefusal([chosen[2]], { named: false, source: 'base-tokens' }, yields)).toBeNull();
    expect(keepRefusal(chosen, { named: true, source: null }, yields)).toBeNull();
    expect(keepRefusal([chosen[2], co('e.io', 'base-tokens')], { named: false, source: null }, yields)).toBeNull();
  });
  test('the sites of the best source are read first, then the most addresses', () => {
    const kept = [co('h1.io', 'hunter-discover', { hunterEmails: { total: 90 } }), co('f1.io', 'from-fits'), co('t2.io', 'base-tokens', { hunterEmails: { total: 1 } }), co('t1.io', 'base-tokens', { hunterEmails: { total: 5 } })];
    expect(bestSourceFirst(kept, yields).map((c) => c.domain)).toEqual(['t1.io', 't2.io', 'f1.io', 'h1.io']);
  });
  test('a company\'s line says where it came from', () => {
    expect(poolLine(co('a.io', 'hunter-discover', { size: '1-10' }))).toBe('[c-a.io] a.io — a.io — from hunter-discover — 1-10 people — site not read yet');
  });
});

describe('a company read and then passed over is off the road, and counts against its source', () => {
  const read = { siteRead: { alive: true, description: 'A law firm' } };
  const candidates = [co('law.io', 'hunter-discover', { ...read, shortlist: 'passed' }), co('maybe.io', 'hunter-discover', { ...read, shortlist: 'kept' }), co('new.io', 'base-tokens', { shortlist: 'kept' })];
  test('it is not waiting for a score', () => {
    const road = audiencePipeline({ segment: { id: 's1', name: 'A', state: 'approved' }, candidates });
    expect(road.steps.score.toScore).toBe(1);
    expect(stepItems({ candidates }, 'score').map((c) => c.domain)).toEqual(['maybe.io']);
  });
  test('its source\'s record counts it as read and not a fit', () => {
    expect(sourceYield(candidates, [], 's1').get('hunter-discover')).toMatchObject({ scored: 1, fit: 0 });
    expect(sourceYield(candidates, [], 's1').get('base-tokens')).toMatchObject({ scored: 0, fit: 0 });
  });
});

describe('a sign of fit is matched as the seat wrote it', () => {
  const segment = { id: 's1', positiveCriteria: ['Runs a token on Base or Robinhood Chain', 'Has an active community'], negativeCriteria: ['Chain team, fund or infrastructure (goes elsewhere)'], required: [] };
  const filed = (names) => makeProspect({ domain: 'namefi.io', name: 'Namefi', country: 'US', source: 'https://namefi.io', segment, by: 'seat', now: '2026-11-26T00:00:00Z',
    scores: names.map((criterion) => ({ criterion, score: 3, reasoning: 'its own page says so in plain words' })) });
  test('capitals, punctuation and a shortened name all find their sign; a name that could be two signs does not', () => {
    expect(filed(['runs a token on base or robinhood chain.', 'Has an active community']).fit.map((s) => s.criterion)).toEqual(segment.positiveCriteria);
    expect(filed(['Runs a token on Base', 'Has an active']).fit.map((s) => s.criterion)).toEqual(segment.positiveCriteria);
    expect(() => filed(['Runs', 'Has an active community'])).toThrow(/"Runs a token on Base or Robinhood Chain" has no score/);
  });
});

describe('a poor source standing on the shortlist is the next step, before another site is read', () => {
  const segment = { id: 's1', name: 'Token projects', state: 'approved' };
  const scored = Array.from({ length: 20 }, (_, i) => co(`w${i}.io`, 'hunter-discover', { siteRead: { alive: true }, shortlist: 'passed' }));
  const kept = Array.from({ length: 5 }, (_, i) => co(`k${i}.io`, 'hunter-discover', { shortlist: 'kept' }));
  test('the road says so, with the one call that clears it', () => {
    const road = audiencePipeline({ segment, candidates: [...scored, ...kept, co('t.io', 'base-tokens', { shortlist: 'kept' })] });
    expect(road.steps.filter).toMatchObject({ poorKept: 5, poorSource: 'hunter-discover' });
    expect(road.next.words).toBe('FILTER: 5 shortlisted companies come from hunter-discover, a source the record shows to be POOR — pass them over in one call before another site is read (sales/shortlist {segment, from: "kept", source: "hunter-discover", all: true, pass: true, why}), then gather from a source that has given fits');
    expect(pipelineLine(road)).toContain('2 FILTER 6 shortlisted (5 of them unread from hunter-discover, a POOR source), 20 passed over');
  });
  test('with the poor source cleared, the next step is the run that reads what is left', () => {
    const road = audiencePipeline({ segment, candidates: [...scored, co('t.io', 'base-tokens', { shortlist: 'kept' })] });
    expect(road.steps.filter.poorKept).toBe(0);
    expect(road.next).toMatchObject({ id: 'run', from: 'filter', count: 1 });
  });
});

