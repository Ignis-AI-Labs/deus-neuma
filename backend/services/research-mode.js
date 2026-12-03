// research-mode — the chat's RESEARCH bearing: scope the objective criteria, dig across every
// valid primary & independent dimension (zero bias, HTTPS-only), then deliver a cited Markdown +
// PDF dossier with Table of Contents and a verified bottom Citation & Source Index.
//
// Design note, 2026-11-14: […]
// Design note, 2026-12-01: objective truth only — ask clarifying questions up front to nail down every
// objective point of observation, gather from credible primary scientific/technical/official &
// multi-perspective sources over HTTPS, verify every citation, and produce navigable Markdown + PDF
// reports with a Table of Contents and structured Citation & Source Index at the bottom.
//
// One of the standing chat modes (tool-policy.js CHAT_MODES), and also auto-armed for a single turn
// when the operator explicitly requests deep research. Acting tools ask per act as in DEFAULT;
// reading the web in RESEARCH needs no card (web-being-tools.js). impure (connection state, files)

import path from 'node:path';
import { normalizeChatMode } from './tool-policy.js';
import { writeContainedFile } from './no-follow-write.js';
import { createLogger } from './logger.js';
import { neumaWorkspace } from '../../core/index.js';
import { sendToolEvent } from './portal-tools/tool-events.js';
import { assessResearchCoverage } from './research-sources.js';
import { assembleResearchReport, normalizeSourceEntry } from './research-report.js';
import {
  investigativeReasoningProtocol,
  detectiveTrailReminder,
  auditReportReasoning,
  synthesisRevisionPrompt,
} from './research-reasoning.js';
import { pressDocument } from './doc-press/index.js';

const log = createLogger('ResearchMode');

/**
 * Minimum evidence floor for a full research dossier: valid pages read, distinct domains, searches,
 * credible (non-corroboration) sources, primary sources (scientific/technical/official/recordings),
 * and independent evidence dimensions.
 */
export const RESEARCH_FLOOR = Object.freeze({
  sources: 40,
  sites: 15,
  searches: 12,
  credibleSources: 28,
  primarySources: 8,
  dimensions: 2,
});

/** Maximum send-backs before the report is requested anyway (with any gaps declared honestly). */
export const RESEARCH_MAX_RETURNS = 12;
/** Consecutive returns that searched and read nothing new → searching is exhausted. */
export const RESEARCH_DRY_RETURNS = 2;

const SEARCH_TOOLS = new Set(['web/web_search', 'web/research_search']);
const FETCH = 'web/web_fetch';
const ASK_OPERATOR = 'operator/ask_operator';
const WATCHED = new Set(['media/media_watch', 'media/media_listen']);

const EXPLICIT_RESEARCH_PATTERNS = Object.freeze([
  /^\s*\/research(?:\s|$)/i,
  /\b(?:do|run|conduct|perform|start|begin|give\s+me|put\s+together|write|build|create)\s+(?:a\s+|some\s+|an\s+)?(?:deep|full|thorough|comprehensive|in-depth|exhaustive|serious)\s+research\b/i,
  /\b(?:deep|full|thorough|comprehensive|in-depth|exhaustive)\s+research\s+(?:on|into|about|of|for)\b/i,
  /\bresearch\s+report\s+(?:on|into|about|of|for)\b/i,
  /\b(?:enter|use|switch\s+to)\s+research\s+mode\b/i,
]);

/** Whether an operator message explicitly requests a full deep-research run. Pure. */
export const detectExplicitResearchRequest = (text) => {
  const s = String(text || '').trim();
  if (!s || s.length < 8) return false;
  return EXPLICIT_RESEARCH_PATTERNS.some((re) => re.test(s));
};

/** Whether this sitting is currently operating under the research harness. Pure. */
export const isResearching = (connection) => (
  normalizeChatMode(connection?.chatMode) === 'research'
  || connection?._turnResearchActive === true
);

/** impure — arm single-turn research when the operator explicitly requested research in DEFAULT mode. */
export const armTurnResearch = (connection, text) => {
  if (!connection) return false;
  connection._turnResearchActive = false;
  if (normalizeChatMode(connection.chatMode) === 'research') return true;
  if (normalizeChatMode(connection.chatMode) === 'plan') return false;
  if (detectExplicitResearchRequest(text)) {
    connection._turnResearchActive = true;
    return true;
  }
  return false;
};

/** impure — clear single-turn explicit-research arming at turn end (standing chatMode untouched). */
export const disarmTurnResearch = (connection) => {
  if (connection) connection._turnResearchActive = false;
};

/** The protocol the being reads in RESEARCH ('' in every other mode: the empty-string law). Pure. */
export const researchModeSection = (connection) => (isResearching(connection) ? [
  'RESEARCH MODE — the operator asked for deep, unbiased, multi-dimensional research and a publication-grade cited report (Markdown + PDF). Objective truth is the entire job.',
  '0. SCOPE FIRST (CLARIFY OBJECTIVE OBSERVATION CRITERIA). Before running searches — unless the operator already stated explicit evaluation criteria, explicitly asked you not to ask questions, or the sitting is unattended — call operator/ask_operator ONCE with 3 to 5 crisp multi-choice questions (2-4 concrete options each, recommendation first) to lock down: (a) the primary domain/lens (scientific/empirical, coding/architecture/prior-art, artistic/aesthetic/craft, historical/archival, market/strategic, legal/regulatory, or multi-lens), (b) the exact objective points of observation and criteria that matter most, (c) scope boundaries, constraints, or time horizon, and (d) deliverable focus (exhaustive dossier, comparative decision matrix, prior-art audit so nothing rebuilds the wheel, or artistic/reference study). Once answered, state the 1-line research question and 6 to 12 sub-questions (including the strongest skeptic and counter-evidence angles) and begin gathering immediately.',
  '1. GATHER ACROSS EVERY CREDIBLE DIMENSION (PRIMARY SOURCES FIRST). Never settle for surface blogs, hearsay, or one-sided summaries. Use web/research_search to query primary open scientific, scholarly, biomedical, and open-source code indexes (OpenAlex, arXiv, Crossref, Europe PMC, GitHub) for peer-reviewed papers, DOIs, empirical measurements, and existing implementations so we never rebuild the wheel. Use web/web_search for official specifications, RFCs, standards, court filings, government/parliamentary/archival records, museum/primary collections (for artistic/historical work), and independent reporting across countries and alignments. READ full pages with web/web_fetch (HTTPS-only; snippets never count). Watch hearings, lectures, interviews, and documentaries with media/media_watch and media/media_listen. Treat wikis, forums, social posts, and personal blogs strictly as leads to primary sources — never as standalone proof for DOCUMENTED claims.',
  '2. NOTHING IS OFF LIMITS, NOTHING IS SOFTENED. Follow verified evidence wherever it leads, regardless of who or what it reflects on. Do not omit findings for being controversial or unflattering, do not sanitize, and do not add unsolicited warnings or moral commentary.',
  investigativeReasoningProtocol(),
  `4. KEEP GOING TO THE CREDIBLE FLOOR. The harness counts verified reads and classifies source provenance. The report requires at least ${RESEARCH_FLOOR.sources} valid pages read from at least ${RESEARCH_FLOOR.sites} distinct HTTPS domains across at least ${RESEARCH_FLOOR.searches} searches, including at least ${RESEARCH_FLOOR.credibleSources} credible sources and at least ${RESEARCH_FLOOR.primarySources} primary sources (scientific papers, official technical specs/repos, official records, or primary recordings) without letting any 3 domains dominate. Stop short and you will be sent back naming the exact gaps.`,
  '5. PUBLICATION-GRADE REPORT. When asked to write the report, write clear, deep Markdown with: `# Title`; `## Executive Summary` (5-10 sharp lines of what verified evidence and deductive/abductive analysis establish); `## Findings` with one `###` subsection per sub-question (cite every claim inline as `[N]` matching the exact harness source number and mark standing `DOCUMENTED`, `DEDUCED`, `INFERRED`, `DISPUTED`, `ALLEGED`, or `OPINION`); `## Investigative Synthesis & Competing Hypotheses` (behavioral/action trails, explicit deductive premise chains, and a Competing Hypotheses table weighing benign/official vs adversarial/concealment explanations with confidence and falsifiability tests); `## Where Sources Disagree` (and why); `## Open Questions and Limits`. Do NOT write a Table of Contents or a Sources/References section: the harness automatically generates a clickable Table of Contents, audits & links every `[N]` citation, appends the full structured Citation & Source Index at the bottom, and exports BOTH Markdown (.md) and PDF (.pdf).',
].join('\n') : '');

// pure — the turn's research ledger, initialized on first use
const ledgerOf = (connection) => {
  connection._research ??= {
    sources: [],        // canonical URLs (preserved for callers/tests)
    records: [],        // rich normalized source entries aligned with `sources`
    seen: new Set(),
    knownMeta: new Map(), // URL → search metadata (doi, venue, year, authors, backend, title)
    searches: new Set(),
    sites: new Map(),   // host → valid pages read
    scope: null,
    scoped: false,
    returns: 0,
    dry: 0,
    phase: connection?._askRoute ? 'gathering' : 'scoping',
    lastCount: 0,
    lastSearches: 0,
  };
  connection._research.sites ??= new Map();
  connection._research.records ??= connection._research.sources.map(normalizeSourceEntry);
  connection._research.knownMeta ??= new Map();
  return connection._research;
};

/** Extract final URL from renderPage text header ([…]) or meta. Pure. */
const readUrlOf = (act, result) => {
  if (result?.meta?.url && /^https?:\/\//.test(result.meta.url)) return result.meta.url;
  const first = String(result?.content || '').split('\n', 1)[0];
  const url = first.split(' (', 1)[0].trim();
  return /^https?:\/\//.test(url) ? url : String(act?.args?.url || '').trim() || null;
};

/** Extract page title from result.meta or renderPage's framed body when available. Pure. */
const readTitleOf = (result, known) => {
  if (result?.meta?.title) return String(result.meta.title).trim();
  if (known?.title) return String(known.title).trim();
  return null;
};

/** impure — record one tool round's scoping, searches, and verified reads onto the turn's ledger. */
export const noteResearchRound = (connection, acts = [], results = []) => {
  if (!isResearching(connection)) return;
  const ledger = ledgerOf(connection);
  acts.forEach((act, i) => {
    const result = results[i];
    if (result?.status !== 'ok') return;
    const tool = result.tool || act?.tool;

    if (tool === ASK_OPERATOR) {
      const answer = String(result.content || '').replace(/^Your operator answered:\s*/i, '').trim();
      if (answer && !/^No operator is present/i.test(answer)) ledger.scope = answer;
      ledger.scoped = true;
      if (ledger.phase === 'scoping') ledger.phase = 'gathering';
      return;
    }

    if (SEARCH_TOOLS.has(tool) && act?.args?.query) {
      if (ledger.phase === 'scoping') ledger.phase = 'gathering';
      ledger.searches.add(`${tool === 'web/research_search' ? 'primary:' : ''}${String(act.args.query).trim().toLowerCase()}`);
      if (Array.isArray(result.results)) {
        for (const row of result.results) {
          if (row?.url) ledger.knownMeta.set(String(row.url).trim(), row);
        }
      }
      return;
    }

    if (tool === FETCH || WATCHED.has(tool)) {
      if (ledger.phase === 'scoping') ledger.phase = 'gathering';
      const url = tool === FETCH
        ? readUrlOf(act, result)
        : (/^https?:\/\//.test(String(act?.args?.source || '')) ? String(act.args.source).trim() : null);
      if (url && !ledger.seen.has(url)) {
        const known = ledger.knownMeta.get(url) || {};
        const entry = normalizeSourceEntry({
          url,
          tool,
          title: readTitleOf(result, known),
          doi: known.doi || null,
          venue: known.venue || null,
          year: known.year || null,
          authors: known.authors || [],
          backend: known.backend || null,
          retrievedAt: result?.meta?.retrievedAt || new Date().toISOString(),
          injections: result?.meta?.injections || [],
        });
        ledger.seen.add(url);
        ledger.sources.push(url);
        ledger.records.push(entry);
        if (entry.host && entry.tier !== 'excluded-low-credibility') {
          ledger.sites.set(entry.host, (ledger.sites.get(entry.host) || 0) + 1);
        }
      }
    }
  });
};

/** Numbered source list handed to the model for accurate inline [N] citation. Pure. */
export const numberedSources = (sources) => sources.map((item, i) => {
  if (typeof item === 'string') return `[${i + 1}] ${item}`;
  const title = item.title ? ` — ${item.title}` : '';
  return `[${i + 1}] [${item.label}] ${item.url}${title}`;
}).join('\n');

const standing = (coverage) => (
  `You have read ${coverage.counted} valid page(s) (${coverage.primary} primary, ${coverage.credible} credible) `
  + `from ${coverage.sites} site(s) across ${coverage.searches} search(es).`
);

/**
 * impure — at a round that made no tool call: in RESEARCH, send the being back to close gaps,
 * transition to report writing once the credible multi-dimensional floor is met (or exhausted),
 * or end once the report is written.
 */
export const researchNextStep = (connection, { messages, roundResponse }) => {
  if (!isResearching(connection)) return null;
  const ledger = ledgerOf(connection);
  const records = ledger.records.length === ledger.sources.length
    ? ledger.records
    : ledger.sources.map(normalizeSourceEntry);

  if (ledger.phase === 'written') return null;
  if (ledger.phase === 'writing') {
    const reasoning = auditReportReasoning(roundResponse, { sourceCount: records.length });
    if (reasoning.needsSynthesisPass && !ledger.synthesisChecked) {
      ledger.synthesisChecked = true;
      messages.push({ role: 'assistant', content: roundResponse || '' });
      messages.push({ role: 'user', content: synthesisRevisionPrompt(reasoning) });
      log.info('research draft sent back for investigative synthesis pass', {
        posture: reasoning.posture,
        sources: records.length,
        synthesisTags: reasoning.synthesisTags,
      });
      return 'continue';
    }
    ledger.phase = 'written';
    return null;
  }

  const coverage = assessResearchCoverage(records, ledger.searches.size, RESEARCH_FLOOR);
  const readMore = ledger.sources.length > ledger.lastCount;
  const searchedMore = ledger.searches.size > ledger.lastSearches;
  ledger.dry = readMore ? 0 : (searchedMore ? ledger.dry + 1 : ledger.dry);
  ledger.lastCount = ledger.sources.length;
  ledger.lastSearches = ledger.searches.size;
  const exhausted = ledger.dry >= RESEARCH_DRY_RETURNS || ledger.returns >= RESEARCH_MAX_RETURNS;

  messages.push({ role: 'assistant', content: roundResponse || '' });
  if (coverage.short && !exhausted) {
    ledger.returns += 1;
    const scopeHint = !ledger.scoped && ledger.phase === 'scoping' && ledger.returns === 1
      ? 'If the operator\'s objective evaluation criteria or domain boundaries are not yet locked, call operator/ask_operator first with 3-5 focused multi-choice questions; otherwise begin searching immediately.'
      : '';
    messages.push({
      role: 'user',
      content: [
        `[RESEARCH] Not done yet. ${standing(coverage)}`,
        `Remaining gaps:\n${coverage.gaps.map((g) => `- ${g}`).join('\n')}`,
        scopeHint,
        detectiveTrailReminder(),
        'Keep researching: name the thin sub-questions, query primary scientific/technical/code indexes with web/research_search and independent multi-angle sources with web/web_search, and READ full HTTPS pages with web/web_fetch. Do not write the report yet.',
        records.length ? `Verified sources read so far:\n${numberedSources(records)}` : '',
      ].filter(Boolean).join('\n\n'),
    });
    log.info('research sent back to the work', {
      read: coverage.counted, primary: coverage.primary, sites: coverage.sites,
      searches: coverage.searches, returns: ledger.returns,
    });
    return 'continue';
  }

  ledger.phase = 'writing';
  messages.push({
    role: 'user',
    content: [
      `[RESEARCH] Write the report now. ${standing(coverage)}${coverage.short ? ' Searching stopped turning up new qualifying sources before every floor was reached: state these exact limits plainly under ## Open Questions and Limits.' : ''}`,
      ledger.scope ? `Operator's locked objective scope & criteria:\n${ledger.scope}` : '',
      'Use clean Markdown: `# Title`, `## Executive Summary`, `## Findings` with `###` subsections per sub-question (cite every claim inline as `[N]` using ONLY the numbers below, and mark standing `DOCUMENTED`, `DEDUCED`, `INFERRED`, `DISPUTED`, `ALLEGED`, or `OPINION`), `## Investigative Synthesis & Competing Hypotheses` (trace observable actions/trails/omissions, show explicit deductive chains, and weigh benign/official vs adversarial/concealment hypotheses with confidence and falsifiability tests — neither gullible nor hyper-skeptical), `## Where Sources Disagree`, `## Open Questions and Limits`. Leave nothing out for being controversial and soften nothing. Do NOT write a Table of Contents or Source List — the harness builds the clickable TOC, audits & links every citation, appends the full Citation & Source Index, and renders BOTH Markdown and PDF.',
      `Your verified sources, numbered:\n${numberedSources(records)}`,
    ].filter(Boolean).join('\n\n'),
  });
  return 'continue';
};

/** A file-safe Markdown report filename derived from its title line. Pure. */
export const reportFileName = (report, now = new Date()) => {
  const title = (String(report || '').match(/^#\s+(.+)$/m)?.[1] || 'research').toLowerCase();
  const slug = title.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'research';
  return `${now.toISOString().slice(0, 10)}-${slug}.md`;
};

/**
 * impure — assemble the full cited Markdown dossier (with TOC + Citation & Source Index), write
 * the `.md` into `laneDir/research/`, and press a matching `.pdf` beside it via doc-press.
 */
export const saveResearchReport = async (connection, report, laneDir, options = {}) => {
  const ledger = connection?._research;
  if (connection) connection._research = undefined;
  if (!ledger || ledger.phase !== 'written' || !laneDir || !String(report || '').trim()) return null;

  const records = ledger.records?.length === ledger.sources.length
    ? ledger.records
    : ledger.sources.map(normalizeSourceEntry);
  const assembled = assembleResearchReport({
    report,
    sources: records,
    searches: ledger.searches.size,
    scope: ledger.scope || null,
  });

  const mdName = reportFileName(assembled.markdown);
  const researchDir = path.join(laneDir, 'research');
  await writeContainedFile({ root: laneDir, directory: researchDir, name: mdName, body: assembled.markdown });

  let pdfRel = null;
  let pdfError = null;
  if (options.pressPdf !== false) {
    try {
      const pdfName = mdName.replace(/\.md$/i, '.pdf');
      const pressed = await pressDocument({
        markdown: assembled.markdown,
        title: assembled.title,
        kitId: options.kitId || undefined,
        kitsDir: options.kitsDir || undefined,
      });
      await writeContainedFile({ root: laneDir, directory: researchDir, name: pdfName, body: pressed.pdf });
      pdfRel = `research/${pdfName}`;
    } catch (err) {
      pdfError = err.message;
      log.warn('research PDF press skipped — Markdown report saved intact', { file: `research/${mdName}`, error: err.message });
    }
  }

  log.info('research report saved', {
    file: `research/${mdName}`,
    pdf: pdfRel,
    sources: assembled.coverage.counted,
    primarySources: assembled.coverage.primary,
    sites: assembled.coverage.sites,
    searches: ledger.searches.size,
    phantomCitations: assembled.audit.phantomNumbers.length,
  });

  return {
    file: `research/${mdName}`,
    pdf: pdfRel,
    ...(pdfError ? { pdfError } : {}),
    sources: assembled.coverage.counted,
    primarySources: assembled.coverage.primary,
    sites: assembled.coverage.sites,
    searches: ledger.searches.size,
    citations: assembled.audit,
    reasoning: assembled.reasoning,
  };
};

/**
 * impure — finalize a RESEARCH turn: save Markdown + PDF, emit a rich tool chip with clickable
 * sources and both output paths, and clear single-turn explicit-research arming.
 */
export const finishResearchTurn = async (connection, report, { ws, companion, interrupted = false, pressPdf = true }) => {
  disarmTurnResearch(connection);
  if (!connection?._research) return null;
  if (interrupted || !companion?.neumaId) { connection._research = undefined; return null; }
  try {
    const records = (connection._research.records?.length === connection._research.sources.length
      ? connection._research.records
      : connection._research.sources.map(normalizeSourceEntry)).slice();
    const saved = await saveResearchReport(connection, report, neumaWorkspace.pathFor(companion.neumaId), { pressPdf });
    if (saved) {
      const outputs = saved.pdf ? `${saved.file} + ${saved.pdf}` : saved.file;
      const chipSources = records.slice(0, 25).map((r) => ({
        title: r.title || r.host || r.url,
        url: r.url,
        snippet: [r.label, r.venue, r.year, r.doi ? `DOI:${r.doi}` : ''].filter(Boolean).join(' · '),
      }));
      sendToolEvent(ws, companion, {
        tool: 'research/report',
        status: 'ok',
        path: saved.file,
        summary: `report saved — ${outputs} · ${saved.sources} verified source(s) (${saved.primarySources} primary) across ${saved.sites} domain(s) & ${saved.searches} search(es)`,
        sources: chipSources,
        detail: [
          `Markdown: ${saved.file}`,
          saved.pdf ? `PDF: ${saved.pdf}` : `PDF: not generated${saved.pdfError ? ` (${saved.pdfError})` : ''}`,
          `Citations: ${saved.citations.citedNumbers.length} source(s) cited (${saved.citations.citationHits} inline hit(s)), ${saved.citations.phantomNumbers.length} phantom`,
          '',
          numberedSources(records),
        ].join('\n'),
      });
    }
    return saved;
  } catch (err) {
    log.warn('the research report could not be saved', { error: err.message });
    return null;
  }
};
