// The made-up person of the first real test of scheduled runs, on staging or the real site: open (Pro, $5 of credit, named in READY_TEST_INSTALLS, with the money these runs may still cost: at most $4 over staging and the real site together), status (what the runs cost), close (everything of it gone, the list empty).
// Usage: READY_TEST_INSTALL=<the test app's install id> node tools/ready-test.mjs <staging|production> <open <usd>|status|close>, in the joined tree, with CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID (by hand: ready-test.yml).
// Safety: the install id is never printed, and an install that belongs to anyone else's account is refused before anything is written. Guard: test/tooling/ready-test-tool.test.js.
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {MAX_USD, TEST_MAIL, testInstalls} from '../shared/ready-test.js';

const CREDIT = 5_000_000;   // micro: more than the $4 the runs may cost, so the money limit stops them, not the credit
/** The account of the made-up person: never an id the site could make from an address (those are acc_<hash>). */
export const ACCOUNT = 'acc_ready_test';
const TARGETS = {staging: {db: 'www-stats-staging', config: 'wrangler.staging.toml'}, production: {db: 'www-stats', config: 'wrangler.toml'}};
const q = value => `'${String(value).replace(/'/g, "''")}'`;

/** One made-up install id, or an Error that does not repeat it. Pure. */
export function installFrom(value) {
  const [install, ...more] = testInstalls(value);
  if (!install || more.length) throw new Error('READY_TEST_INSTALL must hold exactly one install id');
  return install;
}

/** Whose is it already? Any row means it is a real install (or an earlier test not closed): then nothing is written. Pure. */
export const ownerSql = install => `SELECT (SELECT COUNT(*) FROM pro_devices WHERE install = ${q(install)} AND account != '${ACCOUNT}') + (SELECT COUNT(*) FROM pro_promo_uses WHERE install = ${q(install)})
  + (SELECT COUNT(*) FROM install_credit WHERE install = ${q(install)} AND NOT EXISTS (SELECT 1 FROM pro_devices WHERE install = ${q(install)} AND account = '${ACCOUNT}')) AS n;`;

// The credit's ledger rows, named as shared/install-credit.js names them.
const ledger = install => `install:${createHash('sha256').update(install).digest('hex').slice(0, 16)}`;

/**
 * The made-up person's Pro account with credit and its one device, and the same credit on the install. Pure.
 * Why (13 Dec 2026, the first staging run): while paying is off (PRO_PLAN = "promo", on staging and the real site) only a credit code's credit makes an install Pro (shared/pro-ai.js proLane), so the account alone got every run
 * refused with 402 "part of Pro". Both rows: the test also holds once PRO_PLAN is "live".
 */
export function openSql(install, at) {
  const hash = createHash('sha256').update(`ready-test:${TEST_MAIL}`).digest('hex');
  return `INSERT INTO pro_accounts (id, email_hash, email, created_at, plan, credit_micro, credit_added_micro) VALUES ('${ACCOUNT}', ${q(hash)}, ${q(TEST_MAIL)}, ${q(at)}, 'pro', ${CREDIT}, ${CREDIT}) ON CONFLICT (id) DO NOTHING;
INSERT INTO pro_devices (install, account, added_at, last_seen) VALUES (${q(install)}, '${ACCOUNT}', ${q(at)}, ${q(at)}) ON CONFLICT (install) DO NOTHING;
INSERT INTO install_credit (install, credit_micro, credit_added_micro, updated_at) VALUES (${q(install)}, ${CREDIT}, ${CREDIT}, ${q(at)}) ON CONFLICT (install) DO NOTHING;`;
}

/** What the runs did and cost, without the install id. Pure. */
export const statusSql = install => `SELECT b.run, b.task, b.state, b.created_at, b.finished_at, b.cost_micro / 1e6 AS usd, (SELECT COUNT(*) FROM ready_jobs j WHERE j.batch = b.id AND j.attempt IS NOT NULL) AS presses FROM ready_batches b WHERE b.install = ${q(install)} ORDER BY b.created_at;
SELECT COALESCE(SUM(cost_micro), 0) / 1e6 AS total_usd FROM ready_batches WHERE install = ${q(install)};
SELECT job, at, COALESCE(state, 'unknown') AS state FROM ready_attempts WHERE install = ${q(install)} ORDER BY at;`;

/** Every row of the test install in the tables the runs write, then its account. Only ever this one install and this one account. Pure. */
export const closeSql = install => `DELETE FROM ready_jobs WHERE batch IN (SELECT id FROM ready_batches WHERE install = ${q(install)});
${['ready_phone', 'ready_batches', 'ready_attempts', 'ready_consents', 'ready_read_days', 'pro_devices', 'install_credit'].map(table => `DELETE FROM ${table} WHERE install = ${q(install)};`).join('\n')}
${['hosted_schedules', 'hosted_runs', 'hosted_inbox', 'pro_credit'].map(table => `DELETE FROM ${table} WHERE account = '${ACCOUNT}';`).join('\n')}
DELETE FROM pro_credit WHERE account = ${q(ledger(install))};
DELETE FROM pro_accounts WHERE id = '${ACCOUNT}';`;

/** One value that is the sha-256 of a link's secret, or an Error. The secret itself never comes here: this tool's log is public. Pure. */
export function hashFrom(value) {
  if (!/^[0-9a-f]{64}$/.test(String(value))) throw new Error("say the sha-256 of the link's secret: 64 hex digits, never the secret");
  return value;
}

/**
 * The link to the newest form our servers hold open for the test install, as api/ready-phone.js tellPhone would write it; a new one ends the one before and its phone. Pure.
 * Why (24 Dec 2026): the made-up person has no mailbox, so the e-mail with the link can never reach anyone. The secret is made on the tester's computer: https://www.jobadabra.top/ready-form#<secret>.
 */
export const linkSql = (install, hash, at) => `INSERT INTO ready_phone (batch, job, install, link, sent_at) SELECT b.id, j.job, b.install, ${q(hash)}, ${q(at)} FROM ready_batches b JOIN ready_jobs j ON j.batch = b.id
  WHERE b.install = ${q(install)} AND b.held = 1 AND b.deleted_at IS NULL AND j.cleared_at IS NULL AND j.state IN ('prepared', 'partial') ORDER BY b.created_at DESC, j.job LIMIT 1
  ON CONFLICT (batch, job) DO UPDATE SET link = excluded.link, sent_at = excluded.sent_at, phone = NULL, opened_at = NULL RETURNING 1 AS made;`;

/** Files still kept and rows not finished: closing now would lose a run in the air. Pure. */
export const busySql = install => `SELECT COUNT(*) AS n FROM ready_batches WHERE install = ${q(install)} AND (state IN ('queued', 'running', 'capped') OR deleted_at IS NULL);`;

/** What the runs may cost here: $4 at most, less what earlier runs (staging's) already cost. Pure. */
export function usdFrom(value) {
  const usd = Number(value);
  if (!(usd > 0 && usd <= MAX_USD)) throw new Error(`say what the runs may cost: more than 0, at most ${MAX_USD}`);
  return usd;
}

function main([target, action, money], env) {
  const at = TARGETS[target];
  if (!at || !['open', 'status', 'link', 'close'].includes(action)) { console.error('usage: node tools/ready-test.mjs <staging|production> <open <usd>|status|link|close>  (link: LINK_HASH)'); return 2; }
  const install = installFrom(env.READY_TEST_INSTALL), cwd = 'workers/www';
  const hide = text => String(text || '').replaceAll(install, '<the test install>');
  const wrangler = (args, input) => {
    try { return execFileSync('npx', ['--yes', 'wrangler@4', ...args, '--config', at.config], {cwd, encoding: 'utf8', ...(input === undefined ? {} : {input})}); }
    catch (error) { throw new Error(`wrangler ${args[0]} ${args[1]} failed: ${hide(error.stderr || error.message).slice(-600)}`, {cause: null}); }
  };
  const sql = text => JSON.parse(wrangler(['d1', 'execute', at.db, '--remote', '--json', '--command', text.replace(/\s*\n\s*/g, ' ')])).map(one => one.results);   // not --file: a remote file answers with a summary, no rows
  if (action === 'status') { const [runs, [total], attempts] = sql(statusSql(install)); console.table(runs); console.table(attempts); console.log(`counted cost of all runs: $${total.total_usd}`); return 0; }
  if (action === 'link') {
    if (!sql(linkSql(install, hashFrom(env.LINK_HASH), new Date().toISOString()))[0].length) throw new Error('our servers hold no form open for the test install');
    console.log(`${target}: the link opens the test install's newest held form, once`); return 0;
  }
  if (action === 'open') {
    const usd = usdFrom(money);
    if (sql(ownerSql(install))[0][0].n) throw new Error('this install already belongs to someone: nothing written');
    sql(openSql(install, new Date().toISOString()));
    wrangler(['secret', 'put', 'READY_TEST_MAX_USD'], String(usd));   // before the list: never open without its limit
    wrangler(['secret', 'put', 'READY_TEST_INSTALLS'], install);
    console.log(`${target}: open for the one test install, at most $${usd}`); return 0;
  }
  if (sql(busySql(install))[0][0].n) throw new Error('a run is still open or its files are still kept: turn Always on off in the test app first ("Turn off and delete"), then close');
  wrangler(['secret', 'put', 'READY_TEST_INSTALLS'], 'closed');   // not an install id, so the list names nobody
  sql(closeSql(install));
  console.log(`${target}: closed, the made-up person's rows are gone`); return 0;
}

if (process.argv[1] && import.meta.url === new URL(process.argv[1], 'file://').href) {
  try { process.exitCode = main(process.argv.slice(2), process.env); } catch (error) { console.error(error.message); process.exitCode = 1; }
}
