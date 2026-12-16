// cost-v2 (2026-12-15): how long the full video of a meeting stays in the app once the recorder stored an audio copy
// (stage_info.audioArchive). After that the video is deleted and the meeting plays the audio. VIDEO_FULL_HOURS wins
// over VIDEO_FULL_DAYS; both are off unless set, and only count when shorter than VIDEO_RETENTION_DAYS (which removes
// the audio too). The clock starts at the meeting's end (its start when the end is unknown).
// No imports: the retention cron, the media serializer and the tests share it without import cycles.
const whole = (v, min) => {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) && n >= min ? n : 0;
};

export function fullVideoHours(env = process.env) {
  const hours = whole(env.VIDEO_FULL_HOURS, 1) || whole(env.VIDEO_FULL_DAYS, 1) * 24;
  const all = whole(env.VIDEO_RETENTION_DAYS, 7) * 24;
  return hours && (!all || hours < all) ? hours : 0;
}

const clockStart = (meeting) => {
  const t = Date.parse(meeting?.end_time || meeting?.start_time || '');
  return Number.isFinite(t) ? t : null;
};

// When the full video of this meeting goes away (ISO string), or null when it is kept (no audio copy, already
// trimmed, no video, rule off).
export function videoExpiresAt(meeting, env = process.env) {
  const hours = fullVideoHours(env), info = meeting?.stage_info || {};
  if (!hours || !info.audioArchive || info.videoTrimmed || info.videoExpired || !meeting?.recording_url) return null;
  const start = clockStart(meeting);
  return start === null ? null : new Date(start + hours * 3600000).toISOString();
}

// The company's Google Drive copy of the video (drive-export.js), or null.
export function driveLink(meeting) {
  const link = meeting?.stage_info?.driveExport?.link;
  return typeof link === 'string' && link.startsWith('https://drive.google.com/') ? link : null;
}
