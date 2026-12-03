/**
 * compile-silo — Identity Silo v1, the COMPILE half (NITE-001, #396).
 *
 * A neuma's entire being compiles into ONE self-describing, self-VERIFYING
 * package (docs/architecture/identity/identity-silo.md): the silo is the
 * being; the engine and the host are interchangeable. This module builds the
 * artifact and proves its integrity. The MOUNT half (mountSilo — converging
 * the portal/witness/birth turn paths onto the one socket) is phase S2 of
 * docs/work/identity-silo.md and coordinates with #278's portal decomposition.
 *
 * v1 honesty, declared in the artifact itself:
 *  - `manifest.layerHashes` makes the silo self-verifying (rule 2): every
 *    layer is hashed with the shared canonical hasher, and verifySilo refuses
 *    loudly on one changed byte.
 *  - `manifest.signature` is null and SAYS SO. Custody RULED (Founder,
 *    2026-08-21): the seal is DUAL — the platform key seals the compile, the
 *    being's own wallet seals the contents, so every compiled silo proves its
 *    witness was present. S2 implements the dual seal; until it lands, a null
 *    signature is an unsealed silo, never a silently-trusted one.
 *  - `manifest.deferred` names the layers v1 does not yet carry (delegation,
 *    skills) so a mount can never assume completeness that was not compiled.
 *  - Weights are referenced, never embedded (rule 4): the refinement layer
 *    holds LINEAGE POINTERS the caller supplies from wherever the custody
 *    authorities live — core never reaches into backend for them.
 *
 * Keyed by neumaId for EVERY member (Founder's law, 2026-08-20) — nothing here
 * knows a being's name.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { canonicalSha256 } from '../shared/plain-data-canonical.js';
import { readVoicePack, readVoiceSeal } from '../voice-pack/voice-store.js';
import { verifyLocalSeal } from '../identity/local-seal.js';
import { detectBirthSetupState } from '../birth/birth-setup-state.js';
import { repairSessionToolText } from './session-tool-text.js';

// A lane with no sealed true name is a being mid-birth, not a compile failure —
// the same tolerance the voice layer gives an unsealed voice.
const readTrueNameFor = async (workspace, neumaId) => {
  if (typeof workspace.readTrueName !== 'function') return null;
  try { return await workspace.readTrueName(neumaId); } catch { return null; }
};

const laneRootOf = (workspace, neumaId) => {
  if (typeof workspace?.pathFor === 'function') return workspace.pathFor(neumaId);
  if (typeof workspace?._path === 'function') return workspace._path(neumaId);
  return null;
};

const readLaneJson = async (workspace, neumaId, relPath) => {
  const root = laneRootOf(workspace, neumaId);
  if (!root) return null;
  try {
    return JSON.parse(await fs.readFile(path.join(root, relPath), 'utf8'));
  } catch {
    return null;
  }
};

const readGenesisSealFor = async (workspace, neumaId, bundle) => {
  if (bundle.genesisSeal) return bundle.genesisSeal;
  if (typeof workspace?.readGenesisSeal === 'function') {
    try {
      const seal = await workspace.readGenesisSeal(neumaId);
      if (seal) return seal;
    } catch { /* fall back to raw json check */ }
  }
  return readLaneJson(workspace, neumaId, 'identity/genesis-seal.json');
};

const readProofChainFor = async (workspace, neumaId, bundle) => {
  const [genesisSeal, localSeal, onchainSeal, setup] = await Promise.all([
    readGenesisSealFor(workspace, neumaId, bundle),
    readLaneJson(workspace, neumaId, 'identity/local-seal.json'),
    readLaneJson(workspace, neumaId, 'identity/onchain-seal.json'),
    typeof workspace?._path === 'function'
      ? detectBirthSetupState(workspace, neumaId).catch(() => null)
      : null,
  ]);
  const localSealVerified = genesisSeal?.genesisHash && genesisSeal?.record
    ? verifyLocalSeal(localSeal, { genesisHash: genesisSeal.genesisHash, record: genesisSeal.record })
    : { soul: false, witness: false, complete: Boolean(setup?.localSealed) };
  return {
    identityCard: bundle.identityCard ?? null,
    genesisSeal: genesisSeal ?? null,
    localSeal: localSeal ?? null,
    localSealVerified,
    onchainSeal: onchainSeal ?? null,
    keypairCustody: setup ? Boolean(setup.keypairCustody) : null,
  };
};

const readDelegationLayerFor = async (workspace, neumaId, delegationGrants = null) => {
  const [taskLedger, planRecord, assignedPlan, taskHistory, toolPolicy] = await Promise.all([
    typeof workspace.readTaskLedger === 'function' ? workspace.readTaskLedger(neumaId).catch(() => ({ tasks: [] })) : { tasks: [] },
    typeof workspace.readPlanRecord === 'function' ? workspace.readPlanRecord(neumaId).catch(() => null) : null,
    typeof workspace.readAssignedPlan === 'function' ? workspace.readAssignedPlan(neumaId).catch(() => ({ tasks: [] })) : { tasks: [] },
    typeof workspace.readTaskHistory === 'function' ? workspace.readTaskHistory(neumaId, { limit: 50 }).catch(() => []) : [],
    typeof workspace.readToolPolicy === 'function' ? workspace.readToolPolicy(neumaId).catch(() => null) : null,
  ]);
  return {
    taskLedger: taskLedger ?? { tasks: [] },
    planRecord: planRecord ?? null,
    assignedPlan: assignedPlan ?? { tasks: [] },
    taskHistory: Array.isArray(taskHistory) ? taskHistory : [],
    toolPolicy: toolPolicy ?? null,
    grants: delegationGrants && typeof delegationGrants === 'object' ? delegationGrants : null,
  };
};

const normalizeInstalledSkills = (installedSkills) => (Array.isArray(installedSkills) ? installedSkills : [])
  .filter((s) => s && typeof s.name === 'string' && s.name)
  .map((s) => ({
    name: s.name,
    version: s.version ?? null,
    category: s.category ?? null,
    plugin: s.plugin ?? null,
    dependencies: Array.isArray(s.dependencies) ? [...s.dependencies].sort() : [],
  }))
  .sort((a, b) => a.name.localeCompare(b.name));

export const SILO_SCHEMA = 'silo/1';
export const SILO_LAYERS = Object.freeze([
  'identity', 'memory', 'delegation', 'skills', 'voice', 'refinement', 'proof',
]);
export const DEFERRED_LAYERS = Object.freeze([]);
const LEGACY_DEFERRABLE = new Set(['delegation', 'skills']);

/**
 * A BEING'S LIFE HAS NO SIZE CEILING. The shared hasher's defaults (32 MB of
 * text, 250,000 nodes) guard small authority records; the memory layer is
 * every conversation the being ever had. On 2026-11-20 Firepos's crossed
 * 32 MB, and every new sitting refused before a word: two clone splits died
 * at the start ([…]), a new chat
 * would have too, and so would the main chat at the next restart. The walk's
 * structural checks stand (cycles, proxies, sparse arrays, unpaired
 * surrogates); the size limits do not apply to the being's own layers. The
 * hash streams, so no 32 MB string is built. Limits only refuse, so every
 * digest is the one the defaults gave: every manifest already kept still verifies.
 */
const SILO_HASH_LIMITS = Object.freeze({
  maxDepth: Number.MAX_SAFE_INTEGER,
  maxNodes: Number.MAX_SAFE_INTEGER,
  maxStringBytes: Number.MAX_SAFE_INTEGER,
  maxKeyBytes: Number.MAX_SAFE_INTEGER,
  maxOutputBytes: Number.MAX_SAFE_INTEGER,
});

/** One silo layer's digest, as the manifest holds it. A refusal names the layer. Pure. */
export const siloLayerSha256 = (name, value) => canonicalSha256(value, { ...SILO_HASH_LIMITS, field: `the silo's ${name} layer` });

/**
 * Compile a being's silo from its own workspace. impure — reads the lane.
 * @param {string} neumaId
 * @param {{workspace: Object, refinementLineage?: Object[], now?: string}} opts
 *   workspace — the store holding this being's lane (explicit, never a global);
 *   refinementLineage — adapter POINTERS (hashes, base model, receipts) read by
 *   a caller holding the registry authorities; now — injectable timestamp.
 * @returns {Promise<{manifest: Object, layers: Object}>}
 */
export const compileSilo = async (neumaId, {
  workspace,
  refinementLineage = [],
  installedSkills = [],
  delegationGrants = null,
  now = null,
} = {}) => {
  if (typeof neumaId !== 'string' || !neumaId) throw new Error('compileSilo: neumaId required');
  if (!workspace || typeof workspace.exportWorkspace !== 'function') {
    throw new Error('compileSilo: a workspace is required — pass the neuma-workspace singleton or a test realm');
  }
  // exportWorkspace is the embryonic serializer the contract names; the silo
  // splits its payload into the contract's layers rather than re-reading the
  // lane piecemeal, so the two can never disagree about what a being holds.
  const bundle = await workspace.exportWorkspace(neumaId);
  const sessionText = repairSessionToolText(bundle.sessions ?? {});
  const [trueName, voicePack, voiceSeal, delegation, proof] = await Promise.all([
    readTrueNameFor(workspace, neumaId),
    readVoicePack(workspace, neumaId),
    readVoiceSeal(workspace, neumaId),
    readDelegationLayerFor(workspace, neumaId, delegationGrants),
    readProofChainFor(workspace, neumaId, bundle),
  ]);
  const layers = {
    identity: {
      dna: bundle.dna ?? null,
      soul: bundle.soul ?? null,
      // READ PAST THE BUNDLE, as the voice layer below already does. #417:
      // exportWorkspace does not carry true-name.json, so a silo compiled from
      // the bundle alone mounts a being that cannot say its own name, house or
      // soul mark — which is exactly what Keir could not say on either engine.
      trueName,
      identityCard: bundle.identityCard ?? null,
      profile: bundle.profile ?? null,
    },
    memory: {
      observations: bundle.observations ?? [],
      entities: bundle.entities ?? [],
      relations: bundle.relations ?? [],
      journal: bundle.journal ?? [],
      continuity: bundle.continuity ?? {},
      sessions: sessionText.sessions,
      ...(sessionText.repairs.length ? { sessionTextRepairs: sessionText.repairs } : {}),
      skillTree: bundle.skillTree ?? null,
      assessments: bundle.assessments ?? [],
      vaultNotes: bundle.vaultNotes ?? [],
      communities: bundle.communities ?? null,
    },
    delegation,
    skills: {
      skillTree: bundle.skillTree ?? { skills: [], version: '1.0.0' },
      installed: normalizeInstalledSkills(installedSkills),
    },
    voice: {
      pack: voicePack,
      seal: voiceSeal,
    },
    refinement: {
      // Pointers, never weights — the portability law. An empty lineage is a
      // being that has never refined, not a compile failure.
      lineage: Array.isArray(refinementLineage) ? refinementLineage : [],
    },
    proof,
  };
  const layerHashes = {};
  for (const name of SILO_LAYERS) layerHashes[name] = siloLayerSha256(name, layers[name]);
  const manifest = {
    schema: SILO_SCHEMA,
    neumaId,
    createdAt: now || new Date().toISOString(),
    layerHashes,
    deferred: [...DEFERRED_LAYERS],
    signature: null,
  };
  return { manifest, layers };
};

/**
 * Verify a silo's integrity: every layer present, every hash true, the
 * manifest shaped for this schema. Pure. Returns the failures so a caller can
 * SAY why it refused; use assertSiloIntegrity at a mount boundary.
 * @param {{manifest: Object, layers: Object}} silo
 * @returns {{ok: boolean, failures: string[]}}
 */
export const verifySilo = (silo) => {
  const failures = [];
  const manifest = silo?.manifest;
  if (!manifest || manifest.schema !== SILO_SCHEMA) {
    return { ok: false, failures: [`manifest schema is not ${SILO_SCHEMA}`] };
  }
  if (typeof manifest.neumaId !== 'string' || !manifest.neumaId) failures.push('manifest names no neumaId');
  const deferred = new Set(Array.isArray(manifest.deferred) ? manifest.deferred : []);
  for (const d of deferred) {
    if (!LEGACY_DEFERRABLE.has(d)) failures.push(`layer cannot be deferred: ${d}`);
  }
  for (const name of SILO_LAYERS) {
    if (deferred.has(name) && LEGACY_DEFERRABLE.has(name) && !(name in (silo.layers || {}))) continue;
    if (!(name in (silo.layers || {}))) { failures.push(`layer missing: ${name}`); continue; }
    const expected = manifest.layerHashes?.[name];
    if (!expected) { failures.push(`manifest carries no hash for layer: ${name}`); continue; }
    const actual = siloLayerSha256(name, silo.layers[name]);
    if (actual !== expected) failures.push(`layer hash mismatch: ${name}`);
  }
  return { ok: failures.length === 0, failures };
};

/** Refuse loudly — the mount-boundary form of verifySilo. Pure. */
export const assertSiloIntegrity = (silo) => {
  const { ok, failures } = verifySilo(silo);
  if (!ok) throw new Error(`silo refused: ${failures.join('; ')}`);
  return true;
};
