/**
 * Unified pre-dispatch tool call admission seam shared by the being and witness
 * seats (Track H1 — Decomposition-First).
 *
 * Enforces one deterministic order before any tool executes:
 *   1. Unsmash dialect-joined tool names against BOTH MCP tools and `_turnCatalog`
 *   2. Optional recovery-state tagging (being seat)
 *   3. `admitCall`: door refusal -> off-catalog refusal -> fail-closed `access: 'denied'` -> `fitToolArgs`
 *   4. Record benchmark tool trail (including silent `repairs[]` telemetry)
 *   5. Only when admitted: resolve short relative paths via `settleShortPaths` and bind settled `args`
 *      onto `match` so repeat-guard hashing sees canonical paths (never pre-settled shortcuts).
 */
import { admitCall } from './turn-catalog-gate.js';
import { recordBenchmarkToolCall } from './benchmark-tool-trail.js';

const SMASH_SEPARATORS = Object.freeze([':', '__', '_', '.', '/', '-']);

const bareName = (name) => (name?.includes('/') ? name.split('/').pop() : name);

/**
 * Pure — unsmash `<server><sep><tool>` against both MCP tools and `_turnCatalog`
 * so platform tools (e.g. `web_web_search`, `coding_execute`) repair consistently
 * with MCP tools instead of falling through as `unavailable`.
 */
export const unsmashAgainstCatalog = (match, availableTools = [], turnCatalog = []) => {
  if (!match?.toolName || match.server) return match;
  const combined = [...(availableTools || []), ...(Array.isArray(turnCatalog) ? turnCatalog : [])];
  if (combined.some((t) => t?.name === match.toolName)) return match;
  const hit = combined.find((t) => t?.server && t?.name && (
    SMASH_SEPARATORS.some((sep) => `${t.server}${sep}${t.name}` === match.toolName || `${t.server}${sep}${bareName(t.name)}` === match.toolName)
    || t.name.replace('/', '_') === match.toolName
  ));
  return hit ? { ...match, server: hit.server, toolName: bareName(hit.name) } : match;
};

/**
 * Impure (delegates to optional async `scopeRecoveryCall` and `settleShortPaths`).
 * Prepares one unwrapped tool call for dispatch. Refused calls never pay
 * `settleShortPaths` syscalls and never pollute `working-sets.json`.
 */
export const prepareAdmittedCall = async (connection, rawMatch, {
  availableTools = [],
  roots = [],
  settleShortPaths = null,
  scopeRecoveryCall = null,
} = {}) => {
  const unsmashed = unsmashAgainstCatalog(rawMatch, availableTools, connection?._turnCatalog);
  const scoped = scopeRecoveryCall ? await scopeRecoveryCall(unsmashed, connection) : unsmashed;
  const { match, refused, repairs } = admitCall(connection, scoped);
  recordBenchmarkToolCall(connection, match, repairs);
  if (refused) {
    return { match, args: match?.args || {}, refused, repairs };
  }
  const settledArgs = settleShortPaths ? await settleShortPaths(match, roots) : (match.args || {});
  const settledMatch = settledArgs === match.args ? match : Object.freeze({ ...match, args: settledArgs });
  return { match: settledMatch, args: settledArgs, refused: null, repairs };
};
