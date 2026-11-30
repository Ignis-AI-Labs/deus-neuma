// TELEMETRY CLASSIFIER — categorize every outbound connection so the operator and CSO
// immediately know: (1) is this Neuma or a third-party app, (2) is it a pure telemetry/crash
// daemon vs an app with toggleable telemetry vs core app traffic, and (3) whether it can be
// silenced without stopping the service entirely.
//
// Pure functions only — zero IO, zero DNS lookups (looking up names would itself leak traffic).

const TELEMETRY_DAEMON_RE = /^(whoopsie|apport|abrt|abrtd|abrt-dbus|ubuntu-report|popularity-contest|telemetryd|crashpad_handler|breakpad|sentry|update-notifier|packagekitd|gnome-software|gsd-housekeeping|geoclue|metricbeat|filebeat|otelcol|datadog-agent|newrelic)/i;

const SILENCABLE_THIRD_PARTY_RE = /^(chrome|chromium|google-chrome|brave|firefox|edge|msedge|code|code-insiders|cursor|windsurf|antigravity|discord|slack|spotify|steam|obsidian|electron|slack-desktop|teams|zoom|dropbox|onedrive|jetbrains|idea|pycharm)/i;

const HIGH_VOLUME_BYTES = 1024 * 1024; // 1 MiB on a single live conversation

// pure — normalize process name from row.
const procOf = (row) => String(row?.process || '').trim().toLowerCase();

/**
 * pure — classify a single outbound connection row.
 * @param {object} row - outbound row from network-watch (`ours`, `process`, `pid`, `address`/`peer`, `port`, `place`/`kind`, `bytesSent`, `bytesReceived`)
 * @returns {{
 *   category: 'platform-switch'|'telemetry-daemon'|'third-party-silencable'|'third-party-core'|'unnamed-process',
 *   risk: 'high'|'medium'|'low',
 *   canSilenceWithoutStopping: boolean,
 *   reason: string,
 *   shutoffHint: string,
 * }}
 */
export const classifyOutboundRow = (row) => {
  const proc = procOf(row);
  const bytesSent = Number(row?.bytesSent ?? 0) || 0;
  const place = row?.place || row?.kind || 'internet';
  const isExternal = place === 'internet';

  if (row?.ours) {
    return {
      category: 'platform-switch',
      risk: isExternal ? 'low' : 'low',
      canSilenceWithoutStopping: true,
      reason: 'Platform-owned outbound connection controlled by CONNECTIONS switches.',
      shutoffHint: 'Flip its switch OFF in CONNECTIONS, or activate Air-Gap mode to silence every platform switch at once.',
    };
  }

  if (!proc) {
    return {
      category: 'unnamed-process',
      risk: isExternal ? 'high' : 'medium',
      canSilenceWithoutStopping: false,
      reason: 'Outbound connection owned by another UID or kernel/system process not readable without root.',
      shutoffHint: 'Inspect with `sudo ss -tunap` or block the destination IP with the generated nftables/firewalld recipe.',
    };
  }

  if (TELEMETRY_DAEMON_RE.test(proc)) {
    return {
      category: 'telemetry-daemon',
      risk: isExternal ? 'high' : 'medium',
      canSilenceWithoutStopping: true,
      reason: `${row.process} is a known OS/crash/telemetry reporting daemon sending host data externally.`,
      shutoffHint: `Disable the service (\`systemctl disable --now ${row.process}\`), pause/stop its PID if user-owned, or block its destination IP via nftables/firewalld.`,
    };
  }

  if (SILENCABLE_THIRD_PARTY_RE.test(proc)) {
    const heavy = bytesSent >= HIGH_VOLUME_BYTES;
    return {
      category: 'third-party-silencable',
      risk: heavy ? 'high' : (isExternal ? 'medium' : 'low'),
      canSilenceWithoutStopping: true,
      reason: `${row.process} is a third-party app known to run background telemetry, crash pings, or continuous sync${heavy ? ` (${Math.round(bytesSent / 1024)} KiB sent)` : ''}.`,
      shutoffHint: `Disable telemetry/crash reporting inside ${row.process}'s privacy settings, block specific telemetry endpoints with the nftables/hosts recipe, or pause/stop the process from the CSO Network panel.`,
    };
  }

  return {
    category: 'third-party-core',
    risk: bytesSent >= HIGH_VOLUME_BYTES ? 'medium' : 'low',
    canSilenceWithoutStopping: false,
    reason: `${row.process} is an external third-party program; its outbound traffic appears tied to the running service itself.`,
    shutoffHint: `Silencing this destination may break ${row.process}. Pause/stop the process or apply a targeted nftables/firewalld block recipe if you do not need it running.`,
  };
};

/**
 * pure — summarize all outbound rows into operator- & CSO-readable telemetry counts and top external talkers.
 * @param {object[]} outRows
 * @returns {{
 *   externalCount: number,
 *   platformExternalCount: number,
 *   thirdPartyExternalCount: number,
 *   telemetryDaemonCount: number,
 *   unnamedExternalCount: number,
 *   totalBytesSent: number,
 *   totalBytesReceived: number,
 *   topExternalTalkers: Array<object>,
 * }}
 */
export const summarizeThirdPartyEgress = (outRows = []) => {
  const external = outRows.filter((r) => (r.place || r.kind) === 'internet');
  let platformExternalCount = 0;
  let thirdPartyExternalCount = 0;
  let telemetryDaemonCount = 0;
  let unnamedExternalCount = 0;
  let totalBytesSent = 0;
  let totalBytesReceived = 0;

  const classified = external.map((row) => {
    const cls = row.classification || classifyOutboundRow(row);
    const sent = Number(row.bytesSent ?? 0) || 0;
    const recv = Number(row.bytesReceived ?? 0) || 0;
    totalBytesSent += sent;
    totalBytesReceived += recv;
    if (cls.category === 'platform-switch') platformExternalCount += 1;
    else {
      thirdPartyExternalCount += 1;
      if (cls.category === 'telemetry-daemon') telemetryDaemonCount += 1;
      if (cls.category === 'unnamed-process') unnamedExternalCount += 1;
    }
    return {
      process: row.process || 'unknown',
      pid: row.pid ?? null,
      address: row.address || row.peer?.ip || '',
      port: row.port ?? row.peer?.port ?? null,
      proto: row.proto || 'tcp',
      ours: Boolean(row.ours),
      bytesSent: sent,
      bytesReceived: recv,
      sockets: row.sockets ?? 1,
      ...cls,
    };
  });

  const riskRank = { high: 0, medium: 1, low: 2 };
  const topExternalTalkers = classified
    .sort((a, b) => riskRank[a.risk] - riskRank[b.risk] || b.bytesSent - a.bytesSent || b.sockets - a.sockets)
    .slice(0, 25);

  return {
    externalCount: external.length,
    platformExternalCount,
    thirdPartyExternalCount,
    telemetryDaemonCount,
    unnamedExternalCount,
    totalBytesSent,
    totalBytesReceived,
    topExternalTalkers,
  };
};
