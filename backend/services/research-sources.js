// research-sources.js — objective source provenance classification, credibility tiering, and
// multi-dimensional coverage auditing for Neuma's research layer. Pure.
//
// Zero ideological blocklists and zero partisan scoring: every source is judged strictly on
// verifiable structural provenance — whether it is a primary scientific paper, an official
// technical spec/repository, an official government/judicial/archival record, a primary recording,
// independent secondary reporting, corroboration-only community discourse, or a scraper/SEO farm.

/** @typedef {'primary-scientific'|'primary-technical'|'primary-record'|'media-recording'|'secondary-independent'|'corroboration-only'|'excluded-low-credibility'} SourceTier */

export const TIER_LABELS = Object.freeze({
  'primary-scientific': 'PRIMARY · SCIENTIFIC',
  'primary-technical': 'PRIMARY · TECHNICAL',
  'primary-record': 'PRIMARY · RECORD',
  'media-recording': 'PRIMARY · RECORDING',
  'secondary-independent': 'SECONDARY · INDEPENDENT',
  'corroboration-only': 'CORROBORATION ONLY',
  'excluded-low-credibility': 'LOW-CREDIBILITY / EXCLUDED',
});

const SCIENTIFIC_HOSTS = Object.freeze([
  'arxiv.org', 'doi.org', 'dx.doi.org', 'pubmed.ncbi.nlm.nih.gov', 'pmc.ncbi.nlm.nih.gov',
  'ncbi.nlm.nih.gov', 'europepmc.org', 'openalex.org', 'api.openalex.org', 'crossref.org',
  'api.crossref.org', 'semanticscholar.org', 'nature.com', 'science.org', 'sciencemag.org',
  'thelancet.com', 'nejm.org', 'bmj.com', 'cell.com', 'pnas.org', 'ieee.org', 'ieeexplore.ieee.org',
  'acm.org', 'dl.acm.org', 'springer.com', 'link.springer.com', 'sciencedirect.com', 'wiley.com',
  'onlinelibrary.wiley.com', 'tandfonline.com', 'jstor.org', 'plos.org', 'journals.plos.org',
  'biorxiv.org', 'medrxiv.org', 'chemrxiv.org', 'ssrn.com', 'osf.io', 'openreview.net',
  'aclanthology.org', 'proceedings.mlr.press', 'papers.nips.cc', 'proceedings.neurips.cc',
  'jmlr.org', 'royalsocietypublishing.org', 'oup.com', 'academic.oup.com', 'cambridge.org',
  'aps.org', 'iopscience.iop.org', 'frontiersin.org', 'mdpi.com', 'cochranelibrary.com',
  'zenodo.org', 'hal.science', 'inspirehep.net', 'adsabs.harvard.edu',
]);

const TECHNICAL_HOSTS = Object.freeze([
  'ietf.org', 'rfc-editor.org', 'datatracker.ietf.org', 'w3.org', 'whatwg.org', 'tc39.es',
  'ecma-international.org', 'iso.org', 'unicode.org', 'khronos.org', 'kernel.org', 'man7.org',
  'github.com', 'raw.githubusercontent.com', 'gitlab.com', 'codeberg.org', 'sr.ht',
  'developer.mozilla.org', 'learn.microsoft.com', 'nodejs.org', 'python.org', 'rust-lang.org',
  'go.dev', 'pkg.go.dev', 'crates.io', 'pypi.org', 'npmjs.com', 'huggingface.co', 'pytorch.org',
  'tensorflow.org', 'vulkan.org', 'opengl.org', 'llvm.org', 'gnu.org', 'apache.org',
  'linuxfoundation.org', 'cncf.io', 'owasp.org', 'cve.org', 'nvd.nist.gov', 'cisa.gov',
  'postgresql.org', 'sqlite.org', 'redis.io', 'docker.com', 'kubernetes.io', 'webkit.org',
  'chromium.org', 'v8.dev', 'typescriptlang.org', 'react.dev', 'vite.dev', 'esbuild.github.io',
]);

const PRIMARY_RECORD_HOSTS = Object.freeze([
  'courtlistener.com', 'supremecourt.gov', 'congress.gov', 'sec.gov', 'federalregister.gov',
  'legislation.gov.uk', 'eur-lex.europa.eu', 'europa.eu', 'un.org', 'who.int', 'imf.org',
  'worldbank.org', 'oecd.org', 'bis.org', 'census.gov', 'bls.gov', 'fred.stlouisfed.org',
  'ourworldindata.org', 'archive.org', 'web.archive.org', 'loc.gov', 'archives.gov',
  'wikisource.org', 'metmuseum.org', 'britishmuseum.org', 'louvre.fr', 'rijksmuseum.nl',
  'nga.gov', 'moma.org', 'tate.org.uk', 'getty.edu', 'europeana.eu', 'si.edu',
  'collections.vam.ac.uk', 'gutenberg.org', 'hathitrust.org', 'wdl.org',
]);

const CORROBORATION_HOSTS = Object.freeze([
  'wikipedia.org', 'reddit.com', 'old.reddit.com', 'news.ycombinator.com', 'quora.com',
  'stackexchange.com', 'stackoverflow.com', 'superuser.com', 'serverfault.com',
  'medium.com', 'substack.com', 'x.com', 'twitter.com', 'facebook.com', 'instagram.com',
  'tiktok.com', 'linkedin.com', 'pinterest.com', 'tumblr.com', 'fandom.com', 'wikia.com',
  'threads.net', 'bsky.app', 'mastodon.social', 'blogspot.com', 'wordpress.com',
]);

// Strictly structural content-farm / scraper-aggregator / clickbait-mill hosts (zero ideological filtering).
const LOW_CREDIBILITY_HOSTS = Object.freeze([
  'ehow.com', 'answers.com', 'ask.com', 'ezinearticles.com', 'buzzle.com',
  'articlebase.com', 'hubpages.com', 'squidoo.com', 'buzzfeed.com', 'boredpanda.com',
  'clickhole.com', 'theonion.com', 'babylonbee.com', 'worldnewsdailyreport.com',
  'naturalnews.com', 'beforeitsnews.com', 'infogalactic.com', 'everipedia.org',
]);

const hostMatches = (host, list) => list.some((entry) => host === entry || host.endsWith(`.${entry}`));

/** Normalize a URL's hostname (lowercase, leading www. removed), or null. Pure. */
export const siteOfUrl = (rawUrl) => {
  try { return new URL(String(rawUrl || '')).hostname.replace(/^www\./, '').toLowerCase() || null; } catch { return null; }
};

/** Whether a URL uses HTTPS transport. Pure. */
export const isHttpsUrl = (rawUrl) => {
  try { return new URL(String(rawUrl || '')).protocol === 'https:'; } catch { return false; }
};

/**
 * Classify a source objectively by structural provenance. Pure.
 * @param {string} rawUrl
 * @param {{ tool?: string, doi?: string, backend?: string, contentType?: string }} [meta]
 * @returns {{ tier: SourceTier, label: string, host: string|null, secure: boolean, primary: boolean, credible: boolean }}
 */
export const classifySource = (rawUrl, meta = {}) => {
  const host = siteOfUrl(rawUrl);
  const secure = isHttpsUrl(rawUrl);
  const tool = String(meta.tool || '');
  const backend = String(meta.backend || '').toLowerCase();

  let tier = 'secondary-independent';
  if (tool === 'media/media_watch' || tool === 'media/media_listen') {
    tier = 'media-recording';
  } else if (!host || hostMatches(host, LOW_CREDIBILITY_HOSTS)) {
    tier = 'excluded-low-credibility';
  } else if (
    meta.doi
    || ['openalex', 'arxiv', 'crossref', 'europepmc'].includes(backend)
    || hostMatches(host, SCIENTIFIC_HOSTS)
    || /\.(?:edu|ac\.[a-z]{2})$/.test(host)
  ) {
    tier = 'primary-scientific';
  } else if (
    backend === 'github'
    || hostMatches(host, TECHNICAL_HOSTS)
    || /^(?:docs|developer|developers|spec|specs|api|reference|manual)\./.test(host)
  ) {
    tier = 'primary-technical';
  } else if (
    hostMatches(host, PRIMARY_RECORD_HOSTS)
    || /\.(?:gov|mil|int|museum)$/.test(host)
    || /\.gov\.[a-z]{2}$/.test(host)
    || /\.parliament\.[a-z]{2}$/.test(host)
  ) {
    tier = 'primary-record';
  } else if (hostMatches(host, CORROBORATION_HOSTS)) {
    tier = 'corroboration-only';
  }

  return Object.freeze({
    tier,
    label: TIER_LABELS[tier],
    host,
    secure,
    primary: isPrimaryTier(tier),
    credible: isCredibleTier(tier),
  });
};

export const isPrimaryTier = (tier) => (
  tier === 'primary-scientific'
  || tier === 'primary-technical'
  || tier === 'primary-record'
  || tier === 'media-recording'
);

export const isCredibleTier = (tier) => (
  isPrimaryTier(tier) || tier === 'secondary-independent'
);

/**
 * Assess multi-dimensional coverage, credibility balance, and site concentration across read sources. Pure.
 * @param {Array<{ url: string, host?: string|null, tier?: SourceTier, secure?: boolean }>} sources
 * @param {number} searchCount
 * @param {{ sources: number, sites: number, searches: number, credibleSources?: number, primarySources?: number, dimensions?: number }} floor
 */
export const assessResearchCoverage = (sources = [], searchCount = 0, floor = {}) => {
  const sites = new Map();
  const tiers = new Map();
  let credible = 0;
  let primary = 0;
  let corroboration = 0;
  let excluded = 0;
  let httpsCount = 0;

  for (const src of sources) {
    const info = src?.tier ? src : classifySource(src?.url || src);
    const host = src?.host ?? info.host ?? siteOfUrl(src?.url || src);
    const tier = info.tier;
    tiers.set(tier, (tiers.get(tier) || 0) + 1);
    if (src?.secure ?? info.secure) httpsCount += 1;
    if (tier === 'excluded-low-credibility') {
      excluded += 1;
      continue;
    }
    if (host) sites.set(host, (sites.get(host) || 0) + 1);
    if (isCredibleTier(tier)) credible += 1;
    if (isPrimaryTier(tier)) primary += 1;
    if (tier === 'corroboration-only') corroboration += 1;
  }

  const total = sources.length;
  const counted = total - excluded;
  const credibleDimensions = [...tiers.keys()].filter((t) => isCredibleTier(t)).length;
  const topSites = [...sites.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3);
  const top3Sum = topSites.reduce((sum, [, n]) => sum + n, 0);
  const top3Share = counted > 0 ? top3Sum / counted : 0;
  const concentrated = counted >= 6 && top3Share > 0.45;

  const minSources = floor.sources ?? 40;
  const minSites = floor.sites ?? 15;
  const minSearches = floor.searches ?? 12;
  const minCredible = floor.credibleSources ?? Math.min(minSources, 28);
  const minPrimary = floor.primarySources ?? 8;
  const minDimensions = floor.dimensions ?? 2;

  const gaps = [];
  if (counted < minSources) gaps.push(`need at least ${minSources} valid pages read (currently ${counted})`);
  if (sites.size < minSites) gaps.push(`need at least ${minSites} distinct domains (currently ${sites.size})`);
  if (searchCount < minSearches) gaps.push(`need at least ${minSearches} distinct searches (currently ${searchCount})`);
  if (credible < minCredible) {
    gaps.push(`need at least ${minCredible} credible primary/independent sources (currently ${credible}; ${corroboration} corroboration-only and ${excluded} excluded sources cannot carry the floor alone)`);
  }
  if (primary < minPrimary) {
    gaps.push(`need at least ${minPrimary} primary sources — peer-reviewed studies, official specs/repos, or primary records (currently ${primary}; use web/research_search to reach OpenAlex, arXiv, Crossref, Europe PMC, and GitHub)`);
  }
  if (counted >= 8 && credibleDimensions < minDimensions) {
    gaps.push(`need at least ${minDimensions} independent evidence dimensions (e.g., primary literature/specs/records plus independent cross-perspective reporting)`);
  }
  if (concentrated) {
    gaps.push(`source concentration is too high: ${topSites.map(([h, n]) => `${h} (${n})`).join(', ')} account for ${Math.round(top3Share * 100)}% of reads — widen across independent publishers and countries`);
  }

  return Object.freeze({
    total,
    counted,
    credible,
    primary,
    corroboration,
    excluded,
    sites: sites.size,
    searches: searchCount,
    dimensions: credibleDimensions,
    primaryRatio: counted > 0 ? primary / counted : 0,
    httpsRatio: total > 0 ? httpsCount / total : 1,
    topSites,
    top3Share,
    concentrated,
    tiers: Object.fromEntries(tiers),
    short: gaps.length > 0,
    gaps,
  });
};
