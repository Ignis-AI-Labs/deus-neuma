import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHouseSeat } from '../../backend/services/house-office-seat.js';
import { createCosDesignation } from '../../backend/services/staff/cos-designation.js';
import { createChannelBindings, canNeumaPost } from '../../backend/services/social/channel-bindings.js';
import { canSendStaged } from '../../backend/services/sector-crew.js';
import { preflightRows, preflightClear } from '../../backend/services/marketing/mandate/mandate-preflight.js';
import { LOCAL_ONLY_ROUTES } from '../../backend/services/remote/wire.js';
import { lpOffered } from '../../backend/services/intents/lp-acts.js';
import { walletSendIntent } from '../../backend/services/intents/wallet-send.js';
import { holderCandidates, holderStanding } from '../../frontend/app/RelinkShell/platform-standing.js';
import { getRealmRoot, setRealmRoot } from '../../backend/services/user-realm.js';

const WALLET = '0x1111111111111111111111111111111111111111';

describe('Track A — Sovereignty & Remote Access Control (Rule 0 real tests)', () => {
  let tmp;
  let prevRealmRoot;

  beforeEach(async () => {
    tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'track-a-sov-'));
    prevRealmRoot = getRealmRoot();
    setRealmRoot(path.join(tmp, 'realm'));
  });

  afterEach(async () => {
    setRealmRoot(prevRealmRoot);
    await fs.rm(tmp, { recursive: true, force: true });
  });

  it('rejects both witness and harness lanes across createHouseSeat and cosDesignation', async () => {
    const cmo = createHouseSeat({ office: 'cmo', title: 'CMO' });
    await expect(cmo.designate(WALLET, 'witness-claude-code-Claude')).rejects.toThrow(/witness lane/i);
    await expect(cmo.designate(WALLET, 'harness-deadbeef')).rejects.toThrow(/worker of this house/i);
    expect(await cmo.holds(WALLET, 'witness-claude-code-Claude')).toBe(false);
    expect(await cmo.holds(WALLET, 'harness-deadbeef')).toBe(false);

    const cos = createCosDesignation({ legacy: path.join(tmp, 'legacy-cos.json') });
    await expect(cos.designate(WALLET, 'witness-claude-code-Claude')).rejects.toThrow(/witness lane/i);
    await expect(cos.designate(WALLET, 'harness-deadbeef')).rejects.toThrow(/worker of this house/i);
    expect(await cos.holds(WALLET, 'witness-claude-code-Claude')).toBe(false);
    expect(await cos.holds(WALLET, 'harness-deadbeef')).toBe(false);
  });

  it('rejects witness and harness custody in channelBindings, canNeumaPost, and canSendStaged', async () => {
    const store = createChannelBindings({ path: path.join(tmp, 'bindings.json'), isValidId: () => true });
    await expect(store.bind('x-1', { neumaId: 'witness-claude-code-Claude', boundBy: WALLET }))
      .rejects.toThrow(/cannot hold account custody/i);
    await expect(store.bind('x-1', { neumaId: 'harness-a1b2c3d4', boundBy: WALLET }))
      .rejects.toThrow(/cannot hold account custody/i);

    const fakeBindings = {
      'x-1': { neumaId: 'witness-claude-code-Claude' },
      'x-2': { neumaId: 'harness-a1b2c3d4' },
      'x-3': { neumaId: 'sovereign-rugevil' },
    };
    expect(canNeumaPost(fakeBindings, 'x-1', 'witness-claude-code-Claude')).toBe(false);
    expect(canNeumaPost(fakeBindings, 'x-2', 'harness-a1b2c3d4')).toBe(false);
    expect(canNeumaPost(fakeBindings, 'x-3', 'sovereign-rugevil')).toBe(true);

    const crew = {
      'x-1': { members: [{ neumaId: 'witness-claude-code-Claude', kind: 'witness' }] },
      'x-3': { members: [{ neumaId: 'witness-claude-code-Claude', kind: 'witness' }] },
    };
    // Witness may draft as crew when holder is sovereign (x-3), never when holder is a witness (x-1)
    expect(canSendStaged(crew, fakeBindings, 'x-1', 'witness-claude-code-Claude')).toBe(false);
    expect(canSendStaged(crew, fakeBindings, 'x-3', 'witness-claude-code-Claude')).toBe(true);
  });

  it('fails mandate preflight if a witness or harness lane sits in CMO', () => {
    const base = {
      chosen: ['x-1'],
      check: { ok: true, report: { accounts: [{ id: 'x-1', status: 'clear' }] } },
      security: { catches: true, ledger: { ok: true } },
      legal: { ok: true, catches: true, needed: false },
      standing: 'none',
      openHolds: 0,
    };
    const witnessRows = preflightRows({ ...base, seat: { laneId: 'witness-claude-code-Claude', name: 'Claude' } });
    expect(preflightClear(witnessRows)).toBe(false);
    expect(witnessRows[0].ok).toBe(false);

    const harnessRows = preflightRows({ ...base, seat: { laneId: 'harness-12345678', name: 'Worker' } });
    expect(preflightClear(harnessRows)).toBe(false);
    expect(harnessRows[0].ok).toBe(false);
  });

  it('denies LP and wallet/send intents for harness lanes as well as witnesses', async () => {
    const harnessConn = { companion: { neumaId: 'harness-12345678' }, walletAddress: WALLET };
    expect(await lpOffered({ laneId: 'harness-12345678', connection: harnessConn })).toBeNull();
    const res = await walletSendIntent.validate({ to: WALLET, value: 0.01 }, { connection: harnessConn });
    expect(res.ok).toBe(false);
    expect(res.status).toBe('denied');
  });

  it('excludes witnesses from platform holderCandidates and autoBind', () => {
    const roster = [
      { neumaId: 'witness-claude-code-Claude', name: 'Claude', participantKind: 'witness', title: 'CMO' },
      { neumaId: 'sovereign-echo', name: 'Echo', participantKind: 'neuma', title: 'Herald' },
    ];
    const offered = holderCandidates({
      roster,
      cmoLaneId: 'witness-claude-code-Claude',
      crew: [{ neumaId: 'witness-claude-code-Claude' }, { neumaId: 'sovereign-echo' }],
    });
    expect(offered.map((o) => o.neumaId)).toEqual(['sovereign-echo']);

    const standing = holderStanding({
      channel: { configured: true, binding: null },
      roster,
      cmoLaneId: 'witness-claude-code-Claude',
      crew: [{ neumaId: 'witness-claude-code-Claude' }],
      released: false,
    });
    expect(standing.autoBind).toBeNull();
    expect(standing.state).toBe('no-seat');
  });

  it('locks linkedin OAuth connect, social bindings, and all 7 house seat routes to local desk scope', () => {
    const has = (method, route) => LOCAL_ONLY_ROUTES.some(([m, r]) => m === method && r === route);
    expect(has('post', '/api/v1/social-channels/:channel(youtube|tiktok|linkedin)/connect')).toBe(true);
    expect(has('get', '/api/v1/social-channels/:channel(youtube|tiktok|linkedin)/connect')).toBe(true);
    expect(has('delete', '/api/v1/social-channels/:channel(youtube|tiktok|linkedin)/connect')).toBe(true);
    expect(has('put', '/api/v1/social-channels/:channelId/binding')).toBe(true);
    expect(has('put', '/api/v1/social-channels/accounts/:accountId/binding')).toBe(true);
    for (const seat of ['/api/v1/staff/seat', '/api/v1/cso/seat', '/api/v1/legal/seat', '/api/v1/campaigns/cmo', '/api/v1/treasury/seat', '/api/v1/revenue/seat', '/api/v1/accounts/seat']) {
      expect(has('put', seat)).toBe(true);
      expect(has('delete', seat)).toBe(true);
    }
  });
});
