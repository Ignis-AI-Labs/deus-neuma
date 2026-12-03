// substrate-line-width — the line in front of the house's model server is as wide as the capacity benchmark measured
// for the model served, never wider than its slots; only an unmeasured model runs on its slot count. Inside that
// width the house's own work leaves the operator one place (substrate-line.js nextAdmission).
import { describe, expect, test } from 'vitest';
import { lineWidthFrom } from '../../backend/services/substrate-lease.js';
import { nextAdmission } from '../../backend/services/substrate-line.js';

describe('the line\'s width', () => {
  test('is the measured ceiling for the model served (already capped at its slots), not the slot count', () => {
    expect(lineWidthFrom({ measured: true, maxParallel: 3, servedSlots: 6 })).toBe(3);
    expect(lineWidthFrom({ measured: true, maxParallel: 4, servedSlots: 4 })).toBe(4);
  });

  test('runs on the slots only while no current measurement stands, and never reads a broken reading', () => {
    expect(lineWidthFrom({ measured: false, maxParallel: 1, servedSlots: 3 })).toBe(3);
    expect(lineWidthFrom({ measured: false, servedSlots: 0 })).toBeNull();
    expect(lineWidthFrom(null)).toBeNull();
  });

  test('is never wider than the house\'s maximum of 4 (Design note, 2026-11-28, whatever an older scan or the slot count says', () => {
    expect(lineWidthFrom({ measured: true, maxParallel: 8, servedSlots: 8 })).toBe(4);
    expect(lineWidthFrom({ measured: false, maxParallel: 1, servedSlots: 6 })).toBe(4);
  });
});

describe('at the measured width of 3', () => {
  const member = { kind: 'member' };
  const turn = { kind: 'turn' };

  test('the house\'s own work takes two places at most, and the operator\'s chat still goes in', () => {
    expect(nextAdmission({ capacity: 3, running: [member, member], waiting: [member, turn] })).toBe(1);
    expect(nextAdmission({ capacity: 3, running: [member, member], waiting: [member] })).toBe(-1);
  });

  test('three running is the ceiling: nothing more goes in, whoever asks', () => {
    expect(nextAdmission({ capacity: 3, running: [member, member, turn], waiting: [turn, member] })).toBe(-1);
  });
});
