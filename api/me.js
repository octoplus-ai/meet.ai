// Returns the current logged-in user (from the session cookie), or null.
// Also flags whether the Calendar read permission is granted (so the app can prompt a one-click
// reconnect) and whether the server can send mail (SMTP configured OR grandfathered Gmail OAuth).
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
        // Without Calendar read the bot never sees (or joins) a meeting: the app asks to reconnect.
        user.calendarReady = live && grantsCalendarRead(tk.scope);
      } catch (e) { /* ignore - leave calendarReady undefined */ }
      // Admins: can the server send a report email? SMTP (bot mailbox app password) is the primary path post
      // Camino B; the Gmail API via OAuth stays as a secondary for any grandfathered gmail.send grants.
      if (user.internal) {
        const smtpReady = !!(process.env.GMAIL_NOREPLY_USER && process.env.GMAIL_NOREPLY_PASS);
        try { user.botMailboxReady = smtpReady || !!(await getBotSender({ timeoutMs: 4000 })); } catch (e) { user.botMailboxReady = smtpReady || undefined; }
      }
    }
    res.status(200).json({ user });
  } catch (e) {
    console.error("/api/me error:", e && (e.message || e));
    res.status(200).json({ user: null });
  }
}
