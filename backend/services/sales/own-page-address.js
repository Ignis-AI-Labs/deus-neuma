// THE ADDRESS A COMPANY PUBLISHES, WHERE IT REALLY PUBLISHES IT — many say nothing on the pages a visitor lands on and
// name their mailbox only in the small print: the privacy policy, the terms, the imprint, the careers page.
//
// Measured on the live house, 2026-11-27: of 87 fits whose first pages publish no address, 6 name one a person reads
// on such a page (info@ under /privacy-policy, /terms, /careers). Free, and asked only for a fit that has nobody to
// write to. The pages are read in the order below and the reading stops at the first one that names an address at the
// company's own domain. pure, except findPublishedAddress (the web, through the reader it is handed). Never throws.

import { addressesOn } from './company-reader.js';

const PATHS = Object.freeze(['contact', 'contact-us', 'privacy-policy', 'privacy', 'terms', 'legal', 'imprint', 'impressum', 'about', 'team', 'careers']);
const WANTED = /(contact|privacy|terms|legal|imprint|impressum|about|team|career|press|partner)/i;
const LINK = /href\s*=\s*["']([^"']+)["']/gi;
export const PAGES_MAX = 10;

/**
 * pure — the pages worth reading for an address: the ones the home page itself links to (its own, by their path),
 * then the usual paths.
 * @param {string} html the home page @param {string} base its address @param {string} domain
 * @returns {string[]} at most PAGES_MAX addresses, no page twice
 */
export const pagesToAsk = (html, base, domain) => {
  const home = (() => { try { return new URL(base); } catch { return new URL(`https://${domain}/`); } })();
  const own = (host) => { const h = host.replace(/^www\./, ''); return h === domain || h.endsWith(`.${domain}`) || h === home.hostname.replace(/^www\./, ''); };
  const linked = [...String(html ?? '').matchAll(LINK)].map((m) => { try { return new URL(m[1], home); } catch { return null; } })
    .filter((u) => u && /^https?:$/.test(u.protocol) && own(u.hostname) && WANTED.test(u.pathname) && !/\.(pdf|png|jpe?g|svg|zip)$/i.test(u.pathname));
  const usual = PATHS.map((p) => new URL(`/${p}`, home));
  const seen = new Set([home.pathname.replace(/\/$/, '')]);
  return [...linked, ...usual].filter((u) => { const key = u.pathname.replace(/\/$/, ''); if (seen.has(key)) return false; seen.add(key); return true; }).map((u) => { u.hash = ''; u.protocol = 'https:'; return u.href; }).slice(0, PAGES_MAX);
};

/**
 * impure — the addresses the company publishes on its small-print pages, each with the page it stands on.
 * @param {string} domain
 * @param {{fetchPage: Function, home?: ?{html: string, url: string}, keep?: (email: string) => boolean, signal?: AbortSignal}} with
 *   keep: which addresses count (the caller's: at its own domain, read by a person)
 * @returns {Promise<Array<{email: string, page: string}>>} from the first page that names one that counts, else []
 */
export const findPublishedAddress = async (domain, { fetchPage, home = null, keep = () => true, signal } = {}) => {
  try {
    const first = home?.html ? home : await fetchPage(`https://${domain}/`, { signal }).then((r) => (r?.ok ? r : null), () => null);
    for (const url of pagesToAsk(first?.html ?? '', first?.url ?? `https://${domain}/`, domain)) {
      if (signal?.aborted) return [];
      const page = await fetchPage(url, { signal }).catch(() => null);
      if (!page?.ok) continue;
      const found = addressesOn(page.html, domain).filter(keep);
      if (found.length) return found.map((email) => ({ email, page: /^https:/.test(page.url ?? '') ? page.url : url }));
    }
    return [];
  } catch {
    return [];
  }
};
