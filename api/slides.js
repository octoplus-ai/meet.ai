// Generate a Gamma-style slide deck (structured JSON) from a meeting. Mirrors api/document.js:
// Owners generate; verified shared viewers may open saved decks. Adds optional
// attached images (Claude vision) and attached text files to inform/improve the deck.
import { artifactKey, getArtifact, saveArtifact, consumeQuota, releaseQuota } from "./lib/limits.js";
import { AI_MODEL, AIError, parseBody, meetingAccess, requireGeneration, anthropic, rateLimit, sendAIError } from "./lib/ai.js";
import { extractJson } from "./lib/aijson.js";
import { noDashes } from "./lib/nodash.js";
import { CLASSIFY_INTRO, DECK_GUIDANCE } from "./lib/meetingType.js";
import { validDeck } from "./lib/ai-output.js";

export const config = { maxDuration: 180 };
const VALID_LAYOUTS = ["cover", "agenda", "bullets", "twoColumn", "bigStat", "quote", "imageText", "timeline", "closing"];

// Generate compressed backgrounds with the configured image model and a bounded deadline.
async function genImageWith(key, model, prompt) {
  const body = { model, prompt, size: "1536x1024", quality: "medium", output_format: "jpeg", output_compression: 70, n: 1 };
  const r = await fetch("https://api.openai.com/v1/images/generations", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(90000),
  });
  if (!r.ok) throw new Error(`${model} ${r.status}: ${(await r.text().catch(() => "")).slice(0, 160)}`);
  const d = await r.json();
  const b64 = d && d.data && d.data[0] && d.data[0].b64_json;
  if (!b64) throw new Error(`${model}: empty response`);
  return "data:image/jpeg;base64," + b64;
}

async function genImage(key, prompt) {
  const p = String(prompt || "").slice(0, 900);
  if (!p) return null;
  const models = [process.env.OPENAI_IMAGE_MODEL || "gpt-image-1"];
  for (const model of models) {
    try { return await genImageWith(key, model, p); }
    catch (e) {
      console.warn("[slides] image generation unavailable", e?.name || "Error");
    }
  }
  return null;
}

function meetingSection(m, per) {
  const r = (Array.isArray(m.reports) ? m.reports[0] : m.reports) || {};
  const tr = r.transcript;
  const transcriptText = Array.isArray(tr) ? tr.map((x) => `${x.speaker || ""}: ${x.text || ""}`).join("\n") : (typeof tr === "string" ? tr : "");
  const participants = (Array.isArray(r.participants) ? r.participants : (Array.isArray(m.participants) ? m.participants : [])).map((p) => (typeof p === "string" ? p : (p && p.name))).filter(Boolean);
  const ai = (r.action_items || []).map((a) => `- ${a.task || ""}${a.owner ? " (" + a.owner + ")" : ""}${a.due ? " [due " + a.due + "]" : ""}`).join("\n");
  return [
    `## Meeting: ${m.title || "Meeting"}`,
    m.start_time ? `Date: ${m.start_time}` : "",
    participants.length ? `Participants: ${participants.join(", ")}` : "",
    r.summary ? `Summary: ${r.summary}` : "",
    (r.topics && r.topics.length) ? `Topics: ${r.topics.join(", ")}` : "",
    ai ? `Action items:\n${ai}` : "",
    transcriptText ? `Transcript excerpt:\n${transcriptText.slice(0, per)}` : "",
  ].filter(Boolean).join("\n");
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") { res.status(405).json({ error: "POST only" }); return; }
  let quota, saved = false;
  try {
    const body = parseBody(req);
    const access = await meetingAccess(req, body);
    const mtgs = access.meetings;
    const multi = mtgs.length > 1;
    const m = mtgs[0];

    const N = Math.max(4, Math.min(16, parseInt(body.slideCount, 10) || 8));
    const themeId = String(body.themeId || "sleek-dark").slice(0, 50);
    const acct = access.ownerId;
    const withImages = !!body.withImages;
    const kind = withImages ? "deck_img" : "deck";

    // Saved-artifact cache + hidden monthly cap (owner session only).
    const akey = artifactKey(mtgs.map((x) => x.id));
    if (!(access.isOwner && body.regenerate)) {
      const a = await getArtifact(acct, kind, akey) || (!withImages ? await getArtifact(acct, "deck_img", akey) : null);
      if (a?.payload?.deck) {
        if (!validDeck(a.payload.deck)) throw new AIError(502, "artifact_invalid", "La presentación guardada tiene un formato inválido. El propietario debe generar una nueva versión.");
        return res.status(200).json({ deck: a.payload.deck, images: a.payload.images, genImages: a.payload.genImages || [], themeId: a.meta?.themeId || themeId, meta: a.meta || {}, cached: true });
      }
    }
    requireGeneration(access);
    if (!process.env.ANTHROPIC_API_KEY) throw new AIError(503, "ai_not_configured", "El servicio de IA no está configurado en este ambiente.");
    if (withImages && !process.env.OPENAI_API_KEY) throw new AIError(503, "images_not_configured", "La generación de imágenes no está configurada en este ambiente.");
    quota = await consumeQuota(acct, kind, akey);
    if (!quota.ok) return res.status(quota.error === "upgrade_required" ? 403 : 429).json({ error: quota.error, kind, used: quota.used, cap: quota.cap, message: quota.error === "upgrade_required" ? "Tu plan no incluye presentaciones de IA. Revisá tu suscripción en Planes." : "Llegaste al límite mensual de presentaciones de tu plan." });

    const per = Math.max(1500, Math.floor(9000 / mtgs.length));
    const ctxText = mtgs.map((x) => meetingSection(x, per)).join("\n\n---\n\n") || "(no transcript available)";

    const fileText = (Array.isArray(body.files) ? body.files : []).slice(0, 5)
      .map((f) => `\n--- Attached file: ${String(f.name || "file")} ---\n${String(f.text || "").slice(0, 4000)}`).join("");

    const images = (Array.isArray(body.images) ? body.images : []).slice(0, 4);
    if (images.some((im) => !im || !["image/png", "image/jpeg", "image/webp"].includes(im.mediaType) || typeof im.data !== "string" || !/^[A-Za-z0-9+/]+={0,2}$/.test(im.data)) || images.reduce((n, im) => n + im.data.length, 0) > 2000000) throw new AIError(400, "invalid_images", "Las imágenes adjuntas son demasiado grandes o tienen un formato no compatible.");
    const imageBlocks = images.map((im) => ({ type: "image", source: { type: "base64", media_type: im.mediaType || "image/jpeg", data: String(im.data || "") } }));
    const imageManifest = images.length
      ? `\n\nThe user attached ${images.length} image(s), referenceable as ${images.map((_, i) => `img_${i}`).join(", ")}. Use them on "imageText" slides via "imageRef" where genuinely relevant; otherwise omit imageRef.`
      : "";

    const sys = `You are an expert presentation designer. Turn the ${multi ? `${mtgs.length} meetings below into ONE cohesive` : "meeting below into a"} tight, modern slide deck like Gamma${multi ? ". MERGE the meetings into a single unified narrative - do NOT dedicate separate slides to each meeting; synthesize the shared themes, consolidate decisions/action items across all of them, and tell one combined story" : ""}.

HARD RULES
- Return EXACTLY ${N} slides. The first slide MUST be "cover"; the last MUST be "closing".
- ONE idea per slide. Be concise: titles <= 9 words; bullets <= 12 words; max 5 bullets per slide. Edit text DOWN, never cram.
- Make every slide TITLE a takeaway sentence, not a topic label ("Revenue doubled in Q3", not "Revenue").
- Choose the layout that fits the content: bigStat for a single KPI; quote for a verbatim quote; twoColumn for comparisons; timeline for sequences/roadmaps; agenda near the start; bullets only for 3-5 parallel points; imageText when an attached image is relevant.
- NEVER invent statistics, numbers, quotes, names, dates or sources. Use ONLY facts in the meeting/attachments. A bigStat number must appear verbatim in the source; a quote must be verbatim from the transcript.
- Write ALL text in the SAME language the meeting was held in.
- The deck must be designed for theme "${themeId}" (clean, high-contrast, minimal).${imageManifest}${withImages ? `\n- IMAGES: add an "imagePrompt" field to the COVER, the CLOSING, and 2-3 of the most visual content slides. imagePrompt = a vivid, literal ENGLISH description of a professional, cinematic photo/illustration with NO text, letters, words, logos, charts or UI in the image, relevant to that slide's topic. These become full-bleed backgrounds behind a dark scrim, so favor images with clear negative space and a focal subject off-center. Keep ONE consistent art direction across every image (same medium, palette, and lighting - e.g. "cinematic wide-angle photo, soft natural light, muted palette with a violet accent") so the deck looks designed by one hand. Do NOT add imagePrompt to dense data/bullet slides that need a clean background. At most 5 imagePrompts total.` : ""}

${CLASSIFY_INTRO}

${DECK_GUIDANCE}

Return ONLY valid JSON (no markdown fences), EXACTLY:
{"title":"...","meetingType":"one of: sales | informative | training | decision | other - your classification","meetingTypeLabel":"short 1-3 word label for that type IN THE DECK'S LANGUAGE","slides":[
  {"layout":"cover","title":"...","subtitle":"...","eyebrow":"..."},
  {"layout":"agenda","title":"...","items":["..."]},
  {"layout":"bullets","title":"...","bullets":["..."]},
  {"layout":"twoColumn","title":"...","left":{"heading":"...","bullets":["..."]},"right":{"heading":"...","bullets":["..."]}},
  {"layout":"bigStat","title":"...","stat":"92%","statLabel":"...","caption":"..."},
  {"layout":"quote","title":"...","quote":"...","attribution":"Name, role"},
  {"layout":"imageText","title":"...","body":"...","bullets":["..."],"imageRef":"img_0","imageSide":"right"},
  {"layout":"timeline","title":"...","events":[{"when":"...","what":"..."}]},
  {"layout":"closing","title":"...","headline":"...","bullets":["..."],"contact":"..."}
]}
Allowed layouts: ${VALID_LAYOUTS.join(", ")}. Add no other fields.
NEVER use em dashes or en dashes (the "—" or "–" characters) in any slide text - use a normal hyphen "-" or rewrite. Em dashes look AI-generated.`;

    const userContent = [{ type: "text", text: ctxText + fileText }, ...imageBlocks];

    await rateLimit(acct, kind, 10);
    const up = await anthropic({
      // 8000 (was 4000): stop a rich deck's JSON from being truncated mid-slide (which parsed to a
      // 500). extractJson is the truncation-proof safety net.
      model: AI_MODEL, max_tokens: 8000, system: sys, messages: [{ role: "user", content: userContent }],
    });
    const data = await up.json();
    const text = (data.content && data.content[0] && data.content[0].text) || "";
    // Strip any em/en dashes the model produced anyway (belt-and-suspenders on top of the prompt rule).
    const deck = noDashes(extractJson(text));
    if (!validDeck(deck)) throw new AIError(502, "deck_parse_failed", "La IA devolvió una presentación con formato inválido. Volvé a intentar.");
    deck.themeId = themeId;

    // Generate AI background images for slides Claude flagged with imagePrompt (parallel, capped).
    let genImages = [];
    if (withImages && Array.isArray(deck.slides)) {
      const picks = deck.slides.filter((s) => s && typeof s.imagePrompt === "string" && s.imagePrompt.trim()).slice(0, 5);
      const results = await Promise.all(picks.map((s) => genImage(process.env.OPENAI_API_KEY, s.imagePrompt)));
      if (!results.length || results.every((x) => !x)) throw new AIError(502, "images_failed", "No se pudieron generar las imágenes. Podés reintentar o elegir una presentación sin imágenes.");
      const userCount = images.length;
      picks.forEach((s, i) => { if (results[i]) { genImages.push(results[i]); s.bgImage = userCount + genImages.length - 1; } });
    }
    const meta = { title: multi ? `${mtgs.length} meetings` : (m.title || "Meeting"), date: m.start_time || m.created_at || "", themeId, slideCount: N, withImages, meetingType: deck.meetingType || "", meetingTypeLabel: deck.meetingTypeLabel || "" };
    const allImages = images.map((im) => `data:${im.mediaType};base64,${im.data}`).concat(genImages);
    if (JSON.stringify({ deck, images: allImages, genImages }).length > 4000000) throw new AIError(502, "images_too_large", "Las imágenes generadas superan el tamaño permitido. Intentá con menos imágenes.");
    meta.meetingIds = mtgs.map((x) => x.id);
    if (acct) await saveArtifact(acct, kind, akey, { deck, images: allImages, genImages }, meta, quota);
    saved = true;
    return res.status(200).json({ deck, images: allImages, genImages, themeId, meta, cached: false });
  } catch (e) {
    if (!saved) await releaseQuota(quota).catch(() => console.error("[slides] quota release failed"));
    return sendAIError(res, e);
  }
}
