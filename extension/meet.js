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
    coach: "Octo Live Coach", onlyYou: "Solo lo ves vos", tips: "Recomendaciones", transcript: "Transcripción",
    minimize: "Minimizar", listening: "Escuchando la reunión. Las recomendaciones aparecen acá cuando haya algo útil.",
    waitingTr: "Esperando la transcripción en vivo...", reconnecting: "Reconectando...", soFar: "Hasta ahora",
    useful: "Útil", notUseful: "No útil", speaker: "Participante", deep: "Análisis profundo", hideCoach: "Ocultar Live Coach",
    kinds: { coaching: "Coaching", agenda: "Agenda", objection: "Objeción", question: "Pregunta", next_step: "Próximo paso", risk: "Riesgo" },
    consentMsg: (b) => `${b} está grabando y transcribiendo esta reunión.`,
    rec: {
      hint: "Grabá esta reunión desde tu navegador: hacé clic en el ícono de OctoMeet en la barra de Chrome (en el menú de extensiones si no está fijado).",
      dismiss: "Cerrar", stop: "Detener", byBrowser: "Grabando desde tu navegador", micOff: "Sin micrófono",
      starting: "Iniciando grabación...", saving: "Guardando grabación...",
      saved: "Grabación guardada. El informe va a estar listo en unos minutos.",
      aborted: "Grabación descartada (duró menos de 10 segundos).",
      notSaved: "No se pudo guardar la grabación.",
      failed: "No se pudo iniciar la grabación",
      botActive: "El bot de OctoMeet ya está grabando esta reunión.",
      colleague: "El OctoMeet de un colega ya está grabando esta reunión.",
      limit: "Llegaste al límite de grabación de tu plan.",
      stillSaving: "Todavía se está guardando la grabación anterior de esta reunión. Probá de nuevo en un minuto.",
      already: "Esta reunión ya se está grabando.",
      busy: "OctoMeet ya está grabando otra pestaña. Detenela primero.",
      joinFirst: "Primero unite a la llamada y después hacé clic en el ícono de OctoMeet.",
      clickAgain: "Hacé clic de nuevo en el ícono de OctoMeet para empezar a grabar.",
      noMic: "Grabando sin tu micrófono: tu voz puede no quedar en la grabación.",
      extOnly: "Tus reuniones se graban solo desde el navegador: hacé clic en el ícono de OctoMeet para grabar esta reunión.",
    },
    hybrid: (left) => `Hacé clic en el ícono de OctoMeet para grabar. Si no, ${left < 60000 ? "en menos de un minuto" : `en ${Math.ceil(left / 60000)} ${Math.ceil(left / 60000) === 1 ? "minuto" : "minutos"}`} entra el notetaker`,
    admitNow: "Que entre ahora",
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
    coach: "Octo Live Coach", onlyYou: "Only you can see this", tips: "Recommendations", transcript: "Transcript",
    minimize: "Minimize", listening: "Listening to the meeting. Recommendations will appear here when there is something useful.",
    waitingTr: "Waiting for the live transcript...", reconnecting: "Reconnecting...", soFar: "So far",
    useful: "Useful", notUseful: "Not useful", speaker: "Speaker", deep: "Deep check", hideCoach: "Hide Live Coach",
    kinds: { coaching: "Coaching", agenda: "Agenda", objection: "Objection", question: "Question", next_step: "Next step", risk: "Risk" },
    consentMsg: (b) => `${b} is recording and transcribing this meeting.`,
    rec: {
      hint: "Record this meeting from your browser: click the OctoMeet icon in Chrome's toolbar (in the extensions menu if it isn't pinned).",
      dismiss: "Dismiss", stop: "Stop", byBrowser: "Recording from your browser", micOff: "No microphone",
      starting: "Starting recording...", saving: "Saving recording...",
      saved: "Recording saved. The report will be ready in a few minutes.",
      aborted: "Recording discarded (shorter than 10 seconds).",
      notSaved: "The recording could not be saved.",
      failed: "Couldn't start the recording",
      botActive: "The OctoMeet bot is already recording this meeting.",
      colleague: "A colleague's OctoMeet is already recording this meeting.",
      limit: "You reached your plan's recording limit.",
      stillSaving: "The previous recording of this meeting is still being saved. Try again in a minute.",
      already: "This meeting is already being recorded.",
      busy: "OctoMeet is already recording another tab. Stop it first.",
      joinFirst: "Join the call first, then click the OctoMeet icon.",
      clickAgain: "Click the OctoMeet icon again to start recording.",
      noMic: "Recording without your microphone: your voice may be missing from the recording.",
      extOnly: "Your meetings are recorded from your browser only: click the OctoMeet icon to record this meeting.",
    },
    hybrid: (left) => `Click the OctoMeet icon to record. Otherwise the notetaker joins in ${left < 60000 ? "less than a minute" : `${Math.ceil(left / 60000)} ${Math.ceil(left / 60000) === 1 ? "minute" : "minutes"}`}`,
    admitNow: "Let it in now",
  };
  const LOGO = '<svg viewBox="0 0 64 64" width="26" height="26" aria-hidden="true"><g transform="translate(9 12) scale(0.72)"><path d="M44 19 L58 12 Q61 10.5 61 14.5 V37.5 Q61 41.5 58 40 L44 33 Z" fill="#fff"/><path d="M10 27 C10 16 19 8 28 8 C37 8 46 16 46 27 L46 40 Q43.5 46 41 46 Q38.5 46 36.5 40 Q34 46 32 46 Q29.5 46 27.5 40 Q25 46 23 46 Q20.5 46 18.5 40 Q16 46 14 46 Q11 46 10 40 Z" fill="#fff"/></g></svg>';
  const OM_ORIGINS = ["https://meet.octoplusteam.com", "https://meet-ai-three-beige.vercel.app"];
  const ACTIVE = new Set(["scheduled", "joining"]);
  const LIVE = new Set(["in_call", "recording"]);

  const meetCode = () => (location.pathname.match(/^\/([a-z]{3}-[a-z]{4}-[a-z]{3})(?:$|[/?#])/) || [])[1] || null;
  const send = (msg) => new Promise((resolve) => { try { chrome.runtime.sendMessage(msg, (r) => resolve(r || {})); } catch (e) { resolve({ error: "extension_reloaded" }); } });
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const labelOf = (b) => (b.getAttribute("aria-label") || b.textContent || "").replace(/\s+/g, " ").trim();
  const meetTitle = () => (document.title || "").replace(/^Meet\s*[-:–]\s*/i, "").trim();

  let state = { status: "unknown", botName: "OctoMeet AI" };
  let code = null, root = null, btn = null, dot = null, bar = null, pop = null, modal = null;
  let autoAdmit = true, startedHere = false, admittedAt = 0, lastPill = 0, pollTimer = null;
  // Hybrid (3.1): the server's answer to presence?hybrid=1. holdEndsAt is local time (no clock skew with the server).
  let hybrid = null, holdEndsAt = 0, presenceKnown = false, hybridTimer = null;
  const hybridWaiting = () => !!(hybrid && hybrid.hold && holdEndsAt > Date.now());
  const extOnly = () => !!(hybrid && hybrid.mode === "extension");
  chrome.storage.local.get("octomeet_auto_admit", (v) => { if (v && v.octomeet_auto_admit === false) autoAdmit = false; });

  // ---------- presence ----------
  async function refresh() {
    if (!code) return;
    const r = await send({ type: "presence", code });
    if (r.needAuth) state = { status: "needAuth", botName: state.botName };
    else if (!r.error && r.status) {
      state = r;
      hybrid = r.hybrid || null;
      const h = hybrid && hybrid.hold;
      holdEndsAt = h && h.active ? Date.now() + Math.max(0, Number(h.remainingMs) || 0) : 0;
    }
    if (!r.error) presenceKnown = true;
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
    if (!btn) return;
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

  function ensureRoot() {
    if (!root) { root = el("div"); root.id = "octomeet-root"; document.body.append(root); }
    return root;
  }
  function mount() {
    if (btn) return;
    ensureRoot();
    btn = el("button", "om-btn"); btn.type = "button"; btn.setAttribute("aria-label", T.tip); btn.innerHTML = LOGO;
    const tip = el("span", "om-tip", T.tip); dot = el("span", "om-dot");
    btn.append(dot, tip);
    btn.addEventListener("click", onButton);
    root.append(btn);
    placeButton();
    setInterval(placeButton, 1500);
    window.addEventListener("resize", placeButton);
  }

  function paint() {
    if (!btn) return;
    syncCoach();
    const local = recLocal.state === "recording";
    dot.className = "om-dot" + (LIVE.has(state.status) || local ? " om-rec" : ACTIVE.has(state.status) ? " om-wait" : state.status === "processing" ? " om-proc" : "");
    btn.querySelector(".om-tip").textContent = LIVE.has(state.status) ? T.recording(state.botName) : local ? T.rec.byBrowser : ACTIVE.has(state.status) ? T.waiting(state.botName) : T.tip;
    paintRec();
    if (hybridWaiting() && ACTIVE.has(state.status) && !recActive()) showBar("hybrid");
    else if (recActive() && bar && bar.dataset.kind === "hybrid") hideBar("hybrid");
    else if (ACTIVE.has(state.status) || (startedHere && !LIVE.has(state.status) && state.status !== "processing")) showBar("waiting");
    else if (LIVE.has(state.status) && bar && bar.dataset.kind === "waiting") { showBar("recording"); setTimeout(() => hideBar("recording"), 6000); startedHere = false; }
    else if (!ACTIVE.has(state.status)) hideBar("waiting");
  }

  // ---------- top bar ("Waiting for OctoMeet to join [Admit] [Cancel]") ----------
  function showBar(kind) {
    if (bar && bar.dataset.kind === kind) return;
    hideBar();
    bar = el("div", "om-bar"); bar.dataset.kind = kind; bar.setAttribute("role", "status");
    clearInterval(hybridTimer); hybridTimer = null;
    if (kind === "hybrid") {
      // "Click the OctoMeet icon to record. Otherwise the notetaker joins in N minutes" + live countdown.
      const logo = el("span", "om-hintlogo"); logo.innerHTML = LOGO;
      const text = el("span", "om-bartext", T.hybrid(holdEndsAt - Date.now()));
      bar.append(logo, text);
      if (hybrid && hybrid.hold && hybrid.hold.kind === "lobby") { // the notetaker is already waiting in the lobby
        const now = el("button", "om-barbtn", T.admitNow); now.type = "button";
        now.addEventListener("click", () => { holdEndsAt = 0; if (!admitOurBot(true)) toast(T.admitHint); paint(); });
        bar.append(now);
      }
      hybridTimer = setInterval(() => {
        if (!hybridWaiting()) {
          clearInterval(hybridTimer); hybridTimer = null; paint();
          if (autoAdmit && ACTIVE.has(state.status) && !recActive()) admitOurBot(false); // a notetaker already in the lobby
          return;
        }
        text.textContent = T.hybrid(holdEndsAt - Date.now());
      }, 1000);
    } else if (kind === "waiting") {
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
  function hideBar(kind) { if (bar && (!kind || bar.dataset.kind === kind)) { if (bar.dataset.kind === "hybrid") { clearInterval(hybridTimer); hybridTimer = null; } bar.remove(); bar = null; } }
  function toast(text) { const t = el("div", "om-toast", text); ensureRoot().append(t); setTimeout(() => t.remove(), 5000); }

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
    if (!presenceKnown || hybridWaiting()) return; // hybrid: the owner may still click the icon and record themselves
    admitOurBot(false);
  });

  // ---------- actions ----------
  function closePop() { if (pop) { pop.remove(); pop = null; } }
  function onButton(e) {
    e.stopPropagation();
    if (pop) return closePop();
    if (recActive()) return openRecPop();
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
    if (coach) {
      const open = !coach.open;
      const b = el("button", "om-popbtn", open ? T.openLive : T.hideCoach); b.type = "button";
      b.addEventListener("click", () => { closePop(); setCoachOpen(open); });
      pop.append(b);
    }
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
    closePop(); closeModal();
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
      const title = meetTitle();
      const r = await send({ type: "start", meetingUrl: `https://meet.google.com/${code}`, title });
      if (r.needAuth) { closeModal(); state.status = "needAuth"; return openModal(true); }
      if (r.error === "capture_mode_extension") { closeModal(); toast(T.rec.extOnly); return; }
      if (r.error && !r.ok && !r.already) { go.disabled = false; go.textContent = T.start; toast(`${T.failed}: ${r.error}`); return; }
      startedHere = true; closeModal(); await refresh(); schedule();
    });
    actions.append(cancel, go);
    card.append(actions);
    modal.append(card);
    modal.addEventListener("click", (ev) => { if (ev.target === modal) closeModal(); });
    document.addEventListener("keydown", escClose);
    ensureRoot().append(modal);
    go.focus();
  }
  function escClose(e) { if (e.key === "Escape") closeModal(); }
  function closeModal() { if (modal) { modal.remove(); modal = null; document.removeEventListener("keydown", escClose); } }
  async function stopBot() {
    hideBar(); startedHere = false;
    await send({ type: "stop", meetingUrl: `https://meet.google.com/${code}` });
    await refresh();
  }

  // ---------- Octo Live Coach inside Meet: a private chat-style panel (only this browser shows it) ----------
  // Meet's own chat is visible to everyone, so the coach never posts there. Minimized it becomes a bubble
  // that previews each new recommendation like a chat notification.
  const THUMB_UP = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 10v12"/><path d="M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2a3.13 3.13 0 0 1 3 3.88Z"/></svg>';
  const THUMB_DOWN = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17 14V2"/><path d="M9 18.12 10 14H4.17a2 2 0 0 1-1.92-2.56l2.33-8A2 2 0 0 1 6.5 2H20a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-2.76a2 2 0 0 0-1.79 1.11L12 22a3.13 3.13 0 0 1-3-3.88Z"/></svg>';
  let coach = null;
  const coachWanted = () => !!(state.liveCoach && state.meetingId && LIVE.has(state.status));
  function syncCoach() {
    if (coachWanted() && (!coach || coach.meetingId !== state.meetingId)) { stopCoach(); startCoach(); }
    else if (!coachWanted() && coach) stopCoach();
  }
  function startCoach() {
    const c = coach = { meetingId: state.meetingId, seq: -1, id: 0, ins: [], segs: [], summary: "", unread: 0, open: false, tab: "tips", err: false, first: true, shownIns: -1, shownSeq: -2, timer: null, previewTimer: null };
    c.pill = el("button", "om-coachpill"); c.pill.type = "button"; c.pill.setAttribute("aria-label", T.coach);
    c.badge = el("span", "om-badge"); c.badge.hidden = true;
    c.pill.append(el("span", "om-recdot"), el("span", null, T.coach), c.badge);
    c.pill.addEventListener("click", () => setCoachOpen(true));
    c.preview = el("button", "om-coachpreview"); c.preview.type = "button"; c.preview.hidden = true;
    c.preview.addEventListener("click", () => setCoachOpen(true));
    c.panel = el("section", "om-coach"); c.panel.setAttribute("aria-label", T.coach); c.panel.hidden = true;
    const head = el("div", "om-coachhead");
    const min = el("button", "om-iconbtn"); min.type = "button"; min.title = T.minimize; min.setAttribute("aria-label", T.minimize);
    min.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M5 12h14"/></svg>';
    min.addEventListener("click", () => setCoachOpen(false));
    const titles = el("div", "om-coachtitles");
    titles.append(el("div", "om-coachtitle", T.coach), el("div", "om-coachsub", T.onlyYou));
    head.append(el("span", "om-recdot"), titles, min);
    dragBy(head, c.panel);
    c.sum = el("div", "om-coachsum"); c.sum.hidden = true;
    const tabs = el("div", "om-tabs");
    c.tTips = el("button", "om-tab", T.tips); c.tTr = el("button", "om-tab", T.transcript);
    for (const [b, tab] of [[c.tTips, "tips"], [c.tTr, "transcript"]]) { b.type = "button"; b.addEventListener("click", () => { c.tab = tab; paintCoach(true); }); }
    tabs.append(c.tTips, c.tTr);
    c.list = el("div", "om-coachlist"); c.list.setAttribute("aria-live", "polite");
    c.tr = el("div", "om-coachlist om-coachtr");
    c.errLine = el("div", "om-coacherr", T.reconnecting); c.errLine.hidden = true;
    c.panel.append(head, c.sum, tabs, c.list, c.tr, c.errLine);
    root.append(c.pill, c.preview, c.panel);
    chrome.storage.local.get("octomeet_coach_open", (v) => { if (coach === c) setCoachOpen(!!(v && v.octomeet_coach_open)); });
    pollCoach();
  }
  function stopCoach() {
    if (!coach) return;
    clearTimeout(coach.timer); clearTimeout(coach.previewTimer);
    for (const n of [coach.pill, coach.preview, coach.panel]) n.remove();
    coach = null;
  }
  function setCoachOpen(open) {
    if (!coach) return;
    coach.open = open;
    chrome.storage.local.set({ octomeet_coach_open: open });
    coach.panel.hidden = !open; coach.pill.hidden = open;
    if (open) { coach.unread = 0; coach.preview.hidden = true; }
    paintCoach(true);
  }
  // Drag the panel by its header so it can sit wherever it covers the least.
  function dragBy(handle, box) {
    handle.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || e.target.closest("button")) return;
      const r = box.getBoundingClientRect(), dx = e.clientX - r.left, dy = e.clientY - r.top;
      const move = (ev) => {
        box.style.left = `${Math.max(0, Math.min(window.innerWidth - r.width, ev.clientX - dx))}px`;
        box.style.top = `${Math.max(0, Math.min(window.innerHeight - 80, ev.clientY - dy))}px`;
        box.style.right = "auto"; box.style.bottom = "auto"; box.style.height = `${r.height}px`;
      };
      const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
      window.addEventListener("pointermove", move); window.addEventListener("pointerup", up);
      e.preventDefault();
    });
  }
  async function pollCoach() {
    const c = coach;
    if (!c) return;
    const r = await send({ type: "coach", meetingId: c.meetingId, afterSeq: c.seq, afterId: c.id });
    if (coach !== c) return;
    if (r && r.entitled) {
      c.err = false;
      if (r.session && r.session.summary) c.summary = r.session.summary;
      const segs = r.segments || [], ins = r.insights || [];
      if (segs.length) { c.seq = segs[segs.length - 1].seq; c.segs = c.segs.concat(segs).slice(-300); }
      if (ins.length) {
        c.id = ins[ins.length - 1].id; c.ins = c.ins.concat(ins);
        if (!c.open && !c.first) { c.unread += ins.length; showPreview(ins[ins.length - 1]); }
      }
      c.first = false;
    } else c.err = true;
    paintCoach(false);
    c.timer = setTimeout(pollCoach, 3000);
  }
  function showPreview(i) {
    const c = coach;
    c.preview.textContent = "";
    c.preview.append(kindChip(i.kind), el("span", "om-previewtitle", i.title || ""));
    c.preview.hidden = false;
    clearTimeout(c.previewTimer);
    c.previewTimer = setTimeout(() => { if (coach === c) c.preview.hidden = true; }, 12000);
  }
  function kindChip(kind) { const k = T.kinds[kind] ? kind : "coaching"; return el("span", "om-kind om-k-" + k, T.kinds[k]); }
  function tipNode(i) {
    const m = el("div", "om-msg" + (i.priority === 1 ? " om-hi" : ""));
    const top = el("div", "om-msgtop");
    let time = "";
    try { time = new Date(i.created_at).toLocaleTimeString(ES ? "es" : "en", { hour: "2-digit", minute: "2-digit" }); } catch (e) { /* no time */ }
    top.append(kindChip(i.kind));
    if (i.source === "deep") top.append(el("span", "om-muted", T.deep));
    top.append(el("span", "om-muted om-time", time));
    m.append(top, el("div", "om-msgtitle", i.title || ""));
    if (i.body) m.append(el("div", "om-msgbody", i.body));
    if (i.quote) m.append(el("div", "om-quote", `"${i.quote}"`));
    const fb = el("div", "om-fb");
    for (const [v, label, svg] of [["up", T.useful, THUMB_UP], ["down", T.notUseful, THUMB_DOWN]]) {
      const b = el("button", "om-fbbtn" + (i.feedback === v ? " om-on-" + v : "")); b.type = "button"; b.title = label; b.setAttribute("aria-label", label); b.innerHTML = svg;
      b.addEventListener("click", () => { i.feedback = v; paintCoach(true); send({ type: "coach-vote", insightId: i.id, feedback: v }); });
      fb.append(b);
    }
    m.append(fb);
    return m;
  }
  function paintCoach(force) {
    const c = coach;
    if (!c) return;
    c.badge.hidden = !c.unread; c.badge.textContent = String(c.unread);
    c.errLine.hidden = !c.err;
    c.sum.hidden = !c.summary; c.sum.textContent = "";
    if (c.summary) c.sum.append(el("b", null, T.soFar + ": "), document.createTextNode(c.summary));
    c.tTips.textContent = T.tips + (c.ins.length ? ` (${c.ins.length})` : "");
    c.tTips.classList.toggle("om-tabon", c.tab === "tips"); c.tTr.classList.toggle("om-tabon", c.tab === "transcript");
    c.list.hidden = c.tab !== "tips"; c.tr.hidden = c.tab !== "transcript";
    if (!c.open) return;
    const pin = (box) => box.scrollHeight - box.scrollTop - box.clientHeight < 60;
    if (c.tab === "tips" && (force || c.shownIns !== c.ins.length)) {
      const stick = force || pin(c.list);
      c.list.textContent = "";
      if (!c.ins.length) c.list.append(el("p", "om-empty", T.listening));
      else for (const i of c.ins) c.list.append(tipNode(i));
      c.shownIns = c.ins.length;
      if (stick) c.list.scrollTop = c.list.scrollHeight;
    }
    if (c.tab === "transcript" && (force || c.shownSeq !== c.seq)) {
      const stick = force || pin(c.tr);
      c.tr.textContent = "";
      if (!c.segs.length) c.tr.append(el("p", "om-empty", T.waitingTr));
      for (const g of c.segs) { const p = el("p", "om-line"); p.append(el("b", null, (g.speaker || T.speaker) + ": "), document.createTextNode(g.text || "")); c.tr.append(p); }
      c.shownSeq = c.seq;
      if (stick) c.tr.scrollTop = c.tr.scrollHeight;
    }
  }

  // ---------- recording from this browser (toolbar icon -> tab capture in the extension, no bot) ----------
  // Chrome only allows tab capture after a click on the extension's toolbar icon, so this page can't START a
  // recording: it shows a hint, the REC indicator (with Stop), tells the recorder who is speaking and who is
  // here, follows Meet's own mute button, and stops the recording when the call ends.
  let recLocal = { state: "idle", startedAt: 0, micOk: true };
  let recPill = null, recTimer = null, hint = null, hintOff = false, hintOffPage = false, monitor = null;
  chrome.storage.local.get("octomeet_rec_hint_off", (v) => { hintOff = !!(v && v.octomeet_rec_hint_off); paintRec(); });
  const recActive = () => recLocal.state === "starting" || recLocal.state === "recording" || recLocal.state === "saving";
  const fmtElapsed = (ms) => {
    const s = Math.max(0, Math.floor(ms / 1000)), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = String(s % 60).padStart(2, "0");
    return h ? `${h}:${String(m).padStart(2, "0")}:${x}` : `${m}:${x}`;
  };
  const toOffscreen = (msg) => { try { chrome.runtime.sendMessage({ ...msg, target: "offscreen" }, () => void chrome.runtime.lastError); } catch (e) { /* extension reloaded */ } };
  const CLOSE_SVG = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';

  function applyRec(m) {
    const prev = recLocal.state, next = m.state || "idle";
    recLocal = {
      state: next,
      startedAt: next === "recording" ? (Number(m.startedAt) || recLocal.startedAt || Date.now()) : 0,
      micOk: m.micOk !== false,
    };
    if (next === "idle" && prev !== "idle" && m.result) toast(m.result === "finished" ? T.rec.saved : m.result === "aborted" ? T.rec.aborted : T.rec.notSaved);
    if (next === "recording") startMonitor(); else stopMonitor();
    if (btn) paint(); else paintRec();
  }
  function stopLocal() { applyRec({ state: "saving" }); send({ type: "rec-stop-request", reason: "user" }); }

  function paintRec() {
    if (!btn) return; // only once the in-call UI is mounted
    const show = recActive();
    if (show) {
      if (!recPill) { recPill = el("div", "om-recpill"); recPill.setAttribute("role", "status"); root.append(recPill); }
      if (recPill.dataset.state !== recLocal.state || recPill.dataset.mic !== String(recLocal.micOk)) {
        recPill.dataset.state = recLocal.state; recPill.dataset.mic = String(recLocal.micOk);
        recPill.textContent = "";
        if (recLocal.state === "recording") {
          recPill.setAttribute("aria-label", T.rec.byBrowser);
          recPill.append(el("span", "om-recdot"), el("span", "om-reclabel", "REC"), el("span", "om-rectime", fmtElapsed(Date.now() - recLocal.startedAt)));
          if (!recLocal.micOk) recPill.append(el("span", "om-recwarn", T.rec.micOff));
          const stop = el("button", "om-recstop", T.rec.stop); stop.type = "button";
          stop.addEventListener("click", stopLocal);
          recPill.append(stop);
        } else {
          recPill.removeAttribute("aria-label");
          recPill.append(el("span", "om-spin om-spin-sm"), el("span", "om-recmsg", recLocal.state === "starting" ? T.rec.starting : T.rec.saving));
        }
      }
    } else if (recPill) { recPill.remove(); recPill = null; }
    if (recLocal.state === "recording" && !recTimer) {
      recTimer = setInterval(() => { const t = recPill && recPill.querySelector(".om-rectime"); if (t) t.textContent = fmtElapsed(Date.now() - recLocal.startedAt); }, 1000);
    } else if (recLocal.state !== "recording" && recTimer) { clearInterval(recTimer); recTimer = null; }
    // One-time hint (dismissable, remembered): only in the call, not recording, and no bot on its way or live.
    const wantHint = !show && (!hintOff || (extOnly() && !hintOffPage)) && inCall() && !LIVE.has(state.status) && !ACTIVE.has(state.status) && state.status !== "processing";
    if (wantHint && !hint) {
      hint = el("div", "om-hint"); hint.setAttribute("role", "note");
      const logo = el("span", "om-hintlogo"); logo.innerHTML = LOGO;
      const x = el("button", "om-hintx"); x.type = "button"; x.title = T.rec.dismiss; x.setAttribute("aria-label", T.rec.dismiss); x.innerHTML = CLOSE_SVG;
      x.addEventListener("click", () => { hintOffPage = true; if (!extOnly()) { hintOff = true; chrome.storage.local.set({ octomeet_rec_hint_off: true }); } paintRec(); });
      hint.append(logo, el("span", "om-hinttext", extOnly() ? T.rec.extOnly : T.rec.hint), x);
      root.append(hint);
    } else if (!wantHint && hint) { hint.remove(); hint = null; }
  }

  function openRecPop() {
    pop = el("div", "om-pop"); pop.setAttribute("role", "dialog"); pop.setAttribute("aria-label", T.tip);
    const head = el("div", "om-pophead");
    const rec = recLocal.state === "recording";
    head.append(el("span", "om-dot " + (rec ? "om-rec" : "om-proc")), el("span", null, rec ? T.rec.byBrowser : recLocal.state === "starting" ? T.rec.starting : T.rec.saving));
    pop.append(head);
    const a = el("a", "om-poplink", T.openApp); a.href = APP; a.target = "_blank"; a.rel = "noopener";
    pop.append(a);
    if (rec) {
      const stop = el("button", "om-popbtn om-danger", T.stop); stop.type = "button";
      stop.addEventListener("click", () => { closePop(); stopLocal(); });
      pop.append(stop);
    }
    root.append(pop);
    const r = btn.getBoundingClientRect();
    pop.style.left = `${Math.max(12, Math.min(window.innerWidth - 292, r.left + r.width / 2 - 140))}px`;
    pop.style.bottom = `${Math.max(12, window.innerHeight - r.top + 10)}px`;
    setTimeout(() => document.addEventListener("click", function off(ev) { if (pop && !pop.contains(ev.target)) { closePop(); document.removeEventListener("click", off); } }), 0);
  }

  // Ask the service worker (also its watchdog: it resumes the recorder if it vanished) and restore the
  // indicator after a page reload.
  async function pollRec() {
    const r = await send({ type: "rec-status" });
    if (!r || !r.state) return;
    if (r.state !== recLocal.state || (r.state === "recording" && (Number(r.startedAt) !== recLocal.startedAt || (r.micOk !== false) !== recLocal.micOk))) applyRec(r);
    else paintRec();
  }

  // Consent / transparency: tell everyone in the meeting chat (best-effort, like the bot's message).
  async function postConsent(text) {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const ours = (n) => root && root.contains(n);
    const findBox = () => [...document.querySelectorAll("textarea")].find((t) => !ours(t) && t.offsetParent !== null
      && /message|mensaje|chat/i.test(`${t.getAttribute("aria-label") || ""} ${t.getAttribute("placeholder") || ""}`));
    let chatBtn = null;
    try {
      let box = findBox();
      if (!box) {
        chatBtn = [...document.querySelectorAll("button[aria-label]")].find((b) => !ours(b)
          && /chat with everyone|chatear con todos|chat con todos|chat de la llamada|in-call messages|mensajes de la llamada|^chat\b/i.test(b.getAttribute("aria-label")));
        if (!chatBtn) return false;
        chatBtn.click();
        for (let i = 0; i < 20 && !(box = findBox()); i++) await wait(150);
        if (!box) return false;
      }
      box.focus();
      // execCommand fires real input events, so Meet's own handlers see the text; native setter as fallback.
      const typed = document.execCommand && document.execCommand("insertText", false, text);
      if (!typed || box.value.trim() !== text) {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(box, text);
        box.dispatchEvent(new Event("input", { bubbles: true }));
      }
      await wait(250);
      const sendBtn = [...document.querySelectorAll("button[aria-label]")].find((b) => !ours(b) && !b.disabled
        && /^(send( a)? message|enviar( un)? mensaje)/i.test(b.getAttribute("aria-label")));
      if (sendBtn) sendBtn.click();
      else box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true }));
      await wait(500);
      return true;
    } catch (e) {
      return false;
    } finally {
      if (chatBtn) { try { chatBtn.click(); } catch (e) { /* panel already closed */ } } // close it again only if we opened it
    }
  }

  // --- live signals for the recorder, ported from the cloud bot's in-Meet logic (GoogleMeetAdapter.js).
  // Everything is defensive: Meet's DOM changes often and a miss must never stop the recording.
  const NOT_A_NAME = /^(you|t[uú]|vos|presentation|presentaci[oó]n|muted|silenciado|pinned|fijado|host|anfitri[oó]n|\d[\d:apm.\s]*)$/i;
  const SHARE_RE = /presentation|presentaci[oó]n/i;
  const TILE_NAME_RES = [
    /^(?:Pin|Unpin) (.+?) to (?:your|the) main screen$/i, /^More options for (.+)$/i, /^Mute (.+?)'s microphone$/i,
    /^(?:Fijar|Dejar de fijar) a (.+?) (?:en|a) (?:tu|la) pantalla/i, /^M[aá]s opciones de (.+)$/i, /^Silenciar el micr[oó]fono de (.+)$/i,
  ];
  const JOIN_RE = /^(.{1,60}?)\s+(?:has joined\b|joined the\b|joined\b|was (?:let in|admitted)\b|se (?:ha )?uni[oó]\b|fue admitid[oa]\b|ingres[oó]\b)/i;
  const LEFT_RE = /^(you left the meeting|you(?:'|’)ve left the call|you(?:'|’)ve been removed|you have been removed|the call has ended|the meeting has ended|return to home screen|has salido de la reuni[oó]n|se te ha quitado de la reuni[oó]n|ya no est[aá]s en la reuni[oó]n)/i;
  const okName = (n) => { const v = String(n || "").replace(/\s+/g, " ").trim(); return v && v.length <= 60 && !NOT_A_NAME.test(v) && !SHARE_RE.test(v) ? v : ""; };
  // One element per participant: the outermost [data-participant-id].
  const tiles = () => [...document.querySelectorAll("[data-participant-id]")].filter((t) => !(t.parentElement && t.parentElement.closest("[data-participant-id]")));
  // Meet rings the active speaker's tile and animates its "speaking bars": score both, like the bot does.
  function ringScore(tile) {
    try {
      let e = tile, best = 0;
      const solid = (c) => c && !/transparent|rgba\(0,\s*0,\s*0,\s*0\)/.test(c);
      for (let i = 0; i < 4 && e; i++) {
        const cs = getComputedStyle(e);
        const ow = parseFloat(cs.outlineWidth) || 0;
        if (ow >= 1 && cs.outlineStyle !== "none" && solid(cs.outlineColor)) best = Math.max(best, ow + 2);
        if (cs.boxShadow && cs.boxShadow !== "none") best = Math.max(best, 3);
        const bw = parseFloat(cs.borderTopWidth) || 0;
        if (bw >= 2 && solid(cs.borderTopColor)) best = Math.max(best, bw);
        e = e.parentElement;
      }
      try { const na = tile.getAnimations ? tile.getAnimations({ subtree: true }).length : 0; if (na > 0) best = Math.max(best, 3 + na); } catch (e2) { /* no animations API */ }
      return best;
    } catch (e) { return 0; }
  }
  // The name Meet paints on the tile (longest rendered leaf text), else the tile's control-button labels.
  function nameOfTile(tile) {
    try {
      let best = "";
      for (const n of tile.querySelectorAll("div,span")) {
        if (n.firstElementChild || n.closest("button") || n.getAttribute("aria-hidden") === "true") continue;
        const t = okName(n.textContent);
        if (!t || (n.offsetWidth === 0 && n.offsetHeight === 0)) continue;
        if (t.length > best.length) best = t;
      }
      if (best) return best;
      for (const b of tile.querySelectorAll("button[aria-label]")) {
        const al = b.getAttribute("aria-label") || "";
        for (const re of TILE_NAME_RES) { const m = al.match(re); if (m && okName(m[1])) return okName(m[1]); }
      }
      return okName(tile.getAttribute("aria-label"));
    } catch (e) { return ""; }
  }
  function activeSpeaker() {
    let best = null, bs = 0, s2 = 0;
    for (const t of tiles()) { const s = ringScore(t); if (s > bs) { s2 = bs; bs = s; best = t; } else if (s > s2) s2 = s; }
    return best && bs >= 4 && bs > s2 + 0.5 ? nameOfTile(best) : ""; // only a clear winner counts
  }
  function rosterInto(seen) {
    for (const b of document.querySelectorAll("button[aria-label]")) {
      if (root && root.contains(b)) continue;
      const al = b.getAttribute("aria-label") || "";
      for (const re of TILE_NAME_RES) { const m = al.match(re); if (m) { const n = okName(m[1]); if (n) seen.add(n); break; } }
    }
    for (const a of document.querySelectorAll('[role="alert"]')) {
      const m = (a.innerText || "").trim().match(JOIN_RE);
      if (!m) continue;
      const n = okName(m[1]);
      if (n && !/^\d/.test(n) && !/\b(?:people|others|personas|m[aá]s)$/i.test(n)) seen.add(n);
    }
  }
  // Meet's own mic button: data-is-muted, else its "Turn on/off microphone" label. null = unknown.
  function micMuted() {
    const b = [...document.querySelectorAll("button[data-is-muted][aria-label]")].find((x) => !(root && root.contains(x)) && /microphone|micr[oó]fono/i.test(x.getAttribute("aria-label")));
    if (b) return b.getAttribute("data-is-muted") === "true";
    const l = [...document.querySelectorAll("button[aria-label]")].map((x) => x.getAttribute("aria-label")).find((a) => /^(turn (on|off) microphone|activar (el )?micr[oó]fono|desactivar (el )?micr[oó]fono)/i.test(a));
    return l ? /^(turn on|activar)/i.test(l) : null;
  }
  function callEnded(m, now) {
    const c = meetCode();
    if (!c || (code && c !== code)) return "navigated";
    if (inCall()) { m.goneSince = 0; return null; }
    const notice = [...document.querySelectorAll('h1, h2, [role="alert"], [role="dialog"]')].some((n) => !(root && root.contains(n)) && !n.closest('[role="log"], [data-message-id]') && LEFT_RE.test((n.innerText || "").trim()));
    if (notice) return "call_ended";
    if (!m.goneSince) m.goneSince = now;
    return now - m.goneSince > 10000 ? "call_ended" : null; // the Leave button gone for 10 s
  }
  function monitorTick(m) {
    const now = Date.now();
    try {
      const why = callEnded(m, now);
      if (why) { stopMonitor(); applyRec({ state: "saving" }); send({ type: "rec-stop-request", reason: why }); return; }
    } catch (e) { /* keep recording */ }
    try {
      const nm = activeSpeaker();
      if (nm) { m.noneSince = 0; if (nm !== m.spk) { m.spk = nm; toOffscreen({ type: "rec-speaker", name: nm, at: now }); } }
      else {
        if (!m.noneSince) m.noneSince = now;
        if (m.spk !== "" && now - m.noneSince > 2000) { m.spk = ""; toOffscreen({ type: "rec-speaker", name: "", at: m.noneSince }); }
      }
    } catch (e) { /* no speaker info this tick */ }
    try {
      if (now - m.rosterAt > 4000) {
        m.rosterAt = now;
        const before = m.seen.size;
        rosterInto(m.seen);
        if (m.seen.size !== before || now - m.rosterSent > 30000) { m.rosterSent = now; toOffscreen({ type: "rec-roster", names: [...m.seen].slice(0, 200) }); }
      }
    } catch (e) { /* roster later */ }
    try {
      const mu = micMuted();
      if (mu !== null && (mu !== m.muted || now - m.mutedSent > 10000)) { m.muted = mu; m.mutedSent = now; toOffscreen({ type: "rec-mic-muted", muted: mu }); }
    } catch (e) { /* mute state unknown */ }
  }
  function startMonitor() {
    if (monitor) return;
    const m = monitor = { spk: null, noneSince: 0, rosterAt: 0, rosterSent: 0, seen: new Set(), muted: null, mutedSent: 0, goneSince: 0, iv: null };
    m.iv = setInterval(() => monitorTick(m), 700);
    monitorTick(m);
  }
  function stopMonitor() { if (monitor) { clearInterval(monitor.iv); monitor = null; } }

  // Messages from the service worker.
  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || typeof msg.type !== "string" || !msg.type.startsWith("rec-")) return false;
    if (msg.type === "rec-info") {
      const c = meetCode();
      sendResponse({ code: c, inCall: !!c && inCall(), title: meetTitle() });
      return false;
    }
    if (msg.type === "rec-ui") applyRec(msg);
    else if (msg.type === "rec-toast") { const v = T.rec[msg.key] || T.rec.failed; toast(msg.key === "failed" && msg.detail ? `${v}: ${msg.detail}` : v); }
    else if (msg.type === "rec-need-auth") { state = { ...state, status: "needAuth" }; openModal(true); }
    else if (msg.type === "rec-consent") postConsent(T.consentMsg(state.botName || "OctoMeet AI"));
    sendResponse({ ok: true });
    return false;
  });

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
    pollRec();
    setInterval(pollRec, 10000);
  }, 1500);
})();
