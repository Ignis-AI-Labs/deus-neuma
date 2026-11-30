// THE LEAD RUN'S RESCUE — a lead whose address no database could confirm is not left there.
//
// Measured on the live house, 2026-11-27: 24 cold leads stood with an address no database would confirm (19 of them
// SETTLED, which nothing ever asked about again), and 2 with no address at all. Each had a company with a site. The
// run could not finish them, so they waited on the operator for good. Before it writes, a run now reads each such
// company's own pages, free:
//   1 the lead's own address is published there, at the company's domain, and the domain takes mail: it is confirmed
//     (address-check.js confirmOnOwnPage);
//   2 it is not, and the company publishes another mailbox a person reads: that one is confirmed the same way, and the
//     lead moves to it — the email waiting for it is re-addressed in place (address-confirm.js moveTo);
//   3 its pages publish nothing to write to: said once on the lead, and not read for it again for two weeks.
// A database that said an address will bounce still wins. Nothing here is paid for. impure; never throws.

import { readProspects, readAddressChecks } from './sales-store.js';
import { leadLedgerFor } from '../leads/lead-ledger.js';
import { normalizeEmail } from './suppress-shape.js';
import { confirmOnOwnPage, OWN_PAGE } from './address-check.js';
import { moveTo } from './address-confirm.js';
import { atOwnDomain, readsMail } from './lead-run-people.js';
import { leadRests, NO_ADDRESS_NOTE as LOOKED } from './lead-pipeline.js';

const AT_ONCE = 4;

/** pure — whether a lead's pages were looked at for an address lately (the touch the rescue leaves). */
export const lookedLately = (lead, now = Date.now()) => leadRests({ touches: lead?.touches ?? [] }, now)?.why === 'no-address';

/**
 * @param {{wallet: string, run: object, segments: object[], readOwn: (domain: string, name: string) => Promise<object>, readDeeper?: ?Function, say: Function, by: string, going: () => boolean}} at
 * @returns {Promise<number>} how many leads now stand at a confirmed address
 */
export const rescueAddresses = async ({ wallet, run, segments, readOwn, readDeeper = null, say, by, going }) => {
  try {
    const ids = new Set(segments.map((s) => s.id));
    const ledger = await leadLedgerFor(wallet);
    const [prospects, leads, checks] = await Promise.all([readProspects(wallet), ledger.load(), readAddressChecks(wallet)]);
    const byId = new Map(leads.map((l) => [l.id, l]));
    const valid = new Set(checks.filter((c) => c.status === 'valid' && c.live !== false).map((c) => c.email));
    const todo = prospects.filter((p) => ids.has(p.segmentId) && p.stage === 'promoted' && byId.get(p.leadId)?.status === 'cold')
      .map((prospect) => ({ prospect, lead: byId.get(prospect.leadId), email: normalizeEmail(byId.get(prospect.leadId).contact) ?? '' }))
      .filter((x) => !valid.has(x.email) && !lookedLately(x.lead));
    if (!todo.length) return 0;
    say(`${todo.length} lead(s) stand at an address no database confirmed, or at none: each company's own pages are read for the address it publishes itself`);
    let rescued = 0;
    const one = async ({ prospect, lead, email }) => {
      const site = await readOwn(prospect.domain, prospect.name).catch(() => null);
      if (!site?.alive || site.blocked || site.parked) {
        const why = !site?.alive ? 'site dead/unreachable' : site.blocked ? 'site blocked' : 'site parked';
        await ledger.touch(lead.id, { note: `${LOOKED} (${why}, ${new Date().toISOString().slice(0, 10)})${email ? `; <${email}> stays unconfirmed` : ''} — reach it by hand, or close it`, by }).catch(() => {});
        return;
      }
      const mine = (e) => readsMail(e) && atOwnDomain(e, prospect, site);
      let published = (site.emails ?? []).map((e) => normalizeEmail(typeof e === 'string' ? e : e.email)).filter((e) => e && mine(e));
      // Nothing on its first pages: its small print (privacy, terms, imprint, careers) is read for one (own-page-address.js).
      if (!published.length && readDeeper) published = (await readDeeper(site.movedTo ?? prospect.domain, mine).catch(() => [])).map((e) => normalizeEmail(e.email)).filter(Boolean);
      if (email && published.includes(email) && (await confirmOnOwnPage(wallet, email, { by })).ok) {
        rescued += 1; say(`CONFIRMED ${prospect.name} <${email}>: its own page publishes it, and its domain takes mail`);
        return;
      }
      for (const other of published.filter((e) => e !== email)) {
        if (!(await confirmOnOwnPage(wallet, other, { by })).ok) continue;
        const notes = email ? await moveTo(wallet, { email, to: other, lead, foundBy: 'its own page', confirmedBy: [OWN_PAGE], by })
          : [((await ledger.touch(lead.id, { contact: other, note: `given the address its own page publishes: ${other}`, by })).ok ? '' : 'the lead could not be given it')].filter(Boolean);
        rescued += 1; say(`MOVED ${prospect.name}: ${email ? `no database could confirm <${email}>` : 'it had no address'} — it is written to at <${other}>, which its own page publishes${notes.length ? ` (${notes.join('; ')})` : ''}`);
        return;
      }
      await ledger.touch(lead.id, { note: `${LOOKED} (read ${new Date().toISOString().slice(0, 10)})${email ? `; <${email}> stays unconfirmed` : ''} — reach it by hand, or close it`, by });
    };
    let next = 0;
    const worker = async () => { while (going() && next < todo.length) { const job = todo[next]; next += 1; await one(job).catch((err) => say(`${job.prospect.name}: its pages could not be read for an address (${err.message})`)); } };
    await Promise.all(Array.from({ length: Math.min(AT_ONCE, todo.length) }, worker));
    if (rescued) run.counts.rescued = (run.counts.rescued ?? 0) + rescued;
    return rescued;
  } catch (err) {
    say(`the leads with an unconfirmed address were not looked at (${err.message})`);
    return 0;
  }
};
