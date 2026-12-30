// What /privacy and /faq say once scheduled runs on our servers are on (READY_CLOUD): the page files hold today's words between <!--cloud:name--> marks, and the Worker puts these in their place while the switch is on. READY_PHONE_TELEGRAM does the same for the one sentence saying where a form's link goes.
// Why (owner, 13 Dec 2026: "let's update the privacy page to match the new reality"; the coordinator: not live before the feature is): words and feature change with one switch, in both directions, never with a merge.
// Every sentence is checked against the code: api/ready-consent.js, ready-erase.js, ready-kept.js, ready-scheduled.js. Guard: test/unit/shared/cloud-words.test.js.
import {anyInvited} from './ready-invited.js';

// The questions a fill left empty (api/ready-left.js). Owner, 24 Dec 2026: "Yes, use this text (Recommended)", word by word; the same sentence stands in the page file, for as long as the switch is off.
export const LEFT = "If a form could not be finished, we keep the text of the questions left empty, in the employer's own words and never your answers, for 30 days, so that we can fix the cause. Delete everything removes it at once.";
export const WORDS = {
  privacyPhone: "The link goes only to your own e-mail address and, if you say yes to it in the app, to your own Telegram chat. For Telegram, our server keeps your bot's key and your chat number, encrypted, and uses them only to send this message. They are deleted when you turn this off, turn off Always on, disconnect Telegram or delete everything; they are never written to a log. The message passes through Telegram, which can read it.",
  privacyCv: 'For the job search, your CV file is not sent to our servers. To fill application forms while your computer is off, it is, and only after you agree in the app: see "Applications while your computer is off" below.',
  privacyApply: `<p><b>Applications while your computer is off</b> (optional, part of Always on): before anything is sent, the app asks for your agreement, and we keep its date and the version of the words you agreed to. Without it, none of the data below leaves your computer.</p>
    <ul>
      <li><b>What is sent:</b> your contact details, CV, cover letters, application answers, profile and search settings, and the addresses of the jobs. If you use your own Claude key, that key too.</li>
      <li><b>What we keep of each filled form:</b> a video of the fill, and what <i>Open in my browser</i> needs to show the form filled in your own browser: the page's address, that site's cookies and storage, and the values typed in.</li>
      <li><b>How it is kept:</b> encrypted on the way and when stored, with a separate key for each account. Our server decrypts it to fill the form, and the AI reads it to answer the form's questions. The employer receives what the form sends. None of it is written to a log.</li>
      <li><b>How long:</b> 24 hours at most, then all of it is deleted, the videos, cookies and your Claude key included. The proof that an application was sent (the button pressed and that the form was complete; no CV, letter or answer) waits until your app collects it, 30 days at most.</li>
      <li><b>How to delete it:</b> turn Always on off in Settings and all of it is deleted at once, for every computer on your account.</li>
      <li><b>What stays:</b> the job's number in your app, when we tried to apply and whether it was sent, so that no job is applied to twice; for 30 days also the employer site's name and how each form went. ${LEFT}</li>
    </ul>
    <p>LinkedIn jobs are never opened on our servers. Applications are sent only if you turned on Apply for me; otherwise you check each form and press Submit yourself.</p>`,
  faqCv: 'Your CV file is stored on your computer. If you use Always on and agree to let our servers fill application forms while your computer is off, we also keep the CV, letters and answers for those forms, encrypted, for 24 hours at most.',
};
// An unsent form's 7 more days (READY_HELD_COPY, api/ready-held-copy.js). Owner, 24 Dec 2026: "yes" to these two texts, word by word, to go live only with that switch.
export const COPY = {
  privacyApply: " The one exception is a form you have not sent, if you agreed in the app to keep it longer: your answers, the form's address, and the site's cookies and what it saved in the browser stay 7 more days. Not your CV or letter files, and no video. They are deleted earlier once your computer has them, once the application is confirmed as sent, or when you cancel it.",
  faqCv: ' If you agree to it in the app, your answers in a form you have not sent stay 7 more days.',
};
// Restore from Always on (HOSTED_RESTORE, api/hosted-restore.js). Owner, 30 Dec 2026: "I approve" to the design holding this text, all but its last sentence, which says what the code keeps (hosted_restores, LIST_DAYS): the owner reads it before the switch goes on.
export const RESTORE = '<p><b>Restore from Always on:</b> if you lose your computer, you can restore your profile, search settings and found jobs from Always on with a code we send to your email. Anyone who can read that inbox could do the same. We email you each time it happens. Turning Always on off deletes this data. We keep the date of a restore and which computer it was for 30 days, so that your other computers can tell you.</p>';
const DAY_ENDS = 'the videos, cookies and your Claude key included.';   // the sentence the exception follows
const PAGES = {'/privacy': ['privacyCv', 'privacyApply'], '/faq': ['faqCv']};
// What today's page says of a form opened from a phone, for the page whose paragraph the switch above replaces: with both features on, neither may drop the other's words (the two sentences are the page's own).
const PHONE = ['<p>If you open a form from your phone, a live picture of the page, your answers and what you type travel between our server and your phone over an encrypted connection.', 'A form kept open for you is sent only when you press Send.</p>'];
const MAIL_ONLY = 'The link goes only to your own e-mail address.';
// The iPhone app (jobadabra-phone, api/ready-phone.js appOn). Owner, 24 Dec 2026: "yes" to this text, word by word, to go live only with READY_PHONE_NET.
export const NET = " If you open a form in our iPhone app, the employer's site is reached through your phone's mobile data while the form is open. The site then sees your phone's mobile address, and it counts towards your data plan (at most 200 MB each time you open the form). The app only passes this traffic along: it opens public web addresses only and saves none of it. If you close the form or lose the signal, our server's own connection is used again after two minutes.";
const net = env => env.READY_PHONE === 'on' && env.READY_PHONE_NET === 'on';
const telegram = env => env.READY_PHONE === 'on' && env.READY_PHONE_TELEGRAM === 'on';   // shared/phone-telegram.js telegramOn
const open = env => env.READY_CLOUD === 'on' || anyInvited(env);   // one invited person is enough: the page must be true for them too
const restore = env => env.HOSTED_RESTORE === 'on';
/** Some words of a page follow a switch that is on. */
export const wordsFollow = env => open(env) || restore(env) || telegram(env) || net(env);

/** The page's HTML with the new words in their marks. Throws when a mark is missing: a page that silently kept the old promise would be untrue. Pure. */
export function withCloudWords(pathname, html, env = {READY_CLOUD: 'on'}) {
  const cloud = open(env), link = (telegram(env) ? WORDS.privacyPhone : MAIL_ONLY) + (net(env) ? NET : '');
  const copy = env.READY_HELD_COPY === 'on', apply = copy ? WORDS.privacyApply.replace(DAY_ENDS, said => said + COPY.privacyApply) : WORDS.privacyApply;
  const words = {...WORDS, privacyRestore: restore(env) ? RESTORE : '', faqCv: WORDS.faqCv + (copy ? COPY.faqCv : ''), privacyPhone: link, privacyApply: apply + (env.READY_PHONE === 'on' ? `\n    ${PHONE[0]} ${link} ${PHONE[1]}` : '')};
  let names = cloud ? PAGES[pathname] || [] : pathname === '/privacy' && (telegram(env) || net(env)) ? ['privacyPhone'] : [];
  if (pathname === '/privacy' && wordsFollow(env)) names = [...names, 'privacyRestore'];   // off: its empty marks go
  for (const name of names) {
    const from = html.indexOf(`<!--cloud:${name}-->`), end = `<!--/cloud:${name}-->`, to = html.indexOf(end);
    if (from < 0 || to < from) throw new Error(`cloud words: no mark ${name} on ${pathname}`);
    html = html.slice(0, from) + words[name] + html.slice(to + end.length);
  }
  return html;
}

/** The page as the visitor should read it now: unchanged while the switch is off, for any other page, and for an answer without a body. */
export async function cloudPage(request, env, response) {
  const {pathname} = new URL(request.url);
  if (!wordsFollow(env) || !PAGES[pathname] || request.method !== 'GET' || response.status !== 200) return response;
  const headers = new Headers(response.headers);
  for (const name of ['etag', 'last-modified', 'content-length']) headers.delete(name);   // they describe the file, not these words
  return new Response(withCloudWords(pathname, await response.text(), env), {status: 200, headers});
}
