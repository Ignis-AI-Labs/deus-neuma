// Where a lead run starts, and so which of its parts it does (backend/services/sales/lead-run-stages.js).
// RULE 0: the real module; nothing mocked.
import { describe, expect, it } from 'vitest';
import { STAGE_STARTS, startOf, stageTakes, stageName } from '../../backend/services/sales/lead-run-stages.js';

describe('the stage a run starts from', () => {
  it('is the one asked for, in the pipeline\'s order', () => {
    expect(STAGE_STARTS.map((s) => s.name)).toEqual(['DISCOVER', 'FILTER', 'VALIDATE', 'EMAILS']);
    expect(startOf('validate')).toBe('validate');
    expect(startOf('WRITE')).toBe('write');
  });
  it('is DISCOVER for a run that refills itself, else FILTER, when none is asked for', () => {
    expect(startOf(null, true)).toBe('discover');
    expect(startOf(undefined)).toBe('filter');
    expect(startOf('somewhere')).toBe('filter');
  });
});

describe('what a run starting there does', () => {
  it('does its stage and every one after it, never one before', () => {
    expect(stageTakes('discover')).toEqual({ refill: true, screen: true, validate: true, people: true, write: true });
    expect(stageTakes('filter')).toEqual({ refill: false, screen: true, validate: true, people: true, write: true });
    expect(stageTakes('validate')).toEqual({ refill: false, screen: false, validate: true, people: true, write: true });
    expect(stageTakes('write')).toEqual({ refill: false, screen: false, validate: false, people: false, write: true });
  });
  it('is named as the desk names it', () => {
    expect(stageName('write')).toBe('EMAILS');
    expect(stageName('nowhere')).toBe('FILTER');
  });
});
