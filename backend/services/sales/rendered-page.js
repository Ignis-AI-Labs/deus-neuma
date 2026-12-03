// rendered-page — a company's public page drawn in a browser, for the pages that send nothing to read until a browser
// runs their scripts (found 2026-11-25: dubaiblockchainlab.com answers `<div id="root"></div>` and one script, and a
// fit's validation called it unreadable; 180 of the house's 7,060 read sites "said nothing" the same way), and for a
// certificate chain a browser completes and this computer's own connection does not.
//
// It is NOT a way past a site that turns automated readers away: a page that answers 401, 403, 429 or a challenge is
// said to be walled, here as in company-reader.js, and left. The browser says what it is (its own user agent).
//
// One headless Chromium for the house's site reading, apart from every neuma's own browser: a throwaway profile, at
// most RENDER_WIDTH pages at once, closed after IDLE_MS without a page. Every byte it sends leaves through the guarded
// relay (watch-egress.js): outward to the open internet only, never this computer or its network.
// impure (a process, sockets, files)
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { openCdpPipe } from '../browser/cdp-pipe.js';
import { startWatchEgress } from '../watch/watch-egress.js';
import { locateChromium, pressEnvironment } from '../doc-press/chromium-press.js';
import { assessUrlSafety } from '../security/web-ingress-guard.js';
import { createLogger } from '../logger.js';

const BLOCKED_SUBRESOURCE_PATTERNS = Object.freeze([
  '*.exe', '*.msi', '*.dmg', '*.pkg', '*.sh', '*.bat', '*.ps1', '*.apk', '*.iso', '*.jar', '*.zip', '*.rar', '*.7z',
  '*.mp4', '*.webm', '*.avi', '*.mov', '*.mp3', '*.wav',
]);

const log = createLogger('RenderedPage');
export const RENDER_WIDTH = 3;
const IDLE_MS = 90_000;
const LOAD_MS = 15_000;
const SETTLE_MS = 1_200;
const HTML_MAX = 600_000;
const WALLED = new Set([202, 401, 403, 429]);

const flags = (executable, profile, relayUrl) => [
  ...(/headless[_-]shell/.test(executable) ? [] : ['--headless=new']),
  `--user-data-dir=${profile}`,
  `--proxy-server=${relayUrl}`,
  '--proxy-bypass-list=<-loopback>',
  '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
  '--no-first-run', '--no-default-browser-check', '--disable-sync', '--disable-extensions',
  '--disable-background-networking', '--disable-component-update', '--disable-default-apps',
  '--disable-gpu', '--mute-audio', '--window-size=1280,900',
  'about:blank',
];

let browser = null;  // a promise while it starts, then { cdp, relay, profile }
let idle = null;
let open = 0;
const waiting = [];

// impure — end the browser, its relay and its profile
const close = async () => {
  const held = browser;
  browser = null;
  const b = await held?.catch(() => null);
  if (!b) return;
  b.cdp.kill();
  await b.relay.close().catch(() => {});
  await fs.rm(b.profile, { recursive: true, force: true }).catch(() => {});
};

const start = async () => {
  const executable = locateChromium();
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'neuma-site-reader-'));
  const relay = await startWatchEgress();
  const cdp = openCdpPipe(executable, flags(executable, profile, relay.url), pressEnvironment(process.env));
  try {
    await cdp.send('Browser.setDownloadBehavior', { behavior: 'deny' });
  } catch (error) {
    cdp.kill();
    await relay.close().catch(() => {});
    await fs.rm(profile, { recursive: true, force: true }).catch(() => {});
    throw new Error(`the browser would not start: ${error.message}`, { cause: error });
  }
  cdp.events.once('exit', () => { browser = null; });
  log.info('The site reader\'s browser started', { executable });
  return { cdp, relay, profile };
};

const browserNow = () => {
  clearTimeout(idle);
  if (!browser) { browser = start(); browser.catch(() => { browser = null; }); }
  return browser;
};

// One place among RENDER_WIDTH: a page waits here for a free one.
const take = () => (open < RENDER_WIDTH ? Promise.resolve(open += 1) : new Promise((resolve) => waiting.push(resolve)));
const give = () => {
  const next = waiting.shift();
  if (next) { next(); return; }
  open -= 1;
  if (open === 0) { idle = setTimeout(() => { close(); }, IDLE_MS); idle.unref?.(); }
};

// impure — ask the page one question, by value
const ask = async (send, expression) => (await send('Runtime.evaluate', { expression, returnByValue: true })).result?.value;

// impure — draw one page in its own tab, and read it once it stands still
const draw = async ({ cdp }, url, signal) => {
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  try {
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    const send = (method, params) => cdp.send(method, params, sessionId);
    let status = null;
    let frame = null;
    const seen = (m) => { if (m.sessionId === sessionId && m.method === 'Network.responseReceived' && m.params?.type === 'Document' && (!frame || m.params.frameId === frame) && status === null) status = m.params.response?.status ?? null; };
    cdp.events.on('event', seen);
    try {
      await send('Page.enable');
      await send('Network.enable');
      await send('Page.setBypassCSP', { enabled: false }).catch(() => {});
      await send('Network.setBlockedURLs', { urls: [...BLOCKED_SUBRESOURCE_PATTERNS] }).catch(() => {});
      const went = await send('Page.navigate', { url });
      if (went.errorText) return { ok: false, why: `the browser could not open it (${went.errorText})` };
      frame = went.frameId ?? null;
      const until = Date.now() + LOAD_MS;
      while (Date.now() < until && !signal?.aborted) {
        if (await ask(send, 'document.readyState').catch(() => null) === 'complete') break;
        await sleep(250);
      }
      if (signal?.aborted) return { ok: false, why: 'stopped' };
      await sleep(SETTLE_MS);
      if (WALLED.has(status)) return { ok: false, blocked: true, why: `it turns automated readers away (answered ${status})` };
      if (status !== null && status >= 400) return { ok: false, why: `it answered ${status}` };
      const got = await ask(send, '({ href: location.href, html: document.documentElement.outerHTML })');
      if (!got?.html) return { ok: false, why: 'the browser drew nothing' };
      const landed = assessUrlSafety(String(got.href));
      if (!landed.ok) return { ok: false, why: `the page navigated to an unsafe destination (${landed.reason})` };
      return { ok: true, url: String(got.href), html: String(got.html).slice(0, HTML_MAX), rendered: true };
    } finally {
      cdp.events.off('event', seen);
    }
  } finally {
    await cdp.send('Target.closeTarget', { targetId }).catch(() => {});
  }
};

/**
 * impure — one public page as a browser draws it. Never throws.
 * @param {string} url - an https or http address (the relay refuses anything not on the open internet)
 * @param {{signal?: AbortSignal}} [opts]
 * @returns {Promise<{ok: true, url: string, html: string, rendered: true} | {ok: false, why: string, blocked?: true}>}
 */
export const renderedPage = async (url, { signal } = {}) => {
  const safe = assessUrlSafety(url);
  if (!safe.ok) return { ok: false, why: `the address was refused (${safe.reason})` };
  await take();
  try {
    const b = await browserNow();
    return await draw(b, url, signal);
  } catch (error) {
    return { ok: false, why: `it could not be drawn (${String(error.message).slice(0, 120)})` };
  } finally {
    give();
  }
};

/** impure — close the site reader's browser now (a run or a bench that is done with it). */
export const closeRenderer = () => { clearTimeout(idle); return close(); };
