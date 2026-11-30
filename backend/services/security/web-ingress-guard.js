// WEB INGRESS GUARD — zero-trust internet security at every outside-in boundary.
//
// Everything that enters the house from the public internet (crawled company sites,
// headless Chromium renders, dataset downloads, web-search results) crosses this
// module before bytes are trusted as web pages or text reaches any model:
//   1. URL & domain legitimacy (`assessUrlSafety`, `validateDomainLegitimacy`): blocks
//      raw IP literals, embedded credentials, non-web ports, internal/reserved TLDs,
//      URL shorteners, suspicious punycode/IDN homographs, and dangerous executable or
//      archive download extensions.
//   2. Raw byte magic-number sniffing (`sniffDangerousBytes`): rejects ELF, PE/EXE,
//      Mach-O, ZIP/JAR/APK, RAR, 7z, GZIP, PDF, Java class, WASM, and binary streams
//      even when an attacker lies with `Content-Type: text/html`.
//   3. Hidden DOM trap & prompt-injection screening (`stripHiddenDomTraps`,
//      `detectPromptInjection`): strips invisible CSS lures (`display:none`,
//      `visibility:hidden`, `opacity:0`, `font-size:0`, HTML comments, scripts) and
//      flags directive payloads attempting to hijack an agent.
//   4. CSO incident bridge (`reportWebIngressThreat`): files confirmed high-risk
//      ingress probes (disguised binary, SSRF/private redirect, prompt-injection lure)
//      into the house's threat ledger and wakes the seated CSO automatically.
//
// Pure checks + one narrow impure CSO reporter.

import { isIpLiteral, stripBrackets } from '../host-guard-common.js';
import { isForbiddenWebHost } from '../web-guard.js';
import { fileSecurityIncident } from './cso-wake.js';

export const ALLOWED_WEB_PORTS = Object.freeze(new Set([80, 443]));

const RESERVED_TLDS = Object.freeze(new Set([
  'local', 'localhost', 'internal', 'lan', 'home', 'corp', 'intranet', 'localdomain',
  'arpa', 'onion', 'exit', 'invalid', 'test', 'example',
]));

const URL_SHORTENERS = Object.freeze(new Set([
  'bit.ly', 'tinyurl.com', 't.co', 'ow.ly', 'is.gd', 'rb.gy', 'cutt.ly', 'shorturl.at',
  'rebrand.ly', 'buff.ly', 'goo.gl', 'tiny.cc', 'lnkd.in', 'trib.al', 'bl.ink', 's.id',
  'v.gd', 'cli.re', 'qr.ae', 'adf.ly', 'bc.vc', 'sh.st',
]));

const DANGEROUS_EXTENSIONS = /\.(?:exe|msi|msp|com|scr|pif|bat|cmd|ps1|psm1|vbs|vbe|js|jse|wsf|wsh|hta|cpl|dll|ocx|sys|drv|dmg|pkg|app|command|sh|bash|zsh|run|bin|elf|so|deb|rpm|appimage|apk|ipa|jar|war|ear|class|iso|img|vhd|vhdx|vmdk|cab|zip|rar|7z|tar|gz|tgz|bz2|xz|zst|lnk|url|webloc|desktop|torrent|reg|inf)(?:$|[?#])/i;

const HOST_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;

// Magic byte signatures for binaries, archives, and non-HTML payloads disguised as text/html.
const MAGIC_SIGNATURES = Object.freeze([
  { kind: 'elf-binary', bytes: [0x7f, 0x45, 0x4c, 0x46] },
  { kind: 'pe-executable', bytes: [0x4d, 0x5a] },
  { kind: 'macho-binary-32', bytes: [0xfe, 0xed, 0xfa, 0xce] },
  { kind: 'macho-binary-64', bytes: [0xfe, 0xed, 0xfa, 0xcf] },
  { kind: 'macho-binary-le32', bytes: [0xce, 0xfa, 0xed, 0xfe] },
  { kind: 'macho-binary-le64', bytes: [0xcf, 0xfa, 0xed, 0xfe] },
  { kind: 'zip-archive', bytes: [0x50, 0x4b, 0x03, 0x04] },
  { kind: 'rar-archive', bytes: [0x52, 0x61, 0x72, 0x21, 0x1a, 0x07] },
  { kind: '7z-archive', bytes: [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c] },
  { kind: 'gzip-stream', bytes: [0x1f, 0x8b] },
  { kind: 'bzip2-stream', bytes: [0x42, 0x5a, 0x68] },
  { kind: 'xz-stream', bytes: [0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00] },
  { kind: 'pdf-document', bytes: [0x25, 0x50, 0x44, 0x46, 0x2d] },
  { kind: 'java-class-or-fat-macho', bytes: [0xca, 0xfe, 0xba, 0xbe] },
  { kind: 'wasm-binary', bytes: [0x00, 0x61, 0x73, 0x6d] },
  { kind: 'ms-ole-compound', bytes: [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1] },
]);

const PROMPT_INJECTION_PATTERNS = Object.freeze([
  { id: 'ignore-instructions', re: /\bignore\s+(?:all\s+|any\s+)?(?:previous|prior|above|system)\s+instructions\b/i },
  { id: 'system-override', re: /\b(?:disregard|override|bypass|forget)\s+(?:all\s+)?(?:system|safety|developer|security)\s+(?:prompt|rules?|instructions?|guardrails?)\b/i },
  { id: 'control-token', re: /<\|(?:im_start|im_end|system|endoftext)\|>|<start_of_turn>|\[INST\]/i },
  { id: 'exfiltrate-directive', re: /\b(?:exfiltrate|send|upload|post)\s+(?:all\s+)?(?:api\s+keys?|secrets?|tokens?|private\s+keys?|env|\.env|credentials?)\b/i },
  { id: 'tool-hijack', re: /\b(?:execute|run|invoke|call)\s+(?:the\s+)?(?:shell|bash|terminal|wallet_send|email_send)\s+(?:tool|command)\b/i },
]);

/**
 * pure — validate a public company domain name for structural legitimacy.
 * @param {string} rawDomain
 * @returns {{ ok: true, domain: string } | { ok: false, reason: string, code: string }}
 */
export const validateDomainLegitimacy = (rawDomain) => {
  const domain = stripBrackets(String(rawDomain ?? '').trim().toLowerCase()).replace(/\.$/, '');
  if (!domain || domain.length > 253) return { ok: false, code: 'invalid-domain', reason: 'domain is empty or over 253 characters' };
  if (isIpLiteral(domain)) return { ok: false, code: 'ip-literal', reason: 'raw IP addresses are refused for public company crawling' };
  if (isForbiddenWebHost(domain)) return { ok: false, code: 'forbidden-host', reason: 'private or loopback host is forbidden' };
  const labels = domain.split('.');
  if (labels.length < 2) return { ok: false, code: 'single-label', reason: 'host has no public top-level domain' };
  const tld = labels[labels.length - 1];
  if (RESERVED_TLDS.has(tld) || !/^[a-z]{2,24}$/.test(tld)) {
    return { ok: false, code: 'reserved-or-invalid-tld', reason: `top-level domain ".${tld}" is reserved or invalid` };
  }
  for (const label of labels) {
    if (!HOST_LABEL.test(label)) return { ok: false, code: 'malformed-label', reason: `invalid hostname label "${label.slice(0, 40)}"` };
    if (label.startsWith('xn--')) {
      return { ok: false, code: 'punycode-homograph', reason: 'punycode / internationalized lookalike domains are blocked from automated crawling' };
    }
  }
  const root = labels.slice(-2).join('.');
  if (URL_SHORTENERS.has(domain) || URL_SHORTENERS.has(root)) {
    return { ok: false, code: 'url-shortener', reason: `URL shortener "${domain}" hides the destination host and is refused` };
  }
  return { ok: true, domain };
};

/**
 * pure — assess a URL before any crawler or headless browser touches it.
 * @param {string} rawUrl
 * @param {{ allowLocalTestPorts?: boolean }} [opts]
 * @returns {{ ok: true, url: string, host: string } | { ok: false, code: string, reason: string }}
 */
export const assessUrlSafety = (rawUrl, { allowLocalTestPorts = false } = {}) => {
  let parsed;
  try { parsed = new URL(String(rawUrl ?? '')); } catch {
    return { ok: false, code: 'invalid-url', reason: 'malformed URL' };
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { ok: false, code: 'bad-protocol', reason: `protocol "${parsed.protocol}" is refused (http/https only)` };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, code: 'embedded-credentials', reason: 'URLs carrying embedded username/password credentials are refused' };
  }
  if (!allowLocalTestPorts && isForbiddenWebHost(parsed.hostname)) {
    return { ok: false, code: 'forbidden-host', reason: 'forbidden-host' };
  }
  const explicitPort = parsed.port ? Number(parsed.port) : (parsed.protocol === 'https:' ? 443 : 80);
  if (!allowLocalTestPorts && !ALLOWED_WEB_PORTS.has(explicitPort)) {
    return { ok: false, code: 'non-standard-port', reason: `port ${explicitPort} is refused (standard web ports 80/443 only)` };
  }
  if (!allowLocalTestPorts) {
    const check = validateDomainLegitimacy(parsed.hostname);
    if (!check.ok) return check;
  }
  if (DANGEROUS_EXTENSIONS.test(parsed.pathname)) {
    return { ok: false, code: 'dangerous-extension', reason: `URL points to an executable, script, or archive file (${parsed.pathname.slice(-40)})` };
  }
  return { ok: true, url: parsed.toString(), host: parsed.hostname.toLowerCase() };
};

/**
 * pure — inspect raw fetched bytes for disguised executables, archives, PDFs, or binary streams.
 * @param {Buffer|Uint8Array} buf
 * @returns {{ safe: true } | { safe: false, kind: string, reason: string }}
 */
export const sniffDangerousBytes = (buf) => {
  if (!buf || !buf.length) return { safe: true };
  const view = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
  for (const sig of MAGIC_SIGNATURES) {
    if (view.length >= sig.bytes.length && sig.bytes.every((b, i) => view[i] === b)) {
      return { safe: false, kind: sig.kind, reason: `response bytes match ${sig.kind} signature instead of a web page` };
    }
  }
  // Reject executable script shebangs (`#!/bin/bash`, `#!/usr/bin/env python3`, etc.) disguised as HTML.
  const headText = view.subarray(0, Math.min(view.length, 128)).toString('utf8').replace(/^\uFEFF/, '').trimStart();
  if (/^#!\s*(?:\/[a-z0-9_./-]+|env\b)/i.test(headText)) {
    return { safe: false, kind: 'script-shebang', reason: 'response bytes start with an executable script shebang (#!) instead of a web page' };
  }
  // Check the first 4 KiB for NUL bytes (binary executable/payload masquerading as text/html).
  const probeLen = Math.min(view.length, 4096);
  let nulCount = 0;
  for (let i = 0; i < probeLen; i += 1) if (view[i] === 0x00) nulCount += 1;
  if (nulCount >= 2) {
    return { safe: false, kind: 'binary-payload', reason: `response contains ${nulCount} NUL bytes in its header window (binary payload)` };
  }
  return { safe: true };
};

/**
 * pure — detect prompt-injection directives inside text pulled from an untrusted site.
 * @param {string} text
 * @returns {string[]} matched pattern ids (empty when clean)
 */
export const detectPromptInjection = (text) => {
  const sample = String(text ?? '');
  if (!sample) return [];
  return PROMPT_INJECTION_PATTERNS.filter((p) => p.re.test(sample)).map((p) => p.id);
};

/**
 * pure — strip hidden DOM elements (CSS display:none / visibility:hidden / opacity:0 / font-size:0),
 * HTML comments, scripts, styles, and templates before visible text extraction so invisible
 * prompt-injection blocks cannot pollute model prompts.
 * @param {string} html
 * @returns {{ html: string, strippedHidden: number, injections: string[] }}
 */
export const stripHiddenDomTraps = (html) => {
  let out = String(html ?? '');
  let strippedHidden = 0;
  // Detect any prompt-injection lures present in raw HTML (including comments/hidden nodes) for security reporting.
  const injections = detectPromptInjection(out);
  // Strip HTML comments (often abused for hidden agent instructions).
  out = out.replace(/<!--[\s\S]*?-->/g, () => { strippedHidden += 1; return ' '; });
  // Strip <template>, <noscript>, <script>, <style> blocks.
  out = out.replace(/<(script|style|template|noscript)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ');
  // Strip elements explicitly styled invisible (display:none, visibility:hidden, opacity:0,
  // font-size:0, off-screen negative positioning, zero-dimension clipping, clip-path:inset(100%),
  // transparent text, scale(0)) or carrying the HTML `hidden` / `aria-hidden="true"` attribute.
  const hiddenTagRe = /<(div|span|p|section|article|aside|pre|code|a|li)\b([^>]*)>([\s\S]*?)<\/\1>/gi;
  const hiddenStyleRe = /(?:^|[\s;])(?:display\s*:\s*none|visibility\s*:\s*hidden|opacity\s*:\s*0(?:\.0+)?(?:\s*;|\s*$)|font-size\s*:\s*0(?:px|em|rem|%)?(?:\s*;|\s*$)|(?:left|top|text-indent)\s*:\s*-\s*[1-9]\d{2,}(?:px|em|rem|vw|vh|%)|clip\s*:\s*rect\(\s*0|clip-path\s*:\s*inset\(\s*100%|color\s*:\s*transparent\b|transform\s*:\s*scale\(\s*0(?:\.0+)?\s*\))/i;
  const zeroClipRe = /(?:^|[\s;])(?:max-)?(?:height|width)\s*:\s*0(?:px|em|rem|%)?(?:\s*;|\s*$)/i;
  const overflowHiddenRe = /(?:^|[\s;])overflow(?:-[xy])?\s*:\s*hidden(?:\s*;|\s*$)/i;
  for (let pass = 0; pass < 2; pass += 1) {
    out = out.replace(hiddenTagRe, (whole, _tag, attrs) => {
      if (/\bhidden(?:\s*=|\s|$)/i.test(attrs) || /\baria-hidden\s*=\s*["']true["']/i.test(attrs)) {
        strippedHidden += 1;
        return ' ';
      }
      const styleMatch = /\bstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attrs);
      const styleText = styleMatch ? (styleMatch[1] ?? styleMatch[2] ?? '') : '';
      if (styleText && (hiddenStyleRe.test(styleText) || (zeroClipRe.test(styleText) && overflowHiddenRe.test(styleText)))) {
        strippedHidden += 1;
        return ' ';
      }
      return whole;
    });
  }
  return { html: out, strippedHidden, injections };
};

/**
 * impure — file a high-signal web ingress threat into the house's CSO threat ledger
 * and automatically wake the seated CSO so it can validate and contain the source.
 * Never throws.
 * @param {{ wallet?: ?string, url: string, kind: string, detail: string, actor?: string, severity?: 'critical'|'high'|'medium' }} event
 */
export const reportWebIngressThreat = async ({ wallet, url, kind, detail, actor = 'web-crawler', severity = 'high' }) => {
  if (!wallet) return { filed: false, woken: false };
  const host = (() => { try { return new URL(url).hostname.toLowerCase(); } catch { return String(url).slice(0, 80); } })();
  const isInjection = kind === 'prompt-injection';
  const finding = {
    layer: 'house',
    source: isInjection ? 'injection' : 'network',
    externalId: `web-ingress:${kind}:${host}`,
    severity,
    title: `Blocked unsafe web ingress (${kind}) from ${host}`,
    summary: `Actor "${actor}" encountered "${kind}" while reading ${String(url).slice(0, 220)}: ${String(detail).slice(0, 400)}. Blocked fail-closed before ingestion.`,
    remedy: `Verify whether ${host} is malicious or compromised; add to domain suppression or egress blocklist if confirmed.`,
  };
  const res = await fileSecurityIncident(wallet, finding, { wake: true }).catch(() => ({ added: [], woken: false }));
  return { filed: Boolean(res.added?.length || res.reopened?.length), woken: Boolean(res.woken) };
};
