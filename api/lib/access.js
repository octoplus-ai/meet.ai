// Pilot access: who may sign in to OctoMeet. Allowed: the built-in accounts (owner + bot mailbox),
// internal staff (APP_INTERNAL_EMAILS), members of a registered company (organizations.domains) and
// the testers an internal admin adds in Configuración (table app_access: a full email or a whole
// "@domain"). Everyone else is turned away at the Google callback. Access control fails CLOSED.
import { sb, withoutColumn } from "./supa.js";
import { isInternalAccount } from "./internal-plan.js";

const enc = encodeURIComponent;
export const ACCESS_PLANS = ["free", "pro"];
const EMAIL_RE = /^[a-z0-9._%+'-]+@([a-z0-9-]+(?:\.[a-z0-9-]+)+)$/;
const DOMAIN_RE = /^@([a-z0-9-]+(?:\.[a-z0-9-]+)+)$/;
// A whole public mailbox domain would open the pilot to everyone on it.
const PUBLIC_DOMAINS = new Set(["gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "live.com", "msn.com", "yahoo.com", "icloud.com", "me.com", "aol.com", "proton.me", "protonmail.com", "gmx.com", "yandex.com"]);

export const builtinEmails = (env = process.env) => ["santiago@octoplusteam.com", String(env.BOT_SENDER_EMAIL || "octomeetnotetaker@gmail.com").toLowerCase()];

// "Ana@Acme.com " -> "ana@acme.com"; "@Acme.com" / "acme.com" -> "@acme.com"; anything else -> null.
export function normalizeAccessEntry(value) {
  const v = String(value || "").trim().toLowerCase();
  if (v.length > 254) return null;
  if (EMAIL_RE.test(v)) return v;
  const domain = v.startsWith("@") ? v : "@" + v;
  const m = DOMAIN_RE.exec(domain);
  if (!m || PUBLIC_DOMAINS.has(m[1])) return null;
  return domain;
}

const domainOf = (email) => { const m = EMAIL_RE.exec(email); return m ? m[1] : null; };

// { allowed, source, plan } for a verified Google email. plan is only set for app_access entries
// (the plan a NEW account starts with); the exact email wins over its domain.
export async function accessForEmail(rawEmail, { database = sb, env = process.env } = {}) {
  const email = String(rawEmail || "").trim().toLowerCase();
  const domain = domainOf(email);
  if (!domain) return { allowed: false, source: null, plan: null };
  if (builtinEmails(env).includes(email)) return { allowed: true, source: "builtin", plan: null };
  if (isInternalAccount({ id: "login", email })) return { allowed: true, source: "internal", plan: null };
  const rows = await database(`app_access?entry=in.(${enc(email)},${enc("@" + domain)})&select=entry,plan`);
  const hit = (rows || []).find((r) => r.entry === email) || (rows || []).find((r) => r.entry === "@" + domain);
  if (hit) return { allowed: true, source: hit.entry === email ? "email" : "domain", plan: ACCESS_PLANS.includes(hit.plan) ? hit.plan : "free" };
  if (!PUBLIC_DOMAINS.has(domain)) {
    // A person a company admin removed (Administración > Usuarios) no longer gets in through the company domain.
    const q = `organizations?domains=cs.${enc("{" + domain + "}")}&order=created_at.asc&limit=1`;
    const orgs = await withoutColumn(() => database(`${q}&select=id,settings`), () => database(`${q}&select=id`)); // before the settings migration
    const removed = Array.isArray(orgs?.[0]?.settings?.removed) && orgs[0].settings.removed.map((e) => String(e).toLowerCase()).includes(email);
    if (orgs?.length && !removed) return { allowed: true, source: "company", plan: null };
  }
  return { allowed: false, source: null, plan: null };
}

// PostgREST filter for the app_users an entry covers (exact email, or every email of the domain).
export const usersFilterForEntry = (entry) => entry.startsWith("@") ? `email=like.${enc("*" + entry)}` : `email=eq.${enc(entry)}`;
