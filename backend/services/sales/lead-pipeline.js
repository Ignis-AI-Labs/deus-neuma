// THE LEAD PIPELINE — one road from the first search to the first email, the same for every audience
// (Design note, 2026-11-16: […]; and 11-17: […]).
//
//   1 GATHER     a search of the audience's own, the wide net gathered into its pool
//   2 FILTER     the pool narrowed to the most reasonable prospects: a shortlist (the rest passed over)
//   3 VERIFY     each shortlisted company's own site read: alive or dead, what it says, what it publishes
//   4 SCORE      each verified company researched against the audience's signs of fit, and scored
//   5 VALIDATE   each fit confirmed from its own page by the house's screening (a lead run): no list for the operator
//                to read (Design note, 2026-11-21: […])
//   6 CONTACTS   the people at each validated fit, top first (a paid lookup, or the addresses its site publishes)
//   7 LEADS      the top person of each fit filed on the lead list
//   8 OUTREACH   the first email to each lead; then the upkeep (follow-ups, the next one up)
//
// Where every company of an audience stands, counted step by step, and the ONE next step — the
// work closest to a sent email first, so what is already found is worked before more is found. The
// acts hold the order too: only a shortlisted company's site is read, a company is scored only once
// its site was read alive, and people are pulled only at a company scored as a fit. The briefing and
// the desk both read this one function. PURE.

export const STEPS = Object.freeze([
  { id: 'discover', label: 'GATHER', act: 'sales/gather from the source with the best record for this audience (sales/discover looks at Hunter for free first)', does: 'a search of its own for this audience' },
  { id: 'filter', label: 'FILTER', act: 'a lead run screens them (sales/run); sales/shortlist only passes over a POOR source in one call', does: 'narrow the pool to the most reasonable prospects' },
  { id: 'verify', label: 'VERIFY', act: 'a lead run reads them (sales/run)', does: 'read each shortlisted company\'s own site' },
  { id: 'score', label: 'SCORE', act: 'a lead run decides them (sales/run)', does: 'research each verified company against the signs of fit and score it' },
  { id: 'approve', label: 'VALIDATE', act: 'sales/run — a lead run validates every fit waiting, then finds the people and files the leads itself', does: 'confirm each fit from its own page' },
  { id: 'contacts', label: 'CONTACTS', act: 'a lead run finds them (sales/run {from: "validate"})', does: 'pull the people at each fit, top first' },
  { id: 'leads', label: 'LEADS', act: 'a lead run files them (sales/run {from: "validate"})', does: 'file the top person of each fit on the lead list' },
  { id: 'outreach', label: 'OUTREACH', act: 'a lead run writes them (sales/run {from: "write"})', does: 'write the first email to each lead' },
]);
// The desk's own page reads this file too: it imports nothing that reaches the backend (a run's shape pulls in the
// web reader, and with it the build of the desk broke).
import { isPoor } from './shortlist-sources.js';

const WRITTEN = new Set(['contacted', 'replied', 'qualified', 'won', 'lost']);
const REPLIED = new Set(['replied', 'qualified', 'won']);

const hasAddress = (p) => (p.people ?? []).some((x) => x?.email);

// WHAT A RUN PURSUES: a company that matches the audience overall AND meets its FIRST sign, what the audience IS (3 of
// 5 or more). One that matches only on the side signs is scored and never pursued (found 2026-11-21: a product company
// with a community and an allowed country came out "a fit" for an audience of crypto funds — 0, 0, 5, 5).
export const DEFINING_MIN = 3;
export const definingFit = (prospect) => (prospect?.match ?? 0) >= 2 && (prospect.fit?.[0]?.score ?? 0) >= DEFINING_MIN;

// WHAT A RUN CANNOT MOVE IS NOT COUNTED AS WORK LEFT (Design note, 2026-11-26: […]). Measured on the live house the next day: the road said 117 fits waited for a person
// and 65 leads for an email, and every run started for them did nothing — 83 of those fits publish no address and no
// provider holds one, 14 are outside their audience's countries, 37 of the leads were researched and are no match,
// and 24 stand at an address nothing confirms. Each of those RESTS, with its reason, until something changes:
export const SOUGHT_DAYS = 14;
export const UNASKED_DAYS = 3;
/** pure — a fit a run looked for a person at, lately, and found no address: it is reached by hand, and asked again after
 *  two weeks — after three days when no provider with credits could be asked at all (credits come back, a key is attached). */
export const soughtLately = (p, now = Date.now()) => Boolean(p?.sought?.at) && now - Date.parse(p.sought.at) < (p.sought.asked === false ? UNASKED_DAYS : SOUGHT_DAYS) * 86_400_000;
const GENERIC_TLDS = new Set(['io', 'ai', 'co', 'me', 'tv', 'cc', 'gg', 'ly', 'so', 'to', 'fm', 'sh', 'ws', 'is', 'it', 'gl', 'im', 'la', 'vc', 'fi', 'ag', 'st', 'ac', 'am', 'id', 'xyz', 'cx', 'eu', 'bz', 'nu', 'pw', 'tk', 'ms', 'gd', 'mu', 'sc']);
const domainCountry = (domain) => {
  const tld = String(domain ?? '').trim().toLowerCase().split('.').pop();
  return /^[a-z]{2}$/.test(tld) && !GENERIC_TLDS.has(tld) ? (tld === 'uk' ? 'GB' : tld.toUpperCase()) : null;
};
/** pure — a fit known to be in a country its audience does not write to (stated country or country-code TLD). */
export const outsideOf = (p, segment) => {
  const where = p?.country ?? domainCountry(p?.domain);
  return Boolean(where && segment?.countries?.length && !segment.countries.includes(where));
};
const NOT_A_MATCH = /^not a fit for "/;
export const NO_ADDRESS_NOTE = 'its own pages publish no address to write to';
// A lead a run researched and could not write an email for (its page says nothing recent, a check it cannot pass):
// the run says so on the lead, leaves it three days, and it is the sales member's to write by hand meanwhile.
export const NOT_WRITTEN_NOTE = 'a lead run could not write its email';
export const WRITE_AGAIN_DAYS = 3;
/**
 * pure — why a cold lead waits for no email from a run, or null: researched and not a match for its campaign, or its
 * address is unconfirmed and its own pages publish none (read lately). A move to another address starts it anew.
 * @param {{rests?: ?object, touches?: object[]}} lead - `rests` as the desk's list carries it, else read from its touches
 * @returns {?{why: 'not-a-match'|'no-address'|'by-hand', words: string}} by-hand: a run could not write it — the seat's to write
 */
export const leadRests = (lead, now = Date.now()) => {
  if (lead?.rests !== undefined) return lead.rests;
  const touches = lead?.touches ?? [];
  const since = touches.slice(touches.findLastIndex((t) => t.contactFrom && !t.mergedFrom) + 1);
  const no = since.findLast((t) => NOT_A_MATCH.test(String(t.note ?? '')));
  if (no) return { why: 'not-a-match', words: String(no.note).slice(0, 240) };
  const looked = since.findLast((t) => String(t.note ?? '').startsWith(NO_ADDRESS_NOTE));
  if (looked && now - Date.parse(looked.at) < SOUGHT_DAYS * 86_400_000) return { why: 'no-address', words: String(looked.note).slice(0, 240) };
  const unwritten = since.findLast((t) => String(t.note ?? '').startsWith(NOT_WRITTEN_NOTE));
  return unwritten && now - Date.parse(unwritten.at) < WRITE_AGAIN_DAYS * 86_400_000 ? { why: 'by-hand', words: String(unwritten.note).slice(0, 240) } : null;
};

/**
 * Where one audience stands on the road, step by step, and its next step. Pure.
 * @param {{segment: object, candidates?: object[], prospects?: object[], leads?: object[], searches?: object[], held?: Map<string, object[]>}} state
 *   candidates/prospects/searches of this audience; leads: the whole lead list (matched by id); held: people pulled, by company
 */
export const audiencePipeline = ({ segment, candidates = [], prospects = [], leads = [], searches = [], held = new Map(), drafts = [], now = Date.now() }) => {
  const live = prospects.filter((p) => p.stage !== 'dropped');
  const scoredDomains = new Set(prospects.map((p) => p.domain));
  // A company the house already scored under ANOTHER audience (it was moved there, or gathered for both) is decided:
  // no run reads it again for this one. Counted here it was phantom work — live, 2026-11-27, the road told the seat
  // […] for an audience whose run then screened none.
  const waiting = candidates.filter((c) => !scoredDomains.has(c.domain) && c.state !== 'scored');
  const unsorted = waiting.filter((c) => !c.shortlist && !c.siteRead);
  const unread = waiting.filter((c) => c.shortlist === 'kept' && !c.siteRead);
  // A company read and then passed over (a plain non-fit on its own page) is off the road, not waiting for a score.
  const toScore = waiting.filter((c) => c.siteRead?.alive && c.shortlist !== 'passed');
  const fits = live.filter((p) => p.match >= 2);
  const peopleAt = (p) => hasAddress(p) || (held.get(p.domain) ?? []).length > 0;
  // A fit nobody can be found at (asked lately) or outside its audience's countries rests: no run can move it.
  // …and so does a fit on the side signs alone: no run pursues it (definingFit), so it is not work either. Counted as
  // work it was phantom: on a copy of the live records every run ended and ten such companies still read "find people".
  const sideOnly = fits.filter((p) => p.stage === 'found' && !definingFit(p));
  const outside = fits.filter((p) => p.stage === 'found' && definingFit(p) && outsideOf(p, segment));
  const byHand = fits.filter((p) => p.stage === 'found' && definingFit(p) && !outsideOf(p, segment) && soughtLately(p, now));
  const rests = new Set([...sideOnly, ...outside, ...byHand].map((p) => p.id));
  const noPeople = fits.filter((p) => p.stage === 'found' && !peopleAt(p) && !rests.has(p.id));
  // A source the record shows to be poor, standing on the shortlist unread, is cleared before one more site is read.
  const fitAt = new Map(prospects.map((p) => [p.domain, p.match >= 2]));
  const yields = new Map();
  for (const c of candidates) {
    const row = yields.get(c.source) ?? { scored: 0, fit: 0 };
    if (fitAt.has(c.domain)) { row.scored += 1; if (fitAt.get(c.domain)) row.fit += 1; } else if (c.siteRead?.alive && c.shortlist === 'passed') row.scored += 1;
    yields.set(c.source, row);
  }
  const poorKept = unread.filter((c) => isPoor(yields.get(c.source)));
  const poorSource = poorKept[0]?.source ?? null;
  const toFile = fits.filter((p) => p.stage === 'found' && peopleAt(p) && !rests.has(p.id));
  const onList = fits.filter((p) => p.stage === 'promoted');
  const byId = new Map(leads.map((l) => [l.id, l]));
  const leadOf = (p) => byId.get(p.leadId) ?? null;
  // An email staged for the operator's review is written: it waits on them, not on the seat.
  const staged = new Set(drafts.filter((d) => d.state === 'waiting').flatMap((d) => d.to ?? []).map((a) => String(a).toLowerCase()));
  const open = onList.filter((p) => { const l = leadOf(p); return l && !WRITTEN.has(l.status) && l.contact; });
  const unstaged = open.filter((p) => !staged.has(String(leadOf(p).contact).toLowerCase()));
  const resting = (why) => unstaged.filter((p) => leadRests(leadOf(p), now)?.why === why).length;
  const unwritten = unstaged.filter((p) => !leadRests(leadOf(p), now));
  const steps = {
    // Companies gathered before searches were kept on record were found by one all the same.
    discover: { searches: searches.length, gathered: candidates.length, due: searches.length || candidates.length ? 0 : 1 },
    filter: { kept: candidates.filter((c) => c.shortlist === 'kept').length, passed: candidates.filter((c) => c.shortlist === 'passed').length, unsorted: unsorted.length, due: unsorted.length, poorKept: poorKept.length, poorSource },
    verify: { unread: unread.length, alive: candidates.filter((c) => c.siteRead?.alive).length, dead: candidates.filter((c) => c.siteRead && !c.siteRead.alive).length, due: unread.length },
    score: { toScore: toScore.length, strong: live.filter((p) => p.match === 3).length, weak: live.filter((p) => p.match === 2).length, none: live.filter((p) => p.match === 1).length, due: toScore.length },
    contacts: { fits: fits.length, withPeople: fits.filter((p) => p.stage !== 'found' || peopleAt(p)).length, due: noPeople.length, toFind: noPeople.filter((p) => p.listApproved).length, byHand: byHand.length, outside: outside.length, sideOnly: sideOnly.length },
    leads: { toFile: toFile.length, leads: onList.length, due: toFile.length },
    approve: { waiting: fits.filter((p) => !p.listApproved).length, approved: fits.filter((p) => p.listApproved).length, due: fits.filter((p) => !p.listApproved && p.stage === 'found' && !rests.has(p.id)).length },
    outreach: { unwritten: unwritten.length, notMatch: resting('not-a-match'), noAddress: resting('no-address'), byHand: resting('by-hand'), staged: open.length - unstaged.length, written: onList.filter((p) => WRITTEN.has(leadOf(p)?.status)).length, replied: onList.filter((p) => REPLIED.has(leadOf(p)?.status)).length, due: unwritten.length },
  };
  const next = segment.state === 'draft' ? { id: 'pitch', words: 'its pitch waits for the operator\'s approval — nothing runs until then' }
    : segment.state !== 'approved' ? null
      : nextStep(steps, segment);
  return { segment, steps, next };
};

// pure — THE ONE NEXT STEP, AND THERE IS ONE ROAD (Design note, 2026-11-26: […]). A lead run does every step from reading a site to a staged first email, so the next step is
// the ONE run that covers everything due: it starts at the earliest stage that holds work and does every stage after.
// Measured that day on the live house: 1,103 shortlisted sites unread and 513 read and undecided, while this step sent
// the seat to read and score them by hand, one act a company. Only what a run cannot do is named as hand work: a POOR
// source to pass over, and a search when nothing waits.
const nextStep = (steps, segment) => {
  const n = (v) => v.toLocaleString('en-US');
  const run = (from) => `sales/run {segment: "${segment.id}"${from === 'filter' ? '' : `, from: "${from}"`}}`;
  if (steps.filter.poorKept > 0) return { id: 'filter', count: steps.filter.poorKept, words: `FILTER: ${n(steps.filter.poorKept)} shortlisted companies come from ${steps.filter.poorSource}, a source the record shows to be POOR — pass them over in one call before another site is read (sales/shortlist {segment, from: "kept", source: "${steps.filter.poorSource}", all: true, pass: true, why}), then gather from a source that has given fits` };
  const screen = steps.filter.unsorted + steps.verify.unread + steps.score.toScore;
  const people = steps.contacts.due + steps.leads.toFile; // every fit not yet a lead
  const write = steps.outreach.unwritten;
  const said = [screen ? `${n(screen)} compan${screen === 1 ? 'y waits' : 'ies wait'} to be read and decided` : null, people ? `${n(people)} fit${people === 1 ? ' waits' : 's wait'} for a person and a confirmed address` : null, write ? `${n(write)} lead${write === 1 ? ' waits' : 's wait'} for a first email` : null].filter(Boolean).join(', ');
  if (screen) return { id: 'run', from: 'filter', count: screen + people + write, words: `START A LEAD RUN — ${said}: ${run('filter')} does all of it, start to staged email. Do none of it by hand` };
  if (people) return { id: 'run', from: 'validate', count: people + write, words: `START A LEAD RUN — ${said}: ${run('validate')} does all of it. Do none of it by hand` };
  if (write) return { id: 'run', from: 'write', count: write, words: `START A LEAD RUN — ${said}: ${run('write')} writes them and stages each for your operator. Do none of it by hand` };
  // What a run tried and could not write is the one thing left to the hand, said with why on each lead.
  if (steps.outreach.byHand > 0) return { id: 'write', count: steps.outreach.byHand, words: `WRITE BY HAND: ${n(steps.outreach.byHand)} lead${steps.outreach.byHand === 1 ? '' : 's'} a lead run researched and could not write an email for — each says why on its record (sales/pool {view: "leads"}); write each yourself (sales/research, then sales/draft-email), or close it` };
  const first = steps.discover.due > 0;
  return { id: 'discover', count: 1, words: `GATHER: ${first ? 'this audience has no search of its own yet' : 'every company found so far is worked — search again, wider or another way'} (${STEPS[0].act}), then start a lead run` };
};

/**
 * EXACTLY WHAT STANDS AT ONE STEP of an audience's road, each thing by its id — what the counts
 * count (Design note, 2026-11-17: […]). Pure.
 * @param {Parameters<typeof audiencePipeline>[0] & {drafts?: object[]}} state - drafts: the outbox's staged emails
 * @param {string} step - a STEPS id
 * @returns {object[]}
 */
export const stepItems = ({ segment = null, candidates = [], prospects = [], leads = [], held = new Map(), drafts = [], now = Date.now() }, step) => {
  const scoredDomains = new Set(prospects.map((p) => p.domain));
  const waiting = candidates.filter((c) => !scoredDomains.has(c.domain) && c.state !== 'scored');
  const live = prospects.filter((p) => p.stage !== 'dropped');
  const fits = live.filter((p) => p.match >= 2);
  const rests = (p) => !definingFit(p) || outsideOf(p, segment) || soughtLately(p, now);
  const activeFits = fits.filter((p) => p.stage === 'found' && !rests(p));
  const peopleOf = (p) => [...(p.people ?? []).filter((x) => x?.email), ...(held.get(p.domain) ?? [])];
  const byId = new Map(leads.map((l) => [l.id, l]));
  const addresses = (c) => Number(c.hunterEmails?.total) || 0;
  switch (step) {
    case 'filter': return waiting.filter((c) => !c.shortlist && !c.siteRead).sort((a, b) => addresses(b) - addresses(a));
    case 'verify': return waiting.filter((c) => c.shortlist === 'kept' && !c.siteRead).sort((a, b) => addresses(b) - addresses(a));
    case 'score': return waiting.filter((c) => c.siteRead?.alive && c.shortlist !== 'passed');
    case 'contacts': return activeFits.filter((p) => !peopleOf(p).length);
    case 'leads': return activeFits.filter((p) => peopleOf(p).length).map((p) => ({ ...p, top: peopleOf(p)[0] }));
    case 'approve': return activeFits.filter((p) => !p.listApproved);
    case 'outreach': {
      // Each lead with the id of the email staged to it, if one waits: staging again replaces that one.
      const draftTo = new Map(drafts.filter((d) => d.state === 'waiting').flatMap((d) => (d.to ?? []).map((a) => [String(a).toLowerCase(), d.id])));
      return fits.filter((p) => p.stage === 'promoted').map((p) => ({ prospect: p, lead: byId.get(p.leadId) ?? null }))
        .filter(({ lead }) => lead && lead.contact && !WRITTEN.has(lead.status) && !leadRests(lead, now))
        .map(({ prospect, lead }) => ({ ...lead, domain: prospect.domain, staged: draftTo.has(String(lead.contact).toLowerCase()), draft: draftTo.get(String(lead.contact).toLowerCase()) ?? null }));
    }
    default: return [];
  }
};

/** The road of one audience in one line, step by step. Pure. */
export const pipelineLine = ({ segment, steps, next }) => {
  const n = (v) => v.toLocaleString('en-US');
  return [
    `[${segment.id}] ${segment.name}`,
    `1 GATHER ${n(steps.discover.gathered)} found (${steps.discover.searches} search${steps.discover.searches === 1 ? '' : 'es'})`,
    `2 FILTER ${n(steps.filter.kept)} shortlisted${steps.filter.poorKept ? ` (${n(steps.filter.poorKept)} of them unread from ${steps.filter.poorSource}, a POOR source)` : ''}, ${n(steps.filter.passed)} passed over, ${n(steps.filter.unsorted)} not filtered`,
    `3 VERIFY ${n(steps.verify.alive)} alive, ${n(steps.verify.dead)} dead, ${n(steps.verify.unread)} shortlisted unread`,
    `4 SCORE ${steps.score.strong} strong, ${steps.score.weak} weak, ${steps.score.none} no fit, ${n(steps.score.toScore)} to score`,
    `5 VALIDATE ${steps.approve.approved} validated${steps.approve.waiting ? `, ${steps.approve.waiting} wait for a lead run` : ''}`,
    `6 CONTACTS people at ${steps.contacts.withPeople} of ${steps.contacts.fits} fits${steps.contacts.byHand ? `, ${steps.contacts.byHand} with nobody to write to (REST: reach by hand)` : ''}${steps.contacts.outside ? `, ${steps.contacts.outside} outside its countries (REST)` : ''}${steps.contacts.sideOnly ? `, ${steps.contacts.sideOnly} a fit on the side signs only (REST: not what the audience is)` : ''}`,
    `7 LEADS ${steps.leads.leads} on the list${steps.leads.toFile ? `, ${steps.leads.toFile} to file` : ''}`,
    `8 OUTREACH ${steps.outreach.written} sent, ${steps.outreach.replied} replied${steps.outreach.staged ? `, ${steps.outreach.staged} staged for the operator's review` : ''}${steps.outreach.unwritten ? `, ${steps.outreach.unwritten} to write` : ''}${steps.outreach.byHand ? `, ${steps.outreach.byHand} to write BY HAND` : ''}${steps.outreach.notMatch ? `, ${steps.outreach.notMatch} researched and not a match (REST)` : ''}${steps.outreach.noAddress ? `, ${steps.outreach.noAddress} with no address anything confirms (REST)` : ''}`,
  ].join(' · ') + (next ? ` — NEXT: ${next.words}` : '');
};

/** What the seat reads first about the road. */
export const PIPELINE_RULE = `THE SCRIPT, IN ORDER — follow it exactly, for every audience:
(1) GATHER companies with a NARROW search (sales/gather; a search matching more than 10,000 keeps nothing) FROM THE SOURCE THAT HAS GIVEN THIS AUDIENCE THE MOST FITS — the record of each source stands below, per audience. No source is the first by habit: Hunter's search is free and wide, and what it brings has fitted far less often than a paid company search that finds an audience by what it IS, so take the source with the best record first, and where an audience has no record yet gather a small batch from each attached source and let the record say.
(2) START A LEAD RUN: sales/run {segment, leads} — the house itself reads every gathered company's site, screens it from its own page, finds the person, confirms one address and files the lead, several companies at once. NEVER do those steps by hand one company at a time while a run can do them.
(3) The run also writes the research card and the first email of each lead it files, from the company's own page, staged for your operator; the ones it says it could not write are yours, and a lead worth more than its page shows (a recent raise, a deal) you may research deeper and stage again.
(4) Answer replies; book calls.
Your own turns go to (1), (3) and (4).
GRADE YOUR OWN WORK: sales/review grades every stage against the written standard, from the records, free — read it after each run and before you call a batch ready, and fix every MUST it names.
KEEPING IT FLOWING IS YOUR JOB: whenever you wake, and when a run or a gather ends, read sales/run {status: true} — it says where EVERY audience stands and its one next step — and do that step for each: start a run where companies wait (several audiences at once), gather where nothing waits (from the source with the best record; a free Base list in one gather with count), and where FEW ARE A FIT read the misses it lists and fix the cause (a narrower gather, or tell your operator the first sign is something no page says) before running that audience again. Never leave an audience idle with companies waiting, and never leave a lead without its research and its first email.
THE ROAD each company walks, whoever walks it: ${STEPS.map((s, i) => `${i + 1} ${s.label} (${s.does})`).join(', ')}. Each audience has a search of its own.
THERE IS ONE ROAD, THE LEAD RUN. Each audience's NEXT (below, and in sales/run {status: true}: the same one step) is ONE call: make it. By hand you do only what a run cannot:
(a) A POOR SOURCE standing on a shortlist (under 5 fits in 100 once 20 were scored) is passed over in one call (sales/shortlist {segment, from: "kept", source, all: true, pass: true, why}); it is never kept wholesale. Narrow the wide net before reading a single site.
(b) A SEARCH when nothing waits: sales/gather from the source with the best record, then the run.
(c) WHAT A RUN LEAVES YOU, named in its lines: an email it could not write (NEXT says WRITE BY HAND, and each lead says why), an email your operator returned, a reply to answer, a follow-up due.
(d) WHAT RESTS IS NOT WORK: a fit a run found nobody to write to at (its own pages publish no address and no provider holds one — it shows where to reach it by hand), a fit outside its audience's countries, a lead researched and not a match. None is counted in NEXT. Do not start a run for them and do not look them up again; a fit with nobody is asked again by itself after two weeks. Tell your operator how many rest and why, once.
Never read sites, score companies, pull people or file leads one at a time. The record decides which way: do it, then tell your operator what you did; do not stop to ask which way. sales/pipeline lists exactly what stands at any step, each thing by its id (every staged email, the leads to write): read it rather than guess.`;
