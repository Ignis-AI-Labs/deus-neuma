// SecurityNetworkPanel — live telemetry, outbound egress map, Air-Gap switch,
// and reversible OS block-recipe / user-process pause controls inside the SECURITY window.
//
// Accessible (Rule 12): native buttons, aria-live status messages, text badges (never color alone).

import { useEffect, useState } from 'react';
import {
  getCsoNetwork, getTelemetry, getMitigations, getEgressRecipes, controlEgressProcess, activateAirGap,
} from '../../services/cso-client.js';

const fmtBytes = (n) => {
  const b = Number(n || 0);
  if (b >= 1024 * 1024) return `${(b / (1024 * 1024)).toFixed(2)} MiB`;
  if (b >= 1024) return `${(b / 1024).toFixed(1)} KiB`;
  return `${b} B`;
};

export const SecurityNetworkPanel = () => {
  const [net, setNet] = useState(null);
  const [telemetry, setTelemetry] = useState(null);
  const [mitigations, setMitigations] = useState(null);
  const [recipe, setRecipe] = useState(null);
  const [status, setStatus] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [busy, setBusy] = useState(false);

  const refresh = () => Promise.allSettled([getCsoNetwork(), getTelemetry(), getMitigations()])
    .then(([n, t, m]) => {
      if (n.status === 'fulfilled') { setNet(n.value.network); setLoadError(null); }
      else setLoadError(n.reason?.message || 'Failed to read live network map');
      if (t.status === 'fulfilled') setTelemetry(t.value.telemetry);
      if (m.status === 'fulfilled') setMitigations(m.value.mitigations);
    });

  useEffect(() => { refresh(); }, []);

  const onAirGap = async () => {
    setBusy(true);
    try {
      const res = await activateAirGap({ includeWeb: false });
      setStatus(`Air-Gap active: turned OFF ${(res.turnedOff || []).join(', ') || 'all switches'}.`);
      await refresh();
    } catch (e) {
      setStatus(`Air-Gap failed: ${e.message}`);
    } finally {
      setBusy(false);
    }
  };

  const onRecipe = async (talker) => {
    try {
      const res = await getEgressRecipes({ ip: talker.address, port: talker.port, proto: talker.proto, process: talker.process });
      setRecipe(res);
      setStatus(`Generated reversible nftables / firewalld block recipe for ${talker.address}:${talker.port}.`);
    } catch (e) {
      setStatus(`Recipe failed: ${e.message}`);
    }
  };

  const onProcess = async (talker, action) => {
    if (!talker.pid) return;
    setBusy(true);
    try {
      const res = await controlEgressProcess({ pid: talker.pid, startedAtMs: talker.startedAtMs, action });
      setStatus(`${action.toUpperCase()} sent (${res.signal}) to ${res.comm} (pid ${res.pid}).`);
      await refresh();
    } catch (e) {
      setStatus(`Process control refused: ${e.message}`);
    } finally {
      setBusy(false);
    }
  };

  const talkers = net?.egressSummary?.topExternalTalkers || [];
  const counts = net?.counts || {};
  const fw = net?.firewall || {};
  const tTotals = telemetry?.traffic?.totals;

  return (
    <section className="sec-watch" aria-label="Network and egress visibility">
      <div className="sec-head">
        <span className="sec-watch-head label-data">NETWORK, TELEMETRY &amp; EGRESS CONTROL</span>
        <div>
          <button type="button" className="sec-detail-close label-data" onClick={refresh} disabled={busy}>REFRESH</button>
          {' '}
          <button type="button" className="sec-scan label-data" onClick={onAirGap} disabled={busy}>AIR-GAP (ALL OFF)</button>
        </div>
      </div>

      {status ? <p className="sec-watch-line label-data" role="status" aria-live="polite">{status}</p> : null}

      <p className="sec-watch-line label-data">
        FIREWALL: {fw.read ? `${String(fw.backend || 'active').toUpperCase()} (${fw.zones?.length || 0} ZONES)` : `UNREAD (${fw.why || 'NONE'})`}
        {' · '}OUTBOUND: {counts.leaving ?? '—'} INTERNET ({counts.leavingOurs ?? 0} PLATFORM / {counts.leavingThirdParty ?? 0} THIRD-PARTY / {counts.telemetryDaemons ?? 0} TELEMETRY DAEMONS)
        {' · '}VOLUME: TX {fmtBytes(counts.bytesSent)} / RX {fmtBytes(counts.bytesReceived)}
      </p>

      {tTotals ? (
        <p className="sec-watch-line label-data">
          LIVE PULSE (60S): {tTotals.requests} REQ · {tTotals.remote} REMOTE · {tTotals.denied} DENIED · {mitigations?.blockedSources?.length ?? 0} BLOCKED SOURCE(S)
          {mitigations?.lockdown ? ' · REMOTE LOCKDOWN ACTIVE' : ''}
        </p>
      ) : null}

      {loadError ? <p className="sec-watch-line label-data" role="alert">NETWORK READ FAILED: {loadError}</p> : null}

      {!loadError && talkers.length === 0 ? (
        <p className="sec-watch-line label-data">NO EXTERNAL INTERNET TALKERS MEASURED RIGHT NOW.</p>
      ) : talkers.length > 0 ? (
        <ul className="sec-list">
          {talkers.slice(0, 12).map((t, idx) => (
            <li key={`${t.process}-${t.pid}-${t.address}-${t.port}-${idx}`} className="sec-watch-line">
              <span className="label-data">
                [{String(t.risk || 'low').toUpperCase()} · {t.category}] {t.process || 'unknown'} (pid {t.pid ?? '?'}) → {t.address}:{t.port}/{t.proto} · TX {fmtBytes(t.bytesSent)} / RX {fmtBytes(t.bytesReceived)} · {t.canSilenceWithoutStopping ? 'SILENCABLE' : 'CORE'}
              </span>
              <div>
                <button type="button" className="sec-detail-close label-data" onClick={() => onRecipe(t)} disabled={busy}>BLOCK RECIPE</button>
                {t.pid && !t.ours ? (
                  <>
                    {' '}
                    <button type="button" className="sec-detail-close label-data" onClick={() => onProcess(t, 'pause')} disabled={busy}>PAUSE</button>
                    {' '}
                    <button type="button" className="sec-detail-close label-data" onClick={() => onProcess(t, 'resume')} disabled={busy}>RESUME</button>
                    {' '}
                    <button type="button" className="sec-detail-close label-data" onClick={() => onProcess(t, 'stop')} disabled={busy}>STOP</button>
                  </>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      ) : null}

      {recipe?.ok ? (
        <div className="sec-detail" aria-label="Reversible OS block recipe">
          <div className="sec-detail-head">
            <span className="label-data">REVERSIBLE BLOCK RECIPE — {recipe.target.ip}:{recipe.target.port ?? '*'}</span>
            <button type="button" className="sec-detail-close label-data" onClick={() => setRecipe(null)}>CLOSE</button>
          </div>
          <p className="sec-watch-line label-data">NFT APPLY: <code>{recipe.nft.apply}</code></p>
          <p className="sec-watch-line label-data">NFT ROLLBACK: <code>{recipe.nft.rollback}</code></p>
          <p className="sec-watch-line label-data">FIREWALLD APPLY: <code>{recipe.firewalld.apply}</code></p>
          <p className="sec-watch-line label-data">FIREWALLD ROLLBACK: <code>{recipe.firewalld.rollback}</code></p>
        </div>
      ) : null}
    </section>
  );
};
