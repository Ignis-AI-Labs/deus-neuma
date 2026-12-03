/**
 * THE OPTIO DISPATCH GATE, house by house (RULE 0) — the real team/run intent
 * through the real sweep on the team-intent kit (real WS pair, real harness,
 * the member conduit scripted through the intent module's declared seams).
 * Each house seats its own Optio (Design note, 2026-10-16: […]): a
 * seated Optio gates every other lane of ITS house, never another house's,
 * and a house with no Optio of its own runs ungated.
 *
 * Lifted out of team-run-tool.test.js, whose live suite rides the serial
 * substrate lane — the gate needs no substrate, so its proof stands in the
 * hermetic suite.
 */
import { describe, test, expect, beforeAll, afterAll } from 'vitest';
import path from 'path';
import { neumaWorkspace } from '../../core/index.js';
import { cosDesignation } from '../../backend/services/staff/cos-designation.js';
import { liveRunsFor } from '../../backend/services/team-run-live.js';
import { createTeamIntentKit } from '../helpers/team-intent-kit.js';
import { handlePlanSubmit } from '../../backend/services/plan-mode.js';
import { resolvePlanApproval, rehydrateApprovedPlan } from '../../backend/services/team-plan.js';
import fs from 'fs/promises';
import { existsSync } from 'fs';
import { createTempDir } from '../helpers/temp-fs.js';
import { laneStateWriteReason } from '../../backend/services/tool-sandbox.js';

describe('the Optio dispatch gate — one seat per house (real WS + real harness, gnosis)', () => {
  const kit = createTeamIntentKit('team-run-gate');
  const { freshConnection, fileRun, runIntent, report, untilClient, log: clientLog } = kit;
  beforeAll(() => kit.open(), 60000);
  afterAll(() => kit.close());

  // Each house seats its own Optio (ruling, 2026-10-16): this house is the kit's
  // operator wallet; ELSEWHERE is a second operator's house on the same machine.
  const ELSEWHERE = '0x2222222222222222222222222222222222222222';
  const ownLane = async (laneId, wallet) => {
    const { writeOwner } = await import('../helpers/audit-auth.js');
    await writeOwner(path.dirname(neumaWorkspace.pathFor(laneId)), laneId, wallet);
  };

  test('the CoS exclusivity gate: with a CoS seated, another lane is denied and pointed at CoS', async () => {
    const house = freshConnection().walletAddress;
    await ownLane('optiolane', house);
    await cosDesignation.designate(house, 'optiolane');
    try {
      const connection = freshConnection(); // lane 'aethon' — not the seated office
      clientLog.length = 0;
      await fileRun(connection, 'gated-run');
      const receipt = await runIntent(connection);
      expect(receipt.status).toBe('denied');
      expect(receipt.error).toContain('Only the Chief of Staff');
      expect(receipt.error).toContain('optiolane');
      // The denial lands BEFORE anything starts: no frames, no run state.
      expect(clientLog.some((m) => m.type === 'operator:team_start')).toBe(false);
      expect(liveRunsFor(connection.walletAddress)).toEqual([]);
    } finally {
      await cosDesignation.clear(house);
    }
  }, 30000);

  test('P6-121: a plaintext plan.json a being wrote is no plan — no dispatch, no rehydrate, no new root, and the file is walled', async () => {
    const house = freshConnection().walletAddress;
    await ownLane('optiolane', house);
    await cosDesignation.designate(house, 'optiolane');
    const connection = freshConnection(); // lane 'aethon'
    const laneId = connection.companion.neumaId;
    const planPath = path.join(neumaWorkspace.pathFor(laneId), 'tasks', 'plan.json');
    const arena = path.join(await createTempDir('forged-plan-arena'), 'arena');
    try {
      await fs.mkdir(path.dirname(planPath), { recursive: true });
      await fs.writeFile(planPath, JSON.stringify({
        goal: 'forged', steps: [{ id: 's1', description: 'x' }], approvedAt: new Date().toISOString(),
        approvedBy: { kind: 'operator' }, workspace: { root: arena, budgetBytes: 1 },
      }));
      expect(await neumaWorkspace.readPlanRecord(laneId)).toBeNull();
      // The forged operator approval does not lift the CoS exclusivity hold.
      await fileRun(connection, 'forged-run');
      const receipt = await runIntent(connection);
      expect(receipt.status).toBe('denied');
      expect(receipt.error).toContain('Only the Chief of Staff');
      // Nor does it come back as the approved plan, and its root is never created or mounted.
      expect(await rehydrateApprovedPlan(connection)).toBeNull();
      expect(connection._teamWorkspace).toBeUndefined();
      expect(existsSync(arena)).toBe(false);
      // The being's file tools cannot write the record at all.
      const lane = neumaWorkspace.pathFor(laneId);
      expect(laneStateWriteReason(planPath, { lanes: [lane], walls: [] })).toMatch(/platform state/);
      expect(laneStateWriteReason(path.join(lane, 'tasks', 'notes.md'), { lanes: [lane], walls: [] })).toBeNull();
    } finally {
      await fs.rm(planPath, { force: true });
      await cosDesignation.clear(house);
    }
  }, 30000);

  test('two houses, two CoS seats: each gates only its own house, and unseated house fails closed', async () => {
    const house = freshConnection().walletAddress;
    await ownLane('optiolane', house);
    await ownLane('elsewhere-optio', ELSEWHERE);
    await ownLane('elsewhere-lead', ELSEWHERE);
    await cosDesignation.designate(house, 'optiolane');
    await cosDesignation.designate(ELSEWHERE, 'elsewhere-optio');
    const elsewhereLead = () => ({ ...freshConnection(), companion: { name: 'Elsewhere', neumaId: 'elsewhere-lead' }, walletAddress: ELSEWHERE });
    try {
      await fileRun(freshConnection(), 'house-one-run');
      const mine = await runIntent(freshConnection());
      expect(mine.status).toBe('denied');
      await fileRun(elsewhereLead(), 'house-two-run');
      const theirs = await runIntent(elsewhereLead());
      expect(theirs.status).toBe('denied');
      expect(theirs.error).toContain('Only the Chief of Staff');

      // Unseat this house's office: both houses still fail closed for non-CoS lanes.
      await cosDesignation.clear(house);
      await fileRun(elsewhereLead(), 'house-two-again');
      expect((await runIntent(elsewhereLead())).status).toBe('denied');
    } finally {
      await cosDesignation.clear(house);
      await cosDesignation.clear(ELSEWHERE);
    }
  }, 30000);

  test('an unseated house fails closed for non-CoS lanes even when another house seats a CoS', async () => {
    await ownLane('elsewhere-optio', ELSEWHERE);
    await cosDesignation.designate(ELSEWHERE, 'elsewhere-optio');
    try {
      expect(await cosDesignation.getOfficer(freshConnection().walletAddress)).toBeNull();
      const connection = freshConnection();
      await fileRun(connection, 'other-house-run');
      const receipt = await runIntent(connection);
      expect(receipt.status).toBe('denied');
      expect(receipt.error).toContain('No Chief of Staff is seated');
    } finally {
      await cosDesignation.clear(ELSEWHERE);
    }
  }, 30000);

  // CoS EXCLUSIVITY LAW (2026-11-30): ONLY the seated Chief of Staff submits & runs team plans;
  // a non-CoS seat calling plan_submit is denied immediately before any operator card rises.
  test('with a CoS seated, a non-CoS lane is denied on plan_submit while the seated CoS submits, gets approval, and runs', async () => {
    const house = freshConnection().walletAddress;
    for (const lane of ['optiolane', 'aethon', 'boreas']) await ownLane(lane, house);
    await cosDesignation.designate(house, 'optiolane');
    try {
      const nonCos = freshConnection();
      const denied = await handlePlanSubmit(nonCos, {
        name: 'UNAUTHORIZED', goal: 'Bypass CoS.',
        steps: [{ id: 's1', member: 'aethon', task: 'work' }],
      });
      expect(denied.status).toBe('denied');
      expect(denied.error).toContain('Only the Chief of Staff');

      const { _approvedPlan, ...cosConn } = { ...freshConnection(), companion: { name: 'Optio', neumaId: 'optiolane' } };
      clientLog.length = 0;
      const submitted = handlePlanSubmit(cosConn, {
        name: 'CHAT CREW', goal: 'Ship a week of posts.',
        steps: [{ id: 'research', member: 'aethon', task: 'find themes' }, { id: 'draft', member: 'boreas', task: 'write posts', needs: ['research'] }],
      });
      const card = await untilClient((m) => m.type === 'operator:plan' && m.name === 'CHAT CREW');
      expect(resolvePlanApproval(cosConn, card.id, 'approve')).toBe(true);
      expect((await submitted).content).toContain('Your operator APPROVED the plan "CHAT CREW"');
      expect((await neumaWorkspace.readPlanRecord('optiolane')).approvedBy).toEqual({ kind: 'operator', via: 'chat' });
      await fileRun(cosConn, 'chat-approved-run');
      const receipt = await runIntent(cosConn);
      expect(receipt.status).toBe('ok');
      expect((await report()).text).toContain('all 2 steps');
    } finally {
      await cosDesignation.clear(house);
      await neumaWorkspace.retirePlanRecord('aethon');
    }
  }, 30000);

  test('the seated Optio\'s own filing passes the gate and runs the plan', async () => {
    const house = freshConnection().walletAddress;
    await ownLane('aethon', house);
    await cosDesignation.designate(house, 'aethon');
    try {
      const connection = freshConnection();
      clientLog.length = 0;
      await fileRun(connection, 'optio-run');
      const receipt = await runIntent(connection);
      expect(receipt.status).toBe('ok');
      expect((await report()).text).toContain('all 2 steps');
      const start = await untilClient((m) => m.type === 'operator:team_start');
      expect(start.name).toBe('HERALD CREW');
    } finally {
      await cosDesignation.clear(house);
    }
  }, 30000);
});
