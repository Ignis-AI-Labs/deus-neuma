// UNIVERSAL MULTI-MARKET FREE LEAD SOURCES — zero-key, internet-security-vetted
// discovery across every industry and demographic:
//   1. `web-search`   — multi-index web search (Exa + SearXNG + Brave + DuckDuckGo-lite via
//                       backend/services/web-search.js) for ANY market/niche/geography, with
//                       directory/social/news/aggregator exclusion and full `assessUrlSafety`
//                       validation so only clean, legitimate company domains enter the pool.
//   2. `npi-registry` — official US Government CMS NPPES Healthcare API (.gov): licensed
//                       medical practices, clinics, and individual doctors/providers WITH
//                       authorized official name, credential, title, specialty, and location.
//   3. `sec-edgar`    — official US Government SEC EDGAR full-text search (.gov): public
//                       companies, Form D private fund/startup raises, and registered advisors.
//   4. `github-orgs`  — GitHub public search API: active open-source, AI, developer-tools,
//                       and engineering organizations with verified websites (`assessUrlSafety`).
//
// Pure normalizers/filters + thin impure fetchers with injectable endpoints for Rule-0 tests.

import process from 'node:process';
import { searchWeb } from '../web-search.js';
import { assessUrlSafety, validateDomainLegitimacy } from '../security/web-ingress-guard.js';

export const WEB_SEARCH_MAX = 60;
export const NPI_REGISTRY_MAX = 100;
export const SEC_EDGAR_MAX = 100;
export const GITHUB_ORGS_MAX = 60;

const TIMEOUT_MS = 20_000;
const RETRY_DELAY_MS = 350;
// SEC EDGAR Fair Access policy requires an explicit organization name + contact email in User-Agent.
const USER_AGENT = process.env.NEUMA_DISCOVERY_USER_AGENT || 'IgnisAILabs Neuma/1.0 contact@kenorie.ai';

// impure — fetch with bounded retry on transient 429 / 5xx responses from public registries.
const fetchRegistry = async (url, { headers, signal, retries = 2 } = {}) => {
  let lastRes = null;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    const res = await fetch(url, { headers, signal: signal ?? AbortSignal.timeout(TIMEOUT_MS) });
    if (res.ok || (res.status < 500 && res.status !== 429) || attempt === retries) return res;
    lastRes = res;
    if (signal?.aborted) return res;
    await new Promise((r) => setTimeout(r, RETRY_DELAY_MS * (attempt + 1)));
  }
  return lastRes;
};

// Non-company hosts (directories, social networks, news, wikis, job boards, marketplaces, search engines)
// excluded when turning raw web-search results into company candidates.
const NON_COMPANY_HOSTS = Object.freeze(new Set([
  'google.com', 'bing.com', 'duckduckgo.com', 'yahoo.com', 'baidu.com', 'yandex.com',
  'wikipedia.org', 'wikimedia.org', 'wikidata.org', 'reddit.com', 'quora.com',
  'facebook.com', 'instagram.com', 'twitter.com', 'x.com', 'linkedin.com', 'tiktok.com', 'youtube.com', 'youtu.be', 'pinterest.com', 'threads.net',
  'medium.com', 'substack.com', 'github.com', 'gitlab.com', 'npmjs.com', 'pypi.org', 'stackoverflow.com', 'stackexchange.com',
  'crunchbase.com', 'pitchbook.com', 'tracxn.com', 'cbinsights.com', 'dealroom.co', 'angel.co', 'wellfound.com', 'ycombinator.com',
  'yelp.com', 'yellowpages.com', 'bbb.org', 'trustpilot.com', 'g2.com', 'capterra.com', 'clutch.co', 'glassdoor.com', 'indeed.com', 'ziprecruiter.com',
  'healthgrades.com', 'zocdoc.com', 'webmd.com', 'psychologytoday.com', 'avvo.com', 'justia.com', 'findlaw.com', 'martindale.com',
  'forbes.com', 'bloomberg.com', 'reuters.com', 'techcrunch.com', 'wsj.com', 'nytimes.com', 'cnbc.com', 'businessinsider.com', 'theverge.com', 'wired.com',
  'amazon.com', 'ebay.com', 'etsy.com', 'walmart.com', 'apple.com', 'play.google.com', 'apps.apple.com',
  'sec.gov', 'cms.gov', 'hhs.gov', 'nih.gov', 'fda.gov', 'usa.gov', 'gov.uk',
]));

const clean = (v, max = 240) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

/** pure — root domain of a validated public URL, or null if unsafe or non-company directory. */
export const companyDomainFromUrl = (rawUrl) => {
  const safe = assessUrlSafety(rawUrl);
  if (!safe.ok) return null;
  const host = safe.host.replace(/^www\./, '');
  const legit = validateDomainLegitimacy(host);
  if (!legit.ok) return null;
  const labels = host.split('.');
  const root = labels.length >= 2 ? labels.slice(-2).join('.') : host;
  if (NON_COMPANY_HOSTS.has(host) || NON_COMPANY_HOSTS.has(root)) return null;
  if (labels.some((l) => NON_COMPANY_HOSTS.has(`${l}.${labels[labels.length - 1]}`))) return null;
  return host;
};

/**
 * pure — turn web-search results into clean, validated company candidates (one per domain).
 * @param {Array<{title?: string, url?: string, snippet?: string, backend?: string}>} results
 * @param {{ known?: { domains?: Set<string> }, limit?: number }} [opts]
 */
export const candidatesFromWebResults = (results, { known = { domains: new Set() }, limit = WEB_SEARCH_MAX } = {}) => {
  const seen = new Set(known?.domains ?? []);
  const out = [];
  for (const row of Array.isArray(results) ? results : []) {
    const domain = companyDomainFromUrl(row?.url);
    if (!domain || seen.has(domain)) continue;
    seen.add(domain);
    const rawTitle = clean(row?.title, 120);
    const name = rawTitle.split(/\s+[|\-–—·:]\s+/)[0]?.trim() || domain;
    const description = clean(row?.snippet, 260);
    out.push({
      source: 'web-search',
      domain,
      name: name.length >= 2 ? name.slice(0, 100) : domain,
      site: `https://${domain}/`,
      description,
      signal: `Found via ${row?.backend || 'web search'}${description ? ` — ${description.slice(0, 120)}` : ''}`,
      sourceUrl: String(row.url).slice(0, 300),
    });
    if (out.length >= limit) break;
  }
  return out;
};

/**
 * impure — discover companies in ANY market/demographic via multi-engine web search.
 */
export const gatherWebSearch = async ({ count = 25, known = { domains: new Set() }, query = {}, segment = null, searchFn = searchWeb, onProgress = () => {} } = {}) => {
  const want = Math.min(Math.max(parseInt(count, 10) || 25, 1), WEB_SEARCH_MAX);
  const terms = [
    ...(query.keywords ?? []),
    ...(query.words ? [query.words] : []),
    ...(query.industries ?? []),
  ].map((s) => clean(s, 140)).filter(Boolean);
  const queries = terms.length ? terms.slice(0, 6)
    : [clean(segment?.positiveCriteria?.[0] || segment?.name, 140)].filter(Boolean);
  if (!queries.length) return { candidates: [], looked: 0, matched: 0, asked: '', stopped: 'provide words or keywords describing the market to search' };

  const collected = [];
  const seenDomains = new Set(known?.domains ?? []);
  const errors = [];
  let looked = 0;
  for (const q of queries) {
    if (collected.length >= want) break;
    onProgress(`searching web for "${q}" (${collected.length}/${want})`);
    const res = await searchFn(q, 10).catch((err) => ({ ok: false, error: err.message }));
    if (!res?.ok || !Array.isArray(res.results)) {
      if (res?.error) errors.push(res.error);
      continue;
    }
    looked += res.results.length;
    const batch = candidatesFromWebResults(res.results, { known: { domains: seenDomains }, limit: want - collected.length });
    for (const c of batch) {
      seenDomains.add(c.domain);
      collected.push(c);
    }
  }
  const stopped = collected.length ? null
    : errors.length && looked === 0 ? `web search backend unavailable: ${errors[0]}`
    : 'web search returned no validated new company domains for those terms';
  return {
    candidates: collected,
    looked,
    matched: collected.length,
    asked: queries.join(' | '),
    stopped,
  };
};

// ── CMS NPPES OFFICIAL US HEALTHCARE REGISTRY (.gov) ────────────────────────

/**
 * pure — parse official CMS NPPES v2.1 results into structured healthcare candidates
 * carrying verified named individuals (authorized official or individual physician).
 */
export const npiResultsToCandidates = (data, { known = { domains: new Set() }, limit = NPI_REGISTRY_MAX } = {}) => {
  const rows = Array.isArray(data?.results) ? data.results : [];
  const seen = new Set(known?.domains ?? []);
  const out = [];
  for (const r of rows) {
    const basic = r?.basic ?? {};
    const npi = String(r?.number ?? '').trim();
    if (!npi) continue;
    const isOrg = r?.enumeration_type === 'NPI-2' || Boolean(basic.organization_name);
    const orgName = clean(basic.organization_name || [basic.first_name, basic.last_name, basic.credential].filter(Boolean).join(' '), 120);
    if (!orgName) continue;
    const officialName = isOrg
      ? clean([basic.authorized_official_first_name, basic.authorized_official_last_name, basic.authorized_official_credential].filter(Boolean).join(' '), 80)
      : clean([basic.first_name, basic.last_name, basic.credential].filter(Boolean).join(' '), 80);
    const officialRole = clean(isOrg ? (basic.authorized_official_title_or_position || 'Authorized Official') : (basic.credential || 'Healthcare Provider'), 80);
    const tax = (r?.taxonomies ?? []).find((t) => t?.primary) ?? r?.taxonomies?.[0] ?? null;
    const addr = (r?.addresses ?? []).find((a) => a?.address_purpose === 'LOCATION') ?? r?.addresses?.[0] ?? null;
    const loc = [addr?.city, addr?.state].filter(Boolean).join(', ');
    // Synthetic lookup key when NPI omits website; downstream web-search or operator resolves site.
    const slug = orgName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48);
    const key = `npi-${npi}.npi.local`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      source: 'npi-registry',
      domain: key,
      npi,
      slug,
      name: orgName,
      country: clean(addr?.country_code || 'US', 4).toUpperCase(),
      description: clean(`${tax?.desc || 'Licensed healthcare provider'}${loc ? ` in ${loc}` : ''}${officialName ? ` — ${officialName} (${officialRole})` : ''}`, 260),
      signal: clean(`CMS NPPES NPI ${npi} · ${tax?.desc || 'Healthcare'}${loc ? ` · ${loc}` : ''}${officialName ? ` · Official: ${officialName} (${officialRole})` : ''}`, 220),
      ...(officialName ? { people: [{ name: officialName, role: officialRole, phone: clean(basic.authorized_official_telephone_number || addr?.telephone_number, 32) || null, sourceUrl: `https://npiregistry.cms.hhs.gov/provider-view/${npi}` }] } : {}),
      sourceUrl: `https://npiregistry.cms.hhs.gov/provider-view/${npi}`,
    });
    if (out.length >= limit) break;
  }
  return out;
};

/** impure — query official US CMS NPPES Healthcare Registry (zero key, .gov). */
export const gatherNpiRegistry = async ({ count = 40, known = { domains: new Set() }, query = {}, signal, onProgress = () => {} } = {}) => {
  const want = Math.min(Math.max(parseInt(count, 10) || 40, 1), NPI_REGISTRY_MAX);
  const root = process.env.NEUMA_NPI_API_URL || 'https://npiregistry.cms.hhs.gov/api/';
  const params = new URLSearchParams({ version: '2.1', limit: String(Math.min(200, want * 2)) });
  if (query.taxonomy || query.words || query.keywords?.[0]) params.set('taxonomy_description', clean(query.taxonomy || query.keywords?.[0] || query.words, 100));
  if (query.state) params.set('state', clean(query.state, 2).toUpperCase());
  if (query.city) params.set('city', clean(query.city, 60));
  if (query.enumerationType === 'NPI-1' || query.enumerationType === 'NPI-2') params.set('enumeration_type', query.enumerationType);
  onProgress('querying US CMS NPPES healthcare registry');
  try {
    const res = await fetchRegistry(`${root}?${params.toString()}`, { headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' }, signal });
    if (!res.ok) return { candidates: [], looked: 0, matched: 0, asked: params.toString(), stopped: `CMS NPPES answered ${res.status}` };
    const data = await res.json();
    const candidates = npiResultsToCandidates(data, { known, limit: want });
    return { candidates, looked: Number(data?.result_count) || candidates.length, matched: Number(data?.result_count) || candidates.length, asked: params.toString(), stopped: null };
  } catch (err) {
    return { candidates: [], looked: 0, matched: 0, asked: params.toString(), stopped: `CMS NPPES failed: ${err.message}` };
  }
};

// ── SEC EDGAR OFFICIAL FILINGS SEARCH (.gov) ────────────────────────────────

/** pure — parse official SEC EDGAR EFTS search hits into verified corporate/fund entities. */
export const secHitsToCandidates = (data, { known = { domains: new Set() }, limit = SEC_EDGAR_MAX } = {}) => {
  const hits = Array.isArray(data?.hits?.hits) ? data.hits.hits : [];
  const seen = new Set(known?.domains ?? []);
  const out = [];
  for (const h of hits) {
    const src = h?._source ?? {};
    const cik = String(src.ciks?.[0] ?? '').replace(/^0+/, '');
    const displayName = clean(src.display_names?.[0] || src.entity_name, 120).replace(/\s*\(CIK\s*\d+\)\s*$/i, '').trim();
    if (!cik || !displayName) continue;
    const key = `sec-cik-${cik}.sec.local`;
    if (seen.has(key)) continue;
    seen.add(key);
    const form = clean(src.form || src.root_forms?.[0] || 'Filing', 20);
    const filed = clean(src.file_date, 20);
    const loc = clean(src.biz_locations?.[0] || src.inc_states?.[0], 60);
    out.push({
      source: 'sec-edgar',
      domain: key,
      cik,
      name: displayName,
      country: 'US',
      description: clean(`SEC ${form} filer${filed ? ` (${filed})` : ''}${loc ? ` in ${loc}` : ''}`, 240),
      signal: clean(`SEC EDGAR CIK ${cik} · Form ${form}${filed ? ` (${filed})` : ''}${loc ? ` · ${loc}` : ''}`, 220),
      sourceUrl: `https://www.sec.gov/edgar/browse/?CIK=${cik}`,
    });
    if (out.length >= limit) break;
  }
  return out;
};

/** impure — query official US SEC EDGAR full-text search (zero key, .gov). */
export const gatherSecEdgar = async ({ count = 40, known = { domains: new Set() }, query = {}, signal, onProgress = () => {} } = {}) => {
  const want = Math.min(Math.max(parseInt(count, 10) || 40, 1), SEC_EDGAR_MAX);
  const root = process.env.NEUMA_SEC_EFTS_URL || 'https://efts.sec.gov/LATEST/search-index';
  const q = clean(query.words || (query.keywords ?? []).join(' '), 160);
  const forms = (Array.isArray(query.forms) ? query.forms : query.forms ? [query.forms] : ['D', '10-K']).map((f) => clean(f, 16)).filter(Boolean);
  const params = new URLSearchParams({ ...(q ? { q } : {}), forms: forms.join(',') });
  if (query.foundedFrom) params.set('startdt', `${query.foundedFrom}-01-01`);
  onProgress(`querying SEC EDGAR (${forms.join(', ')})`);
  try {
    const res = await fetchRegistry(`${root}?${params.toString()}`, { headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' }, signal });
    if (!res.ok) return { candidates: [], looked: 0, matched: 0, asked: params.toString(), stopped: `SEC EDGAR answered ${res.status}` };
    const data = await res.json();
    const candidates = secHitsToCandidates(data, { known, limit: want });
    const total = Number(data?.hits?.total?.value) || candidates.length;
    return { candidates, looked: data?.hits?.hits?.length ?? 0, matched: total, asked: params.toString(), stopped: null };
  } catch (err) {
    return { candidates: [], looked: 0, matched: 0, asked: params.toString(), stopped: `SEC EDGAR failed: ${err.message}` };
  }
};

// ── GITHUB PUBLIC ORGANIZATIONS / ENGINEERING TEAMS ─────────────────────────

/** pure — convert GitHub repository search items with verified homepage URLs into company candidates. */
export const githubReposToCandidates = (data, { known = { domains: new Set() }, limit = GITHUB_ORGS_MAX } = {}) => {
  const items = Array.isArray(data?.items) ? data.items : [];
  const seen = new Set(known?.domains ?? []);
  const out = [];
  for (const repo of items) {
    const homepage = clean(repo?.homepage, 240);
    const domain = homepage ? companyDomainFromUrl(/^https?:\/\//i.test(homepage) ? homepage : `https://${homepage}`) : null;
    if (!domain || seen.has(domain)) continue;
    seen.add(domain);
    const owner = clean(repo?.owner?.login, 60);
    const stars = Number(repo?.stargazers_count) || 0;
    const desc = clean(repo?.description, 220);
    out.push({
      source: 'github-orgs',
      domain,
      name: owner || domain,
      site: `https://${domain}/`,
      github: owner ? `https://github.com/${owner}` : null,
      description: desc,
      signal: clean(`GitHub ${repo?.full_name || owner} · ${stars.toLocaleString('en-US')} stars${repo?.language ? ` · ${repo.language}` : ''}${desc ? ` — ${desc.slice(0, 100)}` : ''}`, 220),
      sourceUrl: clean(repo?.html_url, 240),
    });
    if (out.length >= limit) break;
  }
  return out;
};

/** impure — discover active open-source / AI / engineering teams via GitHub Public API. */
export const gatherGithubOrgs = async ({ count = 30, known = { domains: new Set() }, query = {}, signal, onProgress = () => {} } = {}) => {
  const want = Math.min(Math.max(parseInt(count, 10) || 30, 1), GITHUB_ORGS_MAX);
  const root = process.env.NEUMA_GITHUB_API_URL || 'https://api.github.com/search/repositories';
  const parts = [];
  if (query.words) parts.push(clean(query.words, 100));
  for (const kw of (query.keywords ?? []).slice(0, 4)) parts.push(clean(kw, 60));
  if (query.language) parts.push(`language:${clean(query.language, 30)}`);
  const minStars = Number.isFinite(Number(query.minStars)) ? Number(query.minStars) : 50;
  parts.push(`stars:>=${Math.max(1, minStars)}`);
  const q = parts.join(' ').trim();
  const params = new URLSearchParams({ q, sort: 'stars', order: 'desc', per_page: String(Math.min(100, want * 2)) });
  onProgress(`searching GitHub organizations (${q.slice(0, 60)})`);
  try {
    const res = await fetchRegistry(`${root}?${params.toString()}`, { headers: { 'User-Agent': USER_AGENT, Accept: 'application/vnd.github+json' }, signal });
    if (!res.ok) return { candidates: [], looked: 0, matched: 0, asked: q, stopped: `GitHub answered ${res.status}` };
    const data = await res.json();
    const candidates = githubReposToCandidates(data, { known, limit: want });
    return { candidates, looked: data?.items?.length ?? 0, matched: Number(data?.total_count) || candidates.length, asked: q, stopped: null };
  } catch (err) {
    return { candidates: [], looked: 0, matched: 0, asked: q, stopped: `GitHub search failed: ${err.message}` };
  }
};
