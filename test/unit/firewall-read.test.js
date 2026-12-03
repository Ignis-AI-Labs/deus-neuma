// firewall-read — who can actually reach a port this machine holds open: the firewall's word, not the bind address
// alone. The decision is pure; the reading runs the machine's own firewall-cmd (real, read-only, no root).
import { describe, test, expect } from 'vitest';
import { firewallAdmits, openReach, readFirewall } from '../../backend/services/network/firewall-read.js';

// The shape this machine's firewalld read on 2026-11-28: zone public on the two network interfaces, ssh + dhcpv6.
const PUBLIC = { read: true, tailnet: true, zones: [{ name: 'public', interfaces: ['enp130s0', 'wlp131s0f0'], target: 'default', ports: ['546/udp', '22/tcp'] }] };

describe('the firewall decides who can reach an open port', () => {
  test('a port a zone on a network interface admits is open to your network; one it does not, is not', () => {
    expect(firewallAdmits(PUBLIC, 'tcp', 22)).toBe(true);
    expect(firewallAdmits(PUBLIC, 'udp', 22)).toBe(false);
    expect(firewallAdmits(PUBLIC, 'udp', 50301)).toBe(false);
    expect(firewallAdmits({ read: true, zones: [{ interfaces: ['eth0'], target: 'default', ports: ['8000-8100/tcp'] }] }, 'tcp', 8089)).toBe(true);
    expect(firewallAdmits({ read: true, zones: [{ interfaces: ['eth0'], target: 'ACCEPT', ports: [] }] }, 'udp', 9)).toBe(true);
    expect(firewallAdmits({ read: true, zones: [{ interfaces: [], target: 'ACCEPT', ports: [] }] }, 'udp', 9)).toBe(false); // a zone on no interface admits no one
  });

  test('reach: loopback stays here; bound everywhere is the tailnet\'s or no one\'s unless a zone admits it; unread is said', () => {
    expect(openReach({ place: 'machine', proto: 'tcp', port: 6463 }, PUBLIC)).toBe('machine');
    expect(openReach({ place: 'any', proto: 'udp', port: 50301 }, PUBLIC)).toBe('tailnet');
    expect(openReach({ place: 'any', proto: 'udp', port: 50301 }, { ...PUBLIC, tailnet: false })).toBe('firewalled');
    expect(openReach({ place: 'any', proto: 'tcp', port: 22 }, PUBLIC)).toBe('lan');
    expect(openReach({ place: 'lan', proto: 'udp', port: 51410 }, PUBLIC)).toBe('firewalled');
    expect(openReach({ place: 'any', proto: 'udp', port: 50301 }, { read: false })).toBe('any');
  });

  test('the machine\'s own firewall is read, or says why it was not', async () => {
    const fw = await readFirewall();
    expect(typeof fw.read).toBe('boolean');
    expect(typeof fw.tailnet).toBe('boolean');
    if (fw.read) for (const z of fw.zones) expect(z).toMatchObject({ name: expect.any(String), interfaces: expect.any(Array), ports: expect.any(Array) });
    else expect(fw.why).toEqual(expect.any(String));
  });
});
