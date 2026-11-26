// Durable reservations: SQL locks the user row, reclaims stale reservations, then commits
// the artifact and its monthly allowance in one transaction. No in-memory fallback.
import crypto from "node:crypto";
import { sb } from "./supa.js";
import { PLANS } from "./plan.js";
import { LimitError, limitRpc } from "./ai-budget.js";
import { isInternalAccount } from "./internal-plan.js";

const enc = encodeURIComponent;

// A stable key for one meeting or a set of meetings (order-independent).
export function artifactKey(ids) {
  const arr = [...new Set((Array.isArray(ids) ? ids : [ids]).filter(Boolean).map(String))].sort();
  if (arr.length === 1) return arr[0];
  return "set_" + crypto.createHash("sha1").update(arr.join(",")).digest("hex").slice(0, 24);
}

export async function getArtifact(userId, kind, akey) {
  const r = await sb(`artifacts?user_id=eq.${enc(userId)}&kind=eq.${enc(kind)}&akey=eq.${enc(akey)}&select=payload,meta,updated_at&limit=1`);
  return r && r[0] ? r[0] : null;
}

export async function saveArtifact(userId, kind, akey, payload, meta, reservation) {
  if (!reservation?.reservationId || reservation.userId !== userId || reservation.kind !== kind || reservation.akey !== akey) throw new Error("A matching generation reservation is required");
  const result = await limitRpc("ai_commit_artifact", { p_user_id: userId, p_reservation_id: reservation.reservationId, p_payload: payload, p_meta: meta || {} });
  if (!result.ok) throw new LimitError(409, "generation_expired", "La generación venció antes de guardarse. Volvé a intentar.");
  reservation.charged = false;
}

export async function consumeQuota(userId, kind, akey = crypto.randomUUID()) {
  if (!["doc", "deck", "deck_img"].includes(kind)) throw new Error("Unknown generation quota");
  // SQL reads the current plan under lock; definitions stay in plan.js, not a second price table.
  const caps = Object.fromEntries(Object.entries(PLANS).map(([plan, value]) => [plan, Number.isFinite(value[kind]) ? value[kind] : null]));
  if (process.env.APP_INTERNAL_EMAILS?.trim()) {
    let rows;
    try { rows = await sb(`app_users?id=eq.${enc(userId)}&select=id,email,plan`); }
    catch { throw new LimitError(503, "limits_unavailable", "No se pudo verificar el acceso a generación. Volvé a intentar."); }
    // Only the database identity may opt into the server's internal entitlement. Keep
    // reservations, commits and separate operational budgets active for these users.
    if (rows?.[0]?.id === userId && isInternalAccount(rows[0])) {
      const internalCap = Number.isFinite(PLANS.enterprise[kind]) ? PLANS.enterprise[kind] : null;
      for (const plan of [...Object.keys(caps), "internal", "unlimited"]) caps[plan] = internalCap;
    }
  }
  const result = await limitRpc("ai_reserve_quota", { p_user_id: userId, p_kind: kind, p_akey: akey, p_caps: caps, p_reservation_id: crypto.randomUUID() });
  if (result.error === "generation_in_progress") throw new LimitError(409, "generation_in_progress", "Esta generación ya está en curso. Esperá un momento antes de volver a intentar.");
  if (result.error === "not_authenticated") throw new LimitError(401, "not_authenticated", "Iniciá sesión para generar contenido.");
  if (result.ok ? !/^[a-f0-9-]{36}$/i.test(result.reservationId || "") : !["upgrade_required", "limit"].includes(result.error)) throw new LimitError(503, "limits_unavailable", "No se pudo verificar la reserva de generación. Volvé a intentar.");
  return { ...result, userId, kind, akey, charged: result.ok };
}

export async function releaseQuota(reservation) {
  if (!reservation?.charged || !reservation.reservationId) return;
  const result = await limitRpc("ai_release_quota", { p_user_id: reservation.userId, p_reservation_id: reservation.reservationId });
  if (!result.ok) throw new Error("Generation reservation could not be released");
  reservation.charged = false;
}
