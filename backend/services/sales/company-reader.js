// THE COMPANY READER — each gathered company's own site, read in bulk.
//
// Design note, 2026-11-16: […] The index (company-index.js) says a company exists; this says what it IS, in
// its own words, and how it can be reached, from the one source nobody has to pay for: its site.
//
// For one company: the home page, then at most two of its own contact / about / team pages.
//   alive        the site answered with a page (a site that does not is a dead end, said so with why;
//                one that turns automated readers away is alive and marked not read, never a dead end)
//   description  what the company says it is (its own meta description, else its title)
//   emails       the addresses it publishes, each with the page it stands on (protected ones decoded)
//   socials      its own X, LinkedIn, Telegram, Discord and GitHub links
// Only a company's own public pages are read, through the platform's web guard (no private
// address, redirects re-checked); nothing is sent but the request. The parsing is PURE; the
// reading is impure (network), behind the `lead-sources` connection switch.

import { assertSafeWebTarget, nextRedirectUrl } from '../web-guard.js';
import { requestWebOnce, readBounded } from '../web-fetch.js';
import { screenWebEgress } from '../web-egress-screen.js';
import { assessUrlSafety, sniffDangerousBytes, detectPromptInjection, reportWebIngressThreat } from '../security/web-ingress-guard.js';
import { revealAddresses, decodeEntities, extractTitle } from '../html-to-text.js';
import { sameCompany, parkedSign, pageRedirect, needsDrawing, showsLittle } from './site-signs.js';
import { peopleOnPage, mergeSitePeople } from './site-people.js';

export const READ_MAX = 60;
const PAGE_BYTES = 600_000;
const MORE_PAGES = 3;
const EMAILS_MAX = 6;
const text = (v, max) => decodeEntities(String(v ?? '')).replace(/\s+/g, ' ').trim().slice(0, max);

// An address that is a file name, a tracker or a placeholder is not somebody to write to.
const NOT_AN_ADDRESS = /\.(png|jpe?g|gif|svg|webp|css|js|woff2?)$|@(sentry|example|domain|email|yourdomain|company|wixpress|sentry-next)\.|^(your|name|email|user|you|firstname|john\.doe)@/i;
const ADDRESS = /[a-z0-9][a-z0-9._%+-]{0,63}@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,24}/gi;

const SOCIAL = Object.freeze([
  ['x', /https?:\/\/(?:www\.)?(?:twitter|x)\.com\/(?!intent\b|share\b|home\b|search\b|hashtag\b|i\/)([A-Za-z0-9_]{1,15})(?=["'/?#\s]|$)/i, (m) => `https://x.com/${m[1]}`],
  ['linkedin', /https?:\/\/(?:[a-z]{2,3}\.)?linkedin\.com\/(company|school)\/([A-Za-z0-9._%-]{1,100})/i, (m) => `https://www.linkedin.com/${m[1]}/${m[2]}`],
  ['telegram', /https?:\/\/(?:t\.me|telegram\.me)\/(?!share\b)([A-Za-z0-9_+]{3,64})/i, (m) => `https://t.me/${m[1]}`],
  ['discord', /https?:\/\/(?:discord\.gg|discord\.com\/invite)\/([A-Za-z0-9-]{2,32})/i, (m) => `https://discord.gg/${m[1]}`],
  ['github', /https?:\/\/github\.com\/(?!sponsors\b|features\b|about\b)([A-Za-z0-9-]{1,39})(?=["'/?#\s]|$)/i, (m) => `https://github.com/${m[1]}`],
]);

const MORE = /(contact|about|team|people|leadership|founders|executives|partners|management|staff|board|providers|doctors|physicians|attorneys|lawyers|bios|who-we-are|our-team|company|imprint|impressum)/i;
const PEOPLE_PAGE = /(team|people|leadership|founders|executives|partners|management|staff|board|providers|doctors|physicians|attorneys|lawyers|bios|our-team)/i;

/** pure — a tag's attribute, whatever its quotes. */
const attr = (tag, name) => new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i').exec(tag)?.slice(1).find((v) => v !== undefined) ?? null;

/** pure — what a page says the company is: its meta description (or the social one), else nothing. */
export const describedAs = (html) => {
  for (const [, tag] of String(html).matchAll(/(<meta\b[^>]*>)/gi)) {
    const key = (attr(tag, 'name') ?? attr(tag, 'property') ?? '').toLowerCase();
    if (key === 'description' || key === 'og:description' || key === 'twitter:description') {
      const said = text(attr(tag, 'content'), 300);
      if (said.length >= 12) return said;
    }
  }
  return '';
};

// A small company may publish a mailbox at one of these; any other foreign domain on its page is somebody else's
// (a vendor, a widget) or a decoding gone wrong, and is never kept.
const MAILBOX_HOSTS = new Set(['gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'proton.me', 'protonmail.com', 'pm.me', 'icloud.com', 'yahoo.com', 'hey.com', 'fastmail.com', 'zoho.com', 'gmx.com', 'gmx.de', 'web.de', 'mail.com', 'tutanota.com', 'tuta.com']);

/** pure — the addresses a page publishes that are the company's own (protected ones decoded): at its domain first, then at a public mailbox. */
export const addressesOn = (html, domain) => {
  const found = new Set();
  for (const m of revealAddresses(String(html)).replace(/%20/g, ' ').matchAll(ADDRESS)) { // "mailto:%20info@" is info@, never 20info@
    const email = m[0].toLowerCase().replace(/^(?:u003e|mailto:)/, '');
    if (!NOT_AN_ADDRESS.test(email)) found.add(email);
  }
  const own = (e) => e.endsWith(`@${domain}`) || e.endsWith(`.${domain}`);
  return [...found].filter((e) => own(e) || MAILBOX_HOSTS.has(e.split('@')[1])).sort((a, b) => Number(own(b)) - Number(own(a)) || a.localeCompare(b)).slice(0, EMAILS_MAX);
};

/** pure — the company's own social links on a page. */
export const socialsOn = (html) => Object.fromEntries(SOCIAL.map(([key, shape, link]) => { const m = shape.exec(String(html)); return [key, m ? link(m) : null]; }).filter(([, v]) => v));

/** pure — the company's own contact / about / team pages linked from a page, absolute, at most a few. */
export const morePages = (html, pageUrl) => {
  const here = new URL(pageUrl);
  const out = new Set();
  for (const [, tag] of String(html).matchAll(/(<a\b[^>]*>)/gi)) {
    const href = attr(tag, 'href');
    if (!href || /^(mailto:|tel:|javascript:|#)/i.test(href)) continue;
    let url;
    try { url = new URL(href, here); } catch { continue; }
    if (url.hostname !== here.hostname || !/^https?:$/.test(url.protocol) || !MORE.test(url.pathname) || /\.(pdf|png|jpe?g|zip)$/i.test(url.pathname)) continue;
    url.hash = '';
    if (url.pathname !== here.pathname) out.add(url.href);
  }
  // Balance contact + people/leadership + about pages so both mailboxes and named individuals are discovered.
  const rank = (u) => (/contact/i.test(u) ? 0 : PEOPLE_PAGE.test(u) ? 1 : /about|who-we-are/i.test(u) ? 2 : 3);
  return [...out].sort((a, b) => rank(a) - rank(b) || a.length - b.length).slice(0, MORE_PAGES);
};

/** pure — everything one page gives (including structured named people from JSON-LD / team cards). */
export const pageFacts = (html, pageUrl, domain) => {
  const { people, org } = peopleOnPage(html, pageUrl, domain);
  return {
    title: text(extractTitle(html) ?? '', 120),
    description: describedAs(html),
    emails: addressesOn(html, domain).map((email) => ({ email, page: pageUrl })),
    people,
    org,
    socials: socialsOn(html),
    more: morePages(html, pageUrl),
  };
};

const hostOfUrl = (url, fallback) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return fallback; } };

/**
 * pure — one company's reading, from its pages in the order they were read.
 * @param {?string} [name] - the company's name on record: an address it moved to that its name holds is still itself
 */
export const siteOf = (domain, pages, readAt, name = null) => {
  const emails = new Map();
  for (const p of pages) for (const e of p.emails) if (!emails.has(e.email)) emails.set(e.email, e);
  const people = mergeSitePeople(pages.map((p) => p.people ?? []));
  const home = pages[0];
  const host = hostOfUrl(home.url, domain);
  const within = host === domain || host.endsWith(`.${domain}`) || domain.endsWith(`.${host}`);
  return {
    alive: true,
    description: home.description || home.title || '',
    title: home.title,
    emails: [...emails.values()].slice(0, EMAILS_MAX),
    ...(people.length ? { people } : {}),
    socials: Object.assign({}, ...pages.map((p) => p.socials).reverse()),
    // A site that answers from another company's address was sold or folded into someone else; the same company
    // under a new address (eclipse.vc → eclipse.capital) is still itself, and is read as itself (site-signs.js).
    movedTo: within || sameCompany(domain, host, name) ? null : host,
    ...(within ? {} : { answersAs: host }),
    ...(pages.some((p) => p.rendered) ? { rendered: true } : {}),
    pagesRead: pages.length,
    readAt,
  };
};

/** pure — one company's reading in one line, as the sales seat reads it. */
export const siteLine = (domain, site) => (site.blocked ? `${domain} — ALIVE, NOT READ: ${site.why}; open its pages yourself` : site.parked ? `${domain} — PARKED: ${site.parked}; not the company's site` : site.alive
  ? [`${domain} — ALIVE`, site.movedTo ? `now answers from ${site.movedTo}` : null, site.description || 'says nothing about itself', site.emails.length ? `publishes ${site.emails.map((e) => e.email).join(', ')}` : 'publishes no address', Object.keys(site.socials).length ? Object.values(site.socials).join(' ') : null].filter(Boolean).join(' — ')
  : `${domain} — NO SITE: ${site.why}`);

// ── impure ──────────────────────────────────────────────────────────────────

/**
 * impure — one public page's HTML through the web guard (redirects re-checked), or why not.
 * @returns {Promise<{ok: true, url: string, html: string} | {ok: false, why: string}>}
 */
// A page is asked for as HTML: a reader that also said it takes markdown was sent Cloudflare's markdown for agents
// (found 2026-11-25: 158 live companies called […], each answering text/markdown after 4–10 s).
const ACCEPT = 'text/html, application/xhtml+xml;q=0.9, text/plain;q=0.8, */*;q=0.5';
// 202 with no page is a challenge (the AWS WAF's): the site is there and turns automated readers away.
const WALLED = new Set([202, 401, 403, 429]);
const TLS = /certificate|SSL|TLS|EPROTO|handshake/i;

export const guardedPage = async (target, { signal, wallet = null, actor = 'company-reader' } = {}) => {
  let url = target;
  for (let hops = 0; hops <= 4; hops += 1) {
    const safe = assessUrlSafety(url);
    if (!safe.ok) {
      if (wallet && ['dangerous-extension', 'punycode-homograph', 'non-standard-port', 'embedded-credentials'].includes(safe.code)) {
        reportWebIngressThreat({ wallet, url, kind: safe.code, detail: safe.reason, actor }).catch(() => {});
      }
      return { ok: false, why: `the address was refused (${safe.reason})` };
    }
    const egress = screenWebEgress('company site read', url, { redirect: hops > 0 });
    if (!egress.ok) return { ok: false, why: `the address was refused (${egress.reason})` };
    const guard = await assertSafeWebTarget(url);
    if (!guard.ok) {
      if (wallet && (guard.reason === 'forbidden-host' || guard.reason === 'dns-rebind-private')) {
        reportWebIngressThreat({ wallet, url, kind: 'ssrf-redirect', detail: `blocked ${guard.reason} at hop ${hops}`, actor, severity: 'critical' }).catch(() => {});
      }
      return { ok: false, why: guard.reason === 'unresolvable' ? 'the address does not exist' : `the address was refused (${guard.reason})` };
    }
    const { res, error } = await requestWebOnce(url, guard.addrs, { signal, headers: { Accept: ACCEPT } });
    if (error || !res) return TLS.test(String(error)) ? { ok: false, tls: true, why: 'its secure connection could not be checked' } : { ok: false, why: /no answer within/.test(String(error)) ? 'it did not answer in time' : 'it could not be reached' };
    if (res.statusCode >= 300 && res.statusCode < 400) {
      const next = nextRedirectUrl(url, res.headers.location);
      res.destroy();
      if (!next) return { ok: false, why: 'it redirects nowhere' };
      url = next;
      continue;
    }
    // A site that turns automated readers away (a bot wall) is THERE: it is said so, never called dead, never got around.
    if (WALLED.has(res.statusCode)) { res.destroy(); return { ok: false, blocked: true, why: `it turns automated readers away (answered ${res.statusCode})` }; }
    if (res.statusCode !== 200) { res.destroy(); return { ok: false, why: `it answered ${res.statusCode}` }; }
    if (!/html|text\/plain|text\/markdown/i.test(String(res.headers['content-type'] ?? 'text/html'))) { res.destroy(); return { ok: false, why: 'it serves no page' }; }
    const { buf } = await readBounded(res, PAGE_BYTES);
    const bytesCheck = sniffDangerousBytes(buf);
    if (!bytesCheck.safe) {
      if (wallet) {
        reportWebIngressThreat({ wallet, url, kind: `disguised-${bytesCheck.kind}`, detail: bytesCheck.reason, actor, severity: 'critical' }).catch(() => {});
      }
      return { ok: false, why: `the response was refused (${bytesCheck.reason})` };
    }
    const html = buf.toString('utf8');
    if (wallet) {
      const injections = detectPromptInjection(html);
      if (injections.length) {
        reportWebIngressThreat({ wallet, url, kind: 'prompt-injection', detail: `detected ${injections.join(', ')} inside crawled page`, actor, severity: 'high' }).catch(() => {});
      }
    }
    return { ok: true, url, html };
  }
  return { ok: false, why: 'it redirects without end' };
};

const blockedSite = (why, readAt) => ({ alive: true, blocked: true, why, description: '', title: '', emails: [], socials: {}, movedTo: null, pagesRead: 0, readAt });

// impure — the page a browser draws when the plain one shows nothing (or a certificate chain only a browser completes),
// or the plain one as it was. A wall the browser meets is passed on as a wall.
const drawnIf = async (page, url, render, signal) => {
  if (!render) return page;
  const drawn = await render(url, { signal });
  return drawn.ok || drawn.blocked ? drawn : page;
};

/**
 * impure — read one company's site: its home page, then at most two of its own contact / about / team pages; with the
 * pages it read (each `{url, html}`, the home first), for a reader that screens their words.
 *   A home page that only sends its reader on (a meta refresh, a script) is followed one hop.
 *   A domain parked or for sale is said so (`parked`), and nothing more is read.
 *   With `render`, a page that shows nothing until a browser draws it is drawn (rendered-page.js); a wall is never got around.
 * Never throws: a company that cannot be read comes back `alive: false` with why.
 * @param {string} domain
 * @param {{fetchPage?: Function, render?: ?Function, name?: ?string, signal?: AbortSignal, now?: () => string}} opts -
 *   fetchPage: the page read (a test serves the same pages from this machine); name: the company's, on record
 * @returns {Promise<{site: object, pages: Array<{url: string, html: string}>}>}
 */
export const readSitePages = async (domain, { fetchPage = guardedPage, render = null, name = null, signal, wallet = null, actor = 'company-reader', now = () => new Date().toISOString() } = {}) => {
  try {
    const fetchOpts = { signal, ...(wallet ? { wallet, actor } : {}) };
    let home = await fetchPage(`https://${domain}/`, fetchOpts);
    if (!home.ok && !home.blocked) {
      const plain = await fetchPage(`http://${domain}/`, fetchOpts);
      if (plain.ok || plain.blocked) home = plain;
      else if (home.tls) home = await drawnIf(home, `https://${domain}/`, render, signal);
    }
    if (home.blocked) return { site: blockedSite(home.why, now()), pages: [] };
    if (!home.ok) return { site: { alive: false, why: home.why, readAt: now() }, pages: [] };
    const onward = showsLittle(home.html) ? pageRedirect(home.html, home.url) : null;
    if (onward) { const next = await fetchPage(onward, fetchOpts); if (next.ok) home = next; }
    const parked = parkedSign(home.html, home.url);
    if (parked) return { site: { alive: true, parked, description: '', title: '', emails: [], socials: {}, movedTo: null, pagesRead: 1, readAt: now() }, pages: [] };
    if (needsDrawing(home.html)) home = await drawnIf(home, home.url, render, signal);
    if (home.blocked) return { site: blockedSite(home.why, now()), pages: [] };
    // The same company under a new address publishes its addresses at that address.
    const at = hostOfUrl(home.url, domain);
    const own = at !== domain && sameCompany(domain, at, name) ? at : domain;
    const read = [home];
    const pages = [{ url: home.url, rendered: home.rendered === true, ...pageFacts(home.html, home.url, own) }];
    for (const more of pages[0].more) {
      let page = await fetchPage(more, fetchOpts);
      if (page.ok && home.rendered && needsDrawing(page.html)) page = await drawnIf(page, page.url, render, signal);
      if (page.ok) { read.push(page); pages.push({ url: page.url, rendered: page.rendered === true, ...pageFacts(page.html, page.url, own) }); }
    }
    return { site: siteOf(domain, pages, now(), name), pages: read.map((p) => ({ url: p.url, html: p.html })) };
  } catch (err) {
    return { site: { alive: false, why: err.message, readAt: now() }, pages: [] };
  }
};

/** impure — read one company's site (readSitePages), the reading alone. Never throws. */
export const readCompanySite = async (domain, opts = {}) => (await readSitePages(domain, opts)).site;

/**
 * impure — read many companies' sites, a few at a time.
 * @returns {Promise<Array<{domain: string, site: object}>>} in the order asked
 */
export const readSites = async (domains, { concurrency = 8, onProgress = () => {}, ...opts } = {}) => {
  const todo = domains.slice(0, READ_MAX);
  const out = new Array(todo.length);
  let next = 0;
  const worker = async () => {
    for (;;) {
      const i = next; next += 1;
      if (i >= todo.length) return;
      out[i] = { domain: todo[i], site: await readCompanySite(todo[i], opts) };
      const done = out.filter(Boolean);
      onProgress(`${done.length} of ${todo.length} sites read — ${done.filter((r) => r.site.alive).length} alive, last ${todo[i]}`);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, todo.length) }, worker));
  return out;
};
