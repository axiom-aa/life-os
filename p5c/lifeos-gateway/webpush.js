'use strict';
// Web Push for lifeos-gateway 0.4.0, Node standard library only.
// Payload encryption: RFC 8291 (aes128gcm, RFC 8188). Sender identity: VAPID, RFC 8292 (ES256 JWT).

const crypto = require('node:crypto');

const b64u = buf => Buffer.from(buf).toString('base64url');
const fromB64u = s => Buffer.from(String(s || ''), 'base64url');
const hmac = (key, data) => crypto.createHmac('sha256', key).update(data).digest();

// Push services the gateway will send to. Anything else is refused at subscribe time, so the gateway
// can never be made to POST to an arbitrary address.
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^([a-z0-9-]+\.)*push\.apple\.com$/, /^([a-z0-9-]+\.)*notify\.windows\.com$/, /^updates\.push\.services\.mozilla\.com$/];
function pushHostAllowed(endpoint) {
  let u;
  try { u = new URL(endpoint); } catch { return false; }
  return typeof endpoint === 'string' && !/[\s\\#]/.test(endpoint) && u.protocol === 'https:' && !u.username && !u.password && (u.port === '' || u.port === '443') && PUSH_HOSTS.some(re => re.test(u.hostname.toLowerCase()));
}

/**
 * Encrypts `plaintext` for one subscription. `asPrivate` and `salt` exist for the RFC 8291 test vector only;
 * normally a fresh key pair and salt are made for every message.
 */
function encrypt(plaintext, { p256dh, auth }, { asPrivate = null, salt = null, rs = 4096 } = {}) {
  const uaPublic = fromB64u(p256dh), authSecret = fromB64u(auth);
  if (uaPublic.length !== 65 || uaPublic[0] !== 4) throw new Error('p256dh is not an uncompressed P-256 key');
  if (authSecret.length !== 16) throw new Error('auth is not 16 bytes');
  const ecdh = crypto.createECDH('prime256v1');
  if (asPrivate) ecdh.setPrivateKey(fromB64u(asPrivate)); else ecdh.generateKeys();
  const asPublic = ecdh.getPublicKey();
  const ecdhSecret = ecdh.computeSecret(uaPublic);
  const s = salt ? fromB64u(salt) : crypto.randomBytes(16);
  // RFC 8291 §3.4
  const prkKey = hmac(authSecret, ecdhSecret);
  const ikm = hmac(prkKey, Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic, Buffer.from([1])]));
  const prk = hmac(s, ikm);
  const cek = hmac(prk, Buffer.concat([Buffer.from('Content-Encoding: aes128gcm\0'), Buffer.from([1])])).subarray(0, 16);
  const nonce = hmac(prk, Buffer.concat([Buffer.from('Content-Encoding: nonce\0'), Buffer.from([1])])).subarray(0, 12);
  // One record: plaintext, then the 0x02 last-record delimiter (RFC 8188 §2).
  const cipher = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const body = Buffer.concat([cipher.update(Buffer.concat([Buffer.from(plaintext, 'utf8'), Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const header = Buffer.alloc(21);
  s.copy(header, 0); header.writeUInt32BE(rs, 16); header[20] = asPublic.length;
  return Buffer.concat([header, asPublic, body]);
}

/** VAPID (RFC 8292): an ES256 JWT for the push service's origin, and the Authorization header value. */
function vapidHeader(endpoint, { publicKey, privateKey, subject }, nowSeconds = Math.floor(Date.now() / 1000)) {
  const pub = fromB64u(publicKey);
  if (pub.length !== 65 || pub[0] !== 4) throw new Error('VAPID_PUBLIC_KEY is not an uncompressed P-256 key');
  const key = crypto.createPrivateKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', d: privateKey, x: b64u(pub.subarray(1, 33)), y: b64u(pub.subarray(33)) } });
  const head = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const claims = b64u(JSON.stringify({ aud: new URL(endpoint).origin, exp: nowSeconds + 12 * 3600, sub: subject }));
  const sig = crypto.sign('sha256', Buffer.from(`${head}.${claims}`), { key, dsaEncoding: 'ieee-p1363' });
  return `vapid t=${head}.${claims}.${b64u(sig)}, k=${publicKey}`;
}

/** Checks the VAPID settings once at start-up, so a bad key fails loudly instead of at 06:30. */
function checkVapid(v) {
  if (!v || !v.publicKey || !v.privateKey || !v.subject) return 'not configured';
  if (!/^(mailto:|https:)/.test(v.subject)) return 'VAPID_SUBJECT must start with mailto: or https:';
  try {
    const key = crypto.createECDH('prime256v1');
    key.setPrivateKey(fromB64u(v.privateKey));
    if (fromB64u(v.privateKey).length !== 32 || b64u(key.getPrivateKey()) !== v.privateKey ||
        b64u(key.getPublicKey()) !== v.publicKey) return 'Invalid VAPID key pair';
    vapidHeader('https://fcm.googleapis.com/x', v);
  } catch { return 'Invalid VAPID configuration'; }
  return null;
}

/**
 * Sends one message to one subscription. Returns { ok, gone, status }:
 * gone = the push service says the subscription no longer exists (404/410), so it should be revoked.
 */
async function send(sub, payload, vapid, { fetchImpl = globalThis.fetch, ttl = 86400, urgency = 'normal', topic = null, timeoutMs = 10_000 } = {}) {
  try {
    if (!pushHostAllowed(sub.endpoint) || !validKey(sub.p256dh) || !validAuth(sub.auth))
      return { ok: false, gone: false, status: 'invalid' };
    const body = encrypt(JSON.stringify(payload), sub);
  const headers = { 'content-encoding': 'aes128gcm', 'content-type': 'application/octet-stream', ttl: String(ttl), urgency, authorization: vapidHeader(sub.endpoint, vapid) };
  if (topic) headers.topic = topic;
    const r = await fetchImpl(sub.endpoint, { method: 'POST', headers, body, redirect: 'error', signal: AbortSignal.timeout(timeoutMs) });
    await r.body?.cancel?.().catch(() => {});
    return { ok: r.status >= 200 && r.status < 300, gone: r.status === 404 || r.status === 410, status: r.status };
  } catch (e) {
    return { ok: false, gone: false, status: e && e.name === 'TimeoutError' ? 'timeout' : 'error' };
  }
}

function validAuth(s) {
  return typeof s === 'string' && fromB64u(s).length === 16 && b64u(fromB64u(s)) === s;
}
function validKey(s) {
  try {
    return typeof s === 'string' && s.length === 87 &&
      b64u(crypto.ECDH.convertKey(fromB64u(s), 'prime256v1')) === s;
  } catch { return false; }
}
module.exports = { validAuth, validKey, encrypt, vapidHeader, checkVapid, send, pushHostAllowed };
