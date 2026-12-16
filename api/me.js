// Returns the current logged-in user (from the session cookie), or null.
// Also flags whether the Gmail send and Calendar read permissions are granted, so the app can prompt for a
// one-click reconnect (instead of failing silently: no email on share, no bot on any meeting).
import { currentUser } from "./lib/session.js";
import { sb } from "./lib/supa.js";
import { hasLiveCoach } from "./lib/live.js";
import { resolveOrg, orgSummary } from "./lib/org.js";
import { orgPolicySummary } from "./lib/org-settings.js";
import { isInternalAccount } from "./lib/internal-plan.js";
import { grantsCalendarRead } from "./lib/google-scopes.js";
import { getBotSender } from "./lib/email.js";

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store, max-age=0");
  try {
    const user = await currentUser(req);
    if (user) {
      user.liveCoach = hasLiveCoach(user); // premium add-on (not in any plan)
      user.internal = isInternalAccount(user); // shows the internal Companies admin tab
      // Company account (white-label): joins by email domain on first sight; never blocks /api/me.
      try {
        const found = await resolveOrg(sb, user);
        user.org = found ? { ...orgSummary(found.org, found.role), ...orgPolicySummary(found.org, { ...user, org_id: found.org.id, org_role: found.role }) } : null;
      } catch (e) { user.org = null; }
      try {
        const tk = (await sb(`oauth_tokens?user_id=eq.${user.id}&provider=eq.google&select=scope,expiry,refresh_token`))[0];
        // A grant Google stopped renewing (its refresh token is cleared on invalid_grant, lib/google.js) is as
        // good as none: the bot would silently stop joining, so the app asks to reconnect.
        const live = !!tk && (!!tk.refresh_token || (!!tk.expiry && new Date(tk.expiry) > new Date()));
        user.gmailReady = live && !!(tk.scope && tk.scope.includes("gmail.send"));
        // Without Calendar read the bot never sees (or joins) a meeting: the app asks to reconnect.
        user.calendarReady = live && grantsCalendarRead(tk.scope);
      } catch (e) { /* ignore - leave gmailReady/calendarReady undefined */ }
      // Admins: is the mailbox that sends every report email alive? (renews its token; a dead one also
      // triggers the one-time admin alert in lib/google.js)
      if (user.internal) { try { user.botMailboxReady = !!(await getBotSender({ timeoutMs: 4000 })); } catch (e) { /* leave undefined */ } }
    }
    res.status(200).json({ user });
  } catch (e) {
    console.error("/api/me error:", e && (e.message || e));
    res.status(200).json({ user: null });
  }
}
