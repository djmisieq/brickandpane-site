// Emails into conversations. The server groups them (thread_id, migration 0078); without it, and in demo mode, replies
// hang under the email they answer (In-Reply-To), the rest by subject and the other side of the conversation.
const subjKey = (s) => String(s || '').toLowerCase().replace(/^\s*((re|fw|fwd|aw|odp|pd|wg)\s*(\[\d+\])?\s*:\s*)+/g, '').replace(/\s+/g, ' ').trim();
// An email without a date (seen once in production) sorts as the oldest instead of stopping the list.
const newest = (a, b) => String(b.sent_at || '').localeCompare(String(a.sent_at || ''));
export function threads(list) {
  if (list.some((m) => m.thread_id)) { // the server grouped them (mailThreads): keep its grouping
    const g = new Map(); list.forEach((m) => { const k = m.thread_id || `id:${m.id}`; g.set(k, [...(g.get(k) || []), m]); });
    return [...g.values()].map((ms) => ms.sort(newest)).sort((a, b) => newest(a[0], b[0]));
  }
  const byMsg = new Map(list.filter((m) => m.message_id).map((m) => [m.message_id, m]));
  const byId = new Map(list.map((m) => [m.id, m]));
  const root = (m, seen = new Set()) => { const up = m.in_reply_to && (byMsg.get(m.in_reply_to) || byId.get(m.in_reply_to)); if (!up || seen.has(up.id)) return m; seen.add(up.id); return root(up, seen); };
  const groups = new Map();
  const party = (m) => String((m.direction === 'out' ? (m.to_addrs || [])[0] : m.from_addr) || '').toLowerCase();
  list.forEach((m) => { const r = root(m); const k = subjKey(r.subject) ? `${subjKey(r.subject)}|${party(r)}` : `id:${r.id}`; groups.set(k, [...(groups.get(k) || []), m]); });
  return [...groups.values()].map((ms) => ms.sort(newest)).sort((a, b) => newest(a[0], b[0]));
}
