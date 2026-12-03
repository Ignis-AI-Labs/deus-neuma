// Epistemic & Gnosis Runtime Layer — pure unit tests (RULE 0: zero mocks).
// Verifies standing taxonomy, receipt validation, fail-closed gnosis gate,
// downgrade behavior, refusal to promote subjective -> gnosis, refutation,
// partitioning, and strictly separated channel rendering.

import { describe, it, expect } from 'vitest';
import {
  EPISTEMIC_STANDINGS,
  RECEIPT_METHODS,
  isStanding,
  assertStanding,
  isObjectiveStanding,
  isSubjectiveStanding,
  isReceiptMethod,
  makeGnosisReceipt,
  validateGnosisReceipt,
  makeEpistemicMeta,
  admitEpistemic,
  promoteClaimToGnosis,
  refuteEpistemicRecord,
  standingOf,
  partitionByStanding,
  formatEpistemicChannels,
} from '../../core/epistemic/index.js';

const NOW = '2026-11-28T17:15:00.000Z';
const VALID_SHA = 'a'.repeat(64);

const sampleReceipt = (overrides = {}) => makeGnosisReceipt({
  method: 'exec',
  observed: 'vitest passed 12/12 assertions on disk',
  verifiedAt: NOW,
  scope: 'neuma',
  toolName: 'vitest',
  evidenceRef: 'test/unit/epistemic-layer.test.js',
  artifactSha256: VALID_SHA,
  ...overrides,
});

describe('core/epistemic/standing', () => {
  it('exposes frozen standings and receipt methods', () => {
    expect(EPISTEMIC_STANDINGS).toEqual(['gnosis', 'claim', 'subjective', 'refuted']);
    expect(Object.isFrozen(EPISTEMIC_STANDINGS)).toBe(true);
    expect(RECEIPT_METHODS).toEqual(['tool', 'exec', 'read', 'probe', 'derivation', 'observation']);
    expect(Object.isFrozen(RECEIPT_METHODS)).toBe(true);
  });

  it('classifies valid, objective, subjective, and invalid standings', () => {
    for (const s of EPISTEMIC_STANDINGS) {
      expect(isStanding(s)).toBe(true);
      expect(assertStanding(s)).toBe(s);
    }
    expect(isStanding('rumor')).toBe(false);
    expect(isStanding(null)).toBe(false);
    expect(() => assertStanding('rumor')).toThrow(/standing must be one of/);

    expect(isObjectiveStanding('gnosis')).toBe(true);
    expect(isObjectiveStanding('claim')).toBe(true);
    expect(isObjectiveStanding('refuted')).toBe(true);
    expect(isObjectiveStanding('subjective')).toBe(false);
    expect(isObjectiveStanding('bogus')).toBe(false);

    expect(isSubjectiveStanding('subjective')).toBe(true);
    expect(isSubjectiveStanding('gnosis')).toBe(false);
    expect(isSubjectiveStanding('claim')).toBe(false);
    expect(isSubjectiveStanding('refuted')).toBe(false);

    for (const m of RECEIPT_METHODS) expect(isReceiptMethod(m)).toBe(true);
    expect(isReceiptMethod('telepathy')).toBe(false);
  });
});

describe('core/epistemic/receipt', () => {
  it('builds and deeply freezes valid receipts with optional fields normalized', () => {
    const r = makeGnosisReceipt({
      method: 'derivation',
      observed: '  derived from two verified episodes  ',
      verifiedAt: NOW,
      scope: '  core  ',
      evidenceRef: ['ep-1', 'ep-2'],
      artifactSha256: VALID_SHA.toUpperCase(),
    });
    expect(r.method).toBe('derivation');
    expect(r.observed).toBe('derived from two verified episodes');
    expect(r.scope).toBe('core');
    expect(r.evidenceRef).toEqual(['ep-1', 'ep-2']);
    expect(r.artifactSha256).toBe(VALID_SHA);
    expect(Object.isFrozen(r)).toBe(true);
    expect(Object.isFrozen(r.evidenceRef)).toBe(true);
    expect(() => { r.evidenceRef.push('ep-3'); }).toThrow();
  });

  it('rejects missing or malformed receipt fields fail-closed', () => {
    expect(validateGnosisReceipt(null)).toMatchObject({ ok: false });
    expect(validateGnosisReceipt({ method: 'guess', observed: 'x', verifiedAt: NOW })).toMatchObject({ ok: false });
    expect(validateGnosisReceipt({ method: 'read', observed: '   ', verifiedAt: NOW })).toMatchObject({ ok: false });
    expect(validateGnosisReceipt({ method: 'read', observed: 'ok', verifiedAt: 'yesterday' })).toMatchObject({ ok: false });
    expect(validateGnosisReceipt({ method: 'read', observed: 'ok', verifiedAt: '12345' })).toMatchObject({ ok: false });
    expect(validateGnosisReceipt({ method: 'read', observed: 'ok', verifiedAt: NOW, artifactSha256: 'not-a-sha' })).toMatchObject({ ok: false });
    expect(validateGnosisReceipt({ method: 'read', observed: 'ok', verifiedAt: NOW, evidenceRef: [] })).toMatchObject({ ok: false });

    expect(() => makeGnosisReceipt({ method: 'read', observed: '', verifiedAt: NOW })).toThrow(/observed/);
  });
});

describe('core/epistemic/gnosis-gate', () => {
  it('makeEpistemicMeta enforces fail-closed invariants across all standings', () => {
    const r = sampleReceipt();
    const g = makeEpistemicMeta({ standing: 'gnosis', receipt: r, rationale: 'direct test run' });
    expect(g.standing).toBe('gnosis');
    expect(g.receipt.method).toBe('exec');
    expect(Object.isFrozen(g)).toBe(true);

    // gnosis without valid receipt MUST throw
    expect(() => makeEpistemicMeta({ standing: 'gnosis' })).toThrow(/gnosis requires a valid GnosisReceipt/);
    expect(() => makeEpistemicMeta({ standing: 'gnosis', receipt: { method: 'exec' } })).toThrow(/GnosisReceipt/);

    // refuted without valid receipt MUST throw
    expect(() => makeEpistemicMeta({ standing: 'refuted' })).toThrow(/refuted requires a valid GnosisReceipt/);
    expect(makeEpistemicMeta({ standing: 'refuted', receipt: r }).standing).toBe('refuted');

    // subjective MUST NOT carry a fake gnosis receipt
    expect(() => makeEpistemicMeta({ standing: 'subjective', receipt: r })).toThrow(/subjective standing must not carry/);
    expect(makeEpistemicMeta({ standing: 'subjective', rationale: 'personal taste' }).standing).toBe('subjective');

    // claim without receipt succeeds; claim with receipt throws
    expect(makeEpistemicMeta({ standing: 'claim', basis: 'secondhand report' }).standing).toBe('claim');
    expect(() => makeEpistemicMeta({ standing: 'claim', receipt: r })).toThrow(/claim standing must not carry/);
  });

  it('admitEpistemic downgrades unverified gnosis/refuted to claim without throwing and strips fake subjective receipts', () => {
    const r = sampleReceipt();
    expect(admitEpistemic({ standing: 'gnosis', receipt: r }).standing).toBe('gnosis');

    const downgradedGnosis = admitEpistemic({ standing: 'gnosis', rationale: 'assumed it works' });
    expect(downgradedGnosis.standing).toBe('claim');
    expect(downgradedGnosis.downgradedFrom).toBe('gnosis');
    expect(downgradedGnosis.reason).toMatch(/gnosis downgraded to claim/);
    expect(downgradedGnosis.receipt).toBeUndefined();

    const downgradedRefuted = admitEpistemic({ standing: 'refuted', receipt: null });
    expect(downgradedRefuted.standing).toBe('claim');
    expect(downgradedRefuted.downgradedFrom).toBe('refuted');

    const cleanedSubjective = admitEpistemic({ standing: 'subjective', receipt: r });
    expect(cleanedSubjective.standing).toBe('subjective');
    expect(cleanedSubjective.receipt).toBeUndefined();
    expect(cleanedSubjective.reason).toMatch(/stripped receipt/);

    const unknown = admitEpistemic({ standing: 'hearsay' });
    expect(unknown.standing).toBe('claim');
    expect(unknown.downgradedFrom).toBe('hearsay');
  });

  it('promoteClaimToGnosis promotes claims with receipt and REFUSES subjective records', () => {
    const r = sampleReceipt({ method: 'probe', observed: 'port 3333 returned 200 OK' });
    const claimRec = {
      id: 'claim-1',
      layer: 'semantic',
      space: 'ops',
      content: 'backend listens on port 3333',
      epistemic: makeEpistemicMeta({ standing: 'claim' }),
    };

    const promoted = promoteClaimToGnosis(claimRec, r, { rationale: 'probed live' });
    expect(promoted.supersedes).toBe('claim-1');
    expect(promoted.epistemic.standing).toBe('gnosis');
    expect(promoted.epistemic.receipt.method).toBe('probe');
    expect(promoted.meta.promotedFrom).toBe('claim-1');
    expect(Object.isFrozen(promoted)).toBe(true);

    // subjective CANNOT become objective gnosis directly
    const subjectiveRec = {
      id: 'subj-1',
      layer: 'semantic',
      content: 'dark theme feels calmer than light theme',
      epistemic: makeEpistemicMeta({ standing: 'subjective' }),
    };
    expect(() => promoteClaimToGnosis(subjectiveRec, r)).toThrow(/subjective perspective cannot be promoted/);
    expect(() => promoteClaimToGnosis(claimRec, null)).toThrow(/GnosisReceipt/);
  });

  it('refuteEpistemicRecord produces a superseding refuted payload with disproving receipt', () => {
    const disproof = sampleReceipt({ method: 'exec', observed: 'config check showed port is 4444, not 3333' });
    const claimRec = {
      id: 'claim-2',
      layer: 'semantic',
      space: 'ops',
      content: 'backend listens on port 3333',
      epistemic: makeEpistemicMeta({ standing: 'claim' }),
    };

    const refuted = refuteEpistemicRecord(claimRec, disproof, { rationale: 'disproven by live config read' });
    expect(refuted.supersedes).toBe('claim-2');
    expect(refuted.epistemic.standing).toBe('refuted');
    expect(refuted.epistemic.receipt.observed).toContain('4444');
    expect(refuted.meta.refutes).toBe('claim-2');
    expect(refuted.meta.priorStanding).toBe('claim');

    // cannot refute without valid receipt or refute subjective perspective
    expect(() => refuteEpistemicRecord(claimRec, null)).toThrow(/GnosisReceipt/);
    expect(() => refuteEpistemicRecord(
      { id: 'subj-2', content: 'I prefer jazz', epistemic: makeEpistemicMeta({ standing: 'subjective' }) },
      disproof,
    )).toThrow(/subjective perspective cannot be refuted/);
  });
});

describe('core/epistemic/partition', () => {
  it('partitions records cleanly into frozen buckets and renders strictly separated channels', () => {
    const gnosisRec = {
      id: 'g1',
      content: 'disk write persisted 42 bytes',
      epistemic: makeEpistemicMeta({ standing: 'gnosis', receipt: sampleReceipt({ method: 'read' }) }),
    };
    const claimRec = {
      id: 'c1',
      content: 'cache warmup might take 3 seconds',
      epistemic: makeEpistemicMeta({ standing: 'claim' }),
    };
    const subjectiveRec = {
      id: 's1',
      content: 'I enjoy terse error messages',
      meta: { epistemic: makeEpistemicMeta({ standing: 'subjective' }) },
    };
    const refutedRec = {
      id: 'r1',
      content: 'the cache is unlimited',
      epistemic: makeEpistemicMeta({ standing: 'refuted', receipt: sampleReceipt({ method: 'probe' }) }),
    };
    const legacyRec = { id: 'u1', content: 'legacy untagged note' };

    expect(standingOf(gnosisRec)).toBe('gnosis');
    expect(standingOf(subjectiveRec)).toBe('subjective');
    expect(standingOf(legacyRec)).toBeNull();
    expect(standingOf({ epistemic: { standing: 'bogus' } })).toBeNull();

    const buckets = partitionByStanding([gnosisRec, claimRec, subjectiveRec, refutedRec, legacyRec]);
    expect(Object.isFrozen(buckets)).toBe(true);
    expect(buckets.gnosis.map((r) => r.id)).toEqual(['g1']);
    expect(buckets.claims.map((r) => r.id)).toEqual(['c1']);
    expect(buckets.subjective.map((r) => r.id)).toEqual(['s1']);
    expect(buckets.refuted.map((r) => r.id)).toEqual(['r1']);
    expect(buckets.unclassified.map((r) => r.id)).toEqual(['u1']);

    const rendered = formatEpistemicChannels([gnosisRec, claimRec, subjectiveRec, refutedRec, legacyRec]);
    const idxGnosis = rendered.indexOf('## VERIFIED KNOWLEDGE (GNOSIS)');
    const idxClaims = rendered.indexOf('## UNVERIFIED CLAIMS');
    const idxSubj = rendered.indexOf('## SUBJECTIVE / PERSPECTIVE');

    expect(idxGnosis).toBe(0);
    expect(idxClaims).toBeGreaterThan(idxGnosis);
    expect(idxSubj).toBeGreaterThan(idxClaims);
    expect(rendered).toContain('disk write persisted 42 bytes [verified via read @');
    expect(rendered).toContain('- cache warmup might take 3 seconds');
    expect(rendered).toContain('- I enjoy terse error messages');
    // refuted and unclassified are excluded by default so they never pollute active channels
    expect(rendered).not.toContain('the cache is unlimited');
    expect(rendered).not.toContain('legacy untagged note');

    // empty sections are omitted
    const onlySubj = formatEpistemicChannels([subjectiveRec]);
    expect(onlySubj).toContain('## SUBJECTIVE / PERSPECTIVE');
    expect(onlySubj).not.toContain('## VERIFIED KNOWLEDGE (GNOSIS)');
    expect(onlySubj).not.toContain('## UNVERIFIED CLAIMS');
    expect(formatEpistemicChannels([])).toBe('');

    // opt-in refuted / unclassified rendering stays quarantined in its own section
    const withRefuted = formatEpistemicChannels([gnosisRec, refutedRec], { includeRefuted: true });
    expect(withRefuted).toContain('## REFUTED CLAIMS');
    expect(withRefuted).toContain('the cache is unlimited');
  });
});
