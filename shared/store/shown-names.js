// The employer's real name to show for a job stored under its feed's board code ("ably30" -> "Ably (UK)"), from the published list (`index_feeds`, `name`).
// For showing only: the stored company never changes and nothing compares the shown name. The same rule as jobadabra src/employer_shown.py.

// The job systems whose feeds publish names: the link's own host says which feed it is (never words elsewhere in the address).
const LINKS = [['greenhouse', /^(?:boards|job-boards)(?:\.eu)?\.greenhouse\.io\/(?:embed\/job_(?:board|app)\?for=)?([\w-]+)/i],
  ['greenhouse', /^boards-api\.greenhouse\.io\/v1\/boards\/([\w-]+)/i], ['smartrecruiters', /^(?:jobs|careers)\.smartrecruiters\.com\/([\w-]+)/i],
  ['personio', /^([\w-]+)\.jobs\.personio\.(?:de|com)\//i], ['umantis', /^(recruitingapp-\d{2,6})\.umantis\.com\//i]];

function feedOf(url, company) {
  let at;
  try { at = new URL(url); } catch { return null; }
  const address = at.hostname + at.pathname + at.search;
  for (const [ats, pattern] of LINKS) {
    const found = pattern.exec(address);
    if (found && found[1].toLowerCase() !== 'embed') return {ats, slug: found[1].toLowerCase()};
  }
  // Greenhouse also links a job to the employer's own site, with `gh_jid`: then the stored code says which feed.
  return company && /[?&]gh_jid=\d/.test(at.search) ? {ats: 'greenhouse', code: company} : null;
}

const BATCH = 40;   // D1 takes at most 100 values in one statement
const marks = list => list.map(() => '?').join(',');
const readable = body => { try { return JSON.parse(body); } catch { return null; } };

/** Every feed these rows could point to, by slug (any case) and, for a `gh_jid` link, by the stored code. */
async function read(db, ats, slugs, codes) {
  const feeds = new Map();
  for (let from = 0; from < Math.max(slugs.length, codes.length); from += BATCH) {
    const some = slugs.slice(from, from + BATCH), same = codes.slice(from, from + BATCH), where = [];
    if (some.length) where.push(`lower(slug) IN (${marks(some)})`);
    if (same.length) where.push(`CASE WHEN json_valid(body) THEN json_extract(body, '$.company') END IN (${marks(same)})`);
    const {results} = await db.prepare(`SELECT slug, body FROM index_feeds WHERE ats = ? AND (${where.join(' OR ')})`).bind(ats, ...some, ...same).all();
    for (const row of results || []) { const feed = readable(row.body); if (feed) feeds.set(row.slug.toLowerCase(), feed); }
  }
  return feeds;
}

/**
 * -> shown(company, url): the real name, or the company as stored. A list that cannot be read shows the stored names and marks `seen.failed`,
 * so that answer is not kept.
 */
export async function shownNames(db, rows, seen = {}) {
  const wanted = new Map(), feeds = new Map();
  for (const {company, url} of rows) {
    const feed = company && feedOf(url, company);
    if (!feed) continue;
    if (!wanted.has(feed.ats)) wanted.set(feed.ats, [new Set(), new Set()]);
    wanted.get(feed.ats)[feed.slug ? 0 : 1].add(feed.slug || feed.code);
  }
  try {
    for (const [ats, [slugs, codes]] of db ? wanted : []) feeds.set(ats, await read(db, ats, [...slugs], [...codes]));
  } catch (error) { seen.failed = true; console.error('employer names not read', error.name); }
  return (company, url) => {
    const feed = company && feedOf(url, company), held = feed && feeds.get(feed.ats);
    // Two Greenhouse feeds under one code: either could be this job's, so neither name is.
    const same = held && (feed.slug ? [held.get(feed.slug)] : [...held.values()].filter(one => one.company === company));
    return same?.length === 1 && same[0]?.company === company && same[0].name ? same[0].name : company;
  };
}
