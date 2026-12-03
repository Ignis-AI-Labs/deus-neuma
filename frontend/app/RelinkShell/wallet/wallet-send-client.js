// wallet-send-client.js — operator's own wallet list and ETH send dispatch.
// Extracted from wallet-client.js into wallet/.
// impure — EIP-1193 providers + RPC.

import { ethers } from 'ethers';
import { walletDiscovery } from '../../../services/WalletDiscovery.js';
import { validateSendForm, buildSendTx } from '../wallet-tx.js';
import { readBaseRpc } from './wallet-rpc-client.js';

/**
 * List the operator's available wallets (embedded + EIP-6963 extensions),
 * each resolved to its primary account and balance via our configured RPC.
 */
export const listMyWallets = async () => {
  const providers = walletDiscovery.getProviders();
  const activeRdns = walletDiscovery.getPreferredProvider()?.info?.rdns ?? null;
  return Promise.all(providers.map(async ({ info, provider }) => {
    let address = null;
    let balance = null;
    try {
      const accounts = await provider.request({ method: 'eth_accounts' });
      address = Array.isArray(accounts) && accounts[0] ? accounts[0] : null;
      if (address) {
        const weiHex = await readBaseRpc('eth_getBalance', [address, 'latest']);
        balance = ethers.formatEther(weiHex);
      }
    } catch { /* provider locked or not ready — leave fields null */ }
    return { rdns: info.rdns, name: info.name, address, balance, active: info.rdns === activeRdns };
  }));
};

/**
 * Send ETH from the operator's selected wallet through its own confirmation gate.
 */
export const sendEth = async ({ to, amountEth, balanceEth = null, from = null }) => {
  const selected = walletDiscovery.getPreferredProvider();
  const provider = selected ? selected.provider : null;
  if (!provider) return { ok: false, error: 'Connect your wallet to send.' };
  let sender = from;
  if (!sender) {
    try {
      const accounts = await provider.request({ method: 'eth_accounts' });
      sender = Array.isArray(accounts) && accounts[0] ? accounts[0] : null;
    } catch { sender = null; }
  }
  if (!sender) sender = localStorage.getItem('walletAddress');
  if (!sender) return { ok: false, error: 'Connect your wallet to send.' };
  const v = validateSendForm({ to, amountEth, balanceEth });
  if (!v.ok) return { ok: false, error: v.error };
  const tx = buildSendTx({ from: sender, to: to.trim(), wei: v.wei });
  try {
    const hash = await provider.request({ method: 'eth_sendTransaction', params: [tx] });
    return { ok: true, hash };
  } catch (e) {
    return { ok: false, error: e?.message || 'Transaction was rejected.' };
  }
};
