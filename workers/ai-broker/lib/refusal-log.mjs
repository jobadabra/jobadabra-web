// What the broker keeps of a failed Codex call: both ends of its error text, and for a 403 from chatgpt.com the three facts that say who refused.
// Why (31 Dec 2026): four alerts were ChatGPT's "403 Forbidden"; only the first 200 characters of the error were kept, so what Codex did next, and why ChatGPT refused, could not be read.

/** `text` cut to `max` characters, keeping its start (the failure's code, "[killed after") and its END (what finally stopped it). */
export const bothEnds = (text, max, head = 70) => (text.length <= max ? text : `${text.slice(0, head)} … ${text.slice(-(max - head - 3))}`);

/** Logs one line for a 403 from chatgpt.com: the status, cf-ray and cf-mitigated only. Never a request header, a cookie, a body or an account. -> the reply, unchanged. */
export function noteRefusal(host, reply) {
  const header = name => reply.headers.get(name)?.slice(0, 64) ?? null;
  if (host === 'chatgpt.com' && reply.status === 403) console.log(JSON.stringify({chatgptRefused: 403, cfRay: header('cf-ray'), cfMitigated: header('cf-mitigated')}));
  return reply;
}
