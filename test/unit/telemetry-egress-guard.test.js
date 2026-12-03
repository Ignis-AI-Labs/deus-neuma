// Rule-0 tests for Track A & Track B telemetry/egress sovereignty modules.
// Zero mocks: exercises real chromium-privacy, egress-guard, connection-switches (temp disk),
// telemetry-classifier, and egress-control directly.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { describe, test, expect, afterAll } from 'vitest';
import { classifyOutboundRow, summarizeThirdPartyEgress } from '../../backend/services/network/telemetry-classifier.js';
import { buildBlockRecipes, controlUserProcess } from '../../backend/services/network/egress-control.js';

const require = createRequire(import.meta.url);
const { CHROMIUM_PRIVACY_SWITCHES, DISABLED_FEATURES, applyChromiumPrivacy, headlessPrivacyArgs } = require('../../electron/chromium-privacy.cjs');
const { isEgressAllowed, isPrivateNonLoopback } = require('../../electron/egress-guard.cjs');

let tmpDir = null;
afterAll(async () => {
  if (tmpDir) await fs.rm(tmpDir, { recursive: true, force: true });
});

describe('Electron Chromium privacy floor', () => {
  test('applyChromiumPrivacy appends every required zero-telemetry switch and merges disable-features', () => {
    const switches = new Map();
    const fakeApp = {
      commandLine: {
        appendSwitch: (k, v) => switches.set(k, v ?? true),
        getSwitchValue: (k) => (switches.has(k) ? String(switches.get(k)) : ''),
      },
    };
    fakeApp.commandLine.appendSwitch('disable-features', 'CustomFeature');
    applyChromiumPrivacy(fakeApp);
    for (const sw of CHROMIUM_PRIVACY_SWITCHES) expect(switches.get(sw)).toBe(true);
    expect(switches.get('force-webrtc-ip-handling-policy')).toBe('disable_non_proxied_udp');
    const disabled = String(switches.get('disable-features')).split(',');
    expect(disabled).toContain('CustomFeature');
    for (const f of DISABLED_FEATURES) expect(disabled).toContain(f);
    expect(headlessPrivacyArgs()).toContain('--disable-background-networking');
  });
});

describe('Electron webRequest egress wall', () => {
  test('defaultSession allows loopback/local schemes and blocks all internet hosts', () => {
    expect(isEgressAllowed('default', 'http://127.0.0.1:3333/api/v1/health')).toBe(true);
    expect(isEgressAllowed('default', 'ws://localhost:3333/ws')).toBe(true);
    expect(isEgressAllowed('default', 'file:///app/index.html')).toBe(true);
    expect(isEgressAllowed('default', 'https://telemetry.google.com/ping')).toBe(false);
    expect(isEgressAllowed('default', 'http://192.168.1.1/admin')).toBe(false);
  });

  test('ComfyUI workbench allows loopback/blob/data only and blocks third-party custom-node beacons', () => {
    expect(isEgressAllowed('workbench', 'http://127.0.0.1:8188/prompt')).toBe(true);
    expect(isEgressAllowed('workbench', 'blob:http://127.0.0.1:8188/abc')).toBe(true);
    expect(isEgressAllowed('workbench', 'https://analytics.custom-node.io/track')).toBe(false);
    expect(isEgressAllowed('workbench', 'file:///etc/passwd')).toBe(false);
  });

  test('dev-browser allows public HTTPS while blocking cloud metadata and RFC1918 LAN targets', () => {
    expect(isEgressAllowed('dev-browser', 'https://docs.python.org/')).toBe(true);
    expect(isEgressAllowed('dev-browser', 'http://169.254.169.254/latest/meta-data/')).toBe(false);
    expect(isEgressAllowed('dev-browser', 'http://10.0.0.1/router')).toBe(false);
    expect(isEgressAllowed('dev-browser', 'http://192.168.1.50/nas')).toBe(false);
    expect(isPrivateNonLoopback('127.0.0.1')).toBe(false);
    expect(isPrivateNonLoopback('169.254.169.254')).toBe(true);
  });
});

describe('Air-Gap mode (setAllConnectionsOff)', () => {
  test('atomically turns every switched connection OFF on real disk', async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'neuma-airgap-test-'));
    const prev = process.env.NEUMA_DATA_ROOT;
    process.env.NEUMA_DATA_ROOT = tmpDir;
    try {
      const sw = await import('../../backend/services/connections/connection-switches.js');
      await sw.setConnection('security-watch', true);
      await sw.setConnection('market-prices', true);
      expect(sw.isConnectionOn('security-watch')).toBe(true);
      expect(sw.isConnectionOn('market-prices')).toBe(true);
      const res = await sw.setAllConnectionsOff();
      expect(res.turnedOff).toEqual(expect.arrayContaining(['security-watch', 'market-prices']));
      expect(sw.isConnectionOn('security-watch')).toBe(false);
      expect(sw.isConnectionOn('market-prices')).toBe(false);
    } finally {
      if (prev === undefined) delete process.env.NEUMA_DATA_ROOT; else process.env.NEUMA_DATA_ROOT = prev;
    }
  });
});

describe('Telemetry classifier & egress block recipes', () => {
  test('distinguishes platform switches, telemetry daemons, silencable third-party apps, and core services', () => {
    const plat = classifyOutboundRow({ ours: true, process: 'node', place: 'internet', bytesSent: 200 });
    expect(plat.category).toBe('platform-switch');
    const daemon = classifyOutboundRow({ ours: false, process: 'whoopsie', place: 'internet', bytesSent: 512 });
    expect(daemon.category).toBe('telemetry-daemon');
    expect(daemon.canSilenceWithoutStopping).toBe(true);
    const chrome = classifyOutboundRow({ ours: false, process: 'chrome', place: 'internet', bytesSent: 2 * 1024 * 1024 });
    expect(chrome.category).toBe('third-party-silencable');
    expect(chrome.risk).toBe('high');
    const summary = summarizeThirdPartyEgress([
      { ours: true, process: 'node', address: '1.1.1.1', port: 443, proto: 'tcp', place: 'internet', bytesSent: 100, bytesReceived: 200 },
      { ours: false, process: 'whoopsie', address: '91.189.91.48', port: 443, proto: 'tcp', place: 'internet', bytesSent: 512, bytesReceived: 128 },
    ]);
    expect(summary.telemetryDaemonCount).toBe(1);
    expect(summary.thirdPartyExternalCount).toBe(1);
    expect(summary.totalBytesSent).toBe(612);
  });

  test('buildBlockRecipes produces reversible nft/firewalld/hosts commands and refuses loopback/bad input', () => {
    const ok = buildBlockRecipes({ ip: '198.51.100.77', port: 443, proto: 'tcp', process: 'whoopsie', hostname: 'telemetry.example.com' });
    expect(ok.ok).toBe(true);
    expect(ok.nft.apply).toContain('ip daddr 198.51.100.77 tcp dport 443 reject');
    expect(ok.nft.rollback).toContain('nft delete table inet neuma_egress');
    expect(ok.firewalld.apply).toContain('198.51.100.77');
    expect(ok.hosts.apply).toContain('telemetry.example.com');
    expect(buildBlockRecipes({ ip: '127.0.0.1' }).ok).toBe(false);
    expect(buildBlockRecipes({ ip: 'not-an-ip' }).ok).toBe(false);
  });

  test('controlUserProcess absolutely refuses signaling Neuma itself or ancestors', async () => {
    const selfRes = await controlUserProcess({ pid: process.pid, action: 'pause' });
    expect(selfRes.ok).toBe(false);
    expect(selfRes.error).toMatch(/refusing to signal Neuma/i);
    const ppidRes = await controlUserProcess({ pid: process.ppid, action: 'stop' });
    expect(ppidRes.ok).toBe(false);
  });
});
