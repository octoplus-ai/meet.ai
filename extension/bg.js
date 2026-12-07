// OctoMeet AI - background service worker (Google Calendar + Google Meet).
// The content script can't call meet.octoplusteam.com directly (page CORS), so all API
// traffic goes through here: with host_permissions the extension context skips CORS.
const APP = "https://meet.octoplusteam.com";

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

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  (async () => {
    if (msg.type === "state") {
      sendResponse(await api("/api/event-bot?eventId=" + encodeURIComponent(msg.eventId)));
    } else if (msg.type === "states") {
      const ids = (msg.eventIds || []).slice(0, 100).map(encodeURIComponent).join(",");
      sendResponse(ids ? await api("/api/event-bot?eventIds=" + ids) : { states: {} });
    } else if (msg.type === "toggle") {
      sendResponse(await api("/api/event-bot", { method: "POST", body: JSON.stringify({ eventId: msg.eventId, enable: msg.enable }) }));
    } else if (msg.type === "presence") {
      sendResponse(await api("/api/meet-presence?code=" + encodeURIComponent(msg.code)));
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
    } else {
      sendResponse({});
    }
  })();
  return true; // keep the channel open for the async response
});
