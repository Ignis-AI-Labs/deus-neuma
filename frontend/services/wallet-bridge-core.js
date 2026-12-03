// Wallet bridge CORE (WEB-001 / #126) — DOM-light, no UI/CSS imports, so it
// unit-tests without a browser environment. The UI-coupled runWalletBridge (which
// pulls the wallet picker) lives in wallet-bridge.js and re-exports from here.

/** True when running inside the Electron shell (no injected extensions there). */
export const isElectron = () => typeof window !== 'undefined' && !!window.neuma;

/** The bridge code from the URL, or null if this isn't a bridge hand-off tab. */
export const getBridgeCode = () => {
  try {
    return new URLSearchParams(window.location.search).get('bridge');
  } catch {
    return null;
  }
};

const BRIDGE_POLL_INTERVAL_MS = 2000;
const BRIDGE_TIMEOUT_MS = 5 * 60 * 1000;

/**
 * ELECTRON side of the bridge: start a session, open the system browser to the
 * connect page (where the user's Rabby/MetaMask lives), and poll with the
 * pollSecret until the browser hands a token back. Returns the token + address
 * WITHOUT committing them — the caller confirms the address, then calls
 * applyBridgeSession() to commit. (Confirming first defeats any
 * associate-injection: a mismatched address is rejected before it becomes the
 * session.)
 *
 * Initiation and polling ride the desktop's private backend-child IPC channel.
 * @param {{ open?: (url:string)=>void, onStatus?: (s:string)=>void, sleep?: (ms:number)=>Promise<void>, deadlineMs?: number }} [opts]
 * @returns {Promise<{ token: string, address: string }>}
 */
// impure — desktop IPC; opens the user's system browser.
const abortableSleep = (ms, sleepFn, signal) => {
  if (!signal) return sleepFn(ms);
  if (signal.aborted) return Promise.reject(Object.assign(new Error('Cancelled'), { name: 'AbortError' }));
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(Object.assign(new Error('Cancelled'), { name: 'AbortError' }));
    signal.addEventListener('abort', onAbort, { once: true });
    sleepFn(ms).then(
      () => { signal.removeEventListener('abort', onAbort); resolve(); },
      (err) => { signal.removeEventListener('abort', onAbort); reject(err); },
    );
  });
};

export const connectViaBrowserBridge = async ({
  open = (url) => {
    if (typeof window !== 'undefined' && window.neuma && typeof window.neuma.openExternal === 'function') {
      window.neuma.openExternal(url);
    } else {
      window.open(url, '_blank', 'noopener');
    }
  },
  onStatus = () => {},
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  deadlineMs = BRIDGE_TIMEOUT_MS,
  signal = null,
} = {}) => {
  onStatus('starting');
  if (!window.neuma?.walletBridge) throw new Error('Wallet handoff requires the Neuma desktop app.');
  const { browserCode, pollSecret } = await window.neuma.walletBridge.start();
  if (signal?.aborted) throw Object.assign(new Error('Cancelled'), { name: 'AbortError' });

  onStatus('opening-browser');
  open(`${window.location.origin}/?bridge=${encodeURIComponent(browserCode)}`);

  const started = Date.now();
  let consecutiveErrors = 0;
  onStatus('waiting');
  for (;;) {
    if (signal?.aborted) throw Object.assign(new Error('Cancelled'), { name: 'AbortError' });
    if (Date.now() - started > deadlineMs) throw new Error('Wallet connection timed out');
    await abortableSleep(BRIDGE_POLL_INTERVAL_MS, sleep, signal);
    if (signal?.aborted) throw Object.assign(new Error('Cancelled'), { name: 'AbortError' });
    const data = await window.neuma.walletBridge.poll(browserCode, pollSecret);
    if (data.status === 404 || data.status === 410) throw new Error('Wallet connection expired — try again');
    if (data.status && data.status >= 400 && data.status !== 429) {
      throw new Error(data.error || `Wallet bridge failed (${data.status})`);
    }
    if (data.error) {
      consecutiveErrors += 1;
      if (consecutiveErrors >= 5) throw new Error(data.error);
      continue;
    }
    consecutiveErrors = 0;
    if (data.pending) continue;
    if (data.token && data.address) {
      onStatus('connected');
      return { token: data.token, address: data.address };
    }
  }
};

/**
 * Commit a bridged session like a normal sign-in. Call AFTER the user has
 * confirmed the address returned by connectViaBrowserBridge().
 * @param {{ token: string, address: string }} session
 */
// impure — writes the session token + connection state to web storage.
export const applyBridgeSession = ({ token, address }) => {
  sessionStorage.setItem('authToken', token);
  localStorage.setItem('walletConnected', 'true');
  localStorage.setItem('walletAddress', address);
};
