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

// Columns the row writer can gracefully drop when PostgREST reports they don't exist yet
// (code shipped before the migration). A report is never lost: we retry once without the
// still-missing field. The retry shape mirrors the key_takeaways precedent.
const OPTIONAL_COLUMNS = [
  { field: "key_takeaways", migration: "migrations/20261216_report_key_takeaways.sql" },
  { field: "summary_short", migration: "migrations/20261217_report_summary_short.sql" },
];

export async function saveReportRow(write, row) {
  try {
    return await write(row);
  } catch (e) {
    if (!row || !MISSING_COLUMN.has(e?.code)) throw e;
    const missing = OPTIONAL_COLUMNS.filter(({ field }) => Object.hasOwn(row, field));
    if (!missing.length) throw e;
    const fallback = { ...row };
    for (const { field, migration } of missing) {
      console.warn(`[report] reports.${field} is missing (apply ${migration}); saved without it`);
      delete fallback[field];
    }
    return write(fallback);
  }
}
