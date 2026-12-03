// Tripo, the paid image→3D fallback: the requests we build are the ones Tripo's own SDK sends
// (tripo-python-sdk 1.x, read 2026-11-23), an option Tripo would refuse is refused here before a credit
// is spent, and a job's files are only ever the ones the job lists. Real files on a real temp data root;
// nothing is mocked, and no request leaves this computer.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { Buffer } from 'node:buffer';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import {
  MODELS, RIG_MODEL, generationRequest, rigRequest, taskState, outputFiles,
} from '../../backend/services/tripo/tripo-api.js';
import { checkRequest, validJobId, readJob, listJobs, jobFilePath } from '../../backend/services/tripo/tripo-jobs.js';

describe('the generation request', () => {
  test('one image goes to image-to-model with the detail model and PBR texture by default', () => {
    expect(generationRequest({ tokens: { front: 'file_a' } })).toEqual({
      path: '/generation/image-to-model',
      body: { input: 'file_a', model: MODELS.detail, texture: true, pbr: true, texture_quality: 'standard', delight: false },
    });
  });

  test('two to four views go to multiview-to-model in front, left, back, right order, a missing view as null', () => {
    const { path: p, body } = generationRequest({ tokens: { front: 'f', back: 'b' }, mode: 'game', quad: true, faceLimit: 8000 });
    expect(p).toBe('/generation/multiview-to-model');
    expect(body.inputs).toEqual(['f', null, 'b', null]);
    expect(body).toMatchObject({ model: MODELS.game, quad: true, face_limit: 8000 });
  });

  test('bare geometry sends no texture options', () => {
    const { body } = generationRequest({ tokens: { front: 'f' }, texture: false });
    expect(body).toEqual({ input: 'f', model: MODELS.detail, texture: false, pbr: false });
  });

  test('refuses what Tripo would refuse: no front view, an unknown mode, a face limit past the model\'s cap', () => {
    expect(() => generationRequest({ tokens: { back: 'b' } })).toThrow(/front view/);
    expect(() => generationRequest({ tokens: { front: 'f' }, mode: 'ultra' })).toThrow(/mode/);
    expect(() => generationRequest({ tokens: { front: 'f' }, mode: 'game', faceLimit: 60_000 })).toThrow(/50,000/);
    expect(() => generationRequest({ tokens: { front: 'f' }, mode: 'game', quad: true, faceLimit: 30_000 })).toThrow(/25,000/);
    expect(() => generationRequest({ tokens: { front: 'f' }, faceLimit: 100 })).toThrow(/150/);
    expect(() => generationRequest({ tokens: { front: 'f' }, textureQuality: 'ultra' })).toThrow(/texture quality/);
  });
});

describe('the rig request', () => {
  test('rigs a humanoid on rig v3.0 with the chosen skeleton spec', () => {
    expect(rigRequest({ taskId: 't1', spec: 'vrm' })).toEqual({
      path: '/animations/rig',
      body: { input: 't1', model: RIG_MODEL, rig_type: 'biped', spec: 'vrm', out_format: 'glb' },
    });
  });
  test('a non-humanoid skeleton carries no spec; an unknown spec or format is refused', () => {
    expect(rigRequest({ taskId: 't1', rigType: 'quadruped' }).body.spec).toBeUndefined();
    expect(() => rigRequest({ taskId: 't1', spec: 'blender' })).toThrow(/spec/);
    expect(() => rigRequest({ taskId: 't1', format: 'obj' })).toThrow(/format/);
  });
});

describe('a task', () => {
  test('is done only on success, failed on every ending Tripo names, working otherwise', () => {
    expect(taskState({ status: 'success' })).toBe('done');
    for (const s of ['failed', 'cancelled', 'banned', 'expired', 'unknown']) expect(taskState({ status: s })).toBe('failed');
    for (const s of ['queued', 'running']) expect(taskState({ status: s })).toBe('working');
  });
  test('offers every https *_url in its output, named by field, typed by extension', () => {
    const files = outputFiles({ output: {
      pbr_model_url: 'https://cdn.tripo3d.ai/x/model.glb?sig=1',
      rendered_image_url: 'https://cdn.tripo3d.ai/x/preview.webp',
      model_url: 'http://plain.example/model.glb',
      riggable: true,
    } });
    expect(files).toEqual([
      { field: 'pbr_model', url: 'https://cdn.tripo3d.ai/x/model.glb?sig=1', ext: 'glb' },
      { field: 'rendered_image', url: 'https://cdn.tripo3d.ai/x/preview.webp', ext: 'webp' },
    ]);
  });
});

describe('a job', () => {
  let root;
  const prev = process.env.NEUMA_DATA_ROOT;
  beforeAll(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'neuma-tripo-'));
    process.env.NEUMA_DATA_ROOT = root;
    const dir = path.join(root, 'model3d', 'tripo', 't-abc123-a1b2c3');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'model-pbr_model.glb'), 'glb');
    fs.writeFileSync(path.join(dir, 'secret.txt'), 'not listed');
    fs.writeFileSync(path.join(dir, 'job.json'), JSON.stringify({
      id: 't-abc123-a1b2c3', createdAt: '2026-11-23T10:00:00Z', state: 'running',
      inputs: { front: 'input-front.png' }, files: ['model-pbr_model.glb'], steps: [],
    }));
  });
  afterAll(() => {
    if (prev === undefined) delete process.env.NEUMA_DATA_ROOT; else process.env.NEUMA_DATA_ROOT = prev;
    fs.rmSync(root, { recursive: true, force: true });
  });

  test('an id is only ever the shape a job is given, so it cannot walk out of the jobs folder', () => {
    expect(validJobId('t-abc123-a1b2c3')).toBe(true);
    for (const bad of ['../etc', 't-abc-zz', '', null, 't-abc123-a1b2c3/../x']) expect(validJobId(bad)).toBe(false);
  });

  test('a running job no process is running reads as interrupted after a restart', async () => {
    expect((await readJob('t-abc123-a1b2c3')).state).toBe('interrupted');
    expect((await listJobs()).map((j) => j.id)).toEqual(['t-abc123-a1b2c3']);
  });

  test('a file is served only by a name the job lists', async () => {
    expect(await jobFilePath('t-abc123-a1b2c3', 'model-pbr_model.glb')).toBe(path.join(root, 'model3d', 'tripo', 't-abc123-a1b2c3', 'model-pbr_model.glb'));
    expect(await jobFilePath('t-abc123-a1b2c3', 'secret.txt')).toBeNull();
    expect(await jobFilePath('t-abc123-a1b2c3', '../job.json')).toBeNull();
    expect(await jobFilePath('../x', 'model-pbr_model.glb')).toBeNull();
  });

  test('the desk\'s images are checked before anything is sent: views, types, size', () => {
    const png = { buffer: Buffer.from('x'), mimetype: 'image/png' };
    expect(() => checkRequest({ front: png, left: png }, { mode: 'game' })).not.toThrow();
    expect(() => checkRequest({ left: png }, {})).toThrow(/front view/);
    expect(() => checkRequest({ top: png, front: png }, {})).toThrow(/unknown view/);
    expect(() => checkRequest({ front: { buffer: Buffer.from('x'), mimetype: 'image/gif' } }, {})).toThrow(/PNG, JPEG or WebP/);
    expect(() => checkRequest({ front: { buffer: Buffer.alloc(21 * 1024 * 1024), mimetype: 'image/png' } }, {})).toThrow(/20 MB/);
  });
});
