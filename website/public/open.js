// Emails use HTTPS; only these fixed destinations can be passed to the desktop app.
// Why (5 Nov 2026, owner): an app without the jobadabra:// scheme ignores the link and the page just sat there. If the browser neither lost focus nor hid the page within 2 s, nothing opened: say so.
const asked = new URLSearchParams(location.search).get('view');
const view = ['sessions', 'interviews', 'activity'].includes(asked) ? asked : 'jobs';   // interviews: the Monday report's "One thing you haven't tried" line (jobadabra [fd]); activity: the daily mail's "Full report" (Recent activity)
const link = document.getElementById('open-app');
const fallback = document.getElementById('open-fallback');
let handedOver = false;
const away = () => { handedOver = true; };
window.addEventListener('blur', away);
window.addEventListener('pagehide', away);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') away(); });
// One job or e-mail of a mail's list, by the app's own opaque id; anything else opens the page alone. It only opens: nothing is saved or sent.
const item = new URLSearchParams(location.search).get('item') || '';
link.href = `jobadabra://${view}${view === 'jobs' && /^[0-9a-f]{16}(?:[0-9a-f]{16})?$/.test(item) ? `/${item}` : ''}`;
location.href = link.href;
setTimeout(() => { if (!handedOver) fallback.hidden = false; }, 2000);
