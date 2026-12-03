import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { getRealmRoot, setRealmRoot } from '../../backend/services/user-realm.js';
import { claimReceipt, consumedReceiptRefs } from '../../backend/services/money-in/receipt-consumption.js';
import { bookEntry, voidEntry } from '../../backend/services/accounts/books-store.js';
import { makeEntry } from '../../backend/services/accounts/books-shape.js';
import { makeCompany, openCompany } from '../../backend/services/company-line/company-store.js';
import {
  foldRaise, makeMandate, makeInvestor, judgeUpdate, judgeClear, judgeCloseInvestor,
} from '../../backend/services/raise/raise-shape.js';
import { treasuryMarks } from '../../backend/services/treasury/treasury-flight.js';
import { spendNewsOf } from '../../backend/services/treasury/spend-news.js';
import { spendOutcome } from '../../backend/services/intents/wallet-send.js';

const WALLET = '0x3333333333333333333333333333333333333333';
const NOW = '2026-11-29T12:00:00.000Z';

describe('Track C — Accounting, LP & Raise Integrity (Rule 0 real tests)', () => {
  let tmp;
  let prevRealm;

  beforeEach(async () => {
    tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'track-c-'));
    prevRealm = getRealmRoot();
    setRealmRoot(path.join(tmp, 'realm'));
  });

  afterEach(async () => {
    setRealmRoot(prevRealm);
    await fs.rm(tmp, { recursive: true, force: true });
  });

  it('separates settlement (invoice/raise) from company books and allows re-booking after void', async () => {
    const receipt = { kind: 'money-in', ref: 'base:0xabc:0' };
    // Invoice claims settlement lane; raise is blocked on the same receipt
    expect((await claimReceipt(WALLET, receipt, { kind: 'invoice', id: 'inv-1' })).ok).toBe(true);
    expect((await claimReceipt(WALLET, receipt, { kind: 'raise', id: 'r-1' })).ok).toBe(false);

    // Company books can still book the settled receipt once, void it, and re-book it
    const company = await openCompany(WALLET, makeCompany({ name: 'Ignis Co', mode: 'field', openedBy: 'operator', now: NOW }));
    const entry1 = makeEntry({
      receipt,
      matched: { direction: 'in', amount: 500, currency: 'USDC', date: NOW },
      category: 'revenue',
      memo: 'Invoice settlement',
      by: 'logista',
      now: NOW,
    });
    expect((await bookEntry(WALLET, company.id, entry1)).ok).toBe(true);
    expect((await consumedReceiptRefs(WALLET, 'book')).has('money-in:base:0xabc:0')).toBe(true);

    // Void releases book claim so re-booking succeeds
    expect((await voidEntry(WALLET, company.id, entry1.id, { reason: 'Wrong category', by: 'logista', at: NOW })).ok).toBe(true);
    expect((await consumedReceiptRefs(WALLET, 'book')).has('money-in:base:0xabc:0')).toBe(false);

    const entry2 = makeEntry({
      receipt,
      matched: { direction: 'in', amount: 500, currency: 'USDC', date: NOW },
      category: 'investment',
      memo: 'Rebooked cleanly',
      by: 'logista',
      now: NOW,
    });
    expect((await bookEntry(WALLET, company.id, entry2)).ok).toBe(true);
    // Voiding entry2 releases both the ledger entry and its book claim
    expect((await voidEntry(WALLET, company.id, entry2.id, { reason: 'Cleanup', by: 'logista', at: NOW })).ok).toBe(true);
    expect((await consumedReceiptRefs(WALLET, 'book')).has('money-in:base:0xabc:0')).toBe(false);
  });

  it('blocks raise/update state-machine bypasses, pre-signing 506(b) clearance without relationship, and closing on paused mandate', () => {
    const mandate = makeMandate({
      amount: 100000, currency: 'USD', instrument: 'safe',
      valuation: { low: 1000000, high: 2000000, basis: 'Two reviewed seed comparables' },
      useOfFunds: 'Twelve months of local inference research.',
      route: { kind: '506b', jurisdiction: 'US' },
      limits: { perDay: 3, followUps: 2 },
      minCheck: 1000, by: 'quae', now: NOW,
    });
    const invNoRel = makeInvestor({
      name: 'Stranger VC', email: 's@vc.example', thesis: 'Backs sovereign AI infra', why: 'Clear infra overlap', by: 'spec', now: NOW,
    });
    const invWithRel = makeInvestor({
      name: 'Known Angel', email: 'k@angel.example', thesis: 'Backs sovereign AI infra', why: 'Prior founder intro', relationship: 'Met in 2025', by: 'spec', now: NOW,
    });

    // Pre-signing 506(b) draft still blocks clearing investor with no prior relationship
    const draftState = foldRaise([{ type: 'mandate', mandate, at: NOW }, { type: 'investor', investor: invNoRel, at: NOW }]);
    expect(judgeClear(draftState, { investorId: invNoRel.id, verdict: 'cleared', note: null, by: 'prae', now: NOW }).ok).toBe(false);
    // Listed investor cannot be jumped straight to interested via raise/update
    expect(judgeUpdate(draftState, { investorId: invNoRel.id, status: 'interested', note: 'Tried to bypass', by: 'merc', now: NOW }).ok).toBe(false);

    // Refused, declined, and closed investors cannot be flipped via raise/update
    const refusedState = foldRaise([
      { type: 'mandate', mandate, at: NOW },
      { type: 'investor', investor: invNoRel, at: NOW },
      { type: 'cleared', id: invNoRel.id, verdict: 'refused', note: 'No prior relationship', by: 'prae', now: NOW },
    ]);
    expect(judgeUpdate(refusedState, { investorId: invNoRel.id, status: 'interested', note: 'Overriding counsel', by: 'merc', now: NOW }).ok).toBe(false);

    const declinedState = foldRaise([
      { type: 'mandate', mandate, at: NOW },
      { type: 'investor', investor: invWithRel, at: NOW },
      { type: 'cleared', id: invWithRel.id, verdict: 'cleared', note: null, by: 'prae', now: NOW },
      { type: 'update', id: invWithRel.id, status: 'declined', note: 'Passed for now', by: 'merc', now: NOW },
    ]);
    expect(judgeUpdate(declinedState, { investorId: invWithRel.id, status: 'interested', note: 'Reopening a no', by: 'merc', now: NOW }).ok).toBe(false);

    // Paused mandate refuses judgeCloseInvestor
    const pausedSoundState = foldRaise([
      { type: 'mandate', mandate, at: NOW },
      { type: 'signed', id: mandate.id, account: { kind: 'bank', reference: 'WIRE' }, by: 'operator', at: NOW },
      { type: 'investor', investor: invWithRel, at: NOW },
      { type: 'cleared', id: invWithRel.id, verdict: 'cleared', note: null, by: 'prae', now: NOW },
      { type: 'update', id: invWithRel.id, status: 'interested', note: 'Wants in', by: 'merc', now: NOW },
      { type: 'terms', id: invWithRel.id, amount: 25000, valuation: 1500000, notes: null, by: 'quae', now: NOW },
      { type: 'terms-check', id: invWithRel.id, verdict: 'sound', note: null, by: 'prae', now: NOW },
      { type: 'paused', note: 'Hold', by: 'operator', at: NOW },
    ]);
    const closePaused = judgeCloseInvestor(pausedSoundState, {
      investorId: invWithRel.id, signedPapers: true, accreditedVerified: true, receipt: null, reference: 'WIRE-12345', now: NOW,
    });
    expect(closePaused.ok).toBe(false);
    expect(closePaused.reason).toMatch(/paused/i);
  });

  it('surfaces uncertain spends in wallet-send, treasury flight check, and spend-news', () => {
    const out = spendOutcome({ status: 'uncertain', txHash: '0xdead', reason: 'rpc timeout' }, { to: WALLET, value: 0.1 });
    expect(out.ok).toBe(false);
    expect(out.uncertain).toBe(true);
    expect(out.txHash).toBe('0xdead');

    const marks = treasuryMarks({
      officer: { laneId: 'quae' },
      officerName: 'Quaestor',
      lanes: [{
        neumaId: 'rugevil', name: 'Rugevil', address: WALLET, baseEth: '1.0',
        thresholdEth: 0, allowlistCount: 1, custody: 'sealed',
        records: [{ id: 'sp1', status: 'uncertain', value: '0.1', txHash: '0xdead', requestedAt: NOW }],
      }],
      capEth: '0.5',
      rawSigningRefused: true,
      nowMs: Date.parse(NOW),
    });
    expect(marks.find((m) => m.id === 'pending').state).toBe('fail');

    const news = spendNewsOf([{
      id: 'sp1', status: 'uncertain', value: '0.1', to: WALLET, txHash: '0xdead', failure: 'timeout', resolvedAt: NOW,
    }], Date.parse(NOW));
    expect(news.ids).toEqual(['sp1']);
    expect(news.text).toMatch(/UNCERTAIN/);
  });
});
