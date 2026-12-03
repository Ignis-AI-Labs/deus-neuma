/**
 * Operational runtime audit fixes — NO MOCKS (Rule 0).
 *
 * Proves:
 *  - mountApiRoutes mounts /api/v1/voice/engines BEFORE /api/v1/voice so /engines/local never 404s (OPS-04)
 *  - lp-rewards answerReward reconciles paymentUncertain via real loopback JSON-RPC server (OPS-03)
 *  - receipt-consumption claimReceipt is atomic under contention & tolerates corrupt claim files (OPS-12)
 *  - treasury-waiting surfaces pending LP deposits and requested LP rewards (OPS-10)
 *  - settleActiveTurn expires pending plan_present cards so navigation never hangs (OPS-09)
 *  - consciousness:held translates to ERROR, clearing thinking state and showing hold message (OPS-08)
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import request from 'supertest';
import { ethers } from 'ethers';
import neumaWorkspace, { getWorkspacesRoot, setWorkspacesRoot } from '../../core/workspace/neuma-workspace.js';
import { getRealmRoot, setRealmRoot, walletDir } from '../../backend/services/user-realm.js';
import { strangerWitness } from '../helpers/witness.js';
import { mountApiRoutes } from '../../backend/routes/route-mounts.js';
import { claimReceipt, consumedReceiptRefs } from '../../backend/services/money-in/receipt-consumption.js';
import { addPendingDeposit } from '../../backend/services/umbrae-lp/lp-budget.js';
import { setGoal, answerReward, readGoals } from '../../backend/services/umbrae-lp/lp-rewards.js';
import { treasuryWaitingItems } from '../../backend/services/treasury/treasury-waiting.js';
import { handlePlanPresent } from '../../backend/services/plan-mode.js';
import { settleActiveTurn } from '../../backend/routes/portal-context.js';
import { lifecycleAction } from '../../frontend/app/RelinkShell/stream-lifecycle-actions.js';
import { reducer, initialState } from '../../frontend/app/RelinkShell/stream-reducer.js';

const quietWs = () => ({ OPEN: 1, readyState: 1, send: () => {} });

describe('Operational runtime audit fixes', () => {
  let prevRoot;
  let prevRealmRoot;
  let tmpRoot;

  beforeEach(async () => {
    prevRoot = getWorkspacesRoot();
    prevRealmRoot = getRealmRoot();
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'neuma-ops-audit-'));
    setWorkspacesRoot(path.join(tmpRoot, 'workspaces'));
    setRealmRoot(path.join(tmpRoot, 'realms'));
  });

  afterEach(async () => {
    setWorkspacesRoot(prevRoot);
    setRealmRoot(prevRealmRoot);
    await fs.rm(tmpRoot, { recursive: true, force: true });
  });

  it('mountApiRoutes routes GET /api/v1/voice/engines/local to voiceEngineRouter instead of 404 (OPS-04)', async () => {
    const witness = strangerWitness();
    const app = express();
    app.use(express.json());
    mountApiRoutes(app);

    const res = await request(app)
      .get('/api/v1/voice/engines/local')
      .set('Authorization', `Bearer ${witness.token}`);
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.engines)).toBe(true);
  });

  it('claimReceipt is atomic under concurrent claims and consumedReceiptRefs skips corrupt files (OPS-12)', async () => {
    const house = '0x2222222222222222222222222222222222222222';
    const receipt = { kind: 'money-in', ref: 'tx-atomic-001' };

    const [a, b] = await Promise.all([
      claimReceipt(house, receipt, 'invoice:1'),
      claimReceipt(house, receipt, 'invoice:2'),
    ]);
    const winners = [a, b].filter((r) => r.ok);
    const losers = [a, b].filter((r) => !r.ok);
    expect(winners).toHaveLength(1);
    expect(losers).toHaveLength(1);

    // Write a corrupt JSON file beside valid claims; reads must survive it.
    const consumedDir = path.join(walletDir(house), 'money-in', 'consumed');
    await fs.writeFile(path.join(consumedDir, 'corrupt-crash.json'), '{broken', 'utf8');
    const refs = await consumedReceiptRefs(house);
    expect(refs.has('money-in:tx-atomic-001')).toBe(true);
  });

  it('treasuryWaitingItems surfaces pending LP deposits and requested LP rewards (OPS-10)', async () => {
    const wallet = '0x3333333333333333333333333333333333333333';
    const neumaId = 'lp-member-1';
    await neumaWorkspace.create(neumaId);
    await addPendingDeposit(neumaId, {
      action: { type: 'deposit', pool: '0x0000000000000000000000000000000000000001' },
      depositUsd: '250.00',
      reason: 'Exceeds daily cap',
    });
    const created = await setGoal(neumaId, {
      what: 'Dedicated inference SSD',
      costUsd: 120,
      why: 'Faster model cold-start for the house',
    });
    expect(created.ok).toBe(true);
    // Mark goal requested in the platform's own encrypted config file.
    const rewardFile = path.join(neumaWorkspace._path(neumaId), 'config', 'lp-rewards.json');
    const goals = await readGoals(neumaId);
    goals[0].status = 'requested';
    goals[0].requestedAt = new Date().toISOString();
    await neumaWorkspace._writeJSON(rewardFile, { goals });

    const items = await treasuryWaitingItems([{ neumaId }], wallet, new Map([[neumaId, 'Rowan']]));
    const kinds = items.map((i) => i.kind);
    expect(kinds).toContain('lp-deposit');
    expect(kinds).toContain('lp-reward');
    expect(items.find((i) => i.kind === 'lp-deposit')?.who?.name).toBe('Rowan');
    expect(items.find((i) => i.kind === 'lp-reward')?.title).toMatch(/Dedicated inference SSD/);
  });

  it('answerReward reconciles a reverted paymentUncertain reward via real loopback RPC (OPS-03)', async () => {
    const neumaId = 'lp-reconcile-1';
    await neumaWorkspace.create(neumaId);
    const created = await setGoal(neumaId, {
      what: 'Server rack cooling fan',
      costUsd: 50,
      why: 'Keep temperatures down',
    });
    const rewardFile = path.join(neumaWorkspace._path(neumaId), 'config', 'lp-rewards.json');
    const goals = await readGoals(neumaId);
    goals[0].status = 'paying';
    goals[0].paymentUncertain = true;
    goals[0].txHash = '0x' + 'a'.repeat(64);
    await neumaWorkspace._writeJSON(rewardFile, { goals });

    // Real loopback JSON-RPC server answering eth_getTransactionReceipt with reverted status 0x0.
    const server = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', () => {
        const rpc = JSON.parse(body);
        const result = rpc.method === 'eth_chainId' ? '0x2105' : { status: '0x0', blockNumber: '0x10', transactionHash: goals[0].txHash };
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ jsonrpc: '2.0', id: rpc.id, result }));
      });
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    try {
      const provider = new ethers.JsonRpcProvider(`http://127.0.0.1:${port}`, 8453, { staticNetwork: true });
      const res = await answerReward(neumaId, created.goal.id, 'approved', { provider });
      expect(res.ok).toBe(false);
      expect(res.reason).toMatch(/reverted/i);
      const after = await readGoals(neumaId);
      expect(after[0].status).toBe('requested');
      expect(after[0].paymentUncertain).toBe(false);
    } finally {
      server.close();
    }
  });

  it('settleActiveTurn expires a pending plan_present card so navigation never hangs (OPS-09)', async () => {
    const connection = {
      ws: quietWs(),
      chatMode: 'plan',
      companion: { neumaId: 'plan-being', name: 'Planner' },
      turnPromise: null,
    };
    const presentPromise = handlePlanPresent(connection, {
      goal: 'Refactor module cleanly',
      steps: [{ id: 'step-1', task: 'Split helper functions' }],
    });
    connection.turnPromise = presentPromise;
    await settleActiveTurn(connection);
    const result = await presentPromise;
    expect(result.status).toBe('ok');
    expect(result.content).toMatch(/NOT accepted/i);
  });

  it('consciousness:held maps to ERROR and clears thinking state (OPS-08)', () => {
    const afterSend = reducer(initialState, { type: 'USER_SENT', text: 'hello', at: 1000 });
    expect(afterSend.thinking).toBe(true);
    const action = lifecycleAction('consciousness:held', { message: 'Too many messages. Please wait a moment.' });
    expect(action).toEqual({ type: 'ERROR', text: 'Too many messages. Please wait a moment.' });
    const afterHeld = reducer(afterSend, { ...action, at: 1001 });
    expect(afterHeld.thinking).toBe(false);
    expect(afterHeld.messages.at(-1).role).toBe('error');
    expect(afterHeld.messages.at(-1).segments[0].text).toBe('Too many messages. Please wait a moment.');
  });
});
