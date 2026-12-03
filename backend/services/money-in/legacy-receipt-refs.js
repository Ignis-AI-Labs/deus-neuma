// legacy-receipt-refs.js — read-only leaf scanning pre-registry receipt refs
// directly from the house's JSONL ledgers (invoices, raises, company books)
// without importing invoice-store / raise-store / books-store, breaking the
// MV-194 circular dependency while preserving backward-compatible dedupe.
// impure (fs read).

import { officeFile } from '../house-office.js';
import { readJsonLines } from '../jsonl-append.js';
import { companyPath, listCompanies } from '../company-line/company-store.js';
import { foldInvoices } from '../invoices/invoice-shape.js';
import { foldRaise } from '../raise/raise-shape.js';
import { foldBooks } from '../accounts/books-shape.js';

/**
 * Collect every receipt ref already referenced by legacy (pre-registry)
 * invoices, raises, and company books for one house.
 * @param {string} house
 * @returns {Promise<Set<string>>}
 */
export const readLegacyReceiptRefs = async (house, lane = 'all') => {
  const refs = new Set();
  const wantSettlement = lane === 'all' || lane === 'settlement';
  const wantBook = lane === 'all' || lane === 'book';
  const [invoiceLog, { companies }] = await Promise.all([
    wantSettlement ? readJsonLines(officeFile(house, 'treasury', 'invoices.jsonl')) : Promise.resolve({ records: [] }),
    listCompanies(house),
  ]);
  if (wantSettlement) {
    const { invoices } = foldInvoices(invoiceLog.records);
    for (const invoice of invoices) {
      if (invoice.paid?.receipt) refs.add(`money-in:${invoice.paid.receipt}`);
    }
  }
  await Promise.all(companies.map(async (company) => {
    const [raiseLog, booksLog] = await Promise.all([
      wantSettlement ? readJsonLines(companyPath(house, company.id, 'raise.jsonl')) : Promise.resolve({ records: [] }),
      wantBook ? readJsonLines(companyPath(house, company.id, 'books.jsonl')) : Promise.resolve({ records: [] }),
    ]);
    if (wantSettlement) {
      const raise = foldRaise(raiseLog.records);
      for (const investor of raise.investors ?? []) {
        const received = investor.closed?.received;
        if (received?.ref) refs.add(`${received.kind}:${received.ref}`);
      }
    }
    if (wantBook) {
      const books = foldBooks(booksLog.records);
      for (const entry of books.entries ?? []) {
        if (entry.receipt?.ref) refs.add(`${entry.receipt.kind}:${entry.receipt.ref}`);
      }
    }
  }));
  return refs;
};
