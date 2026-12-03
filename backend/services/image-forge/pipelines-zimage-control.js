/**
 * The controlled Z-Image lane — authored here, frozen into the ONE manifest by `pack-registry.js`. Moved out of
 * `pipelines-flux2.js` unchanged on 2026-11-24, when FLUX.2 was archived: this lane is Z-Image, not FLUX.2, and
 * stays live. The slot vocabularies are handed in so the dependency runs one way and never cycles.
 *
 * @param {object} PROMPT_SLOTS from pack-registry (polarity-tagged)
 * @param {object} SAMPLER_SLOTS from pack-registry
 */
export const buildZImageControlPipelines = (PROMPT_SLOTS, SAMPLER_SLOTS) => Object.freeze({
  // ⭐ THE CONTROLLED PIPELINE — Design note, 2026-10-13: […] FLUX klein has no real ControlNet (a pose map
  // fed as a reference has no strength and no timing), so control lives on the
  // DiT that has a native one: Z-Image Turbo + the Fun ControlNet Union patch,
  // core nodes only. The source image is the STRUCTURE: in `canny` mode the
  // engine's own Canny node extracts its edges (composition, pose, outline);
  // in `map` mode the upload already IS a control map (an OpenPose skeleton,
  // a depth map) and goes straight in.
  'control.zimage.union': Object.freeze({
    id: 'control.zimage.union',
    kind: 'still',
    label: 'Z-Image Turbo — controlled (ControlNet)',
    description: 'Photoreal still that follows the STRUCTURE of a supplied image — its composition, pose and outlines — while the prompt decides everything else. Requires an uploaded image. controlMode "canny" traces the photo\'s edges; "map" means the upload is already a pose skeleton or depth map. strength: how tightly to follow it — 1.0 (default) is clean and exact; lower values loosen the structure but can leave faint edge lines. Output keeps the source\'s proportions at about one megapixel.',
    template: 'zimagecontrol',
    modelId: 'z-image-turbo-bf16',
    patchId: 'zimage-turbo-fun-union',
    requiresSourceImage: true,
    slots: Object.freeze({
      positive: PROMPT_SLOTS.positive,
      seed: SAMPLER_SLOTS.seed,
      steps: Object.freeze({ type: 'int', min: 4, max: 12, default: 8 }),
      strength: Object.freeze({ type: 'float', min: 0.2, max: 1.5, default: 1.0 }),
      controlMode: Object.freeze({ type: 'enum', values: Object.freeze(['canny', 'map']), default: 'canny' }),
    }),
  }),
});
