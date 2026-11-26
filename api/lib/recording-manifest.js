// Recording availability must survive transcription/analysis failures. This manifest
// lives on the meeting; coaching contains a compatibility copy for older clients.
const STATES = new Set(["available", "partial", "disabled", "unavailable", "failed"]);
const boundedText = (value, max) => typeof value === "string" ? value.slice(0, max) : null;

export function normalizeIntervals(value, durationSec = 86400) {
  const end = Number.isFinite(durationSec) && durationSec > 0 ? Math.min(durationSec, 86400) : 86400;
  const ranges = (Array.isArray(value) ? value : []).slice(0, 10000)
    .filter((v) => Array.isArray(v) && Number.isFinite(v[0]) && Number.isFinite(v[1]))
    .map(([a, b]) => [Math.max(0, a), Math.min(end, b)])
    .filter(([a, b]) => b > a).sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const range of ranges) {
    const last = merged[merged.length - 1];
    if (last && range[0] <= last[1]) last[1] = Math.max(last[1], range[1]);
    else merged.push(range);
  }
  return merged;
}

export function recordingManifest(body = {}) {
  const seconds = Number(body.durationMin) * 60;
  const shareIntervals = normalizeIntervals(body.shareIntervals, seconds);
  const hasCoverage = Array.isArray(body.pipIntervals);
  const pipIntervals = normalizeIntervals(hasCoverage ? body.pipIntervals : shareIntervals, seconds);
  const pipUrl = boundedText(body.pipUrl, 4096);
  const requested = STATES.has(body.pipStatus) ? body.pipStatus : (pipUrl ? "available" : "unavailable");
  const usable = !!pipUrl && shareIntervals.length > 0 && pipIntervals.length > 0;
  const pipStatus = ["available", "partial"].includes(requested) && !usable ? "unavailable" : requested;
  const timeline = (values, pip = false) => (Array.isArray(values) ? values : []).slice(0, 20000)
    .filter((v) => v && Number.isFinite(v.t) && v.t >= 0 && (!seconds || v.t <= seconds))
    .map((v) => ({ t: v.t, name: boundedText(v.name, 160) || "", ...(pip ? { state: ["camera", "camera_off", "unavailable"].includes(v.state) ? v.state : "unavailable" } : {}) }))
    .sort((a, b) => a.t - b.t);
  return {
    version: 1, pipUrl: usable && ["available", "partial"].includes(pipStatus) ? pipUrl : null,
    pipStatus, pipReason: /^[a-z0-9_]{1,80}$/.test(body.pipReason || "") ? body.pipReason : (usable ? null : "no_valid_camera"),
    pipCorner: /^(tl|tr|bl|br)$/.test(body.pipCorner || "") ? body.pipCorner : "br",
    shareIntervals, pipIntervals, pipTimeline: timeline(body.pipTimeline, true), speakerTimeline: timeline(body.speakerTimeline),
  };
}

export function preserveRecordingManifest(coaching = {}) {
  const fields = ["pipUrl", "pipStatus", "pipReason", "pipCorner", "shareIntervals", "pipIntervals", "pipTimeline", "speakerTimeline"];
  return Object.fromEntries(fields.filter((key) => Object.hasOwn(coaching, key)).map((key) => [key, coaching[key]]));
}
