// What /privacy and /faq say once scheduled runs on our servers are on (READY_CLOUD): the page files hold today's words between <!--cloud:name--> marks, and the Worker puts these in their place while the switch is on.
// Why (owner, 13 Dec 2026: "let's update the privacy page to match the new reality"; the coordinator: not live before the feature is): words and feature change with one switch, in both directions, never with a merge.
// Every sentence is checked against the code: api/ready-consent.js, ready-erase.js, ready-kept.js, ready-scheduled.js. Guard: test/unit/shared/cloud-words.test.js.
export const WORDS = {
  privacyCv: 'For the job search, your CV file is not sent to our servers. To fill application forms while your computer is off, it is, and only after you agree in the app: see "Applications while your computer is off" below.',
  privacyApply: `<p><b>Applications while your computer is off</b> (optional, part of Always on): before anything is sent, the app asks for your agreement, and we keep its date and the version of the words you agreed to. Without it, none of the data below leaves your computer.</p>
    <ul>
      <li><b>What is sent:</b> your contact details, CV, cover letters, application answers, profile and search settings, and the addresses of the jobs. If you use your own Claude key, that key too.</li>
      <li><b>What we keep of each filled form:</b> a video of the fill, and what <i>Open in my browser</i> needs to show the form filled in your own browser: the page's address, that site's cookies and storage, and the values typed in.</li>
      <li><b>How it is kept:</b> encrypted on the way and when stored, with a separate key for each account. Our server decrypts it to fill the form, and the AI reads it to answer the form's questions. The employer receives what the form sends. None of it is written to a log.</li>
      <li><b>How long:</b> 24 hours at most, then all of it is deleted, the videos, cookies and your Claude key included. The proof that an application was sent (the button pressed and that the form was complete; no CV, letter or answer) waits until your app collects it, 30 days at most.</li>
      <li><b>How to delete it:</b> turn Always on off in Settings and all of it is deleted at once, for every computer on your account.</li>
      <li><b>What stays:</b> the job's number in your app, when we tried to apply and whether it was sent, so that no job is applied to twice; for 30 days also the employer site's name and how each form went.</li>
    </ul>
    <p>LinkedIn jobs are never opened on our servers. Applications are sent only if you turned on Apply for me; otherwise you check each form and press Submit yourself.</p>`,
  faqCv: 'Your CV file is stored on your computer. If you use Always on and agree to let our servers fill application forms while your computer is off, we also keep the CV, letters and answers for those forms, encrypted, for 24 hours at most.',
};
const PAGES = {'/privacy': ['privacyCv', 'privacyApply'], '/faq': ['faqCv']};

/** The page's HTML with the new words in their marks. Throws when a mark is missing: a page that silently kept the old promise would be untrue. Pure. */
export function withCloudWords(pathname, html) {
  for (const name of PAGES[pathname] || []) {
    const from = html.indexOf(`<!--cloud:${name}-->`), end = `<!--/cloud:${name}-->`, to = html.indexOf(end);
    if (from < 0 || to < from) throw new Error(`cloud words: no mark ${name} on ${pathname}`);
    html = html.slice(0, from) + WORDS[name] + html.slice(to + end.length);
  }
  return html;
}

/** The page as the visitor should read it now: unchanged while the switch is off, for any other page, and for an answer without a body. */
export async function cloudPage(request, env, response) {
  const {pathname} = new URL(request.url);
  if (env.READY_CLOUD !== 'on' || !PAGES[pathname] || request.method !== 'GET' || response.status !== 200) return response;
  const headers = new Headers(response.headers);
  for (const name of ['etag', 'last-modified', 'content-length']) headers.delete(name);   // they describe the file, not these words
  return new Response(withCloudWords(pathname, await response.text()), {status: 200, headers});
}
