// THE SERVING GATE — one door in front of the house's model (backend/services/serving-gate/). Real HTTP both ways: a
// real local server that streams its answers slowly and counts how many it is answering at once, and the real gate in
// front of it on its own port. Nothing is faked in the path the gate claims: who goes in, when, and what passes.
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { createTempDir } from '../helpers/temp-fs.js';
import { bodyMeasure, startGate } from '../../backend/services/serving-gate/gate-server.js';
import { IMAGE_TOKENS_ESTIMATE, nextThrough, gateKindOf, tokensOf } from '../../backend/services/serving-gate/gate-law.js';
import {
  GATE_LINE_TOKEN_HEADER,
  clearGateLineToken,
  generateGateLineToken,
  readGateLineToken,
  tokenMatches,
  writeGateLineToken,
} from '../../backend/services/serving-gate/gate-token.js';
import { gateHeaders } from '../../backend/services/substrate-lease.js';

const quiet = { info: () => {} };
const closers = [];
afterEach(async () => { while (closers.length) await closers.pop()(); });

// impure — the stand-in for llama-server: streams `chunks` SSE lines `gapMs` apart, counts who is in flight.
const startModel = async ({ gapMs = 60, chunks = 4 } = {}) => {
  const seen = { now: 0, most: 0, kinds: [], order: [] };
  const server = http.createServer((req, res) => {
    if (req.method === 'GET') { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"status":"ok"}'); return; }
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      const tag = JSON.parse(raw).tag;
      seen.now += 1; seen.most = Math.max(seen.most, seen.now); seen.kinds.push(req.headers['x-neuma-line'] ?? 'none'); seen.order.push(tag);
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      let n = 0;
      const tick = setInterval(() => {
        n += 1;
        res.write(`data: {"tag":"${tag}","n":${n}}\n\n`);
        if (n >= chunks) { clearInterval(tick); seen.now -= 1; res.end('data: [DONE]\n\n'); }
      }, gapMs);
      res.on('close', () => { if (n < chunks) { clearInterval(tick); seen.now -= 1; } });
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  closers.push(() => new Promise((r) => { server.closeAllConnections(); server.close(() => r()); }));
  return { port: server.address().port, seen };
};

const startGateBefore = async (model, { cap = 3, pool = null } = {}) => {
  const gate = await startGate({ listen: { host: '127.0.0.1', port: 0 }, upstream: { host: '127.0.0.1', port: model.port }, cap: () => cap, pool: () => pool, log: quiet });
  closers.push(gate.close);
  return gate;
};

// impure — one generation through the gate, read to its end.
const ask = (gate, { kind = null, tag = 'x', maxTokens = 64, signal } = {}) => fetch(`http://127.0.0.1:${gate.port}/v1/chat/completions`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', ...(kind ? { 'x-neuma-line': kind } : {}) },
  body: JSON.stringify({ tag, max_tokens: maxTokens, messages: [{ role: 'user', content: 'hi' }] }),
  signal,
}).then((r) => r.text());

describe('the law (pure)', () => {
  test('a caller that names no kind is held like the house\'s own work', () => {
    expect(gateKindOf(undefined)).toBe('external');
    expect(gateKindOf('turn')).toBe('turn');
    expect(gateKindOf('anything')).toBe('external');
  });
  test('the operator\'s chat goes ahead of the house; the house never takes its last place', () => {
    const member = { kind: 'member', tokens: 10 };
    const turn = { kind: 'turn', tokens: 10 };
    expect(nextThrough({ cap: 3, running: [member, member], waiting: [member, turn] })).toBe(1);
    expect(nextThrough({ cap: 3, running: [member, member], waiting: [member] })).toBe(-1);
    expect(nextThrough({ cap: 9, running: [turn, turn, turn, turn], waiting: [turn] })).toBe(-1);
  });
  test('a request that would outgrow the pool beside the ones generating waits; alone it always goes in', () => {
    const big = { kind: 'turn', tokens: 700 };
    expect(nextThrough({ cap: 4, pool: 1000, running: [big], waiting: [big] })).toBe(-1);
    expect(nextThrough({ cap: 4, pool: 1000, running: [], waiting: [{ kind: 'turn', tokens: 5000 }] })).toBe(0);
    expect(tokensOf({ promptChars: 300, maxTokens: 100 })).toBe(200);
    expect(tokensOf({ promptChars: 300, imageCount: 2, maxTokens: 100 })).toBe(200 + 2 * IMAGE_TOKENS_ESTIMATE);
  });

  test('bodyMeasure strips multimodal base64 payloads and reserves per-image tokens instead of counting base64 as text', () => {
    const megaBase64 = 'A'.repeat(1_200_000);
    const openAIVision = JSON.stringify({
      max_tokens: 512,
      messages: [{
        role: 'user',
        content: [
          { type: 'text', text: 'Describe this screenshot.' },
          { type: 'image_url', image_url: { url: `data:image/png;base64,${megaBase64}` } },
        ],
      }],
    });
    const m1 = bodyMeasure(openAIVision);
    expect(m1.imageCount).toBe(1);
    expect(m1.promptChars).toBeLessThan(200);
    expect(tokensOf(m1)).toBeLessThan(IMAGE_TOKENS_ESTIMATE + 600);

    const anthropicImage = JSON.stringify({
      max_tokens: 256,
      messages: [{
        role: 'user',
        content: [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: megaBase64 } }],
      }],
    });
    const m2 = bodyMeasure(anthropicImage);
    expect(m2.imageCount).toBe(1);
    expect(m2.promptChars).toBeLessThan(100);

    const inlineDataUri = JSON.stringify({
      max_tokens: 128,
      messages: [{ role: 'user', content: `Look at data:image/png;base64,${megaBase64} please` }],
    });
    const m3 = bodyMeasure(inlineDataUri);
    expect(m3.imageCount).toBe(1);
    expect(m3.promptChars).toBeLessThan(100);
  });

  test('tokenMatches is timing-safe and fail-closed on missing, wrong, or non-string inputs', () => {
    const tok = generateGateLineToken();
    expect(tok).toMatch(/^[0-9a-f]{64}$/);
    expect(tokenMatches(tok, tok)).toBe(true);
    expect(tokenMatches(tok, `${tok.slice(0, -1)}${tok.endsWith('0') ? '1' : '0'}`)).toBe(false);
    expect(tokenMatches(tok, tok.slice(0, 10))).toBe(false);
    expect(tokenMatches(tok, undefined)).toBe(false);
    expect(tokenMatches(tok, [tok])).toBe(false);
    expect(tokenMatches('', tok)).toBe(false);
  });
});

describe('the gate, over real HTTP', () => {
  test('six of the house\'s requests at a measured ceiling of 3: never more than two at once, all answered', async () => {
    const model = await startModel();
    const gate = await startGateBefore(model, { cap: 3 });
    const answers = await Promise.all(Array.from({ length: 6 }, (_, i) => ask(gate, { kind: 'member', tag: `m${i}` })));
    expect(answers.every((a) => a.includes('[DONE]'))).toBe(true);
    expect(model.seen.most).toBe(2);
  });

  test('the operator\'s chat goes in at once beside the house\'s, and nothing past the ceiling runs', async () => {
    const model = await startModel({ gapMs: 80 });
    const gate = await startGateBefore(model, { cap: 3 });
    const house = Array.from({ length: 5 }, (_, i) => ask(gate, { tag: `h${i}` })); // no kind named: held like the house
    await new Promise((r) => setTimeout(r, 40));
    const t0 = Date.now();
    await ask(gate, { kind: 'turn', tag: 'op' });
    const opMs = Date.now() - t0;
    await Promise.all(house);
    expect(opMs).toBeLessThan(80 * 4 + 200); // its own answer only, never behind the house's queue
    expect(model.seen.order.indexOf('op')).toBeLessThan(model.seen.order.indexOf('h4'));
    expect(model.seen.most).toBeLessThanOrEqual(3);
  });

  test('however wide a measurement reads, four is the most that ever run at once', async () => {
    const model = await startModel();
    const gate = await startGateBefore(model, { cap: 10 });
    await Promise.all(Array.from({ length: 8 }, (_, i) => ask(gate, { kind: 'turn', tag: `t${i}` })));
    expect(model.seen.most).toBe(4);
  });

  test('a request goes in only when it fits the pool beside what is generating', async () => {
    const model = await startModel();
    const gate = await startGateBefore(model, { cap: 4, pool: 1000 });
    // each asks ~460 tokens of room (a short prompt + max_tokens 450): two fit, a third waits for room
    await Promise.all(Array.from({ length: 4 }, (_, i) => ask(gate, { kind: 'turn', tag: `p${i}`, maxTokens: 450 })));
    expect(model.seen.most).toBe(2);
  });

  test('reads pass straight through while every place is taken', async () => {
    const model = await startModel({ gapMs: 100 });
    const gate = await startGateBefore(model, { cap: 1 });
    const busy = Promise.all([ask(gate, { kind: 'turn' }), ask(gate, { kind: 'turn' })]);
    await new Promise((r) => setTimeout(r, 30));
    const t0 = Date.now();
    const health = await fetch(`http://127.0.0.1:${gate.port}/health`).then((r) => r.json());
    expect(health.status).toBe('ok');
    expect(Date.now() - t0).toBeLessThan(100);
    const status = await fetch(`http://127.0.0.1:${gate.port}/neuma-gate`).then((r) => r.json());
    expect(status).toMatchObject({ cap: 1, max: 4 });
    expect(status.running).toHaveLength(1);
    expect(status.waiting).toHaveLength(1);
    await busy;
  });

  test('a caller that leaves while it waits is never sent, and its place is not lost to the line', async () => {
    const model = await startModel({ gapMs: 60 });
    const gate = await startGateBefore(model, { cap: 1 });
    const first = ask(gate, { kind: 'turn', tag: 'first' });
    const leaving = new AbortController();
    const left = ask(gate, { kind: 'turn', tag: 'left', signal: leaving.signal }).catch(() => 'left');
    await new Promise((r) => setTimeout(r, 30));
    leaving.abort();
    await first;
    expect(await left).toBe('left');
    await ask(gate, { kind: 'turn', tag: 'after' });
    expect(model.seen.order).toEqual(['first', 'after']);
  });

  test('behind the gate the server answers only the gate\'s key: the gate carries it, a direct caller is refused', async () => {
    const KEY = 'ab'.repeat(32);
    const server = http.createServer((req, res) => {
      const ok = req.headers.authorization === `Bearer ${KEY}`;
      res.writeHead(ok ? 200 : 401, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok }));
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    closers.push(() => new Promise((r) => { server.closeAllConnections(); server.close(() => r()); }));
    const gate = await startGate({ listen: { host: '127.0.0.1', port: 0 }, upstream: { host: '127.0.0.1', port: server.address().port }, upstreamKey: KEY, cap: () => 2, log: quiet });
    closers.push(gate.close);
    const through = await fetch(`http://127.0.0.1:${gate.port}/v1/chat/completions`, { method: 'POST', headers: { authorization: 'Bearer something-else' }, body: '{"messages":[]}' });
    expect(through.status).toBe(200);
    const direct = await fetch(`http://127.0.0.1:${server.address().port}/v1/chat/completions`, { method: 'POST', body: '{"messages":[]}' });
    expect(direct.status).toBe(401);
  });

  test('a model server that is not there answers 502, and the place is given back', async () => {
    const gate = await startGate({ listen: { host: '127.0.0.1', port: 0 }, upstream: { host: '127.0.0.1', port: 9 }, cap: () => 1, log: quiet });
    closers.push(gate.close);
    const r1 = await fetch(`http://127.0.0.1:${gate.port}/v1/chat/completions`, { method: 'POST', body: '{"messages":[]}' });
    const r2 = await fetch(`http://127.0.0.1:${gate.port}/v1/chat/completions`, { method: 'POST', body: '{"messages":[]}' });
    expect([r1.status, r2.status]).toEqual([502, 502]);
    expect((await fetch(`http://127.0.0.1:${gate.port}/neuma-gate`).then((r) => r.json())).running).toHaveLength(0);
  });

  test('chunked POST bodies drop transfer-encoding when forwarded with content-length', async () => {
    let seenHeaders = null;
    const server = http.createServer((req, res) => {
      seenHeaders = req.headers;
      req.resume();
      req.on('end', () => { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"ok":true}'); });
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    closers.push(() => new Promise((r) => { server.closeAllConnections(); server.close(() => r()); }));
    const gate = await startGate({ listen: { host: '127.0.0.1', port: 0 }, upstream: { host: '127.0.0.1', port: server.address().port }, cap: () => 1, log: quiet });
    closers.push(gate.close);
    const payload = JSON.stringify({ messages: [{ role: 'user', content: 'chunked' }] });
    const status = await new Promise((resolve, reject) => {
      const req = http.request({
        host: '127.0.0.1', port: gate.port, path: '/v1/chat/completions', method: 'POST',
        headers: { 'content-type': 'application/json', 'transfer-encoding': 'chunked' },
      }, (res) => { res.resume(); res.on('end', () => resolve(res.statusCode)); });
      req.on('error', reject);
      req.write(payload.slice(0, 12));
      req.end(payload.slice(12));
    });
    expect(status).toBe(200);
    expect(seenHeaders['transfer-encoding']).toBeUndefined();
    expect(seenHeaders['content-length']).toBe(String(Buffer.byteLength(payload)));
  });

  test('vision base64 requests do not deadlock the gate pool (1MB PNG counts as ~1200 image tokens, not ~400K text tokens)', async () => {
    const model = await startModel({ gapMs: 50, chunks: 3 });
    // Pool of 10K fits two vision requests (~1750 tokens each) easily; under the old JSON.stringify/3 bug
    // each 1.2MB base64 payload measured ~400K tokens and forced serialization/deadlock against pool.
    const gate = await startGateBefore(model, { cap: 3, pool: 10_000 });
    const megaBase64 = 'A'.repeat(1_200_000);
    const sendVision = (tag) => fetch(`http://127.0.0.1:${gate.port}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-neuma-line': 'turn' },
      body: JSON.stringify({
        tag,
        max_tokens: 512,
        messages: [{
          role: 'user',
          content: [
            { type: 'text', text: 'What is in this image?' },
            { type: 'image_url', image_url: { url: `data:image/png;base64,${megaBase64}` } },
          ],
        }],
      }),
    }).then((r) => r.text());
    const answers = await Promise.all([sendVision('v1'), sendVision('v2')]);
    expect(answers.every((a) => a.includes('[DONE]'))).toBe(true);
    expect(model.seen.most).toBe(2);
  });

  test('lineToken enforces x-neuma-line priority (valid token gets turn/scan; missing or wrong token downgrades to external) and is stripped upstream', async () => {
    const LINE_TOKEN = generateGateLineToken();
    const seenTokenHeaders = [];
    const seen = { now: 0, most: 0, order: [] };
    const server = http.createServer((req, res) => {
      seenTokenHeaders.push({ method: req.method, path: req.url, token: req.headers[GATE_LINE_TOKEN_HEADER] });
      if (req.method === 'GET') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end('{"status":"ok"}');
        return;
      }
      let raw = '';
      req.on('data', (c) => { raw += c; });
      req.on('end', () => {
        const tag = JSON.parse(raw).tag;
        seen.now += 1;
        seen.most = Math.max(seen.most, seen.now);
        seen.order.push(tag);
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        let n = 0;
        const tick = setInterval(() => {
          n += 1;
          res.write(`data: {"tag":"${tag}","n":${n}}\n\n`);
          if (n >= 4) { clearInterval(tick); seen.now -= 1; res.end('data: [DONE]\n\n'); }
        }, 70);
        res.on('close', () => { if (n < 4) { clearInterval(tick); seen.now -= 1; } });
      });
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    closers.push(() => new Promise((r) => { server.closeAllConnections(); server.close(() => r()); }));

    const gate = await startGate({
      listen: { host: '127.0.0.1', port: 0 },
      upstream: { host: '127.0.0.1', port: server.address().port },
      lineToken: LINE_TOKEN,
      cap: () => 3,
      log: quiet,
    });
    closers.push(gate.close);

    const post = (tag, kind, token = undefined) => fetch(`http://127.0.0.1:${gate.port}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(kind ? { 'x-neuma-line': kind } : {}),
        ...(token !== undefined ? { [GATE_LINE_TOKEN_HEADER]: token } : {}),
      },
      body: JSON.stringify({ tag, max_tokens: 32, messages: [{ role: 'user', content: 'hi' }] }),
    }).then((r) => r.text());

    // Fill the 2 non-operator slots (cap - 1 = 2) with external callers.
    const bg1 = post('e1', 'member', LINE_TOKEN);
    const bg2 = post('e2', 'member', LINE_TOKEN);
    await new Promise((r) => setTimeout(r, 25));

    // Spoofed turn (no token) and spoofed scan (wrong token) must be downgraded to 'external' and wait!
    const spoofMissing = post('spoof-none', 'turn');
    const spoofWrong = post('spoof-wrong', 'scan', 'ff'.repeat(32));
    await new Promise((r) => setTimeout(r, 25));

    const mid = await fetch(`http://127.0.0.1:${gate.port}/neuma-gate`).then((r) => r.json());
    expect(mid.running).toHaveLength(2);
    expect(mid.waiting.map((w) => w.kind)).toEqual(['external', 'external']);

    // Authentic operator turn with valid token immediately takes the 3rd (operator-reserved) slot ahead of spoofers!
    const realTurn = post('real-turn', 'turn', LINE_TOKEN);
    await new Promise((r) => setTimeout(r, 25));
    const withOp = await fetch(`http://127.0.0.1:${gate.port}/neuma-gate`).then((r) => r.json());
    expect(withOp.running.some((r) => r.kind === 'turn')).toBe(true);

    // Authentic scan with valid token is recognized as 'scan' (waits in line as 'scan', not 'external').
    const realScan = post('real-scan', 'scan', LINE_TOKEN);
    await new Promise((r) => setTimeout(r, 20));
    const withScan = await fetch(`http://127.0.0.1:${gate.port}/neuma-gate`).then((r) => r.json());
    expect(withScan.waiting.some((w) => w.kind === 'scan')).toBe(true);

    // GET read also strips x-neuma-line-token upstream.
    await fetch(`http://127.0.0.1:${gate.port}/health`, { headers: { [GATE_LINE_TOKEN_HEADER]: LINE_TOKEN } });

    await Promise.all([bg1, bg2, spoofMissing, spoofWrong, realTurn, realScan]);
    // Authentic turn entered ahead of spoofed waiters.
    expect(seen.order.indexOf('real-turn')).toBeLessThan(seen.order.indexOf('spoof-none'));
    expect(seen.order.indexOf('real-turn')).toBeLessThan(seen.order.indexOf('spoof-wrong'));
    // Every single upstream request had x-neuma-line-token stripped.
    expect(seenTokenHeaders.length).toBeGreaterThanOrEqual(7);
    expect(seenTokenHeaders.every((h) => h.token === undefined)).toBe(true);
  });

  test('gate-token persists atomically at mode 0o600 beside substrate-claim.json and gateHeaders attaches it', async () => {
    const dir = await createTempDir('gate-token');
    const priorDir = process.env.NEUMA_SUBSTRATE_CLAIM_DIR;
    process.env.NEUMA_SUBSTRATE_CLAIM_DIR = dir;
    closers.push(async () => {
      if (priorDir === undefined) delete process.env.NEUMA_SUBSTRATE_CLAIM_DIR;
      else process.env.NEUMA_SUBSTRATE_CLAIM_DIR = priorDir;
    });

    const tok = generateGateLineToken();
    const writtenPath = writeGateLineToken(tok);
    expect(writtenPath).toBe(path.join(dir, 'serving-gate-token'));
    const stat = await fs.stat(writtenPath);
    expect(stat.mode & 0o777).toBe(0o600);
    expect(readGateLineToken()).toBe(tok);
    expect(gateHeaders()).toEqual({ 'x-neuma-line': 'turn', [GATE_LINE_TOKEN_HEADER]: tok });

    // Guarded clear with wrong token leaves the live token intact; matching token removes it.
    clearGateLineToken('00'.repeat(32));
    expect(readGateLineToken()).toBe(tok);
    clearGateLineToken(tok);
    expect(readGateLineToken()).toBeNull();
    expect(gateHeaders()).toEqual({ 'x-neuma-line': 'turn' });
  });
});
