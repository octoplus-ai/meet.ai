// Generate a polished, well-structured "smart document" of a meeting (AI-built like Gamma, but
// as a rich text doc). Returns a structured JSON the front-end renders to PDF + Word.
import { artifactKey, getArtifact, saveArtifact, consumeQuota, releaseQuota } from "./lib/limits.js";
import { AI_MODEL, AIError, parseBody, meetingAccess, requireGeneration, anthropic, rateLimit, sendAIError } from "./lib/ai.js";
import { extractJson } from "./lib/aijson.js";
import { noDashes } from "./lib/nodash.js";
import { CLASSIFY_INTRO, DOC_GUIDANCE } from "./lib/meetingType.js";
import { validDocument } from "./lib/ai-output.js";

// The Claude call that builds the doc can run ~15-25s; without this it would hit the
// platform's short default timeout and the generation would fail mid-flight.
export const config = { maxDuration: 60 };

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

    // Always read artifacts and quota from the actual meeting owner's account.
    const akey = artifactKey(mtgs.map((x) => x.id));
    // Shared viewers can open an existing artifact; only the signed-in owner can generate.
    const acct = access.ownerId;
    if (!(access.isOwner && body.regenerate)) {
      const a = await getArtifact(acct, "doc", akey);
      if (a) {
        if (!validDocument(a.payload)) throw new AIError(502, "artifact_invalid", "El documento guardado tiene un formato inválido. El propietario debe generar una nueva versión.");
        return res.status(200).json({ doc: a.payload, meta: a.meta || {}, cached: true });
      }
    }
    requireGeneration(access);
    if (!process.env.ANTHROPIC_API_KEY) throw new AIError(503, "ai_not_configured", "El servicio de IA no está configurado en este ambiente.");
    quota = await consumeQuota(acct, "doc", akey);
    if (!quota.ok) return res.status(quota.error === "upgrade_required" ? 403 : 429).json({ error: quota.error, kind: "doc", used: quota.used, cap: quota.cap, message: quota.error === "upgrade_required" ? "Tu plan no incluye documentos de IA. Revisá tu suscripción en Planes." : "Llegaste al límite mensual de documentos de tu plan." });

    const per = Math.max(1500, Math.floor(8000 / mtgs.length));
    const ctx = mtgs.map((x) => meetingSection(x, per)).join("\n\n---\n\n");

    const sys = `You are a world-class chief-of-staff and knowledge designer. Your output is NOT a recap - it is "the best version of this meeting": a polished, reusable working document a professional can open before the NEXT similar meeting and be fully prepared, and can also present from directly. Think of it as the meeting distilled, cleaned up, and UPGRADED.

${multi ? `You are given ${mtgs.length} meetings. MERGE them into ONE unified document - do NOT create a section per meeting or summarize them one by one. Synthesize the shared themes, consolidate decisions and action items ACROSS the whole set, reconcile what evolved between them, and tell ONE coherent story as a single body of work.` : "Read the meeting below and build the document."}

WHAT MAKES IT "AMAZING" (do all of this):
- DISTILL AND IMPROVE, don't transcribe. Turn rambling discussion into crisp, well-worded points. Fix filler, tangents and repetition. Keep ONLY what is genuinely important, decision-relevant, or reusable next time. Ruthlessly cut noise.
- Make it REUSABLE. Where the content supports it, surface the durable value: the key topics explained clearly, the strongest arguments/talking points, the questions that mattered (and the answers), objections raised and how they were handled, useful data/numbers, and any framework or approach worth repeating. This is source material for future similar meetings.
- Be CONCRETE and faithful. Use real names, numbers, decisions and short verbatim quotes from the transcript. NEVER invent facts, figures, owners or dates that are not in the source. If the meeting was thin, produce a shorter honest document rather than padding.
- Be PRESENTATION-READY: confident, well-structured, skimmable. Each section heading gets a fitting emoji.
- Decide the perfect structure YOURSELF based on the meeting TYPE you classify (see below) and what was actually discussed. Prefer sections that will still be useful weeks later.
- Write in the SAME language the meeting was held in (detect it).

${CLASSIFY_INTRO}

${DOC_GUIDANCE}

Return ONLY valid JSON (no markdown fences) with EXACTLY this shape:
{
  "title": "string - punchy, specific document title (not just the meeting name)",
  "subtitle": "string - one line on what this doc gives the reader",
  "meetingType": "one of: sales | informative | training | decision | other - your classification of this meeting",
  "meetingTypeLabel": "short 1-3 word label for that type IN THE DOCUMENT'S LANGUAGE (e.g. 'Reunion de ventas', 'Sales call', 'Capacitacion', 'Estrategia')",
  "summaryLabel": "string - heading for the summary box IN THE DOCUMENT'S LANGUAGE, e.g. 'Resumen ejecutivo' or 'Executive summary' (NOT 'TL;DR')",
  "tldr": "string - 2-3 sentence executive summary a busy person could read alone and be caught up",
  "tags": ["3-5 short topic tags"],
  "sections": [
    { "emoji": "📌", "heading": "Section title", "paragraphs": ["..."], "bullets": ["..."] }
  ],
  "decisions": ["key decisions made - verbatim intent, no invention"],
  "actionItems": [ { "task": "...", "owner": "...", "due": "..." } ],
  "nextSteps": ["concrete next steps"],
  "quote": { "text": "a memorable verbatim quote", "who": "speaker name" }
}
Rules: 4-7 sections, each earning its place. Prefer tight bullets over long paragraphs; paragraphs are 1-2 sentences max. bullets/paragraphs may be empty arrays where not needed. Omit "quote" if nothing stands out. Only include owners/dues that were actually stated.
NEVER use em dashes or en dashes (the "—" or "–" characters) anywhere in any text value - use a normal hyphen "-", a comma, or rewrite. Em dashes make a document look AI-written, which we never want.`;

    await rateLimit(acct, "doc", 10);
    const up = await anthropic({
      // 8000 (was 3000): a rich meeting's JSON doc was being truncated mid-object at 3000, which
      // then failed to parse and returned a 500. The robust extractJson below is the safety net;
      // the higher ceiling stops truncation from happening in the first place.
      model: AI_MODEL, max_tokens: 8000, system: sys, messages: [{ role: "user", content: ctx }],
    });
    const data = await up.json();
    const text = (data.content && data.content[0] && data.content[0].text) || "";
    // Truncation-proof parse: never throw a 500 on imperfect model output. A 502 tells the client
    // to simply retry (it already shows a friendly toast) instead of surfacing a crash.
    // Strip any em/en dashes the model produced anyway (belt-and-suspenders on top of the prompt rule).
    const doc = noDashes(extractJson(text));
    if (!validDocument(doc)) throw new AIError(502, "doc_parse_failed", "La IA devolvió un documento con formato inválido. Volvé a intentar.");
    const meta = { title: multi ? `${mtgs.length} meetings` : (m.title || "Meeting"), date: m.start_time || m.created_at || "", meetingType: doc.meetingType || "", meetingTypeLabel: doc.meetingTypeLabel || "" };
    meta.meetingIds = mtgs.map((x) => x.id);
    if (acct) await saveArtifact(acct, "doc", akey, doc, meta, quota);
    saved = true;
    return res.status(200).json({ doc, meta, cached: false });
  } catch (e) {
    if (!saved) await releaseQuota(quota).catch(() => console.error("[document] quota release failed"));
    return sendAIError(res, e);
  }
}
