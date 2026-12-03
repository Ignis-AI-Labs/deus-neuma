// lp-tx-executor.js — unified sign → broadcast → confirm → independent-proof
// pipeline shared by lp-run.js, lp-pool.js, and lp-trade.js.
//
// Always guarantees a second independent Base node is queried for gas/fees
// (signLpTransaction), dual-node public broadcast (when private relay is not
// required), and independent receipt confirmation (proveLpReceipt) — closing
// single-node trust splits (P6-11).

import { signLpTransaction } from './lp-signer.js';
import { guardLpExecution, recordLpBroadcast, settleLpExecution } from './lp-executions.js';
import { proveLpReceipt, independentReceiptProvider } from './lp-receipt-proof.js';
import { broadcastLpTransaction, prepareLpBroadcast } from './lp-broadcast.js';
import { createLogger } from '../logger.js';

const log = createLogger('LpTxExecutor');
const refuse = (reason, extra = {}) => Object.freeze({ ok: false, reason, ...extra });
const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

// impure — poll eth_getTransactionReceipt directly until receipt lands or timeoutMs elapses.
const receiptOf = async (provider, hash, timeoutMs = 120000) => {
  for (const until = Date.now() + timeoutMs; Date.now() < until;) {
    const receipt = await provider.send('eth_getTransactionReceipt', [hash]).catch(() => null);
    if (receipt) return receipt;
    await wait(500);
  }
  return null;
};

// impure — open an independent second node when the caller did not supply one, and close it after.
const withSecond = async (provider, givenSecond, fn) => {
  const second = givenSecond ?? independentReceiptProvider(provider);
  const owns = !givenSecond && Boolean(second);
  try {
    return await fn(second);
  } finally {
    if (owns) second.destroy();
  }
};

/**
 * Sign one Umbrae-built transaction, broadcast via Umbrae (or mandatory private
 * relay), and wait until both Umbrae and our independent Base nodes confirm it.
 * impure.
 */
export const signSendWait = async (
  { signer, provider, keyed, pollMs = 3000, neumaId, receiptProvider, receiptConfirmations, vault },
  tx,
  asked,
  maxApprove,
) => withSecond(provider, receiptProvider, async (second) => {
  const evidence = { secondary: second ?? undefined, minConfirmations: receiptConfirmations, timeoutMs: 120000 };
  const ready = await prepareLpBroadcast({ neumaId });
  if (!ready.ok) return refuse(ready.reason);
  const guard = await guardLpExecution({ neumaId, tx, asked, provider, ...evidence });
  if (!guard.ok) return guard;
  const signed = await signLpTransaction({ signer, provider, second, tx, asked, maxApprove, vault });
  if (!signed.ok) return signed;
  const recorded = await recordLpBroadcast({ neumaId, actionHash: guard.actionHash, signed });
  if (!recorded.ok) return recorded;
  const mark = (state) => settleLpExecution({ neumaId, actionHash: guard.actionHash, state }).catch((error) => {
    log.error('LP execution settlement was not written', { neumaId, state, error: error.message });
  });
  const sent = await broadcastLpTransaction({
    neumaId, signed, provider, second,
    keyedSend: () => keyed('send', { signedTransaction: signed.signedTransaction, walletAddress: signer.address }),
  });
  if (!sent.ok) {
    const uncertain = sent.sent !== false;
    await mark(uncertain ? 'unknown' : 'aborted');
    return refuse(sent.reason, { txHash: signed.hash, ...(uncertain ? { uncertain: true } : {}) });
  }
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const status = await keyed('status', { txHash: signed.hash });
    if (!status.ok) {
      await mark('unknown');
      return refuse(status.error, { txHash: signed.hash, uncertain: true });
    }
    if (status.payload?.confirmationStatus === 'failed') {
      const receipt = await provider.send('eth_getTransactionReceipt', [signed.hash]).catch(() => null);
      if (receipt && Number(receipt.status) === 0) {
        await mark('reverted');
        return refuse('Base ran the transaction and it failed. Nothing moved.', { txHash: signed.hash });
      }
      await mark('unknown');
      return refuse('The transaction failure is not yet confirmed by our Base node.', { txHash: signed.hash, uncertain: true });
    }
    if (status.payload?.confirmationStatus === 'confirmed') {
      const receipt = await provider.waitForTransaction(signed.hash, 1, 60000).catch(() => null);
      if (!receipt) {
        await mark('unknown');
        return refuse('Umbrae confirmed the transaction but our Base node has not shown it yet.', { txHash: signed.hash, uncertain: true });
      }
      if (Number(receipt.status) !== 1) {
        await mark('reverted');
        return refuse('Base included the transaction but it reverted. No intended action completed.', { txHash: signed.hash });
      }
      const proof = await proveLpReceipt({ primary: provider, hash: signed.hash, ...evidence });
      if (!proof.ok) {
        await mark('unknown');
        return refuse('The transaction has not been independently confirmed yet. Reconcile its hash before trying again.', { txHash: signed.hash, uncertain: true });
      }
      await mark('confirmed');
      return Object.freeze({ ok: true, txHash: signed.hash });
    }
    await wait(pollMs);
  }
  await mark('unknown');
  return refuse('The transaction was sent and is still not confirmed.', { txHash: signed.hash, uncertain: true });
});

/**
 * Sign one direct swap/transfer/approval transaction, broadcast through our
 * Base nodes (or mandatory private relay), and prove its receipt independently.
 * impure.
 */
export const signAndSend = async (ctx, tx, asked, maxApprove) => withSecond(ctx.provider, ctx.second, async (second) => {
  const guardedTx = { ...tx, chainId: 8453 };
  const evidence = {
    secondary: second ?? undefined,
    minConfirmations: ctx.receiptConfirmations,
    timeoutMs: ctx.receiptTimeoutMs ?? 120000,
  };
  const ready = await prepareLpBroadcast({ neumaId: ctx.neumaId });
  if (!ready.ok) return refuse(ready.reason);
  const guard = await guardLpExecution({ neumaId: ctx.neumaId, tx: guardedTx, asked, provider: ctx.provider, ...evidence });
  if (!guard.ok) return guard;
  const signed = await signLpTransaction({
    signer: ctx.signer, provider: ctx.provider, second, tx: guardedTx, asked, maxApprove,
    tokens: ctx.tokens, recipients: ctx.recipients, vault: ctx.vault,
  });
  if (!signed.ok) return signed;
  const recorded = await recordLpBroadcast({ neumaId: ctx.neumaId, actionHash: guard.actionHash, signed });
  if (!recorded.ok) return recorded;
  const mark = (state) => settleLpExecution({ neumaId: ctx.neumaId, actionHash: guard.actionHash, state }).catch((error) => {
    log.error('LP execution settlement was not written', { neumaId: ctx.neumaId, state, error: error.message });
  });
  try {
    const sent = await broadcastLpTransaction({ neumaId: ctx.neumaId, signed, provider: ctx.provider, second });
    if (!sent.ok) {
      const uncertain = sent.sent !== false;
      await mark(uncertain ? 'unknown' : 'aborted');
      return refuse(sent.reason, { txHash: signed.hash, ...(uncertain ? { uncertain: true } : {}) });
    }
    const receipt = await receiptOf(ctx.provider, signed.hash, ctx.receiptTimeoutMs ?? 120000);
    if (!receipt) {
      await mark('unknown');
      return refuse('Base has not confirmed the transaction after two minutes; it may still land. Reconcile its hash before trying again.', { txHash: signed.hash, uncertain: true });
    }
    if (Number(receipt.status) !== 1) {
      await mark('reverted');
      return refuse('Base ran the transaction and it failed. Nothing moved.', { txHash: signed.hash });
    }
    const proof = await proveLpReceipt({ primary: ctx.provider, hash: signed.hash, ...evidence });
    if (!proof.ok) {
      await mark('unknown');
      return refuse('The transaction has not been independently confirmed yet. Reconcile its hash before trying again.', { txHash: signed.hash, uncertain: true });
    }
    await mark('confirmed');
    return { ok: true, txHash: signed.hash, receipt: proof.receipt };
  } catch (err) {
    await mark('unknown');
    return refuse(`The transaction outcome is unknown: ${err.shortMessage || err.message}`, { txHash: signed.hash, uncertain: true });
  }
});
