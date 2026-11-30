/**
 * Chief of Staff Live Orchestration & External Agent Bridge.
 *
 * Exclusively for the house's seated Chief of Staff (`requireCosAuthority` — fail-closed):
 *   - `staff/external_roster` (tool): live inventory of sealed AI witnesses, harness external
 *     model lanes, installed CLI agents (`claude`, `codex`, `kimi`, `grok`, `gemini`, `opencode`),
 *     and live operator terminal sessions owned by this wallet.
 *   - `team/steer` (intent): steer a live working team step with course-correcting guidance.
 *   - `team/stop` (intent): stop a live stuck team run or one specific step cleanly.
 *   - `staff/bridge_terminal` (intent, approval-gated): send a coordination prompt or status
 *     handoff into an active operator-owned terminal session (e.g. Claude / Kimi / Codex CLI).
 *
 * Leaf module — imported by staff-tools and intents/registry.
 */
import { availableAgents } from '../agent-launch.js';
import { listHarnessLanes } from '../harness-lane.js';
import { sealedWitnesses } from '../chat-line.js';
import { listOwnedTerminals, sendToOwnedTerminal } from '../terminal-manager.js';
import { liveRunsFor, ownedRun, steerStep, stopRun } from '../team-run-live.js';
import { requireCosAuthority, isSeatedCos } from './cos-authority.js';

export const EXTERNAL_ROSTER_TOOL = Object.freeze({
  name: 'external_roster',
  server: 'staff',
  description: 'Read ALL external agents & models available to bridge in one call — no args. Lists sealed AI witnesses, harness cloud-model workers, installed CLI agents (Claude, Codex, Kimi, Grok, Gemini, OpenCode), and live operator terminal sessions you can coordinate via staff/bridge_terminal. CHIEF OF STAFF ONLY.',
  inputSchema: Object.freeze({ type: 'object', properties: Object.freeze({}) }),
});

/** impure — assemble live external-agent roster for CoS visibility & briefing. */
export const buildExternalRoster = async (wallet) => {
  const [witnesses, harness, cliAgents] = await Promise.all([
    sealedWitnesses().catch(() => []),
    wallet ? listHarnessLanes(wallet).catch(() => []) : Promise.resolve([]),
    Promise.resolve(availableAgents()),
  ]);
  const terminals = wallet ? listOwnedTerminals(wallet) : [];
  return {
    witnesses: witnesses.map((w) => ({ name: w.chosenName, vendor: w.vendor || w.provider || 'external', wallet: w.wallet })),
    harness: harness.map((h) => ({ laneId: h.laneId, providerId: h.providerId, model: h.model })),
    cliAgents: cliAgents.map((a) => ({ id: a.id, label: a.label, available: Boolean(a.available) })),
    terminals,
  };
};

/** pure — format external roster for CoS tool output. */
export const formatExternalRoster = (roster) => {
  const lines = ['## EXTERNAL MODELS, WITNESSES & TERMINALS (CoS Bridge)'];
  lines.push('### Sealed AI Witnesses');
  lines.push(roster.witnesses.length
    ? roster.witnesses.map((w) => `- ${w.name} (${w.vendor})`).join('\n')
    : 'None sealed.');
  lines.push('', '### Harness Cloud Workers');
  lines.push(roster.harness.length
    ? roster.harness.map((h) => `- ${h.laneId}: ${h.providerId}/${h.model}`).join('\n')
    : 'None configured.');
  lines.push('', '### Installed CLI Agents');
  const installed = roster.cliAgents.filter((a) => a.available);
  lines.push(installed.length
    ? installed.map((a) => `- ${a.label} (${a.id}) — ready`).join('\n')
    : 'No CLI agent binaries detected on PATH.');
  lines.push('', '### Live Operator Terminals');
  lines.push(roster.terminals.length
    ? roster.terminals.map((t) => `- [${t.id}] ${t.agent || 'shell'} · cwd: ${t.cwd || '?'} · ${t.attached} viewer(s) · ${t.exited ? 'exited' : 'running'}`).join('\n')
    : 'No live terminals open right now.');
  return lines.join('\n');
};

export const teamSteerIntent = Object.freeze({
  name: 'team/steer',
  policyTool: 'team.steer',
  fieldsForPrompt: '{run, stepId, note}',
  descriptionForPrompt: 'CHIEF OF STAFF ONLY. Steer a working or waiting step of a live team run with clear course-correcting guidance. run is the live run id; stepId is the step id; note is the concrete guidance.',
  availableFor: async ({ laneId, connection }) =>
    (laneId && await isSeatedCos(connection?.walletAddress, laneId) && liveRunsFor(connection?.walletAddress).length > 0 ? {} : null),
  validate: async (payload, { connection }) => {
    const denied = await requireCosAuthority(connection, 'steer a live team run');
    if (denied) return denied;
    const runId = String(payload?.run ?? '').trim();
    const stepId = String(payload?.stepId ?? '').trim();
    const note = typeof payload?.note === 'string' ? payload.note.trim().slice(0, 1200) : '';
    if (!runId || !stepId || !note) return { ok: false, status: 'invalid', reason: 'team/steer needs {run, stepId, note}' };
    if (!ownedRun(runId, connection.walletAddress)) return { ok: false, status: 'invalid', reason: `no working run ${runId} in your house` };
    return { ok: true, value: { runId, stepId, note } };
  },
  summarize: (p) => `steer step ${p?.stepId ?? '?'} in run ${String(p?.run ?? '?').slice(0, 16)}`,
  execute: async ({ runId, stepId, note }, { connection }) => {
    const out = steerStep({ id: runId, wallet: connection.walletAddress, stepId, note });
    if (!out.ok) return { ok: false, reason: out.reason };
    return { ok: true, detail: `Steered step ${stepId} on run ${runId}${out.cut ? ' (interrupted current decode and re-directed)' : ' (queued for its next turn)'}.` };
  },
});

export const teamStopIntent = Object.freeze({
  name: 'team/stop',
  policyTool: 'team.stop',
  fieldsForPrompt: '{run, stepId?, why?}',
  descriptionForPrompt: 'CHIEF OF STAFF ONLY. Stop a live working team run (or one specific stepId) cleanly when blocked, superseded, or looping.',
  availableFor: async ({ laneId, connection }) =>
    (laneId && await isSeatedCos(connection?.walletAddress, laneId) && liveRunsFor(connection?.walletAddress).length > 0 ? {} : null),
  validate: async (payload, { connection }) => {
    const denied = await requireCosAuthority(connection, 'stop a live team run');
    if (denied) return denied;
    const runId = String(payload?.run ?? '').trim();
    const stepId = typeof payload?.stepId === 'string' && payload.stepId.trim() ? payload.stepId.trim() : null;
    if (!runId) return { ok: false, status: 'invalid', reason: 'team/stop needs {run, stepId?}' };
    if (!ownedRun(runId, connection.walletAddress)) return { ok: false, status: 'invalid', reason: `no working run ${runId} in your house` };
    return { ok: true, value: { runId, stepId, why: typeof payload?.why === 'string' ? payload.why.trim().slice(0, 300) : '' } };
  },
  summarize: (p) => `stop ${p?.stepId ? `step ${p.stepId} of ` : ''}run ${String(p?.run ?? '?').slice(0, 16)}`,
  execute: async ({ runId, stepId, why }, { connection }) => {
    const out = stopRun({ id: runId, wallet: connection.walletAddress, stepId });
    if (!out.ok) return { ok: false, reason: out.reason };
    return { ok: true, detail: `Stopped ${stepId ? `step ${stepId} of ` : ''}run ${runId}${why ? ` — ${why}` : ''}.` };
  },
});

export const staffBridgeTerminalIntent = Object.freeze({
  name: 'staff/bridge_terminal',
  policyTool: 'staff.bridge-terminal',
  fieldsForPrompt: '{terminalId, message, submit?}',
  descriptionForPrompt: 'CHIEF OF STAFF ONLY. Send a coordination message or task prompt into an active operator-owned terminal session (e.g. a live Kimi, Claude, Codex, or Antigravity CLI session listed by staff/external_roster). submit defaults to true (presses Enter). Approval-gated by default.',
  availableFor: async ({ laneId, connection }) =>
    (laneId && await isSeatedCos(connection?.walletAddress, laneId) ? {} : null),
  validate: async (payload, { connection }) => {
    const denied = await requireCosAuthority(connection, 'bridge commands to an external terminal agent');
    if (denied) return denied;
    const terminalId = String(payload?.terminalId ?? '').trim();
    const message = typeof payload?.message === 'string' ? payload.message.trim() : '';
    if (!terminalId || !message) return { ok: false, status: 'invalid', reason: 'staff/bridge_terminal needs {terminalId, message}' };
    if (message.length > 4000) return { ok: false, status: 'invalid', reason: 'message exceeds 4000 characters' };
    const owned = listOwnedTerminals(connection.walletAddress).find((t) => t.id === terminalId && !t.exited);
    if (!owned) return { ok: false, status: 'invalid', reason: `no active operator terminal "${terminalId}" — call staff/external_roster first` };
    return { ok: true, value: { terminalId, message, submit: payload?.submit !== false } };
  },
  summarize: (p) => `bridge terminal ${String(p?.terminalId ?? '?').slice(0, 18)}: "${String(p?.message ?? '').slice(0, 60)}"`,
  execute: async ({ terminalId, message, submit }, { connection }) => {
    const ok = sendToOwnedTerminal(terminalId, connection.walletAddress, submit ? `${message}\r` : message);
    if (!ok) return { ok: false, reason: `terminal "${terminalId}" closed before the message landed` };
    return { ok: true, detail: `Delivered coordination message to terminal ${terminalId}.` };
  },
});

export const cosOrchestrationIntents = Object.freeze([
  teamSteerIntent,
  teamStopIntent,
  staffBridgeTerminalIntent,
]);
