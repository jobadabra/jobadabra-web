// One page per version, /changelog/<version>: the What's new mail's words, order and top three in the site's look, drawn from the stored changelog, so a new version has its page with no step of its own.
// Why (owner, 14 Dec 2026: "Each version to have a separate page/url where it's the extended version"): the list showed only a version's own notes, the mail every change since the stable before.
// The content comes from the mail's own builders (admin/release-mail.js mailData, shared/mail-release.js), never a second copy. Guard: test/unit/admin/changelog/changelog-page.test.js.
import {greeting, groupsOf, highlightsOf, moreLine, releaseTitle, sentence} from '../shared/mail-release.js';
import {mailText} from '../shared/mail-copy.js';
import {esc, SITE} from '../shared/mail-frame.js';
import {newestFirst} from './changelog.js';
import {mailData, windowOf} from './release-mail.js';
import {readSummary} from './release-summary-store.js';

/** /changelog/0.9.55 -> '0.9.55'; any other path -> null. */
export const versionIn = pathname => /^\/changelog\/(\d+\.\d+\.\d+)\/?$/.exec(pathname)?.[1] || null;

const LABELS = {stable: 'Stable', beta: 'Beta', start: 'Project start'};
const emphasis = text => esc(text).replace(/\*([^*]+)\*/g, '<strong>$1</strong>');
const steps = section => (section.steps?.length ? `<ol>${section.steps.map(step => `<li>${emphasis(step)}</li>`).join('')}</ol>` : '');
const picture = image => (image?.url ? `<img class="rel-shot" src="${esc(image.url)}" alt="${esc(image.alt || '')}" loading="lazy">` : '');

const parsed = (text, what) => { try { return JSON.parse(text); } catch (error) { console.error(`changelog: ${what} is left out: ${error.message}`); return null; } };

/** The stored versions and what their mails saved (the owner's picks and introduction). A row that cannot be read is left out, so it never takes the others with it. Throws when the table cannot be read. */
export async function stored(env) {
  const {results: rows = []} = await env.STATS.prepare('SELECT version, date, channel, hidden, body FROM changelog_entries').all();
  const mails = await env.STATS.prepare('SELECT version, data FROM release_mail').all().catch(() => ({results: []}));
  return {rows: rows.filter(row => Array.isArray(parsed(row.body, row.version))), saved: new Map((mails.results || []).map(row => [row.version, parsed(row.data, `the mail of ${row.version}`) || {}]))};
}

/**
 * One version as it is shown: a stable one holds every change since the stable before it, like its mail; a beta its own. Null when there is nothing to show.
 * A stable hidden for having no notes of its own is shown when its betas have some: its mail goes out with them (owner, 5 Nov 2026) and links here.
 */
export function shown({rows, saved}, version) {
  const own = rows.find(row => row.version === version);
  if (!own) return null;
  const window = own.channel === 'stable' ? windowOf(rows, version) : own.hidden ? null : {...own, groups: JSON.parse(own.body)};
  const data = window && mailData(window, {...saved.get(version), version});
  if (!data?.sections.length) return null;
  return {...data, date: own.date, channel: own.channel, top: highlightsOf(data.sections, data.highlights)};
}

const tile = section => `<li>${section.emoji ? `<span class="rel-tile" aria-hidden="true">${esc(section.emoji)}</span>` : ''}<div><h2>${esc(section.title)}</h2><p>${emphasis(section.text)}</p>${steps(section)}${picture(section.image)}</div></li>`;
const line = section => `<li><span class="rel-icon" aria-hidden="true">${esc(section.emoji || '•')}</span><div><b>${esc(sentence(section.title))}</b> <span>${emphasis(section.text)}</span>${steps(section)}${picture(section.image)}</div></li>`;

// A big stable's topics (shared/release-summary.js holds the shape), drawn as the mail draws them: one plain line a change, no counts.
const topic = ({emoji, name, lines, ...rest}) => `<section class="rel-group rel-topic"><h2>${emoji ? `<span aria-hidden="true">${esc(emoji)}</span> ` : ''}${esc(name)}</h2>${lines.length ? `<ul>${lines.map(({text}) => `<li>${emphasis(text)}</li>`).join('')}</ul>` : ''}${moreLine(rest) ? `<p class="rel-more">${moreLine(rest)}</p>` : ''}</section>`;

// What leads the page. A summary made by code (the AI had no usable answer) may have topics only.
const leading = entry => (entry.summary ? entry.summary.highlights || [] : entry.top);

/** What a search engine shows under the page's title: its highlights, else its topics, else just the version. */
export function described(entry, version) {
  const names = leading(entry).length ? leading(entry).map(section => section.title) : (entry.summary?.topics || []).map(({name}) => name);
  return names.length ? `${names.join(', ')} and more: every change in Jobadabra ${version}.` : `Every change in Jobadabra ${version}.`;
}

export function body(entry, newest) {
  const update = `<strong>${esc(mailText('en', 'update'))}</strong>`;
  return `<article class="rel-page">
    <a class="rel-back" href="/changelog">← All versions</a>
    <header><p class="rel-head"><span class="channel ${esc(entry.channel)}">${esc(LABELS[entry.channel] || entry.channel)}</span><time datetime="${esc(entry.date)}">${esc(entry.date)}</time></p>
      <h1>${esc(releaseTitle(entry))}</h1></header>
    <p class="rel-hello">${esc(greeting(entry))}</p>${entry.intro ? `<p class="rel-hello">${esc(entry.intro)}</p>` : ''}${picture(entry.hero)}
    ${leading(entry).length ? `<ul class="rel-top">${leading(entry).map(tile).join('')}</ul>` : ''}
    <div class="rel-get"><a class="btn btn-primary" href="/open?view=jobs">${esc(mailText('en', 'openJobadabra'))}</a>
      ${entry.summary ? '' : `<p>${newest ? mailText('en', 'releaseUpdate', {update}) : `Open Jobadabra and choose ${update} to get the newest version.`}</p>`}</div>
    ${entry.summary ? entry.summary.topics.map(topic).join('') : groupsOf(entry.sections, entry.top).map(([key, list]) => `<section class="rel-group"><h2>${esc(mailText('en', key))}</h2><ul>${list.map(line).join('')}</ul></section>`).join('')}
    <p class="rel-thanks">${esc(mailText('en', 'releaseThanks'))}</p>
  </article>`;
}

const missing = version => `<article class="rel-page"><a class="rel-back" href="/changelog">← All versions</a>
    <h1>No page for version ${esc(version)}</h1><p class="rel-hello">We have no release notes for this version. See every version on the What's new page.</p></article>`;

// The list page is the shell: its menu, footer and styles, with its middle part replaced. <base> keeps its relative file names working one folder down.
function within(shell, {title, description, version, html, index}) {
  const url = `${SITE}/changelog/${version}`;
  return shell.replace('<meta charset="utf-8">', () => `<meta charset="utf-8">\n<base href="/">${index ? '' : '\n<meta name="robots" content="noindex">'}`)
    .replace(/<title>[^<]*<\/title>/, () => `<title>${esc(title)}</title>`)
    .replace(/(<meta name="description" content=")[^"]*/, (_, start) => start + esc(description))
    .replace(/(<link rel="canonical" href=")[^"]*/, (_, start) => start + url)
    .replace(/<!-- page:start -->[\s\S]*<!-- page:end -->/, () => html)
    .replace(/<script src="changelog\.js" defer><\/script>\n?/, '');
}

/** GET /changelog/<version>: the version's page, or a 404 page for one that has nothing to show. */
export async function versionPage(request, env, version) {
  const shell = await (await env.ASSETS.fetch(new Request(new URL('/changelog', request.url)))).text();
  const all = await stored(env), entry = shown(all, version);
  const answer = (html, status, age) => new Response(request.method === 'HEAD' ? null : html, {status, headers: {'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': `public, max-age=${age}`}});
  if (!entry) return answer(within(shell, {title: `No page for version ${version}`, description: 'This version has no release notes.', version, html: missing(version)}), 404, 60);
  const newest = newestFirst(all.rows.filter(row => row.channel === 'stable'))[0]?.version === version;
  const summary = await readSummary(env, version);
  if (summary) entry.summary = summary;
  return answer(within(shell, {title: releaseTitle(entry), description: described(entry, version), version, html: body(entry, newest), index: true}), 200, 300);
}
