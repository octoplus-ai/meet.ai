// Step 1 of Google OAuth: redirect the user to Google's consent screen,
// asking for profile + read-only Calendar access.
// Share mode (?share=<token>): identity-only sign-in for RESTRICTED shared reports. Uses this
// same server-side redirect flow because the redirect_uri is already registered in GCP -
// Google Identity Services (JS) required the domain in "Authorized JavaScript origins" and
// broke with origin_mismatch on the branded domain. &auto=1 adds prompt=none: if the invited
// account is already signed into the browser, the report opens with ZERO clicks.
import { resolveShareToken } from "../../lib/share.js";
import { beginGoogleOAuth } from "../../lib/session.js";

export default async function handler(req, res) {
  if (req.method !== "GET") return res.status(405).json({ error: "GET only" });
  res.setHeader("Cache-Control", "no-store");
  const redirectUri = process.env.GOOGLE_REDIRECT_URI || "https://meet-ai-three-beige.vercel.app/api/auth/google/callback";
  const callbackOrigin = new URL(redirectUri);
  // A host-only OAuth cookie must be minted on the same origin as the callback.
  // This also supports the branded domain while Google still has the legacy URI registered.
  if (req.headers.host && req.headers.host.toLowerCase() !== callbackOrigin.host.toLowerCase()) {
    const destination = new URL("/api/auth/google/start", callbackOrigin.origin);
    destination.search = new URL(req.url, "http://x").search;
    res.writeHead(302, { Location: destination.toString() });
    return res.end();
  }
  const q = new URL(req.url, "http://x").searchParams;
  const addon = q.get("addon");
  const shareTok = q.get("share");
  const oauth = beginGoogleOAuth({ flow: shareTok ? "share" : addon ? "addon" : "login", shareToken: shareTok });
  res.setHeader("Set-Cookie", oauth.cookie);

  if (shareTok) {
    const r = await resolveShareToken(shareTok).catch(() => null);
    const auto = q.get("auto") === "1";
    const sp = new URLSearchParams({
      client_id: process.env.GOOGLE_CLIENT_ID || "540014435995-d8rb5g8a9c4rv82vo4dtak9eoh3e2ufi.apps.googleusercontent.com",
      redirect_uri: redirectUri,
      response_type: "code",
      scope: "openid email profile", // identity only - no app scopes, works for ANY external Google user
      state: oauth.state,
      code_challenge: oauth.codeChallenge,
      code_challenge_method: "S256",
    });
    if (r && r.email) sp.set("login_hint", r.email); // skip the account picker for the invited account
    sp.set("prompt", auto ? "none" : "select_account"); // none = silent attempt; its errors bounce back to the gate
    res.writeHead(302, { Location: "https://accounts.google.com/o/oauth2/v2/auth?" + sp.toString() });
    return res.end();
  }

  const params = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID || "540014435995-d8rb5g8a9c4rv82vo4dtak9eoh3e2ufi.apps.googleusercontent.com",
    redirect_uri: redirectUri,
    response_type: "code",
    state: oauth.state,
    code_challenge: oauth.codeChallenge,
    code_challenge_method: "S256",
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    scope: [
      "openid",
      "email",
      "profile",
      "https://www.googleapis.com/auth/calendar.readonly",
      // Write access so OctoMeet can annotate events (e.g. "OctoMeet will record"
      // + post-meeting score/report link) inside the user's real Google Calendar.
      "https://www.googleapis.com/auth/calendar.events",
      // Meet Media API (botless capture): read the space + receive conference audio.
      "https://www.googleapis.com/auth/meetings.space.readonly",
      "https://www.googleapis.com/auth/meetings.conference.media.audio.readonly",
      // Send shared-report emails automatically from the user's own Gmail.
      "https://www.googleapis.com/auth/gmail.send",
    ].join(" "),
  });
  if (addon) params.delete("prompt"); // silent re-auth for the add-on once already authorized
  res.writeHead(302, { Location: "https://accounts.google.com/o/oauth2/v2/auth?" + params.toString() });
  res.end();
}
