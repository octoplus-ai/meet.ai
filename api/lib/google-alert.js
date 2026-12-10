// One email to the internal admins the moment Google PERMANENTLY refuses to renew an account's access
// (invalid_grant: expired or revoked). For the bot mailbox that means no report email goes out; for a user it
// means the bot stops seeing their calendar and joining their meetings. Both failed silently for months before
// (the bot mailbox died on 2026-07-10). Sent through channels that do not depend on the dead account: the SMTP
// backup when configured, else each admin's own Gmail. Best-effort: never throws.
import { sb } from "./supa.js";
import { sendMail, sendViaGmail, BOT_SENDER_EMAIL } from "./email.js";

const APP = "https://meet.octoplusteam.com/";
const enc = encodeURIComponent;
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

export function adminEmails(env = process.env) {
  const list = String(env.APP_INTERNAL_EMAILS || "").split(",").map((e) => e.trim().toLowerCase()).filter(Boolean);
  return [...new Set([...list, "santiago@octoplusteam.com"])].filter((e) => e !== BOT_SENDER_EMAIL);
}

export function disconnectNotice(email) {
  if (email === BOT_SENDER_EMAIL) return {
    subject: "OctoMeet: el buzón que envía los reportes se desconectó",
    text: `Google rechazó renovar el acceso de ${email}, el buzón que envía los reportes por mail.\n\n`
      + "Mientras siga así, los usuarios no reciben los reportes por mail (salvo quien tenga su propio Gmail conectado para enviar, o si hay un SMTP de respaldo configurado).\n\n"
      + `Para reconectarlo: abrí una ventana de incógnito, entrá a ${APP}api/auth/google/start?perm=full con ${email} y marcá todas las casillas. Los mails pendientes salen solos después.`,
  };
  return {
    subject: `OctoMeet: ${email} se desconectó de Google`,
    text: `Google rechazó renovar el acceso de ${email}.\n\n`
      + `Hasta que vuelva a entrar a ${APP} y dé acceso al calendario, el bot no ve sus reuniones ni se une a ellas. La app ya le muestra el aviso para reconectar.`,
  };
}

export async function alertGoogleDisconnected(userId, { database = sb, smtp = sendMail, gmail = sendViaGmail, tokenFor, env = process.env, logger = console } = {}) {
  try {
    const email = String((await database(`app_users?id=eq.${enc(userId)}&select=email`))?.[0]?.email || "").toLowerCase();
    const admins = adminEmails(env).filter((a) => a !== email);
    if (!email || !admins.length) return { sent: 0 };
    const { subject, text } = disconnectNotice(email);
    const html = `<div style="font-family:system-ui,sans-serif;font-size:14px;line-height:1.5">${esc(text).replace(/\n/g, "<br>")}</div>`;
    const viaSmtp = await smtp({ to: admins, subject, html, text, fromName: "OctoMeet AI" }).catch(() => null);
    if (viaSmtp?.ok) { logger.log("[google-alert] sent via smtp"); return { sent: admins.length, via: "smtp" }; }
    // No SMTP: each admin emails themselves from their own Gmail (needs gmail.send; skipped otherwise).
    const getToken = tokenFor || (await import("./google.js")).getValidToken;
    let sent = 0;
    for (const admin of admins) {
      const id = (await database(`app_users?email=eq.${enc(admin)}&select=id`).catch(() => []))?.[0]?.id;
      if (!id || id === userId) continue;
      const token = await getToken(id, { timeoutMs: 5000 }).catch(() => null);
      if (!token) continue;
      const r = await gmail(token, { to: admin, subject, html, text, fromName: "OctoMeet AI", fromAddress: admin }, { timeoutMs: 10000 }).catch(() => null);
      if (r?.ok) sent++;
    }
    logger.log("[google-alert] sent via admin gmail:", sent);
    return { sent, via: "gmail" };
  } catch {
    logger.error("[google-alert] could not send");
    return { sent: 0 };
  }
}
