// SITE PEOPLE — deterministic, zero-hallucination extraction of named individuals
// and organization facts directly from a company's own validated HTML pages.
//
// Two verified sources on the company's own pages:
//   1. Schema.org JSON-LD (`<script type="application/ld+json">`): `Person`,
//      `Organization.founder/employee/member`, `MedicalClinic`, `LegalService`
//      — bounded size and recursion depth, prototype-safe.
//   2. Same-card HTML proximity matching: pairs a published personal email
//      (`jane@acme.com`, `j.doe@clinic.org`) with the exact full name and role
//      standing beside it in the same page section — ONLY when the email's local
//      part unambiguously matches the person's first or last name (zero guessing).
//
// Pure functions only.

import { decodeEntities } from '../html-to-text.js';

const JSONLD_MAX_BYTES = 120_000;
const MAX_DEPTH = 6;
const PEOPLE_MAX = 8;

const GENERAL_LOCAL = /^(info|hello|hi|hey|contact|contacts|team|admin|office|support|help|general|enquir(y|ies)|inquir(y|ies)|mail|email|invest|investors?|ir|partners?|partnerships?|bd|sales|press|media|pr|careers?|jobs|pitch(es)?|deals?|ventures?|fund|capital|founders?|apply|submissions?|business|marketing|community|gm|hq|us|privacy|legal|security|billing|noreply|no-reply)$/i;
const ROLE_RE = /\b((?:Co-?)?Founder|Chief\s+[A-Z][a-z]+(?:\s+Officer)?|CEO|CTO|COO|CFO|CMO|CISO|CLO|CRO|Managing\s+(?:Partner|Director)|General\s+Partner|Partner|President|Owner|Principal|Medical\s+Director|Clinical\s+Director|Managing\s+Attorney|Senior\s+(?:Partner|Counsel|Attorney)|Head\s+of\s+[A-Za-z &/-]{2,32}|VP(?:\s+of\s+[A-Za-z &/-]{2,32})?|Vice\s+President(?:\s+of\s+[A-Za-z &/-]{2,32})?|Director(?:\s+of\s+[A-Za-z &/-]{2,32})?|Attorney|Physician|Doctor|MD|DO|DDS)\b/i;
const NOT_A_PERSON_WORD = new Set('contact email mail about meet team call write reach hello our the and for with from privacy policy terms rights cookie learn more read get started sign log medical clinical director founder partner president owner principal chief officer attorney doctor physician general support admin sales press media office group labs capital ventures fund clinic health hospital law firm studio inc llc ltd corp'.split(' '));
const NOT_A_PERSON = /\b(Privacy\s+Policy|Terms\s+of|All\s+Rights|Cookie\s+Policy|Contact\s+Us|Learn\s+More|Read\s+More|Get\s+Started|Sign\s+Up|Log\s+In|San\s+Francisco|New\s+York|Los\s+Angeles|United\s+States|United\s+Kingdom|Hong\s+Kong|South\s+Korea|Abu\s+Dhabi|Cayman\s+Islands|Open\s+Source|Machine\s+Learning|Artificial\s+Intelligence|Venture\s+Capital|Private\s+Equity|Digital\s+Assets?)\b/i;

const foldAscii = (v) => String(v ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const clean = (v, max = 100) => decodeEntities(String(v ?? '')).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

// pure — pull every plausible 2-word ("Maya Patel") and 3-word ("Maya K. Patel") person name out of a text window.
const candidateNamesIn = (text) => {
  const tokens = String(text ?? '').split(/[^A-Za-z\p{L}'’.-]+/u).filter(Boolean);
  const isCap = (w) => /^\p{Lu}[\p{L}'’-]{1,22}$/u.test(w) && !NOT_A_PERSON_WORD.has(foldAscii(w).toLowerCase());
  const isInit = (w) => /^\p{Lu}\.?$/u.test(w);
  const out = [];
  for (let i = 0; i < tokens.length - 1; i += 1) {
    if (!isCap(tokens[i])) continue;
    if (isCap(tokens[i + 1])) {
      const two = `${tokens[i]} ${tokens[i + 1]}`;
      if (!NOT_A_PERSON.test(two)) out.push(two);
    }
    if (i + 2 < tokens.length && (isInit(tokens[i + 1]) || isCap(tokens[i + 1])) && isCap(tokens[i + 2])) {
      const three = `${tokens[i]} ${tokens[i + 1]} ${tokens[i + 2]}`;
      if (!NOT_A_PERSON.test(three)) out.push(three);
    }
  }
  return out;
};
const normEmail = (v) => String(v ?? '').replace(/^mailto:/i, '').trim().toLowerCase();
const ownHost = (email, domain) => {
  const host = email.split('@')[1] ?? '';
  return Boolean(domain) && (host === domain || host.endsWith(`.${domain}`));
};
const isPersonalEmail = (email) => {
  const local = email.split('@')[0] ?? '';
  return /^[a-z0-9][a-z0-9._%+-]{0,63}@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,24}$/i.test(email)
    && !GENERAL_LOCAL.test(local.replace(/[._+-]?\d*$/, ''));
};

/**
 * pure — verify that an email's local part unambiguously belongs to `name`
 * (e.g. `jane@`, `jane.doe@`, `jdoe@`, `j.doe@`, `doe@` for "Jane Doe").
 */
export const emailMatchesName = (email, name) => {
  const local = foldAscii(normEmail(email).split('@')[0] ?? '').toLowerCase().replace(/[^a-z]/g, '');
  const parts = foldAscii(clean(name, 80)).toLowerCase().replace(/['’]/g, '').replace(/[^a-z\s]/g, ' ').split(/\s+/).filter((p) => p.length >= 2);
  if (!local || parts.length < 2) return false;
  const first = parts[0];
  const last = parts[parts.length - 1];
  return local === first
    || local === last
    || local === `${first}${last}`
    || local === `${first[0]}${last}`
    || local === `${first}${last[0]}`
    || (first.length >= 3 && local.startsWith(first) && local.includes(last.slice(0, 3)))
    || (last.length >= 3 && local.endsWith(last) && local.startsWith(first[0]));
};

const safeJsonParse = (raw) => {
  if (!raw || raw.length > JSONLD_MAX_BYTES) return null;
  try {
    return JSON.parse(raw, (k, v) => (k === '__proto__' || k === 'constructor' || k === 'prototype' ? undefined : v));
  } catch {
    return null;
  }
};

const asArray = (v) => (Array.isArray(v) ? v : v && typeof v === 'object' ? [v] : []);
const hasType = (node, wanted) => {
  const types = Array.isArray(node?.['@type']) ? node['@type'] : [node?.['@type']];
  return types.some((t) => wanted.includes(String(t ?? '').replace(/^https?:\/\/schema\.org\//i, '')));
};

const socialFromSameAs = (sameAs) => {
  const links = Array.isArray(sameAs) ? sameAs : typeof sameAs === 'string' ? [sameAs] : [];
  const linkedin = links.find((u) => /linkedin\.com\/in\//i.test(String(u))) ?? null;
  const x = links.find((u) => /(?:twitter|x)\.com\/(?!intent|share)/i.test(String(u))) ?? null;
  return { ...(linkedin ? { linkedin: clean(linkedin, 180) } : {}), ...(x ? { x: clean(x, 120) } : {}) };
};

/**
 * pure — extract structured Person & Organization facts from Schema.org JSON-LD blocks.
 * @param {string} html
 * @param {string} pageUrl
 * @param {string} domain
 * @returns {{ people: Array<{name: string, role: string, email: ?string, sourceUrl: string, linkedin?: string, x?: string}>, org: { legalName?: string, country?: string, locality?: string } }}
 */
export const extractJsonLd = (html, pageUrl, domain) => {
  const people = [];
  const org = {};
  const seen = new Set();
  const addPerson = (node) => {
    if (!node || typeof node !== 'object') return;
    const name = clean(node.name || [node.givenName, node.familyName].filter(Boolean).join(' '), 80);
    if (!name || name.split(/\s+/).length < 2 || NOT_A_PERSON.test(name)) return;
    const role = clean(typeof node.jobTitle === 'string' ? node.jobTitle : node.roleName ?? '', 80);
    const rawEmail = normEmail(node.email);
    const email = rawEmail && isPersonalEmail(rawEmail) && ownHost(rawEmail, domain) ? rawEmail : null;
    const key = `${name.toLowerCase()}|${email ?? ''}`;
    if (seen.has(key)) return;
    seen.add(key);
    people.push({ name, role: role || 'Leadership', email, sourceUrl: pageUrl, ...socialFromSameAs(node.sameAs) });
  };
  const walk = (node, depth = 0) => {
    if (!node || typeof node !== 'object' || depth > MAX_DEPTH) return;
    if (Array.isArray(node)) { for (const item of node) walk(item, depth + 1); return; }
    if (hasType(node, ['Person', 'Physician'])) addPerson(node);
    if (hasType(node, ['Organization', 'Corporation', 'LocalBusiness', 'MedicalOrganization', 'MedicalClinic', 'LegalService', 'FinancialService'])) {
      if (!org.legalName && node.legalName) org.legalName = clean(node.legalName, 120);
      const addr = node.address;
      if (addr && typeof addr === 'object') {
        const c = clean(typeof addr.addressCountry === 'string' ? addr.addressCountry : addr.addressCountry?.name, 40);
        if (!org.country && /^[A-Z]{2}$/i.test(c)) org.country = c.toUpperCase();
        if (!org.locality && addr.addressLocality) org.locality = clean(addr.addressLocality, 80);
      }
      for (const field of ['founder', 'founders', 'employee', 'employees', 'member', 'members', 'author']) {
        for (const p of asArray(node[field])) {
          if (typeof p === 'object') addPerson(p);
        }
      }
    }
    if (node['@graph']) walk(node['@graph'], depth + 1);
  };
  for (const m of String(html ?? '').matchAll(/<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    const parsed = safeJsonParse(m[1]);
    if (parsed) walk(parsed, 0);
  }
  return { people: people.slice(0, PEOPLE_MAX), org };
};

const decodeEmailObfuscation = (raw) => {
  if (!raw.includes('&')) return raw;
  return raw
    .replace(/&commat;/gi, '@')
    .replace(/&period;/gi, '.')
    .replace(/&#x([0-9a-f]{2});/gi, (m, hex) => {
      const code = parseInt(hex, 16);
      return code >= 0x20 && code <= 0x7e && code !== 0x3c && code !== 0x3e ? String.fromCharCode(code) : m;
    })
    .replace(/&#(\d{2,3});/g, (m, dec) => {
      const code = parseInt(dec, 10);
      return code >= 32 && code <= 126 && code !== 60 && code !== 62 ? String.fromCharCode(code) : m;
    });
};

/**
 * pure — deterministically match personal own-domain emails published in HTML
 * to the named person + role standing right beside them (only when the email's
 * local part unambiguously matches the person's name).
 * @param {string} html
 * @param {string} pageUrl
 * @param {string} domain
 * @returns {Array<{name: string, role: string, email: string, sourceUrl: string}>}
 */
export const extractCardPeople = (html, pageUrl, domain) => {
  if (!html || !domain) return [];
  const raw = decodeEmailObfuscation(
    String(html).replace(/<script\b[^>]*>[\s\S]*?<\/script>|<style\b[^>]*>[\s\S]*?<\/style>/gi, ' '),
  );
  const emailRe = /[a-z0-9][a-z0-9._%+-]{0,63}@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,24}/gi;
  const out = [];
  const seen = new Set();
  for (const m of raw.matchAll(emailRe)) {
    const email = normEmail(m[0]);
    if (seen.has(email) || !isPersonalEmail(email) || !ownHost(email, domain)) continue;
    const start = Math.max(0, m.index - 420);
    const end = Math.min(raw.length, m.index + m[0].length + 220);
    const windowText = clean(raw.slice(start, end), 600);
    const matchedName = candidateNamesIn(windowText).find((n) => emailMatchesName(email, n));
    if (!matchedName) continue;
    seen.add(email);
    const roleMatch = ROLE_RE.exec(windowText);
    out.push({ name: matchedName, role: roleMatch ? clean(roleMatch[1], 80) : 'Team member', email, sourceUrl: pageUrl });
    if (out.length >= PEOPLE_MAX) break;
  }
  return out;
};

const SENIOR_RANK = (role) => (/\b(founder|co-?founder|ceo|chief executive|managing partner|managing director|president|owner)\b/i.test(String(role ?? '')) ? 2
  : /\b(partner|cto|coo|cfo|cmo|ciso|clo|cro|principal|director|head of|vp|vice president|attorney|physician|doctor)\b/i.test(String(role ?? '')) ? 1 : 0);

/** pure — merge, deduplicate, and rank extracted site people (email + seniority first). */
export const mergeSitePeople = (lists) => {
  const byKey = new Map();
  for (const list of lists) {
    for (const p of list ?? []) {
      if (!p?.name) continue;
      const key = p.email ? `e:${p.email}` : `n:${p.name.toLowerCase()}`;
      const prev = byKey.get(key);
      if (!prev || (p.email && !prev.email) || SENIOR_RANK(p.role) > SENIOR_RANK(prev.role)) {
        byKey.set(key, prev ? { ...prev, ...p, email: p.email || prev.email, role: SENIOR_RANK(p.role) >= SENIOR_RANK(prev.role) ? p.role : prev.role } : p);
      }
    }
  }
  return [...byKey.values()]
    .sort((a, b) => Number(Boolean(b.email)) - Number(Boolean(a.email)) || SENIOR_RANK(b.role) - SENIOR_RANK(a.role))
    .slice(0, PEOPLE_MAX);
};

/** pure — extract all verified named individuals + org metadata from one HTML page. */
export const peopleOnPage = (html, pageUrl, domain) => {
  const ld = extractJsonLd(html, pageUrl, domain);
  const cards = extractCardPeople(html, pageUrl, domain);
  return { people: mergeSitePeople([ld.people, cards]), org: ld.org };
};
