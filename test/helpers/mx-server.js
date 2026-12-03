/**
 * A REAL NAME SERVER ON LOOPBACK that answers the one question the house asks before it writes to an address: […] (an MX question, RFC 1035). It answers with one mail server for each domain it was given,
 * and "no such domain" for any other. The house's resolver speaks real DNS to it (address-check.js, NEUMA_TEST_DNS).
 */
import dgram from 'node:dgram';
import { Buffer } from 'node:buffer';

const nameAt = (msg, from) => {
  const labels = [];
  let at = from;
  while (msg[at]) { labels.push(msg.subarray(at + 1, at + 1 + msg[at]).toString('ascii')); at += 1 + msg[at]; }
  return { name: labels.join('.').toLowerCase(), end: at + 1 };
};
const encoded = (name) => Buffer.concat([...name.split('.').map((l) => Buffer.concat([Buffer.from([l.length]), Buffer.from(l, 'ascii')])), Buffer.from([0])]);

/**
 * @param {string[]} takesMail the domains that name a mail server
 * @returns {Promise<{address: string, asked: string[], close: () => Promise<void>}>} address: "127.0.0.1:port"
 */
export const startMxServer = async (takesMail) => {
  const known = new Set(takesMail.map((d) => d.toLowerCase()));
  const asked = [];
  const socket = dgram.createSocket('udp4');
  socket.on('message', (msg, from) => {
    const { name, end } = nameAt(msg, 12);
    const question = msg.subarray(12, end + 4);
    const type = msg.readUInt16BE(end);
    asked.push(name);
    const has = known.has(name) && type === 15;
    const header = Buffer.alloc(12);
    msg.copy(header, 0, 0, 2);
    header.writeUInt16BE(known.has(name) ? 0x8180 : 0x8183, 2); // an answer, or NXDOMAIN
    header.writeUInt16BE(1, 4);
    header.writeUInt16BE(has ? 1 : 0, 6);
    const exchange = encoded(`mail.${name}`);
    const answer = has ? Buffer.concat([Buffer.from([0xc0, 0x0c, 0, 15, 0, 1, 0, 0, 0, 60]), Buffer.from([(exchange.length + 2) >> 8, (exchange.length + 2) & 255, 0, 10]), exchange]) : Buffer.alloc(0);
    socket.send(Buffer.concat([header, question, answer]), from.port, from.address);
  });
  await new Promise((resolve) => { socket.bind(0, '127.0.0.1', resolve); });
  return { address: `127.0.0.1:${socket.address().port}`, asked, close: () => new Promise((resolve) => { socket.close(resolve); }) };
};
