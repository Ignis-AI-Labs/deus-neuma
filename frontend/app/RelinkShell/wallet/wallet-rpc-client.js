// wallet-rpc-client.js — network selection, RPC reads, and custom RPC status/probe
// for the desk wallet. Extracted from wallet-client.js into wallet/.
// impure — desktop IPC or browser localStorage + RPC.

import { ethers } from 'ethers';
import { WALLET_NETWORKS, NETWORK_KEY, browserNetwork, getBrowserNetworkProvider } from '../../../services/wallet-browser-network.js';
import { browserRpcStatus, setBrowserRpc, clearBrowserRpc } from '../wallet-rpc-browser.js';

export { WALLET_NETWORKS };

/**
 * The selected network + the selectable set. Desktop asks main (source of
 * truth, confirm-gated); browser reads localStorage (dev path, defaults to
 * mainnet on anything unknown).
 * @returns {Promise<{network: object, networks: object[]}>}
 */
export const networkStatus = async () => {
  const api = typeof window !== 'undefined' && window.neuma?.wallet?.network;
  if (api) {
    try { return await api.status(); } catch { /* fall through to browser view */ }
  }
  return { network: browserNetwork(), networks: [...WALLET_NETWORKS] };
};

/** Switch networks. Desktop gates it behind the trusted confirm window. */
export const setNetwork = async (key) => {
  const api = typeof window !== 'undefined' && window.neuma?.wallet?.network;
  if (api) {
    try { return await api.set(key); } catch { return { ok: false, error: 'Could not switch networks.' }; }
  }
  if (!WALLET_NETWORKS.some((n) => n.key === key)) return { ok: false, error: `Unknown network '${key}'` };
  try { localStorage.setItem(NETWORK_KEY, key); } catch { /* private mode */ }
  return { ok: true, network: key };
};

// Read through OUR configured RPC — desktop main process or browser custom/public node.
export const readBaseRpc = async (method, params = []) => {
  if (typeof window !== 'undefined' && window.neuma?.wallet?.request) {
    return window.neuma.wallet.request({ method, params });
  }
  return getBrowserNetworkProvider().send(method, params);
};

/** Any bare address's wallet — read-only balance through our configured RPC. */
export const loadAddressWallet = async (address) => {
  try {
    const weiHex = await readBaseRpc('eth_getBalance', [address, 'latest']);
    return { address, balance: ethers.formatEther(weiHex) };
  } catch {
    return { address, balance: null };
  }
};

/** The operator's OWN wallet — address from the connected session, balance via RPC. */
export const loadWitnessWallet = async () => {
  const address = localStorage.getItem('walletAddress');
  return address ? loadAddressWallet(address) : null;
};

const desktopRpc = () => (typeof window !== 'undefined' && window.neuma?.wallet?.rpc) || null;

/** Status of the custom RPC (desktop OS keychain or browser localStorage). */
export const getRpcStatus = async () => {
  const rpc = desktopRpc();
  if (!rpc) return browserRpcStatus();
  try { return await rpc.status(); } catch { return { custom: false }; }
};

/** Save a custom RPC (desktop native confirm; browser localStorage). */
export const setRpc = async (url) => {
  const rpc = desktopRpc();
  if (!rpc) return setBrowserRpc(url);
  try { return await rpc.set(url); } catch { return { ok: false, error: 'Could not save the RPC.' }; }
};

/** Revert to the selected network's public RPC. */
export const clearRpc = async () => {
  const rpc = desktopRpc();
  if (!rpc) return clearBrowserRpc();
  try { return await rpc.clear(); } catch { return { ok: false, error: 'Could not clear the RPC.' }; }
};

/** Probe the active RPC to verify liveness and chain id against the selected network. */
export const probeRpc = async () => {
  const chainAuthoritative = !(typeof window !== 'undefined' && window.neuma?.wallet?.request);
  try {
    const [{ network: expected }, chainHex, blockHex] = await Promise.all([
      networkStatus(),
      readBaseRpc('eth_chainId', []),
      readBaseRpc('eth_blockNumber', []),
    ]);
    const chainId = parseInt(chainHex, 16);
    const blockNumber = parseInt(blockHex, 16);
    if (!Number.isFinite(chainId) || !Number.isFinite(blockNumber)) {
      return { ok: false, error: 'Malformed RPC response.' };
    }
    return { ok: true, chainId, blockNumber, onExpectedChain: chainId === expected.chainId, expected, chainAuthoritative };
  } catch (e) {
    return { ok: false, error: e?.message || 'RPC did not respond.' };
  }
};
