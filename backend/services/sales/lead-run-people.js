// THE LEAD RUN, STEPS 3 TO 5 — the person at a fit, the confirmed address, the lead (lead-run.js hands it the run).
//
// WHAT IS FREE COMES FIRST AND NEVER STOPS (measured live 2026-11-27: 117 fits stood with […]; 26 of
// them publish an address on their own site). Three causes, each closed here:
//   1 a fit worked by a LATER run was handed no site, so the addresses on its own pages were never looked at again —
//     its site is read here when nobody with an address is on record;
//   2 the only confirmation was a paid database, and two of three were out of credits — an address the company itself
//     publishes, at its own domain, whose domain takes mail, is confirmed free (address-check.js confirmOnOwnPage);
//   3 a run whose lookups had stopped (its limit, the month's) left the step at once — only what costs is skipped now.
// A named decision maker still comes before a general mailbox (firstToWrite); a database that says an address will
// bounce still wins over the page.

import { readContactPeople, readAddressChecks, readProspects, noteSought } from './sales-store.js';
import { normalizeEmail } from './suppress-shape.js';
import { countryOfAddress } from './prospect-shape.js';
import { confirmWithAny, confirmOnOwnPage } from './address-check.js';
import { peopleMessages, readPeople, reachWords, PEOPLE_FROM_PAGE } from './own-page-people.js';
import { rootdataKey } from './rootdata-key.js';
import { rootdataProject } from './rootdata-api.js';
import { neverSign } from './never-countries.js';
import { sameCompany } from './site-signs.js';
import { firstToWrite } from './lead-run-shape.js';

const CHECKS_A_COMPANY = 3; // addresses asked of a paid checker before a company is left for the seat

// A mailbox nobody reads a first email at: a machine, the law, the payroll. (Live, 2026-11: a lead was filed at tax@.)
const NOT_A_READER = /^(no-?reply|do-?not-?reply|postmaster|mailer-daemon|abuse|webmaster|hostmaster|unsubscribe|privacy|dpo|gdpr|legal|compliance|security|careers?|jobs?|recruit(ing|ment)?|hr|talent|billing|invoices?|accounts?|accounting|tax|payroll)@/i;
/** pure — whether a published mailbox is one a first email may be read at. */
export const readsMail = (email) => !NOT_A_READER.test(String(email));

/** pure — whether an address stands at the company's own domain (or the one it moved to, or one plainly its own). */
export const atOwnDomain = (email, prospect, site = null) => {
  const host = String(email).split('@')[1] ?? '';
  const homes = [prospect.domain, site?.movedTo].filter(Boolean);
  return homes.some((d) => host === d || host.endsWith(`.${d}`)) || sameCompany(prospect.domain, host, prospect.name);
};

/**
 * The lead step of one run.
 * @param {object} at - the run's own hands: wallet, run, segment, by (its lane), act, file, ask, say, going, connection,
 *   signal, providers (the ones with credits), neverList, pagesRead, readOwn (a company's site read now, its page kept
 *   for the writer), readDeeper (its small-print pages read for an address),
 *   writer (or null), spentNow
 * @returns {(prospect: object, site: ?object) => Promise<void>}
 */
export const makeLeadStep = ({ wallet, run, segment, by, act, file, ask, say, going, connection, signal, providers, neverList, pagesRead, readOwn, readDeeper, writer, spentNow }) => {
  const spentOut = new Set(); // providers that said they are out of credits, for this run
  const heldAt = async (domain) => (await readContactPeople(wallet)).filter((l) => l.domain === domain).flatMap((l) => l.people ?? []);
  return async (prospect, given) => {
    if (!going() || run.screenOnly) return;
    if (run.credits !== null && !run.counts.spentStop && await spentNow() >= run.credits) { run.counts.spentStop = `this run's own limit of ${run.credits} credits was reached`; say(`lookups stopped: ${run.counts.spentStop} — what is free goes on: the addresses companies publish themselves, and what is on record`); }
    const paid = () => !run.counts.spentStop && going();
    // A company known to be OUTSIDE the audience's countries is never written to for it, so nobody is looked up there
    // (seen live 2026-11-21: every run asked again for the same fits in India and elsewhere, then was refused the lead).
    if (neverSign({ country: prospect.country, domain: prospect.domain }, neverList.codes)) { run.counts.never = (run.counts.never ?? 0) + 1; return; }
    const where = prospect.country ?? countryOfAddress(`x@${prospect.domain}`);
    if (where && segment.countries?.length && !segment.countries.includes(where)) { run.counts.elsewhere = (run.counts.elsewhere ?? 0) + 1; return; }
    // AN UNKNOWN COUNTRY STOPS NOTHING UP TO THE OUTBOX; SEND holds it (country-hold.js). Where a company is was asked ONCE, from the
    // page in hand, when it was screened or validated. It is never read again only to ask (Design note, 2026-11-25: […]).
    const open = !prospect.country;
    if (open) say(`${prospect.name}: a fit whose pages say no country — filed, and its email is written and held at SEND until its country is checked (COUNTRY TO CHECK)`);
    const filed = (prospect.people ?? []).filter((p) => p.email);
    let held = await heldAt(prospect.domain);
    const nobody = () => !filed.length && !held.some((p) => p.email);
    // Handed no site (a fit that waited from an earlier run) and nobody on record: its own pages are read now, free.
    let site = given;
    if (!site && nobody() && going()) {
      const read = await readOwn(prospect.domain, prospect.name).catch(() => null);
      if (read?.alive && !read.blocked && !read.parked) site = read;
    }
    // Its first pages name no mailbox of its own and nobody is on record: its small print is read for one (own-page-address.js), free.
    const published = (list) => (list ?? []).map((e) => (typeof e === 'string' ? { email: e } : e)).filter((e) => e.email && readsMail(e.email));
    let onPages = published(site?.emails);
    if (site && nobody() && !onPages.some((e) => atOwnDomain(e.email, prospect, site)) && going()) {
      const deeper = await readDeeper(site.movedTo ?? prospect.domain, (e) => readsMail(e) && atOwnDomain(e, prospect, site)).catch(() => []);
      if (deeper.length) { onPages = [...onPages, ...deeper]; run.counts.smallPrint = (run.counts.smallPrint ?? 0) + 1; say(`${prospect.name}: its first pages name no address — ${deeper[0].email} stands on ${deeper[0].page}`); }
    }
    const namedOnPages = (site?.people ?? [])
      .filter((p) => p?.email && readsMail(p.email))
      .map((p) => ({
        name: p.name,
        role: p.role || 'Team member',
        email: p.email,
        sourceUrl: p.sourceUrl && /^https:/.test(p.sourceUrl) ? p.sourceUrl : `https://${prospect.domain}/`,
        general: false,
        ownPage: atOwnDomain(p.email, prospect, site),
      }));
    const namedEmails = new Set(namedOnPages.map((p) => normalizeEmail(p.email)));
    const own = [
      ...namedOnPages,
      ...onPages
        .filter((e) => !namedEmails.has(normalizeEmail(e.email)))
        .map((e) => ({ name: `${prospect.name} team`, role: 'general address', email: e.email, sourceUrl: e.page && /^https:/.test(e.page) ? e.page : `https://${prospect.domain}/`, general: true, ownPage: atOwnDomain(e.email, prospect, site) })),
    ];
    // The decision maker is looked for at EVERY attached provider in turn, the one with the widest database first,
    // until one returns a person with an address. (The first live run asked only the first provider attached — one
    // that was out of credits — and so filed general mailboxes for funds whose partners another provider held.)
    for (const source of providers) {
      if (!nobody() || !paid() || spentOut.has(source)) { if (!nobody() || !paid()) break; continue; }
      run.domains.add(prospect.domain);
      const asked = await file(act('sales/contacts'), { domain: prospect.domain, source, people: 1 }, connection, signal);
      if (!asked.ok && asked.status === 'denied' && /PAID LEAD DATA|the month|cap\b/i.test(asked.reason)) { run.counts.spentStop = asked.reason.slice(0, 160); say(`lookups stopped: ${run.counts.spentStop}`); }
      else if (!asked.ok && /out of credits|quota|limit for now|plan may not|refused the key/i.test(asked.reason)) { if (!spentOut.has(source)) say(`${source} is not answering lookups (${asked.reason.slice(0, 100)}): it is not asked again in this run, the next provider is`); spentOut.add(source); }
      held = await heldAt(prospect.domain);
    }
    // NOBODY ON RECORD ANYWHERE: who the company's own page names as leading it, each looked up BY NAME (own-page-people.js).
    const finder = act('sales/find-address');
    if (finder && providers.some((s) => !spentOut.has(s)) && nobody() && paid()) {
      const page = pagesRead.get(prospect.domain)?.text ?? '';
      const named = page ? readPeople(await ask(by, peopleMessages({ company: prospect, text: page }), signal).catch(() => null), page, prospect) : [];
      for (const who of named.slice(0, PEOPLE_FROM_PAGE)) {
        if (!paid()) break;
        run.domains.add(prospect.domain);
        // Asked of a provider that still answers, named (live, 2026-11-27: with no source named the act asked Hunter, out
        // of credits for the month, for every person on every page — sixteen refusals in three minutes, nobody looked up).
        let found = { ok: false, reason: 'no provider with credits could be asked' };
        for (const source of providers.filter((x) => !spentOut.has(x))) {
          found = await file(finder, { domain: prospect.domain, name: who.name, role: who.role, source }, connection, signal);
          if (found.ok || !/out of credits|quota|limit for now|plan may not|refused the key/i.test(String(found.reason))) break;
          spentOut.add(source); say(`${source} is not answering lookups by name (${String(found.reason).slice(0, 90)}): it is not asked again in this run`);
        }
        if (!providers.some((x) => !spentOut.has(x))) break;
        run.counts.byName = (run.counts.byName ?? 0) + 1;
        say(`${prospect.name}: its own page names ${who.name} (${who.role}) — ${found.ok ? String(found.detail).split(' File them')[0].slice(0, 200) : `not looked up: ${String(found.reason).slice(0, 140)}`}`);
        held = await heldAt(prospect.domain);
        if (held.some((p) => p.email)) break;
      }
    }
    const order = firstToWrite([...filed, ...held, ...own], segment.targetRole, { domain: prospect.domain });
    if (order.length) run.counts.people += 1;
    let asked = 0;
    let refused = null; // why the lead act would not file a confirmed person
    for (const person of order) {
      if (!going()) return;
      const normEmail = normalizeEmail(person.email);
      const known = (await readAddressChecks(wallet)).find((c) => c.email === normEmail);
      let confirmed = known?.status === 'valid' && known.live !== false;
      // A PROVIDER'S OWN "VERIFIED" IS ASKED LIVE BEFORE THE LEAD IS FILED (live, 2026-11-27: leads were filed on Apollo's
      // stored flag, and their emails then refused — […] — so a lead stood with no email
      // while its company's own published mailbox was never tried). Not confirmed live: the next person, or its own page.
      if (!confirmed && (known ? known.status === 'valid' : person.checked === 'valid')) {
        if (asked < CHECKS_A_COMPANY && paid()) {
          run.domains.add(prospect.domain);
          const live = (await confirmWithAny(wallet, normEmail, { by, signal })).check;
          if (live) asked += 1;
          confirmed = live?.status === 'valid' && live.live !== false;
          if (!confirmed) { say(`${prospect.name}: ${person.email} was given as verified and is not confirmed live (${live?.checker ?? 'a checker'}: ${live?.status ?? 'no answer'}) — the next address is tried`); continue; }
        } else {
          continue;
        }
      } else if (!confirmed) {
        // Published by the company itself, at its own domain: confirmed free, whatever a database could not say.
        if (person.ownPage && (!known || known.status === 'unknown' || known.status === 'accept_all')) {
          const self = await confirmOnOwnPage(wallet, normEmail, { by });
          if (self.ok) { confirmed = true; run.counts.ownPage = (run.counts.ownPage ?? 0) + 1; }
          else say(`${prospect.name}: ${person.email} is on its own page but was not confirmed free — ${String(self.why).slice(0, 140)}`);
        }
        if (!confirmed && known && known.status !== 'unknown') continue; // already asked and not confirmed: the next person
        if (!confirmed && asked < CHECKS_A_COMPANY && paid()) {
          run.domains.add(prospect.domain);
          asked += 1;
          const live = (await confirmWithAny(wallet, normEmail, { by, signal })).check;
          confirmed = live?.status === 'valid' && live.live !== false;
        }
      }
      if (!confirmed) continue;
      const source = /^https:\/\/\S+$/.test(String(person.sourceUrl ?? '')) ? person.sourceUrl : `https://${prospect.domain}/`;
      const who = { name: person.name || `${prospect.name} team`, role: person.role || 'general address' };
      const put = await file(act('sales/lead'), { id: prospect.id, person: who, email: person.email, emailSource: source, note: `filed by lead run ${run.id}` }, connection, signal);
      if (put.ok) {
        run.counts.leads += 1; if (open) run.counts.countryOpen += 1; say(`LEAD ${prospect.name} — ${person.name || 'team'} <${person.email}>${person.ownPage ? ' · the address on its own page' : ''}${open ? ' · COUNTRY TO CHECK' : ''}`);
        const promoted = (await readProspects(wallet)).find((p) => p.id === prospect.id) ?? prospect;
        if (writer?.ok) await writer.write({ prospect: promoted, email: person.email, person: who, page: pagesRead.get(prospect.domain) ?? null }).catch((err) => say(`${prospect.name}: its research and email were not written (${err.message})`));
        return;
      }
      refused = put.reason; say(`${prospect.name}: ${person.email} was not filed — ${put.reason.slice(0, 140)}`);
      if (/country|not approved|no match|REQUIRED|investor|never written/i.test(put.reason)) break; // the company itself is held, not the person
    }
    run.counts.noAddress += 1;
    // No address anywhere: where the company can still be reached by hand, said on the run's record.
    // With a RootData key attached, its record of the project is read too: its team (when the plan returns one) and its X.
    const rdKey = providers.length ? await rootdataKey() : null;
    const rd = rdKey && !run.counts.spentStop ? await rootdataProject({ apiKey: rdKey, name: prospect.name, domain: prospect.domain, signal }).catch(() => null) : null;
    if (rd?.ok && rd.project) { run.counts.rootdata = (run.counts.rootdata ?? 0) + 1; if (rd.project.team.length) say(`${prospect.name}: RootData names ${rd.project.team.slice(0, 4).map((m) => `${m.name} (${m.role})${m.x ? ` ${m.x}` : ''}`).join('; ')}`); }
    const reach = reachWords({ ...(rd?.project?.reach ?? {}), ...(site?.socials ?? {}) });
    if (reach) { run.counts.byHand = (run.counts.byHand ?? 0) + 1; say(`${prospect.name}: a fit with no address — reach it by hand: ${reach}`); }
    // It rests, with why, until two weeks pass (lead-pipeline.js soughtLately) — unless the lookups were cut short: then the next run asks.
    const answering = providers.filter((s) => !spentOut.has(s));
    if (!run.counts.spentStop && going()) await noteSought(wallet, prospect.id, { why: refused ? `not filed: ${refused}` : `${order.length ? 'no address found for it could be confirmed' : 'its own pages publish no address'}${answering.length ? `; ${answering.join(', ')} hold${answering.length === 1 ? 's' : ''} nobody there` : '; no provider with credits could be asked'}`, reach, asked: answering.length > 0 }, by).catch(() => {});
  };
};
