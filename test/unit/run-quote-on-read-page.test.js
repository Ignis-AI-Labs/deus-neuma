/**
 * A LEAD RUN'S QUOTE IS CHECKED ON THE PAGE THE RUN READ (backend/services/sales/company-entity.js verifyQuote,
 * required-signs.js, lead-run.js) — found in the live runs' own lines, 2026-11-27: three runs in a row on one audience
 * each ended […] for the same 31 to 35 companies and […] for the same 12, so half of what a run could read never became anything, and every run read them
 * again. The run takes its quote from the page it read (often one a browser drew); the check read the address a
 * second time, undrawn, and found other words. And a company that answers from its new address (galaxydigital.io
 * from galaxy.com) was told that address is not its own.
 * Pure functions and one function with its page handed in: nothing is mocked, and the network is never asked.
 */
import { describe, expect, test } from 'vitest';
import { makeEntity, verifyQuote } from '../../backend/services/sales/company-entity.js';
import { proofsFor } from '../../backend/services/sales/required-signs.js';

const never = async () => { throw new Error('the network must not be asked: the run already holds the page'); };
const DRAWN = '<html><body><div id="app"><h1>Northwind Capital</h1><p>We invest in early-stage infrastructure teams across Asia.</p></div></body></html>';

describe('the quote is looked for on the page as it was read', () => {
  test('a page the run holds is the page checked, however its address is written; the network is not asked', async () => {
    const pagesRead = [{ url: 'https://www.northwind.example/', html: DRAWN }];
    for (const source of ['https://www.northwind.example/', 'https://northwind.example', 'https://northwind.example/#team']) {
      expect(await verifyQuote({ source, quote: 'We invest in early-stage infrastructure teams across Asia.' }, { fetchPage: never, pagesRead })).toEqual({ ok: true, verified: true, why: null });
    }
    // Words that are not on that page are still refused.
    expect(await verifyQuote({ source: 'https://northwind.example/', quote: 'We manage two billion dollars for our LPs.' }, { fetchPage: never, pagesRead })).toMatchObject({ ok: false, why: expect.stringMatching(/^the quote is not on /) });
  });
  test('a page the run does not hold is read from its address, as before', async () => {
    const asked = [];
    const fetchPage = async (url) => { asked.push(url); return { ok: true, html: DRAWN }; };
    expect((await verifyQuote({ source: 'https://northwind.example/about', quote: 'We invest in early-stage infrastructure teams' }, { fetchPage, pagesRead: [{ url: 'https://northwind.example/', html: '<p>x</p>' }] })).verified).toBe(true);
    expect(asked).toEqual(['https://northwind.example/about']);
    expect((await verifyQuote({ source: 'https://northwind.example/', quote: 'We invest in early-stage infrastructure teams' }, { fetchPage })).verified).toBe(true); // a seat's own filing: no page held
  });
});

describe('the same company under another address is its own site', () => {
  const entity = (domain, name, source) => makeEntity({ domain, name, entityType: 'vc-fund', quote: 'We invest in digital assets and back founders early.', source });
  test('one name holding the other, or the new address standing in its name on record', () => {
    expect(entity('galaxydigital.io', 'Galaxy', 'https://www.galaxy.com/').source).toBe('https://www.galaxy.com/');
    expect(entity('gryphongroup.us', 'Gryphon Fund Group, Part of ZEDRA', 'https://www.zedra.com/funds').domain).toBe('gryphongroup.us');
    expect(entity('northwind.example', 'Northwind', 'https://blog.northwind.example/post').domain).toBe('northwind.example');
  });
  test('another company\'s page is still refused', () => {
    expect(() => entity('northwind.example', 'Northwind Capital', 'https://www.crunchbase.example/organization/northwind')).toThrow(/source: the https page on its OWN site \(northwind\.example\)/);
  });
  test('a required sign\'s proof follows the same rule', () => {
    const segment = { required: [{ sign: 'It is on Base', evidence: ['base'] }] };
    const proof = (source) => proofsFor(segment, { domain: 'galaxydigital.io', name: 'Galaxy' }, [{ sign: 'It is on Base', met: true, quote: 'Our fund is live on Base since March.', source }]);
    expect(proof('https://www.galaxy.com/').problems).toEqual([]);
    expect(proof('https://news.example/galaxy').problems[0]).toMatch(/source — the https page on its OWN site \(galaxydigital\.io\)/);
  });
});
