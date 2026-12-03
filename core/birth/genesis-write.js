// genesis-write.js — pure: THE one selector for a crystallization stage's
// genesis write. Shared by capture (staged-birth-handler) and path rebase
// (ceremony-write.canonicalizeBirthCalls) so landed path and sealed content
// always refer to the same call.

const CONTENT_KEYS = Object.freeze(['content', 'text', 'body', 'contents', 'data']);

/** Extract non-whitespace string write content across fs/write aliases. Pure. */
export const writeContentOf = (args) => {
  if (!args || typeof args !== 'object') return '';
  for (const key of CONTENT_KEYS) {
    if (typeof args[key] === 'string' && args[key].trim().length > 0) return args[key];
  }
  return '';
};

/**
 * Pick the genesis write from a stage-5 call list.
 * Contentful fs/write only (`write` — the retired `write_file` spelling is
 * still recognized for in-flight ceremonies and dialect drift). Prefer
 * `*genesis.md`, else a .md or /dna/ path, else a pathless contentful write
 * (parse recovered content but lost path — ceremony-write rebases it onto
 * genesis.md). When `results` are provided, prefer calls whose execution
 * succeeded (`status === 'ok'`).
 * @param {Array<{toolName?: string, args?: {path?: string, content?: string}}>} calls
 * @param {Array<{status?: string}>} [results]
 * @returns {object|null}
 */
export const pickGenesisWrite = (calls, results = null) => {
  const list = Array.isArray(calls) ? calls : [];
  const hasResults = Array.isArray(results) && results.length > 0;
  const pickFrom = (pool) => {
    const withPath = pool.filter((tc) => typeof tc.args?.path === 'string' && tc.args.path.length > 0);
    return (
      withPath.find((tc) => /genesis\.md$/i.test(String(tc.args.path || ''))) ||
      withPath.find((tc) => {
        const p = String(tc.args.path || '').toLowerCase();
        return p.endsWith('.md') || p.includes('/dna/');
      }) ||
      pool.find((tc) => !tc.args?.path || String(tc.args.path).length === 0) ||
      null
    );
  };
  const writes = list.filter(
    (tc) => (tc?.toolName === 'write' || tc?.toolName === 'write_file') && writeContentOf(tc.args).length > 0,
  );
  if (hasResults) {
    const succeeded = writes.filter((tc) => results[list.indexOf(tc)]?.status === 'ok');
    const okPick = pickFrom(succeeded);
    if (okPick) return okPick;
  }
  return pickFrom(writes);
};
