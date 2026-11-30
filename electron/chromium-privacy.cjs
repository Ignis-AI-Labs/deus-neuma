// chromium-privacy.cjs — zero-telemetry Chromium command-line floor for Electron.
//
// Chromium ships with background phoning-home enabled by default: component updates,
// Safe Browsing pings, autofill server metadata, optimization hints, domain reliability
// beacons, mDNS/DIAL media-router discovery, and WebRTC non-proxied UDP IP leaks.
// None of those belong in a sovereign desktop shell.
//
// Call applyChromiumPrivacy(app) BEFORE app.whenReady() so Chromium parses every
// switch before initializing its network service.

/** Switches appended with no value before app.whenReady(). */
const CHROMIUM_PRIVACY_SWITCHES = Object.freeze([
  'disable-background-networking',
  'disable-component-update',
  'disable-sync',
  'disable-default-apps',
  'disable-domain-reliability',
  'disable-client-side-phishing-detection',
  'disable-breakpad',
  'no-pings',
  'metrics-recording-only',
]);

/** Key/value switches appended before app.whenReady(). */
const CHROMIUM_PRIVACY_VALUES = Object.freeze({
  'force-webrtc-ip-handling-policy': 'disable_non_proxied_udp',
});

/** Chromium features explicitly disabled to stop silent outbound probes. */
const DISABLED_FEATURES = Object.freeze([
  'AutofillServerCommunication',
  'OptimizationHints',
  'MediaRouter',
  'DialMediaRouteProvider',
  'SafeBrowsingEnhancedProtection',
  'Translate',
  'InterestFeedContentSuggestions',
  'CalculateNativeWinOcclusion',
]);

/**
 * Pure — build the CLI arg array for headless Chromium spawns (doc-press, card-tool)
 * so every embedded browser shares the same zero-telemetry floor as Electron.
 * @returns {string[]}
 */
const headlessPrivacyArgs = () => [
  ...CHROMIUM_PRIVACY_SWITCHES.map((s) => `--${s}`),
  ...Object.entries(CHROMIUM_PRIVACY_VALUES).map(([k, v]) => `--${k}=${v}`),
  `--disable-features=${DISABLED_FEATURES.join(',')}`,
];

/**
 * Apply all Chromium privacy switches to an Electron app instance.
 * Must run synchronously BEFORE app.whenReady(). impure — mutates app.commandLine.
 * @param {{ commandLine?: { appendSwitch: Function, getSwitchValue?: Function } }} app
 */
const applyChromiumPrivacy = (app) => {
  const cmd = app?.commandLine;
  if (!cmd || typeof cmd.appendSwitch !== 'function') return;
  for (const sw of CHROMIUM_PRIVACY_SWITCHES) cmd.appendSwitch(sw);
  for (const [key, val] of Object.entries(CHROMIUM_PRIVACY_VALUES)) cmd.appendSwitch(key, val);
  const existing = typeof cmd.getSwitchValue === 'function' ? String(cmd.getSwitchValue('disable-features') || '').trim() : '';
  const merged = [...new Set([...existing.split(',').map((s) => s.trim()).filter(Boolean), ...DISABLED_FEATURES])];
  cmd.appendSwitch('disable-features', merged.join(','));
};

module.exports = {
  CHROMIUM_PRIVACY_SWITCHES,
  CHROMIUM_PRIVACY_VALUES,
  DISABLED_FEATURES,
  headlessPrivacyArgs,
  applyChromiumPrivacy,
};
