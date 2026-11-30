// turn-timing-probe — each model call of a turn lands one counts-only line:
// how long after the ask it left, and the server's own first-output, prefill
// and cache facts. Real files under a temp data root; no prompt text, ever.
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTempDir } from '../helpers/temp-fs.js';
import { markTurnAdmitted, markTurnAsked, markTurnHead, timedCall, timingLine } from '../../backend/services/turn-timing-probe.js';
import { consumeStream, createStreamRequest } from '../../backend/services/llm-provider.js';

const telemetry = { providerTtftMilliseconds: 812.4, providerPrefillDurationMilliseconds: 640.6, promptTokens: 9012, cachedPromptTokens: 8349 };

describe('timingLine', () => {
  it('rounds what was measured and keeps what was not as null', () => {
    expect(timingLine({ at: 100, round: 0, admittedAt: 180.4, head: 'same' }, 350.7, telemetry)).toEqual({
      round: 0, sinceAskMs: 251, lineWaitMs: 80, ttftMs: 812, prefillMs: 641, promptTokens: 9012, cachedTokens: 8349, head: 'same',
    });
    expect(timingLine({ at: 0, round: 2, admittedAt: 5, head: 'same' }, 10, null)).toEqual({
      round: 2, sinceAskMs: 10, lineWaitMs: null, ttftMs: null, prefillMs: null, promptTokens: null, cachedTokens: null, head: null,
    });
  });

  it('an asked turn the line never admitted (a witness turn) has no line wait', () => {
    expect(timingLine({ at: 100, round: 0 }, 350, telemetry).lineWaitMs).toBeNull();
  });
});

describe('timedCall', () => {
  let prior;
  let file;
  beforeEach(async () => {
    prior = process.env.NEUMA_DATA_ROOT;
    process.env.NEUMA_DATA_ROOT = await createTempDir('turn-timing');
    file = path.join(process.env.NEUMA_DATA_ROOT, 'logs', 'turn-timing.jsonl');
  });
  afterEach(() => {
    if (prior === undefined) delete process.env.NEUMA_DATA_ROOT;
    else process.env.NEUMA_DATA_ROOT = prior;
  });
  const lines = async () => (await fs.readFile(file, 'utf8').catch(() => '')).split('\n').filter(Boolean).map((l) => JSON.parse(l));

  it('times each call of an asked turn, in order, and still hands the turn its telemetry', async () => {
    const ws = {};
    const seen = [];
    markTurnAsked(ws);
    markTurnAdmitted(ws);
    markTurnAdmitted(ws); // a second admit never moves the first
    markTurnHead(ws, 'moved');
    markTurnHead(ws, 'same'); // the turn's first assembly is the one kept
    timedCall(ws, (t) => seen.push(t))(telemetry);
    await expect.poll(async () => (await lines()).length).toBe(1);
    timedCall(ws, undefined)(null);
    await expect.poll(async () => (await lines()).length).toBe(2);
    const [first, second] = await lines();
    expect(first).toMatchObject({ round: 0, ttftMs: 812, prefillMs: 641, promptTokens: 9012, cachedTokens: 8349, head: 'moved' });
    expect(first.sinceAskMs).toBeGreaterThanOrEqual(0);
    expect(first.lineWaitMs).toBeGreaterThanOrEqual(0);
    expect(first.lineWaitMs).toBeLessThanOrEqual(first.sinceAskMs);
    expect(second).toMatchObject({ round: 1, ttftMs: null, lineWaitMs: null, head: null });
    expect(seen).toEqual([telemetry]);
    expect(Object.keys(first).sort()).toEqual(['at', 'cachedTokens', 'head', 'lineWaitMs', 'prefillMs', 'promptTokens', 'round', 'sinceAskMs', 'ttftMs']);
  });

  it('a socket with no ask, or none at all, writes nothing and passes the telemetry through', async () => {
    const seen = [];
    markTurnAdmitted({});
    markTurnAdmitted(null);
    markTurnHead({}, 'same');
    markTurnHead(null, 'same');
    timedCall({}, (t) => seen.push(t))(telemetry);
    timedCall(null, (t) => seen.push(t))(telemetry);
    expect(seen).toEqual([telemetry, telemetry]);
    await new Promise((r) => setTimeout(r, 50));
    expect(await lines()).toEqual([]);
  });

  it('records non-null promptTokens on disk from real HTTP stream telemetry (buildProviderStreamTelemetry wire)', async () => {
    const wire = [
      `data: ${JSON.stringify({ choices: [{ delta: { content: 'hello' }, finish_reason: 'stop' }] })}`,
      `data: ${JSON.stringify({
        choices: [],
        usage: {
          prompt_tokens: 4321,
          completion_tokens: 12,
          prompt_tokens_details: { cached_tokens: 3000 },
        },
        timings: { prompt_ms: 42.5 },
      })}`,
      'data: [DONE]',
      '',
    ].join('\n');
    const server = http.createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.end(wire);
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    try {
      const ws = {};
      markTurnAsked(ws);
      markTurnAdmitted(ws);
      markTurnHead(ws, 'same');
      const stream = await createStreamRequest(
        [{ role: 'user', content: 'ping' }],
        {
          route: {
            provider: 'openai',
            endpoint: `http://127.0.0.1:${server.address().port}`,
            apiKey: 'wire-key',
            model: 'wire-model',
          },
          maxTokens: 16,
        },
      );
      let observedTelemetry = null;
      await consumeStream(stream, () => {}, {
        onTelemetry: timedCall(ws, (t) => { observedTelemetry = t; }),
      });
      await expect.poll(async () => (await lines()).length).toBe(1);
      const [recorded] = await lines();
      expect(observedTelemetry.promptTokens).toBe(4321);
      expect(recorded).toMatchObject({
        round: 0,
        promptTokens: 4321,
        cachedTokens: 3000,
        prefillMs: 43,
        head: 'same',
      });
      expect(recorded.ttftMs).toBeGreaterThanOrEqual(0);
    } finally {
      await new Promise((r) => server.close(r));
    }
  });
});
