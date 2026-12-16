// HMAC between the app (Vercel) and this Worker, both ways. Header: x-octomeet-signature: t=<unix s>,v1=<hex>
// where v1 = HMAC-SHA256(secret, `${direction}.${t}.${body}`). Same format as api/lib/drive-export.js (node:crypto side).
// direction is 'app->worker' (POST /export) or 'worker->app' (the callback): a signature from one leg is never
// valid on the other.
// WebCrypto only, so it runs in Workers and in Node tests.
export const SIGNATURE_HEADER = 'x-octomeet-signature';
export const APP_TO_WORKER = 'app->worker', WORKER_TO_APP = 'worker->app';
const DIRECTIONS = [APP_TO_WORKER, WORKER_TO_APP];
const te = new TextEncoder();
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

async function hmacHex(secret, message) {
  const key = await crypto.subtle.importKey('raw', te.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, te.encode(message)));
}

export async function signBody(secret, direction, body, now = Date.now()) {
  if (!DIRECTIONS.includes(direction)) throw new Error('invalid_direction');
  const t = Math.floor(now / 1000);
  return `t=${t},v1=${await hmacHex(secret, `${direction}.${t}.${body}`)}`;
}

export async function verifyBody(secret, direction, body, header, now = Date.now(), windowSec = 300) {
  if (!secret || !DIRECTIONS.includes(direction) || typeof header !== 'string' || typeof body !== 'string') return false;
  const m = /^t=(\d{9,11}),v1=([0-9a-f]{64})$/.exec(header.trim());
  if (!m || Math.abs(now / 1000 - Number(m[1])) > windowSec) return false;
  const expected = await hmacHex(secret, `${direction}.${m[1]}.${body}`);
  let diff = 0;
  for (let i = 0; i < 64; i++) diff |= expected.charCodeAt(i) ^ m[2].charCodeAt(i);
  return diff === 0;
}
