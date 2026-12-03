// clipboard-guard.js — after the desk copies a wallet address, check that the
// clipboard still holds it. A clipboard hijacker swaps a copied address for
// its own within a moment; the paste then pays the thief.
//
// The check is the desktop shell's (window.neuma.clipboardCheck): it answers
// "same", or the DIFFERENT address of the same chain it found — never any
// other clipboard content. A browser tab has no shell and no check; there the
// guard does nothing rather than ask the page for clipboard-read.
//
// A swap is reported to the house's threat ledger, which raises the card.

import { reportClipboardSwap } from './cso-client.js';

// A hijacker answers a copy in milliseconds; the second look catches a slow one.
const LOOK_AFTER_MS = Object.freeze([400, 1500]);
const RECENT_COPY_WINDOW_MS = 15_000;

const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
let copyGeneration = 0;
let lastCopied = null;

/**
 * Watch one copied address. A newer copy cancels older in-flight checks so
 * rapidly copying two legitimate addresses never files a false hijacker alert.
 * Resolves to the swapped-in address when the clipboard was changed, else null.
 * @param {string} copied the address the desk just put on the clipboard
 * @param {{check?: Function, report?: Function, lookAfterMs?: number[]}} [opts]
 * @returns {Promise<?string>}
 */
// impure
export const guardCopiedAddress = async (copied, {
  check = typeof window !== 'undefined' ? window.neuma?.clipboardCheck : undefined,
  report = reportClipboardSwap,
  lookAfterMs = LOOK_AFTER_MS,
} = {}) => {
  if (!copied) return null;
  lastCopied = { address: String(copied).trim(), at: Date.now() };
  if (typeof check !== 'function') return null;
  const gen = ++copyGeneration;
  let waited = 0;
  for (const at of lookAfterMs) {
    await sleep(at - waited);
    if (gen !== copyGeneration) return null;
    waited = at;
    const verdict = await check(copied);
    if (gen !== copyGeneration) return null;
    if (verdict && !verdict.same && verdict.found) {
      await report({ copied, found: verdict.found });
      return verdict.found;
    }
  }
  return null;
};

/**
 * Check a pasted recipient address against a very recent in-app copy.
 * Returns a warning string if the pasted 0x address differs from an address
 * copied inside Neuma within RECENT_COPY_WINDOW_MS, else null.
 * @param {string} pasted
 * @returns {?string}
 */
export const checkPastedAddress = (pasted) => {
  if (!lastCopied || Date.now() - lastCopied.at > RECENT_COPY_WINDOW_MS) return null;
  const trimmed = String(pasted || '').trim();
  if (!/^0x[0-9a-fA-F]{40}$/.test(trimmed)) return null;
  if (!/^0x[0-9a-fA-F]{40}$/.test(lastCopied.address)) return null;
  if (trimmed.toLowerCase() === lastCopied.address.toLowerCase()) return null;
  return `Pasted address differs from the address you just copied in Neuma (${lastCopied.address.slice(0, 10)}…). Verify the recipient before sending.`;
};
