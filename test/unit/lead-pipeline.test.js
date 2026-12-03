/**
 * THE LEAD PIPELINE (lead-pipeline.js) — Design note, 2026-11-16/17: […]; […]; […].
 * Where an audience's companies stand step by step, its one next step, exactly what stands at each
 * step by id, and the same road on the seat's briefing and the operator's desk. Pure, over the record
 * shapes the house keeps.
 */
import { describe, expect, it } from 'vitest';
import { audiencePipeline, pipelineLine, stepItems, PIPELINE_RULE, STEPS, soughtLately, outsideOf, leadRests, definingFit } from '../../backend/services/sales/lead-pipeline.js';
import { segmentRows, roadSteps } from '../../frontend/app/RelinkShell/company-line/lead-engine-view.js';
import { leadEngineText } from '../../backend/services/sales/sales-briefing.js';
import { screenable } from '../../backend/services/sales/lead-run-shape.js';
import { outboxText, foldOutbox } from '../../backend/services/sales/email-outbox.js';
import { outboxStats } from '../../frontend/app/RelinkShell/company-line/outbox-view.js';

const segment = { id: 's-1', name: 'Umbrae token teams', state: 'approved', countries: ['US'], positiveCriteria: ['Has a token on Base'], targetRole: 'Founder', offer: 'A pool', customerProblem: 'Thin', why: 'x' };
const alive = { alive: true, description: 'A DeFi protocol', emails: [] };
const at = (personal) => ({ personal, generic: 0, total: personal });
const candidates = [
  { domain: 'raw.xyz', name: 'Raw', segmentId: 's-1', hunterEmails: at(9) },
  { domain: 'passed.xyz', name: 'Passed', segmentId: 's-1', shortlist: 'passed' },
  { domain: 'kept.xyz', name: 'Kept', segmentId: 's-1', shortlist: 'kept', hunterEmails: at(4) },
  { domain: 'dead.xyz', name: 'Dead', segmentId: 's-1', shortlist: 'kept', siteRead: { alive: false, why: 'no answer' } },
  { domain: 'live.xyz', name: 'Live', segmentId: 's-1', shortlist: 'kept', siteRead: alive },
  { domain: 'fit.xyz', name: 'Fit', segmentId: 's-1', siteRead: alive },
  { domain: 'lead.xyz', name: 'Lead', segmentId: 's-1', siteRead: alive },
  { domain: 'staged.xyz', name: 'Staged', segmentId: 's-1', siteRead: alive },
];
const scored = (domain, match, extra = {}) => ({ id: `p-${domain}`, segmentId: 's-1', domain, name: domain, match, stage: 'found', fit: [{ criterion: 'Has a token on Base', score: 4, reasoning: 'its page says so' }], people: [], ...extra });
const prospects = [
  scored('fit.xyz', 3),
  scored('lead.xyz', 2, { stage: 'promoted', leadId: 'L1', people: [{ name: 'Ari', role: 'Founder', email: 'ari@lead.xyz' }] }),
  scored('staged.xyz', 3, { stage: 'promoted', leadId: 'L2', people: [{ name: 'Bo', role: 'CEO', email: 'bo@staged.xyz' }] }),
];
const leads = [{ id: 'L1', status: 'cold', contact: 'ari@lead.xyz', name: 'Ari' }, { id: 'L2', status: 'cold', contact: 'bo@staged.xyz', name: 'Bo' }];
const drafts = [{ id: 'd-1', to: ['bo@staged.xyz'], subject: 'Pools', state: 'waiting' }, { id: 'd-0', to: ['old@x.io'], subject: 'Hi', state: 'sent', sentAt: '2026-11-16T10:00:00Z' }];
const state = { segment, candidates, prospects, leads, drafts, searches: [{ segmentId: 's-1', source: 'hunter-discover' }] };

describe('an audience on the road, step by step: gather, filter, verify, score …', () => {
  it('every company counted where it stands', () => {
    expect(STEPS.map((s) => s.label)).toEqual(['GATHER', 'FILTER', 'VERIFY', 'SCORE', 'VALIDATE', 'CONTACTS', 'LEADS', 'OUTREACH']);
    expect(audiencePipeline(state).steps).toEqual({
      discover: { searches: 1, gathered: 8, due: 0 },
      filter: { kept: 3, passed: 1, unsorted: 1, due: 1, poorKept: 0, poorSource: null },
      verify: { unread: 1, alive: 4, dead: 1, due: 1 },
      score: { toScore: 1, strong: 2, weak: 1, none: 0, due: 1 },
      contacts: { fits: 3, withPeople: 2, due: 1, toFind: 0, byHand: 0, outside: 0, sideOnly: 0 },
      leads: { toFile: 0, leads: 2, due: 0 },
      // one fit waits to be validated and is not yet a lead: that is a lead run's work, not the operator's (Design note, 2026-11-21
      approve: { waiting: 3, approved: 0, due: 1 },
      // the email staged for the operator is written: it waits on them, not on the seat
      outreach: { unwritten: 1, notMatch: 0, noAddress: 0, byHand: 0, staged: 1, written: 0, replied: 0, due: 1 },
    });
  });

  // Measured on the live house, 2026-11-27: the road said 117 fits waited for a person and 65 leads for an email, and
  // every run started for them did nothing. What no run can move rests, with its reason, and is not work left.
  it('what a run cannot move is not counted as work left: a fit nobody was found at, one outside its countries, a lead that is no match, a lead with no address', () => {
    const now = Date.parse('2026-11-27T12:00:00Z');
    const validated = (domain, extra = {}) => scored(domain, 3, { listApproved: true, country: 'US', ...extra });
    const more = [
      validated('find.xyz'),                                                              // a run can still look: work left
      validated('hand.xyz', { sought: { at: '2026-11-25T00:00:00Z', why: 'its own pages publish no address; apollo holds nobody there', reach: 'X https://x.com/hand' } }),
      validated('again.xyz', { sought: { at: '2026-11-01T00:00:00Z', why: 'its own pages publish no address' } }), // asked over two weeks ago: asked again
      validated('abroad.xyz', { country: 'IN', people: [{ name: 'Raj', role: 'Partner', email: 'raj@abroad.xyz' }] }),
      validated('nomatch.xyz', { stage: 'promoted', leadId: 'L3' }), validated('noaddr.xyz', { stage: 'promoted', leadId: 'L4' }), validated('movedon.xyz', { stage: 'promoted', leadId: 'L5' }),
    ];
    const cold = (id, contact, touches) => ({ id, status: 'cold', contact, name: id, touches });
    const theirs = [
      cold('L3', 'a@nomatch.xyz', [{ at: '2026-11-20T00:00:00Z', note: 'not a fit for "Pools": a bakery that builds no software product' }]),
      cold('L4', 'b@noaddr.xyz', [{ at: '2026-11-26T00:00:00Z', note: 'its own pages publish no address to write to (read 2026-11-26); <b@noaddr.xyz> stays unconfirmed — reach it by hand, or close it' }]),
      // Looked at, then moved to the address its page publishes: it is work again.
      cold('L5', 'hello@movedon.xyz', [{ at: '2026-11-20T00:00:00Z', note: 'its own pages publish no address to write to (read 2026-11-20)' }, { at: '2026-11-26T00:00:00Z', contactFrom: 'c@movedon.xyz', note: 'moved to a confirmed address: hello@movedon.xyz' }]),
    ];
    const road = audiencePipeline({ ...state, prospects: [...prospects, ...more], leads: [...leads, ...theirs], now });
    expect(road.steps.contacts).toEqual({ fits: 10, withPeople: 6, due: 3, toFind: 2, byHand: 1, outside: 1, sideOnly: 0 }); // fit.xyz (not yet validated), find.xyz, again.xyz
    expect(road.steps.leads).toMatchObject({ toFile: 0, leads: 5 }); // abroad.xyz has a person and is not filed: outside its countries
    expect(road.steps.outreach).toMatchObject({ unwritten: 2, notMatch: 1, noAddress: 1, staged: 1, due: 2 }); // Ari and movedon
    expect(soughtLately(more[1], now)).toBe(true);
    expect(soughtLately(more[2], now)).toBe(false);
    // No provider with credits could be asked: asked again after three days, not two weeks.
    expect(soughtLately({ sought: { at: '2026-11-25T00:00:00Z', asked: false } }, now)).toBe(true);
    expect(soughtLately({ sought: { at: '2026-11-23T00:00:00Z', asked: false } }, now)).toBe(false);
    expect(soughtLately({ sought: { at: '2026-11-23T00:00:00Z', asked: true } }, now)).toBe(true);
    expect(outsideOf(more[3], segment)).toBe(true);
    expect(leadRests(theirs[0], now)).toEqual({ why: 'not-a-match', words: 'not a fit for "Pools": a bakery that builds no software product' });
    expect(leadRests(theirs[1], now)).toMatchObject({ why: 'no-address' });
    expect(leadRests(theirs[1], now + 15 * 86_400_000)).toBeNull(); // two weeks on, its pages are read again
    expect(leadRests(theirs[2], now)).toBeNull();
    expect(leadRests({ rests: { why: 'not-a-match', words: 'as the desk carries it' } })).toEqual({ why: 'not-a-match', words: 'as the desk carries it' });
    // A company the house scored under another audience is decided: it is not "to score" here, and no run is asked for it.
    const elsewhere = audiencePipeline({ segment, candidates: [{ domain: 'theirs.xyz', name: 'Theirs', segmentId: 's-1', siteRead: alive, state: 'scored' }, { domain: 'mine.xyz', name: 'Mine', segmentId: 's-1', siteRead: alive, state: 'waiting' }], prospects: [], leads: [], searches: [{ segmentId: 's-1' }], now });
    expect(elsewhere.steps.score).toMatchObject({ toScore: 1, due: 1 });
    // What a run takes up: a waiting company, not passed over, its site not dead; one from a too-wide search only when the seat kept it.
    const wide = new Set(['wide.xyz', 'keptwide.xyz']);
    const c = (domain, extra = {}) => ({ domain, segmentId: 's-1', state: 'waiting', ...extra });
    expect([c('mine.xyz'), c('theirs.xyz', { state: 'scored' }), c('passed.xyz', { shortlist: 'passed' }), c('dead.xyz', { siteRead: { alive: false } }), c('wide.xyz'), c('keptwide.xyz', { shortlist: 'kept', siteRead: alive }), c('other.xyz', { segmentId: 's-2' })]
      .filter((x) => screenable(x, 's-1', wide)).map((x) => x.domain)).toEqual(['mine.xyz', 'keptwide.xyz']);
    // A lead a run researched and could not write: the seat's to write by hand for three days, then a run tries again.
    const stuck = { id: 'L6', status: 'cold', contact: 'd@stuck.xyz', name: 'L6', touches: [{ at: '2026-11-26T00:00:00Z', note: 'a lead run could not write its email: the research was refused: no research on them yet' }] };
    expect(leadRests(stuck, now)).toMatchObject({ why: 'by-hand' });
    expect(leadRests(stuck, now + 4 * 86_400_000)).toBeNull();
    const hand = audiencePipeline({ segment, candidates: [], prospects: [validated('stuck.xyz', { stage: 'promoted', leadId: 'L6' })], leads: [stuck], searches: [{ segmentId: 's-1' }], now });
    expect(hand.steps.outreach).toMatchObject({ unwritten: 0, byHand: 1, due: 0 });
    expect(hand.next).toMatchObject({ id: 'write', count: 1, words: expect.stringMatching(/^WRITE BY HAND: 1 lead a lead run researched and could not write an email for/) });
    // A fit on the side signs alone (first sign under 3 of 5) is scored and never pursued by a run: it is not "find people".
    const side = audiencePipeline({ segment, candidates: [], prospects: [validated('side.xyz', { match: 2, fit: [{ score: 2 }, { score: 5 }] }), validated('core.xyz', { match: 2, fit: [{ score: 3 }, { score: 4 }] })], leads: [], searches: [{ segmentId: 's-1' }], now });
    expect(side.steps.contacts).toMatchObject({ due: 1, toFind: 1, sideOnly: 1 });
    expect(definingFit({ match: 2, fit: [{ score: 2 }] })).toBe(false);
    expect(definingFit({ match: 2, fit: [{ score: 3 }] })).toBe(true);
    // With only resting work, the next step is not one more run that does nothing.
    const rested = audiencePipeline({ segment, candidates: [], prospects: [more[1], more[3], more[4], more[5]], leads: theirs.slice(0, 2), searches: [{ segmentId: 's-1' }], now });
    expect(rested.next).toMatchObject({ id: 'discover' });
  });

  it('the next step is ONE lead run, started at the earliest stage that holds work; only a search is left to the hand', () => {
    const next = (over) => audiencePipeline({ ...state, ...over }).next;
    // ONE ROAD (Design note, 2026-11-26: the next step is the one lead run that covers everything due, from the earliest
    // stage that holds work. Nothing is named to be done by hand, one company at a time.
    expect(next({})).toMatchObject({ id: 'run', from: 'filter' });
    expect(next({}).words).toMatch(/^START A LEAD RUN — .*: sales\/run \{segment: "s-1"\} does all of it, start to staged email\. Do none of it by hand$/);
    const done = { leads: leads.map((l) => ({ ...l, status: 'contacted' })) };
    const scoredAll = { ...done, candidates: [] };
    expect(next(scoredAll)).toMatchObject({ id: 'run', from: 'validate', count: 1 });
    expect(next(scoredAll).words).toContain('sales/run {segment: "s-1", from: "validate"}');
    expect(next({ candidates: [], prospects: prospects.filter((p) => p.stage === 'promoted') })).toMatchObject({ id: 'run', from: 'write', count: 1 });
    expect(next({ ...done, prospects: [] })).toMatchObject({ id: 'run', from: 'filter' });
    expect(next({ ...done, prospects: [], candidates: [candidates[1]] }).words).toMatch(/^GATHER: every company found so far is worked — search again/);
    expect(next({ prospects: [], leads: [], candidates: [], searches: [] }).words).toMatch(/^GATHER: this audience has no search of its own yet/);
    expect(audiencePipeline({ segment: { ...segment, state: 'draft' }, candidates }).next.words).toMatch(/pitch waits for the operator's approval/);
  });

  it('exactly what stands at each step, by id — the companies to filter (most addresses first), the fits to file with their top person, the leads to write and which have an email staged', () => {
    expect(stepItems(state, 'filter').map((c) => c.domain)).toEqual(['raw.xyz']);
    expect(stepItems(state, 'verify').map((c) => c.domain)).toEqual(['kept.xyz']);
    expect(stepItems(state, 'score').map((c) => c.domain)).toEqual(['live.xyz']);
    expect(stepItems(state, 'contacts').map((p) => p.id)).toEqual(['p-fit.xyz']);
    const held = new Map([['fit.xyz', [{ name: 'Cy', role: 'Founder', email: 'cy@fit.xyz', sourceUrl: 'https://fit.xyz/team' }]]]);
    expect(stepItems({ ...state, held }, 'leads')).toMatchObject([{ id: 'p-fit.xyz', top: { name: 'Cy', email: 'cy@fit.xyz' } }]);
    expect(stepItems(state, 'outreach').map((l) => [l.id, l.domain, l.staged, l.draft])).toEqual([['L1', 'lead.xyz', false, null], ['L2', 'staged.xyz', true, 'd-1']]);
  });
});

describe('the same road on the seat\'s briefing and the operator\'s desk', () => {
  it('the briefing states the rule (filter before a site is read, score what was read, sales/pipeline to see by id) and each audience on one line', () => {
    // The script stands first (Design note, 2026-11-21: gather narrow, start a lead run, then the research and the email.
    expect(PIPELINE_RULE).toMatch(/^THE SCRIPT, IN ORDER — follow it exactly, for every audience:\n\(1\) GATHER companies with a NARROW search/);
    // No source is first by habit (Design note, 2026-11-21: […]): the best record for the audience goes first.
    expect(PIPELINE_RULE).toContain('FROM THE SOURCE THAT HAS GIVEN THIS AUDIENCE THE MOST FITS');
    expect(PIPELINE_RULE).toContain('No source is the first by habit');
    expect(STEPS[0].act).toBe('sales/gather from the source with the best record for this audience (sales/discover looks at Hunter for free first)');
    expect(PIPELINE_RULE).toContain('(2) START A LEAD RUN: sales/run {segment, leads}');
    expect(PIPELINE_RULE).toContain('NEVER do those steps by hand one company at a time while a run can do them');
    expect(PIPELINE_RULE).toMatch(/THE ROAD each company walks, whoever walks it: 1 GATHER/);
    expect(PIPELINE_RULE).toContain('Narrow the wide net before reading a single site');
    // ONE ROAD (Design note, 2026-11-26: […]): the
    // run does the work; the hand does only what a run cannot.
    expect(PIPELINE_RULE).toContain('\nTHERE IS ONE ROAD, THE LEAD RUN.');
    for (const part of ['(a) A POOR SOURCE standing on a shortlist', '(b) A SEARCH when nothing waits', '(c) WHAT A RUN LEAVES YOU']) expect(PIPELINE_RULE).toContain(`\n${part}`);
    expect(PIPELINE_RULE).toContain('it is never kept wholesale');
    expect(PIPELINE_RULE).toContain('Never read sites, score companies, pull people or file leads one at a time');
    expect(PIPELINE_RULE).toContain('do not stop to ask which way');
    expect(PIPELINE_RULE).not.toMatch(/WHEN YOU FILTER BY HAND|is scored with sales\/prospect/);
    expect(PIPELINE_RULE).toContain('sales/pipeline lists exactly what stands at any step');
    const text = leadEngineText({ segments: [segment], prospects, leads, suppressions: [], candidates, outbox: { review: true, drafts }, now: Date.parse('2026-11-17T00:00:00Z') });
    expect(text).toContain('- [s-1] Umbrae token teams · 1 GATHER 8 found (0 searches) · 2 FILTER 3 shortlisted, 1 passed over, 1 not filtered · 3 VERIFY 4 alive, 1 dead, 1 shortlisted unread · 4 SCORE 2 strong, 1 weak, 0 no fit, 1 to score · 5 VALIDATE 0 validated, 3 wait for a lead run · 6 CONTACTS people at 2 of 3 fits · 7 LEADS 2 on the list · 8 OUTREACH 0 sent, 0 replied, 1 staged for the operator\'s review, 1 to write — NEXT: START A LEAD RUN — ');
  });

  it('the briefing never hides staged emails: past eight, it says how many more and where the whole list is', () => {
    const many = Array.from({ length: 24 }, (_, i) => ({ id: `d-${i}`, to: [`p${i}@x.io`], subject: 's', state: 'waiting' }));
    expect(outboxText({ review: true, drafts: many })).toContain('; and 16 more) — sales/pipeline {step: "outbox"} lists every one, whole.');
  });

  it('the seat changes its own staged email in place (Design note, 2026-11-17: a revision replaces the waiting or returned one, a withdrawn one never goes', () => {
    const draft = (to, subject) => ({ to: [to], subject, text: 'words', by: 'cro' });
    const { drafts } = foldOutbox([
      { type: 'staged', id: 'm-1', draft: draft('a@x.io', 'First') },
      { type: 'revised', id: 'm-1', draft: draft('a@x.io', 'Second') },
      { type: 'staged', id: 'm-2', draft: draft('b@x.io', 'Hello') },
      { type: 'returned', id: 'm-2', note: 'warmer' },
      { type: 'revised', id: 'm-2', draft: draft('c@x.io', 'Hello, Cy') },
      { type: 'staged', id: 'm-3', draft: draft('d@x.io', 'Gone') },
      { type: 'withdrawn', id: 'm-3', why: 'not a fit' },
      { type: 'revised', id: 'm-3', draft: draft('d@x.io', 'Back?') },
    ]);
    expect(drafts.map((d) => [d.id, d.to[0], d.subject, d.state, d.revised ?? 0, d.note ?? d.why ?? null])).toEqual([
      ['m-3', 'd@x.io', 'Gone', 'withdrawn', 0, 'not a fit'], ['m-2', 'c@x.io', 'Hello, Cy', 'waiting', 1, null], ['m-1', 'a@x.io', 'Second', 'waiting', 1, null],
    ]);
    expect(outboxText({ review: true, drafts })).toContain('To change one, stage it again: it REPLACES the waiting email in place (same id, checked again) — the operator never has to return it first. sales/withdraw-email takes one back.');
  });

  it('an uncertain outbox event leaves nothing waiting to resend and says maybe sent', () => {
    const box = foldOutbox([
      { type: 'staged', id: 'm-u', draft: { to: ['uma@x.io'], subject: 'Hello', text: 'words', by: 'cro' } },
      { type: 'uncertain', id: 'm-u', from: 'sales@x.io', at: '2026-11-17T00:00:00.000Z' },
      { type: 'edited', id: 'm-u', subject: 'A blind retry' },
    ]);
    expect(box.drafts[0]).toMatchObject({ id: 'm-u', state: 'uncertain', subject: 'Hello' });
    expect(outboxText(box)).toMatch(/MAYBE SENT \[m-u\][\s\S]*do not resend this draft/);
    expect(outboxStats(box.drafts)).toContainEqual({ text: '1 MAYBE SENT', tone: 'alert' });
  });

  it('the desk draws the eight steps, the next one lit, the operator\'s own marked (the emails to review — no list to approve)', () => {
    const [row] = segmentRows({ segments: [segment], prospects, candidates, leads, searches: [], pulled: ['fit.xyz'], outbox: { drafts } });
    expect(pipelineLine(row.road)).toContain('6 CONTACTS people at 3 of 3 fits');
    expect(row.listableIds).toEqual(['p-fit.xyz', 'p-lead.xyz', 'p-staged.xyz']);
    expect(row.listable).toBe(row.listableIds.length);
    const drawn = roadSteps(row.road);
    expect(drawn.map((s) => [s.label, s.next, Boolean(s.you)])).toEqual([
      ['GATHER', false, false], ['FILTER', false, false], ['VERIFY', true, false], ['SCORE', false, false], ['VALIDATE', false, false],
      ['CONTACTS', false, false], ['LEADS', false, false], ['OUTREACH', false, true],
    ]);
    expect(drawn[1].words).toBe('3 SHORTLISTED · 1 PASSED · 1 TO FILTER');
    expect(drawn[7].words).toBe('0 SENT · 0 REPLIED · 1 FOR YOUR REVIEW · 1 TO WRITE');
  });

  it('the approval ids are exactly the eligible companies, never the whole displayed pool', () => {
    const extra = [
      scored('none.xyz', 1), scored('dropped.xyz', 3, { stage: 'dropped' }),
      scored('listed.xyz', 3, { listApproved: true }), scored('foreign.xyz', 3, { segmentId: 's-2' }),
    ];
    const [row] = segmentRows({ segments: [segment], prospects: [...prospects, ...extra] });
    expect(row.pool.map((p) => p.id)).toContain('p-none.xyz');
    expect(row.listableIds).toEqual(['p-fit.xyz', 'p-lead.xyz', 'p-staged.xyz']);
    expect(segmentRows({ segments: [{ ...segment, state: 'draft' }], prospects }).every((r) => r.listableIds.length === 0)).toBe(true);
  });
});
