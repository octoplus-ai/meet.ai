import test from "node:test";
import assert from "node:assert/strict";
import { octoMeetNote, withOctoBlock, escapeHtml } from "../api/lib/calendar-note.js";
import { pickPresence, MEET_CODE_RE } from "../api/meet-presence.js";
import fs from "node:fs";
// event-bot.js is also loaded by vm-based tests that only strip "export default", so the helper stays private.
const ebSrc = fs.readFileSync(new URL("../api/event-bot.js", import.meta.url), "utf8");
const recStart = ebSrc.indexOf("function recommendationsOf"), recEnd = ebSrc.indexOf("async function availability");
const recommendationsOf = new Function(ebSrc.slice(recStart, recEnd) + "\nreturn recommendationsOf;")();

const SENT = "⁣⁤⁣";

test("calendar note before the meeting: bot name, no em/en dashes, HTML-escaped", () => {
  const n = octoMeetNote("scheduled", { botName: "Acme <Notetaker> — v2" });
  assert.match(n, /^<b>Acme &lt;Notetaker&gt; - v2<\/b> will join to take notes\./);
  assert.ok(!/[–—]/.test(n));
  assert.match(octoMeetNote("scheduled", {}), /^<b>OctoMeet AI<\/b>/);
});

test("calendar note after the meeting: score, length, participants and an https report link only", () => {
  const n = octoMeetNote("done", { score: 95.4, durationMin: 58, participants: 4, reportUrl: "https://meet.octoplusteam.com/?share=abc&x=1" });
  assert.equal(n, '<b>OctoMeet report ready</b><br>OctoMeet Score <b>95</b> · 58 min · 4 participants<br><a href="https://meet.octoplusteam.com/?share=abc&amp;x=1">View your meeting report</a>');
  assert.ok(!octoMeetNote("done", { reportUrl: "javascript:alert(1)" }).includes("<a "));
  assert.equal(octoMeetNote("done", { participants: 1 }), "<b>OctoMeet report ready</b><br>1 participant");
});

test("the OctoMeet block replaces itself (and the legacy dashed block) and keeps the organizer's text", () => {
  const legacy = "Agenda:\n1. Demo & pricing\n\n— OctoMeet AI —\n🐙 OctoMeet AI will join and record this meeting, then add the AI summary & report link here.";
  const first = withOctoBlock(legacy, octoMeetNote("scheduled", {}));
  assert.equal(first, `Agenda:<br>1. Demo &amp; pricing<br><br>${SENT}<b>OctoMeet AI</b> will join to take notes.<br>The report, score and next steps will appear here after the meeting.`);
  const second = withOctoBlock(first, octoMeetNote("done", { score: 80 }));
  assert.equal(second, `Agenda:<br>1. Demo &amp; pricing<br><br>${SENT}<b>OctoMeet report ready</b><br>OctoMeet Score <b>80</b>`);
  // Google may convert the description to HTML and drop the invisible sentinel: the visible header still matches.
  const lost = second.replace(SENT, "");
  assert.equal(withOctoBlock(lost, "X"), `Agenda:<br>1. Demo &amp; pricing<br><br>${SENT}X`);
  // Legacy block after Google turned it into HTML.
  assert.equal(withOctoBlock("Hi<br><br>— OctoMeet AI —<br>old", "X"), `Hi<br><br>${SENT}X`);
  assert.equal(withOctoBlock("", "X"), `${SENT}X`);
  assert.equal(escapeHtml(`<a href="x">'`), "&lt;a href=&quot;x&quot;&gt;&#39;");
});

test("recommendations: next steps first, then action items, deduped, max 5", () => {
  const rep = { next_steps: ["Send pricing by Friday", { step: "Book demo with CFO" }, "  "], action_items: [{ task: "Send pricing by Friday" }, { task: "Share HubSpot docs", owner: "Ana" }, "a", "b", "c"] };
  assert.deepEqual(recommendationsOf(rep), ["Send pricing by Friday", "Book demo with CFO", "Share HubSpot docs", "a", "b"]);
  assert.deepEqual(recommendationsOf(null), []);
});

test("presence: an active bot wins; an old row of a reused (recurring) Meet code is not this call", () => {
  const now = Date.parse("2026-12-02T15:00:00Z");
  assert.equal(pickPresence([{ id: "old", status: "done", start_time: "2026-11-25T15:00:00Z" }], now), null);
  assert.equal(pickPresence([{ id: "a", status: "done", start_time: "2026-12-02T14:00:00Z" }], now).id, "a");
  assert.equal(pickPresence([{ id: "d", status: "done", start_time: "2026-12-02T14:00:00Z" }, { id: "live", status: "recording" }], now).id, "live");
  assert.equal(pickPresence([{ id: "future", status: "skipped", start_time: "2026-12-02T18:00:00Z" }], now), null);
  assert.ok(MEET_CODE_RE.test("qjm-zdub-uai")); assert.ok(!MEET_CODE_RE.test("qjm-zdub-uai*"));
});
