// The person's work-eligibility table in a batch's facts: Nationality and the zone rows as country codes, which the form filler answers permit questions from (public app-core/src/work-answer.js).
// Only the exact shape is kept, rewritten from what was read; anything else is dropped whole, and the permit questions are then left to the person, never guessed. Guard: test/unit/api/ready/ready-work.test.js.
const STATUSES = ['yes, freely', 'yes, with a permit', 'no, needs sponsorship'];
const MAX_CHARS = 8000, MAX_ROWS = 60, MAX_CODES = 60;

const onlyKeys = (value, keys) => !!value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).every(key => keys.includes(key));
const codes = value => Array.isArray(value) && value.length <= MAX_CODES && value.every(code => typeof code === 'string' && /^[A-Z]{2}$/.test(code));
const row = value => onlyKeys(value, ['codes', 'status']) && codes(value.codes) && value.codes.length > 0 && STATUSES.includes(value.status);

/** What the app sent as `facts.work` (the table, or its JSON) -> the JSON kept with the batch, or '' when it is missing, too long or not that shape. */
export function workTable(given) {
  try {
    const text = typeof given === 'string' ? given : JSON.stringify(given ?? null);
    if (text.length > MAX_CHARS) return '';
    const table = JSON.parse(text);
    if (!onlyKeys(table, ['nationality', 'rows']) || !codes(table.nationality) || !Array.isArray(table.rows) || table.rows.length > MAX_ROWS || !table.rows.every(row)) return '';
    return JSON.stringify({nationality: table.nationality, rows: table.rows.map(each => ({codes: each.codes, status: each.status}))});
  } catch { return ''; }
}
