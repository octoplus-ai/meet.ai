import { sb } from "./supa.js";
import { stopOrchestratorJob } from "./orch.js";

const ACTIVE = new Set(["scheduled", "joining", "in_call", "recording", "processing"]);

// Do not erase the only link to an active recorder. Mark skipped first so reconciliation
// cannot re-arm it while the stop request is in flight; a failed stop leaves the row intact.
export async function stopBeforeDeletion(meeting) {
  const pendingStop = meeting.status === "skipped" && meeting.error === "Deletion requested; recorder stop pending";
  if (!ACTIVE.has(meeting.status) && !pendingStop) return;
  if (meeting.capture_mode !== "inhouse_bot") {
    throw new Error("Wait for this meeting to finish or stop its recorder before deleting it");
  }
  await sb(`meetings?id=eq.${encodeURIComponent(meeting.id)}`, { method: "PATCH", body: {
    status: "skipped", error: "Deletion requested; recorder stop pending", status_synced_at: new Date().toISOString(),
  } });
  await stopOrchestratorJob(meeting.id, { strict: true });
  await sb(`meetings?id=eq.${encodeURIComponent(meeting.id)}`, { method: "PATCH", body: { error: "Deletion requested; recorder stopped" } });
}
