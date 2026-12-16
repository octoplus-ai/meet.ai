// Called by the drive-export Worker when a recording's MP4 is in the client's Shared Drive.
// HMAC over the raw body (x-octomeet-signature, 5-minute window), then the meeting and its colleague copies
// get stage_info.driveExport = { fileId, link, at }. bodyParser is off so the exact signed bytes are hashed.
import { verifyBody, recordDriveExport, SIGNATURE_HEADER } from '../lib/drive-export.js';

export const config = { api: { bodyParser: false }, maxDuration: 15 };

async function rawBody(req, max = 16384) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    const b = typeof c === 'string' ? Buffer.from(c) : c;
    size += b.length;
    if (size > max) throw Object.assign(new Error('too_large'), { status: 413 });
    chunks.push(b);
  }
  return Buffer.concat(chunks).toString('utf8');
}

export function createCallbackHandler({ record = recordDriveExport, env = process.env, now = Date.now } = {}) {
  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
    try {
      const raw = await rawBody(req);
      if (!env.EXPORT_HMAC_SECRET || !verifyBody(env.EXPORT_HMAC_SECRET, raw, req.headers?.[SIGNATURE_HEADER], now())) return res.status(401).json({ error: 'unauthorized' });
      const body = JSON.parse(raw);
      const updated = await record({ meetingId: body.meetingId, fileId: body.fileId, link: body.link, shareFailed: body.shareFailed }, { now });
      return res.status(updated ? 200 : 404).json({ ok: !!updated });
    } catch (e) {
      const status = e?.status === 413 || e?.status === 400 ? e.status : e instanceof SyntaxError ? 400 : 500;
      if (status === 500) console.error('[drive-export] callback failed:', e?.message || 'error');
      return res.status(status).json({ error: status === 500 ? 'unavailable' : 'bad_request' });
    }
  };
}

export default createCallbackHandler();
