/**
 * A RUN ASKS ONLY THE PROVIDERS THAT CAN ANSWER (backend/services/sales/provider-credits.js) — Design note, 2026-11-27: […]
 * Pure: the standing is worked out from each provider's own account.
 */
import { describe, expect, test } from 'vitest';
import { creditStanding, providersWords } from '../../backend/services/sales/provider-credits.js';

describe('which providers a run asks', () => {
  const accounts = { apollo: { used: 2400, available: 2500 }, tomba: { used: 50, available: 50, resetsOn: '2026-12-01T00:00:00Z' }, hunter: { used: 75, available: 50 } };
  test('one with no credits left is not asked; the order of the rest stands', () => {
    const s = creditStanding(['apollo', 'tomba', 'hunter'], accounts);
    expect(s.use).toEqual(['apollo']);
    expect(s.out).toEqual([{ id: 'tomba', words: 'tomba has no credits left (50 of 50 used, back on 2026-12-01)' }, { id: 'hunter', words: 'hunter has no credits left (75 of 50 used)' }]);
    expect(providersWords(s)).toBe('people are looked for at: apollo · not asked in this run: tomba has no credits left (50 of 50 used, back on 2026-12-01); hunter has no credits left (75 of 50 used)');
  });
  test('an account that cannot be read leaves its provider in: not knowing is not a no', () => {
    expect(creditStanding(['apollo', 'tomba'], { apollo: null }).use).toEqual(['apollo', 'tomba']);
    expect(creditStanding(['hunter'], { hunter: { used: 0, available: 0 } }).use).toEqual(['hunter']); // a plan that states no allowance says nothing
  });
  test('what the run says when nothing is left, and when nothing is attached', () => {
    expect(providersWords(creditStanding(['tomba'], accounts))).toMatch(/^people are looked for at: NO PROVIDER WITH CREDITS — the company's own pages only · not asked in this run: tomba has no credits left/);
    expect(providersWords(creditStanding([], {}))).toBe('people are looked for at: no provider attached — the company\'s own pages only');
  });
});

// Found in the live runs, 2026-11-27: 96 companies dropped as "now another company", many of them plain renames.
describe('a company that moved is followed to where it answers now', () => {
  test('a rename is worth gathering; a marketplace, a host of others\' pages or a giant that bought it is not', async () => {
    const { followsMove } = await import('../../backend/services/sales/site-signs.js');
    for (const host of ['quso.ai', 'commandcode.ai', 'redo.com', 'summ.ai', 'pluno.ai', 'wsk.gmbh']) expect(followsMove(host), host).toBe(true);
    for (const host of ['forsale.godaddy.com', 'youtube.com', 'ibm.com', 'microsoft.com', 'atlassian.com', 'www.linkedin.com', '', null]) expect(followsMove(host), String(host)).toBe(false);
  });
});
