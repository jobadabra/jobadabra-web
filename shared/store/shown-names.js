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
    if (found && found[1].toLowerCase() !== 'embed') return {ats, slug: found[1].toLowerCase(), exact: found[1]};
  }
  // Greenhouse also links a job to the employer's own site, with `gh_jid`: then the stored code says which feed.
  return company && /[?&]gh_jid=\d/.test(at.search) ? {ats: 'greenhouse', code: company} : null;
}

const BATCH = 40;   // D1 takes at most 100 values in one statement
const HELD_MS = 3_600_000, RETRY_MS = 60_000;
const marks = list => list.map(() => '?').join(',');
const readable = body => { try { return JSON.parse(body); } catch { return null; } };
const batches = list => Array.from({length: Math.ceil(list.length / BATCH)}, (_, n) => list.slice(n * BATCH, (n + 1) * BATCH));

async function select(db, ats, where, values) {
  const {results} = await db.prepare(`SELECT slug, body FROM index_feeds WHERE ats = ? AND (${where})`).bind(ats, ...values).all();
  return (results || []).map(row => ({slug: row.slug.toLowerCase(), feed: readable(row.body)})).filter(row => row.feed);
}

/**
 * Read these slugs and codes and hand each answer to `held` (none included). A slug found as the link writes it costs a look-up by the table's key;
 * one not found that way (another case, or no feed at all) and a stored code read the whole job system, which is why the answer is held.
 */
async function read(db, ats, slugs, codes, held) {
  const found = new Map(), byCode = new Map(codes.map(code => [code, new Map()]));
  for (const some of batches([...slugs])) {
    const spellings = [...new Set(some.flatMap(([slug, exact]) => [exact, slug]))];
    for (const row of await select(db, ats, `slug IN (${marks(spellings)})`, spellings)) found.set(row.slug, row.feed);
  }
  for (const some of batches([...slugs.keys()].filter(slug => !found.has(slug)))) {
    for (const row of await select(db, ats, `lower(slug) IN (${marks(some)})`, some)) found.set(row.slug, row.feed);
  }
  for (const some of batches(codes)) {
    for (const row of await select(db, ats, `CASE WHEN json_valid(body) THEN json_extract(body, '$.company') END IN (${marks(some)})`, some)) byCode.get(row.feed.company)?.set(row.slug, row.feed);
  }
  for (const slug of slugs.keys()) held(`${ats}\ns\n${slug}`, found.get(slug) || null);
  for (const [code, feeds] of byCode) held(`${ats}\nc\n${code}`, [...feeds.values()]);
}

/**
 * -> shown(company, url): the real name, or the company as stored. What was read (a name or none) is kept in `cache` for an hour; a list that cannot be read
 * is asked again after a minute, shows the stored names until then and marks `seen.failed`, so that answer is not kept.
 */
export async function shownNames(db, rows, {seen = {}, cache = {}, now = Date.now()} = {}) {
  const read_ = cache.feeds ||= new Map(), keyOf = feed => `${feed.ats}\n${feed.slug ? `s\n${feed.slug}` : `c\n${feed.code}`}`;
  const fresh = key => now - (read_.get(key)?.at ?? -Infinity) < HELD_MS;
  const wanted = new Map();
  for (const {company, url} of rows) {
    const feed = company && feedOf(url, company);
    if (!feed || fresh(keyOf(feed))) continue;
    if (!wanted.has(feed.ats)) wanted.set(feed.ats, [new Map(), new Set()]);
    const [slugs, codes] = wanted.get(feed.ats);
    if (feed.slug) slugs.set(feed.slug, feed.exact); else codes.add(feed.code);
  }
  if (db && wanted.size) {
    if (now - (cache.failedAt ?? -Infinity) < RETRY_MS) seen.failed = true;
    else try {
      for (const [ats, [slugs, codes]] of wanted) await read(db, ats, slugs, [...codes], (key, value) => read_.set(key, {at: now, value}));
    } catch (error) { cache.failedAt = now; seen.failed = true; console.error('employer names not read', error.name); }
  }
  return (company, url) => {
    const feed = company && feedOf(url, company), held = feed && read_.get(keyOf(feed))?.value;
    // Two Greenhouse feeds under one code: either could be this job's, so neither name is.
    const same = held && (feed.slug ? [held] : held);
    return same?.length === 1 && same[0]?.company === company && same[0].name ? same[0].name : company;
  };
}
