// Cookie + session helpers (no deps).
import { sb } from "./supa.js";
import { createHmac, createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { effectivePlanForUser } from "./internal-plan.js";

export function parseCookies(req) {
  const out = Object.create(null);
  for (const part of String(req.headers?.cookie || "").split(";")) {
    const i = part.indexOf("=");
    if (i < 1) continue;
    try { out[decodeURIComponent(part.slice(0, i).trim())] = decodeURIComponent(part.slice(i + 1).trim()); } catch { /* ignore malformed cookies */ }
  }
  return out;
}

export function randomToken() {
  return randomBytes(24).toString("hex");
}

export function isAllowedEmail(email) {
  const allowed = ["santiago@octoplusteam.com", process.env.BOT_SENDER_EMAIL || "octomeetnotetaker@gmail.com", ...(process.env.APP_ALLOWED_EMAILS || "").split(/[\s,;]+/)];
  return allowed.map((s) => s.trim().toLowerCase()).filter(Boolean).includes(String(email || "").trim().toLowerCase());
}

function signingKey() {
  const key = process.env.SHARE_SESSION_SECRET || process.env.SESSION_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) throw new Error("Session signing is not configured");
  return key;
}

function signGrant(payload) {
  const data = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = createHmac("sha256", signingKey()).update(data).digest("base64url");
  return `${data}.${sig}`;
}

function readGrant(value, purpose) {
  try {
    if (typeof value !== "string" || value.length > 4096) return null;
    const parts = value.split(".");
    if (parts.length !== 2) return null;
    const expected = createHmac("sha256", signingKey()).update(parts[0]).digest();
    const actual = Buffer.from(parts[1], "base64url");
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
    const p = JSON.parse(Buffer.from(parts[0], "base64url").toString());
    if (p.purpose !== purpose || !Number.isFinite(p.exp) || p.exp <= Date.now()) return null;
    return p;
  } catch { return null; }
}

export function issueShareCookie(token, email, { maxAge = 86400 } = {}) {
  if (!/^[a-f0-9]{48}$/i.test(String(token))) throw new Error("Invalid share token");
  const age = Math.max(60, Math.min(86400, maxAge));
  const grant = signGrant({ purpose: "share", token, email: String(email).toLowerCase(), exp: Date.now() + age * 1000 });
  return `om_v_${token}=${grant}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${age}`;
}

export function isShareVerified(req, token, email) {
  const grant = readGrant(parseCookies(req)[`om_v_${token}`], "share");
  return !!(grant && grant.token === token && grant.email === String(email || "").toLowerCase());
}

export function beginGoogleOAuth({ flow = "login", shareToken = null } = {}) {
  const state = randomToken();
  const codeVerifier = randomBytes(32).toString("base64url");
  const grant = signGrant({ purpose: "oauth", state, flow, shareToken, codeVerifier, exp: Date.now() + 600000 });
  return { state, codeChallenge: createHash("sha256").update(codeVerifier).digest("base64url"), cookie: `om_oauth=${grant}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=600` };
}

export function readGoogleOAuth(req, state) {
  const grant = readGrant(parseCookies(req).om_oauth, "oauth");
  return grant && state && grant.state === state ? grant : null;
}

export const clearOAuthCookie = "om_oauth=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0";

export function isSameOriginRequest(req) {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method || "GET")) return true;
  if (req.headers?.["sec-fetch-site"] === "cross-site") return false;
  const origin = req.headers?.origin;
  if (!origin) return true; // CLI/server calls do not carry ambient browser cookies.
  try {
    const allowed = new Set([new URL(process.env.APP_URL || "https://meet.octoplusteam.com").origin]);
    if (req.headers?.host) allowed.add(`https://${req.headers.host}`);
    if (/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers?.host || "")) allowed.add(`http://${req.headers.host}`);
    return allowed.has(new URL(origin).origin);
  } catch { return false; }
}

export async function sessionUserId(req, { allowBearer = false, token } = {}) {
  const bearer = allowBearer ? /^Bearer\s+(.+)$/i.exec(String(req.headers?.authorization || ""))?.[1] : null;
  if (!token && !bearer && !isSameOriginRequest(req)) return null;
  const t = token || bearer || parseCookies(req).om_session;
  if (!t) return null;
  const s = await sb(`sessions?token=eq.${encodeURIComponent(t)}&expires_at=gt.${encodeURIComponent(new Date().toISOString())}&select=user_id`);
  if (!s.length) return null;
  const u = await sb(`app_users?id=eq.${encodeURIComponent(s[0].user_id)}&select=id,email`);
  return u[0] && isAllowedEmail(u[0].email) ? u[0].id : null;
}

// Returns the current user row from the om_session cookie, or null.
export async function currentUser(req) {
  const id = await sessionUserId(req);
  if (!id) return null;
  const u = await sb(`app_users?id=eq.${encodeURIComponent(id)}&select=*`);
  return u[0] ? { ...u[0], plan: effectivePlanForUser(u[0]) } : null;
}
