// Read-only remote schema check. No generation, quota admission, migration or customer rows.
// Invoke explicitly with environment configuration, e.g. node --env-file=.env scripts/check-ai-readiness.mjs.
import { pathToFileURL } from "node:url";
import { budgetConfiguration } from "../api/lib/ai-budget.js";

export async function checkAIReadiness({ env = process.env, fetchImpl = globalThis.fetch } = {}) {
  const failures = [];
  try { budgetConfiguration(env); } catch { failures.push("missing_or_invalid_budget_configuration"); }
  let base;
  try { base = new URL(env.SUPABASE_URL); if (base.protocol !== "https:" || base.username || base.password) throw new Error(); }
  catch { failures.push("invalid_supabase_url"); }
  if (failures.length) return { ok: false, failures };
  try {
    const response = await fetchImpl(`${base.origin}/rest/v1/rpc/ai_limits_readiness`, {
      method: "POST", headers: { "Content-Type": "application/json", apikey: env.SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}` },
      body: "{}", redirect: "error", signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) return { ok: false, failures: ["schema_check_unavailable"] };
    const schema = await response.json();
    if (schema?.ok !== true || schema.schemaVersion !== 1) failures.push("ai_schema_version_missing");
    if (schema?.privateTables !== true) failures.push("ai_tables_not_private");
    if (schema?.privateFunctions !== true) failures.push("ai_functions_not_private");
    if (schema?.privateCoreTables !== true) failures.push("core_tables_not_private");
    if (schema?.requiredIndexes !== true) failures.push("required_indexes_missing");
    return { ok: failures.length === 0, failures };
  } catch { return { ok: false, failures: ["schema_check_unavailable"] }; }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = await checkAIReadiness();
  console.log(JSON.stringify({ check: "ai-readiness", ...result }));
  process.exitCode = result.ok ? 0 : 1;
}
