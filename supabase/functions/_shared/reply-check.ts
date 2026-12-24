// Before an answer goes out (migration 0084, BP-R4-04): is a colleague writing in the same conversation, or did
// somebody answer it after this reply was opened. Asked on the server at the moment of sending; the person may send
// anyway. A check that fails is said, never taken for "nobody".
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export type Conflict = { writing: string[]; answered: { name: string; at: string } | null; unchecked?: true };

// deno-lint-ignore no-explicit-any
export async function replyConflict(db: any, b: { reply_to?: string | null; known?: unknown; check_reply?: unknown; send_anyway?: unknown }, uid: string): Promise<Conflict | null> {
  // An older page in somebody's browser asks for no check: it could not show the question.
  if (!b.reply_to || b.check_reply !== true || b.send_anyway === true) return null;
  const known = (Array.isArray(b.known) ? b.known : []).filter((x): x is string => typeof x === 'string' && UUID.test(x)).slice(0, 500);
  const { data, error } = await db.rpc('mail_reply_check', { mid: b.reply_to, known, who: uid });
  if (error || !data) return { writing: [], answered: null, unchecked: true };
  const writing = (Array.isArray(data.writing) ? data.writing : []).map(String);
  const answered = data.answered?.at ? { name: String(data.answered.name ?? ''), at: String(data.answered.at) } : null;
  return writing.length || answered ? { writing, answered } : null;
}
