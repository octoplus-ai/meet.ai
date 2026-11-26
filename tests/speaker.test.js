import test from "node:test";
import assert from "node:assert/strict";
import { bindSpeakerVideo, inIntervals } from "../src/media/speaker-sync.js";
import { recordingManifest, normalizeIntervals, preserveRecordingManifest } from "../api/lib/recording-manifest.js";

class Video extends EventTarget {
  readyState = 2; currentTime = 0; duration = 7200; playbackRate = 1; paused = true; ended = false;
  pause() { this.paused = true; }
  play() { this.paused = false; return Promise.resolve(); }
}
function scheduler() {
  const callbacks = new Set();
  return { callbacks, setInterval(fn) { callbacks.add(fn); return fn; }, clearInterval(fn) { callbacks.delete(fn); }, tick() { callbacks.forEach((fn) => fn()); } };
}
test("collapse/reopen binds to the new camera and releases the old element", () => {
  const main = new Video(), old = new Video(), fresh = new Video(), clock = scheduler();
  main.currentTime = 42; main.paused = false;
  const dispose = bindSpeakerVideo(main, old, { clock });
  assert.equal(old.currentTime, 42); dispose();
  main.currentTime = 84;
  const stop = bindSpeakerVideo(main, fresh, { clock }); clock.tick();
  assert.equal(fresh.currentTime, 84); assert.equal(old.currentTime, 42); assert.equal(old.paused, true);
  main.paused = true; main.dispatchEvent(new Event("pause")); assert.equal(fresh.paused, true);
  main.playbackRate = 2; main.dispatchEvent(new Event("ratechange")); assert.equal(fresh.playbackRate, 2);
  stop(); assert.equal(clock.callbacks.size, 0);
});
test("seeks and unavailable tail do not loop playback past camera duration", () => {
  const main = new Video(), camera = new Video(), clock = scheduler();
  const stop = bindSpeakerVideo(main, camera, { clock });
  main.currentTime = 500; main.dispatchEvent(new Event("seeked")); assert.equal(camera.currentTime, 500);
  camera.duration = 501; main.currentTime = 600; main.paused = false; clock.tick(); assert.equal(camera.paused, true);
  stop();
});
test("coverage uses finite half-open intervals, not truthy values", () => {
  assert.equal(inIntervals(20, [[10, 20]]), false);
  assert.equal(inIntervals(10, [[10, 20]]), true);
  assert.equal(inIntervals(10, [[0, Infinity]]), false);
  assert.deepEqual(normalizeIntervals([[3, 5], [0, 4], [5, 1e9], [NaN, 6]], 10), [[0, 10]]);
});
test("recording availability is explicit and reanalysis preserves the whole manifest", () => {
  const body = { pipUrl: "r2:private/u/m/pip.mp4", pipStatus: "available", shareIntervals: [[3, 1e9]], pipIntervals: [[4, 12]], durationMin: 1, pipReason: "ok" };
  const media = recordingManifest(body);
  assert.equal(media.pipStatus, "available"); assert.deepEqual(media.shareIntervals, [[3, 60]]);
  assert.deepEqual(preserveRecordingManifest(media).pipIntervals, [[4, 12]]);
  assert.equal(recordingManifest({ ...body, pipIntervals: [] }).pipUrl, null);
  assert.equal(recordingManifest({ ...body, pipStatus: "disabled" }).pipUrl, null);
  assert.equal(recordingManifest({ ...body, pipReason: "https://secret.test?token=bad" }).pipReason, null);
});
