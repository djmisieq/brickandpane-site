// The live store against a server that lives in the page (26.12.2026): slow answers, lost connections, two people at once.
// No request leaves the computer. `fake.log` lists every request, `fake.on(what)` may delay or fail it, `fake.tables` are the rows.
export async function fakeLive(page, { emails = 12, projects = 3, filed = 0 } = {}) {
  await page.route((u) => !/^(127\.0\.0\.1|localhost)$/.test(u.hostname) && u.protocol.startsWith('http'), (r) => r.abort());
  await page.route('**/js/portal/config.js', (r) => r.fulfill({ contentType: 'text/javascript', body: "export const SUPABASE_URL = 'https://fake.test'; export const SUPABASE_ANON_KEY = 'x';" }));
  await page.route('**/js/vendor/supabase-js-*.js', (r) => r.fulfill({ contentType: 'text/javascript', body: `(${serve})(${JSON.stringify({ emails, projects, filed })});` }));
}

function serve({ emails, projects, filed }) {
  const ago = (h) => new Date(Date.now() - h * 3600e3).toISOString(), box = 'contact@brickandpane.co.uk', me = 'u1';
  const tables = {
    profiles: [{ id: me, role: 'staff', lang: document.documentElement.lang === 'pl' ? 'pl' : 'en', full_name: 'Test Owner', email: box, created_at: ago(999) }, { id: 'u2', role: 'staff', lang: 'en', full_name: 'Kate Example', email: 'kate@brickandpane.co.uk', created_at: ago(999) }],
    projects: Array.from({ length: projects }, (_, i) => ({ id: `p${i}`, ref: `BP-2026-00${i}`, name: `House ${i}`, status: 'enquiry', stage: 1, client_email: `person${i}@home.example`, client_name: `Person ${i}`, created_at: ago(500), updated_at: ago(5), archived: false })),
    mail_messages: Array.from({ length: emails }, (_, i) => ({ id: `m${i}`, account: box, folder: 'INBOX', direction: 'in', from_addr: `person${i}@home.example`, from_name: `Person ${i}`, to_addrs: [box], cc_addrs: [], subject: `Doors ${i}`, body_text: `Good morning, letter ${i}`, attachments: [], message_id: `<m${i}@t>`, sent_at: ago(i + 1), created_at: ago(i + 1), project_id: i < filed ? 'p0' : null, dismissed: false, archived_at: null, assignee_id: null, handled_at: null, handled_by: null, spam_at: null, ball: 'us' })),
    mail_accounts: [{ id: 'a1', address: box, active: true, last_sync_at: ago(0), last_ok_at: ago(0) }],
    notifications: [], tasks: [], mail_contacts: [], people: [], companies: [], contact_requests: [], mail_drafts: [], mail_reads: [],
  };
  const log = [], drop = { message: 'TypeError: Failed to fetch' };
  const threadOf = (m) => m.thread_id || `t-${m.id}`;
  let uid = me, tell = () => {}; const heard = [];
  const fake = window.fake = { tables, log, on: null, offline: false, drop, session: true, authError: null,
    say(table) { heard.filter((h) => h.table === table).forEach((h) => h.cb({})); },
    signInAs(id) { uid = id; fake.session = true; tell('SIGNED_IN', session()); },
    signOut() { fake.session = false; tell('SIGNED_OUT', null); } };
  const answer = async (what, work) => {
    log.push(what);
    const said = fake.on ? await fake.on(what) : null;
    await new Promise((r) => setTimeout(r, 1));
    if (fake.offline) return { data: null, error: drop, count: null };
    if (said?.error) return { data: null, error: said.error, count: null };
    const out = work();
    return said?.lost ? { data: null, error: drop, count: null } : out; // the server did it, the answer never came back
  };
  const from = (name) => {
    let op = 'select', values = null, one = 0, opt = {}, ignoreDuplicates = false, back = false, max = 1e9, first = 0; const tests = [], q = {};
    const run = () => answer({ kind: op, name, values, ids: tests.ids || null }, () => {
      const all = (tables[name] ||= []), hit = all.filter((r) => tests.every((t) => t(r)));
      let rows = hit;
      if (op === 'insert' || op === 'upsert') {
        rows = [];
        for (const value of [].concat(values)) {
          if (ignoreDuplicates && all.some((row) => row.id === value.id)) continue;
          const row = { id: `${name}-${all.length + 1}`, created_at: new Date().toISOString(), ...(name === 'tasks' ? { created_by: uid } : {}), ...value };
          rows.push(row);
          all.push(row);
        }
      }
      if (op === 'update') hit.forEach((r) => Object.assign(r, values));
      if (op === 'delete') tables[name] = all.filter((r) => !hit.includes(r));
      if (op !== 'select' && !back) return { data: null, error: null, count: null };
      const n = rows.length; rows = structuredClone(rows.slice(first, first + max));
      if (one) return rows.length ? { data: rows[0], error: null, count: n } : { data: null, error: one === 2 ? { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned' } : null, count: n };
      return { data: opt.head ? null : rows, error: null, count: n };
    });
    const where = (f) => { tests.push(f); return q; };
    Object.assign(q, {
      select(_, o = {}) { if (op !== 'select') back = true; opt = o; return q; },
      insert(v) { op = 'insert'; values = v; return q; }, upsert(v, options = {}) { op = 'upsert'; values = v; ignoreDuplicates = !!options.ignoreDuplicates; return q; }, update(v) { op = 'update'; values = v; return q; }, delete() { op = 'delete'; return q; },
      eq: (k, v) => where((r) => r[k] === v || r[k] === undefined), neq: (k, v) => where((r) => r[k] !== v),
      in: (k, v) => { if (k === 'id') tests.ids = v; return where((r) => v.includes(r[k])); }, is: (k, v) => where((r) => (r[k] ?? null) === v),
      limit(n) { max = n; return q; }, range(a, b) { first = a; max = b - a + 1; return q; }, maybeSingle() { one = 1; return q; }, single() { one = 2; return q; },
      then: (a, b) => run().then(a, b),
    });
    ['not', 'or', 'order', 'gte', 'lte', 'gt', 'lt', 'ilike', 'like', 'contains', 'overlaps', 'filter', 'match', 'abortSignal', 'returns'].forEach((k) => { q[k] = () => q; });
    return q;
  };
  const rpcs = {
    my_mail_boxes: () => [box],
    mail_boxes_visible: () => [{ address: box, mode: 'all', last_run_at: ago(0) }],
    sync_health: () => [{ address: box, enabled: true, mode: 'all', last_ok_at: ago(0), checked_at: ago(0), sampled_at: ago(0) }],
    mail_drafts_mine: () => tables.mail_drafts,
    mail_draft_save: ({ draft, body, ver, writers }) => { const old = tables.mail_drafts.find((d) => d.id === draft), row = { id: draft, data: body, version: ver, writer: [].concat(writers).at(-1), updated_at: new Date().toISOString() }; if (old) Object.assign(old, row); else tables.mail_drafts.push(row); return { saved: true }; },
    mail_draft_remove: ({ draft }) => { tables.mail_drafts = tables.mail_drafts.filter((d) => d.id !== draft); return { removed: true }; },
    mail_list: () => tables.mail_messages.filter((m) => !m.spam_at).map(({ ball, ...m }) => ({ ...m, projects: m.project_id ? [m.project_id] : [], manual_project: m.project_id })),
    mail_extras: ({ ids }) => ids.map((id) => { const m = tables.mail_messages.find((x) => x.id === id) || { id }; return { id, handled_at: m.handled_at, handled_by: m.handled_by, assignee_id: m.assignee_id, archived_at: m.archived_at, spam_at: m.spam_at, readers: tables.mail_reads.filter((r) => r.message_id === id).map((r) => r.user_id), boxes: [{ account: box, folder: 'INBOX' }], state: { message_id: id, thread_id: threadOf(m), ball: m.handled_at || m.archived_at ? 'none' : m.ball, reason: 'new', remind_at: null } }; }),
    file_mail_conversation: ({ mid, pid, prior }) => {
      const anchor = tables.mail_messages.find((m) => m.id === mid);
      const members = tables.mail_messages.filter((m) => threadOf(m) === threadOf(anchor) && !m.dismissed && !m.spam_at);
      if (prior) {
        prior.forEach((row) => Object.assign(members.find((m) => m.id === row.id), row));
        return [];
      }
      const saved = members.map((m) => ({ id: m.id, project_id: m.project_id || null, auto_off: !!m.auto_off }));
      members.forEach((m) => Object.assign(m, { project_id: pid, auto_off: pid === null }));
      return saved;
    },
    mark_mail_read: ({ ids, on_off }) => { tables.mail_reads = tables.mail_reads.filter((r) => !ids.includes(r.message_id)); if (on_off) ids.forEach((id) => tables.mail_reads.push({ message_id: id, user_id: uid })); return null; },
  };
  const rpc = (name, args = {}) => { let a = 0, z = 1e9; const run = () => answer({ kind: 'rpc', name, args, ids: args.ids || null }, () => { const d = rpcs[name] ? rpcs[name](args) : null; return { data: Array.isArray(d) ? structuredClone(d.slice(a, z)) : d, error: null }; }); const q = { range(x, y) { a = x; z = y + 1; return q; }, single: () => q, maybeSingle: () => q, then: (ok, no) => run().then(ok, no) }; return q; };
  const user = () => ({ id: uid, email: box, user_metadata: { lang: 'en' }, created_at: ago(999) });
  const session = () => (fake.session && !fake.authError ? { user: user(), access_token: 'x' } : null);
  const channel = { on(_, how, cb) { heard.push({ table: how.table, cb }); return channel; }, subscribe(cb) { fake.channel = cb; setTimeout(() => cb?.('SUBSCRIBED'), 5); return channel; } };
  self.supabase = { createClient: () => ({
    from, rpc, channel: () => channel, removeChannel: async () => {},
    auth: { onAuthStateChange(cb) { tell = cb; setTimeout(() => cb('INITIAL_SESSION', session()), 0); return { data: { subscription: { unsubscribe() {} } } }; },
      getUser: () => answer({ kind: 'auth', name: 'getUser' }, () => ({ data: { user: session()?.user ?? null }, error: null })), getSession: async () => ({ data: { session: session() }, error: fake.authError }), updateUser: async () => ({ error: null }), signOut: async () => { fake.signOut(); return { error: null }; } },
    functions: { invoke: (name, o = {}) => answer({ kind: 'fn', name, args: o.body }, () => ({ data: name === 'mail-send' && o.body?.action === 'signature-preview' ? { signature: '<div>Kind regards, Test team</div>' } : { ok: true }, error: null })) },
    storage: { from: () => ({ createSignedUrl: async () => ({ data: { signedUrl: '#' } }), upload: async () => ({ error: null }), download: async () => ({ data: new Blob([]) }) }) },
  }) };
}
