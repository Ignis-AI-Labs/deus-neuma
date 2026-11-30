// Proving tests for the 2026-11-28 CRM & sales pipeline audit fixes (Rule 0: real stores & pure laws, zero mocks).
import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createLeadLedger, personTouches, formerContacts, kindOf } from '../../backend/services/leads/lead-ledger.js';
import { readReply } from '../../backend/services/sales/reply-reading.js';
import { upkeepDue } from '../../backend/services/sales/lead-upkeep.js';
import { countryHoldOf } from '../../backend/services/sales/country-hold.js';
import { foldProspects } from '../../backend/services/sales/prospect-shape.js';
import { readSpendReservations, reserveCheck } from '../../backend/services/sales/lead-spend.js';
import { campaignChoices, sentRows, isAutoReply } from '../../frontend/app/RelinkShell/company-line/sales-pipeline-view.js';
import { routeMail } from '../../backend/services/mail-watch/mail-watch.js';

const dirs = [];
const tempDir = () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'crm-audit-'));
  dirs.push(dir);
  return dir;
};
afterEach(() => { while (dirs.length) rmSync(dirs.pop(), { recursive: true, force: true }); });

describe('CRM audit fixes — real stores and pure laws', () => {
  it('CRM-07: merging two leads with different addresses keeps personTouches intact and preserves formerContacts', async () => {
    const file = path.join(tempDir(), 'leads.json');
    const ledger = createLeadLedger({ path: () => file });
    const keep = await ledger.add({ name: 'Ada', contact: 'ada@acme.io', source: 'lead engine [a]', addedBy: 'op' });
    const drop = await ledger.add({ name: 'Ada', contact: 'ada.alt@acme.io', source: 'lead engine [a]', addedBy: 'op' });
    await ledger.touch(keep.id, { status: 'contacted', direction: 'out', messageId: '<m1@h>', note: 'first email', by: 'merc' });
    await ledger.touch(drop.id, { status: 'replied', direction: 'in', note: 'their reply', by: 'mail-watch' });
    const merged = await ledger.merge(keep.id, drop.id, { by: 'op' });
    expect(merged.ok).toBe(true);
    expect(formerContacts(merged.lead)).toContain('ada.alt@acme.io');
    const keptTouches = personTouches(merged.lead);
    expect(keptTouches.some((t) => t.direction === 'out' && t.messageId === '<m1@h>')).toBe(true);
    expect(keptTouches.some((t) => t.direction === 'in')).toBe(true);
  });

  it('CRM-13: re-filing a lead kind back to unsorted actually removes the previous kind', async () => {
    const file = path.join(tempDir(), 'leads.json');
    const ledger = createLeadLedger({ path: () => file });
    const lead = await ledger.add({ name: 'Sam', contact: 'sam@acme.io', source: 'manual', kind: 'partner', addedBy: 'op' });
    expect(kindOf(lead)).toBe('partner');
    const res = await ledger.touch(lead.id, { kind: 'unsorted', by: 'op' });
    expect(res.ok).toBe(true);
    expect(res.lead.kind).toBeUndefined();
    expect(kindOf(res.lead)).toBe('unsorted');
  });

  it('CRM-17: polite out-of-office auto-replies stay auto and are never misclassified as no', () => {
    const ooo = readReply({
      subject: 'Re: Umbrae: Raising Our Seed Round',
      text: 'I am currently out of the office until Monday with limited access to email. Wish you well and best of luck!',
      from: 'partner@fund.io',
    });
    expect(ooo.says).toBe('auto');
    expect(isAutoReply({ text: 'Estoy fuera de la oficina hasta el lunes.' })).toBe(true);
    expect(isAutoReply({ said: { says: 'auto' }, text: 'anything' })).toBe(true);
  });

  it('CRM-19: editing CRM tags/notes does not reset the 3-day follow-up clock', () => {
    const now = Date.parse('2026-11-28T12:00:00Z');
    const fourDaysAgo = '2026-11-24T12:00:00Z';
    const oneHourAgo = '2026-11-28T11:00:00Z';
    const due = upkeepDue({
      now,
      leads: [{
        id: 'l1', name: 'Pat', contact: 'pat@acme.io', status: 'contacted', kind: 'buyer',
        touches: [
          { at: fourDaysAgo, direction: 'out', status: 'contacted', note: 'first email' },
          { at: oneHourAgo, note: 'updated tags: vip' },
        ],
      }],
    });
    expect(due.some((d) => d.kind === 'follow-up' && d.leadId === 'l1' && d.days === 4)).toBe(true);
  });

  it('CRM-19: countryHoldOf still catches never-list domains on manual leads without an audience origin', () => {
    const held = countryHoldOf({
      to: ['person@company.ir'],
      leads: [{ id: 'l1', name: 'Manual', contact: 'person@company.ir' }],
      prospects: [],
      origins: new Map(),
      never: ['IR'],
    });
    expect(held).toMatch(/never written to/i);
  });

  it('CRM-10: rescoring a prospect clears stale failedRequired/belongsTo/placed, deduplicates people, and sets validated', () => {
    const folded = foldProspects([
      { type: 'found', at: '2026-11-20T00:00:00Z', prospect: { id: 'p1', segmentId: 's1', domain: 'a.io', name: 'A', fit: [], misfit: [], match: 1, failedRequired: ['base'], belongsTo: 's2', placed: true, people: [{ name: 'Jo', role: 'CEO', email: 'jo@a.io' }] } },
      { type: 'scored', id: 'p1', at: '2026-11-28T00:00:00Z', validated: true, prospect: { fit: [{ criterion: 'c', score: 5, reasoning: 'solid' }], misfit: [], match: 3, source: 'https://a.io/', people: [{ name: 'Jo', role: 'CEO', email: 'jo@a.io' }] } },
    ]);
    expect(folded[0].failedRequired).toBeUndefined();
    expect(folded[0].belongsTo).toBeUndefined();
    expect(folded[0].placed).toBeUndefined();
    expect(folded[0].validated).toBe(true);
    expect(folded[0].people).toHaveLength(1);
  });

  it('CRM-22 & CRM-23: closed campaigns disappear from campaignChoices and never-emailed lost leads stay out of sentRows', () => {
    const choices = campaignChoices({
      campaigns: [{ id: 'c1', name: 'Open', state: 'open' }, { id: 'c2', name: 'Archived', state: 'closed' }],
      segments: [], prospects: [], leads: [], outbox: { drafts: [] },
    });
    expect(choices.map((c) => c.id)).toEqual(['all', 'c1']);
    const sent = sentRows({
      leads: [
        { id: 'l1', contact: 'a@b.io', status: 'lost', thread: [] },
        { id: 'l2', contact: 'c@d.io', status: 'contacted', thread: [{ way: 'out' }] },
      ],
      upkeep: [],
    }, 'all');
    expect(sent.map((l) => l.id)).toEqual(['l2']);
  });

  it('CRM-18: routeMail normalizes +tag emails cleanly', () => {
    const routed = routeMail({
      from: 'Alice <Alice+tag@Acme.IO>',
      investors: [],
      leads: [{ id: 'l1', contact: 'alice+tag@acme.io' }],
      mercator: 'merc-1',
      holder: null,
    });
    expect(routed).toEqual({ seat: 'merc-1', thread: 'lead [l1]' });
  });

  it('CRM-12: expired spend reservations automatically release after TTL', async () => {
    const prevRealm = process.env.NEUMA_REALM_ROOT;
    process.env.NEUMA_REALM_ROOT = tempDir();
    try {
      const wallet = '0x' + '1'.repeat(40);
      const res = await reserveCheck(wallet, 2);
      expect(res.ok).toBe(true);
      expect(await readSpendReservations(wallet, Date.now())).toHaveLength(1);
      expect(await readSpendReservations(wallet, Date.now() + 20 * 60_000)).toHaveLength(0);
    } finally {
      if (prevRealm === undefined) delete process.env.NEUMA_REALM_ROOT;
      else process.env.NEUMA_REALM_ROOT = prevRealm;
    }
  });
});
