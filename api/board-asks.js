// "Ask Jobadabra to support this board" in the app (Bearer <install token, purpose 'index'> + X-Install-Id), kept as the site's name and a fixed word, never the pasted address.
//   POST /api/board-asks {host, why, country?}   one ask per install and site, at most PER_DAY sites a day
//   POST /api/board-asks {told: [host]}          the app has shown the answer for these: never again
//   GET  /api/board-asks                         {supported: [host], declined: [host]}: the owner's answers to this install's asks, not shown yet
// Guard: test/unit/api/board-asks.test.js.
import {authorize} from '../shared/guard.js';
import {installHit} from '../shared/install-caps.js';
import {WHYS, countryOf, dayOf, hostOf} from '../shared/added-boards.js';
import {hashed} from './pool.js';

export const PER_DAY = 5;
const reply = (body, status = 200) => Response.json(body, {status, headers: {'Cache-Control': 'no-store'}});

export async function boardAsks(request, env, now = new Date()) {
  if (!['GET', 'POST'].includes(request.method)) return reply({ok: false, error: 'Use GET or POST'}, 405);
  if (!env.STATS) return reply({ok: false, error: 'not configured'}, 503);
  const id = request.headers.get('X-Install-Id') || '';
  const access = await authorize(env, id, (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, ''), 'index');
  if (!access.ok) return reply({ok: false, error: access.error}, 401);
  const install = await hashed(env, id), db = env.STATS;
  if (request.method === 'GET') {
    const rows = (await db.prepare(`SELECT a.host, r.ruling FROM board_asks a JOIN board_rulings r ON r.host = a.host AND r.ruling IN ('supported', 'declined') WHERE a.install = ? AND a.told = 0 ORDER BY a.host`).bind(install).all()).results || [];
    const said = ruling => rows.filter(row => row.ruling === ruling).map(row => row.host);
    return reply({ok: true, supported: said('supported'), declined: said('declined')});
  }
  const body = await request.json().catch(() => null);
  if (Array.isArray(body?.told)) {
    for (const host of body.told.slice(0, 50).map(hostOf).filter(Boolean)) await db.prepare('UPDATE board_asks SET told = 1 WHERE install = ? AND host = ?').bind(install, host).run();
    return reply({ok: true});
  }
  const host = hostOf(body?.host), why = Object.hasOwn(WHYS, String(body?.why)) ? body.why : null;
  if (!host || !why) return reply({ok: false, error: 'invalid'}, 400);
  const today = dayOf(now);
  const before = await db.prepare('SELECT 1 AS x FROM board_asks WHERE install = ? AND host = ?').bind(install, host).first();
  if (!before) {
    const used = (await db.prepare('SELECT COUNT(*) AS n FROM board_asks WHERE install = ? AND day = ?').bind(install, today).first())?.n || 0;
    const full = used >= PER_DAY;
    await installHit(env, 'board-asks-day', install, used + 1, PER_DAY, {now, reached: full});
    if (full) return reply({ok: false, error: `at most ${PER_DAY} boards a day`}, 429);
  }
  // Asked again: the newest reason counts, the first day stays (it is the day's limit and the row's age).
  await db.prepare(`INSERT INTO board_asks (install, host, why, country, day) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT (install, host) DO UPDATE SET why = excluded.why, country = excluded.country`).bind(install, host, why, countryOf(body.country), today).run();
  return reply({ok: true});
}
