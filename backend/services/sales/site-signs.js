// site-signs — what a company's home page says about the reading itself, before anyone screens it.
//
// Design note, 2026-11-25, over a validation that said […] seven times in three
// seconds: […] The
// seven, read again by the real reader, failed for four causes that one sentence hid:
//   a domain for sale       defiance.vc answers a script that sends the reader to /lander, a registrar's parking page:
//                           the domain on record is not the company's site at all
//   a page that only sends  the same script, or a meta refresh: the words are one hop further on
//   an address moved        eclipse.vc → eclipse.capital and xsy.fi → yieldpoint.io are the same company under a new
//                           address; ocular.vc → openspacecapital.com is another company now
//   a page drawn in the     dubaiblockchainlab.com sends `<div id="root"></div>` and a script: nothing to read until
//   browser                 a browser draws it
// And a site that turns automated readers away is respected: said, never got around.
// PURE.

// The registrars' and marketplaces' own parking and sale pages.
const PARKING_HOSTS = /^forsale\.|(^|\.)(sedo\.com|sedoparking\.com|dan\.com|afternic\.com|hugedomains\.com|bodis\.com|parkingcrew\.net|above\.com|atom\.com|squadhelp\.com|undeveloped\.com|buydomains\.com|domainmarket\.com|uniregistry\.com|parklogic\.com|domainnamesales\.com|sav\.com|spaceship\.com)$/i;
const PARKED_WORDS = /\b(this|the) domain(?: name)? (?:is|may be|might be) for sale\b|\bbuy this domain\b|\bdomain (?:is |has been )?parked\b|\bparked free,? courtesy of\b|\bthis domain has expired\b|\bdomain names? for sale\b|\bmake an offer on this domain\b|\binquire about this domain\b|\b[a-z0-9-]+\.[a-z]{2,24} is for sale\b/i;
// A registrar's parking scripts and frames, by where they come from.
const PARKED_SOURCE = /\b(?:sedoparking\.com|parking\.bodis\.com|parkingcrew\.net|img\.sedoparking|afternic\.com\/forsale|dan\.com\/buy-domain|\/lander["'?#])/i;

const hostOf = (url) => { try { return new URL(url).hostname.replace(/^www\./, '').toLowerCase(); } catch { return ''; } };
// The second-level names a country's registry puts before its own ending (example.co.uk).
const SECOND = new Set(['co', 'com', 'org', 'net', 'ac', 'gov', 'edu', 'ltd', 'plc']);
/** pure — the name a domain is registered under: "eclipse" for eclipse.vc, "acme" for www.acme.co.uk. */
const labelOf = (domain) => {
  const parts = String(domain ?? '').toLowerCase().replace(/^www\./, '').split('.').filter(Boolean);
  if (parts.length < 2) return parts[0] ?? '';
  const second = parts.at(-2);
  return parts.length >= 3 && SECOND.has(second) && parts.at(-1).length === 2 ? parts.at(-3) : second;
};
const squash = (v) => String(v ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '');
const SAME_MIN = 5; // a shorter name inside another proves nothing ("base" is inside "coinbase")

/**
 * pure — is the address a site answers from still the same company: the same registered name under a new ending
 * (eclipse.vc → eclipse.capital), one name holding the other (defiance → defiancecapital), or the new name standing in
 * the company's own name on record ("XSY / YieldPoint" → yieldpoint.io).
 * @param {string} domain - the address on record
 * @param {string} host - the address it answers from
 * @param {?string} [name] - the company's name on record
 */
export const sameCompany = (domain, host, name = null) => {
  const was = labelOf(domain);
  const now = labelOf(host);
  if (!was || !now) return false;
  if (was === now) return true;
  const [short, long] = was.length <= now.length ? [was, now] : [now, was];
  if (short.length >= SAME_MIN && long.includes(short)) return true;
  return now.length >= SAME_MIN && squash(name).includes(now);
};

/**
 * pure — why a page is a domain parked or for sale, or null: the address it answered from, a registrar's parking
 * script, or its own words offering the domain.
 * @param {string} html
 * @param {string} url - where the page answered from
 */
export const parkedSign = (html, url) => {
  const host = hostOf(url);
  if (PARKING_HOSTS.test(host)) return `it answers from ${host}, a domain marketplace`;
  let path = '';
  try { path = new URL(url).pathname; } catch { /* no path: judged by its words */ }
  if (/^\/lander\/?$/i.test(path)) return 'it answers with a registrar\'s parking page (/lander)';
  const page = String(html ?? '');
  if (PARKED_SOURCE.test(page)) return 'it carries a registrar\'s parking page';
  const words = page.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<[^>]+>/gi, ' ');
  const said = PARKED_WORDS.exec(words);
  return said ? `it says "${said[0]}"` : null;
};

const REFRESH = /<meta\b[^>]*http-equiv\s*=\s*["']?refresh["']?[^>]*content\s*=\s*["']\s*\d*\s*;?\s*url\s*=\s*['"]?([^"'>\s]+)/i;
const SCRIPTED = /\b(?:window\.|document\.|top\.)?location(?:\.href)?\s*=\s*["']([^"']+)["']|\blocation\.(?:replace|assign)\(\s*["']([^"']+)["']\s*\)/i;

/**
 * pure — where a page that says nothing sends its reader (a meta refresh, or a script that sets the location), as an
 * absolute http(s) address, or null.
 * @param {string} html
 * @param {string} url - where the page answered from
 */
export const pageRedirect = (html, url) => {
  const page = String(html ?? '');
  const m = REFRESH.exec(page) ?? SCRIPTED.exec(page);
  const to = m ? (m[1] ?? m[2]) : null;
  if (!to) return null;
  try {
    const next = new URL(to, url);
    return /^https?:$/.test(next.protocol) && next.href !== new URL(url).href ? next.href : null;
  } catch { return null; }
};

/** pure — a page's visible words, roughly: what is left once scripts, styles and tags are gone. */
const shownText = (html) => String(html ?? '').replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<noscript[\s\S]*?<\/noscript>|<[^>]+>/gi, ' ').replace(/&[a-z#0-9]+;/gi, ' ').replace(/\s+/g, ' ').trim();

// Fewer shown characters than this and a page has not drawn itself yet: a browser is asked to draw it.
export const DRAWN_BELOW = 200;
/** pure — a page that shows almost nothing of its own (it sends its reader on, or its scripts draw it). */
export const showsLittle = (html) => shownText(html).length < DRAWN_BELOW;
/** pure — a page that shows almost nothing until a browser runs its scripts. */
export const needsDrawing = (html) => showsLittle(html) && /<script\b/i.test(String(html ?? ''));

/**
 * pure — what one reading of a company's site comes to, for a run: read, or the one cause it could not be, in words.
 *   dead     nothing answers at the address (or it answers an error)
 *   parked   the domain on record is parked or for sale: not the company's site
 *   moved    it answers as another company now
 *   walled   it turns automated readers away (respected: never got around)
 *   empty    it answered, and shows nothing to read even drawn in a browser
 * @param {object} site - from company-reader.js readCompanySite
 * @param {number} chars - how many characters of its own words the first page gave
 * @param {number} thin - fewer than this, and the page says nothing to screen
 * @returns {{read: true} | {read: false, cause: 'dead'|'parked'|'moved'|'walled'|'empty', words: string}}
 */
export const readCause = (site, chars, thin) => {
  if (!site?.alive) return { read: false, cause: 'dead', words: `nothing answers there (${site?.why ?? 'no answer'})` };
  if (site.parked) return { read: false, cause: 'parked', words: `its domain is parked, not its site (${site.parked})` };
  if (site.movedTo) return { read: false, cause: 'moved', words: `its address now answers as ${site.movedTo}, another company` };
  if (site.blocked) return { read: false, cause: 'walled', words: site.why || 'it turns automated readers away' };
  if (chars < thin) return { read: false, cause: 'empty', words: site.rendered ? 'it shows nothing to read, even drawn in a browser' : 'it shows nothing to read' };
  return { read: true };
};

// Only a site that ANSWERED is settled by its answer (a 4xx, a redirect to nowhere, no page). One that never answered —
// no address found, no connection, no answer in time, a server error — may answer the next time, or this computer's
// own network was down: such a reading settles nothing, and the company is left as it stood for the next run.
const ANSWERED = /answered 4\d\d|redirects (nowhere|without end)|serves no page/;
/** pure — a reading that failed for a reason that may pass by itself: nothing at the address answered this time. */
export const passes = (site) => site?.alive === false && !ANSWERED.test(String(site.why ?? ''));

/** Why a company whose site was not read leaves FILTER, by the cause its reading came to. */
export const LEFT_FILTER = Object.freeze({
  dead: 'its site is dead or cannot be reached',
  parked: 'its domain is parked or for sale: not the company\'s site',
  moved: 'its address answers as another company now',
  walled: 'its site turns automated readers away',
  empty: 'its site shows nothing to read, even drawn in a browser',
});

// A COMPANY THAT MOVED IS FOLLOWED (found in the live runs, 2026-11-27: 96 companies were dropped as […], among them plain renames — vidyo.ai → quso.ai, langbase.com → commandcode.ai, getredo.com → redo.com — a
// fifth of one audience's pool). The address it answers from is gathered as a company of its own and read by the next
// run, which judges it by its own page. Not followed: a marketplace, a host of other people's pages, or a company far
// too large to be the one that was gathered (it was bought: its buyer is not the lead).
const NOT_A_HOME = /(^|\.)(godaddy|sedo|dan|afternic|hugedomains|squadhelp|atom|youtube|linkedin|facebook|instagram|twitter|x|medium|github|notion|google|microsoft|ibm|accenture|atlassian|arm|oracle|salesforce|amazon|apple|meta|coinbase|binance)\.(com|co|io|so)$/i;
/** pure — is the address a company moved to worth gathering as a company of its own. */
export const followsMove = (host) => /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(String(host ?? '')) && !NOT_A_HOME.test(String(host));

