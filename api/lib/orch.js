// In-house bot orchestrator helpers (Fly.io). Shared by event-bot, bot/stop and the
// disarm pass in schedule.js so every "stop this bot" path talks to the same endpoint.
export async function stopOrchestratorJob(meetingId, { strict = false } = {}) {
  const OWN = process.env.BOT_ORCHESTRATOR_URL;
  if (!OWN) { if (strict) throw new Error("Bot service is not configured; stop the meeting before deletion"); return false; }
  try {
    const response = await fetch(OWN.replace(/\/$/, "") + "/bots/stop-by-meeting", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-orch-secret": process.env.ORCH_SHARED_SECRET || "" },
      body: JSON.stringify({ meetingId }),
      signal: AbortSignal.timeout(45000),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || !result.ok) throw new Error("Bot stop was not confirmed; deletion has been paused");
    return true;
  } catch (e) { if (strict) throw e; return false; }
}
