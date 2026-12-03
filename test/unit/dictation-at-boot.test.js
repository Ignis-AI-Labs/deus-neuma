// When a backend loads the checkout's dictation lane at boot (backend/services/voice/dictation-at-boot.js).
import { describe, it, expect } from 'vitest';
import { loadsDictationAtBoot } from '../../backend/services/voice/dictation-at-boot.js';

const desk = { managed: false, desk: true, env: {}, liveFilesPresent: true };

describe('loadsDictationAtBoot', () => {
  it('a checkout desk with the live model on disk loads it', () => {
    expect(loadsDictationAtBoot(desk)).toBe(true);
  });
  it('an installed app leaves dictation to its managed speech server', () => {
    expect(loadsDictationAtBoot({ ...desk, managed: true })).toBe(false);
  });
  it('a checkout that never downloaded the live model starts nothing', () => {
    expect(loadsDictationAtBoot({ ...desk, liveFilesPresent: false })).toBe(false);
  });
  it('a bare backend outside the desk (a probe, a harness) loads nothing', () => {
    expect(loadsDictationAtBoot({ ...desk, desk: false })).toBe(false);
  });
  it('a test run never loads a speech model', () => {
    expect(loadsDictationAtBoot({ ...desk, env: { NODE_ENV: 'test' } })).toBe(false);
    expect(loadsDictationAtBoot({ ...desk, env: { VITEST: 'true' } })).toBe(false);
  });
});
