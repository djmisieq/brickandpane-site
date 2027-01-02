// Mail in the CRM (migration 0035, plan: brickandpane-docs/docs/PLAN-WLASNY-CRM.md). STAFF ONLY: imported by admin.js
// alone. A copy of the Zimbra mailboxes (contact@ whole, chris@ and kate@ for known people only), read as a mail
// client in the Email view (mail client, agent B, 29.11.2026) and shown on the project it belongs to.
// Writing (reply, reply all, forward, new) is one composer, js/portal/mail-compose.js: nothing goes until the person
// checks it on the "Check and send" screen and presses Send there (mail-send gets confirm:true only from that button).
import { store } from './store.js';
import { esc, fmtDate, fmtDay, ago, stageLabel, looksAfter, addWorkingDays, $, $$, toast } from './core.js';
import { tr } from './i18n.js';
import { linker, bindLinkers, picked, fold } from './linker.js';
import { ICON } from './icons.js';
import { askText, confirmClientAction } from './flows.js';
import { sideButton, bindSide } from './mail-side.js';
import { step, finished, undoing, nextLine, bindNext } from './mail-next.js';
import { threads } from './mail-threads.js';
import { orderBadge } from './costs.js';
import { renderPendingCopies, compose as openComposer, currentOffer, offerText, draftList, loadDrafts, holdReply, settleReply, isOffer, openAttachment, fileBadge, fmtSize, MI, loadBoxes } from './mail-compose.js';
import { drafts, draftsOf } from './mail-drafts.js';
import { sortBar, sortSync, openSort, sugButton } from './mail-sort.js';
import { passes, isNarrow, clearFilters, filterMenu, chipsHtml, bindFilters, keepMenus, viewPrefs, viewsHtml, bindViews } from './mail-views.js';
import { phoneBar, bindPhone, bindList, earlier, earlyLine } from './mail-phone.js';
import { rulesOf, rulesList, rulesHtml, bindRules } from './mail-rules.js';
import { bulkRules, bulkSync, bulkBind, bulkBusy, bulkHead, bulkBar, bulkRow } from './mail-bulk.js';
import { strip, bindStrip, returnTo, suggestAll, candidates, best, projectFromMailHref } from './mail-crm.js';
import { followLine, followButtons, bindFollow } from './mail-follow.js';
import { framePrefs, newsletter, urgency, byRank, waited, groupBy, grouped, listHtml, viewMenu, denseClass, splitHtml, bindFrame, readFromTop, REFRESH, sorter, lookAt } from './mail-frame.js';

// Reminded about a silent client (0089): the last word is ours, so no "is this the full answer?" is asked (after our
// email it waits for the client either way), and the reply to a colleague's email goes to the client, not to the colleague.
const chase = (m) => ({ ...m, queue: { ...m.queue, ball: 'client' }, ...(m.direction === 'out' && me?.email ? { from_addr: me.email, from_name: m.from_name || m.from_addr } : {}) });
const compose = (o) => openComposer(o.m?.queue?.reason === 'client_silent' ? { ...o, m: chase(o.m) } : o);

const KINDS = { client: 'Client', supplier: 'Supplier', other: 'Other' };

export async function loadMail(pid) {
  if (!store.listMail) return null;
  const [list, keywords, contacts] = await Promise.all([store.listMail({ pid }).catch(() => null), store.listMailKeywords ? store.listMailKeywords(pid).catch(() => []) : [], store.listMailContacts ? store.listMailContacts().catch(() => []) : []]);
  return list == null ? null : Object.assign(list, { keywords, rules: rulesOf(contacts, pid) });
}

// ---------- shared bits ----------
const initials = (s) => esc(String(s || '').replace(/[<@].*$/, '').replace(/[^\p{L}\p{N}]+/gu, ' ').split(' ').filter(Boolean).map((w) => w[0]).slice(0, 2).join('').toUpperCase() || '?');
const avClass = (s) => `av-${[...String(s || '')].reduce((n, ch) => (n * 31 + ch.charCodeAt(0)) % 8, 0)}`;
const avatar = (s, cls = 'mail-av') => `<span class="avatar ${cls} ${avClass(s)}" aria-hidden="true">${initials(s)}</span>`;
// A chip per attachment: the kind of file, its name and its size; it opens the viewer (or saves the file).
const fileChips = (m, canSave = false) => (m.attachments || []).length ? `<ul class="mx-chips" aria-label="${esc(tr('Attachments'))}">${m.attachments.map((a, i) => `<li><button type="button" class="mx-chip" data-mx-att="${i}" title="${esc(tr('Open {name}', { name: a.name }))}">${fileBadge(a)}<span class="mx-chip-n">${esc(a.name)}</span><span class="mx-chip-s">${esc(fmtSize(a.size))}</span></button>${canSave ? `<button type="button" class="mx-chip-save" data-mx-save="${i}" aria-label="${esc(tr('Save {name} in the project’s Documents', { name: a.name }))}" title="${esc(tr('Save in the project’s Documents'))}">${MI.pin}</button>` : ''}</li>`).join('')}</ul>` : '';
// The text as written, the quoted history folded away under "…" (as mail clients do).
const linkify = (h) => h.replace(/\bhttps?:\/\/[^\s<]+[^\s<.,;:!?)]/g, (u) => `<a href="${u}" target="_blank" rel="noopener noreferrer">${u}</a>`);
function bodyHtml(text) {
  // The note mail-sync adds to a mail it could not read in full, in the reader's language (BP-MAIL-08).
  const lines = String(text || '').replace(/\r\n/g, '\n').replace('[Too large for the CRM: open it in Zimbra.]', `[${tr('Too large for the CRM: open it in Zimbra.')}]`).split('\n');
  const hdr = lines.findIndex((l) => /^\s*(On .{4,200} wrote:|W dniu .{4,200} napisał(a)?:|-{4,}\s*(Original Message|Forwarded message|Wiadomość oryginalna)\s*-{4,})\s*$/i.test(l));
  let cut = hdr;
  if (cut < 0) { // a block of "> " lines at the end
    let i = lines.length - 1; while (i >= 0 && (!lines[i].trim() || /^\s*>/.test(lines[i]))) i -= 1;
    if (i < lines.length - 1 && lines.slice(i + 1).some((l) => /^\s*>/.test(l))) cut = i + 1;
  }
  // The code of a picture in the signature says nothing, and three empty lines say as much as one.
  const tidy = (x) => x.replace(/^[ \t]*\[cid:[^\]\n]*\][ \t]*$/gim, '').replace(/\[cid:[^\]\n]*\]/gi, '').replace(/\n[ \t\u00a0]*(?:\n[ \t\u00a0]*){2,}/g, '\n\n');
  const own = tidy((cut >= 0 ? lines.slice(0, cut) : lines).join('\n')).replace(/\s+$/, '');
  const quoted = cut >= 0 ? tidy(lines.slice(cut).join('\n')).trim() : '';
  return `<div class="mail-text mx-text">${linkify(esc(own))}</div>${quoted ? `<details class="mx-quote"><summary aria-label="${esc(tr('Show the quoted text'))}" title="${esc(tr('Show the quoted text'))}">•••</summary><div class="mx-quote-b">${linkify(esc(quoted))}</div></details>` : ''}`;
}

// ---------- on a project ----------
// Threads (UX audit U3): replies hang under the email they answer (In-Reply-To), the rest by subject without
// "Re:/Fwd:" and the other side of the conversation. Newest email first in each, newest thread first.

// Waiting for us, as the server says (0078); without it: it came in and nobody marked it.
const waits = (m) => (m.queue ? m.queue.ball === 'us' && !m.queue.snooze_until : m.direction === 'in' && !m.handled_at);
function item(m) {
  const out = m.direction === 'out', waiting = !out && !m.handled_at && waits(m);
  const party = out ? (m.to_addrs || [])[0] || '' : m.from_name || m.from_addr || '';
  const snip = String(m.body_text || '').replace(/^>.*$/gm, '').replace(/\s+/g, ' ').trim().slice(0, 140);
  return `<details class="mail${out ? ' is-out' : ''}${waiting ? ' is-waiting' : ''}" data-mail="${esc(m.id)}">
    <summary>
      ${avatar(party)}
      <span class="mail-dir" aria-label="${tr(out ? 'Sent' : 'Received')}">${out ? '↗' : '↙'}</span>
      <span class="mail-who">${out ? `${tr('To')} ${esc((m.to_addrs || []).join(', '))}` : `<strong>${esc(m.from_name || m.from_addr)}</strong>${m.from_name ? ` <span class="mail-addr">&lt;${esc(m.from_addr)}&gt;</span>` : ''}`}</span>
      <span class="mail-when" title="${esc(fmtDate(m.sent_at, true))}">${(m.attachments || []).length ? `<span class="mail-clip">📎 ${(m.attachments || []).length}</span> ` : ''}${esc(ago(m.sent_at))}</span>
      <span class="mail-subj">${esc(m.subject || tr('(no subject)'))}${!out && m.handled_at ? ` <span class="tag tone-ok">${tr('no reply needed')}</span>` : ''}</span>
      ${snip ? `<span class="mail-snip">${esc(snip)}</span>` : ''}
    </summary>
    <div class="mail-body">
      <p class="note">${esc(fmtDate(m.sent_at, true))} · ${esc(m.account)}${m.folder !== 'INBOX' ? ` / ${esc(m.folder)}` : ''}${(m.cc_addrs || []).length ? ` · ${tr('Cc')} ${esc(m.cc_addrs.join(', '))}` : ''}</p>
      ${bodyHtml(m.body_text)}
      ${fileChips(m)}
      <div class="mx-inline-acts">
        <button type="button" class="btn btn-sm btn-ghost" data-mail-reply>${MI.reply}<span>${tr('Reply')}</span></button>
        <button type="button" class="btn btn-sm btn-ghost" data-mail-forward>${MI.forward}<span>${tr('Forward')}</span></button>
        ${m.direction === 'in' ? `<button type="button" class="btn btn-sm btn-ghost" data-mail-handled="${m.handled_at ? '' : '1'}">${m.handled_at ? tr('Mark as waiting for us') : tr('No reply needed')}</button>` : ''}
        <a class="btn btn-sm btn-text" href="#/mail/${esc(m.id)}">${tr('Open in Email')}</a>
      </div>
      <details class="mail-move"><summary class="note">${tr('Not this project? Move it')}</summary><form class="mail-assign" data-mail-assign>
        ${linker({ id: `mm-${m.id}`, label: tr('Move to project'), kinds: ['project'], name: 'project', placeholder: tr('Type a reference, a name or a site…') })}
        <button class="btn btn-sm btn-ghost" type="submit">${tr('Move here')}</button></form></details>
    </div>
  </details>`;
}
const threadBox = (ms) => {
  if (ms.length === 1) return item(ms[0]);
  const last = ms[0], waiting = waits(last);
  return `<section class="mail-thread${waiting ? ' is-waiting' : ''}" aria-label="${esc(last.subject || tr('(no subject)'))}">
    <h3 class="mail-thread-h"><span>${esc(last.subject || tr('(no subject)'))}</span> <span class="tag">${tr('{n} emails', { n: ms.length })}</span>${waiting ? ` <span class="tag tone-info">${tr('waiting for us')}</span>` : ''}</h3>
    ${ms.map((m) => item(m)).join('')}</section>`;
};
// My drafts (0090): how many, and the list behind the button; the same mark on their conversations.
const resumeBtn = (cls = 'btn btn-sm btn-ghost') => { const n = drafts().length; return `<button type="button" class="${cls}" id="mx-drafts-btn" data-mx-resume aria-haspopup="dialog" ${n ? '' : 'hidden'}>${MI.pen}<span>${tr('Drafts')}</span> <b class="mx-tn" data-mx-drafts-n>${n}</b></button>`; };
const draftMark = (t) => (draftsNow.length && draftsOf(t.ms.map((m) => m.id), draftsNow).length ? `<span class="mx-pill is-draft" data-mx-draft>${tr('Draft')}</span>` : '');
// In my own mailbox alone and on no project: a colleague I give it to could not open it (mail_box_visible, 0078).
let privateNow = new Set();
const onlyMine = (t) => privateNow.size > 0 && !t.projects.length && t.ms.every((m) => [m.account, ...(m.boxes || []).map((b) => b.account)].filter(Boolean).every((a) => privateNow.has(a.toLowerCase())));
let rowsNow = [], draftsNow = []; // the conversations and the drafts of the last drawing
// An answer sent from the open conversation finishes it, when it leaves the list with that (mail-next.js decides).
document.addEventListener('mx:sent', (e) => { const t = e.detail.thread && e.detail.thread === drawnFor && rowsNow.find((x) => x.id === drawnFor); if (t) finished(t, tr(e.detail.ours ? '“{subject}”: sent, still waiting for us.' : '“{subject}”: sent.', { subject: t.subject || tr('(no subject)') }), vs.queue === 'us' && !vs.q); });
document.addEventListener('mx:draft', () => {
  draftsNow = drafts(); const n = draftsNow.length;
  $$('[data-mx-resume]').forEach((b) => { b.hidden = !n; $('[data-mx-drafts-n]', b).textContent = n; });
  $$('.mx-list .mx-row[data-thread]').forEach((r) => {
    const t = rowsNow.find((x) => x.id === r.dataset.thread), mark = t ? draftMark(t) : '', old = $('[data-mx-draft]', r);
    if (!!old === !!mark) return;
    if (old) { old.remove(); return; }
    $('.mx-row-tags', r).insertAdjacentHTML('afterbegin', mark);
  });
});

export function mailPanel(list) {
  const head = `<h2 class="panel-h">${tr('Email')} <span class="tag">${tr('staff only')}</span></h2>`;
  if (list == null) return `<section class="mail-panel" data-mail-panel>${head}<p class="hint">${tr('Mail is not available right now.')}</p></section>`;
  return `<section class="mail-panel" data-mail-panel>${head}
    <p class="hint">${tr('A copy of the Zimbra mailboxes. Nothing goes out until you check it on the last screen and press Send.')}</p>
    <div class="btn-row mx-panel-acts"><button type="button" class="btn btn-sm" data-mail-new>${MI.pen}<span>${tr('New email')}</span></button>${resumeBtn()}<a class="btn btn-sm btn-text" href="#/mail">${tr('All email')}</a></div>
    ${list.length ? `<div class="mail-list">${threads(list).map((ms) => threadBox(ms)).join('')}</div>` : `<p class="hint">${tr('No email with this project’s client yet.')}</p>`}
    ${(list.rules || []).length ? `<section class="mail-keywords" data-mail-rules><p class="hint">${tr('Filing rules: every email from these addresses, or to them, shows here by itself.')}</p>${rulesList(list.rules)}</section>` : ''}
    <form class="mail-keywords" data-mail-keywords>
      <p class="hint">${tr('Site names: mail with one of these in its subject shows here, e.g. “Avon Run” when a client has several sites.')}</p>
      ${(list.keywords || []).length ? `<ul class="mail-contacts">${list.keywords.map((k) => `<li data-keyword="${esc(k.id)}"><strong>${esc(k.keyword)}</strong> <button type="button" class="q-link" data-keyword-del>${tr('Remove')}</button></li>`).join('')}</ul>` : ''}
      <div class="field-row">
        <div class="field"><label for="mk-word">${tr('Site name in the subject')}</label><input id="mk-word" name="keyword" minlength="3" maxlength="80" placeholder="Avon Run"></div>
      </div>
      <button class="btn btn-sm btn-ghost" type="submit">${tr('Add site name')}</button>
    </form>
  </section>`;
}

export function bindMail(root, pid = null) {
  const msgs = () => store.listMail({ pid }).catch(() => []);
  const msgOf = async (el) => (await msgs()).find((x) => x.id === el.closest('[data-mail]').dataset.mail);
  // Dealt with (0053): CRM-side only, nothing changes in the mailbox; "Email came in, our move" stops showing it.
  $$('[data-mail-handled]', root).forEach((b) => b.addEventListener('click', async () => {
    const id = b.closest('[data-mail]').dataset.mail, on = !!b.dataset.mailHandled;
    try { await store.markMailHandled(id, on); toast(tr(on ? 'No reply needed. A new email brings it back.' : 'Back on the list for us.'), { tone: 'ok', undo: undoing()(() => store.markMailHandled(id, !on)) }); } catch (err) { toast(tr(err.message), { tone: 'error' }); }
  }));
  $('[data-mail-new]', root)?.addEventListener('click', () => compose({ mode: 'new', pid }));
  $('[data-mx-resume]', root)?.addEventListener('click', () => draftList());
  if ($('[data-mx-resume]', root)) loadDrafts().catch(() => {});
  $$('[data-mail-reply]', root).forEach((b) => b.addEventListener('click', async () => { const all = await msgs(), m = all.find((x) => x.id === b.closest('[data-mail]').dataset.mail); if (m) compose({ mode: 'reply', m, pid, seenIds: all.map((x) => x.id) }); }));
  $$('[data-mail-forward]', root).forEach((b) => b.addEventListener('click', async () => { const m = await msgOf(b); if (m) compose({ mode: 'forward', m, pid }); }));
  $$('[data-mx-att]', root).forEach((b) => b.addEventListener('click', async () => { const m = await msgOf(b); if (m) openAttachment(m, +b.dataset.mxAtt); }));
  // Moving an email from the wrong project (projects audit 26.11.2026).
  bindLinkers(root);
  $$('[data-mail-assign]', root).forEach((f) => f.addEventListener('submit', async (e) => {
    e.preventDefault(); const to = picked(f, 'project');
    if (!to) { $('[data-linker-input]', f)?.focus(); toast(tr('Choose a project first.')); return; }
    const button = $('button[type=submit]', f);
    if (button?.disabled) return;
    if (button) button.disabled = true;
    try {
      const id = f.closest('[data-mail]').dataset.mail;
      const saved = await store.fileMailConversation(id, to.id);
      toast(tr('Moved the conversation to the other project.'), { tone: 'ok', undo: undoing()(() => store.fileMailConversation(id, to.id, saved)) });
    } catch (err) { toast(tr(err.message), { tone: 'error' }); }
    finally { if (button) button.disabled = false; }
  }));
  bindRules(root);
  const kw = $('[data-mail-keywords]', root);
  kw?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const word = kw.keyword.value.trim();
    if (word.length < 3) { kw.keyword.focus(); toast(tr('Enter at least 3 letters of the site name.')); return; }
    try { await store.addMailKeyword(pid, word); toast(tr('Site name added.')); } catch (err) { toast(tr(err.message)); }
  });
  $$('[data-keyword-del]', root).forEach((b) => b.addEventListener('click', async () => {
    try { await store.deleteMailKeyword(b.closest('[data-keyword]').dataset.keyword); } catch (err) { toast(tr(err.message)); }
  }));
}

// ---------- the Email view: a mail client ----------
// It opens on the queue "Waiting for us" (0078), whoever has waited longest first, across the mailboxes; "All" is the
// plain mail client with mailbox (all / one), folder (received / sent) and a search. The list of
// conversations on the left, the open one on the right (on a phone: the list, then the conversation full screen).
// f: the filters, view: the saved view that is on (mail-views.js).
const vs = { queue: 'us', who: 'all', account: '', folder: 'in', unread: false, mine: false, q: '', f: {}, view: '' };
const QUEUES = [['us', 'Waiting for us'], ['loose', 'Not on a project'], ['client', 'Waiting for the client'], ['supplier', 'Waiting for the supplier'], ['later', 'Put off'], ['spam', 'Spam'], ['all', 'All email']];
const FOLDERS = [['in', 'Received'], ['sent', 'Sent'], ['archive', 'Archive']];
document.addEventListener('mx:copies', () => renderPendingCopies(document.querySelector('[data-pending-copies]'), me?.id));
let me = null, team = []; // the signed-in person and the staff (who answers, who read it)
let browsingUser = null, queueFilters = {};
const browsingKey = () => `bp-mail-browsing-${browsingUser}`;
const currentFilters = () => ({ f: vs.f, unread: vs.unread, mine: vs.mine, who: vs.who });
const restoreFilters = (saved = {}) => {
  clearFilters(vs);
  vs.who = ['mine', 'free'].includes(saved.who) ? saved.who : 'all';
  vs.unread = saved.unread === true;
  vs.mine = saved.mine === true;
  if (saved.f && typeof saved.f === 'object' && !Array.isArray(saved.f)) vs.f = { ...saved.f };
};
function restoreBrowsing(accounts) {
  if (!me?.id || browsingUser === me.id) return;
  browsingUser = me.id;
  let saved;
  try { saved = JSON.parse(sessionStorage.getItem(browsingKey())); } catch { /* private mode */ }
  const isReload = performance.getEntriesByType('navigation')[0]?.type === 'reload';
  const last = isReload ? saved?.last || {} : {};
  const own = accounts.find((a) => me.email && a.address.toLowerCase() === me.email.toLowerCase())?.address || '';
  vs.account = last.account === '' || accounts.some((a) => a.address === last.account) ? last.account : own;
  vs.queue = QUEUES.some(([id]) => id === last.queue) ? last.queue : 'us';
  vs.folder = FOLDERS.some(([id]) => id === last.folder) ? last.folder : 'in';
  vs.q = typeof last.q === 'string' ? last.q : '';
  vs.view = '';
  queueFilters = { ...saved?.queues };
  restoreFilters(isReload ? last : queueFilters[vs.queue]);
}
function rememberBrowsing() {
  if (!browsingUser || vs.view) return;
  const filters = currentFilters();
  if (!vs.q) queueFilters[vs.queue] = filters;
  const { queue, folder, account, q } = vs;
  try { sessionStorage.setItem(browsingKey(), JSON.stringify({ last: { queue, folder, account, q, ...filters }, queues: queueFilters })); } catch { /* private mode */ }
}
// Mine: an email I wrote (from my address), not every email that went out of the company (BP-R3-05: "me" on Kate's mail at Chris's).
const mineOut = (m) => m.direction === 'out' && !!me?.email && String(m.from_addr || '').toLowerCase() === me.email.toLowerCase();
// A name of commas only (some programs send that) is no name: the address then.
const sender = (m) => { const n = String(m?.from_name || '').replace(/^[\s,;"']+|[\s,;"']+$/g, ''); return /[\p{L}\d]/u.test(n) ? n : m?.from_addr || ''; };
const whoOf = (m) => (mineOut(m) ? tr('me') : sender(m).split(/\s+/)[0].replace(/[,;]+$/, ''));
const nameOf = (id) => team.find((u) => u.id === id)?.full_name || '';
// Newsletters and robots never wait for an answer (BP-K-06).
const robot = (a) => /(^|[._-])(no-?reply|do-?not-?reply|newsletter|news|mailer|notifications?|marketing|bounce)([._-]|@)/i.test(String(a || ''));
const openMsgs = new Set(); let openFor = null, linked = ''; // emails unfolded in the open conversation; the address already followed to its email
let drawnFor = null, lastRead = ''; // the conversation on the screen now; the one read last
// A refresh waits until the button under my finger is let go: replacing it in between would swallow the click.
let pressed = false;
addEventListener('pointerdown', () => { pressed = true; }, true);
['pointerup', 'pointercancel', 'blur'].forEach((e) => addEventListener(e, (ev) => { if (e !== 'blur' || ev.target === window) setTimeout(() => { pressed = false; }); }, true));
const released = async () => { for (let i = 0; pressed && i < 40; i += 1) await new Promise((go) => { setTimeout(go, 50); }); };

// Every email with its text and files (mail_list); the threads are made here, by the same key as mail_thread_key() (0059).
// How many of the newest emails the list holds; "Show older" adds 500 at a time, up to 3000 (0073, BP-K-11).
let mailLim = 500;
async function fetchMail() {
  return store.listMail ? store.listMail({ lim: mailLim }) : [];
}
let lastMail = null; // the last list that loaded: shown, with a warning, when the next one does not
// Mailboxes the CRM has not been able to read for a quarter of an hour (0085). Said on Email and on Today: until then
// the screen looked healthy while no enquiry came in.
const DOWN_MS = 15 * 60e3;
let syncOpen = false;
// bar: in the bar of Email a dot and the time of the last look, the details behind it; trouble is a band across the screen.
export async function mailDownHtml(bar = false) {
  const list = await store.mailHealth().catch(() => null);
  const wrap = (html) => `<div data-sync-monitor="${bar ? 'bar' : ''}">${html}</div>`;
  if (!list?.length) return wrap(`<p class="callout tone-danger" data-mail-down role="alert">${tr('Cannot verify Zimbra. Check the mailboxes directly.')}</p>`);
  const stale = (a, value) => !value || !Number.isFinite(Date.parse(value)) || (Date.parse(a.checked_at) || Date.now()) - Date.parse(value) > DOWN_MS;
  const late = list.filter((a) => a.enabled !== false && stale(a, a.last_ok_at));
  const warnings = [];
  if (late.length) warnings.push(tr('New emails are not coming in from: {list}.', { list: late.map((a) => a.address).join(', ') }));
  const rows = list.map((a) => {
    const flags = [];
    if (a.enabled === false) flags.push(tr('Sync disabled'));
    else {
      if (a.failing) flags.push(tr('Last check reported an error'));
      if (a.pending) flags.push(tr('Pending downloads: {n}', { n: a.pending }));
      if (a.missing_folders) flags.push(tr('Folders without a cursor: {n}', { n: a.missing_folders }));
      if (a.checked_at && stale(a, a.sampled_at)) flags.push(tr('Monitor overdue'));
    }
    if (flags.length) warnings.push(a.address + ' · ' + flags.join(' · '));
    const stamp = (date) => date ? fmtDate(date, true) : '—';
    const stats = [tr('Last successful read: {date}', { date: stamp(a.last_ok_at) }),
      tr('Last incoming saved: {date}', { date: stamp(a.last_incoming) }),
      tr('Warnings in 24 h: {n}', { n: a.warnings_24h ?? '—' }),
      tr('Monitor check: {date}', { date: stamp(a.sampled_at) })];
    return `<li><strong>${esc(a.address)}</strong> · ${esc(a.mode === 'known' ? tr('Known contacts and conversations') : tr('All senders'))}<br>${esc(stats.join(' · '))}</li>`;
  });
  const oldest = list.filter((a) => a.enabled !== false).map((a) => a.last_ok_at || '').sort()[0], sum = `Zimbra · ${tr('Sync status')} (${rows.length})`;
  return wrap(`${warnings.length ? `<div class="callout tone-danger" role="alert" data-mail-down>${warnings.map((s) => `<p>${esc(s)}</p>`).join('')}<strong>${tr('Check Zimbra directly.')}</strong></div>` : ''}
    <details class="note" data-sync-details ${syncOpen ? 'open' : ''}><summary${bar ? ` title="${esc(tr('Read from Zimbra every 5 minutes'))}"` : ''}>${bar ? `<span class="mx-live${warnings.length ? ' is-bad' : ''}" aria-hidden="true"></span><span class="visually-hidden">${sum}. </span><span class="mx-sync">${esc(oldest ? tr('Checked {ago}', { ago: ago(oldest) }) : tr('not read yet'))}</span>` : sum}</summary><ul>${rows.join('')}</ul></details>`);
}
document.addEventListener('toggle', (e) => {
  if (e.target.matches?.('[data-sync-details]') && e.target.isConnected) syncOpen = e.target.open;
}, true);
setInterval(async () => {
  const monitor = document.querySelector('[data-sync-monitor]');
  if (!monitor || document.hidden) return;
  const html = await mailDownHtml(monitor.dataset.syncMonitor === 'bar');
  if (monitor.isConnected) monitor.outerHTML = html;
}, 60000);
export const mailFailedHtml = () => `<div class="callout tone-danger" role="alert" data-mail-failed><p><strong>${esc(tr('The emails could not be loaded, so this list may not be complete.'))}</strong></p><button type="button" class="btn btn-sm" data-mail-retry>${esc(tr('Try again'))}</button></div>`;
// The counters of the Email view for other screens (Today): conversations, by the same rules as the list (BP-K-05).
export function mailCounts(list) {
  const ts = toThreads(list || []).filter((t) => t.hasIn);
  return { waiting: ts.filter((t) => inQueue(t, 'us')).length, loose: ts.filter((t) => inQueue(t, 'loose')).length, unread: ts.filter((t) => t.unread && !t.spam).length };
}
// For Today: the projects with an email waiting for us, each with the one that has waited longest.
export function waitingByProject(list) {
  const out = new Map();
  toThreads(list || []).filter((t) => inQueue(t, 'us')).sort((a, b) => a.since.localeCompare(b.since)).forEach((t) => t.projects.forEach((pid) => {
    if (!out.has(pid)) out.set(pid, { ...([...t.ms].reverse().find((m) => m.direction === 'in') || t.last), sent_at: t.since, silent: t.reason === 'supplier_silent' });
  }));
  return out;
}
// Everybody waiting for our answer, the longest first: conversations and what came through the portal. One count for
// Email, Today, the menu, the board and the project page. Kept for a moment, so moving about the CRM does not read it again.
let nowAt = 0, nowP = null;
export function waitingNow({ fresh = false } = {}) {
  if (!fresh && nowP && Date.now() - nowAt < 20e3) return nowP;
  nowAt = Date.now();
  nowP = Promise.allSettled([store.listMail ? store.listMail({ lim: mailLim }) : [], store.portalWaiting ? store.portalWaiting() : [], knowContacts()])
    .then(([mail, web]) => {
      const list = mail.value || [], portal = web.value || [];
      const incomplete = mail.status === 'rejected' || web.status === 'rejected';
      if (incomplete) nowAt = 0;
      return { list, portal, threads: waitingThreads(list), incomplete };
    });
  nowP.catch(() => { nowP = null; });
  return nowP;
}
store.onChange(() => { nowP = null; loadedNow = null; nowN += 1; });
// Everything the screen was last drawn from. Another queue, filter or group is another look at the same emails: it is drawn
// at once, without asking the server (live check, 26.12.2026). Any change, here or from the server, asks again.
let loadedNow = null, nowN = 0;
export const waitingThreads = (list) => toThreads(list || []).filter((t) => inQueue(t, 'us')).sort(ORDER.us);
const PORTAL_KIND = { message: ['Message in the portal', 'messages'], change: ['Change asked for in the portal', 'changes'], file: ['File added in the portal', 'documents'] };
export const portalHref = (x) => `#/p/${encodeURIComponent(x.project_id)}?tab=${PORTAL_KIND[x.kind]?.[1] || 'messages'}${x.kind === 'message' ? '&reply=1' : ''}`;
export const portalLate = (x) => !!x.due_at && Date.parse(x.due_at) < Date.now();
export const portalKind = (x) => tr(PORTAL_KIND[x.kind]?.[0] || 'Message in the portal');
function portalHtml(items, projects) {
  if (!items.length) return '';
  return `<section class="mx-portal" aria-labelledby="mx-portal-h"><h2 class="mx-portal-h" id="mx-portal-h">${tr('From the portal')} <span class="mx-gc">${items.length}</span></h2><ul>${items.map((x) => { const p = projects.find((y) => y.id === x.project_id), late = portalLate(x); return `<li data-portal="${esc(x.project_id)}">
      <a class="mx-portal-a" href="${esc(portalHref(x))}"><span class="mx-portal-w">${esc(x.who)}${x.n > 1 ? ` <span class="mx-n">${x.n}</span>` : ''}</span><span class="mx-portal-b">${esc(portalKind(x))}: ${esc(String(x.body || '').replace(/\s+/g, ' ').slice(0, 140))}</span>
        <span class="mx-row-tags"><span class="mx-wait${late ? ` is-late${Date.now() - Date.parse(x.due_at) < 14 * 864e5 ? ' is-hot' : ' is-stale'}` : ''}">${esc(late ? `${tr('Overdue')} · ${fmtDay(x.due_at)}` : tr('Answer by {date}', { date: fmtDate(x.due_at, true) }))}</span>${p ? `<span class="mx-ptag">${esc(p.ref)} · ${esc(stageLabel(p.stage, 'staff'))}</span>` : ''}</span></a>
      <button type="button" class="btn btn-sm btn-ghost" data-portal-done="${esc(x.project_id)}">${tr('No reply needed')}</button></li>`; }).join('')}</ul></section>`;
}
const busyNow = new Set(); // conversations being put off, brought back or closed now: a second click does nothing
const JUNK = /^(junk|spam)$/i;
function toThreads(list) {
  return threads(list).map((desc) => {
    const ms = [...desc].reverse(), last = desc[0];
    const projects = [...new Set(ms.flatMap((m) => m.projects || (m.project_id ? [m.project_id] : [])))];
    const people = [...new Set(ms.map(whoOf))].filter(Boolean); // an email can come without any sender
    // Whose move it is comes from the server (0078). Without it (the migration not applied, a problem there): who wrote last.
    const q = desc.find((m) => m.queue)?.queue || null, closed = q ? q.closed : last.direction === 'in' && !!last.handled_at;
    // Spam goes by the sender (0081): every email that came in from outside is theirs.
    const got = ms.filter((m) => m.direction === 'in' && !m.internal), spam = got.length > 0 && got.every((m) => m.spam_at);
    // From the Junk folder in Zimbra (0092). A reply of somebody we know can be there too, inside a normal conversation.
    const junk = got.filter((m) => m.spam_at && JUNK.test(m.folder || ''));
    const ball = q ? q.ball : closed ? null : last.direction === 'out' || last.answered_in_mailbox ? 'client' : robot(last.from_addr) ? null : 'us';
    const t = {
      junk, spam, spamAt: spam ? got.map((m) => m.spam_at).sort().pop() : null, sender: got[got.length - 1] || null,
      tid: q?.thread_id || null, ball, closed, reason: q?.reason || '', since: q?.ball_since || last.sent_at || '', due: q?.due_at || null, snoozed: q?.snooze_until || null,
      late: !!q?.due_at && Date.parse(q.due_at) < Date.now(),
      remind: q && !closed && ball !== 'us' ? q.remind_at || null : null, // "remind me if there is no answer" (0089), still to come
      id: ms[0].id, ms, last, subject: ms[0].subject || last.subject || '', projects,
      waiting: ball === 'us' && !q?.snooze_until, hasIn: ms.some((m) => m.direction === 'in'), hasOut: ms.some((m) => m.direction === 'out'),
      unread: ms.some((m) => m.unread), archived: ms.every((m) => m.archived_at), assignee: last.assignee_id || [...ms].reverse().find((m) => m.assignee_id)?.assignee_id || null,
      answeredInBox: last.direction === 'in' && !!last.answered_in_mailbox, goneFromBox: ms.some((m) => m.in_mailbox === false),
      dismissed: ms.every((m) => m.dismissed), files: ms.reduce((n, m) => n + (m.attachments || []).length, 0), accounts: new Set(ms.map((m) => String(m.account || '').toLowerCase())),
      party: sender(ms.find((m) => m.direction === 'in')) || (last.to_addrs || [])[0] || '',
      people, hay: fold(ms.map((m) => [m.subject, m.from_name, m.from_addr, ...(m.to_addrs || []), ...(m.cc_addrs || []), m.body_text, ...(m.attachments || []).map((a) => a.name)].join(' ')).join(' ')),
    };
    t.kind = kindOf(t); return Object.assign(t, urgency(t));
  });
}
// Who the conversation is with: a client (on a project, known, or written to before), somebody new, a supplier, or
// nobody who waits (newsletters, robots, the team's own).
function kindOf(t) {
  const them = t.sender ? [t.sender.from_addr] : t.ms.flatMap((m) => m.to_addrs || []);
  if (/^supplier/.test(t.reason) || t.ball === 'supplier' || them.some(fromSupplier)) return 'supplier';
  if (t.spam || (t.ball !== 'us' && t.sender && robot(t.sender.from_addr)) || (!t.sender && t.hasIn) || (t.tid && !t.ball && !t.closed && !t.hasOut)) return 'other';
  if (t.projects.length || t.hasOut || ['client_silent', 'promised', 'bounced'].includes(t.reason) || them.some((a) => contactsNow.some((c) => c.kind === 'client' && c.match === String(a || '').toLowerCase()))) return 'client';
  return newsletter(t.last) ? 'other' : 'new';
}
// In a mailbox and a folder: an email of the conversation came to (or went from) that mailbox in that direction.
// A conversation sits in ONE mailbox per folder: the mailbox of its newest email in that direction (BP-K-05), so the
// mailboxes add up to All and every counter here, on Today and in the mailboxes means the same thing.
export const boxOf = (t, folder = vs.folder) => String([...t.ms].reverse().find((m) => (folder === 'sent' ? m.direction === 'out' : m.direction === 'in'))?.account || '').toLowerCase();
// Every mailbox an email is in, for a folder (0066, BP-K-01/64): where the CRM keeps it, and the other mailboxes the sync
// found it in — so kate@'s mail to chris@ is in kate@ › Sent and in chris@ › Received.
const boxesOf = (m, folder) => {
  const want = folder === 'sent' ? 'out' : 'in', out = new Set();
  if (m.direction === want) out.add(String(m.account || '').toLowerCase());
  (m.boxes || []).forEach((b) => { if ((/sent|wys[lł]ane/i.test(b.folder || '') ? 'out' : 'in') === want) out.add(b.account); });
  return out;
};
// The archive holds both directions.
const inFolder = (t, account) => t.ms.some((m) => (vs.folder === 'archive' ? ['in', 'sent'] : [vs.folder]).some((f) => (account ? boxesOf(m, f).has(account.toLowerCase()) : boxesOf(m, f).size)));
const inMailbox = (t) => inFolder(t, vs.account);
// The queues look across every mailbox I may see, so nobody waits unseen in the one that is not picked.
const SPAM_DAYS = 30;
function inQueue(t, q) {
  if (t.spam) return q === 'spam' && Date.parse(t.spamAt) > Date.now() - SPAM_DAYS * 864e5;
  if (q === 'spam') return t.junk.some((m) => Date.parse(m.spam_at) > Date.now() - SPAM_DAYS * 864e5);
  if (t.dismissed || t.archived) return false;
  if (q === 'later') return !!t.snoozed;
  if (q === 'loose') return t.hasIn && !t.projects.length;
  return t.ball === q && !t.snoozed;
}
let contactsNow = []; // the known contacts, for who is a supplier
export const knowContacts = async () => { if (store.listMailContacts) contactsNow = await store.listMailContacts().catch(() => contactsNow); };
// What to answer first (Today): urgent, then clients and new people, suppliers, newsletters; the old backlog after all of them.
const turn = (t) => (t.hot ? 0 : (t.stale ? 4 : 0) + ({ client: 1, new: 1, supplier: 2 }[t.kind] || 3));
export const byTurn = (a, b) => turn(a) - turn(b) || ORDER.us(a, b);
let projectsNow = []; // the projects of the last drawing, for "mine" and "nobody's"
const ownersOf = (t) => projectsNow.filter((p) => t.projects.includes(p.id)).flatMap((p) => [p.assignee_id, ...(p.owners || []).map((o) => o.id)]).filter(Boolean);
// Mine: given to me, or given to nobody on a project I look after. What a colleague answers is theirs alone, so Mine,
// Nobody's and the colleagues' add up to everything (round 4).
const whose = (t, who) => who === 'all' || (t.assignee ? who === 'mine' && t.assignee === me?.id : who === 'mine' ? projectsNow.some((p) => t.projects.includes(p.id) && looksAfter(p, me?.id)) : !ownersOf(t).length);
// Two emails of one evening or weekend are due at the same moment: then the one that came first is first.
const byWait = (f) => (a, b) => String(f(a) || '9').localeCompare(String(f(b) || '9')) || String(a.since || '9').localeCompare(String(b.since || '9'));
const ORDER = { us: byWait((t) => t.due || t.since), client: byWait((t) => t.since), supplier: byWait((t) => t.due || t.since), later: byWait((t) => t.snoozed), loose: byWait((t) => (t.waiting ? t.due || t.since : null)) };
// A typed search looks in Received and Sent at once (BP-K-61) and in every queue; the archive shows only what was archived.
const matches = (t, { skip = '' } = {}) => (!vs.q && vs.queue !== 'all' ? inQueue(t, vs.queue) && (vs.queue !== 'us' || whose(t, vs.who)) && narrow(t, skip) : inAll(t, skip));
// skip: one filter left out, to count what it would show; 'f' leaves out all of them.
const narrow = (t, skip) => (['unread', 'f'].includes(skip) || !vs.unread || t.unread) && (['mine', 'f'].includes(skip) || !vs.mine || t.assignee === me?.id) && (skip === 'f' || passes(t, vs.f, ownersOf));
// Spam is found by a search only, so a wrongly marked email can still be brought back after the 30 days.
const inAll = (t, skip) => (!!vs.q || !t.spam) && (vs.q ? (vs.account ? t.ms.some((m) => boxesOf(m, 'in').has(vs.account.toLowerCase()) || boxesOf(m, 'sent').has(vs.account.toLowerCase())) : true) : inMailbox(t))
  && (vs.folder === 'archive' && !vs.q ? t.archived : vs.q ? true : !t.archived)
  && narrow(t, skip)
  && (!vs.q || fold(vs.q).split(/\s+/).filter(Boolean).every((w) => t.hay.includes(w)));

// Why it is in the queue, and until when.
const REASONS = { promised: 'an answer was promised', supplier_replied: 'the supplier replied', supplier_silent: 'the supplier is silent', client_silent: 'no answer from the client', bounced: 'not delivered: check the address' };
const pills = (t, how) => (t.archived && vs.q ? `<span class="mx-pill">${tr('Archived')}</span>` : '') + (t.spam ? `<span class="mx-pill">${tr('Spam')}</span>` : t.snoozed ? `<span class="mx-pill">${esc(tr('Put off until {date}', { date: fmtDay(t.snoozed) }))}</span>` : '')
  + (t.waiting && REASONS[t.reason] && t.reason !== 'supplier_replied' ? `<span class="mx-pill${t.reason === 'bounced' ? ' is-bad' : ''}">${esc(tr(REASONS[t.reason]))}</span>` : '')
  + (how !== 'who' && t.kind === 'supplier' && t.reason !== 'supplier_silent' ? `<span class="mx-pill">${tr('Supplier')}</span>` : '')
  + (t.remind && !t.snoozed ? `<span class="mx-pill">${esc(tr('Reminder: {date}', { date: fmtDay(t.remind) }))}</span>` : '');
// On the right of a row: how long somebody has waited, coloured by how urgent it is (mail-frame.js); in words for a screen
// reader and on hover. Nobody waits: when the last email came.
function whenHtml(t) {
  if (t.spam || t.snoozed || !(t.ball === 'us' || (t.ball === 'supplier' && t.due) || (t.ball === 'client' && vs.queue === 'client' && !vs.q))) return `<span title="${esc(fmtDate(t.last.sent_at, true))}">${esc(ago(t.last.sent_at))}</span>`;
  const say = !t.due ? tr(t.ball === 'us' ? 'To answer' : 'Waiting for the client') : t.late ? `${tr('Overdue')} · ${fmtDay(t.due)}` : tr(['supplier_silent', 'client_silent'].includes(t.reason) ? 'Chase by {date}' : t.ball === 'us' ? 'Answer by {date}' : 'Expected by {date}', { date: fmtDate(t.due, true) });
  return `<span class="mx-wait${t.late ? ' is-late' : ''}${t.hot ? ' is-hot' : ''}${t.stale ? ' is-stale' : ''}" title="${esc(`${say}. ${tr('Waiting since {date}', { date: fmtDate(t.since, true) })}`)}"><span class="visually-hidden">${esc(say)}, ${tr('waiting')} </span>${esc(waited(t.since))}</span>`;
}
// Our email to a supplier is the last word: "no reply needed" is then marked on ours (0079).
const ofSupplier = (t) => !!t.tid && (t.ball === 'supplier' || t.reason === 'supplier_silent');
const oursLast = (t) => ofSupplier(t) || t.reason === 'client_silent'; // the same for a client who did not answer (0089)
let writing = []; // who has a reply open now: { thread_key: an email's id, user_id }
function row(t, sel, projects, how = '', sug = '') {
  const fits = t.projects.map((id) => projects.find((x) => x.id === id)).filter(Boolean), p = fits[0];
  const snip = String(t.last.body_text || '').replace(/^\s*>.*$/gm, '').replace(/^\s*On .{4,200} wrote:\s*$/gm, '').replace(/\s+/g, ' ').trim().slice(0, 160);
  const who = t.assignee ? nameOf(t.assignee) : '', owners = who ? [] : [...new Set(ownersOf(t))].filter(nameOf), mark = (id) => (id === me?.id ? `<span class="mx-me">${tr('me')}</span>` : avatar(nameOf(id), 'mx-who-av'));
  const pen = writing.filter((w) => w.user_id !== me?.id && t.ms.some((m) => m.id === w.thread_key)).map((w) => nameOf(w.user_id).split(/\s+/)[0]).filter(Boolean);
  // The other side by their full name, then whoever else wrote; a conversation of ours alone says who it went to.
  const names = t.hasIn ? [t.party, ...t.people.filter((x) => x !== t.party.split(/\s+/)[0])].join(', ') : `${tr('To')} ${t.party}`;
  const firm = t.kind === 'supplier' && how !== 'company' ? contactsNow.find((c) => c.match.startsWith('@') && c.label && String(t.sender?.from_addr || t.last.to_addrs?.[0] || '').toLowerCase().endsWith(c.match))?.label : '';
  return `<li class="mx-li${sug ? ' has-sug' : ''}" data-li="${esc(t.id)}"><a class="mx-row${t.waiting ? ' is-waiting' : ''}${t.unread ? ' is-unread' : ''}${sel ? ' is-sel' : ''}" href="#/mail/${esc(t.id)}" data-thread="${esc(t.id)}" ${sel ? 'aria-current="true"' : ''}>
    ${avatar(t.party, 'mail-av mx-av')}
    <span class="mx-row-who">${t.unread ? `<span class="mx-dot" aria-hidden="true" title="${esc(tr('Unread'))}"></span><span class="visually-hidden" data-mx-unread-label>${tr('Unread')}: </span>` : ''}<span class="mx-names">${esc(names)}${firm && firm !== t.party ? `<span class="mx-firm"> · ${esc(firm)}</span>` : ''}</span>${t.ms.length > 1 ? ` <span class="mx-n">${t.ms.length}</span>` : ''}</span>
    <span class="mx-row-when">${t.files ? `<span class="mx-clip" role="img" aria-label="${esc(tr('{n} attachments', { n: t.files }))}">${MI.clip}</span>` : ''}${whenHtml(t)}</span>
    <span class="mx-row-subj">${esc(t.subject || tr('(no subject)'))}</span>
    <span class="mx-row-own">${owners.length ? `<span class="mx-who is-owner" title="${esc(tr('Nobody answers it yet. Looks after the project: {name}', { name: owners.map(nameOf).join(', ') }))}">${owners.map(mark).join('')}</span>` : !who && t.waiting ? `<span class="mx-who is-free" title="${esc(tr('Nobody answers it yet'))}"><span class="mx-free" aria-hidden="true"></span><span class="visually-hidden">${tr('Nobody answers it yet')}</span></span>` : ''}${who ? `<span class="mx-who" title="${esc(tr('Answered by {name}', { name: who }))}">${mark(t.assignee)}${t.assignee === me?.id ? '' : `<span class="visually-hidden">${esc(who.split(/\s+/)[0])}</span>`}</span>` : ''}</span>
    <span class="mx-row-more"><span class="mx-row-tags">${draftMark(t)}${pen.length ? `<span class="mx-pill is-wait">${esc(tr('{name} is writing', { name: pen.join(', ') }))}</span>` : ''}${fits.length > 1 ? `<span class="mx-ptag" title="${esc(fits.map((x) => `${x.ref} · ${x.name}`).join('\n'))}">${esc(tr('Fits {n} projects', { n: fits.length }))}</span>` : p ? `<span class="mx-ptag" title="${esc(`${p.name} · ${stageLabel(p.stage, 'staff')}`)}">${esc(p.ref)}<span class="mx-pstage"> · ${esc(stageLabel(p.stage, 'staff'))}</span></span>` : ''}${pills(t, how)}${t.closed ? `<span class="mx-ok">${tr('no reply needed')}</span>` : t.answeredInBox ? `<span class="mx-ok">${tr('answered in Zimbra')}</span>` : ''}</span><span class="mx-row-snip">${mineOut(t.last) ? `<span class="mx-you">${tr('You:')}</span> ` : t.last.direction === 'out' ? `<span class="mx-you">${esc(whoOf(t.last))}:</span> ` : ''}${esc(snip)}</span></span>
  </a>${sug}${bulkRow(t)}</li>`;
}

function msgHtml(m, open, t, early = false) {
  const out = m.direction === 'out', others = (m.readers || []).filter((id) => id !== me?.id).map(nameOf).filter(Boolean); // that I read it I know
  const who = m.from_name || m.from_addr || '';
  const snip = String(m.body_text || '').replace(/^\s*>.*$/gm, '').replace(/\s+/g, ' ').trim().slice(0, 110);
  return `<details class="mx-msg${out ? ' is-out' : ''}${early ? ' is-early' : ''}" data-mail="${esc(m.id)}" ${open ? 'open' : ''}>
    <summary class="mx-msg-h">
      ${avatar(out ? who || m.account : who, 'mail-av mx-av')}
      <span class="mx-msg-from"><strong>${esc(m.from_name || m.from_addr)}</strong>${m.from_name ? ` <span class="mx-addr"><i>&lt;</i>${esc(m.from_addr)}<i>&gt;</i></span>` : ''}</span>
      <time class="mx-msg-when" datetime="${esc(m.sent_at)}" title="${esc(fmtDate(m.sent_at, true))}">${esc(fmtDate(m.sent_at, true))}</time>
      <span class="mx-msg-to">${tr('to')} ${esc((m.to_addrs || []).join(', '))}${(m.cc_addrs || []).length ? ` · ${tr('Cc')} ${esc(m.cc_addrs.join(', '))}` : ''}</span>
      <span class="mx-msg-snip">${(m.attachments || []).length ? `${MI.clip} ` : ''}${esc(snip)}</span>
    </summary>
    <div class="mx-msg-b">
      ${bodyHtml(m.body_text)}
      ${fileChips(m, !!(m.projects || []).length || !!m.project_id)}
      <p class="mx-msg-meta note">${split(t) ? `${esc((m.projects || []).map((id) => projectsNow.find((p) => p.id === id)).filter(Boolean).map((p) => `${p.ref} · ${p.name}`).join(', ') || tr('Not on a project'))} · ` : ''}${tr('Mailbox')}: ${esc(m.account || '')}${m.folder && m.folder !== 'INBOX' ? ` / ${esc(m.folder === 'CRM' ? tr('sent from the CRM by {name}', { name: m.from_name || m.from_addr }) : m.folder)}` : ''}${m.direction === 'in' && m.handled_at ? ` · ${tr('no reply needed')}${m.handled_by && nameOf(m.handled_by) ? ` (${esc(nameOf(m.handled_by))})` : ''}` : ''}${m.direction === 'in' && others.length ? ` · ${tr('read by {names}', { names: others.join(', ') })}` : ''}${m.seen_in_mailbox ? ` · ${tr('read in Zimbra')}` : ''}${m.answered_in_mailbox ? ` · ${tr('answered in Zimbra')}` : ''}</p>
      ${m.in_mailbox === false ? `<p class="mx-gone" role="note">${tr('This email is no longer in that folder in Zimbra (moved or deleted there). Its attachments may not open.')}</p>` : ''}
      <div class="mx-msg-acts">
        <button type="button" class="btn btn-sm btn-ghost" data-mx-do="reply">${MI.reply}<span>${tr('Reply')}</span></button>
        <button type="button" class="btn btn-sm btn-ghost" data-mx-do="replyAll">${MI.replyAll}<span>${tr('Reply all')}</span></button>
        <button type="button" class="btn btn-sm btn-ghost" data-mx-do="forward">${MI.forward}<span>${tr('Forward')}</span></button>
      </div>
      ${canOne(t, m) ? `<p class="mx-one"><button type="button" class="linkish" data-mx-one>${MI.pin}<span>${tr('Start a project from this email')}</span></button></p>` : ''}
    </div>
  </details>`;
}

// A project starts from client mail. The latest inbound message could be a supplier reply or an automated notice.
const fromSupplier = (a) => contactsNow.some((c) => c.kind === 'supplier' && (c.match === String(a || '').toLowerCase() || (c.match.startsWith('@') && String(a || '').toLowerCase().endsWith(c.match))));
const projectSource = (t) => [...t.ms].reverse().find((m) => m.direction === 'in' && !m.internal && !m.spam_at && !m.dismissed && m.from_addr && !/@brickandpane\.co\.uk$/i.test(m.from_addr) && !/^(mailer-daemon|postmaster)@/i.test(m.from_addr) && !fromSupplier(m.from_addr));
// The server checks the actual conversation, even when its queue metadata is missing in the browser.
const canProject = (t) => !!store.projectFromMail && !t.spam && !t.dismissed && t.ms.every((m) => !(m.manual_project || m.project_id)) && !!projectSource(t);
// From one email of a conversation that holds two jobs (0089): only that email is filed on the new project.
const alone = (t, m) => (m.manual_project || m.project_id) && !t.ms.some((x) => x !== m && (x.projects || []).includes(m.manual_project || m.project_id)); // has its own already
const canOne = (t, m) => t.ms.length > 1 && !alone(t, m) && !!t.tid && m.direction === 'in' && !m.internal && !m.spam_at && !m.dismissed && !!store.projectFromMail && !/^(mailer-daemon|postmaster)@/i.test(m.from_addr) && !fromSupplier(m.from_addr);
// Its emails are on different projects: each says which.
const split = (t) => new Set(t.ms.map((m) => [...(m.projects || [])].sort().join())).size > 1;
let made = null; // the project just made here: its name can still be changed in place

// A project from an email (0082), with the client's files in its Documents (team only, as when saved one by one).
// Photos put in the text of an email are files too; a logo in a signature is small and stays out. An answer that quotes
// the photo carries it again: saved once. name and tell: from the pile (mail-sort.js), which asks for the name first and
// says things in its own window.
const photo = (a) => /^image\/(jpe?g|png|hei[cf])\b|\.hei[cf]$/i.test(`${a.type || ''} ${a.name || ''}`) && a.size >= 30000;
const starting = new Set(); // the emails a project is being started from
const projectStartEffect = (source) => [
  tr('Create a project and give {email} access to it in the portal, now or when they sign up.', { email: source.from_addr }),
  tr('If the sender has exactly one open enquiry, its details will go on this project.'),
].join(' ');
async function fromMail(id0, ms, one, again, { name = '', tell = null } = {}) {
  const had = new Set(), once = (a) => { const k = `${a.name}|${a.size}`; return !had.has(k) && !!had.add(k); };
  const files = ms.filter((m) => m.direction === 'in' && !m.internal).flatMap((m) => (m.attachments || []).map((a, i) => ({ m, a, i }))).filter((x) => !x.a.inline || (photo(x.a) && once(x.a)));
  const p = await store.projectFromMail(id0, name, { one }), { id, ref } = p;
  const enquiryNote = p.enquiry_id ? tr('Linked the website enquiry.') : p.enquiry_ambiguous ? tr('Several enquiries match this sender. They are still available in Enquiries.') : '';
  if (!tell) { made = p; toast([tr(files.length ? 'Project {ref} started. Saving the files…' : 'Project {ref} started.', { ref }), enquiryNote].filter(Boolean).join(' '), { tone: 'ok' }); await again(); }
  const save = async () => {
    const lost = []; let saved = 0;
    for (const { m, a, i } of files) {
      try { const blob = await store.mailAttachment(m.id, i); await store.uploadFiles(id, [new File([blob], a.name, { type: blob.type || a.type || 'application/octet-stream' })], { kind: /\.(dwg|dxf)$/i.test(a.name) ? 'drawing' : 'other', visible: false }); saved += 1; }
      catch (err) { console.warn('project file', err?.message || err); lost.push(a.name); }
    }
    if (lost.length) (tell || ((text) => toast(text, { tone: 'error' })))(tr('Not saved in the project’s Documents: {names}. Save them from the email.', { names: lost.join(', ') }));
    else if (saved && !tell) toast(tr('{ref}: files saved in Documents (team only): {n}.', { ref, n: saved }), { tone: 'ok' });
  };
  if (tell) save(); else await save();
  return p;
}

// Offered for a stranger only: on no project, never answered, not a supplier. The server checks it again (0081).
const canSpam = (t) => !t.spam && !t.dismissed && !t.projects.length && !t.hasOut && !!t.sender && !!store.markSpam && !['supplier_replied', 'supplier_silent', 'bounced'].includes(t.reason);

// "No reply needed", as the button on the open conversation has it: which conversations, and which of their emails.
bulkRules({
  canSpam, onlyMine, canDone: (t) => !t.closed && ((t.hasIn && t.ball === 'us') || oursLast(t)),
  toClose: (t) => t.ms.filter((m) => (m.direction === 'in' || oursLast(t)) && !m.handled_at),
});

// The state of the open conversation in a sentence, with what a person may decide: put it off, or say an answer was full.
const EVENTS = { us: 'Waiting for us', client: 'Waiting for the client', supplier: 'Waiting for the supplier' };
const eventText = (e) => (e.kind === 'state' && e.data.project ? tr('Project {ref} started', { ref: e.data.project }) : e.kind === 'state' && e.data.spam ? tr('Moved to Spam') : e.kind === 'state' && e.data.spam === false && !e.data.to ? tr('Not spam')
  : e.kind === 'state' ? (e.data.closed ? tr('No reply needed') : e.data.to ? `${tr(EVENTS[e.data.to])}${REASONS[e.data.reason] ? `: ${tr(REASONS[e.data.reason])}` : ''}` : tr('Nobody is waiting'))
  : e.kind === 'snoozed' ? tr('Put off until {date}', { date: fmtDay(e.data.until) }) : e.kind === 'woken' ? tr(e.data.by === 'email' ? 'Back on the list: a new email came in' : 'Back on the list') : e.kind === 'remind' ? tr('Reminder set for {date}', { date: fmtDay(e.data.until) })
  : e.kind === 'remind_off' ? tr(e.data.by === 'email' ? 'Reminder over: the client wrote' : e.data.by === 'ours' ? 'Reminder over: we wrote again' : 'Reminder cancelled') : tr(e.data.on === false ? 'Not the full answer' : 'Marked as the full answer'));
function stateSay(t) {
  const since = fmtDate(t.since, true), due = t.due ? fmtDate(t.due, true) : '';
  const say = t.snoozed ? tr('Put off until {date}', { date: fmtDay(t.snoozed) })
    : t.closed ? tr('No reply needed')
      : t.reason === 'supplier_silent' ? `${tr('The supplier has not replied by {date}: chase them', { date: since })}${t.late ? ` · ${tr('Overdue')}` : ''}`
      : t.reason === 'client_silent' ? `${tr('The client has not answered by {date}: write to them again or choose “No reply needed”', { date: since })}${t.late ? ` · ${tr('Overdue')}` : ''}`
      : t.ball === 'us' ? [tr(t.reason === 'bounced' ? 'Our email was not delivered: check the address' : t.reason === 'supplier_replied' ? 'The supplier replied and waits for us' : t.reason === 'promised' ? 'An answer was promised: the client still waits for it' : 'Waiting for us'), tr('since {date}', { date: since }), due ? tr(t.late ? 'answer was due {date}' : 'answer by {date}', { date: due }) : ''].filter(Boolean).join(' · ')
        : t.ball === 'client' ? `${tr('Waiting for the client')} · ${tr('since {date}', { date: since })}`
          : t.ball === 'supplier' ? [tr('Waiting for the supplier'), tr('since {date}', { date: since }), due ? tr(t.late ? 'answer was due {date}' : 'answer by {date}', { date: due }) : ''].filter(Boolean).join(' · ') : '';
  return say && t.remind && !t.snoozed ? `${say} · ${tr('reminder on {date} if there is no answer', { date: fmtDay(t.remind) })}` : say;
}
// Spam, or an email Zimbra put in Junk: said in a band of its own, with the way back.
function spamHtml(t) {
  if (!t.spam && !t.junk.length) return '';
  const say = t.junk.length ? tr('Zimbra put an email from {who} in the Junk folder', { who: t.junk[t.junk.length - 1].from_addr }) : tr('Spam since {date}: every email from {who} goes here', { date: fmtDay(t.spamAt), who: t.sender.from_addr });
  return `<div class="mx-state" data-mx-state><p>${esc(say)}</p><button type="button" class="btn btn-sm" data-mx-not-spam>${tr('Not spam')}</button>
      ${t.tid && t.spam ? `<details class="mx-log" data-mx-log><summary>${tr('History')}</summary><ul></ul></details>` : ''}</div>`;
}
// What the CRM strip needs to know (mail-crm.js): the lists on the screen and what is allowed on this conversation.
const stripFor = (t, projects) => ({
  projects, team, me, list: lastMail || [], contacts: contactsNow, say: stateSay(t), reason: t.waiting && REASONS[t.reason] ? tr(REASONS[t.reason]) : '', canStart: canProject(t), flagged: t.junk.length > 0, onlyMine: onlyMine(t),
  starting: starting.has(projectSource(t)?.id),
  canClose: (t.hasIn && (t.closed || t.ball === 'us')) || oursLast(t) || (t.closed && !!t.tid),
});
function pane(t, projects) {
  if (!t) return `<div class="mx-empty-pane">${nextLine(null)}<span class="mx-empty-ico" aria-hidden="true">${MI.reply}</span><p>${tr('Choose an email on the left to read it here.')}</p></div>`;
  const ps = t.projects.map((id) => projects.find((x) => x.id === id)).filter(Boolean);
  const target = [...t.ms].reverse().find((m) => m.direction === 'in') || t.last;
  const lastIn = target.direction === 'in';
  if (openFor !== t.id) { openMsgs.clear(); openFor = t.id; }
  const shown = (m, i) => i === t.ms.length - 1 || openMsgs.has(m.id), early = earlier(t, shown);
  return `<article class="mx-thread" data-mx-thread="${esc(t.id)}" aria-labelledby="mx-subj">
    ${nextLine(t)}<header class="mx-th-h">
      <button type="button" class="icon-btn mx-back" data-mx-back aria-label="${esc(tr('Back to the list'))}">${MI.back}</button>
      <div class="mx-th-title">
        <h2 id="mx-subj" tabindex="-1">${esc(t.subject || tr('(no subject)'))}</h2>
      </div>${sideButton(t)}
    </header>
    ${spamHtml(t)}${t.spam ? '' : strip(t, stripFor(t, projects))}
    <p class="mx-proj" data-mx-order hidden></p>${followLine}
    ${made && t.projects.includes(made.id) ? `<form class="mx-made" data-mx-made><label for="mx-made-name">${esc(tr('Project {ref} started. Its name:', { ref: made.ref }))}</label><input id="mx-made-name" name="name" maxlength="200" required value="${esc(made.editName ?? made.name)}" ${made.saving ? 'readonly' : ''}><button class="btn btn-sm" type="submit" ${made.saving ? 'disabled' : ''}>${tr('Save')}</button></form>` : ''}
    <div class="mx-acts" role="toolbar" aria-label="${esc(tr('Actions'))}">
      ${[['reply', 'Reply', MI.reply, 'btn btn-sm'], ['replyAll', 'Reply all', MI.replyAll], ['forward', 'Forward', MI.forward]].map(([k, l, ic, cls = 'btn btn-sm btn-ghost']) => `<button type="button" class="${cls}" data-mx-act="${k}" aria-label="${esc(tr(l))}" title="${esc(tr(l))}${{ reply: ' (R)', replyAll: ' (A)' }[k] || ''}">${ic}<span aria-hidden="true">${tr(l)}</span></button>`).join('')}
      ${canSpam(t) ? `<button type="button" class="btn btn-sm btn-ghost" data-mx-spam aria-label="${esc(tr('Spam'))}" title="${esc(tr('Spam: this email and every other one from {who}', { who: t.sender.from_addr }))}">${MI.spam}<span aria-hidden="true">${tr('Spam')}</span></button>` : ''}
      ${t.spam ? '' : followButtons('btn btn-sm btn-ghost mf-do')}
      ${phoneBar(t)}<details class="mx-more"><summary class="icon-btn" aria-label="${esc(tr('More'))}" title="${esc(tr('More'))}">${ICON.more}</summary>
        <div class="mx-more-m">
          ${t.spam ? '' : followButtons('linkish')}
          ${lastIn ? `<button type="button" class="linkish" data-mx-unread>${MI.undo}<span>${tr('Mark as unread')}</span></button>` : ''}
          ${ps.length && lastIn && !ofSupplier(t) ? `<button type="button" class="linkish" data-mx-offer-reply>${MI.clip}<span>${tr('Reply with the quotation')}</span></button>${store.recordAcceptance ? `<button type="button" class="linkish" data-mx-accept>${MI.done}<span>${tr('The client accepts the quotation')}</span></button>` : ''}` : ''}
          <button type="button" class="linkish" data-mx-archive="${t.archived ? '' : '1'}">${MI.done}<span>${tr(t.archived ? 'Back from the archive' : 'Archive')}</span></button>
          <button type="button" class="linkish" data-mx-print>${MI.pen}<span>${tr('Print')}</span></button>
          ${lastIn ? `<button type="button" class="linkish" data-mail-known="${esc(target.from_addr)}">${MI.person}<span>${tr('Add sender as contact')}</span></button>` : ''}
          ${!ps.length && !t.dismissed ? `<button type="button" class="linkish" data-mail-dismiss>${MI.hide}<span>${tr('Not for the CRM')}</span></button>` : ''}
        </div></details>
    </div>
    <p class="mx-replying" data-mx-replying role="status" hidden></p>
    <div class="mx-msgs">${earlyLine(early)}${t.ms.map((m, i) => msgHtml(m, shown(m, i), t, early.has(m.id))).join('')}</div>
    <div class="mw-draft" data-mw-draft hidden></div>
  </article>`;
}

// Each person's signature and reply templates (0069, BP-K-10): a template is a name and its text, one per block.
const tplText = (list) => (list || []).map((x) => `${x.name}\n${x.text}`).join('\n---\n');
const tplParse = (v) => String(v || '').split(/\n-{3,}\n/).map((b) => b.trim()).filter(Boolean).map((b) => { const [name, ...rest] = b.split('\n'); return { name: name.trim().slice(0, 80), text: rest.join('\n').trim().slice(0, 4000) }; }).filter((x) => x.name && x.text).slice(0, 20);
function mineHtml(now) {
  if (!now) return `<p class="hint" role="status">${tr('Loading…')}</p>`;
  const { my } = now;
  if (!my) return `<p class="callout tone-danger" role="alert">${esc(tr('Your signature and templates could not be loaded. Close this panel and open it again.'))}</p>`;
  return `<form class="ctl" data-mail-mine>
      <h2 class="panel-h">${tr('Your signature and templates')}</h2>
      <div class="field"><label for="mm-sig">${tr('Signature')}</label><textarea id="mm-sig" name="signature" rows="3" maxlength="2000">${esc(my.signature || '')}</textarea><span class="hint">${tr('Added under what you write, in every new email and reply.')}</span></div>
      <div class="field"><label for="mm-tpl">${tr('Templates')}</label><textarea id="mm-tpl" name="templates" rows="6">${esc(tplText(my.templates))}</textarea><span class="hint">${tr('First line: the name. Then the text. Separate templates with a line of three dashes (---).')}</span></div>
      <button class="btn btn-sm" type="submit">${tr('Save')}</button>
    </form>`;
}
function settingsHtml(accounts, contacts, projects, now) {
  const open = projects.filter((p) => !['closed'].includes(p.stage));
  const status = accounts.map((a) => `<li><strong>${esc(a.address)}</strong> <span class="note">${a.mode === 'known' ? `${tr('known people and the team')}` : tr('whole mailbox')} · ${a.last_error ? `<span class="q-warn">${esc(a.last_error)}</span>` : a.last_run_at ? tr('read {ago}', { ago: ago(a.last_run_at) }) : tr('not read yet')}${a.mode === 'known' ? `<span class="q-warn mx-line">${esc(tr('The first email from someone new is not read here: it comes in through contact@.'))}</span>` : ''}</span></li>`).join('');
  // A personal mailbox is private (BP-R4-23); its owner can share it with the team. Project emails stay on the project.
  const mine = accounts.find((a) => a.mine);
  return `<div class="mx-set-close"><button type="button" class="btn btn-sm btn-ghost" data-mx-settings-close>${tr('Close')}</button></div><section class="ctl"><h2 class="panel-h">${tr('Mailboxes')}</h2>
      <p class="hint">${tr('Read from Zimbra every few minutes. Nothing is deleted, moved or marked read there.')}</p>
      <ul class="mail-accounts">${status || `<li class="note">${tr('No mailbox connected.')}</li>`}</ul>
      ${mine ? `<label class="consent"><input type="checkbox" data-mx-share ${mine.shared ? 'checked' : ''}> <span>${esc(tr('Colleagues may read my mailbox {box}', { box: mine.address }))}</span></label><p class="hint">${tr('Off: only you see it in Email. Emails that belong to a project are seen on that project either way.')}</p>` : ''}</section>
    <div class="mx-mine" data-mx-mine>${mineHtml(now)}</div>
    <form class="ctl" data-mail-contact>
      <h2 class="panel-h">${tr('Known contacts')}</h2>
      <p class="hint">${tr('Mail from these addresses is read from chris@ and kate@ too, and shows on the project chosen. A domain (@okna.pl) covers everyone there.')}</p>
      ${contacts.length ? `<ul class="mail-contacts">${contacts.map((c) => `<li data-contact="${esc(c.id)}"><strong>${esc(c.match)}</strong> <span class="note">${esc(tr(KINDS[c.kind] || c.kind))}${c.label ? ` · ${esc(c.label)}` : ''}${c.project_id ? ` · ${esc(projects.find((p) => p.id === c.project_id)?.ref || '')}` : ''}</span> <button type="button" class="q-link" data-contact-del>${tr('Remove')}</button></li>`).join('')}</ul>` : ''}
      <div class="field"><label for="mc-match">${tr('Address or @domain')}</label><input id="mc-match" name="match" required placeholder="jan@okna.pl / @okna.pl"></div>
      <div class="field-row">
        <div class="field"><label for="mc-kind">${tr('Type')}</label><select id="mc-kind" name="kind">${Object.entries(KINDS).map(([k, v]) => `<option value="${k}">${esc(tr(v))}</option>`).join('')}</select></div>
        <div class="field"><label for="mc-label">${tr('Name')}</label><input id="mc-label" name="label" maxlength="120"></div>
      </div>
      <div class="field"><label for="mc-project">${tr('Project')}</label><select id="mc-project" name="project"><option value="">${tr('None')}</option>${open.map((p) => `<option value="${esc(p.id)}">${esc(p.ref)} · ${esc(p.name)}</option>`).join('')}</select></div>
      <button class="btn btn-sm" type="submit">${tr('Add contact')}</button>
    </form>
    ${rulesHtml(contacts, projects)}
    <div class="mx-mine" data-mx-spammers>${spammersHtml(now?.spam || [])}</div>`;
}
const spammersHtml = (spam) => (spam.length ? `<section class="ctl" data-mx-spam-list><h2 class="panel-h">${tr('Spam senders')}</h2>
      <p class="hint">${tr('Their emails go straight to Spam. Taking a sender off the list brings all their emails back.')}</p>
      <ul class="mail-contacts">${spam.map((s) => `<li data-spam-sender="${esc(s.addr)}"><strong>${esc(s.addr)}</strong> <span class="note">${esc([fmtDay(s.since), s.by_name, tr('emails: {n}', { n: s.n })].filter(Boolean).join(' · '))}</span> <button type="button" class="q-link" data-spam-off>${tr('Not spam')}</button></li>`).join('')}</ul></section>` : '');

// Emails that did not come in from Zimbra (0077): who, about what and when, so they can be found there.
const heldHtml = (held) => (held.length ? `<section class="callout mx-held" aria-labelledby="mx-held-h"><h2 class="panel-h" id="mx-held-h">${tr('Not read into the CRM: open these in Zimbra')}</h2>
      <ul class="mail-accounts">${held.map((h) => `<li><strong>${esc(h.from_name || h.from_addr || tr('Sender not known'))}</strong> <span class="note">${esc([h.subject, fmtDay(h.sent_at || h.first_at), h.account, tr(h.retrying ? 'we keep trying' : 'no longer tried')].filter(Boolean).join(' · '))}</span>
        <button type="button" class="q-link" data-mx-held="${esc(h.id)}">${tr('Checked in Zimbra')}</button></li>`).join('')}</ul></section>` : '');

let settingsOpen = false;
// What only the panel of settings shows (my signature and templates, the senders in Spam) is asked for when it opens, not
// with every list. null: it could not be read, so there is nothing to save over it.
let mineNow = null, mineAt = -1;
const loadMine = async () => {
  if (mineAt === nowN && mineNow) return;
  const at = nowN, [my, spam] = await Promise.all([store.mailSettings ? store.mailSettings().catch(() => null) : { signature: '', templates: [] }, store.listSpamSenders ? store.listSpamSenders().catch(() => []) : []]);
  mineNow = { my, spam }; mineAt = my ? at : -1;
};
// Everything the first screen needs, asked for at once. Answers that came are kept: a question that fails later leaves
// them on the screen instead of an empty list of projects.
let had0 = {}, asks = 0, shownAsk = 0;
const keepLast = (key, p, none = []) => p.then((x) => { had0[key] = x; return x; }, (err) => { console.warn(key, err?.message || err); return had0[key] ?? none; });
export function mailAhead() {
  [store.listProjects, store.listMailContacts, store.mailAccounts, store.portalWaiting, store.mailUnfetched, store.listMailReplying, store.mailHealth].forEach((f) => { f?.call(store)?.catch?.(() => {}); });
  fetchMail().catch(() => {}); loadDrafts().catch(() => {});
}
let drawnAt = null; // the address of the last drawing
let replyTimer = null, pensOff = null, showPens = null; // who is writing: the live channel, and a look every 20 s under it (0084)
const pensOf = (rows) => rows.map((r) => `${r.thread_key}|${r.user_id}`).sort().join();
export async function mailView(app, switcher, { quick = false } = {}) {
  // While many conversations are being changed the same list is drawn once, at the end; another queue or page at once.
  if (bulkBusy() && drawnAt === location.hash && $('.mx-list', app)?.dataset.filters === JSON.stringify(vs)) return;
  document.title = `${tr('Email')} | CRM`;
  let failed = false, portalFailed = false; const changes = nowN;
  const had = quick && loadedNow && loadedNow.lim === mailLim && Date.now() - loadedNow.at < 60e3 ? loadedNow : null;
  const ask = had ? 0 : ++asks; // a slow answer from before a change never draws over a newer one
  const [loaded, accounts, projects, contacts, held, pens, downHtml, portalAll] = had ? had.parts : await Promise.all([
    fetchMail().then((x) => { if (ask >= shownAsk) lastMail = x; return x; }, (err) => { console.error(err); failed = true; return lastMail || []; }), store.mailAccounts ? keepLast('accounts', store.mailAccounts()) : [], store.listProjects().then((x) => { had0.projects = x; return x; }, (err) => { console.error(err); failed = true; return had0.projects || []; }), store.listMailContacts ? keepLast('contacts', store.listMailContacts()) : [],
    store.mailUnfetched ? store.mailUnfetched().catch(() => []) : [], store.listMailReplying ? store.listMailReplying().catch(() => []) : [], mailDownHtml(true),
    store.portalWaiting ? store.portalWaiting().catch(() => { portalFailed = true; return []; }) : [], loadBoxes(), loadDrafts().catch(() => {}),
    store.getUser().then((x) => { me = x; }, () => {}), store.listStaff ? store.listStaff().then((x) => { team = x; }, () => {}) : 0,
  ]);
  if (ask && ask < shownAsk) return;
  if (ask && !failed) shownAsk = ask;
  if (settingsOpen) await loadMine();
  let list = loaded;
  projectsNow = projects; contactsNow = contacts; writing = pens;
  privateNow = new Set(accounts.filter((a) => a.mine && a.personal && !a.shared).map((a) => a.address.toLowerCase()));
  if (!had) {
    if (!failed && !portalFailed && changes === nowN) loadedNow = { at: Date.now(), lim: mailLim, parts: [loaded, accounts, projects, contacts, held, pens, downHtml, portalAll] };
  }
  await released(); framePrefs(me?.id); viewPrefs(me?.id);
  if (!/^#\/mail(?![\w-])/.test(location.hash)) return;
  restoreBrowsing(accounts);
  // A link straight to a queue (Today): #/mail?queue=loose.
  const asked = (location.hash.match(/[?&]queue=(\w+)/) || [])[1];
  if (QUEUES.some(([k]) => k === asked)) { vs.queue = asked; vs.q = ''; vs.view = ''; lookAt(null); restoreFilters(queueFilters[asked]); history.replaceState(history.state, '', '#/mail'); }
  let wanted = decodeURIComponent((location.hash.match(/^#\/mail\/([^?]+)/) || [])[1] || '');
  // A chat linked from global search or a restored mailbox search may need the older messages too.
  const needsOlder = vs.q || (wanted && !list.some((m) => m.id === wanted));
  if (needsOlder && !failed && mailLim < 3000 && list.length >= mailLim) { mailLim = 3000; list = await fetchMail().catch(() => { failed = true; return list; }); lastMail = list; }
  if (!/^#\/mail(?![\w-])/.test(location.hash)) return; // moved on to another page while this was loading: that page stays
  rememberBrowsing();
  // Another look at the same emails keeps their conversations and the projects suggested for them: those depend on the data alone.
  const kept = had && loadedNow === had && list === loaded ? had.threads : null;
  const all = rowsNow = kept || toThreads(list); draftsNow = drafts();
  // A link to one email (from a project's Activity) opens its conversation with that email unfolded.
  let sel = wanted ? all.find((t) => t.ms.some((m) => m.id === wanted)) : null;
  if (sel && wanted !== linked && wanted !== sel.ms[sel.ms.length - 1].id) { if (openFor !== sel.id) { openMsgs.clear(); openFor = sel.id; } openMsgs.add(wanted); }
  // Keep the reading position on refresh, but show new search and filter results from the top.
  const filterKey = JSON.stringify(vs);
  const onRow = document.activeElement?.closest?.('.mx-list .mx-row')?.dataset.thread; // the keyboard stays on its row when the list redraws
  const filter = document.activeElement?.closest?.('.mx-side button, .mx-lh-f button');
  const filterAttr = filter?.getAttributeNames().find((name) => name.startsWith('data-mx-'));
  const typed = Object.fromEntries($$('[data-mail-contact] [id]', app).filter((el) => el.value).map((el) => [el.id, el.value]));
  const boxesSeg = [['', tr('All mailboxes')], ...accounts.map((a) => [a.address, a.address.replace(/@.*/, '@')])];
  const count = (skip, f) => all.filter((t) => matches(t, { skip }) && f(t)).length;
  const queued = Object.fromEntries(QUEUES.map(([k]) => [k, k === 'all' ? [] : all.filter((t) => inQueue(t, k))]));
  if (!kept) suggestAll(queued.loose, { projects, list, contacts }); // before anything is matched: it can be a filter
  if (loadedNow?.parts[0] === list) loadedNow.threads = all;
  const nUnread = count('unread', (t) => t.unread), nMine = count('mine', (t) => t.assignee === me?.id);
  const how = vs.q ? 'none' : groupBy(vs.queue), sorted = all.filter((t) => matches(t)), order = sorter(vs.q ? 'q' : vs.queue, projects);
  if (order) sorted.sort(order);
  else if (!vs.q && ORDER[vs.queue]) sorted.sort(vs.queue === 'us' && how !== 'none' ? byRank(ORDER.us) : ORDER[vs.queue]);
  const groups = vs.q ? [] : grouped(sorted, vs.queue, { projects, contacts, me, nameOf, ownersOf }), shown = groups.length ? groups.flatMap((g) => g.items) : sorted;
  const portalOf = (who) => portalAll.filter((x) => { const p = projects.find((y) => y.id === x.project_id); return p && (who === 'all' || (who === 'mine' ? looksAfter(p, me?.id) : !p.assignee_id && !(p.owners || []).length)); });
  const nWho = (who) => queued.us.filter((t) => whose(t, who)).length + portalOf(who).length;
  const portal = portalOf(vs.who).sort((a, b) => String(a.at).localeCompare(String(b.at)));
  const nWait = (k) => queued[k].length + (k === 'us' ? portalAll.length : 0);
  const nHot = queued.us.filter((t) => t.hot).length + portalAll.filter(portalLate).length;
  const inbox = () => all.filter((t) => t.unread && !t.spam && !t.archived && t.ms.some((m) => (vs.account ? boxesOf(m, 'in').has(vs.account.toLowerCase()) : boxesOf(m, 'in').size))).length;
  const none = failed && !list.length ? 'The emails could not be loaded.' : Object.keys(vs.f).length || (vs.queue !== 'all' && isNarrow(vs)) ? 'Nothing fits these filters.' : vs.q ? 'Nothing found for “{q}”.' : { us: vs.who === 'all' ? 'Nobody is waiting for us.' : 'Nothing here. Look under Everyone too.', loose: 'Every email is on a project.', client: 'We are not waiting for any client.', supplier: 'We are not waiting for any supplier.', later: 'Nothing is put off.', spam: 'No spam from the last 30 days.' }[vs.queue] || (vs.folder === 'archive' && !vs.unread && !vs.mine ? 'Nothing in the archive.' : vs.unread ? 'Nothing unread.' : vs.mine ? 'No email is yours to answer.' : 'No email yet.');
  const seg = (key, items, label) => `<div class="seg mx-seg" role="group" aria-label="${esc(label)}">${items.map(([v, l, n]) => `<button type="button" data-mx-${key}="${esc(v)}" aria-pressed="${vs[key] === v}" class="${vs[key] === v ? 'is-on' : ''}">${esc(l)}${n ? ` <span class="mx-sn">${n}</span>` : ''}</button>`).join('')}</div>`;
  const toggle = (key, l, n) => `<button type="button" class="mx-toggle${vs[key] ? ' is-on' : ''}" data-mx-toggle="${key}" aria-pressed="${vs[key]}">${esc(l)}${n ? ` <span class="mx-tn">${n}</span>` : ''}</button>`;
  // Finished here: the next one of the list this conversation has just left (mail-next.js).
  const on = step(sel, shown, filterKey);
  if (on) { sel = all.find((t) => t.id === on.to) || null; wanted = sel?.id || ''; history.replaceState(history.state, '', `#/mail${sel ? `/${sel.id}` : ''}`); }
  linked = wanted; // followed once: a redraw folds and unfolds nothing under the reader
  // A menu I have open stays open when the list refreshes under my hand (a new email, a colleague's change).
  const MENUS = ['[data-mc="project"]', '[data-mc="person"]', '[data-mc="stage"]', '[data-mc="state"]', '.mx-more', '[data-mx-log]'], same = !!sel && drawnFor === sel.id, wasOpen = [...(same ? MENUS : []), '.mx-view'].filter((m) => $(m, app)?.open);
  // And the keyboard on the same thing in it, at once: a key pressed in that moment is not lost (cloud tests, 26.12.2026).
  const IN = 'summary, button, input, a[href]', inMenu = wasOpen.find((m) => $(m, app).contains(document.activeElement)), inAt = inMenu ? $$(IN, $(inMenu, app)).indexOf(document.activeElement) : -1;
  drawnFor = sel ? sel.id : null;
  const keptMenus = keepMenus(app);
  // The search box keeps what is being typed when the list redraws under it (a new email in the middle of a word).
  const oldName = $('#mx-made-name', app);
  const renameSelection = oldName && document.activeElement === oldName ? [oldName.selectionStart, oldName.selectionEnd] : null;
  const oldQ = $('#mx-q', app), typing = oldQ && document.activeElement === oldQ ? { v: oldQ.value, at: [oldQ.selectionStart, oldQ.selectionEnd] } : null;
  if (typing) clearTimeout(oldQ._t);
  bulkSync(filterKey, shown); drawnAt = location.hash;
  // The queues, then the mailboxes: a column on a computer, a row of chips on a phone (there the mailboxes only under All).
  const inAllMail = !vs.q && vs.queue === 'all';
  const item = (attr, v, on, l, n = 0, cls = '') => `<button type="button" class="mx-toggle${on ? ' is-on' : ''}${cls}" data-mx-${attr}="${esc(v)}" aria-pressed="${on}"><span class="mx-it">${esc(l)}</span>${n ? ` <span class="mx-tn${attr === 'queue' && v === 'us' && nHot ? ' is-hot' : ''}" ${attr === 'folder' ? `title="${esc(tr('Unread'))}"` : ''}>${n}</span>` : ''}</button>`;
  // One place is filled: the queue, or under "All email" the folder; the mailbox only narrows it, so it has a tick.
  const queueBtn = ([k, l]) => item('queue', k, !vs.q && !vs.view && vs.queue === k, tr(l), nWait(k), k === 'us' ? ' is-main' : k === 'all' ? ' is-parent' : '');
  const side = `<div class="mx-side"><div class="mx-queues" role="group" aria-label="${esc(tr('Queues'))}">${QUEUES.slice(0, 5).map(queueBtn).join('')}${resumeBtn('mx-toggle mx-drafts-i')}${QUEUES.slice(5).map(queueBtn).join('')}</div>${viewsHtml(vs)}
      <div class="mx-boxes${inAllMail || vs.q ? ' is-all' : ''}"><div class="mx-folders${vs.q ? ' is-off' : ''}" role="group" aria-label="${esc(tr('Folder'))}">${FOLDERS.map(([k, l]) => item('folder', k, inAllMail && vs.folder === k, tr(l), k === 'in' ? inbox() : 0)).join('')}</div>
      ${accounts.length > 1 ? `<div class="mx-accounts" role="group" aria-label="${esc(tr('Mailbox'))}">${boxesSeg.map(([v, l]) => item('account', v, (inAllMail || !!vs.q) && vs.account === v, l, 0, ' is-box')).join('')}</div>` : ''}</div></div>`;
  const fc = { projects, nameOf, ownersOf }, toggles = !!vs.q || vs.queue === 'all';
  const filters = vs.queue !== 'all' && !vs.q ? (vs.queue === 'us' ? seg('who', [['mine', tr('Mine'), nWho('mine')], ['free', tr('Nobody’s'), nWho('free')], ['all', tr('Everyone')]], tr('Whose')) : '')
    : `<div class="mx-toggles">${toggle('unread', tr('Unread'), nUnread)}${toggle('mine', tr('Mine'), nMine)}${vs.unread || vs.mine || (vs.account && accounts.length > 1) ? `<button type="button" class="linkish" data-mx-reset title="${esc(tr('Clear all filters'))}">${tr('Clear')}</button>` : ''}</div>`;
  holdReply(); // an answer being written under the conversation outlives the drawing
  app.innerHTML = `
    <div class="container-wide section-tight mx${sel ? ' is-reading' : ''}${denseClass()}" data-mx>
      <div class="mx-head"><h1 class="app-h1 mx-h1">${tr('Email')}</h1>
        <button type="button" class="btn btn-sm mx-new" data-mx-new>${MI.pen}<span>${tr('New email')}</span></button>
        <div class="mx-search"><label class="visually-hidden" for="mx-q">${tr('Search email')}</label><input id="mx-q" type="search" placeholder="${esc(tr('Search email: name, subject, text, file'))}" value="${esc(vs.q)}" autocomplete="off"></div>
        <div class="mx-head-acts">${downHtml}
          <button type="button" class="icon-btn" data-mx-sync aria-label="${esc(`${tr('Refresh')}: ${tr('Check the mailboxes now')}`)}" title="${esc(tr('Check the mailboxes now'))}">${REFRESH}</button>
          <button type="button" class="icon-btn mx-set-btn" data-mx-settings aria-label="${esc(tr('Mailboxes and contacts'))}" title="${esc(tr('Mailboxes and contacts'))}" aria-expanded="${settingsOpen}" aria-controls="mx-settings">${MI.cog}</button></div></div>
      ${switcher}
      <div class="mx-notes">${failed ? mailFailedHtml() : wanted && !sel ? `<div class="callout" role="status">${tr('This email could not be found in the loaded messages.')} <a href="#/mail">${tr('Back to the list')}</a></div>` : ''}
      ${portalFailed ? `<div class="callout tone-danger" role="alert" data-portal-failed><p><strong>${esc(tr('The portal queue could not be loaded.'))}</strong></p><button type="button" class="btn btn-sm" data-mail-retry>${esc(tr('Try again'))}</button></div>` : ''}
      <div data-pending-copies></div>${heldHtml(held)}</div>
      ${bulkBar()}
      <div class="mx-body">
        ${side}
        <section class="mx-settings" id="mx-settings" aria-label="${esc(tr('Mailboxes and contacts'))}" ${settingsOpen ? '' : 'hidden'}>${settingsHtml(accounts, contacts, projects, mineNow)}</section>
        <div class="mx-col">${bulkHead(shown.length, filters, `${filterMenu(vs, all.filter((t) => matches(t, { skip: 'f' })), fc)}${viewMenu(vs.q ? 'q' : vs.queue)}`)}${chipsHtml(vs, fc, toggles)}
        <nav class="mx-list" aria-label="${esc(tr('Conversations'))}">
          ${!vs.q && vs.queue === 'spam' ? `<p class="hint mx-spam-hint">${tr('Senders marked as spam and the Junk folder of contact@. Shown here for 30 days. Nothing is deleted, here or in Zimbra.')}</p>` : ''}
          ${!vs.q && vs.queue === 'us' && !isNarrow(vs) ? portalHtml(portal, projects) : ''}
          ${!vs.q && vs.queue === 'loose' ? sortBar(queued.loose, !!vs.f.sug) : ''}
          ${shown.length ? listHtml(shown, groups, (t) => row(t, sel && t.id === sel.id, projects, groups.length ? how : '', !vs.q && vs.queue === 'loose' ? sugButton(t) : ''))
            : !vs.q && vs.queue === 'us' && !isNarrow(vs) && (portal.length || portalFailed || downHtml.includes('data-mail-down') || (failed && list.length)) ? '' : `<p class="mx-none">${esc(tr(none, { q: vs.q }))}</p>`}
          ${list.length >= mailLim ? `<p class="hint mx-more-old">${tr('The newest {n} emails are listed.', { n: mailLim })} ${mailLim < 3000 ? `<button type="button" class="btn btn-sm btn-ghost" data-mx-older>${tr('Show 500 older')}</button>` : tr('Older ones: the search at the top of the CRM looks through all of them.')}</p>` : ''}
        </nav></div>
        <div class="mx-read" data-mx-read>${pane(sel, projects)}</div>
        ${splitHtml()}
      </div>
    </div>`;
  const listEl = $('.mx-list', app);
  listEl.dataset.filters = filterKey;
  // A phone hides the list while reading. Restore the actual row even if new mail arrived.
  if (!wanted && history.state?.mxReturn) {
    const { mxReturn, ...rest } = history.state;
    history.replaceState(rest, '');
    // The one read last (the next ones open by themselves), else the one I came from; both gone: as far down as before.
    const row = [lastRead, mxReturn.id].map((id) => $(`.mx-row[data-thread="${CSS.escape(id)}"]`, listEl)).find(Boolean);
    if (matchMedia('(max-width:1099px)').matches) {
      row?.focus({ preventScroll: true });
      const there = () => { if (row) scrollBy(0, row.getBoundingClientRect().top - mxReturn.top); else scrollTo(0, mxReturn.y); };
      there(); requestAnimationFrame(() => { if (row?.isConnected) there(); }); // again, once the rows above have their real height
    }
  }
  if (same && renameSelection) {
    const field = $('#mx-made-name', app);
    field?.focus({ preventScroll: true });
    field?.setSelectionRange(...renameSelection);
  }
  // On a phone the queues are one row that scrolls sideways: keep the open one in sight.
  // Measured here, before anything below changes the page: the browser lays 450 rows out once, not twice.
  const openQ = $('[data-mx-queue].is-on', app); if (openQ) openQ.parentElement.scrollLeft = openQ.offsetLeft - openQ.parentElement.firstElementChild.offsetLeft;
  if (onRow) $(`.mx-list .mx-row[data-thread="${CSS.escape(onRow)}"]`, app)?.focus({ preventScroll: true });
  if (filterAttr) $(`[${filterAttr}="${CSS.escape(filter.getAttribute(filterAttr))}"]`, app)?.focus({ preventScroll: true });
  Object.entries(typed).forEach(([id, v]) => { const el = document.getElementById(id); if (el) el.value = v; });
  renderPendingCopies($('[data-pending-copies]', app), me?.id);
  const again = () => mailView(app, switcher);
  const look = () => {
    rememberBrowsing();
    return mailView(app, switcher, { quick: true });
  };
  bindFrame({ app, filterKey, sel: sel?.id, again: look, queue: vs.q ? 'q' : vs.queue });
  bindFilters({ app, vs, again: look }); bindViews({ app, vs, again: look }); keptMenus();
  bulkBind({ app, shown, groups, me, team, again }); bindList(app, shown);
  $$('[data-mail-retry]', app).forEach((b) => b.addEventListener('click', () => { b.disabled = true; again(); }));
  $$('[data-portal-done]', app).forEach((b) => b.addEventListener('click', async () => { b.disabled = true; try { await store.portalDone(b.dataset.portalDone); toast(tr('No reply needed. A new message brings it back.'), { tone: 'ok' }); } catch (err) { b.disabled = false; toast(tr(err.message), { tone: 'error' }); } }));
  wasOpen.forEach((m) => { const d = $(m, app); if (d) d.open = true; });
  if (inAt >= 0 && $(inMenu, app)) $$(IN, $(inMenu, app))[inAt]?.focus({ preventScroll: true });
  const msgById = (id) => list.find((m) => m.id === id);
  // A colleague opens or closes a reply: the conversation says so at once, the list when it changes who is where.
  pensOff?.(); showPens = null;
  pensOff = store.onReplying ? store.onReplying(async () => {
    if (!$('[data-mx]', app)) { pensOff?.(); pensOff = null; return; }
    const rows = await store.listMailReplying().catch(() => null);
    showPens?.(rows);
    if (rows && pensOf(rows) !== pensOf(writing) && !document.body.classList.contains('mx-compose-open')) { writing = rows; again(); }
  }) : null;

  // Filters, mailbox, folder, search.
  // Picking a mailbox closes the settings panel, so the list is back at the top (BP-R3-24).
  $('[data-mx-older]', app)?.addEventListener('click', (e) => { e.currentTarget.disabled = true; mailLim = Math.min(mailLim + 500, 3000); again(); });
  $$('[data-mx-account]', app).forEach((b) => b.addEventListener('click', () => { vs.account = b.dataset.mxAccount; plain(!vs.q && vs.queue !== 'all'); if (!vs.q) { vs.queue = 'all'; if (!b.closest('.mx-body').querySelector('[data-mx-folder][aria-pressed="true"]')) vs.folder = 'in'; } settingsOpen = false; look(); }));
  $$('[data-mx-held]', app).forEach((b) => b.addEventListener('click', async () => { b.disabled = true; try { await store.mailUnfetchedChecked(b.dataset.mxHeld); } catch (err) { b.disabled = false; toast(tr(err.message), { tone: 'error' }); } }));
  $('[data-mx-share]', app)?.addEventListener('change', async (e) => { const box = e.currentTarget, on = box.checked; box.disabled = true; try { await store.setMyMailboxShared(on); toast(tr(on ? 'Your colleagues can read your mailbox now.' : 'Your mailbox is private again.'), { tone: 'ok' }); } catch (err) { box.checked = !on; toast(tr(err.message), { tone: 'error' }); } finally { box.disabled = false; } });
  $('[data-mx-settings-close]', app)?.addEventListener('click', () => { settingsOpen = false; $('#mx-settings', app).hidden = true; const t = $('[data-mx-settings]', app); t.setAttribute('aria-expanded', 'false'); t.focus(); });
  const q = $('#mx-q', app);
  // Another queue or mailbox leaves the named view.
  const plain = (bare = false) => { vs.view = ''; lookAt(null); if (bare) clearFilters(vs); };
  // The conversation read under one queue does not stay beside the list of another, unless it is there too or an answer is being written.
  const leaveOpen = () => { const t = drawnFor && all.find((x) => x.id === drawnFor); if (t && !matches(t) && !$('.mx-cwrap')) history.replaceState(history.state, '', '#/mail'); };
  $$('[data-mx-queue]', app).forEach((b) => b.addEventListener('click', async () => { clearTimeout(q._t); q.value = ''; vs.queue = b.dataset.mxQueue; vs.q = ''; plain(); restoreFilters(queueFilters[vs.queue]); if (vs.folder === 'archive') vs.folder = 'in'; settingsOpen = false; leaveOpen(); await look(); $(`[data-mx-queue="${vs.queue}"]`, app)?.focus({ preventScroll: true }); }));
  $$('[data-mx-who]', app).forEach((b) => b.addEventListener('click', () => { vs.who = b.dataset.mxWho; look(); }));
  $$('[data-mx-folder]', app).forEach((b) => b.addEventListener('click', () => { clearTimeout(q._t); q.value = ''; vs.q = ''; plain(vs.queue !== 'all'); vs.queue = 'all'; vs.folder = b.dataset.mxFolder; settingsOpen = false; leaveOpen(); look(); }));
  $$('[data-mx-toggle]', app).forEach((b) => b.addEventListener('click', () => { vs[b.dataset.mxToggle] = !vs[b.dataset.mxToggle]; look(); }));
  $('[data-mx-reset]', app)?.addEventListener('click', async () => {
    clearFilters(vs); vs.account = '';
    await look();
    $('#mx-q', app)?.focus({ preventScroll: true });
  });
  q.addEventListener('input', () => { clearTimeout(q._t); q._t = setTimeout(() => { if (!app.isConnected || !/^#\/mail(?![\w-])/.test(location.hash)) return; if (q.value.trim() !== vs.q) plain(); vs.q = q.value.trim(); if (vs.q && list.length >= mailLim) mailLim = 3000; /* a search looks through the older ones too */ look(); }, 200); });
  if (typing) { q.value = typing.v; q.focus({ preventScroll: true }); q.setSelectionRange(...typing.at); if (typing.v.trim() !== vs.q) q.dispatchEvent(new Event('input')); }
  q.addEventListener('keydown', (e) => { if (e.key === 'ArrowDown') { const first = $('.mx-row', app); if (first) { e.preventDefault(); first.focus(); } } });
  // The list: a click opens the conversation in place (no reload); ↑/↓ walk it.
  $$('.mx-row', app).forEach((a, i, rows) => {
    a.addEventListener('click', (e) => {
      if (e.ctrlKey || e.metaKey || e.shiftKey || e.button) return;
      e.preventDefault();
      if (location.hash === '#/mail' && matchMedia('(max-width:1099px)').matches) {
        history.replaceState({ ...history.state, mxReturn: { id: a.dataset.thread, top: a.getBoundingClientRect().top, y: scrollY } }, '');
      }
      if (location.hash !== a.getAttribute('href')) history.pushState({ mx: 1 }, '', a.getAttribute('href'));
      const t = all.find((x) => x.id === a.dataset.thread);
      $$('.mx-row', app).forEach((r) => { r.classList.toggle('is-sel', r === a); if (r === a) r.setAttribute('aria-current', 'true'); else r.removeAttribute('aria-current'); });
      holdReply(); $('[data-mx-read]', app).innerHTML = pane(t, projects);
      $('[data-mx]', app).classList.add('is-reading');
      drawnFor = linked = t.id;
      bindPane(t);
      readFromTop(app, t.id);
      if (matchMedia('(max-width:1099px)').matches) { scrollTo(0, 0); $('#mx-subj', app)?.focus({ preventScroll: true }); }
    });
    a.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      const next = rows[i + (e.key === 'ArrowDown' ? 1 : -1)]; if (next) { e.preventDefault(); next.focus(); } else if (e.key === 'ArrowUp') { e.preventDefault(); q.focus(); }
    });
  });
  $('[data-mx-new]', app).addEventListener('click', () => compose({ mode: 'new' }));
  // Read the mailboxes now instead of waiting for the next 5-minute run (C2).
  $('[data-mx-sync]', app)?.addEventListener('click', async (e) => {
    const b = e.currentTarget; b.disabled = true; b.setAttribute('aria-busy', 'true');
    try {
      const r = await store.syncMailNow();
      if (r?.error || r?.failed || r?.nopassword || (r?.result !== 'fresh' && (!Number.isSafeInteger(r?.saved) || r.saved < 0))) {
        toast(tr('Some mailboxes could not be refreshed.'), { tone: 'error' });
        return;
      }
      toast(r.saved ? tr('{n} new emails.', { n: r.saved }) : tr('The mailboxes are up to date.'), { tone: 'ok' });
    } catch (err) { toast(tr(err.message), { tone: 'error' }); }
    finally { b.disabled = false; b.removeAttribute('aria-busy'); }
  });
  $('[data-mx-resume]', app)?.addEventListener('click', () => draftList());
  const showMine = async () => {
    await loadMine(); const a = $('[data-mx-mine]', app), b = $('[data-mx-spammers]', app); if (!a?.isConnected || $('[data-dirty]', a)) return;
    a.innerHTML = mineHtml(mineNow); b.innerHTML = spammersHtml(mineNow.spam); bindMine();
  };
  $('[data-mx-settings]', app).addEventListener('click', (e) => { settingsOpen = !settingsOpen; if (settingsOpen) showMine(); e.currentTarget.setAttribute('aria-expanded', String(settingsOpen)); $('#mx-settings', app).hidden = !settingsOpen; if (settingsOpen) $('[data-mx-settings-close]', app)?.focus(); });

  $('#mx-settings', app).addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !e.defaultPrevented && !e.isComposing && e.target.tagName !== 'SELECT') {
      e.preventDefault();
      $('[data-mx-settings-close]', app).click();
    }
  });

  // Another conversation in place of this one, without a step in the browser's history: Back still leads to the list.
  async function openConv(id) { linked = id; history.replaceState(history.state, '', `#/mail/${id}`); await again(); $('#mx-subj', app)?.focus({ preventScroll: true }); if (matchMedia('(max-width:1099px)').matches) scrollTo(0, 0); }
  function bindPane(t) {
    const read = $('[data-mx-read]', app);
    clearInterval(replyTimer); settleReply(t);
    if (!t) { bindSide(read, null); bindNext(read, openConv); return; }
    lastRead = t.id;
    // Opening a conversation reads it, for me only (0061); the list shows it at once, without a redraw.
    const fresh = t.ms.filter((m) => m.unread);
    if (fresh.length && store.markMailRead) {
      store.markMailRead(fresh.map((m) => m.id), true, { quiet: true }).then(() => {
        fresh.forEach((m) => { m.unread = false; m.readers = [...new Set([...(m.readers || []), me?.id].filter(Boolean))]; });
        t.unread = false;
        if (!read.isConnected) return;
        const r = $(`.mx-row[data-thread="${CSS.escape(t.id)}"]`, app); r?.classList.remove('is-unread'); r?.querySelector('.mx-dot')?.remove();
        r?.querySelector('[data-mx-unread-label]')?.remove();
        const n = $('[data-mx-toggle="unread"] .mx-tn', app); if (n) { const v = count('unread', (x) => x.unread); if (v) n.textContent = v; else n.remove(); }
        const f = $('[data-mx-folder="in"] .mx-tn', app); if (f) { const v = inbox(); if (v) f.textContent = v; else f.remove(); }
      }).catch((err) => console.warn('mark read', err?.message || err)); // said, not swallowed (BP-K-06)
    }
    // The supplier's order this conversation is about (0091), and the way to it: a person confirms it there.
    const orderLine = $('[data-mx-order]', read);
    if (store.ordersOfMail) store.ordersOfMail(t.ms.map((m) => m.id)).then((list) => { const el = orderLine; if (!el?.isConnected || !list.length) return; el.innerHTML = list.map((o) => `<a href="${projectFromMailHref(o.project_id, t.id, 'money')}">${esc(tr('Order {po}', { po: o.po_number }))}</a> ${orderBadge(o)}`).join(' '); el.hidden = false; }).catch(() => {});
    // Put off until a day, bring back, "that was the full answer", the history (0078).
    const undone = undoing(t.id, openConv);
    const about = { subject: t.subject || tr('(no subject)') };
    // Out of the conversation once it is archived or in Spam: on to the next one, else to the list.
    const leave = async () => { await again(); if (drawnFor === t.id) location.hash = '#/mail'; };
    const act = async (go, said, back, over = '') => { if (busyNow.has(t.id)) return; busyNow.add(t.id); returnTo(t.id, 'state'); try { const x = await go(); if (over) finished(t, over); toast(typeof said === 'function' ? said(x) : said, { tone: 'ok', undo: back && undone(back) }); await again(); } catch (err) { toast(tr(err.message), { tone: 'error' }); } finally { busyNow.delete(t.id); } };
    const later = (d) => { d.setHours(8, 0, 0, 0); return act(() => store.snoozeMail(t.tid, d.toISOString()), tr('Put off until {date}', { date: fmtDay(d) }), () => store.snoozeMail(t.tid, t.snoozed), tr('“{subject}”: put off until {date}.', { ...about, date: fmtDay(d) })); };
    $$('[data-mx-later]', read).forEach((b) => b.addEventListener('click', () => later(new Date(addWorkingDays(new Date(), +b.dataset.mxLater)))));
    $('[data-mx-later-on]', read)?.addEventListener('change', (e) => { if (e.target.value) later(new Date(`${e.target.value}T08:00`)); });
    $('[data-mx-wake]', read)?.addEventListener('click', () => act(() => store.snoozeMail(t.tid, null), tr('Back on the list'), () => store.snoozeMail(t.tid, t.snoozed)));
    // Remind me if the client does not answer (0089): the server counts the days and says which day it is.
    const remind = (when) => act(() => store.remindMail(t.tid, when), (d) => (d ? tr('Reminder set for {date}', { date: fmtDay(d) }) : tr('Reminder cancelled')), t.reason === 'client_silent' ? null : () => store.remindMail(t.tid, t.remind ? { until: t.remind } : {}));
    $$('[data-mx-remind]', read).forEach((b) => b.addEventListener('click', () => remind({ days: +b.dataset.mxRemind })));
    $('[data-mx-remind-on]', read)?.addEventListener('change', (e) => { if (e.target.value) remind({ until: new Date(`${e.target.value}T08:00`).toISOString() }); });
    $('[data-mx-remind-off]', read)?.addEventListener('click', () => remind({}));
    $('[data-mx-full]', read)?.addEventListener('click', () => { const m = [...t.ms].reverse().find((x) => x.direction === 'out'); if (m) act(() => store.markFullReply(m.id, true), tr('Now waiting for the client.'), () => store.markFullReply(m.id, false), tr('“{subject}”: now waiting for the client.', about)); });
    $('[data-mx-log]', read)?.addEventListener('toggle', async (e) => { const ul = $('ul', e.target); if (!e.target.open || ul.childElementCount) return; const log = await store.mailThreadLog(t.tid).catch(() => []); ul.innerHTML = log.length ? log.map((x) => `<li><time datetime="${esc(x.at)}">${esc(fmtDate(x.at, true))}</time> ${esc(eventText(x))}${x.actor ? ` · ${esc(x.actor)}` : ''}</li>`).join('') : `<li>${tr('Nothing yet.')}</li>`; });
    // Spam and back (0081): the sender, with all their emails.
    const notSpam = (addr) => store.notSpam(addr).then(() => toast(tr('Not spam: every email from {who} is back.', { who: addr }), { tone: 'ok' })).catch((err) => toast(tr(err.message), { tone: 'error' }));
    $('[data-mx-spam]', read)?.addEventListener('click', async (e) => {
      const b = e.currentTarget, who = t.sender.from_addr; b.disabled = true;
      try { await store.markSpam(t.sender.id); toast(tr('Moved to Spam, with every other email from {who}.', { who }), { tone: 'ok', undo: () => notSpam(who) }); finished(t, tr('“{subject}”: in Spam.', about)); await leave(); } catch (err) { b.disabled = false; toast(tr(err.message), { tone: 'error' }); }
    });
    $('[data-mx-not-spam]', read)?.addEventListener('click', async (e) => { e.currentTarget.disabled = true; const who = t.junk.length ? t.junk[t.junk.length - 1].from_addr : t.sender.from_addr;
      try { await store.notSpam(who); toast(tr('Not spam: every email from {who} is back.', { who }), { tone: 'ok', undo: t.spam && !t.junk.length ? undone(() => store.markSpam(t.sender.id)) : null }); } catch (err) { toast(tr(err.message), { tone: 'error' }); }
      await again(); });
    // A project from this email (0082).
    // A live redraw brings a new button while the first click is still on its way: the email remembers it, not the button.
    const startProject = async (b, id0, ms, one) => {
      const source = ms.find((m) => m.id === id0);
      if (!source || starting.has(id0)) return;
      starting.add(id0);
      if (b) b.disabled = true;
      const start = !one && $('[data-mx-project]', read);
      if (start) start.disabled = true;
      try {
        if (!await confirmClientAction(projectStartEffect(source)) || $('[data-mx-thread]', app)?.dataset.mxThread !== t.id) return;
        await fromMail(id0, ms, one, again);
      }
      catch (err) { toast(tr(err.message), { tone: 'error' }); }
      finally {
        starting.delete(id0);
        if (b) b.disabled = false;
        const current = $(`[data-mx-thread="${CSS.escape(t.id)}"] [data-mx-project]`, app);
        if (!one && current) current.disabled = false;
      }
    };
    const startConversation = (b) => {
      const source = projectSource(t);
      if (source) return startProject(b, source.id, t.tid ? t.ms : [source], false);
    };
    $('[data-mx-project]', read)?.addEventListener('click', (e) => startConversation(e.currentTarget));
    $$('[data-mx-one]', read).forEach((b) => b.addEventListener('click', () => { const m = msgById(b.closest('[data-mail]').dataset.mail); if (m) startProject(b, m.id, [m], true); }));
    // Saving attachments triggers live refreshes while the project name is being edited.
    const rename = $('[data-mx-made]', read), created = made;
    rename?.addEventListener('input', () => { created.editName = rename.elements.namedItem('name').value; });
    rename?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const name = rename.elements.namedItem('name').value.trim();
      if (!name || created.saving) return;
      created.saving = true; rename.elements.namedItem('name').readOnly = true; $('button', rename).disabled = true;
      try {
        let saved = true;
        if (name !== created.name) {
          if (!await confirmClientAction(tr('Show “{name}” as the project name in the client portal.', { name })) ||
            made !== created || $('[data-mx-thread]', app)?.dataset.mxThread !== t.id) return;
          saved = await store.updateProject(created.id, { name }) !== null;
        }
        if (made === created) made = null;
        if (saved) toast(tr('Project name saved.'), { tone: 'ok' });
        await again();
      } catch (err) { toast(tr(err.message), { tone: 'error' }); }
      finally {
        created.saving = false;
        const form = made === created && $('[data-mx-made]', app);
        if (form) { form.elements.namedItem('name').readOnly = false; $('button', form).disabled = false; }
      }
    });
    // The quotation in force, attached to our answer (0083).
    // The yes came in this email (0086): a person says which quotation, the server keeps the email's date and address.
    $('[data-mx-accept]', read)?.addEventListener('click', async (e) => {
      const b = e.currentTarget; b.disabled = true;
      try {
        const offers = (await Promise.all(t.projects.map(async (pid) => ({ pid, d: await currentOffer(pid) })))).filter((x) => x.d?.approval === 'pending');
        if ($('[data-mx-thread]', app)?.dataset.mxThread !== t.id) return;
        b.closest('details')?.removeAttribute('open');
        if (!offers.length) { toast(tr('No quotation on this project is waiting for the client’s answer.'), { tone: 'error' }); return; }
        const effect = tr('The project moves to Accepted and the client sees it in the portal. This email is named as the confirmation.');
        const pick = await askText(tr('Record that the client accepts the quotation?'), [], { text: false, note: effect, choices: [{ name: 'doc', label: tr('Quotation'), value: offers[0].d.id, options: offers.map(({ pid, d }) => [d.id, [projects.find((x) => x.id === pid)?.ref, d.title, d.version].filter(Boolean).join(' · ')]) }] });
        if (!pick) return;
        const pid = offers.find((x) => x.d.id === pick.doc).pid;
        const messages = [...t.ms].reverse().filter((m) => m.direction === 'in' && (!m.project_id || m.project_id === pid));
        if (!messages.length) throw new Error(tr('Choose the client’s email that accepts it.'));
        const proof = await askText(tr('Choose the client’s email that accepts it.'), [], { text: false, choices: [{
          name: 'mid', label: tr('Email'), value: '', options: [['', '—'], ...messages.map((m) => [m.id,
            [new Date(m.sent_at).toLocaleString(), m.from_addr, m.subject, (m.body_text || '').slice(0, 120)].join(' · ')])],
        }] });
        if (!proof) return;
        const selected = messages.find((m) => m.id === proof.mid);
        if (!selected) throw new Error(tr('Choose the client’s email that accepts it.'));
        if (!await askText(tr('Record that {who} accepts the quotation?', { who: selected.from_addr }), [], { text: false, note: [effect, selected.subject, (selected.body_text || '').slice(0, 500)].join(' — ') })) return;
        if ($('[data-mx-thread]', app)?.dataset.mxThread !== t.id) return;
        await store.recordAcceptance(pick.doc, selected.id); toast(tr('Acceptance recorded.'), { tone: 'ok' });
      } catch (err) { toast(tr(err.message), { tone: 'error' }); } finally { b.disabled = false; }
    });
    $('[data-mx-offer-reply]', read)?.addEventListener('click', async (e) => {
      const b = e.currentTarget; b.disabled = true;
      try {
        const offers = (await Promise.all(t.projects.map(async (pid) => ({ pid, d: await currentOffer(pid) })))).filter((x) => x.d);
        if ($('[data-mx-thread]', app)?.dataset.mxThread !== t.id) return;
        const go = async ({ pid, d }) => { claim('reply'); await compose({ mode: 'reply', m: target, pid, thread: t.id, threadIds: ids, lead: offerText(d), attach: [d.id] }); };
        if (offers.length === 1) { await go(offers[0]); return; }
        if (offers.length) {
          // The person has quotations on several projects: which one is said by a person, never guessed.
          b.closest('details')?.removeAttribute('open'); $('[data-mx-offer-pick]', read)?.remove();
          $('.mx-acts', read).insertAdjacentHTML('afterend', `<div class="mx-pin mx-offer-pick" data-mx-offer-pick role="group" aria-label="${esc(tr('Which quotation?'))}"><p><strong>${esc(tr('Which quotation?'))}</strong></p>${offers.map(({ pid, d }, i) => { const p = projects.find((x) => x.id === pid); return `<button type="button" class="btn btn-sm btn-ghost" data-i="${i}">${esc([p?.ref, p?.name, d.title].filter(Boolean).join(' · '))}</button>`; }).join('')}</div>`);
          $$('[data-mx-offer-pick] [data-i]', read).forEach((x) => x.addEventListener('click', () => { $('[data-mx-offer-pick]', read).remove(); go(offers[+x.dataset.i]).catch((err) => toast(tr(err.message), { tone: 'error' })); }));
          $('[data-mx-offer-pick] button', read).focus(); return;
        }
        toast(tr('This project has no current quotation with an amount. Make one in Quotes and put it on the project.'), { tone: 'error' });
      } catch (err) { toast(tr(err.message), { tone: 'error' }); } finally { b.disabled = false; }
    });
    // Archive, print (BP-K-58/10); save a file in the project's Documents (BP-K-08).
    $('[data-mx-archive]', read)?.addEventListener('click', async (e) => { const b = e.currentTarget, on = !!b.dataset.mxArchive, ids = t.ms.filter((m) => !!m.archived_at !== on).map((m) => m.id); /* Undo touches only what this click changed */ b.disabled = true; try { await store.archiveMail(ids, on); toast(tr(on ? 'Archived in the CRM (nothing moves in Zimbra).' : 'Back in the list.'), { tone: 'ok', undo: undone(() => store.archiveMail(ids, !on)) }); if (on) finished(t, tr('“{subject}”: archived.', about)); await leave(); } catch (err) { b.disabled = false; toast(tr(err.message), { tone: 'error' }); } });
    $('[data-mx-print]', read)?.addEventListener('click', () => { document.body.classList.add('mx-printing'); setTimeout(() => { print(); document.body.classList.remove('mx-printing'); }, 50); });
    $$('[data-mx-save]', read).forEach((b) => b.addEventListener('click', async () => {
      const m = msgById(b.closest('[data-mail]').dataset.mail), a = m?.attachments?.[+b.dataset.mxSave];
      if (!a) return;
      const ids = [...new Set([...(m.projects || []), m.project_id].filter(Boolean))];
      if (!ids.length) return;
      b.disabled = true;
      try {
        let pid = ids[0];
        if (ids.length > 1) {
          const options = ids.map((id) => {
            const p = projects.find((x) => x.id === id);
            return [id, p ? [p.ref, p.name].filter(Boolean).join(' · ') : id];
          });
          const pick = await askText(tr('Where should {name} be saved?', { name: a.name }), [], { text: false, choices: [
            { name: 'pid', label: tr('Project'), value: '', options: [['', tr('Choose a project…')], ...options] },
          ] });
          if (!pick) return;
          if (!ids.includes(pick.pid)) { toast(tr('Choose a project first.'), { tone: 'error' }); return; }
          pid = pick.pid;
        }
        const { documents } = await store.getProject(pid);
        const names = new Set(documents.map((d) => (d.title || '').trim().toLowerCase()));
        let name = a.name;
        if (names.has(name.trim().toLowerCase())) {
          const dot = name.lastIndexOf('.'), base = dot > 0 ? name.slice(0, dot) : name, ext = dot > 0 ? name.slice(dot) : '';
          let n = 2;
          do { name = `${base} (${n++})${ext}`; } while (names.has(name.trim().toLowerCase()));
          if (!await askText(tr('Save a separate copy as {name}?', { name }), [], {
            text: false, note: tr('A document named {name} already exists. The original will stay unchanged. Only the team will see the copy.', { name: a.name }),
          })) return;
        }
        const blob = await store.mailAttachment(m.id, +b.dataset.mxSave);
        const kind = /\.(dwg|dxf)$/i.test(name) ? 'drawing' : 'other';
        await store.uploadFiles(pid, [new File([blob], name, { type: blob.type || a.type || 'application/octet-stream' })], { kind, visible: false });
        toast(tr('Saved in the project’s Documents (team only).'), { tone: 'ok' });
      }
      catch (err) { toast(tr(err.message), { tone: 'error' }); } finally { b.disabled = false; }
    }));
    $('[data-mx-unread]', read)?.addEventListener('click', async (e) => {
      e.currentTarget.closest('details')?.removeAttribute('open');
      const target = [...t.ms].reverse().find((m) => m.direction === 'in');
      try { if (target) await store.markMailRead([target.id], false); toast(tr('Marked as unread.')); location.hash = '#/mail'; } catch (err) { toast(tr(err.message)); }
    });
    // Someone else is writing a reply here (0061); a failed look is said, not taken for "nobody" (0084).
    const showReplying = async (rows) => {
      const box = $('[data-mx-replying]', read); if (!box || !store.listMailReplying) return;
      const now = rows === undefined ? await store.listMailReplying().catch(() => null) : rows;
      if (!now) { box.hidden = false; box.textContent = tr('We can’t check whether a colleague is answering this email too. We keep trying.'); return; }
      const others = now.filter((r) => t.ms.some((m) => m.id === r.thread_key) && r.user_id !== me?.id);
      box.hidden = !others.length;
      if (others.length) box.textContent = tr('{names} is writing a reply to this email right now.', { names: others.map((r) => nameOf(r.user_id) || tr('Someone')).join(', ') });
    };
    showPens = showReplying;
    showReplying(); replyTimer = setInterval(() => { if (!read.isConnected) { clearInterval(replyTimer); return; } showReplying(); }, store.onReplying ? 20000 : 5000);
    $('[data-mx-back]', read)?.addEventListener('click', () => { if (history.state?.mx) history.back(); else location.hash = '#/mail'; });
    $$('details.mx-msg', read).forEach((d) => d.addEventListener('toggle', () => { if (d.open) openMsgs.add(d.dataset.mail); else openMsgs.delete(d.dataset.mail); }));
    // A silent supplier is chased by answering our own email to them, never the client's in the same conversation.
    // A silent client is written to again under our own last email to them (0089).
    const target = (t.reason === 'client_silent' && [...t.ms].reverse().find((m) => m.direction === 'out' && (m.to_addrs || []).some((a) => !/@brickandpane\.co\.uk$/i.test(a) && !fromSupplier(a))))
      || (t.reason !== 'supplier_silent' && [...t.ms].reverse().find((m) => m.direction === 'in')) || t.last;
    // Opening a reply makes it yours to answer when nobody answers it yet, and says so when a colleague does (BP-R4-04).
    const claim = (mode) => { if (mode === 'forward' || !store.setMailAssignee || !me) return; const owner = t.ms.map((m) => m.assignee_id).find(Boolean); if (!owner) store.setMailAssignee(t.ms.map((m) => m.id), me.id, { free: true }).catch((err) => console.warn('claim', err?.message || err)); else if (owner !== me.id) toast(tr('{name} answers this email. Check with them before you send.', { name: nameOf(owner) || tr('Someone') }), { tone: 'error' }); };
    const ids = t.ms.map((m) => m.id);
    // The writer has several projects: the one the CRM would file it on is offered first, with the reason; a person says which.
    const guess = t.projects.length > 1 ? best(candidates(t, stripFor(t, projects)).filter((x) => t.projects.includes(x.p.id))) : null, suggest = guess && { id: guess.p.id, why: guess.why[0] };
    $$('[data-mx-act]', read).forEach((b) => b.addEventListener('click', () => { claim(b.dataset.mxAct); compose({ mode: b.dataset.mxAct, m: b.dataset.mxAct === 'forward' ? t.last : target, thread: t.id, threadIds: ids, suggest }); }));
    $$('[data-mx-do]', read).forEach((b) => b.addEventListener('click', () => { const m = msgById(b.closest('[data-mail]').dataset.mail); if (m) { claim(b.dataset.mxDo); compose({ mode: b.dataset.mxDo, m, thread: t.id, threadIds: ids, suggest }); } }));
    $$('[data-mx-att]', read).forEach((b) => b.addEventListener('click', () => { const m = msgById(b.closest('[data-mail]').dataset.mail); if (m) openAttachment(m, +b.dataset.mxAtt); }));
    $('[data-mx-handled]', read)?.addEventListener('click', async (e) => {
      const on = !!e.currentTarget.dataset.mxHandled, rows = $$('.mx-list .mx-row[data-thread]', app), at = rows.findIndex((r) => r.dataset.thread === t.id), next = (rows[at + 1] || rows[at - 1])?.dataset.thread;
      const those = t.ms.filter((m) => (m.direction === 'in' || !on || oursLast(t)) && !!m.handled_at !== on).map((m) => m.id), went = [];
      // Several emails, several requests: what went through can be taken back also when the rest failed.
      const mark = async (list, v, done = []) => { const r = await Promise.allSettled(list.map((id) => store.markMailHandled(id, v).then(() => done.push(id)))), bad = r.find((x) => x.status === 'rejected'); if (bad) throw bad.reason; };
      if (busyNow.has(t.id)) return; busyNow.add(t.id); returnTo(t.id, 'state');
      try { await mark(those, on, went); if (on) finished(t, tr('“{subject}”: no reply needed.', about)); toast(tr(on ? 'No reply needed. A new email brings it back.' : 'Back on the list for us.'), { tone: 'ok', undo: undone(() => mark(those, !on)) }); await again();
        // Closed, and still in this list (All, a search): the next conversation is ready under Enter.
        if (on && next && drawnFor === t.id && matchMedia('(min-width:1100px)').matches) $(`.mx-list .mx-row[data-thread="${CSS.escape(next)}"]`, app)?.focus({ preventScroll: true }); } catch (err) { toast(tr(err.message), { tone: 'error', undo: went.length ? undone(() => mark(went, !on)) : null }); if (went.length) again(); } finally { busyNow.delete(t.id); }
    });
    const gave = (id) => finished(t, tr('“{subject}”: {name} answers it.', { ...about, name: nameOf(id).split(/\s+/)[0] }), vs.queue === 'us' && !vs.q);
    const o = { ...stripFor(t, projects), again, open: openConv, start: () => startConversation(), gave: (id) => { if (id !== me?.id) gave(id); },
      // Under "Not on a project" filing is the whole work: the next one opens. Anywhere else it stays under the reader.
      filed: (p) => { if (vs.queue === 'loose' && !vs.q) finished(t, tr('“{subject}”: filed on {ref}.', { ...about, ref: p.ref })); } };
    bindStrip(read, t, o);
    bindFollow(read, t, Object.assign(o, { supplier: t.kind === 'supplier' }));
    bindNext(read, openConv); bindPhone(read, t, openConv, o);
    // The project, or the sender, beside the conversation (mail-side.js).
    bindSide(read, t, { ...o, all: rowsNow, supplierish: fromSupplier, others: (pid) => rowsNow.filter((x) => x.id !== t.id && !x.spam && x.projects.includes(pid)),
      write: (to, pid) => compose({ mode: 'new', to, pid }),
      reply: (pid, d) => { claim('reply'); return compose({ mode: 'reply', m: target, pid, thread: t.id, threadIds: ids, attach: [d.id], ...(isOffer(d) ? { lead: offerText(d) } : {}) }); } });
    $('[data-mail-dismiss]', read)?.addEventListener('click', async () => {
      try { const ids = t.ms.filter((m) => !m.dismissed).map((m) => m.id); await store.dismissMail(ids); finished(t, tr('“{subject}”: hidden from this list.', about)); toast(tr('Hidden from this list.'), { undo: undone(() => store.dismissMail(ids, false)) }); await again(); } catch (err) { toast(tr(err.message), { tone: 'error' }); }
    });
    $('[data-mail-known]', read)?.addEventListener('click', (e) => {
      e.currentTarget.closest('details')?.removeAttribute('open');
      $('[data-mx]', app).classList.remove('is-reading'); // on a phone the form is above the list, not in the conversation
      settingsOpen = true; showMine(); $('#mx-settings', app).hidden = false; $('[data-mx-settings]', app).setAttribute('aria-expanded', 'true');
      const f = $('[data-mail-contact]', app); f.match.value = e.currentTarget.dataset.mailKnown; f.match.focus(); f.scrollIntoView({ block: 'center' });
    });
  }
  bindPane(sel);
  if (on) { if (matchMedia('(max-width:1099px)').matches) scrollTo(0, 0); $('#mx-subj', app)?.focus({ preventScroll: true }); }

  $('[data-mx-sort-open]', app)?.addEventListener('click', openSort);
  sortSync({ loose: queued.loose, all: list, projects, contacts, stale: failed, canStart: canProject, again, prepareStart: (t, name) => {
    const source = projectSource(t);
    if (!source || !canProject(t)) return null;
    return { email: source.from_addr, effect: projectStartEffect(source), run: (tell) => fromMail(source.id, t.tid ? t.ms : [source], false, again, { name, tell }) };
  } });
  bindRules($('#mx-settings', app), again);
  $('[data-mx-mine]', app).addEventListener('submit', async (e) => {
    e.preventDefault(); const f = e.target;
    try { await store.saveMailSettings({ signature: f.signature.value.trim(), templates: tplParse(f.templates.value) }); mineAt = -1; toast(tr('Signature and templates saved.'), { tone: 'ok' }); } catch (err) { toast(tr(err.message), { tone: 'error' }); }
  });
  const cf = $('[data-mail-contact]', app);
  cf.addEventListener('submit', async (e) => {
    e.preventDefault();
    const match = cf.match.value.trim().toLowerCase();
    if (!/^([^@\s]+)?@[^@\s]+\.[^@\s]+$/.test(match)) { cf.match.focus(); toast(tr('Enter an email address or @domain.')); return; }
    try { await store.addMailContact({ match, kind: cf.kind.value, label: cf.label.value.trim(), project_id: cf.project.value || null }); cf.reset(); toast(tr('Contact added.')); await again(); } catch (err) { toast(tr(err.message)); }
  });
  const bindMine = () => $$('[data-spam-off]', app).forEach((b) => b.addEventListener('click', async () => {
    const who = b.closest('[data-spam-sender]').dataset.spamSender; b.disabled = true;
    try { await store.notSpam(who); toast(tr('Not spam: every email from {who} is back.', { who }), { tone: 'ok' }); await again(); } catch (err) { b.disabled = false; toast(tr(err.message), { tone: 'error' }); }
  }));
  bindMine();
  $$('[data-contact-del]', app).forEach((b) => b.addEventListener('click', async () => {
    const c = contacts.find((x) => x.id === b.closest('[data-contact]').dataset.contact);
    try { await store.deleteMailContact(c.id); toast(tr('Contact removed: {who}.', { who: c.match }), { tone: 'ok', undo: undoing()(() => store.addMailContact({ match: c.match, kind: c.kind, label: c.label || '', project_id: c.project_id || null })) }); await again(); } catch (err) { toast(tr(err.message), { tone: 'error' }); }
  }));
}
