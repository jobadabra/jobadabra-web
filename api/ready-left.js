// The required questions a fill on our servers left empty, in the employer's own words, so the cause of an unfinished form is known without asking its person (owner, 24 Dec 2026: "Yes, keep it 30 days (Recommended)").
// Never an answer: only texts are taken, and an e-mail address, a link or a long number inside one (a form can greet its person by them) is cut out. Gone after 30 days (ready.js sweep) and with "Delete everything" (ready-erase.js).
// Guard: test/unit/api/ready/ready-left.test.js.
const MOST = 12, LONGEST = 200;
const plain = text => text.replace(/\S+@\S+/g, '…').replace(/https?:\/\/\S+/gi, '…').replace(/\+?\d[\d\s().\/-]{5,}\d/g, '…').replace(/\s+/g, ' ').trim().slice(0, LONGEST);

/** The texts out of what a server reports: at most 12, each once, up to 200 characters. Anything else in the list is dropped. */
export const textsOf = given => [...new Set((Array.isArray(given) ? given : []).slice(0, 100).filter(text => typeof text === 'string').map(text => plain(text.slice(0, 2000))).filter(Boolean))].slice(0, MOST);

/** Keeps them beside the job's counts; a newer fill of the same job replaces them. A measure: it never throws, a result counts without it. */
export async function keepLeft(env, row, job, given, now = new Date()) {
  const texts = textsOf(given), drop = env.STATS.prepare('DELETE FROM ready_left WHERE batch = ? AND job = ?').bind(row.id, job);
  await (texts.length ? env.STATS.prepare('INSERT OR REPLACE INTO ready_left (batch, job, install, texts, at) VALUES (?, ?, ?, ?, ?)').bind(row.id, job, row.install, JSON.stringify(texts), now.toISOString()) : drop)
    .run().catch(error => console.error(`empty questions not kept: ${error.message}`));
}

/** The cron: those older than `before` (an ISO time) go. */
export const sweepLeft = (env, before) => env.STATS.prepare('DELETE FROM ready_left WHERE at < ?').bind(before).run().catch(error => console.error(`old empty questions not deleted: ${error.message}`));
