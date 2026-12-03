// WHERE THE SHORTLIST COMES FROM — the FILTER step told the truth about its sources (lead-pipeline.js step 2).
// Found in the live records, 2026-11-26: a seat measured one wide-net source at 2 fits in 100, passed over 450 of its
// companies, then kept about 2,800 more of the SAME source in fifteen calls, each saying they were […]. They were not: the act took the next 200 by address count and never said where they came from, and the
// pool's lines never showed a company's source. 2,943 companies then stood […], and the
// first 60 read gave one weak fit. So: every company's source is shown, a bulk keep across several sources is refused
// until the source is named, what was just sorted is counted by source beside each source's record, and the sites of
// the best source are read first. PURE.

const n = (v) => Number(v).toLocaleString('en-US');
const POOR = 0.05;        // a source is measured poor under 5 fits in 100…
const MEASURED = 20;      // …once this many of its companies were scored

/** pure — how many of these companies each source brought, most first. */
export const sourceMix = (companies) => {
  const by = new Map();
  for (const c of companies ?? []) by.set(c.source ?? 'unknown', (by.get(c.source ?? 'unknown') ?? 0) + 1);
  return [...by].sort((a, b) => b[1] - a[1]);
};

const measured = (row) => (row?.scored ?? 0) >= MEASURED;
/** pure — a source the record shows to be poor for this audience. */
export const isPoor = (row) => measured(row) && row.fit / row.scored < POOR;

/** pure — one source's record in words. */
export const recordWords = (source, row) => (!row?.scored ? `${source}: nothing scored yet`
  : `${source}: ${row.fit} of ${n(row.scored)} scored were a fit (${Math.round((row.fit / row.scored) * 100)} in 100)${isPoor(row) ? ' — POOR' : ''}`);

/** pure — the mix of a set of companies with each source's record beside it. */
export const mixWords = (companies, yields) => sourceMix(companies).map(([source, count]) => `${n(count)} from ${recordWords(source, yields.get(source))}`).join(' · ');

/**
 * pure — why a bulk keep cannot stand as asked, or null. A keep that names its companies always stands; one source
 * stands unless the record shows it to be poor.
 * @param {object[]} chosen - the companies the filter matched @param {{named: boolean, source: ?string}} ask
 * @param {Map} yields - lead-run-shape.js sourceYield
 */
export const keepRefusal = (chosen, { named, source }, yields) => {
  if (named) return null;
  const mix = sourceMix(chosen);
  // A source the record shows to be POOR is never kept wholesale, named or not: on 2026-11-25 the 2,883 kept were ALL
  // of one source the seat had itself measured at 2 in 100.
  const poor = mix.filter(([name]) => isPoor(yields.get(name)));
  if (poor.length) return `${poor.map(([name, count]) => `${n(count)} of those come from ${recordWords(name, yields.get(name))}`).join('; ')}. A poor source is not kept wholesale: reading its sites one by one costs hours for almost nothing. Pass it over (pass: true, source: "${poor[0][0]}", all: true), or keep only the ones whose name and words plainly are this audience, by domains. Then GATHER more from the sources that have given fits.`;
  if (source || mix.length < 2) return null;
  return `those ${n(chosen.length)} companies come from ${mix.length} sources, and a source is the strongest thing known about a company before its site is read — ${mixWords(chosen, yields)}. Keep one source at a time: add source: "<name>" (and all: true for every company of it), or name the domains. Pass over a POOR source the same way, with pass: true.`;
};

/** pure — the shortlist in the order its sites are read: the source with the best record first, then the most addresses. */
export const bestSourceFirst = (kept, yields) => {
  const rate = (c) => yields.get(c.source)?.rate ?? 0.25;
  const addresses = (c) => Number(c.hunterEmails?.total) || 0;
  return [...kept].sort((a, b) => rate(b) - rate(a) || addresses(b) - addresses(a) || String(a.domain).localeCompare(String(b.domain)));
};
