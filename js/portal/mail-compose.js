// Mail client (agent B, 29.11.2026): writing an email from the CRM: new, reply, reply all, forward. STAFF ONLY.
// One composer for the Email view and the project card: a panel on the right on a computer, a bottom sheet on a
// phone. Nothing is sent from the form itself: "Review" shows the recipients, the subject, the files and the text
// once more, and only the button on that screen calls mail-send with confirm:true (UX audit 27.11, F5).
// Files go BY REFERENCE: an attachment of an email already in the CRM or a document of the project. Nothing is
// uploaded from the computer here (it would copy files the CRM already keeps; put a new file in Documents first).
// What is typed is a draft of its own (mail-drafts.js) until it is sent or discarded; several can wait at once.
import { store } from './store.js';
import { esc, ago, fmtDate, fmtMoney, fmtSize as sizeOf, $, $$, toast } from './core.js';
import { tr } from './i18n.js';
import { linker, bindLinkers } from './linker.js';
import { invalid, clearForm, askText } from './flows.js';
import { begin, reopen, keep, push, check, remove, removeById, drafts, draftsOf, syncDrafts, setOpen, isFull, isSending, markSending } from './mail-drafts.js';

// ---------- small shared parts (the Email view uses them too) ----------
const svg = (d, cls = 'ico') => `<svg class="${cls}" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
export const MI = {
  reply: svg('<path d="M10 7 5 12l5 5"/><path d="M5 12h9a5 5 0 0 1 5 5v1"/>'),
  replyAll: svg('<path d="M11 7 6 12l5 5"/><path d="M7 7l-5 5 5 5"/><path d="M6 12h8a5 5 0 0 1 5 5v1"/>'),
  forward: svg('<path d="m14 7 5 5-5 5"/><path d="M19 12h-9a5 5 0 0 0-5 5v1"/>'),
  pin: svg('<path d="M9 4h6l-1 5 3 3v2H7v-2l3-3z"/><path d="M12 14v6"/>'),
  done: svg('<circle cx="12" cy="12" r="8.5"/><path d="m8.5 12.3 2.4 2.4 4.6-5"/>'),
  spam: svg('<path d="M8.5 3.5h7l5 5v7l-5 5h-7l-5-5v-7z"/><path d="M12 8v5"/><path d="M12 16v.01"/>'),
  undo: svg('<path d="M9 8 5 12l4 4"/><path d="M5 12h9a5 5 0 0 1 0 10h-2"/>'),
  back: svg('<path d="M15 5 8 12l7 7"/>'),
  clip: svg('<path d="m20 11-8.5 8.5a5 5 0 0 1-7-7L13 4a3.5 3.5 0 0 1 5 5l-8.5 8.5a2 2 0 0 1-3-3L14 7"/>'),
  pen: svg('<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13.5 6.5 4 4"/>'),
  close: svg('<path d="M6 6l12 12M18 6 6 18"/>'),
  send: svg('<path d="M4 12 20 4l-6 16-3-7z"/><path d="m11 13 9-9"/>'),
  person: svg('<circle cx="12" cy="8" r="3.5"/><path d="M5 20c.5-3.6 3.3-5.5 7-5.5s6.5 1.9 7 5.5"/>'),
  cog: svg('<circle cx="12" cy="12" r="3"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1"/>'),
  hide: svg('<path d="M4 4l16 16"/><path d="M10.6 6.1A9 9 0 0 1 12 6c5.5 0 9 6 9 6a15 15 0 0 1-2.7 3.4M6.6 7.6C4 9.3 3 12 3 12s3.5 6 9 6a8.6 8.6 0 0 0 4-.9"/>'),
};
// One way of writing sizes in the whole CRM (core.js, 1 MB = 1 000 000 bytes; feedback BP-MAIL-08).
export const fmtSize = (n) => (!n ? '' : sizeOf(n));
export const LIMIT = 10e6; // warn from 10 MB as shown (mail-send itself takes up to 10 MiB, OVH guarantees 10 MB)
// The kind of file, from its type or its name: a coloured badge in the chip says it at a glance.
export function fileKind(a) {
  const t = String(a.type || '').toLowerCase(), n = String(a.name || '').toLowerCase(), ext = (n.match(/\.([a-z0-9]{1,5})$/) || [])[1] || '';
  if (t.includes('pdf') || ext === 'pdf') return { k: 'pdf', label: 'PDF' };
  if (t.startsWith('image/') || /^(jpe?g|png|gif|webp|heic|bmp|tiff?)$/.test(ext)) return { k: 'img', label: ext ? ext.toUpperCase().replace('JPEG', 'JPG') : 'IMG' };
  if (/sheet|excel|csv/.test(t) || /^(xlsx?|csv|ods)$/.test(ext)) return { k: 'xls', label: ext ? ext.toUpperCase() : 'XLS' };
  if (/word|document|rtf|text\//.test(t) || /^(docx?|odt|rtf|txt)$/.test(ext)) return { k: 'doc', label: ext ? ext.toUpperCase() : 'DOC' };
  if (/zip|compressed|rar|7z/.test(t) || /^(zip|rar|7z|gz)$/.test(ext)) return { k: 'zip', label: 'ZIP' };
  if (/dwg|dxf|cad/.test(t) || /^(dwg|dxf|skp|ifc)$/.test(ext)) return { k: 'cad', label: ext.toUpperCase() };
  return { k: 'file', label: ext ? ext.toUpperCase().slice(0, 4) : tr('File') };
}
export const fileBadge = (a) => { const f = fileKind(a); return `<span class="mx-fb mx-fb-${f.k}" aria-hidden="true">${esc(f.label)}</span>`; };

// An attachment of an email: the file itself (a Blob). Newer store: mailAttachment(id, i); older: a signed URL.
export async function attachmentBlob(m, i) {
  if (store.mailAttachment) return store.mailAttachment(m.id, i);
  const a = (m.attachments || [])[i];
  if (a?.path && store.mailFileUrl) { const url = await store.mailFileUrl(a.path); if (url) return (await fetch(url)).blob(); }
  throw new Error(a && !a.path ? 'This file is kept in Zimbra only.' : 'Files are not stored in demo mode.');
}
// A chip opens the viewer (js/portal/viewer.js, when it is there) with every file of the email, so one can page
// through them; without it the file is saved (a blob URL), as before.
export async function openAttachment(m, index) {
  const items = (m.attachments || []).map((a, i) => ({ name: a.name, type: a.type, size: a.size, load: () => attachmentBlob(m, i) }));
  if (!items[index]) return;
  const v = await import('./viewer.js').catch(() => null);
  if (v?.openViewer) { v.openViewer(items, index); return; }
  try {
    const blob = await items[index].load();
    const url = URL.createObjectURL(blob), a = document.createElement('a');
    a.href = url; a.download = items[index].name || 'attachment'; a.rel = 'noopener'; document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60e3);
  } catch (err) { toast(tr(err.message), { tone: 'error' }); }
}

// ---------- addresses ----------
export const OUR = /@brickandpane\.co\.uk$/i;
const EMAIL = /^[^@\s<>,;]+@[^@\s<>,;]+\.[^@\s<>,;]+$/;
const splitAddrs = (v) => String(v || '').split(/[,;\s]+/).map((x) => x.trim().replace(/^<|>$/g, '')).filter(Boolean);
const uniq = (xs) => [...new Map(xs.filter(Boolean).map((x) => [x.toLowerCase(), x])).values()];

let boxes = null, all = null; // boxes: the mailboxes I may send from (mine and contact@); all: every company mailbox
export const loadBoxes = async () => {
  all ||= store.teamAddresses ? await store.teamAddresses().catch(() => []) : store.mailAccounts ? (await store.mailAccounts().catch(() => [])).map((a) => a.address) : [];
  boxes ||= store.myMailBoxes ? await store.myMailBoxes().catch(() => all) : all;
  return boxes;
};
let myEmail = '';
// Address book (BP-R4-01): the team's mailboxes first (rank 0), then the people on this email's project (rank 1), then
// everyone else (rank 2: people, companies, who wrote to us). Only rank 0 and 1 are ever highlighted on their own, so
// Enter never picks someone outside the company and the project.
let book = null, bookAt = 0;
async function addressBook() {
  if (book && Date.now() - bookAt < 60e3) return book;
  await loadBoxes();
  const [people, cos, mail, staff] = await Promise.all([
    store.listPeople ? store.listPeople().catch(() => []) : [], store.listCompanies ? store.listCompanies().catch(() => []) : [], store.listMail ? store.listMail({}).catch(() => []) : [],
    store.listStaff ? store.listStaff().catch(() => []) : [],
  ]);
  const m = new Map();
  const add = (email, name, sub = '', rank = 2) => { const e = String(email || '').trim(); if (!EMAIL.test(e) || m.has(e.toLowerCase())) return; m.set(e.toLowerCase(), { email: e, name: name || '', sub, rank }); };
  const who = (addr) => { const local = addr.split('@')[0].toLowerCase(); return staff.find((s) => String(s.full_name || '').toLowerCase().split(/\s+/)[0] === local)?.full_name || ''; };
  (all || []).forEach((a) => add(a, /^contact@/i.test(a) ? 'Brick & Pane' : who(a), tr('Brick & Pane team'), 0));
  people.forEach((p) => add(p.email, p.full_name, p.job_title || ''));
  cos.forEach((c) => add(c.email, c.name, tr('Company')));
  mail.forEach((x) => { if (x.direction === 'in') add(x.from_addr, x.from_name); else (x.to_addrs || []).forEach((a) => add(a, '')); });
  book = [...m.values()]; bookAt = Date.now(); return book;
}
// The people on a project, by address (rank 1), kept for a minute per project.
const projBook = new Map();
async function projectAddrs(pid) {
  if (!pid) return new Set();
  const hit = projBook.get(pid); if (hit && Date.now() - hit.at < 60e3) return hit.set;
  const ppl = store.projectPeople ? await store.projectPeople(pid).catch(() => []) : [];
  const set = new Set(ppl.map((x) => String(x.person?.email || '').toLowerCase()).filter(Boolean));
  projBook.set(pid, { at: Date.now(), set }); return set;
}
// Ranking: rank, then a name or address that starts with what is typed, then the rest.
export function rankBook(list, q, projSet = new Set()) {
  const qq = String(q || '').trim().toLowerCase(); if (!qq) return [];
  return list.map((x) => ({ ...x, rank: x.rank === 0 ? 0 : projSet.has(x.email.toLowerCase()) ? 1 : x.rank ?? 2 }))
    .filter((x) => `${x.name} ${x.email}`.toLowerCase().includes(qq))
    .map((x) => ({ x, s: x.rank * 10 + (x.email.toLowerCase().startsWith(qq) || x.name.toLowerCase().split(/\s+/).some((w) => w.startsWith(qq)) ? 0 : 5) }))
    .sort((a, b) => a.s - b.s || a.x.email.localeCompare(b.x.email)).map((r) => r.x);
}

// ---------- state and draft ----------
let st = null; // the email being written: a draft of its own from the first change (mail-drafts.js, 0090)
// Kept in this browser at once and on the server a moment later (BP-K-60: another computer, a cleared browser).
const timers = new WeakMap(); // one per draft: a file finishing its upload never holds up the email open now
const saveDraft = (d = st) => {
  if (!d) return;
  keep(d); if (d === st) drawNote();
  clearTimeout(timers.get(d)); timers.set(d, setTimeout(() => sendUp(d), 1500));
};
const sendUp = (d) => { clearTimeout(timers.get(d)); return push(d).then((r) => { if (d === st) { drawNote(); drawSaved(); } return (r === 'newer' || r === 'gone') && !d.dead ? push(d) : r; }); }; // split off: the new one goes up at once
const unsaved = (d) => !!d && !!d.v && d.v !== d.sv;
addEventListener('visibilitychange', () => { if (document.hidden && unsaved(st)) sendUp(st); }); // leaving the tab: now, not in a moment
export const loadDrafts = async (force = false) => syncDrafts(force, await loadBoxes());
const hasContent = (d) => !!(d && d.touched); // typed or changed by hand: an untouched reply is not a draft to keep

// The list of drafts: who it goes to, the subject, when, which conversation or project; opened or discarded from here.
const KIND = { new: 'New email', reply: 'Reply', replyAll: 'Reply all', forward: 'Forward' };
export function draftList() {
  const dlg = document.createElement('dialog'); dlg.className = 'mx-ask mx-drafts'; dlg.setAttribute('aria-labelledby', 'mx-drafts-h');
  let go = null;
  const tags = (d) => [d.unclear ? 'may have gone already' : '', d.split === 'newer' ? 'another version' : '', isSending(d.id) ? 'being sent' : '', d.server === 'full' && !d.sv ? 'in this browser only' : ''].filter(Boolean).map((x) => `<span class="mx-pill${x === 'may have gone already' ? ' is-bad' : ''}">${esc(tr(x))}</span>`).join('');
  const paint = () => {
    const list = drafts(), was = document.activeElement?.closest?.('.mx-drafts [data-draft]')?.dataset.draft, wasX = document.activeElement?.matches?.('[data-draft-x]'), y = $('ul', dlg)?.scrollTop || 0;
    if ($('[data-sure]', dlg)) return; // being asked "for good?": the list stands still
    dlg.innerHTML = `<h2 id="mx-drafts-h" tabindex="-1">${tr('Drafts')}</h2>
      ${isFull() ? `<p class="mx-warn" role="status">${esc(fullText())}</p>` : ''}
      ${list.length ? `<ul>${list.map((d) => `<li data-draft="${esc(d.id)}"><button type="button" class="mx-draft-o" data-draft-open><strong>${esc(String(d.subject || '').trim() || tr('(no subject)'))}</strong>
          <span>${esc((d.to || []).length ? `${tr('To')} ${d.to.join(', ')}` : tr('No recipient yet'))}</span>
          <span class="note">${esc([tr(KIND[d.mode] || KIND.new), d.project_id ? d.project_label : '', ago(d.at)].filter(Boolean).join(' · '))}</span>${tags(d) ? `<span class="mx-draft-t">${tags(d)}</span>` : ''}</button>
        <button type="button" class="btn btn-sm btn-text" data-draft-x aria-label="${esc(tr('Discard the draft: {subject}', { subject: String(d.subject || '').trim() || tr('(no subject)') }))}">${tr('Discard')}</button></li>`).join('')}</ul>` : `<p>${tr('No drafts.')}</p>`}
      <div class="mx-ask-acts"><button type="button" class="btn btn-sm btn-ghost" data-draft-close>${tr('Close')}</button></div>`;
    if ($('ul', dlg)) $('ul', dlg).scrollTop = y;
    const li = was && $(`[data-draft="${CSS.escape(was)}"]`, dlg);
    (li ? $(wasX ? '[data-draft-x]' : '[data-draft-open]', li) : $('[data-draft-open], [data-draft-close]', dlg))?.focus({ preventScroll: !!li });
  };
  dlg.addEventListener('click', async (e) => {
    if (e.target === dlg || e.target.closest('[data-draft-close]')) { dlg.close(); return; }
    const id = e.target.closest('[data-draft]')?.dataset.draft; if (!id) return;
    if (e.target.closest('[data-draft-open]')) { go = id; dlg.close(); return; }
    const x = e.target.closest('[data-draft-x]'); if (!x || x.disabled) return;
    if (!x.dataset.sure) { $$('[data-sure]', dlg).forEach((b) => { delete b.dataset.sure; b.textContent = tr('Discard'); b.classList.remove('is-danger'); }); x.dataset.sure = '1'; x.textContent = tr('Discard for good?'); x.removeAttribute('aria-label'); x.classList.add('is-danger'); return; }
    if (isSending(id)) { toast(tr('This email is being sent.')); return; }
    x.disabled = true; const next = (x.closest('li').nextElementSibling || x.closest('li').previousElementSibling)?.dataset.draft;
    const out = await removeById(id); x.disabled = false; delete x.dataset.sure;
    said(out); paint(); if (next) $(`[data-draft="${CSS.escape(next)}"] [data-draft-open]`, dlg)?.focus();
  });
  document.addEventListener('mx:draft', paint);
  dlg.addEventListener('close', () => {
    document.removeEventListener('mx:draft', paint); dlg.remove();
    // The page may have been drawn again meanwhile: the focus goes to the button as it is now.
    const b = $$('[data-mx-resume]').find((x) => !x.hidden) || $('[data-mx-new], [data-mail-new]'); b?.focus({ preventScroll: true });
    if (go) resume(go);
  });
  document.body.append(dlg); paint(); dlg.showModal(); $('[data-draft-open], [data-draft-close]', dlg)?.focus();
  loadDrafts(true).catch(() => {});
}
const fullText = () => tr('You have 30 drafts, the most we keep. The newest one stays in this browser only: send or discard another to make room.');
const said = (out) => { if (out === 'failed') toast(tr('The draft could not be discarded: the connection failed. Try again.'), { tone: 'error' }); else if (out === 'newer') toast(tr('This draft was changed in another window meanwhile. That version stays in Drafts.'), { tone: 'error' }); else toast(tr('Draft discarded.')); };

const uploading = new WeakSet();
const docsOf = new Map(); // project id → its documents (those with a file)
async function loadDocs(pid) {
  if (!pid) return [];
  if (!docsOf.has(pid)) {
    const request = store.getProject(pid).then((d) => (d?.documents || []).filter((x) => x.kind !== 'link')).catch((err) => {
      if (docsOf.get(pid) === request) docsOf.delete(pid);
      toast(tr(err.message), { tone: 'error' });
      return [];
    });
    docsOf.set(pid, request);
  }
  return docsOf.get(pid);
}

// The quotation in force on a project: of kind "quote", with an amount, not replaced or withdrawn; the newest (0083).
export const isOffer = (d) => d.kind === 'quote' && Number(d.amount) > 0 && !d.superseded_at;
export async function currentOffer(pid, quoteId = null) {
  docsOf.delete(pid);
  return (await loadDocs(pid)).filter((d) => isOffer(d) && (!quoteId || d.quote_id === quoteId)).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0] || null;
}
// In the language of the quotation; the amounts are in the PDF only, so the two can never differ.
export const offerText = (d) => (/^Oferta\b/.test(d.title) ? `Dzień dobry,\n\nw załączniku przesyłamy ofertę: ${d.title}${d.version ? ` (${d.version})` : ''}.\n\nW razie pytań lub zmian prosimy o odpowiedź na tego maila.` : `Hello,\n\nPlease find attached our quotation: ${d.title}${d.version ? ` (${d.version})` : ''}.\n\nIf you have any questions or would like something changed, just reply to this email.`);

// My draft of this very email: an answer in the conversation to the same people, or a new one with the same subject on
// the same project (an order). sameWho is false for a draft in the conversation written to somebody else (a supplier).
function draftFor({ mode, m, pid, threadIds, subject }) {
  if (!m) return subject ? drafts().filter((d) => !isSending(d.id) && d.mode === 'new' && d.subject === subject && (d.project_id || null) === (pid || null)).map((d) => ({ d, sameWho: true }))[0] : null;
  const answer = (x) => x === 'reply' || x === 'replyAll', low = (a) => String(a || '').toLowerCase();
  const party = (m.direction === 'out' ? m.to_addrs || [] : [m.from_addr, ...(m.reply_to_addrs || [])]).map(low);
  return draftsOf(threadIds?.length ? [...threadIds, m.id] : [m.id]).filter((d) => !isSending(d.id) && answer(d.mode) === answer(mode))
    .map((d) => ({ d, sameWho: d.reply_to === m.id || !(d.to || []).length || [...d.to, ...(d.cc || [])].some((a) => party.includes(low(a))) }))
    .sort((a, b) => b.sameWho - a.sameWho)[0] || null;
}

// Opens the composer. mode: new | reply | replyAll | forward. m: the email answered or passed on.
let templates = [], signature = '';
async function loadSettings() { if (!store.mailSettings) return; try { const v = await store.mailSettings(); templates = Array.isArray(v.templates) ? v.templates : []; signature = v.signature || ''; } catch { /* none yet */ } }
// lead: what our answer starts with, above the signature. attach: ids or titles of the project's documents to tick at once (the order PDF the CRM just filed, BP-R3-14).
// fresh: a new email although a draft of this one exists (asked for in the draft itself).
export async function compose(opts = {}) {
  const { mode = 'new', m = null, pid = null, pidLabel = '', to = '', thread = null, threadIds = null, seenIds = null, subject: subj0 = '', text: text0 = '', lead = '', attach = [], forSupplier = false, order = null, fresh = false } = opts;
  if (wrap) close();
  await Promise.all([loadDrafts(true), loadSettings(), store.getUser().then((u) => { myEmail = String(u?.email || '').toLowerCase(); }).catch(() => {})]);
  // Reply where I have a draft opens that draft. An email that comes written (a quotation, an order) or a forward is a new
  // one beside it: the draft stays, and is named at the top.
  const mine = draftFor({ mode, m, pid, threadIds, subject: subj0 });
  if (mine && !fresh && mine.sameWho && m && mode !== 'forward' && !lead && !attach.length) { again = { ...opts, fresh: true }; if (openDraft(mine.d.id, { kind: 'mine', at: mine.d.at })) return; }
  const low = (a) => String(a || '').toLowerCase();
  const has = (a) => boxes.some((b) => low(b) === low(a));
  // Replying: from my own mailbox when it got the email, else the mailbox it came to if I may use it, else contact@.
  const rcpts = m ? [...(m.to_addrs || []), ...(m.cc_addrs || [])].map(low) : [];
  const own = boxes.find((b) => low(b) === myEmail);
  const from = (m && own && rcpts.includes(low(own))) ? own : m && has(m.account) ? m.account : m && m.direction === 'out' && has(m.from_addr) ? m.from_addr : own || boxes.find((b) => /^contact@/i.test(b)) || boxes[0] || '';
  const who = m ? (m.from_name || m.from_addr) : '';
  const subj = String(m?.subject || '');
  // The history under an answer: a very long one is cut, the server takes 50,000 characters.
  const cut = (t, n) => { const s = String(t || ''); return s.length > n ? `${s.slice(0, n).replace(/\n[^\n]*$/, '')}\n[${tr('… earlier text left out')}]` : s; };
  const quote = (t) => cut(t, 20000).split('\n').map((l) => `> ${l}`).join('\n');
  let answersTo = null;
  let toL = splitAddrs(to), ccL = [], subject = subj0, text = text0; // a new email may come written (an order to a supplier)
  if (m && (mode === 'reply' || mode === 'replyAll')) {
    // Relative to me, not to where the CRM filed it (BP-K-63): the answer goes to whoever wrote it — a colleague too —
    // unless I wrote it, then to the people I wrote to. Mine = the mailbox I send from and my own address.
    const mine = (a) => low(a) === low(from) || (myEmail && low(a) === myEmail);
    // Where the sender asked for answers (Reply-To, 0085): a form or a tender system writes from an address nobody reads.
    const asked = (m.reply_to_addrs || []).filter((a) => EMAIL.test(a) && !OUR.test(a) && !mine(a));
    toL = mine(m.from_addr) ? (m.to_addrs || []).filter((a) => !mine(a)) : asked.length ? asked : [m.from_addr];
    if (asked.length && !mine(m.from_addr)) answersTo = { from: m.from_addr, to: asked };
    if (!toL.length) toL = [...(m.to_addrs || [])];
    if (mode === 'replyAll') ccL = uniq([...(m.to_addrs || []), ...(m.cc_addrs || [])]).filter((a) => !mine(a) && !toL.some((t) => low(t) === low(a)));
    subject = /^\s*re\s*:/i.test(subj) ? subj : `Re: ${subj}`;
    text = `\n\n${tr('On {date}, {who} wrote:', { date: fmtDate(m.sent_at, true), who })}\n${quote(m.body_text)}`;
  } else if (m && mode === 'forward') {
    subject = /^\s*(fwd?|fw)\s*:/i.test(subj) ? subj : `Fwd: ${subj}`;
    text = `\n\n---------- ${tr('Forwarded message')} ----------\n${tr('From')}: ${m.from_name ? `${m.from_name} <${m.from_addr}>` : m.from_addr}\n${tr('Date')}: ${fmtDate(m.sent_at, true)}\n${tr('Subject')}: ${subj}\n${tr('To')}: ${(m.to_addrs || []).join(', ')}\n\n${cut(m.body_text, 45000)}`;
  }
  // The person's signature goes under what they write, above the quoted email (BP-K-10).
  if (signature) text = mode === 'new' ? `${text}\n\n-- \n${signature}` : `\n\n-- \n${signature}${text}`;
  if (lead) text = lead + text;
  // The project of the email. Several fit when the same person has more than one: then the person chooses, open ones first.
  const list0 = pid || !m ? [] : await store.listProjects().catch(() => []);
  const fit = (m?.projects || []).map((id) => list0.find((p) => p.id === id)).filter(Boolean), openFit = fit.filter((p) => !p.archived_at && !['closed', 'completed'].includes(p.stage));
  const project = pid || m?.manual_project || m?.project_id || (fit.length < 2 ? (m?.projects || [])[0] : openFit.length === 1 ? openFit[0].id : null) || null;
  const askProject = project || fit.length < 2 ? null : (openFit.length ? openFit : fit).map((p) => ({ id: p.id, label: `${p.ref} · ${p.name}` }));
  const atts = (m?.attachments || []).map((a, i) => ({ key: `mail:${m.id}:${i}`, kind: 'mail', message_id: m.id, index: i, name: a.name, type: a.type, size: a.size || 0 }));
  const draft = {
    mode, from, to: uniq(toL), cc: ccL, subject, text, reply_to: m && mode !== 'forward' && mode !== 'new' ? m.id : null, forward_of: m && mode === 'forward' ? m.id : null,
    // Someone waits for our answer here: the check screen asks whether this is the full one (0078). A supplier needs no tick.
    asksFull: !!m && mode !== 'forward' && mode !== 'new' && m.queue?.ball === 'us' && !m.queue.reason.startsWith('supplier_'), full: false,
    thread: thread || (m ? m.id : null), threadIds: threadIds || null, seenIds: seenIds || threadIds || null, forSupplier, known: uniq([...toL, ...ccL]).map((a) => a.toLowerCase()), project_id: project, project_label: pidLabel, mailAtts: atts, picks: Object.fromEntries(atts.map((a) => [a.key, mode === 'forward' && !(m.attachments[a.index] || {}).inline])), copy_me: false, step: 'edit', showCc: ccL.length > 0, attach,
  };
  Object.assign(draft, { answersTo, askProject, send_id: crypto.randomUUID(), order });
  if (project && !pidLabel) { const p = (await store.listProjects().catch(() => [])).find((x) => x.id === project); if (p) draft.project_label = `${p.ref} · ${p.name}`; }
  if (wrap) close(); // opened meanwhile
  st = begin(draft); note = mine ? { kind: 'other', id: mine.d.id, at: mine.d.at } : null;
  open();
}
// Back to one of the drafts.
let again = null, note = null; // again: how to start a new one instead; note: what the top of the email says about drafts
function openDraft(id, say = null) {
  if (isSending(id)) { toast(tr('This email is being sent.')); return true; }
  const d = reopen(id); if (!d) return false;
  if (wrap) close();
  st = { ...d, step: 'edit' }; note = say; open(); return true;
}
export async function resume(id) {
  await Promise.all([loadDrafts(), loadSettings()]);
  if (!openDraft(id)) toast(tr('This draft is no longer here: it was sent or discarded in another window.'), { tone: 'error' });
}
// Which draft this is, and what happened to it elsewhere: said at the top, in both steps.
function drawNote() {
  const head = $('.mx-compose .mx-c-head', wrap || document.createElement('div')); if (!head || !st) return;
  const when = note ? fmtDate(note.at, true) : '';
  const says = [
    note?.kind === 'mine' ? [tr('Your draft from {when}.', { when }), 'new', tr('Start a new one instead')] : note?.kind === 'other' ? [tr('You have another draft of this email, from {when}. It stays in Drafts.', { when }), 'open', tr('Open that one')] : null,
    st.split === 'newer' ? [tr('This draft was changed in another window. That version stays in Drafts, and what you write here is a separate draft.')] : st.split === 'gone' ? [tr('This draft was sent or discarded in another window. What you write here is a new draft: check the conversation before you send.')] : null,
    st.server === 'full' && !st.sv ? [fullText()] : null,
  ].filter(Boolean);
  let p = $('[data-mx-dnote]', wrap); if (!says.length) { p?.remove(); return; }
  if (!p) { p = document.createElement('div'); p.className = 'mx-warn mx-dnote'; p.dataset.mxDnote = ''; p.setAttribute('role', 'status'); head.after(p); }
  const html = says.map(([text, act, label]) => `<p><span>${esc(text)}</span>${act ? ` <button type="button" class="linkish" data-dnote="${act}">${esc(label)}</button>` : ''}</p>`).join('');
  if (p._html === html) return; p._html = html; p.innerHTML = html;
  $('[data-dnote="new"]', p)?.addEventListener('click', () => { close(); compose(again); });
  $('[data-dnote="open"]', p)?.addEventListener('click', () => resume(note.id));
}
const drawSaved = () => { const el = $('[data-mx-saved]', wrap || document.createElement('div')); if (el) el.textContent = tr(st.server === 'saved' ? 'Draft saved: it opens on your other devices too' : 'Draft saved in this browser'); };

// ---------- the panel ----------
let wrap = null;
const mode = () => ({ new: 'New email', reply: 'Reply', replyAll: 'Reply all', forward: 'Forward' }[st?.mode] || 'New email');
// "Kate is writing a reply" (0061): while a reply is open, the conversation says so to the rest of the team.
let beat = null, beatKey = null, penOff = null;
function replying(on) {
  clearInterval(beat); beat = null; penOff?.(); penOff = null;
  if (beatKey && store.mailReplying) store.mailReplying(beatKey, false).catch(() => {});
  beatKey = on && st?.thread && st.mode !== 'new' ? (st.threadIds?.[0] || st.thread) : null;
  if (!beatKey || !store.mailReplying) return;
  const k = beatKey;
  // A lock that does not work is said, not swallowed (0084).
  let failed = false;
  const hold = () => store.mailReplying(k, true).then(() => { failed = false; }, (e) => { console.warn('mail_replying_set', e?.message || e); failed = true; }).then(others);
  // Someone else already on it: say so before two answers go out.
  const ids = st.threadIds || [k]; let seen = '';
  async function others() {
    if (beatKey !== k) return;
    let text = '';
    try {
      const rows = (await store.listMailReplying()).filter((r) => ids.includes(r.thread_key));
      const names = [...new Set(rows.map((r) => r.name).filter(Boolean))].join(', ');
      if (rows.length) text = names ? tr('{names} is writing a reply to this email right now.', { names }) : tr('Someone else is writing a reply to this email right now. Check with them before you send.');
      if (rows.length && !seen) toast(tr('Someone else is writing a reply to this email right now. Check with them before you send.'), { tone: 'error' });
      seen = rows.length ? 'yes' : '';
      if (!text && failed) text = tr('Your colleagues may not see that you are writing this reply: the connection failed. We keep trying.');
    } catch (e) { console.warn('mail_replying_list', e?.message || e); text = tr('We can’t check whether a colleague is answering this email too. We keep trying.'); }
    if (beatKey !== k || !wrap) return;
    penText = text; drawPens();
  }
  hold(); beat = setInterval(hold, 30000);
  penOff = store.onReplying ? store.onReplying(others) : null; // the live channel (0084); every 30 s without it
}
// Said at the top of the reply, in both steps, for as long as it lasts.
let penText = '';
function drawPens() {
  const head = $('.mx-compose .mx-c-head', wrap); if (!head) return;
  let p = $('[data-mx-pens]', wrap); if (!penText) { p?.remove(); return; }
  if (!p) { p = document.createElement('p'); p.className = 'mx-warn mx-pens'; p.dataset.mxPens = ''; p.setAttribute('role', 'status'); head.after(p); }
  if (p.textContent !== penText) p.textContent = penText;
}
function close({ stay = true } = {}) {
  if (!wrap) return;
  replying(false); penText = '';
  // An address typed and not yet made a chip belongs to the draft too.
  if (stay) $$('[data-rcpt]', wrap).forEach((row) => { const input = $('input', row), more = splitAddrs(input.value).filter((a) => EMAIL.test(a) && !st[row.dataset.rcpt].includes(a)); input.value = ''; if (more.length) { st[row.dataset.rcpt].push(...more); changed(st); } });
  const d = st; st = null; setOpen(null); note = null;
  if (stay && unsaved(d)) sendUp(d).catch(() => {}); // only looked at: nothing to save, so no newer version for another window
  document.dispatchEvent(new CustomEvent('mx:draft'));
  const back = wrap._back;
  $$('[data-mx-inert]').forEach((el) => { el.inert = false; el.removeAttribute('data-mx-inert'); });
  wrap.remove(); wrap = null; document.body.classList.remove('mx-compose-open');
  if (back?.isConnected) back.focus({ preventScroll: true });
}
function open() {
  // A new composer or a resumed draft must see files added since the last email.
  docsOf.clear();
  setOpen(st);
  const back = document.activeElement;
  if (!wrap) {
    wrap = document.createElement('div'); wrap.className = 'mx-cwrap'; wrap._back = back;
    wrap.innerHTML = `<div class="mx-cbg" data-mx-close aria-hidden="true"></div><section class="mx-compose" role="dialog" aria-modal="true" aria-labelledby="mx-c-h" data-mx-compose></section>`;
    document.body.append(wrap);
    [...document.body.children].forEach((el) => { if (el !== wrap && !el.inert && el.tagName !== 'SCRIPT' && !el.classList.contains('toast')) { el.inert = true; el.setAttribute('data-mx-inert', ''); } });
    document.body.classList.add('mx-compose-open');
    replying(true);
    $('[data-mx-close]', wrap).addEventListener('click', () => close());
    wrap.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !e.target.closest('[data-linker]:has(.linker-list:not([hidden]))') && !e.target.closest('.mx-rcpt.is-suggesting')) { e.preventDefault(); close(); }
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && st?.step === 'edit') { e.preventDefault(); toReview(); }
    });
    // Pulled down by its handle on a phone, it closes (the draft stays).
    const panel = $('.mx-compose', wrap); let y0 = null, dy = 0;
    panel.addEventListener('touchstart', (e) => { if (!e.target.closest('.mx-c-grip, .mx-c-head') || e.target.closest('button')) return; y0 = e.touches[0].clientY; dy = 0; panel.style.transition = 'none'; }, { passive: true });
    panel.addEventListener('touchmove', (e) => { if (y0 == null) return; dy = Math.max(0, e.touches[0].clientY - y0); panel.style.transform = `translateY(${dy}px)`; }, { passive: true });
    panel.addEventListener('touchend', () => { if (y0 == null) return; y0 = null; panel.style.transition = ''; panel.style.transform = ''; if (dy > 90) close(); });
  }
  draw();
}

const chip = (a, kind) => `<span class="mx-rchip" data-addr="${esc(a)}"><span>${esc(a)}</span><button type="button" class="mx-rchip-x" data-rcpt-del="${esc(kind)}" aria-label="${esc(tr('Remove {who}', { who: a }))}">×</button></span>`;
const rcptField = (kind, label) => `<div class="mx-rrow" data-rcpt="${kind}">
    <label class="mx-rl" for="mx-c-${kind}">${esc(tr(label))}</label>
    <div class="mx-rcpt">${st[kind].map((a) => chip(a, kind)).join('')}<input id="mx-c-${kind}" type="text" inputmode="email" autocomplete="off" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="mx-c-${kind}-list" ${kind === 'to' && !st.to.length ? `placeholder="${esc(tr('Name or email address'))}"` : ''}></div>
    ${kind === 'to' && !st.showCc ? `<button type="button" class="mx-ccbtn" data-mx-cc>${tr('Cc')}</button>` : ''}
    <ul class="linker-list mx-sugg" role="listbox" id="mx-c-${kind}-list" hidden></ul>
  </div>`;

// To a supplier (BP-R4-16): documents for the client (quotations, what the client sees) are behind "Show all".
const clientDoc = (d) => d.kind === 'quote' || d.visible_to_client || /^(Quotation|Oferta)\b/i.test(d.title || '');
function attsHtml(docs0) {
  const hid = st.forSupplier && !st.allDocs && docs0 ? docs0.filter((d) => clientDoc(d) && !st.picks[`doc:${d.id}`]).length : 0;
  const docs = hid ? docs0.filter((d) => !clientDoc(d) || st.picks[`doc:${d.id}`]) : docs0;
  const pickedMail = st.mailAtts, total = totalSize(docs);
  const row = (a, key, sub = '') => `<li><label class="mx-att-opt"><input type="checkbox" data-pick="${esc(key)}" ${st.picks[key] ? 'checked' : ''}>${fileBadge(a)}<span class="mx-att-n">${esc(a.name)}</span><span class="mx-att-s">${esc([sub, fmtSize(a.size)].filter(Boolean).join(' · '))}</span></label></li>`;
  return `<fieldset class="mx-atts" data-mx-atts>
    <legend>${MI.clip}<span>${tr('Attachments')}</span>${total.n ? ` <span class="mx-pill">${tr('{n} files · {size}', { n: total.n, size: fmtSize(total.bytes) })}</span>` : ''}</legend>
    ${pickedMail.length ? `<p class="mx-att-g">${tr('From the email')}</p><ul class="mx-att-list">${pickedMail.map((a) => row(a, a.key)).join('')}</ul>` : ''}
    ${st.project_id ? (docs == null ? `<p class="hint">${tr('Loading…')}</p>` : docs.length ? `<p class="mx-att-g">${tr('From the project’s documents')}</p><ul class="mx-att-list">${docs.map((d) => row({ name: d.title, size: d.size_bytes, type: d.mime || d.content_type || '' }, `doc:${d.id}`, d.version || '')).join('')}</ul>` : `<p class="hint">${tr('This project has no documents yet.')}</p>`)
      : `<p class="hint">${tr('Choose the project above to attach its documents.')}</p>`}
    ${hid ? `<p class="hint">${tr('{n} documents for the client are hidden: this email goes to a supplier.', { n: hid })} <button type="button" class="linkish" data-mx-alldocs>${tr('Show all')}</button></p>` : st.forSupplier && st.allDocs ? `<p class="mx-warn">${tr('Careful: a client quotation shows the client’s prices to the supplier.')}</p>` : ''}
    ${total.bytes > LIMIT ? `<p class="mx-warn" role="alert">${tr('Over 10 MB in all: many mail servers refuse an email this big. Send fewer files, or share them from the portal.')}</p>` : ''}
    <div class="mx-att-up"><label class="btn btn-sm btn-ghost mx-upl">${MI.clip}<span>${tr('Attach from the computer')}</span><input type="file" data-mx-upload multiple class="visually-hidden"></label>
      <span class="hint">${tr(st.project_id ? 'The file goes into the project’s Documents (team only) and is attached from there: one copy.' : 'Choose the project first: the file is kept in its Documents and attached from there.')}</span></div>
  </fieldset>`;
}
let docsNow = null;
function totalSize(docs = docsNow) {
  let n = 0, bytes = 0;
  st.mailAtts.forEach((a) => { if (st.picks[a.key]) { n += 1; bytes += a.size || 0; } });
  (docs || []).forEach((d) => { if (st.picks[`doc:${d.id}`]) { n += 1; bytes += d.size_bytes || 0; } });
  return { n, bytes };
}
const chosen = () => [
  ...st.mailAtts.filter((a) => st.picks[a.key]).map((a) => ({ ref: { kind: 'mail', message_id: a.message_id, index: a.index }, name: a.name, size: a.size, type: a.type })),
  ...(docsNow || []).filter((d) => st.picks[`doc:${d.id}`]).map((d) => ({ ref: { kind: 'doc', document_id: d.id }, name: d.title, size: d.size_bytes, type: d.mime || '' })),
];

function selectRequestedDocs(docs) {
  for (const n of st.attach || []) {
    const doc = docs.find((x) => x.id === n) || docs.find((x) => x.title === n);
    if (doc) st.picks[`doc:${doc.id}`] = true;
  }
  st.attach = [];
}

function draw() {
  const panel = $('.mx-compose', wrap);
  if (st.step === 'review') { drawReview(panel); return; }
  const opts = (boxes || []).map((a) => `<option value="${esc(a)}" ${a === st.from ? 'selected' : ''}>${esc(a)}</option>`).join('');
  panel.innerHTML = `<form class="mx-cform" data-mx-form novalidate>
    <span class="mx-c-grip" aria-hidden="true"></span>
    <header class="mx-c-head"><h2 id="mx-c-h">${tr(mode())}</h2>
      <span class="mx-c-saved note" data-mx-saved>${tr('Draft saved in this browser')}</span>
      <button type="button" class="icon-btn" data-mx-x aria-label="${esc(tr('Close (the draft is kept)'))}" title="${esc(tr('Close (the draft is kept)'))}">${MI.close}</button></header>
    <div class="mx-c-body">
      <div class="mx-rrow"><label class="mx-rl" for="mx-c-from">${tr('From')}</label><select id="mx-c-from" name="from" class="mx-from">${opts || `<option value="">${tr('No mailbox connected.')}</option>`}</select></div>
      ${rcptField('to', 'To')}
      ${st.showCc ? rcptField('cc', 'Cc') : ''}
      <div class="mx-rrow"><label class="mx-rl" for="mx-c-subj">${tr('Subject')}</label><input id="mx-c-subj" name="subject" maxlength="300" value="${esc(st.subject)}" class="mx-subj"></div>
      <div class="field mx-c-text"><label class="visually-hidden" for="mx-c-text">${tr('Message')}</label><textarea id="mx-c-text" name="text" rows="10" placeholder="${esc(tr('Write your message…'))}">${esc(st.text)}</textarea></div>
      ${st.askProject ? `<fieldset class="mx-askp" data-mx-askp><legend>${tr('This person has several projects. Which one is this about?')}</legend>${[...st.askProject, { id: '', label: tr('None of them') }].map((p) => `<label class="consent"><input type="radio" name="askp" value="${esc(p.id)}" ${st.askedProject === p.id ? 'checked' : ''}> <span>${esc(p.label)}</span></label>`).join('')}</fieldset>` : ''}
      <div class="mx-c-project">${linker({ id: 'mx-c-project', label: tr('Project (the email is filed there)'), kinds: ['project'], name: 'project', value: st.project_id || '', text: st.project_label || '', placeholder: tr('Type a reference, a name or a site…') })}</div>
      ${templates.length ? `<div class="mx-tpl"><label for="mx-c-tpl">${tr('Template')}</label><select id="mx-c-tpl" data-mx-tpl><option value="">${tr('Choose a template…')}</option>${templates.map((x, i) => `<option value="${i}">${esc(x.name || tr('Template {n}', { n: i + 1 }))}</option>`).join('')}</select></div>` : `<p class="hint">${tr('No templates yet. Add them in Email, under Settings.')}</p>`}
      <div data-mx-atts-slot>${attsHtml(st.project_id ? null : [])}</div>
      <label class="consent mx-copy"><input type="checkbox" name="copy_me" ${st.copy_me ? 'checked' : ''}> <span>${tr('Also send a copy to the inbox (Bcc)')}</span></label>
    </div>
    <footer class="mx-c-foot">
      <button type="button" class="btn btn-sm btn-text" data-mx-discard>${tr('Discard')}</button>
      <button type="submit" class="btn" data-mx-review>${tr('Review and send')}</button>
    </footer>
  </form>`;
  bind(panel); drawPens(); drawNote(); drawSaved();
  const d0 = st, initialProject = st.project_id;
  loadDocs(initialProject).then((docs) => {
    if (!wrap || st !== d0 || st.project_id !== initialProject || st.step !== 'edit') return;
    docsNow = docs;
    if (docsOf.has(initialProject)) selectRequestedDocs(docs);
    const slot = $('[data-mx-atts-slot]', panel);
    if (slot) { slot.innerHTML = attsHtml(docs); bindAtts(panel); }
  });
  const first = !st.to.length ? '#mx-c-to' : '#mx-c-text';
  const f = $(first, panel); f?.focus({ preventScroll: true });
  if (first === '#mx-c-text' && f) f.setSelectionRange(0, 0);
}
function bindAtts(panel) {
  const mine = st;
  const showUpload = () => {
    const busy = uploading.has(mine);
    const review = $('[data-mx-review]', panel);
    const input = $('[data-mx-upload]', panel);
    if (!review || !input) return;
    review.disabled = input.disabled = busy;
    review.setAttribute('aria-busy', String(busy));
    review.textContent = tr(busy ? 'Uploading attachments…' : 'Review and send');
  };
  showUpload();
  // From the computer (BP-K-08): the file is filed in the project's Documents, team only, then attached by reference.
  // Said before the file window opens, not after a file has been picked.
  $('[data-mx-upload]', panel)?.addEventListener('click', (e) => {
    if (st.project_id) return;
    e.preventDefault(); toast(tr('Choose the project first: the file is kept in its Documents and attached from there.'), { tone: 'error' });
    const p = $('.mx-c-project input[data-linker-input]', panel); p?.scrollIntoView({ block: 'center' }); p?.focus({ preventScroll: true });
  });
  $('[data-mx-upload]', panel)?.addEventListener('change', async (e) => {
    const st = mine; // the email the file was picked for, even when another one is open by the time it is uploaded
    const files = [...e.target.files]; e.target.value = '';
    if (!files.length) return;
    if (!st.project_id) { toast(tr('Choose the project first: the file is kept in its Documents and attached from there.'), { tone: 'error' }); return; }
    const big = files.find((f) => f.size > 50e6); if (big) { toast(tr('{name} is over 50 MB.', { name: big.name }), { tone: 'error' }); return; }
    const pid = st.project_id;
    uploading.add(st); showUpload();
    try {
      const ids = await store.uploadFiles(pid, files, { kind: 'other', visible: false });
      docsOf.delete(pid);
      const docs = await loadDocs(pid);
      // Different revisions often have identical filenames. Only attach the new records.
      if (st !== now() || st.dead || st.project_id !== pid || st.step !== 'edit' ||
          ids?.length !== files.length || !ids.every((id) => docs.some((doc) => doc.id === id))) {
        toast(tr('Files saved in Documents, but not attached.'), { tone: 'error' });
        return;
      }
      ids.forEach((id) => { st.picks[`doc:${id}`] = true; });
      changed(st);
      toast(tr('Added to the project’s Documents and attached.'), { tone: 'ok' });
    } catch (err) {
      docsOf.delete(pid);
      toast(tr(err.message), { tone: 'error' });
    } finally {
      uploading.delete(st);
      if (st === now() && st.step === 'edit' && panel.isConnected) { showUpload(); redrawAtts(panel); }
    }
  });
  $('[data-mx-alldocs]', panel)?.addEventListener('click', () => { st.allDocs = true; const slot = $('[data-mx-atts-slot]', panel); slot.innerHTML = attsHtml(docsNow); bindAtts(panel); });
  $$('[data-pick]', panel).forEach((cb) => cb.addEventListener('change', () => { st.picks[cb.dataset.pick] = cb.checked; changed(); const slot = $('[data-mx-atts-slot]', panel); const y = slot.scrollTop; slot.innerHTML = attsHtml(docsNow); slot.scrollTop = y; bindAtts(panel); $(`[data-pick="${CSS.escape(cb.dataset.pick)}"]`, panel)?.focus(); }));
}
// Changed by hand: a draft from here on, with a new "send once" number (0085).
const now = () => st;
// The order this email was: it keeps the email it went with (0091); if that fails, at least the day, and it is said.
async function orderSent(id, res) {
  try { if (!store.orderEmailed || !res?.message_id) throw new Error('no email id'); await store.orderEmailed(id, res.message_id); } catch (err) {
    console.warn('order email', err?.message || err);
    await store.updateCostOrder(id, { sent_on: new Date().toISOString().slice(0, 10) }).catch(() => {});
    toast(tr('The email has gone, but the order is not tied to it. Choose the email on the order.'), { tone: 'error' });
  }
}
const changed = (d = st) => { d.touched = true; d.send_id = crypto.randomUUID(); saveDraft(d); };
function bind(panel) {
  const d = st;
  const f = $('[data-mx-form]', panel);
  const saved = $('[data-mx-saved]', panel);
  const touch = () => { if (d !== st) return; changed(); drawSaved(); saved.classList.add('is-on'); clearTimeout(touch.t); touch.t = setTimeout(() => saved.classList.remove('is-on'), 1500); };
  f.from.addEventListener('change', () => { st.from = f.from.value; touch(); });
  f.subject.addEventListener('input', () => { st.subject = f.subject.value; touch(); });
  f.text.addEventListener('input', () => { st.text = f.text.value; touch(); });
  f.copy_me.addEventListener('change', () => { st.copy_me = f.copy_me.checked; touch(); });
  $('[data-mx-x]', panel).addEventListener('click', () => close());
  // Discard asks once more when something is typed (BP-MAIL-07): the first click turns the button into a confirmation.
  $('[data-mx-discard]', panel).addEventListener('click', (e) => {
    const b = e.currentTarget;
    if (hasContent(st) && !b.dataset.sure) { b.dataset.sure = '1'; b.textContent = tr('Discard for good?'); b.classList.add('is-danger'); return; } // stays until the person decides (BP-K-28)
    if (!hasContent(d)) { close({ stay: false }); toast(tr('Draft discarded.')); return; }
    b.disabled = true;
    remove(d).then((out) => { b.disabled = false; if (d === st && out !== 'failed') close({ stay: false }); said(out); });
  });
  $('[data-mx-cc]', panel)?.addEventListener('click', () => { if (!commitTyped(f)) return; st.showCc = true; draw(); $('#mx-c-cc')?.focus(); });
  $$('[data-rcpt]', panel).forEach((row) => bindRcpt(row, touch));
  bindLinkers(panel);
  const lk = $('.mx-c-project [data-linker]', panel);
  lk.addEventListener('linker:pick', (e) => {
    st.project_id = e.detail.id; st.project_label = e.detail.label;
    if (st.askProject) {
      st.askedProject = st.project_id;
      $$('[name="askp"]', panel).forEach((r) => { r.checked = r.value === st.project_id; });
    }
    touch(); redrawAtts(panel);
  });
  // Editing the project text invalidates the pick, including its documents.
  $('[data-linker-input]', lk).addEventListener('input', (e) => {
    if ($('[data-linker-value]', lk).value) return;
    // Keep an unfinished lookup across Cc and draft redraws. Review still requires a pick or an empty field.
    st.project_label = e.target.value;
    if (!st.project_id) { touch(); return; }
    st.project_id = null; st.attach = []; st.allDocs = false;
    st.askedProject = null;
    $$('[name="askp"]', panel).forEach((r) => { r.checked = false; });
    touch(); redrawAtts(panel);
  });
  bindAtts(panel);
  $$('[name="askp"]', panel).forEach((r) => r.addEventListener('change', () => { if (!commitTyped(f)) { $$('[name=askp]', f).forEach((el) => { el.checked = el.value === st.askedProject; }); return; } const p = st.askProject.find((x) => x.id === r.value); st.askedProject = r.value; st.project_id = p?.id || null; st.project_label = p?.label || ''; touch(); draw(); $(`[name="askp"][value="${CSS.escape(r.value)}"]`, panel)?.focus({ preventScroll: true }); }));
  // A template fills the text above the quoted history (BP-K-10).
  $('[data-mx-tpl]', panel)?.addEventListener('change', (e) => { const t = templates[+e.target.value]; if (!t) return; if (t.text.includes('?')) st.full = true; /* a question to the client is a full answer (0078) */ f.text.value = `${t.text}${f.text.value.startsWith('\n') ? '' : '\n'}${f.text.value}`; st.text = f.text.value; touch(); e.target.value = ''; f.text.focus(); });
  f.addEventListener('submit', (e) => { e.preventDefault(); toReview(); });
}
function redrawAtts(panel) {
  const slot = $('[data-mx-atts-slot]', panel), d = st; docsNow = null;
  slot.innerHTML = attsHtml(st.project_id ? null : []);
  const pid = st.project_id;
  loadDocs(pid).then((docs) => { if (d !== st || st.project_id !== pid || st.step !== 'edit' || !slot.isConnected) return; docsNow = docs; if (slot.isConnected) { slot.innerHTML = attsHtml(docs); bindAtts(panel); } });
}
// Recipients as chips: type a name or an address, pick from the CRM's people and companies; Enter, a comma or
// leaving the field turns what was typed into a chip; Backspace in an empty field takes the last one back.
function bindRcpt(row, touch) {
  const st = now(), kind = row.dataset.rcpt, input = $('input', row), list = $('.mx-sugg', row), box = $('.mx-rcpt', row);
  let items = [], active = -1, itemsFor = ''; // itemsFor: the text the list was made for
  const shut = () => { list.hidden = true; input.setAttribute('aria-expanded', 'false'); box.classList.remove('is-suggesting'); active = -1; };
  const add = (addr) => {
    const a = String(addr || '').trim().replace(/[,;]+$/, '');
    if (!a) return true;
    if (!EMAIL.test(a)) { invalid(input, tr('“{addr}” is not an email address.', { addr: a })); return false; }
    if (!st[kind].some((x) => x.toLowerCase() === a.toLowerCase())) st[kind].push(a);
    touch(); return true;
  };
  const redraw = () => { $$('.mx-rchip', box).forEach((c) => c.remove()); input.insertAdjacentHTML('beforebegin', st[kind].map((a) => chip(a, kind)).join('')); input.placeholder = kind === 'to' && !st.to.length ? tr('Name or email address') : ''; bindDel(); };
  const bindDel = () => $$('[data-rcpt-del]', box).forEach((b) => { b.onclick = () => { const a = b.closest('.mx-rchip').dataset.addr; st[kind] = st[kind].filter((x) => x !== a); touch(); redraw(); input.focus(); }; });
  row.refreshRecipients = redraw;
  const mark = () => $$('[role="option"]', list).forEach((li, i) => { li.classList.toggle('is-active', i === active); li.setAttribute('aria-selected', String(i === active)); if (i === active) input.setAttribute('aria-activedescendant', li.id); });
  const suggest = async () => {
    const q = input.value.trim().toLowerCase();
    if (q.length < 1) { shut(); return; }
    const [book0, projSet] = await Promise.all([addressBook(), projectAddrs(st.project_id)]);
    if (input.value.trim().toLowerCase() !== q) return; // typed on while the book loaded: a newer call draws the list
    itemsFor = q;
    items = rankBook(book0.filter((x) => !st[kind].some((a) => a.toLowerCase() === x.email.toLowerCase())), q, projSet).slice(0, 6);
    if (!items.length) { shut(); return; }
    list.innerHTML = items.map((x, i) => `<li role="option" id="mx-c-${kind}-o${i}" data-i="${i}" class="linker-opt${x.rank === 2 ? ' is-outside' : ''}" aria-selected="false"><span class="linker-t">${esc(x.name || x.email)}</span><span class="linker-s">${esc([x.name ? x.email : '', x.rank === 1 ? tr('on this project') : x.sub, x.rank === 2 ? tr('outside the company and the project') : ''].filter(Boolean).join(' · '))}</span></li>`).join('');
    // Someone outside is never highlighted by itself: Enter then takes only what is typed (BP-R4-01).
    list.hidden = false; input.setAttribute('aria-expanded', 'true'); box.classList.add('is-suggesting'); active = items[0].rank < 2 ? 0 : -1; mark();
    if (active < 0) input.removeAttribute('aria-activedescendant');
  };
  const pick = (x) => { if (!x) return; add(x.email); input.value = ''; shut(); redraw(); input.focus(); };
  input.addEventListener('input', () => { if (/[,;]\s*$/.test(input.value)) { if (add(input.value)) { input.value = ''; redraw(); } shut(); return; } clearTimeout(input._t); input._t = setTimeout(suggest, 80); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' && !list.hidden) { e.preventDefault(); active = Math.min(active + 1, items.length - 1); mark(); }
    else if (e.key === 'ArrowUp' && !list.hidden) { e.preventDefault(); active = Math.max(active - 1, 0); mark(); }
    // Enter takes the highlighted suggestion only when the list belongs to what is typed now; a full address typed
    // is taken as typed (BP-R3-15: a fast Enter picked an older suggestion, once a real person outside the company).
    else if (e.key === 'Enter' && !(e.ctrlKey || e.metaKey)) {
      e.preventDefault(); clearTimeout(input._t);
      const q = input.value.trim().toLowerCase(), fresh = !list.hidden && active >= 0 && itemsFor === q;
      if (EMAIL.test(q) && !(fresh && items[active]?.email.toLowerCase() === q)) { if (add(input.value)) { input.value = ''; shut(); redraw(); } }
      else if (fresh) pick(items[active]);
      else if (add(input.value)) { input.value = ''; shut(); redraw(); }
    }
    else if (e.key === 'Escape' && !list.hidden) { e.preventDefault(); e.stopPropagation(); shut(); }
    else if (e.key === 'Backspace' && !input.value && st[kind].length) { st[kind].pop(); touch(); redraw(); }
  });
  input.addEventListener('blur', () => setTimeout(() => { if (document.activeElement === input) return; shut(); if (input.value.trim() && add(input.value)) { input.value = ''; redraw(); } }, 150));
  list.addEventListener('mousedown', (e) => e.preventDefault());
  list.addEventListener('click', (e) => { const li = e.target.closest('[data-i]'); if (li) pick(items[+li.dataset.i]); });
  box.addEventListener('click', (e) => { if (e.target === box) input.focus(); });
  bindDel();
}
// What is still typed in a recipient field counts too (no chip made yet).
function commitTyped(f) {
  let ok = true, more = false;
  $$('[data-rcpt]', f).forEach((row) => { const input = $('input', row), v = input.value.trim(); if (!v) return; const parts = splitAddrs(v); const bad = parts.find((p) => !EMAIL.test(p)); if (bad) { invalid(input, tr('“{addr}” is not an email address.', { addr: bad })); ok = false; return; } parts.forEach((p) => { if (!st[row.dataset.rcpt].some((a) => a.toLowerCase() === p.toLowerCase())) { st[row.dataset.rcpt].push(p); more = true; } }); input.value = ''; row.refreshRecipients(); });
  if (more) changed(); return ok;
}
async function portalAudience(pid) {
  try {
    const [{ members }, owner] = await Promise.all([store.getProject(pid), store.getUser()]);
    if (!owner?.id) return null;
    if (!members?.length || members.some((m) => !m.user_id || !m.user?.full_name?.trim())) return null;
    const names = members.map((m) => m.user.full_name.trim());
    const key = JSON.stringify([pid, members.map((m, i) => [m.user_id, names[i]]).sort()]);
    return { names, key, owner: owner.id, viewers: members.map((m) => m.user_id) };
  } catch { return null; }
}
async function toReview() {
  const f = $('[data-mx-form]', wrap), d = st; if (!f) return;
  if (uploading.has(d)) { toast(tr('Uploading attachments…')); return; }
  clearForm(f);
  if (!commitTyped(f)) return;
  if (!st.from) { invalid(f.from, tr('No mailbox connected.')); return; }
  if (!st.to.length) { draw(); invalid($('#mx-c-to', wrap), tr('Add a recipient.')); return; }
  const projectInput = $('.mx-c-project [data-linker-input]', f);
  if (!st.project_id && projectInput.value.trim()) { invalid(projectInput, tr('Choose the project from the list.')); return; }
  if (st.askProject && st.askedProject == null && !st.project_id) { const box = $('[data-mx-askp]', wrap); box?.classList.add('is-invalid'); box?.scrollIntoView({ block: 'center' }); $('input', box)?.focus({ preventScroll: true }); toast(tr('Choose the project this email is about, or “None of them”.'), { tone: 'error' }); return; }
  const pid = st.project_id, revision = st.send_id;
  const [docs, projSet] = await Promise.all([loadDocs(pid), projectAddrs(pid)]);
  if (!wrap || st !== d || st.project_id !== pid || st.send_id !== revision || uploading.has(d) || !f.isConnected) return;
  if (pid && !docsOf.has(pid)) return; // A failed document lookup must not silently drop attachments.
  if (pid) selectRequestedDocs(docs);
  docsNow = docs;
  st.outside = [...st.to, ...st.cc].filter((a) => !OUR.test(a) && !projSet.has(a.toLowerCase()) && !(st.known || []).includes(a.toLowerCase()));
  // The email recipients establish eligibility, but the whole project can read the copy.
  const readers = pid && !st.forSupplier && st.mode !== 'forward' && store.portalReaders ? await store.portalReaders(pid, [...st.to, ...st.cc]).catch(() => null) : [];
  const audience = readers?.length ? await portalAudience(pid) : null;
  if (!wrap || st !== d || st.project_id !== pid || st.send_id !== revision || uploading.has(d) || !f.isConnected) return;
  st.toPortal = false;
  st.portalOwner = audience?.owner;
  st.portalKey = audience?.key;
  const body = answerText(st.text);
  st.copyTooLong = !!audience && (body.length > 10000 || !st.text.includes(body));
  st.portalWho = audience?.names || [];
  st.portalUnavailable = !readers || (!!readers.length && !audience);
  st.step = 'review'; st.replyOk = false; draw();
}

// What the person wrote themselves: before the quoted or forwarded email, without "> " lines.
const ownText = (text) => String(text || '').split(/^\s*(?:-{4,}.*-{4,}|On .{4,200} wrote:)\s*$/m)[0].replace(/^\s*>.*$/gm, '').trim();
// The answer alone, for the portal: without the signature and the email it answers.
const answerText = (text) => ownText(text).split(/^-- ?$/m)[0].trim();
function drawReview(panel) {
  const files = chosen(), total = files.reduce((n, a) => n + (a.size || 0), 0);
  const asks = st.asksFull && [...st.to, ...st.cc].some((a) => !OUR.test(a));
  const line = (label, v) => `<div class="mx-rv-row"><dt>${esc(tr(label))}</dt><dd>${v}</dd></div>`;
  // The price rule (0083): what this email does to the project's stage, said before it goes.
  const quotesIn = (docsNow || []).filter((d) => st.picks[`doc:${d.id}`] && d.kind === 'quote'), client = [...st.to, ...st.cc].some((a) => !OUR.test(a)) && !st.forSupplier;
  const offers = client ? quotesIn.filter(isOffer) : [];
  const pills = (xs) => xs.map((a) => `<span class="mx-rchip is-ro">${esc(a)}</span>`).join(' ');
  const tooMuch = total > LIMIT || files.length > 10;
  const warns = [
    st.answersTo && st.answersTo.to.some((a) => st.to.includes(a)) ? tr('The answer goes to {to}: the sender, {from}, asked for answers there.', { to: st.answersTo.to.join(', '), from: st.answersTo.from }) : '',
    files.length > 10 ? tr('Up to 10 attachments.') : '',
    st.unclear ? tr(st.unclear) : '', // said until it is sent or discarded, also when opened again
    !st.subject.trim() ? tr('There is no subject.') : '',
    !ownText(st.text) ? tr('There is no message of your own.') : '',
    total > LIMIT ? tr('Over 10 MB in all: many mail servers refuse an email this big. Send fewer files, or share them from the portal.') : '',
    [...st.to, ...st.cc].some((a) => !OUR.test(a)) ? '' : tr('Every recipient is at Brick & Pane.'),
    ...(client ? quotesIn.filter((d) => !isOffer(d)).map((d) => tr(d.superseded_at ? '“{name}” was replaced or withdrawn: it is not the current quotation, and the stage will not change.' : '“{name}” has no amount, so the project’s stage will not change.', { name: d.title })) : []),
    (st.outside || []).length ? tr('Outside Brick & Pane and this project: {list}. Check the address before you send.', { list: st.outside.join(', ') }) : '',
  ].filter(Boolean);
  panel.innerHTML = `<div class="mx-cform mx-review" data-mx-review-step>
    <span class="mx-c-grip" aria-hidden="true"></span>
    <header class="mx-c-head"><h2 id="mx-c-h" tabindex="-1">${tr('Check and send')}</h2>
      <button type="button" class="icon-btn" data-mx-x aria-label="${esc(tr('Close (the draft is kept)'))}">${MI.close}</button></header>
    <div class="mx-c-body">
      <p class="mx-rv-lead">${tr('Nothing has gone yet. Check who gets it and what goes with it, then press Send.')}</p>
      <dl class="mx-rv">
        ${line('From', esc(st.from))}
        ${line('To', pills(st.to))}
        ${st.cc.length ? line('Cc', pills(st.cc)) : ''}
        ${line('Subject', `<strong>${esc(st.subject || tr('(no subject)'))}</strong>`)}
        ${line('Project', st.project_id ? esc(st.project_label || tr('Project')) : `<span class="note">${tr('Not filed on a project')}</span>`)}
        ${offers.length ? line('Quote', offers.map((d) => `${esc([d.title, d.version].filter(Boolean).join(' · '))}: <strong>${esc(tr('{amount} net', { amount: fmtMoney(d.amount) }))}</strong>`).join('<br>') + `<br><span class="note" data-mx-offer>${tr('When this goes, the project moves to “Quote issued”, if it was earlier.')}</span>`) : ''}
        ${line('Attachments', files.length ? `<ul class="mx-rv-files">${files.map((a) => `<li>${fileBadge(a)}<span>${esc(a.name)}</span><span class="note">${esc(fmtSize(a.size))}</span></li>`).join('')}</ul><span class="mx-pill">${tr('{n} files · {size}', { n: files.length, size: fmtSize(total) })}</span>` : `<span class="note">${tr('None')}</span>`)}
      </dl>
      ${warns.length ? `<ul class="mx-warn" role="alert">${warns.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>` : ''}
      <div class="mx-rv-text" aria-label="${esc(tr('Message'))}">${esc(st.text.replace(/^\s*\n/, ''))}</div>
      ${asks ? files.length ? `<p class="note">${tr('With a file attached it counts as the full answer: then it waits for the client.')}</p>` : `<label class="consent mx-full"><input type="checkbox" data-mx-fullreply ${st.full ? 'checked' : ''}> <span><strong>${tr('This is the full answer')}</strong><br>${tr('Not ticked: only an acknowledgement, and the client stays in “Waiting for us”.')}</span></label>` : ''}
      ${st.portalUnavailable && answerText(st.text) ? `<p class="mx-warn" role="status">${tr('Portal copy unavailable because we could not verify everyone who can read it.')}</p>` : ''}
      ${st.copyTooLong ? `<p class="mx-warn" role="status">${tr('To copy to the portal, keep the reply together above the quote and within 10,000 characters.')}</p>` : ''}
      ${!st.copyTooLong && (st.portalWho || []).length && answerText(st.text) ? `<label class="consent mx-full"><input type="checkbox" data-mx-toportal ${st.toPortal ? 'checked' : ''}> <span><strong>${tr('Show this answer in the client’s portal too')}</strong><br>${esc(tr('All staff and all project members ({who}) can read this text, including people outside To and Cc. Files and quoted email are excluded.', { who: st.portalWho.join(', ') }))}</span></label>` : ''}
      <p class="note">${tr('A copy goes into the Sent folder of {box}.', { box: st.from })}${st.copy_me ? ` ${tr('A Bcc also goes to its inbox.')}` : ''}</p>
    </div>
    <footer class="mx-c-foot">
      <button type="button" class="btn btn-sm btn-ghost" data-mx-edit>${MI.pen}<span>${tr('Edit')}</span></button>
      <button type="button" class="btn" data-mx-send ${tooMuch ? 'disabled' : ''}>${MI.send}<span>${tr('Send now')}</span></button>
    </footer>
  </div>`;
  $('[data-mx-x]', panel).addEventListener('click', () => close());
  $('[data-mx-edit]', panel).addEventListener('click', () => { st.step = 'edit'; draw(); });
  $('[data-mx-toportal]', panel)?.addEventListener('change', (e) => { st.toPortal = e.target.checked; saveDraft(); });
  $('[data-mx-fullreply]', panel)?.addEventListener('change', (e) => { st.full = e.target.checked; saveDraft(); });
  const btn = $('[data-mx-send]', panel);
  btn.addEventListener('click', async () => {
    const d = st;
    // Keep the reviewed message stable while checking other tabs and sending.
    const locked = $$('[data-mx-edit], [data-mx-toportal], [data-mx-fullreply]', panel).filter((el) => !el.disabled);
    const label = $('span', btn), before = label.textContent;
    const unlock = () => {
      locked.forEach((el) => { el.disabled = false; });
      label.textContent = before;
      btn.disabled = false; btn.removeAttribute('aria-busy');
    };
    locked.forEach((el) => { el.disabled = true; });
    label.textContent = tr('Sending…');
    btn.disabled = true; btn.setAttribute('aria-busy', 'true');
    // Someone else on the same email: the server looks right before it goes (0084, BP-R4-04); a second press sends anyway.
    const held = (c) => {
      unlock(); if (!c.draft) btn.dataset.anyway = '1';
      const names = [...new Set((c.writing || []).filter(Boolean))].join(', ');
      const says = [
        c.draft === 'newer' ? tr('This draft was changed in another window. Look at that version in Drafts before you send. Nothing has gone from here yet.') : c.draft === 'gone' ? tr('This draft was sent or discarded in another window. Check the conversation before you send. Nothing has gone from here yet.') : '',
        c.answered ? tr('{name} has already answered this email, on {when}. Nothing of yours has gone yet.', { name: c.answered.name || tr('Someone'), when: fmtDate(c.answered.at, true) }) : '',
        (c.writing || []).length ? (names ? tr('{names} is writing a reply to this email right now.', { names }) : tr('Someone else is writing a reply to this email right now. Check with them before you send.')) : '',
        c.unchecked ? tr('We could not check whether a colleague has answered this email. Nothing has gone yet.') : '',
      ].filter(Boolean);
      $('[data-mx-held-note]', panel)?.remove();
      $('.mx-c-body', panel)?.insertAdjacentHTML('afterbegin', `<ul class="mx-warn" role="alert" data-mx-held-note>${says.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`);
      $('.mx-c-body', panel).scrollTop = 0; $('span', btn).textContent = tr('Send anyway'); btn.focus({ preventScroll: true });
    };
    // Still the draft this window opened? Written on, sent or discarded elsewhere: said first, a second press sends (0090).
    let other;
    try { other = await check(d); }
    catch (err) { unlock(); toast(tr(err.message), { tone: 'error' }); return; }
    if (st !== d || !btn.isConnected) return; // closed meanwhile: nothing goes
    if (other === 'newer' || other === 'gone') { held({ draft: other }); return; }
    const payload = { from: st.from, to: st.to.join(', '), cc: st.cc.join(', '), subject: st.subject, text: st.text, reply_to: st.reply_to || null, project_id: st.project_id || null, copy_me: st.copy_me, confirm: true };
    payload.send_id = st.send_id ||= crypto.randomUUID();
    if (st.forward_of) payload.forward_of = st.forward_of;
    if (asks) payload.full_reply = !!st.full;
    if (files.length) payload.attachments = files.map((a) => a.ref);
    if (st.reply_to) Object.assign(payload, { check_reply: true, known: st.seenIds || st.threadIds || [st.reply_to], ...(btn.dataset.anyway ? { send_anyway: true } : {}) });
    markSending(d.id, true);
    // Closed while it was going, and it did not go: it waits in Drafts, also when nothing was typed in it.
    const waits = (why = '') => { d.touched = true; saveDraft(d); document.dispatchEvent(new CustomEvent('mx:draft')); toast(`${why} ${tr('The email “{subject}” is in Drafts.', { subject: d.subject })}`.trim(), { tone: 'error' }); };
    try {
      const send = store.sendMail; if (!send) throw new Error('Sending is not available right now.');
      const copy = d.toPortal && d.portalKey && answerText(payload.text) ? {
        owner: d.portalOwner, key: d.portalKey, pid: payload.project_id, delivery: payload.send_id,
        text: answerText(payload.text), addrs: [...d.to, ...d.cc],
      } : null;
      const st0 = d, res = await send.call(store, payload);
      if (res?.error) throw new Error(res.error);
      if (res?.conflict) { if (st === d) held(res.conflict); else waits(); return; }
      remove(d, { sent: true }).catch(() => {}); if (st === d) close({ stay: false }); document.dispatchEvent(new CustomEvent('mx:sent', { detail: { thread: d.thread } })); toast(res?.warning ? tr(res.warning) : `${tr('Sent.')}${asks && !files.length && !st0.full ? ` ${tr('The client stays in “Waiting for us”.')}` : ''}`, { tone: res?.warning ? 'error' : 'ok' });
      if (d.order) orderSent(d.order, res);
      // The email has gone; the portal is a copy of it, so a failure here is said and nothing is sent again.
      if (copy) publishCopy(copy);
    } catch (err) {
      unlock(); if (st === d) btn.focus({ preventScroll: true }); // the keyboard (Esc) stays in the email
      if (err.unclear) { d.send_id = crypto.randomUUID(); d.unclear = err.message; }
      if (st !== d) { waits(tr(err.message)); return; }
      if (err.unclear) { d.touched = true; saveDraft(); }
      if (!err.unclear) { toast(tr(err.message), { tone: 'error' }); return; }
      // It may have gone: said here and kept on the screen; pressing Send once more is then the person's own decision.
      $('[data-mx-held-note]', panel)?.remove();
      $('.mx-c-body', panel)?.insertAdjacentHTML('afterbegin', `<ul class="mx-warn" role="alert" data-mx-held-note><li>${esc(tr(err.message))}</li></ul>`);
      $('.mx-c-body', panel).scrollTop = 0; $('span', btn).textContent = tr('Send again');
    } finally { markSending(d.id, false); }
  });
  drawPens(); drawNote();
  $('#mx-c-h', panel).focus({ preventScroll: true });
}

// A retry never calls sendMail. Only an opaque delivery id is kept in this browser.
// The authenticated sender re-reads the sent message and confirms the current audience.
const pendingPrefix = (owner) => 'bp-portal-copy:' + owner + ':';
const failedCopies = new Set();
function markCopy(owner, id, pending) {
  const key = pendingPrefix(owner) + id;
  if (pending) failedCopies.add(key); else failedCopies.delete(key);
  try { if (pending) localStorage.setItem(key, '1'); else localStorage.removeItem(key); } catch { /* memory only */ }
  document.dispatchEvent(new Event('mx:copies'));
}
async function publishCopy({ owner, key, pid, delivery, text, addrs }) {
  markCopy(owner, delivery, true);
  try {
    const current = await portalAudience(pid);
    if (!current || current.owner !== owner || current.key !== key) throw new Error('Audience changed');
    await store.portalAnswer(pid, text, addrs, delivery, current.viewers);
    markCopy(owner, delivery, false);
  } catch {
    toast(tr('Email sent. Check the pending portal copy in Email.'), { tone: 'error' });
  }
}
export function renderPendingCopies(container, owner) {
  if (!container || !owner) return;
  const prefix = pendingPrefix(owner), keys = new Set(failedCopies);
  try { Object.keys(localStorage).forEach((key) => keys.add(key)); } catch { /* memory only */ }
  const ids = [...keys].filter((key) => key.startsWith(prefix)).map((key) => key.slice(prefix.length));
  container.innerHTML = ids.map((id) => `<div class="callout" role="status">${esc(tr('Portal copy pending. The email has been sent.'))}
    <button class="btn btn-sm" type="button" data-portal-retry="${esc(id)}">${esc(tr('Review portal copy'))}</button>
    <button class="btn btn-sm btn-ghost" type="button" data-forget-copy="${esc(id)}">${esc(tr('Dismiss reminder'))}</button></div>`).join('');
  $$('[data-portal-retry]', container).forEach((btn) => btn.addEventListener('click', async () => {
    btn.disabled = true;
    const delivery = btn.dataset.portalRetry;
    try {
      const sent = await store.portalDelivery(delivery);
      const current = sent?.project_id && await portalAudience(sent.project_id);
      const text = answerText(sent?.body_text);
      if (!current || current.owner !== owner || !text) throw new Error('Unavailable');
      if (!await askText(tr('Publish this copy to the project members and staff?'), [], {
        text: false, note: [current.names.join(', '), sent.subject, text].join(' — '),
      })) return;
      await store.portalAnswer(sent.project_id, text, [...sent.to_addrs, ...sent.cc_addrs], delivery, current.viewers);
      markCopy(owner, delivery, false);
      toast(tr('Portal copy confirmed.'), { tone: 'ok' });
    } catch { toast(tr('Could not confirm the portal copy. Check the project and try again.'), { tone: 'error' }); }
    finally { btn.disabled = false; }
  }));
  $$('[data-forget-copy]', container).forEach((btn) => btn.addEventListener('click', async () => {
    if (await askText(tr('Dismiss this reminder without publishing?'), [], { text: false })) markCopy(owner, btn.dataset.forgetCopy, false);
  }));
}
