// Start a local-only test server, run synthetic browser checks, and always stop it.
// No production credentials or real provider calls are used by these tests.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
const base = process.env.TEST_BASE_URL || "http://127.0.0.1:5187";
const url = new URL(base);
if (!["127.0.0.1", "localhost"].includes(url.hostname)) throw new Error("Local browser checks only");
let server;
async function run(file) {
  const child = spawn(process.execPath, [file], { stdio: "inherit", env: { ...process.env, TEST_BASE_URL: base } });
  const [code] = await once(child, "exit");
  if (code !== 0) throw new Error(`Browser check failed: ${file}`);
}
try {
  if (!process.env.TEST_BASE_URL) {
    server = spawn(process.execPath, ["node_modules/vite/bin/vite.js", "--host", "127.0.0.1", "--port", "5187", "--strictPort"], { stdio: "inherit" });
    let ready = false;
    for (let i = 0; i < 80; i++) {
      if (server.exitCode !== null) throw new Error("Local test server failed to start");
      try { ready = (await fetch(base, { signal: AbortSignal.timeout(500) })).ok; } catch { /* starting */ }
      if (ready) break;
      await delay(250);
    }
    if (!ready) throw new Error("Local test server startup timed out");
  }
  await run("tests/browser-smoke.mjs");
  await run("tests/browser-speaker.mjs");
  await run("tests/browser-timeline.mjs");
  await run("tests/browser-media.mjs");
} finally {
  if (server && server.exitCode === null) {
    server.kill("SIGTERM");
    await Promise.race([once(server, "exit"), delay(3000)]);
    if (server.exitCode === null) server.kill("SIGKILL");
  }
}
