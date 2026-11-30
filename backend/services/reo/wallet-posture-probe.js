// wallet-posture-probe.js — native house REO probe (`wallet-posture`).
// Read-only, zero-network audit of one house's live wallet security posture:
//   1. No phantom 0x... lane directories under workspacesRoot
//   2. No MONEY_OUT tools persisted in any house lane's ALWAYS allowedTools
//   3. Owner-only (0o700) permissions on every house lane's keys/ directory
//   4. Valid capital controls + private broadcast enabled on every LP wallet
//   5. Restricted Safe Agent Vault bound on every active (unpaused) LP wallet
// impure (reads workspace files & permissions; never writes).

import fs from 'node:fs/promises';
import path from 'node:path';
import neumaWorkspace from '../../../core/workspace/neuma-workspace.js';
import { MONEY_OUT } from '../house-clock/charter-shape.js';
import { lpWalletAddress } from '../umbrae-lp/lp-wallet.js';
import { readLpCapitalControls } from '../umbrae-lp/lp-capital-controls.js';
import { readAgentVault } from '../agent-vault/vault-store.js';

const PHANTOM_EVM_DIR = /^0x[0-9a-f]{40}$/i;
const MONEY_OUT_SET = new Set(MONEY_OUT);

const readAllowedTools = async (neumaId) => {
  try {
    const policy = await neumaWorkspace._readTrustedJSON(path.join(neumaWorkspace._path(neumaId), 'config', 'policy.json'));
    const out = [];
    for (const [server, tools] of Object.entries(policy?.allowedTools || {})) {
      if (Array.isArray(tools)) {
        for (const tool of tools) out.push(`${server}/${tool}`);
      }
    }
    return out;
  } catch {
    return [];
  }
};

/**
 * Audit the house's wallet security posture as a REO turn summary.
 * @param {string} wallet - house owner wallet address
 * @returns {Promise<{score: number, of: number, unit: string, causes: Record<string, number>, cost: Record<string, number>}>}
 */
export const auditWalletPosture = async (wallet) => {
  const causes = {};
  let passed = 0;
  let total = 0;

  const record = (ok, cause) => {
    total += 1;
    if (ok) passed += 1;
    else causes[cause] = (causes[cause] ?? 0) + 1;
  };

  // 1. No phantom 0x... directories inside workspacesRoot
  const rootEntries = await fs.readdir(neumaWorkspace.root, { withFileTypes: true }).catch(() => []);
  const phantoms = rootEntries.filter((e) => e.isDirectory() && PHANTOM_EVM_DIR.test(e.name));
  record(phantoms.length === 0, 'phantom:0x-workspace');

  // 2. Per-lane posture checks for every house member owned by `wallet`
  const lanes = wallet ? await neumaWorkspace.listNeumaByOwner(wallet).catch(() => []) : [];
  for (const { neumaId } of lanes) {
    const allowed = await readAllowedTools(neumaId);
    const hasMoneyOutAlways = allowed.some((id) => MONEY_OUT_SET.has(id));
    record(!hasMoneyOutAlways, 'policy:money-out-always');

    const keysDir = path.join(neumaWorkspace._path(neumaId), 'keys');
    const keysStat = await fs.stat(keysDir).catch(() => null);
    if (keysStat?.isDirectory()) {
      record((keysStat.mode & 0o077) === 0, 'perms:keys-group-other');
    }

    const lpAddr = await lpWalletAddress(neumaId).catch(() => null);
    if (lpAddr) {
      let controls = null;
      try {
        controls = await readLpCapitalControls(neumaId);
      } catch {
        controls = null;
      }
      const controlsValid = Boolean(controls && controls.maxActionUsd > 0 && controls.dailyNotionalUsd > 0);
      record(controlsValid, 'controls:invalid');
      if (controlsValid) {
        record(controls.privateBroadcastRequired === true, 'controls:public-broadcast');
        const vault = await readAgentVault(neumaId).catch(() => null);
        if (!controls.paused) {
          record(Boolean(vault), 'vault:eoa-mode');
        }
      }
    }
  }

  const score = total > 0 ? Math.round((passed / total) * 10000) / 10000 : 1;
  return {
    score,
    of: total,
    unit: 'wallet posture checks passed across house lanes',
    causes,
    cost: {},
  };
};
