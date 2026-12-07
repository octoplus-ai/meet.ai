// Zoom Meeting SDK bot credentials (captureMode zoom_sdk). The worker gets a short-lived SDK JWT plus a fresh
// OBF ("on behalf of") token for the meeting owner, right before each join attempt. Neither is stored or logged.
import { createHmac } from 'node:crypto';

export const ZOOM_SDK_SCOPE = 'user:read:token';

// A General app with the Meeting SDK feature signs SDK JWTs with its Client ID / Client Secret.
export function zoomSdkCredentials(env = process.env) {
  const key = env.ZOOM_SDK_KEY || env.ZOOM_CLIENT_ID, secret = env.ZOOM_SDK_SECRET || env.ZOOM_CLIENT_SECRET;
  return key && secret ? { key, secret } : null;
}

// On by default: the real gate is the owner's consent (a Zoom connection granting user:read:token, see
// zoomSdkReady) plus the orchestrator's ZOOM_SDK_WORKER_IMAGE. ZOOM_SDK_ENABLED=false is the kill switch.
export const zoomSdkEnabled = (env = process.env) => env.ZOOM_SDK_ENABLED !== 'false' && !!zoomSdkCredentials(env);

// Connection usable by the SDK bot: active, not waiting for a reconnect, and granted the OBF token scope.
export const zoomSdkReady = (connection) => !!connection && !connection.revoked_at && !connection.needs_reconnect
  && Array.isArray(connection.scopes) && connection.scopes.includes(ZOOM_SDK_SCOPE);

const b64 = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');

// Meeting SDK JWT (HS256): appKey, iat, exp, tokenExp. Zoom requires exp >= iat + 1800 s; mn/role are optional
// for native SDKs. iat is backdated 30 s for clock skew.
export function zoomSdkJwt({ key, secret }, { now = Date.now(), ttlSec = 3600 } = {}) {
  const iat = Math.floor(now / 1000) - 30, exp = iat + Math.max(1800, Math.min(ttlSec, 48 * 3600));
  const unsigned = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ appKey: key, iat, exp, tokenExp: exp })}`;
  return `${unsigned}.${createHmac('sha256', secret).update(unsigned).digest('base64url')}`;
}
