import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { walletDir } from '../user-realm.js';
import { readLegacyReceiptRefs } from './legacy-receipt-refs.js';

const directoryOf = (house) => path.join(walletDir(house), 'money-in', 'consumed');
const refOf = (receipt) => `${String(receipt?.kind ?? 'money-in')}:${String(receipt?.ref ?? receipt?.key ?? '')}`;
// Settlement (invoice vs raise) and accounting (company books) are orthogonal:
// one payment settles at most ONE invoice OR raise investor, and is booked ONCE in company books.
export const claimLaneOf = (consumer) => {
  const kind = typeof consumer === 'string' ? consumer.split(':')[0] : consumer?.kind;
  return kind === 'book' ? 'book' : 'settlement';
};
const claimFilename = (key, lane) => `${crypto.createHash('sha256').update(lane === 'book' ? `book:${key}` : key).digest('hex')}.json`;

// impure — registry plus the pre-registry records for one lane ('settlement' | 'book' | 'all').
export const consumedReceiptRefs = async (house, lane = 'all') => {
  const refs = new Set();
  const directory = directoryOf(house);
  const names = await fs.readdir(directory).catch((error) => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  for (const name of names.filter((file) => file.endsWith('.json'))) {
    try {
      const record = JSON.parse(await fs.readFile(path.join(directory, name), 'utf8'));
      const recLane = record?.lane || claimLaneOf(record?.consumer);
      if (record?.key && (lane === 'all' || recLane === lane)) refs.add(record.key);
    } catch { /* skip crash-torn claim file rather than bricking all house billing */ }
  }
  for (const ref of await readLegacyReceiptRefs(house, lane)) refs.add(ref);
  return refs;
};

/**
 * Claim one receipt within its consumer lane ('settlement' for invoice/raise,
 * 'book' for company accounting). impure.
 */
export const claimReceipt = async (house, receipt, consumer) => {
  const key = refOf(receipt);
  const lane = claimLaneOf(consumer);
  if (!/^[a-z-]+:.+$/.test(key) || key.length > 600) return { ok: false, reason: 'receipt reference is invalid' };
  if ((await consumedReceiptRefs(house, lane)).has(key)) {
    return { ok: false, reason: 'that receipt is already consumed — one receipt, one consumer' };
  }
  const directory = directoryOf(house);
  await fs.mkdir(directory, { recursive: true });
  const name = claimFilename(key, lane);
  const dest = path.join(directory, name);
  const tmp = path.join(directory, `.${name}.${crypto.randomBytes(6).toString('hex')}.tmp`);
  try {
    await fs.writeFile(tmp, `${JSON.stringify({ version: 2, lane, key, consumer })}\n`, 'utf8');
    await fs.link(tmp, dest);
    return { ok: true };
  } catch (error) {
    if (error.code === 'EEXIST') return { ok: false, reason: 'that receipt is already consumed — one receipt, one consumer' };
    throw error;
  } finally {
    await fs.unlink(tmp).catch(() => {});
  }
};

/** Release a book claim when a book entry is voided so the receipt can be re-booked. impure. */
export const releaseReceiptClaim = async (house, receipt, lane = 'book') => {
  const key = refOf(receipt);
  if (!/^[a-z-]+:.+$/.test(key)) return;
  const directory = directoryOf(house);
  await fs.unlink(path.join(directory, claimFilename(key, lane))).catch(() => {});
  if (lane === 'book') {
    // Also clean legacy v1 claim file if it belonged to a book consumer.
    const legacy = path.join(directory, claimFilename(key, 'settlement'));
    try {
      const rec = JSON.parse(await fs.readFile(legacy, 'utf8'));
      if (claimLaneOf(rec?.consumer) === 'book') await fs.unlink(legacy).catch(() => {});
    } catch { /* absent or non-book */ }
  }
};
