// Returns the current logged-in user (from the session cookie), or null.
// Also flags whether the Gmail send permission is granted, so the app can prompt for a
// one-click reconnect (instead of failing silently when sharing by email).
import { currentUser } from "./lib/session.js";
import { sb } from "./lib/supa.js";
import { getValidToken } from "./lib/google.js";

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store, max-age=0");
  try {
    const account = await currentUser(req);
    // app_users also holds integration credentials; never serialize the raw row.
    const user = account ? { id: account.id, email: account.email, name: account.name, picture: account.picture, plan: account.plan } : null;
    if (user) {
      try {
        const tk = await sb(`oauth_tokens?user_id=eq.${user.id}&provider=eq.google&select=scope`);
        const googleReady = !!(await getValidToken(user.id));
        user.googleReconnectRequired = !googleReady;
        user.gmailReady = googleReady && !!(tk[0] && tk[0].scope && tk[0].scope.includes("gmail.send"));
      } catch (e) { /* ignore - leave gmailReady undefined */ }
    }
    res.status(200).json({ user });
  } catch (e) {
    console.error("/api/me error:", e && (e.message || e));
    res.status(200).json({ user: null });
  }
}
