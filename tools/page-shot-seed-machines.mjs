// The page-shot seed "machines": invented installs for the Machines list of /admin/growth/app: five in use, one of them marked "Not a user", 4 tried once, and 36 of our own test builds.
const DAY = 86400_000;

/** Fills the report table with made-up ids; marks the second computer when the table for marks exists (it does not on an older commit, for a "before" picture). */
export async function machines({env}) {
  const day = back => new Date(Date.now() - back * DAY).toISOString().slice(0, 10);
  const add = (install, platform, version, country, back, kind = 'health') => env.STATS.prepare("INSERT INTO telemetry (day, at, kind, install, version, platform, fingerprint, summary, data, country) VALUES (?, ?, ?, ?, ?, ?, 'demo', 'health', '{}', ?)")
    .bind(day(back), `${day(back)}T09:12:00Z`, kind, install, version, platform, country).run();
  const id = n => `${(0xa1b2c3 + n * 70001).toString(16)}00-demo-4000-8000-000000000000`;
  const used = [['darwin', '0.9.48', 'CH', 2], ['darwin', '0.9.47', 'CH', 9], ['win32', '0.9.29', 'DE', 5], ['win32', '0.9.8', 'FR', 14], ['darwin', '0.9.6', 'ES', 3]];
  for (const [n, [platform, version, country, days]] of used.entries()) for (let i = 0; i < days; i++) await add(id(n), platform, i > 4 ? '0.8.41' : version, country, i + n * 3);
  for (let n = 0; n < 36; n++) await add(id(100 + n), 'win32', '0.9.0', 'US', 2, 'setup');
  for (let n = 0; n < 4; n++) await add(id(200 + n), 'win32', '0.9.31', 'DE', 8 + n, 'setup');
  await env.STATS.prepare('INSERT INTO not_users (install, at) VALUES (?, ?)').bind(id(1), `${day(0)}T10:00:00Z`).run().catch(() => {});
}
