// Who may open a meeting's link (meetings.share_token), Google Docs style. meetings.link_access:
//   'restricted' (default)  only people who already have access: the owner, the people it was shared with by
//                           email (signed in with Google as that email), company admins and team readers
//                           (api/lib/org-access.js meetingAccess)
//   'org'                   anyone in the owner's company who signs in with Google: a member of the owner's company
//                           (same org_id, or a company domain for people without an OctoMeet account) or, when the
//                           owner has no company, the owner's own work email domain (never a public mail domain)
//   'public'                anyone with the link; never while the company turned off sharing outside it
// Per-person share links (meetings.shares[].token) keep their own rules (api/lib/share.js).
import { emailDomain, normalizeDomains } from './org.js';
import { isRemoved } from './org-settings.js';

export const LINK_LEVELS = ['restricted', 'org', 'public'];

// Webmail never identifies a company (same list as recap-prefs.js and the client's PUBLIC_MAIL_RE).
const PUBLIC_MAIL = /^(gmail|googlemail|hotmail|outlook|live|msn|yahoo|ymail|rocketmail|icloud|me|mac|aol|proton|protonmail|pm|gmx|zoho|yandex|mail|fastmail|tutanota|hey|qq|163|126)\./i;
export const isPublicMailDomain = (domain) => !domain || PUBLIC_MAIL.test(domain) || !normalizeDomains([domain]).length;

export function linkLevel(meeting) {
  const value = meeting?.link_access;
  if (LINK_LEVELS.includes(value)) return value;
  // Legacy rows: a link copied before link levels existed has a share_token and no link_access. Until
  // migrations/20261216_link_access_backfill.sql runs, those read as public (the backfill writes 'public').
  // New links never land here: ensureShareToken writes 'restricted' with the token.
  // TODO(link-access-backfill): once the backfill ran in production, drop this fallback (null = 'restricted').
  return value == null && meeting?.share_token ? 'public' : 'restricted';
}

// The company a link set to 'org' opens for: { name, orgId, domains }, or null when there is none (an owner with
// no company and a public mail address: the level is not offered).
export function linkCompany(owner, org) {
  if (owner?.org_id && org?.id === owner.org_id) return { name: org.name || normalizeDomains(org.domains)[0] || '', orgId: org.id, domains: normalizeDomains(org.domains) };
  if (owner?.org_id) return null;
  const domain = emailDomain(owner?.email);
  return domain && !isPublicMailDomain(domain) ? { name: domain, orgId: null, domains: [domain] } : null;
}

// Is this signed-in person (verified email, plus their OctoMeet user when they have one) part of that company?
// A company member is one by seat (org_id); someone without a seat counts by a company domain unless an admin
// removed them. Without a company: the owner's own work domain.
export function inLinkCompany(company, org, { email, user }) {
  if (!company) return false;
  if (company.orgId && user?.org_id) return user.org_id === company.orgId;
  const domain = emailDomain(email);
  if (!domain || isPublicMailDomain(domain) || !company.domains.includes(domain)) return false;
  return !company.orgId || !isRemoved(org, email);
}
