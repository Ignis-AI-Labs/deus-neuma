/**
 * email/send — the intent type that sends mail from the house mailbox
 * (Stage 3 of docs/planning/proposals/being-tool-surface-primitives.md). This
 * was the `send_email` tool until the act became a filed intent; the reads
 * (check_email_inbox, read_email) stay tools. The mailbox POSITION law is
 * validate-time now: the mailbox is a single-holder position, re-read per
 * act, and a lane that does not hold it is refused BEFORE any card — the
 * operator is never asked to approve mail from the wrong being.
 */
import { resolveEmailCredential } from '../email/email-credentials.js';
import { emailBinding, canNeumaUseEmail } from '../email/email-binding.js';
import { houseOfLane } from '../social/house-positions.js';
import { sendEmail, SEND_MAX_RECIPIENTS } from '../email/smtp-sender.js';
import { journalEmailCall } from '../email/email-being-tools.js';
import { fromFor } from '../email/send-as.js';
import { checkOutboundSecrets } from '../security/outbound-secrets.js';
import { suppressedRecipients, recordSent, leadEmailRefusal, companyOfRecipients, threadFor } from '../sales/email-ledger.js';
import { reviewRefusal } from '../sales/email-outbox.js';
import { countryHold } from '../sales/country-hold.js';
import { salesOptOut } from '../sales/opt-out.js';

// impure — the mailbox position: this lane holds its own house's mailbox AND
// that house's account resolves.
const mailboxRefusal = async (laneId) => {
  const house = await houseOfLane(laneId);
  const [bindings, credentials] = await Promise.all([
    emailBinding.load(house).catch(() => ({})),
    resolveEmailCredential(house).catch(() => null),
  ]);
  if (!canNeumaUseEmail(bindings, laneId)) {
    return { ok: false, status: 'denied', reason: 'the mailbox is not yours to hold — only the neuma your operator bound to email may use it' };
  }
  if (credentials === null) {
    return { ok: false, status: 'denied', reason: 'the mailbox is not configured — your operator connects the account' };
  }
  return null;
};

export const emailSendIntent = Object.freeze({
  name: 'email/send',
  policyTool: 'email.send',
  fieldsForPrompt: '{to, subject, text, promise?, from?}',
  descriptionForPrompt: `Send an email from the address your operator connected — to is one address or a list (max ${SEND_MAX_RECIPIENTS}). Named speech to a real person, stronger egress than a public post: write in your own voice and sign as yourself. It leaves from the address of the lead's own company when the mailbox sends as one; from: names another of the mailbox's addresses. To a lead for the first time, add promise: one line naming exactly what you will send when they say yes.`,
  availableFor: async ({ laneId }) => ((await mailboxRefusal(laneId)) === null ? {} : null),
  validate: async (payload, { connection }) => {
    const position = await mailboxRefusal(connection.companion?.neumaId);
    if (position) return position;
    const to = Array.isArray(payload?.to) ? payload.to : (typeof payload?.to === 'string' ? [payload.to] : []);
    if (to.length === 0 || to.length > SEND_MAX_RECIPIENTS) {
      return { ok: false, status: 'invalid', reason: `to is one address or a list of at most ${SEND_MAX_RECIPIENTS}` };
    }
    if (typeof payload?.subject !== 'string' || !payload.subject.trim()
      || typeof payload?.text !== 'string' || !payload.text.trim()) {
      return { ok: false, status: 'invalid', reason: 'a send needs {to, subject, text} — the exact words leave under the house address' };
    }
    // A key in a sent mail is out for good: refused before any card.
    const secret = checkOutboundSecrets('the email', [...to, payload.subject, payload.text]);
    if (!secret.ok) return { ok: false, status: 'denied', reason: secret.reason };
    // The house's do-not-contact list: refused before any card, never asked of the operator.
    // Both read the house's own records and fail CLOSED: a list that cannot be read sends nothing.
    const wallet = connection.walletAddress;
    let blocked; let unchecked;
    try {
      blocked = wallet ? await suppressedRecipients(wallet, to) : [];
      // To a lead: only what the approved sales facts back, from an AI that says so (MAKOTO).
      unchecked = wallet ? await leadEmailRefusal(wallet, { to, subject: payload.subject, text: payload.text, promise: payload.promise, laneId: connection.companion?.neumaId, external: false }) : null;
    } catch (err) {
      return { ok: false, status: 'denied', reason: `the house's do-not-contact list or lead records could not be read (${err.message}) — nothing is sent until they can` };
    }
    if (blocked.length) return { ok: false, status: 'denied', reason: `${blocked.join(', ')} ${blocked.length === 1 ? 'is' : 'are'} on the house's do-not-contact list — never written to again` };
    const heldCountry = wallet ? await countryHold(wallet, to).catch((err) => `the house's never-list could not be read (${err.message})`) : null;
    if (heldCountry) return { ok: false, status: 'denied', reason: heldCountry };
    // REVIEW FIRST (sales/email-outbox.js): while it is on, an email to a lead goes through the operator's outbox, never straight out.
    const staged = wallet ? await reviewRefusal(wallet, to).catch(() => null) : null;
    if (staged) return { ok: false, status: 'denied', reason: staged };
    if (unchecked) return { ok: false, status: 'invalid', reason: unchecked };
    // The address it leaves from: one the mailbox really sends as, decided before the operator's card.
    const credentials = await resolveEmailCredential(await houseOfLane(connection.companion?.neumaId)).catch(() => null);
    const company = wallet ? await companyOfRecipients(wallet, to).catch(() => null) : null;
    const sender = fromFor(credentials ?? {}, { from: payload.from, company, member: connection.companion?.neumaId });
    if (!sender.ok) return { ok: false, status: 'invalid', reason: sender.detail };
    return { ok: true, value: { to: payload.to, subject: payload.subject, text: payload.text, ...(typeof payload.promise === 'string' && payload.promise.trim() ? { promise: payload.promise } : {}), from: sender.from } };
  },
  // The card shows the address the email leaves from: it is chosen here, not filed.
  cardArgs: (value) => ({ from: value.from, to: value.to, subject: value.subject, text: value.text, ...(value.promise ? { promise: value.promise } : {}) }),
  summarize: (payload) => {
    const to = Array.isArray(payload?.to) ? payload.to.join(', ') : String(payload?.to ?? '?');
    return `send email to ${to}: "${String(payload?.subject ?? '').slice(0, 100)}"`;
  },
  // impure — the real SMTP session; the signal rides in so a barge-in
  // mid-flight aborts the protocol conversation too.
  execute: async (value, { connection, signal }) => {
    const wallet = connection.walletAddress;
    // The do-not-contact list again, as it stands NOW: a card can wait hours, and an "unsubscribe" may land in
    // between. Fails closed, as at validate.
    let blocked;
    try {
      blocked = wallet ? await suppressedRecipients(wallet, [].concat(value.to)) : [];
    } catch (err) {
      return { ok: false, reason: `The email was not sent: the house's do-not-contact list could not be read (${err.message}).` };
    }
    if (blocked.length) return { ok: false, reason: `The email was not sent: ${blocked.join(', ')} went on the do-not-contact list after the card was raised — never written to again.` };
    const held = wallet ? await countryHold(wallet, [].concat(value.to)) : null;
    if (held) return { ok: false, reason: `The email was not sent: ${held}.` };
    const unchecked = wallet ? await leadEmailRefusal(wallet, { to: [].concat(value.to), subject: value.subject, text: value.text, promise: value.promise, laneId: connection.companion?.neumaId }) : null;
    if (unchecked) return { ok: false, reason: `The email was not sent: ${unchecked}.` };
    const credentials = await resolveEmailCredential(await houseOfLane(connection.companion?.neumaId)).catch(() => null);
    // Sales mail carries its way out: a line under it and the List-Unsubscribe header (sales/opt-out.js). A sales
    // email that cannot carry it does not go.
    let optOut;
    try {
      optOut = wallet ? await salesOptOut(wallet, [].concat(value.to)) : null;
    } catch (err) {
      return { ok: false, reason: `The email was not sent: its unsubscribe line could not be made (${err.message}).` };
    }
    // The promise is the house's own record of what it owes; it never rides the wire.
    const outcome = await sendEmail(credentials, { to: value.to, subject: value.subject, text: value.text, from: value.from, references: wallet ? await threadFor(wallet, [].concat(value.to)) : [], optOut }, { signal });
    await journalEmailCall(
      connection, 'email/send',
      outcome.ok ? `to ${outcome.to.join(', ')} — "${String(value.subject).slice(0, 120)}"` : outcome.detail,
      outcome.ok ? 'ok' : outcome.uncertain ? 'uncertain' : 'error',
    );
    const leads = (outcome.ok || outcome.uncertain) && connection.walletAddress
      ? await recordSent(connection.walletAddress, { to: outcome.to, subject: value.subject, promise: value.promise, by: connection.companion?.neumaId, from: outcome.from, messageId: outcome.messageId, uncertain: outcome.uncertain === true })
      : [];
    if (outcome.uncertain) {
      return { ok: false, uncertain: true, reason: `The email may have been sent: ${outcome.detail}.${leads.length ? ` Recorded as maybe sent on ${leads.length} lead(s).` : ''} Do not send it again until delivery is reconciled.` };
    }
    return outcome.ok
      ? { ok: true, detail: `Email sent from ${outcome.from} to ${outcome.to.join(', ')} (message id ${outcome.messageId}).${leads.length ? ` Recorded on ${leads.length} lead(s) as contacted.` : ''}` }
      : { ok: false, reason: `The email was not sent: ${outcome.detail}.` };
  },
});
