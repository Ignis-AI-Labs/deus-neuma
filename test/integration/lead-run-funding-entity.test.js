/**
 * A FUNDING LEAD WITH NOTHING ON RECORD ABOUT WHAT ITS COMPANY IS (backend/services/sales/lead-run-write.js,
 * lead-run.js classify). Read from the live runs, 2026-11-27: […].
 * A funding campaign writes only to investors, and a lead filed before that was required (or rescued to another
 * address) has no such record. The run reads what the company is from its own page, as validation does, before it
 * writes.
 *
 * Rule 0: a real house on tmp disk, the real seat, stores and acts; the page handed to the run as the reader returns
 * it; the house's model a real server on loopback that answers the screener (with the kind of company and the
 * sentence that shows it) and the writer from what each is shown; the address checker Hunter's verifier on loopback.
 */
import { describe, test, expect, beforeAll, afterAll } from 'vitest';
import fs from 'fs';
import http from 'node:http';
import os from 'os';
import path from 'path';
import process from 'node:process';
import { leadLedgerFor } from '../../backend/services/leads/lead-ledger.js';
import { fileSegment, setSegmentState, openCampaign, setSegmentCampaign, reviewEmailPlan, fileSalesFacts, reviewSalesFacts } from '../../backend/services/sales/sales-store.js';
import { makeSegment } from '../../backend/services/sales/segment-shape.js';
import { makeCampaign } from '../../backend/services/sales/campaign-shape.js';
import { makeSalesSheet } from '../../backend/services/sales/sales-facts.js';
import { checkBeforeSending } from '../../backend/services/sales/address-check.js';
import { readResearch } from '../../backend/services/sales/research-store.js';
import { startLeadRun } from '../../backend/services/sales/lead-run.js';
import { salesIntents } from '../../backend/services/intents/sales-acts.js';
import { croDesignation } from '../../backend/services/revenue/cro-designation.js';
import { leadIn, screened } from '../helpers/sales-formula-kit.js';
import { startLocalProvider } from '../helpers/local-provider.js';
import { getConfig, setConfig } from '../../backend/services/llm-provider.js';
import { usePositionHouse, ownLane, POSITION_HOUSE as HOUSE } from '../helpers/position-house.js';
import workspace from '../../core/workspace/neuma-workspace.js';

const LANE = 'mercfund';
const ENV = ['WORKSPACES_ROOT', 'NEUMA_LEAD_SOURCE_HUNTER', 'HUNTER_API_KEY', 'TOMBA_API_KEY', 'TOMBA_API_SECRET', 'APOLLO_API_KEY'];
const saved = {};
const SAYS = 'Northfund invests at pre-seed and seed in AI infrastructure teams.';
const PAGE = `<html><head><title>Northfund</title></head><body><p>${SAYS} We announced our second fund this year and back founders from the first check.</p></body></html>`;
let dir; let position; let model; let hunter; let priorConfig; let segment; let campaign;
const asked = { screen: 0, write: 0 };

const respond = (body) => {
  const system = String(body.messages?.[0]?.content ?? '');
  if (system.startsWith('You are the CLAIMS READER')) return 'NO CLAIMS';
  if (system.startsWith('You screen one company')) { asked.screen += 1; return JSON.stringify({ name: 'Northfund', what: 'A seed fund for AI infrastructure.', country: 'US', scores: { F1: { score: 5, why: 'its page says it invests in AI infrastructure teams' } }, type: 'vc-fund', typeQuote: SAYS }); }
  if (system.includes('You read ONE company\'s own page')) {
    asked.write += 1;
    return JSON.stringify({ what: 'Northfund is a seed fund for AI infrastructure teams.', now: 'Northfund announced its second fund this year and backs founders from the first check', when: '', where: '', need: 'AI infrastructure teams already shipping to users.',
      fit: { verdict: 'yes', why: 'a seed fund whose field is AI infrastructure' }, subject: 'Raising on a SAFE', hook: 'Northfund announced its second fund this year and backs founders from the first check.',
      why: 'Local AI on the machine people own is the layer that thesis points at.', offer: 'For the AI infrastructure teams you back, Deus Neuma runs AI on the machine people own, and we are raising on a SAFE.', askIndex: 0, ask: 'Shall I send the deck and the terms of the round?' });
  }
  return '{"country": "US"}';
};

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lead-run-funding-'));
  for (const k of ENV) { saved[k] = process.env[k]; delete process.env[k]; }
  process.env.WORKSPACES_ROOT = dir;
  position = usePositionHouse(dir);
  await workspace.create(LANE);
  await ownLane(LANE);
  model = await startLocalProvider({ respond });
  hunter = http.createServer((req, res) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ data: { status: 'valid', score: 96, mx_records: true, smtp_check: true } })); });
  await new Promise((resolve) => { hunter.listen(0, '127.0.0.1', resolve); });
  process.env.NEUMA_LEAD_SOURCE_HUNTER = `http://127.0.0.1:${hunter.address().port}`;
  process.env.HUNTER_API_KEY = 'the-houses-hunter-key';
  priorConfig = getConfig();
  setConfig({ provider: 'lm-studio', endpoint: model.endpoint, model: 'test-model', apiKey: '' });
  await croDesignation.designate(HOUSE, LANE);
  const now = new Date().toISOString();
  const sheet = makeSalesSheet({ by: LANE, now, facts: [
    { company: 'ignis', claim: 'Deus Neuma runs AI on the machine people own', source: 'https://deusneuma.ai/' },
    { company: 'ignis', claim: 'We are raising on a SAFE', source: 'https://deusneuma.ai/deck' },
    { company: 'ignis', claim: 'Early access is live for Linux, Windows and Mac', source: 'https://deusneuma.ai/' },
  ] });
  await fileSalesFacts(HOUSE, sheet);
  await reviewSalesFacts(HOUSE, { sheetId: sheet.id, verdict: 'approved', note: '' });
  segment = makeSegment({ name: 'AI seed funds', offer: 'The Neuma seed round', company: 'ignis', customerProblem: 'They need AI teams already shipping', targetRole: 'Partner', targetGeography: 'United States', countries: ['US'], positiveCriteria: ['Invests in AI at seed'], why: 'Their thesis is ours', by: LANE, now });
  await fileSegment(HOUSE, segment);
  await setSegmentState(HOUSE, segment.id, 'approved', 'operator');
  campaign = makeCampaign({ name: 'Neuma raise', company: 'ignis', goal: 'Close the seed round with AI funds', by: 'operator', now });
  await openCampaign(HOUSE, campaign);
  await setSegmentCampaign(HOUSE, segment.id, campaign.id, 'operator');
  const plan = salesIntents.find((i) => i.name === 'sales/email-plan');
  const checked = await plan.validate({ campaign: campaign.id, objective: 'funding', need: 'Seed funds backing AI want teams already shipping to users.', offer: 'Deus Neuma runs AI on the machine people own, live today.', asks: [{ ask: 'Shall I send the deck and the terms of the round?', delivers: 'the deck and the terms of the round' }], signature: 'The Mercator' }, { connection: { walletAddress: HOUSE, companion: { neumaId: LANE, name: LANE } } });
  expect(checked.ok, checked.reason).toBe(true);
  expect((await plan.execute(checked.value, { emit: () => {} })).ok).toBe(true);
  expect((await reviewEmailPlan(HOUSE, campaign.id, { verdict: 'approved', note: '', by: 'operator' })).ok).toBe(true);
}, 60000);

afterAll(async () => {
  if (priorConfig) setConfig(priorConfig);
  await model?.close();
  await new Promise((resolve) => { if (hunter) hunter.close(resolve); else resolve(); });
  position?.restore();
  for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('a funding lead whose company nothing describes', () => {
  test('the run reads what the company is from its own page, puts it on record, and then writes — it is not left to the hand', async () => {
    const ledger = await leadLedgerFor(HOUSE);
    await screened(HOUSE, LANE, await ledger.add(leadIn(segment, LANE, 'Nora North, Partner at Northfund', 'nora@northfund.example')), segment);
    await checkBeforeSending(HOUSE, ['nora@northfund.example'], { by: LANE });
    expect((await readResearch(HOUSE)).entities.get('northfund.example')).toBeUndefined();
    const ended = await (await startLeadRun(HOUSE, { segmentId: segment.id, want: 1, from: 'write' }, { intents: salesIntents, fetchPage: async (url) => ({ ok: true, url, html: PAGE }), width: 1 })).done;
    const lines = ended.last.join('\n');
    expect(lines, lines).toContain('northfund.example: what it is was read from its own page and put on record (vc-fund)');
    expect(lines).not.toMatch(/say what northfund\.example IS first/);
    expect((await readResearch(HOUSE)).entities.get('northfund.example')).toMatchObject({ entityType: 'vc-fund', verified: true });
    expect(asked.screen).toBe(1);
    expect(lines).toMatch(/EMAIL northfund\.example — Nora North <nora@northfund\.example>: researched and staged for your review/);
    expect(ended.counts).toMatchObject({ written: 1 });
  }, 120000);
});
