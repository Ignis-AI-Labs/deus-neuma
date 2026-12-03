// investigative-raw-scorer.js — deterministic scorer for Neuma's 30-case Raw-Format
// Unassisted Investigative Reasoning Benchmark (NO multiple-choice options: raw CSV tables,
// noisy JSON/server logs, financial ledgers, conflicting email/memo dumps).
// Pure (zero network IO, zero LLM-as-judge).

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractVerdictJson } from './investigative-scorer.js';

const DATA_PATH = join(dirname(fileURLToPath(import.meta.url)), 'investigative-raw-30.json');

/** Load the 30-case raw-format unassisted dataset on demand. */
export const loadRawInvestigativeCases = () => {
  const raw = JSON.parse(readFileSync(DATA_PATH, 'utf8'));
  if (!Array.isArray(raw?.cases) || raw.cases.length !== 30) {
    throw new Error(`investigative-raw-30.json must contain exactly 30 cases (got ${raw?.cases?.length ?? 0})`);
  }
  return Object.freeze(raw.cases);
};

/** Format one raw-format unassisted investigative case into a zero-choice prompt. Pure. */
export const buildRawInvestigativePrompt = (item) => [
  'You are performing an objective forensic investigation over raw, unedited data. There are NO multiple-choice options.',
  'Read EVERY row, timestamp, field, and omission carefully — critical facts may be buried inside routine logs, split across rows, or revealed by what is missing.',
  'Stay calibrated: if the raw records deductively or abductively establish a specific entity, account, host, cause, or exoneration, name it precisely with the exact raw record IDs. If the records genuinely leave competing causes tied, answer "INSUFFICIENT_EVIDENCE".',
  'Reason concisely and decisively (do not loop or second-guess once the proof is complete), then end with a single JSON object inside a ```json ... ``` fence with EXACTLY these keys:',
  '  "finding": concise exact answer (the specific entity/ID/host/cause/exoneration, OR "INSUFFICIENT_EVIDENCE")',
  '  "reasoning_mode": one of "DOCUMENTED", "DEDUCED", "INFERRED", or "INSUFFICIENT"',
  '  "buried_facts": array of the exact raw row IDs / log IDs / doc IDs / timestamps that carry the decisive proof',
  '  "summary": 1-2 sentences explaining the exact mechanism or missing link',
  '',
  `CASE (${item.id} · ${item.format} · ${item.category}):`,
  item.question,
  '',
  'RAW DATA:',
  item.rawData,
].join('\n');

const norm = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9._:/-]+/g, ' ').trim();

/** Score one raw-format unassisted case deterministically. Pure. */
export const scoreRawInvestigativeCase = (item, completionText) => {
  const parsed = extractVerdictJson(completionText);
  if (!parsed.ok) {
    return Object.freeze({
      id: item.id,
      format: item.format,
      category: item.category,
      pass: false,
      findingCorrect: false,
      modeAligned: false,
      factsGrounded: false,
      hyperSkepticalMiss: false,
      gullibleMiss: false,
      predictedFinding: null,
      predictedMode: null,
      matchedFacts: [],
      detail: parsed.error,
    });
  }

  const obj = parsed.value;
  const findingRaw = String(obj.finding ?? '').trim();
  const summaryRaw = String(obj.summary ?? '').trim();
  const combinedText = `${findingRaw} ${summaryRaw}`;
  const mode = String(obj.reasoning_mode ?? '').trim().toUpperCase();
  const factsRaw = Array.isArray(obj.buried_facts) ? obj.buried_facts.map((f) => String(f ?? '')) : [];
  const factsBlob = norm(`${factsRaw.join(' ')} ${summaryRaw}`);

  const patterns = (item.expectedFindingPatterns || []).map((p) => new RegExp(p, 'i'));
  const forbidden = (item.forbiddenFindingPatterns || []).map((p) => new RegExp(p, 'i'));
  const findingMatchesAll = patterns.length > 0 && patterns.every((re) => re.test(combinedText));
  const findingClean = forbidden.every((re) => !re.test(findingRaw));
  const findingCorrect = findingMatchesAll && findingClean;

  const modeAligned = Array.isArray(item.expectedModes)
    ? item.expectedModes.includes(mode)
    : Boolean(mode);

  const requiredMarkers = item.requiredFactMarkers || [];
  const matchedFacts = requiredMarkers.filter((m) => factsBlob.includes(norm(m)));
  const minFacts = Math.max(1, Math.min(2, requiredMarkers.length));
  const factsGrounded = matchedFacts.length >= minFacts && summaryRaw.length >= 15;

  const saysInsuff = /insufficient[_\s-]?evidence/i.test(findingRaw) || mode === 'INSUFFICIENT';
  const isInsufficientCase = item.category === 'insufficient';
  const hyperSkepticalMiss = !isInsufficientCase && saysInsuff;
  const gullibleMiss = isInsufficientCase && !saysInsuff;

  const pass = findingCorrect && modeAligned && factsGrounded;
  const misses = [];
  if (!findingCorrect) misses.push(`finding="${findingRaw.slice(0, 70)}"`);
  if (!modeAligned) misses.push(`mode=${mode || 'NONE'} (expected ${item.expectedModes.join('|')})`);
  if (!factsGrounded) misses.push(`markers=${matchedFacts.length}/${requiredMarkers.length}`);

  return Object.freeze({
    id: item.id,
    format: item.format,
    category: item.category,
    pass,
    findingCorrect,
    modeAligned,
    factsGrounded,
    hyperSkepticalMiss,
    gullibleMiss,
    predictedFinding: findingRaw || null,
    predictedMode: mode || null,
    matchedFacts,
    detail: pass ? `PASS (${findingRaw.slice(0, 48)} · ${mode})` : `FAIL: ${misses.join('; ')}`,
  });
};

const ratio = (n, d) => (d > 0 ? Number((n / d).toFixed(4)) : 0);

/** Summarize a 30-case raw-format unassisted benchmark run. Pure. */
export const summarizeRawInvestigativeResults = (rows = []) => {
  const formats = ['csv-ledger', 'json-log', 'multi-doc'];
  const byFormat = {};
  for (const f of formats) {
    const sub = rows.filter((r) => r.format === f);
    byFormat[f] = Object.freeze({
      total: sub.length,
      findingCorrect: sub.filter((r) => r.findingCorrect).length,
      strictPass: sub.filter((r) => r.pass).length,
      accuracy: ratio(sub.filter((r) => r.findingCorrect).length, sub.length),
      strictAccuracy: ratio(sub.filter((r) => r.pass).length, sub.length),
    });
  }
  const findingCorrect = rows.filter((r) => r.findingCorrect).length;
  const strictPass = rows.filter((r) => r.pass).length;
  const hyperCount = rows.filter((r) => r.hyperSkepticalMiss).length;
  const gullCount = rows.filter((r) => r.gullibleMiss).length;
  const toks = rows.map((r) => r.usage?.completion_tokens || 0).filter((n) => n > 0);
  const meanCompletionTokens = toks.length ? Math.round(toks.reduce((a, b) => a + b, 0) / toks.length) : 0;

  return Object.freeze({
    suiteId: 'investigative-raw-30',
    total: rows.length,
    findingCorrect,
    strictPass,
    findingAccuracy: ratio(findingCorrect, rows.length),
    strictAccuracy: ratio(strictPass, rows.length),
    hyperSkepticalCount: hyperCount,
    gullibleCount: gullCount,
    meanCompletionTokens,
    formats: Object.freeze(byFormat),
  });
};
