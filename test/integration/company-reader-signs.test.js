/**
 * WHY A SITE WAS NOT READ, SETTLED — Design note, 2026-11-25: […] The shapes the live run of that day could not read, served by a real HTTP server on
 * this machine and read by the real reader: a page whose script sends the reader to a registrar's /lander, a domain
 * that answers from a for-sale host, a company moved to a new ending of its own name, a rebrand its name on record
 * holds, and a page that shows nothing until a browser draws it.
 *
 * Rule 0: the platform's web guard refuses this machine's own address by design (proved in company-reader.test.js), so
 * the pages are handed to the reader by a plain request here, and the "browser" is the same server handing the page
 * as drawn — the reader's own logic runs whole on real HTTP answers. The real headless browser is proved on the live
 * web by the house's site-read benchmark, run on its own companies.
 */
import http from 'node:http';
import { URL } from 'node:url';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { readCompanySite, readSitePages } from '../../backend/services/sales/company-reader.js';
import { readCause } from '../../backend/services/sales/site-signs.js';

const PAGES = Object.freeze({
  '/defiance.vc/': '<!DOCTYPE html><html><head><script>window.onload=function(){window.location.href="/lander"}</script></head></html>',
  '/defiance.vc/lander': '<html><head><title>defiance.vc</title><script src="/px.js"></script></head><body><div id="app"></div></body></html>',
  '/forsale.godaddy.com/forsale/bluedp.com': '<html><head><title>bluedp.com is for sale</title></head><body><h1>Get a price in less than 24 hours</h1></body></html>',
  '/eclipse.capital/': '<html><head><title>Eclipse</title><meta name="description" content="Eclipse backs founders building the physical economy."></head><body><p>Write to admin@eclipse.capital or hello@eclipse.vc.</p></body></html>',
  '/yieldpoint.io/': '<html><head><title>YieldPoint</title></head><body><p>YieldPoint is the yield layer for stable assets, formerly XSY.</p></body></html>',
  '/openspacecapital.com/': '<html><head><title>Openspace</title></head><body><p>A multi-strategy asset manager focused on Southeast Asia.</p></body></html>',
  '/dubaiblockchainlab.com/': '<!DOCTYPE html><html><head><title>Dubai Blockchain Lab</title><script type="module" src="/assets/index.js"></script></head><body><div id="root"></div></body></html>',
  '/drawn/dubaiblockchainlab.com/': '<html><head><title>Dubai Blockchain Lab</title></head><body><h1>Dubai Blockchain Lab</h1><p>A venture studio building blockchain companies from Dubai, with a fund for the founders it backs.</p></body></html>',
});
const MOVES = Object.freeze({
  '/bluedp.com/': 'https://forsale.godaddy.com/forsale/bluedp.com',
  '/eclipse.vc/': 'https://eclipse.capital/',
  '/xsy.fi/': 'https://yieldpoint.io/',
  '/ocular.vc/': 'https://openspacecapital.com/',
});

let server; let base;
const fetchPage = async (url) => {
  const u = new URL(url);
  const res = await globalThis.fetch(`${base}/${u.hostname}${u.pathname}`, { redirect: 'manual' });
  if (res.status >= 300 && res.status < 400) return fetchPage(res.headers.get('location'));
  return res.status === 200 ? { ok: true, url, html: await res.text() } : { ok: false, why: `it answered ${res.status}` };
};
// The browser's drawing of a page, as the same server hands it; a page with no drawing of its own is a wall the browser met.
const drawn = [];
const render = async (url) => {
  drawn.push(url);
  const u = new URL(url);
  const res = await globalThis.fetch(`${base}/drawn/${u.hostname}${u.pathname}`);
  return res.status === 200 ? { ok: true, url, html: await res.text(), rendered: true } : { ok: false, blocked: true, why: 'it turns automated readers away (answered 403)' };
};
const words = (pages) => (pages[0]?.html ?? '').replace(/<script[\s\S]*?<\/script>|<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().length;

beforeAll(async () => {
  server = http.createServer((req, res) => {
    if (MOVES[req.url]) { res.writeHead(301, { location: MOVES[req.url] }); return res.end(); }
    if (!PAGES[req.url]) { res.writeHead(404); return res.end('gone'); }
    res.writeHead(200, { 'content-type': 'text/html' });
    return res.end(PAGES[req.url]);
  });
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
});
afterAll(() => new Promise((resolve) => { server.close(resolve); }));

describe('a domain that is not the company\'s site', () => {
  test('a page whose script sends the reader to a registrar\'s /lander is parked, and nothing more is read', async () => {
    const { site, pages } = await readSitePages('defiance.vc', { fetchPage, render });
    expect(site).toMatchObject({ alive: true, parked: 'it answers with a registrar\'s parking page (/lander)', emails: [] });
    expect(pages).toEqual([]);
    expect(readCause(site, 0, 40)).toEqual({ read: false, cause: 'parked', words: 'its domain is parked, not its site (it answers with a registrar\'s parking page (/lander))' });
  });
  test('a domain that answers from a for-sale host is parked', async () => {
    expect(await readCompanySite('bluedp.com', { fetchPage })).toMatchObject({ parked: 'it answers from forsale.godaddy.com, a domain marketplace' });
  });
});

describe('a company under a new address', () => {
  test('a new ending of its own name is itself: read, with the addresses it publishes there', async () => {
    const { site, pages } = await readSitePages('eclipse.vc', { fetchPage });
    expect(site).toMatchObject({ alive: true, movedTo: null, answersAs: 'eclipse.capital', description: 'Eclipse backs founders building the physical economy.' });
    expect(site.emails.map((e) => e.email)).toEqual(['admin@eclipse.capital']);
    expect(readCause(site, words(pages), 40)).toEqual({ read: true });
  });
  test('a rebrand is itself when its name on record holds the new name, and another company when nothing ties them', async () => {
    expect(await readCompanySite('xsy.fi', { fetchPage, name: 'XSY / YieldPoint (UTY)' })).toMatchObject({ movedTo: null, answersAs: 'yieldpoint.io' });
    expect(await readCompanySite('xsy.fi', { fetchPage })).toMatchObject({ movedTo: 'yieldpoint.io' });
    const ocular = await readCompanySite('ocular.vc', { fetchPage, name: 'Ocular' });
    expect(readCause(ocular, 200, 40)).toEqual({ read: false, cause: 'moved', words: 'its address now answers as openspacecapital.com, another company' });
  });
});

describe('a page a browser must draw', () => {
  test('is drawn when a browser is handed in, and read from the drawing', async () => {
    drawn.length = 0;
    const { site, pages } = await readSitePages('dubaiblockchainlab.com', { fetchPage, render });
    expect(drawn).toEqual(['https://dubaiblockchainlab.com/']);
    expect(site).toMatchObject({ alive: true, rendered: true, movedTo: null });
    expect(pages[0].html).toMatch(/A venture studio building blockchain companies/);
    expect(readCause(site, words(pages), 40)).toEqual({ read: true });
  });
  test('says nothing without one, and is said to be empty', async () => {
    const { site, pages } = await readSitePages('dubaiblockchainlab.com', { fetchPage });
    expect(site.rendered).toBeUndefined();
    expect(readCause(site, words(pages), 40)).toEqual({ read: false, cause: 'empty', words: 'it shows nothing to read' });
  });
});
