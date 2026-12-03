/**
 * CRM discovery sources, local company index, cross-campaign routing, contact ranking,
 * filter/campaign guards, and concrete research enforcement — NO MOCKS (Rule 0).
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { wordsQuery, searchSql, openIndex, closeIndex, loadCompanies, indexLoaded, indexStats, searchIndex } from '../../backend/services/sales/company-index.js';
import {
  protocolsMatching, chainsMatching, ycCompaniesMatching, ycBatchYear,
  gatherDefiProtocols, gatherDefiChains, gatherYcCompanies,
} from '../../backend/services/sales/public-lead-sources.js';
import { belongsElsewhere, filingOf, firstToWrite } from '../../backend/services/sales/lead-run-shape.js';
import { hasConcreteNow } from '../../backend/services/sales/lead-run-write-shape.js';
import { firstEmailScreen } from '../../backend/services/sales/lead-screen.js';
import { refillPlan } from '../../backend/services/sales/lead-run-refill.js';
import { LEAD_SOURCES, protocolsOnBase } from '../../backend/services/sales/lead-sources.js';
import { getRealmRoot, setRealmRoot } from '../../backend/services/user-realm.js';
import neumaWorkspace, { getWorkspacesRoot, setWorkspacesRoot } from '../../core/workspace/neuma-workspace.js';
import { stageDraft, readOutbox } from '../../backend/services/sales/email-outbox.js';
import { fileSegment, setSegmentState, openCampaign, setSegmentCampaign, addCandidates, readCandidates, addProspects, settleProspect, moveCandidate } from '../../backend/services/sales/sales-store.js';
import { makeProspect } from '../../backend/services/sales/prospect-shape.js';
import { makeSegment } from '../../backend/services/sales/segment-shape.js';
import { makeCampaign } from '../../backend/services/sales/campaign-shape.js';
import { leadLedgerFor } from '../../backend/services/leads/lead-ledger.js';
import { croDesignation } from '../../backend/services/revenue/cro-designation.js';
import { salesPlaceIntents } from '../../backend/services/intents/sales-place-acts.js';

describe('CRM discovery, routing, contact ranking & quality hardening', () => {
  let tmpDir;
  let prevRealm;
  let prevWs;

  beforeEach(async () => {
    prevRealm = getRealmRoot();
    prevWs = getWorkspacesRoot();
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'neuma-crm-bench-'));
    setRealmRoot(path.join(tmpDir, 'realm'));
    setWorkspacesRoot(path.join(tmpDir, 'workspaces'));
  });

  afterEach(async () => {
    closeIndex();
    setRealmRoot(prevRealm);
    setWorkspacesRoot(prevWs);
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('company-index supports AND match, phrases, NOT exclusions, TLDs, fast indexLoaded(), and cached stats', async () => {
    const q = wordsQuery('crypto', { match: 'all', keywords: ['venture capital'], exclude: ['real estate'] });
    expect(q).toContain('"venture capital"');
    expect(q).toContain(' AND ');
    expect(q).toContain('NOT ("real estate")');

    const sql = searchSql({ words: 'crypto', tlds: ['vc', 'capital'], hasLinkedin: true });
    expect(sql.sql).toContain('c.domain LIKE ?');
    expect(sql.sql).toContain("c.linkedin != ''");
    expect(sql.values).toContain('%.vc');
    expect(sql.values).toContain('%.capital');

    // Real SQLite round-trip on temp file
    const csv = path.join(tmpDir, 'companies.csv');
    const sqlite = path.join(tmpDir, 'companies.sqlite');
    await fs.writeFile(csv, [
      'name,website,industry,size,founded,locality,region,country,linkedin_url',
      'Hack VC,https://hack.vc,financial services,11-50,2020,san francisco,ca,united states,linkedin.com/company/hackvc',
      'Crypto Real Estate,https://cryptohomes.com,real estate,11-50,2021,miami,fl,united states,linkedin.com/company/cryptohomes',
      'Multicoin Capital,https://multicoin.capital,financial services,11-50,2017,austin,tx,united states,linkedin.com/company/multicoin',
    ].join('\n'), 'utf8');

    const db = openIndex({ create: true, file: sqlite });
    await loadCompanies(csv, { db });
    expect(indexLoaded({ db })).toBe(true);
    const stats = indexStats({ db });
    expect(stats.loaded).toBe(true);
    expect(stats.companies).toBe(3);

    const byTld = searchIndex({ tlds: ['vc', 'capital'], countries: ['US'] }, { count: 10, db });
    expect(byTld.rows.map((r) => r.domain).sort()).toEqual(['hack.vc', 'multicoin.capital']);

    const excluded = searchIndex({ words: 'crypto', exclude: ['real estate'] }, { count: 10, db });
    expect(excluded.rows).toHaveLength(0);
  });

  it('public free lead sources (defi-protocols, defi-chains, yc-companies) parse & gather cleanly over real HTTP', async () => {
    expect(LEAD_SOURCES['defi-protocols']).toBeDefined();
    expect(LEAD_SOURCES['defi-chains']).toBeDefined();
    expect(LEAD_SOURCES['yc-companies']).toBeDefined();
    expect(ycBatchYear('Winter 2025')).toBe(2025);
    expect(ycBatchYear('S24')).toBe(2024);

    // protocolsOnBase keeps Base-native protocols (>=50% TVL on Base) and leaves multi-chain visitors out
    const baseList = protocolsOnBase([
      { name: 'Moonwell', url: 'https://moonwell.fi', chains: ['Base', 'Optimism'], tvl: 20_000_000, chainTvls: { Base: 14_000_000 }, category: 'Lending' },
      { name: 'Aave V3', url: 'https://aave.com', chains: ['Ethereum', 'Base'], tvl: 10_000_000_000, chainTvls: { Base: 50_000_000 }, category: 'Lending' },
    ]);
    expect(baseList.map((p) => p.domain)).toEqual(['moonwell.fi']);

    const server = http.createServer((req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      if (req.url === '/protocols') {
        res.end(JSON.stringify([
          { name: 'VaultX', url: 'https://vaultx.fi', chains: ['Arbitrum', 'Base'], tvl: 4_000_000, chainTvls: { Arbitrum: 3_000_000, Base: 1_000_000 }, category: 'Lending', description: 'Decentralized lending' },
          { name: 'BigCEX', url: 'https://bigcex.com', chains: ['Ethereum'], tvl: 999_000_000, category: 'CEX' },
        ]));
      } else if (req.url === '/v2/chains') {
        res.end(JSON.stringify([
          { name: 'Monad', chainId: 143, tvl: 500_000_000, tokenSymbol: 'MON' },
          { name: 'TinyTestnet', chainId: 999, tvl: 500_000_000, tokenSymbol: 'TST' },
        ]));
      } else if (req.url === '/chains.json') {
        res.end(JSON.stringify([
          { name: 'Monad Mainnet', chainId: 143, infoURL: 'https://monad.xyz' },
          { name: 'Tiny Testnet', chainId: 999, infoURL: 'https://tiny.xyz' },
        ]));
      } else if (req.url === '/yc.json') {
        res.end(JSON.stringify([
          { name: 'LocalMind', website: 'https://localmind.ai', batch: 'Winter 2025', status: 'Active', industry: 'B2B', tags: ['AI', 'Developer Tools'], one_liner: 'Private local AI engine', team_size: 8 },
          { name: 'OldCorp', website: 'https://oldcorp.com', batch: 'Summer 2014', status: 'Active', industry: 'B2B', tags: ['AI'], one_liner: 'Legacy tool', team_size: 8 },
          { name: 'DeadCo', website: 'https://deadco.ai', batch: 'Winter 2025', status: 'Inactive', industry: 'B2B', tags: ['AI'], one_liner: 'Shut down', team_size: 2 },
        ]));
      }
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${server.address().port}`;
    try {
      const protos = await gatherDefiProtocols({ baseUrl: base, query: { categories: ['Lending'], minTvl: 100_000 } });
      expect(protos.candidates.map((c) => c.domain)).toEqual(['vaultx.fi']);

      const chains = await gatherDefiChains({ llamaUrl: base, chainlistUrl: `${base}/chains.json`, query: { minTvl: 100_000 } });
      expect(chains.candidates.map((c) => c.domain)).toEqual(['monad.xyz']);

      const yc = await gatherYcCompanies({ url: `${base}/yc.json`, query: { keywords: ['ai'], foundedFrom: 2023, sizes: ['1-10'] } });
      expect(yc.candidates.map((c) => c.domain)).toEqual(['localmind.ai']);
    } finally {
      server.close();
    }
  });

  it('belongsElsewhere automatically routes no-fit companies to the right approved campaign while respecting investor boundary', () => {
    const others = [
      { id: 'seg-ai-teams', name: 'Neuma — Local AI Teams', campaignName: 'Neuma User Acquisition', positiveCriteria: ['Builds private local AI developer tools or inference software'] },
      { id: 'seg-crypto-vc', name: 'Umbrae — Crypto Funds & VCs', campaignName: 'Umbrae Funding & Raise', positiveCriteria: ['Active crypto venture fund backing DeFi and token projects'] },
    ];
    const aiBuilder = {
      name: 'Surplus Intelligence',
      domain: 'surplusintelligence.ai',
      description: 'Private local AI inference and developer tools platform for engineering teams',
      entityType: 'product-company',
      misfit: [],
    };
    const routed = belongsElsewhere(aiBuilder, others, { fundingOf: (s) => s.id === 'seg-crypto-vc' });
    expect(routed?.id).toBe('seg-ai-teams');

    const cryptoFund = {
      name: 'Meta4 Capital',
      domain: 'meta4.capital',
      description: 'Active crypto venture fund investing in DeFi protocols and token projects',
      entityType: 'vc-fund',
      misfit: [],
    };
    const routedFund = belongsElsewhere(cryptoFund, others, { fundingOf: (s) => s.id === 'seg-crypto-vc' });
    expect(routedFund?.id).toBe('seg-crypto-vc');

    // Precision guard: real false-move cases from the CRM benchmark must NEVER auto-route on broad words,
    // unknown investor status, or unmet required-sign evidence.
    const liveLike = [
      ...others,
      { id: 'seg-chains', name: 'Blockchains & L1/L2 Teams Wanting a DLMM Partner', campaignName: 'Umbrae Chain Partnerships', positiveCriteria: ['Operates a Layer 1 or Layer 2 blockchain network with an active ecosystem'] },
      { id: 'seg-base', name: 'Token Projects on Base & Robinhood', campaignName: 'Umbrae User Acquisition', positiveCriteria: ['Token project or community on Base or Robinhood'], required: [{ sign: 'On Base', evidence: ['on base', 'base chain', 'robinhood chain'] }] },
    ];
    expect(belongsElsewhere({ name: 'Basecamp', domain: 'basecamp.com', description: 'Project management and team communication software platform', misfit: [] }, liveLike, { fundingOf: (s) => s.id === 'seg-crypto-vc' })).toBeNull();
    expect(belongsElsewhere({ name: 'Aave', domain: 'aave.com', description: 'Decentralized non-custodial liquidity protocol and crypto lending network', misfit: [] }, liveLike, { fundingOf: (s) => s.id === 'seg-crypto-vc' })).toBeNull();
    expect(belongsElsewhere({ name: 'Payrexx', domain: 'payrexx.com', description: 'Swiss digital payment gateway for businesses and funds', misfit: [] }, liveLike, { fundingOf: (s) => s.id === 'seg-crypto-vc' })).toBeNull();
    expect(belongsElsewhere({ name: 'Cross The Ages', domain: 'crosstheages.com', description: 'Web3 blockchain trading card game ecosystem and community', misfit: [] }, liveLike, { fundingOf: (s) => s.id === 'seg-crypto-vc' })).toBeNull();
  });

  it('filingOf caps hedging F1 scores of 4-5 down to 3 and firstToWrite ranks named decision makers above checked general mailboxes', () => {
    const segment = { positiveCriteria: ['Active crypto fund with a DeFi portfolio'], negativeCriteria: [] };
    const filed = filingOf({
      segment,
      company: { domain: 'example.vc', name: 'Example VC' },
      answer: {
        name: 'Example VC',
        what: 'Venture firm',
        country: 'US',
        scores: { F1: { score: 5, why: 'The page states it is a crypto venture fund, but does not explicitly list DeFi projects.' } },
      },
      text: 'Example VC is a crypto venture fund.',
      url: 'https://example.vc/',
      funding: false,
    });
    expect(filed.ok).toBe(true);
    expect(filed.company.scores[0].score).toBe(3);

    const ordered = firstToWrite([
      { name: 'Example team', role: 'general address', email: 'info@example.vc', general: true, checked: 'valid' },
      { name: 'Pat HR', role: 'HRBP', email: 'pat@example.vc', checked: 'valid' },
      { name: 'Alex Webmail', role: 'Founder & CEO', email: 'alex@zoho.example' },
      { name: 'Dana Founder', role: 'Co-Founder & Managing Partner', email: 'dana@example.vc' },
    ], 'Founder or Managing Partner', { domain: 'example.vc' });

    expect(ordered[0].email).toBe('dana@example.vc');
    expect(ordered.at(-1).email).toBe('info@example.vc');
  });

  it('hasConcreteNow rejects generic slogans, firstEmailScreen blocks F1<3, and refillPlan supports new free sources', () => {
    expect(hasConcreteNow('Acme helps teams grow faster and scale their business globally.', '', 'Acme')).toBe(false);
    expect(hasConcreteNow('Acme recently backed Moonwell and Aerodrome on Base in 2025.', '', 'Acme')).toBe(true);

    const refused = firstEmailScreen({
      lead: { id: 'l-1', name: 'Test', contact: 'a@b.com' },
      prospect: { name: 'B Corp', domain: 'b.com', match: 2, fit: [{ score: 2 }] },
      segment: { id: 's-1', name: 'Seg', state: 'approved', countries: ['US'] },
    });
    expect(refused).toMatch(/defining first sign/i);

    const plan = refillPlan({
      segmentId: 's-1',
      want: 20,
      waiting: 5,
      yields: new Map([['yc-companies', { scored: 12, fit: 6, rate: 0.5 }]]),
      searches: [{ segmentId: 's-1', source: 'yc-companies', query: { keywords: ['ai'], foundedFrom: 2023 }, matched: 0, gathered: 50, at: new Date().toISOString() }],
    });
    expect(plan.gather?.source).toBe('yc-companies');
    expect(plan.gather?.keywords).toEqual(['ai']);
    expect(plan.gather?.foundedFrom).toBe(2023);
  });

  it('sales/place withdraws waiting drafts written for the old campaign when moving a lead to a new campaign', async () => {
    const wallet = '0x4444444444444444444444444444444444444444';
    const lane = 'mercator-1';
    await neumaWorkspace.create(lane);
    await fs.writeFile(path.join(neumaWorkspace.pathFor(lane), 'owner.json'), JSON.stringify({ wallet, claimedAt: 1 }), 'utf8');
    await croDesignation.designate(wallet, lane);
    const now = new Date().toISOString();
    const c1 = makeCampaign({ name: 'Campaign One', company: 'ignis', goal: 'Sell security audits to crypto teams', by: lane, now });
    const c2 = makeCampaign({ name: 'Campaign Two', company: 'ignis', goal: 'Sell platform security to new startups', by: lane, now });
    await openCampaign(wallet, c1);
    await openCampaign(wallet, c2);
    const s1 = makeSegment({ name: 'Seg One', company: 'ignis', offer: 'Comprehensive smart contract security audits for protocols', customerProblem: 'Smart contract vulnerabilities put TVL at risk', targetRole: 'CTO', targetGeography: 'US', countries: ['US'], positiveCriteria: ['On-chain protocol'], why: 'DeFi teams need audits before launching pools', by: lane, now });
    const s2 = makeSegment({ name: 'Seg Two', company: 'ignis', offer: 'Full-stack platform and code security reviews for startups', customerProblem: 'Fast-moving startups ship unreviewed auth and API code', targetRole: 'CTO', targetGeography: 'US', countries: ['US'], positiveCriteria: ['New startup'], why: 'Young software companies need security reviews early', by: lane, now });
    await fileSegment(wallet, s1);
    await fileSegment(wallet, s2);
    await setSegmentState(wallet, s1.id, 'approved', 'operator');
    await setSegmentState(wallet, s2.id, 'approved', 'operator');
    await setSegmentCampaign(wallet, s1.id, c1.id, 'operator');
    await setSegmentCampaign(wallet, s2.id, c2.id, 'operator');

    const ledger = await leadLedgerFor(wallet);
    const lead = await ledger.add({ name: 'Sam CTO', contact: 'sam@acme.io', channelId: 'email', kind: 'buyer', source: 'test', status: 'cold', ownerNeumaId: lane, addedBy: lane });
    await stageDraft(wallet, {
      to: ['sam@acme.io'],
      subject: 'Ignis: Security Audit',
      text: 'Hi Sam,\n\nOld pitch.',
      promise: 'Send audit scope',
      by: lane,
      formula: { campaignId: c1.id, hook: 'H', why: 'W', offer: 'O', ask: 'A?', askIndex: 0 },
    });

    const place = salesPlaceIntents[0];
    const connection = { walletAddress: wallet, companion: { neumaId: lane, name: 'Mercator' } };
    const checked = await place.validate({ lead: lead.id, segment: s2.id }, { connection });
    expect(checked.ok).toBe(true);
    const res = await place.execute(checked.value);
    expect(res.ok).toBe(true);
    expect(res.detail).toMatch(/withdrawn/i);

    const outbox = await readOutbox(wallet);
    expect(outbox.drafts[0].state).toBe('withdrawn');
  });

  it('moved no-fit candidates become waiting in their destination audience and can be filed there cleanly', async () => {
    const wallet = '0x5555555555555555555555555555555555555555';
    const lane = 'mercator-1';
    const now = new Date().toISOString();
    const sA = makeSegment({ name: 'Seg A', company: 'umbrae', offer: 'Free token pool listing on Umbrae DLMM with 95% LP fees', customerProblem: 'Base token teams need concentrated liquidity without listing fees', targetRole: 'Founder', targetGeography: 'US', countries: ['US'], positiveCriteria: ['Token on Base'], why: 'Audience A for Base token teams', by: lane, now });
    const sB = makeSegment({ name: 'Seg B', company: 'umbrae', offer: 'Multi-chain DLMM deployment partnership for L1 and L2 ecosystems', customerProblem: 'Blockchains need native concentrated-liquidity DEX venues', targetRole: 'Founder', targetGeography: 'US', countries: ['US'], positiveCriteria: ['Blockchain L1 or L2'], why: 'Audience B for chain partners', by: lane, now });
    await fileSegment(wallet, sA);
    await fileSegment(wallet, sB);
    await addCandidates(wallet, sA.id, [{ domain: 'stellar.org', name: 'Stellar', source: 'base-protocols' }], lane);

    const pA = makeProspect({ domain: 'stellar.org', name: 'Stellar', scores: [{ criterion: 'Token on Base', score: 0, reasoning: 'Stellar is an L1 blockchain, not a Base token' }], source: 'https://stellar.org/', segment: sA, by: lane, now });
    const filedA = await addProspects(wallet, [pA]);
    expect(filedA.added).toHaveLength(1);
    expect((await readCandidates(wallet)).find((c) => c.domain === 'stellar.org')?.state).toBe('scored');

    // Drop the old no-fit prospect and move the candidate to Seg B (the exact handoff lead-run.js performs).
    const dropped = await settleProspect(wallet, filedA.added[0].id, { type: 'dropped', reason: 'no fit here — moved to Seg B', by: lane });
    expect(dropped.ok).toBe(true);
    await moveCandidate(wallet, { domain: 'stellar.org', segmentId: sB.id, why: 'belongs to Seg B', by: lane });

    // Destination audience sees it as WAITING (not stuck as scored from Seg A) and can file it cleanly.
    const moved = (await readCandidates(wallet)).find((c) => c.domain === 'stellar.org');
    expect(moved?.segmentId).toBe(sB.id);
    expect(moved?.state).toBe('waiting');

    const pB = makeProspect({ domain: 'stellar.org', name: 'Stellar', scores: [{ criterion: 'Blockchain L1 or L2', score: 5, reasoning: 'Stellar is an active Layer 1 blockchain network' }], source: 'https://stellar.org/', segment: sB, by: lane, now });
    const filedB = await addProspects(wallet, [pB]);
    expect(filedB.added).toHaveLength(1);
    expect(filedB.refused).toHaveLength(0);
    expect((await readCandidates(wallet)).find((c) => c.domain === 'stellar.org')?.state).toBe('scored');
  });
});
