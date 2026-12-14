// OctoMeet AI - IndexedDB persistence for the browser recorder (offscreen document).
// "parts": every recorded part until its PUT succeeds (a crash or a network drop never loses it).
// "sessions": the recording's manifest state (ledger, timeline, roster...) so it can be resumed or finished
// after the offscreen document or the browser restarts. Same extension origin as the service worker.
const DB_NAME = "octomeet-rec";
let dbp = null;

function db() {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const d = req.result;
      if (!d.objectStoreNames.contains("parts")) d.createObjectStore("parts", { keyPath: "id" }).createIndex("meetingId", "meetingId");
      if (!d.objectStoreNames.contains("sessions")) d.createObjectStore("sessions", { keyPath: "meetingId" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => { dbp = null; reject(req.error); };
  });
  return dbp;
}

async function run(store, mode, fn) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const tx = d.transaction(store, mode);
    let out;
    const r = fn(tx.objectStore(store));
    if (r) r.onsuccess = () => { out = r.result; };
    tx.oncomplete = () => resolve(out);
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
}

let seq = 0;
export async function savePart(p) {
  try {
    await run("parts", "readwrite", (s) => s.put({ id: p.id, meetingId: p.meetingId, track: p.track, seg: p.seg, n: p.n, blob: p.blob, order: Date.now() * 1000 + (seq++ % 1000) }));
    return true;
  } catch (e) { return false; }
}
export async function loadPart(id) {
  const r = await run("parts", "readonly", (s) => s.get(id));
  return (r && r.blob) || null;
}
export const removePart = (id) => run("parts", "readwrite", (s) => s.delete(id));
// Pending parts of one meeting, in recording order (no blobs: they are loaded at upload time).
export async function listParts(meetingId) {
  const all = await run("parts", "readonly", (s) => s.index("meetingId").getAll(meetingId));
  return (all || []).sort((a, b) => a.order - b.order).map(({ id, track, seg, n }) => ({ id, track, seg, n }));
}
export async function removeParts(meetingId) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const tx = d.transaction("parts", "readwrite");
    const req = tx.objectStore("parts").index("meetingId").openKeyCursor(IDBKeyRange.only(meetingId));
    req.onsuccess = () => { const c = req.result; if (c) { tx.objectStore("parts").delete(c.primaryKey); c.continue(); } };
    tx.oncomplete = () => resolve();
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
}

export const saveSession = (meta) => run("sessions", "readwrite", (s) => s.put(meta)).catch(() => {});
export const loadSession = (meetingId) => run("sessions", "readonly", (s) => s.get(meetingId));
export async function listSessions() { return (await run("sessions", "readonly", (s) => s.getAll())) || []; }
export async function dropSession(meetingId) {
  await removeParts(meetingId).catch(() => {});
  await run("sessions", "readwrite", (s) => s.delete(meetingId)).catch(() => {});
}
