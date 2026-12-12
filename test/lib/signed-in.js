// What a sign-in answer does in a browser (shared/auth.js signedIn): runs its script on a stand-in `location` and gives where it goes, or throws when it is not the in-between page.
import assert from 'node:assert/strict';
import vm from 'node:vm';

/** The address the page moves to by itself while it loads: no click, no timer. Also checks the way without scripts (refresh 0 and a link) goes to the same place. */
export async function movesTo(response) {
  assert.equal(response.status, 200, 'a redirect would lose the Strict cookie when the link came from another site');
  assert.equal(response.headers.get('Location'), null);
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  assert.equal(response.headers.get('Referrer-Policy'), 'no-referrer');
  const html = await response.text(), went = [];
  const head = html.slice(0, html.indexOf('</head>')), script = head.match(/<script>([\s\S]*?)<\/script>/)?.[1];
  vm.runInNewContext(script, {location: {replace: to => went.push(to)}});   // no setTimeout here: a delayed move would throw
  assert.equal(went.length, 1);
  const plain = went[0].replace(/&/g, '&amp;').replace(/"/g, '&quot;');
  assert.ok(head.includes(`<noscript><meta http-equiv="refresh" content="0;url=${plain}"></noscript>`), head);
  assert.ok(html.includes(`<a href="${plain}">`), html);
  return went[0];
}
