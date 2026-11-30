// Rule-0 test for native house REO card `security-egress-posture`.
// Zero mocks — validates SHIPPED_CARDS via cardProblems() and runs the real native probe
// on a real temp realm with a real threat ledger.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, test, expect, beforeAll, afterAll } from 'vitest';
import { SHIPPED_CARDS } from '../../backend/services/reo/reo-store.js';
import { cardProblems } from '../../backend/services/reo/reo-shape.js';
import { NATIVE_PROBES } from '../../backend/services/reo/reo-probes.js';
import { threatLedgerFor } from '../../backend/services/security/threat-ledger.js';
import { getRealmRoot, setRealmRoot } from '../../backend/services/user-realm.js';

const OWNER = '0x2222222222222222222222222222222222222222';
let tmp = null;
let prevRealm = null;

beforeAll(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'reo-security-egress-'));
  prevRealm = getRealmRoot();
  setRealmRoot(tmp);
});

afterAll(async () => {
  setRealmRoot(prevRealm);
  if (tmp) await fs.rm(tmp, { recursive: true, force: true });
});

describe('native REO security-egress-posture card & probe', () => {
  test('SHIPPED_CARDS includes security-egress-posture and passes cardProblems()', () => {
    const card = SHIPPED_CARDS.find((c) => c.id === 'security-egress-posture');
    expect(card).toBeTruthy();
    expect(cardProblems(card)).toEqual([]);
    expect(typeof NATIVE_PROBES['security-egress-posture']).toBe('function');
  });

  test('probe flags unseated CSO and open critical threats honestly on real house stores', async () => {
    const ledger = await threatLedgerFor(OWNER);
    await ledger.ingest([{
      layer: 'hardware',
      source: 'network',
      externalId: 'net:test-critical',
      title: 'Simulated critical network anomaly for REO posture probe',
      severity: 'critical',
      summary: 'Test critical entry on temp realm ledger.',
    }]);
    const res = await NATIVE_PROBES['security-egress-posture'](OWNER);
    expect(res.of).toBe(6);
    expect(res.causes['cso:unseated']).toBe(1);
    expect(res.causes['threats:open-criticals']).toBe(1);
    expect(res.score).toBeGreaterThanOrEqual(0);
    expect(res.score).toBeLessThan(1);
  });
});
