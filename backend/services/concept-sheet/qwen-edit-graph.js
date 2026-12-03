// QWEN EDIT GRAPH — the ComfyUI graph (API format) for Qwen-Image-Edit 2511: one reference picture in, the same
// design back out under an instruction ("right side view", […]).
//
// Wiring and settings are ComfyUI's own 2511 template (comfyui-workflow-templates-media-image,
// image-qwen_image_edit_2511_lora_inflation.json, read 2026-11-23): AuraFlow sampling shift 3.1, CFGNorm 1, the
// reference picture scaled by FluxKontextImageScale, both conditionings on the index_timestep_zero reference
// method, euler/simple. Its table: 40 steps at CFG 4 for quality, 4 steps at CFG 1 with the Lightning LoRA for
// drafts. All files Apache-2.0. Pure.

export const QWEN_EDIT_FILES = Object.freeze({
  unet: 'qwen_image_edit_2511_fp8mixed.safetensors',
  clip: 'qwen_2.5_vl_7b_fp8_scaled.safetensors',
  vae: 'qwen_image_vae.safetensors',
});

/** fal's camera LoRA: 96 poses, prompt […], strength 0.8–1.0 (0.9 to start). */
export const ANGLES_LORA = Object.freeze({ name: 'qwen-image-edit-2511-multiple-angles-lora.safetensors', strength: 0.9 });
/** lightx2v's 4-step distillation; with it the sampler runs 4 steps at CFG 1. */
export const LIGHTNING_LORA = Object.freeze({ name: 'Qwen-Image-Edit-2511-Lightning-4steps-V1.0-bf16.safetensors', strength: 1 });

/** Draft = fast look (Lightning, 4 steps); final = the template's quality setting (40 steps, CFG 4). */
export const QUALITY = Object.freeze({
  draft: Object.freeze({ steps: 4, cfg: 1, lightning: true }),
  final: Object.freeze({ steps: 40, cfg: 4, lightning: false }),
});

/**
 * canvas 'reference' draws over the first picture (right for a new camera angle of the same figure); 'blank'
 * starts from an empty latent of `size` (right for a close-up or an exploded part: with the reference as canvas
 * the model copies it instead of following the instruction — proven on this rig 2026-11-23, code-built-3d ledger).
 * `refs` are up to two more pictures (<image2>, <image3> in the prompt), e.g. the side view beside the front, so
 * the head holds.
 * @param {{imageName: string, refs?: string[], canvas?: 'reference'|'blank', size?: {width: number, height: number},
 *   prompt: string, negative?: string, seed: number, quality?: 'draft'|'final', angles?: boolean,
 *   filenamePrefix: string, files?: typeof QWEN_EDIT_FILES}} p
 * @returns {Record<string, {class_type: string, inputs: object}>}
 */
export const buildQwenEditGraph = ({
  imageName, refs = [], canvas = 'reference', size = { width: 1024, height: 1024 },
  prompt, negative = '', seed, quality = 'final', angles = false, filenamePrefix, files = QWEN_EDIT_FILES,
}) => {
  const q = QUALITY[quality];
  if (!q) throw new Error(`quality must be ${Object.keys(QUALITY).join(' or ')}`);
  if (!imageName || !prompt || !filenamePrefix) throw new Error('an image, a prompt and a filename prefix are required');
  if (!Number.isInteger(seed) || seed < 0) throw new Error('seed must be a whole number from 0');
  if (refs.length > 2) throw new Error('at most two more reference pictures');
  if (!['reference', 'blank'].includes(canvas)) throw new Error('canvas must be reference or blank');
  if (canvas === 'blank' && (size.width % 16 || size.height % 16)) throw new Error('a blank canvas is sized in multiples of 16');

  const loras = [...(angles ? [ANGLES_LORA] : []), ...(q.lightning ? [LIGHTNING_LORA] : [])];
  const graph = {
    unet: { class_type: 'UNETLoader', inputs: { unet_name: files.unet, weight_dtype: 'default' } },
    clip: { class_type: 'CLIPLoader', inputs: { clip_name: files.clip, type: 'qwen_image', device: 'default' } },
    vae: { class_type: 'VAELoader', inputs: { vae_name: files.vae } },
    image: { class_type: 'LoadImage', inputs: { image: imageName } },
    scaled: { class_type: 'FluxKontextImageScale', inputs: { image: ['image', 0] } },
  };
  let model = ['unet', 0];
  loras.forEach((l, i) => {
    graph[`lora${i}`] = { class_type: 'LoraLoaderModelOnly', inputs: { model, lora_name: l.name, strength_model: l.strength } };
    model = [`lora${i}`, 0];
  });
  refs.forEach((name, i) => { graph[`ref${i + 2}`] = { class_type: 'LoadImage', inputs: { image: name } }; });
  const extra = Object.fromEntries(refs.map((_, i) => [`image${i + 2}`, [`ref${i + 2}`, 0]]));
  const encode = (text) => ({ class_type: 'TextEncodeQwenImageEditPlus', inputs: { clip: ['clip', 0], prompt: text, vae: ['vae', 0], image1: ['scaled', 0], ...extra } });
  const reference = (cond) => ({ class_type: 'FluxKontextMultiReferenceLatentMethod', inputs: { conditioning: [cond, 0], reference_latents_method: 'index_timestep_zero' } });
  Object.assign(graph, {
    shift: { class_type: 'ModelSamplingAuraFlow', inputs: { model, shift: 3.1 } },
    norm: { class_type: 'CFGNorm', inputs: { model: ['shift', 0], strength: 1 } },
    pos: encode(prompt),
    neg: encode(negative),
    posRef: reference('pos'),
    negRef: reference('neg'),
    latent: canvas === 'blank'
      ? { class_type: 'EmptySD3LatentImage', inputs: { width: size.width, height: size.height, batch_size: 1 } }
      : { class_type: 'VAEEncode', inputs: { pixels: ['scaled', 0], vae: ['vae', 0] } },
    sample: {
      class_type: 'KSampler',
      inputs: {
        model: ['norm', 0], positive: ['posRef', 0], negative: ['negRef', 0], latent_image: ['latent', 0],
        seed, steps: q.steps, cfg: q.cfg, sampler_name: 'euler', scheduler: 'simple', denoise: 1,
      },
    },
    decode: { class_type: 'VAEDecode', inputs: { samples: ['sample', 0], vae: ['vae', 0] } },
    save: { class_type: 'SaveImage', inputs: { images: ['decode', 0], filename_prefix: filenamePrefix } },
  });
  return graph;
};
