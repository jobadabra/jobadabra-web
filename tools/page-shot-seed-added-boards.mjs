// Demo data for "Boards people asked for or added" on /admin/job-search/scouting (15 Dec 2026): invented boards and installs only.
const ASKS = [['harbourjobs.example', 'unreadable', ['gb', 'ie', 'gb', 'gb']], ['nordicwork.example', 'refuses', ['se', 'no', 'dk']], ['stellen-sued.example', 'search_lost', ['de', 'at']],
  ['carecareers.example', 'no_jobs', ['gb']], ['empleo-costa.example', 'unreadable', ['es', 'es']]];
const ADDED = [['lakeside-jobs.example', ['ch', 'ch', 'ch', 'fr']], ['studio-board.example', ['nl', 'be']], ['trades-local.example', ['gb']]];
const ago = back => new Date(Date.now() - back * 86400_000).toISOString().slice(0, 10);

export async function addedBoards({env}) {
  const run = (sql, ...values) => env.STATS.prepare(sql).bind(...values).run();
  for (const [i, [host, why, countries]] of ASKS.entries()) for (const [n, country] of countries.entries())
    await run('INSERT INTO board_asks (install, host, why, country, day, told) VALUES (?, ?, ?, ?, ?, ?)', `demo-ask-${n}`, host, why, country, ago(i + n), host === 'empleo-costa.example' && n === 0 ? 1 : 0);
  await run("INSERT INTO board_rulings (host, ruling, at) VALUES ('empleo-costa.example', 'supported', ?)", new Date().toISOString());
  await run("INSERT INTO board_rulings (host, ruling, at) VALUES ('carecareers.example', 'declined', ?)", new Date().toISOString());
  for (const [host, countries] of ADDED) for (const [n, country] of countries.entries())
    await run("INSERT INTO sitefacts (install, day, host, kind, body) VALUES (?, ?, ?, 'board_host', ?)", `demo-add-${n}`, ago(n), host, JSON.stringify({countries: [country]}));
}
