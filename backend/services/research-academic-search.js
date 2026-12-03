// research-academic-search.js — zero-key primary scientific, scholarly, biomedical, and code
// indexes queried concurrently for objective, unbiased research.
//
// Indexes (all HTTPS, open public APIs, zero paid keys required):
//   - OpenAlex    (api.openalex.org)          — 250M+ peer-reviewed works, DOIs, citation counts, OA PDFs
//   - arXiv       (export.arxiv.org)          — CS, AI, math, physics, quantitative preprints + PDFs
//   - Crossref    (api.crossref.org)          — authoritative DOI publication registry & venues
//   - Europe PMC  (www.ebi.ac.uk/europepmc)   — PubMed / biomedical & life-science peer-reviewed studies
//   - GitHub      (api.github.com)            — primary open-source codebases, docs, prior art (no rebuilding the wheel)
//
// Each provider is one pure normalizer + one narrow impure fetch; rows merge round-robin with URL
// deduplication so no single index crowds out the others.

import { decodeEntities } from './html-to-text.js';
import { mergeSearchResults } from './web-search.js';

const TIMEOUT_MS = 10_000;
const USER_AGENT = 'NeumaResearch/1.0 (https://neuma.local; open-science-research-client)';

/** Reconstruct plain-text abstract from OpenAlex inverted index. Pure. */
export const rebuildOpenAlexAbstract = (invertedIndex, maxChars = 360) => {
  if (!invertedIndex || typeof invertedIndex !== 'object') return '';
  const words = [];
  for (const [token, positions] of Object.entries(invertedIndex)) {
    if (!Array.isArray(positions)) continue;
    for (const pos of positions) {
      if (Number.isInteger(pos) && pos >= 0 && pos < 500) words[pos] = token;
    }
  }
  const text = words.filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
  return text.length > maxChars ? `${text.slice(0, maxChars - 1)}…` : text;
};

const cleanDoi = (raw) => {
  const s = String(raw || '').trim();
  if (!s) return null;
  const m = s.match(/10\.\d{4,9}\/[^\s"'<>]+/i);
  return m ? m[0].replace(/[.,;)]+$/, '') : null;
};

const cleanXmlText = (s) => decodeEntities(String(s || '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();

/** OpenAlex /works JSON → unified scholarly rows. Pure. */
export const normalizeOpenAlex = (data, limit = 5) =>
  (Array.isArray(data?.results) ? data.results : [])
    .map((work) => {
      const doi = cleanDoi(work?.doi);
      const oaUrl = work?.open_access?.oa_url || work?.best_oa_location?.pdf_url || work?.primary_location?.landing_page_url;
      const url = /^https:\/\//i.test(String(oaUrl || ''))
        ? oaUrl
        : (doi ? `https://doi.org/${doi}` : String(work?.id || '').replace(/^http:\/\//i, 'https://'));
      const authors = (Array.isArray(work?.authorships) ? work.authorships : [])
        .map((a) => a?.author?.display_name)
        .filter(Boolean)
        .slice(0, 4);
      const venue = work?.primary_location?.source?.display_name || '';
      const year = Number.isInteger(work?.publication_year) ? work.publication_year : null;
      const citations = Number.isFinite(work?.cited_by_count) ? work.cited_by_count : null;
      const abstract = rebuildOpenAlexAbstract(work?.abstract_inverted_index);
      const metaBits = [
        authors.length ? authors.join(', ') : '',
        venue,
        year ? String(year) : '',
        citations !== null ? `${citations} citations` : '',
        doi ? `DOI:${doi}` : '',
      ].filter(Boolean).join(' · ');
      return {
        title: String(work?.display_name || work?.title || '').trim(),
        url: String(url || '').trim(),
        snippet: [metaBits, abstract].filter(Boolean).join(' — '),
        doi,
        year,
        venue: venue || null,
        authors,
        citations,
        tier: 'primary-scientific',
      };
    })
    .filter((r) => r.url && r.title)
    .slice(0, limit);

/** arXiv Atom XML → unified scholarly rows. Pure. */
export const normalizeArxivXml = (xml, limit = 5) => {
  const entries = String(xml || '').match(/<entry\b[\s\S]*?<\/entry>/gi) || [];
  const out = [];
  for (const entry of entries) {
    const idRaw = /<id>([\s\S]*?)<\/id>/i.exec(entry)?.[1]?.trim() || '';
    const title = cleanXmlText(/<title>([\s\S]*?)<\/title>/i.exec(entry)?.[1] || '');
    const summary = cleanXmlText(/<summary>([\s\S]*?)<\/summary>/i.exec(entry)?.[1] || '').slice(0, 320);
    const published = /<published>(\d{4})/i.exec(entry)?.[1];
    const year = published ? Number(published) : null;
    const authors = [...entry.matchAll(/<author>\s*<name>([\s\S]*?)<\/name>/gi)]
      .map((m) => cleanXmlText(m[1]))
      .filter(Boolean)
      .slice(0, 4);
    const url = idRaw.replace(/^http:\/\//i, 'https://');
    if (!url || !title) continue;
    const metaBits = [authors.join(', '), 'arXiv', year ? String(year) : ''].filter(Boolean).join(' · ');
    out.push({
      title,
      url,
      snippet: [metaBits, summary].filter(Boolean).join(' — '),
      doi: null,
      year,
      venue: 'arXiv',
      authors,
      citations: null,
      tier: 'primary-scientific',
    });
    if (out.length >= limit) break;
  }
  return out;
};

/** Crossref /works JSON → unified DOI publication rows. Pure. */
export const normalizeCrossref = (data, limit = 5) =>
  (Array.isArray(data?.message?.items) ? data.message.items : [])
    .map((item) => {
      const doi = cleanDoi(item?.DOI);
      const title = cleanXmlText(Array.isArray(item?.title) ? item.title[0] : item?.title || '');
      const venue = cleanXmlText(Array.isArray(item?.['container-title']) ? item['container-title'][0] : item?.publisher || '');
      const year = item?.issued?.['date-parts']?.[0]?.[0] ?? item?.created?.['date-parts']?.[0]?.[0] ?? null;
      const authors = (Array.isArray(item?.author) ? item.author : [])
        .map((a) => [a?.given, a?.family].filter(Boolean).join(' ').trim())
        .filter(Boolean)
        .slice(0, 4);
      const citations = Number.isFinite(item?.['is-referenced-by-count']) ? item['is-referenced-by-count'] : null;
      const url = doi ? `https://doi.org/${doi}` : String(item?.URL || '').replace(/^http:\/\//i, 'https://');
      const abstract = cleanXmlText(item?.abstract || '').slice(0, 280);
      const metaBits = [
        authors.join(', '),
        venue,
        year ? String(year) : '',
        citations !== null ? `${citations} citations` : '',
        doi ? `DOI:${doi}` : '',
      ].filter(Boolean).join(' · ');
      return {
        title,
        url,
        snippet: [metaBits, abstract].filter(Boolean).join(' — '),
        doi,
        year: Number.isInteger(year) ? year : null,
        venue: venue || null,
        authors,
        citations,
        tier: 'primary-scientific',
      };
    })
    .filter((r) => r.url && r.title)
    .slice(0, limit);

/** Europe PMC /search JSON → unified biomedical/PubMed rows. Pure. */
export const normalizeEuropePmc = (data, limit = 5) =>
  (Array.isArray(data?.resultList?.result) ? data.resultList.result : [])
    .map((item) => {
      const doi = cleanDoi(item?.doi);
      const url = item?.pmcid
        ? `https://europepmc.org/article/PMC/${encodeURIComponent(item.pmcid)}`
        : (item?.pmid
          ? `https://pubmed.ncbi.nlm.nih.gov/${encodeURIComponent(item.pmid)}/`
          : (doi ? `https://doi.org/${doi}` : ''));
      const title = cleanXmlText(item?.title || '');
      const venue = String(item?.journalTitle || item?.bookTitle || '').trim();
      const year = item?.pubYear ? Number(item.pubYear) : null;
      const authors = String(item?.authorString || '').split(',').map((s) => s.trim()).filter(Boolean).slice(0, 4);
      const citations = Number.isFinite(item?.citedByCount) ? item.citedByCount : null;
      const metaBits = [
        authors.join(', '),
        venue,
        Number.isInteger(year) ? String(year) : '',
        citations !== null ? `${citations} citations` : '',
        doi ? `DOI:${doi}` : '',
      ].filter(Boolean).join(' · ');
      return {
        title,
        url,
        snippet: metaBits,
        doi,
        year: Number.isInteger(year) ? year : null,
        venue: venue || null,
        authors,
        citations,
        tier: 'primary-scientific',
      };
    })
    .filter((r) => r.url && r.title)
    .slice(0, limit);

/** GitHub /search/repositories JSON → unified primary code rows. Pure. */
export const normalizeGithubRepos = (data, limit = 5) =>
  (Array.isArray(data?.items) ? data.items : [])
    .map((repo) => {
      const url = String(repo?.html_url || '').trim();
      const name = String(repo?.full_name || repo?.name || '').trim();
      const stars = Number.isFinite(repo?.stargazers_count) ? repo.stargazers_count : null;
      const lang = String(repo?.language || '').trim();
      const license = repo?.license?.spdx_id && repo.license.spdx_id !== 'NOASSERTION' ? repo.license.spdx_id : '';
      const updated = String(repo?.pushed_at || repo?.updated_at || '').slice(0, 10);
      const metaBits = [
        lang,
        stars !== null ? `${stars.toLocaleString('en-US')} stars` : '',
        license,
        updated ? `updated ${updated}` : '',
      ].filter(Boolean).join(' · ');
      return {
        title: name,
        url,
        snippet: [metaBits, String(repo?.description || '').trim()].filter(Boolean).join(' — '),
        doi: null,
        year: updated ? Number(updated.slice(0, 4)) : null,
        venue: 'GitHub',
        authors: repo?.owner?.login ? [repo.owner.login] : [],
        citations: stars,
        tier: 'primary-technical',
      };
    })
    .filter((r) => r.url && r.title)
    .slice(0, limit);

// --- Impure fetchers (overridable API roots for Rule-0 local loopback integration tests) ---

const rootsFrom = (overrides = {}) => ({
  openalex: overrides.openalexRoot || process.env.NEUMA_OPENALEX_API_ROOT || 'https://api.openalex.org',
  arxiv: overrides.arxivRoot || process.env.NEUMA_ARXIV_API_ROOT || 'https://export.arxiv.org',
  crossref: overrides.crossrefRoot || process.env.NEUMA_CROSSREF_API_ROOT || 'https://api.crossref.org',
  europepmc: overrides.europepmcRoot || process.env.NEUMA_EUROPEPMC_API_ROOT || 'https://www.ebi.ac.uk/europepmc',
  github: overrides.githubRoot || process.env.NEUMA_GITHUB_API_ROOT || 'https://api.github.com',
});

const fetchJson = async (url, extraHeaders = {}) => {
  const res = await fetch(url, {
    headers: { 'User-Agent': USER_AGENT, Accept: 'application/json', ...extraHeaders },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
};

const fetchText = async (url) => {
  const res = await fetch(url, {
    headers: { 'User-Agent': USER_AGENT },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
};

const PROVIDERS_BY_DOMAIN = Object.freeze({
  scientific: Object.freeze(['openalex', 'arxiv', 'crossref']),
  biomedical: Object.freeze(['europepmc', 'openalex', 'crossref']),
  code: Object.freeze(['github', 'arxiv', 'openalex']),
  all: Object.freeze(['openalex', 'arxiv', 'crossref', 'europepmc', 'github']),
});

/**
 * Query open primary scholarly, scientific, biomedical, and code indexes concurrently.
 * impure — real network.
 * @param {string} query
 * @param {{ domain?: 'scientific'|'biomedical'|'code'|'all', limit?: number, roots?: object, githubToken?: string }} [options]
 */
export const searchPrimaryIndexes = async (query, options = {}) => {
  const q = String(query || '').trim();
  if (!q) return { ok: false, error: 'empty query' };
  const domain = PROVIDERS_BY_DOMAIN[options.domain] ? options.domain : 'all';
  const cap = Math.min(Math.max(parseInt(options.limit, 10) || 8, 1), 15);
  const perIndex = Math.max(3, Math.ceil(cap / 2));
  const roots = rootsFrom(options.roots);
  const ghToken = options.githubToken || process.env.GITHUB_TOKEN || '';

  const runners = {
    openalex: async () => normalizeOpenAlex(
      await fetchJson(`${roots.openalex.replace(/\/$/, '')}/works?search=${encodeURIComponent(q)}&per-page=${perIndex}&sort=relevance_score:desc`),
      perIndex,
    ),
    arxiv: async () => normalizeArxivXml(
      await fetchText(`${roots.arxiv.replace(/\/$/, '')}/api/query?search_query=all:${encodeURIComponent(q)}&start=0&max_results=${perIndex}`),
      perIndex,
    ),
    crossref: async () => normalizeCrossref(
      await fetchJson(`${roots.crossref.replace(/\/$/, '')}/works?query=${encodeURIComponent(q)}&rows=${perIndex}`),
      perIndex,
    ),
    europepmc: async () => normalizeEuropePmc(
      await fetchJson(`${roots.europepmc.replace(/\/$/, '')}/webservices/rest/search?query=${encodeURIComponent(q)}&format=json&pageSize=${perIndex}`),
      perIndex,
    ),
    github: async () => normalizeGithubRepos(
      await fetchJson(
        `${roots.github.replace(/\/$/, '')}/search/repositories?q=${encodeURIComponent(q)}&sort=stars&order=desc&per_page=${perIndex}`,
        ghToken ? { Authorization: `Bearer ${ghToken}` } : {},
      ),
      perIndex,
    ),
  };

  const selected = PROVIDERS_BY_DOMAIN[domain];
  const outcomes = await Promise.all(selected.map(async (name) => {
    try {
      return { name, results: await runners[name]() };
    } catch (error) {
      return { name, error: error.message };
    }
  }));

  const answered = outcomes.filter(({ results }) => Array.isArray(results));
  const failures = outcomes.filter(({ error }) => error).map(({ name, error }) => `${name}: ${error}`);
  if (answered.length === 0) {
    return { ok: false, error: `no primary research index answered (${failures.join('; ')})` };
  }

  const backends = answered.map(({ name }) => name);
  const results = mergeSearchResults(answered, cap);
  return {
    ok: true,
    domain,
    backend: backends.join('+'),
    backends,
    results,
    ...(failures.length > 0 ? { failures, hint: `Some primary indexes did not answer: ${failures.join('; ')}.` } : {}),
  };
};
