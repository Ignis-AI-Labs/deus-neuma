/**
 * SERVING FIT (Design note, 2026-10-20: the pool fills the GPU up to the operator's
 * share, from llama.cpp's own projection; the pure planner's law.
 */
import { describe, expect, test } from 'vitest';
import {
  DEFAULT_VRAM_SHARE, DEFAULT_WORKING_CONTEXT, FIT_MARGIN_MIB, FIT_MIN_CONTEXT, estimatedExtraMiB, estimatedExtraPerTokenMiB, linearProjection,
  planFromLastFit, planServingPool, planSpill, projectedGpuMiB, runSlotsFor, shareFrom, slotsForPool, workingContextFrom,
} from '../../backend/services/serving-fit.js';
import {
  SERVING_PARALLEL_SLOTS, SERVING_SERVER_SLOTS, resolveServingLaunchConfig, sameServingLaunch, servingLaunchArguments, validatedServingLaunchConfig,
} from '../../backend/services/serving-launch-config.js';
import { SPILL_POOL } from '../../backend/services/memory-plan.js';

// A 27B Q8 shape: ~33 GB fixed, 64 KiB per pool token.
const projection = linearProjection({ ctx: 8192, totalMiB: 33_000 + 0.0625 * 8192 }, { ctx: 262_144, totalMiB: 33_000 + 0.0625 * 262_144 });

describe('serving fit', () => {
  test('the projection reads cost per token and the fixed base from two points', () => {
    expect(projection.perTokenMiB).toBeCloseTo(0.0625, 9);
    expect(projection.baseMiB).toBeCloseTo(33_000, 6);
  });

  test('a big card fills to the share: the pool grows past one trained window', () => {
    const plan = planServingPool({ totalMiB: 97_887, othersMiB: 9_700, share: 0.9, projection, extraMiB: 1_200, trainCtx: 262_144, slots: 6 });
    expect(plan.fits).toBe(true);
    expect(plan.contextLength % 256).toBe(0);
    expect(plan.contextLength).toBeGreaterThan(262_144);
    expect(plan.projectedMiB + 9_700).toBeLessThanOrEqual(plan.ceilingMiB);
    expect(plan.ceilingMiB - (plan.projectedMiB + 9_700)).toBeLessThan(FIT_MARGIN_MIB + 64);
  });

  test('the pool never passes every slot full at the trained window', () => {
    const plan = planServingPool({ totalMiB: 400_000, othersMiB: 0, share: 0.9, projection, trainCtx: 262_144, slots: 2 });
    expect(plan.contextLength).toBe(524_288);
  });

  test('a small card gets the largest pool it can hold', () => {
    const small = linearProjection({ ctx: 8192, totalMiB: 5_000 + 0.03 * 8192 }, { ctx: 131_072, totalMiB: 5_000 + 0.03 * 131_072 });
    const plan = planServingPool({ totalMiB: 12_288, othersMiB: 900, share: 0.9, projection: small, trainCtx: 131_072, slots: 6 });
    expect(plan.fits).toBe(true);
    expect(plan.contextLength).toBeGreaterThan(FIT_MIN_CONTEXT);
    expect(plan.projectedMiB + 900).toBeLessThanOrEqual(plan.ceilingMiB);
  });

  test('a card that cannot hold the model says so, with the numbers', () => {
    const plan = planServingPool({ totalMiB: 8_192, othersMiB: 500, share: 0.9, projection, trainCtx: 262_144, slots: 6 });
    expect(plan.fits).toBe(false);
    expect(plan.reason).toMatch(/MiB is free under the share/);
  });

  test('llama-fit-params output reads as GPU MiB only — the Host row is system RAM', () => {
    // Real output, Qwen3.8-27B Q8, -c 262144 --parallel 6 (2026-10-20).
    expect(projectedGpuMiB('CUDA0 28159 17313 558 \nHost 1288 0 63 \n')).toBe(46_030);
    expect(() => projectedGpuMiB('nothing here')).toThrow(/no device rows/);
  });

  test('the share is the operator saved choice (50-95%), else 85% — never an environment variable', () => {
    expect(shareFrom({})).toBe(DEFAULT_VRAM_SHARE);
    expect(shareFrom({ sharePct: 80 })).toBe(0.8);
    expect(shareFrom({ sharePct: 99 })).toBe(DEFAULT_VRAM_SHARE);
    expect(shareFrom({ SUBSTRATE_VRAM_SHARE: '80' })).toBe(DEFAULT_VRAM_SHARE);
  });
});

// The production launch measured on the rig, 2026-11-09 (neuma-research inference-speed/runs/
// fitprobe-20261109T140823Z.json): llama-fit-params' projection and the live server's own MiB,
// 6 slots, unified pool, the BF16 projector (888 MiB) and the MTP draft, at a 16K and a 64K pool.
const MEASURED = Object.freeze([
  { build: 'T4-12G-fit3', at: [[16_384, 11_769, 16_292], [65_536, 14_849, 19_624]] },
  { build: 'T4-IQ3_XXS', at: [[16_384, 12_617, 17_342], [65_536, 15_697, 20_674]] },
  { build: 'T4-IQ3_M', at: [[16_384, 13_947, 18_672], [65_536, 17_027, 22_004]] },
  { build: 'T4-IQ4_XS', at: [[16_384, 16_210, 20_934], [65_536, 19_290, 24_266]] },
  { build: 'T4-Q6_K', at: [[16_384, 22_535, 27_258], [65_536, 25_615, 30_590]] },
]);

describe('serving fit — the excess estimate against real launches', () => {
  const extra = estimatedExtraMiB({ mmprojMiB: 888, mtp: true });
  const perToken = estimatedExtraPerTokenMiB({ mtp: true });
  test.each(MEASURED)('$build: never under what the card really held, and within 300 MiB of it', ({ at }) => {
    const proj = linearProjection({ ctx: at[0][0], totalMiB: at[0][1] }, { ctx: at[1][0], totalMiB: at[1][1] });
    for (const [ctx, , actual] of at) {
      const estimate = proj.baseMiB + proj.perTokenMiB * ctx + extra + perToken * ctx;
      expect(estimate).toBeGreaterThanOrEqual(actual);
      expect(estimate - actual).toBeLessThan(300);
    }
  });
  test('the parts measured alone: nothing extra, the projector, the MTP draft (T4-IQ3_M at 16K and 64K)', () => {
    // actual minus projection, each part switched on by itself
    expect(estimatedExtraMiB({}) + estimatedExtraPerTokenMiB({}) * 16_384).toBeGreaterThanOrEqual(229);
    expect(estimatedExtraMiB({ mmprojMiB: 888 }) + estimatedExtraPerTokenMiB({}) * 65_536).toBeGreaterThanOrEqual(1_409);
    expect(estimatedExtraMiB({ mtp: true }) + estimatedExtraPerTokenMiB({ mtp: true }) * 65_536).toBeGreaterThanOrEqual(3_839);
  });
  test('a 24 GB card fits IQ3_M at a pool a birth can use; a 16 GB card fits no 27B build', () => {
    const fit = (build, totalMiB) => {
      const { at } = MEASURED.find((m) => m.build === build);
      const projection = linearProjection({ ctx: at[0][0], totalMiB: at[0][1] }, { ctx: at[1][0], totalMiB: at[1][1] });
      return planServingPool({ totalMiB, othersMiB: 600, share: DEFAULT_VRAM_SHARE, projection, extraMiB: extra, extraPerTokenMiB: perToken, trainCtx: 262_144, slots: 6 });
    };
    expect(fit('T4-IQ3_M', 24_564).contextLength).toBeGreaterThanOrEqual(16_384);
    expect(fit('T4-IQ4_XS', 32_607).contextLength).toBeGreaterThanOrEqual(65_536);
    expect(fit('T4-Q6_K', 49_140).contextLength).toBeGreaterThanOrEqual(131_072);
    for (const build of MEASURED.map((m) => m.build)) expect(fit(build, 16_303).fits).toBe(false);
  });
  test('the per-token excess is part of the pool sum, so a planned pool keeps to the ceiling', () => {
    const { at } = MEASURED.find((m) => m.build === 'T4-IQ4_XS');
    const iq4 = linearProjection({ ctx: at[0][0], totalMiB: at[0][1] }, { ctx: at[1][0], totalMiB: at[1][1] });
    const plan = planServingPool({ totalMiB: 32_607, othersMiB: 600, share: 0.85, projection: iq4, extraMiB: extra, extraPerTokenMiB: perToken, trainCtx: 262_144, slots: 6 });
    expect(plan.fits).toBe(true);
    expect(plan.projectedMiB).toBeLessThanOrEqual(plan.ceilingMiB - 600 - FIT_MARGIN_MIB + 1);
  });
});

// THE FLOOR (Design note, 2026-11-24, […]). The house as it served that day: llama-fit-params'
// projection of the T4 Q6_K file at 6 slots (the fitprobe above) and the DFlash2 excess its live server measured
// (serving-fit.json, 4,574 MiB) — the pair that planned that day's 184,832-token boot (planned 37,657 MiB).
const HOUSE = linearProjection({ ctx: 16_384, totalMiB: 22_535 }, { ctx: 65_536, totalMiB: 25_615 });
const CARD = 97_887;
const house = (othersMiB, share = DEFAULT_VRAM_SHARE) => planServingPool({
  totalMiB: CARD, othersMiB, share, projection: HOUSE, extraMiB: 4_574, trainCtx: 262_144, slots: SERVING_SERVER_SLOTS,
});

describe('serving fit — the floor, and slots fitted to the pool', () => {
  test('the basis is the house: it plans the 11-24 boot within 20 MiB of that day', () => {
    expect(Math.abs(HOUSE.baseMiB + HOUSE.perTokenMiB * 184_832 + 4_557 - 37_657)).toBeLessThan(20);
  });

  test('room for the floor: the pool passes every slot at its working context and all six run', () => {
    const plan = house(8 * 1024);
    expect(plan.floor).toBe(SERVING_SERVER_SLOTS * DEFAULT_WORKING_CONTEXT);
    expect(plan.contextLength).toBeGreaterThanOrEqual(plan.floor);
    expect(plan.slots).toBe(SERVING_SERVER_SLOTS);
    expect(plan.projectedMiB + 8 * 1024).toBeLessThanOrEqual(plan.ceilingMiB - FIT_MARGIN_MIB);
  });

  test('the share bounds the floor: a crowded card gets the most the share allows, on the slots it holds warm', () => {
    const plan = house(40 * 1024);
    expect(plan.contextLength).toBeLessThan(plan.floor);
    expect(plan.projectedMiB + 40 * 1024).toBeLessThanOrEqual(plan.ceilingMiB - FIT_MARGIN_MIB);
    expect(plan.slots).toBe(4);
    expect(plan.slots * DEFAULT_WORKING_CONTEXT).toBeLessThanOrEqual(plan.contextLength);
  });

  test("the 11-24 boot under the operator's 50% share: the same pool, on 3 slots instead of 6", () => {
    const plan = house(10_774, 0.5);
    expect(Math.abs(plan.contextLength - 184_832)).toBeLessThanOrEqual(512);
    expect(plan.slots).toBe(3);
  });

  test('a pool keeps one slot per working context, never none and never past the configured slots', () => {
    expect(slotsForPool(49_408, DEFAULT_WORKING_CONTEXT, 6)).toBe(1);
    expect(slotsForPool(FIT_MIN_CONTEXT, DEFAULT_WORKING_CONTEXT, 6)).toBe(1);
    expect(slotsForPool(184_832, DEFAULT_WORKING_CONTEXT, 6)).toBe(3);
    expect(slotsForPool(360_000, DEFAULT_WORKING_CONTEXT, 6)).toBe(6);
    expect(slotsForPool(1_000_000, DEFAULT_WORKING_CONTEXT, 6)).toBe(6);
  });

  test('a serving that spills to RAM holds one slot: its pool is far under any floor', () => {
    const spill = planSpill({ totalMiB: CARD, othersMiB: 60 * 1024, share: DEFAULT_VRAM_SHARE, projection: HOUSE, extraMiB: 4_574, trainCtx: 262_144, slots: 6, ramBudget: 31_813 });
    expect(spill).toMatchObject({ fits: true, spill: true, contextLength: SPILL_POOL, slots: 1 });
  });

  test('the working context is the saved choice (8,192–262,144 tokens), else 60,000', () => {
    expect(workingContextFrom({})).toBe(DEFAULT_WORKING_CONTEXT);
    expect(workingContextFrom({ workingContext: 32_768 })).toBe(32_768);
    expect(workingContextFrom({ workingContext: 4_096 })).toBe(DEFAULT_WORKING_CONTEXT);
    expect(workingContextFrom({ workingContext: '60000' })).toBe(60_000);
    expect(workingContextFrom({ workingContext: 1.5e6 })).toBe(DEFAULT_WORKING_CONTEXT);
    expect(house(40 * 1024).slots).toBe(4);
    expect(planServingPool({ totalMiB: CARD, othersMiB: 40 * 1024, share: DEFAULT_VRAM_SHARE, projection: HOUSE, extraMiB: 4_574, trainCtx: 262_144, slots: 6, workingContext: 32_768 }).slots).toBe(6);
  });

  test('the line runs at most the slots the server holds, never past its standing width', () => {
    expect(runSlotsFor(SERVING_SERVER_SLOTS)).toBe(SERVING_PARALLEL_SLOTS);
    expect(runSlotsFor(2)).toBe(2);
    expect(runSlotsFor(1)).toBe(1);
    for (const unknown of [undefined, null, 0, 2.5]) expect(runSlotsFor(unknown)).toBe(Math.min(SERVING_PARALLEL_SLOTS, SERVING_SERVER_SLOTS));
  });

  test('a launch carries its slots to --parallel; unfitted, it holds every server slot', () => {
    const base = resolveServingLaunchConfig({ LLAMA_SERVER_MODEL: '/m.gguf' });
    expect(base.slots).toBe(SERVING_SERVER_SLOTS);
    const cut = validatedServingLaunchConfig({ ...base, slots: 3 });
    const args = servingLaunchArguments(cut);
    expect(args[args.indexOf('--parallel') + 1]).toBe('3');
    expect(sameServingLaunch(base, cut)).toBe(false);
    for (const slots of [0, SERVING_SERVER_SLOTS + 1, 2.5, '3']) expect(() => validatedServingLaunchConfig({ ...base, slots })).toThrow(/slot count/);
  });

  test("a re-fit asks the last fit's own basis about the card as it is now", () => {
    const lastFit = { pool: 49_408, trainCtx: 262_144, projection: { baseMiB: HOUSE.baseMiB, perTokenMiB: HOUSE.perTokenMiB }, extraMiB: 4_574, extraPerTokenMiB: 0 };
    const card = { totalMiB: CARD, othersMiB: 11_403, share: DEFAULT_VRAM_SHARE, workingContext: DEFAULT_WORKING_CONTEXT, slots: SERVING_SERVER_SLOTS };
    expect(planFromLastFit(lastFit, card)).toEqual(house(11_403));
    expect(planFromLastFit({ pool: 49_408, trainCtx: 262_144 }, card)).toBeNull();
    expect(planFromLastFit(null, card)).toBeNull();
  });
});
