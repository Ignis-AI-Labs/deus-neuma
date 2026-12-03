import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

const EVM_ADDR = /^0x[0-9a-f]{40}$/i;

// Reserve one atomic nonce file inside `dir` (plain non-secret nonce counter).
const reserveInDir = async (dir, startNonce) => {
  if (!Number.isSafeInteger(startNonce) || startNonce < 0) throw new Error('LP nonce record is invalid');
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  let next = startNonce;
  for (let attempts = 0; attempts < 10000; attempts += 1) {
    const finalPath = path.join(dir, `${next}.json`);
    const tempPath = path.join(dir, `${next}.${process.pid}.${crypto.randomBytes(8).toString('hex')}.tmp`);
    await fs.writeFile(tempPath, `${JSON.stringify({ next })}\n`, { mode: 0o600 });
    try {
      await fs.link(tempPath, finalPath);
      return next;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      next += 1;
    } finally {
      await fs.rm(tempPath, { force: true });
    }
  }
  throw new Error('LP nonce space is exhausted');
};

/** Per-wallet LP nonce reservations, assigned onto the NeumaWorkspace facade. */
export const createLpNonceDomain = () => Object.freeze({
  /**
   * Reserve one LP nonce for an EVM signer address OUTSIDE `workspacesRoot`
   * (sibling `<root>/../lp-nonces/<addr>/`), so `listNeuma()` never sees a
   * phantom `0x...` workspace lane.
   */
  async consumeLpNonceForAddress(address, pendingNonce) {
    const addr = String(address ?? '').trim().toLowerCase();
    if (!EVM_ADDR.test(addr)) throw new Error('LP nonce address is invalid');
    const dir = path.join(path.dirname(this.root), 'lp-nonces', addr);
    let current = null;
    try {
      current = await this._readTrustedJSON(path.join(dir, 'lp-nonce.json'));
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    if (current !== null && (!Number.isSafeInteger(current?.next) || current.next < 0)) {
      throw new Error('LP nonce record is invalid');
    }
    return reserveInDir(dir, Math.max(Number(pendingNonce), current?.next ?? 0));
  },

  /** Reserve one LP nonce atomically across processes. A crash leaves a gap, never a replacement. */
  async consumeLpNonce(neumaId, pendingNonce) {
    if (EVM_ADDR.test(String(neumaId ?? '').trim())) {
      return this.consumeLpNonceForAddress(neumaId, pendingNonce);
    }
    const filePath = path.join(this._path(neumaId), 'config', 'lp-nonce.json');
    let current = null;
    try {
      current = await this._readTrustedJSON(filePath);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    if (current !== null && (!Number.isSafeInteger(current?.next) || current.next < 0)) {
      throw new Error('LP nonce record is invalid');
    }
    const start = Math.max(Number(pendingNonce), current?.next ?? 0);
    const dir = path.join(this._path(neumaId), 'config', 'lp-nonces');
    return reserveInDir(dir, start);
  },
});
