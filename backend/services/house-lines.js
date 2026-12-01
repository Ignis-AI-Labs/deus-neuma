/**
 * THE STANDING LINES (Design note, 2026-11-23: […]).
 *
 * Two housemates share ONE standing line. Each side keeps one chat for it in its own lane (a being's chats are
 * its own; nobody reads another's lane), so a pair has two chats, one per side, and each has a stable address.
 * Everything the two say to each other in the background lands there and is built on: no new chat per message.
 *
 * This module is the book: which chat is which side's line with whom, and the messages on their way. The chat
 * is an ordinary session, so it shows in CHATS, can be opened and read by the operator, and compacts itself at
 * the context boundary like any other (portal-turn-persist.js). Who may run, and when, is the house clock's law
 * (house-clock/wake-gate.js); nothing here decides that.
 *
 * Kept in the wallet's own realm, never inside a lane: a being cannot rewrite who its lines are with.
 *
 * impure — reads and writes the wallet's lines book and its waiting messages.
 */
import fs from 'fs/promises';
import path from 'path';
import { randomUUID } from 'crypto';
import neumaWorkspace from '../../core/workspace/neuma-workspace.js';
import { mintSessionId } from '../../core/workspace/session-id.js';
import { walletDir, writeJsonAtomic } from './user-realm.js';
import { setChatLabel } from './user-chat-labels.js';
import { createLogger } from './logger.js';

const log = createLogger('HouseLines');

/** pure — one key for a pair, whichever side asks. */
export const lineKey = (a, b) => [String(a), String(b)].sort().join('|');

/** pure — the name a side's line carries in CHATS. */
export const lineTitle = (peerName) => `LINE WITH ${String(peerName || 'A HOUSEMATE').toUpperCase()}`.slice(0, 60);

const bookPath = (wallet) => path.join(walletDir(wallet), 'lines', 'lines.json');
const waitingPath = (wallet, id) => path.join(walletDir(wallet), 'lines', 'waiting', `${String(id).replace(/[^A-Za-z0-9_-]/g, '')}.json`);

const readBook = async (wallet) => {
  try {
    const parsed = JSON.parse(await fs.readFile(bookPath(wallet), 'utf8'));
    return parsed && typeof parsed === 'object' && parsed.pairs && typeof parsed.pairs === 'object' ? parsed : { pairs: {} };
  } catch (err) {
    if (err?.code === 'ENOENT') return { pairs: {} };
    throw err;
  }
};

// One writer at a time per wallet: two messages arriving together must not mint two lines for one pair.
const chains = new Map();
const serialize = (wallet, fn) => {
  const key = String(wallet).toLowerCase();
  const next = (chains.get(key) || Promise.resolve()).catch(() => {}).then(fn);
  const held = next.catch(() => {}).finally(() => { if (chains.get(key) === held) chains.delete(key); });
  chains.set(key, held);
  return next;
};

/**
 * A side's line with a housemate, if it has one: the session in `seat`'s lane. Never creates. impure.
 * @returns {Promise<?string>} the session id
 */
export const lineSessionOf = async (wallet, seat, peer) => (await readBook(wallet)).pairs[lineKey(seat, peer)]?.[seat] ?? null;

/**
 * A side's line with a housemate: the same chat every time, made once. impure.
 * @param {string} wallet
 * @param {string} seat - whose side (its lane holds the chat)
 * @param {string} peer - the housemate on the other end
 * @param {string} peerName - for the chat's name in CHATS
 * @returns {Promise<{sessionId: string, created: boolean}>}
 */
export const lineSessionFor = (wallet, seat, peer, peerName) => serialize(wallet, async () => {
  const book = await readBook(wallet);
  const key = lineKey(seat, peer);
  const have = book.pairs[key]?.[seat];
  if (have) return { sessionId: have, created: false };
  const sessionId = mintSessionId();
  await neumaWorkspace.createSession(seat, sessionId);
  book.pairs[key] = { ...(book.pairs[key] || {}), [seat]: sessionId };
  await fs.mkdir(path.dirname(bookPath(wallet)), { recursive: true });
  await writeJsonAtomic(bookPath(wallet), book);
  await setChatLabel(wallet, seat, sessionId, lineTitle(peerName)).catch((err) => log.warn('line not named', { seat, error: err?.message }));
  log.info('standing line opened', { seat, peer, sessionId });
  return { sessionId, created: true };
});

/**
 * Keep a message that is on its way to a housemate's line: the wake queue carries only its id. impure.
 * @param {string} wallet
 * @param {{to: string, from: {lane: string, chat: string, name: string, title: ?string}, body: string, re?: string}} message
 * @returns {Promise<string>} its id
 */
export const keepLineMessage = async (wallet, message) => {
  const id = randomUUID();
  await fs.mkdir(path.dirname(waitingPath(wallet, id)), { recursive: true });
  await writeJsonAtomic(waitingPath(wallet, id), { id, ...message, at: new Date().toISOString() });
  return id;
};

/** A waiting message by id, or null when it is gone or unreadable. impure. */
export const readLineMessage = async (wallet, id) => {
  try {
    return JSON.parse(await fs.readFile(waitingPath(wallet, id), 'utf8'));
  } catch {
    return null;
  }
};

/** The message was read on its line: it no longer waits. Never throws. impure. */
export const dropLineMessage = async (wallet, id) => { await fs.rm(waitingPath(wallet, id), { force: true }).catch(() => {}); };
