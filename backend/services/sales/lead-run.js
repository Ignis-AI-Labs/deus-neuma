// THE LEAD RUN — the pipeline from a gathered company to a lead with a confirmed address, run as a machine job
// (lead-run-shape.js says why, and holds the pure parts). One run works ONE audience toward a number of leads:
//
//   0 VALIDATE  first, everything already waiting: every company scored a fit that no screening has confirmed — for
//               EVERY approved audience of the house, not only the one being worked (Design note, 2026-11-21: […]).
//               Each is read again and screened from its own page: it HOLDS (onto the approved list, with what it is
//               and where it is on record), it is OUT (taken off, with why; its people stay in the contact book), it
//               belongs to another audience (moved), or its page could not be read (left exactly as it stood).
//   then, for each company not yet worked (the ones already read and kept first), several at once:
//     1 READ     its own site (company-reader.js). Dead or unreadable: said, and left.
//     2 SCREEN   one question to the house's model, answered from the page alone; what the audience REQUIRES and what
//                the company IS are proved from the page's own sentences. Filed through sales/prospect — the seat's
//                own act, with every check it makes. A company that is no fit here and fits ANOTHER audience of the
//                house is moved to that audience and screened there, in this same run.
//     3 PEOPLE   at a fit: the addresses on its own pages, then the attached provider (sales/contacts, under the
//                operator's spending rule). The person to write to first is chosen by rule (firstToWrite).
//     4 CONFIRM  the address is confirmed by a checker before it counts — one confirmed address a company.
//     5 FILE     the lead, through sales/lead.
//
// Nothing is emailed: a run ends with leads, cold, each with a confirmed address. Research and the email are the
// seat's next step on each. A run is the seat's work done by the house: every record names the seat as its author.
// impure (the network, the model, the house's records). One run a house at a time; STOP ends it after the companies
// in flight.
import { createLogger } from '../logger.js';
import { createStreamRequest, consumeStream } from '../llm-provider.js';
import { resolveNeumaRoute } from '../neuma-route-resolver.js';
import { withLineKind, lineWidth } from '../substrate-lease.js';
import { croDesignation } from '../revenue/cro-designation.js';
import { notifyOperator } from '../notification-bus.js';
import { tellRunWatch } from './lead-run-watch.js';
import { signalWake } from '../house-clock/wake-signal.js';
import { KIND, STANDING } from '../../../core/runtime/notification-record.js';
import { noteRunStarted, noteRunLine, noteRunEnded } from './lead-run-record.js';
import { readSitePages, guardedPage, describedAs } from './company-reader.js';
import { renderedPage } from './rendered-page.js';
import { readCause, passes, LEFT_FILTER, followsMove } from './site-signs.js';
import { aloneIn } from './lead-run-claims.js';
import { startOf, stageTakes, stageName } from './lead-run-stages.js';
import { extractTitle } from '../html-to-text.js';
import { isFundingCampaign } from './company-entity.js';
import { addCandidates, readCandidates, readProspects, readSegments, readCampaigns, readSearches, noteSites, noteShortlist, moveCandidate, listScreened, noteProspectCountry, settleProspect, handProspect, rescoreProspect } from './sales-store.js';
import { makeProspect } from './prospect-shape.js';
import { requiredState } from './required-signs.js';
import { leadLedgerFor } from '../leads/lead-ledger.js';
import { readResearch } from './research-store.js';
import { readContactLookups } from './sales-store.js';
import { makeLeadStep } from './lead-run-people.js';
import { rescueAddresses } from './lead-run-rescue.js';
import { findPublishedAddress } from './own-page-address.js';
import { soughtLately } from './lead-pipeline.js';
import { runProviders, providersWords } from './provider-credits.js';
import { wideFinds } from './wide-search.js';
import { refillPlan, refillGatherWithinCredits } from './lead-run-refill.js';
import { makeWriter } from './lead-run-write.js';
import { readLegalPages } from './where-pages.js';
import { neverSign } from './never-countries.js';
import { readNeverList } from '../legal/never-list.js';
import { wakeClo } from '../legal/clo-wake.js';
import { pageWords, screenMessages, whereMessages, readWhere, readAnswer, filingOf, recordWords, runWords, definingFit, belongsElsewhere, sourceYield, screenable, sound, signWords, leanOf, sentenceWith, whereScored, queueWords, DEFINING_MIN, TEXT_MAX } from './lead-run-shape.js';

const log = createLogger('LeadRun');
export const RUN_MAX = 1000;
export const RUN_WIDTH = 4;       // companies worked at once
// A POOL THAT HAS RUN THIN IS LEFT (found 2026-11-21: a run read 921 companies for 17 fits, forty minutes, because
// nothing told it to stop): once this many have been screened in a row with almost no fit, the rest are not read.
const THIN_AFTER = 150, THIN_FITS = 2; // companies screened in a row, with no more fits than this
const LOOK_FACTOR = 12;           // at most this many companies looked at per lead asked for
const THIN_PAGE = 40;           // fewer characters than this of its own words (body, title, description), and a page says nothing to screen
const runs = new Map();           // house → audience → its run (running, or the last one finished)
const ofHouse = (wallet) => [...(runs.get(String(wallet).toLowerCase())?.values() ?? [])];
// SEVERAL RUNS AT ONCE (Design note, 2026-11-21: […]): one an audience, and as many as the model answers at once less the one kept for the operator's
// own chat (substrate-line.js keeps that place whatever runs here).
export const runRoom = () => Math.max(1, lineWidth() - 1);

const emptyCounts = () => ({ checked: 0, held: 0, out: 0, left: 0, looked: 0, dead: 0, screened: 0, fit: 0, weak: 0, nofit: 0, moved: 0, unclear: 0, people: 0, noAddress: 0, leads: 0, countryOpen: 0, spentStop: null });
const view = (run) => (run ? { id: run.id, segmentId: run.segmentId, segment: run.segment, want: run.want, credits: run.credits ?? null, spent: run.spent ?? 0, active: run.active, startedAt: run.startedAt, endedAt: run.endedAt ?? null, stopped: run.stopped, from: run.from, counts: { ...run.counts }, words: runWords(run.counts), last: run.lines.slice(-60), ended: run.ended ?? null } : null);
const spendOfRun = async (wallet, run) => {
  const lookups = (await readContactLookups(wallet)).filter((l) => String(l.at) >= run.startedAt);
  run.spent = Math.round(lookups.filter((l) => run.domains.has(l.domain)).reduce((n, l) => n + (Number.isFinite(Number(l.spent)) ? Number(l.spent) : 1), 0) * 10) / 10;
  return { spent: run.spent, lookups };
};

/** Every run standing for a house — the working ones first, then the last finished of each audience, newest first. */
export const leadRunsOf = (wallet) => ofHouse(wallet).sort((a, b) => Number(b.active) - Number(a.active) || String(b.startedAt).localeCompare(String(a.startedAt))).map(view);
/** The one to show when one is asked for: the newest working, else the newest ended. */
export const leadRunOf = (wallet) => leadRunsOf(wallet)[0] ?? null;

/**
 * Clear a finished run off the desk (one by its id, or every finished one). Only the desk's copy goes: the run's
 * record stays whole on disk (lead-run-record.js). A working run is never cleared. Returns how many were cleared.
 */
export const clearLeadRun = (wallet, id = null) => {
  const mine = runs.get(String(wallet).toLowerCase());
  let cleared = 0;
  for (const [audience, run] of mine ?? []) if (!run.active && (!id || run.id === id)) { mine.delete(audience); cleared += 1; }
  return cleared;
};

/** Stop one run (by its id), or every run of the house, after the companies in flight. False when none was working. */
export const stopLeadRun = (wallet, id = null) => {
  const going = ofHouse(wallet).filter((r) => r.active && (!id || r.id === id));
  for (const run of going) { run.stopped = true; run.abort.abort(); }
  return going.length > 0;
};

// impure — the house's model, asked once, on the seat's own route (read once a lane), taking its place in the line as a member's work.
const routes = new Map();
// A SCREENING ASKED TWICE GIVES THE SAME ANSWER (Design note, 2026-11-22: […]): no
// chance in the choosing of words (temperature 0) and a fixed seed, so a company's verdict moves only when its page or
// the audience does. The writer alone asks for more room, and only when an answer of its was refused.
const askModel = (lane, messages, signal, { temperature = 0, seed = 1 } = {}) => withLineKind('member', async () => {
  if (!routes.has(lane)) routes.set(lane, resolveNeumaRoute(lane, null));
  const route = await routes.get(lane).catch((err) => { routes.delete(lane); throw err; });
  const stream = await createStreamRequest(messages.map((m) => ({ ...m, content: sound(m.content) })), { route, temperature, seed, maxTokens: 900, noThink: true, signal });
  return consumeStream(stream, () => {}, { signal });
});

/**
 * Start a run. Refused in words when the audience may not be worked, the seat is empty, or one already runs.
 * @param {string} wallet
 * @param {{segmentId: string, want?: number, screenOnly?: boolean, credits?: ?number, from?: string, also?: string[]}} ask - credits: the most
 *   lookup and check credits THIS run may spend (beside the operator's monthly rule); reached, it stops looking people up.
 *   from: the stage it starts at (lead-run-stages.js); also: at EMAILS, the other audiences whose waiting leads it writes too
 * @param {{intents: object[], fetchPage?: Function, render?: ?Function, ask?: Function, width?: number, by?: string}} deps - intents: the
 *   seat's own acts (sales/prospect, sales/contacts, sales/lead), handed in by the caller so this file imports no act; render: a
 *   page a browser must draw (rendered-page.js) — by default only when the run reads the web itself (a caller serving its own pages
 *   draws none unless it hands a renderer too)
 * @returns {Promise<{ok: true, run: object, done: Promise<object>} | {ok: false, reason: string}>}
 */
export const startLeadRun = async (wallet, { segmentId, want = 100, screenOnly = false, credits = null, only = null, refill = false, from = null, also = [] }, { intents, fetchPage = guardedPage, render = fetchPage === guardedPage ? renderedPage : null, ask = askModel, width = RUN_WIDTH } = {}) => {
  const house = String(wallet).toLowerCase();
  const officer = await croDesignation.getOfficer(wallet).catch(() => null);
  if (!officer?.laneId) return { ok: false, reason: 'no one is seated as the sales member: a run files as the seat, and the seat is empty' };
  const segments = await readSegments(wallet);
  const segment = segments.find((s) => s.id === String(segmentId ?? '').trim());
  if (!segment) return { ok: false, reason: 'that is not one of this house\'s audiences' };
  // An audience TEST screens the operator's own examples and nothing else: it is how an audience is checked BEFORE it is approved.
  if (segment.state !== 'approved' && !only) return { ok: false, reason: `"${segment.name}" is ${segment.state}, not approved — the operator approves an audience before a run works it` };
  if (runs.get(house)?.get(segment.id)?.active) return { ok: false, reason: `a lead run is already working "${segment.name}" — stop it, or wait for it to finish; another audience can run beside it` };
  const working = ofHouse(wallet).filter((r) => r.active).length;
  if (working >= runRoom()) return { ok: false, reason: `${working} lead run(s) are working, and that is every place your model has for them (it answers ${lineWidth()} at once; one is kept for your own chat) — stop one, or wait for one to finish` };
  const number = Math.min(Math.max(parseInt(want, 10) || 100, 1), RUN_MAX);
  const act = (name) => intents.find((i) => i.name === name);
  if (!act('sales/prospect') || !act('sales/contacts') || !act('sales/lead')) return { ok: false, reason: 'the run was not handed the seat\'s acts' };
  // screenOnly: read and screen, and stop there — no lookup, no check, no lead: nothing that spends a credit.
  const parsedCredits = credits !== null && credits !== undefined && credits !== '' && Number.isFinite(Number(credits)) && Number(credits) >= 0 ? Math.floor(Number(credits)) : null;
  const run = { id: `run-${Date.now().toString(36)}`, segmentId: segment.id, segment: segment.name, want: number, screenOnly: Boolean(screenOnly) || Boolean(only), from: startOf(from, refill === true), also: Array.isArray(also) ? also.map(String).slice(0, 40) : [], only: Array.isArray(only) && only.length ? new Set(only) : null, credits: parsedCredits, active: true, stopped: false, startedAt: new Date().toISOString(), counts: emptyCounts(), lines: [], domains: new Set(), abort: new AbortController() };
  if (!runs.has(house)) runs.set(house, new Map());
  runs.get(house).set(segment.id, run);
  const connection = { walletAddress: wallet, companion: { neumaId: officer.laneId, name: officer.laneId } };
  // The desk shows the last lines; EVERY line is kept on the run's record (lead-run-record.js).
  const say = (line) => { const at = new Date().toISOString(); run.lines.push(`${at.slice(11, 19)} ${line}`); if (run.lines.length > 200) run.lines.shift(); noteRunLine(wallet, run.id, line, at); };
  noteRunStarted(wallet, run, officer.laneId);
  const done = work({ wallet, run, segment, segments, connection, act, fetchPage, render, ask, width, say })
    .catch((err) => { run.ended = `it failed: ${err.message}`; log.error('A lead run failed', { run: run.id, error: err.message }); })
    .then(async () => {
      run.active = false;
      run.endedAt = new Date().toISOString();
      run.ended ??= run.stopped ? 'stopped' : !stageTakes(run.from).screen ? `it worked what waited at ${stageName(run.from)} and after it` : run.thin && run.counts.leads < run.want ? `the companies left are not this audience: only ${run.thin.fits} of the last ${THIN_AFTER} screened were a fit, so it stopped rather than read ${run.thin.left + (run.waiting ?? 0)} more like them — gather narrower for this audience, then run it again` : run.counts.leads >= run.want ? 'it reached the number asked for' : run.counts.spentStop ? `the spending rule stopped the lookups: ${run.counts.spentStop}` : run.waiting > 0 ? `it looked at ${run.counts.looked} companies, the most one run looks at for ${run.want} lead(s) — ${run.waiting} more wait: start another run to go on` : 'every company gathered for this audience has been worked — gather more to go on';
      await noteRunEnded(wallet, run, officer.laneId); await tellRunWatch(run, runWords(run.counts)); // …and the chat that started it is told there (lead-run-watch.js)
      // The seat is woken to carry on: the research and first email for each new lead, then the next run or gather
      // (the house clock decides whether it may wake: its charter, its caps, its quiet hours).
      signalWake({ seat: officer.laneId, reason: 'lead-run-ended', ref: run.id, detail: { segment: segment.name, segmentId: segment.id, ended: run.ended, leads: run.counts.leads, written: run.counts.written ?? 0, unwritten: run.counts.unwritten ?? 0 } });
      await notifyOperator({ wallet, kind: KIND.companyLine, standing: STANDING.system, actor: { id: 'lead-run', name: 'lead run' }, ref: { run: run.id },
        title: `Lead run for "${segment.name}": ${run.counts.leads} lead(s) with a confirmed address${run.counts.written ? `, ${run.counts.written} email(s) staged for your review` : ''} — ${run.ended}`.slice(0, 200), detail: runWords(run.counts) }).catch(() => {});
      return view(run);
    });
  return { ok: true, run: view(run), done };
};

// impure — one act of the seat's, run as the seat: its own validation, then its own execution.
const file = async (intent, payload, connection, signal, pagesRead = null) => {
  const checked = await intent.validate(payload, { connection });
  if (!checked.ok) return { ok: false, reason: checked.reason, status: checked.status ?? 'invalid' };
  const out = await intent.execute(checked.value, { signal, emit: () => {}, pagesRead });
  return out.ok ? { ok: true, detail: out.detail ?? '' } : { ok: false, reason: out.reason ?? 'it did not land', status: 'failed' };
};

const work = async ({ wallet, run, segment, segments, connection, act, fetchPage, render, ask, width, say }) => {
  const { signal } = run.abort;
  const take = stageTakes(run.from);
  say(`starts at ${stageName(run.from)}: it ${take.screen ? (take.refill ? 'gathers more companies first, then screens' : 'screens the companies already gathered') : take.validate ? 'works only what is already scored' : 'only writes the research and first email of leads already validated'}`);
  const by = connection.companion.neumaId;
  // One company's site, with the pages read (a page a browser must draw is drawn; a wall is never got around).
  const readSite = (domain, name) => readSitePages(domain, { signal, fetchPage, render, name, wallet, actor: by });
  const campaigns = await readCampaigns(wallet);
  const fundingOf = (seg) => isFundingCampaign(campaigns.find((c) => c.id === seg.campaign));
  const others = segments.filter((s) => s.id !== segment.id && s.state === 'approved').map((s) => ({ ...s, campaignName: campaigns.find((c) => c.id === s.campaign)?.name ?? '' }));
  // THE REFILL (lead-run-refill.js): too few companies waiting, and the run gathers more itself from what has worked.
  if (take.refill && !run.only) {
    const [had, asked, held] = await Promise.all([readCandidates(wallet), readSearches(wallet), readProspects(wallet)]);
    const wide = new Set(wideFinds(asked, had).flatMap((f) => f.companies.map((c) => c.domain)));
    const plan = refillPlan({ segmentId: segment.id, want: run.want, waiting: had.filter((c) => screenable(c, segment.id, wide)).length, yields: sourceYield(had, held, segment.id), searches: asked });
    say(plan.gather ? `REFILL: ${plan.why}` : `no refill: ${plan.why}`);
    let gather = plan.gather;
    if (gather && run.credits !== null && /-discover$/.test(gather.source)) {
      // (spentNow is declared further down this function — read the spend directly here)
      gather = refillGatherWithinCredits(gather, Math.max(0, run.credits - (await spendOfRun(wallet, run)).spent));
      if (!gather) { run.counts.spentStop = `this run's own limit of ${run.credits} credits was reached`; say(`REFILL refused: ${run.counts.spentStop}`); }
    }
    if (gather) {
      const got = await file(act('sales/gather'), { segment: segment.id, ...gather }, connection, signal);
      say(got.ok ? `REFILL: ${String(got.detail ?? got.content ?? 'gathered').split('\n')[0].slice(0, 220)}` : `REFILL refused: ${String(got.reason).slice(0, 220)}`);
      if (run.credits !== null && (await spendOfRun(wallet, run)).spent >= run.credits) { run.counts.spentStop = `this run's own limit of ${run.credits} credits was reached`; say(`lookups stopped: ${run.counts.spentStop}`); }
    }
  }
  const [candidates, searches] = await Promise.all([readCandidates(wallet), readSearches(wallet)]);
  const tooWide = new Set(wideFinds(searches, candidates).flatMap((f) => f.companies.map((c) => c.domain)));
  // What a run takes up: first the fits that only lack a lead, then the companies the seat kept or read, then the rest.
  const pool = await readProspects(wallet);
  const fits = take.people && !run.only ? pool.filter((p) => p.segmentId === segment.id && p.stage === 'found' && definingFit(p) && !soughtLately(p)) : []; // one a run found nobody at rests two weeks
  const yields = sourceYield(candidates, pool, segment.id);
  const tellWords = signWords(segment);
  const funds = fundingOf(segment);
  // AN AUDIENCE TEST (audience-test.js) screens exactly the companies named, and nothing else waits on it.
  const queue = !take.screen ? [] : candidates.filter((c) => (run.only ? c.segmentId === segment.id && run.only.has(c.domain) && c.state === 'waiting' : screenable(c, segment.id, tooWide)))
    // …and among the rest, the source whose companies have been fits most often goes first (lead-run-shape.js sourceYield).
    // The likeliest first: what was gathered about a company already says much about whether its page will fit (leanOf).
    .map((c) => ({ c, lean: leanOf(c, tellWords, funds) }))
    .sort((a, b) => Number(Boolean(b.c.shortlist === 'kept')) - Number(Boolean(a.c.shortlist === 'kept')) || b.lean - a.lean || (yields.get(b.c.source)?.rate ?? 0) - (yields.get(a.c.source)?.rate ?? 0)
      || Number(Boolean(b.c.siteRead)) - Number(Boolean(a.c.siteRead)) || (Number(b.c.hunterEmails?.personal) || 0) - (Number(a.c.hunterEmails?.personal) || 0))
    .map((x) => x.c);
  const limit = run.want * LOOK_FACTOR;
  run.waiting = Math.max(0, queue.length - limit); // what this run will not reach: said when it ends
  if (take.people) say(`${fits.length} fit(s) wait for a person${take.screen ? `; ${queue.length} gathered companies wait to be screened` : ''}`);
  for (const line of queueWords({ queue, yields, tellWords, funds })) say(line);
  // Lookups that have stopped (a limit reached) stop only what is paid: a company that publishes its own address still becomes a lead (lead-run-people.js).
  const going = () => !signal.aborted && !run.thin && (run.screenOnly ? run.counts.fit : run.counts.leads) < run.want;
  // Validation is owed whatever the lead count: it runs to its end unless the run is stopped.

  // 3–5: the person, the confirmed address, the lead.
  const ORDER = ['apollo', 'tomba', 'hunter'];
  const lookAt = await runProviders(wallet, ORDER), providers = lookAt.use; // only the ones with credits left (provider-credits.js)
  // THE NEVER-LIST (legal/never-list.js): the places this house never writes to, read from its legal office's record.
  const neverList = await readNeverList(wallet);
  say(`never written to, by the house's never-list${neverList.reviewed ? '' : ' (the baseline: this house\'s legal member has not set its own yet)'}: ${neverList.countries.map((c) => c.name).join(', ')}`);
  // 6–7 RESEARCH AND EMAIL (lead-run-write.js): written the moment a lead is filed, from the page already read. A run
  // started at EMAILS writes for the other audiences it was handed too (the desk's EVERY AUDIENCE IN VIEW).
  const writing = run.screenOnly ? [] : [segment, ...(run.from === 'write' ? others.filter((o) => run.also.includes(o.id)) : [])];
  const writers = await Promise.all(writing.map(async (seg) => ({ seg, w: await makeWriter({ wallet, run, segment: seg, connection, act, file, ask, fetchPage, render, say, signal, classify: (p, s) => classify(p, s) }) })));
  const writer = writers[0]?.w ?? null;
  for (const { seg, w } of writers) if (!w.ok) say(`research and emails are not written for "${seg.name}": ${w.why} — its leads end cold, for the sales member`);
  const pagesRead = new Map(); // domain → the page this run read, for the writer
  const keep = (domain, text, url) => { pagesRead.set(domain, { text, url }); if (pagesRead.size > 400) pagesRead.delete(pagesRead.keys().next().value); };
  say(providersWords(lookAt));
  // What this run has spent so far: every lookup and check on record since it began.
  const spentNow = async () => (await spendOfRun(wallet, run)).spent;

  // Each page read, with its own words and its own description of itself: where a required sign may be proved from.
  // A PAGE'S OWN WORDS are what it shows a reader AND how it describes itself to one (its title and description). An
  // app drawn in the browser shows almost nothing unrendered, and its description is then all it says of itself:
  // found on the sales bench, where Moonwell ([…]), Aerodrome and Seamless were each
  // counted unreadable for want of eighty characters of body, with what they are standing in their own description.
  // WHAT IT SAYS OF ITSELF COMES FIRST (the sales bench, 2026-11-27: Aerodrome, whose own description reads […], was screened […] — its page runs to 16,000 characters,
  // the screener reads the first 3,500, and the description stood at the end; Affirm's 200,000 lost it the same way).
  const ownWords = (p) => { const shown = pageWords(p.html); const said = [extractTitle(p.html), describedAs(p.html)].filter((x) => x && !shown.slice(0, 1500).includes(x)).join('\n'); return said ? `${said}\n${shown}`.trim() : shown; };
  const proofPages = (pages, first) => pages.map((p, i) => ({ url: i === 0 ? first : (/^https:/.test(p.url) ? p.url : first), text: ownWords(p) }));
  // WHY A SITE WAS NOT READ (site-signs.js readCause), counted by cause so every run says where it lost companies.
  const notRead = (site, pages) => {
    const cause = readCause(site, pages.length ? ownWords(pages[0]).length : 0, THIN_PAGE);
    if (cause.read) return null;
    run.counts.unread = { ...run.counts.unread, [cause.cause]: (run.counts.unread?.[cause.cause] ?? 0) + 1 };
    return { ...cause, passing: passes(site) };
  };
  // 3–5 (lead-run-people.js): the person, the confirmed address, the lead. A fit handed no site has its own pages read there, free.
  const readOwn = async (domain, name) => { const { site, pages } = await readSite(domain, name); if (pages[0] && !pagesRead.has(domain)) keep(domain, pages.map(ownWords).join('\n\n'), /^https:/.test(pages[0].url) ? pages[0].url : `https://${domain}/`); return site; };
  const readDeeper = (domain, keep) => findPublishedAddress(domain, { fetchPage, keep, signal });
  const lead = makeLeadStep({ wallet, run, segment, by, act, file, ask, say, going, connection, signal, providers, neverList, pagesRead, readOwn, readDeeper, writer, spentNow });
  // AN ANSWER THAT CANNOT BE READ IS ASKED FOR ONCE MORE, with room to differ (live, 2026-11-27: […] for the same company three runs in a row: the same question with no chance in it
  // gives the same unreadable answer every time).
  const screened = async (messages, failed = () => null) => {
    const first = await ask(by, messages, signal).catch(failed);
    return readAnswer(first) ?? (first === null || signal.aborted ? null : readAnswer(await ask(by, messages, signal, { temperature: 0.4, seed: 2 }).catch(() => null)));
  };
  // The gathered record of a scored company: what the list it came from says of it (lead-run-shape.js recordWords).
  const gatheredAs = (p) => candidates.find((c) => c.domain === p.domain && c.segmentId === p.segmentId) ?? candidates.find((c) => c.domain === p.domain) ?? null;
  // WHAT A COMPANY IS, put on record from its own page for a funding lead that has none (lead-run-write.js asks before it writes).
  const classify = async (prospect, seg) => {
    const { site, pages } = await readSite(prospect.domain, prospect.name);
    if (!site?.alive || !pages.length) return false;
    const text = ownWords(pages[0]), all = pages.map(ownWords).join('\n\n'), url = /^https:/.test(pages[0].url) ? pages[0].url : `https://${prospect.domain}/`;
    const answer = await screened(screenMessages({ segment: seg, company: prospect, text: `${text.slice(0, TEXT_MAX - 1500)}\n${all.slice(text.length, text.length + 1500)}`, funding: true, record: recordWords(gatheredAs(prospect)) }));
    const made = answer ? filingOf({ segment: seg, company: prospect, answer, text, url, funding: true, all, pages: proofPages(pages, url) }) : { ok: false };
    if (!made.ok || !made.company.entityEvidence) return false;
    const put = await file(act('sales/entity'), { domain: prospect.domain, name: prospect.name, entityType: made.company.entityType, quote: made.company.entityEvidence.quote, source: made.company.entityEvidence.source }, connection, signal, pages);
    if (put.ok) say(`${prospect.name}: what it is was read from its own page and put on record (${made.company.entityType})`);
    return put.ok;
  };
  const recent = []; // each company this run screened, in order: was it a fit
  // 1–2 for one company; a no-fit that reads as another audience of the house is moved there, for that audience's run.
  const screen = async (company, seg) => {
    const { site, pages } = await readSite(company.domain, company.name);
    const unread = notRead(site, pages);
    // A cause that will not pass by itself is kept on the reading, and the company leaves FILTER when the run ends.
    await noteSites(wallet, [{ domain: company.domain, site: unread && !unread.passing ? { ...site, unread: unread.cause } : site }], by);
    if (unread) { run.counts.dead += 1; const to = unread.cause === 'moved' && followsMove(site.movedTo) ? (await addCandidates(wallet, seg.id, [{ source: company.source ?? 'moved', domain: site.movedTo, name: company.name, site: `https://${site.movedTo}`, movedFrom: company.domain }], by).catch(() => [])).length : 0; if (unread.cause !== 'dead') say(`${company.domain}: not read — ${unread.words}${to ? ` — gathered at ${site.movedTo}, where it answers now, for the next run` : ''}`); return; }
    const url = /^https:/.test(pages[0].url) ? pages[0].url : `https://${company.domain}/`;
    // Every quote comes from the first page (so it stands when that page is read again); the screener reads them all.
    const text = ownWords(pages[0]);
    const all = pages.map(ownWords).join('\n\n');
    keep(company.domain, all, url);
    const funding = fundingOf(seg);
    const answer = await screened(screenMessages({ segment: seg, company, text: `${text.slice(0, TEXT_MAX - 1500)}\n${all.slice(text.length, text.length + 1500)}`, funding, record: recordWords(company) }), (err) => { if (!signal.aborted) say(`${company.domain}: the screener did not answer (${err.message})`); return null; });
    if (signal.aborted) { run.counts.looked -= 1; return; } // stopped mid-question: this company was not worked, and waits for the next run
    const made = answer ? filingOf({ segment: seg, company, answer, text, url, funding, all, pages: proofPages(pages, url) }) : { ok: false, why: 'the screener gave no answer that could be read' };
    if (!made.ok) { run.counts.unclear += 1; say(`${company.domain}: left for the seat — ${made.why}`); return; }
    // A fit with no country cannot be written to: one narrow question more, from its contact and about pages first.
    if (!made.company.country && (made.company.scores[0]?.score ?? 0) >= DEFINING_MIN) {
      let where = readWhere(await ask(by, whereMessages({ company, text: `${all.slice(text.length)}\n${text}` }), signal).catch(() => null));
      // Its legal pages name the entity and the law it stands under, when nothing else says where it is (where-pages.js).
      if (!where) { const legal = await readLegalPages(company.domain, { fetchPage, signal, homeHtml: pages[0].html, words: pageWords }); if (legal) where = readWhere(await ask(by, whereMessages({ company, text: legal }), signal).catch(() => null)); }
      if (where) made.company.country = where;
    }
    // A sign that it is in a place the house never writes to outranks whatever else its pages say of where it is.
    const never = neverSign({ country: made.company.country, domain: company.domain, emails: site.emails ?? [], text: all }, neverList.codes);
    if (never) {
      made.company.country = never.code;
      say(`NEVER ${company.domain}: ${never.why} — screened and kept on record, nobody there is written to`);
      wakeClo(wallet, { ref: `never-hit:${company.domain}`, severity: 'medium', title: `Lead run blocked never-listed domain ${company.domain} (${never.name})`, actor: by, detail: { oversight: true, subject: 'sanctions-and-never-list', intentType: 'sales/run', summary: `${company.domain}: ${never.why}` } }).catch(() => {});
    }
    const put = await file(act('sales/prospect'), { segment: seg.id, companies: [whereScored(made.company, seg)] }, connection, signal, pages);
    if (!put.ok) { run.counts.unclear += 1; say(`${company.domain}: not filed — ${put.reason.slice(0, 160)}`); return; }
    run.counts.screened += 1;
    const prospect = (await readProspects(wallet)).find((p) => p.domain === made.company.domain && p.segmentId === seg.id && p.stage === 'found');
    // A company the page shows to be what the audience IS is on its approved list by this screening: no list for the operator to read.
    // Has the pool run thin? The last THIN_AFTER screened, counted as they come.
    recent.push(definingFit(prospect));
    if (!run.thin && recent.length >= THIN_AFTER && recent.slice(-THIN_AFTER).filter(Boolean).length <= THIN_FITS) {
      run.thin = { fits: recent.slice(-THIN_AFTER).filter(Boolean).length, left: Math.max(0, Math.min(queue.length, limit) - run.counts.looked) };
      say(`THE POOL HAS RUN THIN: only ${run.thin.fits} of the last ${THIN_AFTER} companies screened were a fit — the rest are not read`);
    }
    if (definingFit(prospect)) {
      run.counts.fit += 1;
      const listed = await listScreened(wallet, seg.id, [prospect.id], `lead-run:${by}`).catch(() => 0);
      if (!listed && !prospect.listApproved) { say(`${prospect.name}: REVIEW FIRST is off — approve its list in VALIDATE before leads are filed`); return; }
      await lead(prospect, site);
      return;
    }
    // A company on the house's legal never-list stays on record as dropped/unworked and is NEVER cross-routed.
    if (never) return;
    // A fit by the audience's average that the page does not show to be what the audience IS: scored, never pursued by a run.
    // It was just read from its own page, so it does not wait to be validated: it is settled here, the way validation
    // settles it (found 2026-11-21 in the live records: every run left about 110 of these standing, and the next run
    // read each one a second time only to put it out).
    if (prospect?.match >= 2) {
      run.counts.weak += 1;
      const own = others.find((o) => o.id === prospect.belongsTo) ?? belongsElsewhere(prospect, others, { fundingOf });
      if (own) { await handProspect(wallet, prospect.id, { type: 'moved', segmentId: own.id, by: `lead-run:${by}` }); run.counts.moved += 1; say(`MOVED ${prospect.name}: it belongs to "${own.name}"`); return; }
      await settleProspect(wallet, prospect.id, { type: 'dropped', reason: `screened from its own page: ${prospect.fit?.[0]?.reasoning ?? 'it does not show what this audience is'}`.slice(0, 300), by: `lead-run:${by}` });
      return;
    }
    run.counts.nofit += 1;
    // Where it belongs instead: where the audience's required sign sends it (respecting investor boundary), or the audience its own disqualifier names.
    const notInvestor = Boolean(prospect?.notInvestor);
    const direct = others.find((o) => o.id === prospect?.belongsTo && (!notInvestor || !fundingOf(o)));
    const home = direct ?? belongsElsewhere(prospect, others, { fundingOf });
    if (!home) return;
    run.counts.moved += 1;
    say(`${company.domain}: no fit here — it belongs to "${home.name}", moved there`);
    // Settle the old no-fit prospect in this audience first so the destination audience can screen and file it cleanly.
    if (prospect) await settleProspect(wallet, prospect.id, { type: 'dropped', reason: `no fit here — moved to "${home.name}"`.slice(0, 300), by: `lead-run:${by}` });
    await moveCandidate(wallet, { domain: company.domain, segmentId: home.id, why: `no fit for "${seg.name}", which sends such a company here`, by });
  };

  // 0 VALIDATE: one company already scored a fit, read again and screened from its own page.
  const validate = async (prospect, seg, pursue) => {
    if (signal.aborted) return;
    run.counts.checked += 1;
    const { site, pages } = await readSite(prospect.domain, prospect.name);
    const unread = notRead(site, pages);
    // A page that cannot be read proves nothing of what the company is, but WHY it cannot be is settled: a cause that
    // will not pass by itself takes it OUT, with the cause (Design note, 2026-11-25: seven […] in three seconds,
    // and every run read them again); only a site that did not answer this time stays as it stood, for the next run.
    if (unread?.passing) { run.counts.left += 1; say(`${prospect.name}: ${unread.words} — left as it stood, for the next run`); return; }
    if (unread) { await settleProspect(wallet, prospect.id, { type: 'dropped', reason: `its site could not be read: ${unread.words}`.slice(0, 300), by: `lead-run:${by}` }); run.counts.out += 1; say(`OUT ${prospect.name}: ${unread.words}`); return; }
    const text = ownWords(pages[0]);
    const url = /^https:/.test(pages[0].url) ? pages[0].url : `https://${prospect.domain}/`;
    const all = pages.map(ownWords).join('\n\n');
    keep(prospect.domain, all, url);
    const funding = fundingOf(seg);
    const answer = await screened(screenMessages({ segment: seg, company: prospect, text: `${text.slice(0, TEXT_MAX - 1500)}\n${all.slice(text.length, text.length + 1500)}`, funding, record: recordWords(gatheredAs(prospect)) }));
    if (signal.aborted) { run.counts.checked -= 1; return; }
    const made = answer ? filingOf({ segment: seg, company: prospect, answer, text, url, funding, all, pages: proofPages(pages, url) }) : { ok: false };
    if (made.ok) made.company = whereScored({ ...made.company, country: made.company.country ?? prospect.country ?? undefined }, seg);
    if (!made.ok) { run.counts.left += 1; say(`${prospect.name}: the screening could not be read — left as it stood`); return; }
    const banned = neverSign({ country: prospect.country ?? made.company.country, domain: prospect.domain, emails: site.emails ?? [], text: all }, neverList.codes);
    if (banned) { await settleProspect(wallet, prospect.id, { type: 'dropped', reason: `never written to: ${banned.why}`.slice(0, 300), by: `lead-run:${by}` }); run.counts.out += 1; say(`NEVER ${prospect.name}: ${banned.why} — out`); return; }
    // What it IS, on record (a funding audience writes only to investors): sales/entity takes a company that is not one out by itself.
    if (funding && !(await readResearch(wallet)).entities.get(prospect.domain)) {
      const put = await file(act('sales/entity'), { domain: prospect.domain, name: prospect.name, entityType: made.company.entityType, quote: made.company.entityEvidence.quote, source: made.company.entityEvidence.source }, connection, signal, pages); // checked on the page this run read
      if (!put.ok) { run.counts.left += 1; say(`${prospect.name}: what it is could not be recorded (${put.reason.slice(0, 120)}) — left as it stood`); return; }
      if (!(await readProspects(wallet)).some((p) => p.id === prospect.id && p.stage === 'found')) { run.counts.out += 1; say(`OUT ${prospect.name}: its own page shows ${made.company.entityType}, not an investor`); return; }
    }
    // The record takes what this reading found: the scores that stand on a validated company are the ones its page gave.
    const fresh = (() => { try { return makeProspect({ ...made.company, segment: seg, by, now: new Date().toISOString() }); } catch { return null; } })();
    if (fresh) await rescoreProspect(wallet, prospect.id, fresh, `lead-run:${by}`);
    const scored = { ...prospect, match: fresh?.match ?? 2, fit: fresh?.fit ?? made.company.scores.slice(0, (seg.positiveCriteria ?? []).length), misfit: fresh?.misfit ?? made.company.scores.slice((seg.positiveCriteria ?? []).length) };
    if (!definingFit(scored)) {
      const home = belongsElsewhere(scored, others.filter((o) => o.id !== seg.id), { fundingOf });
      if (home) { await handProspect(wallet, prospect.id, { type: 'moved', segmentId: home.id, by: `lead-run:${by}` }); run.counts.moved += 1; say(`MOVED ${prospect.name}: it belongs to "${home.name}"`); return; }
      await settleProspect(wallet, prospect.id, { type: 'dropped', reason: `screened from its own page: ${scored.fit[0]?.reasoning ?? 'it does not show what this audience is'}`.slice(0, 300), by: `lead-run:${by}` });
      run.counts.out += 1; say(`OUT ${prospect.name}: ${String(scored.fit[0]?.reasoning ?? '').slice(0, 110)}`); return;
    }
    // Where it is, when the screening did not say: asked ONCE, from the page in hand, only of a company about to be pursued.
    const country = prospect.country ?? made.company.country ?? (pursue ? readWhere(await ask(by, whereMessages({ company: prospect, text: `${all.slice(text.length)}\n${text}` }), signal).catch(() => null)) : null);
    if (!prospect.country && country) await noteProspectCountry(wallet, prospect.id, country, by);
    const listed = await listScreened(wallet, seg.id, [prospect.id], `lead-run:${by}`).catch(() => 0);
    run.counts.held += 1; say(`HOLDS ${prospect.name} — "${seg.name}"`);
    if (!listed && !prospect.listApproved) { say(`${prospect.name}: REVIEW FIRST is off — approve its list in VALIDATE before leads are filed`); return; }
    const latest = (await readProspects(wallet)).find((p) => p.id === prospect.id) ?? prospect;
    if (pursue) await lead({ ...latest, country }, site);
  };
  // 0a PROVE: a company filed before its audience REQUIRED something has no proof of it — and may be the wrong
  // company for it altogether (found 2026-11-21: 37 of 255 leads of the crypto-funds audience were funds whose pages
  // name nothing crypto — Kleiner Perkins, GV, Bessemer — scored 5 for […]). Each is proved from
  // its own page, by the page's own words (never the model's say-so): met, it stays; not met, the seat's own act
  // moves it to the audience it belongs to and withdraws what was written for this one (sales/prove).
  const prove = async (prospect, seg) => {
    if (signal.aborted) return;
    const { site, pages } = await readSite(prospect.domain, prospect.name);
    const unread = notRead(site, pages);
    if (unread) { run.counts.left += 1; say(`${prospect.name}: not proved — ${unread.words}`); return; } // unreadable proves nothing: it stays unproved, and no first email is written to it until it is
    const text = ownWords(pages[0]);
    const url = /^https:/.test(pages[0].url) ? pages[0].url : `https://${prospect.domain}/`;
    const proofs = seg.required.map((r) => { const quote = sentenceWith(text, r.evidence, prospect.name); return quote ? { sign: r.sign, met: true, quote, source: url } : { sign: r.sign, met: false, reasoning: `nothing on ${url} says it: none of its sentences holds ${r.evidence.map((w) => `"${w}"`).join(' or ')}` }; });
    const put = await file(act('sales/prove'), { segment: seg.id, companies: [{ id: prospect.id, proofs }] }, connection, signal, pages);
    if (!put.ok) { run.counts.left += 1; say(`${prospect.name}: could not be proved against what "${seg.name}" requires — ${put.reason.slice(0, 140)}`); return; }
    run.counts.proved = (run.counts.proved ?? 0) + 1;
    if (/DOES NOT/.test(put.detail)) { run.counts.unmet = (run.counts.unmet ?? 0) + 1; say(`NOT THIS AUDIENCE ${prospect.name}: ${put.detail.replace(/^\[[^\]]+\]\s*[^:]+:\s*/, '').slice(0, 200)}`); }
  };
  const coldLeads = new Set((await (await leadLedgerFor(wallet)).load().catch(() => [])).filter((l) => l.status === 'cold').map((l) => l.id));
  const toProve = act('sales/prove') && take.validate && !run.only ? [segment, ...others].filter((seg) => seg.required?.length).flatMap((seg) => pool
    .filter((p) => p.segmentId === seg.id && !p.placed && (p.stage === 'found' || (p.stage === 'promoted' && coldLeads.has(p.leadId))) && requiredState(seg, p).state === 'unproved')
    .map((p) => ({ p, seg }))) : [];
  if (toProve.length) say(`${toProve.length} compan${toProve.length === 1 ? 'y was' : 'ies were'} filed before their audience required something: each is proved from its own page first`);
  // What sits waiting: scored a fit and never confirmed by a screening — for this audience (and then pursued), and for every other approved one.
  const entities = (await readResearch(wallet)).entities;
  const everyone = [segment, ...others];
  // RULED OUT BEFORE ITS RECORD WAS READ (recordWords): a no-fit the house gathered from a list that proves a sign by
  // itself is screened again, ONCE, with that record — it ends a fit, moved, or out, and never waits here again.
  const again = (p) => p.match < 2 && !p.validated && recordWords(gatheredAs(p)).length > 0;
  const waitingFor = (seg) => pool.filter((p) => p.segmentId === seg.id && p.stage === 'found' && (again(p) || (p.match >= 2 && (!p.listApproved || (fundingOf(seg) && !entities.get(p.domain))))));
  const toValidate = take.validate && !run.only ? everyone.flatMap((seg) => waitingFor(seg).map((p) => ({ p, seg }))) : [];
  const validating = new Set(toValidate.map((x) => x.p.id));
  if (take.validate) say(`${toValidate.length} compan${toValidate.length === 1 ? 'y waits' : 'ies wait'} to be validated across ${everyone.length} audience(s)${toValidate.some((x) => again(x.p)) ? ` — ${toValidate.filter((x) => again(x.p)).length} of them were ruled out before the record of the list they came from was read, and are screened again with it` : ''}`);
  // One company is worked by one run at a time, and never a second time by a run beside it (lead-run-claims.js).
  const alone = aloneIn(wallet, run, segment.id);
  // An audience with a run of its own is that run's to validate (it also files the lead); this one leaves it alone.
  const theirs = (audienceId) => ofHouse(wallet).some((r) => r.active && r !== run && r.segmentId === audienceId);
  // What was filed before and still waits for its research or its email (Design note, 2026-11-22: a lead typically waited 8.6 hours for it).
  if (!run.only && !run.screenOnly) await rescueAddresses({ wallet, run, segments: writing, readOwn, readDeeper, say, by, going: () => !signal.aborted }); // lead-run-rescue.js
  const toWrite = run.only ? [] : (await Promise.all(writers.filter(({ w }) => w.ok).map(async ({ seg, w }) => (await w.waiting()).map((x) => ({ ...x, seg, w }))))).flat();
  if (toWrite.length) say(`${toWrite.length} lead(s) filed earlier still wait for their research or first email${writers.length > 1 ? ` across ${writers.length} audiences` : ''}: each is written now`);
  const writeJobs = toWrite.map((x) => alone(x.prospect.domain, async () => { const p = (await readProspects(wallet)).find((y) => y.id === x.prospect.id); if (p?.segmentId === x.seg.id && p.stage === 'promoted') await x.w.write({ ...x, prospect: p }); }, `write:${x.seg.id}`));
  // Run prove -> validate -> write/leads/screen as distinct parallel phases so a company never races itself across phases.
  const runPhase = async (list, alwaysRun = false) => {
    let idx = 0;
    const w = async () => { while ((alwaysRun ? !signal.aborted : going()) && idx < list.length) { const job = list[idx]; idx += 1; await job().catch((err) => say(`a company failed: ${err.message}`)); } };
    await Promise.all(Array.from({ length: Math.max(1, width) }, w));
  };
  await runPhase(toProve.map(({ p, seg }) => alone(p.domain, () => prove(p, seg), `prove:${seg.id}`)), true);
  await runPhase(toValidate.map(({ p, seg }) => alone(p.domain, () => (seg.id !== segment.id && theirs(seg.id) ? (run.counts.beside = (run.counts.beside ?? 0) + 1) : validate(p, seg, seg.id === segment.id)), seg.id)), true);
  await runPhase(writeJobs, true);
  await runPhase([...fits.filter((p) => !validating.has(p.id)).map((p) => alone(p.domain, () => lead(p, null))), ...queue.slice(0, limit).map((c) => alone(c.domain, async () => { run.counts.looked += 1; await screen(c, segment); }))], false);
  // The dead ends leave FILTER so the next run does not read them again, each with the cause its reading came to.
  const ends = (await readCandidates(wallet)).filter((c) => c.segmentId === segment.id && c.siteRead && (!c.siteRead.alive || c.siteRead.unread) && c.shortlist !== 'passed'); // a kept one too: 90 were read again every run
  for (const [cause, why] of Object.entries(LEFT_FILTER)) {
    const domains = ends.filter((c) => (c.siteRead.alive ? c.siteRead.unread : 'dead') === cause).map((c) => c.domain);
    if (domains.length) await noteShortlist(wallet, { segmentId: segment.id, domains, verdict: 'passed', why, by });
  }
  await spentNow().catch(() => 0);
  say(`${runWords(run.counts)} · ${run.spent} credit(s) spent`);
};
