/**
 * THE SERVING GATE — the house's model server's one door (gate-law.js holds who goes in).
 *
 * It listens where callers already find the model and forwards to the server's own private port. A generation
 * (chat, completion, infill) waits for its place under the law and holds it until its answer is fully sent, cancelled
 * or failed; a read (health, props, slots, metrics, models, tokenize) passes straight through, so every probe and
 * attestation that reads the server keeps reading it. GET /neuma-gate says what the gate holds now.
 *
 * impure (HTTP in and out, the gate's own queue).
 */
import http from 'node:http';
import { gateKindOf, nextThrough, tokensOf } from './gate-law.js';
import { GATE_LINE_TOKEN_HEADER, tokenMatches } from './gate-token.js';
import { createSlotRouter, GATE_SESSION_HEADER, injectSlotIntoBody } from './slot-router.js';

const GENERATE = new Set(['/v1/chat/completions', '/chat/completions', '/v1/completions', '/completions', '/completion', '/infill', '/v1/responses']);
const BODY_MAX = 256 * 1024 * 1024;
const STATUS_PATH = '/neuma-gate';
const IMAGE_BLOCK_TYPES = new Set(['image_url', 'image', 'input_image']);
const DATA_IMAGE_RE = /data:image\/[^;\s"']+;base64,[A-Za-z0-9+/=]+/g;

// Pure — strip base64 image data URIs from a string, returning remaining chars and image count.
const measureString = (str) => {
  if (!str.includes('data:image/')) return { chars: str.length, images: 0 };
  let images = 0;
  let stripped = 0;
  for (const match of str.matchAll(DATA_IMAGE_RE)) {
    images += 1;
    stripped += match[0].length;
  }
  return { chars: str.length - stripped, images };
};

// Pure — recursively count text characters and multimodal image blocks without counting base64 payloads as text.
const measureValue = (node) => {
  if (node === null || node === undefined) return { chars: 0, images: 0 };
  if (typeof node === 'string') return measureString(node);
  if (typeof node !== 'object') return { chars: String(node).length, images: 0 };
  if (Array.isArray(node)) {
    let chars = 0;
    let images = 0;
    for (const item of node) {
      const m = measureValue(item);
      chars += m.chars;
      images += m.images;
    }
    return { chars, images };
  }
  if (IMAGE_BLOCK_TYPES.has(node.type)) return { chars: 0, images: 1 };
  let chars = 0;
  let images = 0;
  for (const [k, v] of Object.entries(node)) {
    const m = measureValue(v);
    chars += k.length + m.chars;
    images += m.images;
  }
  return { chars, images };
};

// Pure — the prompt's characters, multimodal image count, and asked answer length from a request body (JSON or not).
export const bodyMeasure = (raw) => {
  try {
    const body = JSON.parse(raw);
    let promptChars = 0;
    let imageCount = 0;
    const add = (m) => { promptChars += m.chars; imageCount += m.images; };
    if (Array.isArray(body?.messages)) {
      add(measureValue(body.messages));
      if (body.tools) add(measureValue(body.tools));
    } else if (body?.input !== undefined) {
      add(measureValue(body.input));
      if (body.instructions) add(measureValue(body.instructions));
      if (body.tools) add(measureValue(body.tools));
    } else {
      add(measureValue(body?.prompt ?? raw));
      if (Array.isArray(body?.image_data)) imageCount += body.image_data.length;
    }
    const maxTokens = body?.max_tokens ?? body?.max_completion_tokens ?? body?.n_predict ?? null;
    return { promptChars, imageCount, maxTokens: Number.isInteger(maxTokens) && maxTokens > 0 ? maxTokens : null };
  } catch {
    const m = measureString(String(raw ?? ''));
    return { promptChars: m.chars, imageCount: m.images, maxTokens: null };
  }
};

/**
 * Start the gate.
 * @param {{ listen: {host: string, port: number}, upstream: {host: string, port: number}, upstreamKey?: ?string,
 *   lineToken?: ?string, cap: () => number, max?: number, pool?: () => (number|null), answerReserve?: number, log?: object }} opts
 *   cap/pool are read at every decision, so a new measurement or a new pool takes effect at once
 * @returns {Promise<{ server: http.Server, port: number, state: () => object, close: () => Promise<void> }>}
 */
export const startGate = ({ listen, upstream, upstreamKey = null, lineToken = null, cap, max = 4, pool = () => null, slots = null, answerReserve = 8192, log = console }) => {
  const running = new Set();
  const waiting = [];
  const slotRouter = createSlotRouter({ totalSlots: slots });

  const decide = () => {
    for (;;) {
      const i = nextThrough({ cap: cap(), max, pool: pool(), running: [...running], waiting });
      if (i < 0) return;
      const [entry] = waiting.splice(i, 1);
      running.add(entry);
      entry.go();
    }
  };
  const release = (entry) => {
    if (entry.done) return;
    entry.done = true;
    entry.releaseSlot?.();
    running.delete(entry);
    const at = waiting.indexOf(entry);
    if (at >= 0) waiting.splice(at, 1);
    decide();
  };

  // impure — forward one request, streaming both ways; `onEnd` once the exchange is over, however it ends.
  const forward = (req, res, body, onEnd = () => {}) => {
    const headers = { ...req.headers, host: `${upstream.host}:${upstream.port}` };
    // Never leak internal gate headers upstream.
    delete headers[GATE_LINE_TOKEN_HEADER];
    delete headers['x-neuma-line'];
    delete headers[GATE_SESSION_HEADER];
    // Behind the gate the server answers only the gate's key, whatever a caller sent.
    if (upstreamKey) headers.authorization = `Bearer ${upstreamKey}`;
    if (body) {
      delete headers['transfer-encoding'];
      headers['content-length'] = String(body.length);
    }
    const out = http.request({ host: upstream.host, port: upstream.port, method: req.method, path: req.url, headers }, (answer) => {
      res.writeHead(answer.statusCode ?? 502, answer.headers);
      answer.pipe(res);
      answer.on('end', onEnd);
      answer.on('error', onEnd);
    });
    out.on('error', (err) => {
      onEnd();
      if (!res.headersSent) res.writeHead(502, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { message: `the model server did not answer: ${err.message}` } }));
    });
    res.on('close', () => { onEnd(); if (!out.destroyed) out.destroy(); });
    if (body) out.end(body); else req.pipe(out);
  };

  const state = () => ({
    cap: Math.min(cap(), max), max, pool: pool(),
    running: [...running].map(({ kind, tokens, slot }) => ({ kind, tokens, ...(slot !== undefined && slot !== null ? { slot } : {}) })),
    waiting: waiting.map(({ kind, tokens }) => ({ kind, tokens })),
    slots: slotRouter.snapshot(),
  });

  const server = http.createServer((req, res) => {
    const path = String(req.url || '').split('?')[0];
    if (req.method === 'GET' && path === STATUS_PATH) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(state()));
      return;
    }
    if (req.method !== 'POST' || !GENERATE.has(path)) { forward(req, res, null); return; }
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > BODY_MAX) { res.writeHead(413).end(); req.destroy(); return; }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (res.writableEnded) return;
      const body = Buffer.concat(chunks);
      const rawText = body.toString('utf8');
      let bodyObj = null;
      try { bodyObj = JSON.parse(rawText); } catch { bodyObj = null; }
      const trustedLine = !lineToken || tokenMatches(lineToken, req.headers[GATE_LINE_TOKEN_HEADER]);
      const kind = trustedLine ? gateKindOf(req.headers['x-neuma-line']) : 'external';
      const sessionHeader = trustedLine ? req.headers[GATE_SESSION_HEADER] : null;
      const entry = {
        kind,
        tokens: tokensOf(bodyMeasure(rawText), answerReserve),
        slot: null,
        releaseSlot: null,
        done: false,
        go: () => {
          const route = slotRouter.acquire({ kind, sessionHeader, bodyObj, tokens: entry.tokens });
          entry.slot = route.slot;
          entry.releaseSlot = route.release;
          const routedBody = injectSlotIntoBody(body, route.slot);
          forward(req, res, routedBody, () => release(entry));
        },
      };
      // A caller that leaves while it waits gives up its place in line.
      res.on('close', () => { if (!running.has(entry)) release(entry); });
      waiting.push(entry);
      decide();
    });
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(listen.port, listen.host, () => {
      server.off('error', reject);
      const { port } = server.address();
      log.info?.('serving gate listening', { listen: `${listen.host}:${port}`, upstream: `${upstream.host}:${upstream.port}`, max });
      resolve({
        server, port, state,
        close: () => new Promise((done) => { server.closeAllConnections?.(); server.close(() => done()); }),
      });
    });
  });
};
