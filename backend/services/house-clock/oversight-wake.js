// CROSS-AGENT OVERSIGHT WAKE — automatic CSO (security) & CLO (legal) validator wakes.
//
// When any agent runs concurrently in the house (CRM discovery, outreach, social posting,
// fundraising, invoicing, downloads, wallet sends, LP ops, skill installs), actions that
// touch security or legal subjects automatically wake the seated CSO and/or CLO through
// the house clock so they can validate in real time without blocking the acting agent.
//
// Pure rule classification (`oversightSubjectsFor`) + fire-and-forget dispatcher
// (`notifyOversightSeats`). Never wakes a seat for its own actions (no self-wake loops),
// and respects each office's 5-minute per-(house, ref) cooldown.

import { wakeCso } from '../security/cso-wake.js';
import { csoDesignation } from '../security/cso-designation.js';
import { wakeClo } from '../legal/clo-wake.js';

const SECURITY_INTENT_RULES = Object.freeze([
  { match: (t) => t === 'web/download' || t === 'web/fetch', subject: 'external-web-ingress', severity: 'medium', label: 'External web download/fetch' },
  { match: (t) => t === 'wallet/send' || t.startsWith('lp/'), subject: 'capital-custody', severity: 'high', label: 'Wallet or LP capital movement' },
  { match: (t) => t === 'social/connect' || t === 'linkedin/connect', subject: 'channel-credentials', severity: 'high', label: 'External channel credential binding' },
  { match: (t) => t === 'sales/gather', subject: 'external-lead-discovery', severity: 'medium', label: 'External lead source ingestion' },
  { match: (t) => t.startsWith('skills/') || t === 'system/install', subject: 'code-and-skill-supply-chain', severity: 'high', label: 'Skill or package installation' },
  { match: (t) => t.startsWith('security/'), subject: 'security-posture-change', severity: 'high', label: 'Security posture change' },
]);

const LEGAL_INTENT_RULES = Object.freeze([
  { match: (t) => t === 'sales/campaign' || t === 'sales/segment' || t === 'sales/facts', subject: 'commercial-claims-and-targeting', severity: 'medium', label: 'Sales campaign, audience, or claims sheet change' },
  { match: (t) => t === 'sales/draft-email' || t === 'email/send', subject: 'outbound-commercial-email', severity: 'medium', label: 'Outbound commercial email compliance' },
  { match: (t) => t.startsWith('raise/'), subject: 'securities-and-fundraising', severity: 'high', label: 'Fundraising / securities compliance (Reg D 506(b))' },
  { match: (t) => t.startsWith('invoices/') || t === 'deals/close', subject: 'commerce-tax-and-terms', severity: 'medium', label: 'Invoicing, tax, or customer contract terms' },
  { match: (t) => t === 'social/post' || t === 'social/reply', subject: 'public-marketing-claims', severity: 'medium', label: 'Public marketing post or reply' },
  { match: (t) => t === 'sales/never-list' || t.startsWith('legal/'), subject: 'legal-policy-and-sanctions', severity: 'high', label: 'Sanctions / never-list or legal policy action' },
]);

const REGULATED_MARKET_RE = /\b(medical|clinic|hospital|doctor|physician|health|hipaa|pharma|patient|legal|law firm|attorney|securities|sec|fund|vc|raise|bank|banking|lending|credit|insurance|npi-registry|sec-edgar)\b/i;

/**
 * pure — classify which oversight seat(s) (`security` / `legal`) oversee a concurrent agent's act.
 * @param {{ intentType: string, payload?: object }} act
 * @returns {Array<{ office: 'security'|'legal', subject: string, severity: string, label: string }>}
 */
export const oversightSubjectsFor = ({ intentType, payload = null } = {}) => {
  const type = String(intentType ?? '').trim().toLowerCase();
  if (!type) return [];
  const hits = [];
  for (const rule of SECURITY_INTENT_RULES) {
    if (rule.match(type)) {
      hits.push({ office: 'security', subject: rule.subject, severity: rule.severity, label: rule.label });
      break;
    }
  }
  let legalHit = null;
  for (const rule of LEGAL_INTENT_RULES) {
    if (rule.match(type)) {
      legalHit = { office: 'legal', subject: rule.subject, severity: rule.severity, label: rule.label };
      break;
    }
  }
  // Regulated-market lead discovery (healthcare/NPI, financial/SEC, legal) also requires CLO oversight.
  if (!legalHit && type === 'sales/gather') {
    const raw = JSON.stringify({ source: payload?.source, words: payload?.words, keywords: payload?.keywords, industries: payload?.industries, taxonomy: payload?.taxonomy });
    if (REGULATED_MARKET_RE.test(raw)) {
      legalHit = { office: 'legal', subject: 'regulated-market-outreach', severity: 'medium', label: 'Regulated-market lead discovery (healthcare/finance/legal)' };
    }
  }
  if (legalHit) hits.push(legalHit);
  return hits;
};

/**
 * impure — notify seated CSO and/or CLO validators about a concurrent agent's action.
 * Fire-and-forget, never throws, never wakes a seat for its own actions.
 * @param {{ wallet?: ?string, intentType: string, payload?: object, actorLaneId?: ?string, summary?: string, nowMs?: number }} event
 * @returns {Promise<Array<{ office: 'security'|'legal', subject: string, woken: boolean, seat?: string, reason?: string }>>}
 */
export const notifyOversightSeats = async ({ wallet, intentType, payload = null, actorLaneId = null, summary = '', nowMs = Date.now() } = {}) => {
  if (!wallet) return [];
  const subjects = oversightSubjectsFor({ intentType, payload });
  if (!subjects.length) return [];
  const results = [];
  for (const hit of subjects) {
    const ref = `oversight:${hit.office}:${hit.subject}:${actorLaneId || 'agent'}`;
    const title = `${hit.label} by ${actorLaneId || 'an agent'} (${intentType})`;
    const detail = {
      oversight: true,
      subject: hit.subject,
      intentType,
      actor: actorLaneId || 'unknown',
      summary: String(summary || '').slice(0, 240),
    };
    if (hit.office === 'security') {
      const officer = await csoDesignation.getOfficer(wallet).catch(() => null);
      if (officer?.laneId && actorLaneId && officer.laneId === actorLaneId) {
        results.push({ office: 'security', subject: hit.subject, woken: false, reason: 'self-action' });
        continue;
      }
      const res = await wakeCso(wallet, { ref, severity: hit.severity, title, detail, nowMs }).catch(() => ({ woken: false, reason: 'error' }));
      results.push({ office: 'security', subject: hit.subject, ...res });
    } else {
      const res = await wakeClo(wallet, { ref, severity: hit.severity, title, actor: actorLaneId, detail, nowMs }).catch(() => ({ woken: false, reason: 'error' }));
      results.push({ office: 'legal', subject: hit.subject, ...res });
    }
  }
  return results;
};
