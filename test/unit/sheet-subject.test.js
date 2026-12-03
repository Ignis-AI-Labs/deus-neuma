import { describe, it, expect } from 'vitest';
import { sheetShown } from '../../frontend/app/RelinkShell/sheet-subject.js';

// Whose record the RECORD window shows (Design note, 2026-11-23: looking at a member's sheet never switches the stream.
describe('sheet subject', () => {
  const linked = { neumaId: 'lane-a', name: 'Ashwren' };
  it('shows the one in the stream when nobody was named', () => {
    expect(sheetShown(null, linked)).toEqual({ shown: linked, apart: false });
  });
  it('shows the named member, apart from the stream, when they are someone else', () => {
    const named = { neumaId: 'lane-b', name: 'Corvane' };
    expect(sheetShown(named, linked)).toEqual({ shown: named, apart: true });
  });
  it('a named member who IS the one in the stream is not apart', () => {
    expect(sheetShown({ neumaId: 'lane-a', name: 'Ashwren' }, linked)).toEqual({ shown: linked, apart: false });
  });
  it('shows a named member with nobody in the stream at all', () => {
    const named = { neumaId: 'lane-b', name: 'Corvane' };
    expect(sheetShown(named, null)).toEqual({ shown: named, apart: true });
    expect(sheetShown(null, null)).toEqual({ shown: null, apart: false });
  });
});
