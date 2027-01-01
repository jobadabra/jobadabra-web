// One run of the runner: reads one account's copy through the site, drafts the job's answers (unless a run already did), makes its CV and letter, and gives them back (off; nothing starts it).
// Invariants: it holds only the run's token; every AI call is the site's ('ai'), which checks the yes and the day's limit first, so a yes taken back stops the run; nothing of the CV or the facts is logged;
// it sends nothing and fills no form. The job counts as prepared only when the last keep, made after the answers' one, is accepted. Guard: test/unit/api/store-prepare.test.js.
import {spawn} from 'node:child_process';
import {prepareFromCopy} from './from-copy.mjs';

const base64 = bytes => Buffer.from(bytes).toString('base64');

/** The AI the CV and letter steps are given: each call goes through the site, under the step name the app sends. */
export function siteAi(send, refused) {
  return {engine: 'api', messages: {create: async (params, options) => {
    const got = await send({action: 'ai', step: options?.headers?.['x-jp-action'], params});
    if (got.ok) return got.message;
    refused(got.error);
    throw Object.assign(new Error(got.error), {status: 'stopped'});
  }}};
}

/** The answers are the engine's own Python (src/hosted_prepare_kit.py in the image), run with the same token. -> its {ok, error}. */
export function draftInPython({site, token}, {command = 'python3', cwd = process.env.ENGINE_DIR || '/night/engine'} = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, ['-m', 'src.hosted_prepare_kit'], {cwd, env: {...process.env, JOBADABRA_PREPARE_SITE: site, JOBADABRA_PREPARE_TOKEN: token}, stdio: ['ignore', 'pipe', 'inherit']});
    let out = '';
    child.stdout.on('data', data => { out += data; });
    child.on('error', reject);
    child.on('close', () => { try { resolve(JSON.parse(out.trim().split('\n').pop())); } catch { reject(new Error('the answers step gave no result')); } });
  });
}

/** `send(body)`: one request to /api/store/prepare with the run's token, -> its JSON. `draft()`: the answers step. -> {ok, state, reason} | {ok: false, error}. */
export async function runPrepare(send, {draft, BrowserWindow, now, log} = {}) {
  let stopped = '', goesOn = false;   // goesOn: the site turned this run into a fill, so it is not ended here
  try {
    let copy = await send({action: 'read'});
    if (!copy.ok) return {ok: false, error: copy.error};
    if (!copy.kitDone) {
      const drafted = await draft();
      if (!drafted.ok) {   // nothing is tailored for a job whose answers were not written; what can be named is kept, for the phone to say
        const why = {'no-posting': 'skipped', 'no-inputs': 'waits'}[drafted.error];
        if (why) await send({action: 'keep', prepared: {state: why, reason: drafted.error, inputsVersion: copy.inputs?.version}});
        return {ok: false, error: drafted.error};
      }
      copy = await send({action: 'read'});
      if (!copy.ok) return {ok: false, error: copy.error};
    }
    // Our built-in AI writes for everyone here, whichever AI the person uses on their computer (owner, 30 Dec 2026: ours when their own cannot be used with it off).
    const made = await prepareFromCopy({inputs: copy.inputs && {...copy.inputs, ai: {kind: 'api'}}, cvPdf: copy.cvPdf ? Buffer.from(copy.cvPdf, 'base64') : null},
      {job: copy.job, client: siteAi(send, error => { stopped = error; }), BrowserWindow, now, log});
    if (stopped) return {ok: false, error: stopped};
    const part = each => each && {record: each.record, pdf: base64(each.pdf)};
    const kept = await send({action: 'keep', prepared: made.prepared, cv: part(made.cv), letter: part(made.letter)});
    goesOn = kept.next === 'fill';
    return kept.ok ? {ok: true, state: made.prepared.state, reason: made.prepared.reason, ...(goesOn ? {next: 'fill'} : {})} : {ok: false, error: kept.error};
  } catch (error) {
    if (stopped) return {ok: false, error: stopped};
    throw error;   // an overloaded AI or a broken step: the run fails red
  } finally { if (!goesOn) await send({action: 'end'}).catch(() => {}); }
}
