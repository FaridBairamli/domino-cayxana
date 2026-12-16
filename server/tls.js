'use strict';

/**
 * Pure Node.js X.509 v3 self-signed TLS certificate generator (zero dependencies).
 * Generates RSA-2048 key + self-signed cert with SANs for localhost, 127.0.0.1, and LAN IPv4s.
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const os = require('os');

function getLanIPs() {
  const ips = [];
  const ifaces = os.networkInterfaces();
  for (const list of Object.values(ifaces)) {
    for (const info of list || []) {
      if (info.family === 'IPv4' && !info.internal) {
        ips.push(info.address);
      }
    }
  }
  return ips;
}

// --- Minimal ASN.1 DER encoder ---
function derLen(len) {
  if (len < 0x80) return Buffer.from([len]);
  const bytes = [];
  let n = len;
  while (n > 0) {
    bytes.unshift(n & 0xff);
    n >>= 8;
  }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

function derTag(tag, content) {
  return Buffer.concat([Buffer.from([tag]), derLen(content.length), content]);
}

function derSeq(...items) {
  return derTag(0x30, Buffer.concat(items));
}

function derSet(...items) {
  return derTag(0x31, Buffer.concat(items));
}

function derInt(bufOrNum) {
  let buf = typeof bufOrNum === 'number'
    ? Buffer.from(bufOrNum.toString(16).padStart(2, '0').replace(/^(.(..)*)$/, '0$1'), 'hex')
    : Buffer.from(bufOrNum);
  while (buf.length > 1 && buf[0] === 0x00 && (buf[1] & 0x80) === 0) {
    buf = buf.subarray(1);
  }
  if (buf[0] & 0x80) {
    buf = Buffer.concat([Buffer.from([0x00]), buf]);
  }
  return derTag(0x02, buf);
}

function derBitString(buf) {
  return derTag(0x03, Buffer.concat([Buffer.from([0x00]), buf]));
}

function derOctetString(buf) {
  return derTag(0x04, buf);
}

function derNull() {
  return Buffer.from([0x05, 0x00]);
}

function derOid(oidStr) {
  const parts = oidStr.split('.').map(Number);
  const out = [parts[0] * 40 + parts[1]];
  for (let i = 2; i < parts.length; i++) {
    let v = parts[i];
    const enc = [v & 0x7f];
    v >>= 7;
    while (v > 0) {
      enc.unshift((v & 0x7f) | 0x80);
      v >>= 7;
    }
    out.push(...enc);
  }
  return derTag(0x06, Buffer.from(out));
}

function derUtf8(str) {
  return derTag(0x0c, Buffer.from(str, 'utf8'));
}

function derUtcTime(date) {
  const pad = (n) => String(n).padStart(2, '0');
  const s =
    pad(date.getUTCFullYear() % 100) +
    pad(date.getUTCMonth() + 1) +
    pad(date.getUTCDate()) +
    pad(date.getUTCHours()) +
    pad(date.getUTCMinutes()) +
    pad(date.getUTCSeconds()) +
    'Z';
  return derTag(0x17, Buffer.from(s, 'ascii'));
}

function derExplicit(tagNum, inner) {
  return derTag(0xa0 | tagNum, inner);
}

function buildSanExtension(dnsNames, ipAddresses) {
  const entries = [];
  for (const dns of dnsNames) {
    entries.push(derTag(0x82, Buffer.from(dns, 'ascii')));
  }
  for (const ip of ipAddresses) {
    const octets = ip.split('.').map(Number);
    if (octets.length === 4) {
      entries.push(derTag(0x87, Buffer.from(octets)));
    }
  }
  return derSeq(derOid('2.5.29.17'), derOctetString(derSeq(...entries)));
}

function generateSelfSignedCert(certDir) {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'der' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });

  const serial = crypto.randomBytes(16);
  serial[0] &= 0x7f;
  if (serial[0] === 0) serial[0] = 1;

  const sha256WithRsa = derSeq(derOid('1.2.840.113549.1.1.11'), derNull());
  const cnAttr = derSet(derSeq(derOid('2.5.4.3'), derUtf8('Domino Cayxana Local')));
  const name = derSeq(cnAttr);

  const now = new Date();
  const later = new Date(now.getTime() + 365 * 24 * 60 * 60 * 1000);
  const validity = derSeq(derUtcTime(now), derUtcTime(later));

  const lanIps = getLanIPs();
  const sanExt = buildSanExtension(['localhost'], ['127.0.0.1', ...lanIps]);
  const basicConstraints = derSeq(
    derOid('2.5.29.19'),
    Buffer.from([0x01, 0x01, 0xff]), // critical = true
    derOctetString(derSeq())
  );
  const extensions = derExplicit(3, derSeq(basicConstraints, sanExt));

  const tbsCert = derSeq(
    derExplicit(0, derInt(2)), // v3
    derInt(serial),
    sha256WithRsa,
    name,
    validity,
    name,
    publicKey,
    extensions
  );

  const signer = crypto.createSign('SHA256');
  signer.update(tbsCert);
  const sig = signer.sign(privateKey);

  const certDer = derSeq(tbsCert, sha256WithRsa, derBitString(sig));
  const b64 = certDer.toString('base64').match(/.{1,64}/g).join('\n');
  const certPem = `-----BEGIN CERTIFICATE-----\n${b64}\n-----END CERTIFICATE-----\n`;

  fs.mkdirSync(certDir, { recursive: true });
  fs.writeFileSync(path.join(certDir, 'key.pem'), privateKey, { mode: 0o600 });
  fs.writeFileSync(path.join(certDir, 'cert.pem'), certPem);

  return { key: privateKey, cert: certPem };
}

function getOrCreateCert(certDir) {
  const keyPath = path.join(certDir, 'key.pem');
  const certPath = path.join(certDir, 'cert.pem');
  if (fs.existsSync(keyPath) && fs.existsSync(certPath)) {
    return {
      key: fs.readFileSync(keyPath, 'utf8'),
      cert: fs.readFileSync(certPath, 'utf8'),
    };
  }
  return generateSelfSignedCert(certDir);
}

module.exports = { getOrCreateCert, getLanIPs };
