// Live store backed by Supabase (auth, Postgres with RLS, storage, realtime).
// Business rules (timeline, notifications, permissions) are enforced in the database —
// see supabase/migrations/0001_project_portal.sql. This file only reads and writes.
// supabase-js 2.45.4 comes from js/vendor (a script tag build.mjs adds to the portal pages), not from a CDN.
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';
import { useClient, syncList, leaveAccountList } from '../account-list.js';

const sb = self.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
useClient(sb);
const BUCKET = 'project-files';
// Network failures get one plain, translated message instead of the browser's "Failed to fetch".
const OFFLINE = /failed to fetch|networkerror|load failed|network request failed/i;
const ok = ({ data, error }) => {
  if (error) {
    if (OFFLINE.test(error.message)) throw new Error('We can’t reach the portal right now. Check your connection and try again.', { cause: error });
    throw new Error(error.message);
  }
  return data;
};
// A change to a row that somebody has removed meanwhile changes nothing, and the server says nothing about it: said here.
const there = (rows) => { if (!rows?.length) throw new Error('It is not there any more: somebody has removed it. Nothing was changed.'); };
// Reusing the ID after a lost response leaves the first insert and its notifications alone.
async function insertWithRetryId(table, row, identity) {
  const [saved] = ok(await sb.from(table).upsert(row, { onConflict: 'id', ignoreDuplicates: true }).select('id'));
  if (saved) return saved.id;
  let existing = sb.from(table).select('id').eq('id', row.id);
  for (const [field, value] of Object.entries(identity)) existing = existing.eq(field, value);
  const result = ok(await existing.maybeSingle());
  if (!result) throw new Error('The saved record could not be verified.');
  return result.id;
}
const accountChanged = new Error('Your account changed. Try again in the account that started this action.');
const verifyQueuedAccount = (expected, actual) => { if (expected && expected !== actual) throw accountChanged; };
// Whole tables read once and shared (BP-R4-54: people and companies were read four times for one project page).
// The live channel forgets them when they change; a minute at most otherwise.
const memo = new Map();
const cached = (key, ms, read) => { const hit = memo.get(key); if (hit && Date.now() - hit.at < ms) return hit.p.then((x) => (Array.isArray(x) ? x.slice() : x)); const p = read(); memo.set(key, { at: Date.now(), p }); p.catch(() => memo.delete(key)); return p.then((x) => (Array.isArray(x) ? x.slice() : x)); };
const forget = (...keys) => keys.forEach((k) => memo.delete(k));
const listeners = new Set();
let gen = 0; // counts the changes, here and from the server: an answer from before a change is not shared after it
const emit = () => { gen += 1; listeners.forEach((cb) => cb()); };
// Who is writing a reply (0084): its own listeners, so a colleague's open reply never redraws the page.
const penListeners = new Set();
let channel = null, dropped = false;

const subscribe = () => {
  if (channel) return;
  channel = sb.channel('portal');
  // The CRM tables too (migrations 0049/0050), so a second person sees links, tasks, bookings and notes change.
  // approvals too (0074, BP-R4-11: a client's "Ask for changes" reached the quote page only after a reload).
  ['projects', 'stage_events', 'documents', 'messages', 'notifications', 'changes', 'payments', 'project_members', 'tasks', 'project_companies', 'project_people', 'project_internal', 'supplier_quotes', 'project_bookings', 'contact_requests', 'mail_messages', 'openings', 'approvals', 'project_owners', 'mail_threads', 'project_decisions'].forEach((table) =>
    channel.on('postgres_changes', { event: '*', schema: 'public', table }, emit));
  // A channel that drops (sleep, network, token refresh) comes back by itself (BP-R4-43/44).
  channel.on('postgres_changes', { event: '*', schema: 'public', table: 'people' }, () => forget('people'));
  channel.on('postgres_changes', { event: '*', schema: 'public', table: 'mail_replying' }, () => { shared.delete('listMailReplying []'); penListeners.forEach((cb) => cb()); });
  channel.on('postgres_changes', { event: '*', schema: 'public', table: 'companies' }, () => forget('companies'));
  channel.subscribe((status) => {
    // Back after a break: whatever changed in the meantime was not announced, so the page reads it now.
    if (status === 'SUBSCRIBED') { if (dropped) { dropped = false; emit(); } return; }
    if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') { const c = channel; channel = null; dropped = true; sb.removeChannel(c).catch(() => {}); setTimeout(subscribe, 3000); }
  });
  watchNotes();
};
// A safety net under the live channel (BP-R4-43/44): every 15 s, and on coming back to the tab, a cheap look at the
// bell; when it changed, the page redraws. A missed live event costs at most 15 s, not a reload.
let noteSig = null, noteTimer = null, awayAt = 0;
const opened = Date.now();
const noteCheck = async () => {
  if (document.hidden || !listeners.size) return;
  try {
    const { data: { session } } = await sb.auth.getSession(); const uid = session?.user?.id; if (!uid) return;
    // The newest email too: one from a stranger rings no bell (a client's account simply gets no row).
    const [{ data, count }, { data: mail }] = await Promise.all([
      sb.from('notifications').select('id, read_at, created_at', { count: 'exact' }).eq('user_id', uid).is('read_at', null).order('created_at', { ascending: false }).limit(1),
      sb.from('mail_messages').select('id, created_at').order('created_at', { ascending: false }).limit(1),
    ]);
    const sig = `${count}|${data?.[0]?.id || ''}|${mail?.[0]?.id || ''}`;
    // The first look comes after the screen has been read: only what is newer than that is news.
    if (noteSig !== null ? sig !== noteSig : [data?.[0], mail?.[0]].some((x) => Date.parse(x?.created_at) > opened)) emit();
    noteSig = sig;
  } catch { /* offline: the banner says so */ }
};
const watchNotes = () => {
  if (noteTimer) return;
  noteTimer = setInterval(noteCheck, 15000); setTimeout(noteCheck, 5000); // not among the questions of the first screen
  // Back in the tab: after a real break everything is read again (a sleeping phone hears nothing), after a glance elsewhere only when the bell changed.
  document.addEventListener('visibilitychange', () => { if (document.hidden) { awayAt = Date.now(); return; } if (noteSig !== null && Date.now() - awayAt > 60e3) noteSig = `${noteSig}~`; noteCheck(); });
};
// UX audit 27.11.2026: the signed-in user comes from the local session (no request per redraw); the first read of
// a page load still asks the server once, so a revoked session is noticed. Data access is checked by RLS either way.
let checked = false, meCache = null, meAsked = null;
// "We could not ask" is not "signed out": without a connection an old key cannot be renewed, and the library then answers
// with nobody. Taken for a sign-out, that sent people to the sign-in page in the middle of a letter (26.12.2026).
const asked = (error) => { if (error && (error.name === 'AuthRetryableFetchError' || OFFLINE.test(error.message))) ok({ error: { message: 'Failed to fetch' } }); };
const authUser = async () => {
  if (!checked) { const r = await sb.auth.getUser(); asked(r.error); checked = true; return r; }
  const { data: { session }, error } = await sb.auth.getSession(); if (!session) asked(error);
  return { data: { user: session?.user ?? null } };
};
// Only another person, or nobody, is news to the screen. The library also speaks when the page starts, when it renews the
// key and on every return to the tab: each of these used to read everything again (live check, 26.12.2026).
let who;
sb.auth.onAuthStateChange((event, session) => {
  const previous = who, id = session?.user?.id || null;
  const same = previous === id || (previous === undefined && event === 'INITIAL_SESSION');
  who = id;
  if (!same || event === 'USER_UPDATED') meCache = null;
  if (!same) emit();
  if (previous !== id) dispatchEvent(new Event('bp-queue'));
});

const PROFILE = 'id, full_name, company, role, account_type';
const DOC_CLIENT = 'id, project_id, kind, title, version, storage_path, size_bytes, visible_to_client, approval, uploaded_by, created_at, amount, quote_id, vat_rate, superseded_at, superseded_by';
// The API returns at most 1000 rows per request (audit 26.11.2026: 1080 companies and 1147 people were cut off):
// long lists are read in pages until a short page comes back.
const every = async (make, size = 1000) => {
  const out = [];
  for (let from = 0; ; from += size) { const rows = ok(await make().range(from, from + size - 1)) || []; out.push(...rows); if (rows.length < size || from > 50000) return out; }
};
const PENDING_TYPE = 'bp-oauth-account-type';
// Supabase sends people back (OAuth, magic link, email confirmation) with the session in the URL fragment, so the
// address it returns to must not have one: admin.html#/enquiries + #access_token=… is never read and the sign-in is lost.
// The page's own fragment (its route) waits in localStorage and is put back once the session is in.
const RETURN = 'bp-auth-return';
const authUrl = (next) => {
  const u = new URL(next, location.href);
  try { if (u.hash.length > 1) localStorage.setItem(RETURN, JSON.stringify({ path: u.pathname, hash: u.hash, at: Date.now() })); else localStorage.removeItem(RETURN); } catch { /* ignore */ }
  u.hash = '';
  return u.href;
};
const restoreRoute = () => {
  try {
    const r = JSON.parse(localStorage.getItem(RETURN) || 'null');
    if (!r) return;
    if (Date.now() - r.at > 60 * 60e3) { localStorage.removeItem(RETURN); return; }
    if (r.path !== location.pathname) return;
    localStorage.removeItem(RETURN);
    if (!location.hash && /^#\/[\w/-]*$/.test(r.hash)) history.replaceState(history.state, '', r.hash);
  } catch { /* ignore */ }
};
const safeName = (n) => n.replace(/[^\w.\- ]+/g, '_').slice(-120);

async function upload(pid, file) {
  const path = `${pid}/${crypto.randomUUID()}-${safeName(file.name)}`;
  const { error } = await sb.storage.from(BUCKET).upload(path, file, { contentType: file.type || 'application/octet-stream' });
  // The bucket accepts drawings, photos, office files and archives only (migration 0011).
  if (error) throw new Error(/mime|type/i.test(error.message) ? 'This file type isn’t accepted. Send PDF, images, DWG/DXF, Office files or ZIP.' : error.message);
  return path;
}

// The ids of a change travel in its address, which has a length limit: a hundred at a time.
const hundreds = (ids) => Array.from({ length: Math.ceil(ids.length / 100) }, (_, i) => ids.slice(i * 100, (i + 1) * 100));

export const store = {
  mode: 'live',
  onChange(cb) { listeners.add(cb); subscribe(); return () => listeners.delete(cb); },

  async getUser() {
    const { data: { user } } = await authUser();
    if (!user) return null;
    restoreRoute();
    if (meCache && meCache.id === user.id && Date.now() - meCache.at < 300e3) return { ...meCache.p };
    // Parts of the page that ask at the same moment wait for the one answer.
    if (meAsked?.id !== user.id) { const asked = meAsked = { id: user.id, p: (async () => ok(await sb.from('profiles').select('*').eq('id', user.id).single()))() }; asked.p.catch(() => {}).then(() => { if (meAsked === asked) meAsked = null; }); }
    const p = { ...await meAsked.p };
    // The language this person reads in, for the emails the system sends them (0071, BP-K-19).
    const lang = document.documentElement.lang === 'pl' ? 'pl' : 'en';
    if (p && 'lang' in p && p.lang !== lang) sb.from('profiles').update({ lang }).eq('id', user.id).then(() => {}, () => {});
    // The sign-in emails (Supabase templates) read the language from the account's metadata (BP-R4-55).
    if (user.user_metadata?.lang !== lang) sb.auth.updateUser({ data: { lang } }).then(() => {}, () => {});
    // First sign-in through Google/Apple/Microsoft: apply the account type picked on the sign-up panel.
    let pending = null;
    try { pending = localStorage.getItem(PENDING_TYPE); localStorage.removeItem(PENDING_TYPE); } catch { /* ignore */ }
    if (['architect', 'developer', 'homeowner'].includes(pending) && pending !== p.account_type && Date.now() - new Date(user.created_at).getTime() < 15 * 60e3) {
      ok(await sb.from('profiles').update({ account_type: pending }).eq('id', user.id));
      p.account_type = pending;
    }
    meCache = { id: user.id, at: Date.now(), p: { ...p, email: user.email } };
    return { ...p, email: user.email };
  },
  // captchaToken: Turnstile token, required once captcha is switched on in Supabase (Auth → Attack Protection).
  async signIn(email, password, captchaToken) { ok(await sb.auth.signInWithPassword({ email, password, options: { captchaToken } })); },
  async signUp({ email, password, full_name, company, account_type = 'architect', next = 'portal.html', captchaToken }) {
    const data = ok(await sb.auth.signUp({ email, password, options: { captchaToken, data: { full_name, company, account_type, lang: document.documentElement.lang === 'pl' ? 'pl' : 'en' }, emailRedirectTo: authUrl(next) } }));
    return { needsConfirmation: !data.session };
  },
  // Providers switched on in Supabase (Authentication → Sign In / Providers), read from the public auth settings.
  async authProviders() {
    try {
      const s = await (await fetch(`${SUPABASE_URL}/auth/v1/settings`, { headers: { apikey: SUPABASE_ANON_KEY } })).json();
      return ['google', 'azure'].filter((p) => s.external?.[p]);
    } catch { return []; }
  },
  async signInWithProvider(provider, redirectTo, accountType) {
    try { if (accountType) localStorage.setItem(PENDING_TYPE, accountType); else localStorage.removeItem(PENDING_TYPE); } catch { /* ignore */ }
    ok(await sb.auth.signInWithOAuth({ provider, options: { redirectTo: authUrl(redirectTo), ...(provider === 'azure' ? { scopes: 'email' } : {}) } }));
  },
  async sendMagicLink(email, next = 'portal.html', captchaToken) { ok(await sb.auth.signInWithOtp({ email, options: { captchaToken, emailRedirectTo: authUrl(next) } })); },
  async signOut() { await leaveAccountList(); await sb.auth.signOut(); },
  // The list of openings kept on the account (migration 0012) meets the one in this browser.
  syncList: () => syncList().catch(() => 0),
  async setPassword(password) { ok(await sb.auth.updateUser({ password })); },

  // Staff: hear about every new project or not (0073, BP-K-33).
  async setNotifyNewProjects(on) { const { data: { user } } = await authUser(); ok(await sb.from('profiles').update({ notify_new_projects: !!on }).eq('id', user.id)); meCache = null; },
  async updateProfile(patch) {
    const { data: { user } } = await authUser();
    const { full_name, company, phone } = patch;
    ok(await sb.from('profiles').update({ full_name, company, phone }).eq('id', user.id)); meCache = null;
  },

  // Quote requests sent through the public form with this account's confirmed email (migration 0007).
  // A missing function (migration not applied yet) must not break the dashboard.
  async myEnquiries() {
    const { data, error } = await sb.rpc('my_enquiries');
    if (error?.code === 'PGRST202') return []; // function not deployed
    return ok({ data: data || [], error }); // any other failure shows as an error, not as "no enquiries"
  },
  // Quote builder (admin.html#/quotes, migration 0025, staff-only RLS). The quote is one JSON document; the builder
  // saves it a moment after typing stops. No emit(): nothing else on the page depends on quotes.
  async listQuotes() {
    // In pages (audit 28.11.2026: past 500 the oldest quotations vanished, and their numbers could be handed out again).
    return (await every(() => sb.from('quotes').select('data').order('updated_at', { ascending: false }).order('id'), 200)).map((r) => r.data);
  },
  async saveQuote(q) {
    // project_id only when the quote names one: never clear a link made on the server (0038 backfill).
    // "No project" chosen in the builder (projectId '') unpins it (projects audit 26.11.2026: it could not be unpinned).
    ok(await sb.from('quotes').upsert({ id: q.id, reference: q.reference, data: q, updated_at: new Date(q.updatedAt || Date.now()).toISOString(), ...(q.projectId ? { project_id: q.projectId } : q.projectId === '' ? { project_id: null } : {}) }));
  },
  async saveEstimateMedia(quoteId, file, type) {
    const path = `${quoteId}/${crypto.randomUUID()}.${type === 'image/png' ? 'png' : 'jpg'}`;
    ok(await sb.storage.from('estimate-media').upload(path, file, { contentType: type }));
    return path;
  },
  async estimateMediaBlob(path) { return ok(await sb.storage.from('estimate-media').download(path)); },
  async deleteQuote(id) { ok(await sb.from('quotes').delete().eq('id', id)); },
  async getQuoteSettings() { return ok(await sb.from('quote_settings').select('data').maybeSingle())?.data || {}; },
  async saveQuoteSettings(data) { ok(await sb.from('quote_settings').upsert({ id: true, data, updated_at: new Date().toISOString() })); },
  // What the server keeps beside the builder's JSON: the project, the status and the sends (migration 0026).
  async quoteLog() {
    const [m, s] = await Promise.all([
      sb.from('quotes').select('id, project_id, status, status_source, status_at').limit(500),
      sb.from('quote_sends').select('id, quote_id, project_id, reference, revision, kind, total, vat_rate, pdf_path, pdf_name, snapshot, sent_on, created_at').order('created_at', { ascending: false }).limit(1000),
    ]);
    if (m.error || s.error) return { meta: [], sends: [] };
    return { meta: m.data || [], sends: s.data || [] };
  },
  async setQuoteStatus(id, status) {
    ok(await sb.from('quotes').update({ status, status_source: 'crm', status_at: new Date().toISOString() }).eq('id', id));
  },
  // Keeps the PDF and the history of sends.
  async sendQuote({ quoteId, projectId = null, reference, revision, kind, total, vatRate, file, sentOn, snapshot }) {
    // The row's id is the database's to give: staff may insert only the columns granted in migration 0026,
    // so the PDF gets a name of its own instead of borrowing the id.
    const path = `${quoteId}/${crypto.randomUUID()}.pdf`;
    const name = file.name.slice(0, 200);
    ok(await sb.storage.from('quote-pdfs').upload(path, file, { contentType: 'application/pdf' }));
    return ok(await sb.from('quote_sends').insert({ quote_id: quoteId, project_id: projectId, reference, revision, kind, total, vat_rate: vatRate, pdf_path: path, pdf_name: name, snapshot, sent_on: sentOn }).select().single());
  },
  // Costs: supplier and subcontractor quotes on a project and the margin (migration 0031, staff only).
  async listCosts(pid) { return ok(await sb.from('supplier_quotes').select('*').eq('project_id', pid).order('created_at', { ascending: false })); },
  async projectMargin(pid) { return ok(await sb.rpc('project_margin', { pid })); },
  // Comparison fields since 0039: VAT inside the amount, discount, delivery on top, lead time, variant; "requested" = asked, no price.
  async addCost(pid, { supplier, reference = '', category, amount, quoted_on = null, valid_until = null, note = '', file = null, vat_in_pct = 0, delivery_gbp = 0, discount_pct = 0, lead_days = null, variant = '', status = 'received', requested_on = null, company_id = null }) {
    const pdf = file ? await this.costPdf(pid, file) : { pdf_path: null, pdf_name: '' };
    ok(await sb.from('supplier_quotes').insert({ project_id: pid, supplier, reference, category, amount: Number(amount), currency: 'GBP', fx_to_gbp: 1, status, quoted_on, valid_until, ...pdf, note, vat_in_pct, delivery_gbp, discount_pct, lead_days, variant, requested_on, company_id }));
    emit();
  },
  // The price for a supplier we asked: the same row, now with its numbers.
  async updateCost(id, pid, { supplier, reference = '', category, amount, valid_until = null, note = '', file = null, vat_in_pct = 0, delivery_gbp = 0, discount_pct = 0, lead_days = null, variant = '', status = 'received', company_id = null }) {
    const pdf = file ? await this.costPdf(pid, file) : {};
    ok(await sb.from('supplier_quotes').update({ supplier, reference, category, amount: Number(amount), status, valid_until, ...pdf, note, vat_in_pct, delivery_gbp, discount_pct, lead_days, variant, ...(company_id ? { company_id } : {}) }).eq('id', id));
    emit();
  },
  async costPdf(pid, file) {
    const pdf_path = `${pid}/${crypto.randomUUID()}.pdf`;
    ok(await sb.storage.from('supplier-quotes').upload(pdf_path, file, { contentType: 'application/pdf' }));
    return { pdf_path, pdf_name: file.name.slice(0, 200) };
  },
  async setCostStatus(id, status) { ok(await sb.from('supplier_quotes').update({ status }).eq('id', id)); emit(); },
  // Orders to suppliers (0056): the number comes from the database; the confirmation and promised date are logged.
  async placeOrder(id) { const po = ok(await sb.rpc('place_order', { sq: id })); emit(); return po; },
  // An order's dates (0075): confirmed, promised delivery, sent, on its way, delivered. Only the fields given change.
  async updateCostOrder(id, patch = {}) { const up = {}; ['confirmed_on', 'eta', 'sent_on', 'shipped_on', 'delivered_on'].forEach((k) => { if (k in patch) up[k] = patch[k] || null; }); ok(await sb.from('supplier_quotes').update(up).eq('id', id)); emit(); },
  // The email an order went with (0091): when, and the last answer since; tied by the CRM as it goes, or by a person.
  async orderMails(ids) { return ids.length ? ok(await sb.rpc('order_mails', { oids: ids })) || [] : []; },
  async orderMailOptions(id) { return ok(await sb.rpc('order_mail_options', { oid: id })) || []; },
  async setOrderMail(id, mailId) { ok(await sb.rpc('order_mail_set', { oid: id, mid: mailId || null })); emit(); },
  async orderEmailed(id, messageId) { ok(await sb.rpc('order_mail_sent', { oid: id, msg: messageId })); emit(); },
  async ordersOfMail(ids) { return ok(await sb.from('supplier_quotes').select('id, project_id, supplier, po_number, sent_on, confirmed_on, eta, shipped_on, delivered_on').in('order_mail_id', ids)) || []; },
  // Every order placed, over all projects (the Purchases screen).
  async listOrders() { return ok(await sb.from('supplier_quotes').select('*, project:projects(id, ref, name, archived_at)').not('po_number', 'is', null).order('ordered_at', { ascending: false }).limit(1000)) || []; },
  async stageOf(pid) { return ok(await sb.from('projects').select('stage').eq('id', pid).maybeSingle())?.stage || null; },
  async listPayments(pid) { return ok(await sb.from('payments').select('*').eq('project_id', pid).order('due_date')) || []; },
  async paymentsMismatch() { return ok(await sb.rpc('payments_mismatch')) || []; },
  async nextQuoteReference() { return ok(await sb.rpc('next_quote_reference')); },
  async deleteCost(id) { ok(await sb.from('supplier_quotes').delete().eq('id', id)); emit(); },
  async costPdfUrl(path) { return ok(await sb.storage.from('supplier-quotes').createSignedUrl(path, 300))?.signedUrl; },
  // Tasks and the conversation log (migration 0042, CRM audit phase 3; staff only).
  async listTasks({ projectId = null, requestId = null, open = false } = {}) {
    // Every open task, in pages; of the done ones the latest 300 (audit 28.11.2026: open tasks past 300 were cut).
    const base = (done) => {
      let q = sb.from('tasks').select('*');
      if (projectId) q = q.eq('project_id', projectId);
      if (requestId) q = q.eq('request_id', requestId);
      return done ? q.not('done_at', 'is', null).order('done_at', { ascending: false }).limit(300) : q.is('done_at', null).order('due_on', { ascending: true, nullsFirst: false }).order('id');
    };
    const openRows = await every(() => base(false));
    return open ? openRows : [...openRows, ...(ok(await base(true)) || [])];
  },
  async addTask({ id, title, kind = 'task', note = '', due_on = null, assignee_id = null, project_id = null, request_id = null, done = false }, account) {
    const me = (await authUser()).data.user?.id ?? null;
    verifyQueuedAccount(account, me);
    const saved = await insertWithRetryId('tasks', { id, title, kind, note, due_on, assignee_id, project_id, request_id, done_at: done ? new Date().toISOString() : null, done_by: done ? me : null }, { created_by: me });
    emit(); return saved; // for Undo
  },
  async setTaskDone(id, done) {
    const me = (await authUser()).data.user?.id ?? null;
    there(ok(await sb.from('tasks').update({ done_at: done ? new Date().toISOString() : null, done_by: done ? me : null }).eq('id', id).select('id'))); emit();
  },
  // The owner's dashboard: every figure from one function (migration 0043, staff only).
  async ownerDashboard(days = 90) { return ok(await sb.rpc('owner_dashboard', { days })); },
  // How many conversations wait and how fast clients are answered (0091): numbers only.
  async mailStats(days = 30) { return ok(await sb.rpc('mail_stats', { days })); },
  async search(q) { return ok(await sb.rpc('crm_search', { q, lim: 30 })) || []; },
  // The pipeline report (top-CRM audit 28.11.2026): every stage change and every instalment, in pages; staff only.
  async stageHistory() { return every(() => sb.from('stage_events').select('project_id, to_stage, created_at').order('created_at').order('id')); },
  async allOrders() { return every(() => sb.from('supplier_quotes').select('id, project_id, supplier, po_number, eta').not('po_number', 'is', null).order('id')); },
  async allPayments() { return every(() => sb.from('payments').select('project_id, label, amount, due_date, paid_at').order('id')); },
  // Companies and people (migration 0044, CRM audit phase 5; staff only).
  async listCompanies() { return cached('companies', 60e3, () => every(() => sb.from('companies').select('*').order('name').order('id'))); },
  async listPeople() { return cached('people', 60e3, () => every(() => sb.from('people').select('*').order('full_name').order('id'))); },
  async getCompany(id) {
    const [c, people, links, quotes] = await Promise.all([
      sb.from('companies').select('*').eq('id', id).maybeSingle(), sb.from('people').select('*').eq('company_id', id).order('full_name'),
      sb.from('project_companies').select('role, project:projects(id, ref, name, stage)').eq('company_id', id),
      sb.from('supplier_quotes').select('id, project_id, supplier, reference, amount, net_gbp, status, created_at').eq('company_id', id).order('created_at', { ascending: false }),
    ]);
    return { company: ok(c), people: ok(people) || [], projects: (ok(links) || []).filter((l) => l.project).map((l) => ({ ...l.project, role: l.role })), quotes: ok(quotes) || [] };
  },
  async saveCompany({ id = null, ...c }) {
    const row = id ? ok(await sb.from('companies').update(c).eq('id', id).select().single()) : ok(await sb.from('companies').insert(c).select().single());
    forget('companies', 'people'); emit(); return row;
  },
  async deleteCompany(id) { ok(await sb.from('companies').delete().eq('id', id)); forget('companies', 'people'); emit(); },
  async savePerson({ id = null, ...p }) { const row = id ? ok(await sb.from('people').update(p).eq('id', id).select().single()) : ok(await sb.from('people').insert(p).select().single()); forget('companies', 'people'); emit(); return row; },
  async deletePerson(id) { there(ok(await sb.from('people').delete().eq('id', id).select('id'))); forget('companies', 'people'); emit(); },
  async projectCompanies(pid) { return (ok(await sb.from('project_companies').select('role, company:companies(*)').eq('project_id', pid)) || []).filter((x) => x.company); },
  // Linking twice is not an error (BP-R4-17: 409 duplicate key when the supplier was linked a second time).
  async linkCompany(pid, companyId, role) { const { error } = await sb.from('project_companies').insert({ project_id: pid, company_id: companyId, role }); if (error && error.code !== '23505') throw error; emit(); },
  async unlinkCompany(pid, companyId, role) { ok(await sb.from('project_companies').delete().eq('project_id', pid).eq('company_id', companyId).eq('role', role)); emit(); },
  async deleteTask(id) { ok(await sb.from('tasks').delete().eq('id', id)); emit(); },
  // Projects audit 26.11.2026 (migrations 0049/0050): moving things between projects, people on a project, the log,
  // an enquiry joining a project, merging duplicates, bookings and the stage playbook.
  async updateTask(id, patch) { const allowed = {}; ['title', 'note', 'due_on', 'assignee_id', 'project_id', 'request_id'].forEach((k) => { if (k in patch) allowed[k] = patch[k]; }); there(ok(await sb.from('tasks').update(allowed).eq('id', id).select('id'))); emit(); },
  async moveCost(id, pid) { ok(await sb.from('supplier_quotes').update({ project_id: pid }).eq('id', id)); emit(); },
  // On site (0058): one checklist item at a time; handover records (staff only).
  async tickChecklist(id, item, done) { const out = ok(await sb.rpc('tick_checklist', { task: id, item, done })); emit(); return out; },
  async listHandovers(pid) { return ok(await sb.from('handover_records').select('*').eq('project_id', pid).order('created_at', { ascending: false })) || []; },
  async saveHandover(pid, rec) {
    const row = ok(await sb.from('handover_records').insert({ project_id: pid, checks: rec.checks, snags: rec.snags, notes: rec.notes || '', signed_name: rec.signed_name || '', signature: rec.signature || null, signed_on: rec.signed_on || null }).select().single());
    emit(); return row;
  },
  async setCompanyRole(pid, companyId, from, to) { ok(await sb.from('project_companies').update({ role: to }).eq('project_id', pid).eq('company_id', companyId).eq('role', from)); emit(); },
  async projectPeople(pid) { return (ok(await sb.from('project_people').select('role, is_main, person:people(*)').eq('project_id', pid)) || []).filter((x) => x.person); },
  async linkPerson(pid, personId, role = 'contact', isMain = false) {
    if (isMain) ok(await sb.from('project_people').update({ is_main: false }).eq('project_id', pid));
    ok(await sb.from('project_people').insert({ project_id: pid, person_id: personId, role, is_main: isMain })); emit();
  },
  async updatePersonLink(pid, personId, { role, is_main }) {
    if (is_main) ok(await sb.from('project_people').update({ is_main: false }).eq('project_id', pid).neq('person_id', personId));
    const patch = {}; if (role) patch.role = role; if (is_main !== undefined) patch.is_main = !!is_main;
    ok(await sb.from('project_people').update(patch).eq('project_id', pid).eq('person_id', personId)); emit();
  },
  async unlinkPerson(pid, personId) { ok(await sb.from('project_people').delete().eq('project_id', pid).eq('person_id', personId)); emit(); },
  async personProjects(personId) { return (ok(await sb.from('project_people').select('role, is_main, project:projects(id, ref, name, stage)').eq('person_id', personId)) || []).filter((x) => x.project); },
  async crmLog({ projectId = null, entity = null, entityId = null } = {}) {
    let q = sb.from('crm_log').select(`*, actor:profiles(${PROFILE})`).order('created_at', { ascending: false }).limit(300);
    if (projectId) q = q.eq('project_id', projectId); if (entity) q = q.eq('entity', entity); if (entityId) q = q.eq('entity_id', entityId);
    return ok(await q) || [];
  },
  async attachEnquiry(rid, pid) { const r = ok(await sb.rpc('attach_enquiry', { r: rid, pid })); emit(); return r; },
  async linkEnquiryContact(rid, companyId, personId) { ok(await sb.rpc('link_enquiry_contact', { r: rid, co: companyId, pe: personId })); emit(); },
  async mergeCompanies(keep, drop) { ok(await sb.rpc('merge_companies', { keep, drop_id: drop })); forget('companies', 'people'); emit(); },
  async mergePeople(keep, drop) { ok(await sb.rpc('merge_people', { keep, drop_id: drop })); forget('companies', 'people'); emit(); },
  async listBookings({ from = null, to = null, projectId = null } = {}) {
    let q = sb.from('project_bookings').select('*').order('starts_on');
    if (projectId) q = q.eq('project_id', projectId); if (from) q = q.gte('ends_on', from); if (to) q = q.lte('starts_on', to);
    return ok(await q) || [];
  },
  async saveBooking({ id = null, ...b }) {
    const row = { kind: b.kind, starts_on: b.starts_on, ends_on: b.ends_on || b.starts_on, crew_company_id: b.crew_company_id || null, staff_id: b.staff_id || null, note: b.note || '' };
    const made = id ? (there(ok(await sb.from('project_bookings').update(row).eq('id', id).select('id'))), id) : ok(await sb.from('project_bookings').insert({ ...row, project_id: b.project_id }).select('id').single())?.id;
    emit(); return made; // for Undo
  },
  async deleteBooking(id) { ok(await sb.from('project_bookings').delete().eq('id', id)); emit(); },
  async listPlaybook() { return ok(await sb.from('stage_playbook').select('*').order('to_stage').order('sort')) || []; },
  // Automation rules (migration 0051). Before the migration is applied the view says so instead of failing.
  async listRules() { const { data, error } = await sb.from('automation_rules').select('*').order('id'); if (error) { if (error.code === '42P01' || error.code === 'PGRST205') return null; ok({ error }); } return data || []; },
  async saveRule(id, patch) { const p = {}; if ('active' in patch) p.active = !!patch.active; if ('days' in patch) p.days = Number(patch.days); p.updated_at = new Date().toISOString(); ok(await sb.from('automation_rules').update(p).eq('id', id)); },
  async ruleRuns() { return ok(await sb.from('automation_runs').select('rule_id, object_id, cycle, task_id, created_at').gte('created_at', new Date(Date.now() - 30 * 864e5).toISOString()).order('created_at', { ascending: false }).limit(500)) || []; },
  async runRules() { const n = ok(await sb.rpc('run_rules')); emit(); return n; },
  async savePlaybook({ id = null, ...b }) { if (id) ok(await sb.from('stage_playbook').update(b).eq('id', id)); else ok(await sb.from('stage_playbook').insert(b)); emit(); },
  async deletePlaybook(id) { ok(await sb.from('stage_playbook').delete().eq('id', id)); emit(); },
  // Mail: a read-only copy of the Zimbra mailboxes (migration 0035, staff only).
  // Mail marked as dealt with (0053) comes from the table itself, so mail_list keeps its shape.
  async listMail({ pid = null, unassigned = false, lim = 500 } = {}) {
    // One answer of the server holds 1000 rows at most, so a longer list is asked for in parts. A failure is thrown: the
    // screen says it could not load, instead of "nobody is waiting for us".
    const want = Math.min(Math.max(lim, 1), 3000);
    const rows = (await Promise.all(Array.from({ length: Math.ceil(want / 1000) }, (_, i) => sb.rpc('mail_list', { pid, unassigned, lim: want }).range(i * 1000, i * 1000 + 999).then(ok)))).flatMap((x) => x || []);
    // Whoever waits for us stays on the list however old the email is (0078): the list itself holds the newest ones.
    if (!pid && !unassigned && rows.length >= want) { const have = new Set(rows.map((m) => m.id)); (await every(() => sb.rpc('mail_waiting'))).forEach((m) => { if (!have.has(m.id)) rows.push(m); }); }
    // The CRM's own state of each email, who read it, its mailboxes, whose move it is and the reminder: one answer (0104).
    const [extras, { data: { user } }] = await Promise.all([rows.length ? sb.rpc('mail_extras', { ids: rows.map((m) => m.id) }).then(ok) : [], authUser()]);
    const extra = new Map((extras || []).map((m) => [m.id, m]));
    const from0061 = Date.parse('2026-11-29T14:00:00Z'); // mail_read_from(): emails the CRM had before 0061 count as read
    // Direction from the mailbox and the folder (BP-MAIL-01): older rows marked every mail from @brickandpane.co.uk as
    // outgoing, so a colleague's mail in contact@'s INBOX showed only under Sent and Reply went to contact@ itself.
    return rows.map((m) => {
      const from = String(m.from_addr || '').toLowerCase(), box = String(m.account || '').toLowerCase();
      // A colleague writing to a client with us in copy is still the company's outgoing mail; a colleague writing only to us is incoming.
      const ours = (a) => String(a || '').toLowerCase().endsWith('@brickandpane.co.uk');
      const colleague = ours(from) && from !== box, external = [...(m.to_addrs || []), ...(m.cc_addrs || [])].some((a) => !ours(a));
      const out = from === box || m.folder === 'CRM' || /sent|wys[lł]ane/i.test(m.folder || '') || (colleague && external);
      const e = extra.get(m.id) || {}, rd = e.readers || [], state = e.state || null;
      return {
        ...m, direction: out ? 'out' : 'in', internal: !out && colleague, thread_id: state?.thread_id || null, queue: state,
        handled_at: e.handled_at || null, handled_by: e.handled_by || null, assignee_id: e.assignee_id || null,
        spam_at: e.spam_at || null, archived_at: e.archived_at || null, auto_off: !!e.auto_off, seen_in_mailbox: e.seen_in_mailbox ?? null, answered_in_mailbox: e.answered_in_mailbox ?? null, in_mailbox: e.in_mailbox ?? null,
        readers: rd, boxes: (e.boxes || []).map((b) => ({ account: b.account || '', folder: b.folder })), reply_to_addrs: e.reply_to_addrs || [],
        unread: !out && !rd.includes(user?.id) && Date.parse(m.sent_at || 0) >= from0061,
      };
    });
  },
  // The team inbox (0061): read / unread per person, who answers, who is writing a reply, the sync now.
  async markMailRead(ids, on = true, { quiet = false } = {}) {
    const { data: { user } } = await authUser();
    const list = [].concat(ids).filter(Boolean);
    if (!list.length || !user) return;
    // Through the database function (0072): the direct upsert never reached the table (0 rows in production, BP-K-06).
    ok(await sb.rpc('mark_mail_read', { ids: list, on_off: !!on }));
    if (!quiet) emit();
  },
  // free: only the emails nobody answers yet, so a colleague who took them a second ago keeps them.
  async setMailAssignee(ids, assigneeId, { free = false } = {}) {
    for (const some of hundreds([].concat(ids).filter(Boolean))) { const q = sb.from('mail_messages').update({ assignee_id: assigneeId || null }).in('id', some); ok(await (free ? q.is('assignee_id', null) : q)); }
    emit();
  },
  async mailReplying(threadKey, on = true) {
    const { data: { user } } = await authUser();
    if (!user || !threadKey) return;
    // Through the database function (0073, BP-K-09). A failure is thrown: the reply window says it (0084).
    ok(await sb.rpc('mail_replying_set', { key: threadKey, on_off: !!on }));
  },
  onReplying(cb) { penListeners.add(cb); subscribe(); return () => penListeners.delete(cb); },
  // The others only: who else has a reply open (last 3 minutes). Through a function (0074, BP-R4-04); a failure is
  // thrown and said on the screen instead of passing for "nobody" (0084).
  async listMailReplying() {
    const data = ok(await sb.rpc('mail_replying_list'));
    const staff = await this.listStaff().catch(() => []);
    return (data || []).map((r) => ({ ...r, name: staff.find((s) => s.id === r.user_id)?.full_name || '' }));
  },
  async syncMailNow() {
    const { data: { session } } = await sb.auth.getSession();
    if (!session) throw new Error('Please sign in.');
    const res = await fetch(`${SUPABASE_URL}/functions/v1/mail-sync`, { method: 'POST', headers: { Authorization: `Bearer ${session.access_token}`, apikey: SUPABASE_ANON_KEY } }).catch(() => null);
    if (!res || !res.ok) throw new Error('The mailboxes could not be read right now. Try again in a minute.');
    emit();
    return res.json().catch(() => ({}));
  },
  // Sheets (migration 0054): saved views and the openings schedule.
  async listViews(table) { const { data, error } = await sb.from('crm_views').select('*').eq('table_key', table).order('name'); if (error) return []; return data || []; },
  async saveView({ id = null, table_key, name, shared = true, state }) { const row = { table_key, name, shared, state, updated_at: new Date().toISOString() }; const res = id ? ok(await sb.from('crm_views').update(row).eq('id', id).select().single()) : ok(await sb.from('crm_views').insert(row).select().single()); return res; },
  async deleteView(id) { ok(await sb.from('crm_views').delete().eq('id', id)); },
  async updateOpening(id, patch) { const allowed = {}; ['ref', 'system', 'material', 'width_mm', 'height_mm', 'config', 'glazing', 'qty', 'notes', 'sort'].forEach((k) => { if (k in patch) allowed[k] = patch[k]; }); ok(await sb.from('openings').update(allowed).eq('id', id)); emit(); },
  async addOpenings(pid, list) {
    const { data: last } = await sb.from('openings').select('sort').eq('project_id', pid).order('sort', { ascending: false }).limit(1);
    let n = last?.[0]?.sort || 0;
    const made = ok(await sb.from('openings').insert(list.map((o) => ({ project_id: pid, ref: o.ref || '', system: o.system || 'lift-slide', material: o.material || '', width_mm: o.width_mm, height_mm: o.height_mm, config: o.config || '', glazing: o.glazing || '', qty: o.qty || 1, notes: o.notes || '', sort: (n += 1) }))).select('id'));
    emit(); return made || [];
  },
  async deleteOpening(id) { ok(await sb.from('openings').delete().eq('id', id)); emit(); },
  async markMailHandled(id, on = true) { const { data: { user } } = await authUser(); ok(await sb.from('mail_messages').update({ handled_at: on ? new Date().toISOString() : null, handled_by: on ? user.id : null }).eq('id', id)); emit(); },
  // The queue "Waiting for us" (0078): put a conversation off until a day (null brings it back), say an email of ours was the full answer.
  async snoozeMail(threadId, until) { ok(await sb.rpc('mail_thread_snooze', { tid: threadId, until })); emit(); },
  // Remind me if the client does not answer (0089): { days } counted by the server, or { until }; neither takes it off. Gives the day.
  async remindMail(threadId, { until = null, days = null } = {}) { const d = ok(await sb.rpc('mail_thread_remind', { tid: threadId, until, days })); emit(); return d; },
  async markFullReply(id, on = true) { ok(await sb.rpc('mail_full_reply', { mid: id, on_off: on })); emit(); },
  async mailThreadLog(threadId) { return ok(await sb.rpc('mail_thread_log', { tid: threadId })) || []; },
  // Notifications put off until later (0053).
  async snoozeNote(id, until) { ok(await sb.from('notifications').update({ snooze_until: until }).eq('id', id)); emit(); },
  // The team's own project fields (0053).
  async listFields() { const { data, error } = await sb.from('project_fields').select('*').order('sort').order('created_at'); if (error) return []; return data || []; },
  async saveField(f) { ok(await sb.from('project_fields').upsert({ key: f.key, label: f.label, kind: f.kind || 'text', options: f.options || [], sort: f.sort || 0 })); emit(); },
  async deleteField(key) { ok(await sb.from('project_fields').delete().eq('key', key)); emit(); },
  // Sending from the CRM (0045, 0059): { from, to, cc, subject, text, reply_to?, forward_of?, project_id?, copy_me?,
  // attachments?: [{ kind: 'mail', message_id, index } | { kind: 'doc', document_id }], confirm: true }. The function
  // checks the person is staff and that they ticked it. Answers { result: 'sent', message_id, appended_to, warning? }:
  // warning when the copy in the mailbox's Sent folder could not be saved (the mail is sent anyway).
  async mailSignature(from) {
    const { data, error } = await sb.functions.invoke('mail-send', { body: { action: 'signature-preview', from } });
    if (error || typeof data?.signature !== 'string') throw error || new Error('Signature preview unavailable.');
    return data.signature;
  },
  async sendMail(payload) {
    const { data, error } = await sb.functions.invoke('mail-send', { body: payload });
    if (error) {
      let msg = ''; try { msg = (await error.context?.json())?.error || ''; } catch { /* no words of ours in it */ }
      if (msg) throw new Error(msg);
      // No answer (the connection dropped, a gateway gave up): it may have gone. The same press keeps its number (0085), so
      // pressing Send again never makes a second email.
      throw Object.assign(new Error('No answer came back, so this email may have gone already. Press Send again: the same email never goes twice. If you change it first, check the Sent folder in Zimbra.'), { lost: true });
    }
    if (data?.error) throw Object.assign(new Error(data.error), { unclear: !!data.unclear });
    if (!data?.conflict) emit();
    return data; // { conflict }: somebody else is on this email, nothing was sent (0084)
  },
  // The mailboxes I may send from (0072, BP-R3-05): mine and the shared ones (contact@), not a colleague's.
  async myMailBoxes() { return ok(await sb.rpc('my_mail_boxes')) || []; },
  // The mailboxes this person may see (0075, BP-R4-23): shared ones, their own, a colleague's they chose to share.
  async mailAccounts() { const { data, error } = await sb.rpc('mail_boxes_visible'); if (!error) return data || []; return ok(await sb.from('mail_accounts').select('address, mode, last_run_at, last_error').order('created_at')); },
  // What clients wrote, asked to change or added in the portal and nobody has answered (0086), a line per project.
  async portalWaiting() { return ok(await sb.rpc('portal_waiting')) || []; },
  // An answer from Email shown in the portal too (0088).
  async portalReaders(pid, addrs) { return ok(await sb.rpc('portal_readers', { pid, addrs })) || []; },
  async portalDelivery(delivery) {
    const user = await this.getUser();
    return ok(await sb.from('mail_outbox').select('project_id,subject,body_text,to_addrs,cc_addrs')
      .eq('send_id', delivery).eq('approved_by', user.id).eq('send_state', 'sent').maybeSingle());
  },
  async portalAnswer(pid, answer, addrs, delivery, viewers) {
    ok(await sb.rpc('portal_copy_once', { pid, answer, addrs, delivery, viewers }));
    emit();
  },
  // The client's own projects that have a quotation in Documents to look at.
  async quotedProjects() { return [...new Set((ok(await sb.from('documents').select('project_id').eq('kind', 'quote').eq('visible_to_client', true).is('superseded_at', null)) || []).map((x) => x.project_id))]; },
  async portalDone(pid) { ok(await sb.rpc('portal_done', { pid })); emit(); },
  // The client said yes by email: recorded by a person, with that email named (0086).
  async recordAcceptance(docId, mailId) { ok(await sb.rpc('record_quote_acceptance', { doc: docId, mid: mailId })); emit(); },
  // Whether each mailbox is being read (0085): { address, last_ok_at, failing }, for everybody on the team.
  async mailHealth() { return ok(await sb.rpc('sync_health')) || []; },
  // Emails the mailbox server would not hand over (0077). Without the migration there is no list.
  async mailUnfetched() { const { data, error } = await sb.rpc('mail_unfetched_list'); return error ? [] : data || []; },
  async mailUnfetchedChecked(id) { ok(await sb.rpc('mail_unfetched_checked', { mid: id })); emit(); },
  // Every company address, private or not: for writing to a colleague, not for reading their mail.
  async teamAddresses() { return cached('teamAddresses', 5 * 60e3, async () => (ok(await sb.from('mail_accounts').select('address').order('created_at')) || []).map((a) => a.address)); },
  // The client's answer to a handover record (0075, BP-R4-20).
  async clientHandover(docId) {
    const h = (ok(await sb.rpc('client_handover', { doc: docId })) || [])[0] || null; if (!h) return null;
    const { data } = await sb.from('handover_records').select('agreed_by, agreed_how, agreed_on').eq('id', h.id).maybeSingle(); // the team only: a client reads none of it
    return { ...h, ...(data || {}) };
  },
  // What clients have in the portal and no email about it (0092): the team checks the email the CRM prepares.
  async clientUntold() { return ok(await sb.rpc('client_untold')) || []; },
  async clientTold(pid) { ok(await sb.rpc('client_told', { pid })); emit(); },
  async setMyMailboxShared(on) { ok(await sb.rpc('set_my_mailbox_shared', { on_off: !!on })); emit(); },
  async assignMail(id, project_id) { ok(await sb.from('mail_messages').update({ project_id, auto_off: false }).eq('id', id)); emit(); },
  // Mail tools (0069): unpin (no project, no matching), archive, signature and templates, the draft on the server.
  async unpinMail(ids) { ok(await sb.from('mail_messages').update({ project_id: null, auto_off: true }).in('id', [].concat(ids))); emit(); },
  async archiveMail(ids, on = true) { const at = on ? new Date().toISOString() : null; for (const some of hundreds([].concat(ids))) ok(await sb.from('mail_messages').update({ archived_at: at }).in('id', some)); emit(); },
  async mailSettings() { const { data: { user } } = await authUser(); const data = ok(await sb.from('mail_settings').select('*').eq('user_id', user?.id || '').maybeSingle()); /* a failure is not an empty signature: saved, it would wipe the real one */ return data || { signature: '', templates: [] }; },
  async saveMailSettings({ signature = '', templates = [] }) { const { data: { user } } = await authUser(); ok(await sb.from('mail_settings').upsert({ user_id: user.id, signature, templates, updated_at: new Date().toISOString() })); },
  // Every email being written (0090): { id, data, version, writer, updated_at }; the one draft of 0069 is among them.
  async listMailDrafts() { return ok(await sb.rpc('mail_drafts_mine')) || []; },
  async saveMailDraft({ id, data, version, base = null, writers }) { return ok(await sb.rpc('mail_draft_save', { draft: id, body: data, ver: version, base, writers })); },
  async removeMailDraft({ id, base = null, writers = [] }) { return ok(await sb.rpc('mail_draft_remove', { draft: id, base, writers })); },
  async dismissMail(ids, on = true) { for (const some of hundreds([].concat(ids))) ok(await sb.from('mail_messages').update({ dismissed: !!on }).in('id', some)); emit(); },
  // A project from an email (0082): { id, ref, name }. one: only this email of its conversation (0089).
  async projectFromMail(id, name = '', { one = false } = {}) { const p = ok(await sb.rpc(one ? 'mail_new_project_one' : 'mail_new_project', { mid: id, project_name: name })); forget('companies', 'people'); emit(); return p; },
  // Spam is a sender's (0081): by one of their emails; back by the address.
  async markSpam(id) { const a = ok(await sb.rpc('mail_mark_spam', { mid: id })); emit(); return a; },
  async notSpam(addr) { ok(await sb.rpc('mail_not_spam', { sender: addr })); emit(); },
  async listSpamSenders() { const { data, error } = await sb.rpc('mail_spam_list'); return error ? [] : data || []; },
  async listMailContacts() { return ok(await sb.from('mail_contacts').select('*').order('match')); },
  async addMailContact({ match, kind, label, project_id }) { const row = ok(await sb.from('mail_contacts').insert({ match, kind, label, project_id }).select('id').single()); emit(); return row?.id; },
  async updateMailContact(id, patch) { there(ok(await sb.from('mail_contacts').update(patch).eq('id', id).select('id'))); emit(); }, // kind, label, project_id: the address itself stays
  async deleteMailContact(id) { ok(await sb.from('mail_contacts').delete().eq('id', id)); emit(); },
  async listMailKeywords(pid) { return ok(await sb.from('mail_keywords').select('id, keyword').eq('project_id', pid).order('keyword')); },
  async addMailKeyword(pid, keyword) { ok(await sb.from('mail_keywords').insert({ project_id: pid, keyword })); emit(); },
  async deleteMailKeyword(id) { ok(await sb.from('mail_keywords').delete().eq('id', id)); emit(); },
  async mailFileUrl(path) { return ok(await sb.storage.from('mail-files').createSignedUrl(path, 300))?.signedUrl; },
  // Attachments stay in Zimbra (migration 0059): the mail-attachment function fetches one when it is opened, from the
  // mailbox (read only), from mail-files for older copies, or through the references of a mail sent from the CRM.
  // The Blob carries the file's type; its name is in the mail's attachments[index].name.
  async mailAttachment(messageId, index) {
    const { data: { session } } = await sb.auth.getSession();
    if (!session) throw new Error('Please sign in.');
    let res;
    try {
      res = await fetch(`${SUPABASE_URL}/functions/v1/mail-attachment?m=${encodeURIComponent(messageId)}&a=${encodeURIComponent(index)}`, { headers: { Authorization: `Bearer ${session.access_token}`, apikey: SUPABASE_ANON_KEY } });
    } catch { throw new Error('We can’t reach the portal right now. Check your connection and try again.'); }
    if (!res.ok) { let msg = `Could not open the file (${res.status}).`; try { msg = (await res.json())?.error || msg; } catch { /* not JSON */ } throw new Error(msg); }
    const blob = await res.blob();
    const type = res.headers.get('X-Attachment-Type');
    return type && type !== blob.type ? new Blob([blob], { type }) : blob;
  },
  // A project document's file (bucket project-files; RLS decides who may read it).
  async documentBlob(documentId) {
    const d = ok(await sb.from('documents').select('storage_path').eq('id', documentId).maybeSingle());
    if (!d?.storage_path) throw new Error('That document has no file.');
    return ok(await sb.storage.from(BUCKET).download(d.storage_path));
  },
  // The mail view by mailbox and folder, in threads (0059). Paging: pass the last thread's last_at as before.
  async mailFolders() { return ok(await sb.rpc('mail_folders')) || []; },
  async mailThreads({ account = null, folder = null, q = null, before = null, limit = 50 } = {}) {
    return ok(await sb.rpc('mail_threads', { account_addr: account, folder_name: folder, q: q || null, lim: limit, before_at: before })) || [];
  },
  // Files emails on a project, takes them off, or puts them back where each one was (undo): [{ id, project_id, auto_off }].
  async fileMail(rows) {
    const groups = new Map(); rows.forEach((r) => { const k = `${r.project_id || ''}|${!!r.auto_off}`; groups.set(k, [...(groups.get(k) || []), r]); });
    for (const g of groups.values()) for (const some of hundreds(g.map((r) => r.id))) ok(await sb.from('mail_messages').update({ project_id: g[0].project_id || null, auto_off: !!g[0].auto_off }).in('id', some));
    emit();
  },
  async fileMailConversation(mid, pid, prior = null) {
    const saved = ok(await sb.rpc('file_mail_conversation', { mid, pid, prior }));
    emit(); return saved;
  },
  // Every mail of a thread, oldest first: by its thread_key or by the id of one of its mails.
  async mailThread(threadKeyOrMessageId) { return ok(await sb.rpc('mail_thread', { k: threadKeyOrMessageId })) || []; },
  async quotePdfUrl(path) { return ok(await sb.storage.from('quote-pdfs').createSignedUrl(path, 300))?.signedUrl; },
  // Staff inbox: requests from the public form, sent with or without an account (migration 0005, staff-only RLS).
  // An enquiry the team takes down itself (0070, BP-K-30).
  async addRequest({ name, email, phone = '', company = '', location = '', message = '' }) { return ok(await sb.from('contact_requests').insert({ name, email: String(email).trim().toLowerCase(), phone, company, location, message, consent_at: new Date().toISOString(), lang: document.documentElement.lang === 'pl' ? 'pl' : 'en' }).select('id').single()).id; },
  async listRequests() {
    return every(() => sb.from('contact_requests').select('*').order('created_at', { ascending: false }).order('id'));
  },
  async updateRequest(id, { status, staff_note }) {
    ok(await sb.from('contact_requests').update({ status, staff_note }).eq('id', id));
    emit();
  },
  // Staff only: creates the project with the enquiry's openings and, if asked, emails the client an invitation
  // (convert_enquiry, migration 0024). Returns { project_id, client: linked|invited|staff|none, emailed }.
  async convertRequest(id, { invite = false } = {}) {
    const res = ok(await sb.rpc('convert_enquiry', { r: id, send_invite: invite }));
    emit();
    return res;
  },
  async requestFileUrl(path) {
    const data = ok(await sb.storage.from('enquiries').createSignedUrl(path, 300));
    return data.signedUrl;
  },
  async listProjects() {
    const me = await this.getUser();
    // In pages, as companies and people are (audit 28.11.2026: past 1000 projects the list was cut without a word).
    // The three questions go together: one after another they held the first screen of Email (26.12.2026).
    const staff = me?.role === 'staff';
    const [rows, internal, owners] = await Promise.all([every(() => sb.from('projects')
      .select(`*, owner:profiles!projects_owner_id_fkey(${PROFILE}), assignee:profiles!projects_assignee_id_fkey(${PROFILE})`)
      .order('updated_at', { ascending: false }).order('id')),
    staff ? every(() => sb.from('project_internal').select('*').order('project_id')) : [],
    // Both owners (0076). Without the migration the list works as before, with the account manager alone.
    staff ? every(() => sb.from('project_owners').select(`project_id, staff:profiles(${PROFILE})`).order('assigned_at').order('project_id').order('staff_id')).catch(() => []) : []]);
    if (staff) {
      const map = Object.fromEntries(internal.map((i) => [i.project_id, i]));
      const shared = new Map();
      owners.forEach((o) => { if (o.staff) shared.set(o.project_id, [...(shared.get(o.project_id) || []), o.staff]); });
      rows.forEach((r) => { r.internal = map[r.id]; r.owners = shared.get(r.id) || []; });
    }
    return rows;
  },

  async listProjectDocuments(id, { staff = false, signal } = {}) {
    let query = sb.from('documents').select(`${staff ? '*' : DOC_CLIENT}, uploader:profiles(${PROFILE})`).eq('project_id', id).order('created_at', { ascending: false });
    if (signal) query = query.abortSignal(signal);
    return ok(await query);
  },

  async getProject(id) {
    const staff = (await this.getUser())?.role === 'staff';
    const [project, openings, events, documents, approvals, messages, members, changes, payments, invites, internal, decisions] = await Promise.all([
      sb.from('projects').select(`*, owner:profiles!projects_owner_id_fkey(${PROFILE}), assignee:profiles!projects_assignee_id_fkey(${PROFILE})`).eq('id', id).maybeSingle().then(ok),
      sb.from('openings').select('*').eq('project_id', id).order('sort').order('ref').then(ok),
      sb.from('stage_events').select(`*, actor:profiles(${PROFILE})`).eq('project_id', id).order('created_at').then(ok),
      // The reason a quotation was withdrawn and the note on a payment are the team's: a client's browser never gets them.
      this.listProjectDocuments(id, { staff }),
      sb.from('approvals').select(`*, actor:profiles(${PROFILE})`).eq('project_id', id).then(ok),
      sb.from('messages').select(`*, author:profiles(${PROFILE})`).eq('project_id', id).order('created_at').then(ok),
      sb.from('project_members').select(`*, user:profiles(${PROFILE})`).eq('project_id', id).then(ok),
      sb.from('changes').select(`*, raiser:profiles!changes_raised_by_fkey(${PROFILE}), decider:profiles!changes_decided_by_fkey(${PROFILE})`).eq('project_id', id).order('created_at', { ascending: false }).then(ok),
      sb.from('payments').select(staff ? '*' : 'id, project_id, label, amount, due_date, paid_at, created_at').eq('project_id', id).order('due_date').then(ok),
      sb.from('project_invites').select('*').eq('project_id', id).then(ok),
      staff ? sb.from('project_internal').select('*').eq('project_id', id).maybeSingle().then(ok) : undefined,
      staff ? sb.from('project_decisions').select(`*, recorder:profiles(${PROFILE})`).eq('project_id', id).order('created_at').then(ok) : [],
    ]);
    if (!project) throw new Error('Project not found.');
    if (!staff) documents.forEach((doc) => { doc.withdrawn_reason = doc.kind === 'quote' && doc.superseded_at && !doc.superseded_by ? 'withdrawn' : null; });
    return { project, openings, events, documents, approvals, messages, internal, members, changes, payments, invites, decisions };
  },

  async listProjectOwners(id) {
    const result = await sb.from('project_owners').select('staff_id').eq('project_id', id).order('assigned_at').order('staff_id');
    if (result.error?.code === 'PGRST205' || result.error?.code === '42P01') return null;
    return ok(result).map((row) => row.staff_id);
  },

  async setMyProjectOwnership(id, assigned) {
    const owners = ok(await sb.rpc('set_my_project_ownership', { p_project_id: id, p_assigned: assigned }));
    emit();
    return owners;
  },

  async createProject(data, openings, files) {
    // Project and openings in one transaction (create_project, migration 0011): a rejected opening leaves nothing behind.
    const id = ok(await sb.rpc('create_project', { p: data, ops: openings }));
    if (files.length) {
      try { await this.uploadFiles(id, files); } catch (err) { err.projectId = id; throw err; }
    }
    emit();
    return id;
  },

  async addMessage(pid, body, internal, id, account) {
    const { data: { user } } = await authUser();
    verifyQueuedAccount(account, user?.id);
    const saved = await insertWithRetryId('messages', { id, project_id: pid, author_id: user.id, body, internal }, { project_id: pid, author_id: user.id });
    emit(); // shows the message even when realtime is blocked
    return saved;
  },

  async moveProjectNote(pid, noteId, restoreFrom = null) {
    const stamp = ok(await sb.rpc('move_project_note', { pid, note_id: noteId, restore_from: restoreFrom }));
    emit();
    return stamp;
  },

  async uploadFiles(pid, files, meta = {}) {
    const me = await this.getUser();
    const staff = me.role === 'staff';
    const made = [];
    for (const f of files) {
      const storage_path = await upload(pid, f);
      const row = ok(await sb.from('documents').insert({
        project_id: pid, storage_path, size_bytes: f.size, uploaded_by: me.id,
        kind: staff ? (meta.kind || 'other') : 'client_upload',
        title: (staff && meta.title) || f.name,
        version: staff ? (meta.version || '') : '',
        visible_to_client: staff ? meta.visible !== false : true,
        approval: staff && meta.approval ? 'pending' : 'none',
        amount: staff && meta.amount ? Number(meta.amount) : null,
        ...(staff && meta.quote_id ? { quote_id: meta.quote_id } : {}),
        ...(staff && meta.vat_rate != null ? { vat_rate: Number(meta.vat_rate) } : {}), // 0065: the VAT of the quotation sent
      }).select('id').single());
      made.push(row.id);
    }
    emit(); return made;
  },
  // A handover record points at its PDF in Documents, so the client can confirm it there (0075).
  async linkHandoverDoc(id, docId) { ok(await sb.from('handover_records').update({ document_id: docId }).eq('id', id)); },

  // The client agrees by phone, by email or with a signed contract; the team records who, how and when (0092).
  async recordDecision(what, item, { decision, who, how, on, note = '' }) { ok(await sb.rpc('record_client_decision', { what, item, decision, agreed_by: who, how, agreed_on: on, note })); emit(); },

  async markProjectTest(pid, on = true) { ok(await sb.rpc('mark_project_test', { pid, on_off: on })); emit(); },
  async inviteMember(pid, email, role) { return ok(await sb.rpc('invite_member', { p: pid, e: email.trim(), r: role })); },
  // The team of a project (BP-R4-21): staff change a role, take someone off, cancel or email an invitation (0074).
  async setMemberRole(pid, uid, role) { const row = ok(await sb.from('project_members').update({ role }).eq('project_id', pid).eq('user_id', uid).select('user_id').maybeSingle()); if (!row) throw new Error('Not saved: you cannot change this project.'); emit(); },
  async removeMember(pid, uid) { ok(await sb.from('project_members').delete().eq('project_id', pid).eq('user_id', uid)); emit(); },
  async cancelInvite(id) { ok(await sb.rpc('cancel_invite', { inv: id })); emit(); },
  async sendInviteEmailById(id) { ok(await sb.rpc('send_invite_email', { inv: id })); emit(); setTimeout(emit, 6000); }, // once more when it has gone
  async sendInviteEmail(pid, email) { const inv = ok(await sb.from('project_invites').select('id').eq('project_id', pid).ilike('email', email.trim()).maybeSingle()); if (inv) await this.sendInviteEmailById(inv.id); },
  async raiseChange(pid, { title, description, impact = '' }) {
    const { data: { user } } = await authUser();
    ok(await sb.from('changes').insert({ project_id: pid, title, description, impact, raised_by: user.id }));
  },
  async decideChange(changeId, decision, comment = '') { ok(await sb.rpc('decide_change', { c: changeId, decision, note: comment })); },
  async addPayment(pid, { label, amount, due_date }) { ok(await sb.from('payments').insert({ project_id: pid, label, amount: Number(amount), due_date })); },
  // An unpaid instalment can change or go (BP-K-24/43/56); a paid one only through "Undo payment" (0055 guard).
  // The life of a record (0068, BP-K-50/55/16/45).
  async updateDocument(id, patch) { const row = {}; ['visible_to_client', 'kind', 'title'].forEach((k) => { if (k in patch) row[k] = patch[k]; }); ok(await sb.from('documents').update(row).eq('id', id)); emit(); },
  async documentBin(pid) { return ok(await sb.rpc('document_bin', { pid })) || []; },
  async deleteDocument(doc) { ok(await sb.rpc('move_document', { doc, restore: false })); emit(); },
  async restoreDocument(item) {
    if (item.path) {
      const file = ok(await sb.storage.from(BUCKET).download(item.path));
      if (!file || (item.bytes != null && file.size !== Number(item.bytes))) throw new Error('The original file could not be verified.');
    }
    ok(await sb.rpc('move_document', { doc: item.id, restore: true }));
    emit();
  },
  // Following a project (0073, BP-K-33): the people who hear what the client does on it.
  async watchers(pid) { return (ok(await sb.from('project_watchers').select('user_id').eq('project_id', pid)) || []).map((x) => x.user_id); },
  async watchProject(pid, on = true) { const { data: { user } } = await authUser(); if (on) ok(await sb.from('project_watchers').insert({ project_id: pid, user_id: user.id })); else ok(await sb.from('project_watchers').delete().eq('project_id', pid).eq('user_id', user.id)); emit(); },
  async projectFootprint(id) { return ok(await sb.rpc('project_footprint', { pid: id })) || {}; },
  async withdrawQuoteOffer(id, reason, backTo = null, unpaid = 'keep') { ok(await sb.rpc('withdraw_quote_offer', { doc: id, reason, back_to: backTo, unpaid })); emit(); },
  // A client adds openings to their own project (0072, BP-R3-03).
  async clientAddOpenings(pid, rows, note = '') { const n = ok(await sb.rpc('client_add_openings', { pid, rows_in: rows, note })); emit(); return n; },
  async withdrawQuoteDoc(id, reason) { ok(await sb.rpc('withdraw_quote_doc', { doc: id, reason })); emit(); },
  async archiveProject(id, on = true) { ok(await sb.rpc('archive_project', { pid: id, on_off: on })); emit(); },
  async mergeProjects(fromId, intoId) { ok(await sb.rpc('merge_projects', { from_id: fromId, into_id: intoId })); emit(); },
  async deleteProject(id, ref) { ok(await sb.rpc('delete_project', { pid: id, confirm_ref: ref })); emit(); },
  async updatePayment(id, patch) { const row = {}; ['label', 'amount', 'due_date'].forEach((k) => { if (k in patch) row[k] = k === 'amount' ? Number(patch[k]) : patch[k]; }); ok(await sb.from('payments').update(row).eq('id', id)); emit(); },
  async deletePayment(id) { ok(await sb.from('payments').delete().eq('id', id)); emit(); },
  // Money in (0055): the date a person enters, by whom; undoing it needs a reason. Both are in the project's history.
  async markPaid(paymentId, { paid_on, note = '' } = {}) { ok(await sb.rpc('mark_paid', { pay: paymentId, paid_on, note })); emit(); },
  async voidPayment(paymentId, reason) { ok(await sb.rpc('void_payment', { pay: paymentId, reason })); emit(); },

  // One transaction from the stage the row really has (set_stage, migration 0049): two people at once cannot
  // write a wrong "from" stage into the history.
  async setStage(pid, to, { note = '', visible = true, next_step, due_at } = {}) {
    // A stage change that says nothing about the date keeps it (audit 28.11.2026: sending a quotation cleared it).
    if (due_at === undefined) due_at = ok(await sb.from('projects').select('due_at').eq('id', pid).single())?.due_at ?? null;
    ok(await sb.rpc('set_stage', { pid, to_stage: to, note, visible, next_step: next_step === undefined ? null : next_step, due_at: due_at !== undefined ? due_at : null }));
    emit();
  },

  async updateProject(pid, patch) {
    // survey_at too (BP-R4-03: the survey date was dropped here while the toast said it was saved); name (BP-R4-42).
    // Returns the fields that really changed, so the message can say what happened.
    const allowed = {}; ['assignee_id', 'next_step', 'due_at', 'delivery_at', 'install_at', 'survey_at', 'name'].forEach((k) => { if (k in patch) allowed[k] = patch[k]; });
    if (!Object.keys(allowed).length) return [];
    const before = ok(await sb.from('projects').select(Object.keys(allowed).join(', ')).eq('id', pid).maybeSingle());
    if (!before) throw new Error('Project not found.');
    const same = (a, b) => (a ? new Date(a).getTime() || a : null) === (b ? new Date(b).getTime() || b : null);
    const changed = Object.keys(allowed).filter((k) => !same(before[k], allowed[k]));
    if (!changed.length) return [];
    const row = ok(await sb.from('projects').update(allowed).eq('id', pid).select('id').maybeSingle());
    if (!row) throw new Error('Not saved: you cannot change this project.');
    emit(); return changed;
  },
  async updateInternal(pid, patch) { ok(await sb.from('project_internal').update({ ...patch, updated_at: new Date().toISOString() }).eq('project_id', pid)); emit(); },
  async listStaff() { return cached('staff', 5 * 60e3, async () => ok(await sb.from('profiles').select(PROFILE).eq('role', 'staff'))); },

  async notifications() {
    const { data: { user } } = await authUser();
    if (!user) return [];
    return ok(await sb.from('notifications').select('*').eq('user_id', user.id).order('created_at', { ascending: false }).limit(50));
  },
  async markRead(ids = 'all') {
    const { data: { user } } = await authUser();
    let q = sb.from('notifications').update({ read_at: new Date().toISOString() }).eq('user_id', user.id).is('read_at', null);
    if (ids !== 'all') q = q.in('id', ids);
    ok(await q);
  },
  async fileUrl(doc) {
    if (!doc.storage_path) return null;
    const data = ok(await sb.storage.from(BUCKET).createSignedUrl(doc.storage_path, 300));
    return data.signedUrl;
  },
};

// Offline queue (UX audit U3). Without a connection, these changes are kept in this browser and sent, in order,
// as soon as it is back; the page shows how many are waiting. Only simple changes are queued:
// tasks, notes and messages, the facts of a project. Nothing else is attempted offline.
// navigator.onLine alone is not trusted (feedback BP-MAIL-03, 29.11.2026: Chrome on Windows reported "offline" with a
// working connection): a change is always tried first and kept only when the request itself could not go out.
const QUEUE_KEY = 'bp-crm-queue';
const QUEUED = ['addTask', 'setTaskDone', 'updateTask', 'addMessage', 'updateInternal', 'updateProject'];
const readQ = () => { try { return JSON.parse(localStorage.getItem(QUEUE_KEY) || '[]'); } catch { return []; } };
const writeQ = (q) => { try { localStorage.setItem(QUEUE_KEY, JSON.stringify(q)); return true; } catch { return false; } };
// All tabs append and acknowledge under a short lock. Never block additions on a network call.
const editQueue = (edit) => navigator.locks ? navigator.locks.request(QUEUE_KEY, edit) : edit();
// Only a request that could not go out; a TypeError from the page's own code is not "offline" (BP-K-20).
const noNetwork = (err) => OFFLINE.test(err?.cause?.message || err?.message || err);
const sessionAccount = async () => (await sb.auth.getSession()).data.session?.user?.id ?? null;
const forAccount = (job, account) => !job.account || job.account === account;
const retryArgs = (name, args) => {
  if (name === 'addTask') return [{ ...args[0], id: args[0].id || crypto.randomUUID() }];
  if (name === 'addMessage') {
    const [pid, body, internal = false, id = crypto.randomUUID()] = args;
    return [pid, body, internal, id];
  }
  return args;
};
// Can the CRM reach its server right now? Any answer (even an error status) means the network works.
store.ping = async () => {
  // Through the same API the CRM uses (the auth health URL is refused by the browser across origins, BP-K-20).
  try { const { error } = await sb.from('profiles').select('id', { head: true }).limit(1); return !(error && /fetch|network|load failed/i.test(String(error.message || error))); } catch { return false; }
};
const real = {};
const runChange = (name, args, account) => ['addTask', 'addMessage'].includes(name)
  ? real[name](...args, account)
  : real[name](...args);
QUEUED.forEach((name) => {
  real[name] = store[name].bind(store);
  store[name] = async (...input) => {
    const account = who === undefined ? await sessionAccount() : who;
    const args = retryArgs(name, input);
    try { return await runChange(name, args, account); } catch (err) {
      if (!noNetwork(err) || !account) throw err;
      const saved = await editQueue(() => writeQ([...readQ(), { name, args, at: new Date().toISOString(), account }]));
      if (!saved) throw err;
      dispatchEvent(new Event('bp-queue')); return null;
    }
  };
});
store.queued = () => who ? readQ().filter((job) => forAccount(job, who)).length : 0;
function prepareQueuedChange(account) {
  return editQueue(() => {
    const queue = readQ(), index = queue.findIndex((job) => forAccount(job, account));
    if (index < 0) return null;
    const job = queue[index];
    if (job.account) return job;
    // Older entries have no account or record ID. Save those once before attempting the write.
    const ready = { ...job, account, args: retryArgs(job.name, job.args) };
    queue[index] = ready;
    return writeQ(queue) ? ready : null;
  });
}
let flushing = false;
async function drainQueue() {
  if (flushing || !readQ().length) return 0;
  flushing = true; let sent = 0, failed = 0;
  try {
    const account = await sessionAccount();
    if (!account) return 0;
    while (who === undefined || who === account) {
      const job = await prepareQueuedChange(account);
      if (!job || (who !== undefined && who !== account)) break;
      try { await runChange(job.name, job.args, account); sent += 1; } catch (err) {
        if (noNetwork(err) || err === accountChanged) break;
        failed += 1; console.warn('Queued change not saved', job.name, err.message);
      }
      // Re-read after the await to preserve appended jobs and jobs owned by a different account.
      const removed = await editQueue(() => {
        const queue = readQ(), index = queue.findIndex((entry) => forAccount(entry, account));
        if (JSON.stringify(queue[index]) !== JSON.stringify(job)) return false;
        queue.splice(index, 1);
        return writeQ(queue);
      });
      if (!removed) break;
    }
  } finally { flushing = false; dispatchEvent(new CustomEvent('bp-queue', { detail: { sent, failed } })); }
  if (sent) emit();
  return sent;
}
// One active flusher across tabs. Older browsers retain the in-page guard.
store.flushQueue = () => navigator.locks
  ? navigator.locks.request(QUEUE_KEY + ':flush', { ifAvailable: true }, (lock) => lock ? drainQueue() : 0)
  : drainQueue();
addEventListener('online', () => store.flushQueue());
if (readQ().length) setTimeout(() => store.flushQueue(), 1500);

// One question, one request (26.12.2026: opening Email read the same list three times over). Parts of the screen that ask
// for the same thing while it is on its way, or within three seconds of the answer, share it, each with a copy of its own;
// any change in between, made here or announced by the server, asks again.
const shared = new Map();
['listMail', 'listProjects', 'portalWaiting', 'mailHealth', 'mailAccounts', 'mailUnfetched', 'listSpamSenders', 'listMailContacts', 'mailSettings', 'listMailReplying', 'clientUntold', 'notifications'].forEach((name) => {
  const read = store[name].bind(store);
  store[name] = (...args) => {
    const key = `${name} ${JSON.stringify(name === 'listMail' ? { pid: null, unassigned: false, lim: 500, ...args[0] } : args)}`, hit = shared.get(key);
    if (hit && hit.gen === gen && (!hit.at || Date.now() - hit.at < 3000)) return hit.p.then((x) => structuredClone(x));
    const p = read(...args), kept = { gen, at: 0, p }; shared.set(key, kept); p.then(() => { kept.at = Date.now(); }, () => {}); p.catch(() => { if (shared.get(key)?.p === p) shared.delete(key); });
    return p.then((x) => structuredClone(x));
  };
});
const READS = /^(list|get|on)[A-Z]|^mail(Health|Accounts|Settings|Unfetched|Stats|ThreadLog)$|^portalWaiting$|^personProjects$|^(documentBlob|estimateMediaBlob)$|^search|^(orders?Mails|orderMailOptions|ordersOfMail|myMailBoxes|teamAddresses|portalReaders|portalDelivery|quotedProjects|clientUntold|mailThreads?|mailFolders|mailAttachment|mailReplying|projectPeople|projectCompanies|projectFootprint|paymentsMismatch|projectMargin|stageHistory|notifications|watchers)$|Url$/;
Object.keys(store).filter((name) => typeof store[name] === 'function' && !READS.test(name)).forEach((name) => {
  const write = store[name].bind(store);
  store[name] = (...args) => { gen += 1; const r = write(...args); r?.finally?.(() => { gen += 1; }).catch(() => {}); return r; };
});
