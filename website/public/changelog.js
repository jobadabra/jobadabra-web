// The What's new page: the versions from changelog.json (CI drafts them, the site stores them; admin/changelog-store.js), newest first. Each shows its three top changes, the What's new mail's own pick,
// and a link to its page with every change (/changelog/<version>, admin/changelog-page.js). The two newest are open cards, older ones compact rows that open on a click.
// Text goes in as text, never as HTML. Guarded by test/unit/website/changelog-page.test.js.
const KINDS = [['features', 'New'], ['improvements', 'Improved'], ['fixes', 'Fixed']];
const CHANNELS = {stable: 'Stable', beta: 'Beta', start: 'Project start'};
const TOP = 3, CARDS = 2, FIRST_ROWS = 6, MORE_ROWS = 8;

const make = (tag, cls, text) => { const node = document.createElement(tag); if (cls) node.className = cls; if (text !== undefined) node.textContent = text; return node; };
const own = entry => KINDS.flatMap(([kind]) => ((entry.groups || []).find(g => g.kind === kind)?.items || []).map(item => ({...item, kind})));   // the starting file (changelog-seed.json) has no `top`
const countOf = (entry, kind) => (entry.counts ? entry.counts[kind] || 0 : own(entry).filter(item => item.kind === kind).length);

// The top changes as the mail shows them: the icon in a soft square, a bold title, its text.
function topChanges(entry) {
  const ul = make('ul', 'rel-top');
  for (const item of entry.summary ? entry.summary.highlights || [] : entry.top || own(entry).slice(0, TOP)) {
    const li = make('li'), body = make('div');
    if (item.emoji) { const tile = make('span', 'rel-tile', item.emoji); tile.setAttribute('aria-hidden', 'true'); li.append(tile); }
    body.append(make('h3', '', item.title || item.lead), make('p', '', item.text)); li.append(body); ul.append(li);
  }
  return ul.children.length ? [ul] : [];   // topics only: no empty gap under the title
}
function seeAll(entry) {
  const n = KINDS.reduce((sum, [kind]) => sum + countOf(entry, kind), 0);
  const link = make('a', 'see-all', entry.summary ? 'See everything new →' : n > TOP ? `See all ${n} changes →` : 'Open this version →');
  link.href = `/changelog/${entry.version}`;
  return link;
}
const chip = entry => make('span', `channel ${entry.channel}`, CHANNELS[entry.channel] || entry.channel);
const heading = (entry, tag) => { const h = make(tag, 'rel-head'), time = make('time', '', entry.date); h.append(make('b', 'ver', `Version ${entry.version}`), chip(entry), time); return h; };
const counts = entry => KINDS.map(([kind, label]) => [label, countOf(entry, kind)]).filter(([, n]) => n).map(([label, n]) => `${n} ${label.toLowerCase()}`).join(' · ');

// A big stable is told by topic, without counts (owner, 22 Dec 2026: "Yes, build it (Recommended)"): the topics' names under its highlights; any other version keeps its counts on top.
const about = entry => (entry.summary?.topics?.length ? [make('p', 'counts also', `${entry.summary.highlights?.length ? 'Also: ' : ''}${entry.summary.topics.map(topic => topic.name).join(' · ')}`)] : []);
const counted = (entry, tag) => (entry.summary ? [] : [make(tag, 'counts', counts(entry))]);

function card(entry) {
  const box = make('article', 'release card');
  box.id = `v${entry.version}`; box.append(heading(entry, 'h2'), ...counted(entry, 'p'), ...topChanges(entry), ...about(entry), seeAll(entry));
  return box;
}
function row(entry) {
  const box = make('details', 'release row'), summary = make('summary');
  box.id = `v${entry.version}`;
  summary.append(heading(entry, 'span'), ...counted(entry, 'span'));
  box.append(summary, ...topChanges(entry), ...about(entry), seeAll(entry));
  return box;
}

function render(root, entries) {
  root.replaceChildren();
  entries.slice(0, CARDS).forEach(entry => root.append(card(entry)));
  const older = entries.slice(CARDS), rows = make('div', 'rows');
  if (!older.length) return;
  root.append(make('h2', 'older-title', 'Earlier releases'), rows);
  let shown = 0;
  const button = make('button', 'btn btn-ghost btn-small load', 'Load earlier releases');
  const more = () => { older.slice(shown, shown ? shown + MORE_ROWS : FIRST_ROWS).forEach(entry => rows.append(row(entry))); shown = rows.children.length; button.hidden = shown >= older.length; };
  button.addEventListener('click', more); more(); root.append(button);
  const target = location.hash && root.ownerDocument.getElementById(location.hash.slice(1));
  if (!target) return;
  while (!target.isConnected && !button.hidden) more();
  if (target.tagName === 'DETAILS') target.open = true;
  target.scrollIntoView();
}

const TABS = [['all', 'All', () => true], ['stable', 'Stable', e => e.channel === 'stable'], ['beta', 'Beta', e => e.channel === 'beta']];
fetch('changelog.json').then(r => (r.ok ? r.json() : [])).catch(() => []).then(entries => {
  const root = document.getElementById('release-list'), tabs = document.getElementById('release-tabs');
  if (!Array.isArray(entries) || !entries.length) { document.getElementById('releases-empty').hidden = false; return; }
  document.getElementById('releases-note').hidden = false; tabs.hidden = false;
  const pick = key => {
    for (const button of tabs.children) button.setAttribute('aria-selected', String(button.dataset.tab === key));
    render(root, entries.filter(TABS.find(([k]) => k === key)[2]));
  };
  for (const [key, label] of TABS) { const b = make('button', '', label); b.type = 'button'; b.role = 'tab'; b.dataset.tab = key; b.addEventListener('click', () => pick(key)); tabs.append(b); }
  pick('all');
});
