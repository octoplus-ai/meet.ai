// Who gets the post-meeting recap email. The meeting owner always does. Attendees only when the owner turned
// "share with participants" on, or, if the owner never chose, when the owner is internal staff. Pilot
// testers therefore start with recaps going to themselves only, so nothing reaches their clients until
// they opt in. Callers must pass the owner's stored row (id, email, plan, sharing_prefs).
import { isInternalAccount } from "./internal-plan.js";

export const recapDefaultForUser = (user) => isInternalAccount(user) || String(user?.plan || "").toLowerCase() === "internal";

export function recapToAttendees(user) {
  const chosen = user?.sharing_prefs?.autoRecap;
  return typeof chosen === "boolean" ? chosen : recapDefaultForUser(user);
}
