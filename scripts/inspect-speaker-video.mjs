// Read-only, offline diagnostic for a downloaded speaker sidecar. No provider calls.
// Usage: node scripts/inspect-speaker-video.mjs <local-video-path>
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium } from "playwright";

const input = process.argv[2];
if (!input) throw new Error("A local video path is required");
const bytes = await readFile(resolve(input));
if (bytes.length > 50 * 1024 * 1024) throw new Error("Diagnostic limited to sidecars under 50 MiB");
await mkdir("test-results/speaker-diagnostic", { recursive: true });
const browser = await chromium.launch({ channel: "msedge", headless: true });
try {
  const page = await browser.newPage();
  await page.route("**/*", (route) => route.abort());
  await page.setContent('<video muted preload="auto"></video>');
  const metadata = await page.evaluate(async (data) => {
    const video = document.querySelector("video");
    const ready = new Promise((resolve, reject) => {
      video.onloadeddata = resolve;
      video.onerror = () => reject(new Error(`Video decode error ${video.error?.code}`));
      setTimeout(() => reject(new Error("Video decode timeout")), 15000);
    });
    video.src = `data:video/mp4;base64,${data}`;
    await ready;
    return { duration: video.duration, width: video.videoWidth, height: video.videoHeight };
  }, bytes.toString("base64"));
  console.log(JSON.stringify(metadata));
  for (const time of [1, 60, 154.346585, 300, 600, 800].filter((t) => t < metadata.duration)) {
    const frame = await page.evaluate(async (time) => {
      const video = document.querySelector("video");
      const seeked = new Promise((resolve, reject) => {
        video.onseeked = resolve;
        setTimeout(() => reject(new Error("Seek timeout")), 10000);
      });
      video.currentTime = time;
      await seeked;
      const canvas = document.createElement("canvas");
      canvas.width = video.videoWidth; canvas.height = video.videoHeight;
      const context = canvas.getContext("2d"); context.drawImage(video, 0, 0);
      const rgba = context.getImageData(0, 0, canvas.width, canvas.height).data;
      let dark = 0, total = 0;
      for (let i = 0; i < rgba.length; i += 4) {
        const luminance = (rgba[i] + rgba[i + 1] + rgba[i + 2]) / 3;
        total += luminance; if (luminance < 16) dark++;
      }
      return { image: canvas.toDataURL("image/png").split(",")[1], darkFraction: dark / (rgba.length / 4), meanLuminance: total / (rgba.length / 4) };
    }, time);
    const output = `test-results/speaker-diagnostic/frame-${Math.round(time)}.png`;
    await writeFile(output, Buffer.from(frame.image, "base64"));
    console.log(JSON.stringify({ time, darkFraction: frame.darkFraction, meanLuminance: frame.meanLuminance, output }));
  }
} finally { await browser.close(); }
