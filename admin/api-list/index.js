// The whole list, by topic (the page /admin/operations/endpoints and its guard read it here).
import {ACCOUNT, MAIL} from './account.js';
import {HOSTED} from './hosted.js';
import {FORMS} from './forms.js';
import {PHONE} from './phone.js';
import {AI, JOBS, LEARNING} from './search.js';
import {CONNECT} from './connect.js';
import {FEEDBACK, WEBSITE} from './support.js';
import {CI} from './ci.js';
import {OWNER} from './owner.js';
import {WORKERS} from './workers.js';

export {CALLERS, CLASSES} from './row.js';

export const TOPICS = [
  ['account', 'Account and Pro', ACCOUNT], ['mail', 'Mail', MAIL], ['always-on', 'Always on', HOSTED], ['forms', 'Forms on our servers', FORMS], ['phone', 'Phone', PHONE],
  ['ai', 'AI', AI], ['jobs', 'Jobs and employers', JOBS], ['learning', 'Learning', LEARNING], ['connect', 'Gmail, Notion, LinkedIn', CONNECT],
  ['feedback', 'Feedback and reports', FEEDBACK], ['website', 'Website and downloads', WEBSITE], ['ci', 'CI uploads', CI], ['owner', 'Owner', OWNER], ['workers', 'Other Workers', WORKERS],
];

export const ROWS = TOPICS.flatMap(([, , rows]) => rows);
export const keyOf = one => `${one.methods.join(' ')} ${one.path}`;
