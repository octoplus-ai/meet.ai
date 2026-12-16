// Who gets the post-meeting recap email (Settings > Report Sharing), as one of three levels:
//   - "me"       only the owner (DEFAULT for anyone who never chose)
//   - "org"      the owner and attendees from their company (same email domain, or one of the company's domains)
//   - "external" also attendees outside the company (last option, confirmed in the UI; a company admin can turn
//                it off for everyone in Administración > Políticas, then it acts as "org")
// The owner always gets it. Older accounts stored three switches (autoRecap, internalAccess, externalAccess);
// those explicit choices keep working through shareLevel(). Public mailbox domains (gmail.com, outlook.com...)
// are never "the same company". Callers pass the owner's stored row (id, email, sharing_prefs).

export const SHARE_LEVELS = ["me", "org", "external"];

// Kept for older callers: nobody gets attendee recaps until they choose to.
export const recapDefaultForUser = () => false;

export function shareLevel(user) {
  const p = user?.sharing_prefs || {};
  if (SHARE_LEVELS.includes(p.shareLevel)) return p.shareLevel;
  if (p.autoRecap !== true) return "me";
  // Older switches: internal off wins (even with external on, that person never shared with colleagues).
  if (p.internalAccess === false) return "me";
  return p.externalAccess === true ? "external" : "org";
}

// The three legacy switches written next to the level, so older clients and reports read the same thing.
export const prefsForLevel = (level) => ({ shareLevel: level, autoRecap: level !== "me", internalAccess: level !== "me", externalAccess: level === "external" });

// The level that applies, after the company policy (externalAllowed false turns "external" into "org").
export function effectiveShareLevel(user, { externalAllowed = true } = {}) {
  const level = shareLevel(user);
  return level === "external" && !externalAllowed ? "org" : level;
}

export function recapToAttendees(user) {
  return shareLevel(user) !== "me";
}

const PUBLIC_MAIL = /^(gmail|googlemail|hotmail|outlook|live|msn|yahoo|ymail|rocketmail|icloud|me|mac|aol|proton|protonmail|pm|gmx|zoho|yandex|mail|fastmail|tutanota|hey|qq|163|126)\./i;
const domainOf = (email) => String(email || "").trim().toLowerCase().split("@")[1] || "";

export function isInternalRecipient(ownerEmail, email) {
  const own = domainOf(ownerEmail), other = domainOf(email);
  return !!own && own === other && !PUBLIC_MAIL.test(own);
}

export function isCompanyRecipient(ownerEmail, email, orgDomains = []) {
  const other = domainOf(email);
  return isInternalRecipient(ownerEmail, email) || (!!other && (orgDomains || []).map((d) => String(d).toLowerCase()).includes(other));
}

// May this attendee (not the owner) get the recap email, and with it access to the report?
// ctx: { externalAllowed, orgDomains } from the owner's company (shareContext in notifications.js).
export function attendeeRecapAllowed(owner, email, ctx = {}) {
  const level = effectiveShareLevel(owner, ctx);
  if (level === "me") return false;
  return isCompanyRecipient(owner?.email, email, ctx.orgDomains) || level === "external";
}
