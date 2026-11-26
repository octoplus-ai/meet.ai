// Central plan definitions + per-plan enforcement helpers. app_users.plan is set by the Stripe
// webhook (free | starter | pro | business; enterprise/internal handled below). EVERYTHING that
// costs real money or is a paid feature reads its cap/flag from here, so pricing changes live in one
// place. New recording reservations fail closed if billing/usage cannot be verified.
// This does not interrupt a recording that has already started.
import { sb } from "./supa.js";
import { effectivePlanForUser } from "./internal-plan.js";

const enc = encodeURIComponent;
const INF = Infinity;

// doc/deck/deck_img = AI generations per calendar month (keys match consumeQuota's `kind`).
// maxMeetingMin = hard meeting-length cap (Free 60m; paid at the requested 2h maximum).
// recordHoursMonth = monthly recording budget (Infinity = "Unlimited" as shown on every paid plan).
// features = boolean paid-feature gates.
export const PLANS = {
  free:       { doc: 0,   deck: 0,   deck_img: 0,   maxMeetingMin: 60,  recordHoursMonth: 5,   features: {} },
  starter:    { doc: 15,  deck: 10,  deck_img: 10,  maxMeetingMin: 120, recordHoursMonth: INF, features: { dubbing: true, autoJoin: true } },
  pro:        { doc: 40,  deck: 30,  deck_img: 30,  maxMeetingMin: 120, recordHoursMonth: INF, features: { dubbing: true, autoJoin: true, extension: true } },
  business:   { doc: 200, deck: 100, deck_img: 100, maxMeetingMin: 120, recordHoursMonth: INF, features: { dubbing: true, autoJoin: true, extension: true, dashboards: true } },
  enterprise: { doc: INF, deck: INF, deck_img: INF, maxMeetingMin: 120, recordHoursMonth: INF, features: { dubbing: true, autoJoin: true, extension: true, dashboards: true, sso: true } },
};

// Normalize any raw plan string to a known key. "internal"/"unlimited" (our own accounts) = enterprise
// so we never accidentally gate ourselves; anything unknown falls back to the free tier.
export function planKey(plan) {
  const p = String(plan || "free").toLowerCase();
  if (p === "internal" || p === "unlimited") return "enterprise";
  return PLANS[p] ? p : "free";
}

export function limitsForPlan(plan) { return PLANS[planKey(plan)]; }
export function hasFeature(plan, feat) { return !!limitsForPlan(plan).features[feat]; }

// Null means missing user or unavailable billing data; callers must not grant paid work.
export async function getPlan(userId) {
  try {
    const u = await sb(`app_users?id=eq.${enc(userId)}&select=id,email,plan`);
    return u && u[0] ? planKey(effectivePlanForUser(u[0])) : null;
  } catch (e) { return null; }
}

// Minutes RECORDED this calendar month (done meetings that started this month), for the Free tier's
// monthly recording budget. null distinguishes unavailable tracking from real zero usage.
export async function recordedMinutesThisMonth(userId) {
  try {
    const from = new Date(); from.setUTCDate(1); from.setUTCHours(0, 0, 0, 0);
    const rows = await sb(`meetings?user_id=eq.${enc(userId)}&status=eq.done&start_time=gte.${enc(from.toISOString())}&select=duration_min`);
    if (!Array.isArray(rows)) return null;
    return rows.reduce((a, r) => {
      const minutes = Number(r.duration_min || 0);
      if (!Number.isFinite(minutes) || minutes < 0) throw new Error("Invalid usage data");
      return a + minutes;
    }, 0);
  } catch (e) { return null; }
}

// Recording gate used at bot-arming time. A temporary lookup failure returns an actionable
// unavailable result, never an unlimited recording authorization.
export async function recordingGate(userId) {
  const plan = await getPlan(userId);
  if (!plan) return { maxMeetingMin: 0, allow: false, unavailable: true, reason: "Recording access could not be verified. Please try again." };
  const lim = PLANS[plan];
  if (lim.recordHoursMonth === INF) return { maxMeetingMin: lim.maxMeetingMin, allow: true, plan };
  const usedMin = await recordedMinutesThisMonth(userId);
  if (usedMin === null) return { maxMeetingMin: 0, allow: false, plan, unavailable: true, reason: "Recording usage could not be verified. Please try again." };
  const allow = usedMin < lim.recordHoursMonth * 60;
  return { maxMeetingMin: lim.maxMeetingMin, allow, plan, usedMin, capMin: lim.recordHoursMonth * 60, reason: allow ? undefined : "monthly recording limit reached" };
}
