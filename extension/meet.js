// OctoMeet AI - Google Meet content script (the host's own browser).
// 1) An OctoMeet button next to Meet's chat/people buttons (Read.ai-style) that shows the bot's state.
// 2) One click "Start OctoMeet": a consent dialog ("Make sure everyone is ready"), then the bot is sent.
// 3) A top bar "Waiting for OctoMeet to join  [Admit] [Cancel]", and one-click / automatic admission of
//    OUR bot only (matched by its exact name) when it asks to join. Nothing is clicked for anyone else.
(() => {
  const APP = "https://meet.octoplusteam.com";
  const ES = /^es\b/i.test(document.documentElement.lang || navigator.language || "");
  const T = ES ? {
    tip: "OctoMeet AI", ready: "Asegurate de que todos estén listos",
    p1: (b) => `Vas a sumar a ${b} a esta llamada. Se une como participante y graba el audio y el video para generar el informe de la reunión.`,
    p2: "Grabar sin el consentimiento de todos los participantes puede ser ilegal. Avisales a todos, incluidos los invitados que se sumen tarde.",
    learn: "Más información sobre OctoMeet AI", cancel: "Cancelar", start: "Iniciar OctoMeet", connect: "Conectar OctoMeet",
    connectP: "Conectá tu cuenta de OctoMeet para iniciar la grabación desde Meet.", waiting: (b) => `Esperando a que ${b} se una`,
    asking: (b) => `${b} pide unirse`, admit: "Admitir", recording: (b) => `${b} está grabando`, stop: "Detener grabación",
    openLive: "Abrir Live Coach", openApp: "Abrir en OctoMeet", autoAdmit: "Admitir automáticamente a OctoMeet",
    starting: "Enviando a OctoMeet...", failed: "No se pudo iniciar OctoMeet", processing: "Generando el informe...",
    notInvited: "OctoMeet no está en esta llamada", admitHint: "Si no se admite solo, tocá Admitir en el aviso de Meet.",
  } : {
    tip: "OctoMeet AI", ready: "Make sure everyone is ready",
    p1: (b) => `You're adding ${b} to this call. It joins as a participant and records audio and video to create the meeting report.`,
    p2: "Recording without the consent of all participants may be illegal. Let everyone know, including guests who join late.",
    learn: "Learn more about OctoMeet AI", cancel: "Cancel", start: "Start OctoMeet", connect: "Connect OctoMeet",
    connectP: "Connect your OctoMeet account to start recording from Meet.", waiting: (b) => `Waiting for ${b} to join`,
    asking: (b) => `${b} is asking to join`, admit: "Admit", recording: (b) => `${b} is recording`, stop: "Stop recording",
    openLive: "Open Live Coach", openApp: "Open in OctoMeet", autoAdmit: "Admit OctoMeet automatically",
    starting: "Sending OctoMeet...", failed: "Couldn't start OctoMeet", processing: "Generating report...",
    notInvited: "OctoMeet isn't in this call", admitHint: "If it isn't admitted automatically, press Admit in Meet's prompt.",
  };
  const LOGO = '<svg viewBox="0 0 64 64" width="26" height="26" aria-hidden="true"><g transform="translate(9 12) scale(0.72)"><path d="M44 19 L58 12 Q61 10.5 61 14.5 V37.5 Q61 41.5 58 40 L44 33 Z" fill="#fff"/><path d="M10 27 C10 16 19 8 28 8 C37 8 46 16 46 27 L46 40 Q43.5 46 41 46 Q38.5 46 36.5 40 Q34 46 32 46 Q29.5 46 27.5 40 Q25 46 23 46 Q20.5 46 18.5 40 Q16 46 14 46 Q11 46 10 40 Z" fill="#fff"/></g></svg>';
  const OM_ORIGINS = ["https://meet.octoplusteam.com", "https://meet-ai-three-beige.vercel.app"];
  const ACTIVE = new Set(["scheduled", "joining"]);
  const LIVE = new Set(["in_call", "recording"]);

  const meetCode = () => (location.pathname.match(/^\/([a-z]{3}-[a-z]{4}-[a-z]{3})(?:$|[/?#])/) || [])[1] || null;
  const send = (msg) => new Promise((resolve) => { try { chrome.runtime.sendMessage(msg, (r) => resolve(r || {})); } catch (e) { resolve({ error: "extension_reloaded" }); } });
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const labelOf = (b) => (b.getAttribute("aria-label") || b.textContent || "").replace(/\s+/g, " ").trim();

  let state = { status: "unknown", botName: "OctoMeet AI" };
  let code = null, root = null, btn = null, dot = null, bar = null, pop = null, modal = null;
  let autoAdmit = true, startedHere = false, admittedAt = 0, lastPill = 0, pollTimer = null;
  chrome.storage.local.get("octomeet_auto_admit", (v) => { if (v && v.octomeet_auto_admit === false) autoAdmit = false; });

  // ---------- presence ----------
  async function refresh() {
    if (!code) return;
    const r = await send({ type: "presence", code });
    if (r.needAuth) state = { status: "needAuth", botName: state.botName };
    else if (!r.error && r.status) state = r;
    paint();
  }
  function schedule() {
    clearTimeout(pollTimer);
    const fast = ACTIVE.has(state.status) || startedHere;
    pollTimer = setTimeout(async () => { await refresh(); schedule(); }, fast ? 4000 : 12000);
  }

  // ---------- button placed next to Meet's right-side controls ----------
  const RIGHT_RE = /chat with everyone|chatear con todos|chat con todos|show everyone|mostrar a todos|^people$|^personas|activities|actividades|meeting details|detalles de la reuni|host controls|controles del organizador|controles de anfitri/i;
  function inCall() { return [...document.querySelectorAll("button[aria-label]")].some((b) => /leave call|abandonar la llamada|salir de la llamada|sair da chamada/i.test(b.getAttribute("aria-label"))); }
  function placeButton() {
    if (!root) return;
    const H = window.innerHeight, W = window.innerWidth;
    const right = [...document.querySelectorAll("button[aria-label], [role=button][aria-label]")]
      .filter((b) => !root.contains(b) && RIGHT_RE.test(b.getAttribute("aria-label")))
      .map((b) => b.getBoundingClientRect())
      .filter((r) => r.width > 0 && r.top > H - 160 && r.left > W * 0.5);
    if (right.length) {
      const first = right.reduce((a, b) => (b.left < a.left ? b : a));
      btn.style.left = `${Math.round(first.left - 56)}px`;
      btn.style.top = `${Math.round(first.top + first.height / 2 - 24)}px`;
      btn.style.right = btn.style.bottom = "";
    } else { btn.style.left = btn.style.top = ""; btn.style.right = "24px"; btn.style.bottom = "88px"; }
  }

  function mount() {
    if (root) return;
    root = el("div"); root.id = "octomeet-root";
    btn = el("button", "om-btn"); btn.type = "button"; btn.setAttribute("aria-label", T.tip); btn.innerHTML = LOGO;
    const tip = el("span", "om-tip", T.tip); dot = el("span", "om-dot");
    btn.append(dot, tip);
    btn.addEventListener("click", onButton);
    root.append(btn);
    document.body.append(root);
    placeButton();
    setInterval(placeButton, 1500);
    window.addEventListener("resize", placeButton);
  }

  function paint() {
    if (!root) return;
    dot.className = "om-dot" + (LIVE.has(state.status) ? " om-rec" : ACTIVE.has(state.status) ? " om-wait" : state.status === "processing" ? " om-proc" : "");
    btn.querySelector(".om-tip").textContent = LIVE.has(state.status) ? T.recording(state.botName) : ACTIVE.has(state.status) ? T.waiting(state.botName) : T.tip;
    if (ACTIVE.has(state.status) || (startedHere && !LIVE.has(state.status) && state.status !== "processing")) showBar("waiting");
    else if (LIVE.has(state.status) && bar && bar.dataset.kind === "waiting") { showBar("recording"); setTimeout(() => hideBar("recording"), 6000); startedHere = false; }
    else if (!ACTIVE.has(state.status)) hideBar("waiting");
  }

  // ---------- top bar ("Waiting for OctoMeet to join [Admit] [Cancel]") ----------
  function showBar(kind) {
    if (bar && bar.dataset.kind === kind) return;
    hideBar();
    bar = el("div", "om-bar"); bar.dataset.kind = kind; bar.setAttribute("role", "status");
    if (kind === "waiting") {
      bar.append(el("span", "om-spin"), el("span", "om-bartext", T.waiting(state.botName)));
      const admit = el("button", "om-barbtn", T.admit); admit.type = "button";
      admit.addEventListener("click", () => { if (!admitOurBot(true)) toast(T.admitHint); });
      const cancel = el("button", "om-barbtn", T.cancel); cancel.type = "button";
      cancel.addEventListener("click", stopBot);
      bar.append(admit, cancel);
    } else {
      bar.append(el("span", "om-recdot"), el("span", "om-bartext", T.recording(state.botName)));
    }
    root.append(bar);
  }
  function hideBar(kind) { if (bar && (!kind || bar.dataset.kind === kind)) { bar.remove(); bar = null; } }
  function toast(text) { const t = el("div", "om-toast", text); root.append(t); setTimeout(() => t.remove(), 5000); }

  // ---------- admission: only our bot, matched by exact name ----------
  const ADMIT_RE = /^(admit|admitir|permitir|aceptar|admitir participante)\b/i;
  const ALL_RE = /\b(all|todos|todas)\b/i;
  function admitOurBot(manual) {
    const name = String(state.botName || "").trim().toLowerCase();
    if (!name) return false;
    const buttons = [...document.querySelectorAll("button, [role=button]")].filter((b) => !root.contains(b) && b.offsetParent !== null);
    // a) a per-person Admit button whose label names our bot ("Admit OctoMeet AI").
    const named = buttons.find((b) => { const l = labelOf(b).toLowerCase(); return ADMIT_RE.test(l) && !ALL_RE.test(l) && l.includes(name); });
    if (named) { named.click(); admittedAt = Date.now(); return true; }
    // b) a join-request prompt / list row that shows our bot's name with ONE plain Admit button in it.
    const KNOCK = /^(wants|is asking|asks|would like|quiere|pide|solicita|desea)\b/i;
    const namesBot = (txt) => { const v = (txt || "").replace(/\s+/g, " ").trim().toLowerCase(); return v === name || (v.startsWith(name + " ") && KNOCK.test(v.slice(name.length + 1))); };
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, { acceptNode: (n) => (namesBot(n.nodeValue) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP) });
    let t;
    while ((t = walker.nextNode())) {
      let box = t.parentElement;
      if (!box || root.contains(box)) continue;
      for (let i = 0; box && i < 7; i++, box = box.parentElement) {
        const own = [...box.querySelectorAll("button, [role=button]")].filter((b) => b.offsetParent !== null && ADMIT_RE.test(labelOf(b)) && !ALL_RE.test(labelOf(b)));
        if (own.length === 1) {
          // The box must not also name other waiting people (never admit someone else by mistake).
          if (box.querySelectorAll("[data-participant-id], [role=listitem]").length > 1) break;
          own[0].click(); admittedAt = Date.now(); return true;
        }
        if (own.length > 1) break;
      }
    }
    // c) only the "Admit 1 guest" pill is showing: open the waiting list, the next pass admits from it.
    const pill = buttons.find((b) => /admit \d+ guest|admitir a \d+|admitir \d+|\d+ (guest|invitad)/i.test(labelOf(b)));
    if (pill && Date.now() - lastPill > 5000) { lastPill = Date.now(); pill.click(); }
    return false;
  }
  const knockObserver = new MutationObserver(() => {
    if (!autoAdmit || !code || Date.now() - admittedAt < 4000) return;
    if (!(ACTIVE.has(state.status) || startedHere)) return;
    admitOurBot(false);
  });

  // ---------- actions ----------
  function closePop() { if (pop) { pop.remove(); pop = null; } }
  function onButton(e) {
    e.stopPropagation();
    if (pop) return closePop();
    if (state.status === "needAuth") return openModal(true);
    if (LIVE.has(state.status) || ACTIVE.has(state.status) || state.status === "processing") return openPop();
    openModal(false);
  }
  function openPop() {
    pop = el("div", "om-pop"); pop.setAttribute("role", "dialog"); pop.setAttribute("aria-label", T.tip);
    const head = el("div", "om-pophead");
    const st = LIVE.has(state.status) ? T.recording(state.botName) : ACTIVE.has(state.status) ? T.waiting(state.botName) : T.processing;
    head.append(el("span", "om-dot " + (LIVE.has(state.status) ? "om-rec" : ACTIVE.has(state.status) ? "om-wait" : "om-proc")), el("span", null, st));
    pop.append(head);
    const link = (text, href) => { const a = el("a", "om-poplink", text); a.href = href; a.target = "_blank"; a.rel = "noopener"; return a; };
    if (state.liveCoach && LIVE.has(state.status)) pop.append(link(T.openLive, state.appUrl || APP));
    pop.append(link(T.openApp, state.appUrl || APP));
    if (ACTIVE.has(state.status)) {
      const admit = el("button", "om-popbtn", T.admit); admit.type = "button";
      admit.addEventListener("click", () => { if (!admitOurBot(true)) toast(T.admitHint); closePop(); });
      pop.append(admit);
    }
    const auto = el("label", "om-check");
    const cb = document.createElement("input"); cb.type = "checkbox"; cb.checked = autoAdmit;
    cb.addEventListener("change", () => { autoAdmit = cb.checked; chrome.storage.local.set({ octomeet_auto_admit: autoAdmit }); });
    auto.append(cb, el("span", null, T.autoAdmit));
    pop.append(auto);
    if (LIVE.has(state.status) || ACTIVE.has(state.status)) {
      const stop = el("button", "om-popbtn om-danger", ACTIVE.has(state.status) ? T.cancel : T.stop); stop.type = "button";
      stop.addEventListener("click", () => { closePop(); stopBot(); });
      pop.append(stop);
    }
    root.append(pop);
    const r = btn.getBoundingClientRect();
    pop.style.left = `${Math.max(12, Math.min(window.innerWidth - 292, r.left + r.width / 2 - 140))}px`;
    pop.style.bottom = `${Math.max(12, window.innerHeight - r.top + 10)}px`;
    setTimeout(() => document.addEventListener("click", function off(ev) { if (pop && !pop.contains(ev.target)) { closePop(); document.removeEventListener("click", off); } }), 0);
  }

  // "Make sure everyone is ready" (same flow and wording style as Meet's own consent dialogs).
  function openModal(needAuth) {
    closePop();
    modal = el("div", "om-scrim");
    const card = el("div", "om-card"); card.setAttribute("role", "dialog"); card.setAttribute("aria-modal", "true"); card.setAttribute("aria-labelledby", "om-title");
    const icon = el("div", "om-cardicon"); icon.innerHTML = LOGO;
    const h = el("h2", "om-title", needAuth ? T.connect : T.ready); h.id = "om-title";
    card.append(icon, h);
    if (needAuth) card.append(el("p", "om-p", T.connectP));
    else {
      card.append(el("p", "om-p", T.p1(state.botName)), el("p", "om-p", T.p2));
      const a = el("a", "om-learn", T.learn); a.href = APP; a.target = "_blank"; a.rel = "noopener"; card.append(a);
    }
    const actions = el("div", "om-actions");
    const cancel = el("button", "om-textbtn", T.cancel); cancel.type = "button"; cancel.addEventListener("click", closeModal);
    const go = el("button", "om-textbtn om-primary", needAuth ? T.connect : T.start); go.type = "button";
    go.addEventListener("click", async () => {
      if (needAuth) { window.open(APP + "/api/auth/google/start?addon=1", "octoauth", "width=480,height=660,menubar=no,toolbar=no"); closeModal(); return; }
      go.disabled = true; go.textContent = T.starting;
      const title = (document.title || "").replace(/^Meet\s*[-:–]\s*/i, "").trim();
      const r = await send({ type: "start", meetingUrl: `https://meet.google.com/${code}`, title });
      if (r.needAuth) { closeModal(); state.status = "needAuth"; return openModal(true); }
      if (r.error && !r.ok && !r.already) { go.disabled = false; go.textContent = T.start; toast(`${T.failed}: ${r.error}`); return; }
      startedHere = true; closeModal(); await refresh(); schedule();
    });
    actions.append(cancel, go);
    card.append(actions);
    modal.append(card);
    modal.addEventListener("click", (ev) => { if (ev.target === modal) closeModal(); });
    document.addEventListener("keydown", escClose);
    root.append(modal);
    go.focus();
  }
  function escClose(e) { if (e.key === "Escape") closeModal(); }
  function closeModal() { if (modal) { modal.remove(); modal = null; document.removeEventListener("keydown", escClose); } }
  async function stopBot() {
    hideBar(); startedHere = false;
    await send({ type: "stop", meetingUrl: `https://meet.google.com/${code}` });
    await refresh();
  }

  // Session token from the OctoMeet sign-in popup (only from OctoMeet origins).
  window.addEventListener("message", (e) => {
    if (!OM_ORIGINS.includes(e.origin)) return;
    const d = e.data;
    if (d && d.type === "octomeet-token" && d.token) chrome.runtime.sendMessage({ type: "save-token", token: d.token }, () => refresh());
  });

  // ---------- boot: wait until we're in the call (not the pre-join screen) ----------
  const boot = setInterval(() => {
    const c = meetCode();
    if (!c || !inCall()) return;
    clearInterval(boot);
    code = c;
    mount();
    refresh().then(schedule);
    knockObserver.observe(document.body, { childList: true, subtree: true });
  }, 1500);
})();
