// The advice cards of the Mac's Suggestions (jobadabra src/suggestions.py): today's insight, Your week and the last rejection's lesson from the records; the rest as the computer wrote them (settings/suggestions).
// Invariants: pure; a card the person answered "Not now" or "Not true" is gone, as on the Mac. The other cards are only as new as the computer's last look. Guard: test/unit/shared/focus-cards.test.js.
const DAY = 86_400_000, FRESH_DAYS = 7, WEEKLY = 'Weekly report';
const CATEGORIES = ['Skills', 'CV', 'Location', 'Salary', 'Seniority', 'Role focus', 'Timing', 'Activity', 'Process'];

// The cards only the computer works out: its badge and colour for each (jobadabra desktop/renderer/suggestions.js LOOK).
const KEPT = {analyze: ['Analyze', 'info'], tune: ['Tune', 'info'], places: ['Places', 'info'], ideas: ['Roles', 'info'], coverage: ['Role words', 'info'], filters: ['Filters', 'info'], visits: ['Sites', 'warn'], pay: ['Pay', 'info']};

const day = moment => new Date(moment).toISOString().slice(0, 10);
const extra = (row, name) => String(row.fields?.[name] || '');
const stamp = row => `${row.day || ''} ${row.created_at || ''}`;

/** The keys the person set aside: on the finding's own row, else on the answer row of that key. */
function hidden(insights, now) {
  const gone = new Set();
  for (const row of insights) {
    const state = extra(row, 'state'), until = extra(row, 'hidden_until');
    if (!(state === 'Not true' || (state === 'Not now' && until > day(now)))) continue;
    gone.add(row.category === 'Suggestion' ? extra(row, 'input_hash') : `row:${row.id}`);
  }
  return gone;
}

const card = (kind, key, {title, badge, tone, detail}) => ({id: `${kind}:${key}`, app: key, kind, title: String(title), company: '', due: badge, tone, lines: [], detail, buttons: []});

/** -> the cards, strongest first. `insights`, `applications`: the account's records; `suggestions`: the computer's own list. */
export function adviceCards({insights = [], applications = [], suggestions = []}, {now}) {
  const fresh = insights.filter(row => String(row.day || '').slice(0, 10) >= day(now - FRESH_DAYS * DAY));
  const cards = [];
  const found = fresh.filter(row => CATEGORIES.includes(row.category))
    .sort((a, b) => (extra(b, 'issue_detected') ? 1 : 0) - (extra(a, 'issue_detected') ? 1 : 0) || stamp(b).localeCompare(stamp(a)))[0];
  if (found) cards.push(card('insight', `row:${found.id}`, {title: found.title, badge: 'Insight', tone: 'warn', detail: [extra(found, 'issue_detected') ? 'Issue detected' : found.category, extra(found, 'action')].filter(Boolean).join(' · ')}));
  const lost = applications.filter(row => row.stage === 'Rejected' && row.rejection_lesson && (Date.parse(row.updated_at || '') || now) > now - 3 * DAY)
    .sort((a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || '')))[0];
  if (lost) {
    const first = String(lost.rejection_lesson).split(/(?<=[.;])\s/)[0].replace(/[.;]+$/, '');
    cards.push(card('rejection', `rejection:${lost.id}`, {title: first.slice(0, 220), badge: 'Rejection', tone: 'warn', detail: [lost.rejection, `${lost.company || ''} — ${lost.title || ''}`].filter(Boolean).join(' · ')}));
  }
  const week = fresh.filter(row => row.category === WEEKLY).sort((a, b) => stamp(b).localeCompare(stamp(a)))[0];
  if (week) cards.push(card('week', `row:${week.id}`, {title: week.title, badge: 'Your week', tone: 'good', detail: extra(week, 'action')}));
  for (const one of suggestions) {
    const look = KEPT[one?.kind];
    if (!look || !one.title || !one.key) continue;
    const buttons = one.button ? [{does: 'mac', text: String(one.button)}] : [];
    cards.push({...card(one.kind, String(one.key), {title: one.title, badge: look[0], tone: look[1], detail: String(one.line || '')}), buttons});
  }
  const gone = hidden(insights, now);
  return cards.filter(one => !gone.has(one.app));
}
