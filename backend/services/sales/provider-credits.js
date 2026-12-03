// WHICH PROVIDERS A RUN ASKS — only the ones that can answer.
// Design note, 2026-11-27: […] A run used to learn a provider was out of credits by asking it, once per company in hand at that moment,
// and every new run asked it again. Now each provider's own account is read before the first lookup (free to ask):
// one with no credits left is not asked at all in that run, and that is said once, with its numbers. A provider whose
// account cannot be read is still asked: not knowing is not a no.

import { spendState, attachedProviders } from './lead-spend.js';

const n = (v) => Number(v).toLocaleString('en-US');

/**
 * pure — the providers worth asking, in the order given, and the ones that are out, each with why.
 * @param {string[]} ids - attached providers, in the order they are asked
 * @param {Record<string, ?{used: number, available: number, plan?: string, resetsOn?: string}>} accounts - each one's own account
 * @returns {{use: string[], out: Array<{id: string, words: string}>}}
 */
export const creditStanding = (ids, accounts = {}) => {
  const use = [];
  const out = [];
  for (const id of ids) {
    const a = accounts?.[id];
    const left = a && Number.isFinite(Number(a.available)) && Number(a.available) > 0 ? Number(a.available) - (Number(a.used) || 0) : null;
    if (left !== null && left <= 0) out.push({ id, words: `${id} has no credits left (${n(a.used)} of ${n(a.available)} used${a.resetsOn ? `, back on ${String(a.resetsOn).slice(0, 10)}` : ''})` });
    else use.push(id);
  }
  return { use, out };
};

/** pure — what a run says of its providers before the first lookup. */
export const providersWords = ({ use, out }) => [
  `people are looked for at: ${use.join(', then ') || (out.length ? 'NO PROVIDER WITH CREDITS — the company\'s own pages only' : 'no provider attached — the company\'s own pages only')}`,
  ...(out.length ? [`not asked in this run: ${out.map((o) => o.words).join('; ')}`] : []),
].join(' · ');

/** impure — the same, from each provider's account now. Never throws: an account that cannot be read leaves its provider in. */
export const providersToAsk = async (wallet, ids) => creditStanding(ids, (await spendState(wallet).catch(() => ({ accounts: {} }))).accounts);

/**
 * impure — a run's providers: the attached ones in the order they are asked (`order`: the widest database first), less
 * the ones with no credits left.
 * @param {string} wallet @param {string[]} order
 */
export const runProviders = async (wallet, order) => {
  const ids = (await attachedProviders().catch(() => [])).map((a) => a.id).sort((a, b) => (order.indexOf(a) + 1 || 9) - (order.indexOf(b) + 1 || 9));
  return providersToAsk(wallet, ids);
};
