// country-hold — the last look before a sales email leaves: where the company it goes to is.
//
// Design note, 2026-11-25: […] So an unknown
// country stops nothing on the way to the outbox (the lead is filed, its research and first email are written and
// staged), and SEND is where it stops: an email to a company whose pages state no country is HELD, marked COUNTRY TO
// CHECK, until a country stands on its record (the operator's word after a deeper look, or the seat's sales/country
// from a page that says so). A country that stands is put to the house's never-list at that same moment (legal/
// never-list.js, never-countries.js), whatever was checked when the email was written.
// A recipient no audience found (they wrote in, or were added by hand) has no company on record here, and is not held.

import { readCampaigns, readSegments, readProspects } from './sales-store.js';
import { leadOrigins } from './campaign-shape.js';
import { neverSign } from './never-countries.js';
import { normalizeEmail } from './suppress-shape.js';
import { leadLedgerFor } from '../leads/lead-ledger.js';
import { readNeverList } from '../legal/never-list.js';

/**
 * pure — why an email to these recipients may not leave yet, or null: a company with no country stated (COUNTRY TO
 * CHECK), or one in a place on the never-list.
 * @param {{to: string[], leads: object[], prospects: object[], origins: Map<string, object>, never: string[]}} read
 */
export const countryHoldOf = ({ to, leads, prospects, origins, never }) => {
  for (const address of to.map(normalizeEmail)) {
    const lead = leads.find((l) => normalizeEmail(l.contact) === address);
    const origin = lead ? origins.get(lead.id) : null;
    if (origin?.countryOpen) return `COUNTRY TO CHECK — ${lead.name || address}: its company's pages state no country. Look deeper, then put its country on record (it must not be a place on your never-list); the email waits here until then`;
    const company = lead ? prospects.find((p) => p.leadId === lead.id && !p.placed) ?? null : null;
    const sign = neverSign({ country: origin?.country ?? null, domain: company?.domain ?? address.split('@')[1] ?? '', emails: [address] }, never);
    if (sign) return `never written to — ${lead?.name || address}: ${sign.why}`;
  }
  return null;
};

/**
 * impure — the same, from the house's records now.
 * @param {string} wallet
 * @param {string[]} to
 * @returns {Promise<?string>}
 */
export const countryHold = async (wallet, to) => {
  const [leads, campaigns, segments, prospects, never] = await Promise.all([
    leadLedgerFor(wallet).then((l) => l.load()), readCampaigns(wallet), readSegments(wallet), readProspects(wallet), readNeverList(wallet)]);
  const mine = leads.filter((l) => to.some((a) => normalizeEmail(a) === normalizeEmail(l.contact)));
  return countryHoldOf({ to, leads: mine, prospects, origins: leadOrigins({ campaigns, segments, prospects, leads: mine }), never: never.codes });
};
