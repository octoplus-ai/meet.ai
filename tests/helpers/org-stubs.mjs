// Stand-ins for api/lib/org-meetings.js, org-usage.js and process.js's calendar note in handler tests
// that load an endpoint with vm (imports stripped): every user here has no company, so the company
// notetaker paths are no-ops. Spread FIRST into the context so a test's own stubs still win.
import { cleanTakeaways, saveReportRow } from "../../api/lib/key-takeaways.js";
import * as captureMode from "../../api/lib/capture-mode.js";
import { guestFieldsOf } from "../../api/lib/calendar-guests.js";

// A faithful mini of api/lib/process.js shortSummary: the handler tests only care that
// the short field shows up in the saved report, not the full model path.
const shortSummary = (ai) => {
  const s = typeof ai?.summaryShort === "string" ? ai.summaryShort.trim() : "";
  if (s) return s;
  const long = typeof ai?.summary === "string" ? ai.summary : "";
  return long.split(/(?<=[.!?])\s+/).slice(0, 2).join(" ").trim() || null;
};

export const orgStubs = {
  shortSummary,
  cleanTakeaways, saveReportRow, // api/lib/key-takeaways.js (pure): the real ones
  ...captureMode, // api/lib/capture-mode.js (pure, its one loader takes the db as an argument): the real ones
  findOrgPrimary: async () => null, createFollower: async () => null, convertToFollower: async () => null,
  handOffFollowers: async () => null, mirrorFollowers: async () => 0, deliverToFollowers: async () => 0,
  stopSharedBot: async () => {}, adoptPrimary: async () => false, checkOrgUsageAlerts: async () => null,
  annotateReportReady: async () => {},
  guestFieldsOf, // api/lib/calendar-guests.js (pure): the real one
  // api/lib/bot-guest.js: nobody here is the notetaker's account and nobody granted calendar writes
  loadBotGuestContext: async () => ({ botAccount: false, enabled: false, granted: false }),
  ensureBotGuests: async () => ({ invited: 0, failed: 0 }),
};
