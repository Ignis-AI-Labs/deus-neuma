// Browser custom-RPC store. The desktop app keeps the RPC in the OS keychain
// (electron/wallet/rpc-store.cjs); in the browser (npm run dev) there is no
// keychain, so we persist it in wallet-scoped localStorage and say so plainly in
// the UI. The desktop validator's SSRF rigor isn't needed here — the browser
// calls the RPC directly from the user's own machine, it is not a server-side
// proxy — so we only require a valid http(s) URL.
//
// impure — localStorage.

const KEY = 'base-rpc';
const NETWORK_KEY = 'wallet-network';

const activeNetKey = () => {
  try {
    return localStorage.getItem(NETWORK_KEY) || 'ethereum';
  } catch {
    return 'ethereum';
  }
};

// Scope to the connected wallet AND selected network so one browser can hold
// separate endpoints per witness and chain without cross-chain collision.
const scopedKey = (net = activeNetKey()) => {
  try {
    const w = localStorage.getItem('walletAddress');
    const prefix = w ? `${w.toLowerCase()}:` : '';
    return `${prefix}${net}:${KEY}`;
  } catch {
    return `${net}:${KEY}`;
  }
};

const legacyKey = () => {
  try {
    const w = localStorage.getItem('walletAddress');
    return w ? `${w.toLowerCase()}:${KEY}` : KEY;
  } catch {
    return KEY;
  }
};

/** Keep scheme + host, hide the path (which may carry an API key). */
export const maskRpcUrl = (url) => {
  try {
    const u = new URL(url);
    const hasPath = u.pathname && u.pathname !== '/';
    return `${u.protocol}//${u.host}${hasPath ? '/…' : ''}`;
  } catch {
    return 'custom RPC';
  }
};

const isValidHttpUrl = (url) => {
  try {
    const u = new URL(String(url).trim());
    if (u.protocol === 'https:') return true;
    // http: only for a local node — a remote http URL would put the API key on the wire in cleartext.
    const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    return u.protocol === 'http:' && (host === 'localhost' || host === '127.0.0.1' || host === '::1');
  } catch {
    return false;
  }
};

/** @returns {string|null} the raw custom RPC URL for this wallet + network, or null. */
export const getBrowserRpc = (net) => {
  try {
    return localStorage.getItem(scopedKey(net)) || localStorage.getItem(legacyKey()) || null;
  } catch {
    return null;
  }
};

export const browserRpcStatus = (net) => {
  const url = getBrowserRpc(net);
  return url
    ? { custom: true, label: maskRpcUrl(url), browser: true }
    : { custom: false, browser: true };
};

export const setBrowserRpc = (url, net) => {
  const v = String(url || '').trim();
  if (!isValidHttpUrl(v)) return { ok: false, error: 'Enter a valid http(s) RPC URL.' };
  try {
    localStorage.setItem(scopedKey(net), v);
    return { ok: true, status: { custom: true, label: maskRpcUrl(v), browser: true } };
  } catch {
    return { ok: false, error: 'Could not save the RPC in this browser.' };
  }
};

export const clearBrowserRpc = (net) => {
  try {
    localStorage.removeItem(scopedKey(net));
    localStorage.removeItem(legacyKey());
  } catch {
    return { ok: false, error: 'Could not clear the RPC in this browser.' };
  }
  return { ok: true, status: { custom: false, browser: true } };
};
