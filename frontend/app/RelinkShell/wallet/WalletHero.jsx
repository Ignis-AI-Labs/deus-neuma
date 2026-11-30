// WalletHero.jsx — presentational hero, action buttons, token list, receive
// layer, and icons for WalletApp. Extracted from WalletApp.jsx into wallet/.

import { useState } from 'react';
import { networkStatus, WALLET_NETWORKS } from './wallet-rpc-client.js';
import { trimEth } from '../wallet-tx.js';
import { explorerAddressUrl } from '../wallet-receipt.js';
import { EmptyState } from '../empty-state.jsx';
import { formatAddress, formatUsd, formatPct, formatTokenAmount, formatPrice } from '../../../utils/format.js';
import { uiSound } from '../../../services/ui-sound.js';
import { useSettled } from '../use-settled.js';
import { useCopyAddress } from '../use-copy-address.js';
import { WalletQr } from '../WalletQr.jsx';

export const WalletIcon = () => (
  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.2" aria-hidden="true">
    <rect x="1.5" y="3.5" width="13" height="9" />
    <path d="M1.5 6 H14.5 M11 9.5 h1.5" />
  </svg>
);

const SendIcon = () => (
  <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden="true">
    <path d="M9 13.5 V4 M5 8 L9 4 L13 8" />
  </svg>
);

const ReceiveIcon = () => (
  <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden="true">
    <path d="M9 4 V13.5 M5 9.5 L9 13.5 L13 9.5" />
  </svg>
);

const SettingsIcon = () => (
  <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden="true">
    <circle cx="9" cy="9" r="2.4" />
    <path d="M9 1.8 v2.1 M9 14.1 v2.1 M1.8 9 h2.1 M14.1 9 h2.1 M3.9 3.9 l1.5 1.5 M12.6 12.6 l1.5 1.5 M14.1 3.9 l-1.5 1.5 M5.4 12.6 l-1.5 1.5" />
  </svg>
);

const BackIcon = () => (
  <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
    <path d="M7.5 2.5 L4 6 L7.5 9.5" />
  </svg>
);

const RefreshIcon = () => (
  <svg width="11" height="11" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.2" aria-hidden="true">
    <path d="M10.4 6 A4.4 4.4 0 1 1 9.1 2.9" />
    <path d="M9.3 0.7 L9.3 3.1 L6.9 3.1" />
  </svg>
);

export const networkLabel = (key) => (WALLET_NETWORKS.find((n) => n.key === key)?.label || String(key || '')).toUpperCase();

export const heroFigure = (wallet, portfolio) => {
  if (wallet === undefined) return '—';
  if (portfolio && portfolio.usdTotal != null) return formatUsd(portfolio.usdTotal);
  if (wallet && wallet.balance != null) return `${wallet.balance} ETH`;
  return wallet && wallet.address ? '— ETH' : 'NO WALLET';
};

export const RefreshButton = ({ onRefresh, refreshing }) => (
  <button className={`wal-refresh label-data${refreshing ? ' is-busy' : ''}`}
    onClick={() => { uiSound('tick'); onRefresh(); }} disabled={refreshing}
    aria-label={refreshing ? 'Reading… refresh balance' : 'Refresh balance'} title="Read everything again">
    <span className="wal-refresh-glyph"><RefreshIcon /></span>{refreshing ? 'READING…' : 'REFRESH'}
  </button>
);

export const BalanceHeader = ({ wallet, portfolio }) => {
  const addr = wallet && wallet.address;
  const bal = wallet && wallet.balance;
  const { copied, copy } = useCopyAddress(addr);
  const [netKey, setNetKey] = useState(null);
  useSettled((settled) => {
    networkStatus().then((s) => { if (!settled()) setNetKey(s.network.key); });
  }, []);

  const readOn = (wallet && wallet.network) || netKey;
  const usdTotal = portfolio ? portfolio.usdTotal : null;
  const change = portfolio ? portfolio.change24h : null;
  const hero = heroFigure(wallet, portfolio);

  return (
    <div className="wal-head">
      <div className="wal-head-total">
        <span className="wal-head-bal">{hero}</span>
        {usdTotal != null && change != null ? (
          <span className={`wal-head-chg label-data${change >= 0 ? ' up' : ' down'}`}>{formatPct(change)}</span>
        ) : null}
      </div>
      {usdTotal != null && bal != null ? (
        <span className="wal-head-native label-data">{trimEth(Number(bal))} ETH</span>
      ) : null}
      {wallet && wallet.network ? (
        <span className="wal-head-native label-data">READ ON {networkLabel(wallet.network)}</span>
      ) : null}
      {addr ? (
        <div className="wal-head-row">
          <button className="wal-head-addr" onClick={copy} title="Copy full address">
            {formatAddress(addr, { start: 10, end: 8 })}
            <span className="wal-copy-hint label-data">{copied ? 'COPIED' : 'COPY'}</span>
          </button>
          <a className="wal-head-scan label-data" href={explorerAddressUrl(readOn, addr)}
            target="_blank" rel="noreferrer" title="Every transaction this wallet ever made">
            HISTORY ↗
          </a>
        </div>
      ) : null}
    </div>
  );
};

const ActionButton = ({ label, icon, onClick, disabled }) => (
  <button className="wal-action cham" onClick={() => { uiSound('open'); onClick(); }} disabled={disabled}>
    <span className="wal-action-in cham-in">
      <span className="wal-action-ico">{icon}</span>
      <span className="wal-action-lbl label-data">{label}</span>
    </span>
  </button>
);

export const HomeScreen = ({ identity, hasWallet, onNav, lp = false }) => (
  <div className="wal-actions">
    {identity.kind === 'me' ? (
      <ActionButton label="SEND" icon={<SendIcon />} disabled={!hasWallet} onClick={() => onNav('send')} />
    ) : null}
    <ActionButton label="RECEIVE" icon={<ReceiveIcon />} disabled={!hasWallet} onClick={() => onNav('receive')} />
    {lp ? null : <ActionButton label="SETTINGS" icon={<SettingsIcon />} onClick={() => onNav('settings')} />}
  </div>
);

const TokenRow = ({ row }) => (
  <li className="wal-tok cham">
    <div className="wal-tok-in cham-in">
      <div className="wal-tok-l">
        <span className="wal-tok-sym label-data">{row.symbol}</span>
        <span className="wal-tok-bal">{formatTokenAmount(row.balance)}</span>
      </div>
      <div className="wal-tok-r">
        <span className="wal-tok-usd">{formatUsd(row.usd)}</span>
        <span className="wal-tok-px">
          {formatPrice(row.priceUsd)}
          {row.change24h != null ? (
            <span className={`wal-tok-chg${row.change24h >= 0 ? ' up' : ' down'}`}>{formatPct(row.change24h)}</span>
          ) : null}
        </span>
      </div>
    </div>
  </li>
);

export const TokenList = ({ portfolio }) => {
  if (!portfolio || !portfolio.rows || portfolio.rows.length === 0) return null;
  return (
    <ul className="wal-toks" aria-label="Token holdings">
      {portfolio.rows.map((r) => <TokenRow key={r.symbol} row={r} />)}
    </ul>
  );
};

export const LayerHeader = ({ title, onBack }) => (
  <div className="wal-layerbar">
    <button className="wal-back" onClick={() => { uiSound('close'); onBack(); }} aria-label="Back">
      <BackIcon /><span className="label-data">BACK</span>
    </button>
    <span className="wal-layer-title label-data">{title}</span>
  </div>
);

export const ReceiveLayer = ({ wallet }) => {
  const addr = wallet && wallet.address;
  const { copied, copy } = useCopyAddress(addr);
  if (!addr) return <EmptyState title="NO WALLET ADDRESS YET." />;
  return (
    <section className="wal-sec wal-recv">
      <p className="wal-note">Your address. Send only ETH and supported EVM assets to it.</p>
      <WalletQr value={addr} size={148} label={`Address ${addr}`} />
      <div className="wal-recv-box cham"><span className="wal-recv-addr cham-in">{addr}</span></div>
      <button className="wal-btn" onClick={copy}>{copied ? 'COPIED' : 'COPY ADDRESS'}</button>
    </section>
  );
};
