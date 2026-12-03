/**
 * THE SERVING GATE'S STICKY SLOT ROUTER — keeps active interactive sessions on their warm KV slots
 * (`1 .. totalSlots - 1`) and isolates stateless/background/external bursts onto scratch slot `0`.
 *
 * Why: live serving logs (2026-11-28, 4,686 turns) showed 1,260 LRU slot evictions (6.55M tokens wiped)
 * and 11.4 s median TTFT because short `tools=0, msgs<=3` background/one-shot probes (184 of 187
 * `system:0` busts and 116 of 123 `chat_template_kwargs` flips) landed in llama-server's shared LRU pool
 * and evicted 50K–120K-token warm portal chats. Pinning background/external/one-shot work to slot `0`
 * and pinning each interactive session to its own sticky slot eliminates cross-lane cache thrash.
 *
 * Pure logic + in-memory state machine (no I/O).
 */
import { createHash } from 'node:crypto';

export const GATE_SESSION_HEADER = 'x-neuma-session';
export const SCRATCH_SLOT = 0;

const SCRATCH_KINDS = new Set(['background', 'external', 'bench']);
const PASSTHROUGH_KINDS = new Set(['scan']);
const MAX_SESSION_KEY_LEN = 160;

// Pure — bounded canonical session key from a header, or null if absent/invalid.
export const normalizeSessionKey = (raw) => {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_SESSION_KEY_LEN) return null;
  return /[\r\n\0]/.test(trimmed) ? null : trimmed;
};

// Pure — derive a deterministic affinity key from a multi-turn or tool-carrying request body when
// the caller did not send `x-neuma-session`. Stateless 1-turn prompts (tools=0, msgs<=3) return null.
export const deriveBodySessionKey = (bodyObj) => {
  if (!bodyObj || typeof bodyObj !== 'object') return null;
  const msgs = Array.isArray(bodyObj.messages) ? bodyObj.messages : [];
  const tools = Array.isArray(bodyObj.tools) ? bodyObj.tools : [];
  if (tools.length === 0 && msgs.length <= 3) return null;
  const sys = msgs[0]?.role === 'system' ? JSON.stringify(msgs[0]?.content ?? '') : '';
  const toolNames = tools.map((t) => String(t?.function?.name || '')).sort().join(',');
  const firstUser = msgs.find((m) => m?.role === 'user')?.content;
  const anchor = typeof firstUser === 'string' ? firstUser.slice(0, 256) : '';
  const hash = createHash('sha256').update(`${sys}\0${toolNames}\0${anchor}`).digest('hex').slice(0, 16);
  return `auto:${hash}`;
};

/**
 * Pure — decide how a generation request should be routed to a llama-server slot.
 * @param {string} kind - gate kind ('turn'|'member'|'wake'|'background'|'scan'|'external')
 * @param {unknown} sessionHeader - raw `x-neuma-session` header (trusted callers only)
 * @param {object|null} bodyObj - parsed JSON request body, or null
 * @returns {{ mode: 'explicit', slot: number } | { mode: 'scratch' } | { mode: 'sticky', key: string }}
 */
export const classifySlotRequest = (kind, sessionHeader, bodyObj) => {
  if (bodyObj && Number.isInteger(bodyObj.id_slot) && bodyObj.id_slot >= 0) {
    return { mode: 'explicit', slot: bodyObj.id_slot };
  }
  // Capacity scans measure parallel server throughput on a quiet server; pinning all N concurrent
  // probes to slot 0 would serialize them. Pass through so llama-server spreads them across slots.
  if (PASSTHROUGH_KINDS.has(kind)) return { mode: 'passthrough' };
  if (SCRATCH_KINDS.has(kind)) return { mode: 'scratch' };
  const explicitKey = normalizeSessionKey(sessionHeader);
  if (explicitKey) return { mode: 'sticky', key: explicitKey };
  const derivedKey = deriveBodySessionKey(bodyObj);
  if (derivedKey) return { mode: 'sticky', key: derivedKey };
  return { mode: 'scratch' };
};

/**
 * Pure — inject `id_slot` into a JSON generation body buffer, returning a new Buffer.
 * Returns the original buffer untouched if `slot` is not a non-negative integer or the body is not a JSON object.
 * @param {Buffer} rawBuffer
 * @param {number|null} slot
 * @returns {Buffer}
 */
export const injectSlotIntoBody = (rawBuffer, slot) => {
  if (!Number.isInteger(slot) || slot < 0 || !Buffer.isBuffer(rawBuffer)) return rawBuffer;
  try {
    const parsed = JSON.parse(rawBuffer.toString('utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return rawBuffer;
    if (parsed.id_slot === slot) return rawBuffer;
    parsed.id_slot = slot;
    return Buffer.from(JSON.stringify(parsed), 'utf8');
  } catch {
    return rawBuffer;
  }
};

/**
 * Create an in-memory sticky LRU slot router for one llama-server behind the gate.
 * Slot 0 is reserved for scratch/background/external work; slots `1 .. totalSlots - 1` hold sticky
 * interactive sessions. When `totalSlots <= 1` or unset, routing is a no-op pass-through.
 * @param {{ totalSlots?: number|null }} [opts]
 */
export const createSlotRouter = ({ totalSlots = null } = {}) => {
  const nSlots = Number.isInteger(totalSlots) && totalSlots > 0 ? totalSlots : null;
  const interactiveIds = nSlots && nSlots > 1
    ? Array.from({ length: nSlots - 1 }, (_, i) => i + 1)
    : [];

  let tick = 0;
  const inFlight = new Map();   // slot -> active count
  const slotToKey = new Map();  // slot -> session key
  const keyToSlot = new Map();  // session key -> slot
  const lastUsed = new Map();   // slot -> monotonic tick
  const slotTokens = new Map(); // slot -> last known context tokens (for value-weighted eviction)
  const stats = { stickyHits: 0, stickyMisses: 0, scratchRoutes: 0, explicitRoutes: 0, evictions: 0, overflowToScratch: 0 };

  const bump = (slot) => { tick += 1; lastUsed.set(slot, tick); };
  const activeCount = (slot) => inFlight.get(slot) || 0;
  const markStart = (slot, tokens = null) => {
    inFlight.set(slot, activeCount(slot) + 1);
    if (Number.isFinite(tokens) && tokens > 0) slotTokens.set(slot, tokens);
    bump(slot);
  };
  const markEnd = (slot) => {
    const next = activeCount(slot) - 1;
    if (next <= 0) inFlight.delete(slot); else inFlight.set(slot, next);
    bump(slot);
  };

  // Value-weighted retention score: higher cached re-prefill cost resists eviction over tiny idle chats.
  const retentionScore = (slot) => {
    const cached = slotTokens.get(slot) || 1;
    const age = Math.max(0, tick - (lastUsed.get(slot) || 0));
    return cached / (1 + age / 4);
  };

  const assignInteractive = (slot, key) => {
    const prevKey = slotToKey.get(slot);
    if (prevKey !== undefined && prevKey !== key) {
      if (keyToSlot.get(prevKey) === slot) keyToSlot.delete(prevKey);
      stats.evictions += 1;
    }
    const oldSlot = keyToSlot.get(key);
    if (oldSlot !== undefined && oldSlot !== slot && slotToKey.get(oldSlot) === key) {
      slotToKey.delete(oldSlot);
    }
    slotToKey.set(slot, key);
    keyToSlot.set(key, slot);
  };

  const pickInteractiveSlot = (key) => {
    const existing = keyToSlot.get(key);
    if (existing !== undefined && activeCount(existing) === 0) {
      stats.stickyHits += 1;
      return existing;
    }
    const empty = interactiveIds.find((s) => !slotToKey.has(s) && activeCount(s) === 0);
    if (empty !== undefined) {
      stats.stickyMisses += 1;
      assignInteractive(empty, key);
      return empty;
    }
    const idle = interactiveIds
      .filter((s) => activeCount(s) === 0)
      .sort((a, b) => retentionScore(a) - retentionScore(b) || (lastUsed.get(a) || 0) - (lastUsed.get(b) || 0));
    if (idle.length > 0) {
      stats.stickyMisses += 1;
      assignInteractive(idle[0], key);
      return idle[0];
    }
    stats.overflowToScratch += 1;
    return SCRATCH_SLOT;
  };

  const acquire = ({ kind, sessionHeader = null, bodyObj = null, tokens = null }) => {
    if (!nSlots || nSlots <= 1) {
      return { slot: null, mode: 'passthrough', key: null, release: () => {} };
    }
    const plan = classifySlotRequest(kind, sessionHeader, bodyObj);
    if (plan.mode === 'passthrough') {
      return { slot: null, mode: 'passthrough', key: null, release: () => {} };
    }
    let slot;
    let key = null;
    if (plan.mode === 'explicit') {
      slot = plan.slot;
      stats.explicitRoutes += 1;
    } else if (plan.mode === 'scratch') {
      slot = SCRATCH_SLOT;
      stats.scratchRoutes += 1;
    } else {
      key = plan.key;
      slot = pickInteractiveSlot(key);
    }
    markStart(slot, tokens);
    let released = false;
    return {
      slot,
      mode: plan.mode,
      key,
      release: () => {
        if (released) return;
        released = true;
        markEnd(slot);
      },
    };
  };

  const snapshot = () => ({
    totalSlots: nSlots,
    scratchSlot: nSlots && nSlots > 1 ? SCRATCH_SLOT : null,
    interactiveSlots: interactiveIds.length,
    ...stats,
    assignments: Object.fromEntries(slotToKey),
    inFlight: Object.fromEntries(inFlight),
  });

  return { acquire, snapshot };
};
