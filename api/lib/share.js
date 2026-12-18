// Mint (or reuse) a meeting's link token (meetings.share_token). Who may open it depends on the meeting's link level
// (meetings.link_access, api/lib/link-access.js): restricted (default), the owner's company, or anyone with the link.
import { sb } from "./supa.js";
import { parseCookies, randomToken } from "./session.js";
import { validShareProof, linkProofEmail } from "./share-proof.js";
import { ownerSharePolicy, sessionViewer, loadUser, loadOrg, meetingAccess, USER_FIELDS } from "./org-access.js";
import { linkLevel, linkCompany, inLinkCompany } from "./link-access.js";
import { defaultLinkLevel } from "./org-settings.js";

export const isRtmsDeleting = meeting => meeting?.capture_mode === 'zoom_rtms' && !!meeting.stage_info?.deletion;

export async function ensureShareToken(meetingId, userId) {
  const rows = await sb(`meetings?id=eq.${encodeURIComponent(meetingId)}&user_id=eq.${userId}&select=id,share_token,link_access,capture_mode,stage_info`);
  if (!rows.length || isRtmsDeleting(rows[0])) return null;
  if (rows[0].share_token) return rows[0].share_token;
  const tok = randomToken();
  // A link the owner already picked a level for keeps it. Fresh links start at the admin's configured
  // default (restricted unless they changed it); never the legacy null = public.
  let setLevel;
  if (!rows[0].link_access) {
    const owner = await loadUser(userId);
    const org = owner?.org_id ? await loadOrg(owner.org_id) : null;
    const policy = org ? await ownerSharePolicy(userId, { loaded: { owner, org } }) : null;
    const admin = defaultLinkLevel(org);
    // Admin cannot force a public default if public links are off; fall back to restricted.
    setLevel = admin === "public" && policy && !policy.publicLinksAllowed ? "restricted" : admin;
  }
  await sb(`meetings?id=eq.${encodeURIComponent(meetingId)}&user_id=eq.${userId}`, { method: "PATCH", body: { share_token: tok, ...(setLevel ? { link_access: setLevel } : {}) } });
  return tok;
}

// Resolve a per-person share token -> { meeting (raw row + reports), role, email } or null.
// Resolves identity metadata only, NOT authorization. Call authorizedShare for access.
// The ROLE is always read from the DB (never trusted from the URL).
export async function resolveShareToken(token) {
  if (!token) return null;
  const q = encodeURIComponent(JSON.stringify([{ token }]));
  let rows;
  try { rows = await sb(`meetings?shares=cs.${q}&select=*,reports(*)`); } catch (e) { return null; }
  if (!rows || !rows.length) return null;
  const m = rows[0];
  if (isRtmsDeleting(m)) return null;
  const entry = (m.shares || []).find((s) => s && s.token === token && !s.revoked);
  if (!entry) return null;
  return { meeting: m, role: entry.role === "Editor" ? "Editor" : "Viewer", email: entry.email, magic: entry.magic || null };
}

const SHARE_TOKEN = /^[A-Za-z0-9_-]{24,128}$/;
const inScope = (meeting, meetingId, botId) => meeting && (!meetingId || meeting.id === meetingId) && (!botId || meeting.bot_id === botId)
  && !meeting.stage_info?.deletion && meeting.status !== 'skipped';

// Every share reader/editor uses the same gate, including saved media and AI
// artifacts. Resolve again on each request so revoked grants stop working.
// allowPublic: also accept the meeting link (meetings.share_token) at its link level (meetingLinkGrant).
export async function authorizedShare(req, token, { meetingId, botId, minRole = 'Viewer', allowPublic = true, database = sb, resolveShare = resolveShareToken } = {}) {
  if (typeof token !== 'string' || !SHARE_TOKEN.test(token)) return null;
  const scoped = meeting => inScope(meeting, meetingId, botId);
  // A company that turned off sharing outside the company (Administración > Políticas) also closes the grants
  // that already exist for people outside it (and public links: meetingLinkGrant).
  const companyAllows = async (meeting, email) => !(await ownerSharePolicy(meeting.user_id, { database })).outside([email]).length;
  const grant = await resolveShare(token);
  if (grant) {
    if (!scoped(grant.meeting) || !grant.email || (minRole === 'Editor' && grant.role !== 'Editor')) return null;
    if (!validShareProof(parseCookies(req)[`om_v_${token}`], token, grant.email)) return null;
    return (await companyAllows(grant.meeting, grant.email)) ? grant : null;
  }
  if (!allowPublic || minRole === 'Editor') return null;
  return (await meetingLinkGrant(req, token, { meetingId, botId, database }))?.grant || null;
}

// Who is opening a meeting link: the OctoMeet session, and the Google sign-in for this link (om_l_<token>, set by
// api/auth/google/callback.js). [{ email, user }], user = the OctoMeet account or null.
async function linkPeople(req, token, database) {
  const people = [];
  const viewer = await sessionViewer(req, { database }).catch(() => null);
  if (viewer?.email) people.push({ email: String(viewer.email).toLowerCase(), user: viewer });
  const signedIn = linkProofEmail(parseCookies(req)[`om_l_${token}`], token);
  if (signedIn && !people.some(p => p.email === signedIn)) {
    const user = (await database(`app_users?email=eq.${encodeURIComponent(signedIn)}&select=${USER_FIELDS}&limit=1`).catch(() => []))?.[0] || null;
    people.push({ email: signedIn, user });
  }
  return people;
}

// The meeting link at its level. null when no meeting has this link (in scope); else
// { meeting, level, grant, signedInAs, company }: grant = { meeting, role: 'Viewer', email } or null.
//   public: anyone (while the company allows sharing outside it; otherwise the link works as restricted)
//   org: anyone signed in from the owner's company, plus everyone below
//   restricted: the owner, company admins and team readers, and the people it was shared with by email
export async function meetingLinkGrant(req, token, { meetingId, botId, database = sb } = {}) {
  if (typeof token !== 'string' || !SHARE_TOKEN.test(token)) return null;
  const enc = encodeURIComponent;
  const rows = await database(`meetings?share_token=eq.${enc(token)}${meetingId ? '&id=eq.' + enc(meetingId) : ''}${botId ? '&bot_id=eq.' + enc(botId) : ''}&select=*,reports(*)&limit=1`);
  const meeting = rows?.[0];
  // Never turn a revoked personal grant into a link grant if historical data
  // happened to reuse a token in both places.
  if (Array.isArray(meeting?.shares) && meeting.shares.some(entry => entry?.token === token)) return null;
  if (!inScope(meeting, meetingId, botId)) return null;
  const owner = await loadUser(meeting.user_id, { database });
  const org = owner?.org_id ? await loadOrg(owner.org_id, { database }) : null;
  const policy = await ownerSharePolicy(meeting.user_id, { database, loaded: { owner, org } });
  let level = linkLevel(meeting);
  if (level === 'public' && (!policy.externalAllowed || !policy.publicLinksAllowed)) level = 'restricted';
  const grant = email => ({ meeting, level, grant: { meeting, role: 'Viewer', email }, signedInAs: email, company: null });
  if (level === 'public') return grant(null);
  const company = level === 'org' ? linkCompany(owner, org) : null;
  const shared = new Set((Array.isArray(meeting.shares) ? meeting.shares : []).filter(s => s && !s.revoked && s.email).map(s => String(s.email).toLowerCase()));
  const people = await linkPeople(req, token, database);
  for (const person of people) {
    if (person.user && meetingAccess({ viewer: person.user, meeting, owner, org })) return grant(person.email);
    if (shared.has(person.email) && !policy.outside([person.email]).length) return grant(person.email);
    if (company && inLinkCompany(company, org, person)) return grant(person.email);
  }
  return { meeting, level, grant: null, signedInAs: people.at(-1)?.email || null, company: company?.name || null };
}
