// Worker entry: POST /export (HMAC-signed by the app) starts or reports the meeting's Workflow instance.
// The Workflow (DriveExport) copies the recording from R2 to the client's Google Shared Drive (export.js).
import { WorkflowEntrypoint } from 'cloudflare:workers';
import { NonRetryableError } from 'cloudflare:workflows';
import { verifyBody, SIGNATURE_HEADER, APP_TO_WORKER } from './sign.js';
import { googleToken } from './google-auth.js';
import { runExport, startOrStatus } from './export.js';

const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });

const context = (env) => ({
  env, r2: env.RECORDINGS, now: Date.now,
  fetch: (url, init) => fetch(url, init),
  token: () => googleToken(env),
  fail: (message) => new NonRetryableError(message),
});

export class DriveExport extends WorkflowEntrypoint {
  async run(event, step) {
    return runExport(event.payload, step, context(this.env));
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method !== 'POST' || url.pathname !== '/export') return json({ error: 'not_found' }, 404);
    const raw = await request.text();
    if (raw.length > 16384 || !(await verifyBody(env.EXPORT_HMAC_SECRET, APP_TO_WORKER, raw, request.headers.get(SIGNATURE_HEADER)))) return json({ error: 'unauthorized' }, 401);
    let params;
    try { params = JSON.parse(raw); } catch { return json({ error: 'invalid_json' }, 400); }
    try {
      return json(await startOrStatus(env.DRIVE_EXPORT, params));
    } catch (e) {
      const invalid = e?.message === 'invalid_params';
      if (!invalid) console.error('[drive-export] start failed:', e?.message || 'error');
      return json({ error: invalid ? 'invalid_params' : 'unavailable' }, invalid ? 400 : 503);
    }
  },
};
