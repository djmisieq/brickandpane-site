import { showMailSignature } from './mail-signature-preview.js';
// Mail client (agent B, 29.11.2026): writing an email from the CRM: new, reply, reply all, forward. STAFF ONLY.
// One composer for the Email view and the project card: a panel on the right on a computer, a bottom sheet on a
// phone. Nothing is sent from the form itself: "Review" shows the recipients, the subject, the files and the text
// once more, and only the button on that screen calls mail-send with confirm:true (UX audit 27.11, F5).
// Files go BY REFERENCE: an attachment of an email already in the CRM or a document of the project. Nothing is
// uploaded from the computer here (it would copy files the CRM already keeps; put a new file in Documents first).
// What is typed is a draft of its own (mail-drafts.js) until it is sent or discarded; several can wait at once.
// An answer opens under the conversation it belongs to (10 rounds of the mail, round 3, 26.12.2026): the email, the list
// and the project panel stay in use beside it; a new email, a narrow screen and "open large" have the panel over the page.
// Addresses, checks and facts of the project: mail-write.js; what happens after sending: mail-after.js.
import { store } from './store.js';
import { esc, ago, fmtDate, stageLabel, fmtMoney, fmtSize as sizeOf, $, $$, toast } from './core.js';
import { tr } from './i18n.js';
import { linker, bindLinkers } from './linker.js';
import { invalid, clearForm, askText, confirmClientAction } from './flows.js';
import { ICON } from './icons.js';
import { EMAIL, addressesIn, didYouMean, ownText, answerText, checks, projectFacts, looksPolish } from './mail-write.js';
import { afterHtml, bindAfter, planOf, runAfter } from './mail-after.js';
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
const splitAddrs = (v) => addressesIn(v).ok;
const uniq = (xs) => [...new Map(xs.filter(Boolean).map((x) => [x.toLowerCase(), x])).values()];

let boxes = null, all = null; // boxes: the mailboxes I may send from (mine and contact@); all: every company mailbox
let boxesP = null; // several parts of the screen ask at the same moment: one question for all of them
export const loadBoxes = () => (boxesP ||= readBoxes().finally(() => { boxesP = null; }));
async function readBoxes() {
  if (!store.myMailBoxes) return (boxes = await team());
  // What could not be asked is asked again next time: an empty From for the rest of the day was the price of one lost request.
  const mine = boxes || await store.myMailBoxes().catch(() => null); if (mine) boxes = mine;
  return boxes || team();
}
const team = async () => {
  all ||= store.teamAddresses ? await store.teamAddresses().catch(() => null) : store.mailAccounts ? await store.mailAccounts().then((l) => l.map((a) => a.address)).catch(() => null) : [];
  return all || [];
};
let myEmail = '';
// Address book (BP-R4-01): the team's mailboxes first (rank 0), then the people on this email's project (rank 1), then
// everyone else (rank 2: people, companies, who wrote to us). Only rank 0 and 1 are ever highlighted on their own, so
// Enter never picks someone outside the company and the project.
let book = null, bookAt = 0;
async function addressBook() {
  if (book && Date.now() - bookAt < 60e3) return book;
  await Promise.all([loadBoxes(), team()]);
  const [people, cos, mail, staff, contacts] = await Promise.all([
    store.listPeople ? store.listPeople().catch(() => []) : [], store.listCompanies ? store.listCompanies().catch(() => []) : [], store.listMail ? store.listMail({}).catch(() => []) : [],
    store.listStaff ? store.listStaff().catch(() => []) : [], store.listMailContacts ? store.listMailContacts().catch(() => []) : [],
  ]);
  const m = new Map(), low = (a) => String(a || '').trim().toLowerCase();
  // Who it is, once and for all: ours, a supplier (marked in Email, or a company of that kind), somebody else.
  const isSup = (e) => contacts.some((c) => c.kind === 'supplier' && (c.match === e || (c.match.startsWith('@') && e.endsWith(c.match)))) || cos.some((c) => c.kind === 'supplier' && low(c.email) === e);
  const add = (email, name, sub = '', rank = 2, saved = false) => { const e = String(email || '').trim(), was = m.get(low(e)); if (!EMAIL.test(e)) return; if (was) { was.name ||= name || ''; was.saved ||= saved; return; } const kind = OUR.test(e) ? 'team' : isSup(low(e)) ? 'supplier' : ''; m.set(low(e), { email: e, name: name || '', sub: kind === 'supplier' ? tr('Supplier') : sub, rank, kind, saved, wrote: false, pids: new Set() }); };
  const who = (addr) => { const local = addr.split('@')[0].toLowerCase(); return staff.find((s) => String(s.full_name || '').toLowerCase().split(/\s+/)[0] === local)?.full_name || ''; };
  (all || []).forEach((a) => add(a, /^contact@/i.test(a) ? 'Brick & Pane' : who(a), tr('Brick & Pane team'), 0));
  people.forEach((p) => add(p.email, p.full_name, [p.job_title, cos.find((c) => c.id === p.company_id)?.name].filter(Boolean).join(', '), 2, true));
  cos.forEach((c) => add(c.email, c.name, tr('Company'), 2, true));
  contacts.filter((c) => !c.match.startsWith('@')).forEach((c) => add(c.match, c.label || '', c.kind === 'client' ? tr('Client') : '', 2, true));
  // Not delivered: the newest email of ours in such a conversation, and only when it went to one address (else we cannot say which).
  const lost = new Map(); mail.filter((x) => x.queue?.reason === 'bounced' && x.direction === 'out').forEach((x) => { const t = x.queue.thread_id; if (!lost.has(t) || lost.get(t).sent_at < x.sent_at) lost.set(t, x); });
  mail.forEach((x) => {
    const them = x.direction === 'in' ? [x.from_addr] : [...(x.to_addrs || []), ...(x.cc_addrs || [])];
    them.forEach((a) => { add(a, x.direction === 'in' ? x.from_name : ''); const b = m.get(low(a)); if (!b) return; (x.projects || []).forEach((id) => b.pids.add(id)); if (x.direction === 'in') b.wrote = true; else if (lost.get(x.queue?.thread_id) === x && !OUR.test(a) && them.filter((y) => !OUR.test(y)).length === 1) b.bounced = true; });
  });
  // They wrote to us from it: then the address works, whatever happened to one email.
  m.forEach((b) => { if (b.wrote) b.bounced = false; });
  book = [...m.values()]; bookAt = Date.now(); return book;
}
const known = (addr) => book?.find((x) => x.email.toLowerCase() === String(addr).toLowerCase()) || null;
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
    const documents = store.listProjectDocuments
      ? store.listProjectDocuments(pid, { staff: true, signal: AbortSignal.timeout?.(15000) })
      : store.getProject(pid).then((d) => d?.documents);
    const request = documents.then((rows) => (rows || []).filter((doc) => doc.kind !== 'link')).catch(() => {
      if (docsOf.get(pid) === request) docsOf.delete(pid);
      return null;
    });
    docsOf.set(pid, request);
  }
  return docsOf.get(pid);
}

// The quotation in force on a project: of kind "quote", with an amount, not replaced or withdrawn; the newest (0083).
export const isOffer = (d) => d.kind === 'quote' && Number(d.amount) > 0 && !d.superseded_at;
export async function currentOffer(pid, quoteId = null) {
  docsOf.delete(pid);
  return (await loadDocs(pid) || []).filter((d) => isOffer(d) && (!quoteId || d.quote_id === quoteId)).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0] || null;
}
// In the language of the quotation; the amounts are in the PDF only, so the two can never differ.
export const offerText = (d) => (/^(?:Oferta|Wycena)\b/.test(d.title) ? `Dzień dobry,\n\nw załączniku przesyłamy ofertę: ${d.title}${d.version ? ` (${d.version})` : ''}.\n\nW razie pytań lub zmian prosimy o odpowiedź na tego maila.` : `Hello,\n\nPlease find attached our estimate: ${d.title}${d.version ? ` (${d.version})` : ''}.\n\nIf you have any questions or would like something changed, just reply to this email.`);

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
let templates = [], legacySignature = '';
async function loadSettings() { if (!store.mailSettings) return; try { const v = await store.mailSettings(); templates = Array.isArray(v.templates) ? v.templates : []; legacySignature = String(v.signature || '').trim(); } catch { /* none yet */ } }
// lead: what our answer starts with, above the signature. attach: ids or titles of the project's documents to tick at once (the order PDF the CRM just filed, BP-R3-14).
// fresh: a new email although a draft of this one exists (asked for in the draft itself).
export async function compose(opts = {}) {
  const { mode = 'new', m = null, pid = null, pidLabel = '', to = '', thread = null, threadIds = null, seenIds = null, subject: subj0 = '', text: text0 = '', lead = '', attach = [], forSupplier = false, order = null, fresh = false, suggest = null } = opts;
  if (intoOpen(opts)) return;
  if (wrap) close();
  await Promise.all([loadDrafts(true), loadSettings(), store.getUser().then((u) => { myEmail = String(u?.email || '').toLowerCase(); }).catch(() => {})]);
  // Reply where I have a draft opens that draft. An email that comes written (a quotation, an order) or a forward is a new
  // one beside it: the draft stays, and is named at the top.
  const mine = draftFor({ mode, m, pid, threadIds, subject: subj0 });
  if (mine && !fresh && mine.sameWho && m && mode !== 'forward' && !lead && !attach.length) { again = { ...opts, fresh: true }; if (openDraft(mine.d.id, { kind: 'mine', at: mine.d.at })) return; }
  const low = (a) => String(a || '').toLowerCase();
  const boxes = await loadBoxes(), has = (a) => boxes.some((b) => low(b) === low(a));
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
  let toL = splitAddrs(to), ccL = [], subject = subj0, text = text0, tail = '', others = []; // a new email may come written (an order to a supplier)
  if (m && (mode === 'reply' || mode === 'replyAll')) {
    // Relative to me, not to where the CRM filed it (BP-K-63): the answer goes to whoever wrote it — a colleague too —
    // unless I wrote it, then to the people I wrote to. Mine = the mailbox I send from and my own address.
    const mine = (a) => low(a) === low(from) || (myEmail && low(a) === myEmail);
    // Where the sender asked for answers (Reply-To, 0085): a form or a tender system writes from an address nobody reads.
    const asked = (m.reply_to_addrs || []).filter((a) => EMAIL.test(a) && !OUR.test(a) && !mine(a));
    toL = mine(m.from_addr) ? (m.to_addrs || []).filter((a) => !mine(a)) : asked.length ? asked : [m.from_addr];
    if (asked.length && !mine(m.from_addr)) answersTo = { from: m.from_addr, to: asked };
    if (!toL.length) toL = [...(m.to_addrs || [])];
    others = uniq([...(m.to_addrs || []), ...(m.cc_addrs || [])]).filter((a) => !mine(a) && !toL.some((t) => low(t) === low(a)));
    if (mode === 'replyAll') ccL = others;
    subject = /^\s*re\s*:/i.test(subj) ? subj : `Re: ${subj}`;
    text = tail = `\n\n${tr('On {date}, {who} wrote:', { date: fmtDate(m.sent_at, true), who })}\n${quote(m.body_text)}`; // kept apart from what I write, folded
  } else if (m && mode === 'forward') {
    subject = /^\s*(fwd?|fw)\s*:/i.test(subj) ? subj : `Fwd: ${subj}`;
    text = tail = `\n\n---------- ${tr('Forwarded message')} ----------\n${tr('From')}: ${m.from_name ? `${m.from_name} <${m.from_addr}>` : m.from_addr}\n${tr('Date')}: ${fmtDate(m.sent_at, true)}\n${tr('Subject')}: ${subj}\n${tr('To')}: ${(m.to_addrs || []).join(', ')}\n\n${cut(m.body_text, 45000)}`;
  }
  if (lead) text = lead + text;
  // The project of the email. Several fit when the same person has more than one: then the person chooses, open ones first.
  const list0 = pid || !m ? [] : await store.listProjects().catch(() => []);
  const fit = (m?.projects || []).map((id) => list0.find((p) => p.id === id)).filter(Boolean), openFit = fit.filter((p) => !p.archived_at && !['closed', 'completed'].includes(p.stage));
  const project = pid || m?.manual_project || m?.project_id || (fit.length < 2 ? (m?.projects || [])[0] : openFit.length === 1 ? openFit[0].id : null) || null;
  const askProject = project || fit.length < 2 ? null : (openFit.length ? openFit : fit).map((p) => ({ id: p.id, label: `${p.ref} · ${p.name}`, why: suggest?.id === p.id ? suggest.why : '' })).sort((a, b) => !!b.why - !!a.why);
  const atts = (m?.attachments || []).map((a, i) => ({ key: `mail:${m.id}:${i}`, kind: 'mail', message_id: m.id, index: i, name: a.name, type: a.type, size: a.size || 0 }));
  const draft = {
    mode, from, to: uniq(toL), cc: ccL, subject, text, reply_to: m && mode !== 'forward' && mode !== 'new' ? m.id : null, forward_of: m && mode === 'forward' ? m.id : null,
    // Someone waits for our answer here: the check screen asks whether this is the full one (0078). A supplier needs no tick.
    asksFull: !!m && mode !== 'forward' && mode !== 'new' && m.queue?.ball === 'us' && !m.queue.reason.startsWith('supplier_'), full: false,
    thread: thread || (m ? m.id : null), threadIds: threadIds || null, seenIds: seenIds || threadIds || null, forSupplier, known: uniq([...toL, ...ccL]).map((a) => a.toLowerCase()), project_id: project, project_label: pidLabel, mailAtts: atts, picks: Object.fromEntries(atts.map((a) => [a.key, mode === 'forward' && !(m.attachments[a.index] || {}).inline])), copy_me: false, step: 'edit', showCc: ccL.length > 0, attach,
  };
  Object.assign(draft, { answersTo, askProject, send_id: crypto.randomUUID(), order, tail, others, tid: m?.queue?.thread_id || null, conv: uniq([...(m?.projects || []), m?.manual_project, m?.project_id]), party: m ? (mode === 'forward' ? '' : m.direction === 'in' ? who : (m.to_addrs || [])[0] || '') : '', pl: !!m && looksPolish(m.body_text) });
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
  const tail = tailOf(d), own = written(d).trimEnd();
  const old = `\n-- \n${legacySignature}`;
  if (legacySignature && own.endsWith(old)) d.text = own.slice(0, -old.length).trimEnd() + tail;
  st = { ...d, step: 'edit' }; note = say; open(); return true;
}
export async function resume(id) {
  await Promise.all([loadDrafts(), loadSettings()]);
  // An answer waiting in Drafts opens where it belongs: under its conversation, when Email has room for that.
  const d = drafts().find((x) => x.id === id);
  if (d?.thread && d.mode !== 'new' && !d.big && wide() && $('[data-mx-read]') && !paneOf(d)) { location.hash = `#/mail/${encodeURIComponent(d.thread)}`; for (let i = 0; i < 40 && !paneOf(d); i += 1) await new Promise((go) => { setTimeout(go, 50); }); }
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

// ---------- under the open conversation ----------
// On a computer an answer sits at the foot of the reading pane. The pane is drawn again at any moment (a new email, a
// colleague's change): the composer's own element is taken aside first and put back after, with its cursor and its text.
const wide = () => matchMedia('(min-width:1100px)').matches;
const holds = (d, id) => !!d && d.mode !== 'new' && !!d.thread && (d.thread === id || (d.threadIds || []).includes(id));
const paneOf = (d) => { const el = wide() && $('[data-mx-read] [data-mx-thread]'); return el && holds(d, el.dataset.mxThread) ? el : null; };
const docked = () => !!wrap?.classList.contains('is-docked');
let aside = null, was = null;
const move = (to, el) => { try { if (!to.moveBefore || !el.isConnected) throw 0; to.moveBefore(el, null); } catch { to.append(el); } }; // moveBefore keeps the cursor and the undo history (Chrome 133, Firefox 144)
export function holdReply() {
  if (!docked() || !wrap.isConnected) return;
  const el = document.activeElement, scrolls = [$('.mx-c-body', wrap), $('#mx-c-text', wrap)].filter(Boolean).map((x) => [x, x.scrollTop]);
  was = { read: $('[data-mx-read]')?.scrollTop || 0, el: wrap.contains(el) ? el : null, // without the answer the pane is shorter and its scroll is cut: put back with it
    at: el?.matches?.('textarea, input:not([type]), input[type=text]') ? [el.selectionStart, el.selectionEnd] : null, scrolls };
  if (!aside) { aside = document.createElement('div'); aside.className = 'visually-hidden'; }
  document.body.append(aside); move(aside, wrap);
}
// t: the conversation now in the pane (null: none). Another one is there: the answer closes, and waits as a draft.
export function settleReply(t) {
  const pane = $('[data-mx-read] [data-mx-thread]');
  if (docked()) {
    if (t && pane && holds(st, t.id)) {
      if (wrap.parentElement !== pane) move(pane, wrap);
      if (was) $('[data-mx-read]').scrollTop = was.read;
      was?.scrolls.forEach(([x, y]) => { if (x.scrollTop !== y) x.scrollTop = y; });
      // Also when the focus stayed: after the move Chrome keeps it but drops the cursor, and then what is typed is lost.
      if (was?.el?.isConnected) { was.el.focus({ preventScroll: true }); if (was.at) was.el.setSelectionRange(...was.at); }
    } else close({ focus: false });
  }
  was = null; aside?.remove(); drawDraftLine(t);
}
addEventListener('hashchange', () => { if (docked() && !/^#\/mail(?![\w-])/.test(location.hash)) close({ focus: false }); });
matchMedia('(min-width:1100px)').addEventListener('change', (e) => { if (docked() && !e.matches) relay(); });
// The email being answered comes to the top of what the open answer leaves free: on a laptop that is little room.
function showAnswered(pane) {
  const read = pane.closest('[data-mx-read]'), msg = st && $(`[data-mail="${CSS.escape(String(st.reply_to))}"]`, pane); if (!read || !msg || !docked()) return;
  const top = msg.getBoundingClientRect().top - read.getBoundingClientRect().top; if (msg.getBoundingClientRect().bottom > wrap.getBoundingClientRect().top) read.scrollTop += top;
}
// The same email in the other place: under the conversation, or large over the page.
function relay() { const text = $('#mx-c-text', wrap), at = text && [text.selectionStart, text.selectionEnd]; takeTyped(); wrap.remove(); unlock(); wrap = null; open(); const now = $('#mx-c-text', wrap); if (now && at) { now.focus({ preventScroll: true }); now.setSelectionRange(...at); } }
// What the panel beside the email, a button or a key asks for while this very answer is open goes into it.
function intoOpen({ mode: want = 'new', m, pid, lead = '', attach = [], fresh }) {
  if (!docked() || !st || fresh || !m || st.reply_to !== m.id || !['reply', 'replyAll'].includes(want)) return false;
  const names = attach.length;
  if (names && pid && st.project_id && st.project_id !== pid && Object.keys(st.picks).some((k) => k.startsWith('doc:') && st.picks[k])) { toast(tr('This answer already has files of {ref}. Take them off first, or send them in another email.', { ref: st.project_label || tr('another project') }), { tone: 'error' }); return true; }
  const d = st; if (st.step === 'review') st.step = 'edit';
  if (want === 'replyAll') addOthers();
  if (names) {
    if (pid && pid !== st.project_id) { st.project_id = pid; st.askedProject = pid; st.project_label = st.askProject?.find((p) => p.id === pid)?.label || ''; if (!st.project_label) store.listProjects().then((ps) => { const p = ps.find((x) => x.id === pid); if (p && st === d) { d.project_label = `${p.ref} · ${p.name}`; $('#mx-c-project', wrap).value = d.project_label; headSays(); } }).catch(() => {}); }
    st.attach = [...(st.attach || []), ...attach];
    if (lead && !answerText(written(st))) st.text = `${lead}${st.text.startsWith('\n') ? '' : '\n\n'}${st.text}`;
    changed();
    loadDocs(st.project_id).then((docs) => {
      if (!docs) { toast(tr('Could not load the project’s documents.'), { tone: 'error' }); return; }
      const got = docs.filter((x) => attach.includes(x.id));
      toast(got.length ? tr('Attached to your answer: {name}.', { name: got.map((x) => x.title).join(', ') }) : tr('Not attached: this file is no longer in the project’s Documents.'), { tone: got.length ? 'ok' : 'error' });
    });
  }
  draw(); return true;
}
function addOthers() {
  const more = (st.others || []).filter((a) => ![...st.to, ...st.cc].some((x) => x.toLowerCase() === a.toLowerCase()));
  st.mode = 'replyAll'; if (!more.length) return;
  st.cc.push(...more); st.showCc = true; changed();
}
// The answer that waits here: its first words and the way back to it, instead of a mark to be looked for.
function drawDraftLine(t = drawDraftLine.t) {
  drawDraftLine.t = t; const box = $('[data-mw-draft]'); if (!box || !t) return;
  const d = draftsOf(t.ms.map((m) => m.id)).find((x) => x.id !== st?.id && !isSending(x.id)); box.hidden = !d; if (!d) { box.innerHTML = ''; return; }
  const says = answerText(written(d)).replace(/\s+/g, ' ').slice(0, 140), html = `<p>${MI.pen}<span><strong>${tr('Your draft')}</strong> · ${esc(ago(d.at))}<span class="mw-dl">${esc(says || tr('No text yet.'))}</span></span></p><button type="button" class="btn btn-sm" data-mw-go>${tr('Go on writing')}</button>`;
  if (box._html === html && box.innerHTML) return; box._html = html; box.innerHTML = html;
  $('[data-mw-go]', box).addEventListener('click', () => resume(d.id));
}
document.addEventListener('mx:draft', () => drawDraftLine());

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
// An address typed and not yet made a chip belongs to the draft too.
const takeTyped = () => $$('[data-rcpt]', wrap).forEach((row) => { const input = $('input', row), more = splitAddrs(input.value).filter((a) => EMAIL.test(a) && !st[row.dataset.rcpt].includes(a)); input.value = ''; if (more.length) { st[row.dataset.rcpt].push(...more); changed(st); } });
const unlock = () => { $$('[data-mx-inert]').forEach((el) => { el.inert = false; el.removeAttribute('data-mx-inert'); }); document.body.classList.remove('mx-compose-open'); };
function close({ stay = true, focus = true } = {}) {
  if (!wrap) return;
  replying(false); penText = '';
  if (stay) takeTyped();
  const d = st; st = null; setOpen(null); note = null;
  if (stay && unsaved(d)) sendUp(d).catch(() => {}); // only looked at: nothing to save, so no newer version for another window
  document.dispatchEvent(new CustomEvent('mx:draft'));
  const back = wrap._back, inPane = docked();
  unlock(); wrap.remove(); wrap = null;
  if (focus) (back?.isConnected && back !== document.body ? back : inPane ? $('[data-mx-read] [data-mx-act="reply"]') : null)?.focus({ preventScroll: true }); // the pane was drawn again meanwhile: its Reply button
}
function open() {
  // A new composer or a resumed draft must see files added since the last email.
  docsOf.clear();
  setOpen(st);
  const back = document.activeElement;
  if (!wrap) {
    const pane = st.big ? null : paneOf(st);
    wrap = document.createElement('div'); wrap.className = `mx-cwrap${pane ? ' is-docked' : ''}`; wrap._back = back; ui = {};
    wrap.innerHTML = `${pane ? '' : '<div class="mx-cbg" data-mx-close aria-hidden="true"></div>'}<section class="mx-compose" ${pane ? 'role="region"' : 'role="dialog" aria-modal="true"'} aria-labelledby="mx-c-h" data-mx-compose></section>`;
    (pane || document.body).append(wrap); if (pane) requestAnimationFrame(() => showAnswered(pane));
    if (!pane) {
      [...document.body.children].forEach((el) => { if (el !== wrap && !el.inert && el.tagName !== 'SCRIPT' && !el.classList.contains('toast')) { el.inert = true; el.setAttribute('data-mx-inert', ''); } });
      document.body.classList.add('mx-compose-open');
    }
    if (!beatKey) replying(true);
    drawDraftLine(); keyboardRoom(); addressBook().then(() => { if (wrap && st) $$('[data-rcpt]', wrap).forEach((r) => r.refreshRecipients?.()); }).catch(() => {});
    $('[data-mx-close]', wrap)?.addEventListener('click', () => close());
    wrap.addEventListener('keydown', (e) => {
      const menu = e.target.closest('.mw-menu[open]');
      if (e.key === 'Escape' && menu) { e.preventDefault(); e.stopPropagation(); menu.open = false; $('summary', menu).focus(); return; }
      // Back one step: from the check to the text, from the text to the conversation (the draft stays).
      if (e.key === 'Escape' && !e.target.closest('[data-linker]:has(.linker-list:not([hidden]))') && !e.target.closest('.mx-rcpt.is-suggesting')) { e.preventDefault(); e.stopPropagation(); if (st?.step === 'review' && !$('[data-mx-edit]', wrap)?.disabled) { st.step = 'edit'; draw(); } else close(); }
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); if (e.repeat) return; if (st?.step === 'edit') toReview(); else sendByKey(); return; }
      // Enter held down, or a letter with the focus on a button: not a shortcut of the page around it.
      if (e.key === 'Enter' && st?.step === 'review') { if (e.repeat) e.preventDefault(); else if (e.target.matches('input')) { e.preventDefault(); if (e.target.matches('[name="ma-move"]')) sendByKey(); } }
      if (docked() && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) e.stopPropagation();
    });
    // Files dropped anywhere on the email are attached by the same rules as those picked from the computer.
    const files = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
    wrap.addEventListener('dragover', (e) => { if (!files(e)) return; e.preventDefault(); if (st?.step === 'edit') $('.mx-compose', wrap).classList.add('is-drop'); });
    wrap.addEventListener('dragleave', (e) => { if (!wrap.contains(e.relatedTarget)) $('.mx-compose', wrap).classList.remove('is-drop'); });
    wrap.addEventListener('drop', (e) => { $('.mx-compose', wrap).classList.remove('is-drop'); if (!files(e)) return; e.preventDefault(); if (st?.step === 'edit') addFiles([...e.dataTransfer.files]); });
    // Pulled down by its handle on a phone, it closes (the draft stays).
    const panel = $('.mx-compose', wrap); let y0 = null, dy = 0;
    panel.addEventListener('touchstart', (e) => { if (!e.target.closest('.mx-c-grip, .mx-c-head') || e.target.closest('button')) return; y0 = e.touches[0].clientY; dy = 0; panel.style.transition = 'none'; }, { passive: true });
    panel.addEventListener('touchmove', (e) => { if (y0 == null) return; dy = Math.max(0, e.touches[0].clientY - y0); panel.style.transform = `translateY(${dy}px)`; }, { passive: true });
    panel.addEventListener('touchend', () => { if (y0 == null) return; y0 = null; panel.style.transition = ''; panel.style.transform = ''; if (dy > 90) close(); });
  }
  draw();
}

// The text above the quoted history; the history itself is kept apart (st.tail) until somebody unfolds it. A draft written
// on by an older page has no tail that fits: then all of it is the text, as before.
const tailOf = (d) => (d.tail && String(d.text).endsWith(d.tail) ? d.tail : '');
const written = (d) => { const t = tailOf(d); return t ? d.text.slice(0, -t.length) : String(d.text || ''); };
const compact = () => st.mode !== 'new' && !st.big;
let ui = {}; // what is unfolded in the form: { det, files }
let on = []; // the projects, for the check screen
// On a phone the keyboard lies over the page: the sheet ends above it, so the buttons stay under the thumb.
const vv = window.visualViewport;
function keyboardRoom() { if (wrap && !docked()) wrap.style.setProperty('--kb', `${vv ? Math.max(0, Math.round(innerHeight - vv.height - vv.offsetTop)) : 0}px`); }
vv?.addEventListener('resize', keyboardRoom); vv?.addEventListener('scroll', keyboardRoom);
// Who it is, for a chip and for the check: the name we know, and what they are to us.
const roleOf = (a, onIt = new Set()) => { const b = known(a), low = String(a).toLowerCase(); return OUR.test(a) ? tr('Brick & Pane team') : b?.kind === 'supplier' ? tr('Supplier') : onIt.has(low) || (st.project_id && b?.pids.has(st.project_id)) ? tr('on this project') : b ? b.sub : ''; };
const nameTag = (a) => { const n = known(a)?.name; return n && n.toLowerCase() !== String(a).toLowerCase() ? `<b>${esc(n)}</b> <span class="mw-ad">${esc(a)}</span>` : esc(a); };

const other = (kind) => (kind === 'to' ? 'cc' : 'to');
const chip = (a, kind) => `<span class="mx-rchip${didYouMean(a, book || []) || known(a)?.bounced ? ' is-odd' : ''}" data-addr="${esc(a)}" draggable="true" title="${esc([a, roleOf(a)].filter(Boolean).join(' · '))}"><button type="button" class="mw-chip" data-rcpt-chip aria-label="${esc(tr(kind === 'to' ? '{who}: move to Cc' : '{who}: move to To', { who: [known(a)?.name, a].filter((x, i, l) => x && l.indexOf(x) === i).join(' ') }))}">${nameTag(a)}</button><button type="button" class="mw-mv" data-rcpt-mv tabindex="-1" aria-hidden="true" data-t="${esc(tr(kind === 'to' ? 'to Cc' : 'to To'))}"></button><button type="button" class="mx-rchip-x" data-rcpt-del="${esc(kind)}" aria-label="${esc(tr('Remove {who}', { who: a }))}">×</button></span>`;
const rcptField = (kind, label) => `<div class="mx-rrow" data-rcpt="${kind}">
    <label class="mx-rl" for="mx-c-${kind}">${esc(tr(label))}</label>
    <div class="mx-rcpt">${st[kind].map((a) => chip(a, kind)).join('')}<input id="mx-c-${kind}" type="text" inputmode="email" autocomplete="off" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="mx-c-${kind}-list" ${kind === 'to' && !st.to.length ? `placeholder="${esc(tr('Name or email address'))}"` : ''}></div>
    ${kind === 'to' && !st.showCc ? `<button type="button" class="mx-ccbtn" data-mx-cc>${tr('Cc')}</button>` : ''}
    <ul class="linker-list mx-sugg" role="listbox" id="mx-c-${kind}-list" hidden></ul>
  </div><p class="mw-odd" data-odd="${kind}" role="status" hidden></p>`;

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
    ${st.project_id ? (docs === undefined ? `<p class="hint" role="status">${tr('Loading…')}</p>`
      : docs === null ? `<p class="hint"><span role="alert">${tr('Could not load the project’s documents.')}</span> <button type="button" class="linkish" data-mx-docs-retry>${tr('Try again')}</button></p>` : docs.length ? `<p class="mx-att-g">${tr('From the project’s documents')}</p><ul class="mx-att-list">${docs.map((d) => row({ name: d.title, size: d.size_bytes, type: d.mime || d.content_type || '' }, `doc:${d.id}`, d.version || '')).join('')}</ul>` : `<p class="hint">${tr('This project has no documents yet.')}</p>`)
      : `<p class="hint">${tr('Choose the project above to attach its documents.')}</p>`}
    ${hid ? `<p class="hint">${tr('{n} documents for the client are hidden: this email goes to a supplier.', { n: hid })} <button type="button" class="linkish" data-mx-alldocs>${tr('Show all')}</button></p>` : st.forSupplier && st.allDocs ? `<p class="mx-warn">${tr('Careful: a client quotation shows the client’s prices to the supplier.')}</p>` : ''}
    ${total.bytes > LIMIT ? `<p class="mx-warn" role="alert">${tr('Over 10 MB in all: many mail servers refuse an email this big. Send fewer files, or share them from the portal.')}</p>` : ''}
    <div class="mx-att-up"><label class="btn btn-sm btn-ghost mx-upl">${MI.clip}<span>${tr('Attach from the computer')}</span><input type="file" data-mx-upload multiple class="visually-hidden"></label>
      <span class="hint">${tr(st.project_id ? 'The file goes into the project’s Documents (team only) and is attached from there: one copy.' : 'Choose the project first: the file is kept in its Documents and attached from there.')}</span></div>
  </fieldset>`;
}
let docsNow;
function totalSize(docs = docsNow) {
  let n = 0, bytes = 0;
  st.mailAtts.forEach((a) => { if (st.picks[a.key]) { n += 1; bytes += a.size || 0; } });
  (docs || []).forEach((d) => { if (st.picks[`doc:${d.id}`]) { n += 1; bytes += d.size_bytes || 0; } });
  return { n, bytes };
}
const chosen = () => [
  ...st.mailAtts.filter((a) => st.picks[a.key]).map((a) => ({ key: a.key, ref: { kind: 'mail', message_id: a.message_id, index: a.index }, name: a.name, size: a.size, type: a.type })),
  ...(docsNow || []).filter((d) => st.picks[`doc:${d.id}`]).map((d) => ({ key: `doc:${d.id}`, ref: { kind: 'doc', document_id: d.id }, name: d.title, size: d.size_bytes, type: d.mime || '' })),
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
  const opts = (boxes || all || []).map((a) => `<option value="${esc(a)}" ${a === st.from ? 'selected' : ''}>${esc(a)}</option>`).join('');
  const small = compact(), tail = tailOf(st), rest = st.mode === 'reply' ? (st.others || []).filter((a) => ![...st.to, ...st.cc].some((x) => x.toLowerCase() === a.toLowerCase())) : [];
  const tpl = templates.length ? `<div class="mx-tpl"><label for="mx-c-tpl">${tr('Template')}</label><select id="mx-c-tpl" data-mx-tpl><option value="">${tr('Choose a template…')}</option>${templates.map((x, i) => `<option value="${i}">${esc(x.name || tr('Template {n}', { n: i + 1 }))}</option>`).join('')}</select></div>` : '';
  const answers = small && !docked() ? answered(tail) : '';
  panel.innerHTML = `<form class="mx-cform${small ? ' is-small' : ''}" data-mx-form novalidate>
    <span class="mx-c-grip" aria-hidden="true"></span>
    <header class="mx-c-head"><h2 id="mx-c-h">${tr(mode())}</h2>
      ${small ? `<button type="button" class="mw-det" data-mw-det aria-expanded="${!!ui.det}" aria-controls="mw-det" title="${esc(tr('Mailbox, subject and project'))}"><span data-mw-says></span></button>` : ''}
      <span class="mx-c-saved note" data-mx-saved>${tr('Draft saved in this browser')}</span>
      ${st.mode !== 'new' ? `<button type="button" class="icon-btn mw-big" data-mw-big aria-label="${esc(tr(st.big ? 'Back under the conversation' : 'Open large'))}" title="${esc(tr(st.big ? 'Back under the conversation' : 'Open large'))}">${st.big ? SHRINK : GROW}</button>` : ''}
      <button type="button" class="icon-btn" data-mx-x aria-label="${esc(tr('Close (the draft is kept)'))}" title="${esc(tr('Close (the draft is kept)'))} (Esc)">${MI.close}</button></header>
    <div class="mx-c-body">
      ${answers}
      ${rcptField('to', 'To')}
      ${st.showCc ? rcptField('cc', 'Cc') : ''}
      ${rest.length ? `<p class="mw-others"><button type="button" class="linkish" data-mw-others title="${esc(rest.join(', '))}">${esc(tr('Add the others from the email in copy: {n}', { n: rest.length }))}</button></p>` : ''}
      <div class="mw-fold" id="mw-det" ${small && !ui.det ? 'hidden' : ''}>
        <div class="mx-rrow"><label class="mx-rl" for="mx-c-from">${tr('From')}</label><select id="mx-c-from" name="from" class="mx-from">${opts || `<option value="">${tr('No mailbox connected.')}</option>`}</select></div>
        <div class="mx-rrow"><label class="mx-rl" for="mx-c-subj">${tr('Subject')}</label><input id="mx-c-subj" name="subject" maxlength="300" value="${esc(st.subject)}" class="mx-subj"></div>
        ${small ? projectHtml() : ''}
      </div>
      ${st.askProject ? `<fieldset class="mx-askp" data-mx-askp><legend>${tr('This person has several projects. Which one is this about?')}</legend>${[...st.askProject, { id: '', label: tr('None of them') }].map((p) => `<label class="consent"><input type="radio" name="askp" value="${esc(p.id)}" ${st.askedProject === p.id ? 'checked' : ''}> <span>${esc(p.label)}${p.why ? ` <em class="mx-askp-why">${esc(tr('Suggested: {why}', { why: p.why }))}</em>` : ''}</span></label>`).join('')}</fieldset>` : ''}
      <div class="field mx-c-text"><label class="visually-hidden" for="mx-c-text">${tr('Message')}</label><textarea id="mx-c-text" name="text" rows="${small ? 5 : 10}" placeholder="${esc(tr('Write your message…'))}">${esc(written(st))}</textarea></div>
      <div class="mx-sig-preview" data-mx-signature></div>
      ${tail ? `<button type="button" class="mw-quote" data-mw-quote aria-label="${esc(tr('Show the quoted emails in the text'))}" title="${esc(tr('The emails quoted under your answer: show them in the text'))}">•••</button>` : ''}
      <div data-mw-picked></div>
      ${small ? '' : projectHtml()}
      <div data-mx-atts-slot ${small && !ui.files ? 'hidden' : ''}></div>
      <label class="consent mx-copy" ${small && !ui.files && !st.copy_me ? 'hidden' : ''}><input type="checkbox" name="copy_me" ${st.copy_me ? 'checked' : ''}> <span>${tr('Also send a copy to the inbox (Bcc)')}</span></label>
    </div>
    <footer class="mx-c-foot">
      <div class="mw-tools">
        ${small ? `<button type="button" class="mw-tool" data-mw-files aria-expanded="${!!ui.files}" title="${esc(tr('Attach a file'))}">${MI.clip}<span>${tr('Attach')}</span></button>` : ''}
        <details class="mw-menu" data-mw-insert><summary class="mw-tool" title="${esc(tr('Insert from the project'))}">${ICON.plus}<span>${tr('Insert')}</span></summary><div class="mw-menu-m">${tpl}<div data-mw-facts role="group" aria-label="${esc(tr('Insert from the project'))}"></div></div></details>
        <button type="button" class="mw-tool" data-mx-discard>${tr('Discard')}</button></div>
      <button type="submit" class="btn" data-mx-review title="Ctrl Enter">${tr('Review and send')}</button>
    </footer>
  </form>`;
  bind(panel); drawPens(); drawNote(); drawSaved(); headSays(); drawOdd();
  redrawAtts(panel);
  showMailSignature($('[data-mx-signature]', panel), st.from);
  const f = $(!st.to.length ? '#mx-c-to' : '#mx-c-text', panel), said = answerText(written(st));
  f?.focus({ preventScroll: true });
  // The cursor goes on where the person's own words end, above the signature.
  if (st.to.length && f) { const at = said ? f.value.indexOf(said) + said.length : 0; f.setSelectionRange(at, at); }
}
const svg18 = (d) => svg(d); const GROW = svg18('<path d="M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7"/>'), SHRINK = svg18('<path d="M20 10h-6V4M14 10l6-6M4 14h6v6M10 14l-6 6"/>');
const projectHtml = () => `<div class="mx-c-project">${linker({ id: 'mx-c-project', label: tr('Project (the email is filed there)'), kinds: ['project'], name: 'project', value: st.project_id || '', text: st.project_label || '', placeholder: tr('Type a reference, a name or a site…') })}</div>`;
// The email being answered, for a sheet that covers it: made from the quoted history, so it is there with a draft too.
function answered(tail) {
  const [who = '', ...lines] = tail.trim().split('\n'), body = lines.map((l) => l.replace(/^> ?/, '')).join('\n').trim();
  return body ? `<details class="mw-src"><summary><span>${esc(body.replace(/\s+/g, ' ').slice(0, 160))}</span></summary><div><p class="note">${esc(who.replace(/:$/, ''))}</p>${esc(body)}</div></details>` : '';
}
// The line in the head of a small form: from which mailbox and on which project it goes, unfolded with a click.
function headSays() { const el = $('[data-mw-says]', wrap); if (!el) return; el.title = `${tr('Mailbox, subject and project')}: ${st.from || ''}${st.project_id ? ` · ${st.project_label || ''}` : ''}`; el.innerHTML = `${esc(st.from ? st.from.replace(/@.*/, '@') : tr('No mailbox connected.'))} · ${st.project_id ? `<b>${esc((st.project_label || tr('Project')).split(' · ')[0])}</b>${esc((st.project_label || '').includes(' · ') ? ` ${st.project_label.split(' · ').slice(1).join(' · ')}` : '')}` : `<span class="mw-nop">${tr('Not on a project')}</span>`}`; }
function unfold(what, onIt = true) {
  ui[what] = onIt; const box = $(what === 'det' ? '#mw-det' : '[data-mx-atts-slot]', wrap), b = $(what === 'det' ? '[data-mw-det]' : '[data-mw-files]', wrap);
  if (!b) return; box.hidden = !onIt; b.setAttribute('aria-expanded', String(onIt));
  if (what === 'files') { $('.mx-copy', wrap).hidden = !onIt && !st.copy_me; drawPicked($('.mx-compose', wrap)); } // the open list says "over 10 MB" itself
}
// What goes with the email, on the form itself, also when the list of files is folded.
function drawPicked(panel) {
  const box = $('[data-mw-picked]', panel); if (!box) return;
  const files = compact() ? chosen() : [], total = files.reduce((n, a) => n + (a.size || 0), 0);
  const html = files.length ? `<ul class="mw-picked" aria-label="${esc(tr('Attachments'))}">${files.map((a) => `<li>${fileBadge(a)}<span>${esc(a.name)}</span><span class="note">${esc(fmtSize(a.size))}</span><button type="button" class="mx-rchip-x" data-unpick="${esc(a.key)}" aria-label="${esc(tr('Do not send {name}', { name: a.name }))}">×</button></li>`).join('')}</ul>${total > LIMIT && !ui.files ? `<p class="mx-warn">${tr('Over 10 MB in all: many mail servers refuse an email this big. Send fewer files, or share them from the portal.')}</p>` : ''}` : '';
  if (box._html === html) return; box._html = html; box.innerHTML = html;
  $$('[data-unpick]', box).forEach((b) => b.addEventListener('click', () => { st.picks[b.dataset.unpick] = false; changed(); setAtts(panel, docsNow); $('#mx-c-text', panel)?.focus({ preventScroll: true }); }));
}
function setAtts(panel, docs) { const slot = $('[data-mx-atts-slot]', panel); if (!slot) return; slot.innerHTML = attsHtml(docs); bindAtts(panel); drawPicked(panel); }
// An address that looks like a slip, or one that did not take our email before: a question under the field, in the check too.
function drawOdd() {
  ['to', 'cc'].forEach((kind) => {
    const el = $(`[data-odd="${kind}"]`, wrap); if (!el) return;
    const bad = st[kind].map((a) => ({ a, like: didYouMean(a, book || []) })).find((x) => x.like), lost = !bad && st[kind].find((a) => known(a)?.bounced);
    el.hidden = !bad && !lost; if (el.hidden) { el.textContent = ''; return; }
    el.innerHTML = bad ? `${esc(tr('Did you mean {addr}?', { addr: bad.like }))} <button type="button" class="linkish" data-fix>${tr('Change it')}</button>` : esc(tr('An earlier email to this address was not delivered: {list}.', { list: lost }));
    $('[data-fix]', el)?.addEventListener('click', () => { st[kind] = uniq(st[kind].map((x) => (x === bad.a ? bad.like : x))); changed(); $(`[data-rcpt="${kind}"]`, wrap).refreshRecipients(); $('#mx-c-text', wrap)?.focus({ preventScroll: true }); });
  });
}
// Facts of the project under "Insert": the sentence is on the button, so one sees what goes in before it does.
async function drawFacts(menu) {
  const box = $('[data-mw-facts]', menu), d = st, pid = d.project_id;
  if (!pid) { box.innerHTML = `<p class="hint">${tr('Choose the project first: dates, payments and the quotation come from it.')}</p>`; return; }
  if (!box.childElementCount) box.innerHTML = `<p class="hint">${tr('Loading…')}</p>`;
  await addressBook().catch(() => {});
  const supplier = d.forSupplier || [...d.to, ...d.cc].some((a) => known(a)?.kind === 'supplier');
  const list = await Promise.all([supplier ? null : currentOffer(pid)]).then(([offer]) => projectFacts(pid, { pl: d.pl, supplier, offer })).catch(() => null);
  if (st !== d || !box.isConnected) return;
  box.innerHTML = list ? `${list.map((x, i) => `<button type="button" class="mw-fact" data-i="${i}"><strong>${esc(x.label)}</strong><span>${esc(x.text)}</span></button>`).join('')}${supplier ? `<p class="hint">${tr('It goes to a supplier: the client’s prices and payments are not offered here.')}</p>` : ''}` : `<p class="hint">${tr('Something went wrong. Please try again.')}</p>`;
  $$('[data-i]', box).forEach((b) => b.addEventListener('click', () => { menu.open = false; insert(list[+b.dataset.i].text); }));
}
// At the cursor, as a line of its own when the cursor stands on one.
function insert(text) {
  const t = $('#mx-c-text', wrap), a = t.selectionStart, before = t.value.slice(0, a), gap = before && !/\s$/.test(before) ? ' ' : '';
  t.focus({ preventScroll: true });
  if (!document.execCommand?.('insertText', false, gap + text)) t.setRangeText(gap + text, a, t.selectionEnd, 'end'); // the first way can be undone with Ctrl Z
  st.text = t.value + tailOf(st); changed(); drawSaved();
}
const noProject = () => { toast(tr('Choose the project first: the file is kept in its Documents and attached from there.'), { tone: 'error' }); unfold('det'); const p = $('.mx-c-project input[data-linker-input]', wrap); p?.scrollIntoView({ block: 'center' }); p?.focus({ preventScroll: true }); };
function showUpload(panel, mine) {
  const busy = uploading.has(mine), review = $('[data-mx-review]', panel), input = $('[data-mx-upload]', panel);
  if (!review || !input) return;
  review.disabled = input.disabled = busy;
  review.setAttribute('aria-busy', String(busy));
  review.textContent = tr(busy ? 'Uploading attachments…' : 'Review and send');
}
// From the computer (BP-K-08), picked, dropped or pasted: the file is filed in the project's Documents, team only, then
// attached by reference. mine: the email the file was meant for, even when another one is open by the time it is uploaded.
async function addFiles(files, mine = st) {
  if (!files.length) return;
  if (uploading.has(mine)) { toast(tr('Uploading attachments…')); return; }
  const panel = $('.mx-compose', wrap);
  if (!mine.project_id) { noProject(); return; }
  const big = files.find((f) => f.size > 50e6); if (big) { toast(tr('{name} is over 50 MB.', { name: big.name }), { tone: 'error' }); return; }
  const pid = mine.project_id;
  uploading.add(mine); showUpload(panel, mine);
  try {
    const ids = await store.uploadFiles(pid, files, { kind: 'other', visible: false });
    docsOf.delete(pid);
    const docs = await loadDocs(pid);
    // Different revisions often have identical filenames. Only attach the new records.
    if (mine !== st || mine.dead || mine.project_id !== pid || mine.step !== 'edit' ||
        !docs || ids?.length !== files.length || !ids.every((id) => docs.some((doc) => doc.id === id))) {
      toast(tr('Files saved in Documents, but not attached.'), { tone: 'error' });
      return;
    }
    ids.forEach((id) => { mine.picks[`doc:${id}`] = true; });
    changed(mine);
    toast(tr('Added to the project’s Documents and attached.'), { tone: 'ok' });
  } catch (err) {
    docsOf.delete(pid);
    toast(tr(err.message), { tone: 'error' });
  } finally {
    uploading.delete(mine);
    if (mine === st && mine.step === 'edit' && panel.isConnected) { showUpload(panel, mine); redrawAtts(panel); }
  }
}
function bindAtts(panel) {
  const mine = st;
  showUpload(panel, mine);
  // Said before the file window opens, not after a file has been picked.
  $('[data-mx-upload]', panel)?.addEventListener('click', (e) => { if (!st.project_id) { e.preventDefault(); noProject(); } });
  $('[data-mx-upload]', panel)?.addEventListener('change', (e) => { const files = [...e.target.files]; e.target.value = ''; addFiles(files, mine); });
  $('[data-mx-docs-retry]', panel)?.addEventListener('click', () => redrawAtts(panel));
  $('[data-mx-alldocs]', panel)?.addEventListener('click', () => { st.allDocs = true; setAtts(panel, docsNow); });
  $$('[data-pick]', panel).forEach((cb) => cb.addEventListener('change', () => { st.picks[cb.dataset.pick] = cb.checked; changed(); setAtts(panel, docsNow); $(`[data-pick="${CSS.escape(cb.dataset.pick)}"]`, panel)?.focus(); }));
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
  f.from.addEventListener('change', () => { st.from = f.from.value; touch(); headSays(); showMailSignature($('[data-mx-signature]', wrap), st.from); });
  f.subject.addEventListener('input', () => { st.subject = f.subject.value; touch(); });
  f.text.addEventListener('input', () => { st.text = f.text.value + tailOf(st); touch(); });
  // A picture or a file from the clipboard is a file, not text: it goes where dropped files go.
  f.text.addEventListener('paste', (e) => { const files = [...(e.clipboardData?.files || [])]; if (!files.length || e.clipboardData.getData('text/plain')) return; e.preventDefault(); addFiles(files.map((x) => (/^image\.\w+$/.test(x.name) ? new File([x], `${tr('Pasted picture')} ${new Date().toISOString().slice(0, 16).replace('T', ' ').replace(':', '.')}.${x.name.split('.').pop()}`, { type: x.type }) : x))); });
  $('[data-mw-det]', panel)?.addEventListener('click', () => { unfold('det', !ui.det); if (ui.det) f.from.focus({ preventScroll: true }); });
  $('[data-mw-files]', panel)?.addEventListener('click', () => { unfold('files', !ui.files); if (ui.files) { const slot = $('[data-mx-atts-slot]', panel); slot.scrollIntoView({ block: 'nearest' }); $('button[data-mx-docs-retry], input:not(:disabled)', slot)?.focus({ preventScroll: true }); } });
  $('[data-mw-big]', panel)?.addEventListener('click', () => { st.big = !st.big; relay(); });
  $('[data-mw-others]', panel)?.addEventListener('click', () => { if (!commitTyped(f)) return; addOthers(); draw(); });
  $('[data-mw-quote]', panel)?.addEventListener('click', () => { const at = f.text.selectionStart; st.tail = ''; f.text.value = st.text; $('[data-mw-quote]', panel).remove(); f.text.focus({ preventScroll: true }); f.text.setSelectionRange(at, at); if (st.touched) saveDraft(); });
  const menu = $('[data-mw-insert]', panel); menu.addEventListener('toggle', () => { if (menu.open) drawFacts(menu); });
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
    touch(); redrawAtts(panel); headSays();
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
    touch(); redrawAtts(panel); headSays();
  });
  $$('[name="askp"]', panel).forEach((r) => r.addEventListener('change', () => { if (!commitTyped(f)) { $$('[name=askp]', f).forEach((el) => { el.checked = el.value === st.askedProject; }); return; } const p = st.askProject.find((x) => x.id === r.value); st.askedProject = r.value; st.project_id = p?.id || null; st.project_label = p?.label || ''; touch(); draw(); $(`[name="askp"][value="${CSS.escape(r.value)}"]`, panel)?.focus({ preventScroll: true }); }));
  // Enter on a project is a yes to it, and on with the check that asked for it.
  $$('[name="askp"]', panel).forEach((r) => r.addEventListener('keydown', (e) => { if (e.key !== 'Enter' || e.isComposing || e.ctrlKey || e.metaKey) return; e.preventDefault(); const on = r.closest('.is-invalid'); if (!r.checked) { r.checked = true; r.dispatchEvent(new Event('change')); } if (on && st?.askedProject === r.value) $('[data-mx-review]', wrap)?.click(); }));
  // A template fills the text above the quoted history (BP-K-10).
  $('[data-mx-tpl]', panel)?.addEventListener('change', (e) => { const t = templates[+e.target.value]; if (!t) return; if (t.text.includes('?')) st.full = true; /* a question to the client is a full answer (0078) */ f.text.value = `${t.text}${f.text.value.startsWith('\n') ? '' : '\n'}${f.text.value}`; st.text = f.text.value + tailOf(st); touch(); e.target.value = ''; e.target.closest('details').open = false; f.text.focus(); });
  f.addEventListener('submit', (e) => { e.preventDefault(); toReview(); });
}
function redrawAtts(panel) {
  const slot = $('[data-mx-atts-slot]', panel), d = st, pid = d.project_id;
  docsNow = pid ? undefined : [];
  setAtts(panel, docsNow);
  if (!pid) return;
  loadDocs(pid).then((docs) => {
    if (d !== st || st.project_id !== pid || st.step !== 'edit' || !slot.isConnected) return;
    docsNow = docs;
    if (docs) selectRequestedDocs(docs);
    setAtts(panel, docs);
  });
}
// Recipients as chips: type a name or an address, pick from the CRM's people and companies; Enter, a comma or
// leaving the field turns what was typed into a chip; Backspace in an empty field takes the last one back.
function bindRcpt(row, touch) {
  const st = now(), kind = row.dataset.rcpt, input = $('input', row), list = $('.mx-sugg', row), box = $('.mx-rcpt', row);
  let items = [], active = -1, itemsFor = ''; // itemsFor: the text the list was made for
  const shut = () => { list.hidden = true; input.setAttribute('aria-expanded', 'false'); box.classList.remove('is-suggesting'); active = -1; };
  // One address or many (pasted from another mail client, with names and brackets); a broken one stays in the field, said.
  const add = (addr) => {
    const a = String(addr || '').trim().replace(/[,;]+$/, ''), { ok, bad } = addressesIn(a);
    if (!a) return true;
    ok.forEach((x) => { if (!st[kind].some((y) => y.toLowerCase() === x.toLowerCase())) st[kind].push(x); });
    if (ok.length) touch();
    if (!ok.length || bad.length) { if (ok.length) { redraw(); input.value = bad.join(' '); } invalid(input, tr('“{addr}” is not an email address.', { addr: bad.join(', ') || a })); return false; }
    return true;
  };
  const redraw = () => { $$('.mx-rchip', box).forEach((c) => c.remove()); input.insertAdjacentHTML('beforebegin', st[kind].map((a) => chip(a, kind)).join('')); input.placeholder = kind === 'to' && !st.to.length ? tr('Name or email address') : ''; bindDel(); drawOdd(); };
  // From To to Cc and back: by a press of the button a chosen chip shows, by Enter on the chip, or dragged over.
  const shift = (a) => { const to = other(kind); st[kind] = st[kind].filter((x) => x !== a); if (!st[to].some((x) => x.toLowerCase() === a.toLowerCase())) st[to].push(a); st.showCc = st.showCc || to === 'cc'; touch(); draw(); $(`[data-rcpt="${to}"] [data-addr="${CSS.escape(a)}"] [data-rcpt-chip]`, wrap)?.focus({ preventScroll: true }); };
  const bindDel = () => $$('[data-rcpt-del]', box).forEach((b) => { b.onclick = () => { const a = b.closest('.mx-rchip').dataset.addr; st[kind] = st[kind].filter((x) => x !== a); touch(); redraw(); input.focus(); }; });
  row.refreshRecipients = redraw;
  box.addEventListener('click', (e) => {
    const c = e.target.closest('.mx-rchip'); if (!c || e.target.closest('[data-rcpt-del]')) return;
    if (e.target.closest('[data-rcpt-mv]') || !e.detail) shift(c.dataset.addr); else $('[data-rcpt-chip]', c).focus({ preventScroll: true });
  });
  box.addEventListener('dragstart', (e) => { const c = e.target.closest?.('.mx-rchip'); if (!c) return; e.dataTransfer.setData('text/x-bp-rcpt', JSON.stringify([kind, c.dataset.addr])); e.dataTransfer.effectAllowed = 'move'; });
  const ours = (e) => [...e.dataTransfer.types].includes('text/x-bp-rcpt');
  row.addEventListener('dragover', (e) => { if (ours(e)) { e.preventDefault(); row.classList.add('is-over'); } });
  row.addEventListener('dragleave', () => row.classList.remove('is-over'));
  row.addEventListener('drop', (e) => { row.classList.remove('is-over'); if (!ours(e)) return; e.preventDefault(); const [from, a] = JSON.parse(e.dataTransfer.getData('text/x-bp-rcpt')); if (from !== kind) $(`[data-rcpt="${from}"]`, wrap).shiftRecipient(a); });
  row.shiftRecipient = shift;
  const mark = () => $$('[role="option"]', list).forEach((li, i) => { li.classList.toggle('is-active', i === active); li.setAttribute('aria-selected', String(i === active)); if (i === active) input.setAttribute('aria-activedescendant', li.id); });
  const suggest = async () => {
    const q = input.value.trim().toLowerCase();
    const [book0, projSet] = await Promise.all([addressBook(), projectAddrs(st.project_id)]);
    if (input.value.trim().toLowerCase() !== q || !input.isConnected || document.activeElement !== input) return; // typed on while the book loaded: a newer call draws the list
    itemsFor = q;
    const free = book0.filter((x) => ![...st.to, ...st.cc].some((a) => a.toLowerCase() === x.email.toLowerCase()));
    // Nothing typed yet: the people of this project and of this email, the likely ones, before a letter is typed.
    items = q ? rankBook(free, q, projSet).slice(0, 6) : free.filter((x) => projSet.has(x.email.toLowerCase()) || (st.others || []).some((a) => a.toLowerCase() === x.email.toLowerCase()) || (st.project_id && x.rank > 0 && x.pids.has(st.project_id))).slice(0, 6).map((x) => ({ ...x, rank: 1 }));
    if (!items.length) { shut(); return; }
    list.innerHTML = items.map((x, i) => `<li role="option" id="mx-c-${kind}-o${i}" data-i="${i}" class="linker-opt${x.rank === 2 ? ' is-outside' : ''}" aria-selected="false"><span class="linker-t">${esc(x.name || x.email)}</span><span class="linker-s">${esc([x.name ? x.email : '', x.rank === 1 ? tr(st.project_id && (projSet.has(x.email.toLowerCase()) || x.pids.has(st.project_id)) ? 'on this project' : 'in this conversation') : x.sub, x.rank === 1 && x.kind === 'supplier' ? tr('Supplier') : '', x.rank === 2 ? tr('outside the company and the project') : ''].filter(Boolean).join(' · '))}</span></li>`).join('');
    // Someone outside is never highlighted by itself: Enter then takes only what is typed (BP-R4-01).
    list.hidden = false; input.setAttribute('aria-expanded', 'true'); box.classList.add('is-suggesting'); active = q && items[0].rank < 2 ? 0 : -1; mark();
    if (active < 0) input.removeAttribute('aria-activedescendant');
  };
  const pick = (x) => { if (!x) return; add(x.email); input.value = ''; shut(); redraw(); input.focus(); };
  input.addEventListener('input', () => { if (/[,;]\s*$/.test(input.value)) { if (add(input.value)) { input.value = ''; redraw(); } shut(); return; } clearTimeout(input._t); input._t = setTimeout(suggest, 80); });
  input.addEventListener('focus', () => { if (!input.value) { clearTimeout(input._t); input._t = setTimeout(suggest, 80); } });
  input.addEventListener('paste', (e) => { const v = e.clipboardData?.getData('text/plain') || ''; if (!/[,;\n<]/.test(v) || !v.includes('@')) return; e.preventDefault(); if (add(v)) { input.value = ''; redraw(); } shut(); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' && !list.hidden) { e.preventDefault(); active = Math.min(active + 1, items.length - 1); mark(); }
    else if (e.key === 'ArrowUp' && !list.hidden) { e.preventDefault(); active = Math.max(active - 1, 0); mark(); }
    // Enter takes the highlighted suggestion only when the list belongs to what is typed now; a full address typed
    // is taken as typed (BP-R3-15: a fast Enter picked an older suggestion, once a real person outside the company).
    else if (e.key === 'Enter' && !(e.ctrlKey || e.metaKey)) {
      e.preventDefault(); clearTimeout(input._t);
      const q = input.value.trim().toLowerCase(), fresh = !list.hidden && active >= 0 && itemsFor === q;
      if (!q) { shut(); return; }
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
  $$('[data-rcpt]', f).forEach((row) => { const input = $('input', row), v = input.value.trim(); if (!v) return; const { ok: parts, bad } = addressesIn(v); if (bad.length || !parts.length) { invalid(input, tr('“{addr}” is not an email address.', { addr: bad[0] || v })); ok = false; return; } parts.forEach((p) => { if (!st[row.dataset.rcpt].some((a) => a.toLowerCase() === p.toLowerCase())) { st[row.dataset.rcpt].push(p); more = true; } }); input.value = ''; row.refreshRecipients(); });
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
  if (!st.from) { unfold('det'); invalid(f.from, tr('No mailbox connected.')); return; }
  if (!st.to.length) { draw(); invalid($('#mx-c-to', wrap), tr('Add a recipient.')); return; }
  // The server takes neither (mail-send): said at the field, before the check and not after Send.
  if (!st.subject.trim()) { unfold('det'); invalid(f.subject, tr('Write a subject.')); return; }
  if (!st.text.trim()) { invalid(f.text, tr('Write the message.')); return; }
  const projectInput = $('.mx-c-project [data-linker-input]', f);
  if (!st.project_id && projectInput.value.trim()) { unfold('det'); invalid(projectInput, tr('Choose the project from the list.')); return; }
  if (st.askProject && st.askedProject == null && !st.project_id) { const box = $('[data-mx-askp]', wrap); box?.classList.add('is-invalid'); box?.scrollIntoView({ block: 'center' }); $('input', box)?.focus({ preventScroll: true }); toast(tr('Choose the project this email is about, or “None of them”.'), { tone: 'error' }); return; }
  const pid = st.project_id, revision = st.send_id;
  const [docs, projSet, , projects] = await Promise.all([loadDocs(pid), projectAddrs(pid), addressBook().catch(() => {}), store.listProjects().catch(() => [])]);
  if (!wrap || st !== d || st.project_id !== pid || st.send_id !== revision || uploading.has(d) || !f.isConnected) return;
  if (!docs) {
    docsNow = null;
    setAtts(f.closest('.mx-compose'), docsNow);
    unfold('files');
    $('[data-mx-docs-retry]', f)?.focus();
    return;
  }
  if (pid) selectRequestedDocs(docs);
  docsNow = docs; on = projects;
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
  st.here = [...projSet];
  st.step = 'review'; st.replyOk = false; seenAt = Date.now(); draw();
}
// The key that opened the check does not also send: a moment to see what is there, and a press of its own.
let seenAt = 0;
function sendByKey() { const b = $('[data-mx-send]', wrap); if (b && !b.disabled && Date.now() - seenAt > 500) b.click(); }

const portalCopyEffect = (names) => tr('All staff and all project members ({who}) can read this text, including people outside To and Cc. Files and quoted email are excluded.', { who: names.join(', ') });

function drawReview(panel) {
  const files = chosen(), total = files.reduce((n, a) => n + (a.size || 0), 0), all = [...st.to, ...st.cc], here = new Set(st.here || []);
  const asks = st.asksFull && all.some((a) => !OUR.test(a));
  const line = (label, v) => `<div class="mx-rv-row"><dt>${esc(tr(label))}</dt><dd>${v}</dd></div>`;
  // The price rule (0083): what this email does to the project's stage, said before it goes.
  const quotesIn = (docsNow || []).filter((d) => st.picks[`doc:${d.id}`] && d.kind === 'quote'), client = all.some((a) => !OUR.test(a) && known(a)?.kind !== 'supplier');
  const offers = client ? quotesIn.filter(isOffer) : [], project = on.find((p) => p.id === st.project_id) || null;
  const offerEffect = offers.length && [tr('When this goes, the project moves to “Quote issued”, if it was earlier.'), tr('If the quotation advances the project, the new stage will also appear in the portal.')].join(' ');
  const forwardedOffer = client && files.some((a) => a.ref.kind === 'mail' && (/\.pdf$/i.test(a.name) || a.type === 'application/pdf')) &&
    tr('If a forwarded PDF is recognised as a quotation, the project’s stage can change in the client portal.');
  const pills = (xs) => xs.map((a) => `<span class="mx-rchip is-ro">${nameTag(a)}${roleOf(a, here) ? `<span class="mw-role${known(a)?.kind === 'supplier' ? ' is-sup' : ''}">${esc(roleOf(a, here))}</span>` : ''}</span>`).join(' ');
  const tooMuch = total > LIMIT || files.length > 10 || all.length > 10, own = written(st), tail = tailOf(st);
  const odd = all.map((a) => [a, didYouMean(a, book || [])]).filter(([, like]) => like);
  const warns = [
    st.answersTo && st.answersTo.to.some((a) => st.to.includes(a)) ? tr('The answer goes to {to}: the sender, {from}, asked for answers there.', { to: st.answersTo.to.join(', '), from: st.answersTo.from }) : '',
    all.length > 10 ? tr('Up to 10 recipients in one email.') : '',
    files.length > 10 ? tr('Up to 10 attachments.') : '',
    st.unclear ? tr(st.unclear) : '', // said until it is sent or discarded, also when opened again
    !ownText(own) ? tr('There is no message of your own.') : '',
    ...odd.map(([a, like]) => tr('{addr}: did you mean {like}?', { addr: a, like })),
    ...checks({ text: own, files, quotes: quotesIn, to: st.to, cc: st.cc, people: known, pid: st.project_id, here, conv: st.conv || [], ref: (st.project_label || '').split(' · ')[0], projects: on }),
    total > LIMIT ? tr('Over 10 MB in all: many mail servers refuse an email this big. Send fewer files, or share them from the portal.') : '',
    all.some((a) => !OUR.test(a)) ? '' : tr('Every recipient is at Brick & Pane.'),
    ...(client ? quotesIn.filter((d) => !isOffer(d)).map((d) => tr(d.superseded_at ? '“{name}” was replaced or withdrawn: it is not the current quotation, and the stage will not change.' : '“{name}” has no amount, so the project’s stage will not change.', { name: d.title })) : []),
    (st.outside || []).length ? tr('Outside Brick & Pane and this project: {list}. Check the address before you send.', { list: st.outside.join(', ') }) : '',
  ].filter(Boolean);
  // After an answer to a supplier nobody waits for the client; a mail to a client may: then a reminder is offered.
  const toSup = st.forSupplier || all.some((a) => known(a)?.kind === 'supplier'), waits = client && !toSup && st.mode !== 'forward';
  const subject = st.subject.replace(/^\s*((re|fwd?|odp|pd)\s*:\s*)+/i, '').trim();
  panel.innerHTML = `<div class="mx-cform mx-review${compact() ? ' is-small' : ''}" data-mx-review-step>
    <span class="mx-c-grip" aria-hidden="true"></span>
    <header class="mx-c-head"><h2 id="mx-c-h" tabindex="-1">${tr('Check and send')}</h2>
      <p class="mx-rv-lead">${tr('Nothing has gone yet.')}</p>
      <button type="button" class="icon-btn" data-mx-x aria-label="${esc(tr('Close (the draft is kept)'))}">${MI.close}</button></header>
    <div class="mx-c-body">
      ${warns.length ? `<div role="alert"><ul class="mx-warn" id="mx-rv-warn">${warns.map((w) => `<li>${esc(w)}</li>`).join('')}</ul></div>` : ''}
      <dl class="mx-rv">
        ${line('To', pills(st.to))}
        ${st.cc.length ? line('Cc', pills(st.cc)) : ''}
        ${line('Attachments', files.length ? `<ul class="mx-rv-files">${files.map((a) => `<li>${fileBadge(a)}<span>${esc(a.name)}</span><span class="note">${esc(fmtSize(a.size))}</span></li>`).join('')}</ul>${files.length > 1 ? `<span class="mx-pill">${tr('{n} files · {size}', { n: files.length, size: fmtSize(total) })}</span>` : ''}` : `<span class="note">${tr('None')}</span>`)}
        ${line('Subject', `<strong>${esc(st.subject || tr('(no subject)'))}</strong>`)}
        ${line('From', `<span>${esc(st.from)}</span><span class="note">${tr('A copy goes into its Sent folder.')}${st.copy_me ? ` ${tr('A Bcc also goes to its inbox.')}` : ''}</span>`)}
        ${line('Project', st.project_id ? esc(st.project_label || tr('Project')) : `<span class="note">${tr('Not filed on a project')}</span>`)}
        ${offers.length ? line('Quote', `<span>${offers.map((d) => `${esc([d.title, d.version].filter(Boolean).join(' · '))}: <strong>${esc(tr('{amount} net', { amount: fmtMoney(d.amount) }))}</strong>`).join('<br>')}<br><span class="note" data-mx-offer>${esc(offerEffect)}</span></span>`) : ''}
      </dl>
      ${forwardedOffer ? `<p class="mx-warn">${esc(forwardedOffer)}</p>` : ''}
      <div class="mx-rv-text" role="group" aria-label="${esc(tr('Message'))}">${esc(own.replace(/^\s*\n/, '').replace(/\s+$/, ''))}<div class="mx-sig-preview" data-mx-signature></div>${tail ? `<details class="mw-rest"><summary>${tr('and the emails quoted under it')}</summary>${esc(tail.trim())}</details>` : ''}</div>
      ${st.portalUnavailable && answerText(own) ? `<p class="mx-warn" role="status">${tr('Portal copy unavailable because we could not verify everyone who can read it.')}</p>` : ''}
      ${st.copyTooLong ? `<p class="mx-warn" role="status">${tr('To copy to the portal, keep the reply together above the quote and within 10,000 characters.')}</p>` : ''}
      ${!st.copyTooLong && (st.portalWho || []).length && answerText(own) ? `<label class="consent mx-full"><input type="checkbox" data-mx-toportal ${st.toPortal ? 'checked' : ''}> <span><strong>${tr('Show this answer in the client’s portal too')}</strong><br>${esc(portalCopyEffect(st.portalWho))}</span></label>` : ''}
      ${afterHtml(st, { asks, files: files.length, waits, project, taskTitle: [st.party || known(st.to[0])?.name || st.to[0], subject].filter(Boolean).join(': ').slice(0, 300) })}
    </div>
    <footer class="mx-c-foot">
      <button type="button" class="btn btn-sm btn-ghost" data-mx-edit title="Esc">${MI.pen}<span>${tr('Edit')}</span></button>
      <button type="button" class="btn" data-mx-send title="Ctrl Enter" ${warns.length ? 'aria-describedby="mx-rv-warn"' : ''} ${tooMuch ? 'disabled' : ''}>${MI.send}<span>${tr('Send now')}</span></button>
    </footer>
  </div>`;
  bindAfter(panel, st, { project, save: () => saveDraft() });
  $('[data-mx-x]', panel).addEventListener('click', () => close());
  $('[data-mx-edit]', panel).addEventListener('click', () => { st.step = 'edit'; draw(); });
  $('[data-mx-toportal]', panel)?.addEventListener('change', (e) => { st.toPortal = e.target.checked; saveDraft(); });
  const btn = $('[data-mx-send]', panel);
  btn.addEventListener('click', async (e) => {
    if (e.detail > 1) return; // the second half of a double click on "Review and send", which stood in the same place
    const d = st, plan = planOf(panel, d, project);
    // Keep the reviewed message stable while checking other tabs and sending.
    const locked = $$('[data-mx-edit], [data-mx-toportal], [data-ma] :is(input, select)', panel).filter((el) => !el.disabled);
    const label = $('span', btn), before = label.textContent;
    const unlock = () => {
      locked.forEach((el) => { el.disabled = false; });
      label.textContent = before;
      btn.disabled = false; btn.removeAttribute('aria-busy');
    };
    locked.forEach((el) => { el.disabled = true; });
    btn.disabled = true;
    const publish = d.toPortal && d.portalKey && answerText(d.text);
    // runAfter can run after the composer closes. Keep the exact stage and options reviewed here.
    if (plan?.form) {
      const form = plan.form;
      plan.form = form.cloneNode(true);
      plan.form.stage.value = form.stage.value;
      plan.form.due.value = form.due.value;
      plan.form.visible.checked = form.visible.checked;
      plan.form.note.value = form.note.value;
    }
    const stage = plan?.form?.stage.value;
    let clientConfirmed = false;
    // Confirm each attempt, including a retry or override. Recheck the draft after the person decides.
    if (all.some((a) => !OUR.test(a)) || publish || stage) {
      const effect = [
        tr('Send “{subject}” from {from} to {to}.', { subject: d.subject || tr('(no subject)'), from: d.from, to: d.to.join(', ') }),
        d.cc.length && tr('Cc: {cc}.', { cc: d.cc.join(', ') }),
        d.copy_me && tr('A Bcc also goes to its inbox.'),
        publish && `${tr('Show this answer in the client’s portal too')}. ${portalCopyEffect(d.portalWho)}`,
        offerEffect,
        forwardedOffer,
        stage && tr('The portal will show the new stage for {ref}: {stage}.', { ref: project.ref, stage: stageLabel(stage) }),
      ].filter(Boolean).join(' ');
      if (!await confirmClientAction(effect) || st !== d || !btn.isConnected) { unlock(); return; }
      clientConfirmed = !!stage;
    }
    label.textContent = tr('Sending…');
    btn.setAttribute('aria-busy', 'true');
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
    const payload = { from: st.from, to: st.to.join(', '), cc: st.cc.join(', '), subject: st.subject, text: st.text, quoted_tail: tailOf(st) || undefined, reply_to: st.reply_to || null, project_id: st.project_id || null, copy_me: st.copy_me, confirm: true };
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
      const copy = publish ? {
        owner: d.portalOwner, key: d.portalKey, pid: payload.project_id, delivery: payload.send_id,
        text: publish, addrs: [...d.to, ...d.cc],
      } : null;
      const st0 = d, res = await send.call(store, payload);
      if (res?.error) throw new Error(res.error);
      if (res?.conflict) { if (st === d) held(res.conflict); else waits(); return; }
      remove(d, { sent: true }).catch(() => {}); if (st === d) close({ stay: false }); document.dispatchEvent(new CustomEvent('mx:sent', { detail: { thread: d.thread, ours: asks && !files.length && !st0.full } })); toast(res?.warning ? tr(res.warning) : `${tr('Sent.')}${asks && !files.length && !st0.full ? ` ${tr('The client stays in “Waiting for us”.')}` : ''}`, { tone: res?.warning ? 'error' : 'ok' });
      if (d.order) orderSent(d.order, res);
      if (plan) runAfter(plan, { clientConfirmed, tid: d.mode === 'forward' ? null : d.tid, messageId: res?.message_id, pid: d.project_id, note: tr('After our email of {date} to {who}: “{subject}”', { date: fmtDate(new Date().toISOString(), true), who: d.to.join(', '), subject: d.subject }), mail: d.reply_to }).catch((err) => toast(tr(err.message), { tone: 'error' }));
      // The email has gone; the portal is a copy of it, so a failure here is said and nothing is sent again.
      if (copy) publishCopy(copy);
    } catch (err) {
      unlock(); if (st === d) btn.focus({ preventScroll: true }); // the keyboard (Esc) stays in the email
      if (err.unclear) d.send_id = crypto.randomUUID();
      if (err.unclear || err.lost) d.unclear = err.message; // lost: the same number, so the same email cannot go twice
      if (st !== d) { waits(tr(err.message)); return; }
      if (err.unclear || err.lost) { d.touched = true; saveDraft(); } else { toast(tr(err.message), { tone: 'error' }); return; }
      // It may have gone: said here and kept on the screen; pressing Send once more is then the person's own decision.
      $('[data-mx-held-note]', panel)?.remove();
      $('.mx-c-body', panel)?.insertAdjacentHTML('afterbegin', `<ul class="mx-warn" role="alert" data-mx-held-note><li>${esc(tr(err.message))}</li></ul>`);
      $('.mx-c-body', panel).scrollTop = 0; $('span', btn).textContent = tr('Send again');
    } finally { markSending(d.id, false); }
  });
  showMailSignature($('[data-mx-signature]', panel), st.from);
  drawPens(); drawNote();
  // On the one thing left to say (whose move it is: the arrows change it), else on Send. Enter sends from both.
  ($('[name="ma-move"]:checked', panel) || (tooMuch ? $('#mx-c-h', panel) : btn)).focus({ preventScroll: true });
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
      if (!await confirmClientAction([
        tr('Publish the reply in the portal without resending the email.'),
        portalCopyEffect(current.names), sent.subject, text,
      ].join(' — '))) return;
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
