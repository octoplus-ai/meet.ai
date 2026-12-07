// Pilot access with several users: who may sign in (built-in, staff, testers by email or domain, company
// members) and the admin list in Configuración (add, plan per tester, remove with sign-out).
import test from "node:test";
import assert from "node:assert/strict";
import { accessForEmail, normalizeAccessEntry, usersFilterForEntry } from "../api/lib/access.js";
import { createAccessHandler } from "../api/admin/access.js";

process.env.APP_URL = "https://app.example.test";
process.env.APP_INTERNAL_EMAILS = "staff@octo.example";

// In-memory app_access / organizations / app_users / sessions behind the PostgREST paths the code uses.
function fakeDb({ access = [], orgDomains = [], users = [], sessions = [] } = {}) {
  const db = { access: access.map((a) => ({ ...a })), users: users.map((u) => ({ ...u })), sessions: sessions.map((s) => ({ ...s })), calls: [] };
  const decode = (p) => decodeURIComponent(p);
  const usersMatching = (path) => {
    const like = /email=like\.\*([^&]+)/.exec(path), eq = /email=eq\.([^&]+)/.exec(path), inn = /email=in\.\(([^)]*)\)/.exec(path), ids = /id=in\.\(([^)]*)\)/.exec(path);
    if (like) return db.users.filter((u) => u.email.endsWith(decode(like[1])));
    if (eq) return db.users.filter((u) => u.email === decode(eq[1]));
    if (inn) { const set = decode(inn[1]).split(","); return db.users.filter((u) => set.includes(u.email)); }
    if (ids) { const set = decode(ids[1]).split(","); return db.users.filter((u) => set.includes(u.id)); }
    return [];
  };
  db.sb = async (path, opts = {}) => {
    const method = opts.method || "GET";
    db.calls.push({ path, method, body: opts.body });
    if (path.startsWith("app_access?entry=in.(")) { const set = decode(/in\.\(([^)]*)\)/.exec(path)[1]).split(","); return db.access.filter((a) => set.includes(a.entry)); }
    if (path.startsWith("app_access?select")) return db.access;
    if (path.startsWith("app_access?on_conflict")) { const row = { ...opts.body }; db.access = db.access.filter((a) => a.entry !== row.entry).concat(row); return [row]; }
    if (path.startsWith("app_access?entry=eq.")) {
      const entry = decode(path.split("entry=eq.")[1]);
      const hit = db.access.filter((a) => a.entry === entry);
      if (method === "PATCH") hit.forEach((a) => Object.assign(a, opts.body));
      if (method === "DELETE") db.access = db.access.filter((a) => a.entry !== entry);
      return hit;
    }
    if (path.startsWith("organizations?domains=cs.")) { const d = decode(path).match(/\{([^}]+)\}/)[1]; return orgDomains.includes(d) ? [{ id: "org-1" }] : []; }
    if (path.startsWith("app_users?")) {
      const rows = usersMatching(path);
      if (method === "PATCH") rows.forEach((u) => Object.assign(u, opts.body));
      return rows;
    }
    if (path.startsWith("sessions?user_id=eq.") && method === "DELETE") { const id = decode(path.split("eq.")[1]); db.sessions = db.sessions.filter((s) => s.user_id !== id); return null; }
    throw new Error("unexpected " + method + " " + path);
  };
  return db;
}

test("entries: emails and company domains are normalized; public mailbox domains and junk are refused", () => {
  assert.equal(normalizeAccessEntry("  Ana.Perez@Client.Example "), "ana.perez@client.example");
  assert.equal(normalizeAccessEntry("@Client.Example"), "@client.example");
  assert.equal(normalizeAccessEntry("client.example"), "@client.example");
  for (const bad of ["@gmail.com", "gmail.com", "@outlook.com", "nope", "a@b", "@", "", null, "x@y.com,z@w.com", "<script>@x.com"]) assert.equal(normalizeAccessEntry(bad), null, String(bad));
  assert.equal(usersFilterForEntry("@client.example"), "email=like.*%40client.example");
  assert.equal(usersFilterForEntry("ana@client.example"), "email=eq.ana%40client.example");
});

test("who gets in: built-in and staff without a lookup, testers by email or domain with their plan, company members", async () => {
  const db = fakeDb({ access: [{ entry: "ana@client.example", plan: "pro" }, { entry: "@client.example", plan: "free" }, { entry: "solo@other.example", plan: "free" }], orgDomains: ["acme.example"] });
  const check = (email) => accessForEmail(email, { database: db.sb });
  assert.deepEqual(await check("santiago@octoplusteam.com"), { allowed: true, source: "builtin", plan: null });
  assert.deepEqual(await check("Staff@Octo.example"), { allowed: true, source: "internal", plan: null });
  assert.equal(db.calls.length, 0, "built-in and staff accounts never hit the database");
  assert.deepEqual(await check("ANA@client.example"), { allowed: true, source: "email", plan: "pro" }, "the exact email wins over its domain");
  assert.deepEqual(await check("bob@client.example"), { allowed: true, source: "domain", plan: "free" });
  assert.deepEqual(await check("solo@other.example"), { allowed: true, source: "email", plan: "free" });
  assert.deepEqual(await check("dev@acme.example"), { allowed: true, source: "company", plan: null });
  assert.equal((await check("someone@other.example")).allowed, false, "a listed email does not open its domain");
  assert.equal((await check("random@gmail.com")).allowed, false);
  assert.equal((await check("not-an-email")).allowed, false);
  await assert.rejects(accessForEmail("bob@client.example", { database: async () => { throw new Error("db down"); } }), "lookup errors propagate so the login fails closed");
});

const user = (email, extra = {}) => ({ id: "id-" + email, email, ...extra });
function call(handler, { method = "GET", body, origin = "https://app.example.test" } = {}) {
  return new Promise((resolve) => {
    const res = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, status(c) { this.code = c; return this; }, json(b) { resolve({ status: this.code, body: b }); } };
    handler({ method, headers: { host: "app.example.test", origin, "content-type": "application/json" }, body }, res);
  });
}

test("admin list: only internal staff can read or change it, and cross-site posts are refused", async () => {
  const db = fakeDb();
  for (const who of [null, user("tester@client.example", { plan: "free" })]) {
    const h = createAccessHandler({ database: db.sb, getUser: async () => who });
    const r = await call(h);
    assert.equal(r.status, who ? 403 : 401);
    assert.equal((await call(h, { method: "POST", body: { action: "add", entry: "x@client.example" } })).status, who ? 403 : 401);
  }
  const staff = createAccessHandler({ database: db.sb, getUser: async () => user("staff@octo.example") });
  assert.equal((await call(staff, { method: "POST", origin: "https://evil.example", body: { action: "add", entry: "x@client.example" } })).status, 403);
  assert.equal(db.access.length, 0);
});

test("admin list: add a tester, set Pro on an existing account, never touch staff or company members", async () => {
  const db = fakeDb({ users: [user("ana@client.example", { plan: "free" }), user("bob@client.example", { plan: "free", org_id: "org-1" }), user("staff@octo.example", { plan: "internal" })] });
  const h = createAccessHandler({ database: db.sb, getUser: async () => user("staff@octo.example") });
  assert.equal((await call(h, { method: "POST", body: { action: "add", entry: "@gmail.com" } })).status, 400);
  assert.equal((await call(h, { method: "POST", body: { action: "add", entry: "ana@client.example", plan: "enterprise" } })).status, 400);
  const added = await call(h, { method: "POST", body: { action: "add", entry: " Ana@Client.example ", note: "  Demo   client  " } });
  assert.equal(added.status, 200);
  assert.deepEqual(db.access.map((a) => [a.entry, a.plan, a.note, a.added_by]), [["ana@client.example", "free", "Demo client", "id-staff@octo.example"]]);
  const pro = await call(h, { method: "POST", body: { action: "plan", entry: "ana@client.example", plan: "pro" } });
  assert.deepEqual([pro.status, pro.body.updatedUsers], [200, 1]);
  assert.equal(db.users[0].plan, "pro");
  await call(h, { method: "POST", body: { action: "add", entry: "@client.example", plan: "pro" } });
  assert.equal(db.users.find((u) => u.email === "bob@client.example").plan, "free", "company members keep their company plan");
  await call(h, { method: "POST", body: { action: "add", entry: "staff@octo.example", plan: "free" } });
  assert.equal(db.users.find((u) => u.email === "staff@octo.example").plan, "internal", "staff accounts are never downgraded");
  assert.equal((await call(h, { method: "POST", body: { action: "plan", entry: "ghost@client.example", plan: "pro" } })).status, 404);
  const list = await call(h);
  assert.equal(list.body.entries.find((e) => e.entry === "ana@client.example").user.email, "ana@client.example", "the list shows who already signed in");
});

test("admin list: removing access signs out only the people no other rule lets in; their data stays", async () => {
  const db = fakeDb({
    access: [{ entry: "ana@client.example", plan: "free" }, { entry: "@client.example", plan: "free" }, { entry: "dev@acme.example", plan: "free" }],
    orgDomains: ["acme.example"],
    users: [user("ana@client.example"), user("bob@client.example"), user("dev@acme.example")],
    sessions: [{ user_id: "id-ana@client.example" }, { user_id: "id-bob@client.example" }, { user_id: "id-dev@acme.example" }],
  });
  const h = createAccessHandler({ database: db.sb, getUser: async () => user("staff@octo.example") });
  let r = await call(h, { method: "POST", body: { action: "remove", entry: "ana@client.example" } });
  assert.deepEqual([r.status, r.body.signedOut], [200, 0], "ana still gets in through the @client.example entry");
  r = await call(h, { method: "POST", body: { action: "remove", entry: "@client.example" } });
  assert.deepEqual([r.status, r.body.signedOut], [200, 2]);
  r = await call(h, { method: "POST", body: { action: "remove", entry: "dev@acme.example" } });
  assert.deepEqual([r.status, r.body.signedOut], [200, 0], "a company member keeps access through the company domain");
  assert.deepEqual(db.sessions.map((s) => s.user_id), ["id-dev@acme.example"]);
  assert.equal(db.users.length, 3, "accounts and their meetings are not deleted");
  assert.equal(db.calls.some((c) => c.method === "DELETE" && c.path.startsWith("app_users")), false);
  assert.equal((await call(h, { method: "POST", body: { action: "remove", entry: "ana@client.example" } })).status, 404);
});
