// Why a fill on our servers left each required field empty, as codes only: "<why>:<kind>", so an unfinished form can be fixed without knowing what it asked or what its person holds (30 Dec 2026).
// Never a question's text, an answer or an employer: anything off these two lists is dropped, so nothing else can be stored. Beside the job's counts, gone with them. Guard: test/unit/api/ready/ready-gaps.test.js.
export const WHY = ['no_saved_answer', 'no_saved_detail', 'no_file', 'password', 'consent', 'written', 'sensitive', 'needs_confirm', 'no_ai_answer', 'not_read', 'rows_differ', 'not_taken', 'real_click', 'answered_no', 'other'];
export const KINDS = ['text', 'choice', 'tick', 'file'];
const MOST = 12;

/** The codes out of what a server reports, one for each empty field (at most 12) -> their JSON, or null when there is none. */
export function gapsOf(given) {
  const codes = (Array.isArray(given) ? given : []).slice(0, MOST).filter(code => {
    const [why, kind, ...more] = typeof code === 'string' ? code.split(':') : [];
    return !more.length && WHY.includes(why) && KINDS.includes(kind);
  });
  return codes.length ? JSON.stringify(codes) : null;
}
