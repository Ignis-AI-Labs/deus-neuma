// research-report.js — publication-grade research report assembly: metadata block, deterministic
// Table of Contents, Rule-0 inline citation verification & anchor linking, and structured bottom
// Citation & Source Index. Pure (no IO).

import { classifySource, TIER_LABELS, assessResearchCoverage } from './research-sources.js';
import { auditReportReasoning, formatEpistemicSummary } from './research-reasoning.js';

/** Deterministic heading anchor slug matching Markdown/PDF TOC links. Pure. */
export const slugifyHeading = (text, used = null) => {
  const plain = String(text || '')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[`*_~<>]/g, '')
    .replace(/&[a-z#0-9]+;/gi, ' ')
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-') || 'section';
  if (!used) return plain;
  const count = used.get(plain) || 0;
  used.set(plain, count + 1);
  return count === 0 ? plain : `${plain}-${count}`;
};

/** Normalize a source entry (legacy string URL or structured object) into canonical shape. Pure. */
export const normalizeSourceEntry = (raw) => {
  if (typeof raw === 'string') {
    const cls = classifySource(raw);
    return Object.freeze({
      url: raw.trim(),
      title: null,
      host: cls.host,
      tier: cls.tier,
      label: cls.label,
      secure: cls.secure,
      primary: cls.primary,
      credible: cls.credible,
      doi: null,
      venue: null,
      year: null,
      authors: [],
      retrievedAt: null,
      injections: [],
    });
  }
  const url = String(raw?.url || '').trim();
  const cls = classifySource(url, { tool: raw?.tool, doi: raw?.doi, backend: raw?.backend });
  const tier = raw?.tier && TIER_LABELS[raw.tier] ? raw.tier : cls.tier;
  return Object.freeze({
    url,
    title: raw?.title ? String(raw.title).trim().slice(0, 220) : null,
    host: raw?.host || cls.host,
    tier,
    label: TIER_LABELS[tier] || cls.label,
    secure: raw?.secure !== undefined ? Boolean(raw.secure) : cls.secure,
    primary: cls.primary,
    credible: cls.credible,
    doi: raw?.doi ? String(raw.doi).trim() : null,
    venue: raw?.venue ? String(raw.venue).trim() : null,
    year: Number.isInteger(raw?.year) ? raw.year : null,
    authors: Array.isArray(raw?.authors) ? raw.authors.filter(Boolean).slice(0, 4) : [],
    retrievedAt: raw?.retrievedAt ? String(raw.retrievedAt) : null,
    injections: Array.isArray(raw?.injections) ? raw.injections : [],
  });
};

/** Strip any trailing model-written Sources/References/Bibliography section so the harness index is sole truth. Pure. */
export const stripTrailingSourceSection = (markdown) => {
  const lines = String(markdown || '').split('\n');
  let inFence = false;
  let cutIndex = -1;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (/^\s*(?:```|~~~)/.test(line)) { inFence = !inFence; continue; }
    if (inFence) continue;
    if (/^##\s+(?:sources|references|bibliography|citation(?:\s*&\s*|\s+and\s+)source\s+index|works\s+cited)\s*$/i.test(line.trim())) {
      cutIndex = i;
    } else if (/^##\s+/.test(line.trim()) && cutIndex !== -1) {
      // Another real H2 followed it, so only strip if it's at the tail.
      cutIndex = -1;
    }
  }
  return (cutIndex >= 0 ? lines.slice(0, cutIndex) : lines).join('\n').trim();
};

/** Extract H2/H3 headings outside fenced code blocks with deterministic anchor slugs. Pure. */
export const extractHeadings = (markdown) => {
  const used = new Map();
  const headings = [];
  let inFence = false;
  for (const line of String(markdown || '').split('\n')) {
    if (/^\s*(?:```|~~~)/.test(line)) { inFence = !inFence; continue; }
    if (inFence) continue;
    const match = /^(#{2,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (!match) continue;
    const level = match[1].length;
    const text = match[2].trim();
    const slug = slugifyHeading(text, used);
    if (level > 3 || /^table of contents$/i.test(text)) continue;
    headings.push({ level, text, slug });
  }
  return headings;
};

/** Build a nested Markdown Table of Contents from extracted headings. Pure. */
export const buildTableOfContents = (headings) => {
  if (!Array.isArray(headings) || headings.length === 0) return '';
  const items = headings.map(({ level, text, slug }) => {
    const indent = level === 3 ? '  ' : '';
    const cleanText = text.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
    return `${indent}- [${cleanText}](#${slug})`;
  });
  return `## Table of Contents\n\n${items.join('\n')}`;
};

// Link inline numeric citations [N] and [1, 3] in prose without touching fenced/inline code or existing links.
const linkLineCitations = (line, sourceCount, state) => {
  // Never alter markdown link reference definitions like "[1]: https://..."
  if (/^\s*\[\d+\]:/.test(line)) return line;
  // Split around inline code spans (`...`) so array indexing like `items[1]` is untouched.
  const segments = line.split(/(`[^`]*`)/g);
  return segments.map((seg, idx) => {
    if (idx % 2 === 1) return seg;
    // Match [N] or [1, 3, 5] not preceded by `[` and not followed by `(` or `]` or `:`.
    return seg.replace(/(?<!\[)\[(\d+(?:\s*,\s*\d+)*)\](?!\s*[\(:]|])/g, (whole, inner) => {
      const nums = inner.split(',').map((s) => Number(s.trim())).filter(Number.isInteger);
      if (nums.length === 0) return whole;
      const parts = nums.map((n) => {
        if (n >= 1 && n <= sourceCount) {
          state.cited.add(n);
          state.hits += 1;
          return `[[${n}]](#source-${n})`;
        }
        state.phantom.add(n);
        return `[${n}]`;
      });
      return parts.join(', ');
    });
  }).join('');
};

/**
 * Audit every inline [N] citation against the harness's verified source ledger and convert valid
 * citations into clickable anchor links [[N]](#source-N). Pure.
 * @param {string} markdown
 * @param {number} sourceCount
 */
export const auditAndLinkCitations = (markdown, sourceCount) => {
  const state = { cited: new Set(), phantom: new Set(), hits: 0 };
  let inFence = false;
  const linkedLines = String(markdown || '').split('\n').map((line) => {
    if (/^\s*(?:```|~~~)/.test(line)) { inFence = !inFence; return line; }
    if (inFence) return line;
    return linkLineCitations(line, sourceCount, state);
  });
  const citedNumbers = [...state.cited].sort((a, b) => a - b);
  const phantomNumbers = [...state.phantom].sort((a, b) => a - b);
  const uncitedNumbers = [];
  for (let n = 1; n <= sourceCount; n += 1) {
    if (!state.cited.has(n)) uncitedNumbers.push(n);
  }
  return Object.freeze({
    markdown: linkedLines.join('\n'),
    citedNumbers,
    phantomNumbers,
    uncitedNumbers,
    citationHits: state.hits,
    ok: phantomNumbers.length === 0,
  });
};

const formatUtcStamp = (iso) => {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return `${d.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
};

const escapeCell = (s) => String(s || '').replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim();

/** Format one source entry with an HTML anchor for clickable inline citations. Pure. */
export const formatSourceIndexRow = (entry, num) => {
  const title = entry.title || entry.host || entry.url;
  const details = [
    `\`${entry.label}\``,
    entry.host ? `\`${entry.host}\`` : '',
    entry.authors?.length ? entry.authors.join(', ') : '',
    entry.venue || '',
    entry.year ? String(entry.year) : '',
    entry.doi ? `DOI: ${entry.doi}` : '',
    entry.secure ? 'HTTPS' : 'non-HTTPS',
  ].filter(Boolean).join(' · ');
  const stamp = formatUtcStamp(entry.retrievedAt);
  const tail = stamp ? ` — *Retrieved ${stamp}*` : '';
  const warn = entry.injections?.length ? ` — *Note: hidden prompt-injection pattern neutralized*` : '';
  return `<a id="source-${num}"></a>**[${num}] ${title}**  \n${details}  \n<${entry.url}>${tail}${warn}`;
};

/** Render the structured bottom Citation & Source Index (Cited vs Additional Consulted). Pure. */
export const renderSourceIndex = (sources, citedNumbers = []) => {
  if (!sources.length) {
    return '## Citation & Source Index\n\n(none read)';
  }
  const citedSet = new Set(citedNumbers);
  const citedRows = [];
  const consultedRows = [];
  sources.forEach((src, i) => {
    const num = i + 1;
    const row = formatSourceIndexRow(src, num);
    if (citedSet.size === 0 || citedSet.has(num)) citedRows.push(row);
    else consultedRows.push(row);
  });
  const parts = ['## Citation & Source Index'];
  if (citedSet.size > 0) {
    parts.push('### Cited Sources', citedRows.join('\n\n'));
    if (consultedRows.length > 0) {
      parts.push('### Additional Sources Consulted', consultedRows.join('\n\n'));
    }
  } else {
    parts.push('### Verified Sources Read', citedRows.join('\n\n'));
  }
  return parts.join('\n\n');
};

/**
 * Assemble the complete, publication-grade Markdown research report with metadata block,
 * deterministic Table of Contents, verified clickable inline citations, and bottom Source Index.
 * Pure.
 * @param {{ report: string, sources: Array<string|object>, searches?: number, scope?: string|null, generatedAt?: Date }} params
 */
export const assembleResearchReport = ({
  report,
  sources = [],
  searches = 0,
  scope = null,
  generatedAt = new Date(),
}) => {
  const normalizedSources = sources.map(normalizeSourceEntry).filter((s) => s.url);
  const cleaned = stripTrailingSourceSection(report);
  const lines = cleaned.split('\n');
  const titleIdx = lines.findIndex((l) => /^#\s+/.test(l.trim()));
  const titleLine = titleIdx >= 0 ? lines[titleIdx].trim() : '# Research Report';
  const title = titleLine.replace(/^#\s+/, '').trim() || 'Research Report';
  const bodyWithoutTitle = (titleIdx >= 0
    ? [...lines.slice(0, titleIdx), ...lines.slice(titleIdx + 1)]
    : lines).join('\n').trim();

  const audit = auditAndLinkCitations(bodyWithoutTitle, normalizedSources.length);
  const reasoning = auditReportReasoning(bodyWithoutTitle, { sourceCount: normalizedSources.length });
  const coverage = assessResearchCoverage(normalizedSources, searches);
  const sourceIndex = renderSourceIndex(normalizedSources, audit.citedNumbers);
  const headings = extractHeadings(`${audit.markdown}\n\n${sourceIndex}`);
  const toc = buildTableOfContents(headings);

  const primaryPct = coverage.counted > 0 ? Math.round(coverage.primaryRatio * 100) : 0;
  const httpsPct = coverage.total > 0 ? Math.round(coverage.httpsRatio * 100) : 100;
  const integrityText = audit.ok
    ? (audit.citedNumbers.length > 0
      ? `Verified — ${audit.citedNumbers.length} of ${normalizedSources.length} read source(s) cited (${audit.citationHits} inline citation(s)); 0 phantom citations`
      : (normalizedSources.length > 0 ? `0 phantom citations (${normalizedSources.length} verified source(s) read)` : 'No sources read'))
    : `WARNING — phantom citation(s) out of range: ${audit.phantomNumbers.map((n) => `[${n}]`).join(', ')} (only ${normalizedSources.length} source(s) verified)`;

  const metaRows = [
    ['Generated', formatUtcStamp(generatedAt.toISOString()) || generatedAt.toISOString()],
    ...(scope ? [['Objective Scope', escapeCell(scope).slice(0, 320)]] : []),
    ['Verified Sources', `${coverage.counted} valid (${coverage.primary} primary / ${primaryPct}%, ${coverage.sites} distinct domains)`],
    ['Search Coverage', `${searches} distinct search(es) · ${httpsPct}% HTTPS transport`],
    ['Citation Integrity', integrityText],
    ['Epistemic Balance', formatEpistemicSummary(reasoning)],
  ];
  const metaTable = [
    '| Field | Value |',
    '| --- | --- |',
    ...metaRows.map(([k, v]) => `| **${k}** | ${v} |`),
  ].join('\n');

  const markdown = [
    titleLine,
    metaTable,
    toc,
    audit.markdown,
    sourceIndex,
  ].filter(Boolean).join('\n\n') + '\n';

  return Object.freeze({
    title,
    markdown,
    tocHeadings: headings,
    audit,
    reasoning,
    coverage,
    sources: normalizedSources,
  });
};
