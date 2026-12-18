import test from "node:test";
import assert from "node:assert/strict";
import {
  sanitizeBotName, defaultBotName, emailDomain, normalizeDomains, normalizeEmails, parseLogo,
  roleFor, orgSummary, resolveOrg, syncMembersBotName, ORG_LIMITS,
} from "../api/lib/org.js";

const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4f60000000049454e44ae426082", "hex");
const dataUrl = (mime, buf) => `data:${mime};base64,${buf.toString("base64")}`;

test("bot name: cleaned, dash-free, 2..60 chars; default is '<Company> Notetaker'", () => {
  assert.equal(sanitizeBotName("  Acme   Notetaker "), "Acme Notetaker");
  assert.equal(sanitizeBotName("Acme — Bot<script>"), "Acme - Botscript");
  assert.equal(sanitizeBotName("x"), null);
  assert.equal(sanitizeBotName("a".repeat(100)).length, ORG_LIMITS.botName);
  assert.equal(defaultBotName("Acme"), "Acme Notetaker");
});

test("domains: company domains only (no webmail), deduped, capped", () => {
  assert.deepEqual(normalizeDomains("Acme.com, @acme.com; gmail.com bad_domain acme.co.uk"), ["acme.com", "acme.co.uk"]);
  assert.equal(normalizeDomains(Array.from({ length: 20 }, (_, i) => `c${i}.com`)).length, ORG_LIMITS.domains);
  assert.equal(emailDomain("Ana@Acme.COM"), "acme.com");
  assert.equal(emailDomain("nope"), null);
  assert.deepEqual(normalizeEmails("A@acme.com, a@acme.com, bad"), ["a@acme.com"]);
});

test("logo: only real PNG/JPEG/WEBP under the size cap; SVG and spoofed types refused", () => {
  assert.equal(parseLogo(dataUrl("image/png", PNG)).mime, "image/png");
  assert.throws(() => parseLogo(dataUrl("image/svg+xml", Buffer.from("<svg onload=alert(1)>"))), /invalid_logo/);
  assert.throws(() => parseLogo(dataUrl("image/png", Buffer.from("<html>not a png</html>"))), /invalid_logo/);
  assert.throws(() => parseLogo(dataUrl("image/jpeg", PNG)), /invalid_logo/);
  assert.throws(() => parseLogo(dataUrl("image/png", Buffer.concat([PNG, Buffer.alloc(ORG_LIMITS.logoBytes)]))), /logo_too_large/);
  assert.throws(() => parseLogo("javascript:alert(1)"), /invalid_logo/);
});

test("roles and summary never expose admin emails or domains", () => {
  const org = { id: "o", name: "Acme", bot_name: null, logo_version: 2, setup_done: false, admin_emails: ["boss@acme.com"], domains: ["acme.com"] };
  assert.equal(roleFor(org, "Boss@acme.com"), "admin");
  assert.equal(roleFor(org, "ana@acme.com"), "member");
  assert.deepEqual(orgSummary(org, "admin"), { id: "o", name: "Acme", botName: "Acme Notetaker", logoVersion: 2, setupDone: false, role: "admin" });
});

function fakeSb(orgs, patches) {
  return async (path, opts = {}) => {
    if ((opts.method || "GET") === "PATCH") { patches.push({ path, body: opts.body }); return null; }
    if (path.startsWith("organizations?id=eq.")) return orgs.filter((o) => path.includes(encodeURIComponent(o.id)));
    if (path.startsWith("organizations?domains=cs.")) { const d = decodeURIComponent(path.split("cs.")[1].split("&")[0]).slice(1, -1); return orgs.filter((o) => o.domains.includes(d)); }
    throw new Error("unexpected " + path);
  };
}

test("resolveOrg: joins by email domain once, as admin if listed, inheriting the bot name when set up", async () => {
  const org = { id: "11111111-1111-1111-1111-111111111111", name: "Acme", bot_name: "Acme Notetaker", setup_done: true, admin_emails: ["boss@acme.com"], domains: ["acme.com"] };
  const patches = [];
  const r = await resolveOrg(fakeSb([org], patches), { id: "u1", email: "boss@acme.com" });
  assert.equal(r.role, "admin");
  assert.equal(patches.length, 1);
  assert.match(patches[0].path, /org_id=is\.null/);
  assert.deepEqual(patches[0].body, { org_id: org.id, org_role: "admin", notetaker_name: "Acme Notetaker" });
});

test("resolveOrg: webmail and unknown domains never join a company", async () => {
  const patches = [];
  const sb = fakeSb([{ id: "o", name: "X", domains: ["acme.com"], admin_emails: [] }], patches);
  assert.equal(await resolveOrg(sb, { id: "u", email: "ana@gmail.com" }), null);
  assert.equal(await resolveOrg(sb, { id: "u", email: "ana@other.com" }), null);
  assert.equal(patches.length, 0);
});

test("resolveOrg: when auto-join by domain is off, a matching member stays out; an admin listed by email still joins", async () => {
  const org = { id: "33333333-3333-3333-3333-333333333333", name: "Acme", bot_name: null, setup_done: false,
    admin_emails: ["boss@acme.com"], domains: ["acme.com"], settings: { autoJoinByDomain: false } };
  const patches = [];
  const sb = fakeSb([org], patches);
  // A random employee from the domain no longer seats automatically.
  assert.equal(await resolveOrg(sb, { id: "u-rand", email: "new.hire@acme.com" }), null);
  assert.equal(patches.length, 0);
  // The admin listed explicitly in admin_emails is an explicit invite, not a random join: still seats.
  const admin = await resolveOrg(sb, { id: "u-boss", email: "boss@acme.com" });
  assert.equal(admin?.role, "admin");
  assert.equal(patches.length, 1);
});

test("resolveOrg: existing member keeps org; setup not done does not overwrite the bot name", async () => {
  const org = { id: "22222222-2222-2222-2222-222222222222", name: "Beta", bot_name: null, setup_done: false, admin_emails: [], domains: ["beta.io"] };
  const patches = [];
  const sb = fakeSb([org], patches);
  const joined = await resolveOrg(sb, { id: "u2", email: "x@beta.io" });
  assert.deepEqual(patches[0].body, { org_id: org.id, org_role: "member" });
  const member = await resolveOrg(sb, { id: "u2", email: "x@beta.io", org_id: org.id, org_role: "admin" });
  assert.equal(joined.role, "member"); assert.equal(member.role, "admin");
});

test("syncMembersBotName mirrors the name to every member", async () => {
  const patches = [];
  await syncMembersBotName(fakeSb([], patches), "o1", "Acme Notetaker");
  assert.deepEqual(patches, [{ path: "app_users?org_id=eq.o1", body: { notetaker_name: "Acme Notetaker" } }]);
  await syncMembersBotName(fakeSb([], patches), "o1", "");
  assert.equal(patches.length, 1);
});
