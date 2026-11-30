// Does a value sit whole in its field (backend/services/pdf-form/pdf-form-fit.js)? RULE 0: the real measure; no mocks.
import { describe, expect, test } from 'vitest';
import { widthOf, tidy, fitProblem, lookWords, PAD } from '../../backend/services/pdf-form/pdf-form-fit.js';

describe('the measure of a value against its space', () => {
  test('text is measured in the form\'s own size, by Helvetica Bold\'s widths, and a letter outside ASCII counts wide', () => {
    expect(widthOf('', 9)).toBe(0);
    expect(widthOf('1', 10)).toBeCloseTo(5.56);
    expect(widthOf('Ada Reyes', 9)).toBeCloseTo(((722 + 611 + 556 + 278 + 722 + 556 + 556 + 556 + 556) * 9) / 1000);
    expect(widthOf('W', 9)).toBeGreaterThan(widthOf('i', 9));
    expect(widthOf('é', 10)).toBeCloseTo(7.22);
  });

  test('a value is tidied before it is set: no stray or doubled space, and line breaks only where the field takes lines', () => {
    expect(tidy('  Ada   Reyes \n')).toBe('Ada Reyes');
    expect(tidy('  Alder  Works \r\n  12 Birch Lane  ', true)).toBe('Alder Works\n12 Birch Lane');
    expect(tidy(null)).toBe('');
  });

  test('a one-line value that would be cut is refused with how much fits; nothing is shrunk', () => {
    const field = { fontSize: 9, width: 60, height: 14 };
    expect(fitProblem(field, 'WY 82001')).toBeNull();
    const why = fitProblem(field, 'An exempt payee code far too long');
    expect(why).toMatch(/^it is too long for the space at the form's own 9 pt: about \d+ of its 33 characters fit/);
    expect(why).toMatch(/nothing is shrunk or cut to fit$/);
    // Exactly at the edge still fits.
    expect(fitProblem({ fontSize: 10, width: widthOf('12345', 10) + PAD }, '12345')).toBeNull();
    expect(fitProblem({ fontSize: 10, width: widthOf('12345', 10) + PAD - 0.5 }, '12345')).toMatch(/about 4 of its 5 characters fit/);
  });

  test('a field of several lines takes what its height holds; a row of boxes takes one character a box', () => {
    const block = { fontSize: 9, width: 186, height: 38, multiLine: true };
    expect(fitProblem(block, 'Northwind Trading Company\n500 Harbour Road\nSeattle, WA 98101')).toBeNull();
    expect(fitProblem(block, 'One\nTwo\nThree\nFour')).toBe('it takes 4 lines at the form\'s 9 pt and the field holds 3');
    expect(fitProblem({ ...block, width: 40 }, 'Supercalifragilistic')).toMatch(/^a word in it is wider than the field/);
    const comb = { fontSize: 9, width: 43, height: 24, comb: true, maxLength: 3 };
    expect(fitProblem(comb, '123')).toBeNull();
    expect(fitProblem(comb, '1234')).toBe('it is a row of 3 boxes, one character each, and this is 4');
  });

  test('a field the form sizes itself (no set size) is not measured, and the look is said once for what was filled', () => {
    expect(fitProblem({ fontSize: 0, width: 20 }, 'anything at all, however long')).toBeNull();
    expect(lookWords([{ kind: 'text', fontSize: 9, fontName: 'Helv' }, { kind: 'text', fontSize: 9, fontName: 'Helv', comb: true }, { kind: 'tick' }])).toBe('Set as the form sets it: Helv, 9 pt; digit boxes take one character a box.');
    expect(lookWords([{ kind: 'tick' }])).toBe('');
    expect(lookWords([{ kind: 'text', fontSize: 0 }])).toBe('Set as the form sets it: the form\'s own face, sized by the form to its space.');
  });
});
