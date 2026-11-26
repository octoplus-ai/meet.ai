// Safety budgets, not prices or customer-plan allowances. All instances share database
// counters. Attempts remain counted on provider failure: timeouts can still be billable.
import { randomUUID } from "node:crypto";
import { sb } from "./supa.js";

export class LimitError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}

export const OPERATION_UNITS = Object.freeze({
  chat: 50, ask: 50, doc: 25, deck: 30, deck_img: 300,
  followup: 15, "followup-send": 0, tts: 1, "transcript-import": 100,
  translate: 100, "dub-start": 300, "dub-status": 0, "dub-account": 0,
  "report-analysis": 100,
});

const unavailable = () => new LimitError(503, "limits_unavailable", "No se pudieron verificar los límites de uso. El administrador debe revisar la configuración y las migraciones.");
export function budgetConfiguration(env = process.env) {
  const positive = (v) => /^\d+$/.test(v || "") && Number.isSafeInteger(Number(v)) && Number(v) > 0;
  if (!positive(env.AI_DAILY_BUDGET_UNITS) || !positive(env.AI_USER_DAILY_BUDGET_UNITS)) throw unavailable();
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) throw unavailable();
  return { daily: Number(env.AI_DAILY_BUDGET_UNITS), userDaily: Number(env.AI_USER_DAILY_BUDGET_UNITS) };
}

export async function limitRpc(name, body) {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) throw unavailable();
  try {
    const result = await sb(`rpc/${name}`, { method: "POST", body });
    if (!result || typeof result !== "object" || typeof result.ok !== "boolean") throw unavailable();
    return result;
  } catch { throw unavailable(); }
}

export async function takeBudget(userId, scope, max, { units = OPERATION_UNITS[scope], requestId = randomUUID() } = {}) {
  const cfg = budgetConfiguration();
  if (!userId || !Object.hasOwn(OPERATION_UNITS, scope) || !Number.isSafeInteger(max) || max < 1 || !Number.isSafeInteger(units) || units < 0) throw unavailable();
  const result = await limitRpc("ai_take_budget", {
    p_user_id: userId, p_scope: scope, p_max_per_minute: max, p_units: units,
    p_user_daily_limit: cfg.userDaily, p_global_daily_limit: cfg.daily, p_request_id: requestId,
  });
  if (!result.ok) {
    if (result.error === "rate_limited") throw new LimitError(429, "rate_limited", "Hay demasiadas solicitudes. Esperá un minuto y volvé a intentar.");
    if (result.error === "budget_exhausted") throw new LimitError(429, "budget_exhausted", "Se alcanzó el límite operativo diario de IA. Volvé a intentar mañana o contactá al administrador.");
    throw unavailable();
  }
  return result;
}
