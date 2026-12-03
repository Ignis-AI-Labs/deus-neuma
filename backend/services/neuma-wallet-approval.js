/**
 * neuma-wallet-approval — provider resolution, value parsing, per-neuma send/approval
 * locks, rate limiting, and witness approval signature verification.
 *
 * Extracted leaf from neuma-wallet-spend.js so neuma-wallet-spend.js stays well under
 * the 500-line size law. Direction law: neuma-wallet-spend.js → this module (never reverse).
 */

import { ethers } from 'ethers';
import { getAppConfig } from '../config.js';
import neumaWorkspace from '../../core/workspace/neuma-workspace.js';
import { buildApprovalMessage } from '../../core/wallet/spend-policy.js';

export const TX_RATE_LIMIT = 10;
export const TX_RATE_WINDOW_MS = 60 * 60 * 1000;
export const MAX_TX_VALUE_ETH = '0.1';
export const MAX_TX_VALUE_WEI = ethers.parseEther(MAX_TX_VALUE_ETH);
export const MAX_PENDING_SPENDS = 50;
export const DEFAULT_SPEND_CHAIN_ID = 8453;

export const NEUMA_WALLET_NETWORKS = Object.freeze({
  'base': Object.freeze({ cfgKey: 'baseMainnetRpcUrl', publicRpc: 'https://mainnet.base.org', chainId: 8453 }),
  'base-sepolia': Object.freeze({ cfgKey: 'baseSepoliaRpcUrl', publicRpc: 'https://sepolia.base.org', chainId: 84532 }),
});

/** Pure — resolve requested network to supported Base chain key. */
export const walletNetworkKey = (network) => (Object.hasOwn(NEUMA_WALLET_NETWORKS, network) ? network : 'base');

/** Pure — resolve RPC URL for a neuma-wallet network. */
export const resolveWalletRpc = (network, cfg) => {
  const net = NEUMA_WALLET_NETWORKS[walletNetworkKey(network)];
  return (cfg && cfg[net.cfgKey]) || net.publicRpc;
};

const providers = new Map();

/** impure — cached JsonRpcProvider per (network, url) with staticNetwork. */
export const getProvider = (network = 'base') => {
  let cfg;
  try { cfg = getAppConfig(); } catch { cfg = null; }
  const key = walletNetworkKey(network);
  const url = resolveWalletRpc(key, cfg);
  const cacheKey = `${key}\n${url}`;
  if (!providers.has(cacheKey)) {
    providers.set(cacheKey, new ethers.JsonRpcProvider(url, ethers.Network.from(NEUMA_WALLET_NETWORKS[key].chainId), { staticNetwork: true }));
  }
  return providers.get(cacheKey);
};

/** impure — consume a rate slot (max 10 txs/hr/neuma). */
export const checkTxRateLimit = (neumaId) => neumaWorkspace.consumeSpendRateSlot(neumaId, {
  limit: TX_RATE_LIMIT,
  windowMs: TX_RATE_WINDOW_MS,
});

// Pure/throws — canonical wei parse via ethers.parseEther (rejects scientific notation, Infinity, negative).
export const valueWeiOf = (value, { allowZero = true } = {}) => {
  if (value === undefined || value === null || value === '') {
    if (allowZero) return 0n;
    throw new Error('Transaction value is required');
  }
  const text = String(value).trim();
  if (/^-\d+(?:\.\d+)?$/.test(text)) {
    throw new Error('Transaction value cannot be negative');
  }
  if (!/^\d+(?:\.\d+)?$/.test(text)) {
    throw new Error(`Transaction value ${text.slice(0, 40)} is not an ETH amount`);
  }
  let wei;
  try {
    wei = ethers.parseEther(text);
  } catch {
    throw new Error(`Transaction value ${text.slice(0, 40)} is not an ETH amount`);
  }
  if (wei < 0n || (!allowZero && wei === 0n)) {
    throw new Error(allowZero ? 'Transaction value cannot be negative' : 'Transaction value must be greater than zero');
  }
  return wei;
};

const createKeyedSerializer = () => {
  const map = new Map();
  return async (key, operation) => {
    const prior = map.get(key) || Promise.resolve();
    const current = prior.catch(() => {}).then(operation);
    map.set(key, current);
    try {
      return await current;
    } finally {
      if (map.get(key) === current) map.delete(key);
    }
  };
};

export const withPendingApprovalLock = createKeyedSerializer();
export const withSendLock = createKeyedSerializer();

/**
 * Validate operator approval signature WITHOUT consuming the single-use nonce yet,
 * so pre-flight checks (calldata/balance/gas/rate-limit) can fail cleanly first.
 * Throws on any missing, expired, malformed, or wrong-signer approval.
 */
export const checkWitnessApprovalSignature = async (neumaId, to, value, approval, chainId = DEFAULT_SPEND_CHAIN_ID) => {
  if (!approval || !approval.signature || !approval.nonce || approval.expiry === undefined || approval.expiry === null) {
    throw new Error('Operator approval required for transfers above the threshold');
  }
  const expiryNum = Number(approval.expiry);
  if (!Number.isSafeInteger(expiryNum) || expiryNum <= 0) {
    throw new Error('Operator approval expiry is invalid');
  }
  if (Date.now() > expiryNum * 1000) {
    throw new Error('Operator approval expired');
  }
  const owner = await neumaWorkspace.readOwner(neumaId);
  if (!owner?.wallet) {
    throw new Error('No workspace owner to authorize this transfer');
  }
  const message = buildApprovalMessage({ neumaId, to, value, expiry: approval.expiry, nonce: approval.nonce, chainId });
  let signer;
  try {
    signer = ethers.verifyMessage(message, approval.signature);
  } catch {
    throw new Error('Operator approval signature invalid');
  }
  if (signer.toLowerCase() !== owner.wallet.toLowerCase()) {
    throw new Error('Operator approval not signed by the owner');
  }
  return { nonce: approval.nonce, expiry: expiryNum };
};

/** impure — consume a previously verified single-use operator approval nonce. */
export const consumeVerifiedApproval = (neumaId, verified) =>
  neumaWorkspace.consumeSpendApproval(neumaId, verified.nonce, verified.expiry);
