// The ONLY place that gets a Google access token. Plan A (built): the service account "recordings"
// (GOOGLE_SA_KEY = its JSON key), JWT RS256 signed with WebCrypto, scope drive.
// Plan B (not implemented): if a client's IT blocks the service account, swap this function for an OAuth
// refresh-token source (the user account santiago@octoplusteam.com); nothing else in the export changes.
// Tokens are cached in memory only and never returned from a Workflow step (step results are persisted).
export const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const te = new TextEncoder();
const b64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const b64urlJson = (obj) => b64url(te.encode(JSON.stringify(obj)));

export function parseServiceAccount(raw) {
  let sa;
  try { sa = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch { throw new Error('google_sa_key_invalid'); }
  if (!sa || typeof sa.client_email !== 'string' || typeof sa.private_key !== 'string' || !sa.private_key.includes('PRIVATE KEY')) throw new Error('google_sa_key_invalid');
  return { email: sa.client_email, key: sa.private_key, tokenUri: sa.token_uri || TOKEN_URL };
}

function pemToDer(pem) {
  const b64 = pem.replace(/-----(BEGIN|END) PRIVATE KEY-----/g, '').replace(/\s+/g, '');
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

// Signed JWT assertion for the OAuth 2.0 JWT bearer grant (valid 1 hour).
export async function serviceAccountAssertion(sa, scope = DRIVE_SCOPE, now = Date.now()) {
  const iat = Math.floor(now / 1000);
  const unsigned = `${b64urlJson({ alg: 'RS256', typ: 'JWT' })}.${b64urlJson({ iss: sa.email, scope, aud: sa.tokenUri, iat, exp: iat + 3600 })}`;
  const key = await crypto.subtle.importKey('pkcs8', pemToDer(sa.key), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  return `${unsigned}.${b64url(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, te.encode(unsigned)))}`;
}

let cached = null;
export const resetTokenCache = () => { cached = null; };

export async function googleToken(env, { fetchImpl = fetch, now = Date.now } = {}) {
  if (cached && cached.exp - 60000 > now()) return cached.token;
  const sa = parseServiceAccount(env.GOOGLE_SA_KEY);
  const assertion = await serviceAccountAssertion(sa, DRIVE_SCOPE, now());
  const r = await fetchImpl(sa.tokenUri, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }).toString(),
  });
  if (!r.ok) throw new Error(`google_token_${r.status}`);
  const d = await r.json();
  if (!d.access_token) throw new Error('google_token_missing');
  cached = { token: d.access_token, exp: now() + (Number(d.expires_in) || 3600) * 1000 };
  return cached.token;
}
