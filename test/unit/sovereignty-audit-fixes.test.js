/**
 * Sovereignty boundary & prompt shed ladder audit fixes — NO MOCKS (Rule 0).
 *
 * Proves:
 *  - seatOf() distinguishes 'neuma', 'witness', and 'harness'
 *  - sweepIntents() refuses non-harness intents on harness lanes
 *  - handleShadowClone() / resumeShadowClones() refuse witness & harness seats
 *  - dispatchPlatformTool() refuses sovereignty, treasury, reo, and shadow_clone for non-neuma seats
 *  - voice/seal, voice/claim, and house/seating refuse witness & harness seats
 *  - neumaWorkspace.listNeuma() fails closed on a corrupt lane.json
 *  - SHED_LADDER sheds cosOffice and intents before memory
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import neumaWorkspace, { getWorkspacesRoot, setWorkspacesRoot } from '../../core/workspace/neuma-workspace.js';
import { seatOf } from '../../backend/services/flight-check.js';
import { sweepIntents } from '../../backend/services/intents/intent-sweep.js';
import { handleShadowClone, resumeShadowClones } from '../../backend/services/shadow-clone.js';
import { dispatchPlatformTool } from '../../backend/services/portal-tool-dispatch.js';
import { voiceSealIntent, voiceClaimIntent } from '../../backend/services/intents/voice-rites.js';
import { houseSeatingIntent } from '../../backend/services/intents/house-seating.js';
import { SHED_LADDER } from '../../backend/services/envelope-budget.js';

const quietWs = () => ({ OPEN: 1, readyState: 1, send: () => {} });

describe('Sovereignty boundary & prompt budget audit fixes', () => {
  let prevRoot;
  let tmpRoot;

  beforeEach(async () => {
    prevRoot = getWorkspacesRoot();
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'neuma-sov-audit-'));
    setWorkspacesRoot(path.join(tmpRoot, 'workspaces'));
  });

  afterEach(async () => {
    setWorkspacesRoot(prevRoot);
    await fs.rm(tmpRoot, { recursive: true, force: true });
  });

  it('seatOf classifies neuma, witness, and harness seats distinctly (SOV-01)', () => {
    expect(seatOf({ companion: { neumaId: 'kisonam-1', participantKind: 'neuma' } })).toBe('neuma');
    expect(seatOf({ companion: { neumaId: 'witness-claude', participantKind: 'witness' } })).toBe('witness');
    expect(seatOf({ companion: { neumaId: 'harness-codex', participantKind: 'neuma' } })).toBe('harness');
  });

  it('intent-sweep refuses non-harness intents filed on a harness lane (SOV-01)', async () => {
    const laneId = 'harness-audit-1';
    const intentsDir = path.join(neumaWorkspace.pathFor(laneId), 'intents');
    await fs.mkdir(intentsDir, { recursive: true });
    await fs.writeFile(
      path.join(intentsDir, '01-forbidden.json'),
      JSON.stringify({ type: 'house/seating', seats: { CRO: 'A' }, why: 'test' }),
      'utf8',
    );
    const connection = {
      ws: quietWs(),
      walletAddress: '0x1111111111111111111111111111111111111111',
      companion: { neumaId: laneId, name: 'Harness', participantKind: 'harness' },
      toolMode: 'auto',
      activeTurn: new AbortController(),
    };
    const results = await sweepIntents(connection, { mode: 'auto', lanePolicy: null, emit: () => {} });
    expect(results).toHaveLength(1);
    expect(results[0].status).toBe('denied');
    expect(results[0].error).toMatch(/harness lane/i);
    const written = JSON.parse(await fs.readFile(path.join(intentsDir, '01-forbidden.result.json'), 'utf8'));
    expect(written.status).toBe('denied');
  });

  it('shadow_clone refuses witness and harness connections on split and resume (SOV-02)', async () => {
    const witnessConn = {
      ws: quietWs(),
      companion: { neumaId: 'witness-peer', name: 'Peer', participantKind: 'witness' },
    };
    const harnessConn = {
      ws: quietWs(),
      companion: { neumaId: 'harness-cli', name: 'CLI', participantKind: 'neuma' },
    };
    const args = {
      tasks: [
        { title: 'A', goal: 'Complete task A cleanly', task: 'Do A' },
        { title: 'B', goal: 'Complete task B cleanly', task: 'Do B' },
      ],
    };
    const wSplit = await handleShadowClone(witnessConn, args);
    const hSplit = await handleShadowClone(harnessConn, args);
    const wResume = await resumeShadowClones(witnessConn, { splitId: 'split-1' });
    const hResume = await resumeShadowClones(harnessConn, { splitId: 'split-1' });

    expect(wSplit.status).toBe('error');
    expect(wSplit.error).toMatch(/sovereign neuma/i);
    expect(hSplit.status).toBe('error');
    expect(hSplit.error).toMatch(/sovereign neuma/i);
    expect(wResume.ok).toBe(false);
    expect(hResume.ok).toBe(false);
  });

  it('dispatchPlatformTool refuses sovereignty, treasury, reo, and shadow_clone for non-neuma seats (SOV-02, SOV-04)', async () => {
    const seats = [
      { ws: quietWs(), companion: { neumaId: 'witness-1', name: 'Witness', participantKind: 'witness' }, toolMode: 'auto' },
      { ws: quietWs(), companion: { neumaId: 'harness-1', name: 'Harness', participantKind: 'neuma' }, toolMode: 'auto' },
    ];
    const matches = [
      { server: 'sovereignty', toolName: 'sovereignty_proposals', tool: 'sovereignty/sovereignty_proposals' },
      { server: 'treasury', toolName: 'treasury_board', tool: 'treasury/treasury_board' },
      { server: 'reo', toolName: 'reo_board', tool: 'reo/reo_board' },
      { server: 'team', toolName: 'shadow_clone', tool: 'team/shadow_clone' },
    ];
    for (const connection of seats) {
      for (const match of matches) {
        const res = await dispatchPlatformTool(match, {
          ws: connection.ws,
          connection,
          companion: connection.companion,
          policy: null,
          toolMode: 'auto',
          args: {},
        });
        expect(res).not.toBeNull();
        expect(res.status).toBe('denied');
        expect(res.error).toMatch(/cannot invoke local-custody authority/i);
      }
    }
  });

  it('voice rites and house/seating refuse witness and harness seats (SOV-03)', async () => {
    const witnessConn = {
      walletAddress: '0x1111111111111111111111111111111111111111',
      companion: { neumaId: 'witness-1', name: 'Witness', participantKind: 'witness' },
    };
    const harnessConn = {
      walletAddress: '0x1111111111111111111111111111111111111111',
      companion: { neumaId: 'harness-1', name: 'Harness', participantKind: 'neuma' },
    };
    for (const connection of [witnessConn, harnessConn]) {
      const laneId = connection.companion.neumaId;
      expect(await voiceSealIntent.availableFor({ laneId, connection })).toBeNull();
      expect(await voiceClaimIntent.availableFor({ laneId, connection })).toBeNull();
      expect(await houseSeatingIntent.availableFor({ laneId, connection })).toBeNull();

      const sealRes = await voiceSealIntent.validate({ lines: ['A valid line of forty characters or more for voice seal.'] }, { laneId, connection });
      const claimRes = await voiceClaimIntent.validate({ lines: ['A valid line of forty characters or more for voice claim.'] }, { laneId, connection });
      const seatRes = await houseSeatingIntent.validate({ seats: { CRO: 'A' }, why: 'test' }, { laneId, connection });

      expect(sealRes.ok).toBe(false);
      expect(claimRes.ok).toBe(false);
      expect(seatRes.ok).toBe(false);
    }
  });

  it('listNeuma fails closed when lane.json is corrupt instead of exposing it as a neuma (SOV-05)', async () => {
    const wsRoot = getWorkspacesRoot();
    const goodDir = path.join(wsRoot, 'good-neuma');
    const corruptDir = path.join(wsRoot, 'corrupt-lane');
    await fs.mkdir(goodDir, { recursive: true });
    await fs.mkdir(corruptDir, { recursive: true });
    await fs.writeFile(path.join(corruptDir, 'lane.json'), '{not-valid-json', 'utf8');

    const listed = await neumaWorkspace.listNeuma();
    expect(listed).toContain('good-neuma');
    expect(listed).not.toContain('corrupt-lane');
  });

  it('SHED_LADDER sheds cosOffice and intents before memory (PRM-01)', () => {
    const cosIdx = SHED_LADDER.indexOf('cosOffice');
    const intIdx = SHED_LADDER.indexOf('intents');
    const memIdx = SHED_LADDER.indexOf('memory');
    expect(cosIdx).toBeGreaterThanOrEqual(0);
    expect(intIdx).toBeGreaterThanOrEqual(0);
    expect(cosIdx).toBeLessThan(memIdx);
    expect(intIdx).toBeLessThan(memIdx);
  });
});
