// OctoMeet AI - one-time setup page for recording from the browser.
// mode=mic:    the offscreen recorder can't show Chrome's microphone prompt, so the permission is granted
//              here once (a visible extension page, same extension origin). Then the recording starts.
// mode=nomeet: the icon was clicked on a tab without our Meet content script.
(() => {
  const APP = "https://meet.octoplusteam.com";
  const q = new URLSearchParams(location.search);
  const MODE = q.get("mode") === "mic" ? "mic" : "nomeet";
  const TAB = Number(q.get("tab"));
  const ES = /^es\b/i.test(navigator.language || "");
  const T = ES ? {
    micTitle: "Permitir el micrófono",
    micP1: "OctoMeet AI graba la reunión desde este navegador, sin bots. Para que tu propia voz quede en la grabación, Chrome necesita permiso para usar tu micrófono.",
    micP2: "Lo hacés una sola vez. El micrófono solo se usa mientras grabás una reunión.",
    allow: "Permitir micrófono", noMic: "Grabar sin micrófono",
    asking: "Elegí Permitir en el aviso de Chrome...",
    blocked: "Chrome tiene bloqueado el micrófono para OctoMeet. Tocá el ícono a la izquierda de la barra de direcciones, permití Micrófono y volvé a intentarlo.",
    noDevice: "No se encontró un micrófono disponible.",
    starting: "Iniciando la grabación...", started: "Grabación iniciada. Volviendo a tu reunión...",
    clickAgain: "Listo. Volvé a la reunión y hacé clic de nuevo en el ícono de OctoMeet para empezar a grabar.",
    back: "Volver a la reunión",
    nomeetTitle: "Abrí tu reunión de Google Meet",
    nomeetP1: "Para grabar, entrá a la llamada de Google Meet en Chrome y hacé clic en el ícono de OctoMeet mientras estás en la llamada.",
    nomeetP2: "Si la llamada ya estaba abierta antes de instalar o actualizar OctoMeet, recargá esa pestaña primero.",
    openApp: "Abrir OctoMeet", close: "Cerrar",
  } : {
    micTitle: "Allow the microphone",
    micP1: "OctoMeet AI records the meeting from this browser, with no bot. To include your own voice in the recording, Chrome needs permission to use your microphone.",
    micP2: "You only do this once. The microphone is only used while you record a meeting.",
    allow: "Allow microphone", noMic: "Record without microphone",
    asking: "Choose Allow in Chrome's prompt...",
    blocked: "Chrome is blocking the microphone for OctoMeet. Click the icon at the left of the address bar, allow Microphone and try again.",
    noDevice: "No microphone was found.",
    starting: "Starting the recording...", started: "Recording started. Going back to your meeting...",
    clickAgain: "Done. Go back to the meeting and click the OctoMeet icon again to start recording.",
    back: "Back to the meeting",
    nomeetTitle: "Open your Google Meet call",
    nomeetP1: "To record, join the Google Meet call in Chrome and click the OctoMeet icon while you are in the call.",
    nomeetP2: "If the call was already open before OctoMeet was installed or updated, reload that tab first.",
    openApp: "Open OctoMeet", close: "Close",
  };
  const $ = (id) => document.getElementById(id);
  const primary = $("primary"), secondary = $("secondary"), link = $("link"), statusEl = $("status");
  document.documentElement.lang = ES ? "es" : "en";

  function status(text, err) { statusEl.textContent = text || ""; statusEl.classList.toggle("err", !!err); }
  function busy(on) { primary.disabled = on; secondary.disabled = on; }
  function closeSelf() { chrome.tabs.getCurrent((t) => { if (t) chrome.tabs.remove(t.id); else window.close(); }); }
  async function backToMeet() {
    if (Number.isInteger(TAB)) {
      try { const t = await chrome.tabs.update(TAB, { active: true }); await chrome.windows.update(t.windowId, { focused: true }); } catch (e) { /* the tab is gone */ }
    }
    closeSelf();
  }

  async function start(mic) {
    busy(true); status(T.starting);
    let r = null;
    try { r = await chrome.runtime.sendMessage({ type: "rec-setup-done", tabId: TAB, mic }); } catch (e) { r = null; }
    if (r && r.started) { status(T.started); setTimeout(closeSelf, 1200); return; }
    // Any other answer was already explained with a message inside the Meet tab (now in front).
    if (r && r.key && r.key !== "tabGone") { backToMeet(); return; }
    busy(false);
    status(T.clickAgain, true);
    primary.textContent = T.back; primary.onclick = backToMeet;
    secondary.hidden = true;
  }

  async function allowMic() {
    busy(true); status(T.asking);
    try {
      const s = await navigator.mediaDevices.getUserMedia({ audio: true });
      s.getTracks().forEach((t) => t.stop());
    } catch (e) {
      busy(false);
      const denied = e && (e.name === "NotAllowedError" || e.name === "SecurityError");
      status(denied ? T.blocked : `${T.noDevice}${e && e.name ? ` (${e.name})` : ""}`, true);
      return;
    }
    start(true);
  }

  if (MODE === "mic") {
    document.title = `OctoMeet AI - ${T.micTitle}`;
    $("title").textContent = T.micTitle; $("p1").textContent = T.micP1; $("p2").textContent = T.micP2;
    primary.textContent = T.allow; primary.onclick = allowMic;
    secondary.textContent = T.noMic; secondary.hidden = false; secondary.onclick = () => start(false);
    primary.focus();
  } else {
    document.title = `OctoMeet AI - ${T.nomeetTitle}`;
    $("title").textContent = T.nomeetTitle; $("p1").textContent = T.nomeetP1; $("p2").textContent = T.nomeetP2;
    link.textContent = T.openApp; link.href = APP; link.hidden = false;
    primary.textContent = T.close; primary.onclick = closeSelf;
    primary.focus();
  }
})();
