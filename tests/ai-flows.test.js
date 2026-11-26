import test, { beforeEach, after } from "node:test";
import assert from "node:assert/strict";

process.env.SUPABASE_URL = "https://db.invalid";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-key";
process.env.ANTHROPIC_API_KEY = "test-provider-key";
process.env.ELEVENLABS_API_KEY = "test-dubbing-key";
process.env.AI_DAILY_BUDGET_UNITS = "100000";
process.env.AI_USER_DAILY_BUDGET_UNITS = "10000";
process.env.R2_ACCOUNT_ID = "a".repeat(32);
process.env.R2_PRIVATE_BUCKET = "test-private";
process.env.R2_ACCESS_KEY_ID = "test-access";
process.env.R2_SECRET_ACCESS_KEY = "test-secret";
delete process.env.DEEPL_API_KEY;
const originalFetch = globalThis.fetch;
const { default: documentHandler } = await import("../api/document.js");
const { default: slidesHandler } = await import("../api/slides.js");
const { default: artifactsHandler } = await import("../api/artifacts.js");
const { default: anthropicHandler } = await import("../api/anthropic.js");
const { default: importHandler } = await import("../api/transcript-import.js");
const { default: translateHandler } = await import("../api/pretranslate.js");
const { default: dubHandler } = await import("../api/dub.js");
const { default: meetingsHandler } = await import("../api/meetings.js");
const { consumeQuota, artifactKey } = await import("../api/lib/limits.js");

let state, sequence = 0;
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const month = () => new Date().toISOString().slice(0, 7);
const token = "a".repeat(48);
const response = () => ({ statusCode: 200, headers: {}, status(code) { this.statusCode = code; return this; }, setHeader(k, v) { this.headers[k] = v; }, json(body) { this.body = body; return this; }, end(body) { this.body = body; return this; } });
const req = (body, { auth = true, method = "POST" } = {}) => ({ method, headers: auth ? { cookie: "om_session=test" } : {}, body, query: body });
async function run(handler, body, options) { const res = response(); await handler(req(body, options), res); return res; }

beforeEach(() => {
  delete process.env.APP_INTERNAL_EMAILS;
  delete process.env.APP_ALLOWED_EMAILS;
  const uid = `user-${++sequence}`;
  state = {
    uid, user: { id: uid, email: "santiago@octoplusteam.com", plan: "starter", usage: {} },
    meeting: { id: "meeting-1", user_id: uid, title: "Private meeting", status: "done", reports: [{ summary: "We agreed to launch.", transcript: "Ana: We agreed to launch." }] },
    artifacts: [], reservations: [], imports: [], reports: [], calls: [], providerCalls: [], providerStatus: 200,
    providerText: JSON.stringify({ title: "Launch", sections: [{ heading: "Decision", bullets: ["Launch"] }] }),
  };
  process.env.ANTHROPIC_API_KEY = "test-provider-key";
  delete process.env.OPENAI_API_KEY;
  globalThis.fetch = async (input, options = {}) => {
    const url = new URL(input), method = options.method || "GET";
    const body = typeof options.body === "string" ? JSON.parse(options.body) : options.body || null;
    if (url.hostname === "api.anthropic.com") {
      state.providerCalls.push(body);
      if (state.providerStatus !== 200) return json({ error: { message: state.providerError || "private provider failure" } }, state.providerStatus);
      if (state.translate) return json({ content: [{ type: "text", text: JSON.stringify(JSON.parse(body.messages[0].content).map((x) => `translated:${x}`)) }] });
      return json({ content: [{ type: "text", text: state.providerText }] });
    }
    if (url.hostname === "api.elevenlabs.io") {
      state.providerCalls.push({ dubbing: true, method });
      if (state.playback) { state.playbackOptions=options; return new Response(new Uint8Array([1]),{status:206,headers:{"content-type":"video/mp4","content-range":"bytes 0-0/10","content-length":"1"}}); }
      return json({ dubbing_id: "dub-1", status: "dubbing" });
    }
    assert.equal(url.hostname, "db.invalid", "No external service is allowed in these tests");
    const table = url.pathname.split("/").at(-1), p = url.searchParams;
    state.calls.push({ table, method, body, query: p.toString() });
    if (table === "ai_take_budget") return state.budgetUnavailable ? json({ error: "private DB error" }, 500) : json(state.budgetDenied ? { ok: false, error: "budget_exhausted" } : { ok: true });
    if (table === "ai_save_media_report") {
      const m = state.imports.find((m)=>m.id===body.p_meeting_id);
      if (!m || m.status === "skipped" || m.stage_info?.deletion) return json({ok:false});
      if (body.p_report) state.reports.push({meeting_id:m.id,user_id:m.user_id,...body.p_report});
      Object.assign(m,body.p_patch||{});
      return json({ok:true});
    }
    if (table === "ai_reserve_quota") {
      const kind = body.p_kind, rawPlan = state.user.plan;
      const plan = ["internal", "unlimited"].includes(rawPlan) ? "enterprise" : Object.hasOwn(body.p_caps, rawPlan) ? rawPlan : "free";
      const used = state.user.usage?.[month()]?.[kind] || 0;
      const cap = body.p_caps[plan]; // Explicit JSON null means unlimited, even for a projected Free row.
      if (cap !== null && used >= cap) return json({ ok: false, error: cap === 0 ? "upgrade_required" : "limit", cap, used });
      if (state.reservations.some((r) => r.akey === body.p_akey && r.kind === kind && r.status === "pending")) return json({ ok: false, error: "generation_in_progress" });
      const r = { id: body.p_reservation_id, user_id: body.p_user_id, kind, akey: body.p_akey, status: "pending" };
      state.reservations.push(r);
      state.user.usage = { ...state.user.usage, [month()]: { ...state.user.usage?.[month()], [kind]: used + 1 } };
      return json({ ok: true, reservationId: r.id, cap, used: used + 1 });
    }
    if (table === "ai_release_quota") {
      const r = state.reservations.find((r) => r.id === body.p_reservation_id && r.user_id === body.p_user_id);
      if (!r) return json({ ok: false });
      if (r.status === "pending") { state.user.usage[month()][r.kind]--; r.status = "released"; }
      return json({ ok: true });
    }
    if (table === "ai_commit_artifact") {
      if (state.persistenceFailure) return json({ error: "private storage failure" }, 500);
      const r = state.reservations.find((r) => r.id === body.p_reservation_id && r.user_id === body.p_user_id);
      if (!r || r.status !== "pending") return json({ ok: false });
      const artifact = { user_id: r.user_id, kind: r.kind, akey: r.akey, payload: body.p_payload, meta: body.p_meta };
      state.artifacts = state.artifacts.filter((a) => !(a.kind === r.kind && a.akey === r.akey && a.user_id === r.user_id));
      state.artifacts.push(artifact); r.status = "committed";
      return json({ ok: true });
    }
    if (table === "sessions") return json([{ user_id: state.uid }]);
    if (table === "app_users") {
      if (method === "GET") return json([{ ...state.user, usage: structuredClone(state.user.usage) }]);
      if (method === "PATCH") {
        const expected = p.get("usage");
        const matches = expected === "is.null" ? state.user.usage == null : expected === `eq.${JSON.stringify(state.user.usage)}`;
        if (!matches) return json([]);
        state.user.usage = body.usage;
        return json([{ id: state.uid }]);
      }
    }
    if (table === "meetings") {
      if (method === "POST") { state.imports.push({ ...body }); return json([body]); }
      if (method === "PATCH") {
        if (body.dubs && p.get("id") === `eq.${state.meeting.id}`) {
          const filter = p.get("dubs");
          if (filter && filter !== `eq.${JSON.stringify(state.meeting.dubs)}` && !(filter === "is.null" && state.meeting.dubs == null)) return json([]);
          state.meeting.dubs = body.dubs; return json([{ id: state.meeting.id }]);
        }
        const row = state.imports.find((m) => `eq.${m.id}` === p.get("id"));
        if (row) Object.assign(row, body);
        return json(row ? [{ id: row.id }] : []);
      }
      if (p.has("shares")) return json(state.personalShare ? [{ ...state.meeting, shares: [{ token, email: "viewer@example.com", role: "Viewer" }] }] : []);
      if (p.has("share_token")) return json(state.publicShare ? [state.meeting] : []);
      if (p.get("user_id") && p.get("user_id") !== `eq.${state.meeting.user_id}` && !state.imports.length) return json([]);
      if (p.get("id")?.startsWith("eq.") && p.get("id") !== `eq.${state.meeting.id}`) return json(state.imports.filter((m) => `eq.${m.id}` === p.get("id")));
      if (p.get("id")?.startsWith("in.") && !p.get("id").includes(state.meeting.id)) return json([]);
      return json([state.meeting]);
    }
    if (table === "reports") {
      if (method === "POST") { state.reports.push(body); return json([body]); }
      if (method === "PATCH") { state.reports.push(body); return json([body]); }
      return json([{ subtitles: {} }]);
    }
    if (table === "artifacts") {
      if (state.persistenceFailure && method !== "GET") return json({ message: "storage failed" }, 500);
      if (method === "POST") {
        assert.equal(p.get("on_conflict"), "user_id,kind,akey");
        state.artifacts = state.artifacts.filter((a) => !(a.kind === body.kind && a.akey === body.akey && a.user_id === body.user_id));
        state.artifacts.push(body); return json([body]);
      }
      assert.equal(method, "GET", "Saving artifacts must never delete a previous generation");
      return json(state.artifacts.filter((a) => (!p.get("kind") || `eq.${a.kind}` === p.get("kind")) && (!p.get("user_id") || `eq.${a.user_id}` === p.get("user_id"))));
    }
    throw new Error(`Unexpected mocked request ${method} ${table}`);
  };
});
after(() => { globalThis.fetch = originalFetch; });

test("unauthenticated generation fails before exposing provider configuration", async () => {
  delete process.env.ANTHROPIC_API_KEY;
  const res = await run(documentHandler, { meetingId: "meeting-1" }, { auth: false });
  assert.equal(res.statusCode, 401); assert.equal(state.providerCalls.length, 0);
});

test("the free plan stays gated and never consumes usage", async () => {
  state.user.plan = "free";
  const res = await run(documentHandler, { meetingId: "meeting-1" });
  assert.equal(res.statusCode, 403); assert.equal(res.body.error, "upgrade_required");
  assert.equal(state.providerCalls.length, 0); assert.deepEqual(state.user.usage, {});
});

test("configured internal account generates and commits while its stored Free plan stays unchanged", async () => {
  process.env.APP_INTERNAL_EMAILS = state.user.email;
  state.user.plan = "free";
  const res = await run(documentHandler, { meetingId: "meeting-1" });
  assert.equal(res.statusCode, 200);
  assert.equal(state.providerCalls.length, 1);
  assert.equal(state.user.plan, "free");
  assert.equal(state.reservations[0].status, "committed");
  assert.equal(state.artifacts.length, 1);
  assert.equal(state.calls.filter((call) => call.table === "ai_take_budget").length, 1);
  assert.equal(state.calls.filter((call) => call.table === "ai_commit_artifact").length, 1);
});

test("forging an internal email or plan in a request cannot elevate an ordinary Free account", async () => {
  process.env.APP_INTERNAL_EMAILS = "santiago@octoplusteam.com";
  process.env.APP_ALLOWED_EMAILS = "ordinary@example.com";
  state.user.email = "ordinary@example.com"; state.user.plan = "free";
  const res = await run(documentHandler, { meetingId: "meeting-1", email: "santiago@octoplusteam.com", user: { id: state.uid, email: "santiago@octoplusteam.com" }, plan: "enterprise" });
  assert.equal(res.statusCode, 403); assert.equal(res.body.error, "upgrade_required");
  assert.equal(state.providerCalls.length, 0); assert.deepEqual(state.user.usage, {});
});

test("internal entitlements do not bypass operational budgets and a denied attempt releases its reservation", async () => {
  process.env.APP_INTERNAL_EMAILS = state.user.email;
  state.user.plan = "free"; state.budgetDenied = true;
  const res = await run(documentHandler, { meetingId: "meeting-1" });
  assert.equal(res.statusCode, 429); assert.equal(res.body.error, "budget_exhausted");
  assert.equal(state.providerCalls.length, 0);
  assert.equal(state.reservations[0].status, "released");
  assert.equal(state.user.usage[month()].doc, 0);
  assert.equal(state.calls.filter((call) => call.table === "ai_take_budget").length, 1);
  assert.equal(state.calls.some((call) => call.table === "ai_commit_artifact"), false);
});

test("provider authentication failures are actionable, sanitized, and restore quota", async () => {
  state.providerStatus = 401;
  const res = await run(documentHandler, { meetingId: "meeting-1" });
  assert.equal(res.statusCode, 503); assert.equal(res.body.error, "ai_credentials_invalid");
  assert.equal(state.user.usage[month()].doc, 0);
  assert.doesNotMatch(JSON.stringify(res.body), /private provider failure/);
});

test("provider credit failures are distinct from the app monthly plan limit", async () => {
  state.providerStatus = 400; state.providerError = "Your credit balance is too low to access the Anthropic API";
  const res = await run(documentHandler, { meetingId: "meeting-1" });
  assert.equal(res.body.error, "ai_credits_exhausted"); assert.equal(state.user.usage[month()].doc, 0);
});

test("malformed AI output does not spend a document allowance", async () => {
  state.providerText = "not a document";
  const res = await run(documentHandler, { meetingId: "meeting-1" });
  assert.equal(res.statusCode, 502); assert.equal(state.user.usage[month()].doc, 0);
});

test("failed persistence preserves the old artifact and releases reserved quota", async () => {
  const old = { user_id: state.uid, kind: "doc", akey: "meeting-1", payload: { title: "Previous" } };
  state.artifacts.push(old); state.persistenceFailure = true;
  const res = await run(documentHandler, { meetingId: "meeting-1", regenerate: true });
  assert.equal(res.statusCode, 503); assert.equal(state.user.usage[month()].doc, 0);
  assert.deepEqual(state.artifacts, [old]);
});

test("successful documents persist, and cached reads work without provider credentials", async () => {
  const first = await run(documentHandler, { meetingId: "meeting-1" });
  assert.equal(first.statusCode, 200); assert.equal(state.user.usage[month()].doc, 1);
  delete process.env.ANTHROPIC_API_KEY;
  const second = await run(documentHandler, { meetingId: "meeting-1" });
  assert.equal(second.statusCode, 200); assert.equal(second.body.cached, true); assert.equal(state.providerCalls.length, 1);
  assert.deepEqual(state.artifacts[0].meta.meetingIds, ["meeting-1"]);
});

test("exhausted or unavailable operational budgets block providers and refund the monthly reservation", async () => {
  state.budgetDenied = true;
  let result = await run(documentHandler, { meetingId: "meeting-1" });
  assert.equal(result.statusCode, 429); assert.equal(result.body.error, "budget_exhausted");
  assert.equal(state.user.usage[month()].doc, 0); assert.equal(state.providerCalls.length, 0);
  state.budgetDenied = false; state.budgetUnavailable = true;
  result = await run(documentHandler, { meetingId: "meeting-1" });
  assert.equal(result.statusCode, 503); assert.equal(result.body.error, "limits_unavailable");
  assert.equal(state.user.usage[month()].doc, 0); assert.equal(state.providerCalls.length, 0);
});

test("cached artifacts bypass spending budgets, but deleted meetings cannot return them", async () => {
  await run(documentHandler, { meetingId: "meeting-1" });
  state.budgetUnavailable = true;
  assert.equal((await run(documentHandler, { meetingId: "meeting-1" })).statusCode, 200);
  state.meeting.stage_info = { deletion: { pending: true } };
  assert.equal((await run(documentHandler, { meetingId: "meeting-1" })).statusCode, 403);
  assert.equal(state.providerCalls.length, 1);
});

test("a signed-in shared viewer cannot charge their account or force owner regeneration", async () => {
  state.meeting.user_id = "other-owner"; state.publicShare = true;
  const res = await run(documentHandler, { meetingId: "meeting-1", shareToken: token, regenerate: true });
  assert.equal(res.statusCode, 403); assert.equal(res.body.error, "owner_required");
  assert.equal(state.providerCalls.length, 0); assert.deepEqual(state.user.usage, {});
});

test("shared viewers read the actual owner's cached artifact", async () => {
  state.meeting.user_id = "other-owner"; state.publicShare = true;
  state.artifacts.push({ user_id: "other-owner", kind: "doc", payload: { title: "Owner doc", sections: [{ heading: "Decision", bullets: ["Launch"] }] } });
  const res = await run(documentHandler, { meetingId: "meeting-1", shareToken: token, regenerate: true });
  assert.equal(res.statusCode, 200); assert.equal(res.body.doc.title, "Owner doc"); assert.equal(state.providerCalls.length, 0);
});

test("an unverified personal share cannot read cached AI documents", async () => {
  state.personalShare = true;
  const res = await run(documentHandler, { meetingId: "meeting-1", shareToken: token }, { auth: false });
  assert.equal(res.statusCode, 401); assert.equal(state.providerCalls.length, 0);
});

test("concurrent requests compete for the last quota slot without lost updates", async () => {
  state.user.usage = { [month()]: { doc: 14 } };
  const results = await Promise.all([consumeQuota(state.uid, "doc"), consumeQuota(state.uid, "doc")]);
  assert.equal(results.filter((r) => r.ok).length, 1); assert.equal(state.user.usage[month()].doc, 15);
});

test("slide attachment images survive reopening a saved deck", async () => {
  state.providerText = JSON.stringify({ title: "Deck", slides: [{ layout: "imageText", title: "Photo", imageRef: "img_0" }] });
  const first = await run(slidesHandler, { meetingId: "meeting-1", images: [{ mediaType: "image/jpeg", data: "YWJj" }] });
  assert.equal(first.statusCode, 200); assert.deepEqual(first.body.images, ["data:image/jpeg;base64,YWJj"]);
  const second = await run(slidesHandler, { meetingId: "meeting-1" });
  assert.deepEqual(second.body.images, first.body.images); assert.equal(state.providerCalls.length, 1);
});

test("requested AI images cannot silently downgrade when integration is missing", async () => {
  const res = await run(slidesHandler, { meetingId: "meeting-1", withImages: true });
  assert.equal(res.body.error, "images_not_configured"); assert.deepEqual(state.user.usage, {});
});

test("artifact discovery includes image decks", async () => {
  state.artifacts.push({ user_id: state.uid, kind: "deck_img" });
  const res = await run(artifactsHandler, { meetingId: "meeting-1" }, { method: "GET" });
  assert.equal(res.body.deck, true);
});

test("anonymous artifact discovery is closed even without meeting parameters", async () => {
  const res = await run(artifactsHandler, {}, { method: "GET", auth: false });
  assert.equal(res.statusCode, 401);
});

test("concurrent dubbing starts create only one billable provider job", async () => {
  state.meeting.capture_mode = "media_api"; state.meeting.recording_url = `r2:private/${state.uid}/meeting-1/recording.mp4`; state.meeting.dubs = {};
  const results = await Promise.all([run(dubHandler, { action: "start", meetingId: "meeting-1", lang: "es" }), run(dubHandler, { action: "start", meetingId: "meeting-1", lang: "es" })]);
  assert.equal(state.providerCalls.length, 1, JSON.stringify(results.map((r) => r.body)));
  assert.equal(state.meeting.dubs.es.id, "dub-1");
  assert.equal(results.filter((r) => r.statusCode === 200).length, 1);
  assert.equal(results.filter((r) => r.statusCode === 409).length, 1);
});

test("dub HEAD reports total size privately and cancels its upstream body",async()=>{
  state.meeting.dubs={en:{id:"dub-1",status:"dubbed"}};state.playback=true;
  const res=response();await dubHandler({method:"HEAD",url:"/api/dub?meetingId=meeting-1&lang=en",headers:{cookie:"om_session=test"}},res);
  assert.equal(res.statusCode,200);assert.equal(res.headers["Content-Length"],"10");
  assert.equal(res.headers["Content-Range"],undefined);assert.equal(res.headers["Cache-Control"],"private, no-store");
  assert.equal(state.playbackOptions.headers.Range,"bytes=0-0");assert.equal(state.playbackOptions.signal.aborted,true);
});

test("dub playback denies malformed ranges and shared playback for a revoked owner before downloading",async()=>{
  state.meeting.dubs={en:{id:"dub-1",status:"dubbed"}};
  let res=response();await dubHandler({method:"GET",url:"/api/dub?meetingId=meeting-1&lang=en",headers:{cookie:"om_session=test",range:"bytes=3-2"}},res);
  assert.equal(res.statusCode,416);assert.equal(state.providerCalls.length,0);
  state.publicShare=true;state.user.email="removed@example.invalid";
  res=response();await dubHandler({method:"GET",url:`/api/dub?meetingId=meeting-1&lang=en&share=${token}`,headers:{}},res);
  assert.equal(res.statusCode,401);assert.equal(state.providerCalls.length,0);
});

test("the client proxy strips paid tools, streams and unbounded provider parameters", async () => {
  const res = await run(anthropicHandler, { model: "untrusted-model", max_tokens: -20, messages: [{ role: "user", content: "Hello" }], tools: [{ type: "web_search" }], stream: true });
  assert.equal(res.statusCode, 200);
  assert.equal(state.providerCalls[0].tools, undefined); assert.equal(state.providerCalls[0].stream, undefined);
  assert.equal(state.providerCalls[0].max_tokens, 1); assert.equal(state.providerCalls[0].model, "claude-sonnet-4-6");
});

test("transcript imports persist real reports and repeated imports are idempotent", async () => {
  state.providerText = JSON.stringify({ summary: "Launch agreed", participants: [{ name: "Ana" }], scores: { overall: 70 } });
  const input = { title: "Imported call", transcript: "[00:01] Ana: We agreed to launch." };
  const first = await run(importHandler, input);
  assert.equal(first.statusCode, 200); assert.match(first.body.meetingId, /^[a-f0-9-]{36}$/);
  assert.equal(state.imports[0].status, "done"); assert.equal(state.reports.at(-1).summary, "Launch agreed");
  const second = await run(importHandler, input);
  assert.equal(second.body.meetingId, first.body.meetingId); assert.equal(second.body.cached, true); assert.equal(state.providerCalls.length, 1);
});

test("failed transcript analysis keeps the original source for retry", async () => {
  state.providerStatus = 401;
  const res = await run(importHandler, { title: "Import", transcript: "Ana: private source" });
  assert.equal(res.body.error, "ai_credentials_invalid"); assert.equal(state.imports[0].status, "error");
  assert.equal(state.reports[0].transcript, "Ana: private source");
});

test("long subtitle sets are chunked without truncation or blank padding", async () => {
  state.translate = true;
  const texts = Array.from({ length: 101 }, (_, i) => `Line ${i}`);
  const res = await run(translateHandler, { meetingId: "meeting-1", lang: "English", texts });
  assert.equal(res.statusCode, 200); assert.equal(res.body.lines.length, 101);
  assert.equal(res.body.lines[100], "translated:Line 100"); assert.equal(state.providerCalls.length, 3);
});

test("artifact keys deduplicate and order multi-meeting selections", () => {
  assert.equal(artifactKey(["b", "a", "a"]), artifactKey(["a", "b"]));
});

test("listing historical reports never regenerates their empty summaries", async () => {
  state.meeting.bot_id = "legacy-bot";
  state.meeting.reports = [{ summary: "", transcript: "Ana: ".repeat(30) }];
  const res = await run(meetingsHandler, {}, { method: "GET" });
  assert.equal(res.statusCode, 200); assert.equal(state.providerCalls.length, 0);
  assert.equal(res.body.meetings[0].reports[0].summary, "");
});

for (const [name, invalid] of [
  ["null section", { title: "Doc", sections: [null] }],
  ["object title", { title: { text: "Doc" }, sections: [{ heading: "Section" }] }],
  ["paragraph string instead of list", { title: "Doc", sections: [{ heading: "Section", paragraphs: "Text" }] }],
  ["object bullet", { title: "Doc", sections: [{ heading: "Section", bullets: [{ text: "Text" }] }] }],
  ["null action item", { title: "Doc", sections: [{ heading: "Section" }], actionItems: [null] }],
  ["object label", { title: "Doc", sections: [{ heading: "Section" }], summaryLabel: { text: "Summary" } }],
  ["object content", { title: "Doc", sections: [{ heading: "Section" }], content: { text: "Text" } }],
]) {
  test(`invalid document output (${name}) is rejected without saving or spending quota`, async () => {
    state.providerText = JSON.stringify(invalid);
    const res = await run(documentHandler, { meetingId: "meeting-1" });
    assert.equal(res.statusCode, 502); assert.equal(res.body.error, "doc_parse_failed");
    assert.equal(state.artifacts.length, 0); assert.equal(state.user.usage[month()].doc, 0);
  });
}

for (const [name, slide] of [
  ["null slide", null],
  ["object title", { layout: "bullets", title: { text: "Title" } }],
  ["object bullet", { layout: "bullets", title: "Title", bullets: [{ text: "Text" }] }],
  ["column array", { layout: "twoColumn", title: "Title", left: [] }],
  ["null timeline event", { layout: "timeline", title: "Title", events: [null] }],
  ["object body", { layout: "imageText", title: "Title", body: { text: "Text" } }],
]) {
  test(`invalid presentation output (${name}) is rejected without saving or spending quota`, async () => {
    state.providerText = JSON.stringify({ title: "Deck", slides: [slide] });
    const res = await run(slidesHandler, { meetingId: "meeting-1" });
    assert.equal(res.statusCode, 502); assert.equal(res.body.error, "deck_parse_failed");
    assert.equal(state.artifacts.length, 0); assert.equal(state.user.usage[month()].deck, 0);
  });
}

test("malformed legacy document caches are rejected before reaching the renderer", async () => {
  state.artifacts.push({ user_id: state.uid, kind: "doc", payload: { title: "Old", sections: [null] } });
  const res = await run(documentHandler, { meetingId: "meeting-1" });
  assert.equal(res.statusCode, 502); assert.equal(res.body.error, "artifact_invalid");
  assert.equal(state.providerCalls.length, 0); assert.deepEqual(state.user.usage, {});
});

test("malformed legacy presentation caches are rejected before reaching the renderer", async () => {
  state.artifacts.push({ user_id: state.uid, kind: "deck", payload: { deck: { title: "Old", slides: [null] } } });
  const res = await run(slidesHandler, { meetingId: "meeting-1" });
  assert.equal(res.statusCode, 502); assert.equal(res.body.error, "artifact_invalid");
  assert.equal(state.providerCalls.length, 0); assert.deepEqual(state.user.usage, {});
});
