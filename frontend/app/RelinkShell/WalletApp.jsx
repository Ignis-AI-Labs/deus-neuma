// WalletApp — a self-contained wallet: an identity picker (ME + every neuma of
// the house + every sealed AI witness) navigates whose wallet you're on; each
// function (Send, Receive, Settings) opens its own layer and backs out to home.
//
// Presentational hero, icons, token list, and receive layer live in
// wallet/WalletHero.jsx; wallet REST/RPC clients live in wallet/wallet-*-client.js.

import { useEffect, useState, useCallback, useRef } from 'react';
import './WalletApp.css';
import './WalletApp-layers.css';
import './WalletApp-send.css';
import './WalletReadability.css';
import './WalletFrame.css';
import { WalletIdentityPicker } from './WalletIdentityPicker.jsx';
import {
  loadWallet, loadWitnessWallet, loadAddressWallet, loadAllowlist,
  loadThreshold, loadPendingSpends, listMyWallets, networkStatus,
} from './wallet-client.js';
import { buildWalletPortfolio } from './wallet-portfolio-load.js';
import { lpPortfolioOf } from './lp-figures.js';
import { fetchEthPrice } from './wallet-prices.js';
import { AppTitle } from './app-title.jsx';
import { useBirthRefresh } from './use-birth-refresh.js';
import { getRoster, getActiveCompanion, getWitnesses } from '../../utils/companion-data.js';
import { isWitness } from './house-members.js';
import { listWitnesses } from '../../services/witnesses-client.js';
import { uiSound } from '../../services/ui-sound.js';
import { SendLayer } from './WalletAppSend.jsx';
import { NeumaSettings, WitnessSettings } from './WalletAppSettings.jsx';
import { MeSettings } from './WalletAppMeSettings.jsx';
import { LiquidityPanel, LiquidityOpen } from './WalletAppLiquidity.jsx';
import { WalletAddressList } from './WalletAddressList.jsx';
import { useLpWallet } from './use-lp-wallet.js';
import { operatorLabel } from './use-operator-name.js';
import { getWitnessName } from './witness-name.js';
import {
  WalletIcon, RefreshButton, BalanceHeader, HomeScreen, TokenList,
  LayerHeader, ReceiveLayer, heroFigure, networkLabel,
} from './wallet/WalletHero.jsx';

export { RefreshButton, BalanceHeader, HomeScreen, TokenList };

const keyOf = (identity) => (identity.kind === 'me' ? 'me' : identity.neumaId);

const buildIdentities = () => {
  const neuma = [];
  const witnesses = [];
  const seen = new Set();
  const pushWitness = (w) => {
    if (!w || !w.neumaId || seen.has(w.neumaId)) return;
    seen.add(w.neumaId);
    witnesses.push({
      kind: 'witness',
      neumaId: w.neumaId,
      label: (w.name || 'WITNESS').toUpperCase(),
      vendorSlug: w.vendorSlug || null,
    });
  };
  const push = (c) => {
    if (!c || !c.neumaId || seen.has(c.neumaId)) return;
    if (isWitness(c)) { pushWitness(c); return; }
    seen.add(c.neumaId);
    neuma.push({ kind: 'neuma', neumaId: c.neumaId, label: (c.name || 'NEUMA').toUpperCase() });
  };
  (getRoster() || []).forEach(push);
  push(getActiveCompanion());
  (getWitnesses() || []).forEach(pushWitness);
  return [{ kind: 'me', label: operatorLabel(getWitnessName()) }, ...neuma, ...witnesses];
};

const WalletBody = () => {
  const [identities, setIdentities] = useBirthRefresh(buildIdentities);
  const [selectedKey, setSelectedKey] = useState('me');
  const [view, setView] = useState('home');

  const identity = identities.find((i) => keyOf(i) === selectedKey) || identities[0];
  const neumaId = identity.kind === 'neuma' ? identity.neumaId : null;
  const witnessLaneId = identity.kind === 'witness' ? identity.neumaId : null;

  const [wallet, setWallet] = useState(undefined);
  const [myWallets, setMyWallets] = useState([]);
  const [portfolio, setPortfolio] = useState(null);
  const [entries, setEntries] = useState([]);
  const [threshold, setThresholdState] = useState(0);
  const [pending, setPending] = useState([]);
  const [error, setError] = useState(null);
  const [refreshing, setRefreshing] = useState(false);
  const reqRef = useRef(0);
  const witnessLedgerRef = useRef(null);

  const witnessAddress = async (laneId) => {
    if (!witnessLedgerRef.current) {
      const r = await listWitnesses();
      witnessLedgerRef.current = Array.isArray(r.witnesses) ? r.witnesses : [];
    }
    return witnessLedgerRef.current.find((w) => w.laneId === laneId)?.address || null;
  };

  const refresh = useCallback(async () => {
    const myReq = ++reqRef.current;
    setError(null); setRefreshing(true);
    try {
      let addr = null;
      let balanceEth = null;
      let readTokens = true;
      if (witnessLaneId) {
        const address = await witnessAddress(witnessLaneId);
        const w = address ? await loadAddressWallet(address) : null;
        setWallet(w);
        if (!address) setError('This witness is not in the seal ledger yet — tap REFRESH to re-read it.');
        addr = address;
        balanceEth = w && w.balance != null ? w.balance : null;
      } else if (!neumaId) {
        const [you, mine] = await Promise.all([loadWitnessWallet(), listMyWallets()]);
        setWallet(you); setMyWallets(mine);
        addr = you && you.address ? you.address : null;
        balanceEth = you && you.balance != null ? you.balance : null;
      } else {
        const [w, a, t, p, net] = await Promise.all([
          loadWallet(neumaId), loadAllowlist(neumaId), loadThreshold(neumaId), loadPendingSpends(neumaId), networkStatus(),
        ]);
        setWallet(w); setEntries(a); setThresholdState(t); setPending(p);
        addr = w && w.address ? w.address : null;
        balanceEth = w && w.balance != null ? w.balance : null;
        if (addr && balanceEth == null) setError(`Could not read this wallet's balance on ${networkLabel(w.network)} — tap REFRESH to try again.`);
        readTokens = !w?.network || w.network === net.network.key;
      }
      const pf = addr ? await buildWalletPortfolio(addr, balanceEth, { tokens: readTokens }) : null;
      if (reqRef.current === myReq) setPortfolio(pf);
    } catch (e) {
      if (reqRef.current !== myReq) return;
      setWallet(null); setPortfolio(null);
      setError(e?.message || 'Could not load this wallet.');
    } finally {
      if (reqRef.current === myReq) setRefreshing(false);
    }
  }, [neumaId, witnessLaneId]);

  useEffect(() => {
    setWallet(undefined); setEntries([]); setThresholdState(0); setPending([]); setMyWallets([]); setPortfolio(null);
    refresh();
  }, [refresh]);

  const lpState = useLpWallet(neumaId);
  const { reload: reloadLp } = lpState;
  const hardRefresh = useCallback(async () => {
    witnessLedgerRef.current = null;
    setIdentities(buildIdentities());
    await Promise.all([refresh(), reloadLp()]);
  }, [refresh, reloadLp]);

  const [walletId, setWalletId] = useState('main');
  const onSelect = (key) => {
    if (key === selectedKey) return;
    setSelectedKey(key); setView('home'); setWalletId('main');
  };
  const lp = lpState.lp;
  const onLp = identity.kind === 'neuma' && walletId === 'lp';
  const lpWallet = lp ? { address: lp.address, balance: lp.balanceEth, network: 'base' } : null;
  const [lpPortfolio, setLpPortfolio] = useState(null);

  useEffect(() => {
    let live = true;
    if (!lp?.address) { setLpPortfolio(null); return undefined; }
    setLpPortfolio(lpPortfolioOf(lp, null));
    fetchEthPrice().then((eth) => { if (live) setLpPortfolio(lpPortfolioOf(lp, eth)); }).catch(() => {});
    return () => { live = false; };
  }, [lp]);

  const shownWallet = onLp ? lpWallet : wallet;
  const shownPortfolio = onLp ? lpPortfolio : portfolio;
  const addressRows = identity.kind === 'neuma' ? [
    { id: 'main', label: 'MAIN', address: wallet?.address ?? null, figure: heroFigure(wallet, portfolio) },
    { id: 'lp', label: 'LIQUIDITY · UMBRAE', address: lp?.address ?? null,
      figure: lp === undefined ? '…' : lp === null ? 'OPEN +' : heroFigure(lpWallet, lpPortfolio), flag: lp?.pending?.length ?? 0 },
  ] : null;

  return (
    <div className="wal">
      <WalletIdentityPicker identities={identities} selectedKey={selectedKey}
        onSelect={(key) => { uiSound('tick'); onSelect(key); }}
        right={<RefreshButton onRefresh={hardRefresh} refreshing={refreshing || lpState.reading} />} />
      {addressRows && view === 'home' ? <WalletAddressList rows={addressRows} selected={walletId} onSelect={setWalletId} /> : null}
      {error && !onLp ? <p className="wal-err label-data">{error}</p> : null}

      {view === 'home' && onLp && lp === null ? (
        <LiquidityOpen name={identity.label} onOpen={lpState.open} error={lpState.error} />
      ) : view === 'home' ? (
        <div className="wal-main">
          <BalanceHeader wallet={shownWallet} portfolio={shownPortfolio} />
          <HomeScreen identity={identity} hasWallet={!!(shownWallet && shownWallet.address)} onNav={setView} lp={onLp} />
          <TokenList portfolio={shownPortfolio} />
          {onLp ? <LiquidityPanel neumaId={neumaId} name={identity.label} state={lpState} /> : null}
        </div>
      ) : (
        <div className="wal-layer">
          <LayerHeader title={view.toUpperCase()} onBack={() => setView('home')} />
          {view === 'send' && <SendLayer wallet={wallet} identities={identities} onSent={refresh} />}
          {view === 'receive' && <ReceiveLayer wallet={shownWallet} />}
          {view === 'settings' && (
            identity.kind === 'neuma'
              ? <NeumaSettings neumaId={neumaId} entries={entries} setEntries={setEntries}
                  threshold={threshold} setThresholdState={setThresholdState}
                  pending={pending} setPending={setPending} onWalletChange={refresh} />
              : identity.kind === 'witness'
                ? <WitnessSettings identity={identity} wallet={wallet} />
                : <MeSettings myWallets={myWallets} />
          )}
        </div>
      )}
    </div>
  );
};

export const walletApp = {
  label: 'WALLET',
  labelKey: 'apps.wallet',
  icon: <WalletIcon />,
  title: <AppTitle label="WALLET" labelKey="apps.wallet" />,
  Body: WalletBody,
  storageKey: 'wallet',
};
