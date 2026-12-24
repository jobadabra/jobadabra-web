import {row} from './row.js';

const at = (file, fn, takes, out, on) => ({file, fn, in: takes, out, on});

export const AI = [
  row('POST', '/api/ai/v1/messages', 'app', 'desktop engine cloud', 'Our AI for installs without their own key, and Pro credit.', at('shared/free-ai.js', 'freeAi', 'an Anthropic-style message request', 'an Anthropic-style answer', 'FREE_AI')),
  row('GET', '/api/ai/v1/models', 'app', 'desktop engine', 'An empty model list, for key checks.', at('shared/free-ai.js', 'freeAi', 'nothing', 'data', 'FREE_AI')),
  row('GET', '/api/ai/caps', 'app', 'desktop', 'Where this computer stands with our AI: credit, or the free line it is past.', at('shared/free-ai-caps.js', 'caps', 'nothing', 'lane, capped, message, resetsAt, credit')),
];

export const JOBS = [
  row('GET HEAD', '/api/index', 'app', 'engine', ['The central list of employers with readable job sites.', {GET: 'The central list of employers with readable job sites.', HEAD: 'The same, headers only.'}], at('api/employers.js', 'download', 'regions?', 'feeds, nofeed, boards')),
  row('PUT', '/api/index', 'ci', 'ci', 'The central scout publishes a new employer list.', at('api/employers.js', 'publish', 'generated, feeds, nofeed, boards', 'ok')),
  row('GET', '/api/index/national', 'app', 'engine', 'Searches the public employment services’ ads kept by us.', at('api/national.js', 'nationalSearch', 'country, q, offset, lat, lon, r', 'jobs', 'NATIONAL_FEEDS')),
  row('GET PUT', '/api/scout-memory', 'ci', 'ci', ["Saves and restores the central scout's memory, and the reported boards.", {GET: 'Restores the central scout\'s memory, or the reported boards.', PUT: 'Saves the central scout\'s memory.'}], at('api/scout-memory.js', 'scoutMemory', 'a tar file; boards=1', 'the file, or boards')),
  row('POST', '/api/contribute', 'app', 'engine', 'An install shares which employer sites it read and what worked.', at('api/pool.js', 'contribute', 'v, install, roles, regions, feeds, nofeed, sites, boards, candidates, finder', 'counts, dropped')),
  row('GET', '/api/contributions', 'ci', 'ci', 'The shared findings added up, for the central scout.', at('api/pool.js', 'aggregate', 'part, after, limit', 'feeds, nofeed, boards, next')),
  row('GET POST', '/api/board-asks', 'app', 'desktop', ['"Ask Jobadabra to support this board", and the rulings told back.', {GET: 'Tells the app the rulings on boards asked for.', POST: '"Ask Jobadabra to support this board".'}], at('api/board-asks.js', 'boardAsks', 'host, why, country; or told', 'supported, declined')),
  row('GET', '/api/coverage', 'public', 'website', "The website's public numbers about job coverage.", at('api/coverage.js', 'coverage', 'nothing', 'employers, jobs, countries, kinds, boards')),
  row('POST', '/api/install-token', 'app', 'desktop engine', 'Gives this computer the key it uses for one purpose.', at('api/recipes.js', 'installToken', 'what the key is for', 'token')),
  row('POST', '/api/install-proof', 'app', 'desktop', 'A computer registers the secret it made for itself, once.', at('shared/install-proof.js', 'register', 'the key and the secret, as headers', 'ok')),
];

export const LEARNING = [
  row('GET PUT', '/api/recipes', 'owner', 'owner', ['The owner reads and adds form-filling recipes.', {GET: 'The owner reads the form-filling recipes.', PUT: 'The owner adds a form-filling recipe.'}], at('api/recipes.js', 'recipes', 'recipe, status, rollout; status (GET)', 'recipes')),
  row('POST', '/api/recipes/lookup', 'app', 'desktop', 'The app asks for recipes of the form fields it sees.', at('api/recipes.js', 'lookup', 'install, fingerprints', 'recipes')),
  row('GET', '/api/recipes/targets', 'owner', 'owner', 'Which fields fail most and have no recipe yet.', at('api/recipes.js', 'targets', 'limit', 'targets')),
  row('POST', '/api/controls', 'app', 'desktop ci', 'Fill results and samples of controls that failed; what we learn from.', at('api/recipes.js', 'controls', 'install, samples, outcomes, cards, submits, ladder, repairs, intel, ...', 'samples, outcomes, ladder, repairs')),
  row('GET PUT', '/api/aliases', 'owner', 'owner', ['The owner reviews what form wordings mean.', {GET: 'The owner reads what form wordings were taken to mean.', PUT: 'The owner corrects or confirms them.'}], at('api/aliases.js', 'aliases', 'items, status, rollout, reviewed; targets, status (GET)', 'aliases or targets')),
  row('GET POST', '/api/packs/aliases', 'app', 'desktop engine', ["Sends the app the known wordings; takes what its AI says others mean.", {GET: 'Sends the app the known wordings.', POST: 'Takes what the app\'s AI says other wordings mean.'}], at('api/aliases.js', 'pack', 'meanings (POST)', 'aliases, hints, facts, meanings, discovery')),
  row('GET PUT', '/api/playbook', 'app', 'engine', ['Notes on how to work a job board (the owner writes them).', {GET: 'Reads the notes on how to work a job board.', PUT: 'The owner writes them.'}], at('api/playbook.js', 'playbook', 'board; text (PUT)', 'board, text')),
  row('GET', '/api/knowledge', 'owner', 'owner', 'Question wordings and outcomes learned from installs.', at('shared/knowledge.js', 'knowledge', 'nothing', 'a 30-day report')),
  row('GET', '/api/ladder-moves', 'owner', 'owner', 'The learned fill moves per source.', at('shared/ladder-moves.js', 'movesView', 'nothing', 'totals, moves, repairs')),
  row('GET POST', '/api/guard', 'owner', 'owner', ['Odd use of the learning library: flags, decoys, revoke.', {GET: 'Lists odd use of the learning library.', POST: 'Flags, adds a decoy or revokes.'}], at('shared/guard.js', 'guard', 'action, count, who', 'seen, revoked, honeypots')),
  row('GET POST', '/api/triage', 'owner', 'owner', ['Recurring failures waiting for a fix run.', {GET: 'Lists recurring failures waiting for a fix run.', POST: 'Takes or closes items of that list.'}], at('api/triage.js', 'triage', 'ids (POST)', 'items')),
];
