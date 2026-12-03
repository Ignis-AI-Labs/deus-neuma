// Epistemic + Continuity integration — REAL FsDirAdapter on real disk, NO mock (RULE 0).
//
// Proves end-to-end on real JSONL logs:
//   (a) makeRecord refuses `gnosis` without a valid receipt (fail-closed) and
//       round-trips validated epistemic metadata deeply frozen on disk;
//   (b) consolidate() partitions episodes by epistemic standing BEFORE clustering,
//       so `subjective` impressions NEVER merge into `gnosis` semantic truths, and
//       `gnosis` semantic records carry a valid `derivation` receipt citing their
//       verified member episode IDs;
//   (c) recallSemanticByStanding() and formatEpistemicChannels() keep verified
//       objective knowledge strictly separated from claims and subjective views;
//   (d) refuting (or promoting) a claim supersedes it cleanly via `supersedes`
//       without deleting prior history on disk.

import { describe, it, expect, beforeAll } from 'vitest';
import path from 'path';
import { createTempDir } from '../helpers/temp-fs.js';
import {
  makeRecord,
  FsDirAdapter,
  consolidate,
  recallSemanticByStanding,
  makeGnosisReceipt,
  makeEpistemicMeta,
  admitEpistemic,
  promoteClaimToGnosis,
  refuteEpistemicRecord,
  standingOf,
  formatEpistemicChannels,
} from '../../core/continuity/index.js';

const T0 = '2026-11-28T17:00:00.000Z';
const T1 = '2026-11-28T17:10:00.000Z';
const T2 = '2026-11-28T17:20:00.000Z';

const receipt = (observed, method = 'exec', verifiedAt = T0) => makeGnosisReceipt({
  method,
  observed,
  verifiedAt,
  scope: 'storage-bench',
});

// Deterministic summarizer — the documented injection seam of consolidate().
const detSummarize = async (snippets, ctx) => `[${ctx.standing ?? 'legacy'}] ${ctx.label} (${snippets.length} episodes)`;

describe('epistemic continuity integration — real FsDirAdapter on disk (no mock)', () => {
  let root;
  beforeAll(async () => {
    root = await createTempDir('epistemic-continuity');
  });

  it('(a) refuses unverified gnosis at makeRecord and round-trips frozen epistemic records on disk', async () => {
    expect(() => makeRecord({
      layer: 'episodic',
      content: 'assumed nvme latency is under 1ms without measuring',
      epistemic: { standing: 'gnosis' },
    })).toThrow(/gnosis requires a valid GnosisReceipt/);

    expect(() => makeRecord({
      layer: 'episodic',
      content: 'I think nvme feels snappy',
      epistemic: { standing: 'subjective', receipt: receipt('fake proof') },
    })).toThrow(/subjective standing must not carry/);

    // admitEpistemic safely downgrades unverified gnosis to a valid claim accepted by makeRecord
    const downgraded = admitEpistemic({ standing: 'gnosis', rationale: 'heard in chat' });
    const downgradedRec = makeRecord({
      layer: 'episodic',
      id: 'ep-down',
      content: 'someone claimed nvme hits 5GB/s',
      epistemic: downgraded,
    }, { now: T0 });
    expect(downgradedRec.epistemic.standing).toBe('claim');
    expect(downgradedRec.epistemic.downgradedFrom).toBe('gnosis');

    // legacy record without epistemic omits the property completely
    const legacy = makeRecord({ layer: 'episodic', id: 'ep-legacy', content: 'plain note' }, { now: T0 });
    expect('epistemic' in legacy).toBe(false);

    const store = new FsDirAdapter(path.join(root, 'roundtrip'));
    const gnosisRec = makeRecord({
      layer: 'episodic',
      id: 'ep-gnosis',
      content: 'nvme fio read latency measured at 0.18ms p99',
      epistemic: makeEpistemicMeta({ standing: 'gnosis', receipt: receipt('fio output p99=0.18ms') }),
    }, { now: T0 });

    await store.append(gnosisRec);
    await store.append(downgradedRec);
    await store.append(legacy);

    const loaded = await store.read('episodic', 'ep-gnosis');
    expect(loaded.epistemic.standing).toBe('gnosis');
    expect(loaded.epistemic.receipt.observed).toBe('fio output p99=0.18ms');
    expect(Object.isFrozen(loaded.epistemic)).toBe(true);
    expect(Object.isFrozen(loaded.epistemic.receipt)).toBe(true);
    expect(() => { loaded.epistemic.receipt.observed = 'tampered'; }).toThrow();
  });

  it('(b) consolidate() partitions by standing BEFORE clustering so subjective never merges into gnosis', async () => {
    const store = new FsDirAdapter(path.join(root, 'consolidate-partition'));

    // Deliberately use overlapping keywords ([…]) across
    // gnosis, subjective, claim, and refuted episodes to prove clustering stays partitioned.
    const gnosisEps = [
      makeRecord({
        layer: 'episodic',
        id: 'g-ep-1',
        space: 'bench',
        content: 'nvme latency benchmark disk read measured 0.18ms on ext4',
        epistemic: makeEpistemicMeta({ standing: 'gnosis', receipt: receipt('fio run #1 p99=0.18ms') }),
      }, { now: T0 }),
      makeRecord({
        layer: 'episodic',
        id: 'g-ep-2',
        space: 'bench',
        content: 'nvme latency benchmark disk write measured 0.24ms on ext4',
        epistemic: makeEpistemicMeta({ standing: 'gnosis', receipt: receipt('fio run #2 p99=0.24ms') }),
      }, { now: T0 }),
    ];

    const subjectiveEps = [
      makeRecord({
        layer: 'episodic',
        id: 's-ep-1',
        space: 'bench',
        content: 'nvme latency benchmark disk feels wonderfully responsive to work on',
        epistemic: makeEpistemicMeta({ standing: 'subjective', rationale: 'personal impression' }),
      }, { now: T0 }),
      makeRecord({
        layer: 'episodic',
        id: 's-ep-2',
        space: 'bench',
        content: 'nvme latency benchmark disk makes coding feel effortless and calm',
        epistemic: makeEpistemicMeta({ standing: 'subjective', rationale: 'aesthetic preference' }),
      }, { now: T0 }),
    ];

    const claimEps = [
      makeRecord({
        layer: 'episodic',
        id: 'c-ep-1',
        space: 'bench',
        content: 'nvme latency benchmark disk might degrade after 80 percent full',
        epistemic: makeEpistemicMeta({ standing: 'claim', basis: 'forum rumor' }),
      }, { now: T0 }),
      makeRecord({
        layer: 'episodic',
        id: 'c-ep-2',
        space: 'bench',
        content: 'nvme latency benchmark disk could throttle without a heatsink',
        epistemic: makeEpistemicMeta({ standing: 'claim', basis: 'untested hypothesis' }),
      }, { now: T0 }),
    ];

    const refutedEps = [
      makeRecord({
        layer: 'episodic',
        id: 'r-ep-1',
        space: 'bench',
        content: 'nvme latency benchmark disk runs over usb2 bus',
        epistemic: makeEpistemicMeta({ standing: 'refuted', receipt: receipt('lspci confirmed PCIe Gen4 x4') }),
      }, { now: T0 }),
      makeRecord({
        layer: 'episodic',
        id: 'r-ep-2',
        space: 'bench',
        content: 'nvme latency benchmark disk is limited to 30MB/s on usb2',
        epistemic: makeEpistemicMeta({ standing: 'refuted', receipt: receipt('fio sequential read 3400MB/s') }),
      }, { now: T0 }),
    ];

    for (const rec of [...gnosisEps, ...subjectiveEps, ...claimEps, ...refutedEps]) {
      await store.append(rec);
    }

    const res = await consolidate(store, { summarize: detSummarize, space: 'bench', now: T1 });
    expect(res.written).toHaveLength(3); // gnosis, claim, subjective — NEVER refuted, NEVER merged!

    const gnosisSem = res.written.find((r) => standingOf(r) === 'gnosis');
    const claimSem = res.written.find((r) => standingOf(r) === 'claim');
    const subjSem = res.written.find((r) => standingOf(r) === 'subjective');

    expect(gnosisSem).toBeTruthy();
    expect(claimSem).toBeTruthy();
    expect(subjSem).toBeTruthy();

    // Strict member-set isolation
    expect([...gnosisSem.meta.memberIds].sort()).toEqual(['g-ep-1', 'g-ep-2']);
    expect([...claimSem.meta.memberIds].sort()).toEqual(['c-ep-1', 'c-ep-2']);
    expect([...subjSem.meta.memberIds].sort()).toEqual(['s-ep-1', 's-ep-2']);

    // Consolidated gnosis carries a real derivation receipt pointing at verified member episode IDs
    expect(gnosisSem.epistemic.receipt.method).toBe('derivation');
    expect(gnosisSem.epistemic.receipt.verifiedAt).toBe(T1);
    expect(gnosisSem.epistemic.receipt.evidenceRef).toEqual(['g-ep-1', 'g-ep-2']);
    expect(subjSem.epistemic.receipt).toBeUndefined();
    expect(claimSem.epistemic.receipt).toBeUndefined();

    // Idempotence holds across partitioned standings
    const rerun = await consolidate(store, { summarize: detSummarize, space: 'bench', now: T2 });
    expect(rerun.written).toHaveLength(0);
    expect(rerun.skipped).toHaveLength(3);

    // (c) recallSemanticByStanding & formatEpistemicChannels keep channels strictly separated
    const gnosisHits = await recallSemanticByStanding(store, 'nvme latency benchmark disk', 'gnosis', { space: 'bench' });
    const subjHits = await recallSemanticByStanding(store, 'nvme latency benchmark disk', 'subjective', { space: 'bench' });
    const claimHits = await recallSemanticByStanding(store, 'nvme latency benchmark disk', 'claim', { space: 'bench' });
    const refutedHits = await recallSemanticByStanding(store, 'nvme latency benchmark disk', 'refuted', { space: 'bench' });

    expect(gnosisHits).toHaveLength(1);
    expect(gnosisHits[0].record.id).toBe(gnosisSem.id);
    expect(subjHits).toHaveLength(1);
    expect(subjHits[0].record.id).toBe(subjSem.id);
    expect(claimHits).toHaveLength(1);
    expect(claimHits[0].record.id).toBe(claimSem.id);
    expect(refutedHits).toHaveLength(0);

    await expect(recallSemanticByStanding(store, 'nvme', 'bogus')).rejects.toThrow(/standing must be one of/);

    const formatted = formatEpistemicChannels([gnosisHits[0].record, claimHits[0].record, subjHits[0].record]);
    const [gnosisBlock, restAfterGnosis] = formatted.split('## UNVERIFIED CLAIMS');
    const [claimsBlock, subjectiveBlock] = restAfterGnosis.split('## SUBJECTIVE / PERSPECTIVE');

    expect(gnosisBlock).toContain('## VERIFIED KNOWLEDGE (GNOSIS)');
    expect(gnosisBlock).toContain('[gnosis]');
    expect(gnosisBlock).toContain('[verified via derivation @');
    expect(gnosisBlock).not.toContain('[subjective]');
    expect(gnosisBlock).not.toContain('[claim]');

    expect(claimsBlock).toContain('[claim]');
    expect(claimsBlock).not.toContain('[gnosis]');
    expect(claimsBlock).not.toContain('[subjective]');

    expect(subjectiveBlock).toContain('[subjective]');
    expect(subjectiveBlock).not.toContain('[gnosis]');
    expect(subjectiveBlock).not.toContain('[claim]');
  });

  it('(d) refuting or promoting a claim supersedes it on disk without deleting history', async () => {
    const store = new FsDirAdapter(path.join(root, 'refute-and-promote'));

    const claimToRefute = makeRecord({
      layer: 'semantic',
      id: 'sem-claim-bad',
      space: 'ops',
      content: 'sqlite journal mode is rollback by default in our store',
      epistemic: makeEpistemicMeta({ standing: 'claim', basis: 'memory' }),
    }, { now: T0 });

    const claimToPromote = makeRecord({
      layer: 'semantic',
      id: 'sem-claim-good',
      space: 'ops',
      content: 'fsdir writes one jsonl log file per layer',
      epistemic: makeEpistemicMeta({ standing: 'claim', basis: 'reading docs' }),
    }, { now: T0 });

    await store.append(claimToRefute);
    await store.append(claimToPromote);

    // Refute the false claim with a real receipt
    const refutedPayload = refuteEpistemicRecord(
      claimToRefute,
      receipt('PRAGMA journal_mode returned wal', 'probe', T1),
      { rationale: 'probed live database' },
    );
    const refutedRec = makeRecord(refutedPayload, { id: 'sem-refuted-1', now: T1 });
    await store.append(refutedRec);

    // Promote the verified claim with a real receipt
    const promotedPayload = promoteClaimToGnosis(
      claimToPromote,
      receipt('inspected core/continuity/adapters/fsdir.js and observed episodic.jsonl', 'read', T1),
      { rationale: 'verified on disk' },
    );
    const promotedRec = makeRecord(promotedPayload, { id: 'sem-gnosis-1', now: T1 });
    await store.append(promotedRec);

    // Active view contains ONLY the superseding records — both original claims are retired
    const active = await store.list('semantic', { space: 'ops' });
    expect(active.map((r) => r.id).sort()).toEqual(['sem-gnosis-1', 'sem-refuted-1']);
    expect(standingOf(active.find((r) => r.id === 'sem-refuted-1'))).toBe('refuted');
    expect(standingOf(active.find((r) => r.id === 'sem-gnosis-1'))).toBe('gnosis');

    // History is NEVER deleted — original claims remain intact on disk with validTo stamped
    const refutedHist = await store.history('semantic', 'sem-claim-bad');
    expect(refutedHist).toHaveLength(1);
    expect(refutedHist[0].epistemic.standing).toBe('claim');

    const allWithRetired = await store.list('semantic', { space: 'ops', includeRetired: true });
    const retiredBad = allWithRetired.find((r) => r.id === 'sem-claim-bad');
    const retiredGood = allWithRetired.find((r) => r.id === 'sem-claim-good');
    expect(retiredBad.validTo).toBe(T1);
    expect(retiredGood.validTo).toBe(T1);
  });

  it('preserves 100% backward compatibility for legacy untagged episodes in consolidate()', async () => {
    const store = new FsDirAdapter(path.join(root, 'legacy-consolidate'));
    await store.append(makeRecord({ layer: 'episodic', content: 'natal chart ascendant midheaven birth coordinates' }, { now: T0 }));
    await store.append(makeRecord({ layer: 'episodic', content: 'natal chart ascendant angles from birth ceremony' }, { now: T0 }));

    const first = await consolidate(store, { summarize: detSummarize, now: T1 });
    expect(first.written).toHaveLength(1);
    expect('epistemic' in first.written[0]).toBe(false);
    expect(standingOf(first.written[0])).toBeNull();

    await store.append(makeRecord({ layer: 'episodic', content: 'natal chart ascendant sky sealed at birth' }, { now: T1 }));
    const evolved = await consolidate(store, { summarize: detSummarize, now: T2 });
    expect(evolved.written).toHaveLength(1);
    expect(evolved.written[0].supersedes).toBe(first.written[0].id);
    expect('epistemic' in evolved.written[0]).toBe(false);
  });
});
