import { useEffect, useState } from 'react';
import { uiSound } from '../../services/ui-sound.js';
import { InlineActionConfirm } from './InlineActionConfirm.jsx';

const money = (value) => `$${Number(value).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export const WalletCapitalControls = ({ capital, vault, agentAddress, busy, onSave, onRegisterVault }) => {
  const [action, setAction] = useState(String(capital.maxActionUsd));
  const [daily, setDaily] = useState(String(capital.dailyNotionalUsd));
  const [confirmKind, setConfirmKind] = useState(null); // 'public' | 'resume' | 'raise' | null
  const [vaultOpen, setVaultOpen] = useState(false);
  const [safe, setSafe] = useState(vault?.safe || '');
  const [roles, setRoles] = useState(vault?.roles || '');
  const [treasury, setTreasury] = useState(vault?.treasury || '');
  const [deployedBlock, setDeployedBlock] = useState(vault?.rolesDeployedBlock ? String(vault.rolesDeployedBlock) : '');
  const [initBlock, setInitBlock] = useState(vault?.rolesInitializedBlock ? String(vault.rolesInitializedBlock) : '');

  useEffect(() => {
    setAction(String(capital.maxActionUsd));
    setDaily(String(capital.dailyNotionalUsd));
    setConfirmKind(null);
  }, [capital.maxActionUsd, capital.dailyNotionalUsd, capital.paused, capital.privateBroadcastRequired]);

  const dailyUsed = Number.isFinite(Number(capital.dailyUsedUsd)) ? Number(capital.dailyUsedUsd) : null;
  const parsedAction = Number(action);
  const parsedDaily = Number(daily);
  const isRaising = parsedAction > capital.maxActionUsd || parsedDaily > capital.dailyNotionalUsd;

  const submitLimits = (event) => {
    event.preventDefault();
    if (isRaising) {
      uiSound('open');
      setConfirmKind('raise');
      return;
    }
    onSave({ maxActionUsd: parsedAction, dailyNotionalUsd: parsedDaily });
  };

  const submitVault = async (event) => {
    event.preventDefault();
    if (!onRegisterVault) return;
    uiSound('activate');
    const ok = await onRegisterVault({
      safe: safe.trim(),
      roles: roles.trim(),
      treasury: treasury.trim(),
      rolesDeployedBlock: Number(deployedBlock),
      rolesInitializedBlock: Number(initBlock),
    });
    if (ok) setVaultOpen(false);
  };

  return (
    <section className="lpw-card" aria-label="Capital controls">
      <div className="lpw-row">
        <h3 className="lpw-h">CAPITAL CONTROLS</h3>
        <span className="lpw-chip">{capital.privateBroadcastRequired ? 'PRIVATE BROADCAST REQUIRED' : 'PUBLIC BROADCAST ALLOWED'}</span>
      </div>
      <p className="lpw-sub" role="status">
        {capital.paused ? 'PAUSED: new capital actions are stopped. Claims, withdrawals, and closes remain available.' : 'ACTIVE: independently priced limits are enforced on every new capital action.'}
      </p>
      <p className="lpw-sub">
        {vault
          ? `RESTRICTED VAULT: funds sit in Safe ${vault.safe}; Roles modifier ${vault.roles}; treasury ${vault.treasury}${agentAddress ? `; session agent ${agentAddress}` : ''}. The session key is not a Safe owner.`
          : 'EOA MODE: application policies restrict signing, but possession of the session key itself remains a critical risk. Register a restricted Safe vault for on-chain enforcement.'}
      </p>
      <form className="lpw-capital-form" onSubmit={submitLimits}>
        <label className="lpw-k" htmlFor="lp-capital-action">Per-action limit in dollars
          <input className="lpw-in" id="lp-capital-action" type="number" min="0.01" max="1000000" step="0.01" required value={action} disabled={busy} onChange={(event) => setAction(event.target.value)} />
        </label>
        <label className="lpw-k" htmlFor="lp-capital-daily">Daily movement limit in dollars
          <input className="lpw-in" id="lp-capital-daily" type="number" min="0.01" max="1000000" step="0.01" required value={daily} disabled={busy} onChange={(event) => setDaily(event.target.value)} />
        </label>
        <button className="lpw-btn" type="submit" disabled={busy}>SAVE LIMITS</button>
      </form>
      <p className="lpw-sub">
        Current: {money(capital.maxActionUsd)} per action · {money(capital.dailyNotionalUsd)} daily
        {dailyUsed !== null ? ` (${money(dailyUsed)} used today)` : ''}. Raising either default requires private broadcast.
      </p>

      {confirmKind === 'raise' ? (
        <InlineActionConfirm label="Confirm higher capital limits" confirmLabel="RAISE LIMITS" busy={busy}
          onConfirm={() => { setConfirmKind(null); onSave({ maxActionUsd: parsedAction, dailyNotionalUsd: parsedDaily }); }}
          onCancel={() => { uiSound('close'); setConfirmKind(null); }}>
          Raise LP limits to {money(parsedAction)} per action and {money(parsedDaily)} daily?
        </InlineActionConfirm>
      ) : confirmKind === 'public' ? (
        <InlineActionConfirm label="Confirm public broadcast" confirmLabel="ALLOW PUBLIC" busy={busy}
          onConfirm={() => { setConfirmKind(null); onSave({ privateBroadcastRequired: false }); }}
          onCancel={() => { uiSound('close'); setConfirmKind(null); }}>
          Allow public mempool broadcast for LP transactions? Public relays expose trades to sandwiching and MEV.
        </InlineActionConfirm>
      ) : confirmKind === 'resume' ? (
        <InlineActionConfirm label="Confirm resume capital actions" confirmLabel="RESUME" busy={busy}
          onConfirm={() => { setConfirmKind(null); uiSound('activate'); onSave({ paused: false }); }}
          onCancel={() => { uiSound('close'); setConfirmKind(null); }}>
          Resume new LP capital deployments for this lane?
        </InlineActionConfirm>
      ) : (
        <div className="lpw-acts">
          <button type="button" className="lpw-btn" aria-pressed={capital.privateBroadcastRequired} disabled={busy} onClick={() => {
            if (capital.privateBroadcastRequired) { uiSound('open'); setConfirmKind('public'); }
            else onSave({ privateBroadcastRequired: true });
          }}>
            {capital.privateBroadcastRequired ? 'ALLOW PUBLIC BROADCAST' : 'REQUIRE PRIVATE BROADCAST'}
          </button>
          <button type="button" className="lpw-btn" aria-pressed={capital.paused} disabled={busy} onClick={() => {
            if (capital.paused) { uiSound('open'); setConfirmKind('resume'); }
            else { uiSound('activate'); onSave({ paused: true }); }
          }}>
            {capital.paused ? 'RESUME CAPITAL ACTIONS' : 'PAUSE NEW CAPITAL'}
          </button>
          {onRegisterVault ? (
            <button type="button" className="lpw-btn" disabled={busy} onClick={() => { uiSound('open'); setVaultOpen((v) => !v); }}>
              {vaultOpen ? 'HIDE VAULT FORM' : vault ? 'UPDATE SAFE VAULT' : 'REGISTER SAFE VAULT'}
            </button>
          ) : null}
        </div>
      )}

      {vaultOpen && onRegisterVault ? (
        <form className="lpw-capital-form" onSubmit={submitVault} aria-label="Register Safe agent vault">
          <label className="lpw-k" htmlFor="lp-vault-safe">Safe address
            <input className="lpw-in" id="lp-vault-safe" placeholder="0x…" required value={safe} disabled={busy} onChange={(e) => setSafe(e.target.value)} spellCheck={false} />
          </label>
          <label className="lpw-k" htmlFor="lp-vault-roles">Zodiac Roles modifier address
            <input className="lpw-in" id="lp-vault-roles" placeholder="0x…" required value={roles} disabled={busy} onChange={(e) => setRoles(e.target.value)} spellCheck={false} />
          </label>
          <label className="lpw-k" htmlFor="lp-vault-treasury">Treasury owner address
            <input className="lpw-in" id="lp-vault-treasury" placeholder="0x…" required value={treasury} disabled={busy} onChange={(e) => setTreasury(e.target.value)} spellCheck={false} />
          </label>
          <label className="lpw-k" htmlFor="lp-vault-deployed">Roles deployed block
            <input className="lpw-in" id="lp-vault-deployed" type="number" min="1" required value={deployedBlock} disabled={busy} onChange={(e) => setDeployedBlock(e.target.value)} />
          </label>
          <label className="lpw-k" htmlFor="lp-vault-init">Roles initialized block
            <input className="lpw-in" id="lp-vault-init" type="number" min="1" required value={initBlock} disabled={busy} onChange={(e) => setInitBlock(e.target.value)} />
          </label>
          <button className="lpw-btn" type="submit" disabled={busy}>VERIFY &amp; REGISTER VAULT</button>
        </form>
      ) : null}
    </section>
  );
};
