// The other Workers of this repository.
import {row} from './row.js';

const runner = (methods, path, does, takes, out) => row(methods, `ready-runner ${path}`, 'app', 'cloud', does, {file: 'workers/ready-runner/worker.js', fn: 'fetch', in: takes, out});
const broker = (methods, path, cls, who, does, takes, out) => row(methods, `ai-broker ${path}`, cls, who, does, {file: 'workers/ai-broker/worker.js', fn: 'fetch', in: takes, out});

export const WORKERS = [
  runner('GET', '/live', "The live view of a night's tab.", 'batch, job', 'a live view'),
  runner('GET', '/net', "The phone's network for a held form.", 'batch, job', 'a connection'),
  runner('GET', '/handoff', 'What "Open in my browser" needs.', 'batch, job', 'the hand-off'),
  runner('GET', '/held', 'What the run holds.', 'batch', 'a list'),
  runner('POST', '/close', "Closes a night's browser.", 'batch', 'ok'),
  runner('GET', '/report', "A held-form trial's record.", 'batch', 'form'),
  broker('GET', '/health', 'public', 'ci', 'Counts and states of the AI broker.', 'nothing', 'states'),
  broker('POST', '/admin/login', 'owner', 'owner', "The one-time upload of the broker's sign-in.", 'the sign-in', 'ok'),
  broker('POST', '/admin/call', 'owner', 'owner', 'A test call from the owner.', 'the request', "the model's answer"),
  broker('POST', '/admin/stop', 'owner', 'owner', "Stops the broker's container.", 'nothing', 'stopped'),
  broker('POST', '/call', 'ci', 'ci', 'One AI call for a CI job.', 'the request', "the model's answer"),
  broker('POST DELETE', '/claim', 'ci', 'ci', 'A CI run claims work.', 'unknown', 'unknown'),
  broker('POST', '/board-read', 'ci', 'ci', "CI's one read a day of a board that refuses us.", 'unknown', 'unknown'),
];
