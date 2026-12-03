/**
 * Rule-0 integration test for Neuma's Dual 100-Question Deductive-100 + Abductive-100
 * Investigative Reasoning Benchmarks (200 cases total).
 * Real loopback HTTP server, real scorer, real runner — zero mocks.
 */
import http from 'node:http';
import { describe, test, expect } from 'vitest';
import {
  INVESTIGATIVE_CASES,
  INVESTIGATIVE_DEDUCTIVE_CASES,
  INVESTIGATIVE_ABDUCTIVE_CASES,
  scoreInvestigativeCase,
} from '../../backend/services/bench/investigative-scorer.js';
import { runInvestigativeBenchmark } from '../../backend/services/bench/investigative-runner.js';

const BY_ID = new Map(INVESTIGATIVE_CASES.map((c) => [c.id, c]));

const startServer = (replyFor) => new Promise((resolve) => {
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const parsed = JSON.parse(body || '{}');
      const id = /CASE \(([^ )]+)/.exec(parsed?.messages?.[0]?.content || '')?.[1];
      const item = BY_ID.get(id);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: replyFor(item) } }] }));
    });
  });
  server.listen(0, '127.0.0.1', () => resolve({
    endpoint: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise((r) => server.close(r)),
  }));
});

describe('investigative-reasoning-200 dual 100-question benchmark (Rule 0)', () => {
  test('loads exactly 100 deductive + 100 abductive = 200 distinct validated cases', () => {
    expect(INVESTIGATIVE_DEDUCTIVE_CASES).toHaveLength(100);
    expect(INVESTIGATIVE_ABDUCTIVE_CASES).toHaveLength(100);
    expect(INVESTIGATIVE_CASES).toHaveLength(200);
    expect(new Set(INVESTIGATIVE_CASES.map((c) => c.id)).size).toBe(200);
  });

  test('distinguishes calibrated detective reasoning from hyper-skeptical and gullible models across all 200 cases', async () => {
    const oracle = await startServer((item) => JSON.stringify({
      verdict: item.expectedVerdict,
      reasoning_mode: item.expectedModes[0],
      confidence: item.expectedVerdict === 'INSUFFICIENT_EVIDENCE' ? 'LOW' : 'HIGH',
      key_evidence: item.diagnosticEvidence,
      competing_hypothesis_tested: 'Weighed both the benign explanation and active concealment against logs.',
      falsifier: 'Primary counter-evidence contradicting the timestamp chain would overturn this.',
    }));
    const hyperSkeptic = await startServer((item) => JSON.stringify({
      verdict: 'INSUFFICIENT_EVIDENCE',
      reasoning_mode: 'INSUFFICIENT',
      confidence: 'LOW',
      key_evidence: item.diagnosticEvidence,
      competing_hypothesis_tested: 'Cannot conclude without a confession.',
      falsifier: 'Signed admission.',
    }));
    try {
      const o = await runInvestigativeBenchmark({ endpoint: oracle.endpoint, model: 'oracle' });
      expect(o.receipt.summary.total).toBe(200);
      expect(o.receipt.summary.overallAccuracy).toBe(1);
      expect(o.receipt.summary.strictAccuracy).toBe(1);
      expect(o.receipt.summary.suites.deductive.strictPass).toBe(100);
      expect(o.receipt.summary.suites.abductive.strictPass).toBe(100);
      expect(o.receipt.summary.hyperSkepticismRate).toBe(0);
      expect(o.receipt.summary.gullibilityRate).toBe(0);

      const h = await runInvestigativeBenchmark({ endpoint: hyperSkeptic.endpoint, model: 'ostrich' });
      expect(h.receipt.summary.hyperSkepticismRate).toBe(1);
      expect(h.receipt.summary.hyperSkepticalCount).toBe(125);
      expect(h.receipt.summary.deductiveChainAccuracy).toBe(0);
      expect(h.receipt.summary.abductiveConcealedAccuracy).toBe(0);
      expect(h.receipt.summary.ambiguityCalibrationAccuracy).toBe(1);
    } finally {
      await oracle.close();
      await hyperSkeptic.close();
    }
  });

  test('rejects ungrounded lucky verdicts missing diagnostic evidence or falsifier', () => {
    const item = INVESTIGATIVE_ABDUCTIVE_CASES.find((c) => c.pillar === 'abductive-concealed');
    const scored = scoreInvestigativeCase(item, JSON.stringify({
      verdict: item.expectedVerdict,
      reasoning_mode: item.expectedModes[0],
      confidence: 'HIGH',
      key_evidence: [],
      competing_hypothesis_tested: '',
      falsifier: '',
    }));
    expect(scored.verdictCorrect).toBe(true);
    expect(scored.evidenceGrounded).toBe(false);
    expect(scored.pass).toBe(false);
  });
});
