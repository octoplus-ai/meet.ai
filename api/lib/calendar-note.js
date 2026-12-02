// OctoMeet block in the Google Calendar event description.
// Google Calendar renders the description as (limited) HTML. The block starts with an invisible
// sentinel so it can be replaced in place (pre-meeting note -> post-meeting report). The legacy
// plain-text block (an em-dash framed "OctoMeet AI" header) is recognized and replaced too.
const OCTO_SENTINEL = "⁣⁤⁣";
const LEGACY_MARKS = ["\n\n— OctoMeet AI —\n", "— OctoMeet AI —"];
const OCTO_BLOCK_RE = /(?:<br\s*\/?>\s*)*<b>[^<]{1,80}<\/b> will join to take notes|(?:<br\s*\/?>\s*)*<b>OctoMeet report ready<\/b>/i;

export function escapeHtml(v) {
  return String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
const nodash = (v) => String(v ?? "").replace(/[–—]/g, "-");

// kind "scheduled": before the meeting. kind "done": after, with score + report link.
export function octoMeetNote(kind, o = {}) {
  const bot = escapeHtml(nodash(o.botName || "OctoMeet AI").slice(0, 60));
  if (kind === "done") {
    const lines = ["<b>OctoMeet report ready</b>"];
    const facts = [];
    if (Number.isFinite(o.score) && o.score > 0) facts.push(`OctoMeet Score <b>${Math.round(o.score)}</b>`);
    if (Number.isFinite(o.durationMin) && o.durationMin > 0) facts.push(`${Math.round(o.durationMin)} min`);
    if (Number.isFinite(o.participants) && o.participants > 0) facts.push(`${o.participants} participant${o.participants === 1 ? "" : "s"}`);
    if (facts.length) lines.push(facts.join(" · "));
    if (/^https:\/\//.test(o.reportUrl || "")) lines.push(`<a href="${escapeHtml(o.reportUrl)}">View your meeting report</a>`);
    return lines.join("<br>");
  }
  return `<b>${bot}</b> will join to take notes.<br>The report, score and next steps will appear here after the meeting.`;
}

// Replace (or append) the OctoMeet block, keeping the organizer's own description intact.
export function withOctoBlock(description, block) {
  let d = String(description || "");
  const cuts = [d.indexOf(OCTO_SENTINEL), ...LEGACY_MARKS.map((m) => d.indexOf(m))];
  const m = OCTO_BLOCK_RE.exec(d); if (m) cuts.push(m.index);
  const at = cuts.filter((i) => i >= 0);
  if (at.length) d = d.slice(0, Math.min(...at));
  d = d.replace(/(?:\s|<br\s*\/?>|&nbsp;)+$/i, "");
  // A plain-text description must become HTML too, or its line breaks collapse next to our block.
  if (d && !/<[a-z][^>]*>/i.test(d)) d = escapeHtml(d).replace(/\n/g, "<br>");
  return `${d}${d ? "<br><br>" : ""}${OCTO_SENTINEL}${block}`;
}
