/**
 * THE SERVING GATE'S LINE TOKEN — machine-local proof that a request's `x-neuma-line` priority belongs to NEUMA.
 *
 * Without a token, any local caller could send `x-neuma-line: turn` or `scan` and cut in front of the operator.
 * gate-launch.js generates a fresh 32-byte hex token per launch, passes it to gate-main.js via NEUMA_GATE_LINE_TOKEN,
 * and writes it atomically (mode 0o600) beside substrate-claim.json so NEUMA processes attach it on local requests.
 */
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { chmodSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const GATE_LINE_TOKEN_HEADER = 'x-neuma-line-token';

/** Pure path helper (env-scoped via NEUMA_SUBSTRATE_CLAIM_DIR). */
export const gateLineTokenPath = () => path.join(
  process.env.NEUMA_SUBSTRATE_CLAIM_DIR || path.join(os.homedir(), '.neuma'),
  'serving-gate-token',
);

/** Impure — a fresh 32-byte hex line token per gate launch. */
export const generateGateLineToken = () => randomBytes(32).toString('hex');

/**
 * Pure — timing-safe match between the gate's configured token and a presented header value.
 * Fail-closed on missing, empty, or non-string inputs (e.g. duplicate-header arrays).
 * @param {unknown} expected
 * @param {unknown} presented
 * @returns {boolean}
 */
export const tokenMatches = (expected, presented) => {
  if (typeof expected !== 'string' || expected.length === 0) return false;
  if (typeof presented !== 'string' || presented.length === 0) return false;
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(presented, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
};

/**
 * Impure — atomically persist the gate's line token (mode 0o600) beside substrate-claim.json.
 * @param {string} token
 * @returns {string} written file path
 */
export const writeGateLineToken = (token) => {
  const file = gateLineTokenPath();
  const dir = path.dirname(file);
  mkdirSync(dir, { recursive: true });
  const tmp = `${file}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
  try {
    writeFileSync(tmp, token, { mode: 0o600 });
    chmodSync(tmp, 0o600);
    renameSync(tmp, file);
    return file;
  } catch (err) {
    try { rmSync(tmp, { force: true }); } catch { /* ignore cleanup failure */ }
    throw err;
  }
};

/** Impure — read the current machine-local line token, or null when absent/unreadable. */
export const readGateLineToken = () => {
  try {
    const raw = readFileSync(gateLineTokenPath(), 'utf8').trim();
    return raw.length > 0 ? raw : null;
  } catch {
    return null;
  }
};

/**
 * Impure — best-effort cleanup of the line token file. When `expectedToken` is given, only removes
 * the file if it still holds that token so an exiting gate never erases a newer launch's token.
 * @param {string|null} [expectedToken]
 */
export const clearGateLineToken = (expectedToken = null) => {
  try {
    const file = gateLineTokenPath();
    if (expectedToken !== null && readFileSync(file, 'utf8').trim() !== expectedToken) return;
    rmSync(file, { force: true });
  } catch { /* already gone */ }
};
