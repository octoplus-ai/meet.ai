import { authorizeLegacyMedia, streamLegacyMedia } from '../lib/legacy-media.js';
import { downloadAllowed } from '../lib/org-access.js';

export const config = { maxDuration: 60 };
export function createMediaAccessHandler({ authorize = authorizeLegacyMedia, mayDownload = downloadAllowed, stream = streamLegacyMedia } = {}) {
  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'private, no-store'); res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    if (!['GET', 'HEAD'].includes(req.method)) return res.status(405).end();
    try {
      const query = new URL(req.url, 'https://local').searchParams;
      const auth = await authorize(req, query.get('meetingId'), query.get('share'));
      if (!auth) return res.status(401).end();
      // Downloads need the company's permission (Administración > Políticas). Without it only ranged playback is
      // served (a <video> always sends Range, 4 MB per answer): no "save as" redirect and no whole-file redirect for
      // a request without Range. This is a deterrent, not DRM: a script can still collect the ranges one by one.
      const kind = query.get('kind') || 'recording';
      const download = query.get('download') === '1';
      const wholeFile = download || (req.method === 'GET' && !req.headers?.range);
      if (kind !== 'cover' && wholeFile && !(await mayDownload(auth, auth.viewer))) return res.status(403).json({ error: 'download_not_allowed' });
      await stream(req, res, auth.meeting, kind, { download });
    } catch (error) {
      if (res.headersSent) return res.destroy();
      return res.status([400, 404, 416, 502, 503].includes(error.status) ? error.status : 500).end();
    }
  };
}

export default createMediaAccessHandler();
