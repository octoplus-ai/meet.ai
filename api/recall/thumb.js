// Still image for email previews: 302 to a fresh Recall recording thumbnail if available,
// else a branded 16:9 cover. Public, gated by a valid share token (email images send no cookies).
import { authorizedMediaMeeting, streamMeetingMedia, mediaError } from "../lib/media.js";

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "private, no-store");
  if (!["GET", "HEAD"].includes(req.method)) return res.status(405).end();
  try {
    const { searchParams } = new URL(req.url, "http://x");
    const botId = searchParams.get("botId"); const share = searchParams.get("share");
    const meeting = await authorizedMediaMeeting(req, { botId, shareToken: share });
    if (!meeting) return res.redirect(302, "/email-cover.png");
    await streamMeetingMedia(req, res, meeting, "cover");
  } catch (e) { return mediaError(res, e); }
}
