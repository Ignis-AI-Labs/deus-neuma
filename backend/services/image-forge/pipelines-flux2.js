/**
 * ARCHIVED — FLUX.2 [klein] 4B. Design note, 2026-11-24, after FLUX 3 Image Klein re-rendered every FLUX.2 concept with
 * the same prompts and seeds: […] Then: […]
 *
 * Nothing here is registered: `pack-registry.js` does not import this file, so no caller, being or desk can reach
 * these pipelines or this model. Each live job moved to FLUX 3 (`pipelines-flux3.js`): still.klein.txt2img →
 * still.flux3.txt2img, still.klein.edit → still.flux3.edit, portrait.team → portrait.team on FLUX 3. The graph
 * builders (`templates-flux2.js`) and the parameterizer's `flux2` / `flux2edit` branches stay, so restoring is
 * re-registering these two exports and nothing more. The weights sit in /mnt/external/comfyui/models-archive/flux2/,
 * outside every engine's model paths.
 *
 * The controlled Z-Image lane that used to live here is not FLUX.2 and stays live in `pipelines-zimage-control.js`.
 */

// The model entry, exactly as it was registered (hashes are the publisher's / the repack's LFS oids).
export const ARCHIVED_FLUX2_MODELS = Object.freeze({
  'flux2-klein-4b': Object.freeze({
    id: 'flux2-klein-4b',
    label: 'FLUX.2 [klein] 4B',
    family: 'flux2',
    unetName: 'flux-2-klein-4b.safetensors',
    clipName: 'qwen_3_4b.safetensors',
    clipType: 'flux2',
    vaeName: 'flux2-vae.safetensors',
    sha256: 'ec3d4e733a771f61c052fb4856c48b336c55eaf2c65487c2a1faeb9bbda7a343',
    bytes: 7751105712,
    companions: Object.freeze({
      clip: Object.freeze({ sha256: '6c671498573ac2f7a5501502ccce8d2b08ea6ca2f661c458e708f36b36edfc5a', bytes: 8044982048 }),
      vae: Object.freeze({ sha256: 'd64f3a68e1cc4f9f4e29b6e0da38a0204fe9a49f2d4053f0ec1fa1ca02f9c4b5', bytes: 336213556 }),
    }),
  }),
});

/**
 * The three FLUX.2 pipelines, exactly as they were registered until 2026-11-24.
 * @param {object} PROMPT_SLOTS from pack-registry (polarity-tagged)
 * @param {object} SAMPLER_SLOTS from pack-registry
 * @param {object} SIZE_SLOTS from pack-registry
 */
export const buildArchivedFlux2Pipelines = (PROMPT_SLOTS, SAMPLER_SLOTS, SIZE_SLOTS) => Object.freeze({
  'still.klein.txt2img': Object.freeze({
    id: 'still.klein.txt2img',
    kind: 'still',
    label: 'FLUX.2 klein — fast text to image',
    description: 'Fast, high-quality still image (4 steps) from FLUX.2 [klein]. Reads full sentences: describe the scene, subject, light and lens in prose. Strong prompt adherence and text rendering; photoreal people hold up. No negative prompt — say what you want, not what you do not.',
    template: 'flux2',
    modelId: 'flux2-klein-4b',
    slots: Object.freeze({
      positive: PROMPT_SLOTS.positive,
      ...SIZE_SLOTS,
      seed: SAMPLER_SLOTS.seed,
      steps: Object.freeze({ type: 'int', min: 1, max: 8, default: 4 }),
    }),
  }),

  'still.klein.edit': Object.freeze({
    id: 'still.klein.edit',
    kind: 'still',
    label: 'FLUX.2 klein — edit an image',
    description: 'Edits a supplied source image by instruction ("make the jacket black", "turn this into a night scene"). Requires an uploaded image; the output keeps the source\'s proportions at about one megapixel. Write the change as a plain instruction.',
    template: 'flux2edit',
    modelId: 'flux2-klein-4b',
    requiresSourceImage: true,
    slots: Object.freeze({
      positive: PROMPT_SLOTS.positive,
      seed: SAMPLER_SLOTS.seed,
      steps: Object.freeze({ type: 'int', min: 1, max: 8, default: 4 }),
    }),
  }),

  'portrait.team': Object.freeze({
    id: 'portrait.team',
    kind: 'portrait',
    label: 'Team portrait — void studio',
    description: 'A professional studio portrait of the real person in the source photo, in the house look: near-black seamless backdrop, one soft key light, a thin rim light, true skin colour, dark minimal wardrobe, 85mm editorial framing (4:5). Requires an uploaded photo of the person. Optional prompt: extra direction only (e.g. "keep the glasses", "slight smile") — the look itself is fixed.',
    template: 'flux2edit',
    modelId: 'flux2-klein-4b',
    requiresSourceImage: true,
    fixed: Object.freeze({ width: 896, height: 1120 }),
    instruction: 'Re-photograph the person from image 1 as a professional studio portrait. '
      + 'Keep their face, identity, age, skin tone and facial hair exactly as they are. '
      + 'Keep their hair exactly as it is in image 1: the same length, volume, texture and parting, not restyled, trimmed or tidied. '
      + 'Head-and-shoulders framing, body angled slightly, face toward the camera, calm and confident expression. '
      + 'Seamless near-black backdrop with no texture or gradient. '
      + 'One large soft key light from the front left, a thin neutral white rim light tracing the hair and shoulders, deep falloff into shadow, no coloured light. '
      + 'True-to-life skin colour and natural skin texture, no airbrushing. '
      + 'Dark minimal clothing in black or charcoal. '
      + 'Shot on an 85mm lens at f/2.8, sharp focus on the eyes, editorial photography.',
    slots: Object.freeze({
      positive: Object.freeze({ type: 'text', required: false, screened: true, polarity: 'positive', default: '' }),
      seed: SAMPLER_SLOTS.seed,
      steps: Object.freeze({ type: 'int', min: 1, max: 8, default: 4 }),
    }),
  }),
});
