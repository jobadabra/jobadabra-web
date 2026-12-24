// One form at a time per employer on our servers: two runs never fill forms of the same employer at the same moment; the later one waits its turn (api/ready.js start, asked again by each tick).
// Invariants: kept as a fingerprint, never the address; a read is not counted and never waits; a run that started more than WAIT_MIN ago holds nobody up (a server that died must not block an employer for hours).
// Guard: test/unit/api/ready/ready-employer.test.js.
import {proofOf} from './ready-read-access.js';

export const WAIT_MIN = 20;   // three forms, the most a run has, end well inside it

/** Whose form this is: the host and the first part of the path, since job sites keep every employer under one host (jobs.example.com/<employer>/<job>). -> 16 hex characters, '' for an address that cannot be read. */
export async function employerOf(url) {
  try {
    const {hostname, pathname} = new URL(String(url));
    return await proofOf(`${hostname.toLowerCase().replace(/\.+$/, '')}/${(pathname.split('/')[1] || '').toLowerCase()}`);
  } catch { return ''; }
}

/** The part of start()'s one UPDATE that keeps a run waiting while another fills a form of the same employer; it takes one value, freeAfter(). */
export const EMPLOYER_FREE = `(task = 'readiness' OR NOT EXISTS (SELECT 1 FROM ready_jobs mine JOIN ready_jobs other ON other.employer = mine.employer AND other.batch != mine.batch JOIN ready_batches busy ON busy.id = other.batch
  WHERE mine.batch = ready_batches.id AND mine.employer != '' AND other.state IN ('queued', 'filling') AND busy.state = 'running' AND busy.expires_at > ?))`;
/** A run that ends after this started less than WAIT_MIN ago. */
export const freeAfter = (now, runMs) => new Date(now.getTime() + runMs - WAIT_MIN * 60 * 1000).toISOString();
