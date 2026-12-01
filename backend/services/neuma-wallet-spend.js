/**
 * neuma-wallet-spend — the transactional spine of the neuma wallet:
 * sendTransaction (per-neuma serialized, pre-flight validated before consuming
 * nonce/key) and the neuma-initiated spend flow (request → pending → approve/reject).
 *
 * Provider resolution, value parsing, rate limits, locks, and signature checking
 * live in ./neuma-wallet-approval.js (leaf module — direction law).
 * neuma-wallet.js keeps the read/sign surface and re-exports this module's public names.
 */

import { ethers } from 'ethers';
import crypto from 'crypto';
import { getAppConfig } from '../config.js';
import { getCachedKey, getCachedKeyAddress, hasCachedKey } from '../routes/neuma-auth-routes.js';
import neumaWorkspace from '../../core/workspace/neuma-workspace.js';
import { isRecipientAllowed, requiresApproval, buildApprovalMessage, classifySpend, spendMemo, toAllowlist } from '../../core/wallet/spend-policy.js';
import { decryptKeypair } from '../../core/wallet/keypair-vault.js';
import { readSpendRecords, recordAutonomousSpend } from './treasury/spend-records.js';
import { balanceWithFloor } from './chain/public-floor.js';
import { providerFor, redactRpcUrl } from './chain/chain-registry.js';
import { MAX_GAS_COST_WEI } from './umbrae-lp/lp-signer.js';
import {
  MAX_TX_VALUE_ETH,
  MAX_TX_VALUE_WEI,
  MAX_PENDING_SPENDS,
  DEFAULT_SPEND_CHAIN_ID,
  walletNetworkKey,
  resolveWalletRpc,
  getProvider,
  checkTxRateLimit,
  valueWeiOf,
  withPendingApprovalLock,
  withSendLock,
  checkWitnessApprovalSignature,
  consumeVerifiedApproval,
} from './neuma-wallet-approval.js';

export { MAX_TX_VALUE_ETH, walletNetworkKey, resolveWalletRpc, getProvider };

/**
 * Get the neuma's Ethereum address from workspace.
 * @param {string} neumaId
 * @returns {Promise<string|null>}
 */
export const getAddress = async (neumaId) => {
  const encrypted = await neumaWorkspace.readEncryptedKeypair(neumaId);
  if (encrypted?.address) return encrypted.address;
  const keypair = await neumaWorkspace.readKeypair(neumaId);
  return keypair?.address || null;
};

/**
 * Get the neuma's ETH balance on the requested network (default Base mainnet).
 * @param {string} neumaId
 * @param {{network?: string}} [opts]
 * @returns {Promise<string>}
 */
export const getBalance = async (neumaId, { network } = {}) => {
  const address = await getAddress(neumaId);
  if (!address) throw new Error('No wallet address found');
  const read = await balanceWithFloor(getProvider(network), walletNetworkKey(network), address);
  if (read.eth === null) throw new Error('The chain did not answer the balance read');
  return read.eth;
};

// impure — core serialized send. Checks allowlist, calldata, signature, key presence,
// RPC gas/fee ceiling, balance, and rate limit BEFORE consuming single-use approval
// nonce or cached key, and tags post-broadcast wait failures with err.txHash.
const sendTransactionInner = async (neumaId, tx, signingKeypair = null, { requireApproval = false } = {}) => {
  const valueWei = valueWeiOf(tx.value);

  // 1. Refuse arbitrary calldata before touching any store or RPC.
  const data = tx.data || '0x';
  if (data !== '0x' && data !== '' && data !== null) {
    throw new Error('Contract calldata not permitted on sendTransaction');
  }

  // 2. DEFAULT-DENY recipient allowlist.
  const allowlist = await neumaWorkspace.readSpendAllowlist(neumaId);
  if (!isRecipientAllowed(allowlist, tx.to)) {
    throw new Error('Recipient not allowlisted — the operator must approve this address before the neuma can send to it');
  }

  // 3. Operator approval signature check (always enforced when requireApproval is true,
  // even if thresholdEth was raised after a pending request was created).
  const threshold = await neumaWorkspace.readSpendThreshold(neumaId);
  const needsApproval = requireApproval || requiresApproval(threshold?.thresholdEth, tx.value ?? 0);
  let verifiedApproval = null;
  if (needsApproval) {
    verifiedApproval = await checkWitnessApprovalSignature(neumaId, tx.to, tx.value, tx.approval, DEFAULT_SPEND_CHAIN_ID);
  } else if (valueWei > MAX_TX_VALUE_WEI) {
    throw new Error(`Transaction value ${ethers.formatEther(valueWei)} ETH exceeds max ${MAX_TX_VALUE_ETH} ETH per tx`);
  }

  // 4. Verify signing key availability BEFORE touching RPC or consuming approval nonce.
  if (!signingKeypair && !hasCachedKey(neumaId)) {
    throw new Error('Keypair not unlocked — use /api/neuma-auth/unlock first');
  }

  const keypairAddress = signingKeypair?.address || await getAddress(neumaId) || getCachedKeyAddress(neumaId);
  if (!keypairAddress) throw new Error('No wallet address found');

  // 5. Verified RPC + fee/gas/balance pre-flight.
  let cfg;
  try { cfg = getAppConfig(); } catch { cfg = null; }
  const provider = await providerFor('base', {
    ...process.env,
    BASE_MAINNET_RPC_URL: process.env.BASE_MAINNET_RPC_URL || resolveWalletRpc('base', cfg),
  });
  if (!provider) throw new Error('Base did not provide a verified RPC connection');

  const request = { from: keypairAddress, to: tx.to, value: ethers.toQuantity(valueWei), data: '0x' };
  let block; let priority; let gas; let nonce; let balanceHex;
  try {
    [block, priority, gas, nonce, balanceHex] = await Promise.all([
      provider.send('eth_getBlockByNumber', ['latest', false]),
      provider.send('eth_maxPriorityFeePerGas', []),
      provider.send('eth_estimateGas', [request]),
      provider.send('eth_getTransactionCount', [keypairAddress, 'pending']),
      provider.send('eth_getBalance', [keypairAddress, 'latest']).catch(() => null),
    ]);
  } catch (error) {
    throw new Error(`Base could not price this transaction: ${redactRpcUrl(error.shortMessage || error.message)}`, { cause: error });
  }
  if (!block?.baseFeePerGas || priority === null || priority === undefined) throw new Error('Base gave no bounded fee to pay');
  const maxPriorityFeePerGas = BigInt(priority);
  const maxFeePerGas = BigInt(block.baseFeePerGas) + maxPriorityFeePerGas;
  const gasLimit = (BigInt(gas) * 12n) / 10n;
  const maxGasCost = gasLimit * maxFeePerGas;
  if (maxGasCost > MAX_GAS_COST_WEI) {
    throw new Error(`The gas for this transaction could reach ${ethers.formatEther(maxGasCost)} ETH, over the ${ethers.formatEther(MAX_GAS_COST_WEI)} ETH ceiling`);
  }
  if (balanceHex !== null && balanceHex !== undefined) {
    const balanceWei = BigInt(balanceHex);
    if (balanceWei < valueWei + maxGasCost) {
      throw new Error(`Insufficient balance (${ethers.formatEther(balanceWei)} ETH) for transfer plus max gas (${ethers.formatEther(valueWei + maxGasCost)} ETH)`);
    }
  }

  // 6. Enforce hourly rate limit AFTER pre-flight (hostile recipients and extreme
  // fees burn no slot — P6-20), then consume single-use approval nonce and one-shot cached key.
  if (!await checkTxRateLimit(neumaId)) throw new Error('Transaction rate limit exceeded (max 10/hour)');
  if (verifiedApproval) await consumeVerifiedApproval(neumaId, verifiedApproval);
  const keypair = signingKeypair || getCachedKey(neumaId);
  if (!keypair) throw new Error('Keypair not unlocked — use /api/neuma-auth/unlock first');

  const wallet = new ethers.Wallet(keypair.privateKey, provider);
  let txResponse;
  try {
    txResponse = await wallet.sendTransaction({
      to: tx.to,
      value: valueWei,
      data: '0x',
      nonce: Number(BigInt(nonce)),
      gasLimit,
      maxFeePerGas,
      maxPriorityFeePerGas,
    });
  } catch (error) {
    throw new Error(`Base broadcast failed: ${redactRpcUrl(error.shortMessage || error.message)}`, { cause: error });
  }

  try {
    const receipt = await txResponse.wait();
    return Object.freeze({
      hash: receipt.hash,
      from: receipt.from,
      to: receipt.to,
      blockNumber: receipt.blockNumber,
      status: receipt.status,
    });
  } catch (error) {
    const wrapped = new Error(`Transaction broadcast (${txResponse.hash}) but confirmation failed: ${redactRpcUrl(error.shortMessage || error.message)}`, { cause: error });
    wrapped.txHash = txResponse.hash;
    wrapped.broadcastUncertain = true;
    throw wrapped;
  }
};

/**
 * Sign and broadcast a transaction (serialized per neuma to prevent nonce races).
 */
export const sendTransaction = async (neumaId, tx, signingKeypair = null, opts = {}) =>
  withSendLock(neumaId, () => sendTransactionInner(neumaId, tx, signingKeypair, opts));

// --- Neuma-initiated spend ---

const APPROVAL_TTL_SEC = 24 * 60 * 60;

export const requestSpend = async (neumaId, { to, value, memo } = {}) => {
  if (!neumaId) return { status: 'error', reason: 'No neuma' };
  if (!to || !ethers.isAddress(to)) return { status: 'error', reason: 'Invalid recipient address' };
  let valueWei;
  try {
    valueWei = valueWeiOf(value, { allowZero: false });
  } catch {
    return { status: 'error', reason: 'Invalid amount' };
  }
  const canonicalValue = ethers.formatEther(valueWei);

  const allowlist = await neumaWorkspace.readSpendAllowlist(neumaId);
  const threshold = await neumaWorkspace.readSpendThreshold(neumaId);
  const decision = classifySpend(allowlist, threshold?.thresholdEth, { to, value: canonicalValue });

  if (decision === 'denied') {
    return { status: 'denied', reason: 'Recipient not approved by your operator' };
  }

  if (decision === 'pending') {
    const nowSec = Math.floor(Date.now() / 1000);
    const request = {
      id: crypto.randomBytes(8).toString('hex'),
      to,
      value: String(value).trim(),
      memo: spendMemo(memo),
      nonce: crypto.randomBytes(16).toString('hex'),
      expiry: nowSec + APPROVAL_TTL_SEC,
      requestedAt: new Date().toISOString(),
      status: 'pending',
    };
    await neumaWorkspace.updatePendingSpends(neumaId, (requests) => {
      const openCount = requests.filter((r) => r.status === 'pending' && r.expiry > nowSec).length;
      if (openCount >= MAX_PENDING_SPENDS) {
        throw new Error(`Pending spend queue full (max ${MAX_PENDING_SPENDS} open requests)`);
      }
      return [...requests, request];
    });
    return { status: 'pending', request };
  }

  let outcome;
  try {
    outcome = { status: 'sent', receipt: await sendTransaction(neumaId, { to, value: canonicalValue }) };
  } catch (err) {
    outcome = err?.broadcastUncertain
      ? { status: 'uncertain', txHash: err.txHash ?? null, reason: err.message }
      : { status: 'error', reason: err.message };
  }
  await recordAutonomousSpend(neumaId, { to, value: canonicalValue, memo: spendMemo(memo) }, outcome);
  return outcome;
};

export const listPendingSpends = async (neumaId) => {
  const now = Math.floor(Date.now() / 1000);
  const requests = await readSpendRecords(neumaId, now);
  return requests.filter((r) => r.status === 'pending' && r.expiry > now);
};

export const getWalletView = async (neumaId) => {
  const [address, allowlist, threshold, pendingRequests] = await Promise.all([
    getAddress(neumaId),
    neumaWorkspace.readSpendAllowlist(neumaId),
    neumaWorkspace.readSpendThreshold(neumaId),
    listPendingSpends(neumaId),
  ]);
  const read = address ? await balanceWithFloor(getProvider('base'), 'base', address) : { eth: null, node: null };
  return Object.freeze({
    network: 'base',
    address,
    balanceEth: read.eth,
    balanceNode: read.node,
    signingReady: hasCachedKey(neumaId),
    autonomousThresholdEth: threshold?.thresholdEth ?? 0,
    approvedRecipients: toAllowlist(allowlist).entries.map(({ address: recipient, label }) => ({
      address: recipient,
      label: label || '',
    })),
    pendingRequests: pendingRequests.map(({ id, to, value, memo, requestedAt, expiry }) => ({
      id, to, value, memo, requestedAt, expiry,
    })),
  });
};

const withRequest = (requests, id, patch) => {
  const request = requests.find((r) => r.id === id);
  if (!request) throw new Error('Pending spend not found');
  if (request.status !== 'pending') throw new Error(`Pending spend already ${request.status}`);
  return requests.map((r) => (r.id === id ? { ...r, ...patch } : r));
};

const openRequest = (requests, id) => requests.find((r) => r.id === id);

const settleRequest = (neumaId, id, patch) => neumaWorkspace.updatePendingSpends(neumaId, (requests) =>
  requests.map((r) => (r.id === id ? { ...r, ...patch, resolvedAt: new Date().toISOString() } : r)));

const executePendingSpend = async (neumaId, id, signature, signingKeypair) => {
  // Validate request & operator approval signature BEFORE transitioning the row to
  // `executing`, so a bad/forged signature never bricks a valid pending request and
  // raising `thresholdEth` can never skip signature verification.
  const current = (await neumaWorkspace.readPendingSpends(neumaId)).find((r) => r.id === id);
  if (!current) throw new Error('Pending spend not found');
  if (current.status !== 'pending') throw new Error(`Pending spend already ${current.status}`);
  await checkWitnessApprovalSignature(neumaId, current.to, current.value, {
    signature, nonce: current.nonce, expiry: current.expiry,
  }, DEFAULT_SPEND_CHAIN_ID);

  const request = openRequest(await neumaWorkspace.updatePendingSpends(
    neumaId, (requests) => withRequest(requests, id, { status: 'executing', approvalStartedAt: new Date().toISOString() }),
  ), id);

  let receipt;
  try {
    receipt = await sendTransaction(neumaId, {
      to: request.to,
      value: request.value,
      approval: { signature, nonce: request.nonce, expiry: request.expiry },
    }, signingKeypair, { requireApproval: true });
  } catch (err) {
    if (err?.broadcastUncertain && err?.txHash) {
      await settleRequest(neumaId, id, { status: 'uncertain', txHash: err.txHash, failure: err.message.slice(0, 280) });
    } else {
      await settleRequest(neumaId, id, { status: 'failed', failure: err.message.slice(0, 280) });
    }
    throw err;
  }

  await settleRequest(neumaId, id, { status: 'executed', txHash: receipt.hash });
  return receipt;
};

export const approvePendingSpend = async (neumaId, id, signature, signingKeypair) =>
  withPendingApprovalLock(neumaId, () => executePendingSpend(neumaId, id, signature, signingKeypair));

export const approvePendingSpendWithPassword = async (neumaId, id, signature, password) => {
  const encrypted = await neumaWorkspace.readEncryptedKeypair(neumaId);
  if (!encrypted) throw new Error('Encrypted keypair not found');
  let keypair;
  try {
    keypair = decryptKeypair(encrypted, password);
  } catch {
    throw new Error('Wrong password');
  }
  return approvePendingSpend(neumaId, id, signature, keypair);
};

const rejectPendingSpendInner = async (neumaId, id, note) => openRequest(await neumaWorkspace.updatePendingSpends(neumaId, (requests) => withRequest(requests, id, {
  status: 'rejected', resolvedAt: new Date().toISOString(), note: typeof note === 'string' ? note.trim().slice(0, 280) : '',
})), id);

export const rejectPendingSpend = async (neumaId, id, note = '') =>
  withPendingApprovalLock(neumaId, () => rejectPendingSpendInner(neumaId, id, note));

export const pendingApprovalMessage = (neumaId, request) =>
  buildApprovalMessage({
    neumaId,
    to: request.to,
    value: request.value,
    expiry: request.expiry,
    nonce: request.nonce,
    chainId: DEFAULT_SPEND_CHAIN_ID,
  });
