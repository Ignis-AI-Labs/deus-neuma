// investigative-runner.js — runs Neuma's frozen 200-case Dual Deductive-100 & Abductive-100
// Investigative Reasoning Benchmarks against any OpenAI-compatible local or loopback endpoint.
// Temperature 0, seed 7, concurrency 1, strict transport-failure breaker. impure (HTTP + fs).

import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  INVESTIGATIVE_SUITE_VERSION,
  selectInvestigativeCases,
  buildInvestigativePrompt,
  extractVerdictJson,
  scoreInvestigativeCase,
  summarizeInvestigativeResults,
  formatInvestigativeScorecard,
} from './investigative-scorer.js';

const DEFAULT_TIMEOUT_MS = 180_000;
const DEFAULT_MAX_TOKENS = 2048;
const TRANSPORT_ABORT_AFTER = 3;

const completeCase = async ({ endpoint, model, prompt, maxTokens, timeoutMs, apiKey = '' }) => {
  const base = String(endpoint || '').replace(/\/$/, '');
  const headers = { 'content-type': 'application/json' };
  if (apiKey) headers.authorization = `Bearer ${apiKey}`;
  const res = await fetch(`${base}/v1/chat/completions`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model,
      messages: [{ role: 'user', content: prompt }],
      temperature: 0,
      seed: 7,
      max_tokens: maxTokens,
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`endpoint answered HTTP ${res.status}`);
  const data = await res.json();
  const msg = data?.choices?.[0]?.message;
  const visible = typeof msg?.content === 'string' ? msg.content : '';
  const reasoning = typeof msg?.reasoning_content === 'string' ? msg.reasoning_content : '';

  // Prefer visible content; fall back to reasoning_content when visible is empty or lacks valid JSON.
  let content = null;
  if (visible.trim() && extractVerdictJson(visible).ok) content = visible;
  else if (reasoning.trim() && extractVerdictJson(reasoning).ok) content = reasoning;
  else if (visible.trim()) content = visible;
  else if (reasoning.trim()) content = reasoning;

  if (typeof content !== 'string') throw new Error('response carried no completion text');
  return { content, reasoning: reasoning || null, usage: data?.usage || null };
};

/**
 * Run Neuma's investigative reasoning benchmark(s) against an OpenAI-compatible serving endpoint.
 * impure (network IO; optional disk receipt write when `outDir` is supplied).
 * @param {{ endpoint: string, model: string, apiKey?: string, suite?: 'all'|'deductive'|'abductive', pillar?: string|null, limit?: number|null, maxTokens?: number, timeoutMs?: number, outDir?: string|null, onProgress?: Function }} opts
 */
export const runInvestigativeBenchmark = async ({
  endpoint,
  model,
  apiKey = '',
  suite = 'all',
  pillar = null,
  limit = null,
  maxTokens = DEFAULT_MAX_TOKENS,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  outDir = null,
  onProgress = null,
}) => {
  if (!endpoint) throw new Error('runInvestigativeBenchmark requires endpoint');
  if (!model) throw new Error('runInvestigativeBenchmark requires model');

  const selected = selectInvestigativeCases({ suite, pillar, limit });
  if (selected.length === 0) {
    throw new Error(`no investigative cases matched suite="${suite}" pillar="${pillar}"`);
  }

  const runId = `inv-${suite}-${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID().slice(0, 8)}`;
  const startedAt = new Date().toISOString();
  const items = [];
  let transportStreak = 0;

  for (let i = 0; i < selected.length; i += 1) {
    const item = selected[i];
    const prompt = buildInvestigativePrompt(item);
    const t0 = Date.now();
    let completion = null;
    let reasoning = null;
    let usage = null;
    let transportError = null;
    try {
      const out = await completeCase({ endpoint, model, prompt, maxTokens, timeoutMs, apiKey });
      completion = out.content;
      reasoning = out.reasoning;
      usage = out.usage;
      transportStreak = 0;
    } catch (err) {
      transportError = err.message;
      transportStreak += 1;
    }
    const durationMs = Date.now() - t0;
    const scored = transportError
      ? {
          id: item.id,
          suite: item.suite,
          pillar: item.pillar,
          domain: item.domain,
          pass: false,
          verdictCorrect: false,
          modeAligned: false,
          confidenceCalibrated: false,
          evidenceGrounded: false,
          hyperSkepticalMiss: false,
          gullibleMiss: false,
          predictedVerdict: null,
          expectedVerdict: item.expectedVerdict,
          predictedMode: null,
          predictedConfidence: null,
          matchedEvidence: [],
          detail: `transport error: ${transportError}`,
        }
      : scoreInvestigativeCase(item, completion);

    const row = { ...scored, durationMs, transportError: transportError !== null, usage, completion, reasoning };
    items.push(row);
    onProgress?.({ index: i + 1, total: selected.length, row });

    if (transportStreak >= TRANSPORT_ABORT_AFTER) {
      throw new Error(`endpoint stopped answering (${TRANSPORT_ABORT_AFTER} consecutive transport errors; last: ${transportError})`);
    }
  }

  const summary = summarizeInvestigativeResults(items, { suite });
  const receipt = {
    kind: 'bench-investigative-reasoning',
    suiteId: summary.suiteId,
    suiteVersion: INVESTIGATIVE_SUITE_VERSION,
    runId,
    startedAt,
    finishedAt: new Date().toISOString(),
    subject: { endpoint, model },
    sampling: { temperature: 0, seed: 7, maxTokens },
    summary,
    items,
  };
  const scorecard = formatInvestigativeScorecard(receipt);

  if (outDir) {
    await fs.mkdir(outDir, { recursive: true });
    await fs.writeFile(path.join(outDir, `${runId}.json`), `${JSON.stringify(receipt, null, 2)}\n`, 'utf8');
    await fs.writeFile(path.join(outDir, `${runId}.md`), scorecard, 'utf8');
  }

  return { receipt, scorecard };
};
