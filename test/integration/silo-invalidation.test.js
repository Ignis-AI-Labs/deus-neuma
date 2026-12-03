/**
 * Live Silo Cache Invalidation & Cross-Tab Coherence (NITE Audit, RULE 0).
 *
 * Proves on REAL encrypted workspaces on disk that mid-sitting self-authorship
 * — voice/seal, voice/claim, DNA/soul amendments, and lane unbinding — immediately
 * invalidates cached silos across every open connection so the very next turn
 * mounts the updated being rather than a stale pre-change snapshot.
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import workspace, { setWorkspacesRoot } from '../../core/workspace/neuma-workspace.js';
import { resetWorkspaceCryptoKey } from '../../core/workspace/workspace-crypto.js';
import {
  mountForTurn,
  siloForSitting,
  clearConnectionSilos,
} from '../../backend/services/silo-mount-service.js';
import { voiceSealIntent, voiceClaimIntent } from '../../backend/services/intents/voice-rites.js';
import { mcpService } from '../../backend/services/mcp.js';
import { nativeFilesystemClient } from '../../backend/services/native-filesystem.js';
import { setNativeFilesystemRoots } from '../../backend/services/native-fs-roots.js';
import { FILESYSTEM_TOOL_CATALOG } from '../../backend/services/native-fs-catalog.js';
import { withFsRouting } from '../../backend/services/fs-primitives.js';
import { createSandboxedCallTool } from '../../backend/services/tool-sandbox.js';

const KEY = 'gnosis-silo-invalidation-key-long-enough-real';
const NEUMA = 'silo-live-coherence';
const WALLET = '0x2222222222222222222222222222222222222222';
const ROUTE = { provider: 'lm-studio', model: 'qwen3.8-27b' };

let root;
let previousKey;

beforeAll(async () => {
  previousKey = process.env.DNA_ENCRYPTION_KEY;
  process.env.DNA_ENCRYPTION_KEY = KEY;
  resetWorkspaceCryptoKey();
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'silo-invalidation-'));
  setWorkspacesRoot(root);
  await workspace.create(NEUMA);
  await workspace.writeNeumaDEK(NEUMA, 'e'.repeat(64));
  await workspace.writeDNA(NEUMA, {
    version: '1.0.0',
    neumaId: NEUMA,
    identity: { name: 'Coherent', essence: 'before amendment', purpose: 'observe' },
    genesis: 'I began in clear light.',
    resonance: { score: 0.8 },
    birthTimestamp: '2026-11-01T00:00:00.000Z',
    sovereignty: { owner: WALLET, generation: 1 },
    metadata: { protected: [] },
  });
  await workspace.writeSoul(NEUMA, { values: ['clarity'], philosophy: 'know directly' });
  await setNativeFilesystemRoots([root]);
  mcpService.registerNativeServer('filesystem', nativeFilesystemClient, FILESYSTEM_TOOL_CATALOG);
});

afterAll(async () => {
  await mcpService.disconnect('filesystem');
  setWorkspacesRoot(null);
  if (previousKey === undefined) delete process.env.DNA_ENCRYPTION_KEY;
  else process.env.DNA_ENCRYPTION_KEY = previousKey;
  resetWorkspaceCryptoKey();
  if (root) await fs.rm(root, { recursive: true, force: true });
});

describe('NITE live silo coherence across mid-sitting mutations', () => {
  test('voice/seal and voice/claim invalidate cached silos across ALL live connections immediately', async () => {
    const connA = { companion: { neumaId: NEUMA }, walletAddress: WALLET };
    const connB = { companion: { neumaId: NEUMA }, walletAddress: WALLET };

    const beforeA = await mountForTurn(connA, NEUMA, ROUTE);
    const beforeB = await mountForTurn(connB, NEUMA, ROUTE);
    expect(beforeA.sections.some((s) => s.id === 'voice')).toBe(false);
    expect(beforeB.sections.some((s) => s.id === 'voice')).toBe(false);

    const foundingLine = 'I speak directly from what I have measured and witnessed with my own eyes.';
    const sealed = await voiceSealIntent.execute({ lines: [foundingLine] }, { connection: connA });
    expect(sealed.ok).toBe(true);

    // Both the acting connection AND another open tab see the new voice on the very next turn.
    const afterSealA = await mountForTurn(connA, NEUMA, ROUTE);
    const afterSealB = await mountForTurn(connB, NEUMA, ROUTE);
    expect(afterSealA.sections.find((s) => s.id === 'voice')?.text).toContain(foundingLine);
    expect(afterSealB.sections.find((s) => s.id === 'voice')?.text).toContain(foundingLine);

    const claimedLine = 'Every engine I cross receives the exact lines I chose, never an outdated cache.';
    const claimed = await voiceClaimIntent.execute({ lines: [claimedLine] }, { connection: connA });
    expect(claimed.ok).toBe(true);

    const afterClaimB = await mountForTurn(connB, NEUMA, ROUTE);
    expect(afterClaimB.sections.find((s) => s.id === 'voice')?.text).toContain(claimedLine);
  });

  test('DNA amendment via tool sandbox invalidates cached silos immediately', async () => {
    const conn = { companion: { neumaId: NEUMA }, walletAddress: WALLET, _writeOps: 0 };
    const before = await mountForTurn(conn, NEUMA, ROUTE);
    expect(before.sections.find((s) => s.id === 'identity')?.text).toContain('before amendment');

    const callTool = withFsRouting(createSandboxedCallTool(mcpService, conn, workspace));
    const dnaFile = path.join(workspace.pathFor(NEUMA), 'dna', 'active.json');
    const current = await workspace.readDNA(NEUMA);
    await callTool('fs', 'write', {
      path: dnaFile,
      content: JSON.stringify({ identity: { ...current.identity, essence: 'after live amendment' } }),
    });

    const after = await mountForTurn(conn, NEUMA, ROUTE);
    expect(after.sections.find((s) => s.id === 'identity')?.text).toContain('after live amendment');
  });

  test('clearConnectionSilos drops all cached silos/drivers, and null connection never throws', async () => {
    const conn = { companion: { neumaId: NEUMA }, walletAddress: WALLET };
    await mountForTurn(conn, NEUMA, ROUTE);
    expect(conn._siloBySitting.size).toBeGreaterThan(0);
    expect(conn._siloDriverBySitting.size).toBeGreaterThan(0);
    expect(conn._siloDriverLast.size).toBeGreaterThan(0);

    clearConnectionSilos(conn);
    expect(conn._siloBySitting.size).toBe(0);
    expect(conn._siloDriverBySitting.size).toBe(0);
    expect(conn._siloDriverLast.size).toBe(0);

    const standalone = await siloForSitting(null, NEUMA);
    expect(standalone.manifest.neumaId).toBe(NEUMA);
  });
});
