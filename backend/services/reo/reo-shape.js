// reo-shape — the REO loop's judgment (Refinement, Efficiency, Optimization), from a card and its turns. PURE: no file,
// no clock, no network. The law it implements ships beside it in the REO skill pack (skills-packs/reo/skills/reo/REO.md:
// §2 classes, §3 the ceiling, §4 the compass).
// VENDORED: the REO loop's canonical repository is the only place this judgment changes; this copy is taken from it
// whole and test/unit/reo-shape.test.js proves it here (Design note, 2026-11-25: REO as a native skill within Neuma as well).

export const CLASSES = Object.freeze(['ours', 'world', 'rule', 'unsplit']);
export const COSTS = Object.freeze(['free', 'network', 'model', 'gpu', 'credits']);
export const ASK_FIRST = Object.freeze(['model', 'gpu', 'credits']);
export const FLOOR = 0.005;          // half a point: no move, gap or noise smaller than this is told apart from none
export const CONVERGE_AFTER = 3;     // versions of the code, measured, with no move beyond the noise
const PREFIXES = ['REO ', 'LOOP '];  // LOOP: the first loops' line (neuma, 2026-11-25), read the same

/**
 * The summary a probe printed last, or null when it printed none.
 * @param {string} out
 * @returns {?{score: number, of: number, unit: string, causes: Record<string, number>, cost: Record<string, number>}}
 */
export const readReoLine = (out) => {
  const line = String(out ?? '').split('\n').reverse().find((l) => PREFIXES.some((p) => l.startsWith(p)));
  if (!line) return null;
  try {
    const got = JSON.parse(line.slice(line.indexOf(' ') + 1));
    if (typeof got?.score !== 'number' || !(got.score >= 0 && got.score <= 1)) return null;
    const counts = (o) => Object.fromEntries(Object.entries(o ?? {}).filter(([, n]) => Number.isFinite(n) && n > 0));
    return { score: got.score, of: Number(got.of) || 0, unit: String(got.unit ?? ''), causes: counts(got.causes), cost: counts(got.cost) };
  } catch { return null; }
};

/** The class a card gives a cause: its own, else its family's ("dead:404" → "dead") unless the family is unsplit. */
export const classOf = (card, cause) => {
  const own = card.classes?.[cause];
  if (CLASSES.includes(own)) return own;
  const [head, ...rest] = String(cause).split(':');
  const family = rest.length ? card.classes?.[head] : null;
  return CLASSES.includes(family) && family !== 'unsplit' ? family : 'unknown';
};

/**
 * Where one turn stands: every loss by its class, the ceiling and the gap (REO.md §3).
 * @param {object} card
 * @param {{score: number, of: number, causes: object}} s
 */
export const standOf = (card, s) => {
  const by = { ours: 0, world: 0, rule: 0, unsplit: 0, unknown: 0 };
  const losses = Object.entries(s.causes ?? {}).map(([cause, n]) => ({ cause, n, class: classOf(card, cause) })).sort((a, b) => b.n - a.n);
  for (const l of losses) by[l.class] += l.n;
  const declared = card.ceiling?.from === 'value' && Number.isFinite(card.ceiling.value) ? card.ceiling.value : null;
  const ceiling = declared ?? (s.of ? Math.round(Math.max(0, 1 - (by.world + by.rule) / s.of) * 1000) / 1000 : null);
  return { by, losses, ceiling, gap: ceiling === null ? null : Math.max(0, Math.round((ceiling - s.score) * 1000) / 1000) };
};

/** One point per version of the code: the mean score of every good turn it had. Oldest first. */
export const pointsOf = (turns) => {
  const byRev = new Map();
  for (const t of turns.filter((x) => x.summary)) {
    if (!byRev.has(t.rev)) byRev.set(t.rev, []);
    byRev.get(t.rev).push(t.summary.score);
  }
  return [...byRev].map(([rev, scores]) => ({ rev, score: scores.reduce((a, b) => a + b, 0) / scores.length, turns: scores.length, spread: Math.max(...scores) - Math.min(...scores) }));
};

/** The noise: the widest spread of repeated turns on one version of the code, or null when none was repeated. */
export const noiseOf = (turns) => {
  const repeated = pointsOf(turns).filter((p) => p.turns > 1);
  return repeated.length ? Math.max(...repeated.map((p) => p.spread)) : null;
};

/** How one turn moved since the last: the score, every cause that grew or shrank. A first turn moved nothing. */
export const compareTurns = (was, now) => {
  const names = new Set([...Object.keys(was?.causes ?? {}), ...Object.keys(now.causes ?? {})]);
  const moved = !was ? [] : [...names].map((cause) => ({ cause, was: was.causes?.[cause] ?? 0, now: now.causes?.[cause] ?? 0 })).filter((m) => m.was !== m.now);
  return {
    delta: was ? Math.round((now.score - was.score) * 1000) / 1000 : null,
    grew: moved.filter((m) => m.now > m.was).sort((a, b) => (b.now - b.was) - (a.now - a.was)),
    shrank: moved.filter((m) => m.now < m.was).sort((a, b) => (a.now - a.was) - (b.now - b.was)),
  };
};

/**
 * THE COMPASS (REO.md §4): the state a function stands in, and the one move that fits.
 * @param {object} card
 * @param {object[]} turns - every turn on the card's current probe, oldest first: {rev, summary|null}
 * @returns {{state: string, move: string, why: string, stand: ?object, noise: ?number, efficiency: ?object}}
 */
export const compassOf = (card, turns) => {
  const last = turns.at(-1);
  if (!last) return { state: 'UNMEASURED', move: 'MEASURE', why: 'no turn on this probe yet: one turn, then --repeat 2 for its noise', stand: null, noise: null, efficiency: null };
  if (!last.summary) return { state: 'BROKEN', move: 'REPAIR THE PROBE', why: 'the last turn printed no REO line', stand: null, noise: null, efficiency: null };
  const s = last.summary;
  if (!s.of) return { state: 'EMPTY', move: 'MEASURE', why: 'the sample held nothing: gather what the function works on, then measure again', stand: null, noise: null, efficiency: null };
  const stand = standOf(card, s);
  const noise = noiseOf(turns);
  const tol = Math.max(noise ?? 0, FLOOR);
  const metric = card.efficiency?.metric ?? null;
  const spent = metric ? s.cost?.[metric] ?? null : null;
  const bound = Number.isFinite(card.efficiency?.ceiling) ? card.efficiency.ceiling : null;
  const efficiency = metric ? { metric, now: spent, ceiling: bound, at: bound !== null && spent !== null && spent <= bound * 1.05 } : null;
  const out = (state, move, why) => ({ state, move, why, stand, noise, efficiency });
  const unknown = stand.losses.filter((l) => l.class === 'unknown');
  if (unknown.length) return out('UNKNOWN CAUSES', 'CLASSIFY', `${unknown.map((l) => `"${l.cause}" (${l.n})`).join(', ')} ha${unknown.length === 1 ? 's' : 've'} no class: read the cases and class each ours, world, rule or unsplit`);
  const top = stand.losses.find((l) => l.class !== 'world' && l.class !== 'rule');
  if (top?.class === 'unsplit') return out('UNSPLIT', 'SPLIT', `the largest loss still in play, "${top.cause}" (${top.n}), hides several causes: split it in the probe, then measure again`);
  if (stand.gap !== null && noise !== null && noise > stand.gap && noise > FLOOR) return out('UNSTABLE', 'STABILIZE', `the noise (${pts(noise)}) is larger than the gap (${pts(stand.gap)}): make the same input give the same outcome first`);
  if (stand.gap !== null && stand.gap <= tol) {
    const steady = noise !== null && noise <= FLOOR;
    if (efficiency?.at && steady) return out('PERFECT', 'WATCH', 'delivery and cost at their calculated ceilings, and steady: a turn on cadence, for regressions only');
    if (efficiency) return out('AT CEILING', 'ACCELERATE', `delivery is at its ceiling; ${efficiency.ceiling === null ? `its cost (${metric}) has no calculated ceiling: refine it by its trend` : `its cost is ${efficiency.now} ${metric} against a ceiling of ${efficiency.ceiling}`}${noise === null ? '; noise not measured yet (--repeat 2)' : ''}`);
    return out('AT CEILING', 'WATCH', `delivery is at its ceiling and the card names no cost to refine${noise === null ? '; noise not measured yet (--repeat 2)' : ''}: only an external move (other input, other rule) can raise it`);
  }
  const points = pointsOf(turns).slice(-CONVERGE_AFTER);
  if (points.length >= CONVERGE_AFTER && Math.max(...points.map((p) => p.score)) - Math.min(...points.map((p) => p.score)) <= tol) {
    return out('CONVERGED', 'CHANGE PERSPECTIVE', `${CONVERGE_AFTER} versions of the code moved it no more than ${pts(tol)} with ${pts(stand.gap)} still open: another approach, another model's review, or research outside`);
  }
  return out('OPEN', 'REFINE', top ? `the largest loss that is ours: "${top.cause}" (${top.n}) — the smallest change that removes it` : 'no loss is named, yet the score is below its ceiling: the probe owes its causes');
};

const pct = (v) => `${Math.round(v * 1000) / 10}%`;
const pts = (v) => `${Math.round(v * 1000) / 10} points`;

/** The compass in words, as the CLI prints it and an agent reads it. */
export const compassWords = (card, c, last, move = null) => {
  const s = last?.summary;
  const lines = [`${card.id.toUpperCase()} — ${card.purpose}`];
  if (s && c.stand) {
    lines.push(`  DELIVERY   ${pct(s.score)} of ${s.of} ${s.unit}${move?.delta === null || !move ? '' : move.delta === 0 ? ' (no move)' : ` (${move.delta > 0 ? 'up' : 'down'} ${pts(Math.abs(move.delta))})`} · ceiling ${c.stand.ceiling === null ? 'none calculable' : pct(c.stand.ceiling)} · gap ${c.stand.gap === null ? '—' : pts(c.stand.gap)}`);
    if (c.stand.losses.length) lines.push(`  LOSSES     ${c.stand.losses.map((l) => `${l.n} ${l.cause} [${l.class}]`).join(', ')}`);
    if (move?.grew.length) lines.push(`  GREW       ${move.grew.map((m) => `${m.cause} ${m.was} → ${m.now}`).join(', ')}`);
    if (move?.shrank.length) lines.push(`  SHRANK     ${move.shrank.map((m) => `${m.cause} ${m.was} → ${m.now}`).join(', ')}`);
    if (c.efficiency) lines.push(`  EFFICIENCY ${c.efficiency.now ?? '—'} ${c.efficiency.metric} · ceiling ${c.efficiency.ceiling ?? 'none calculated'}`);
    lines.push(`  STABILITY  ${c.noise === null ? 'noise not measured (--repeat 2)' : `noise ${pts(c.noise)}`}`);
  }
  lines.push(`  STATE      ${c.state} → ${c.move}: ${c.why}`);
  return lines;
};

/**
 * Whether a card is whole (REO.md §1): what is missing, in words; empty when it is.
 * @param {object} card
 * @returns {string[]}
 */
export const cardProblems = (card) => {
  // A CANDIDATE has no probe yet: it owes who it is, what it is for, and what a turn would spend; the rest is its mapping.
  const owed = card.candidate ? ['id', 'function', 'purpose', 'cost'] : ['id', 'function', 'purpose', 'flow', 'delivers', 'stability', 'guards', 'sample', 'ceiling', 'cost'];
  const missing = owed.filter((k) => card[k] === undefined || card[k] === '' || (Array.isArray(card[k]) && !card[k].length));
  const problems = missing.map((k) => `${k} is missing`);
  if (card.cost !== undefined && !COSTS.includes(card.cost)) problems.push(`cost "${card.cost}" is not one of ${COSTS.join(', ')}`);
  for (const [cause, cls] of Object.entries(card.classes ?? {})) if (!CLASSES.includes(cls)) problems.push(`the class of "${cause}" is "${cls}", not one of ${CLASSES.join(', ')}`);
  if (card.ceiling && !card.ceiling.derivation) problems.push('ceiling.derivation is missing: a ceiling is calculated and shown, never asserted');
  if (card.ceiling?.from === 'value' && !Number.isFinite(card.ceiling.value)) problems.push('ceiling.value is missing: from "value" names the number');
  // Its probe is one of three: a command (run), a probe the platform carries (native), or a turn measured by whoever
  // takes it and recorded with how it was measured (recorded). A candidate has none yet.
  if (!card.candidate && !Array.isArray(card.run) && !card.native && card.recorded !== true) problems.push('its probe is missing: run (a command), native (a probe the platform carries), or "recorded": true (measured by whoever takes the turn, and recorded with how); "candidate": true while it has none');
  return problems;
};
