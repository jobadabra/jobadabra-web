// What our CI and tools upload to, or read from, the site.
import {row} from './row.js';

const ci = (methods, path, does, file, fn, takes, out = 'ok') => row(methods, path, 'ci', 'ci', does, {file, fn, in: takes, out});

export const CI = [
  ci('POST', '/ops/notify', 'Every owner alert asks here first whether and where to send.', 'api/ops-notify.js', 'route', 'the alert', 'unknown'),
  ci('GET PUT', '/ops/data', ['Merged pull requests, and the scheduled jobs.', {GET: 'Reads the merged pull requests and scheduled jobs.', PUT: 'Uploads them.'}], 'admin/ops-overview.js', 'ingest', 'prs; or a schedules snapshot', 'have, stored'),
  ci('GET PUT', '/e2e/data', ['Finished end-to-end runs and their red suites.', {GET: 'Reads finished end-to-end runs and their red suites.', PUT: 'Uploads finished end-to-end runs.'}], 'admin/e2e-intel.js', 'ingest', 'runs, fails, nights', 'have, pending, stored'),
  ci('GET PUT', '/gtm/data', ['The launch-readiness snapshot.', {GET: 'Reads the launch-readiness snapshot.', PUT: 'Uploads it.'}], 'admin/gtm-intel.js', 'ingest', 'a snapshot', 'tier1, tier2'),
  ci('GET PUT', '/integration/data', ["The integration tests' snapshot.", {GET: 'Reads the integration tests\' snapshot.', PUT: 'Uploads it.'}], 'admin/integration-intel.js', 'ingest', 'a snapshot', 'runs, flaky'),
  ci('GET PUT POST DELETE', '/changelog/data', ["Each new version's What's new entry.", {GET: 'Reads the What\'s new entries.', PUT: 'Saves a version\'s What\'s new entry.', POST: 'Works out which changes each new version carries.', DELETE: 'Removes an entry.'}], 'admin/changelog-store.js', 'ingest', 'entries, hidden, redraft', 'have, windows'),
  ci('GET PUT', '/digest/data', ["The day's build digest.", {GET: 'Reads the day\'s build digest.', PUT: 'Uploads it.'}], 'admin/build-log.js', 'ingest', 'day, groups, numbers', 'numbers, drafts, final'),
  ci('PUT', '/agent-coding/data', 'Daily numbers of how our coding agents work.', 'admin/agent-coding.js', 'ingest', 'days', 'days'),
  ci('PUT', '/pr-checks/data', 'The monthly scorecard of the pull-request checks.', 'admin/pr-checks.js', 'ingest', 'a scorecard'),
  ci('PUT', '/self-heal/data', "The bug loop's numbers.", 'admin/selfheal.js', 'ingest', 'schema, at, totals, byDetector', 'day'),
  ci('GET PUT POST', '/ci-state/{key}', ["CI's small stores: noise register, verdict audit, red main.", {GET: 'Reads one of CI\'s small stores (noise register, verdict audit, red main).', PUT: 'Replaces a store.', POST: 'Appends to the noise register.'}], 'admin/ci-state.js', 'route', 'entries, audits or reds', 'the stored value'),
  ci('GET PUT', '/ai-cost/data', ['Scheduled jobs report their AI cost; a budget guard reads it.', {GET: 'A budget guard reads the AI cost of scheduled jobs.', PUT: 'Scheduled jobs report their AI cost.'}], 'admin/jobcost.js', 'ingest', 'runs, billed, keys; day or month (GET)', 'counts, or usd'),
  ci('PUT', '/benchmark/data', 'Scored runs of the form-filling comparison.', 'admin/benchmark.js', 'ingest', 'runs', 'stored, ignored'),
  ci('PUT', '/benchmark-search/data', 'Scored runs of the job-search comparison.', 'admin/benchmark-search.js', 'ingest', 'runs', 'stored, ignored'),
  ci('POST', '/release-mail/draft', "A stable release drafts the What's new mail.", 'admin/release-mail.js', 'ingest', 'version, notes', 'unknown'),
  ci('PUT', '/applying/verify', '"Confirmed offline" verdicts.', 'admin/applying-verify.js', 'verifyIngest', 'verdicts'),
  ci('PUT', '/applying/fidelity', 'Replay-against-live records.', 'admin/applying-fidelity.js', 'fidelityIngest', 'records'),
  ci('PUT', '/applying/ci-rows', 'Rows of a recording run.', 'admin/applying-ci-rows.js', 'ciRowsIngest', 'rows'),
  ci('PUT', '/applying/endings', 'How recorded applications ended.', 'admin/applying-resolution.js', 'endingsIngest', 'endings'),
  ci('PUT', '/applying/replays', 'Results of the recorded replays.', 'admin/applying-replays.js', 'replaysIngest', 'results'),
  ci('PUT', '/applying/video', 'One fill video per test row.', 'admin/lab-video.js', 'videoIngest', 'name, secs, a video', 'bytes'),
  ci('GET', '/applying/discovery-input', "Input of the daily discovery batch.", 'shared/discovery-candidates.js', 'discoveryInput', 'nothing', 'candidates'),
  ci('PUT', '/search-lab/draws', 'The daily random search draw.', 'admin/search-lab-draws.js', 'ingestRoute', 'a draw'),
  ci('GET', '/search-lab/real-gaps', 'Places where real installs find little.', 'admin/search-lab-real-gaps.js', 'realGaps', 'nothing', 'gaps'),
  ci('PUT', '/search-lab/session-checks', "A coding session's local search check.", 'admin/session-checks.js', 'ingestRoute', 'a check'),
  ci('PUT', '/search-check/night', "The nightly search check's verdict.", 'admin/search-night.js', 'ingestRoute', 'a verdict'),
  ci('PUT', '/search-check/weekly', "The search check's weekly result.", 'admin/search-week.js', 'weekRoute', 'a week'),
  ci('PUT', '/search-check/reference', 'How many right jobs exist per test person.', 'admin/search-reference.js', 'ingestRoute', 'counts'),
  ci('PUT', '/agent/run', "An AI tester run's record, video and screenshots.", 'shared/agent-runs.js', 'runIngest', 'run, file, the file', 'bytes'),
  row('POST', '/agent/bundle', 'app', 'desktop ci', "A tester's bug evidence.", {file: 'shared/bug-bundles.js', fn: 'bundleIngest', in: 'report, source, files', out: 'id, url'}),
];
