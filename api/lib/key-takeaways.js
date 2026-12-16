// "Key takeaways" (Stafi sheet, 16/12): 3-5 bullets with the conclusions and decisions that matter most,
// shown right below the summary, in shared reports and in the recap email.
// Stored in reports.key_takeaways (jsonb, migrations/20261216_report_key_takeaways.sql).
export const KEY_TAKEAWAYS_MAX = 5;
const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;

// Strings only, trimmed, no list markers, no emails (name rule of the report), no long dashes, deduped, max 5.
export function cleanTakeaways(value) {
  if (!Array.isArray(value)) return [];
  const out = [];
  for (const item of value) {
    const raw = typeof item === "string" ? item : (item && typeof item.text === "string" ? item.text : "");
    const text = raw.replace(EMAIL, (m) => m.split("@")[0]).replace(/[—–]/g, "-")
      .replace(/^\s*(?:[-*•]|\d+[.)])\s+/, "").replace(/\s+/g, " ").trim().slice(0, 400);
    if (text && !out.includes(text)) out.push(text);
    if (out.length >= KEY_TAKEAWAYS_MAX) break;
  }
  return out;
}

// PostgREST answers PGRST204 (write) or 42703 (read) when a column does not exist.
const MISSING_COLUMN = new Set(["PGRST204", "42703"]);

// Writes a report row or patch. If reports.key_takeaways does not exist yet (the code shipped before the
// migration), retries once without it, so a report is never lost.
export async function saveReportRow(write, row) {
  try {
    return await write(row);
  } catch (e) {
    if (!row || !Object.hasOwn(row, "key_takeaways") || !MISSING_COLUMN.has(e?.code)) throw e;
    console.warn("[report] reports.key_takeaways is missing (apply migrations/20261216_report_key_takeaways.sql); saved without it");
    const { key_takeaways: _skip, ...rest } = row;
    return write(rest);
  }
}
