// WalletPicker — Modal: discovered wallets + the witness's Neuma wallets.
// Pure DOM construction throughout (Rule 8 — zero innerHTML / insertAdjacentHTML).
import './WalletPicker.css';
import './wallet-mnemonic.css';
import './wallet-confirm.css';
import { walletDiscovery } from '../../services/WalletDiscovery.js';
import { uiSound } from '../../services/ui-sound.js';
import { formatAddress } from '../../utils/format.js';
import { isElectron, connectViaBrowserBridge, applyBridgeSession } from '../../services/wallet-bridge-core.js';
import {
  isWalletUnlocked, getActiveWalletId, listWallets, canCreateWallet, MAX_WALLETS,
  createEmbeddedWallet, unlockEmbeddedWallet, tryRememberedUnlock, getEmbeddedProvider,
  importEmbeddedMnemonic, importEmbeddedWallet, importEmbeddedKeystore,
  canMakeKeyForMe, createWalletForMe,
} from '../../services/EmbeddedWallet.js';
import { showRecoveryPhrase } from './wallet-backup-panel.js';

const el = (tag, attrs = {}, text = '') => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === true) n.setAttribute(k, '');
    else if (v !== false && v != null) n.setAttribute(k, String(v));
  }
  if (text) n.textContent = text;
  return n;
};

const headerEl = (title, onClose) => {
  const header = el('div', { class: 'wallet-picker-header' });
  header.append(el('h2', { class: 'wallet-picker-title' }, title));
  if (onClose) {
    const closeBtn = el('button', { class: 'wallet-picker-close', type: 'button', 'aria-label': 'Close' }, '\u00d7');
    closeBtn.addEventListener('click', onClose);
    header.append(closeBtn);
  }
  return header;
};

const dividerEl = (label) => {
  const div = el('div', { class: 'wallet-picker-divider' });
  div.append(el('span', {}, label));
  return div;
};

/**
 * Show the wallet picker modal.
 * @param {string} [contextMessage] — Why the wallet is being requested
 * @returns {Promise<{ info, provider } | { bridged: true, address: string } | null>}
 */
export const showWalletPicker = (contextMessage) => new Promise((resolve) => {
  const providers = walletDiscovery.getProviders().filter((p) => !p.isEmbedded);
  const overlay = el('div', { class: 'wallet-picker-overlay' });
  const panel = el('div', { class: 'wallet-picker-panel' });
  overlay.append(panel);

  let bridgeAbort = null;
  const cancelBridge = () => { if (bridgeAbort) { bridgeAbort.abort(); bridgeAbort = null; } };
  const cleanup = () => { cancelBridge(); overlay.remove(); };
  const cancel = () => { uiSound('close'); cleanup(); resolve(null); };

  overlay.addEventListener('click', (e) => { if (e.target === overlay) cancel(); });

  const resolveWithEmbedded = () => {
    const provider = getEmbeddedProvider();
    walletDiscovery.setPreferred('neuma.embedded');
    uiSound('activate');
    cleanup();
    resolve({
      info: { uuid: 'neuma-embedded', name: 'Neuma Wallet', icon: '', rdns: 'neuma.embedded' },
      provider,
      isEmbedded: true,
    });
  };

  const showMnemonicBackup = (created, password) => {
    showRecoveryPhrase(panel, {
      id: created?.id,
      address: created?.address,
      mnemonic: created?.mnemonic,
      shown: created?.shown,
      password,
      onContinue: resolveWithEmbedded,
    });
  };

  const showPasswordFlow = (mode, walletId) => {
    const isCreate = mode === 'create';
    uiSound('open');

    const form = el('div', { class: 'wallet-picker-password' });
    const passwordInput = el('input', {
      type: 'password',
      class: 'wallet-picker-password-input',
      id: 'wp-password',
      placeholder: `Password${isCreate ? ' (min 12 characters)' : ''}`,
      autocomplete: isCreate ? 'new-password' : 'current-password',
    });
    form.append(passwordInput);

    let confirmInput = null;
    let rememberBox = null;
    if (isCreate) {
      confirmInput = el('input', {
        type: 'password',
        class: 'wallet-picker-password-input',
        id: 'wp-password-confirm',
        placeholder: 'Confirm password',
        autocomplete: 'new-password',
      });
      form.append(confirmInput);
    } else if (isElectron()) {
      const label = el('label', { class: 'wallet-picker-remember' });
      rememberBox = el('input', { type: 'checkbox', id: 'wp-remember', checked: true });
      label.append(rememberBox, document.createTextNode(' Remember this password on this machine'));
      form.append(label);
    }

    const errorEl = el('div', { class: 'wallet-picker-error', id: 'wp-error' });
    const submitBtn = el('button', { class: 'wallet-picker-submit', id: 'wp-submit', type: 'button' }, isCreate ? 'Create Wallet' : 'Unlock');
    form.append(errorEl, submitBtn);

    panel.replaceChildren(headerEl(isCreate ? 'Create Wallet' : 'Unlock Wallet', cancel), form);
    passwordInput.focus();

    const handleSubmit = async () => {
      const password = passwordInput.value;
      errorEl.textContent = '';
      if (isCreate) {
        if (password.length < 12) { uiSound('deny'); errorEl.textContent = 'Password must be at least 12 characters'; return; }
        if (password !== confirmInput.value) { uiSound('deny'); errorEl.textContent = 'Passwords do not match'; return; }
      }
      submitBtn.disabled = true;
      submitBtn.textContent = isCreate ? 'Creating...' : 'Unlocking...';
      try {
        if (isCreate) {
          const created = await createEmbeddedWallet(password);
          showMnemonicBackup(created, password);
        } else {
          const remember = rememberBox?.checked === true;
          await unlockEmbeddedWallet(walletId, password, { remember });
          resolveWithEmbedded();
        }
      } catch {
        uiSound('deny');
        errorEl.textContent = isCreate ? 'Failed to create wallet' : 'Wrong password';
        submitBtn.disabled = false;
        submitBtn.textContent = isCreate ? 'Create Wallet' : 'Unlock';
      }
    };

    submitBtn.addEventListener('click', handleSubmit);
    const handleEnter = (e) => { if (e.key === 'Enter') handleSubmit(); };
    passwordInput.addEventListener('keydown', handleEnter);
    if (confirmInput) confirmInput.addEventListener('keydown', handleEnter);
  };

  const showImportFlow = () => {
    uiSound('open');
    const context = el('p', { class: 'wallet-picker-context' },
      'Paste a recovery phrase or a private key from another wallet, and choose a password to protect it on this device.');
    const form = el('div', { class: 'wallet-picker-password' });
    const secretInput = el('textarea', {
      class: 'wallet-picker-password-input wallet-picker-phrase',
      id: 'wp-secret',
      rows: '3',
      placeholder: 'Recovery phrase, or 0x private key',
      autocomplete: 'off',
      spellcheck: 'false',
    });
    const passwordInput = el('input', {
      type: 'password',
      class: 'wallet-picker-password-input',
      id: 'wp-password',
      placeholder: 'Password (min 12 characters)',
      autocomplete: 'new-password',
    });
    const errorEl = el('div', { class: 'wallet-picker-error', id: 'wp-error' });
    const submitBtn = el('button', { class: 'wallet-picker-submit', id: 'wp-submit', type: 'button' }, 'Import');
    const footnote = el('p', { class: 'wallet-picker-footnote' });
    const keystoreLink = el('a', { href: '#', id: 'wp-keystore-link' }, 'restore from a backup file');
    footnote.append(document.createTextNode('Or '), keystoreLink);
    const fileInput = el('input', { type: 'file', id: 'wp-keystore-file', accept: 'application/json,.json', hidden: true });
    form.append(secretInput, passwordInput, errorEl, submitBtn, footnote, fileInput);

    panel.replaceChildren(headerEl('Import Wallet', cancel), context, form);
    secretInput.focus();

    const looksLikePrivateKey = (s) => /^(0x)?[0-9a-fA-F]{64}$/.test(s.replace(/\s+/g, ''));

    submitBtn.addEventListener('click', async () => {
      const raw = secretInput.value.trim();
      const password = passwordInput.value;
      errorEl.textContent = '';
      if (!raw) { uiSound('deny'); errorEl.textContent = 'Enter your recovery phrase or private key'; return; }
      if (password.length < 12) { uiSound('deny'); errorEl.textContent = 'Password must be at least 12 characters'; return; }
      submitBtn.disabled = true;
      submitBtn.textContent = 'Importing...';
      try {
        if (looksLikePrivateKey(raw)) {
          const key = raw.replace(/\s+/g, '');
          await importEmbeddedWallet(key.startsWith('0x') ? key : `0x${key}`, password);
        } else {
          await importEmbeddedMnemonic(raw.replace(/\s+/g, ' '), password);
        }
        resolveWithEmbedded();
      } catch {
        uiSound('deny');
        errorEl.textContent = 'Could not import — check your phrase or key';
        submitBtn.disabled = false;
        submitBtn.textContent = 'Import';
      }
    });

    keystoreLink.addEventListener('click', (e) => {
      e.preventDefault();
      uiSound('open');
      fileInput.click();
    });

    fileInput.addEventListener('change', async () => {
      const file = fileInput.files && fileInput.files[0];
      const password = passwordInput.value;
      errorEl.textContent = '';
      if (!file) return;
      if (password.length < 12) {
        uiSound('deny');
        errorEl.textContent = 'Type the backup file\'s password above first (at least 12 characters).';
        return;
      }
      submitBtn.disabled = true;
      submitBtn.textContent = 'Importing...';
      try {
        await importEmbeddedKeystore(await file.text(), password);
        resolveWithEmbedded();
      } catch {
        uiSound('deny');
        errorEl.textContent = 'Could not open the backup file — is the password right?';
        submitBtn.disabled = false;
        submitBtn.textContent = 'Import';
      }
    });
  };

  const runBridge = async () => {
    uiSound('open');
    cancelBridge();
    bridgeAbort = new AbortController();
    const statusEl = el('p', { class: 'wallet-picker-context', id: 'wp-bridge-status' },
      'Opening your browser… connect and approve there, then come back here.');
    panel.replaceChildren(headerEl('Connect with browser wallet', cancel), statusEl);

    try {
      const { token, address } = await connectViaBrowserBridge({
        signal: bridgeAbort.signal,
        onStatus: (s) => {
          if (s === 'waiting') statusEl.textContent = 'Waiting for you to connect in your browser…';
        },
      });
      bridgeAbort = null;
      const ctx = el('p', { class: 'wallet-picker-context' });
      const addrCode = el('code', { class: 'wallet-picker-address', id: 'wp-bridge-addr' }, address);
      ctx.append(document.createTextNode('Connected in your browser as'), el('br'), addrCode);
      const confirmBtn = el('button', { class: 'wallet-picker-submit', id: 'wp-bridge-confirm', type: 'button' }, 'Continue as this wallet');
      const cancelBtn = el('button', { class: 'wallet-picker-create wallet-picker-restore', id: 'wp-bridge-cancel', type: 'button' });
      cancelBtn.append(el('span', {}, 'Cancel'));
      panel.replaceChildren(headerEl('Confirm wallet', null), ctx, confirmBtn, cancelBtn);

      confirmBtn.addEventListener('click', () => {
        applyBridgeSession({ token, address });
        walletDiscovery.setPreferred('bridge.system-browser');
        uiSound('activate');
        cleanup();
        resolve({ bridged: true, address });
      });
      cancelBtn.addEventListener('click', () => { uiSound('close'); buildMainView(); });
    } catch (err) {
      if (err?.name === 'AbortError') return;
      bridgeAbort = null;
      uiSound('deny');
      statusEl.textContent = (err && err.message) || 'Could not connect — try again.';
      const backBtn = el('button', { class: 'wallet-picker-submit', id: 'wp-bridge-back', type: 'button' }, 'Back');
      backBtn.addEventListener('click', () => { uiSound('close'); buildMainView(); });
      panel.append(backBtn);
    }
  };

  const buildMainView = async () => {
    try {
      if (await tryRememberedUnlock()) {
        resolveWithEmbedded();
        return;
      }
    } catch { /* fall through to the picker */ }
    const wallets = await listWallets();
    const canForMe = canCreateWallet() && await canMakeKeyForMe();
    const nodes = [headerEl('Connect Identity', cancel)];

    if (contextMessage) nodes.push(el('p', { class: 'wallet-picker-context' }, contextMessage));

    if (providers.length > 0) {
      const list = el('div', { class: 'wallet-picker-list' });
      for (const chosen of providers) {
        const btn = el('button', { class: 'wallet-picker-item', type: 'button' });
        const iconWrap = el('div', { class: 'wallet-picker-icon' });
        if (chosen.info.icon && /^data:image\//.test(chosen.info.icon)) {
          iconWrap.append(el('img', { src: chosen.info.icon, alt: chosen.info.name }));
        } else {
          iconWrap.append(el('span', { class: 'wallet-picker-icon-fallback' }, '\u2b22'));
        }
        btn.append(iconWrap, el('span', { class: 'wallet-picker-name' }, chosen.info.name));
        btn.addEventListener('click', () => {
          walletDiscovery.setPreferred(chosen.info.rdns);
          uiSound('activate');
          cleanup();
          resolve(chosen);
        });
        list.append(btn);
      }
      nodes.push(list, dividerEl('or'));
    }

    if (isElectron()) {
      const bridgeBtn = el('button', { class: 'wallet-picker-create wallet-picker-bridge', id: 'wp-bridge', type: 'button' });
      bridgeBtn.append(el('span', {}, 'Connect with browser wallet'));
      bridgeBtn.addEventListener('click', () => runBridge());
      nodes.push(bridgeBtn);
    }

    if (canCreateWallet()) {
      if (canForMe) {
        const forMeBtn = el('button', { class: 'wallet-picker-create wallet-picker-forme', id: 'wp-forme', type: 'button' });
        const note = el('small', { class: 'wallet-picker-forme-note' }, 'One click. This computer keeps it — no password to remember.');
        forMeBtn.append(el('span', {}, 'Make a key for me'), note);
        forMeBtn.addEventListener('click', async () => {
          forMeBtn.disabled = true;
          try {
            const created = await createWalletForMe();
            showMnemonicBackup(created, null);
          } catch (error) {
            uiSound('deny');
            forMeBtn.disabled = false;
            note.textContent = error.message || 'The key could not be made.';
          }
        });
        nodes.push(forMeBtn);
      }
      const createBtn = el('button', { class: 'wallet-picker-create', id: 'wp-create', type: 'button' });
      createBtn.append(el('span', {}, 'Create New Wallet'));
      createBtn.addEventListener('click', () => showPasswordFlow('create'));
      const importBtn = el('button', { class: 'wallet-picker-create wallet-picker-restore', id: 'wp-import', type: 'button' });
      importBtn.append(el('span', {}, 'Import existing wallet'));
      importBtn.addEventListener('click', () => showImportFlow());
      nodes.push(createBtn, importBtn);
    } else {
      nodes.push(el('p', { class: 'wallet-picker-note' }, `Wallet limit reached (${MAX_WALLETS}). Remove one to add another.`));
    }

    if (wallets.length) {
      nodes.push(dividerEl('your wallets'));
      for (const w of wallets) {
        const btn = el('button', { class: 'wallet-picker-item wallet-picker-embedded', 'data-wallet-id': w.id, type: 'button' });
        const iconWrap = el('div', { class: 'wallet-picker-icon' });
        iconWrap.append(el('span', { class: 'wallet-picker-icon-fallback' }, '\u25c6'));
        const info = el('div', { class: 'wallet-picker-item-info' });
        info.append(
          el('span', { class: 'wallet-picker-name' }, 'Neuma Wallet'),
          el('span', { class: 'wallet-picker-address' }, formatAddress(w.address)),
        );
        btn.append(iconWrap, info);
        btn.addEventListener('click', () => {
          if (isWalletUnlocked() && w.id === getActiveWalletId()) resolveWithEmbedded();
          else showPasswordFlow('unlock', w.id);
        });
        nodes.push(btn);
      }
    }

    if (!providers.length && !wallets.length && !isElectron()) {
      const foot = el('p', { class: 'wallet-picker-footnote' });
      foot.append(
        document.createTextNode('Or '),
        el('a', { href: 'https://rabby.io', target: '_blank', rel: 'noopener noreferrer' }, 'install a wallet extension'),
      );
      nodes.push(foot);
    }

    panel.replaceChildren(...nodes);
  };

  panel.append(el('p', { class: 'wallet-picker-empty label-data' }, 'Loading…'));
  document.body.appendChild(overlay);
  uiSound('open');
  buildMainView();
});
