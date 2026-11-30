// Real-disk regression proofs for P0 + P1 memory/continuity/epistemic fixes (Rule 0: zero mocks).
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import path from 'path';
import { createTempDir } from '../helpers/temp-fs.js';
import workspace, { getWorkspacesRoot, setWorkspacesRoot } from '../../core/workspace/neuma-workspace.js';
import {
  FsDirAdapter,
  WorkspaceAdapter,
  makeRecord,
  recallEpisodic,
  recentEpisodes,
  consolidate,
  recallSemantic,
  biography,
  recallProcedure,
  listProcedures,
  writeMindRecord,
  makeGnosisReceipt,
  refuteEpistemicRecord,
  standingOf,
  buildClosureSuccessor,
  buildClosureRollbackSuccessor,
} from '../../core/continuity/index.js';
import { episodeFromObservation, observationFromEpisode } from '../../core/continuity/integration/crystallize-bridge.js';
import { createBM25Index, bm25Search } from '../../core/memory/bm25-engine.js';
import { neumaRecall, buildDocs, observationToMemory } from '../../core/memory/neuma-recall.js';
import { supersedeMemory, retractMemory, mergeMemories, mintNoteRef } from '../../core/memory/memory-lifecycle.js';
import { deriveRelatedRefs } from '../../core/memory/memory-query.js';
import { rankGraphRecall } from '../../core/memory/recall-graph.js';
import { normalizeSpace } from '../../core/memory/space.js';
import { buildMemorySection } from '../../core/runtime/memory-section.js';

const T0 = '2026-10-20T12:00:00.000Z';
const T1 = '2026-10-20T12:05:00.000Z';
const T2 = '2026-10-20T12:10:00.000Z';

describe('memory audit P0/P1 regression suite — real disk, zero mocks', () => {
  let root;
  let prevRoot;
  let prevKey;
  let prevSource;

  beforeAll(async () => {
    prevRoot = getWorkspacesRoot();
    prevKey = process.env.DNA_ENCRYPTION_KEY;
    prevSource = process.env.NEUMA_RECALL_SOURCE;
    process.env.DNA_ENCRYPTION_KEY = 'memory-audit-p0-p1-test-key-32ch';
    root = await createTempDir('memory-audit-p0-p1');
    setWorkspacesRoot(path.join(root, 'workspaces'));
  });

  afterAll(() => {
    setWorkspacesRoot(prevRoot);
    if (prevKey === undefined) delete process.env.DNA_ENCRYPTION_KEY;
    else process.env.DNA_ENCRYPTION_KEY = prevKey;
    if (prevSource === undefined) delete process.env.NEUMA_RECALL_SOURCE;
    else process.env.NEUMA_RECALL_SOURCE = prevSource;
  });

  it('BM25 strips punctuation, preserves Unicode, and avoids Object.prototype NaN poisoning', () => {
    const idx = createBM25Index([
      { id: 'punct', text: 'PostgreSQL, Redis, and SQLite. Port 5432.' },
      { id: 'ctor', text: 'The class constructor initializes the DEK cache and __proto__ guard.' },
      { id: 'utf8', text: 'Accented words café, naïve, and résumé.' },
    ]);
    expect(bm25Search(idx, 'Redis SQLite 5432', 5).map((h) => h.id)).toEqual(['punct']);
    const ctorHits = bm25Search(idx, 'constructor DEK', 5);
    expect(ctorHits.map((h) => h.id)).toEqual(['ctor']);
    expect(Number.isFinite(ctorHits[0].score)).toBe(true);
    expect(bm25Search(idx, 'toString DEK', 5).map((h) => h.id)).toEqual(['ctor']);
    expect(bm25Search(idx, 'café naïve résumé', 5).map((h) => h.id)).toEqual(['utf8']);
  });

  it('excludes refuted records by default across episodic, semantic, and procedural layers (opt-in audit)', async () => {
    const store = new FsDirAdapter(path.join(root, 'refuted-layers'));
    const refuteReceipt = makeGnosisReceipt({ method: 'exec', observed: 'disproved by probe', verifiedAt: T1 });

    const epClaim = makeRecord({ layer: 'episodic', space: 'ops', content: 'legacy gateway runs on port 8080', epistemic: { standing: 'claim' } }, { now: T0 });
    const epRefuted = makeRecord(refuteEpistemicRecord(epClaim, refuteReceipt), { now: T1 });
    await store.append(epClaim);
    await store.append(epRefuted);

    const semClaim = makeRecord({ layer: 'semantic', space: 'ops', content: 'legacy gateway runs on port 8080', epistemic: { standing: 'claim' } }, { now: T0 });
    const semRefuted = makeRecord(refuteEpistemicRecord(semClaim, refuteReceipt), { now: T1 });
    await store.append(semClaim);
    await store.append(semRefuted);

    const procClaim = makeRecord({ layer: 'procedural', space: 'ops', content: 'restart legacy gateway on port 8080', epistemic: { standing: 'claim' } }, { now: T0 });
    const procRefuted = makeRecord(refuteEpistemicRecord(procClaim, refuteReceipt), { now: T1 });
    await store.append(procClaim);
    await store.append(procRefuted);

    expect(await recallEpisodic(store, 'legacy gateway port 8080', { space: 'ops' })).toEqual([]);
    expect(await recentEpisodes(store, { space: 'ops' })).toEqual([]);
    expect(await recallSemantic(store, 'legacy gateway port 8080', { space: 'ops' })).toEqual([]);
    expect(await biography(store, { space: 'ops' })).toEqual([]);
    expect(await recallProcedure(store, 'restart legacy gateway 8080', { space: 'ops' })).toEqual([]);
    expect(await listProcedures(store, { space: 'ops' })).toEqual([]);

    expect((await recallEpisodic(store, 'legacy gateway port 8080', { space: 'ops', includeRefuted: true }))).toHaveLength(1);
    expect((await recentEpisodes(store, { space: 'ops', includeRefuted: true }))).toHaveLength(1);
    expect((await recallSemantic(store, 'legacy gateway port 8080', { space: 'ops', includeRefuted: true }))).toHaveLength(1);
    expect((await biography(store, { space: 'ops', includeRefuted: true }))).toHaveLength(1);
    expect((await recallProcedure(store, 'restart legacy gateway 8080', { space: 'ops', includeRefuted: true }))).toHaveLength(1);
    expect((await listProcedures(store, { space: 'ops', includeRefuted: true }))).toHaveLength(1);
  });

  it('bridge preserves epistemic metadata, marks refuted invalid, and avoids blank plain-string episodes', () => {
    const receipt = makeGnosisReceipt({ method: 'read', observed: 'verified config', verifiedAt: T0 });
    const gnosisEp = makeRecord({
      layer: 'episodic',
      space: 'ops',
      content: 'Plain string continuity episode on port 5433.',
      epistemic: { standing: 'gnosis', receipt },
    }, { now: T0 });
    const obs = observationFromEpisode(gnosisEp);
    expect(obs.type).toBe('note');
    expect(obs.epistemic?.standing).toBe('gnosis');
    expect(observationToMemory(obs)).toContain('port 5433');
    expect(observationToMemory({ type: 'exchange', content: 'fallback content' })).toBe('fallback content');
    expect(episodeFromObservation(obs).epistemic?.standing).toBe('gnosis');

    const refutedEp = makeRecord({
      layer: 'episodic',
      space: 'ops',
      content: 'Disproved claim.',
      epistemic: { standing: 'refuted', receipt },
    }, { now: T1 });
    const refutedObs = observationFromEpisode(refutedEp);
    expect(Boolean(refutedObs.invalidatedAt)).toBe(true);
    expect(refutedObs.lifecycle).toBe('refuted');
  });

  it('relation-closure preserves prior.epistemic on both closure and rollback successors', () => {
    const receipt = makeGnosisReceipt({ method: 'exec', observed: 'verified host', verifiedAt: T0 });
    const prior = makeRecord({
      layer: 'episodic',
      space: 'ops',
      content: 'Primary db host',
      relations: [
        { type: 'hosted_on', targetId: 'db-01', validFrom: T0, validTo: null },
        { type: 'hosted_on', targetId: 'db-02', validFrom: T0, validTo: null },
      ],
      epistemic: { standing: 'gnosis', receipt },
    }, { now: T0 });
    const closure = buildClosureSuccessor(prior, {
      id: 'p1', approvalId: 'a1', subjectDomain: 'objective-relation',
      operation: 'retain-target', relationType: 'hosted_on',
      expectedTargetIds: ['db-01', 'db-02'], targetId: 'db-01',
    }, T1);
    expect(standingOf(closure)).toBe('gnosis');
    const rollback = buildClosureRollbackSuccessor(prior, closure, {
      id: 'rb1', approvalId: 'a2', subjectDomain: 'objective-relation',
      operation: 'reassert-prior', priorRecordId: prior.id,
      closureSuccessorId: closure.id, closureProposalId: 'p1',
    }, T2);
    expect(standingOf(rollback)).toBe('gnosis');
  });

  it('supersedeMemory & mergeMemories preserve space, recall-graph picks up supersession edge, and deriveRelatedRefs matches space id', async () => {
    const neumaId = 'audit-lifecycle';
    await workspace.create(neumaId);
    const alpha = normalizeSpace({ id: 'proj-alpha', kind: 'project', label: 'Alpha' });
    const obs1 = await workspace.addObservation(neumaId, {
      type: 'self-note', content: 'Alpha port 9104', space: alpha, memoryRef: mintNoteRef('Alpha port 9104'),
    });
    const sup = await supersedeMemory({
      neumaId, ref: obs1.memoryRef, content: 'Alpha port 9105', kind: 'fact',
    }, { workspace });
    expect(sup.ok).toBe(true);
    const allAfterSup = await workspace.listObservations(neumaId);
    const replacement = allAfterSup.find((o) => o.id === sup.id);
    expect(normalizeSpace(replacement.space).id).toBe('proj-alpha');

    const graph = rankGraphRecall({
      docs: buildDocs(allAfterSup),
      anchorIds: [obs1.id],
    }, { space: { id: 'proj-alpha' } });
    expect(graph.results.some((r) => r.id === sup.id)).toBe(true);

    const obs2 = await workspace.addObservation(neumaId, {
      type: 'self-note', content: 'Alpha second note', space: alpha, memoryRef: mintNoteRef('Alpha second note'),
    });
    const merged = await mergeMemories({
      neumaId, refs: [sup.ref, obs2.memoryRef], content: 'Alpha merged note', kind: 'fact',
    }, { workspace });
    expect(merged.ok).toBe(true);
    const allAfterMerge = await workspace.listObservations(neumaId);
    expect(normalizeSpace(allAfterMerge.find((o) => o.id === merged.id).space).id).toBe('proj-alpha');

    const relDocs = buildDocs([
      { id: 'r1', content: 'a', space: alpha, occurredAt: T0, recordedAt: T0, anchor: { v: 1, sessionId: 's1', span: { fromTs: T0, userSha8: '11111111' } } },
      { id: 'r2', content: 'b', space: alpha, occurredAt: T1, recordedAt: T1, anchor: { v: 1, sessionId: 's2', span: { fromTs: T1, userSha8: '22222222' } } },
    ]);
    expect(deriveRelatedRefs({ sessionId: 's1', epochMs: Date.parse(T0), sha8: '11111111', docs: relDocs, communities: [] })).toHaveLength(1);
  });

  it('isolates spaces in mind-store reinforcement and unscoped consolidate()', async () => {
    const mindStore = new FsDirAdapter(path.join(root, 'mind-space'));
    await writeMindRecord(mindStore, { phrase: 'deployment pipeline needs faster caching', kind: 'trace', space: 'proj-alpha', source: { kind: 'residue' } }, { now: T0 });
    const betaRes = await writeMindRecord(mindStore, { phrase: 'deployment pipeline needs faster caching urgently', kind: 'trace', space: 'proj-beta', source: { kind: 'residue' } }, { now: T1 });
    expect(betaRes.reinforced).toBeNull();
    expect(betaRes.record.space).toBe('proj-beta');

    const semStore = new FsDirAdapter(path.join(root, 'cons-space'));
    await semStore.append(makeRecord({ layer: 'episodic', space: 'proj-alpha', content: 'rust telemetry ring buffer collector' }));
    await semStore.append(makeRecord({ layer: 'episodic', space: 'proj-beta', content: 'rust telemetry ring buffer collector' }));
    const unscoped = await consolidate(semStore, { summarize: async (s) => s.join(' / ') });
    expect(unscoped.written).toHaveLength(0);
  });

  it('continuity _storeStamp sees direct appends without invalidate, compact() skips retracted, and buildMemorySection formats epistemic channels', async () => {
    const neumaId = 'audit-recall-cache';
    await workspace.create(neumaId);
    const adapter = new WorkspaceAdapter(neumaId, { workspace });
    const receipt = makeGnosisReceipt({ method: 'exec', observed: 'verified 5433', verifiedAt: T0 });
    await adapter.append(makeRecord({ layer: 'episodic', space: 'ops', content: 'Postgres listens on 5433', epistemic: { standing: 'gnosis', receipt } }, { now: T0 }));

    process.env.NEUMA_RECALL_SOURCE = 'continuity';
    neumaRecall.invalidate(neumaId);
    const first = await neumaRecall.getRelevantMemories(neumaId, 'Postgres 5433', { space: { id: 'ops' } });
    expect(first).toHaveLength(1);
    expect(first[0].epistemic?.standing).toBe('gnosis');

    await adapter.append(makeRecord({ layer: 'episodic', space: 'ops', content: 'Direct canary ZYGMUNT-42' }, { now: T1 }));
    const second = await neumaRecall.getRelevantMemories(neumaId, 'ZYGMUNT-42', { space: { id: 'ops' } });
    expect(second).toHaveLength(1);
    delete process.env.NEUMA_RECALL_SOURCE;

    const kept = await workspace.addObservation(neumaId, { type: 'self-note', content: 'quantum annealing qubit calibration', memoryRef: mintNoteRef('q1') });
    const ret = await workspace.addObservation(neumaId, { type: 'self-note', content: 'quantum annealing qubit calibration retracted', memoryRef: mintNoteRef('q2') });
    await retractMemory({ neumaId, ref: ret.memoryRef, reason: 'disproven' }, { workspace });
    const communities = await neumaRecall.compact(neumaId);
    expect(communities.some((c) => c.memberIds.includes(ret.id))).toBe(false);
    expect(kept.id).toBeTruthy();

    const epistemicSection = buildMemorySection({
      relevantMemories: [
        { memory: 'Port 5433 verified', epistemic: { standing: 'gnosis', receipt } },
        { memory: 'Feels calm', epistemic: { standing: 'subjective' } },
      ],
    });
    expect(epistemicSection).toContain('## VERIFIED KNOWLEDGE (GNOSIS)');
    expect(epistemicSection).toContain('## SUBJECTIVE / PERSPECTIVE');

    const untaggedSection = buildMemorySection({ relevantMemories: [{ memory: 'Plain memory' }] });
    expect(untaggedSection).toContain('Relevant memories from past interactions:');
    expect(untaggedSection).not.toContain('VERIFIED KNOWLEDGE');
  });

  it('compactSession propagates space, deduplicates already-crystallized exchanges, and bounds extractive priorWords', async () => {
    const neumaId = 'audit-compact';
    const sid = 'sess-alpha';
    await workspace.create(neumaId);
    const alpha = normalizeSpace({ id: 'proj-alpha', kind: 'project', label: 'Alpha' });
    const ts0 = '2026-10-01T10:00:00.000Z';
    const u0 = 'We decided to switch proj-alpha queue to NATS JetStream under ticket OPS-4421.';
    const a0 = 'Agreed, switching proj-alpha queue to NATS JetStream under OPS-4421.';
    await workspace.appendMessage(neumaId, sid, { role: 'user', content: u0, timestamp: ts0 });
    await workspace.appendMessage(neumaId, sid, { role: 'assistant', content: a0, timestamp: '2026-10-01T10:01:00.000Z' });
    await workspace.addObservation(neumaId, {
      type: 'exchange', userMessage: u0, response: a0, significance: 0.85, space: alpha, occurredAt: ts0,
    });
    await workspace.appendMessage(neumaId, sid, { role: 'user', content: 'From now on, always run local validation before opening any PR for proj-alpha.', timestamp: '2026-10-01T10:02:00.000Z' });
    await workspace.appendMessage(neumaId, sid, { role: 'assistant', content: 'Understood. I will always run local validation before opening any PR.', timestamp: '2026-10-01T10:03:00.000Z' });
    for (let i = 0; i < 20; i += 1) {
      await workspace.appendMessage(neumaId, sid, { role: 'user', content: `Turn ${i}: check baseline template.` });
      await workspace.appendMessage(neumaId, sid, { role: 'assistant', content: `Turn ${i}: matches baseline template.` });
    }
    expect(await workspace.compactSession(neumaId, sid, { threshold: 30, keepRecent: 20, space: alpha })).toBe(true);
    const obs = await workspace.listObservations(neumaId);
    expect(obs.filter((o) => (o.userMessage || '').includes('OPS-4421'))).toHaveLength(1);
    const forced = obs.filter((o) => o.source === 'force-crystallize-on-compact');
    expect(forced.length).toBeGreaterThanOrEqual(1);
    expect(forced.every((o) => normalizeSpace(o.space).id === 'proj-alpha')).toBe(true);

    const lengths = [];
    for (let r = 0; r < 4; r += 1) {
      for (let j = 0; j < 14; j += 1) {
        await workspace.appendMessage(neumaId, sid, { role: 'user', content: `Round ${r} msg ${j}: telemetry collector pipeline metrics.` });
        await workspace.appendMessage(neumaId, sid, { role: 'assistant', content: `Round ${r} reply ${j}: noted telemetry collector pipeline metrics.` });
      }
      await workspace.compactSession(neumaId, sid, { threshold: 30, keepRecent: 20, space: alpha });
      const rows = await workspace.readSession(neumaId, sid);
      lengths.push(rows[0].content.length);
    }
    expect(Math.max(...lengths)).toBeLessThan(1600);
    expect(lengths[3] - lengths[1]).toBeLessThan(100);
  });
});
