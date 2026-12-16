import { createHmac, timingSafeEqual } from 'node:crypto';

const TTL = 86400;
const TOKEN = /^[A-Za-z0-9_-]{24,128}$/;
const emailOf = email => String(email || '').trim().toLowerCase();
function signingKey(env) {
  const zoom = Buffer.from(env.ZOOM_TOKEN_ENCRYPTION_KEY || '', 'base64');
  if (zoom.length === 32) return zoom;
  const fallback = env.BOT_INGEST_SECRET;
  if (typeof fallback === 'string' && fallback.length >= 32) return Buffer.from(fallback);
  throw Object.assign(new Error('share_verification_not_configured'), { status: 503 });
}
function signature(token, email, expiry, env) {
  return createHmac('sha256', signingKey(env)).update(`octomeet-share-v1\0${token}\0${emailOf(email)}\0${expiry}`).digest();
}

// A share URL identifies a report; this signed, expiring proof confirms the
// recipient authenticated. Never accept the historical unsigned literal "1".
export function shareProof(token, email, { env = process.env, now = Date.now() } = {}) {
  if (!TOKEN.test(token || '') || !emailOf(email)) throw new Error('invalid_share_identity');
  const expiry = Math.floor(now / 1000) + TTL;
  return `v1.${expiry}.${signature(token, email, expiry, env).toString('base64url')}`;
}
export function validShareProof(value, token, email, { env = process.env, now = Date.now() } = {}) {
  if (!TOKEN.test(token || '') || !emailOf(email) || typeof value !== 'string' || !/^v1\.\d{10}\.[A-Za-z0-9_-]{43}$/.test(value)) return false;
  const [, expiry, mac] = value.split('.');
  if (Number(expiry) <= now / 1000 || Number(expiry) > now / 1000 + TTL + 1) return false;
  try {
    const expected = signature(token, email, expiry, env), actual = Buffer.from(mac, 'base64url');
    return expected.length === actual.length && timingSafeEqual(expected, actual);
  } catch { return false; }
}
export function shareProofCookie(token, email, options) {
  return `om_v_${token}=${shareProof(token, email, options)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${TTL}`;
}

// The meeting link (meetings.share_token) set to "restricted" or "org" opens only for a known person. After
// Google sign-in this signed, expiring proof carries WHO signed in (any verified email); api/lib/share.js then
// decides with the meeting's link level. Its own context string: a link proof is never a per-person proof.
function linkSignature(token, email, expiry, env) {
  return createHmac('sha256', signingKey(env)).update(`octomeet-link-v1\0${token}\0${emailOf(email)}\0${expiry}`).digest();
}
export function linkProof(token, email, { env = process.env, now = Date.now() } = {}) {
  if (!TOKEN.test(token || '') || !emailOf(email) || emailOf(email).length > 254) throw new Error('invalid_share_identity');
  const expiry = Math.floor(now / 1000) + TTL;
  return `l1.${expiry}.${Buffer.from(emailOf(email)).toString('base64url')}.${linkSignature(token, email, expiry, env).toString('base64url')}`;
}
// The verified email inside a valid link proof for this token, else null.
export function linkProofEmail(value, token, { env = process.env, now = Date.now() } = {}) {
  if (!TOKEN.test(token || '') || typeof value !== 'string' || !/^l1\.\d{10}\.[A-Za-z0-9_-]{4,400}\.[A-Za-z0-9_-]{43}$/.test(value)) return null;
  const [, expiry, who, mac] = value.split('.');
  if (Number(expiry) <= now / 1000 || Number(expiry) > now / 1000 + TTL + 1) return null;
  try {
    const email = emailOf(Buffer.from(who, 'base64url').toString('utf8'));
    if (!/^[^@\s]+@[^@\s]+$/.test(email)) return null;
    const expected = linkSignature(token, email, expiry, env), actual = Buffer.from(mac, 'base64url');
    return expected.length === actual.length && timingSafeEqual(expected, actual) ? email : null;
  } catch { return null; }
}
export function linkProofCookie(token, email, options) {
  return `om_l_${token}=${linkProof(token, email, options)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${TTL}`;
}
