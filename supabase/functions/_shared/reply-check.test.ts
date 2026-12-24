// Run: deno test supabase/functions/_shared/reply-check.test.ts
import { deepStrictEqual as assertEquals } from 'node:assert/strict';
import { replyConflict } from './reply-check.ts';
const ID = '11111111-1111-4111-8111-111111111111', ME = '22222222-2222-4222-8222-222222222222';
// deno-lint-ignore no-explicit-any
const db = (res: any, calls: any[] = []) => ({ calls, rpc: (n: string, a: unknown) => { calls.push([n, a]); return Promise.resolve(res); } });

Deno.test('reply check: a colleague writing or an answer in the meantime stops the first send', async () => {
  const d = db({ data: { writing: ['Kate'], answered: { name: 'Chris', at: '2026-06-01T10:00:00Z' } }, error: null });
  assertEquals(await replyConflict(d, { reply_to: ID, known: [ID, 'x', 5], check_reply: true }, ME), { writing: ['Kate'], answered: { name: 'Chris', at: '2026-06-01T10:00:00Z' } });
  assertEquals(d.calls, [['mail_reply_check', { mid: ID, known: [ID], who: ME }]]);
});
Deno.test('reply check: nobody, a new email, a second press and an older page go straight through', async () => {
  const free = db({ data: { writing: [], answered: null }, error: null }), busy = db({ data: { writing: ['Kate'], answered: null }, error: null });
  assertEquals(await replyConflict(free, { reply_to: ID, check_reply: true }, ME), null);
  assertEquals(await replyConflict(busy, { reply_to: null, check_reply: true }, ME), null);
  assertEquals(await replyConflict(busy, { reply_to: ID, check_reply: true, send_anyway: true }, ME), null);
  assertEquals(await replyConflict(busy, { reply_to: ID }, ME), null);
  assertEquals(busy.calls.length, 0);
});
Deno.test('reply check: a failed check is said, not taken for nobody', async () => {
  assertEquals(await replyConflict(db({ data: null, error: { message: 'down' } }), { reply_to: ID, check_reply: true }, ME), { writing: [], answered: null, unchecked: true });
});
