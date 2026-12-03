// research-reasoning.js — multi-level deductive, abductive, and behavioral-trace reasoning
// protocol + calibrated-skepticism audit for Neuma's research layer. Pure (no IO).
//
// Design note, 2026-12-01: real research requires detective work — tracing the shape of concealed truth
// from actions, timelines, incentives, entity/money trails, and omissions, while holding strict
// epistemic balance: neither gullible (accepting uncorroborated claims as fact) nor hyper-skeptical
// (rejecting convergent behavioral evidence just because no official confession exists).

export const EVIDENCE_STANDINGS = Object.freeze([
  'DOCUMENTED',
  'DEDUCED',
  'INFERRED',
  'DISPUTED',
  'ALLEGED',
  'OPINION',
]);

/** The investigative reasoning & calibrated-skepticism section for RESEARCH mode prompts. Pure. */
export const investigativeReasoningProtocol = () => [
  '3. MULTI-LEVEL DETECTIVE REASONING & CALIBRATED SKEPTICISM. Truth is sometimes actively concealed: actors lie, omit records, route through proxies, or never issue confessions. Do NOT fall into hyper-skeptical paralysis ("no official press release confirmed it, so nothing can be concluded"), and do NOT fall into gullibility (accepting unverified claims or repetition as fact). Apply all four reasoning levels and label every finding honestly:',
  '   - DOCUMENTED — directly established by primary record, empirical data, code, filing, or verified primary source [N].',
  '   - DEDUCED — logically entailed by chaining verified premises across sources (state the explicit chain: Premise A [1] + Premise B [4] -> necessary consequence).',
  '   - INFERRED — abductive / behavioral trace when direct admission is absent or actively hidden: trace the shape of what happened from observable ACTIONS, timelines, incentives, financial/corporate/registry/commit trails, contradictions between stated words and recorded deeds, and conspicuous omissions or redactions. State the convergent footprints [N], confidence (HIGH / MODERATE / LOW), and what observable evidence would confirm or falsify the inference.',
  '   - DISPUTED / ALLEGED / OPINION — where primary sources conflict (DISPUTED: show each side\'s best evidence), where an assertion lacks independent footprints yet (ALLEGED: name who claims it, their incentive, and what corroboration is missing), or normative judgment (OPINION).',
  '   - COMPETING HYPOTHESES (ACH): For every contested, ambiguous, or potentially concealed question, explicitly test at least 2-3 competing hypotheses (including the benign/official explanation AND the adversarial/concealment explanation) against the SAME evidence, focusing on diagnostic footprints that separate them. Judge which hypothesis fits the total documentary + behavioral record with the fewest ad-hoc excuses.',
].join('\n');

/** Mid-gathering coaching prompt to trace actions, trails, and disconfirming evidence. Pure. */
export const detectiveTrailReminder = () => (
  'Detective check: do not only search headlines — trace observable ACTIONS (filings, registries, funding/ownership ties, timelines, commit/release history, contradictions between public claims and recorded behavior, and what was omitted or altered). Actively search for BOTH corroborating footprints AND the strongest disconfirming/alternative explanation so you stay neither gullible nor hyper-skeptical.'
);

const STANDING_RE = Object.freeze({
  DOCUMENTED: /\bDOCUMENTED\b/g,
  DEDUCED: /\bDEDUCED\b/g,
  INFERRED: /\bINFERRED\b/g,
  DISPUTED: /\bDISPUTED\b/g,
  ALLEGED: /\bALLEGED\b/g,
  OPINION: /\bOPINION\b/g,
});

const HYPER_SKEPTICAL_HEDGES = Object.freeze([
  /\bcannot\s+be\s+(?:determined|concluded|verified|established)\b/gi,
  /\bno\s+(?:definitive|conclusive|direct|official)\s+(?:proof|evidence|confirmation)\b/gi,
  /\bimpossible\s+to\s+(?:know|determine|verify|prove)\b/gi,
  /\binsufficient\s+evidence\s+to\s+(?:draw\s+any|reach\s+a)\s+conclusion\b/gi,
  /\bremains\s+(?:purely\s+)?speculative\b/gi,
]);

const SYNTHESIS_HEADING_RE = /^#{2,3}\s+(?:investigative\s+synthesis|competing\s+hypotheses|deductive\s+(?:synthesis|analysis)|behavioral\s+(?:trails?|analysis))/im;
const HYPOTHESIS_SIGNAL_RE = /\b(?:competing\s+hypothes(?:is|es)|hypothesis\s+[a-z0-9]|alternative\s+explanation|falsif(?:y|iable|ication)|disconfirm(?:ing)?)\b/i;
const TRAIL_SIGNAL_RE = /\b(?:behavioral\s+trail|action\s+trail|premise\s+[a-z0-9]|convergent\s+(?:evidence|footprints?|signals?)|timeline\s+contradiction|incentive|omission|redaction)\b/i;

const countMatches = (text, re) => {
  const m = text.match(re);
  return m ? m.length : 0;
};

/**
 * Audit a research report for multi-level deductive/abductive reasoning and calibrated skepticism.
 * Pure.
 * @param {string} markdown
 * @param {{ sourceCount?: number }} [opts]
 */
export const auditReportReasoning = (markdown, { sourceCount = 0 } = {}) => {
  const text = String(markdown || '');
  const counts = {
    DOCUMENTED: countMatches(text, STANDING_RE.DOCUMENTED),
    DEDUCED: countMatches(text, STANDING_RE.DEDUCED),
    INFERRED: countMatches(text, STANDING_RE.INFERRED),
    DISPUTED: countMatches(text, STANDING_RE.DISPUTED),
    ALLEGED: countMatches(text, STANDING_RE.ALLEGED),
    OPINION: countMatches(text, STANDING_RE.OPINION),
  };

  const hasSynthesisSection = SYNTHESIS_HEADING_RE.test(text);
  const hasCompetingHypotheses = HYPOTHESIS_SIGNAL_RE.test(text);
  const hasBehavioralOrDeductiveTrail = TRAIL_SIGNAL_RE.test(text);
  const hedgeHits = HYPER_SKEPTICAL_HEDGES.reduce((sum, re) => sum + countMatches(text, re), 0);

  const synthesisTags = counts.DEDUCED + counts.INFERRED;
  const totalTags = Object.values(counts).reduce((a, b) => a + b, 0);
  const contestedTags = counts.DISPUTED + counts.ALLEGED;

  let posture = 'balanced-investigative';
  const notes = [];

  if (synthesisTags === 0 && !hasCompetingHypotheses && (hedgeHits >= 2 || (contestedTags >= 2 && counts.DOCUMENTED === 0))) {
    posture = 'hyper-skeptical-paralysis';
    notes.push('No DEDUCED/INFERRED synthesis or competing-hypotheses analysis while repeatedly dismissing conclusions for lack of direct proof.');
  } else if (counts.DOCUMENTED >= 3 && synthesisTags === 0 && contestedTags === 0 && !hasCompetingHypotheses && sourceCount >= 4) {
    posture = 'gullible-overclaim';
    notes.push('Claims are marked DOCUMENTED without testing competing hypotheses, noting disputes, or separating inference from direct record.');
  } else if (sourceCount >= 4 && !hasSynthesisSection && synthesisTags === 0) {
    posture = 'surface-summary';
    notes.push('Missing ## Investigative Synthesis & Competing Hypotheses and multi-level DEDUCED/INFERRED chains.');
  }

  const needsSynthesisPass = sourceCount >= 4
    && (!hasSynthesisSection || (synthesisTags === 0 && !hasCompetingHypotheses));

  return Object.freeze({
    posture,
    counts: Object.freeze(counts),
    totalTags,
    synthesisTags,
    hasSynthesisSection,
    hasCompetingHypotheses,
    hasBehavioralOrDeductiveTrail,
    hedgeHits,
    needsSynthesisPass,
    notes: Object.freeze(notes),
  });
};

/** Compact single-line summary for the report metadata table. Pure. */
export const formatEpistemicSummary = (reasoning) => {
  const active = EVIDENCE_STANDINGS
    .filter((k) => reasoning.counts[k] > 0)
    .map((k) => `${reasoning.counts[k]} ${k}`);
  const countsText = active.length ? active.join(' · ') : 'untagged prose';
  const label = reasoning.posture === 'balanced-investigative'
    ? 'Balanced multi-level reasoning'
    : reasoning.posture === 'hyper-skeptical-paralysis'
      ? 'WARNING — hyper-skeptical tilt (no deductive/abductive synthesis)'
      : reasoning.posture === 'gullible-overclaim'
        ? 'WARNING — uncritical tilt (no competing hypotheses or dispute checks)'
        : 'Surface summary (no deductive/competing-hypotheses synthesis)';
  return `${label} (${countsText})`;
};

/** Targeted one-shot nudge when a researched draft stops at surface summary or hyper-skepticism. Pure. */
export const synthesisRevisionPrompt = (reasoning) => [
  '[RESEARCH — INVESTIGATIVE SYNTHESIS PASS] Your draft stopped at surface summary or hyper-skeptical dismissal without multi-level detective reasoning.',
  reasoning.notes.length ? `Detected gap: ${reasoning.notes.join(' ')}` : '',
  'Revise and return the COMPLETE report now, adding `## Investigative Synthesis & Competing Hypotheses` between `## Findings` and `## Where Sources Disagree`:',
  '1. Trace observable ACTIONS and negative space: timelines, incentives, ownership/funding/commit trails, contradictions between stated claims and recorded behavior, and conspicuous omissions.',
  '2. State explicit `DEDUCED` premise chains (`Premise A [1] + Premise B [4] -> consequence`) and `INFERRED` abductive conclusions (with confidence HIGH/MODERATE/LOW and what evidence would confirm or falsify them).',
  '3. Include a Competing Hypotheses table weighing at least 2-3 hypotheses (official/benign vs adversarial/concealment) against the same cited evidence `[N]`. Stay calibrated: neither gullible nor hyper-skeptical.',
].filter(Boolean).join('\n\n');
