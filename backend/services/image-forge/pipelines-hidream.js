/**
 * HiDream-O1 Image — the SIXTH family (Design note, 2026-11-23: […]). HiDream.ai's unified pixel-space transformer: no separate VAE or text
 * encoder, one checkpoint carries all three, so it loads through CheckpointLoaderSimple like the SDXL family.
 *
 * THE GRAPH is ComfyUI's own bundled `image_hidream_o1.json` (comfyui-workflow-templates-json 0.1.110 on the pinned
 * v0.41.0 engine, byte-identical in 0.1.139; read 2026-11-23), node for node and with its node ids, on its text-to-image
 * path: both reference switches off (no reference image), the prompt-enhancement subgraph off. That subgraph runs a
 * Gemma 4 text model to rewrite the prompt; it is left out, as FLUX 3's upsampler is — the being writes the full prompt,
 * and Gemma carries its own licence. Sampling is the template's: ModelNoiseScale 8 (the base model's training noise
 * scale), the patch-seam smoother on the sampled model, BasicScheduler normal, dpmpp_2m_sde_gpu, real CFG 5 with a
 * negative prompt. Every class is on the drift gate (templates.js PACK_NODE_CLASSES).
 *
 * THE CANVAS is one of the sizes the model was trained at (EmptyHiDreamO1LatentImage's own description: about four
 * megapixels; lower sizes go off-distribution and quality falls), so the caller picks an aspect, never free pixels.
 *
 * THE FILE is the publisher's: Comfy-Org/HiDream-O1-Image (the official repack of HiDream-ai/HiDream-O1-Image); the
 * operator's copy hashed 2026-11-23 to the repo's LFS sha256 below.
 *
 * LICENCE: MIT, model and code (HiDream-ai/HiDream-O1-Image model card, "License"). Commercial use is free. Pure.
 */
import { safePrefix } from './templates.js';

const REPO = 'Comfy-Org/HiDream-O1-Image';
const CKPT = 'hidream_o1_image_bf16.safetensors';

export const HIDREAM_MODELS = Object.freeze({
  'hidream-o1': Object.freeze({
    id: 'hidream-o1',
    label: 'HiDream-O1 Image (full, bf16)',
    family: 'hidream-o1',
    ckptName: CKPT,
    noiseScale: 8,
    sha256: '0520134a47e5b2bacea25804b2a6021413eb95945344b5a953aa14170edff1aa',
    bytes: 16365209824,
    files: Object.freeze([
      Object.freeze({ folder: 'checkpoints', name: CKPT, install: Object.freeze({ repo: REPO, file: `checkpoints/${CKPT}` }) }),
    ]),
  }),
});

/** The trained canvases, by aspect (EmptyHiDreamO1LatentImage's list). */
export const HIDREAM_ASPECTS = Object.freeze({
  '1:1': Object.freeze({ width: 2048, height: 2048 }),
  '4:3': Object.freeze({ width: 2304, height: 1728 }),
  '3:4': Object.freeze({ width: 1728, height: 2304 }),
  '9:7': Object.freeze({ width: 2304, height: 1792 }),
  '7:9': Object.freeze({ width: 1792, height: 2304 }),
  '3:2': Object.freeze({ width: 2496, height: 1664 }),
  '2:3': Object.freeze({ width: 1664, height: 2496 }),
  '16:9': Object.freeze({ width: 2560, height: 1440 }),
  '9:16': Object.freeze({ width: 1440, height: 2560 }),
  '21:9': Object.freeze({ width: 3104, height: 1312 }),
  '9:21': Object.freeze({ width: 1312, height: 3104 }),
});

/**
 * The HiDream-O1 pipelines, frozen into the one manifest by pack-registry.js (slot vocabularies handed in, one way).
 * @param {object} PROMPT_SLOTS
 * @param {object} SAMPLER_SLOTS
 */
export const buildHidreamPipelines = (PROMPT_SLOTS, SAMPLER_SLOTS) => Object.freeze({
  'still.hidream.txt2img': Object.freeze({
    id: 'still.hidream.txt2img',
    kind: 'still',
    label: 'HiDream-O1 — text to image',
    description: 'HiDream-O1 (HiDream.ai, May 2026, MIT licence): a unified model that paints in pixels at about four megapixels, with strong prompt adherence, fine detail and legible text. Reads full sentences: describe the subject, composition, light and style in prose. `aspect` picks one of the sizes it was trained at (1:1 is 2048x2048; 2:3 is 1664x2496, 16:9 is 2560x1440, and so on). It uses real guidance, so a negative prompt works. Slower than the klein pipelines: 40 steps at full size by default.',
    template: 'hidreamo1',
    modelId: 'hidream-o1',
    slots: Object.freeze({
      positive: PROMPT_SLOTS.positive,
      negative: PROMPT_SLOTS.negative,
      aspect: Object.freeze({ type: 'enum', values: Object.freeze(Object.keys(HIDREAM_ASPECTS)), default: '1:1' }),
      seed: SAMPLER_SLOTS.seed,
      steps: Object.freeze({ type: 'int', min: 20, max: 60, default: 40 }),
    }),
  }),
});

/**
 * The HiDream-O1 text-to-image graph (API format), the bundled template's node ids. Pure.
 * @param {{positive: string, negative: string, seed: number, steps: number, width: number, height: number,
 *   filenamePrefix: string, ckptName: string, noiseScale: number}} p
 */
export const buildHidreamO1 = (p) => ({
  '6': { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: p.ckptName } },
  '124': { class_type: 'ModelNoiseScale', inputs: { model: ['6', 0], noise_scale: p.noiseScale } },
  '232': {
    class_type: 'HiDreamO1PatchSeamSmoothing',
    inputs: { model: ['124', 0], start_percent: 0.8, end_percent: 1, pattern: 'single_shift', passes: 'ramp_2_4', blend: 'median', strength: 1 },
  },
  '112': { class_type: 'BasicScheduler', inputs: { model: ['124', 0], scheduler: 'normal', steps: p.steps, denoise: 1 } },
  '230': { class_type: 'KSamplerSelect', inputs: { sampler_name: 'dpmpp_2m_sde_gpu' } },
  '110': { class_type: 'CLIPTextEncode', inputs: { text: p.positive, clip: ['6', 1] } },
  '188': { class_type: 'CLIPTextEncode', inputs: { text: p.negative, clip: ['6', 1] } },
  '156': { class_type: 'EmptyHiDreamO1LatentImage', inputs: { width: p.width, height: p.height, batch_size: 1 } },
  '108': {
    class_type: 'SamplerCustom',
    inputs: {
      model: ['232', 0], add_noise: true, noise_seed: p.seed, cfg: 5,
      positive: ['110', 0], negative: ['188', 0], sampler: ['230', 0], sigmas: ['112', 0], latent_image: ['156', 0],
    },
  },
  '105': { class_type: 'VAEDecode', inputs: { samples: ['108', 0], vae: ['6', 2] } },
  '227': { class_type: 'SaveImage', inputs: { images: ['105', 0], filename_prefix: safePrefix(p.filenamePrefix) } },
});
