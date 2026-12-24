// Reads from the code how each endpoint of the list (admin/api-list/) is checked and what limits it has, and writes admin/api-protection.js in the built tree for /admin/operations/endpoints.
// Usage (in the joined tree): node tools/api-protection.mjs [<tree>]. Run by the deploy; the result is never committed. It recognises the repo's own check functions, so it follows the code:
// a handler it recognises nothing in is shown as such on the page, never as "open". Guard: test/tooling/api-protection.test.js.
import {existsSync, readFileSync, writeFileSync} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';

// [what the code contains, what the page says]. Order = order shown.
const CHECKS = [
  [/\bownerOf\(/, "the owner's computer key and the owner secret"],
  [/\bpersonOf\(/, 'a computer that agreed to keep its data here (or the owner)'],
  [/\breaderOf\(/, "the owner, or a computer's own key"],
  [/\binstallOf\(|authorize\([^;]*'ai'\)/, "the computer's own key"],
  [/\binstallOfTrialKey\(/, "the computer's own key, or its Always on repository's key"],
  [/authorize\([^;]*'(recipes|index|report)'\)/, match => `the computer's "${match[1]}" key`],
  [/\brunOf\(env, (request\.headers|bearer)/, "a cloud search's one-run pass"],
  [/\b(batchOf|heldRun|heldRunOf)\(env/, "the pass of one cloud forms run"],
  [/\bviaLink\(/, 'a short-lived link to one form'],
  [/\b(phoneOf|byPhone)\(/, "that phone's own secret"],
  [/\bmustProve\(/, 'the secret the computer registered'],
  [/\bbyLink\(/, 'the link mailed to the person'],
  [/\b(claimsOf|verified)\(/, "a signed GitHub Actions run"],
  [/\b(verifyEvent|signed)\(/, "the provider's signature"],
  [/X-Telegram-Bot-Api-Secret-Token/i, "Telegram's webhook secret"],
  [/\bwho\(request\.headers/, "the computer's own key, a cloud run's pass or a licence key"],
  [/\btenantOf\(request\)/, "the computer's secret Gmail connection id"],
  [/WHERE token(?:_hash)? = \?/, 'a secret link, looked up in the database'],
  [/\breportToken\(/, "the report's signed address"],
  [/!==\s*env\.([A-Z][A-Z0-9_]*(?:KEY|TOKEN|SECRET))\b/, match => `the secret ${match[1]}`],
  [/const key = env\.([A-Z][A-Z0-9_]*(?:KEY|TOKEN|SECRET))\b/, match => `the secret ${match[1]}`],
  [/\bisOwner\(/, "the owner's sign-in or script key"],
  [/\bviewer\(/, 'an admin sign-in (the owner or an invited admin)'],
  [/(?:equal|same)\([^;]*\benv\.([A-Z][A-Z0-9_]*(?:KEY|TOKEN|SECRET))\b|===\s*`Bearer \$\{env\.([A-Z0-9_]+)\}`|!==\s*`Bearer \$\{env\.([A-Z0-9_]+)\}`/g, match => `the secret ${match[1] || match[2] || match[3]}`],
  [/(?:tokenFor\([^)]*'(?:unsub[^']*|confirm|keep-searching)'|tokenFor\([^)]*`unsub-)/, 'the signed link from the mail'],
  [/headers\.get\('Origin'\)\s*!==|origin !== url\.origin/i, 'only from our own page'],
  [/\b(ownsForm|listed)\(env/, 'only while a test computer is named'],
];
const LIMIT_NAME = /\b((?=(?:[A-Z0-9]+_)*(?:PER|MAX|LIMIT|CAP|TRIES|GAP|COOLDOWN)S?(?![A-Z0-9]))[A-Z][A-Z0-9_]+)\b/g;   // by whole word: CAPTCHA is not a cap
const SIZE = /(?:\.length|[Cc]ontent-[Ll]ength'\)\)?(?: \|\| 0\))?)\s*>\s*(\d{4,})/g;

const DEFINED = name => new RegExp(`^(?:export )?(?:async )?(?:function ${name}\\b|const ${name}\\s*=)|^\\s+(?:async )?${name}\\([^)]*\\)\\s*\\{`);

/** The text of the top-level (or method) definition of `name`, by brace depth; '' when the file has none. */
export function bodyOf(source, name) {
  const lines = source.split('\n'), start = lines.findIndex(line => DEFINED(name).test(line));
  if (start < 0) return '';
  let depth = 0, opened = false;
  const out = [];
  for (const line of lines.slice(start)) {
    out.push(line);
    const code = line.replace(/'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`|\/(?:\\.|[^/\\\n])+\/[a-z]*|\/\/.*/g, '');
    for (const sign of code) if (sign === '{') { depth++; opened = true; } else if (sign === '}') depth--;
    if (depth <= 0 && (opened || /;\s*(\/\/.*)?$/.test(line))) break;
  }
  return out.join('\n');
}

// the sub-routes a line's condition names: `sub === 'x'`, ['x', 'y'].includes(sub), path === '/x', path.startsWith('/x/')
const namedBy = line => [...line.matchAll(/\b(?:sub|path) (===|!==) '([^']*)'/g)].map(([, how, name]) => ({name, not: how === '!=='}))
  .concat([...line.matchAll(/\[([^\]]*)\]\.includes\((?:sub|path)\)/g)].flatMap(([, list]) => [...list.matchAll(/'([^']*)'/g)].map(([, name]) => ({name, not: false}))))
  .concat([...line.matchAll(/\b(?:sub|path)\.startsWith\('([^']*)'\)/g)].map(([, name]) => ({name, not: false, prefix: true})));
const serves = (line, key) => { const named = namedBy(line); return !named.length || named.some(one => (one.not ? one.name !== key : one.prefix ? key.startsWith(one.name) : one.name === key)); };

/** The part of a dispatcher that serves one sub-route: its statements in order, without the branches that name other sub-routes, up to the one that answers it. */
export function branchOf(source, body, key) {
  const lines = body.split('\n'), out = [lines[0]];
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i], opens = /^( +)(?:else )?if .*\{\s*(\/\/.*)?$/.exec(line), block = [line];
    if (opens) while (++i < lines.length) { block.push(lines[i]); if (lines[i].startsWith(`${opens[1]}}`)) break; }
    const guard = !opens && /'not found'|[`'"]Use /.test(line);   // a refusal line names every sub-route it lets through: not a branch
    if (!guard && !serves(line, key)) continue;
    out.push(...(opens && block.length > 2 ? [block[0], branchOf(source, block.slice(1, -1).join('\n'), key), block.at(-1)] : block));
    const named = !guard && namedBy(line).some(one => !one.not);
    if (named && (opens ? /^\s*return /.test(block.at(-2) || '') : /\breturn\b/.test(line))) return out.join('\n');
  }
  // nothing answered it here: the rest goes to a second dispatcher (`return mine(…, sub)`)
  const next = /return (\w+)\([^;]*\bsub\);/.exec(out.join('\n'))?.[1], rest = next && bodyOf(source, next);
  return rest ? `${out.join('\n').replace(next + '(', 'passedOn(')}\n${branchOf(source, rest, key)}` : out.join('\n');
}

// the functions of the same file a piece of code calls, two steps deep: who(), authorized(), a sub-handler
function helpers(source, text, seen = new Set(), depth = 2) {
  if (!depth) return '';
  let out = '';
  for (const [, name] of text.matchAll(/(?<![.\w])([a-zA-Z_]\w*)\(/g)) {
    if (seen.has(name)) continue;
    seen.add(name);
    const body = bodyOf(source, name);
    if (body) out += `\n${body}\n${helpers(source, body, seen, depth - 1)}`;
  }
  return out;
}

/** The sub-route a row is inside its file's dispatcher, or '' for a handler of its own. */
export function subOf(one) {
  const found = /^\/api\/(?:ready\/phone|ready|phone|hosted\/gmail)\/(\w+)$/.exec(one.path) || /^(?:ai-broker|ready-runner) (\S+)$/.exec(one.path);
  return found ? found[1] : '';
}

/** {checks: [words], limits: [words]} of one row, or null when its function is not in its file. `read(file)` -> source. */
export function scan(one, read) {
  const file = read(one.file), source = one.file.startsWith('workers/') && one.fn === 'fetch' ? file.slice(file.indexOf('\nexport default ')) : file;   // a Worker's own entry, not a class's fetch
  const whole = bodyOf(source, one.fn);
  if (!whole) return null;
  const sub = subOf(one), dispatcher = sub && /\b(sub|path) (===|!==) |\]\.includes\((sub|path)\)|(sub|path)\.startsWith/.test(whole);
  let text = dispatcher ? branchOf(file, whole, sub) : whole;
  // the phone's two halves are told apart by the table a sub-route is in, not by a branch of its own
  if (one.fn === 'phoneCopy') text = one.cls === 'phone' ? whole.replace(/ {2}if \(computer\) \{[\s\S]*?\n {2}\}\n/, '') : whole.slice(0, whole.indexOf("  if (sub === 'ask')"));
  text = text.replace(/^.*\bconst trusted =.*$/gm, '');   // a trusted sender skips a limit: not a check on who may call
  const all = `${text}\n${helpers(source, text, new Set([one.fn]))}`;
  const checks = [];
  // a check written only inside a block of the handler covers part of its requests, and the page says so
  const top = text.split('\n').filter(line => !/^ {4}|^ {2}(else )?if \(request\.method ===|\? await /.test(line)).join('\n');
  const shallow = sub ? all : `${top}\n${helpers(source, top, new Set([one.fn]))}`;
  for (const [pattern, words] of CHECKS) {
    const flags = pattern.flags.replace('g', '') + 'g';
    for (const match of all.matchAll(new RegExp(pattern.source, flags))) {
      const said = typeof words === 'function' ? words(match) : words;
      checks.push(shallow.includes(match[0]) ? said : `${said} (part of its requests)`);
    }
  }
  const limits = [];
  for (const [, name] of all.matchAll(LIMIT_NAME)) {
    const value = new RegExp(`\\b${name}\\s*=\\s*([^;,\\n]+(?:\\{[^}]*\\})?)`).exec(source)?.[1];
    if (name.includes('_')) limits.push(value ? `${name} = ${value.trim()}` : name);   // a bare MAX or LIMIT is SQL
  }
  for (const [, size] of all.matchAll(SIZE)) limits.push(`body up to ${Number(size).toLocaleString('en-US')} bytes`);
  return {checks: [...new Set(checks)], limits: [...new Set(limits)]};
}

export async function generate(tree) {
  const {ROWS, keyOf} = await import(pathToFileURL(join(tree, 'admin/api-list/index.js')).href);
  const read = file => (existsSync(join(tree, file)) ? readFileSync(join(tree, file), 'utf8') : '');
  const found = {};
  for (const one of ROWS) { const got = one.fn && scan(one, read); if (got) found[keyOf(one)] = got; }
  return found;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const tree = resolve(process.argv[2] || join(dirname(fileURLToPath(import.meta.url)), '..'));
  if (existsSync(join(tree, 'tools/layout-map.txt')) && !existsSync(join(tree, 'extension'))) throw new Error('run it in the joined tree (tools/site-run.sh), never on the repository itself');
  const found = await generate(tree);
  writeFileSync(join(tree, 'admin/api-protection.js'), `// Written by tools/api-protection.mjs at deploy time; never committed.\nexport const PROTECTION = ${JSON.stringify(found)};\n`);
  console.log(`api protection: ${Object.keys(found).length} endpoints read`);
}
