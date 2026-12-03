// wallet-client.js — compatibility re-export barrel for the wallet client family
// (wallet/wallet-rpc-client.js, wallet/wallet-neuma-client.js, wallet/wallet-send-client.js).

export {
  WALLET_NETWORKS,
  networkStatus,
  setNetwork,
  readBaseRpc,
  loadAddressWallet,
  loadWitnessWallet,
  getRpcStatus,
  setRpc,
  clearRpc,
  probeRpc,
} from './wallet/wallet-rpc-client.js';

export {
  unlockNeumaKey,
  recoverNeumaKey,
  resetNeumaKeyPassword,
  loadWallet,
  loadAllowlist,
  addAllowlistEntry,
  removeAllowlistEntry,
  loadThreshold,
  setThreshold,
  loadPendingSpends,
  approvePendingSpend,
  rejectPendingSpend,
} from './wallet/wallet-neuma-client.js';

export {
  listMyWallets,
  sendEth,
} from './wallet/wallet-send-client.js';
