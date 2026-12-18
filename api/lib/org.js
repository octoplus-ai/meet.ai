// Company (organization) accounts: white-label name, notetaker bot name and logo per company.
// Membership: app_users.org_id/org_role. Users join by email domain (organizations.domains) the first
// time /api/me sees them; admins are listed in organizations.admin_emails. The org's bot name is
// mirrored into every member's app_users.notetaker_name, so every existing bot-dispatch path (pending,
// auto-join, calendar, event-bot) uses it without changes.
import { withoutColumn } from "./supa.js";

const enc = encodeURIComponent;
export const ORG_LIMITS = { name: 80, botName: 60, logoBytes: 256 * 1024, domains: 10, admins: 20 };
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Never select logo_data unless serving the logo.
export const ORG_FIELDS = "id,name,bot_name,logo_version,domains,admin_emails,setup_done,member_plan";

export function cleanText(v, max) {
  return String(v ?? "").replace(/[\u0000-\u001F\u007F<>]/g, "").replace(/[–—]/g, "-").replace(/\s+/g, " ").trim().slice(0, max);
}
export function sanitizeBotName(v) {
  const s = cleanText(v, ORG_LIMITS.botName);
  return s.length >= 2 ? s : null;
}
export function defaultBotName(orgName) {
  return cleanText(`${cleanText(orgName, 48)} Notetaker`, ORG_LIMITS.botName);
}
export function emailDomain(email) {
  const m = /^[^@\s]+@([a-z0-9.-]+\.[a-z]{2,})$/i.exec(String(email || "").trim());
  return m ? m[1].toLowerCase() : null;
}
// Public webmail domains can never identify a company.
const PUBLIC_DOMAINS = new Set(["gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "live.com", "yahoo.com", "icloud.com", "me.com", "proton.me", "protonmail.com", "aol.com", "gmx.com", "yandex.com"]);
export function normalizeDomains(list) {
  const out = [];
  for (const d of Array.isArray(list) ? list : String(list || "").split(/[\s,;]+/)) {
    const v = String(d || "").trim().toLowerCase().replace(/^@/, "");
    if (/^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/.test(v) && !PUBLIC_DOMAINS.has(v) && !out.includes(v)) out.push(v);
  }
  return out.slice(0, ORG_LIMITS.domains);
}
export function normalizeEmails(list) {
  const out = [];
  for (const e of Array.isArray(list) ? list : String(list || "").split(/[\s,;]+/)) {
    const v = String(e || "").trim().toLowerCase();
    if (emailDomain(v) && !out.includes(v)) out.push(v);
  }
  return out.slice(0, ORG_LIMITS.admins);
}

// Logo: data URL of a real PNG/JPEG/WEBP (magic bytes checked; SVG refused because it can carry script).
export function parseLogo(dataUrl) {
  const m = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ""));
  if (!m) throw Object.assign(new Error("invalid_logo"), { status: 400 });
  const bytes = Buffer.from(m[2], "base64");
  if (!bytes.length || bytes.length > ORG_LIMITS.logoBytes) throw Object.assign(new Error("logo_too_large"), { status: 400 });
  const magic = { "image/png": (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
    "image/jpeg": (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
    "image/webp": (b) => b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP" };
  if (!magic[m[1]](bytes)) throw Object.assign(new Error("invalid_logo"), { status: 400 });
  return { mime: m[1], bytes, dataUrl: `data:${m[1]};base64,${bytes.toString("base64")}` };
}

export function roleFor(org, email) {
  return (org?.admin_emails || []).includes(String(email || "").toLowerCase()) ? "admin" : "member";
}
export function orgSummary(org, role) {
  if (!org) return null;
  return {
    id: org.id, name: org.name, botName: org.bot_name || defaultBotName(org.name),
    logoVersion: org.logo_version || 0, setupDone: !!org.setup_done, role: role === "admin" ? "admin" : "member",
  };
}

// The user's org (joining by email domain the first time). Returns { org, role } or null. The org row carries
// settings (company admin console, api/lib/org-settings.js); someone an admin removed never re-joins by domain.
export async function resolveOrg(sb, user) {
  if (!user?.id) return null;
  if (user.org_id) {
    const q = `organizations?id=eq.${enc(user.org_id)}`;
    const org = (await withoutColumn(() => sb(`${q}&select=${ORG_FIELDS},settings`), () => sb(`${q}&select=${ORG_FIELDS}`)))?.[0];
    if (!org) return null;
    const role = roleFor(org, user.email) === "admin" ? "admin" : (user.org_role === "admin" ? "admin" : "member");
    return { org, role };
  }
  const domain = emailDomain(user.email);
  if (!domain || PUBLIC_DOMAINS.has(domain)) return null;
  const q = `organizations?domains=cs.${enc("{" + domain + "}")}&order=created_at.asc&limit=1`;
  const org = (await withoutColumn(() => sb(`${q}&select=${ORG_FIELDS},settings`), () => sb(`${q}&select=${ORG_FIELDS}`)))?.[0];
  if (!org) return null;
  const removed = Array.isArray(org.settings?.removed) ? org.settings.removed.map((e) => String(e).toLowerCase()) : [];
  if (removed.includes(String(user.email || "").toLowerCase())) return null;
  const role = roleFor(org, user.email);
  // Admin console toggle: when auto-join is off, a domain match alone does not seat random employees. Admins the
  // superadmin listed explicitly in admin_emails still join (that is an explicit invite, not random auto-join).
  if (org.settings?.autoJoinByDomain === false && role !== "admin") return null;
  // The company's plan (organizations.member_plan) comes with the seat.
  const patch = { org_id: org.id, org_role: role, ...(org.setup_done && org.bot_name ? { notetaker_name: org.bot_name } : {}), ...(org.member_plan ? { plan: org.member_plan } : {}) };
  // Only attach users not already in another org (guards a concurrent attach).
  await sb(`app_users?id=eq.${enc(user.id)}&org_id=is.null`, { method: "PATCH", body: patch });
  return { org, role };
}

// Mirror the org's bot name into every member (the column all bot-dispatch paths read).
export async function syncMembersBotName(sb, orgId, botName) {
  if (!botName) return;
  await sb(`app_users?org_id=eq.${enc(orgId)}`, { method: "PATCH", body: { notetaker_name: botName } });
}
