// Returns a fresh Google OAuth access token for the signed-in user so the Meet
// Add-on (browser) can call the Meet REST API + Media API (spaces.get,
// connectActiveConference). Auth via the OctoMeet session token (Bearer or cookie).
import { sb } from "../lib/supa.js";
import { sessionUserId } from "../lib/session.js";
import { getValidToken } from "../lib/google.js";

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  try {
    const uid = await sessionUserId(req, { allowBearer: true });
    if (!uid) return res.status(401).json({ error: "not authenticated" });

    const token = await getValidToken(uid);
    if (!token) return res.status(400).json({ error: "no_google_token", hint: "re-connect Google (Media API scopes)" });
    res.status(200).json({ access_token: token });
  } catch (e) {
    res.status(500).json({ error: String(e.message || e) });
  }
}
