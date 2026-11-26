// Compatibility route: the browser never receives a reusable provider URL.
import { authorizedMediaMeeting, streamMeetingMedia, mediaError } from "../lib/media.js";
export const config = { maxDuration: 60 };

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "private, no-store");
  if (!["GET", "HEAD"].includes(req.method)) return res.status(405).end();
  try {
    const query = new URL(req.url, "http://local").searchParams;
    if (!query.get("botId")) return res.status(400).end();
    const meeting = await authorizedMediaMeeting(req, { botId: query.get("botId"), shareToken: query.get("share") });
    if (!meeting) return res.status(401).end();
    await streamMeetingMedia(req, res, meeting, "recording");
  } catch (e) {
    return mediaError(res, e);
  }
}
