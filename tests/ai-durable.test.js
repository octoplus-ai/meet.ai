// Actual PostgreSQL SQL/roles in local WASM; no network or production credentials.
// PGlite uses one connection: these tests exercise concurrent submissions, not multi-session load.
import test, { before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { PLANS } from "../api/lib/plan.js";

const db = new PGlite();
const uid = "11111111-1111-4111-a111-111111111111", other = "22222222-2222-4222-a222-222222222222";
const mid = "33333333-3333-4333-a333-333333333333", meta = JSON.stringify({ meetingIds: [mid] });
const caps = Object.fromEntries(Object.entries(PLANS).map(([k, v]) => [k, Number.isFinite(v.doc) ? v.doc : null]));
const row = async (sql, args = []) => (await db.query(sql, args)).rows[0];
const rpc = async (name, args = []) => (await row(`select public.${name}(${args.map((_, i) => `$${i + 1}`).join(",")}) as result`, args)).result;
const reserve = (key = randomUUID(), id = randomUUID(), user = uid) => rpc("ai_reserve_quota", [user, "doc", key, JSON.stringify(caps), id]);
const budget = (user = uid, units = 50, userCap = 100, globalCap = 150, max = 30, id = randomUUID()) => rpc("ai_take_budget", [user, "chat", max, units, userCap, globalCap, id]);
const usage = async () => (await row("select usage from public.app_users where id=$1", [uid])).usage;
let month;

before(async () => {
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
    CREATE TABLE public.app_users (id uuid PRIMARY KEY, email text, plan text, usage jsonb);
    CREATE TABLE public.artifacts (user_id uuid NOT NULL, kind text NOT NULL, akey text NOT NULL, payload jsonb, meta jsonb, updated_at timestamptz);
    CREATE TABLE public.reports (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), meeting_id uuid, user_id uuid, summary text, transcript text, coaching jsonb, report_version integer);
    CREATE TABLE public.sessions (token text, expires_at timestamptz);
    CREATE TABLE public.meetings (id uuid PRIMARY KEY, user_id uuid, created_at timestamptz, status text, stage_info jsonb, recording_url text, duration_min numeric);
    CREATE TABLE public.oauth_tokens (user_id uuid);
    CREATE TABLE public.share_otps (token text);
    CREATE TABLE public.bot_jobs (id uuid);`);
  for (const file of ["202610120001_ai_limits.sql", "202610120002_core_guards.sql", "202610120004_media_report_delivery.sql"]) await db.exec(await readFile(new URL(`../supabase/migrations/${file}`, import.meta.url), "utf8"));
  month = (await row("select to_char(timezone('UTC',now()),'YYYY-MM') as month")).month;
});
beforeEach(async () => {
  await db.exec("RESET ROLE; TRUNCATE public.app_users,public.artifacts,public.meetings,public.reports,public.ai_budget_days,public.ai_budget_events,public.ai_quota_reservations;");
  await db.query("insert into public.app_users(id,email,plan,usage) values ($1,'owner@test.invalid','starter','{}'),($2,'other@test.invalid','starter','{}')", [uid, other]);
  await db.query("insert into public.meetings(id,user_id,status) values ($1,$2,'done')", [mid, uid]);
  await db.exec("SET ROLE service_role");
});
after(async () => db.close());

test("actual migrations expose metadata but no tables or RPCs to browser roles", async () => {
  assert.deepEqual(await rpc("ai_limits_readiness"), { ok: true, schemaVersion: 1, privateTables: true, privateFunctions: true, privateCoreTables: true, requiredIndexes: true });
  for (const role of ["anon", "authenticated"]) {
    await db.exec(`RESET ROLE; SET ROLE ${role}`);
    await assert.rejects(() => db.query("select * from public.app_users"), /permission denied/);
    await assert.rejects(() => db.query("select * from public.ai_budget_events"), /permission denied/);
    await assert.rejects(() => rpc("ai_limits_readiness"), /permission denied/);
    await assert.rejects(() => rpc("ai_save_media_report", [uid,mid,null,'{}']), /permission denied/);
  }
});

test("global and per-account daily budgets are atomic, idempotent and independent", async () => {
  const id = randomUUID();
  assert.equal((await budget(uid, 50, 100, 150, 30, id)).ok, true);
  assert.equal((await budget(uid, 50, 100, 150, 30, id)).duplicate, true);
  await assert.rejects(() => budget(other, 50, 100, 150, 30, id), /idempotency conflict/);
  assert.equal((await budget()).ok, true);
  assert.equal((await budget()).error, "budget_exhausted");
  assert.equal((await budget(other)).ok, true);
  assert.equal((await budget(other)).error, "budget_exhausted");
  assert.equal((await row("select units from ai_budget_days where subject='global'")).units, 150);
  assert.equal((await budget(uid, 0)).ok, true, "read-only status requests may pass an exhausted spending budget");
});

test("burst limits use database time; old events expire without process-memory resets", async () => {
  assert.equal((await budget(uid, 1, 100, 100, 1)).ok, true);
  assert.equal((await budget(uid, 1, 100, 100, 1)).error, "rate_limited");
  await db.exec("update ai_budget_events set created_at=now()-interval '61 seconds'");
  assert.equal((await budget(uid, 1, 100, 100, 1)).ok, true);
  await assert.rejects(() => budget(uid, null), /Invalid budget arguments/);
});

test("concurrent submissions cannot exceed the last monthly quota slot", async () => {
  await db.query("update app_users set usage=$1 where id=$2", [JSON.stringify({ [month]: { doc: 14 } }), uid]);
  const out = await Promise.all([reserve(), reserve(), reserve()]);
  assert.equal(out.filter((r) => r.ok).length, 1);
  assert.equal((await usage())[month].doc, 15);
});

test("current billing plan is read under lock; free never gains paid allowances", async () => {
  await db.query("update app_users set plan='free' where id=$1", [uid]);
  assert.equal((await reserve()).error, "upgrade_required");
  assert.deepEqual(await usage(), {});
  await db.query("update app_users set plan='internal' where id=$1", [uid]);
  assert.equal((await reserve()).ok, true);
  assert.equal((await usage())[month].doc, 1);
});

test("same artifact is single-flight and release is tenant-scoped and idempotent", async () => {
  const r = await reserve("meeting-1");
  assert.equal((await reserve("meeting-1")).error, "generation_in_progress");
  assert.equal((await rpc("ai_release_quota", [other, r.reservationId])).ok, false);
  await rpc("ai_release_quota", [uid, r.reservationId]);
  await rpc("ai_release_quota", [uid, r.reservationId]);
  assert.equal((await usage())[month].doc, 0);
});

test("artifact save and consumption commit together; retries never replace committed output", async () => {
  const r = await reserve("meeting-1");
  assert.equal((await rpc("ai_commit_artifact", [uid, r.reservationId, '{"title":"saved"}', meta])).ok, true);
  assert.equal((await rpc("ai_commit_artifact", [uid, r.reservationId, '{"title":"changed"}', meta])).duplicate, true);
  await rpc("ai_release_quota", [uid, r.reservationId]);
  assert.equal((await usage())[month].doc, 1);
  assert.equal((await row("select payload from artifacts")).payload.title, "saved");
});

test("invalid persistence rolls back; old artifact remains and reservation can be refunded", async () => {
  await db.query("insert into artifacts(user_id,kind,akey,payload) values ($1,'doc','meeting-1','{\"title\":\"old\"}')", [uid]);
  const r = await reserve("meeting-1");
  await assert.rejects(() => rpc("ai_commit_artifact", [uid, r.reservationId, null, '{}']), /Invalid artifact/);
  assert.equal((await row("select payload from artifacts")).payload.title, "old");
  await rpc("ai_release_quota", [uid, r.reservationId]);
  assert.equal((await usage())[month].doc, 0);
});

test("crashed reservations expire, refund their original month, and cannot save late output", async () => {
  const r = await reserve("meeting-1");
  await db.query("update ai_quota_reservations set month='2020-01',expires_at=now()-interval '1 second' where id=$1", [r.reservationId]);
  await db.query("update app_users set usage=$1 where id=$2", [JSON.stringify({ "2020-01": { doc: 1 }, [month]: { doc: 3 } }), uid]);
  assert.equal((await rpc("ai_limits_maintenance")).reclaimed, 1);
  assert.equal((await usage())["2020-01"].doc, 0); assert.equal((await usage())[month].doc, 3);
  assert.equal((await rpc("ai_commit_artifact", [uid, r.reservationId, '{}', '{}'])).ok, false);
  assert.equal((await reserve("meeting-1")).ok, true);
});

test("malformed usage fails closed and no budget calls grant unknown accounts", async () => {
  await db.query("update app_users set usage='[]' where id=$1", [uid]);
  await assert.rejects(() => reserve(), /Invalid quota state/);
  assert.equal((await budget(randomUUID())).error, "not_authenticated");
  assert.equal((await row("select count(*)::int as n from ai_budget_events")).n, 0);
});

test("deleted or cross-tenant source meetings cannot be saved by an in-flight generation", async () => {
  const r = await reserve("meeting-1");
  await db.query("update meetings set stage_info='{\"deletion\":{\"pending\":true}}' where id=$1", [mid]);
  assert.equal((await rpc("ai_commit_artifact", [uid, r.reservationId, '{}', meta])).ok, false);
  await db.query("update meetings set stage_info=null,user_id=$1 where id=$2", [other, mid]);
  assert.equal((await rpc("ai_commit_artifact", [uid, r.reservationId, '{}', meta])).ok, false);
  assert.equal((await row("select count(*)::int as n from artifacts")).n, 0);
  await rpc("ai_release_quota", [uid, r.reservationId]);
  assert.equal((await usage())[month].doc, 0);
});

test("media source and final report use a tenant-bound atomic partial upsert, preserving defaults and old report fields", async () => {
  const save = (report,patch={}) => rpc("ai_save_media_report",[uid,mid,report==null?null:JSON.stringify(report),JSON.stringify(patch)]);
  assert.equal((await save({ summary: "old", coaching: { keep: true }, report_version: 2 })).ok,true);
  const original = await row("select * from reports");
  assert.ok(original.id);
  await save({ transcript: "source", user_id: other },{ recording_url: `r2:private/${uid}/${mid}/recording.mp4` });
  let current = await row("select * from reports");
  assert.equal(current.id,original.id); assert.equal(current.user_id,uid); assert.equal(current.summary,"old"); assert.deepEqual(current.coaching,{ keep: true });
  await assert.rejects(() => save({ summary: "invalid replacement" },{ duration_min: "not a number" }), /invalid input syntax/);
  assert.equal((await row("select summary from reports")).summary,"old");
  await save({ summary: "complete" },{ status: "done" });
  assert.equal((await row("select summary from reports")).summary,"complete");
  assert.equal((await row("select status from meetings")).status,"done");
});

test("media report delivery rejects foreign media, unknown fields and late completion after deletion", async () => {
  const save = (user,report,patch={}) => rpc("ai_save_media_report",[user,mid,report==null?null:JSON.stringify(report),JSON.stringify(patch)]);
  assert.equal((await save(other,{ transcript: "foreign" })).ok,false);
  await assert.rejects(() => save(uid,null,{ recording_url: `r2:private/${other}/${mid}/recording.mp4` }),/Invalid recording/);
  await assert.rejects(() => save(uid,{ arbitrary_field: true }),/Invalid report field/);
  await assert.rejects(() => save(uid,null,{ stage_info:{ deletion:null } }),/Invalid delivery stage/);
  await db.query("update meetings set stage_info='{\"deletion\":{\"pending\":true}}' where id=$1",[mid]);
  assert.equal((await save(uid,{ summary:"late" },{ status:"done" })).ok,false);
  assert.equal((await row("select count(*)::int as n from reports")).n,0);
});
