// Only supported external services can receive private report content.
// Fixed HTTPS destinations plus redirect rejection prevent webhooks reaching internal services.
const HOSTS = {
  slack: ["hooks.slack.com"],
  discord: ["discord.com", "discordapp.com"],
  zapier: ["hooks.zapier.com"],
};
export function integrationConfig(target, config) {
  if (![...Object.keys(HOSTS), "notion", "webhook"].includes(target)) throw new Error("unsupported_integration");
  if (config === null) return null;
  if (!config || typeof config !== "object" || Array.isArray(config)) throw new Error("invalid_integration");
  if (target === "notion") {
    if (typeof config.token !== "string" || config.token.length < 10 || config.token.length > 500 || !/^[a-f0-9-]{32,36}$/i.test(config.parent || "")) throw new Error("invalid_integration");
    return { token: config.token, parent: config.parent };
  }
  let url;
  try { url = new URL(config.url); } catch { throw new Error("invalid_webhook_url"); }
  const allowed = HOSTS[target] || (process.env.WEBHOOK_ALLOWED_HOSTS || "").split(",").map((h) => h.trim().toLowerCase()).filter(Boolean);
  if (url.protocol !== "https:" || url.username || url.password || (url.port && url.port !== "443") || !allowed.includes(url.hostname.toLowerCase())) throw new Error("webhook_host_not_allowed");
  if (target === "slack" && !url.pathname.startsWith("/services/")) throw new Error("invalid_webhook_url");
  if (target === "discord" && !/^\/api\/webhooks\//.test(url.pathname)) throw new Error("invalid_webhook_url");
  if (target === "zapier" && !url.pathname.startsWith("/hooks/catch/")) throw new Error("invalid_webhook_url");
  return { url: url.toString() };
}
