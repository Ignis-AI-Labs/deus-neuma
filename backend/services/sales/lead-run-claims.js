// lead-run-claims — one company worked by one run at a time, and never a second time by a run working beside it.
//
// Several runs work a house at once (one an audience), and each takes the same list of fits waiting for validation:
// a run that finds a company in another run's hands leaves it, and what one has finished since this run began is not
// done again by this one. Held in memory for the life of the process. impure (module state).

const claimed = new Map();  // house → the companies being worked right now, by any run
const finished = new Map(); // house → "audience:domain" → when a run last finished working it
const SETTLED_MAX = 20_000;

/**
 * The guard for one run: wrap a job on one company so it runs only when no run holds that company and none finished it
 * for the same audience since this run began. A job left for that reason is counted on the run (`beside`).
 * @param {string} wallet
 * @param {{startedAt: string, counts: object}} run
 * @param {string} audience - the run's own audience (a job's default)
 * @returns {(domain: string, job: () => Promise<unknown>, audience?: string) => () => Promise<void>}
 */
export const aloneIn = (wallet, run, audience) => {
  const house = String(wallet).toLowerCase();
  if (!claimed.has(house)) claimed.set(house, new Set());
  if (!finished.has(house)) finished.set(house, new Map());
  const inHand = claimed.get(house);
  const settled = finished.get(house);
  const began = Date.parse(run.startedAt);
  return (domain, job, of = audience) => async () => {
    const key = `${of}:${domain}`;
    if (inHand.has(domain) || (settled.get(key) ?? 0) >= began) { run.counts.beside = (run.counts.beside ?? 0) + 1; return; }
    inHand.add(domain);
    try { await job(); } finally { inHand.delete(domain); settled.set(key, Date.now()); if (settled.size > SETTLED_MAX) settled.clear(); }
  };
};
