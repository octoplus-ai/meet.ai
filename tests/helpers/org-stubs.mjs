// Stand-ins for api/lib/org-meetings.js, org-usage.js and process.js's calendar note in handler tests
// that load an endpoint with vm (imports stripped): every user here has no company, so the company
// notetaker paths are no-ops. Spread FIRST into the context so a test's own stubs still win.
import { cleanTakeaways, saveReportRow } from "../../api/lib/key-takeaways.js";
import * as captureMode from "../../api/lib/capture-mode.js";

export const orgStubs = {
  cleanTakeaways, saveReportRow, // api/lib/key-takeaways.js (pure): the real ones
  ...captureMode, // api/lib/capture-mode.js (pure, its one loader takes the db as an argument): the real ones
  findOrgPrimary: async () => null, createFollower: async () => null, convertToFollower: async () => null,
  handOffFollowers: async () => null, mirrorFollowers: async () => 0, deliverToFollowers: async () => 0,
  stopSharedBot: async () => {}, adoptPrimary: async () => false, checkOrgUsageAlerts: async () => null,
  annotateReportReady: async () => {},
};
