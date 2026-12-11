// Who gets the post-meeting recap email (Settings > Report Sharing). The meeting owner always does. Attendees
// only while "Meeting Reports" (autoRecap) is on, and then by the two access switches:
//   - internal participants (same company email domain as the owner): "Internal Participant Access", on by default
//   - external participants (anyone else): "External Participant Access", off by default
// So by default a recap reaches the owner and their colleagues who attended, never clients or candidates.
// Public mailbox domains (gmail.com, outlook.com...) are never "the same company". Callers must pass the
// owner's stored row (id, email, plan, sharing_prefs).

// Default of the "Meeting Reports" switch (also read by /api/settings). On for everyone: external
// participants are protected by their own switch, which starts off.
export const recapDefaultForUser = () => true;

export function recapToAttendees(user) {
  const chosen = user?.sharing_prefs?.autoRecap;
  return typeof chosen === "boolean" ? chosen : recapDefaultForUser(user);
}

const PUBLIC_MAIL = /^(gmail|googlemail|hotmail|outlook|live|msn|yahoo|ymail|rocketmail|icloud|me|mac|aol|proton|protonmail|pm|gmx|zoho|yandex|mail|fastmail|tutanota|hey|qq|163|126)\./i;
const domainOf = (email) => String(email || "").trim().toLowerCase().split("@")[1] || "";

export function isInternalRecipient(ownerEmail, email) {
  const own = domainOf(ownerEmail), other = domainOf(email);
  return !!own && own === other && !PUBLIC_MAIL.test(own);
}

// May this attendee (not the owner) get the recap email, and with it access to the report?
export function attendeeRecapAllowed(owner, email) {
  if (!recapToAttendees(owner)) return false;
  const prefs = owner?.sharing_prefs || {};
  return isInternalRecipient(owner?.email, email) ? prefs.internalAccess !== false : prefs.externalAccess === true;
}
