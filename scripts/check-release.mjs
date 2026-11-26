// Read-only, local configuration gate. Does NOT make provider, DB, billing or
// recording requests, print values, or certify a deployment as production-ready.
import { existsSync, readFileSync } from "node:fs";
import { parseEnv } from "node:util";
const env = { ...process.env };
for (const file of [".env", ".env.local"]) if (existsSync(file)) {
  for (const [key, value] of Object.entries(parseEnv(readFileSync(file, "utf8")))) if (!Object.hasOwn(process.env, key)) env[key] = value;
}
const failures = [];
const required = ["APP_URL", "APP_ALLOWED_EMAILS", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GOOGLE_REDIRECT_URI", "SHARE_SESSION_SECRET", "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "ANTHROPIC_API_KEY", "OPENAI_API_KEY", "BOT_ORCHESTRATOR_URL", "ORCH_SHARED_SECRET", "BOT_INGEST_SECRET", "CRON_SECRET", "R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_PRIVATE_BUCKET", "STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET", "AI_DAILY_BUDGET_UNITS", "AI_USER_DAILY_BUDGET_UNITS"];
for (const key of required) if (!env[key]?.trim()) failures.push(`Missing: ${key}`);
for (const key of ["AI_DAILY_BUDGET_UNITS", "AI_USER_DAILY_BUDGET_UNITS"]) if (env[key] && (!/^\d+$/.test(env[key]) || Number(env[key]) <= 0 || !Number.isSafeInteger(Number(env[key])))) failures.push(`Invalid positive integer: ${key}`);
for (const key of ["SHARE_SESSION_SECRET", "ORCH_SHARED_SECRET", "BOT_INGEST_SECRET", "CRON_SECRET"]) if (env[key] && env[key].length < 32) failures.push(`Use at least 32 random characters: ${key}`);
if (env.R2_PRIVATE_BUCKET && env.R2_PRIVATE_BUCKET === env.R2_BUCKET) failures.push("R2_PRIVATE_BUCKET must differ from the legacy bucket");
if (env.APP_ALLOWED_EMAILS?.split(/[\s,;]+/).includes("*")) failures.push("Closed access cannot contain a wildcard");
for (const key of ["APP_URL", "SUPABASE_URL", "BOT_ORCHESTRATOR_URL", "GOOGLE_REDIRECT_URI"]) if (env[key]) {
  try { const url = new URL(env[key]); if (url.protocol !== "https:" || url.username || url.password) failures.push(`Production requires a clean HTTPS URL: ${key}`); }
  catch { failures.push(`Invalid URL: ${key}`); }
}
console.log("Local release configuration (values redacted; no remote changes)");
for (const failure of failures) console.log(`BLOCKED: ${failure}`);
console.log("Manual release evidence still required: applied migrations, private bucket/public-access OFF, OAuth reconnect, paid provider E2E, Stripe test, 2h recording, delete/restore rehearsal, coordinated staging and rollback approval.");
if (!failures.length) console.log("PASS: local configuration presence/shape only. This is NOT launch approval.");
process.exitCode = failures.length ? 1 : 0;
