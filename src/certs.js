// Local HTTPS: a private CA (created once) + a server certificate for this PC's LAN IPs.
// Install the CA on the phone once -> browser trusts https://<pc-ip>:<port> -> app can be installed.
const forge = require('node-forge');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const attrs = (cn) => [{ name: 'commonName', value: cn }, { name: 'organizationName', value: 'Movie Share (local)' }];
const serial = () => '01' + crypto.randomBytes(8).toString('hex');

function newKey() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
  });
  return { privatePem: privateKey, publicKey: forge.pki.publicKeyFromPem(publicKey), privateKey: forge.pki.privateKeyFromPem(privateKey) };
}

function ensureCerts(dir, ips) {
  fs.mkdirSync(dir, { recursive: true });
  const f = (n) => path.join(dir, n);
  const read = (n) => { try { return fs.readFileSync(f(n), 'utf8'); } catch { return null; } };

  // --- CA (created once; phone trust survives restarts / IP changes) ---
  let caCertPem = read('ca.crt'), caKeyPem = read('ca.key');
  if (!caCertPem || !caKeyPem) {
    const k = newKey();
    const c = forge.pki.createCertificate();
    c.publicKey = k.publicKey; c.serialNumber = serial();
    c.validity.notBefore = new Date(Date.now() - 864e5);
    c.validity.notAfter = new Date(Date.now() + 3650 * 864e5);
    c.setSubject(attrs('Movie Share Local CA')); c.setIssuer(attrs('Movie Share Local CA'));
    c.setExtensions([
      { name: 'basicConstraints', cA: true, critical: true },
      { name: 'keyUsage', keyCertSign: true, cRLSign: true, critical: true },
      { name: 'subjectKeyIdentifier' }
    ]);
    c.sign(k.privateKey, forge.md.sha256.create());
    caCertPem = forge.pki.certificateToPem(c); caKeyPem = k.privatePem;
    fs.writeFileSync(f('ca.crt'), caCertPem); fs.writeFileSync(f('ca.key'), caKeyPem, { mode: 0o600 });
    for (const n of ['server.crt', 'server.key', 'server.meta']) fs.rmSync(f(n), { force: true });
  }
  const caCert = forge.pki.certificateFromPem(caCertPem);
  const caKey = forge.pki.privateKeyFromPem(caKeyPem);

  // --- server cert for the current LAN IPs (re-issued when they change) ---
  const sans = [...new Set([...ips, '127.0.0.1'])].sort();
  const meta = read('server.meta');
  let crt = read('server.crt'), key = read('server.key');
  const expired = () => { try { return forge.pki.certificateFromPem(crt).validity.notAfter < new Date(Date.now() + 30 * 864e5); } catch { return true; } };
  if (!crt || !key || meta !== sans.join(',') || expired()) {
    const k = newKey();
    const c = forge.pki.createCertificate();
    c.publicKey = k.publicKey; c.serialNumber = serial();
    c.validity.notBefore = new Date(Date.now() - 864e5);
    c.validity.notAfter = new Date(Date.now() + 800 * 864e5); // Apple max is 825 days
    c.setSubject(attrs('Movie Share')); c.setIssuer(caCert.subject.attributes);
    c.setExtensions([
      { name: 'basicConstraints', cA: false },
      { name: 'keyUsage', digitalSignature: true, keyEncipherment: true, critical: true },
      { name: 'extKeyUsage', serverAuth: true },
      { name: 'subjectAltName', altNames: [{ type: 2, value: 'localhost' }, ...sans.map((ip) => ({ type: 7, ip }))] }
    ]);
    c.sign(caKey, forge.md.sha256.create());
    crt = forge.pki.certificateToPem(c) + caCertPem; key = k.privatePem;
    fs.writeFileSync(f('server.crt'), crt); fs.writeFileSync(f('server.key'), key, { mode: 0o600 });
    fs.writeFileSync(f('server.meta'), sans.join(','));
  }
  return { cert: crt, key, ca: caCertPem };
}

module.exports = { ensureCerts };
