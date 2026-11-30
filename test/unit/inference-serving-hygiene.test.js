// Rule-0 tests for zero-GPU inference serving hygiene (stream telemetry timings fallback,
// launch config CPU threads / ubatch / backend-sampling / spec-draft-p-min / 8 slots,
// and value-weighted slot eviction in serving-gate/slot-router.js). Zero mocks.
import { describe, test, expect } from 'vitest';
import { readOpenAIStreamUsage } from '../../backend/services/provider-stream-telemetry.js';
import {
  SERVING_SERVER_SLOTS,
  SERVING_THREADS_DEFAULT,
  SERVING_UBATCH_DEFAULT,
  resolveServingLaunchConfig,
  sameServingLaunch,
  servingLaunchArguments,
} from '../../backend/services/serving-launch-config.js';
import { createSlotRouter } from '../../backend/services/serving-gate/slot-router.js';

describe('provider-stream-telemetry timings fallback', () => {
  test('derives promptTokens, completionTokens, and cachedPromptTokens from llama.cpp timings when usage is absent', () => {
    const out = readOpenAIStreamUsage({
      timings: { prompt_n: 512, cache_n: 24_000, predicted_n: 120, prompt_ms: 412.5 },
    });
    expect(out).toEqual({
      promptTokens: 24_512,
      completionTokens: 120,
      cachedPromptTokens: 24_000,
      providerPrefillDurationMilliseconds: 412.5,
    });
  });

  test('prefers explicit usage.prompt_tokens over timings when both are present', () => {
    const out = readOpenAIStreamUsage({
      usage: { prompt_tokens: 1000, completion_tokens: 50, prompt_tokens_details: { cached_tokens: 800 } },
      timings: { prompt_n: 999, cache_n: 999, predicted_n: 999, prompt_ms: 150 },
    });
    expect(out.promptTokens).toBe(1000);
    expect(out.completionTokens).toBe(50);
    expect(out.cachedPromptTokens).toBe(800);
    expect(out.providerPrefillDurationMilliseconds).toBe(150);
  });
});

describe('serving-launch-config lossless tuning knobs', () => {
  test('defaults to 8 slots, 8+ CPU threads, 512 ubatch, and backendSampling on (opt-out via 0)', () => {
    expect(SERVING_SERVER_SLOTS).toBeGreaterThanOrEqual(8);
    expect(SERVING_THREADS_DEFAULT).toBeGreaterThanOrEqual(8);
    expect(SERVING_UBATCH_DEFAULT).toBe(512);
    const cfg = resolveServingLaunchConfig({ LLAMA_SERVER_MODEL: '/m.gguf' });
    const args = servingLaunchArguments(cfg);
    expect(args[args.indexOf('--parallel') + 1]).toBe(String(SERVING_SERVER_SLOTS));
    expect(args[args.indexOf('-t') + 1]).toBe(String(SERVING_THREADS_DEFAULT));
    expect(args[args.indexOf('-ub') + 1]).toBe('512');
    expect(args).toContain('--backend-sampling');
    expect(args).not.toContain('--spec-draft-p-min');

    const offCfg = resolveServingLaunchConfig({ LLAMA_SERVER_MODEL: '/m.gguf', LLAMA_SERVER_BACKEND_SAMPLING: '0' });
    expect(servingLaunchArguments(offCfg)).not.toContain('--backend-sampling');
  });

  test('honors LLAMA_SERVER_THREADS, LLAMA_SERVER_UBATCH_SIZE, LLAMA_SERVER_BACKEND_SAMPLING, and LLAMA_SERVER_SPEC_DRAFT_P_MIN', () => {
    const a = resolveServingLaunchConfig({ LLAMA_SERVER_MODEL: '/m.gguf' });
    const b = resolveServingLaunchConfig({
      LLAMA_SERVER_MODEL: '/m.gguf',
      LLAMA_SERVER_THREADS: '10',
      LLAMA_SERVER_UBATCH_SIZE: '256',
      LLAMA_SERVER_BACKEND_SAMPLING: '1',
      LLAMA_SERVER_SPEC_DRAFT_P_MIN: '0.5',
    });
    expect(sameServingLaunch(a, b)).toBe(false);
    const args = servingLaunchArguments(b, { drafter: '/dflash.gguf' });
    expect(args[args.indexOf('-t') + 1]).toBe('10');
    expect(args[args.indexOf('-ub') + 1]).toBe('256');
    expect(args).toContain('--backend-sampling');
    expect(args[args.indexOf('--spec-draft-p-min') + 1]).toBe('0.5');
  });

  test('rejects out-of-range thread, ubatch, and spec-draft-p-min values', () => {
    expect(() => resolveServingLaunchConfig({ LLAMA_SERVER_THREADS: '64' })).toThrow();
    expect(() => resolveServingLaunchConfig({ LLAMA_SERVER_UBATCH_SIZE: '16' })).toThrow();
    expect(() => resolveServingLaunchConfig({ LLAMA_SERVER_SPEC_DRAFT_P_MIN: '1.5' })).toThrow();
  });
});

describe('slot-router value-weighted eviction', () => {
  test('protects a heavy 60K warm session by evicting a tiny 2K idle session first', () => {
    const router = createSlotRouter({ totalSlots: 3 }); // slot 0 scratch, slots 1 & 2 interactive
    const heavy = router.acquire({ kind: 'turn', sessionHeader: 'alpha:long', tokens: 60_000 });
    heavy.release();
    const tiny = router.acquire({ kind: 'turn', sessionHeader: 'beta:short', tokens: 2_000 });
    tiny.release();
    const newcomer = router.acquire({ kind: 'turn', sessionHeader: 'gamma:new', tokens: 10_000 });
    newcomer.release();
    expect(newcomer.slot).toBe(tiny.slot);
    // Returning heavy session still hits its warm slot!
    const heavyAgain = router.acquire({ kind: 'turn', sessionHeader: 'alpha:long', tokens: 61_000 });
    expect(heavyAgain.slot).toBe(heavy.slot);
    heavyAgain.release();
  });
});
