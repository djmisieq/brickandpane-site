// What narrows the list of Email and the views a person keeps (10 rounds of the mail, round 3, 26.12.2026). STAFF ONLY:
// imported by mail.js alone. Filters add up, work in every queue and stand over the list as chips one can take off.
// A view is the queue, the filters, the search, the groups and the order under a name; kept in this browser, for that person.
import { esc, $, $$, toast } from './core.js';
import { tr } from './i18n.js';
import { ICON } from './icons.js';
import { sheet } from './mail-bulk.js';
import { lookAt, lookNow } from './mail-frame.js';

const FILTER = '<svg class="ico" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6h16M7 12h10M10 18h4"/></svg>';

// ---------- filters ----------
// vs.f: { sug, file, who, pid, kind, when, from }; vs.unread and vs.mine are the two older ones (mail.js).
const KIND = { client: 'Clients', new: 'New people', supplier: 'Suppliers', other: 'Newsletters and other' };
const WHEN = { 1: 'Today', 7: 'Last 7 days', 30: 'Last 30 days', old: 'Older than 30 days' };
const since = (days) => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate() - days + 1).toISOString(); };
const writer = (t) => String(t.sender?.from_addr || '').toLowerCase();
const answers = (t, ownersOf) => t.assignee || ownersOf(t)[0] || '';
export const passes = (t, f, ownersOf) => (!f.sug || !!t.sug) && (!f.file || t.files > 0) && (!f.who || answers(t, ownersOf) === (f.who === 'none' ? '' : f.who)) && (!f.pid || t.projects.includes(f.pid)) && (!f.kind || t.kind === f.kind)
  && (!f.from || writer(t) === f.from) && (!f.when || (f.when === 'old' ? String(t.last.sent_at || '') < since(30) : String(t.last.sent_at || '') >= since(+f.when)));
const count = (vs) => Object.values(vs.f).filter(Boolean).length + (vs.unread ? 1 : 0) + (vs.mine ? 1 : 0);
export const isNarrow = (vs) => count(vs) > 0;
export const clearFilters = (vs) => Object.assign(vs, { f: {}, unread: false, mine: false });

// list: what the queue holds before these filters, so only what is there can be chosen, with how many.
export function filterMenu(vs, list, c) {
  const n = count(vs), tally = (key) => { const m = new Map(); list.forEach((t) => [].concat(key(t)).forEach((k) => k && m.set(k, (m.get(k) || 0) + 1))); return m; };
  const on = (k, l) => `<button type="button" id="mx-f-${k}" data-mx-f-on="${k}" aria-pressed="${!!(k === 'unread' ? vs.unread : vs.f[k])}">${ICON.check}<span>${esc(tr(l))}</span></button>`;
  const pick = (k, l, opts) => { const now = vs.f[k] || '', all = !now || opts.some(([v]) => v === now) ? opts : [[now, labelOf(k, now, c)], ...opts];
    return `<div class="mx-f-r"><label for="mx-f-${k}">${esc(tr(l))}</label><select id="mx-f-${k}" data-mx-f="${k}"><option value="">${esc(tr('Any'))}</option>${all.map(([v, x]) => `<option value="${esc(v)}" ${v === now ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select></div>`; };
  const people = tally((t) => answers(t, c.ownersOf) || 'none'), kinds = tally((t) => t.kind), pids = tally((t) => t.projects), from = tally(writer);
  const refs = c.projects.filter((p) => pids.has(p.id)).sort((a, b) => b.ref.localeCompare(a.ref));
  return `<details class="mx-filt"><summary id="mx-f-open" class="${n ? 'is-on' : ''}" aria-label="${esc(n ? tr('Filter, on: {n}', { n }) : tr('Filter'))}" title="${esc(tr('Filter'))}">${FILTER}${n ? `<b aria-hidden="true">${n}</b>` : ''}</summary>
    <div class="mx-filt-m" role="group" aria-label="${esc(tr('Filter'))}">${on('unread', 'Unread')}${on('file', 'With a file')}${vs.queue === 'loose' && !vs.q ? on('sug', 'With a suggested project') : ''}
      ${pick('who', 'Who answers', [...people].map(([k, x]) => [k, `${labelOf('who', k, c)} (${x})`]))}
      ${pick('kind', 'Kind of sender', Object.keys(KIND).filter((k) => kinds.has(k)).map((k) => [k, `${tr(KIND[k])} (${kinds.get(k)})`]))}
      ${pick('from', 'Sender', [...from].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 60).map(([k, x]) => [k, `${k} (${x})`]))}
      ${refs.length || vs.f.pid ? pick('pid', 'Project', refs.map((p) => [p.id, `${p.ref} · ${p.name} (${pids.get(p.id)})`])) : ''}
      ${pick('when', 'Last email', Object.entries(WHEN).map(([k, l]) => [k, tr(l)]))}</div></details>`;
}
function labelOf(k, v, c) {
  if (k === 'who') return v === 'none' ? tr('Nobody yet') : c.nameOf(v) || tr('Someone');
  if (k === 'pid') return c.projects.find((p) => p.id === v)?.ref || tr('Project');
  return k === 'kind' ? tr(KIND[v] || v) : k === 'when' ? tr(WHEN[v] || v) : k === 'file' ? tr('With a file') : k === 'sug' ? tr('With a suggested project') : v;
}
// The chips over the list. toggles: "Unread" and "Mine" stand there as buttons already (All email, a search).
export function chipsHtml(vs, c, toggles) {
  const list = [...(toggles ? [] : [vs.unread && ['unread', tr('Unread')], vs.mine && ['mine', tr('Mine')]].filter(Boolean)), ...Object.entries(vs.f).filter(([, v]) => v).map(([k, v]) => [k, labelOf(k, v, c)])];
  if (!list.length) return '';
  return `<div class="mx-fchips" role="group" aria-label="${esc(tr('Filters that are on'))}">${list.map(([k, l]) => `<button type="button" class="mx-fchip" id="mx-fc-${k}" data-mx-f-off="${k}" aria-label="${esc(tr('Take off the filter: {name}', { name: l }))}"><span>${esc(l)}</span>${ICON.close}</button>`).join('')}
    <button type="button" class="linkish" data-mx-f-clear title="${esc(tr('Clear all filters'))}">${tr('Clear')}</button><button type="button" class="linkish" data-mx-save-view>${tr('Save view')}</button></div>`;
}
export function bindFilters({ app, vs, again }) {
  // The menu stays open (mailView keeps it), so several can be set one after another.
  const redraw = async (id) => { await again(); (id && $(`#${id}`, app) || $('#mx-f-open', app))?.focus({ preventScroll: true }); };
  const off = (k) => { if (k === 'unread' || k === 'mine') vs[k] = false; else { const { [k]: _, ...rest } = vs.f; vs.f = rest; } };
  $$('[data-mx-f-on]', app).forEach((b) => b.addEventListener('click', () => { const k = b.dataset.mxFOn; if (k === 'unread') vs.unread = !vs.unread; else if (vs.f[k]) off(k); else vs.f = { ...vs.f, [k]: 1 }; redraw(k === 'sug' ? 'mx-fc-sug' : b.id); }));
  $$('[data-mx-f]', app).forEach((s) => s.addEventListener('change', () => { if (s.value) vs.f = { ...vs.f, [s.dataset.mxF]: s.value }; else off(s.dataset.mxF); redraw(s.id); }));
  $$('[data-mx-f-off]', app).forEach((b) => b.addEventListener('click', () => { const next = (b.nextElementSibling?.matches('.mx-fchip') ? b.nextElementSibling : b.previousElementSibling)?.id; off(b.dataset.mxFOff); redraw(next); }));
  $('[data-mx-f-clear]', app)?.addEventListener('click', () => { clearFilters(vs); redraw(); });
  $$('[data-mx-save-view]', app).forEach((b) => b.addEventListener('click', () => saveView(vs, b, again)));
}
// An open menu and the control in hand, over a redraw: call before it, and what it gives back after it.
export function keepMenus(app) {
  const open = ['.mx-filt', '.mx-view'].filter((s) => $(`${s}[open]`, app)), at = document.activeElement?.closest?.('.mx-filt, .mx-view, .mx-fchips, .mx-views') ? document.activeElement.id : '';
  const top = $('.mx-filt-m', app)?.scrollTop || 0;
  return () => { open.forEach((s) => { const d = $(s, app); if (d) d.open = true; }); if (top && $('.mx-filt-m', app)) $('.mx-filt-m', app).scrollTop = top; if (at) document.getElementById(at)?.focus({ preventScroll: true }); };
}

// ---------- saved views ----------
let who = null, views = [];
const key = () => `bp-mail-views-${who}`;
export function viewPrefs(id) {
  if ((id || '') === who) return;
  who = id || ''; views = [];
  try { const kept = JSON.parse(localStorage.getItem(key())); if (Array.isArray(kept)) views = kept.filter((v) => v?.id && v.name && v.at?.queue); } catch { /* private mode, or not ours */ }
}
const NAMES = { queue: 'us', who: 'all', account: '', folder: 'in', unread: false, mine: false, q: '', f: {} };
const snap = (vs) => ({ at: structuredClone(Object.fromEntries(Object.keys(NAMES).map((k) => [k, vs[k]]))), ...lookNow(vs.q ? 'q' : vs.queue) });
// Every change of the list of views can be taken back.
async function change(next, said, again) {
  const was = views;
  const put = (list) => { views = list; try { localStorage.setItem(key(), JSON.stringify(list)); } catch { /* private mode: until the page is closed */ } };
  put(next); await again();
  if (said) toast(said, { tone: 'ok', undo: async () => { put(was); await again(); toast(tr('Undone.'), { tone: 'ok' }); } });
}
export const viewsHtml = (vs) => (views.length ? `<div class="mx-views" role="group" aria-label="${esc(tr('Saved views'))}"><p class="mx-views-h" aria-hidden="true">${tr('Saved views')}</p>${views.map((v) => `<div class="mx-vw"><button type="button" class="mx-toggle${vs.view === v.id ? ' is-on' : ''}" id="mx-vw-${esc(v.id)}" data-mx-saved="${esc(v.id)}" aria-pressed="${vs.view === v.id}"><span class="mx-it">${esc(v.name)}</span></button><button type="button" class="icon-btn mx-vw-m" id="mx-vm-${esc(v.id)}" data-mx-saved-menu="${esc(v.id)}" aria-haspopup="dialog" aria-label="${esc(tr('Change the view {name}', { name: v.name }))}" title="${esc(tr('Rename, move or remove'))}">${ICON.more}</button></div>`).join('')}</div>` : '');
const nameForm = (value) => `<form class="mx-vf"><label for="mx-vf-n">${tr('Name of the view')}</label><input id="mx-vf-n" name="name" maxlength="60" required autocomplete="off" value="${esc(value)}"><button type="submit" class="btn btn-sm">${tr('Save')}</button></form>`;
const same = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();
function onName(d, go) {
  const f = $('form', d); f.name.focus(); f.name.select();
  f.addEventListener('submit', (e) => { e.preventDefault(); const name = f.name.value.trim(); if (!name) { f.name.focus(); return; } d.close(); go(name); });
}
function saveView(vs, from, again) {
  const d = sheet(tr('Save this view'), `<p class="hint">${tr('Keeps the queue, the filters, the search, the groups and the order. Only for you, in this browser.')}</p>${nameForm(views.find((v) => v.id === vs.view)?.name || '')}`, from, true);
  onName(d, (name) => {
    const old = views.find((v) => same(v.name, name)), v = { id: old?.id || `v${Date.now().toString(36)}`, name, ...snap(vs) };
    vs.view = v.id; lookAt({ group: v.group, sort: v.sort });
    change(old ? views.map((x) => (x === old ? v : x)) : [...views, v], tr(old ? 'The view “{name}” is changed.' : 'The view “{name}” is saved.', { name }), again);
  });
}
function viewMenuOf(v, vs, from, again) {
  const i = views.indexOf(v), item = (k, l, ic) => `<button type="button" class="mxp-o" data-vw="${k}">${ic}<span>${esc(tr(l))}</span></button>`;
  const d = sheet(v.name, `${nameForm(v.name)}${vs.view === v.id ? item('keep', 'Keep what is on the list now', ICON.check) : ''}${i ? item('up', 'Move up', ICON.arrow) : ''}${i < views.length - 1 ? item('down', 'Move down', ICON.arrow) : ''}${item('gone', 'Remove the view', ICON.close)}`, from, true);
  onName(d, (name) => { if (views.some((x) => x !== v && same(x.name, name))) { toast(tr('There is a view with that name already.'), { tone: 'error' }); return; } change(views.map((x) => (x === v ? { ...v, name } : x)), tr('The view is now called “{name}”.', { name }), again); });
  const move = (to) => { const next = views.filter((x) => x !== v); next.splice(to, 0, v); return change(next, '', again); };
  const go = { up: () => move(i - 1), down: () => move(i + 1), keep: () => change(views.map((x) => (x === v ? { ...v, ...snap(vs) } : x)), tr('The view “{name}” is changed.', v), again),
    gone: () => { if (vs.view === v.id) vs.view = ''; return change(views.filter((x) => x !== v), tr('The view “{name}” is removed.', v), again); } };
  $$('[data-vw]', d).forEach((b) => b.addEventListener('click', async () => { d.close(); await go[b.dataset.vw](); ($(`#mx-vm-${CSS.escape(v.id)}`) || $('.mx-side .mx-toggle.is-on'))?.focus({ preventScroll: true }); }));
}
export function bindViews({ app, vs, again }) {
  const of = (id) => views.find((v) => v.id === id);
  $$('[data-mx-saved]', app).forEach((b) => b.addEventListener('click', async () => {
    const v = of(b.dataset.mxSaved); if (!v) return;
    Object.assign(vs, structuredClone({ ...NAMES, ...v.at }), { view: v.id }); lookAt({ group: v.group, sort: v.sort });
    const q = $('#mx-q', app); clearTimeout(q._t); q.value = vs.q; q.blur(); // what was being typed belongs to the list before
    await again(); $(`#mx-vw-${CSS.escape(v.id)}`, app)?.focus({ preventScroll: true });
  }));
  $$('[data-mx-saved-menu]', app).forEach((b) => b.addEventListener('click', () => { const v = of(b.dataset.mxSavedMenu); if (v) viewMenuOf(v, vs, b, again); }));
}
