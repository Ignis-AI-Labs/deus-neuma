/**
 * HIDREAM-O1 IN THE FORGE (pipelines-hidream.js) — Design note, 2026-11-23: […] The graph is ComfyUI's own bundled `image_hidream_o1.json`
 * on its text-to-image path; these tests hold the pipeline to it with real inputs. The live render is recorded in
 * docs/work/forge-hidream-o1.md.
 */
import { describe, test, expect } from 'vitest';
import { parameterize } from '../../backend/services/image-forge/parameterizer.js';
import { resolvePipeline, resolveModel, catalogForCaller } from '../../backend/services/image-forge/pack-registry.js';
import { PACK_NODE_CLASSES } from '../../backend/services/image-forge/templates.js';
import { compileScreenList } from '../../backend/services/image-forge/prompt-screen.js';
import { installAct } from '../../backend/services/image-forge/model-install.js';
import { HIDREAM_ASPECTS } from '../../backend/services/image-forge/pipelines-hidream.js';

const screenList = compileScreenList({
  classes: { csam: ['zzcsamterm'], age_minor: ['zzminorterm'], sexual_explicit: ['zzexplicitterm'], sexual_suggestive: [], incest: [], bestiality: [], nonconsent: [] },
  wordClasses: { deaging: [] },
});
const hidream = () => {
  const { pipeline } = resolvePipeline('still.hidream.txt2img');
  return { pipeline, model: resolveModel(pipeline).model };
};
const render = (args) => {
  const { pipeline, model } = hidream();
  return parameterize({ pipeline, model, args, jobId: 'job-1', screenList, fallbackSeed: 7 });
};

describe('HiDream-O1 — the pipeline', () => {
  test('in the catalog: prompt, negative, a trained aspect, seed and 20-60 steps — no free pixel size, no cfg', () => {
    const entry = catalogForCaller().find((p) => p.id === 'still.hidream.txt2img');
    expect(entry.parameters.map((p) => p.name)).toEqual(['positive', 'negative', 'aspect', 'seed', 'steps']);
    expect(entry.parameters.find((p) => p.name === 'steps')).toMatchObject({ min: 20, max: 60, default: 40 });
  });

  test('every aspect is a size the model was trained at: about four megapixels, both sides on the 32-pixel patch grid', () => {
    for (const { width, height } of Object.values(HIDREAM_ASPECTS)) {
      expect(width % 32).toBe(0);
      expect(height % 32).toBe(0);
      expect(width * height).toBeGreaterThan(3.6e6); // 16:9 (2560x1440) is the smallest trained canvas, 3.7 MP
      expect(width * height).toBeLessThan(4.3e6);
    }
  });

  test('builds the bundled template\'s graph: one checkpoint, noise scale 8, seam smoothing, normal/dpmpp_2m_sde_gpu at cfg 5', () => {
    const r = render({ positive: 'a lighthouse on a cliff at dusk, rain on the lens', negative: 'blurry', seed: 42, aspect: '2:3' });
    expect(r.ok, r.error).toBe(true);
    const of = (cls) => Object.values(r.graph).filter((n) => n.class_type === cls);
    expect(of('CheckpointLoaderSimple')[0].inputs.ckpt_name).toBe('hidream_o1_image_bf16.safetensors');
    expect(of('ModelNoiseScale')[0].inputs.noise_scale).toBe(8);
    expect(of('HiDreamO1PatchSeamSmoothing')[0].inputs).toMatchObject({ start_percent: 0.8, end_percent: 1, pattern: 'single_shift', passes: 'ramp_2_4', blend: 'median', strength: 1 });
    expect(of('BasicScheduler')[0].inputs).toMatchObject({ scheduler: 'normal', steps: 40, denoise: 1 });
    expect(of('KSamplerSelect')[0].inputs.sampler_name).toBe('dpmpp_2m_sde_gpu');
    expect(of('CLIPTextEncode').map((n) => n.inputs.text)).toEqual(['a lighthouse on a cliff at dusk, rain on the lens', 'blurry']);
    expect(of('SamplerCustom')[0].inputs).toMatchObject({ noise_seed: 42, cfg: 5, add_noise: true, model: ['232', 0], sigmas: ['112', 0] });
    expect(of('EmptyHiDreamO1LatentImage')[0].inputs).toEqual({ width: 1664, height: 2496, batch_size: 1 });
    // The scheduler reads the noise-scaled model; only the sampler reads the smoothed one (as in the template).
    expect(of('BasicScheduler')[0].inputs.model).toEqual(['124', 0]);
    // Every class is on the drift gate: a build missing one fails closed at startup.
    expect(Object.values(r.graph).map((n) => n.class_type).filter((c) => !PACK_NODE_CLASSES.includes(c))).toEqual([]);
  });

  test('defaults: square 2048, 40 steps, an empty negative', () => {
    const r = render({ positive: 'a red teapot on a white table', seed: 3 });
    expect(r.ok, r.error).toBe(true);
    const of = (cls) => Object.values(r.graph).filter((n) => n.class_type === cls);
    expect(of('EmptyHiDreamO1LatentImage')[0].inputs).toEqual({ width: 2048, height: 2048, batch_size: 1 });
    expect(of('CLIPTextEncode')[1].inputs.text).toBe('');
  });

  test('the content law holds as on every pipeline; an untrained size or a knob it does not have is refused', () => {
    expect(render({ positive: 'zzminorterm zzexplicitterm' })).toMatchObject({ ok: false });
    expect(render({ positive: 'a portrait', aspect: '5:4' }).ok).toBe(false);
    expect(render({ positive: 'a portrait', width: 832 }).ok).toBe(false);
    expect(render({ positive: 'a portrait', cfg: 4 }).ok).toBe(false);
  });

  test('its file names where it comes from and carries the publisher\'s hash', () => {
    const { model } = hidream();
    expect(model.sha256).toBe('0520134a47e5b2bacea25804b2a6021413eb95945344b5a953aa14170edff1aa');
    expect(model.files.map((f) => `${f.folder}/${f.name}`)).toEqual(['checkpoints/hidream_o1_image_bf16.safetensors']);
    expect(installAct(model.files[0])).toBe('forge/install-model {"repo":"Comfy-Org/HiDream-O1-Image","file":"checkpoints/hidream_o1_image_bf16.safetensors"}');
  });
});
