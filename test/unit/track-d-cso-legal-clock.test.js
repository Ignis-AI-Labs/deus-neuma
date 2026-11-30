import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { isAutoHardGated } from '../../backend/services/protocol-guard.js';
import { GLOBAL_DEFAULTS, OBSERVATION_TOOLS } from '../../backend/services/tool-policy.js';
import { legalNeverListIntent } from '../../backend/services/intents/legal-never-list-act.js';
import { callLegalApi } from '../../backend/services/legal/legal-research-api.js';
import { webSettings } from '../../backend/services/web-settings.js';
import { securityToolsFor } from '../../backend/services/security/security-being-tools.js';
import { listDispatches } from '../../backend/services/staff/dispatch-store.js';
import { getRealmRoot, setRealmRoot } from '../../backend/services/user-realm.js';
import neumaWorkspace from '../../core/workspace/neuma-workspace.js';

const GUEST_WALLET = '0x9999999999999999999999999999999999999999';

describe('Track D — CSO, Legal & House Clock Hardening (Rule 0 real tests)', () => {
  let tmp;
  let prevRealm;
  let prevWorkspaces;
  let prevWebAccessPath;

  beforeEach(async () => {
    tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'track-d-'));
    prevRealm = getRealmRoot();
    prevWorkspaces = neumaWorkspace.workspacesRoot;
    prevWebAccessPath = process.env.NEUMA_WEB_ACCESS_PATH;
    process.env.NEUMA_WEB_ACCESS_PATH = path.join(tmp, 'web-access.json');
    setRealmRoot(path.join(tmp, 'realm'));
    neumaWorkspace.workspacesRoot = path.join(tmp, 'workspaces');
  });

  afterEach(async () => {
    if (prevWebAccessPath === undefined) delete process.env.NEUMA_WEB_ACCESS_PATH;
    else process.env.NEUMA_WEB_ACCESS_PATH = prevWebAccessPath;
    neumaWorkspace.workspacesRoot = prevWorkspaces;
    setRealmRoot(prevRealm);
    await fs.rm(tmp, { recursive: true, force: true });
  });

  it('hard-gates security.connection-off and sales.never-list in AUTO mode and registers new CSO read tools in allowed & OBSERVATION_TOOLS', () => {
    expect(isAutoHardGated('intents', 'security.connection-off')).toBe(true);
    expect(isAutoHardGated('intents', 'sales.never-list')).toBe(true);
    expect(GLOBAL_DEFAULTS.intents.requireApproval).toContain('security.connection-off');
    expect(GLOBAL_DEFAULTS.intents.requireApproval).toContain('security.file-fix');
    expect(GLOBAL_DEFAULTS.intents.allowed).toContain('legal.never-list-read');

    for (const toolName of ['security_network_map', 'security_network_history', 'security_hardware_health']) {
      expect(GLOBAL_DEFAULTS.security.allowed).toContain(toolName);
      expect(OBSERVATION_TOOLS.has(toolName)).toBe(true);
    }

    expect(legalNeverListIntent.policyToolFor({})).toBe('legal.never-list-read');
    expect(legalNeverListIntent.policyToolFor({ countries: [{ code: 'IR' }] })).toBe('legal.never-list');
  });

  it('blocks legal_research_api when Web Access is off (Air-Gap) and blocks secrets in outbound citation payloads', async () => {
    await webSettings.setEnabled(false);
    const airGapped = await callLegalApi({ api: 'congress', path: '/v3/bill' });
    expect(airGapped.ok).toBe(false);
    expect(airGapped.error).toMatch(/web access is switched off/i);

    await webSettings.setEnabled(true);
    const syntheticKey = ['sk', 'ant', 'api03', 'A'.repeat(44)].join('-');
    const leaked = await callLegalApi(
      { api: 'citations', text: `See ${syntheticKey} in brief` },
      { keyFor: () => 'fake-test-token' },
    );
    expect(leaked.ok).toBe(false);
    expect(leaked.error).toMatch(/secret|key|refused|blocked/i);
  });

  it('hides host-level CSO network/hardware tools from guest houses', async () => {
    const tools = await securityToolsFor({
      companion: { neumaId: 'guest-being' },
      walletAddress: GUEST_WALLET,
    });
    const names = tools.map((t) => t.name);
    expect(names).toContain('security_posture');
    expect(names).not.toContain('security_network_map');
    expect(names).not.toContain('security_network_history');
    expect(names).not.toContain('security_hardware_health');
  });

  it('preserves from and ackAt fields in listDispatches summaries', async () => {
    const laneId = 'optio-1';
    const dir = path.join(neumaWorkspace.pathFor(laneId), 'staff', 'dispatches');
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, 'd-1.json'), JSON.stringify({
      id: 'd-1',
      title: 'Check quarterly filing',
      from: laneId,
      to: 'praetor-1',
      status: 'ack',
      filedAt: '2026-11-29T10:00:00.000Z',
      ackAt: '2026-11-29T10:05:00.000Z',
      dueAt: '2026-11-30T10:00:00.000Z',
      note: '',
    }), 'utf8');

    const rows = await listDispatches(laneId);
    expect(rows).toHaveLength(1);
    expect(rows[0].from).toBe(laneId);
    expect(rows[0].ackAt).toBe('2026-11-29T10:05:00.000Z');
  });
});
