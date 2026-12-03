import http from 'node:http';
import { afterEach, describe, expect, test } from 'vitest';
import { startGate } from '../../backend/services/serving-gate/gate-server.js';
import { GATE_LINE_TOKEN_HEADER } from '../../backend/services/serving-gate/gate-token.js';
import {
  GATE_SESSION_HEADER,
  SCRATCH_SLOT,
  createSlotRouter,
} from '../../backend/services/serving-gate/slot-router.js';
import { gateHeaders, withLease, withLineKind } from '../../backend/services/substrate-lease.js';
import { prefixLaneOf } from '../../backend/services/prefix-drift-probe.js';
import {
  SERVING_IMAGE_MIN_TOKENS,
  resolveServingLaunchConfig,
  servingLaunchArguments,
} from '../../backend/services/serving-launch-config.js';

const quiet = { info() {}, warn() {}, error() {} };
const TOKEN = 'a'.repeat(64);
const cleanups = [];

const startMockUpstream = (handler) => new Promise((resolve) => {
  const srv = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      let json = null;
      try { json = raw ? JSON.parse(raw) : null; } catch { json = null; }
      handler(req, res, json, raw);
    });
  });
  srv.listen(0, '127.0.0.1', () => {
    const { port } = srv.address();
    cleanups.push(() => new Promise((r) => srv.close(r)));
    resolve({ port, server: srv });
  });
});

const postJson = (port, path, body, headers = {}) => fetch(`http://127.0.0.1:${port}${path}`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', ...headers },
  body: JSON.stringify(body),
});

afterEach(async () => {
  while (cleanups.length) {
    const fn = cleanups.pop();
    await fn();
  }
});

describe('serving-gate sticky slot router (real loopback HTTP)', () => {
  test('pins background/external/oneshot bursts to scratch slot 0 and keeps interactive sessions sticky', async () => {
    const seen = [];
    const upstream = await startMockUpstream((req, res, json, raw) => {
      seen.push({
        idSlot: json?.id_slot,
        contentLength: Number(req.headers['content-length']),
        rawBytes: Buffer.byteLength(raw, 'utf8'),
        leakedLine: req.headers['x-neuma-line'],
        leakedToken: req.headers[GATE_LINE_TOKEN_HEADER],
        leakedSession: req.headers[GATE_SESSION_HEADER],
      });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, id_slot: json?.id_slot }));
    });
    const gate = await startGate({
      listen: { host: '127.0.0.1', port: 0 },
      upstream: { host: '127.0.0.1', port: upstream.port },
      lineToken: TOKEN,
      cap: () => 4,
      max: 4,
      slots: 6,
      log: quiet,
    });
    cleanups.push(() => gate.close());

    // 1. Two interactive portal turns land on distinct sticky slots (1 and 2).
    const rA1 = await postJson(gate.port, '/v1/chat/completions', {
      messages: [{ role: 'system', content: 'sys' }, { role: 'user', content: 'hi' }],
    }, { 'x-neuma-line': 'turn', [GATE_LINE_TOKEN_HEADER]: TOKEN, [GATE_SESSION_HEADER]: 'kisonam:chat-a' });
    const dA1 = await rA1.json();
    const rB1 = await postJson(gate.port, '/v1/chat/completions', {
      messages: [{ role: 'system', content: 'sys' }, { role: 'user', content: 'hi' }],
    }, { 'x-neuma-line': 'turn', [GATE_LINE_TOKEN_HEADER]: TOKEN, [GATE_SESSION_HEADER]: 'keir:chat-b' });
    const dB1 = await rB1.json();

    expect(dA1.id_slot).toBeGreaterThanOrEqual(1);
    expect(dB1.id_slot).toBeGreaterThanOrEqual(1);
    expect(dB1.id_slot).not.toBe(dA1.id_slot);

    // 2. Burst of background, external (untrusted token), and stateless one-shot turns ALL land on scratch slot 0.
    for (let i = 0; i < 6; i += 1) {
      const rBg = await postJson(gate.port, '/v1/chat/completions', {
        messages: [{ role: 'user', content: `bg ${i}` }],
        chat_template_kwargs: { enable_thinking: false },
      }, { 'x-neuma-line': 'background', [GATE_LINE_TOKEN_HEADER]: TOKEN });
      expect((await rBg.json()).id_slot).toBe(SCRATCH_SLOT);
    }
    const rExt = await postJson(gate.port, '/v1/chat/completions', {
      messages: [{ role: 'user', content: 'external spoof' }],
    }, { 'x-neuma-line': 'turn', [GATE_SESSION_HEADER]: 'spoofed' });
    expect((await rExt.json()).id_slot).toBe(SCRATCH_SLOT);

    // 2b. Capacity scan ('scan') passes through without id_slot so concurrent scan probes spread across slots.
    const rScan = await postJson(gate.port, '/v1/chat/completions', {
      messages: [{ role: 'user', content: 'capacity scan probe' }],
    }, { 'x-neuma-line': 'scan', [GATE_LINE_TOKEN_HEADER]: TOKEN });
    expect((await rScan.json()).id_slot).toBeUndefined();

    // 3. Returning interactive sessions hit their EXACT warm sticky slots with 0 evictions.
    const rA2 = await postJson(gate.port, '/v1/chat/completions', {
      messages: [{ role: 'system', content: 'sys' }, { role: 'user', content: 'follow-up' }],
    }, { 'x-neuma-line': 'turn', [GATE_LINE_TOKEN_HEADER]: TOKEN, [GATE_SESSION_HEADER]: 'kisonam:chat-a' });
    expect((await rA2.json()).id_slot).toBe(dA1.id_slot);

    const rB2 = await postJson(gate.port, '/v1/chat/completions', {
      messages: [{ role: 'system', content: 'sys' }, { role: 'user', content: 'follow-up' }],
    }, { 'x-neuma-line': 'turn', [GATE_LINE_TOKEN_HEADER]: TOKEN, [GATE_SESSION_HEADER]: 'keir:chat-b' });
    expect((await rB2.json()).id_slot).toBe(dB1.id_slot);

    // 4. Verify headers stripped and Content-Length recalculated accurately on every forwarded call.
    for (const req of seen) {
      expect(req.contentLength).toBe(req.rawBytes);
      expect(req.leakedLine).toBeUndefined();
      expect(req.leakedToken).toBeUndefined();
      expect(req.leakedSession).toBeUndefined();
    }

    // 5. Verify /neuma-gate telemetry reports exact slot router counts.
    const status = await (await fetch(`http://127.0.0.1:${gate.port}/neuma-gate`)).json();
    expect(status.slots.totalSlots).toBe(6);
    expect(status.slots.scratchSlot).toBe(0);
    expect(status.slots.interactiveSlots).toBe(5);
    expect(status.slots.stickyHits).toBe(2);
    expect(status.slots.stickyMisses).toBe(2);
    expect(status.slots.scratchRoutes).toBe(7);
    expect(status.slots.evictions).toBe(0);
  });

  test('never double-books an in-flight interactive slot and evicts strictly LRU among idle interactive slots', () => {
    const router = createSlotRouter({ totalSlots: 3 }); // scratch=0, interactive=[1, 2]
    const s1 = router.acquire({ kind: 'turn', sessionHeader: 'chat-1' });
    const s2 = router.acquire({ kind: 'turn', sessionHeader: 'chat-2' });
    expect(s1.slot).toBe(1);
    expect(s2.slot).toBe(2);

    // While both 1 and 2 are in flight, a 3rd interactive session overflows safely to scratch slot 0 without clobbering 1 or 2.
    const s3Busy = router.acquire({ kind: 'turn', sessionHeader: 'chat-3' });
    expect(s3Busy.slot).toBe(SCRATCH_SLOT);
    s3Busy.release();

    // Release chat-1 first (older LRU), then chat-2 (newer LRU).
    s1.release();
    s2.release();

    // Now chat-3 evicts strictly the LRU idle interactive slot (slot 1), leaving chat-2 warm on slot 2.
    const s3 = router.acquire({ kind: 'turn', sessionHeader: 'chat-3' });
    expect(s3.slot).toBe(1);
    s3.release();

    const s2Again = router.acquire({ kind: 'turn', sessionHeader: 'chat-2' });
    expect(s2Again.slot).toBe(2);
    s2Again.release();

    const snap = router.snapshot();
    expect(snap.evictions).toBe(1);
    expect(snap.stickyHits).toBe(1);
    expect(snap.overflowToScratch).toBe(1);
  });

  test('threads session affinity through withLease/gateHeaders, separates prefix lanes, and emits --image-min-tokens', async () => {
    await withLease({ kind: 'turn', label: 'Kisonam', neumaId: 'kisonam', sessionId: 'sess-42' }, async () => {
      const hdrs = gateHeaders();
      expect(hdrs['x-neuma-line']).toBe('turn');
      expect(hdrs[GATE_SESSION_HEADER]).toBe('kisonam:sess-42');
    });
    withLineKind('background', () => {
      const hdrs = gateHeaders();
      expect(hdrs['x-neuma-line']).toBe('background');
      expect(hdrs[GATE_SESSION_HEADER]).toBeUndefined();
    });

    expect(prefixLaneOf({ tools: [], messages: [{ role: 'system', content: 's' }, { role: 'user', content: 'q' }] })).toBe('oneshot');
    expect(prefixLaneOf({ tools: [{ function: { name: 'read_file' } }], messages: [{ role: 'user', content: 'q' }] })).toBe('interactive');

    const withVision = servingLaunchArguments(resolveServingLaunchConfig({
      LLAMA_SERVER_MODEL: '/m.gguf',
      LLAMA_SERVER_MMPROJ: '/p/mmproj-qwen.gguf',
    }));
    const idx = withVision.indexOf('--image-min-tokens');
    expect(idx).toBeGreaterThan(-1);
    expect(withVision[idx + 1]).toBe(String(SERVING_IMAGE_MIN_TOKENS));

    const withoutVision = servingLaunchArguments(resolveServingLaunchConfig({ LLAMA_SERVER_MODEL: '/m.gguf' }));
    expect(withoutVision).not.toContain('--image-min-tokens');
  });
});
