// lead-country-routes — the operator puts on record where a lead's company is, after the deeper look an email marked
// COUNTRY TO CHECK waits for (sales/country-hold.js; Design note, 2026-11-25: […]). It only fills a country the company's pages did not state; the
// send that follows puts it to the house's never-list. Mounted inside lead-engine-routes.js, behind its auth.
import express from 'express';
import { readProspects, noteProspectCountry } from '../services/sales/sales-store.js';
import { leadLedgerFor } from '../services/leads/lead-ledger.js';
import { readNeverList } from '../services/legal/never-list.js';
import { neverSign, placeName } from '../services/sales/never-countries.js';
import { createLogger } from '../services/logger.js';

const log = createLogger('LeadCountryRoutes');
const router = express.Router();

// {country} — the two-letter ISO code of where the lead's company is.
router.post('/leads/:id/country', async (req, res) => {
  const country = String(req.body?.country ?? '').trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(country)) return res.status(400).json({ error: 'country: the two-letter code of where the company is (e.g. "US")' });
  try {
    const lead = (await (await leadLedgerFor(req.walletAddress)).load()).find((l) => l.id === req.params.id);
    if (!lead) return res.status(404).json({ error: 'no such lead' });
    const company = (await readProspects(req.walletAddress)).find((p) => p.leadId === lead.id && !p.placed);
    if (!company) return res.status(404).json({ error: 'this lead has no scored company on record — nothing holds its email for a country' });
    if (company.country) return res.status(409).json({ error: `${company.name} is already on record in ${placeName(company.country)}` });
    await noteProspectCountry(req.walletAddress, company.id, country, 'operator', 'operator');
    const never = neverSign({ country, domain: company.domain, emails: [lead.contact] }, (await readNeverList(req.walletAddress)).codes);
    log.info('A lead\'s country was put on record by the operator', { lead: lead.id, country, never: Boolean(never) });
    return res.json({ ok: true, country, name: placeName(country), never: never ? never.why : null });
  } catch (error) {
    log.error('The lead\'s country could not be put on record', { error: error.message });
    return res.status(500).json({ error: 'Could not put the country on record' });
  }
});

export default router;
