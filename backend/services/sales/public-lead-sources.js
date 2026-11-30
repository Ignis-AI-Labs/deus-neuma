// PUBLIC FREE LEAD SOURCES — zero-key structured datasets wired into LEAD_SOURCES (lead-sources.js).
//
// Each source returns candidate rows in the exact lead-sources.js shape ({ source, domain, name, symbol,
// description, site, twitter, telegram, categories, signal, sourceUrl, ... }) with pure parsing and
// test-endpoint-injectable impure network reads.
//   defi-protocols   DefiLlama /protocols across ALL chains (filterable by chains, categories, minTvl, words)
//   defi-chains      DefiLlama /v2/chains joined with Chainlist EVM chain registry (live L1/L2 teams with TVL + site)
//   yc-companies     YC OSS public catalog (6,000+ startups with active status, batch/year, tags, industry, team size)

import process from 'node:process';
import { sourceText } from './source-text.js';
import { testEndpoint } from '../test-endpoint-door.js';

export const DEFI_LLAMA_URL = 'https://api.llama.fi';
export const CHAINLIST_URL = 'https://chainid.network/chains.json';
export const YC_OSS_URL = 'https://yc-oss.github.io/api/companies/all.json';

export const DEFI_PROTOCOLS_MAX = 500;
export const DEFI_CHAINS_MAX = 200;
export const YC_COMPANIES_MAX = 500;

const NOT_A_TEAM_SITE = /(^|\.)(clanker\.world|coinbase\.com|zora\.co|virtuals\.io|pump\.fun|flaunch\.gg|bankr\.bot|dexscreener\.com|geckoterminal\.com|basescan\.org|etherscan\.io|t\.me|x\.com|twitter\.com|linktr\.ee|github\.com|github\.io)$/;
const SECOND_LEVEL = new Set(['co', 'com', 'org', 'net', 'ac', 'gov', 'edu']);
const TESTNET = /\b(testnet|devnet|sepolia|goerli|holesky|fuji|mumbai|amoy|alfajores|chapel)\b/i;

const urlOf = (name, real) => testEndpoint(process.env, `NEUMA_LEAD_SOURCE_${name}`, real);
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const usd = (n) => `$${Math.round(num(n)).toLocaleString('en-US')}`;
const list = (v) => (Array.isArray(v) ? v : v ? [v] : []).map((x) => String(x).trim().toLowerCase()).filter(Boolean);

const hostOf = (url) => {
  try {
    const raw = new URL(String(url ?? '').trim()).hostname.replace(/^(www|app|docs)\./i, '').toLowerCase();
    const parts = raw.split('.').filter(Boolean);
    if (parts.length < 2) return null;
    const keep = parts.length > 2 && parts.at(-1).length === 2 && SECOND_LEVEL.has(parts.at(-2)) ? 3 : 2;
    return parts.slice(-keep).join('.');
  } catch {
    return null;
  }
};

const matchesTerms = (haystack, { words = '', keywords = [], exclude = [], match = 'any' } = {}) => {
  const low = String(haystack ?? '').toLowerCase();
  const banned = list(exclude);
  if (banned.some((b) => low.includes(b))) return false;
  const terms = [
    ...list(keywords),
    ...String(words ?? '').toLowerCase().split(/\s+/).filter((w) => w.length >= 2),
  ];
  if (!terms.length) return true;
  return match === 'all' ? terms.every((t) => low.includes(t)) : terms.some((t) => low.includes(t));
};

// impure — JSON GET with a clean error message on failure.
const getJson = async (url, signal) => {
  const res = await fetch(url, { headers: { accept: 'application/json' }, signal });
  if (!res.ok) throw new Error(`the list answered ${res.status}`);
  return res.json();
};

/**
 * pure — DeFi protocols across ALL chains (DefiLlama /protocols), filtered by chains/categories/TVL/terms, biggest TVL first.
 * @param {object[]} all
 * @param {{chains?: string[], categories?: string[], minTvl?: number, maxTvl?: number, words?: string, keywords?: string[], exclude?: string[], match?: 'any'|'all'}} [query]
 */
export const protocolsMatching = (all, query = {}) => {
  const chains = list(query.chains);
  const categories = list(query.categories);
  const minTvl = Number.isFinite(Number(query.minTvl)) ? Number(query.minTvl) : 50_000;
  const maxTvl = Number.isFinite(Number(query.maxTvl)) && Number(query.maxTvl) > 0 ? Number(query.maxTvl) : null;
  return (Array.isArray(all) ? all : [])
    .filter((p) => {
      const domain = hostOf(p?.url);
      if (!domain || NOT_A_TEAM_SITE.test(domain) || p.category === 'CEX') return false;
      const pChains = Array.isArray(p.chains) ? p.chains.map((c) => String(c).toLowerCase()) : [];
      if (chains.length && !chains.some((c) => pChains.includes(c))) return false;
      if (categories.length && !categories.some((c) => String(p.category ?? '').toLowerCase().includes(c))) return false;
      const tvl = chains.length
        ? chains.reduce((sum, c) => sum + num(Object.entries(p.chainTvls ?? {}).find(([k]) => k.toLowerCase() === c)?.[1]), 0)
        : num(p.tvl);
      if (tvl < minTvl || (maxTvl !== null && tvl > maxTvl)) return false;
      return matchesTerms(`${p.name} ${p.description} ${p.category} ${pChains.join(' ')}`, query);
    })
    .sort((a, b) => num(b.tvl) - num(a.tvl))
    .map((p) => {
      const domain = hostOf(p.url);
      const topChains = (Array.isArray(p.chains) ? p.chains : []).slice(0, 4).join(', ');
      return {
        source: 'defi-protocols',
        domain,
        name: sourceText(p.name, 80),
        symbol: p.symbol && p.symbol !== '-' ? sourceText(p.symbol, 16) : null,
        description: sourceText(p.description, 300),
        site: sourceText(p.url, 2048),
        twitter: sourceText(p.twitter, 80) || null,
        telegram: null,
        categories: p.category ? [sourceText(p.category, 80)] : [],
        chains: (Array.isArray(p.chains) ? p.chains : []).slice(0, 6).map((c) => sourceText(c, 40)),
        signal: `${usd(p.tvl)} TVL${topChains ? ` on ${topChains}` : ''}${p.category ? ` (${sourceText(p.category, 40)})` : ''}`,
        sourceUrl: `https://defillama.com/protocol/${encodeURIComponent(sourceText(p.slug ?? p.name, 160).toLowerCase().replace(/\s+/g, '-'))}`,
      };
    });
};

/**
 * pure — live L1/L2 blockchains by joining DefiLlama /v2/chains (TVL) with Chainlist EVM chains (official website).
 * @param {object[]} llamaChains
 * @param {object[]} evmChains
 * @param {{minTvl?: number, words?: string, keywords?: string[], exclude?: string[], match?: 'any'|'all'}} [query]
 */
export const chainsMatching = (llamaChains, evmChains, query = {}) => {
  const minTvl = Number.isFinite(Number(query.minTvl)) ? Number(query.minTvl) : 50_000;
  const byId = new Map();
  for (const c of Array.isArray(evmChains) ? evmChains : []) {
    if (!c?.chainId || !c.infoURL || TESTNET.test(String(c.name ?? ''))) continue;
    const domain = hostOf(c.infoURL);
    if (!domain || NOT_A_TEAM_SITE.test(domain)) continue;
    if (!byId.has(Number(c.chainId))) byId.set(Number(c.chainId), { url: c.infoURL, domain, title: c.title || c.name });
  }
  return (Array.isArray(llamaChains) ? llamaChains : [])
    .filter((c) => num(c?.tvl) >= minTvl && byId.has(Number(c.chainId)) && !TESTNET.test(String(c.name ?? '')))
    .filter((c) => matchesTerms(`${c.name} ${c.tokenSymbol ?? ''} ${byId.get(Number(c.chainId)).title}`, query))
    .sort((a, b) => num(b.tvl) - num(a.tvl))
    .map((c) => {
      const info = byId.get(Number(c.chainId));
      return {
        source: 'defi-chains',
        domain: info.domain,
        name: sourceText(c.name, 80),
        symbol: c.tokenSymbol ? sourceText(c.tokenSymbol, 16) : null,
        description: `${sourceText(info.title || c.name, 120)} — EVM blockchain (chainId ${c.chainId})`,
        site: sourceText(info.url, 2048),
        twitter: null,
        telegram: null,
        categories: ['Blockchain', 'L1/L2'],
        signal: `${usd(c.tvl)} TVL on DefiLlama · EVM chainId ${c.chainId}`,
        sourceUrl: `https://defillama.com/chain/${encodeURIComponent(sourceText(c.name, 80))}`,
      };
    });
};

// pure — batch string ("Winter 2025", "Summer 2024", "W24", "S23") -> 4-digit year or null.
export const ycBatchYear = (batch) => {
  const s = String(batch ?? '').trim();
  const full = /\b(20\d{2})\b/.exec(s);
  if (full) return Number(full[1]);
  const short = /^[WSFX](\d{2})$/i.exec(s);
  return short ? 2000 + Number(short[1]) : null;
};

const sizeOfTeam = (n) => {
  const v = num(n);
  if (!v) return null;
  if (v <= 10) return '1-10';
  if (v <= 50) return '11-50';
  if (v <= 200) return '51-200';
  if (v <= 500) return '201-500';
  return '501-1000';
};

/**
 * pure — active Y Combinator companies filtered by industries/tags/words/foundedFrom/sizes/countries, newest batches first.
 * @param {object[]} all
 * @param {{words?: string, keywords?: string[], industries?: string[], exclude?: string[], match?: 'any'|'all', foundedFrom?: number, sizes?: string[]}} [query]
 */
export const ycCompaniesMatching = (all, query = {}) => {
  const inds = list(query.industries);
  const sizes = new Set(Array.isArray(query.sizes) ? query.sizes : []);
  const foundedFrom = parseInt(query.foundedFrom, 10) || null;
  return (Array.isArray(all) ? all : [])
    .filter((c) => {
      if (String(c?.status ?? '').toLowerCase() !== 'active') return false;
      const domain = hostOf(c?.website);
      if (!domain || NOT_A_TEAM_SITE.test(domain)) return false;
      const year = ycBatchYear(c.batch);
      if (foundedFrom && (!year || year < foundedFrom)) return false;
      const size = sizeOfTeam(c.team_size);
      if (sizes.size && (!size || !sizes.has(size))) return false;
      const indHay = `${c.industry ?? ''} ${c.subindustry ?? ''} ${(c.industries ?? []).join(' ')} ${(c.tags ?? []).join(' ')}`.toLowerCase();
      if (inds.length && !inds.some((i) => indHay.includes(i))) return false;
      return matchesTerms(`${c.name} ${c.one_liner ?? ''} ${c.long_description ?? ''} ${indHay}`, query);
    })
    .sort((a, b) => (ycBatchYear(b.batch) ?? 0) - (ycBatchYear(a.batch) ?? 0) || num(b.team_size) - num(a.team_size))
    .map((c) => {
      const domain = hostOf(c.website);
      const year = ycBatchYear(c.batch);
      const size = sizeOfTeam(c.team_size);
      return {
        source: 'yc-companies',
        domain,
        name: sourceText(c.name, 80),
        symbol: null,
        description: sourceText(c.one_liner, 300),
        site: sourceText(c.website, 2048),
        twitter: null,
        telegram: null,
        categories: [...new Set([c.industry, ...(Array.isArray(c.tags) ? c.tags : [])].filter(Boolean))].slice(0, 5).map((v) => sourceText(v, 60)),
        size,
        founded: year,
        signal: [c.batch ? `YC ${sourceText(c.batch, 24)}` : 'YC Active', size ? `${size} people` : null, sourceText(c.one_liner, 140)].filter(Boolean).join(' · '),
        sourceUrl: c.url && /^https?:\/\//.test(c.url) ? sourceText(c.url, 300) : `https://www.ycombinator.com/companies/${encodeURIComponent(sourceText(c.slug ?? c.name, 80))}`,
      };
    });
};

const takeFresh = (rows, known, want) => {
  const out = [];
  for (const row of rows) {
    if (out.length >= want) break;
    if (!known.domains.has(row.domain) && !out.some((c) => c.domain === row.domain)) out.push(row);
  }
  return out;
};

/** impure — gather DeFi protocols across all chains from DefiLlama. Never throws. */
export const gatherDefiProtocols = async ({ count = 100, known = { domains: new Set() }, query = {}, baseUrl = urlOf('LLAMA', DEFI_LLAMA_URL), signal } = {}) => {
  const want = Math.min(Math.max(parseInt(count, 10) || 100, 1), DEFI_PROTOCOLS_MAX);
  try {
    const all = protocolsMatching(await getJson(`${baseUrl}/protocols`, signal), query);
    return { candidates: takeFresh(all, known, want), looked: all.length, stopped: null };
  } catch (err) {
    return { candidates: [], looked: 0, stopped: err.message };
  }
};

/** impure — gather live EVM L1/L2 blockchains from DefiLlama + Chainlist. Never throws. */
export const gatherDefiChains = async ({ count = 100, known = { domains: new Set() }, query = {}, llamaUrl = urlOf('LLAMA', DEFI_LLAMA_URL), chainlistUrl = urlOf('CHAINLIST', CHAINLIST_URL), signal } = {}) => {
  const want = Math.min(Math.max(parseInt(count, 10) || 100, 1), DEFI_CHAINS_MAX);
  try {
    const [llamaChains, evmChains] = await Promise.all([getJson(`${llamaUrl}/v2/chains`, signal), getJson(chainlistUrl, signal)]);
    const all = chainsMatching(llamaChains, evmChains, query);
    return { candidates: takeFresh(all, known, want), looked: all.length, stopped: null };
  } catch (err) {
    return { candidates: [], looked: 0, stopped: err.message };
  }
};

/** impure — gather active Y Combinator companies from YC OSS catalog. Never throws. */
export const gatherYcCompanies = async ({ count = 100, known = { domains: new Set() }, query = {}, url = urlOf('YC', YC_OSS_URL), signal } = {}) => {
  const want = Math.min(Math.max(parseInt(count, 10) || 100, 1), YC_COMPANIES_MAX);
  try {
    const all = ycCompaniesMatching(await getJson(url, signal), query);
    return { candidates: takeFresh(all, known, want), looked: all.length, stopped: null };
  } catch (err) {
    return { candidates: [], looked: 0, stopped: err.message };
  }
};
