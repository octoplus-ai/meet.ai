// Company recording-hour pool (organizations.hours_pool): one monthly budget shared by every member,
// counted once per recorded meeting. A colleague's copy of a shared company notetaker meeting
// (org_primary_id set) never counts. Months are calendar months in UTC.
// - recordingGate (plan.js) asks orgPoolState() before arming a bot: past the pool, policy "allow"
//   keeps recording (extra hours are billed in blocks of 100 h), "block" stops new recordings.
// - checkOrgUsageAlerts() runs after each delivered meeting and emails the company admins (and
//   OctoMeet's internal accounts) once at 80% and once at 100% of the month's pool.
// - sendMonthlyReport() is driven by the daily cron: last month's hours, pool, extra blocks to bill.
import { sb } from "./supa.js";
import { getBotSender, sendViaGmail, sendMail } from "./email.js";

const enc = encodeURIComponent;
export const ORG_POOL_FIELDS = "id,name,hours_pool,extra_hours,extra_hours_month,overage_policy,member_plan,admin_emails,usage_alerts,usage_report_month";
export const BLOCK_HOURS = 100;
const ALERT_LEVELS = [100, 80];

export const monthKey = (d = new Date()) => d.toISOString().slice(0, 7);
export const prevMonthKey = (d = new Date()) => monthKey(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1)));
export function monthRange(key) {
  const [y, m] = String(key).split("-").map(Number);
  return { from: new Date(Date.UTC(y, m - 1, 1)).toISOString(), to: new Date(Date.UTC(y, m, 1)).toISOString() };
}
// Pool for a month in minutes (base + that month's extra hours), or null when the company has no pool.
export function poolMinutes(org, key = monthKey()) {
  if (!(org?.hours_pool > 0)) return null;
  const extra = org.extra_hours_month === key ? Math.max(0, org.extra_hours || 0) : 0;
  return (org.hours_pool + extra) * 60;
}

// Minutes the company recorded in a month, in total and per member.
export async function orgUsage(orgId, key = monthKey()) {
  const members = (await sb(`app_users?org_id=eq.${enc(orgId)}&select=id,email,name`)) || [];
  if (!members.length) return { usedMin: 0, meetings: 0, byMember: [] };
  const { from, to } = monthRange(key);
  const rows = (await sb(`meetings?user_id=in.(${members.map((m) => m.id).join(",")})&org_primary_id=is.null&status=eq.done&start_time=gte.${enc(from)}&start_time=lt.${enc(to)}&select=user_id,duration_min&limit=20000`)) || [];
  const per = new Map();
  let usedMin = 0;
  for (const r of rows) {
    const min = Math.max(0, Number(r.duration_min) || 0);
    usedMin += min;
    per.set(r.user_id, (per.get(r.user_id) || 0) + min);
  }
  const byMember = members.map((m) => ({ id: m.id, email: m.email, name: m.name || m.email, minutes: per.get(m.id) || 0 }))
    .filter((m) => m.minutes > 0).sort((a, b) => b.minutes - a.minutes);
  return { usedMin, meetings: rows.length, byMember };
}

// The pool state for a company row, or null when it has no pool.
export async function poolStateForOrg(org, key = monthKey()) {
  const capMin = poolMinutes(org, key);
  if (capMin == null) return null;
  const usage = await orgUsage(org.id, key);
  return { org, key, capMin, usedMin: usage.usedMin, usage };
}
// The pool state for a user's company, or null (no company, or no pool).
export async function orgPoolState(userId) {
  const u = (await sb(`app_users?id=eq.${enc(userId)}&select=org_id`))?.[0];
  if (!u?.org_id) return null;
  const org = (await sb(`organizations?id=eq.${enc(u.org_id)}&select=${ORG_POOL_FIELDS}`))?.[0];
  return org ? poolStateForOrg(org) : null;
}
// What the company admin sees: hours used and available this month.
export function usageSummary(state) {
  if (!state) return null;
  const hours = (min) => Math.round(min / 6) / 10; // one decimal
  return {
    month: state.key, usedHours: hours(state.usedMin), poolHours: hours(state.capMin),
    pct: Math.round((state.usedMin / state.capMin) * 100), overagePolicy: state.org.overage_policy || "allow",
    meetings: state.usage.meetings,
  };
}

// ---- email ------------------------------------------------------------------------------------
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const nf = (n) => new Intl.NumberFormat("es-AR", { maximumFractionDigits: 1 }).format(n);
const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const monthName = (key) => { const [y, m] = key.split("-").map(Number); return `${MONTHS[m - 1]} de ${y}`; };
function internalEmails() {
  return String(process.env.APP_INTERNAL_EMAILS || "").split(",").map((e) => e.trim().toLowerCase()).filter((e) => /^[^@\s]+@[^@\s]+$/.test(e));
}
function frame(title, rowsHtml, note) {
  return `<div style="font-family:Segoe UI,Arial,sans-serif;color:#152221;max-width:560px">
<h2 style="font-size:18px;margin:0 0 12px">${esc(title)}</h2>
<table style="border-collapse:collapse;width:100%;font-size:14px">${rowsHtml}</table>
${note ? `<p style="font-size:13px;color:#5a6b69;margin-top:14px">${esc(note)}</p>` : ""}
<p style="font-size:12px;color:#8a9694;margin-top:18px">OctoMeet AI · meet.octoplusteam.com</p></div>`;
}
const row = (k, v) => `<tr><td style="padding:6px 0;border-bottom:1px solid #e3eaea">${esc(k)}</td><td style="padding:6px 0;border-bottom:1px solid #e3eaea;text-align:right;font-weight:600">${esc(v)}</td></tr>`;

// Each recipient gets their own message (company admins never see each other's or OctoMeet's addresses).
async function sendEach(recipients, subject, html, text) {
  const list = [...new Set((recipients || []).map((e) => String(e || "").trim().toLowerCase()).filter(Boolean))];
  let bot = null;
  try { bot = await getBotSender(); } catch { bot = null; }
  let sent = 0;
  for (const to of list) {
    let ok = false;
    if (bot?.token) ok = !!(await sendViaGmail(bot.token, { to, subject, html, text, fromName: "OctoMeet AI", fromAddress: bot.fromAddress }).catch(() => null))?.ok;
    if (!ok) ok = !!(await sendMail({ to, subject, html, text }).catch(() => null))?.ok;
    if (ok) sent++;
  }
  return sent;
}

// Email once at 80% and once at 100% of the month's pool. The claim (compare-and-set on usage_alerts)
// keeps concurrent deliveries from sending the same alert twice.
export async function checkOrgUsageAlerts(userId) {
  const state = await orgPoolState(userId);
  if (!state) return null;
  const pct = (state.usedMin / state.capMin) * 100;
  const level = ALERT_LEVELS.find((l) => pct >= l) || 0;
  const prior = state.org.usage_alerts && typeof state.org.usage_alerts === "object" ? state.org.usage_alerts : {};
  if (!level || level <= Number(prior[state.key] || 0)) return null;
  // A few months of history is enough. Other keys (driveExport, drive-export.js) are company settings: kept.
  const months = Object.keys(prior).filter((k) => /^\d{4}-\d{2}$/.test(k));
  const keep = [...Object.keys(prior).filter((k) => !months.includes(k)), ...months.sort().slice(-5)];
  const next = Object.fromEntries([...keep.map((k) => [k, prior[k]]), [state.key, level]]);
  const claimed = await sb(`organizations?id=eq.${enc(state.org.id)}&usage_alerts=eq.${enc(JSON.stringify(prior))}`, { method: "PATCH", prefer: "return=representation", body: { usage_alerts: next } });
  if (!claimed?.length) return null;
  const s = usageSummary(state);
  const blocked = state.org.overage_policy === "block";
  const subject = level >= 100
    ? `OctoMeet: ${state.org.name} usó todas las horas de grabación de ${monthName(state.key)}`
    : `OctoMeet: ${state.org.name} usó el ${level}% de las horas de grabación de ${monthName(state.key)}`;
  const note = level >= 100
    ? (blocked ? "Las nuevas reuniones no se van a grabar hasta el mes que viene, salvo que sumen horas adicionales." : `Las reuniones se siguen grabando. Las horas que superen la bolsa se suman en bloques de ${BLOCK_HOURS} horas.`)
    : "Todavía quedan horas este mes. Les avisamos de nuevo si llegan al 100%.";
  const html = frame(subject, row("Horas usadas", `${nf(s.usedHours)} h`) + row("Bolsa del mes", `${nf(s.poolHours)} h`) + row("Porcentaje usado", `${s.pct}%`), note);
  const text = `${subject}\nHoras usadas: ${nf(s.usedHours)} h\nBolsa del mes: ${nf(s.poolHours)} h\nPorcentaje usado: ${s.pct}%\n${note}`;
  await sendEach([...(state.org.admin_emails || []), ...internalEmails()], subject, html, text);
  return level;
}

// Last month's usage report for one company: hours, pool, extra blocks to bill and the top members.
// Claims usage_report_month first, so a retry never sends it twice.
export async function sendMonthlyReport(org, key = prevMonthKey()) {
  const capMin = poolMinutes(org, key);
  if (capMin == null || org.usage_report_month === key) return null;
  const claimed = await sb(`organizations?id=eq.${enc(org.id)}&${org.usage_report_month ? `usage_report_month=eq.${enc(org.usage_report_month)}` : "usage_report_month=is.null"}`, { method: "PATCH", prefer: "return=representation", body: { usage_report_month: key } });
  if (!claimed?.length) return null;
  const usage = await orgUsage(org.id, key);
  const usedH = usage.usedMin / 60, poolH = capMin / 60;
  const overH = Math.max(0, usedH - poolH);
  const blocks = Math.ceil(overH / BLOCK_HOURS - 1e-9);
  const subject = `OctoMeet: reporte de uso de ${org.name}, ${monthName(key)}`;
  const top = usage.byMember.slice(0, 10).map((m) => row(m.name, `${nf(m.minutes / 60)} h`)).join("");
  const html = frame(subject,
    row("Reuniones grabadas", String(usage.meetings)) + row("Horas usadas", `${nf(usedH)} h`) + row("Bolsa del mes", `${nf(poolH)} h`)
    + row("Horas por encima de la bolsa", `${nf(overH)} h`) + row(`Bloques adicionales de ${BLOCK_HOURS} h`, String(blocks))
    + (top ? `<tr><td colspan="2" style="padding:14px 0 4px;font-weight:700">Quién grabó más</td></tr>${top}` : ""),
    "Una reunión con varias personas de la empresa cuenta una sola vez.");
  const text = `${subject}\nReuniones grabadas: ${usage.meetings}\nHoras usadas: ${nf(usedH)} h\nBolsa del mes: ${nf(poolH)} h\nHoras por encima de la bolsa: ${nf(overH)} h\nBloques adicionales de ${BLOCK_HOURS} h: ${blocks}`;
  const sent = await sendEach([...(org.admin_emails || []), ...internalEmails()], subject, html, text);
  return { org: org.id, month: key, usedHours: Math.round(usedH * 10) / 10, poolHours: poolH, blocks, sent };
}
