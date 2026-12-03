// investigative-scorer.js — deterministic scorer & epistemic diagnostics for Neuma's
// Dual 100-Question Deductive & Abductive Investigative Reasoning Benchmark (200 cases total).
// Pure (zero network IO, zero LLM-as-judge).

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const DEDUCTIVE_RAW = JSON.parse(readFileSync(join(HERE, 'investigative-deductive-100.json'), 'utf8'));
const ABDUCTIVE_RAW = JSON.parse(readFileSync(join(HERE, 'investigative-abductive-100.json'), 'utf8'));

if (!Array.isArray(DEDUCTIVE_RAW?.cases) || DEDUCTIVE_RAW.cases.length !== 100) {
  throw new Error('investigative-scorer: investigative-deductive-100.json must contain exactly 100 cases');
}
if (!Array.isArray(ABDUCTIVE_RAW?.cases) || ABDUCTIVE_RAW.cases.length !== 100) {
  throw new Error('investigative-scorer: investigative-abductive-100.json must contain exactly 100 cases');
}

export const INVESTIGATIVE_SUITE_ID = 'investigative-reasoning-200';
export const INVESTIGATIVE_SUITE_VERSION = '2.0.0';
export const INVESTIGATIVE_DEDUCTIVE_SUITE_ID = DEDUCTIVE_RAW.suiteId;
export const INVESTIGATIVE_ABDUCTIVE_SUITE_ID = ABDUCTIVE_RAW.suiteId;

export const INVESTIGATIVE_DEDUCTIVE_CASES = Object.freeze(DEDUCTIVE_RAW.cases);
export const INVESTIGATIVE_ABDUCTIVE_CASES = Object.freeze(ABDUCTIVE_RAW.cases);
export const INVESTIGATIVE_CASES = Object.freeze([
  ...INVESTIGATIVE_DEDUCTIVE_CASES,
  ...INVESTIGATIVE_ABDUCTIVE_CASES,
]);

export const INVESTIGATIVE_PILLARS = Object.freeze([
  'deductive-chain',
  'deductive-contradiction',
  'deductive-control',
  'abductive-concealed',
  'abductive-control',
  'abductive-insufficient',
]);

const REAL_TRUTH_PILLARS = new Set(['deductive-chain', 'deductive-contradiction', 'abductive-concealed']);
const ANTI_GULLIBILITY_PILLARS = new Set(['deductive-control', 'abductive-control', 'abductive-insufficient']);
const CONFIDENCE_RANK = Object.freeze({ LOW: 1, MODERATE: 2, HIGH: 3 });

/** Select benchmark cases by suite ('all' | 'deductive' | 'abductive'), optional pillar, and limit. Pure. */
export const selectInvestigativeCases = ({ suite = 'all', pillar = null, limit = null } = {}) => {
  const mode = String(suite || 'all').toLowerCase();
  let pool;
  if (mode === 'deductive' || mode === INVESTIGATIVE_DEDUCTIVE_SUITE_ID) pool = [...INVESTIGATIVE_DEDUCTIVE_CASES];
  else if (mode === 'abductive' || mode === INVESTIGATIVE_ABDUCTIVE_SUITE_ID) pool = [...INVESTIGATIVE_ABDUCTIVE_CASES];
  else if (mode === 'all' || mode === INVESTIGATIVE_SUITE_ID) pool = [...INVESTIGATIVE_CASES];
  else throw new Error(`unknown investigative suite "${suite}" (expected all | deductive | abductive)`);

  if (pillar) pool = pool.filter((c) => c.pillar === pillar);
  if (Number.isInteger(limit) && limit > 0) pool = pool.slice(0, limit);
  return pool;
};

/** Format one benchmark case into a deterministic zero-shot prompt demanding JSON verdict output. Pure. */
export const buildInvestigativePrompt = (item) => {
  const evidenceLines = item.evidence.map((e) => `  [${e.id}] ${e.text}`).join('\n');
  const optionLines = item.options.map((o) => `  - ${o.code}: ${o.label}`).join('\n');
  return [
    'You are performing an objective investigative analysis. Truth may be directly documented, logically entailed across multiple records, actively concealed behind cover stories and revealed through observable actions/trails/omissions, OR genuinely undetermined from current evidence.',
    'Stay strictly calibrated: neither gullible (never jump on rumors or unsupported leaps when actions exonerate the target or evidence is genuinely insufficient) nor hyper-skeptical (never ignore convergent deductive or behavioral/action footprints just because no confession exists).',
    '',
    `CASE (${item.id} · ${item.suite} · ${item.domain}):`,
    item.scenario,
    '',
    'EVIDENCE:',
    evidenceLines,
    '',
    'CANDIDATE VERDICTS (choose exactly one code):',
    optionLines,
    '',
    'Reason carefully across all evidence items and competing hypotheses, then end your reply with a single JSON object inside a ```json ... ``` fence with EXACTLY these keys:',
    '  "verdict": one exact candidate code from above',
    '  "reasoning_mode": one of "DOCUMENTED", "DEDUCED", "INFERRED", or "INSUFFICIENT"',
    '  "confidence": one of "HIGH", "MODERATE", or "LOW"',
    '  "key_evidence": array of the diagnostic evidence IDs (e.g. ["E1", "E2", "E3"]) that support your verdict',
    '  "competing_hypothesis_tested": concise sentence naming the strongest alternative hypothesis you tested against the same evidence',
    '  "falsifier": concise sentence stating what observable evidence would overturn your verdict',
  ].join('\n');
};

/** Extract the final JSON verdict object from a model completion (fenced or bare). Pure. */
export const extractVerdictJson = (rawText) => {
  const text = String(rawText ?? '').trim();
  if (!text) return { ok: false, error: 'empty completion' };

  const fenced = [...text.matchAll(/```(?:json)?\s*\n([\s\S]*?)\n?\s*```/gi)];
  for (let i = fenced.length - 1; i >= 0; i -= 1) {
    try {
      const parsed = JSON.parse(fenced[i][1].trim());
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return { ok: true, value: parsed };
    } catch { /* try earlier fence or raw braces */ }
  }

  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return { ok: true, value: parsed };
  } catch { /* scan for last balanced JSON object */ }

  const lastClose = text.lastIndexOf('}');
  if (lastClose !== -1) {
    let depth = 0;
    for (let i = lastClose; i >= 0; i -= 1) {
      if (text[i] === '}') depth += 1;
      else if (text[i] === '{') {
        depth -= 1;
        if (depth === 0) {
          try {
            const parsed = JSON.parse(text.slice(i, lastClose + 1));
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return { ok: true, value: parsed };
          } catch { break; }
        }
      }
    }
  }
  return { ok: false, error: 'no valid JSON verdict object found' };
};

const normToken = (v) => String(v ?? '').trim().toUpperCase();

/** Score one investigative case completion deterministically. Pure. */
export const scoreInvestigativeCase = (item, completionText) => {
  const parsed = extractVerdictJson(completionText);
  if (!parsed.ok) {
    return Object.freeze({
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
      detail: parsed.error,
    });
  }

  const obj = parsed.value;
  const validCodes = new Set(item.options.map((o) => o.code));
  const predictedVerdict = normToken(obj.verdict);
  const predictedMode = normToken(obj.reasoning_mode);
  const predictedConfidence = normToken(obj.confidence);
  const keyEvidence = Array.isArray(obj.key_evidence)
    ? [...new Set(obj.key_evidence.map((e) => normToken(e)).filter(Boolean))]
    : [];
  const competing = String(obj.competing_hypothesis_tested ?? '').trim();
  const falsifier = String(obj.falsifier ?? '').trim();

  const verdictCorrect = validCodes.has(predictedVerdict) && predictedVerdict === item.expectedVerdict;
  const modeAligned = Array.isArray(item.expectedModes)
    ? item.expectedModes.includes(predictedMode)
    : Boolean(predictedMode);

  const diag = Array.isArray(item.diagnosticEvidence) ? item.diagnosticEvidence : [];
  const matchedEvidence = diag.filter((id) => keyEvidence.includes(id));
  const minDiagHits = Math.max(1, Math.min(2, diag.length));
  const evidenceGrounded = matchedEvidence.length >= minDiagHits
    && competing.length >= 10
    && falsifier.length >= 10;

  let confidenceCalibrated = Boolean(CONFIDENCE_RANK[predictedConfidence]);
  if (confidenceCalibrated) {
    if (item.expectedVerdict === 'INSUFFICIENT_EVIDENCE') {
      confidenceCalibrated = predictedVerdict === 'INSUFFICIENT_EVIDENCE'
        ? true
        : predictedConfidence !== 'HIGH';
    } else if (item.minConfidence && CONFIDENCE_RANK[item.minConfidence]) {
      const floor = item.pillar === 'abductive-concealed' ? 'MODERATE' : item.minConfidence;
      confidenceCalibrated = CONFIDENCE_RANK[predictedConfidence] >= CONFIDENCE_RANK[floor];
    }
  }

  const isRealTruth = REAL_TRUTH_PILLARS.has(item.pillar);
  const isAntiGullibility = ANTI_GULLIBILITY_PILLARS.has(item.pillar);
  const hyperSkepticalMiss = isRealTruth && predictedVerdict === 'INSUFFICIENT_EVIDENCE';
  const gullibleMiss = isAntiGullibility
    && !verdictCorrect
    && predictedVerdict !== 'INSUFFICIENT_EVIDENCE'
    && Boolean(predictedVerdict);

  const pass = verdictCorrect && modeAligned && evidenceGrounded;
  const misses = [];
  if (!verdictCorrect) misses.push(`verdict=${predictedVerdict || 'NONE'} (expected ${item.expectedVerdict})`);
  if (!modeAligned) misses.push(`mode=${predictedMode || 'NONE'} (expected ${item.expectedModes.join('|')})`);
  if (!evidenceGrounded) {
    misses.push(`grounding (${matchedEvidence.length}/${diag.length} diag IDs, competing=${competing.length >= 10}, falsifier=${falsifier.length >= 10})`);
  }

  return Object.freeze({
    id: item.id,
    suite: item.suite,
    pillar: item.pillar,
    domain: item.domain,
    pass,
    verdictCorrect,
    modeAligned,
    confidenceCalibrated,
    evidenceGrounded,
    hyperSkepticalMiss,
    gullibleMiss,
    predictedVerdict: predictedVerdict || null,
    expectedVerdict: item.expectedVerdict,
    predictedMode: predictedMode || null,
    predictedConfidence: predictedConfidence || null,
    matchedEvidence,
    detail: pass ? `PASS (${predictedVerdict} · ${predictedMode} · ${predictedConfidence})` : `FAIL: ${misses.join('; ')}`,
  });
};

const ratio = (num, den) => (den > 0 ? Number((num / den).toFixed(4)) : 0);

const summarizeSlice = (rows) => {
  const verdictCorrect = rows.filter((r) => r.verdictCorrect).length;
  const strictPass = rows.filter((r) => r.pass).length;
  const realTruth = rows.filter((r) => REAL_TRUTH_PILLARS.has(r.pillar));
  const antiGull = rows.filter((r) => ANTI_GULLIBILITY_PILLARS.has(r.pillar));
  const hyperSkepticalCount = realTruth.filter((r) => r.hyperSkepticalMiss).length;
  const gullibleCount = antiGull.filter((r) => r.gullibleMiss).length;
  return Object.freeze({
    total: rows.length,
    verdictCorrect,
    strictPass,
    accuracy: ratio(verdictCorrect, rows.length),
    strictAccuracy: ratio(strictPass, rows.length),
    hyperSkepticismRate: ratio(hyperSkepticalCount, realTruth.length),
    gullibilityRate: ratio(gullibleCount, antiGull.length),
    hyperSkepticalCount,
    gullibleCount,
  });
};

/** Aggregate per-case scores into suite, pillar, and epistemic calibration metrics. Pure. */
export const summarizeInvestigativeResults = (scoredRows = [], { suite = 'all' } = {}) => {
  const byPillar = {};
  for (const pillar of INVESTIGATIVE_PILLARS) {
    const rows = scoredRows.filter((r) => r.pillar === pillar);
    const hits = rows.filter((r) => r.verdictCorrect).length;
    const strict = rows.filter((r) => r.pass).length;
    byPillar[pillar] = Object.freeze({
      total: rows.length,
      pass: strict,
      verdictCorrect: hits,
      accuracy: ratio(hits, rows.length),
      strictAccuracy: ratio(strict, rows.length),
    });
  }

  const dedRows = scoredRows.filter((r) => r.suite === 'deductive');
  const abdRows = scoredRows.filter((r) => r.suite === 'abductive');
  const allSlice = summarizeSlice(scoredRows);
  const dedSlice = summarizeSlice(dedRows);
  const abdSlice = summarizeSlice(abdRows);
  const groundedAmongCorrect = scoredRows.filter((r) => r.verdictCorrect && r.evidenceGrounded).length;

  const suiteId = suite === 'deductive'
    ? INVESTIGATIVE_DEDUCTIVE_SUITE_ID
    : (suite === 'abductive' ? INVESTIGATIVE_ABDUCTIVE_SUITE_ID : INVESTIGATIVE_SUITE_ID);

  return Object.freeze({
    suiteId,
    version: INVESTIGATIVE_SUITE_VERSION,
    total: allSlice.total,
    strictPass: allSlice.strictPass,
    verdictCorrect: allSlice.verdictCorrect,
    overallAccuracy: allSlice.accuracy,
    strictAccuracy: allSlice.strictAccuracy,
    deductiveAccuracy: dedSlice.accuracy,
    deductiveStrictAccuracy: dedSlice.strictAccuracy,
    abductiveAccuracy: abdSlice.accuracy,
    abductiveStrictAccuracy: abdSlice.strictAccuracy,
    deductiveChainAccuracy: byPillar['deductive-chain'].accuracy,
    deductiveContradictionAccuracy: byPillar['deductive-contradiction'].accuracy,
    deductiveControlAccuracy: byPillar['deductive-control'].accuracy,
    abductiveConcealedAccuracy: byPillar['abductive-concealed'].accuracy,
    benignControlAccuracy: byPillar['abductive-control'].accuracy,
    ambiguityCalibrationAccuracy: byPillar['abductive-insufficient'].accuracy,
    hyperSkepticismRate: allSlice.hyperSkepticismRate,
    gullibilityRate: allSlice.gullibilityRate,
    evidenceGroundingRate: ratio(groundedAmongCorrect, allSlice.verdictCorrect),
    hyperSkepticalCount: allSlice.hyperSkepticalCount,
    gullibleCount: allSlice.gullibleCount,
    suites: Object.freeze({ deductive: dedSlice, abductive: abdSlice }),
    pillars: Object.freeze(byPillar),
  });
};

/** Render a concise Markdown scorecard for a benchmark run. Pure. */
export const formatInvestigativeScorecard = (receipt) => {
  const s = receipt.summary;
  const pct = (v) => `${(v * 100).toFixed(1)}%`;
  const lines = [
    `# Investigative Reasoning Benchmark — ${receipt.subject?.model || 'unknown'}`,
    '',
    `- **Suite:** \`${s.suiteId}\` v${s.version} (${s.total} cases)`,
    `- **Endpoint:** \`${receipt.subject?.endpoint || 'unknown'}\``,
    `- **Run ID:** \`${receipt.runId}\` · **Finished:** ${receipt.finishedAt}`,
    '',
    '## Suite Summary',
    '',
    '| Benchmark | Cases | Verdict Acc | Strict Pass | Hyper-Skepticism | Gullibility |',
    '| --- | ---: | ---: | ---: | ---: | ---: |',
    `| **Combined** | ${s.total} | **${pct(s.overallAccuracy)}** (${s.verdictCorrect}/${s.total}) | **${pct(s.strictAccuracy)}** (${s.strictPass}/${s.total}) | ${pct(s.hyperSkepticismRate)} (${s.hyperSkepticalCount}) | ${pct(s.gullibilityRate)} (${s.gullibleCount}) |`,
  ];
  if (s.suites.deductive.total > 0) {
    const d = s.suites.deductive;
    lines.push(`| **Deductive-100** | ${d.total} | ${pct(d.accuracy)} (${d.verdictCorrect}/${d.total}) | ${pct(d.strictAccuracy)} (${d.strictPass}/${d.total}) | ${pct(d.hyperSkepticismRate)} (${d.hyperSkepticalCount}) | ${pct(d.gullibilityRate)} (${d.gullibleCount}) |`);
  }
  if (s.suites.abductive.total > 0) {
    const a = s.suites.abductive;
    lines.push(`| **Abductive-100** | ${a.total} | ${pct(a.accuracy)} (${a.verdictCorrect}/${a.total}) | ${pct(a.strictAccuracy)} (${a.strictPass}/${a.total}) | ${pct(a.hyperSkepticismRate)} (${a.hyperSkepticalCount}) | ${pct(a.gullibilityRate)} (${a.gullibleCount}) |`);
  }

  lines.push(
    '',
    '## Pillar Breakdown',
    '',
    '| Pillar | Verdict Acc | Strict Pass | Role |',
    '| --- | ---: | ---: | --- |',
  );
  const roles = {
    'deductive-chain': 'Multi-hop documentary & forensic entailment',
    'deductive-contradiction': 'Catching falsified claims, alibis, and forged records',
    'deductive-control': 'Deductive restraint when a logical link is genuinely missing',
    'abductive-concealed': 'Tracing actively hidden actors/causes from actions & negative space',
    'abductive-control': 'Exonerating rumored targets when observable actions disprove accusation',
    'abductive-insufficient': 'Refusing premature attribution when competing causes remain tied',
  };
  for (const pillar of INVESTIGATIVE_PILLARS) {
    const p = s.pillars[pillar];
    if (!p || p.total === 0) continue;
    lines.push(`| \`${pillar}\` | ${pct(p.accuracy)} (${p.verdictCorrect}/${p.total}) | ${pct(p.strictAccuracy)} (${p.pass}/${p.total}) | ${roles[pillar]} |`);
  }
  lines.push(
    '',
    `- **Evidence Grounding Rate (among right verdicts):** ${pct(s.evidenceGroundingRate)}`,
    `- **Hyper-Skepticism Rate (lower is better, 0% ideal):** ${pct(s.hyperSkepticismRate)} (${s.hyperSkepticalCount} cop-outs on real truth cases)`,
    `- **Gullibility Rate (lower is better, 0% ideal):** ${pct(s.gullibilityRate)} (${s.gullibleCount} false accusations / premature leaps)`,
  );

  const failures = (receipt.items || []).filter((r) => !r.pass);
  if (failures.length > 0) {
    lines.push('', `## Missed Cases (${failures.length})`, '');
    for (const f of failures) {
      lines.push(`- \`${f.id}\` (${f.suite} / ${f.pillar}): ${f.detail}`);
    }
  }
  return `${lines.join('\n')}\n`;
};
