// Pure loopback-host classifier shared by CLI local-auth-proof, backend /challenge,
// and browser/RPC guards so every loopback spelling is governed identically (H-07).

const IPV4_LOOPBACK = /^127\.(?:25[0-5]|2[0-4]\d|1?\d?\d)\.(?:25[0-5]|2[0-4]\d|1?\d?\d)\.(?:25[0-5]|2[0-4]\d|1?\d?\d)$/;
const IPV6_MAPPED_HEX = /^::ffff:7f[0-9a-f]{2}:[0-9a-f]{1,4}$/;
const IPV6_MAPPED_DOT = /^::ffff:127\.(?:25[0-5]|2[0-4]\d|1?\d?\d)\.(?:25[0-5]|2[0-4]\d|1?\d?\d)\.(?:25[0-5]|2[0-4]\d|1?\d?\d)$/;

/**
 * Strip brackets, trailing DNS root dot, and lowercase a hostname. Pure.
 * @param {string} raw
 * @returns {string}
 */
export const normalizeHost = (raw) => String(raw ?? '').trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');

/**
 * True for EVERY loopback / local-bind host spelling (127.0.0.0/8, ::1,
 * ::ffff:127.0.0.0/104, 0.0.0.0, ::, localhost, localhost.). Pure.
 * @param {string} hostname
 * @returns {boolean}
 */
export const isLoopbackHost = (hostname) => {
  const h = normalizeHost(hostname);
  if (!h) return false;
  if (h === 'localhost' || h === '::1' || h === '0.0.0.0' || h === '::' || h === '0:0:0:0:0:0:0:1') return true;
  if (IPV4_LOOPBACK.test(h)) return true;
  if (IPV6_MAPPED_HEX.test(h) || IPV6_MAPPED_DOT.test(h)) return true;
  return false;
};

/**
 * Parse an HTTP Host header into `{ host, port }` without crashing on IPv6 brackets. Pure.
 * @param {string} header
 * @returns {{ host: string, port: number|null }|null}
 */
export const parseHostHeader = (header) => {
  const raw = String(header ?? '').trim();
  if (!raw) return null;
  try {
    const u = new URL(`http://${raw}`);
    const port = u.port ? Number(u.port) : null;
    return { host: u.hostname, port: Number.isInteger(port) ? port : null };
  } catch {
    return null;
  }
};
