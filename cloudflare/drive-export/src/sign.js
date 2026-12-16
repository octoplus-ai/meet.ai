// HMAC between the app (Vercel) and this Worker, both ways. Header: x-octomeet-signature: t=<unix s>,v1=<hex>
// where v1 = HMAC-SHA256(secret, `${t}.${body}`). Same format as api/lib/drive-export.js (node:crypto side).
// WebCrypto only, so it runs in Workers and in Node tests.
export const SIGNATURE_HEADER = 'x-octomeet-signature';
const te = new TextEncoder();
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

async function hmacHex(secret, message) {
  const key = await crypto.subtle.importKey('raw', te.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, te.encode(message)));
}

export async function signBody(secret, body, now = Date.now()) {
  const t = Math.floor(now / 1000);
  return `t=${t},v1=${await hmacHex(secret, `${t}.${body}`)}`;
}

export async function verifyBody(secret, body, header, now = Date.now(), windowSec = 300) {
  if (!secret || typeof header !== 'string' || typeof body !== 'string') return false;
  const m = /^t=(\d{9,11}),v1=([0-9a-f]{64})$/.exec(header.trim());
  if (!m || Math.abs(now / 1000 - Number(m[1])) > windowSec) return false;
  const expected = await hmacHex(secret, `${m[1]}.${body}`);
  let diff = 0;
  for (let i = 0; i < 64; i++) diff |= expected.charCodeAt(i) ^ m[2].charCodeAt(i);
  return diff === 0;
}
