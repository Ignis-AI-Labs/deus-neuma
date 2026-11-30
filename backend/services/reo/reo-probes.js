// reo-probes — the REO probes Neuma carries itself (a card's `native` probe): each runs a real function of the house on
// its own records and returns one turn's summary {score, of, unit, causes, cost}. A being turns a card through one of
// these and never runs a command; a function with no probe here is measured by the being itself and RECORDED with how.

import { readPipelineReview } from '../sales/pipeline-review-read.js';
import { auditWalletPosture } from './wallet-posture-probe.js';
import { auditSecurityEgressPosture } from './security-egress-probe.js';

/**
 * pure — the sales review as a REO turn: the score is the mean, over every stage a graded lead reached, of the share
 * that meets it; every failed check is a cause, "stage:check", with how many leads failed it.
 * @param {object[]} reviews - pipeline-review.js reviewBatch results, one an audience
 */
export const reviewSummary = (reviews) => {
  const rates = [];
  const causes = {};
  let graded = 0;
  for (const review of reviews) {
    graded += review.rows?.length ?? 0;
    for (const stage of review.stages ?? []) {
      if (!stage.reached) continue;
      rates.push(stage.rate);
      for (const check of stage.checks ?? []) if (check.failed) causes[`${stage.id}:${check.id}`] = (causes[`${stage.id}:${check.id}`] ?? 0) + check.failed;
    }
  }
  const score = rates.length ? Math.round((rates.reduce((a, b) => a + b, 0) / rates.length) * 1000) / 1000 : 0;
  return { score, of: graded, unit: 'leads graded, every stage they reached', causes, cost: {} };
};

/** The probes Neuma carries, by name: each `(wallet) => Promise<summary>`. impure (reads the house's records). */
export const NATIVE_PROBES = Object.freeze({
  'sales-review': async (wallet, { size = 25 } = {}) => reviewSummary(await readPipelineReview(wallet, { size })),
  'wallet-posture': async (wallet) => auditWalletPosture(wallet),
  'security-egress-posture': async (wallet) => auditSecurityEgressPosture(wallet),
});
