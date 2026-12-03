/**
 * platform-silo-key.js — the installation's local NITE silo signing key.
 *
 * Every Neuma installation issues and holds its own secp256k1 platform signing
 * key so compiled silos are cryptographically attested locally — and co-signed
 * into full `silo-seal/1` dual seals whenever a being's own wallet key is
 * unlocked in hand (seal-silo.js).
 *
 * Stored encrypted at rest under `getDataRoot()/platform-silo-key.json` (mode
 * 0o600) via the workspace master envelope (`DNA_ENCRYPTION_KEY`), never as a
 * plaintext private key on disk. Keyed by resolved data-root path so isolated
 * test roots never share keys across temp homes.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { getDataRoot } from './data-root.js';
import { encryptEnvelope, decryptEnvelope } from '../../core/workspace/workspace-crypto.js';
import { generateKeypair, signMessage } from '../../core/weave/keypair.js';
import { createLogger } from './logger.js';

const log = createLogger('PlatformSiloKey');
const KEY_FILE = 'platform-silo-key.json';
const KEY_SCHEMA = 'neuma-platform-silo-key/1';

// Cache per dataRoot + encryption-key presence so repointed test roots isolate cleanly.
const signerCache = new Map();

const keyFilePath = () => path.join(getDataRoot(), KEY_FILE);

// impure — atomic 0o600 write of the encrypted platform key envelope
const writeEncryptedKey = async (filePath, record) => {
  const dir = path.dirname(filePath);
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  const envelope = encryptEnvelope(record);
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(envelope, null, 2), { mode: 0o600 });
  await fs.rename(tmp, filePath);
};

// impure — read & decrypt existing key, or mint & seal a new one
const loadOrCreateKeypair = async (filePath) => {
  if (!process.env.DNA_ENCRYPTION_KEY) {
    // Ephemeral process-only fallback when a bare unit test runs without DNA_ENCRYPTION_KEY;
    // never writes an unencrypted private key to disk.
    const generated = generateKeypair();
    return { address: generated.address, privateKey: generated.privateKey, persisted: false };
  }
  try {
    const raw = JSON.parse(await fs.readFile(filePath, 'utf8'));
    const decrypted = decryptEnvelope(raw);
    if (decrypted?.schema === KEY_SCHEMA && decrypted.privateKey && decrypted.address) {
      return { address: decrypted.address, privateKey: decrypted.privateKey, persisted: true };
    }
  } catch (err) {
    if (err?.code !== 'ENOENT') {
      log.warn('platform silo key unreadable — minting a fresh installation key', { err: err.message });
    }
  }
  const generated = generateKeypair();
  const record = {
    schema: KEY_SCHEMA,
    address: generated.address,
    privateKey: generated.privateKey,
    createdAt: new Date().toISOString(),
  };
  await writeEncryptedKey(filePath, record);
  log.info('issued local platform silo signing key', { address: generated.address });
  return { address: generated.address, privateKey: generated.privateKey, persisted: true };
};

/**
 * Resolve this installation's platform silo signer `{ address, persisted, sign }`.
 * Private key stays inside closure; callers only receive `address` and `sign(subject)`.
 * impure (fs + crypto on cold load).
 */
export const getPlatformSiloSigner = async () => {
  const filePath = keyFilePath();
  const cacheKey = `${filePath}::${Boolean(process.env.DNA_ENCRYPTION_KEY)}`;
  let pending = signerCache.get(cacheKey);
  if (!pending) {
    pending = loadOrCreateKeypair(filePath).then(({ address, privateKey, persisted }) => Object.freeze({
      address,
      persisted,
      sign: (subject) => signMessage(privateKey, subject),
    })).catch((err) => {
      signerCache.delete(cacheKey);
      throw err;
    });
    signerCache.set(cacheKey, pending);
  }
  return pending;
};

/** Clear in-memory signer cache (for tests that rotate DNA_ENCRYPTION_KEY or NEUMA_DATA_ROOT). */
export const resetPlatformSiloSignerCache = () => {
  signerCache.clear();
};
