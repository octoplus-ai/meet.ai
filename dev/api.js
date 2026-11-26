import { readdir, stat } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

// Serve the actual serverless handlers in development. API misses must never return index.html.
export function localApi(root) {
  return {
    name: "octomeet-local-api",
    async configureServer(server) {
      const routes = new Map();
      async function discover(dir, prefix = "/api") {
        for (const entry of await readdir(dir, { withFileTypes: true })) {
          if (entry.name === "lib") continue;
          const file = path.join(dir, entry.name);
          if (entry.isDirectory()) await discover(file, prefix + "/" + entry.name);
          else if (entry.name.endsWith(".js")) routes.set(prefix + "/" + entry.name.slice(0, -3), file);
        }
      }
      await discover(path.join(root, "api"));
      server.middlewares.use(async (req, res, next) => {
        const url = new URL(req.url, "http://localhost");
        if (!url.pathname.startsWith("/api/")) return next();
        res.status = (code) => { res.statusCode = code; return res; };
        res.json = (body) => { res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify(body)); return res; };
        res.send = (body) => { res.end(body); return res; };
        res.redirect = (code, location) => { if (typeof code === "string") { location = code; code = 302; } res.writeHead(code, { Location: location }); res.end(); };
        res.setHeader("Cache-Control", "no-store");
        const file = routes.get(url.pathname);
        if (!file) return res.status(404).json({ error: "not_found" });
        if (req.headers.origin && req.headers.origin !== "http://" + req.headers.host) return res.status(403).json({ error: "invalid_origin" });
        try {
          const mod = await import(pathToFileURL(file).href + "?mtime=" + (await stat(file)).mtimeMs);
          req.query = Object.fromEntries(url.searchParams);
          if (mod.config?.api?.bodyParser !== false && !["GET", "HEAD"].includes(req.method)) {
            const chunks = []; let size = 0;
            for await (const chunk of req) {
              size += chunk.length;
              if (size > 4 * 1024 * 1024) return res.status(413).json({ error: "payload_too_large" });
              chunks.push(chunk);
            }
            const raw = Buffer.concat(chunks).toString("utf8");
            try { req.body = raw ? JSON.parse(raw) : {}; }
            catch { return res.status(400).json({ error: "invalid_json" }); }
          }
          await mod.default(req, res);
        } catch (error) {
          console.error("[local-api]", url.pathname, error.name);
          if (!res.headersSent) res.status(500).json({ error: "api_unavailable" });
          else if (!res.writableEnded) res.end();
        }
      });
    },
  };
}
