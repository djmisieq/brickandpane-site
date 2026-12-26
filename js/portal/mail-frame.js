// The frame and the list of Email (mail as the centre of the CRM, round 2): how the conversations are grouped, how tall a
// row is, how wide the list is and where each pane was scrolled to. STAFF ONLY: imported by mail.js alone. What a person
// chooses here is kept in this browser, for that person.
import { esc, stageLabel, $, $$ } from './core.js';
import { tr } from './i18n.js';
import { ICON } from './icons.js';

const svg = (d) => `<svg class="ico" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const VIEW = svg('<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>');
export const REFRESH = svg('<path d="M20 11a8 8 0 0 0-14-4.4L4 8.6M4 4v4.6h4.6M4 13a8 8 0 0 0 14 4.4l2-2M20 20v-4.6h-4.6"/>');
const CHEV = svg('<path d="m7 10 5 5 5-5"/>');

// ---------- what a person chose ----------
let who = '';
const NONE = { group: {}, sort: {}, folded: [], dense: false, width: 0 };
let prefs = { ...NONE };
const key = () => `bp-mail-list-${who}`;
export function framePrefs(id) {
  if ((id || '') === who) return;
  who = id || '';
  let kept = null; try { kept = JSON.parse(localStorage.getItem(key())); } catch { /* private mode, or not ours */ }
  prefs = { group: { ...(kept?.group || {}) }, sort: { ...(kept?.sort || {}) }, folded: Array.isArray(kept?.folded) ? kept.folded : [], dense: kept?.dense === true, width: +kept?.width || 0 };
}
const keep = () => { try { localStorage.setItem(key(), JSON.stringify(prefs)); } catch { /* private mode */ } };

// ---------- how late, and is it urgent ----------
// With everything late, "late" says nothing. Red is for what can still be saved today: a client past the answer date by
// two weeks at most, or our email that was not delivered. A supplier is amber; older than that is grey, a backlog.
export const RULE = 'Red: a client or somebody new is past the answer date by up to two weeks, or our email was not delivered. Amber: anyone else in the same time. Grey: older, a backlog to clear.';
const STALE = 14 * 864e5;
export function urgency(t) {
  const past = t.late ? Date.now() - Date.parse(t.due) : 0, bounced = t.reason === 'bounced' && t.ball === 'us' && !t.snoozed;
  const stale = past > STALE || (bounced && Date.now() - Date.parse(t.since) > STALE);
  return { stale, hot: !stale && t.ball === 'us' && !t.snoozed && (bounced || (t.late && ['client', 'new'].includes(t.kind))) };
}
// Late now, then what is still in time, the old backlog last; within each the longest wait first (the order it comes in).
const rank = (t) => (t.stale ? 2 : t.late || t.hot ? 0 : 1);
export const byRank = (order) => (a, b) => rank(a) - rank(b) || order(a, b);
export const waited = (iso) => {
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000); if (!Number.isFinite(s)) return '';
  return s < 3600 ? tr('{n} min', { n: Math.floor(s / 60) }) : s < 86400 ? tr('{n} h', { n: Math.floor(s / 3600) }) : tr('{n} d', { n: Math.floor(s / 86400) });
};

// ---------- groups ----------
const HOWS = { who: 'Clients first', time: 'Time', project: 'Project', company: 'Company', person: 'Who answers', none: 'No groups' };
const START = { us: 'who', loose: 'who', all: 'time' }; // the rest starts as one list
// A saved view (mail-views.js) has its own groups and order; while it is on, what the queue itself keeps stays as it was.
let look = null;
export const lookAt = (x) => { look = x && { ...x }; };
export const lookNow = (queue) => ({ group: groupBy(queue), sort: sortBy(queue) });
const howsFor = (queue) => Object.keys(HOWS).filter((k) => k !== 'time' || queue !== 'later');
export const groupBy = (queue) => { const g = look ? look.group : prefs.group[queue]; return queue === 'q' ? 'none' : howsFor(queue).includes(g) ? g : START[queue] || 'none'; };
// The order inside the groups; the usual one is the queue's own (mail.js). queue 'q' is a search.
const SORTS = { '': 'Usual order', new: 'Newest first', old: 'Oldest first', wait: 'Longest waiting first', sender: 'Sender', project: 'Project' };
export const sortBy = (queue) => { const s = look ? look.sort : prefs.sort[queue]; return Object.hasOwn(SORTS, s) ? s : ''; };
export function sorter(queue, projects) {
  const by = (f, dir = 1) => (a, b) => dir * String(f(a)).localeCompare(String(f(b)), undefined, { numeric: true, sensitivity: 'base' }), ref = new Map(projects.map((p) => [p.id, p.ref]));
  return { new: by((t) => t.last.sent_at || '', -1), old: by((t) => t.last.sent_at || ''), wait: by((t) => (t.ball === 'us' && !t.snoozed ? t.since : '9999')), sender: by((t) => t.party), project: by((t) => ref.get(t.projects[0]) || '\uffff') }[sortBy(queue)] || null;
}
const KIND = { client: 'Clients', new: 'New people', supplier: 'Suppliers', other: 'Newsletters and other' };
const FREE = /^((google|g|hot|y)mail|outlook|live|msn|yahoo|icloud|me|mac|aol|btinternet|sky|talktalk|virginmedia|ntlworld|proton(mail)?|wp|o2|onet|op|interia|gazeta|tlen)\.[a-z.]{2,6}$/i;
// A stranger's email with a way to unsubscribe is a newsletter; a private address never is.
export const newsletter = (m) => !FREE.test(String(m.from_addr || '').split('@')[1] || '') && /unsubscribe|wypisz si[eę]|zrezygnuj z (subskrypcji|newslettera)/i.test(m.body_text || '');
const day = (iso) => { const d = new Date(iso); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); };
// By the answer date where there is one, else by the day of the last email.
function timeOf(t, queue) {
  if (['us', 'supplier'].includes(queue)) return t.stale ? [3, 'Backlog: over two weeks late'] : t.late ? [0, 'Overdue'] : !t.due ? [4, 'No answer date'] : day(t.due) === day(Date.now()) ? [1, 'Due today'] : [2, 'Due later'];
  const n = Math.round((day(Date.now()) - day(queue === 'client' ? t.since : t.last.sent_at)) / 864e5);
  return n <= 0 ? [0, 'Today'] : n === 1 ? [1, 'Yesterday'] : n < 7 ? [2, 'Last 7 days'] : n < 30 ? [3, 'Last 30 days'] : [4, 'Older'];
}
// Whom a conversation is with, as a company: everybody at one domain, or one person at a public address.
export function companyOf(t, contacts) {
  const addr = String(t.sender?.from_addr || (t.last.to_addrs || []).find((a) => !/@brickandpane\.co\.uk$/i.test(a)) || '').toLowerCase(), at = addr.split('@')[1] || '';
  return !at ? { id: '', label: tr('Other') } : FREE.test(at) ? { id: addr, label: t.party, title: addr } : { id: at, label: contacts.find((x) => x.match === `@${at}`)?.label || at, title: `@${at}` };
}
// c: { projects, contacts, me, nameOf, ownersOf }. Each group: { id, label, title, items }, in the order to work through.
export function grouped(list, queue, c) {
  const how = groupBy(queue);
  if (how === 'none' || !list.length) return [];
  const of = {
    who: (t) => ({ id: t.kind, at: Object.keys(KIND).indexOf(t.kind), label: tr(KIND[t.kind]) }),
    time: (t) => { const [at, l] = timeOf(t, queue); return { id: String(at), at, label: tr(l) }; },
    project: (t) => {
      if (t.projects.length > 1) return { id: 'many', at: 1, label: tr('Fits several projects') };
      const p = c.projects.find((x) => x.id === t.projects[0]);
      return p ? { id: p.id, at: 0, label: `${p.ref} · ${p.name}`, title: `${p.ref} · ${p.name} · ${stageLabel(p.stage, 'staff')}` } : { id: '', at: 2, label: tr('Not on a project') };
    },
    company: (t) => { const g = companyOf(t, c.contacts); return { ...g, at: g.id ? 0 : 2 }; },
    person: (t) => { const id = t.assignee || c.ownersOf(t)[0] || ''; return { id, at: !id ? 1 : id === c.me?.id ? 0 : 2, label: id ? `${c.nameOf(id) || tr('Someone')}${id === c.me?.id ? ` (${tr('me')})` : ''}` : tr('Nobody yet') }; },
  }[how], out = new Map();
  list.forEach((t) => { const g = of(t); if (!out.has(g.id)) out.set(g.id, { ...g, items: [] }); out.get(g.id).items.push(t); });
  let gs = [...out.values()].sort((a, b) => a.at - b.at);
  if (how === 'company') { // a header over every single email would be longer than the list
    const one = gs.filter((g) => g.items.length === 1); gs = gs.filter((g) => g.items.length > 1);
    if (one.length) gs.push({ id: 'one', label: tr('One conversation each'), items: one.flatMap((g) => g.items) });
  }
  if (gs.length < 2) return []; // one group is the whole list: its header would say nothing
  return gs.map((g) => ({ ...g, key: `${how}:${g.id}`, folded: prefs.folded.includes(`${how}:${g.id}`) }));
}
const foldGroup = (k, on) => { prefs.folded = prefs.folded.filter((x) => x !== k).concat(on ? [k] : []).slice(-60); keep(); };
// The list as it goes on the screen. row: how mail.js draws one conversation.
export function listHtml(list, groups, row) {
  const ul = (ts) => `<ul class="mx-ul">${ts.map(row).join('')}</ul>`;
  if (!groups.length) return `<div class="mx-rows">${ul(list)}</div>`;
  return `<div class="mx-rows">${groups.map((g, i) => {
    const hot = g.items.filter((t) => t.hot).length;
    return `<section class="mx-g${g.folded ? ' is-folded' : ''}" aria-labelledby="mx-g-${i}"><div class="mx-gh">
      <span class="mx-gck"><input type="checkbox" data-mx-gck="${esc(g.key)}" aria-label="${esc(tr('Select all in “{group}”', { group: g.label }))}" title="${esc(tr('Select all in “{group}”', { group: g.label }))}"><span aria-hidden="true">${ICON.check}</span></span>
      <h2 id="mx-g-${i}"><button type="button" data-mx-fold="${esc(g.key)}" aria-expanded="${!g.folded}" title="${esc(g.title || g.label)}">${CHEV}<span class="mx-gn">${esc(g.label)}</span> <span class="mx-gc">${g.items.length}</span></button></h2>
      ${hot ? `<span class="mx-ghot" title="${esc(tr(RULE))}">${esc(tr('{n} urgent', { n: hot }))}</span>` : ''}</div>${g.folded ? '' : ul(g.items)}</section>`;
  }).join('')}</div>`;
}

// ---------- the view menu ----------
export const denseClass = () => (prefs.dense ? ' is-dense' : '');
export function viewMenu(queue) {
  const how = groupBy(queue), opt = (attr, v, on, l) => `<button type="button" data-mx-${attr}="${v}" aria-pressed="${on}">${ICON.check}<span>${esc(tr(l))}</span></button>`;
  return `<details class="mx-view"><summary aria-label="${esc(`${tr('View: groups and row height')}. ${tr(HOWS[how])}`)}" title="${esc(tr('View: groups and row height'))}">${VIEW}<span class="mx-view-now" aria-hidden="true">${esc(tr(HOWS[how]))}</span></summary>
    <div class="mx-view-m">${queue === 'q' ? '' : `<div role="group" aria-label="${esc(tr('Group by'))}"><p>${tr('Group by')}</p>${howsFor(queue).map((k) => opt('group', k, k === how, HOWS[k])).join('')}</div>`}
      <div class="mx-f-r"><label for="mx-sort">${tr('Sort by')}</label><select id="mx-sort" data-mx-order-by>${Object.entries(SORTS).map(([k, l]) => `<option value="${k}" ${k === sortBy(queue) ? 'selected' : ''}>${esc(tr(l))}</option>`).join('')}</select></div>
      <div role="group" aria-label="${esc(tr('Rows'))}"><p>${tr('Rows')}</p>${opt('dense', '', !prefs.dense, 'With the first words')}${opt('dense', '1', prefs.dense, 'Compact')}</div>
      <button type="button" class="mx-view-save" id="mx-view-save" data-mx-save-view>${ICON.plus}<span>${tr('Save this view…')}</span></button>
      <p class="mx-rule">${esc(tr(RULE))}</p></div></details>`;
}

// ---------- the width of the list ----------
const wide = () => matchMedia('(min-width:1100px)').matches;
const MIN = 300;
const most = (mx) => Math.max(MIN, Math.min(640, $('.mx-body', mx).clientWidth - (matchMedia('(min-width:1240px)').matches ? 192 : 0) - 420));
function setWidth(mx, px) {
  if (px) mx.style.setProperty('--mx-lw', `${Math.round(Math.min(most(mx), Math.max(MIN, px)))}px`); else mx.style.removeProperty('--mx-lw');
  const s = $('[data-mx-split]', mx); s.setAttribute('aria-valuemax', most(mx)); s.setAttribute('aria-valuenow', Math.round($('.mx-col', mx).getBoundingClientRect().width));
}
export const splitHtml = () => `<div class="mx-split" data-mx-split role="separator" aria-orientation="vertical" tabindex="0" aria-label="${esc(tr('Width of the list'))}" title="${esc(tr('Drag to change the width of the list, double click to reset it'))}" aria-valuemin="${MIN}" aria-valuemax="640" aria-valuenow="${MIN}"></div>`;

// ---------- where each pane was ----------
// The list per queue and filter, the conversation per conversation: a refresh, a visit to a project and Back find them.
let listAt = { key: '', top: 0 }; const readAt = new Map();
export const readFromTop = (app, id) => { readAt.delete(id); $('[data-mx-read]', app).scrollTop = 0; };
export function bindFrame({ app, filterKey, sel, again, queue }) {
  const mx = $('[data-mx]', app), list = $('.mx-list', app), read = $('[data-mx-read]', app);
  if (wide() && prefs.width) setWidth(mx, prefs.width);
  list.scrollTop = listAt.key === filterKey ? listAt.top : 0;
  if (sel && readAt.has(sel)) read.scrollTop = readAt.get(sel);
  listAt = { key: filterKey, top: list.scrollTop };
  list.addEventListener('scroll', () => { if (list.isConnected) listAt.top = list.scrollTop; }, { passive: true });
  read.addEventListener('scroll', () => { const id = $('[data-mx-thread]', read)?.dataset.mxThread; if (id && read.isConnected) { readAt.delete(id); readAt.set(id, read.scrollTop); if (readAt.size > 50) readAt.delete(readAt.keys().next().value); } }, { passive: true });
  const redraw = async (sel2) => { $('.mx-view', app)?.removeAttribute('open'); await again(); $(sel2, app)?.focus({ preventScroll: true }); };
  $$('[data-mx-fold]', app).forEach((b) => b.addEventListener('click', () => { foldGroup(b.dataset.mxFold, b.getAttribute('aria-expanded') === 'true'); redraw(`[data-mx-fold="${CSS.escape(b.dataset.mxFold)}"]`); }));
  $$('[data-mx-group]', app).forEach((b) => b.addEventListener('click', () => { if (look) look.group = b.dataset.mxGroup; else { prefs.group[queue] = b.dataset.mxGroup; keep(); } listAt.top = 0; redraw('.mx-view > summary'); }));
  $('[data-mx-order-by]', app).addEventListener('change', (e) => { const s = e.currentTarget.value; if (look) look.sort = s; else { prefs.sort[queue] = s; keep(); } listAt.top = 0; redraw('.mx-view > summary'); });
  $$('[data-mx-dense]', app).forEach((b) => b.addEventListener('click', () => { prefs.dense = !!b.dataset.mxDense; keep(); redraw('.mx-view > summary'); }));
  const s = $('[data-mx-split]', app), at = () => $('.mx-col', mx).getBoundingClientRect(), save = (px) => { setWidth(mx, px); prefs.width = px ? Math.round(at().width) : 0; keep(); };
  if (wide()) setWidth(mx, prefs.width);
  s.addEventListener('pointerdown', (e) => {
    if (e.button) return;
    e.preventDefault(); s.setPointerCapture(e.pointerId); mx.classList.add('is-sizing');
    const move = (x) => setWidth(mx, x.clientX - at().left), done = () => { s.removeEventListener('pointermove', move); mx.classList.remove('is-sizing'); if (mx.style.getPropertyValue('--mx-lw')) save(at().width); };
    s.addEventListener('pointermove', move); s.addEventListener('lostpointercapture', done, { once: true });
  });
  s.addEventListener('dblclick', () => save(0));
  s.addEventListener('keydown', (e) => {
    const to = { ArrowLeft: at().width - 16, ArrowRight: at().width + 16, Home: MIN, End: most(mx) }[e.key];
    if (to) { e.preventDefault(); save(to); }
  });
}
// The menus of the frame close on a click elsewhere and on Escape, with the focus back on their button.
const OPEN = '.mx-view[open], .mx-filt[open], .mx-head [data-sync-details][open]';
document.addEventListener('pointerdown', (e) => $$(OPEN).forEach((d) => { if (!d.contains(e.target)) d.open = false; }));
document.addEventListener('keydown', (e) => { const d = e.key === 'Escape' && !e.defaultPrevented && e.target.closest?.(OPEN); if (d) { e.preventDefault(); d.open = false; $('summary', d).focus(); } });
