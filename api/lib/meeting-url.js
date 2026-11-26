// Keep this contract synchronized across the independently deployed app, orchestrator and worker.
export function normalizeMeetingUrl(raw) {
  if (typeof raw !== "string" || raw.length > 2048) throw new Error("Use a valid HTTPS Google Meet meeting link");
  let url;
  try { url = new URL(raw.trim()); } catch { throw new Error("Use a valid HTTPS Google Meet meeting link"); }
  if (url.protocol !== "https:" || url.hostname !== "meet.google.com" || url.port || url.username || url.password) {
    throw new Error("Only HTTPS links on meet.google.com are supported");
  }
  // Standard meeting codes and the existing Workspace/Classroom nickname-link variant.
  if (!/^\/[a-z]{3}-[a-z]{4}-[a-z]{3}\/?$/i.test(url.pathname) && !/^\/lookup\/[A-Za-z0-9_-]{1,128}\/?$/.test(url.pathname)) {
    throw new Error("Use a Google Meet meeting code or nickname link");
  }
  url.hash = "";
  return url.toString();
}
