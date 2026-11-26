export const inIntervals = (time, intervals) => Number.isFinite(time) && Array.isArray(intervals) && intervals.some((v) => Array.isArray(v) && Number.isFinite(v[0]) && Number.isFinite(v[1]) && time >= v[0] && time < v[1]);

// One binding per actual video element. Cleanup cancels callbacks on that same
// element, so collapse/reopen cannot leave a detached video receiving updates.
export function bindSpeakerVideo(main, camera, { onError = () => {}, clock = globalThis } = {}) {
  if (!main || !camera) return () => {};
  let disposed = false, frame = 0, pendingPlay = false;
  const sync = () => {
    if (disposed || camera.readyState < 2) return;
    const target = main.currentTime;
    if (!Number.isFinite(target)) return;
    if (Number.isFinite(camera.duration) && target >= camera.duration) { camera.pause(); return; }
    try {
      const drift = camera.currentTime - target;
      const rate = main.playbackRate || 1;
      if (Math.abs(drift) > 0.15 && !camera.seeking) camera.currentTime = target;
      camera.playbackRate = Math.abs(drift) > 0.025 && Math.abs(drift) <= 0.15 ? rate * (drift > 0 ? 0.95 : 1.05) : rate;
      if (main.paused || main.ended) camera.pause();
      else if (camera.paused && !pendingPlay) {
        pendingPlay = true;
        Promise.resolve(camera.play()).catch(() => { if (!disposed) onError(); }).finally(() => { pendingPlay = false; });
      }
    } catch { if (!disposed) onError(); }
  };
  const events = ["timeupdate", "seeked", "play", "pause", "ratechange", "ended"];
  events.forEach((event) => main.addEventListener(event, sync));
  camera.addEventListener("loadeddata", sync);
  const tick = () => { if (disposed) return; sync(); frame = main.requestVideoFrameCallback(tick); };
  if (typeof main.requestVideoFrameCallback === "function") frame = main.requestVideoFrameCallback(tick);
  const timer = clock.setInterval(sync, 200);
  sync();
  return () => {
    disposed = true; clock.clearInterval(timer);
    if (frame && main.cancelVideoFrameCallback) main.cancelVideoFrameCallback(frame);
    events.forEach((event) => main.removeEventListener(event, sync));
    camera.removeEventListener("loadeddata", sync); camera.pause();
  };
}
