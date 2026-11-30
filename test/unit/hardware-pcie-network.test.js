// Rule-0 tests for Track B & Track E network attribution, byte counters, NIC stats,
// multi-firewall parsing, host-probe UDP+firewall, and PCIe AER / diskstats parsing.
// Zero mocks — pure parsers & real logic tested on authentic Linux kernel output samples.
import { describe, test, expect } from 'vitest';
import { parseSockets, networkOf } from '../../backend/services/network/network-watch.js';
import { parseProcNetDev } from '../../backend/services/network/nic-stats.js';
import { parseNftRuleset, parseUfwStatus, parseIptablesRules } from '../../backend/services/network/firewall-read.js';
import { parseAerCounters, diffAerSnapshots, parseDiskStats } from '../../backend/services/hardware/pcie-health.js';
import { parseSsListeners, listenerFindings } from '../../backend/services/security/host-probe.js';

describe('Socket attribution & ss -i byte counters', () => {
  test('parseSockets attaches indented ss -i bytes_sent and bytes_received to the preceding socket', () => {
    const sample = [
      'tcp ESTAB 0 0 192.168.1.50:54321 140.82.114.4:443 users:(("chrome",pid=9999,fd=42))',
      '\tcubic wscale:7,7 rto:204 rtt:12.5/2.1 bytes_sent:8192 bytes_acked:8192 bytes_received:65536',
      'tcp LISTEN 0 511 127.0.0.1:3333 0.0.0.0:* users:(("node",pid=1234,fd=20))',
    ].join('\n');
    const sockets = parseSockets(sample);
    expect(sockets).toHaveLength(2);
    expect(sockets[0].bytesSent).toBe(8192);
    expect(sockets[0].bytesReceived).toBe(65536);
    expect(sockets[1].state).toBe('LISTEN');
  });

  test('networkOf never marks a third-party outbound socket as ours just because peer.port matches a platform port', () => {
    const net = networkOf(
      [{
        proto: 'tcp', state: 'ESTAB',
        local: { address: '192.168.1.50', port: 51111 },
        peer: { address: '203.0.113.9', port: 3333 },
        process: 'discord', pid: 8888, bytesSent: 1024, bytesReceived: 4096,
      }],
      { ports: [{ from: 3333, to: 3333, owner: 'this NEUMA backend' }], pids: new Set([1234]) },
    );
    expect(net.out).toHaveLength(1);
    expect(net.out[0].ours).toBe(false);
    expect(net.out[0].owner).toBeNull();
    expect(net.out[0].bytesSent).toBe(1024);
    expect(net.counts.leavingOurs).toBe(0);
    expect(net.counts.leavingThirdParty).toBe(1);
  });
});

describe('NIC stats & multi-firewall parsers', () => {
  test('parseProcNetDev extracts rx/tx bytes, packets, errs, and drops', () => {
    const text = [
      'Inter-|   Receive                                                |  Transmit',
      ' face |bytes    packets errs drop fifo frame compressed multicast|bytes    packets errs drop fifo colls carrier compressed',
      '  enp3s0: 500000 400 1 2 0 0 0 0 250000 200 3 4 0 0 0 0',
    ].join('\n');
    const [nic] = parseProcNetDev(text);
    expect(nic).toMatchObject({ name: 'enp3s0', rxBytes: 500000, txBytes: 250000, rxErr: 1, rxDrop: 2, txErr: 3, txDrop: 4 });
  });

  test('parseNftRuleset, parseUfwStatus, and parseIptablesRules parse inbound policy and allowed ports', () => {
    const nft = parseNftRuleset('table inet filter {\n  chain input {\n    type filter hook input priority 0; policy drop;\n    tcp dport { 22, 443 } accept\n  }\n}');
    expect(nft.active).toBe(true);
    expect(nft.defaultInbound).toBe('drop');
    expect(nft.ports.has('tcp/22')).toBe(true);
    expect(nft.ports.has('tcp/443')).toBe(true);

    const ufw = parseUfwStatus('Status: active\nDefault: deny (incoming), allow (outgoing)\n22/tcp ALLOW IN Anywhere\n51820/udp ALLOW IN Anywhere\n');
    expect(ufw.active).toBe(true);
    expect(ufw.ports.has('tcp/22')).toBe(true);
    expect(ufw.ports.has('udp/51820')).toBe(true);

    const ipt = parseIptablesRules('-P INPUT DROP\n-A INPUT -p tcp --dport 22 -j ACCEPT\n');
    expect(ipt.active).toBe(true);
    expect(ipt.defaultInbound).toBe('drop');
    expect(ipt.ports.has('tcp/22')).toBe(true);
  });
});

describe('Host-probe UDP + firewall awareness', () => {
  test('parseSsListeners captures TCP LISTEN and fixed UDP UNCONN while ignoring ephemeral UDP sockets', () => {
    const out = [
      'tcp LISTEN 0 511 0.0.0.0:8080 0.0.0.0:* users:(("nginx",pid=500,fd=6))',
      'udp UNCONN 0 0 0.0.0.0:5353 0.0.0.0:* users:(("avahi",pid=600,fd=8))',
      'udp UNCONN 0 0 0.0.0.0:45123 0.0.0.0:* users:(("discord",pid=700,fd=9))',
    ].join('\n');
    const listeners = parseSsListeners(out);
    expect(listeners.map((l) => `${l.proto}:${l.port}`)).toEqual(['tcp:8080', 'udp:5353']);
    const fw = { read: true, tailnet: false, zones: [{ name: 'public', interfaces: ['eth0'], ports: ['22/tcp'], target: 'DROP' }] };
    // Neither 8080 nor 5353 is admitted by the active DROP firewall → zero false network-exposed findings.
    expect(listenerFindings(listeners, { firewall: fw })).toHaveLength(0);
  });
});

describe('PCIe AER fault detection & /proc/diskstats', () => {
  test('parseAerCounters & diffAerSnapshots escalate rising correctable/nonfatal/fatal errors', () => {
    const a = parseAerCounters('RxErr 1\nBadTLP 0\nTOTAL_ERR_COR 1\n');
    const b = parseAerCounters('RxErr 8\nBadTLP 1\nTOTAL_ERR_COR 9\n');
    const diff = diffAerSnapshots(
      [{ slot: '0000:00:06.0', correctable: a, nonfatal: { total: 0 }, fatal: { total: 0 } }],
      [{ slot: '0000:00:06.0', correctable: b, nonfatal: { total: 0 }, fatal: { total: 0 } }],
    );
    expect(diff.alerts).toHaveLength(1);
    expect(diff.alerts[0]).toMatchObject({ slot: '0000:00:06.0', severity: 'high', correctableDelta: 8 });
  });

  test('parseDiskStats keeps physical disks and skips partition/loop rows', () => {
    const sample = [
      '   7       0 loop0 10 0 80 1 0 0 0 0 0 0 0',
      ' 259       0 nvme0n1 1000 0 8000 50 2000 0 16000 80 0 100 130',
      ' 259       1 nvme0n1p1 500 0 4000 20 1000 0 8000 30 0 40 50',
    ].join('\n');
    const disks = parseDiskStats(sample);
    expect(disks).toHaveLength(1);
    expect(disks[0]).toMatchObject({ name: 'nvme0n1', readSectors: 8000, writeSectors: 16000 });
  });
});
