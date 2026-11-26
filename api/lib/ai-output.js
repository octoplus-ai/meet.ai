// Validate the fields used by the HTML, React and PowerPoint renderers before persisting AI output.
// Optional nulls are safe: those renderers already treat them as missing values.
const object = (value) => !!value && typeof value === "object" && !Array.isArray(value);
const text = (value) => typeof value === "string";
const optional = (value, check) => value == null || check(value);
const texts = (value) => Array.isArray(value) && value.every(text);
const labels = (value, keys) => keys.every((key) => optional(value[key], text));
const lists = (value, keys) => keys.every((key) => optional(value[key], texts));

export function validDocument(doc) {
  if (!object(doc) || !text(doc.title) || !doc.title.trim() || !Array.isArray(doc.sections) || !doc.sections.length) return false;
  if (!labels(doc, ["subtitle", "meetingType", "meetingTypeLabel", "summaryLabel", "tldr", "content"]) || !lists(doc, ["tags", "decisions", "nextSteps"])) return false;
  if (!doc.sections.every((section) => object(section) && text(section.heading) && labels(section, ["emoji", "content"]) && lists(section, ["paragraphs", "bullets"]))) return false;
  if (!optional(doc.actionItems, (items) => Array.isArray(items) && items.every((item) => object(item) && text(item.task) && labels(item, ["owner", "due"])))) return false;
  return optional(doc.quote, (quote) => object(quote) && labels(quote, ["text", "who"]));
}

const layouts = new Set(["cover", "agenda", "bullets", "twoColumn", "bigStat", "quote", "imageText", "timeline", "closing"]);
const column = (value) => object(value) && labels(value, ["heading"]) && lists(value, ["bullets"]);

export function validDeck(deck) {
  if (!object(deck) || !text(deck.title) || !deck.title.trim() || !Array.isArray(deck.slides) || !deck.slides.length) return false;
  if (!labels(deck, ["subtitle", "themeId", "meetingType", "meetingTypeLabel", "lang", "content"])) return false;
  return deck.slides.every((slide) => {
    if (!object(slide) || !layouts.has(slide.layout) || !text(slide.title)) return false;
    if (!labels(slide, ["subtitle", "eyebrow", "note", "stat", "statLabel", "caption", "quote", "attribution", "body", "headline", "contact", "imagePrompt", "imageRef", "imageSide", "content"]) || !lists(slide, ["items", "bullets"])) return false;
    if (!optional(slide.left, column) || !optional(slide.right, column)) return false;
    if (!optional(slide.events, (events) => Array.isArray(events) && events.every((event) => object(event) && labels(event, ["when", "what"])))) return false;
    return optional(slide.bgImage, (value) => Number.isInteger(value) && value >= 0);
  });
}
