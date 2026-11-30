// reo-being-tools — the REO loop in a being's hands (Refinement, Efficiency, Optimization; the law and the playbook are
// the REO skill pack, skills-packs/reo). Design note, 2026-11-25: REO […]. A being reads
// the house's board and any card's compass, turns a card through a probe Neuma carries (native), or measures any other
// function of the house itself, with its own tools, and RECORDS the turn with how it measured; it files new cards. It
// never runs a command from a card, a native card's turns come only from its probe, and a turn that spends the model,
// the GPU or credits is the operator's alone. Every call passes the house's act gate (tool-policy-defaults `reo`).
// impure (the house's records).
import { gateAct } from '../act-gate.js';
import { readCards, fileCard, readTurns, keepTurn, platformVersion } from './reo-store.js';
import { NATIVE_PROBES } from './reo-probes.js';
import { compassOf, compassWords, compareTurns, cardProblems, ASK_FIRST } from './reo-shape.js';

const tool = (name, description, properties = {}, required = []) => Object.freeze({
  name, server: 'reo', description,
  inputSchema: Object.freeze({ type: 'object', properties: Object.freeze(properties), ...(required.length ? { required: Object.freeze(required) } : {}) }),
});
const ID = { type: 'string', description: 'the card\'s id (reo_board lists them)' };
export const REO_TOOLS = Object.freeze([
  tool('reo_board', 'THE REO LOOP (use the reo skill): every function of the house on a REO card — its state and its ONE next move (MEASURE, CLASSIFY, SPLIT, STABILIZE, REFINE, CHANGE PERSPECTIVE, ACCELERATE, WATCH), its delivery and its gap to the calculated ceiling.'),
  tool('reo_next', 'One REO card whole — the function\'s purpose, flow, guards, sample and classes — and its compass: delivery against its ceiling, every loss by cause and class, the noise, the state, the one move.', { id: ID }, ['id']),
  tool('reo_turn', 'Take one REO turn of a card whose probe Neuma carries (native): the real function measured on the house\'s own records, the turn kept for good, the compass returned. A card measured by hand is turned with reo_record instead.', { id: ID }, ['id']),
  tool('reo_record', 'Record a REO turn you measured yourself, with your own tools, on a card marked recorded: the score (0..1: the share of the sample it delivered for), how many it was measured on, every loss by its one cause, and HOW you measured (what you read, which sample). Kept for good, in your name; the compass is returned.', {
    id: ID,
    score: { type: 'number', description: '0..1' },
    of: { type: 'number', description: 'how many the sample held' },
    causes: { type: 'object', description: '{"<cause>": count} — every loss, each to one cause; name causes the card classes' },
    cost: { type: 'object', description: '{"<metric>": value} — what one delivery cost (the card\'s efficiency metric)' },
    how: { type: 'string', description: 'what you measured and how — the evidence another reader can check' },
    version: { type: 'string', description: 'which version of the function this measured (e.g. "the outreach plan of 2026-11-25"); a new version is what lets REO tell a converged function from an unchanged one' },
  }, ['id', 'score', 'of', 'causes', 'how']),
  tool('reo_card', 'File a REO card for a function of the house (identify before measuring): {card} with id, function, purpose (ONE sentence: what it delivers, to whom), flow, delivers, stability, guards, sample, classes (each cause: ours | world | rule | unsplit), ceiling {from: losses | value, derivation}, cost (free | network | model | gpu | credits) and its probe: recorded: true (you measure it and file turns with reo_record) or a native probe Neuma carries. "candidate": true files one not yet measurable (id, function, purpose, cost).', {
    card: { type: 'object', description: 'the whole card' },
  }, ['card']),
]);
const NAMES = new Set(REO_TOOLS.map((t) => t.name));

/** Does a parsed call target REO? Pure. */
export const isReoTool = (match) => NAMES.has(match?.toolName) || NAMES.has(String(match?.tool || '').replace(/^reo\//, ''));
/** The REO tools: a being's, in a house (the harness has no house to keep cards in). */
export const reoToolsFor = () => REO_TOOLS;

const pct = (v) => `${Math.round(v * 1000) / 10}%`;
const compass = async (wallet, card) => {
  const turns = await readTurns(wallet, card);
  const good = turns.filter((t) => t.summary);
  return compassWords(card, compassOf(card, turns), turns.at(-1), good.length ? compareTurns(good.at(-2)?.summary ?? null, good.at(-1).summary) : null).join('\n');
};
const cardOf = async (wallet, id) => (await readCards(wallet)).find((c) => c.id === String(id ?? '').trim()) ?? null;
const counts = (o) => o && typeof o === 'object' && !Array.isArray(o) && Object.values(o).every((n) => Number.isInteger(n) && n >= 0);

const board = async (wallet) => {
  const lines = [];
  for (const card of await readCards(wallet)) {
    if (card.candidate) { lines.push(`${card.id} — CANDIDATE (${card.cost}): ${card.purpose}`); continue; }
    const turns = await readTurns(wallet, card);
    const c = compassOf(card, turns);
    const s = turns.at(-1)?.summary;
    lines.push(`${card.id} — ${c.state} → ${c.move}${s ? ` · ${pct(s.score)} of ${s.of} · gap ${c.stand?.gap == null ? '—' : pct(c.stand.gap)}` : ''} (${card.native ? `native: ${card.native}` : 'recorded'}, ${card.cost})`);
  }
  return lines.length ? lines.join('\n') : 'No REO card yet: identify a function of the house with reo_card.';
};

const turn = async (connection, args) => {
  const card = await cardOf(connection.walletAddress, args.id);
  if (!card) return { error: `no REO card "${args.id ?? ''}" — reo_board lists them` };
  if (!card.native) return { error: `"${card.id}" is ${card.candidate ? 'a candidate with no probe yet' : 'measured by hand'}: measure it with your own tools and file the turn with reo_record` };
  if (ASK_FIRST.includes(card.cost)) return { error: `a turn of "${card.id}" spends ${card.cost}: only the operator starts it` };
  const probe = NATIVE_PROBES[card.native];
  if (!probe) return { error: `Neuma carries no probe "${card.native}"` };
  await keepTurn(connection.walletAddress, card, { summary: await probe(connection.walletAddress), by: connection.companion?.neumaId ?? null, rev: platformVersion() });
  return { content: await compass(connection.walletAddress, card) };
};

const record = async (connection, args) => {
  const card = await cardOf(connection.walletAddress, args.id);
  if (!card) return { error: `no REO card "${args.id ?? ''}" — reo_board lists them` };
  if (card.recorded !== true) return { error: card.native ? `"${card.id}" is measured by its own probe: reo_turn takes its turn, never a turn recorded by hand` : `"${card.id}" is a candidate: file it whole with recorded: true first (reo_card)` };
  const score = Number(args.score);
  const of = Number(args.of);
  if (!(score >= 0 && score <= 1)) return { error: 'score: the share of the sample it delivered for, 0..1' };
  if (!Number.isInteger(of) || of < 1) return { error: 'of: how many the sample held, a whole number' };
  if (!counts(args.causes)) return { error: 'causes: {"<cause>": count} — every loss, each to one cause, a whole number' };
  if (String(args.how ?? '').trim().length < 20) return { error: 'how: what you measured and how — the evidence another reader can check' };
  const cost = args.cost && typeof args.cost === 'object' ? Object.fromEntries(Object.entries(args.cost).filter(([, v]) => Number.isFinite(v))) : {};
  const summary = { score, of, unit: String(card.delivers?.unit ?? ''), causes: Object.fromEntries(Object.entries(args.causes).filter(([, n]) => n > 0)), cost };
  await keepTurn(connection.walletAddress, card, { summary, by: connection.companion?.neumaId ?? null, rev: String(args.version ?? '').trim().slice(0, 120) || platformVersion(), how: String(args.how).trim().slice(0, 2000) });
  return { content: await compass(connection.walletAddress, card) };
};

const file = async (connection, args) => {
  const card = args.card && typeof args.card === 'object' ? { ...args.card } : null;
  if (!card || !/^[a-z0-9][a-z0-9-]{1,48}$/.test(String(card.id ?? ''))) return { error: 'card.id: a short kebab-case name' };
  if (card.run !== undefined) return { error: 'a being never puts a command on a card: its probe is recorded: true, or a native probe Neuma carries' };
  if ((await readCards(connection.walletAddress)).some((c) => c.shipped && c.id === card.id)) return { error: `"${card.id}" is one of Neuma's own cards` };
  if (card.native && !NATIVE_PROBES[card.native]) return { error: `Neuma carries no probe "${card.native}" (it carries: ${Object.keys(NATIVE_PROBES).join(', ')})` };
  const problems = cardProblems(card);
  if (problems.length) return { error: `the card is not whole: ${problems.join('; ')}` };
  await fileCard(connection.walletAddress, card, connection.companion?.neumaId ?? null);
  return { content: `REO card "${card.id}" filed.${card.candidate ? ' A candidate: map it whole when it can be measured.' : ` ${card.native ? 'reo_turn takes its turns.' : 'Measure it and file each turn with reo_record.'}`}` };
};

/** impure — one REO call, through the house's act gate. */
export const handleReoTool = async (ws, connection, neumaPolicy, toolMode, match, args = {}, ports = {}) => {
  const name = NAMES.has(match?.toolName) ? match.toolName : String(match?.tool || '').replace(/^reo\//, '');
  const toolId = `reo/${name}`;
  const send = (event) => ports.sendToolEvent?.(ws, connection.companion, event);
  const gate = await gateAct(connection, { server: 'reo', tool: name, args, lanePolicy: neumaPolicy, mode: toolMode, emit: send });
  if (!gate.ok) return gate.result;
  try {
    const out = name === 'reo_board' ? { content: await board(connection.walletAddress) }
      : name === 'reo_next' ? await (async () => { const card = await cardOf(connection.walletAddress, args.id); return card ? { content: `${JSON.stringify(card, null, 1)}\n\n${await compass(connection.walletAddress, card)}` } : { error: `no REO card "${args.id ?? ''}" — reo_board lists them` }; })()
        : name === 'reo_turn' ? await turn(connection, args)
          : name === 'reo_record' ? await record(connection, args)
            : await file(connection, args);
    const status = out.error ? 'error' : 'ok';
    send({ tool: toolId, status, summary: out.error ?? name });
    return { tool: toolId, status, ...(out.content ? { content: out.content } : {}), ...(out.error ? { error: out.error } : {}) };
  } catch (error) {
    send({ tool: toolId, status: 'error', summary: error.message });
    return { tool: toolId, status: 'error', error: error.message };
  }
};
