// changelog-rules — THE CHANGELOG TRAVELS WITH THE CHANGE (ruling, 2026-10-23): a commit that
// changes what a person sees or does says so in plain words in the same commit, so every release
// can say what changed. Pure; the commit-msg hook (changelog-gate.mjs) and the release flow's
// changelog fold are its two callers.
//
// A line is written as a FRAGMENT, one file per change, so parallel work never edits one shared
// file (a pathspec commit of CHANGELOG.md would sweep another session's half-written line):
//
//   changelog.d/<slug>.md      first line: Added | Changed | Fixed | Removed | Security
//                              then the bullet lines, plain words, no internal names
//
// Editing CHANGELOG.md's [Unreleased] section directly also counts.

export const SECTIONS = Object.freeze(['Added', 'Changed', 'Fixed', 'Removed', 'Security']);
export const FRAGMENT_DIR = 'changelog.d';

// What a person runs: product code, not its tests.
const PRODUCT = /^(frontend|backend|electron|core|cli|bin)\//;
const NOT_PRODUCT = /(^|\/)test\/|\.test\.[cm]?[jt]sx?$|\.spec\.[cm]?[jt]sx?$/;
const USER_FACING = /^(feat|fix|perf)(\(([^)]*)\))?!?:/;
const INTERNAL_SCOPE = /^(test|tests|work|docs|ci|lint|deps-dev)$/;
const NONE = /^Changelog:\s*none\b/im;

/**
 * Does this commit owe a changelog line, and does it carry one?
 * @param {{message: string, staged: string[]}} commit
 * @returns {{ok: true} | {ok: false, why: string}}
 */
export const changelogVerdict = ({ message, staged }) => {
  const subject = String(message).split('\n')[0];
  const kind = subject.match(USER_FACING);
  if (!kind || INTERNAL_SCOPE.test(kind[3] || '')) return { ok: true };
  if (!staged.some((f) => PRODUCT.test(f) && !NOT_PRODUCT.test(f))) return { ok: true };
  if (staged.some((f) => f === 'CHANGELOG.md' || (f.startsWith(`${FRAGMENT_DIR}/`) && f.endsWith('.md')))) return { ok: true };
  if (NONE.test(message)) return { ok: true };
  return {
    ok: false,
    why: [
      'this commit changes the product but carries no changelog line.',
      `  add ${FRAGMENT_DIR}/<slug>.md to the commit — first line Added, Changed, Fixed, Removed or Security,`,
      '  then "- " lines in plain words saying what changed for the person using it;',
      '  or, when nothing a person sees or does changed, end the message with the line',
      '  "Changelog: none — <why>".',
    ].join('\n'),
  };
};

/**
 * Parse one fragment's text into grouped sections (handles both single-section
 * and multi-section fragments so a secondary "Changed" heading never lands
 * literally inside "### Fixed"). Pure.
 * @returns {{groups: Record<string, string[]>} | {error: string}}
 */
export const parseFragmentGroups = (text) => {
  const rows = String(text).replace(/\r/g, '').split('\n');
  const first = (rows[0] || '').replace(/^#+\s*/, '').trim();
  if (!SECTIONS.includes(first)) return { error: `the first line must be one of ${SECTIONS.join(', ')} (it is "${first}")` };
  const groups = Object.fromEntries(SECTIONS.map((s) => [s, []]));
  let current = first;
  let buf = [];
  const flush = () => {
    const body = buf.join('\n').trim();
    buf = [];
    if (!body) return null;
    if (!body.startsWith('- ')) return 'the lines after the section start with "- "';
    groups[current].push(...body.split(/\n(?=- )/).map((l) => l.trimEnd()));
    return null;
  };
  for (const row of rows.slice(1)) {
    const maybe = row.replace(/^#+\s*/, '').trim();
    if (SECTIONS.includes(maybe) && !row.startsWith('- ') && !row.startsWith('  ')) {
      const err = flush();
      if (err) return { error: err };
      current = maybe;
      continue;
    }
    buf.push(row);
  }
  const err = flush();
  if (err) return { error: err };
  const total = SECTIONS.reduce((n, s) => n + groups[s].length, 0);
  if (!total) return { error: 'the lines after the section start with "- "' };
  return { groups };
};

/**
 * Parse one single-section fragment's text. Pure.
 * @returns {{section: string, lines: string[]} | {error: string}}
 */
export const parseFragment = (text) => {
  const parsed = parseFragmentGroups(text);
  if (parsed.error) return parsed;
  const nonEmpty = SECTIONS.filter((s) => parsed.groups[s].length);
  const first = (String(text).replace(/\r/g, '').split('\n')[0] || '').replace(/^#+\s*/, '').trim();
  const section = nonEmpty.includes(first) ? first : nonEmpty[0];
  return { section, lines: parsed.groups[section] };
};

/**
 * Validate a release section in CHANGELOG.md for structural cleanliness and
 * release-notes alignment. Pure.
 * @param {string} changelog
 * @param {string} version
 * @returns {{ok: true, date: string, counts: Record<string, number>} | {ok: false, problems: string[]}}
 */
export const validateChangelogRelease = (changelog, version) => {
  const problems = [];
  const text = String(changelog).replace(/\r/g, '');
  const headerRe = new RegExp(`^## \\[${version.replace(/\./g, '\\.')}\\] - (\\d{4}-\\d{2}-\\d{2})$`, 'm');
  const match = text.match(headerRe);
  if (!match) return { ok: false, problems: [`missing release heading "## [${version}] - YYYY-MM-DD"`] };
  const start = match.index + match[0].length;
  const next = text.indexOf('\n## [', start);
  const body = text.slice(start, next < 0 ? text.length : next);
  const notesLine = `Notes: \`docs/operations/release-notes-${version}.md\`.`;
  if (!body.includes(notesLine)) problems.push(`missing release notes pointer "${notesLine}"`);
  const strayHeading = body.match(/^\s*(Added|Changed|Fixed|Removed|Security)\s*$/m);
  if (strayHeading) problems.push(`stray bare section heading "${strayHeading[1]}" inside bullet body (must be "### ${strayHeading[1]}")`);
  const { groups } = parseSectionBody(body);
  const counts = Object.fromEntries(SECTIONS.map((s) => [s, groups[s].length]));
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  if (!total) problems.push(`release ${version} contains no changelog bullets`);
  return problems.length ? { ok: false, problems } : { ok: true, date: match[1], counts };
};

/** The bullet groups of a changelog section's body ("### Added" … ), in SECTIONS order. */
export const parseSectionBody = (body) => {
  const groups = Object.fromEntries(SECTIONS.map((s) => [s, []]));
  let current = null;
  const prose = [];
  for (const chunk of String(body).split(/\n(?=### |- )/)) {
    const head = chunk.match(/^### (\w+)/);
    if (head) { current = SECTIONS.includes(head[1]) ? head[1] : null; continue; }
    if (current && chunk.startsWith('- ')) groups[current].push(chunk.trimEnd());
    else if (!current && chunk.trim()) prose.push(chunk.trim());
  }
  return { groups, prose };
};

/** A changelog section body from bullet groups (empty groups left out). */
export const renderGroups = (groups) => SECTIONS
  .filter((s) => groups[s] && groups[s].length)
  .map((s) => `### ${s}\n\n${groups[s].join('\n')}`)
  .join('\n\n');
