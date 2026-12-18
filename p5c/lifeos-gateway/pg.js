'use strict';
// Minimal PostgreSQL client for lifeos-gateway 0.4.0. Node standard library only (no npm install).
// One connection, queries run one at a time (the gateway's push traffic is a handful of queries a day).
// Supports SCRAM-SHA-256 auth only (a plain or MD5 password request is refused); the extended query protocol with text parameters
// ($1, $2 …, never string-built SQL); text results decoded for bool, int, float, json(b); others stay text.
// No TLS: the connection stays on the lifeos_internal Docker network.

const net = require('node:net');
const crypto = require('node:crypto');

const OID = { bool: 16, int8: 20, int2: 21, int4: 23, float4: 700, float8: 701, json: 114, jsonb: 3802, numeric: 1700 };

function decode(oid, text) {
  if (text === null) return null;
  switch (oid) {
    case OID.bool: return text === 't';
    case OID.int2: case OID.int4: return Number(text);
    case OID.int8: { const n = Number(text); return Number.isSafeInteger(n) ? n : text; }
    case OID.float4: case OID.float8: return Number(text);
    case OID.json: case OID.jsonb: return JSON.parse(text);
    default: return text;
  }
}

// ---- SCRAM-SHA-256 (RFC 5802 / 7677). Exported for the RFC 7677 test vector.
const hmac = (key, data) => crypto.createHmac('sha256', key).update(data).digest();
const sha256 = data => crypto.createHash('sha256').update(data).digest();
function scramClientFinal({ password, clientFirstBare, serverFirst }) {
  const attrs = Object.fromEntries(serverFirst.split(',').map(p => [p[0], p.slice(2)]));
  const nonce = attrs.r, salt = Buffer.from(attrs.s || '', 'base64'), iter = Number(attrs.i);
  const cnonce = /(?:^|,)r=([^,]*)/.exec(clientFirstBare)[1];
  if (!nonce || !nonce.startsWith(cnonce) || !salt.length || nonce.length <= cnonce.length || !Number.isInteger(iter) || iter < 4096 || iter > 200000) throw new Error('SCRAM: bad server-first message');
  const salted = crypto.pbkdf2Sync(String(password).normalize('NFKC'), salt, iter, 32, 'sha256');
  const clientKey = hmac(salted, 'Client Key');
  const withoutProof = `c=biws,r=${nonce}`;
  const authMessage = `${clientFirstBare},${serverFirst},${withoutProof}`;
  const signature = hmac(sha256(clientKey), authMessage);
  const proof = Buffer.alloc(32);
  for (let i = 0; i < 32; i++) proof[i] = clientKey[i] ^ signature[i];
  const serverSignature = hmac(hmac(salted, 'Server Key'), authMessage).toString('base64');
  return { clientFinal: `${withoutProof},p=${proof.toString('base64')}`, serverSignature };
}

// ---- message framing
function msg(type, ...parts) {
  const body = Buffer.concat(parts.map(p => (Buffer.isBuffer(p) ? p : Buffer.from(p))));
  const head = Buffer.alloc(type ? 5 : 4);
  if (type) { head.write(type, 0, 'latin1'); head.writeInt32BE(body.length + 4, 1); } else head.writeInt32BE(body.length + 4, 0);
  return Buffer.concat([head, body]);
}
const cstr = s => Buffer.from(String(s) + '\0', 'utf8');
const i16 = n => { const b = Buffer.alloc(2); b.writeInt16BE(n); return b; };
const i32 = n => { const b = Buffer.alloc(4); b.writeInt32BE(n); return b; };

function parseError(body) {
  const f = {};
  let i = 0;
  while (i < body.length && body[i] !== 0) {
    const code = String.fromCharCode(body[i]);
    const end = body.indexOf(0, i + 1);
    if (end < 0) throw new Error('Invalid PostgreSQL error');
    f[code] = body.toString('utf8', i + 1, end);
    i = end + 1;
  }
  const e = new Error(f.M || 'PostgreSQL error');
  e.code = f.C; e.severity = f.S; e.detail = f.D;
  return e;
}

function createPool(cfg) {
  const opts = { host: cfg.host || 'postgres', port: Number(cfg.port || 5432), user: cfg.user, password: cfg.password || '', database: cfg.database, connectTimeoutMs: cfg.connectTimeoutMs || 5000, queryTimeoutMs: cfg.queryTimeoutMs || 10_000 };
  let conn = null;            // Promise<connection>
  let chain = Promise.resolve(), generation = 0, pending = 0;

  function connect(epoch) {
    return new Promise((resolve, reject) => {
      const sock = net.connect({ host: opts.host, port: opts.port });
      let buf = Buffer.alloc(0), scram = null, ready = false, current = null, authenticated = false;
      let closed = false;
      const fail = err => { if (closed) return; closed = true; clearTimeout(timer); sock.destroy(); if (!ready) reject(err); else if (current) { const c = current; current = null; c.reject(err); } if (epoch === generation) conn = null; };
      const timer = setTimeout(() => fail(new Error('PostgreSQL connect timeout')), opts.connectTimeoutMs);
      sock.on('error', fail);
      sock.on('close', () => fail(new Error('PostgreSQL connection closed')));
      sock.on('connect', () => {
        sock.write(msg(null, i32(196608), cstr('user'), cstr(opts.user), cstr('database'), cstr(opts.database),
          cstr('application_name'), cstr('lifeos-gateway'), cstr('client_encoding'), cstr('UTF8'), Buffer.from([0])));
      });
      const api = {
        run(text, params) {
          return new Promise((res, rej) => {
            current = { res, rej: null, reject: rej, fields: [], rows: [], command: null, error: null };
            const values = params.map(v => {
              if (v === null || v === undefined) return i32(-1);
              const s = Buffer.from(typeof v === 'object' ? JSON.stringify(v) : String(v), 'utf8');
      return Buffer.concat([i32(s.length), s]);
            });
            sock.write(Buffer.concat([
              msg('P', cstr(''), cstr(text), i16(0)),
              msg('B', cstr(''), cstr(''), i16(0), i16(params.length), ...values, i16(0)),
              msg('D', Buffer.from('P'), cstr('')),
         msg('E', cstr(''), i32(0)),
              msg('S')
            ]));
          });
        },
        end() { try { sock.end(msg('X')); } catch { /* closing anyway */ } }
      };
      sock.on('data', chunk => {
        buf = Buffer.concat([buf, chunk]);
        while (buf.length >= 5) {
          const type = String.fromCharCode(buf[0]);
          const len = buf.readInt32BE(1);
          if (len < 4 || len > 1048576) return fail(new Error('Invalid PostgreSQL frame'));
   if (buf.length < len + 1) break;
          const body = buf.subarray(5, len + 1);
          buf = buf.subarray(len + 1);
          try { handle(type, body); } catch (e) { return fail(e); }
        }
      });
      function handle(type, body) {
        if (type === 'R') {
          const kind = body.readInt32BE(0);
          if (kind === 0) {
            if (scram && !scram.verified) throw new Error('PostgreSQL: missing server signature');
            authenticated = true; return;
          }                            // AuthenticationOk
          if (kind === 3 || kind === 5) throw new Error('PostgreSQL asked for a plain or MD5 password; only SCRAM-SHA-256 is allowed');
          if (kind === 10) {
            const mechs = body.subarray(4).toString('utf8').split('\0');
            if (!mechs.includes('SCRAM-SHA-256')) throw new Error('PostgreSQL: no supported SASL mechanism');
            const clientFirstBare = `n=*,r=${crypto.randomBytes(18).toString('base64')}`;
            scram = { clientFirstBare };
            const data = Buffer.from('n,,' + clientFirstBare);
            return sock.write(msg('p', cstr('SCRAM-SHA-256'), i32(data.length), data));
          }
          if (kind === 11) {
            const r = scramClientFinal({ password: opts.password, clientFirstBare: scram.clientFirstBare, serverFirst: body.subarray(4).toString('utf8') });
        scram.serverSignature = r.serverSignature;
            return sock.write(msg('p', Buffer.from(r.clientFinal)));
          }
          if (kind === 12) {
            const v = /(?:^|,)v=([^,]*)/.exec(body.subarray(4).toString('utf8'));
            if (!v || !scram || v[1] !== scram.serverSignature) throw new Error('PostgreSQL: server signature did not match');
            scram.verified = true;
            return;
          }
          throw new Error(`PostgreSQL: unsupported auth method ${kind}`);
        }
        if (type === 'E') {
          const err = parseError(body);
          if (!ready) throw err;
          if (current) current.error = err;
          return;
       }
        if (type === 'Z') {
          if (!authenticated) throw new Error('PostgreSQL: incomplete authentication');
          if (!ready) { ready = true; clearTimeout(timer); return resolve(api); }
          if (current) { const c = current; current = null; if (c.error) c.reject(c.error); else c.res({ rows: c.rows, command: c.command, rowCount: c.rowCount }); }
          return;
        }
        if (!current) return;    // S, K, N, 1, 2, n and anything before the first query
        if (type === 'T') {
          const n = body.readInt16BE(0); let i = 2;
          for (let k = 0; k < n; k++) {
         const end = body.indexOf(0, i); const name = body.toString('utf8', i, end); i = end + 1;
            const oid = body.readInt32BE(i + 6); i += 18;
            current.fields.push({ name, oid });
          }
        } else if (type === 'D') {
          const n = body.readInt16BE(0); let i = 2; const row = {};
      for (let k = 0; k < n; k++) {
            const len = body.readInt32BE(i); i += 4;
            const text = len < 0 ? null : body.toString('utf8', i, i + len); if (len > 0) i += len;
            const f = current.fields[k];
            row[f.name] = decode(f.oid, text);
          }
          current.rows.push(row);
        } else if (type === 'C') {
          current.command = body.toString('utf8', 0, body.length - 1);
          const m = /(\d+)$/.exec(current.command); current.rowCount = m ? Number(m[1]) : 0;
      }
      }
    });
  }

  async function query(text, params = []) {
    if (pending >= 24) throw new Error('Database queue full');
    pending++;
    const deadline = Date.now() + opts.queryTimeoutMs;
    const run = async () => {
      if (Date.now() >= deadline) throw new Error('Database queue timeout');
      if (!conn) { conn = connect(++generation); }
      const c = await conn;
      if (Date.now() >= deadline) throw new Error('Database queue timeout');
      let t;
      const timeout = new Promise((_, rej) => { t = setTimeout(() => { c.end(); conn = null; rej(new Error('PostgreSQL query timeout')); }, Math.max(1, deadline - Date.now())); });
      try { return await Promise.race([c.run(text, params), timeout]); } finally { clearTimeout(t); }
    };
    const p = chain.then(run, run).finally(() => pending--);
    chain = p.catch(() => {});
    return p;
  }
  async function end() { if (conn) { try { (await conn).end(); } catch { /* not connected */ } conn = null; } }
  return { query, end };
}

module.exports = { createPool, scramClientFinal };
