// The employer's real name to show for a job stored under its feed's board code ("ably30" -> "Ably (UK)"), from the published list (`index_feeds`, `name`).
// For showing only: the stored company never changes and nothing compares the shown name. The same rule as jobadabra src/employer_shown.py.

// The job systems whose feeds publish names, as their job links say which feed they are.
const LINKS = [['greenhouse', /(?:boards|job-boards)(?:\.eu)?\.greenhouse\.io\/(?:embed\/job_(?:board|app)\?for=)?([\w-]+)/i],
  ['smartrecruiters', /(?:jobs|careers)\.smartrecruiters\.com\/([\w-]+)/i], ['personio', /([\w-]+)\.jobs\.personio\.(?:de|com)/i], ['umantis', /(recruitingapp-\d{2,6})\.umantis\.com/i]];

function feedOf(url, company) {
  for (const [ats, pattern] of LINKS) {
    const found = pattern.exec(url || '');
    if (found && found[1].toLowerCase() !== 'embed') return {ats, slugs: [found[1], found[1].toLowerCase()]};
  }
  // Greenhouse also links a job to the employer's own site, with `gh_jid`: then the stored code says which feed.
  const code = String(company || '').toLowerCase();
  return code && /[?&]gh_jid=\d/.test(url || '') ? {ats: 'greenhouse', slugs: [code.replace(/\s+/g, ''), code.replace(/\s+/g, '-')]} : null;
}

const BATCH = 50;   // D1 takes at most 100 values in one statement

/** -> shown(company, url): the real name, or the company as stored. Reads only the feeds these rows point to; a list that cannot be read shows the stored names. */
export async function shownNames(db, rows) {
  const wanted = new Map();
  for (const {company, url} of rows) {
    const feed = company && feedOf(url, company);
    if (feed) for (const slug of feed.slugs) wanted.set(`${feed.ats}\n${slug}`, [feed.ats, slug]);
  }
  const names = new Map(), pairs = [...wanted.values()];
  try {
    for (let from = 0; db && from < pairs.length; from += BATCH) {
      const some = pairs.slice(from, from + BATCH);
      const {results} = await db.prepare(`SELECT ats, slug, body FROM index_feeds WHERE ${some.map(() => '(ats = ? AND slug = ?)').join(' OR ')}`).bind(...some.flat()).all();
      for (const row of results || []) {
        const feed = JSON.parse(row.body);
        if (feed.name) names.set(`${row.ats}\n${row.slug.toLowerCase()}`, feed);
      }
    }
  } catch (error) { console.error('employer names not read', error.name); }
  return (company, url) => {
    const feed = company && feedOf(url, company), held = feed && feed.slugs.map(slug => names.get(`${feed.ats}\n${slug.toLowerCase()}`)).find(Boolean);
    return held && held.company === company ? held.name : company;
  };
}
