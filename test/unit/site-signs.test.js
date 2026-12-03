// What a company's home page says about the reading itself (backend/services/sales/site-signs.js), judged on the very
// pages the live run of 2026-11-25 could not read. RULE 0: the real module, real page bodies; nothing mocked.
import { describe, expect, it } from 'vitest';
import { sameCompany, parkedSign, pageRedirect, needsDrawing, showsLittle, readCause, passes } from '../../backend/services/sales/site-signs.js';

// defiance.vc's whole home page, as it answered on 2026-11-25.
const LANDER = '<!DOCTYPE html><html><head><script>window.onload=function(){window.location.href="/lander"}</script></head></html>';
// dubaiblockchainlab.com's home page: a shell its script draws.
const SHELL = '<!DOCTYPE html>\n<html lang="en">\n  <head>\n    <meta charset="UTF-8" />\n    <title>Dubai Blockchain Lab</title>\n    <script type="module" crossorigin src="/assets/index-B_1yLfYU.js"></script>\n  </head>\n  <body>\n    <div id="root"></div>\n  </body>\n</html>\n';

describe('the same company under a new address', () => {
  it('is the same registered name under a new ending', () => {
    expect(sameCompany('eclipse.vc', 'eclipse.capital')).toBe(true);
    expect(sameCompany('acme.co.uk', 'acme.com')).toBe(true);
  });
  it('is the new name standing in the company\'s own name on record', () => {
    expect(sameCompany('xsy.fi', 'yieldpoint.io', 'XSY / YieldPoint (UTY)')).toBe(true);
    expect(sameCompany('xsy.fi', 'yieldpoint.io')).toBe(false);
  });
  it('is one name holding the other, never a short one inside a long one', () => {
    expect(sameCompany('defiance.vc', 'defiancecapital.com')).toBe(true);
    expect(sameCompany('base.org', 'coinbase.com')).toBe(false);
  });
  it('is another company when nothing ties the two names', () => {
    expect(sameCompany('ocular.vc', 'openspacecapital.com', 'Ocular')).toBe(false);
  });
});

describe('a domain parked or for sale', () => {
  it('is seen at a registrar\'s parking page and its for-sale host', () => {
    expect(parkedSign('<html></html>', 'https://defiance.vc/lander')).toMatch(/parking page/);
    expect(parkedSign('<html></html>', 'https://forsale.godaddy.com/forsale/defiance.vc')).toMatch(/forsale\.godaddy\.com/);
    expect(parkedSign('<html></html>', 'https://www.sedo.com/search/details/?domain=x.io')).toMatch(/sedo\.com/);
  });
  it('is seen in its own words offering the domain', () => {
    expect(parkedSign('<h1>defiance.vc is for sale</h1>', 'https://defiance.vc/')).toBe('it says "defiance.vc is for sale"');
    expect(parkedSign('<p>Buy this domain today</p>', 'https://x.io/')).toMatch(/Buy this domain/);
  });
  it('is not a company that merely mentions sales', () => {
    expect(parkedSign('<p>Our tokens are for sale on every exchange.</p>', 'https://token.xyz/')).toBeNull();
  });
});

describe('a page that only sends its reader on', () => {
  it('is followed to where its script sends it', () => {
    expect(pageRedirect(LANDER, 'https://defiance.vc/')).toBe('https://defiance.vc/lander');
  });
  it('is followed to where its meta refresh sends it', () => {
    expect(pageRedirect('<meta http-equiv="refresh" content="0; url=https://new.example.com/home">', 'https://old.example.com/')).toBe('https://new.example.com/home');
  });
  it('is not a page that sends nowhere new', () => {
    expect(pageRedirect('<script>location.href="/"</script>', 'https://x.io/')).toBeNull();
    expect(pageRedirect('<script>location.href="javascript:void(0)"</script>', 'https://x.io/')).toBeNull();
  });
});

describe('a page a browser must draw', () => {
  it('is a shell with a script and nothing shown', () => {
    expect(needsDrawing(SHELL)).toBe(true);
    expect(needsDrawing(LANDER)).toBe(true);
  });
  it('is not a page that shows its words, nor an empty page with no script', () => {
    expect(needsDrawing(`<p>${'Paradigm is a research-driven technology investment firm. '.repeat(5)}</p><script src="/a.js"></script>`)).toBe(false);
    expect(needsDrawing('<html><body></body></html>')).toBe(false);
  });
});

describe('what one reading comes to', () => {
  it('names the one cause a site was not read', () => {
    expect(readCause({ alive: false, why: 'the address does not exist' }, 0, 40)).toMatchObject({ read: false, cause: 'dead' });
    expect(readCause({ alive: true, parked: 'it answers with a registrar\'s parking page (/lander)' }, 0, 40)).toMatchObject({ cause: 'parked' });
    expect(readCause({ alive: true, movedTo: 'openspacecapital.com' }, 900, 40)).toMatchObject({ cause: 'moved', words: 'its address now answers as openspacecapital.com, another company' });
    expect(readCause({ alive: true, blocked: true, why: 'it turns automated readers away (answered 429)' }, 0, 40)).toMatchObject({ cause: 'walled' });
    expect(readCause({ alive: true, rendered: true }, 12, 40)).toEqual({ read: false, cause: 'empty', words: 'it shows nothing to read, even drawn in a browser' });
  });
  it('is read when the page gave enough of its own words', () => {
    expect(readCause({ alive: true }, 382, 40)).toEqual({ read: true });
  });
});

describe('a page that shows almost nothing', () => {
  it('is one that only refreshes to another address, with no script at all (sequoia.it, 2026-11-25)', () => {
    const refresh = '<html>\n    <header>\n        <meta http-equiv="refresh" content="0; url=https://www.intelligentia.eu/sectors/smart-sensors/">\n    </header>\n    <body></body>\n</html>';
    expect(showsLittle(refresh)).toBe(true);
    expect(needsDrawing(refresh)).toBe(false);
    expect(pageRedirect(refresh, 'https://sequoia.it/')).toBe('https://www.intelligentia.eu/sectors/smart-sensors/');
  });
});

describe('a reading that may pass by itself', () => {
  it('is one where nothing answered: it settles nothing, and the company waits for the next run', () => {
    for (const why of ['it did not answer in time', 'it could not be reached', 'the address does not exist', 'it answered 503', 'its secure connection could not be checked']) expect(passes({ alive: false, why })).toBe(true);
  });
  it('is never one where the site answered, nor a site that is alive', () => {
    for (const why of ['it answered 404', 'it answered 410', 'it redirects without end', 'it serves no page']) expect(passes({ alive: false, why })).toBe(false);
    expect(passes({ alive: true, parked: 'x' })).toBe(false);
  });
});
