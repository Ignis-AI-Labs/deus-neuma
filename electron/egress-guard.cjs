// egress-guard.cjs — Electron webRequest.onBeforeRequest egress wall.
//
// Enforces a fail-closed outbound network boundary on every Electron session:
//   - defaultSession (the desk): loopback HTTP/WS + local schemes ONLY (file/blob/data/devtools).
//     No renderer script, image tag, font, or stylesheet can silently phone home to the internet.
//   - persist:comfyui-workbench: loopback HTTP/WS + blob/data ONLY. Third-party ComfyUI custom
//     nodes frequently embed analytics/update pings; every non-loopback request is canceled and logged.
//   - persist:neuma-dev-browser: user-facing web browser; blocks cloud metadata endpoints
//     (169.254.169.254, 169.254.170.2, fd00:ec2::254) and non-loopback RFC1918 LAN ranges so
//     arbitrary third-party websites cannot scan or exfiltrate the local LAN.
//
// Pure policy (`isEgressAllowed`) + thin session installer (`installEgressGuards`).

const { COMFY_PARTITION, DEV_BROWSER_PARTITION } = require('./permission-guard.cjs');

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);
const LOCAL_SCHEMES_DEFAULT = new Set(['file:', 'blob:', 'data:', 'devtools:', 'chrome-extension:', 'about:']);
const LOCAL_SCHEMES_WORKBENCH = new Set(['blob:', 'data:', 'about:']);
const METADATA_HOSTS = new Set(['169.254.169.254', '169.254.170.2', 'metadata.google.internal', 'fd00:ec2::254', '[fd00:ec2::254]']);
const MAX_BLOCKED_LOG = 200;

const blockedRing = [];

// pure — true if host is an IPv4 RFC1918 private address, link-local 169.254/16, or IPv6 ULA/link-local.
const isPrivateNonLoopback = (hostname) => {
  const h = String(hostname || '').replace(/^\[|\]$/g, '').toLowerCase();
  if (!h || LOOPBACK_HOSTS.has(h)) return false;
  if (METADATA_HOSTS.has(h)) return true;
  if (/^(fe80|fc|fd)[0-9a-f]*:/.test(h)) return true;
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  if (a === 10) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 169 && b === 254) return true;
  if (a === 0) return true;
  return false;
};

/**
 * Pure — decide whether a session profile may issue a request to `rawUrl`.
 * @param {'default'|'workbench'|'dev-browser'} profile
 * @param {string} rawUrl
 * @returns {boolean}
 */
const isEgressAllowed = (profile, rawUrl) => {
  let u;
  try {
    u = new URL(String(rawUrl || ''));
  } catch {
    return false;
  }
  const proto = u.protocol.toLowerCase();
  const host = u.hostname.toLowerCase();
  const isHttpOrWs = proto === 'http:' || proto === 'https:' || proto === 'ws:' || proto === 'wss:';

  if (profile === 'default') {
    if (LOCAL_SCHEMES_DEFAULT.has(proto)) return true;
    return isHttpOrWs && LOOPBACK_HOSTS.has(host);
  }
  if (profile === 'workbench') {
    if (LOCAL_SCHEMES_WORKBENCH.has(proto)) return true;
    return isHttpOrWs && LOOPBACK_HOSTS.has(host);
  }
  if (profile === 'dev-browser') {
    if (LOCAL_SCHEMES_WORKBENCH.has(proto)) return true;
    if (!isHttpOrWs) return false;
    if (isPrivateNonLoopback(host)) return false;
    return true;
  }
  return false;
};

// impure — record a blocked egress attempt in the bounded ring buffer.
const recordBlocked = (entry) => {
  blockedRing.push(entry);
  if (blockedRing.length > MAX_BLOCKED_LOG) blockedRing.shift();
};

/** Snapshot of recently canceled Electron egress requests (newest first). */
const recentBlockedEgress = (limit = 50) => blockedRing.slice(-Math.max(1, limit)).reverse();

/** Clear recorded blocked attempts (test helper). */
const resetBlockedEgress = () => { blockedRing.length = 0; };

// impure — attach onBeforeRequest to one Electron session.
const attachToSession = (sess, profile, onBlocked) => {
  if (!sess?.webRequest || typeof sess.webRequest.onBeforeRequest !== 'function') return;
  sess.webRequest.onBeforeRequest((details, callback) => {
    const url = String(details?.url || '');
    if (isEgressAllowed(profile, url)) {
      callback({ cancel: false });
      return;
    }
    const entry = {
      at: new Date().toISOString(),
      profile,
      url: url.slice(0, 240),
      resourceType: details?.resourceType || 'other',
      method: details?.method || 'GET',
    };
    recordBlocked(entry);
    if (typeof onBlocked === 'function') {
      try { onBlocked(entry); } catch { /* never break request callback */ }
    }
    callback({ cancel: true });
  });
};

/**
 * Install the egress wall on defaultSession, ComfyUI workbench, and dev-browser.
 * impure — hooks Electron session.webRequest.
 * @param {{ session: import('electron').Session, onBlocked?: (e: object) => void }} opts
 */
const installEgressGuards = ({ session, onBlocked } = {}) => {
  if (!session) return;
  attachToSession(session.defaultSession, 'default', onBlocked);
  attachToSession(session.fromPartition(COMFY_PARTITION), 'workbench', onBlocked);
  attachToSession(session.fromPartition(DEV_BROWSER_PARTITION), 'dev-browser', onBlocked);
};

module.exports = {
  isEgressAllowed,
  installEgressGuards,
  recentBlockedEgress,
  resetBlockedEgress,
  isPrivateNonLoopback,
};
