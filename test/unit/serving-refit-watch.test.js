/**
 * THE IDLE RE-FIT (Design note, 2026-11-24, […]): the decision is pure — real inputs, real outputs.
 * The house on 11-24 lit at 49,408 tokens beside a heavy job; once the card frees, it relights bigger at an
 * idle moment, and never mid-turn, never beside a machine-lane job, never in a loop.
 */
import { describe, expect, test } from 'vitest';
import {
  REFIT_BELOW_RATIO, REFIT_COOLDOWN_MS, REFIT_IDLE_MS, REFIT_MIN_GAIN, refitDecision, refitEnabled, refitWindowClosed,
} from '../../backend/services/serving-refit-watch.js';
import { DEFAULT_WORKING_CONTEXT, linearProjection, planServingPool } from '../../backend/services/serving-fit.js';
import { SERVING_SERVER_SLOTS } from '../../backend/services/serving-launch-config.js';

// The house's own basis (serving-fit.test.js): T4 Q6_K at 6 slots, the DFlash2 excess measured 11-24.
const HOUSE = linearProjection({ ctx: 16_384, totalMiB: 22_535 }, { ctx: 65_536, totalMiB: 25_615 });
const fitWith = (othersMiB, share = 0.85) => planServingPool({
  totalMiB: 97_887, othersMiB, share, projection: HOUSE, extraMiB: 4_574, trainCtx: 262_144, slots: SERVING_SERVER_SLOTS,
});

// An idle house of ours that lit small (the 11-24 49,408 boot) on a card that has since freed.
const idle = (over = {}) => ({
  enabled: true, machineBusy: false, lineBusy: false,
  quietForMs: REFIT_IDLE_MS, sinceFitMs: REFIT_COOLDOWN_MS,
  serving: true, owned: true, slotBusy: false,
  launched: { pool: 49_408, slots: 1 },
  fitNow: fitWith(11_403),
  ...over,
});

describe('refitDecision — when the house relights for a bigger pool', () => {
  test('a house lit under the floor relights once the card gives far more, and says why', () => {
    const d = refitDecision(idle());
    const floor = SERVING_SERVER_SLOTS * DEFAULT_WORKING_CONTEXT;
    expect(d.refit).toBe(true);
    expect(d.reason).toMatch(new RegExp(`lit at 49408 tokens on 1 slots, under the floor of ${floor}`));
    expect(d.reason).toMatch(new RegExp(`on ${SERVING_SERVER_SLOTS} slots$`));
  });

  test('a house at the floor still relights when it holds under 75% of what fits now', () => {
    const fitNow = fitWith(8 * 1024);
    const floor = SERVING_SERVER_SLOTS * DEFAULT_WORKING_CONTEXT;
    const atFloor = Math.max(floor, 480_000);
    const d = refitDecision(idle({ launched: { pool: atFloor, slots: SERVING_SERVER_SLOTS }, fitNow }));
    expect(fitNow.contextLength * REFIT_BELOW_RATIO).toBeGreaterThan(atFloor);
    expect(d).toEqual({ refit: true, reason: expect.stringMatching(/under 75% of what fits now/) });
  });

  test('a pool at the floor and near what fits stays: a relight costs every warm chat a re-read', () => {
    const fitNow = fitWith(8 * 1024);
    const d = refitDecision(idle({ launched: { pool: Math.ceil(fitNow.contextLength * 0.8), slots: 6 }, fitNow }));
    expect(d.refit).toBe(false);
    expect(d.reason).toMatch(/meets the floor/);
  });

  test('it only grows, and only by a clear margin', () => {
    const fitNow = fitWith(11_403, 0.5);
    expect(refitDecision(idle({ launched: { pool: 184_832, slots: 3 }, fitNow })).reason).toMatch(/would gain -\d+ tokens/);
    const near = refitDecision(idle({ launched: { pool: fitNow.contextLength - REFIT_MIN_GAIN + 256, slots: 3 }, fitNow }));
    expect(near).toEqual({ refit: false, reason: expect.stringMatching(/under the 32768 worth one/) });
  });

  test.each([
    ['switched off', { enabled: false }, /switched off/],
    ['a machine-lane job holds the card', { machineBusy: true }, /machine lane/],
    ['a turn holds or waits for the model', { lineBusy: true }, /a turn holds or waits/],
    ['not quiet long enough', { quietForMs: REFIT_IDLE_MS - 1 }, /quiet 9 min, under the 10/],
    ['fitted too recently', { sinceFitMs: REFIT_COOLDOWN_MS - 60_000 }, /fitted 29 min ago, under the 30/],
    ['standby rests the house within the idle window', { restInMs: 5 * 60_000 }, /standby rests the house within 5 min, and its next summon fits afresh/],
    ['standby is already past due', { restInMs: -30_000 }, /standby rests the house within 0 min/],
    ['no server of ours serving', { serving: false }, /no house server of ours/],
    ['a server NEUMA does not own', { owned: false }, /no house server of ours/],
    ['a slot answering', { slotBusy: true }, /a slot is answering/],
    ['the live pool unread', { launched: { pool: null, slots: null } }, /live pool is unknown/],
    ['no basis to ask the card with', { fitNow: null }, /what fits now is unknown/],
    ['nothing fits under the share', { fitNow: fitWith(80_000) }, /what fits now is unknown, or nothing does/],
  ])('it stays when %s', (_label, over, reason) => {
    expect(refitDecision(idle(over))).toEqual({ refit: false, reason: expect.stringMatching(reason) });
  });

  test('a long standby window leaves room for the re-fit; standby off is no window at all', () => {
    expect(refitDecision(idle({ restInMs: 50 * 60_000 })).refit).toBe(true);
    expect(refitDecision(idle({ restInMs: Infinity })).refit).toBe(true);
  });

  test('a machine-lane job outranks every other reason: the heavy job is never raced for the card', () => {
    expect(refitDecision(idle({ machineBusy: true, lineBusy: true, quietForMs: 0 })).reason).toMatch(/machine lane/);
  });

  test('the cheap half needs nothing from the server or the card', () => {
    expect(refitWindowClosed({ enabled: true, machineBusy: false, lineBusy: false, quietForMs: REFIT_IDLE_MS, sinceFitMs: Infinity })).toBeNull();
    expect(refitWindowClosed({ enabled: true, machineBusy: false, lineBusy: false, quietForMs: NaN, sinceFitMs: Infinity })).toMatch(/quiet/);
  });

  test('the floor it judges by is every slot at the working context', () => {
    expect(fitWith(11_403).floor).toBe(SERVING_SERVER_SLOTS * DEFAULT_WORKING_CONTEXT);
  });
});

describe('refitEnabled — on by default (Design note, 2026-11-24; off by the saved choice or the launch kill', () => {
  test('the switch', () => {
    expect(refitEnabled({}, {})).toBe(true);
    expect(refitEnabled({ autoRefit: true }, {})).toBe(true);
    expect(refitEnabled({ autoRefit: false }, {})).toBe(false);
    expect(refitEnabled({}, { NEUMA_SERVING_REFIT: '0' })).toBe(false);
    expect(refitEnabled({}, { NEUMA_SERVING_REFIT: '1' })).toBe(true);
    expect(refitEnabled({ autoRefit: 'no' }, {})).toBe(true);
  });
});
