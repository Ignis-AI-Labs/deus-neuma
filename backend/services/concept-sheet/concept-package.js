// CONCEPT PACKAGE — what one approved design becomes: the list of pictures to draw from it, each with its
// instruction, and the five sheets they land on.
//
// Every picture is drawn from ONE canonical front (the clean plate), never from another drawn view, so an error
// in one view cannot travel into the next. Camera angles use the fal Multiple-Angles LoRA's own prompt words
// ([…]); close-ups and exploded parts are plain instructions.
// The five sheets follow Ken Li's MIKU / 01 package (hero, turnaround, callouts, components, spec). Pure.

const ANGLE = (azimuth) => `<sks> ${azimuth} eye-level shot wide shot`;

/** The four orthographic views 3D needs (Tripo's and Pixal3D's front, left, back, right), plus a 3/4 hero. */
export const VIEWS = Object.freeze([
  Object.freeze({ id: 'right', label: 'SIDE (RIGHT)', prompt: ANGLE('right side view') }),
  Object.freeze({ id: 'back', label: 'BACK', prompt: ANGLE('back view') }),
  Object.freeze({ id: 'left', label: 'SIDE (LEFT)', prompt: ANGLE('left side view') }),
  Object.freeze({ id: 'quarter', label: 'THREE-QUARTER', prompt: ANGLE('front-right quarter view') }),
]);

// The 16-view orbit (Design note, 2026-11-24: […]): the camera LoRA's eight azimuths at two of
// its trained heights, eye level and elevated (30°). Its 96 trained poses have no 22.5° steps, so the orbit uses the
// heights it knows rather than in-between angles it would guess.
export const AZIMUTHS = Object.freeze([
  [0, 'front view'], [45, 'front-right quarter view'], [90, 'right side view'], [135, 'back-right quarter view'],
  [180, 'back view'], [225, 'back-left quarter view'], [270, 'left side view'], [315, 'front-left quarter view'],
].map(([deg, words]) => Object.freeze({ deg, words })));
export const ELEVATIONS = Object.freeze([
  Object.freeze({ id: 'eye', deg: 0, words: 'eye-level shot' }),
  Object.freeze({ id: 'high', deg: 30, words: 'elevated shot' }),
]);
// Eye-level orbit slots the package already draws under their own names.
const ORBIT_REUSE = Object.freeze({ 'eye-0': 'front', 'eye-45': 'quarter', 'eye-90': 'right', 'eye-180': 'back', 'eye-270': 'left' });

/** The 16 orbit slots in order (eye level first, then elevated), each naming the job that draws it. Pure. */
export const orbitSlots = () => ELEVATIONS.flatMap((e) => AZIMUTHS.map((a) => {
  const key = `${e.id}-${a.deg}`;
  return Object.freeze({ key, elevation: e.id, elevationDeg: e.deg, azimuth: a.deg, job: ORBIT_REUSE[key] || `orbit-${e.id}-${String(a.deg).padStart(3, '0')}`,
    prompt: `<sks> ${a.words} ${e.words} wide shot` });
}));

/** A body with no regions named gets these callouts. */
export const DEFAULT_REGIONS = Object.freeze(['head', 'chest and torso', 'shoulder and upper arm', 'forearm and hand', 'hip and thigh', 'knee, shin and foot']);

// Phrased as what the picture SHOWS (affirmative), and naming each reference by its role (<image1>, <image2>):
// both proven to hold the design better on this rig (code-built-3d ledger, 2026-11-23).
const PLATE = 'Show this exact character, unchanged in design, parts, colours and proportions, standing straight '
  + 'in a neutral A-pose (arms about 30 degrees from the body, legs apart, facing the viewer), full body from the top '
  + 'of the head to the soles of the feet, centred, on a plain light grey studio background with flat even lighting. '
  + 'The picture shows only the character on that plain background.';

const ROLES = '<image1> is the character from the front and <image2> is the same character from the side.';

const closeUp = (region, angle) => `${ROLES} Draw a close-up detail view of the ${region} of this character, ${angle}, `
  + 'with the same parts, shapes, colours and materials as in <image1> and <image2>, isolated on a plain light grey '
  + 'background in clean studio product lighting, sharp and precise. The picture shows only that part.';

const exploded = (part) => `${ROLES} Draw an exploded technical view of the ${part} of this character: its separate `
  + 'panels, layers and mechanical parts pulled apart along one axis with even gaps, each piece the same shape, colour '
  + 'and material as in <image1> and <image2>, floating on a plain light grey background. The picture shows only these pieces.';

const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();
const QWEN = 'qwen-image-edit-2511';

/**
 * Check a brief and fill its defaults. Throws in plain words on anything the package cannot use.
 * @param {{name: string, code?: string, subtitle?: string, asymmetric?: boolean, orbit?: boolean,
 *   plateModel?: 'qwen'|'flux3', plate?: string, regions?: string[],
 *   parts?: string[], colours?: string[], joints?: {name: string, range: string}[], quality?: 'draft'|'final',
 *   seed?: number}} brief
 */
export const checkBrief = (brief) => {
  const name = clean(brief?.name);
  if (!name) throw new Error('the design needs a name');
  if (name.length > 40) throw new Error('the name is the sheet title: keep it to 40 characters');
  const list = (v, max, what) => {
    const out = (Array.isArray(v) ? v : []).map(clean).filter(Boolean);
    if (out.length > max) throw new Error(`at most ${max} ${what}`);
    return out;
  };
  const joints = (Array.isArray(brief.joints) ? brief.joints : []).map((j) => ({ name: clean(j?.name), range: clean(j?.range) })).filter((j) => j.name);
  if (joints.length > 12) throw new Error('at most 12 joints');
  const seed = brief.seed ?? 1;
  if (!Number.isInteger(seed) || seed < 0) throw new Error('seed must be a whole number from 0');
  const quality = brief.quality || 'final';
  if (!['draft', 'final'].includes(quality)) throw new Error('quality must be draft or final');
  const regions = list(brief.regions, 8, 'callout regions');
  return Object.freeze({
    name,
    code: clean(brief.code) || `${name.toUpperCase().replace(/[^A-Z0-9]+/g, '').slice(0, 6)} / 01`,
    subtitle: clean(brief.subtitle),
    asymmetric: brief.asymmetric === true,
    orbit: brief.orbit === true,
    // The clean plate: drawn by Qwen-Image-Edit 2511 (default) or FLUX 3 Image Klein (Founder's reference model), and
    // its wording replaceable for a subject the default A-pose words do not fit (a winged mech).
    plateModel: ['qwen', 'flux3'].includes(brief.plateModel) ? brief.plateModel : 'qwen',
    plate: clean(brief.plate),
    regions: regions.length ? regions : [...DEFAULT_REGIONS],
    parts: list(brief.parts, 6, 'exploded parts'),
    colours: list(brief.colours, 8, 'colour names'),
    joints,
    quality,
    seed,
  });
};

/**
 * Every picture the package draws, in order. `from: 'source'` draws from the operator's design; everything else
 * draws from the clean plate ('front'). Close-ups and exploded parts also see the side view (`refs`) on a blank
 * canvas; the camera views see the plate alone, on the plate as canvas. A design already drawn straight-on still gets a clean plate, so every
 * sheet shares one background, framing and light. Pure.
 */
export const packageJobs = (brief) => {
  const plate = brief.plate || PLATE;
  const jobs = [{ id: 'front', from: 'source', sheet: 'turnaround', label: 'FRONT', prompt: plate, angles: false, model: brief.plateModel === 'flux3' ? 'flux3-klein-edit' : QWEN }];
  for (const v of VIEWS) jobs.push({ id: v.id, from: 'front', sheet: v.id === 'quarter' ? 'hero' : 'turnaround', label: v.label, prompt: v.prompt, angles: true });
  if (brief.orbit) {
    for (const o of orbitSlots().filter((x) => x.job.startsWith('orbit-'))) {
      jobs.push({ id: o.job, from: 'front', sheet: 'orbit', label: `${o.azimuth}° · ${o.elevationDeg}°`, prompt: o.prompt, angles: true });
    }
  }
  brief.regions.forEach((region, i) => {
    const n = String(i + 1).padStart(2, '0');
    jobs.push({ id: `detail-${n}-a`, from: 'front', sheet: 'details', label: region.toUpperCase(), number: n, prompt: closeUp(region, 'seen straight from the front'), angles: false, refs: ['right'], canvas: 'blank' });
    jobs.push({ id: `detail-${n}-b`, from: 'front', sheet: 'details', label: region.toUpperCase(), number: n, prompt: closeUp(region, 'seen from a three-quarter angle'), angles: false, refs: ['right'], canvas: 'blank' });
  });
  brief.parts.forEach((part, i) => {
    const n = String(i + 1).padStart(2, '0');
    jobs.push({ id: `part-${n}`, from: 'front', sheet: 'components', label: part.toUpperCase(), number: n, prompt: exploded(part), angles: false, refs: ['right'], canvas: 'blank' });
  });
  return jobs.map((j, i) => Object.freeze({ model: QWEN, ...j, seed: brief.seed + i }));
};

/** The five sheets, in the package's order. */
export const SHEETS = Object.freeze([
  Object.freeze({ id: 'hero', number: '01', title: 'HERO' }),
  Object.freeze({ id: 'turnaround', number: '02', title: 'TURNAROUND' }),
  Object.freeze({ id: 'details', number: '03', title: 'DETAIL CALLOUTS' }),
  Object.freeze({ id: 'components', number: '04', title: 'COMPONENTS' }),
  Object.freeze({ id: 'spec', number: '05', title: 'SPEC' }),
  Object.freeze({ id: 'orbit-eye', number: '06', title: 'ORBIT — EYE LEVEL' }),
  Object.freeze({ id: 'orbit-high', number: '07', title: 'ORBIT — ELEVATED 30°' }),
]);
