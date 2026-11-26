import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { parseCookies, issueShareCookie, isShareVerified, beginGoogleOAuth, readGoogleOAuth, sessionUserId, isSameOriginRequest } from "../api/lib/session.js";
import { authorizedShare } from "../api/lib/share.js";
import callback from "../api/auth/google/callback.js";
import start from "../api/auth/google/start.js";
import reportField from "../api/report-field.js";
import sharedReport from "../api/shared-report.js";
import media from "../api/recall/media.js";
import me from "../api/me.js";
import logout from "../api/auth/logout.js";

const TOKEN = "a".repeat(48);
const OTHER = "b".repeat(48);
const EMAIL = "invitee@example.com";
const OWNER = "santiago@octoplusteam.com";
const cookie = (value) => value.split(";")[0];
const request = (extra = {}) => ({ method: "GET", url: "/", headers: {}, ...extra });
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
function response() {
  return { statusCode: 200, headers: {}, body: null,
    setHeader(key, value) { this.headers[key.toLowerCase()] = value; },
    status(value) { this.statusCode = value; return this; },
    json(value) { this.body = value; return this; },
    end(value) { this.body = value; return this; },
    writeHead(value, headers) { this.statusCode = value; Object.assign(this.headers, headers); },
    redirect(value, location) { this.statusCode = value; this.headers.Location = location; },
  };
}

test.beforeEach(() => {
  process.env.SHARE_SESSION_SECRET = "access-test-signing-secret-not-a-real-credential";
  process.env.APP_ALLOWED_EMAILS = "";
});

test("cookie parsing tolerates malformed cookies and preserves equals in values", () => {
  const parsed = parseCookies(request({ headers: { cookie: "bad=%E0%A4%A; valid=a=b; __proto__=safe" } }));
  assert.equal(parsed.valid, "a=b");
  assert.equal(parsed.bad, undefined);
  assert.equal(Object.getPrototypeOf(parsed), null);
});

test("restricted share grants reject forged, tampered, expired and mismatched cookies", (t) => {
  t.mock.method(Date, "now", () => 1000000);
  const valid = cookie(issueShareCookie(TOKEN, EMAIL));
  assert.equal(isShareVerified(request({ headers: { cookie: valid } }), TOKEN, EMAIL), true);
  assert.equal(isShareVerified(request({ headers: { cookie: `om_v_${TOKEN}=1` } }), TOKEN, EMAIL), false);
  assert.equal(isShareVerified(request({ headers: { cookie: valid + "x" } }), TOKEN, EMAIL), false);
  assert.equal(isShareVerified(request({ headers: { cookie: valid } }), TOKEN, "different@example.com"), false);
  assert.equal(isShareVerified(request({ headers: { cookie: valid.replaceAll(TOKEN, OTHER) } }), OTHER, EMAIL), false);
  t.mock.method(Date, "now", () => 1000000 + 86400001);
  assert.equal(isShareVerified(request({ headers: { cookie: valid } }), TOKEN, EMAIL), false);
});

test("OAuth state is browser-bound, expiring, and carries a PKCE verifier", (t) => {
  t.mock.method(Date, "now", () => 1000000);
  const oauth = beginGoogleOAuth({ flow: "share", shareToken: TOKEN });
  const req = request({ headers: { cookie: cookie(oauth.cookie) } });
  const grant = readGoogleOAuth(req, oauth.state);
  assert.equal(grant.flow, "share");
  assert.equal(grant.shareToken, TOKEN);
  assert.equal(createHash("sha256").update(grant.codeVerifier).digest("base64url"), oauth.codeChallenge);
  assert.equal(readGoogleOAuth(request(), oauth.state), null);
  assert.equal(readGoogleOAuth(req, "attacker-state"), null);
  t.mock.method(Date, "now", () => 1600001);
  assert.equal(readGoogleOAuth(req, oauth.state), null);
});

test("OAuth callback rejects an unbound code before calling Google or storage", async (t) => {
  const fetchMock = t.mock.method(globalThis, "fetch", () => { throw new Error("Unexpected network call"); });
  const res = response();
  await callback(request({ url: "/api/auth/google/callback?code=stolen&state=addon" }), res);
  assert.equal(res.statusCode, 400);
  assert.equal(fetchMock.mock.callCount(), 0);
});

test("OAuth starts on its registered callback origin before minting a browser cookie", async () => {
  process.env.GOOGLE_REDIRECT_URI = "https://auth.example.com/api/auth/google/callback";
  try {
    const moved = response();
    await start(request({ url: "/api/auth/google/start?addon=1", headers: { host: "app.example.com" } }), moved);
    assert.equal(moved.headers.Location, "https://auth.example.com/api/auth/google/start?addon=1");
    assert.equal(moved.headers["set-cookie"], undefined);
    const started = response();
    await start(request({ url: "/api/auth/google/start?addon=1", headers: { host: "auth.example.com" } }), started);
    const target = new URL(started.headers.Location);
    assert.equal(target.origin, "https://accounts.google.com");
    assert.equal(target.searchParams.get("code_challenge_method"), "S256");
    assert.equal(target.searchParams.get("redirect_uri"), process.env.GOOGLE_REDIRECT_URI);
    assert.ok(started.headers["set-cookie"].startsWith("om_oauth="));
  } finally { delete process.env.GOOGLE_REDIRECT_URI; }
});

test("returning Google login keeps an existing paid plan and exchanges PKCE", async (t) => {
  process.env.GOOGLE_CLIENT_SECRET = "test-google-secret";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-role";
  const user = { id: "owner", email: OWNER, plan: "business" };
  const oauth = beginGoogleOAuth();
  let pkceSeen = false;
  t.mock.method(globalThis, "fetch", async (url, options = {}) => {
    const u = new URL(url);
    if (u.pathname === "/token") {
      pkceSeen = !!new URLSearchParams(options.body).get("code_verifier");
      return json({ access_token: "test-google-access", expires_in: 3600 });
    }
    if (u.pathname.endsWith("/userinfo")) return json({ email: OWNER, email_verified: true, name: "Owner", picture: "" });
    if (u.pathname.endsWith("/app_users")) {
      if (options.method === "POST") {
        assert.equal(options.headers.Prefer, "resolution=ignore-duplicates");
        return json([]); // existing paid row is left intact
      }
      const patch = JSON.parse(options.body);
      assert.equal(Object.hasOwn(patch, "plan"), false);
      Object.assign(user, patch);
      return json([user]);
    }
    if (u.pathname.endsWith("/oauth_tokens") || u.pathname.endsWith("/sessions")) return json([]);
    throw new Error("Unexpected mock route");
  });
  const res = response();
  await callback(request({ url: `/api/auth/google/callback?code=test&state=${oauth.state}`, headers: { cookie: cookie(oauth.cookie) } }), res);
  assert.equal(res.statusCode, 302);
  assert.equal(res.headers.Location, "/");
  assert.equal(user.plan, "business");
  assert.equal(pkceSeen, true);
  assert.ok(res.headers["set-cookie"].some((c) => c.startsWith("om_session=")));
});

// Emulate PostgREST's insert-on-conflict and partial PATCH semantics in memory.
// Every fetch is intercepted: these regressions never contact Google or Supabase.
function mockOAuthAccountStore(t, { initialUser = null, email = OWNER, beforeProfilePatch } = {}) {
  const previousSecret = process.env.GOOGLE_CLIENT_SECRET;
  const previousKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  process.env.GOOGLE_CLIENT_SECRET = "test-google-secret";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-role";
  t.after(() => {
    if (previousSecret === undefined) delete process.env.GOOGLE_CLIENT_SECRET;
    else process.env.GOOGLE_CLIENT_SECRET = previousSecret;
    if (previousKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = previousKey;
  });
  const store = { user: initialUser ? structuredClone(initialUser) : null, inserts: 0, insertAttempts: 0, patches: [], sessions: 0 };
  t.mock.method(globalThis, "fetch", async (url, options = {}) => {
    const u = new URL(url);
    if (u.origin === "https://oauth2.googleapis.com" && u.pathname === "/token") {
      assert.ok(new URLSearchParams(options.body).get("code_verifier"));
      return json({ access_token: "test-google-access", expires_in: 3600 });
    }
    if (u.origin === "https://www.googleapis.com" && u.pathname.endsWith("/userinfo")) {
      return json({ email, email_verified: true, name: "Updated profile", picture: "https://example.com/avatar.png" });
    }
    if (u.pathname.endsWith("/app_users")) {
      const body = JSON.parse(options.body);
      if (options.method === "POST") {
        assert.equal(u.searchParams.get("on_conflict"), "email");
        assert.equal(options.headers.Prefer, "resolution=ignore-duplicates");
        assert.equal(body.plan, "free");
        assert.equal(Object.hasOwn(body, "usage"), false);
        store.insertAttempts++;
        if (!store.user) {
          store.user = { id: "mock-account", usage: {}, ...body };
          store.inserts++;
        }
        return json([]);
      }
      assert.equal(options.method, "PATCH");
      assert.equal(u.searchParams.get("email"), `eq.${email}`);
      assert.equal(options.headers.Prefer, "return=representation");
      assert.deepEqual(Object.keys(body).sort(), ["email", "name", "picture"]);
      assert.ok(store.user);
      if (beforeProfilePatch) beforeProfilePatch(store);
      store.patches.push(body);
      Object.assign(store.user, body);
      return json([store.user]);
    }
    if (u.pathname.endsWith("/oauth_tokens") || u.pathname.endsWith("/sessions")) {
      assert.equal(options.method, "POST");
      assert.equal(JSON.parse(options.body).user_id, store.user.id);
      if (u.pathname.endsWith("/sessions")) store.sessions++;
      return json([]);
    }
    throw new Error("Unexpected mock OAuth route");
  });
  return store;
}

async function completeMockGoogleLogin() {
  const oauth = beginGoogleOAuth();
  const res = response();
  await callback(request({ url: `/api/auth/google/callback?code=test&state=${oauth.state}`, headers: { cookie: cookie(oauth.cookie) } }), res);
  assert.equal(res.statusCode, 302);
  assert.equal(res.headers.Location, "/");
  assert.ok(res.headers["set-cookie"].some((c) => c.startsWith("om_session=")));
}

test("repeated Google logins preserve an internal account plan and all existing usage", async (t) => {
  const usage = { "2026-09": { doc: 7, deck: 2 }, "2026-10": { doc: 11, deck: 4, deck_img: 3 } };
  const store = mockOAuthAccountStore(t, { initialUser: { id: "internal-account", email: OWNER, name: "Old profile", plan: "internal", usage } });
  for (let login = 0; login < 3; login++) {
    await completeMockGoogleLogin();
    assert.equal(store.user.plan, "internal");
    assert.deepEqual(store.user.usage, usage);
  }
  assert.equal(store.user.name, "Updated profile");
  assert.equal(store.inserts, 0);
  assert.equal(store.insertAttempts, 3);
  assert.equal(store.patches.length, 3);
  assert.equal(store.sessions, 3);
});

test("a newly invited Google account is created Free once and remains Free on returning login", async (t) => {
  process.env.APP_ALLOWED_EMAILS = EMAIL;
  const store = mockOAuthAccountStore(t, { email: EMAIL });
  await completeMockGoogleLogin();
  assert.equal(store.user.plan, "free");
  assert.equal(store.user.email, EMAIL);
  assert.deepEqual(store.user.usage, {});
  await completeMockGoogleLogin();
  assert.equal(store.user.plan, "free");
  assert.equal(store.inserts, 1);
  assert.equal(store.insertAttempts, 2);
  assert.equal(store.sessions, 2);
});

test("a concurrent billing change survives the Google login profile update", async (t) => {
  const billedUsage = { "2026-10": { doc: 12, deck: 6 } };
  let billingUpdates = 0;
  const store = mockOAuthAccountStore(t, {
    initialUser: { id: "paid-account", email: OWNER, plan: "starter", usage: { "2026-10": { doc: 3 } } },
    beforeProfilePatch(account) {
      // Billing commits after OAuth's insert attempt but before its profile PATCH.
      account.user.plan = "business";
      account.user.usage = structuredClone(billedUsage);
      billingUpdates++;
    },
  });
  await completeMockGoogleLogin();
  assert.equal(billingUpdates, 1);
  assert.equal(store.user.plan, "business");
  assert.deepEqual(store.user.usage, billedUsage);
  assert.equal(store.user.name, "Updated profile");
  assert.equal(store.inserts, 0);
  assert.equal(store.sessions, 1);
});

test("a removed invited account loses session access and cross-site cookie mutations fail", async (t) => {
  process.env.APP_ALLOWED_EMAILS = EMAIL;
  t.mock.method(globalThis, "fetch", async (url) => {
    const u = new URL(url);
    if (u.pathname.endsWith("/sessions")) {
      assert.ok(u.searchParams.get("expires_at").startsWith("gt."));
      return json([{ user_id: "invited" }]);
    }
    return json([{ id: "invited", email: EMAIL }]);
  });
  const req = request({ headers: { cookie: "om_session=test" } });
  assert.equal(await sessionUserId(req), "invited");
  process.env.APP_ALLOWED_EMAILS = "";
  assert.equal(await sessionUserId(req), null);
  assert.equal(isSameOriginRequest(request({ method: "POST", headers: { host: "meet.octoplusteam.com", origin: "https://attacker.example" } })), false);
  assert.equal(isSameOriginRequest(request({ method: "POST", headers: { host: "meet.octoplusteam.com", origin: "https://meet.octoplusteam.com" } })), true);
});

test("shared access honors identity verification, revocation and the public-link switch", async (t) => {
  const meeting = { id: "meeting", bot_id: "bot", user_id: "owner", link_access: "restricted", shares: [{ token: TOKEN, email: EMAIL, role: "Editor" }] };
  t.mock.method(globalThis, "fetch", async (url) => {
    const u = new URL(url);
    return json(u.searchParams.has("shares") ? [meeting] : []);
  });
  assert.equal(await authorizedShare(request(), TOKEN), null);
  const req = request({ headers: { cookie: cookie(issueShareCookie(TOKEN, EMAIL)) } });
  assert.equal((await authorizedShare(req, TOKEN)).role, "Editor");
  meeting.shares[0].revoked = true;
  assert.equal(await authorizedShare(req, TOKEN), null);
  t.mock.method(globalThis, "fetch", async (url) => json(new URL(url).searchParams.has("shares") ? [] : [meeting]));
  assert.equal(await authorizedShare(request(), OTHER), null);
  meeting.link_access = "public";
  assert.equal((await authorizedShare(request(), OTHER)).role, "Viewer");
});

test("a leaked editor invitation cannot read or modify a report without verified identity", async (t) => {
  const meeting = { id: "meeting", user_id: "owner", shares: [{ token: TOKEN, email: EMAIL, role: "Editor" }] };
  let writes = 0;
  t.mock.method(globalThis, "fetch", async (_url, options = {}) => {
    if (options.method === "PATCH") { writes++; return json([]); }
    return json([meeting]);
  });
  const body = { meetingId: "meeting", shareToken: TOKEN, field: "summary", value: "changed" };
  const denied = response();
  await reportField(request({ method: "POST", body }), denied);
  assert.equal(denied.statusCode, 403);
  assert.equal(writes, 0);
  const readDenied = response();
  await sharedReport(request({ url: `/?token=${TOKEN}`, headers: { cookie: `om_v_${TOKEN}=1` } }), readDenied);
  assert.equal(readDenied.statusCode, 403);
  const allowed = response();
  await reportField(request({ method: "POST", body, headers: { cookie: cookie(issueShareCookie(TOKEN, EMAIL)) } }), allowed);
  assert.equal(allowed.statusCode, 200);
  assert.equal(writes, 1);
});

test("restricted public token cannot fetch recording media", async (t) => {
  t.mock.method(globalThis, "fetch", async (url) => {
    const u = new URL(url);
    assert.ok(u.pathname.includes("/rest/v1/meetings"));
    return json(u.searchParams.has("shares") ? [] : [{ id: "meeting", bot_id: "bot", link_access: "restricted" }]);
  });
  const res = response();
  await media(request({ url: `/api/recall/media?botId=bot&share=${TOKEN}` }), res);
  assert.equal(res.statusCode, 401);
});

test("profile response omits stored integration credentials and flags disconnected Google", async (t) => {
  t.mock.method(globalThis, "fetch", async (url) => {
    const u = new URL(url);
    if (u.pathname.endsWith("/sessions")) return json([{ user_id: "owner" }]);
    if (u.pathname.endsWith("/app_users")) return json([{ id: "owner", email: OWNER, plan: "pro", integrations: { notion: { token: "must-not-leak" } } }]);
    if (u.searchParams.get("select") === "scope") return json([{ scope: "gmail.send" }]);
    return json([]);
  });
  const res = response();
  await me(request({ headers: { cookie: "om_session=test" } }), res);
  assert.equal(res.body.user.googleReconnectRequired, true);
  assert.equal(res.body.user.gmailReady, false);
  assert.equal(res.body.user.integrations, undefined);
  assert.equal(res.body.user.plan, "pro");
});

test("logout-all revokes only the authenticated account, ignoring a submitted foreign user id", async (t) => {
  const deleted = [];
  t.mock.method(globalThis, "fetch", async (url, options = {}) => {
    const u = new URL(url);
    if (options.method === "DELETE") { deleted.push(u.search); return json([]); }
    if (u.pathname.endsWith("/sessions")) return json([{ user_id: "owner" }]);
    return json([{ id: "owner", email: OWNER }]);
  });
  const res = response();
  await logout(request({ method: "POST", headers: { cookie: "om_session=own-token" }, body: { all: true, userId: "other-account" } }), res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(deleted, ["?user_id=eq.owner"]);
  assert.ok(res.headers["set-cookie"].includes("Max-Age=0"));
});

test("logout-all rejects anonymous callers and failed revocation is not reported as success", async (t) => {
  const anonymous = response();
  await logout(request({ method: "POST", body: { all: true } }), anonymous);
  assert.equal(anonymous.statusCode, 401);
  t.mock.method(globalThis, "fetch", async () => { throw new Error("database unavailable"); });
  const failed = response();
  await logout(request({ method: "POST", headers: { cookie: "om_session=own-token" } }), failed);
  assert.equal(failed.statusCode, 503);
  assert.equal(failed.body.ok, undefined);
});
