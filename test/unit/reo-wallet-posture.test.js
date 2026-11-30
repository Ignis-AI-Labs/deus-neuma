import { describe, test, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import neumaWorkspace from '../../core/workspace/neuma-workspace.js';
import { SHIPPED_CARDS } from '../../backend/services/reo/reo-store.js';
import { NATIVE_PROBES } from '../../backend/services/reo/reo-probes.js';
import { cardProblems } from '../../backend/services/reo/reo-shape.js';

const OWNER = '0x1111111111111111111111111111111111111111';

describe('native REO wallet-posture card & probe', () => {
  let tmp;
  let priorRoot;

  beforeEach(async () => {
    priorRoot = neumaWorkspace.root;
    tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'reo-wallet-posture-'));
    neumaWorkspace.root = path.join(tmp, 'workspaces');
    await fs.mkdir(neumaWorkspace.root, { recursive: true });
  });

  afterEach(async () => {
    neumaWorkspace.root = priorRoot;
    await fs.rm(tmp, { recursive: true, force: true });
  });

  test('SHIPPED_CARDS includes wallet-posture and passes cardProblems()', () => {
    const card = SHIPPED_CARDS.find((c) => c.id === 'wallet-posture');
    expect(card).toBeTruthy();
    expect(cardProblems(card)).toEqual([]);
    expect(typeof NATIVE_PROBES['wallet-posture']).toBe('function');
  });

  test('clean house scores 1.0 with zero causes', async () => {
    const lane = path.join(neumaWorkspace.root, 'hale');
    await fs.mkdir(path.join(lane, 'keys'), { recursive: true, mode: 0o700 });
    await fs.chmod(path.join(lane, 'keys'), 0o700);
    await fs.writeFile(path.join(lane, 'owner.json'), JSON.stringify({ wallet: OWNER, claimedAt: 1 }));
    const res = await NATIVE_PROBES['wallet-posture'](OWNER);
    expect(res.score).toBe(1);
    expect(res.causes).toEqual({});
    expect(res.of).toBeGreaterThanOrEqual(3);
  });

  test('flags phantom 0x workspace, MONEY_OUT ALWAYS policy, and loose keys/ mode', async () => {
    await fs.mkdir(path.join(neumaWorkspace.root, '0x2222222222222222222222222222222222222222'), { recursive: true });
    const lane = path.join(neumaWorkspace.root, 'hale');
    await fs.mkdir(path.join(lane, 'keys'), { recursive: true });
    await fs.mkdir(path.join(lane, 'config'), { recursive: true });
    await fs.chmod(path.join(lane, 'keys'), 0o755);
    await fs.writeFile(path.join(lane, 'owner.json'), JSON.stringify({ wallet: OWNER, claimedAt: 1 }));
    await neumaWorkspace._writeJSON(path.join(lane, 'config', 'policy.json'), {
      allowedTools: { intents: ['wallet.send'] },
    });

    const res = await NATIVE_PROBES['wallet-posture'](OWNER);
    expect(res.score).toBeLessThan(1);
    expect(res.causes['phantom:0x-workspace']).toBe(1);
    expect(res.causes['policy:money-out-always']).toBe(1);
    expect(res.causes['perms:keys-group-other']).toBe(1);
  });
});
