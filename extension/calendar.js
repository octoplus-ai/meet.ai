// OctoMeet AI - Google Calendar content script.
// Event popup (Read.ai-style rows, right under the Meet link):
//   before the meeting: "30 mins x 4 guests = 2 hours total time" + "Invite OctoMeet" toggle
//   during:             recording / generating report
//   after:              OctoMeet Score + "View your meeting report" + expandable recommendations
// Calendar grid: score chips on past events.
(() => {
  const APP = "https://meet.octoplusteam.com";
  const ES = /^es\b/i.test(document.documentElement.lang || navigator.language || "");
  const T = ES ? {
    invite: "Invitar a OctoMeet", inviteOn: "OctoMeet se va a unir y grabar", inviteOff: "Apagado para esta reunión", saving: "Guardando...",
    couldNotSave: "No se pudo guardar", connect: "Conectar OctoMeet", cantReach: "No se puede conectar con OctoMeet", loading: "Cargando OctoMeet...",
    score: "OctoMeet Score", viewReport: "Ver el informe de la reunión", recording: "Grabando ahora", generating: "Generando el informe...",
    recs: (n) => (n === 1 ? "1 recomendación" : `${n} recomendaciones`), total: "en total", min: "min", hr: "h", guest: (n) => `invitado${n === 1 ? "" : "s"}`,
    hours: (h) => `${h} horas`, minutes: (m) => `${m} minutos`, openApp: "Abrir en OctoMeet",
  } : {
    invite: "Invite OctoMeet", inviteOn: "OctoMeet will join & record", inviteOff: "Off for this meeting", saving: "Saving...",
    couldNotSave: "Couldn't save", connect: "Connect OctoMeet", cantReach: "Can't reach OctoMeet", loading: "Loading OctoMeet...",
    score: "OctoMeet Score", viewReport: "View your meeting report", recording: "Recording now", generating: "Generating report...",
    recs: (n) => `${n} Recommendation${n === 1 ? "" : "s"}`, total: "total time", min: "mins", hr: "hr", guest: (n) => `guest${n === 1 ? "" : "s"}`,
    hours: (h) => `${h} hours`, minutes: (m) => `${m} minutes`, openApp: "Open in OctoMeet",
  };
  let lastEventId = null;
  const OCTO_SVG = '<svg width="20" height="20" viewBox="0 0 64 64" aria-hidden="true"><defs><linearGradient id="ocg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#A855F7"/><stop offset="100%" stop-color="#6D28D9"/></linearGradient></defs><rect width="64" height="64" rx="15" fill="url(#ocg)"/><g transform="translate(13 17) scale(0.52)"><path d="M44 19 L58 12 Q61 10.5 61 14.5 V37.5 Q61 41.5 58 40 L44 33 Z" fill="#fff"/><path d="M10 27 C10 16 19 8 28 8 C37 8 46 16 46 27 L46 40 Q43.5 46 41 46 Q38.5 46 36.5 40 Q34 46 32 46 Q29.5 46 27.5 40 Q25 46 23 46 Q20.5 46 18.5 40 Q16 46 14 46 Q11 46 10 40 Z" fill="#fff"/></g></svg>';
  const BOLT_SVG = '<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path d="M13 2 4 14h7l-1 8 9-12h-7z" fill="none" stroke="#7c3aed" stroke-width="2" stroke-linejoin="round"/></svg>';

  function decodeEventId(raw) {
    if (!raw) return null;
    try { const dec = atob(raw); if (/^[\x20-\x7e]+$/.test(dec)) return dec.split(" ")[0] || null; } catch (e) { /* raw id */ }
    return raw;
  }
  document.addEventListener("click", (e) => {
    const chip = e.target && e.target.closest && e.target.closest("[data-eventid]");
    if (chip) lastEventId = decodeEventId(chip.getAttribute("data-eventid"));
  }, true);

  // Session token from the OctoMeet sign-in popup (only from OctoMeet origins).
  const OM_ORIGINS = ["https://meet.octoplusteam.com", "https://meet-ai-three-beige.vercel.app"];
  window.addEventListener("message", (e) => {
    if (!OM_ORIGINS.includes(e.origin)) return;
    const d = e.data;
    if (d && d.type === "octomeet-token" && d.token) {
      chrome.runtime.sendMessage({ type: "save-token", token: d.token }, () => {
        document.querySelectorAll(".octomeet-section").forEach((n) => { const dlg = n.closest('[role="dialog"]'); n.remove(); if (dlg) inject(dlg); });
        stateCache.clear(); authKnownBad = false; scanGrid();
      });
    }
  });

  function el(tag, cls, text) { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
  function scoreColor(v) { if (!(v > 0)) return "#94a3b8"; if (v >= 80) return "#16a34a"; if (v >= 65) return "#0ea5e9"; if (v >= 45) return "#d97706"; return "#e11d48"; }
  function row(iconHtml) {
    const r = el("div", "octomeet-r"); const ic = el("div", "octomeet-ic"); ic.innerHTML = iconHtml || ""; const body = el("div", "octomeet-body");
    r.append(ic, body); return { r, body };
  }

  // Read.ai's "1 hr x 4 guests = 4 hours total time".
  function costLine(state) {
    if (!state || !state.durationMin || !state.guestCount) return null;
    const mins = state.durationMin, g = Math.max(1, state.guestCount);
    const each = mins >= 60 ? `${Math.round((mins / 60) * 10) / 10} ${T.hr}` : `${mins} ${T.min}`;
    const totMin = mins * g;
    const tot = totMin >= 60 ? T.hours(Math.round((totMin / 60) * 10) / 10) : T.minutes(totMin);
    const line = el("div", "octomeet-cost");
    line.append(document.createTextNode(`${each} x ${g} ${T.guest(g)} = `), el("span", "octomeet-accent", `${tot} ${T.total}`));
    return line;
  }

  function render(section, eventId, state) {
    section.textContent = "";
    const main = row(OCTO_SVG);
    section.append(main.r);

    if (state.needAuth) {
      const btn = el("button", "octomeet-btn", T.connect);
      btn.type = "button";
      btn.addEventListener("click", () => window.open(APP + "/api/auth/google/start?addon=1", "octoauth", "width=480,height=660,menubar=no,toolbar=no"));
      main.body.append(btn);
      return;
    }
    if (state.error) { main.body.append(el("span", "octomeet-muted", T.cantReach)); return; }

    if (state.status === "done") {
      if (state.score != null) {
        const line = el("div", "octomeet-scoreline");
        const chip = el("span", "octomeet-score", String(state.score)); chip.style.background = scoreColor(state.score);
        line.append(chip, el("span", "octomeet-scorelabel", T.score));
        main.body.append(line);
      }
      const a = el("a", "octomeet-link", T.viewReport + " ↗");
      a.href = state.appUrl || state.reportUrl || APP; a.target = "_blank"; a.rel = "noopener";
      main.body.append(a);
      const cost = costLine(state); if (cost) main.body.append(cost);
      const recs = Array.isArray(state.recommendations) ? state.recommendations : [];
      if (recs.length) {
        const rr = row(BOLT_SVG);
        const toggle = el("button", "octomeet-recs", T.recs(recs.length)); toggle.type = "button"; toggle.setAttribute("aria-expanded", "false");
        const list = el("ul", "octomeet-reclist"); list.hidden = true;
        recs.forEach((t) => list.append(el("li", null, t)));
        toggle.addEventListener("click", () => { list.hidden = !list.hidden; toggle.setAttribute("aria-expanded", String(!list.hidden)); });
        rr.body.append(toggle, list);
        section.append(rr.r);
      }
      return;
    }
    if (["in_call", "recording", "processing"].includes(state.status)) {
      const live = el("span", "octomeet-live");
      live.append(el("span", "octomeet-livedot"), document.createTextNode(state.status === "processing" ? T.generating : T.recording));
      main.body.append(live);
      if (state.appUrl) { const a = el("a", "octomeet-link", T.openApp + " ↗"); a.href = state.appUrl; a.target = "_blank"; a.rel = "noopener"; main.body.append(a); }
      return;
    }

    // Before the meeting: total time + "Invite OctoMeet" toggle.
    const cost = costLine(state); if (cost) main.body.append(cost);
    const sw = el("label", "octomeet-toggle");
    const input = document.createElement("input"); input.type = "checkbox"; input.checked = state.enabled !== false;
    input.setAttribute("role", "switch");
    const track = el("span", "octomeet-track");
    const label = el("span", "octomeet-togglelabel", T.invite);
    sw.append(input, track, label);
    const hint = el("div", "octomeet-muted octomeet-hint", input.checked ? T.inviteOn : T.inviteOff);
    input.addEventListener("change", () => {
      const enable = input.checked;
      hint.textContent = T.saving; input.disabled = true;
      chrome.runtime.sendMessage({ type: "toggle", eventId, enable }, (r) => {
        input.disabled = false;
        if (!r || r.error || r.ok === false) { input.checked = !enable; hint.textContent = (r && (r.detail || r.error)) || T.couldNotSave; return; }
        hint.textContent = enable ? T.inviteOn : T.inviteOff;
        stateCache.delete(eventId);
      });
    });
    main.body.append(sw, hint);
  }

  // Put our rows right under the Meet join block (like Read.ai), else at the end of the popup.
  function anchorFor(dialog) {
    const w = document.createTreeWalker(dialog, NodeFilter.SHOW_TEXT, { acceptNode: (n) => (/meet\.google\.com\/[a-z]{3}-/.test(n.nodeValue || "") ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP) });
    const t = w.nextNode();
    if (!t) return null;
    // Climb from the link text to the popup row that holds it: the ancestor whose parent lists the
    // popup's rows (the dialog itself, or a container with 3+ visible rows).
    let n = t.parentElement;
    while (n && n !== dialog) {
      const p = n.parentElement;
      if (!p) break;
      if (p === dialog || [...p.children].filter((c) => c.offsetHeight > 0).length >= 3) return n;
      n = p;
    }
    return null;
  }

  function inject(dialog) {
    if (dialog.querySelector(".octomeet-section")) return;
    const html = dialog.innerHTML || "";
    if (!/meet\.google\.com|zoom\.us\/j\/|teams\.microsoft\.com/i.test(html)) return;
    const withId = dialog.closest("[data-eventid]") || dialog.querySelector("[data-eventid]");
    const eventId = decodeEventId(withId && withId.getAttribute("data-eventid")) || lastEventId;
    if (!eventId) return;
    const section = el("div", "octomeet-section");
    section.append(el("div", "octomeet-muted octomeet-loading", T.loading));
    const anchor = anchorFor(dialog);
    if (anchor) anchor.after(section); else dialog.appendChild(section);
    chrome.runtime.sendMessage({ type: "state", eventId }, (state) => { if (section.isConnected) render(section, eventId, state || { error: "no response" }); });
  }

  // ---------- Calendar grid: score chips on past events ----------
  const stateCache = new Map();
  let scanTimer = null, authKnownBad = false;
  function paintChip(node, eventId) {
    const st = stateCache.get(eventId);
    if (!st || st.status !== "done" || st.score == null) return;
    if (node.querySelector(":scope > .octomeet-grid-chip")) return;
    const chip = el("span", "octomeet-grid-chip", String(st.score));
    chip.style.background = scoreColor(st.score); chip.title = T.score;
    node.prepend(chip);
  }
  function scanGrid() {
    if (authKnownBad) return;
    const nodes = [...document.querySelectorAll("[data-eventid]")].filter((n) => n.offsetParent !== null);
    const byId = new Map();
    for (const n of nodes) { const id = decodeEventId(n.getAttribute("data-eventid")); if (!id) continue; if (!byId.has(id)) byId.set(id, []); byId.get(id).push(n); }
    const unknown = [...byId.keys()].filter((id) => !stateCache.has(id)).slice(0, 100);
    const paintAll = () => { for (const [id, ns] of byId) ns.forEach((n) => paintChip(n, id)); };
    if (!unknown.length) { paintAll(); return; }
    chrome.runtime.sendMessage({ type: "states", eventIds: unknown }, (r) => {
      if (!r || r.needAuth) { authKnownBad = !!(r && r.needAuth); return; }
      const states = r.states || {};
      for (const id of unknown) stateCache.set(id, states[id] || { status: "none" });
      paintAll();
    });
  }
  const queueScan = () => { clearTimeout(scanTimer); scanTimer = setTimeout(scanGrid, 900); };
  const mo = new MutationObserver((muts) => {
    let grid = false;
    for (const m of muts) for (const n of m.addedNodes) {
      if (!(n instanceof HTMLElement)) continue;
      const dlg = n.matches && n.matches('[role="dialog"]') ? n : n.querySelector && n.querySelector('[role="dialog"]');
      if (dlg) setTimeout(() => inject(dlg), 250);
      if (n.matches && (n.matches("[data-eventid]") || (n.querySelector && n.querySelector("[data-eventid]")))) grid = true;
    }
    if (grid) queueScan();
  });
  mo.observe(document.body, { childList: true, subtree: true });
  queueScan();
})();
