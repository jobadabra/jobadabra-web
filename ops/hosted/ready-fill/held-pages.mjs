// Is each held page still the very page that was filled? For the runner's look at a held form (workers/ready-runner/held.mjs): counts and a time only, never a field's name or value, so it needs no token.
// `opened` is the browser's own time of when the document was made: a page that loaded again has another one. Guard: test/unit/workers/ready-runner/held.test.js.

/** Runs in the page. */
export const COUNT = () => ({opened: Math.round(performance.timeOrigin),
  filled: [...document.querySelectorAll('input:not([type=hidden]):not([type=submit]):not([type=button]),select,textarea')]
    .filter(field => (['checkbox', 'radio'].includes(field.type) ? field.checked : field.type === 'file' ? field.files.length > 0 : String(field.value).trim() !== '')).length});

/** -> [{opened, filled}] in the order the forms were filled; a page that cannot answer counts as another page with nothing in it. */
export const heldPages = held => Promise.all([...(held?.values() || [])].map(page => page.evaluate(COUNT).catch(() => ({opened: 0, filled: 0}))));
