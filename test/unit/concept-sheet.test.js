// Concept sheets: the Qwen-Image-Edit graph is ComfyUI's own 2511 recipe, every view is drawn from the one clean
// front (never from another drawn view), the checks name a cut-off figure and a colour drift in plain words, and
// the sheets carry the exact labels and one ground line. Pure functions on real data; nothing is mocked.
import { describe, expect, test } from 'vitest';
import { buildQwenEditGraph, ANGLES_LORA, LIGHTNING_LORA, QWEN_EDIT_FILES } from '../../backend/services/concept-sheet/qwen-edit-graph.js';
import { checkBrief, packageJobs, orbitSlots, DEFAULT_REGIONS } from '../../backend/services/concept-sheet/concept-package.js';
import { viewProblems, colourDrift, hexToLab, pairProblems, OPPOSITE_PAIRS } from '../../backend/services/concept-sheet/view-checks.js';
import { placeFigure, pickAccent, turnaroundSheet, normalizedWidth, normalizedView, NORMALIZED } from '../../backend/services/concept-sheet/sheet-layout.js';

describe('the Qwen edit graph', () => {
  const g = buildQwenEditGraph({ imageName: 'in.png', prompt: '<sks> back view eye-level shot wide shot', seed: 7, angles: true, filenamePrefix: 'concept/t/back' });

  test('follows the 2511 template: shift 3.1, CFGNorm, scaled reference, index_timestep_zero on both sides', () => {
    expect(g.unet.inputs.unet_name).toBe(QWEN_EDIT_FILES.unet);
    expect(g.clip.inputs).toMatchObject({ clip_name: QWEN_EDIT_FILES.clip, type: 'qwen_image' });
    expect(g.shift.inputs.shift).toBe(3.1);
    expect(g.norm.inputs.strength).toBe(1);
    expect(g.pos.inputs.image1).toEqual(['scaled', 0]);
    expect(g.neg.inputs).toMatchObject({ prompt: '', image1: ['scaled', 0] });
    expect(g.posRef.inputs.reference_latents_method).toBe('index_timestep_zero');
    expect(g.negRef.inputs.conditioning).toEqual(['neg', 0]);
    expect(g.latent.inputs.pixels).toEqual(['scaled', 0]);
    expect(g.sample.inputs).toMatchObject({ steps: 40, cfg: 4, sampler_name: 'euler', scheduler: 'simple', seed: 7 });
  });

  test('every link points at a node that exists', () => {
    for (const node of Object.values(g)) {
      for (const v of Object.values(node.inputs)) if (Array.isArray(v)) expect(g[v[0]], JSON.stringify(v)).toBeDefined();
    }
  });

  test('the camera LoRA rides only on angle views; a draft adds Lightning at 4 steps, CFG 1', () => {
    expect(g.lora0.inputs).toMatchObject({ lora_name: ANGLES_LORA.name, strength_model: 0.9, model: ['unet', 0] });
    expect(g.lora1).toBeUndefined();
    const d = buildQwenEditGraph({ imageName: 'in.png', prompt: 'x', seed: 1, quality: 'draft', filenamePrefix: 'p' });
    expect(d.lora0.inputs.lora_name).toBe(LIGHTNING_LORA.name);
    expect(d.sample.inputs).toMatchObject({ steps: 4, cfg: 1 });
    expect(d.shift.inputs.model).toEqual(['lora0', 0]);
  });

  test('a close-up starts from a blank canvas and sees a second reference on both sides of the guidance', () => {
    const c = buildQwenEditGraph({ imageName: 'front.png', refs: ['side.png'], canvas: 'blank', size: { width: 1024, height: 1024 }, prompt: 'x', seed: 1, filenamePrefix: 'p' });
    expect(c.latent).toEqual({ class_type: 'EmptySD3LatentImage', inputs: { width: 1024, height: 1024, batch_size: 1 } });
    expect(c.ref2.inputs.image).toBe('side.png');
    expect(c.pos.inputs.image2).toEqual(['ref2', 0]);
    expect(c.neg.inputs.image2).toEqual(['ref2', 0]);
    for (const node of Object.values(c)) for (const v of Object.values(node.inputs)) if (Array.isArray(v)) expect(c[v[0]]).toBeDefined();
    expect(() => buildQwenEditGraph({ imageName: 'a', refs: ['b', 'c', 'd'], prompt: 'x', seed: 1, filenamePrefix: 'p' })).toThrow(/two more/);
    expect(() => buildQwenEditGraph({ imageName: 'a', canvas: 'blank', size: { width: 1000, height: 1024 }, prompt: 'x', seed: 1, filenamePrefix: 'p' })).toThrow(/16/);
  });

  test('refuses a graph it could not run', () => {
    expect(() => buildQwenEditGraph({ imageName: '', prompt: 'x', seed: 1, filenamePrefix: 'p' })).toThrow(/required/);
    expect(() => buildQwenEditGraph({ imageName: 'a', prompt: 'x', seed: -1, filenamePrefix: 'p' })).toThrow(/seed/);
    expect(() => buildQwenEditGraph({ imageName: 'a', prompt: 'x', seed: 1, quality: 'ultra', filenamePrefix: 'p' })).toThrow(/quality/);
  });
});

describe('the package', () => {
  test('a brief gets its defaults and its code; a bad one is refused in words', () => {
    const b = checkBrief({ name: 'Sofi Zero' });
    expect(b.code).toBe('SOFIZE / 01');
    expect(b.regions).toEqual([...DEFAULT_REGIONS]);
    expect(b.quality).toBe('final');
    expect(() => checkBrief({})).toThrow(/name/);
    expect(() => checkBrief({ name: 'x', regions: Array(9).fill('a') })).toThrow(/at most 8/);
    expect(() => checkBrief({ name: 'x', quality: 'max' })).toThrow(/quality/);
  });

  test('the clean front is drawn from the source; every other picture from the front, never from a drawn view', () => {
    const jobs = packageJobs(checkBrief({ name: 'M', regions: ['head', 'hand'], parts: ['helmet'], seed: 10 }));
    expect(jobs[0]).toMatchObject({ id: 'front', from: 'source', angles: false });
    expect(jobs.slice(1).every((j) => j.from === 'front')).toBe(true);
    expect(jobs.map((j) => j.id)).toEqual(['front', 'right', 'back', 'left', 'quarter', 'detail-01-a', 'detail-01-b', 'detail-02-a', 'detail-02-b', 'part-01']);
    expect(jobs.find((j) => j.id === 'back').prompt).toBe('<sks> back view eye-level shot wide shot');
    expect(jobs.filter((j) => j.angles).map((j) => j.id)).toEqual(['right', 'back', 'left', 'quarter']);
    expect(jobs.map((j) => j.seed)).toEqual(jobs.map((_, i) => 10 + i));
    // Close-ups and parts: blank canvas, the side view as <image2>, the roles named in the words.
    for (const j of jobs.filter((x) => /^(detail|part)-/.test(x.id))) {
      expect(j).toMatchObject({ canvas: 'blank', refs: ['right'] });
      expect(j.prompt).toMatch(/<image1> is the character from the front and <image2>/);
    }
    // The camera views draw over the plate alone.
    for (const j of jobs.filter((x) => x.angles)) expect(j.refs).toBeUndefined();
  });
});

describe('the 16-view orbit', () => {
  test('eight azimuths at eye level and at 30°, reusing the views the package already draws', () => {
    const slots = orbitSlots();
    expect(slots).toHaveLength(16);
    expect(slots.filter((s) => s.elevationDeg === 0).map((s) => s.azimuth)).toEqual([0, 45, 90, 135, 180, 225, 270, 315]);
    expect(slots.find((s) => s.key === 'eye-90').job).toBe('right');
    expect(slots.find((s) => s.key === 'eye-0').job).toBe('front');
    expect(slots.find((s) => s.key === 'high-135').prompt).toBe('<sks> back-right quarter view elevated shot wide shot');
    const jobs = packageJobs(checkBrief({ name: 'M', orbit: true, regions: ['head'] }));
    const orbitJobs = jobs.filter((j) => j.id.startsWith('orbit-'));
    expect(orbitJobs.map((j) => j.id)).toEqual(['orbit-eye-135', 'orbit-eye-225', 'orbit-eye-315', ...[0, 45, 90, 135, 180, 225, 270, 315].map((d) => `orbit-high-${String(d).padStart(3, '0')}`)]);
    expect(orbitJobs.every((j) => j.angles && j.from === 'front' && j.model === 'qwen-image-edit-2511')).toBe(true);
  });

  test('the plate can be FLUX 3 with its own words; every job names the model that draws it', () => {
    const jobs = packageJobs(checkBrief({ name: 'M', plateModel: 'flux3', plate: 'The same mech from <ref_image_0>, standing straight.' }));
    expect(jobs[0]).toMatchObject({ id: 'front', model: 'flux3-klein-edit', prompt: 'The same mech from <ref_image_0>, standing straight.' });
    expect(jobs.slice(1).every((j) => j.model === 'qwen-image-edit-2511')).toBe(true);
  });
});

describe('the checks', () => {
  const front = { width: 1000, height: 1500, bbox: { x0: 300, y0: 60, x1: 700, y1: 1440 }, bgSpread: 3, palette: [{ hex: '#20c0b0', share: 0.5 }, { hex: '#f0f0f0', share: 0.5 }] };

  test('a clean full-body view passes', () => {
    expect(viewProblems('front', front, null)).toEqual([]);
    expect(viewProblems('right', { ...front }, front)).toEqual([]);
  });

  test('names a head or feet cut off, a small figure, a busy background, a colour drift', () => {
    expect(viewProblems('back', { ...front, bbox: { ...front.bbox, y1: 1499 } }, front)).toContain('the feet are cut off by the frame');
    expect(viewProblems('back', { ...front, bbox: { ...front.bbox, y0: 0 } }, front)).toContain('the top of the head touches the frame');
    expect(viewProblems('left', { ...front, bbox: { ...front.bbox, y0: 700 } }, front)).toContain('the figure fills less than 60% of the height');
    expect(viewProblems('part-01', { ...front, bgSpread: 40 }, front)).toContain('the background is not plain');
    expect(viewProblems('detail-01-a', { ...front, bgSpread: 40 }, front)).not.toContain('the background is not plain');
    const drifted = viewProblems('right', { ...front, palette: [{ hex: '#d03060', share: 1 }] }, front);
    expect(drifted.some((p) => /drifted/.test(p))).toBe(true);
  });

  test('a close-up may fill its frame', () => {
    expect(viewProblems('detail-01-a', { ...front, bbox: { x0: 0, y0: 0, x1: 1000, y1: 1500 } }, front)).toEqual([]);
  });

  test('opposite views are paired across the circle and a disagreeing pair is named for redrawing', () => {
    expect(OPPOSITE_PAIRS.every(([a, b]) => b - a === 180)).toBe(true);
    expect(pairProblems({ '0-180': 0.91, '45-225': 0.62 })).toEqual(['the 45° and 225° outlines disagree (IoU 0.62); redraw one of them']);
  });

  test('Lab and ΔE: white is L 100, the same palette drifts 0', () => {
    expect(hexToLab('#ffffff')[0]).toBeCloseTo(100, 0);
    expect(colourDrift(front.palette, front.palette)).toBeCloseTo(0, 5);
  });
});

describe('the layout', () => {
  const img = (h) => ({ href: 'data:image/png;base64,AA==', width: 1000, height: 1500, bbox: { x0: 300, y0: 1500 - h, x1: 700, y1: 1500 } });

  test('a figure lands inside its box, standing on the floor when asked', () => {
    const p = placeFigure(img(1000), { x: 100, y: 100, w: 400, h: 800 }, { align: 'bottom', pad: 0 });
    expect(p.x).toBeGreaterThanOrEqual(100);
    expect(p.figureBottom).toBeCloseTo(900, 5);
    expect(p.w).toBeLessThanOrEqual(400.0001);
  });

  test('the turnaround stands every view the same height on one ground line, labelled exactly', () => {
    const svg = turnaroundSheet({
      brief: checkBrief({ name: 'Test' }), sheet: { number: '02', title: 'TURNAROUND' }, count: 5, accent: '#e0245e',
      images: { front: img(1200), right: img(900), back: img(1100) }, labels: { front: 'FRONT', right: 'SIDE (RIGHT)', back: 'BACK' },
    });
    expect(svg).toContain('>FRONT<');
    expect(svg).toContain('>SIDE (RIGHT)<');
    expect(svg).toContain('>BACK<');
    // Figures of 1200, 900 and 1100 px are scaled to one height and stand on one ground line.
    const placed = [...svg.matchAll(/<svg x="[\d.]+" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)"/g)].map((m) => ({ bottom: Number(m[1]) + Number(m[3]), w: Number(m[2]), h: Number(m[3]) }));
    expect(placed).toHaveLength(3);
    for (const p of placed) {
      expect(p.bottom).toBeCloseTo(placed[0].bottom, 1);
      expect(p.h).toBeCloseTo(placed[0].h, 1);
      expect(p.w).toBeLessThanOrEqual((2560 - 240) / 3);
    }
  });

  test('per-view files share one canvas wide enough for the widest view, so wings are never cut at the sides', () => {
    const wide = { href: 'x', width: 1000, height: 1000, bbox: { x0: 0, y0: 100, x1: 1000, y1: 900 } }; // 1.25 wide
    const tall = { href: 'x', width: 1000, height: 1000, bbox: { x0: 400, y0: 100, x1: 600, y1: 900 } };
    const w = normalizedWidth([wide, tall]);
    expect(w).toBeGreaterThanOrEqual(1.25 * NORMALIZED.figure);
    expect(w % 64).toBe(0);
    const svg = normalizedView(wide, { width: w });
    const [, , pw] = svg.match(/<svg x="([\d.]+)" y="[\d.]+" width="([\d.]+)"/);
    expect(Number(pw)).toBeLessThanOrEqual(w);
    expect(svg).toContain(`width="${w}" height="${NORMALIZED.height}"`);
  });

  test('the accent is the most saturated real colour, else the house magenta', () => {
    expect(pickAccent([{ hex: '#f0f0f0', share: 0.6 }, { hex: '#20c0b0', share: 0.2 }])).toBe('#20c0b0');
    expect(pickAccent([{ hex: '#f0f0f0', share: 0.9 }])).toBe('#e0245e');
  });
});
