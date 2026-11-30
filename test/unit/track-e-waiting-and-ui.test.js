import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { officeOfWaiting } from '../../backend/services/positions/position-map.js';
import { treasuryWaitingItems } from '../../backend/services/treasury/treasury-waiting.js';
import { addPendingDeposit } from '../../backend/services/umbrae-lp/lp-budget.js';
import { setGoal, readGoals } from '../../backend/services/umbrae-lp/lp-rewards.js';
import { KIND_LABEL } from '../../frontend/app/RelinkShell/waiting/waiting-view.js';
import { getRealmRoot, setRealmRoot } from '../../backend/services/user-realm.js';
import neumaWorkspace, { getWorkspacesRoot, setWorkspacesRoot } from '../../core/workspace/neuma-workspace.js';

const WALLET = '0x4444444444444444444444444444444444444444';

describe('Track E — Waiting Hub Routing & Desk UI (Rule 0 real tests)', () => {
  let tmp;
  let prevRealm;
  let prevWorkspaces;

  beforeEach(async () => {
    tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'track-e-'));
    prevRealm = getRealmRoot();
    prevWorkspaces = getWorkspacesRoot();
    setRealmRoot(path.join(tmp, 'realm'));
    setWorkspacesRoot(path.join(tmp, 'workspaces'));
  });

  afterEach(async () => {
    setWorkspacesRoot(prevWorkspaces);
    setRealmRoot(prevRealm);
    await fs.rm(tmp, { recursive: true, force: true });
  });

  it('routes CFO LP items, CSO threats/tripwires, CRO sales-email/email-plan, and CLO legal items to the right position hubs', () => {
    const holders = {};
    expect(officeOfWaiting({ kind: 'lp-deposit', who: null }, holders)).toBe('cfo');
    expect(officeOfWaiting({ kind: 'lp-reward', who: null }, holders)).toBe('cfo');
    expect(officeOfWaiting({ kind: 'security-threat', who: null }, holders)).toBe('cso');
    expect(officeOfWaiting({ kind: 'security-tripwire', who: null }, holders)).toBe('cso');
    expect(officeOfWaiting({ kind: 'sales-email', who: null }, holders)).toBe('cro');
    expect(officeOfWaiting({ kind: 'email-plan', who: null }, holders)).toBe('cro');
    expect(officeOfWaiting({ kind: 'legal-matter', who: null }, holders)).toBe('clo');
    expect(officeOfWaiting({ kind: 'legal-never-list', who: null }, holders)).toBe('clo');

    expect(KIND_LABEL['security-threat']).toBe('THREAT');
    expect(KIND_LABEL['security-tripwire']).toBe('TRIPWIRE');
    expect(KIND_LABEL['email-plan']).toBe('EMAIL PLAN');
    expect(KIND_LABEL['legal-matter']).toBe('LEGAL MATTER');
    expect(KIND_LABEL['legal-never-list']).toBe('NEVER-LIST');
  });

  it('targets wallet (where WalletAppLiquidity lives) for lp-deposit and lp-reward waiting items', async () => {
    const laneId = 'rugevil-lp';
    await neumaWorkspace.create(laneId);
    await addPendingDeposit(laneId, {
      action: { type: 'deposit', pool: '0x0000000000000000000000000000000000000001' },
      depositUsd: '250.00',
      reason: 'Base pool',
    });
    const created = await setGoal(laneId, { what: 'Local GPU', costUsd: 100, why: 'Self-hosted weights' });
    expect(created.ok).toBe(true);
    const rewardFile = path.join(neumaWorkspace._path(laneId), 'config', 'lp-rewards.json');
    const goals = await readGoals(laneId);
    goals[0].status = 'requested';
    goals[0].requestedAt = '2026-11-29T10:05:00.000Z';
    await neumaWorkspace._writeJSON(rewardFile, { goals });

    const items = await treasuryWaitingItems([{ neumaId: laneId }], WALLET, new Map([[laneId, 'Rugevil']]));
    const dep = items.find((i) => i.kind === 'lp-deposit');
    const rew = items.find((i) => i.kind === 'lp-reward');
    expect(dep?.where?.app).toBe('wallet');
    expect(rew?.where?.app).toBe('wallet');
  });
});
