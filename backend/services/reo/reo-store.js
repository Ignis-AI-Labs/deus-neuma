// reo-store — the house's REO cards and every turn taken on them, kept for good in the house's own folder (beside its
// charter: REO is the whole house's, no one seat's office):
//   reo/cards.jsonl   { card, by, at }                        a card a being or the operator filed (the last wins)
//   reo/turns.jsonl   { id, at, rev, probe, by, summary, how } every turn, never rewritten
// The cards Neuma SHIPS (SHIPPED_CARDS, each with a native probe) are code: no house card takes their id.
// impure — disk (house-office.js, jsonl-append.js).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { walletDir } from '../user-realm.js';
import { houseKey } from '../staff/cos-designation.js';
import { appendJsonLine, readJsonLines } from '../jsonl-append.js';
import { createWriteChain } from '../write-chain.js';

const serialize = createWriteChain();
// The house's REO folder; no house, no cards.
const reoFile = (wallet, name) => {
  const key = houseKey(wallet);
  if (!key) throw new Error('REO needs the house\'s wallet');
  return path.join(walletDir(key), 'reo', name);
};
const cardsFile = (wallet) => reoFile(wallet, 'cards.jsonl');
const turnsFile = (wallet) => reoFile(wallet, 'turns.jsonl');
const records = async (file) => (await readJsonLines(file).catch(() => ({ records: [] }))).records;

// The version of the function a native turn ran on: the platform's own (a turn on another version of Neuma is
// another version of the function — REO's CONVERGED counts versions, never re-runs).
const PLATFORM_VERSION = (() => {
  try { return JSON.parse(fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../package.json'), 'utf8')).version; } catch { return 'unknown'; }
})();
export const platformVersion = () => PLATFORM_VERSION;

export const SHIPPED_CARDS = Object.freeze([
  Object.freeze({
    id: 'sales-review',
    shipped: true,
    function: 'the sales pipeline, graded by THE STANDARD (sales/pipeline-review.js, sales/pipeline-standard.js)',
    purpose: 'Every lead the house files meets THE STANDARD at every stage it reached, so what reaches the operator\'s outbox is right.',
    flow: ['a gathered company', 'FILTER: screened a fit from its own page', 'ADDRESS: the right person at it', 'VALIDATION: an address confirmed live', 'RESEARCH: a card from its own pages', 'EMAIL: staged through the formula'],
    delivers: { unit: 'leads graded, every stage they reached', score: 'the mean, over every stage a graded lead reached, of the share that meets it' },
    stability: 'the same records graded twice give the same grade: no model is asked, so its noise is zero by construction',
    guards: ['THE STANDARD\'s checks are never loosened to raise the grade', 'the house\'s records are read, never written'],
    sample: 'the newest 25 filed leads of every approved audience: a rolling window, so each turn grades the pipeline as it stands',
    classes: { filter: 'ours', address: 'ours', validate: 'ours', research: 'ours', email: 'ours' },
    ceiling: { from: 'value', value: 1, derivation: 'every check is the pipeline\'s own: a lead that fails one could have met it. Its causes count failed checks, not leads, so they do not partition the sample: the ceiling is declared, 100%.' },
    cost: 'free',
    native: 'sales-review',
    probeVersion: 1,
  }),
  Object.freeze({
    id: 'wallet-posture',
    shipped: true,
    function: 'house wallet, custody, policy, and LP vault posture (reo/wallet-posture-probe.js)',
    purpose: 'Every house lane maintains owner-only key permissions, zero phantom 0x workspaces, no ALWAYS grants on money-out tools, valid LP capital controls with private broadcast, and Safe vault binding on active LP wallets.',
    flow: ['workspacesRoot scan for phantom 0x lanes', 'house lanes listed for owner wallet', 'policy.json checked against MONEY_OUT', 'keys/ directory permissions verified 0700', 'LP capital controls, private broadcast, and Safe vault binding verified'],
    delivers: { unit: 'wallet posture checks passed across house lanes', score: 'share of wallet security posture invariants passing across the house' },
    stability: 'deterministic read-only filesystem audit: running twice on unchanged lanes yields identical score with zero noise',
    guards: ['strictly read-only — never mutates keys, vaults, policies, or workspace state', 'zero network or RPC calls'],
    sample: 'all lanes owned by the house wallet under the active workspaces root',
    classes: {
      'phantom:0x-workspace': 'ours',
      'policy:money-out-always': 'ours',
      'perms:keys-group-other': 'ours',
      'controls:invalid': 'ours',
      'controls:public-broadcast': 'ours',
      'vault:eoa-mode': 'ours',
    },
    ceiling: { from: 'value', value: 1, derivation: 'every wallet posture invariant is controllable by the operator and platform: ceiling is 100%.' },
    cost: 'free',
    native: 'wallet-posture',
    probeVersion: 1,
  }),
  Object.freeze({
    id: 'security-egress-posture',
    shipped: true,
    function: 'house CSO seating, open critical threats, host firewall, third-party telemetry daemons, tripwire, and PCIe AER posture (reo/security-egress-probe.js)',
    purpose: 'The house maintains a seated CSO, zero unresolved critical threats, a readable host firewall, zero active external telemetry daemons, zero unreviewed frozen tripwire hits, and zero rising PCIe AER hardware fault alerts.',
    flow: ['check CSO seat', 'check unresolved critical threats', 'read host firewall', 'inspect live outbound telemetry daemons', 'check rising PCIe AER fault alerts', 'check frozen tripwire processes'],
    delivers: { unit: 'security, egress, and hardware posture checks passed', score: 'share of live security, egress, and hardware posture checks passing' },
    stability: 'read-only local inspection of house ledger, host firewall, socket table, tripwire, and PCIe AER counters with zero outbound traffic',
    guards: ['strictly read-only — never mutates threats, firewall rules, processes, or switches', 'zero outbound network calls'],
    sample: 'live house security office and host hardware/network posture at measurement time',
    classes: {
      'cso:unseated': 'ours',
      'threats:open-criticals': 'ours',
      'firewall:unreadable': 'world',
      'egress:telemetry-daemons': 'ours',
      'hardware:pcie-aer-alerts': 'world',
      'tripwire:frozen-unreviewed': 'ours',
    },
    ceiling: { from: 'value', value: 1, derivation: 'all 6 posture invariants can reach green on a configured sovereign host: ceiling is 100%.' },
    cost: 'free',
    native: 'security-egress-posture',
    probeVersion: 1,
  }),
]);

/** A turn's probe, as its line of turns is keyed: a changed probe starts a new line (REO.md §5.3). Pure. */
export const probeOf = (card) => JSON.stringify([card.native ?? (card.recorded ? 'recorded' : card.run ?? null), card.probeVersion ?? 1]);

/** impure — every card of the house: Neuma's own first, then the house's (the last filing of each id). */
export const readCards = async (wallet) => {
  const own = new Map();
  for (const r of await records(cardsFile(wallet))) if (r?.card?.id && !SHIPPED_CARDS.some((c) => c.id === r.card.id)) own.set(r.card.id, { ...r.card, filedBy: r.by, filedAt: r.at });
  return [...SHIPPED_CARDS, ...[...own.values()].sort((a, b) => a.id.localeCompare(b.id))];
};

/** impure — file (or file again) one of the house's own cards. */
export const fileCard = (wallet, card, by) => serialize(() => appendJsonLine(cardsFile(wallet), { card, by, at: new Date().toISOString() }));

/** impure — every turn on one card's CURRENT probe, oldest first. */
export const readTurns = async (wallet, card) => (await records(turnsFile(wallet))).filter((t) => t?.id === card.id && t.probe === probeOf(card));

/** impure — keep one turn for good. */
export const keepTurn = (wallet, card, { summary, by, rev, how = null }) => serialize(() =>
  appendJsonLine(turnsFile(wallet), { id: card.id, at: new Date().toISOString(), rev, probe: probeOf(card), by, summary, ...(how ? { how } : {}) }));
