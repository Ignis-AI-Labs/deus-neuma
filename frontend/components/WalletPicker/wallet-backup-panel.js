// wallet-backup-panel — the recovery-phrase screen a new wallet shows once:
// the words, a copy, and a backup FILE locked by a password. The file and its
// password together bring the wallet back on any computer (Import → restore
// from a backup file).
//
// A wallet with a password seals the file under that password. A key made for
// the person has no password they know, so they choose one for the file here.

import { uiSound } from '../../services/ui-sound.js';
import { encryptMnemonicToKeystore, exportDesktopKeystore } from '../../services/EmbeddedWallet.js';

export const BACKUP_PASSWORD_MIN = 12;
const HIDDEN_WORD = '••••••';
// shown words go back into hiding if the person walks away: long enough to copy 24 words by hand
const AUTO_HIDE_MS = 3 * 60_000;

/** pure — the backup file's name, dated so several backups never collide. */
export const backupFileName = (date = new Date()) =>
  `deus-neuma-wallet-backup-${date.toISOString().slice(0, 10)}-${date.getTime()}.json`;

/** pure — why a chosen backup password cannot be used, or null when it can. */
export const backupPasswordProblem = (password, confirm) => {
  if (String(password).length < BACKUP_PASSWORD_MIN) return `The backup password needs at least ${BACKUP_PASSWORD_MIN} characters.`;
  if (password !== confirm) return 'The two backup passwords do not match.';
  return null;
};

// impure — hand the browser a file to save.
const downloadTextFile = (filename, content) => {
  const blob = new Blob([content], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

/**
 * impure — render the recovery-phrase screen into the picker's panel.
 * On desktop (P6-10), `shown: true` and `mnemonic` is absent: the phrase was
 * already shown in Neuma's trusted window and never enters the renderer; the
 * user can re-open that trusted window or save an encrypted V3 backup file
 * directly from main. In browser mode, `mnemonic` is provided and rendered
 * behind a click-to-reveal veil.
 * @param {HTMLElement} panel
 * @param {{id?: string, address?: string, mnemonic?: string, shown?: boolean, password: ?string, onContinue: () => void}} options
 */
export const showRecoveryPhrase = (panel, { id = null, mnemonic = '', shown = false, password, onContinue }) => {
  const desktopShown = Boolean(shown) && !mnemonic;
  const words = desktopShown ? [] : String(mnemonic).split(' ');
  uiSound('open'); // the wallet exists now — reveal its recovery phrase
  const madeForMe = password === null;
  const node = (tag, attrs = {}, text = '') => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
    if (text) n.textContent = text;
    return n;
  };
  const header = node('div', { class: 'wallet-picker-header' });
  header.append(node('h2', { class: 'wallet-picker-title' }, 'Recovery Phrase'));
  const context = node('p', { class: 'wallet-picker-context' }, desktopShown
    ? (madeForMe
      ? 'Your key is made and kept by this computer, and its 24-word recovery phrase was shown in Neuma’s protected window so it never enters the page. You can show it again any time from the WALLET window.'
      : 'Your 24-word recovery phrase was shown in Neuma’s protected window so it never enters the page. Keep those words safe — they are the only way to recover this wallet if you forget your password.')
    : (madeForMe
      ? `Your key is made and kept by this computer — nothing to remember. These ${words.length} words are the only way to recover it on another machine, or if this computer's keychain is ever reset. You can show them again any time from the WALLET window.`
      : `Write down these ${words.length} words and keep them somewhere safe and private. They are the only way to recover this wallet if you forget your password.`));

  let grid = null;
  let wordTexts = [];
  let reveal = null;
  let revealBtn = null;
  if (!desktopShown) {
    // The words stay out of the page until the person shows them: someone may be watching the screen,
    // and a hidden word is not in the page text at all (a blur would still be there to copy or capture).
    grid = node('div', { class: 'wallet-picker-mnemonic is-hidden' });
    wordTexts = words.map((_, i) => {
      const text = document.createTextNode(HIDDEN_WORD);
      const word = node('span', { class: 'mnemonic-word' });
      word.append(node('span', { class: 'mnemonic-index' }, String(i + 1)), text);
      grid.append(word);
      return text;
    });
    reveal = node('div', { class: 'wallet-picker-reveal' });
    revealBtn = node('button', { class: 'wallet-picker-backup-btn', id: 'wp-reveal', type: 'button', 'aria-pressed': 'false' }, 'Show the words');
    reveal.append(revealBtn, node('span', { class: 'wallet-picker-reveal-hint' }, 'Hidden so no one nearby can read them.'));
  }

  const lede = node('p', { class: 'wallet-picker-backup-lede' },
    `Or save a backup file, locked with ${madeForMe ? 'a password you choose' : 'your wallet password'}. Keep the file and the password: together they bring this wallet back on any computer (Import Wallet → restore from a backup file).`);
  const fields = node('div', { class: 'wallet-picker-backup-fields' });
  if (madeForMe) {
    fields.append(
      node('input', { type: 'password', class: 'wallet-picker-password-input', id: 'wp-file-pass', placeholder: `Backup password (at least ${BACKUP_PASSWORD_MIN} characters)`, autocomplete: 'new-password' }),
      node('input', { type: 'password', class: 'wallet-picker-password-input', id: 'wp-file-confirm', placeholder: 'Type the backup password again', autocomplete: 'new-password' }));
  }
  const actions = node('div', { class: 'wallet-picker-backup-actions' });
  if (desktopShown) {
    actions.append(
      node('button', { class: 'wallet-picker-backup-btn', id: 'wp-reopen', type: 'button' }, 'Show words again'),
      node('button', { class: 'wallet-picker-backup-btn', id: 'wp-save', type: 'button' }, 'Save backup file'));
  } else {
    actions.append(
      node('button', { class: 'wallet-picker-backup-btn', id: 'wp-copy', type: 'button' }, 'Copy the words'),
      node('button', { class: 'wallet-picker-backup-btn', id: 'wp-save', type: 'button' }, 'Save backup file'));
  }
  const confirm = node('label', { class: 'wallet-picker-confirm-label' });
  confirm.append(node('input', { type: 'checkbox', id: 'wp-saved-check' }), document.createTextNode(' I have saved my recovery phrase or a backup file'));
  const proceed = node('button', { class: 'wallet-picker-submit', id: 'wp-continue', disabled: '' }, 'Continue');
  panel.replaceChildren(
    header,
    context,
    ...(reveal && grid ? [reveal, grid] : []),
    lede,
    ...(madeForMe ? [fields] : []),
    actions,
    node('div', { class: 'wallet-picker-note', id: 'wp-backup-msg', role: 'status' }),
    confirm,
    proceed,
  );
  if (madeForMe) {
    const later = node('button', { class: 'wallet-picker-create wallet-picker-restore', id: 'wp-later', type: 'button' });
    later.append(node('span', {}, 'Save it later'));
    panel.append(later);
  }

  const msgEl = panel.querySelector('#wp-backup-msg');
  const checkbox = panel.querySelector('#wp-saved-check');
  const continueBtn = panel.querySelector('#wp-continue');

  if (!desktopShown && revealBtn && grid) {
    let hideTimer = null;
    const setShown = (isShown) => {
      clearTimeout(hideTimer);
      wordTexts.forEach((text, i) => { text.textContent = isShown ? words[i] : HIDDEN_WORD; });
      grid.classList.toggle('is-hidden', !isShown);
      revealBtn.textContent = isShown ? 'Hide the words' : 'Show the words';
      revealBtn.setAttribute('aria-pressed', String(isShown));
      if (isShown) hideTimer = setTimeout(() => setShown(false), AUTO_HIDE_MS);
    };
    revealBtn.addEventListener('click', () => { uiSound('toggle'); setShown(grid.classList.contains('is-hidden')); });
    // minimized or switched away from: hidden again (switching to a notes app to type them in stays shown)
    const onVisibility = () => {
      if (!grid.isConnected) document.removeEventListener('visibilitychange', onVisibility);
      else if (document.hidden) setShown(false);
    };
    document.addEventListener('visibilitychange', onVisibility);

    panel.querySelector('#wp-copy').addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(mnemonic);
        uiSound('tick');
        msgEl.textContent = 'Copied to clipboard.';
      } catch {
        uiSound('deny');
        msgEl.textContent = 'Clipboard unavailable — select the words and copy manually.';
      }
    });
  } else {
    const reopenBtn = panel.querySelector('#wp-reopen');
    if (reopenBtn) reopenBtn.addEventListener('click', async () => {
      try {
        uiSound('open');
        if (madeForMe) await window.neuma.wallet.revealMade(id);
        else await window.neuma.wallet.reveal(id, password);
      } catch (err) {
        uiSound('deny');
        msgEl.textContent = err?.message || 'Could not reopen the recovery phrase window.';
      }
    });
  }

  const laterBtn = panel.querySelector('#wp-later');
  if (laterBtn) laterBtn.addEventListener('click', () => { uiSound('tick'); onContinue(); });

  const saveBtn = panel.querySelector('#wp-save');
  saveBtn.addEventListener('click', async () => {
    const filePassword = madeForMe ? panel.querySelector('#wp-file-pass').value : password;
    const problem = madeForMe ? backupPasswordProblem(filePassword, panel.querySelector('#wp-file-confirm').value) : null;
    if (problem) { uiSound('deny'); msgEl.textContent = problem; return; }
    saveBtn.disabled = true;
    const label = saveBtn.textContent;
    saveBtn.textContent = 'Locking the file…';
    try {
      if (desktopShown) {
        const res = await exportDesktopKeystore(id, madeForMe ? null : password, filePassword);
        if (res?.cancelled) {
          msgEl.textContent = 'Backup file save cancelled.';
          return;
        }
      } else {
        downloadTextFile(backupFileName(), await encryptMnemonicToKeystore(mnemonic, filePassword));
      }
      uiSound('activate');
      msgEl.textContent = madeForMe
        ? 'Backup file saved. It opens only with the backup password you just chose — keep both.'
        : 'Backup file saved. It opens with your wallet password.';
      checkbox.checked = true;
      continueBtn.disabled = false;
    } catch {
      uiSound('deny');
      msgEl.textContent = 'Could not create the backup file.';
    } finally {
      saveBtn.disabled = false;
      saveBtn.textContent = label;
    }
  });

  checkbox.addEventListener('change', () => {
    uiSound('toggle');
    continueBtn.disabled = !checkbox.checked;
  });
  continueBtn.addEventListener('click', () => onContinue());
};
