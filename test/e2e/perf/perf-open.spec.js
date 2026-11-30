// @ts-check
// THE DESK-OPEN RULER — the desk opened cold, as an operator's first launch gets it:
// a production build, a fresh browser context (empty cache), the session already signed in. Each open is measured
// from navigation to the dock usable (the desk's gates passed), with what the page fetched to get there and how
// much of the script it fetched actually ran.
//
// Per open it records, from the browser's own counters:
//   readyMs        navigation start → the taskbar is on screen (the lane's own gates — an unsealed test lane raises the
//                  birth setup gate — are the operator's acts, not load, and are not waited on)
//   domMs / loadMs the navigation's DOMContentLoaded and load events
//   bytes          every resource fetched before the desk was ready, by kind (script, style, font, image, other)
//   coverage       script bytes fetched vs script bytes run by the time the desk was ready (V8 block coverage)
//   parts          where readyMs went: the entry script's fetch (start → last byte), the main thread's script,
//                  layout and style time (CDP Performance), and the backend's calls before the taskbar (count, the
//                  last one's end)
//
// It writes test-results/perf/open-<stamp>.json and prints one PERF-OPEN line per open. It ASSERTS nothing: it is
// the ruler, not the judge. The stack is isolated (perf-harness.js).
//
// PERF_PROFILE=1 (with PERF_SOURCEMAP=1): the first open is also recorded by V8's sampling profiler, written beside
// the result as open-<stamp>.cpuprofile with the build's source maps (open-<stamp>-maps/), so where the open's
// script time goes can be read back to the source — the ruler's own experiment door, never a fix.
import { test } from '@playwright/test';
import fs from 'fs';
import path from 'path';
import { setupPerfStack, initPerfSession, perf, REPO, PERF_LAUNCH } from '../helpers/perf-harness.js';

setupPerfStack();
test.use({ viewport: { width: 1600, height: 900 }, launchOptions: PERF_LAUNCH });

const OPENS = Number(process.env.PERF_OPENS || 5);

const kindOf = (entry) => {
  if (entry.initiatorType === 'script' || /\.m?js(\?|$)/.test(entry.name)) return 'script';
  if (entry.initiatorType === 'css' && /\.(woff2?|ttf|otf)(\?|$)/.test(entry.name)) return 'font';
  if (entry.initiatorType === 'link' || /\.css(\?|$)/.test(entry.name)) return 'style';
  if (/\.(woff2?|ttf|otf)(\?|$)/.test(entry.name)) return 'font';
  if (entry.initiatorType === 'img' || /\.(png|jpe?g|svg|webp|gif|avif)(\?|$)/.test(entry.name)) return 'image';
  return 'other';
};

// Bytes a V8 block-coverage entry ran: the function ranges with a count, minus their nested uncounted ranges.
const usedBytes = (entry) => {
  const ranges = entry.functions.flatMap((fn) => fn.ranges);
  const marks = new Uint8Array(entry.source?.length ?? 0);
  for (const range of [...ranges].sort((a, b) => (b.endOffset - b.startOffset) - (a.endOffset - a.startOffset))) {
    marks.fill(range.count > 0 ? 1 : 0, range.startOffset, range.endOffset);
  }
  return marks.reduce((sum, mark) => sum + mark, 0);
};

test('desk open: cold, signed in, to the dock on screen', async ({ browser }) => {
  test.setTimeout(10 * 60 * 1000);
  const opens = [];
  let profile = null;
  for (let i = 0; i < OPENS; i++) {
    /* eslint-disable no-await-in-loop -- one cold open at a time, by design */
    const context = await browser.newContext({ viewport: { width: 1600, height: 900 } });
    const page = await context.newPage();
    await initPerfSession(page);
    const cdp = await context.newCDPSession(page);
    await cdp.send('Performance.enable');
    const profiling = Boolean(process.env.PERF_PROFILE) && i === 0;
    if (profiling) {
      await cdp.send('Profiler.enable');
      await cdp.send('Profiler.setSamplingInterval', { interval: 100 });
      await cdp.send('Profiler.start');
    }
    await page.coverage.startJSCoverage({ resetOnNavigation: false });
    await page.goto(`http://localhost:${perf.FPORT}/`, { waitUntil: 'commit' });
    await page.locator('.taskbar').waitFor({ timeout: 60000 });
    const ready = await page.evaluate(() => {
      const nav = /** @type {PerformanceNavigationTiming} */ (performance.getEntriesByType('navigation')[0]);
      return {
        readyMs: Math.round(performance.now()),
        domMs: Math.round(nav?.domContentLoadedEventEnd ?? 0),
        loadMs: Math.round(nav?.loadEventEnd ?? 0),
        resources: performance.getEntriesByType('resource').map((r) => ({
          name: r.name, initiatorType: /** @type {PerformanceResourceTiming} */ (r).initiatorType,
          bytes: /** @type {PerformanceResourceTiming} */ (r).encodedBodySize || /** @type {PerformanceResourceTiming} */ (r).transferSize || 0,
          startMs: Math.round(r.startTime),
          endMs: Math.round(/** @type {PerformanceResourceTiming} */ (r).responseEnd),
        })),
      };
    });
    if (profiling) profile = (await cdp.send('Profiler.stop')).profile;
    const { metrics } = await cdp.send('Performance.getMetrics');
    const metric = (name) => Math.round((metrics.find((m) => m.name === name)?.value ?? 0) * 1000);
    const coverage = await page.coverage.stopJSCoverage();
    const fetched = ready.resources.filter((r) => r.startMs <= ready.readyMs);
    const bytes = {};
    for (const r of fetched) bytes[kindOf(r)] = (bytes[kindOf(r)] ?? 0) + r.bytes;
    const scripts = coverage.filter((c) => c.url.startsWith(`http://localhost:${perf.FPORT}/`));
    const scriptTotal = scripts.reduce((sum, c) => sum + (c.source?.length ?? 0), 0);
    const scriptUsed = scripts.reduce((sum, c) => sum + usedBytes(c), 0);
    const biggest = [...fetched].sort((a, b) => b.bytes - a.bytes).slice(0, 5)
      .map((r) => ({ path: new URL(r.name).pathname, bytes: r.bytes }));
    const entry = fetched.find((r) => /\/assets\/main-[^/]*\.js$/.test(new URL(r.name).pathname));
    const calls = fetched.filter((r) => new URL(r.name).pathname.startsWith('/api/'));
    const parts = {
      entryFetchMs: entry ? entry.endMs - entry.startMs : null,
      entryLoadedMs: entry ? entry.endMs : null,
      scriptMs: metric('ScriptDuration'),
      layoutMs: metric('LayoutDuration'),
      styleMs: metric('RecalcStyleDuration'),
      taskMs: metric('TaskDuration'),
      apiCalls: calls.length,
      lastApiEndMs: calls.length ? Math.max(...calls.map((r) => r.endMs)) : null,
    };
    opens.push({
      readyMs: ready.readyMs, domMs: ready.domMs, loadMs: ready.loadMs, parts,
      requests: fetched.length, bytes, biggest,
      coverage: { scriptBytes: scriptTotal, usedBytes: scriptUsed, files: scripts.length },
    });
    await context.close();
    /* eslint-enable no-await-in-loop */
  }
  const out = path.join(REPO, 'test-results', 'perf');
  fs.mkdirSync(out, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const file = path.join(out, `open-${stamp}.json`);
  fs.writeFileSync(file, JSON.stringify({ opens }, null, 2));
  if (profile) {
    fs.writeFileSync(path.join(out, `open-${stamp}.cpuprofile`), JSON.stringify(profile));
    const assets = path.join(perf.root, 'dist', 'assets');
    const maps = path.join(out, `open-${stamp}-maps`);
    fs.mkdirSync(maps, { recursive: true });
    for (const name of fs.readdirSync(assets).filter((n) => n.endsWith('.js.map'))) fs.copyFileSync(path.join(assets, name), path.join(maps, name));
  }
  console.log('PERF-FILE', file); // eslint-disable-line no-console -- the ruler's own readout
  for (const o of opens) console.log('PERF-OPEN', JSON.stringify(o)); // eslint-disable-line no-console
});
