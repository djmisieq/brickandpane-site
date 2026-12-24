// Demo mode's copy of the "Waiting for us" rules (migration 0078 keeps them on the server). Only store-demo.js uses it.
import { threads } from './mail-threads.js';

const OURS = /@brickandpane\.co\.uk$/i;
const ROBOT = /(^|[._-])(no-?reply|do-?not-?reply|newsletter|news|mailer|postmaster|notifications?|marketing|bounce)([._-]|@)/i;
// Working days without bank holidays: enough for made-up emails.
export const dueAfter = (iso, n) => {
  const d = new Date(iso), off = (x) => !(x.getDay() % 6);
  if (off(d) || d.getHours() >= 17) d.setHours(17, 0, 0, 0); else if (d.getHours() < 9) d.setHours(9, 0, 0, 0);
  for (let left = n; left > 0;) { d.setDate(d.getDate() + 1); if (!off(d)) left -= 1; }
  return d.toISOString();
};

// Spam (0081): who can not be marked, and the emails of a marked sender. A copy of mail_known_sender() and the trigger.
const onProject = (s, m) => !!m.project_id || (s.mailKeywords || []).some((k) => String(m.subject || '').toLowerCase().includes(k.keyword.toLowerCase()));
export function demoKnown(s, a) {
  const list = [...(s.mailContacts || []).map((c) => c.match), ...s.users.map((u) => u.email), ...s.invites.map((i) => i.email), ...(s.requests || []).filter((r) => r.status !== 'spam').map((r) => r.email), ...(s.people || []).map((p) => p.email), ...(s.companies || []).map((c) => c.email)].map((x) => String(x || '').toLowerCase()).filter(Boolean);
  return OURS.test(a) || /^(mailer-daemon|postmaster)@/.test(a) || list.some((x) => x === a || (x.startsWith('@') && a.endsWith(x)))
    || s.mail.some((m) => m.direction === 'out' && [...(m.to_addrs || []), ...(m.cc_addrs || [])].some((x) => x.toLowerCase() === a));
}
export function demoSpam(s, addrs = Object.keys(s.mailSpam || {}), at = new Date().toISOString()) {
  const bad = new Set(addrs.filter((a) => !demoKnown(s, a))), moved = [];
  s.mail.forEach((m) => { if (m.direction === 'in' && !m.dismissed && bad.has(m.from_addr.toLowerCase()) && !onProject(s, m)) { m.dismissed = true; m.spam_at = at; moved.push(m.id); } });
  return moved;
}
export const demoOnProject = onProject;

// The state of every conversation, on each of its emails: { thread_id, ball, reason, ball_since, due_at, closed, snooze_until }.
export function demoStates(s) {
  const supplier = (addrs) => addrs.some((a) => (s.mailContacts || []).some((c) => c.kind === 'supplier' && (a === c.match || (c.match.startsWith('@') && a.endsWith(c.match)))));
  const out = new Map();
  threads(s.mail.map(({ thread_id, ...m }) => m)).forEach((desc) => {
    const id = `t-${desc[desc.length - 1].id}`, put = (s.mailSnooze || {})[id], ask = (s.mailRemind || {})[id];
    const f = [...desc].reverse().filter((m) => !m.dismissed).map((m) => {
      const o = m.direction === 'out', others = (o ? [...m.to_addrs, ...(m.cc_addrs || [])] : [m.from_addr]).map((a) => a.toLowerCase()).filter((a) => !OURS.test(a));
      return { m, o, at: m.sent_at, others, side: supplier(others) ? 'supplier' : 'client', full: o && (!!m.full_reply || m.sent_at < (s.mailQueueFrom || '') || (m.attachments || []).some((a) => !a.inline)) };
    }).filter((x) => x.others.length && (x.o || !ROBOT.test(x.m.from_addr)));
    const later = (x, ok) => f.some((y) => y.at > x.at && y.side === x.side && ok(y));
    const settles = (y) => (y.o ? y.full || y.side === 'supplier' : !!y.m.handled_at);
    const hit = f.find((x) => !x.o && !x.m.handled_at && !later(x, settles));
    const st = { thread_id: id, ball: null, reason: '', ball_since: null, due_at: null, closed: false, snooze_until: null, remind_at: null };
    // "Remind me if there is no answer" (0089): over when the client wrote or we wrote to them again.
    const rem = ask && !f.some((x) => x.side === 'client' && x.at > ask.at) ? ask.until : null;
    if (hit) Object.assign(st, { ball: 'us', ball_since: hit.at, due_at: dueAfter(hit.at, 1), reason: hit.side === 'supplier' ? 'supplier_replied' : later(hit, (y) => y.o) ? 'promised' : 'new' });
    else {
      const last = [...f].reverse().find((x) => (x.o ? x.full || x.side === 'supplier' : x.m.handled_at)) || [...f].reverse().find((x) => x.o);
      if (last && (last.side === 'supplier' || !last.o || rem) && last.m.handled_at) st.closed = true;
      else if (last) {
        Object.assign(st, { ball: last.side, ball_since: last.at, due_at: last.side === 'supplier' ? dueAfter(last.at, 3) : null });
        // The supplier's time is up (0079): ours again since then.
        if (last.side === 'supplier' && last.at >= (s.mailQueueFrom || '') && st.due_at <= new Date().toISOString()) Object.assign(st, { ball: 'us', reason: 'supplier_silent', ball_since: st.due_at, due_at: dueAfter(st.due_at, 1) });
        else if (rem && rem <= new Date().toISOString()) Object.assign(st, { ball: 'us', reason: 'client_silent', ball_since: rem, due_at: dueAfter(rem, 1) });
        st.remind_at = rem;
      }
    }
    if (put && put.until > new Date().toISOString() && !f.some((x) => !x.o && x.at > put.at)) st.snooze_until = put.until;
    desc.forEach((m) => out.set(m.id, st));
  });
  return out;
}
