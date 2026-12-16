// OctoMeet AI - background service worker (Google Calendar + Google Meet).
// The content script can't call meet.octoplusteam.com directly (page CORS), so all API
// traffic goes through here: with host_permissions the extension context skips CORS.
//
// Browser recording (3.0): clicking the toolbar icon on a Meet call records that tab from this browser
// (tabCapture -> offscreen document, see offscreen.js). Chrome only allows tab capture after the user
// INVOKES the extension (icon click), never from a button inside the page. The live state is owned by the
// offscreen document and mirrored in storage.session, so every handler here survives the service worker
// being suspended and restarted.
const APP = "https://meet.octoplusteam.com";
const OFFSCREEN = "offscreen.html";
const REC_KEY = "octomeet_rec";             // storage.session: {tabId, code, meetingId, startedAt, micOk, state}
const PENDING_KEY = "octomeet_rec_pending"; // storage.local: a recording may still have parts to upload
const ES = /^es\b/i.test((chrome.i18n && chrome.i18n.getUILanguage && chrome.i18n.getUILanguage()) || navigator.language || "");
const TITLE_IDLE = "OctoMeet AI - record this meeting";
const TITLE_REC = ES ? "OctoMeet AI - grabando. Hacé clic para detener" : "OctoMeet AI - recording. Click to stop";
const TITLE_SAVE = ES ? "OctoMeet AI - guardando la grabación" : "OctoMeet AI - saving the recording";

async function api(path, opts = {}) {
  const { octomeet_token: tok } = await chrome.storage.local.get("octomeet_token");
  if (!tok) return { needAuth: true };
  try {
    const r = await fetch(APP + path, {
      ...opts,
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + tok, ...(opts.headers || {}) },
    });
    if (r.status === 401) { await chrome.storage.local.remove("octomeet_token"); return { needAuth: true }; }
    return await r.json().catch(() => ({}));
  } catch (e) {
    return { error: String(e && e.message) };
  }
}

// /api/rec keeps the HTTP status so the recorder can tell a retryable failure from a final refusal.
async function recApi(body) {
  const { octomeet_token: tok } = await chrome.storage.local.get("octomeet_token");
  if (!tok) return { needAuth: true };
  try {
    const r = await fetch(APP + "/api/rec", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + tok },
      body: JSON.stringify(body),
    });
    if (r.status === 401) { await chrome.storage.local.remove("octomeet_token"); return { needAuth: true, _status: 401 }; }
    const j = await r.json().catch(() => ({}));
    return { ...(j && typeof j === "object" ? j : {}), _status: r.status };
  } catch (e) {
    return { error: String(e && e.message), _status: 0 };
  }
}

// Messages from our own extension pages (offscreen recorder, setup page), never from a web page.
const fromExtPage = (sender) => !!sender && sender.id === chrome.runtime.id && typeof sender.url === "string" && sender.url.startsWith(chrome.runtime.getURL(""));

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.target === "offscreen") return false; // addressed to the recorder document, not to us
  (async () => {
    if (msg.type === "state") {
      sendResponse(await api("/api/event-bot?eventId=" + encodeURIComponent(msg.eventId)));
    } else if (msg.type === "states") {
      const ids = (msg.eventIds || []).slice(0, 100).map(encodeURIComponent).join(",");
      sendResponse(ids ? await api("/api/event-bot?eventIds=" + ids) : { states: {} });
    } else if (msg.type === "toggle") {
      sendResponse(await api("/api/event-bot", { method: "POST", body: JSON.stringify({ eventId: msg.eventId, enable: msg.enable }) }));
    } else if (msg.type === "presence") {
      // hybrid=1 (3.1+): its owner is in the call, so in hybrid mode the notetaker waits a few minutes for a click.
      sendResponse(await api("/api/meet-presence?code=" + encodeURIComponent(msg.code) + "&hybrid=1"));
    } else if (msg.type === "start") {
      sendResponse(await api("/api/recall/start-bot", { method: "POST", body: JSON.stringify({ meetingUrl: msg.meetingUrl, title: msg.title || undefined }) }));
    } else if (msg.type === "stop") {
      sendResponse(await api("/api/bot/stop", { method: "POST", body: JSON.stringify({ meetingUrl: msg.meetingUrl }) }));
    } else if (msg.type === "coach") {
      const q = "meetingId=" + encodeURIComponent(msg.meetingId) + "&afterSeq=" + (Number(msg.afterSeq) | 0) + "&afterId=" + (Number(msg.afterId) | 0);
      sendResponse(await api("/api/live/feed?" + q));
    } else if (msg.type === "coach-vote") {
      sendResponse(await api("/api/live/feed", { method: "POST", body: JSON.stringify({ insightId: msg.insightId, feedback: msg.feedback }) }));
    } else if (msg.type === "save-token") {
      await chrome.storage.local.set({ octomeet_token: msg.token });
      sendResponse({ ok: true });
    } else if (msg.type === "logout") {
      await chrome.storage.local.remove("octomeet_token");
      sendResponse({ ok: true });
    } else if (msg.type === "rec-status") {
      sendResponse(await recStatus(sender.tab && sender.tab.id));
    } else if (msg.type === "rec-stop-request") {
      const rec = await recGet();
      if (rec && sender.tab && rec.tabId === sender.tab.id) await stopRec(String(msg.reason || "page").slice(0, 40));
      sendResponse({ ok: true });
    } else if (msg.type === "rec-api" && fromExtPage(sender)) {
      sendResponse(await recApi(msg.body || {}));
    } else if (msg.type === "rec-event" && fromExtPage(sender)) {
      await onRecEvent(msg);
      sendResponse({ ok: true });
    } else if (msg.type === "rec-setup-done" && fromExtPage(sender)) {
      sendResponse(await setupDone(msg));
    } else {
      sendResponse({});
    }
  })();
  return true; // keep the channel open for the async response
});

// ---------- browser recording: helpers ----------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function recGet() { return (await chrome.storage.session.get(REC_KEY))[REC_KEY] || null; }
async function recSet(v) { if (v) await chrome.storage.session.set({ [REC_KEY]: v }); else await chrome.storage.session.remove(REC_KEY); }

// Message the content script of a tab; null when there is none (not Meet, or loaded before the extension).
function tabMsg(tabId, msg, ms = 2000) {
  return Promise.race([
    chrome.tabs.sendMessage(tabId, msg).then((r) => r || null, () => null),
    sleep(ms).then(() => null),
  ]);
}
const ui = (tabId, data) => tabMsg(tabId, { type: "rec-ui", ...data });
const toast = (tabId, key, detail) => tabMsg(tabId, { type: "rec-toast", key, detail: detail ? String(detail).slice(0, 120) : undefined });

// "#recording" | "#stopping" | "#uploading" | "#idle" in the offscreen document's URL; null = no document.
async function offscreenState() {
  try {
    const ctx = await chrome.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"] });
    if (!ctx.length) return null;
    return (ctx[0].documentUrl || "").split("#")[1] || "idle";
  } catch (e) { return null; }
}
let creating = null;
async function ensureOffscreen() {
  if ((await offscreenState()) !== null) return;
  if (!creating) {
    creating = chrome.offscreen.createDocument({
      url: OFFSCREEN,
      reasons: ["USER_MEDIA"],
      justification: "Record the Google Meet tab the user chose (tab capture + microphone) and upload the recording.",
    }).catch((e) => { if (!/single offscreen|already/i.test(String(e && e.message))) throw e; })
      .finally(() => { creating = null; });
  }
  await creating;
}
async function closeOffscreen() {
  try { if ((await offscreenState()) === "idle") await chrome.offscreen.closeDocument(); } catch (e) { /* already closed */ }
}
// Send to the offscreen document; retries only while it is still loading (no receiver yet).
async function offMsg(msg, tries = 10) {
  for (let i = 0; i < tries; i++) {
    try { return (await chrome.runtime.sendMessage({ ...msg, target: "offscreen" })) || null; }
    catch (e) {
      if (!/receiving end|establish connection/i.test(String(e && e.message))) return null;
      await sleep(150);
    }
  }
  return null;
}

async function badge(tabId, mode) {
  const text = mode === "rec" ? "REC" : mode === "save" ? "..." : "";
  try {
    await chrome.action.setBadgeText({ tabId, text });
    if (text) {
      await chrome.action.setBadgeBackgroundColor({ tabId, color: mode === "rec" ? "#D93025" : "#5F6368" });
      if (chrome.action.setBadgeTextColor) await chrome.action.setBadgeTextColor({ tabId, color: "#FFFFFF" });
    }
    await chrome.action.setTitle({ tabId, title: mode === "rec" ? TITLE_REC : mode === "save" ? TITLE_SAVE : TITLE_IDLE });
  } catch (e) { /* the tab is gone */ }
}

// ---------- start / stop ----------
chrome.action.onClicked.addListener((tab) => { onAction(tab).catch((e) => console.warn("[octo] action failed", e)); });

async function onAction(tab) {
  if (!tab || tab.id == null || tab.id < 0) return;
  const rec = await recGet();
  if (rec) {
    if (rec.tabId === tab.id) return stopRec("user"); // second click = stop
    if ((await offscreenState()) === "recording") return toast(tab.id, "busy");
    await recSet(null); // stale: the recorder is gone
  }
  const info = await tabMsg(tab.id, { type: "rec-info" });
  if (!info) return openSetup(tab, "nomeet");
  if (!info.code || !info.inCall) return toast(tab.id, "joinFirst");
  const { octomeet_token: tok } = await chrome.storage.local.get("octomeet_token");
  if (!tok) return tabMsg(tab.id, { type: "rec-need-auth" });
  // An offscreen document can't show the microphone prompt: it is granted once from a visible page.
  await ensureOffscreen();
  const mic = await offMsg({ type: "rec-mic-state" });
  if (mic && (mic.state === "prompt" || mic.state === "denied")) return openSetup(tab, "mic");
  return startRec(tab.id, info, { mic: true });
}

async function openSetup(tab, mode) {
  await chrome.tabs.create({
    url: chrome.runtime.getURL(`rec-setup.html?mode=${mode}&tab=${tab.id}`),
    index: tab.index + 1, windowId: tab.windowId, active: true,
  });
}

// The setup page got the microphone (or the user chose to record without it): start, reusing the tab
// capture grant from the icon click (it lasts while the tab stays on the meeting).
async function setupDone(m) {
  const tabId = Number(m.tabId);
  let tab;
  try { tab = await chrome.tabs.get(tabId); } catch (e) { return { ok: false, key: "tabGone" }; }
  try { await chrome.tabs.update(tabId, { active: true }); await chrome.windows.update(tab.windowId, { focused: true }); } catch (e) { /* best effort */ }
  const rec = await recGet();
  if (rec) return { ok: rec.tabId === tabId, started: rec.tabId === tabId, key: rec.tabId === tabId ? "" : "busy" };
  const info = await tabMsg(tabId, { type: "rec-info" });
  if (!info || !info.code || !info.inCall) { toast(tabId, "joinFirst"); return { ok: false, key: "joinFirst" }; }
  return startRec(tabId, info, { mic: m.mic !== false });
}

let startingTab = null;
async function startRec(tabId, info, { mic }) {
  if (startingTab != null) return { ok: false, key: "busy" };
  startingTab = tabId;
  try {
    ui(tabId, { state: "starting" });
    const r = await recApi({ action: "start", meetingCode: info.code, title: info.title || undefined });
    if (r.needAuth) { ui(tabId, { state: "idle" }); tabMsg(tabId, { type: "rec-need-auth" }); return { ok: false, key: "needAuth" }; }
    if (r.ok && r.record === false) { // someone/something already captures it, or the plan limit (no meetingId then)
      const key = { bot_active: "botActive", colleague_recording: "colleague", limit: "limit" }[r.reason] || "already";
      ui(tabId, { state: "idle" }); toast(tabId, key);
      return { ok: false, key };
    }
    if (!r.ok || !r.meetingId) { ui(tabId, { state: "idle" }); toast(tabId, "failed", r.error); return { ok: false, key: "failed" }; }
    let res = await capture(tabId, r, info, mic, false);
    // One retry with a fresh stream id and size limits only, if the fixed 1080p capture was refused.
    if (res && !res.ok && /^capture_failed/.test(res.error || "")) res = await capture(tabId, r, info, mic, true);
    if (!res || !res.ok) {
      // A meeting the server resumed (still recording from an earlier run) is never discarded here.
      if (!r.resumed) await recApi({ action: "abort", meetingId: r.meetingId });
      const key = res && res.needClick ? "clickAgain" : res && res.error === "finishing" ? "stillSaving" : "failed";
      ui(tabId, { state: "idle" });
      toast(tabId, key, key === "failed" && res ? res.error : "");
      return { ok: false, key };
    }
    const rec = { tabId, code: info.code, meetingId: r.meetingId, startedAt: res.startedAt, micOk: !!res.micOk, state: "recording" };
    await recSet(rec);
    await chrome.storage.local.set({ [PENDING_KEY]: true });
    await badge(tabId, "rec");
    ui(tabId, { state: "recording", startedAt: rec.startedAt, micOk: rec.micOk });
    if (!rec.micOk) toast(tabId, "noMic");
    tabMsg(tabId, { type: "rec-consent" });
    return { ok: true, started: true };
  } finally {
    startingTab = null;
  }
}

async function capture(tabId, r, info, mic, simple) {
  let streamId;
  try { streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tabId }); }
  catch (e) { return { ok: false, needClick: true, error: String(e && e.message) }; }
  await ensureOffscreen();
  return offMsg({
    type: "rec-begin", streamId, meetingId: r.meetingId, tabId, code: info.code, partSeconds: r.partSeconds || 30,
    maxMinutes: r.maxMinutes || 240, resumed: !!r.resumed, useMic: mic, simple,
  });
}

async function stopRec(reason) {
  const rec = await recGet();
  if (!rec || rec.state === "stopping") return;
  await recSet({ ...rec, state: "stopping" });
  await badge(rec.tabId, "save");
  ui(rec.tabId, { state: "saving" });
  const st = await offscreenState();
  if (st === "recording" || st === "stopping") {
    const r = await offMsg({ type: "rec-stop", reason });
    if (r && r.ok && !r.already) return; // the recorder reports "ended" when the upload is done
  }
  // The recorder is gone (crashed or closed): finish from what it saved in IndexedDB.
  await ensureOffscreen();
  const r = await offMsg({ type: "rec-recover" });
  if (!r || !(r.meetingIds || []).includes(rec.meetingId)) await endRec(rec, "");
}

async function endRec(rec, result) {
  const cur = await recGet();
  if (cur && cur.meetingId === rec.meetingId) await recSet(null);
  await badge(rec.tabId, "");
  ui(rec.tabId, { state: "idle", result });
}

// Events from the offscreen recorder.
async function onRecEvent(m) {
  const rec = await recGet();
  const mine = !!rec && rec.meetingId === m.meetingId;
  const tabId = mine ? rec.tabId : (Number.isInteger(m.tabId) ? m.tabId : null);
  if (m.event === "stopping" || m.event === "uploading") {
    if (mine && rec.state !== "stopping") await recSet({ ...rec, state: "stopping" });
    if (tabId != null) { await badge(tabId, "save"); ui(tabId, { state: "saving", pending: m.pending }); }
  } else if (m.event === "ended") {
    if (mine) await recSet(null);
    if (tabId != null) { await badge(tabId, ""); ui(tabId, { state: "idle", result: m.result }); }
    if (m.remaining === 0) await chrome.storage.local.remove(PENDING_KEY);
    if (m.idle) await closeOffscreen();
  } else if (m.event === "auth") {
    if (tabId != null) tabMsg(tabId, { type: "rec-need-auth" });
  }
}

// meet.js asks every few seconds: restores the in-page indicator after a reload and doubles as a watchdog
// (if the recorder document vanished mid-recording, resume it in a new segment).
async function recStatus(tabId) {
  if (tabId != null && startingTab === tabId) return { state: "starting" };
  const rec = await recGet();
  if (!rec || rec.tabId !== tabId) return { state: "idle" };
  const st = await offscreenState();
  if (rec.state === "recording" && st !== "recording" && st !== "stopping") resumeRec(rec);
  return { state: rec.state === "stopping" ? "saving" : "recording", startedAt: rec.startedAt, micOk: rec.micOk };
}

let resuming = false;
async function resumeRec(rec) {
  if (resuming) return;
  resuming = true;
  try {
    const st = await offscreenState();
    if (st === "recording" || st === "stopping") return;
    let streamId = null;
    try { streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: rec.tabId }); } catch (e) { /* grant lost: finish what was saved */ }
    await ensureOffscreen();
    const r = await offMsg({ type: "rec-resume", streamId, meetingId: rec.meetingId, tabId: rec.tabId });
    if (r && r.ok) { await recSet({ ...rec, micOk: !!r.micOk }); return; }
    if (r && r.error === "no_session") { await endRec(rec, ""); return; }
    await recSet({ ...rec, state: "stopping" });
    await badge(rec.tabId, "save");
    ui(rec.tabId, { state: "saving" });
    if (!r || !r.finishing) await offMsg({ type: "rec-recover" });
  } finally {
    resuming = false;
  }
}

// Closing the recorded tab ends the recording; so does the tab leaving the meeting (another site, or
// another meeting). tabs.onUpdated reports "status" without the "tabs" permission; the content script
// tells which meeting (if any) the tab is on now.
chrome.tabs.onRemoved.addListener((tabId) => {
  recGet().then((rec) => { if (rec && rec.tabId === tabId && rec.state === "recording") stopRec("tab_closed"); });
});
chrome.tabs.onUpdated.addListener((tabId, change) => {
  if (change.status !== "complete") return;
  recGet().then(async (rec) => {
    if (!rec || rec.tabId !== tabId || rec.state !== "recording") return;
    let info = null;
    for (let i = 0; i < 3 && !info; i++) { await sleep(i ? 2000 : 1500); info = await tabMsg(tabId, { type: "rec-info" }); }
    if (!info || !info.code || (rec.code && info.code !== rec.code)) stopRec("navigated");
  });
});

// A recording interrupted by a browser restart or an extension update: upload what is left and finish it.
async function recoverPending() {
  const { [PENDING_KEY]: pending } = await chrome.storage.local.get(PENDING_KEY);
  if (!pending || (await recGet())) return;
  await ensureOffscreen();
  const r = await offMsg({ type: "rec-recover" });
  if (r && r.ok && !r.count) { await chrome.storage.local.remove(PENDING_KEY); await closeOffscreen(); }
}
chrome.runtime.onStartup.addListener(() => { recoverPending().catch(() => {}); });
chrome.runtime.onInstalled.addListener(() => { recoverPending().catch(() => {}); });
