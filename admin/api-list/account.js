import {row} from './row.js';
import {answer, list, number, object, text} from '../../shared/shape.js';

const F = file => (fn, takes, out, on) => ({file, fn, in: takes, out, on});
const mail = F('api/account-email.js'), signin = F('api/pro-signin.js');

export const ACCOUNT = [
  row('GET PUT', '/api/account/email', 'app', 'desktop', ["Reads or saves the person's e-mail address and which mails they want.", {GET: 'Reads the saved e-mail address and which mails are wanted.', PUT: 'Saves the e-mail address and which mails are wanted.'}], mail('address', 'email, language?, releases?, tips?, jobdigest?, cadence?', 'email, confirmed, releases, tips, jobdigest, newsAnswered, serviceOff, cadence, plan, sending')),
  row('PUT', '/api/account/language', 'app', 'desktop', 'Saves the language our mails are written in.', mail('language', 'language', 'language')),
  row('POST', '/api/account/email/resend', 'app', 'desktop', 'Sends the confirm-your-address mail again.', mail('resend', 'language?', 'ok, error?')),
  row('POST', '/api/account/email/join', 'app', 'desktop', 'Mails a code to an address another computer already uses.', signin('joinStart', 'email, language?', 'ok, minutes')),
  row('POST', '/api/account/email/join/verify', 'app', 'desktop', "The code gives this computer that address's mail.", signin('joinVerify', 'email, code, ask?, stop?, profile?, computer?', 'ok, installs? (to choose from)')),
  row('GET POST', '/confirm', 'public', 'email', ['The page where a person confirms their e-mail address.', {GET: 'The page that asks a person to confirm their e-mail address.', POST: 'Confirms the e-mail address.'}], mail('confirm', 'a, t (from the mail link)', 'a web page')),
  row('GET', '/api/trial/status', 'app', 'desktop engine', 'Where the free trial stands: days, applications, ended or not.', {file: 'shared/trial.js', fn: 'status', in: 'applied, first, own_ai?, claim?', out: 'pro, licensed, first, ended, notify, ownAi'}),
  row('GET', '/api/pro/status', 'app', 'desktop', 'The plan, the AI credit left and the offers to show.', {file: 'shared/pro.js', fn: 'status', out: 'plan, package, creditPercent, warn, devices, offers', on: 'PRO_PLAN'}),
  row('POST', '/api/pro/checkout', 'app', 'desktop', 'Makes a payment page for Pro or a credit top-up.', {file: 'api/pro-pay.js', fn: 'checkout', in: 'kind', out: 'url', on: 'PRO_PLAN'}),
  row('POST', '/api/pro/redeem', 'app', 'desktop', 'Turns a promo or credit code into Pro or AI credit.', {file: 'shared/promo.js', fn: 'redeem', in: 'code', out: 'ok, already?, credit?', on: 'PRO_PLAN'}),
  row('POST', '/api/pro/signin/start', 'app', 'desktop', '"I have Pro": mails a code to the buyer\'s address.', signin('start', 'email, language?', 'ok, minutes', 'PRO_PLAN')),
  row('POST', '/api/pro/signin/verify', 'app', 'desktop', 'The code adds this computer to the Pro account.', signin('verify', 'email, code, remove?', 'ok, devices?', 'PRO_PLAN')),
  row('POST', '/api/pro/webhook', 'webhook', 'provider', 'The payment provider tells us about a payment or a refund.', {file: 'api/pro-pay.js', fn: 'webhook', in: "the provider's event", out: 'ok, replay?', on: 'PRO_PLAN'}),
  row('POST', '/api/device/start', 'app', 'desktop iphone', 'Mails the code that signs a device in to its account.', {file: 'api/device.js', fn: 'device', in: 'email, language?', out: 'ok, minutes, ask', on: 'DEVICE_SIGNIN',
    shape: {POST: {in: object({email: text, language: text}, ['email']), out: answer({minutes: number, ask: text})}}}),
  row('POST', '/api/device/verify', 'app', 'desktop iphone', 'The code gives the device its own credential.', {file: 'api/device.js', fn: 'device', in: 'email, code, ask, kind, name', out: 'ok, token, device, account', on: 'DEVICE_SIGNIN',
    shape: {POST: {in: object({email: text, code: text, ask: text, kind: text, name: text}), out: answer({token: text, device: text, account: text})}}}),
  row('GET DELETE', '/api/device', 'app', 'desktop iphone', ['The devices signed in to the account.', {GET: 'Lists the signed-in devices.', DELETE: 'Signs one device out.'}], {file: 'api/device.js', fn: 'device', in: 'id', out: 'ok, devices', on: 'DEVICE_SIGNIN',
    shape: {GET: {out: answer({devices: list(object({id: text, kind: text, name: text, added: text, seen: text, this: {type: 'boolean'}}))})}, DELETE: {in: object({id: text}), out: answer({})}}}),
  row('POST', '/api/store/sync', 'app', 'desktop', "The account's copy on our servers: sends a computer's changes, gets what changed, or deletes it all.", {file: 'api/store-sync.js', fn: 'sync', in: 'ops?, since?, erase?, withdraw?', out: 'results, changes, rev, more', on: 'STORE', shape: {POST: {in: object({ops: list({type: 'object'}), since: number, erase: {type: 'boolean'}}, []), out: answer({results: list(object({opId: text, status: text, why: text, id: text, rev: number, kept: list(text)}, ['status'])), changes: list(object({table: text, id: text, rev: number})), rev: number, more: {type: 'boolean'}, files: number, removed: number}, [])}}}),
  row('GET', '/api/phone/store', 'phone', 'iphone', "Focus, Jobs and Applying from the account's copy, for an allowed iPhone.", {file: 'api/store-phone.js', fn: 'phoneStore', in: 'after?', out: 'rev, full, made, language, items', on: 'STORE and PHONE_COPY',
    shape: {GET: {out: answer({rev: text, full: {type: 'boolean'}, made: text, language: text, items: list(object({list: text, id: text, order: number}))})}}}),
  row('POST', '/api/phone/act', 'phone', 'iphone', "An allowed iPhone's Save, Dismiss or Done, written into the account's database once it has moved there.", {file: 'api/store-phone.js', fn: 'phoneStore', in: 'opId, job, what', out: 'rev', on: 'STORE and PHONE_COPY',
    shape: {POST: {in: object({opId: text, job: text, what: text}), out: answer({rev: number})}}}),
  row('GET', '/api/store/focus', 'phone', 'iphone', "Focus worked out from the account's records, for an allowed iPhone.", {file: 'api/store-phone.js', fn: 'phoneStore', in: 'tz?', out: 'rev, items', on: 'STORE and PHONE_COPY',
    shape: {GET: {out: answer({rev: text, items: list(object({kind: text, title: text, company: text, line: text, due: text, tone: text, button: text, link: text, job: text, app: text}))})}}}),
  row('PUT', '/api/app/phone/store', 'app', 'desktop', "Gives a connected iPhone the account's lists, or takes them back.", {file: 'api/store-phone.js', fn: 'phoneStore', in: 'id, allow, store?', out: 'ok', on: 'STORE and PHONE_COPY',
    shape: {PUT: {in: object({id: text, allow: {type: 'boolean'}, store: text}, ['id', 'allow']), out: answer({})}}}),
  row('GET PUT DELETE', '/api/store/consent', 'app', 'desktop', ["The person's yes to the account's copy.", {GET: 'Reads which yes stands.', PUT: 'Records a yes to the words shown.', DELETE: 'Takes a yes back and removes what was kept on it.'}], {file: 'api/store-consent.js', fn: 'consent', in: 'kind, version', out: 'store | agreedAt', on: 'STORE (taking back works while off)',
    shape: {GET: {out: answer({store: object({open: {type: 'boolean'}, version: number, agreed: {type: 'boolean'}, agreedAt: text})})}, PUT: {in: object({kind: text, version: number}), out: answer({agreedAt: text})}, DELETE: {in: object({kind: text}), out: answer({})}}}),
  row('POST', '/api/store/file', 'app', 'desktop', "Keeps, sends back or deletes a file of the account's copy (a CV, a letter).", {file: 'api/store-file.js', fn: 'file', in: 'form {app?, name, file, store?, base?} | action, id, store?, base?', out: 'store, id, rev, size | the file', on: 'STORE',
    shape: {POST: {in: object({action: text, id: text, store: text, base: number}, []), out: answer({store: text, id: text, rev: number, size: number}, [])}}}),
  row('POST', '/api/store/takeover', 'app', 'desktop', "Moves the account's copy to this computer (the writer that entered the restore code), and mails the person.", {file: 'api/store-takeover.js', fn: 'takeoverStore', out: 'ok, store',
    shape: {POST: {out: answer({store: text})}}}),
];

export const MAIL = [
  row('POST', '/api/notify/email', 'app', 'desktop engine', 'Sends a message of the app (matches, activity, test) as e-mail, or holds it for the digest.', mail('notify', 'subject, html, kind?, mail?, presses?, buttons?, language?, part?', 'ok, reason?')),
  row('PUT DELETE', '/api/notify/daily', 'app', 'desktop', ['Leaves the newest list of what waits, for the one daily message.', {PUT: 'Leaves the newest list of what waits, for the one daily message.', DELETE: 'Removes the list left for the daily message.'}], {file: 'api/daily.js', fn: 'list', in: 'parts, tz, cameAt', out: 'ok, sentAt'}),
  row('GET POST', '/api/mail/choices', 'app', 'desktop engine', ["Reads or sets the person's choice for each mail of the app.", {GET: 'Reads the person\'s choice for each mail of the app.', POST: 'Sets the person\'s choice for one mail of the app.'}], {file: 'api/mail-choices.js', fn: 'choices', in: 'mail, on', out: 'rows, news'}),
  row('GET', '/api/mail/presses', 'app', 'desktop', 'The Done / Dismiss buttons pressed in mails, for the app to save.', {file: 'api/mail-press.js', fn: 'presses', out: 'presses [{id, what, page, at}]'}),
  row('POST', '/api/mail/presses/applied', 'app', 'desktop', 'The app says which presses it has saved.', {file: 'api/mail-press.js', fn: 'presses', in: 'ids', out: 'ok'}),
  row('GET POST', '/act/{token}/{action}', 'public', 'email', ['A Done / Dismiss button in a mail: asks first, then keeps the press.', {GET: 'The page a Done / Dismiss button in a mail opens; it asks first.', POST: 'Keeps the Done / Dismiss press.'}], {file: 'api/mail-press.js', fn: 'act', in: 'from the mail link', out: 'a web page'}),
  row('GET POST', '/email-settings', 'public', 'email', ['The e-mail settings page reached from a mail.', {GET: 'Shows the e-mail settings page reached from a mail.', POST: 'Saves the settings chosen on that page.'}], {file: 'api/mail-settings.js', fn: 'settings', in: 'a, t (from the mail link), form fields', out: 'a web page', on: 'MARKETING_MAIL (news boxes)'}),
  row('GET POST', '/unsubscribe', 'public', 'email', ['One-click unsubscribe from a mail list.', {GET: 'Asks whether to stop a mail list.', POST: 'Stops the mail list (also one-click unsubscribe).'}], {file: 'api/mail-unsub.js', fn: 'unsubscribe', in: 'a, l, t (from the mail link)', out: 'a web page'}),
  row('GET POST', '/keep-searching', 'public', 'email', ['"Keep searching" button of the mails about an app not opened for a while.', {GET: 'Asks whether to keep searching, from the mail about an app not opened for a while.', POST: 'Keeps the search going.'}], {file: 'shared/hosted-away.js', fn: 'keepSearching', in: 'a, t (from the mail link)', out: 'a web page'}),
];
