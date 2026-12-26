// Many conversations at once in the list of Email (mail as the centre of the CRM, round 1): tick them, then one bar
// closes, puts off, hands over, files, marks read or as spam; the same few actions sit on every row. STAFF ONLY: imported
// by mail.js alone. Nothing new on the server: each action is the one the open conversation has, repeated.
import { store } from './store.js';
import { esc, fmtDay, addWorkingDays, $, $$, toast } from './core.js';
import { tr } from './i18n.js';
import { ICON } from './icons.js';
import { MI } from './mail-compose.js';
import { linker, bindLinkers } from './linker.js';
import { dialog, head, bindClose } from './crm-quick.js';

let ctx = null; // the list on the screen: { app, shown, me, team, again }
let rules = null; // what may be done with a conversation, from mail.js: { canDone, toClose, canSpam }
export const bulkRules = (r) => { rules = r; };
const chosen = new Set(); // the ticked conversations, by id
let filters = null, picking = false, anchor = null; // the queue they belong to; the select mode of a touch screen; where Shift starts
const doing = new Set(); // being changed now: a second click does nothing
let jobs = 0, step = 0, steps = 0;
export const bulkBusy = () => jobs > 0; // the list is drawn once, after the last change

// ---------- the actions ----------
// can: may it be done here (as in the open conversation today); run(ts, arg, did): did() takes the way back of every step
// that went through, so Undo is right also when the rest failed.
const each = (ts) => ts.map((t) => [t]);
const group = (list, key) => [...list.reduce((m, x) => m.set(key(x), [...(m.get(key(x)) || []), x]), new Map()).values()];
const ACTS = {
  done: {
    can: (t) => rules.canDone(t), why: 'nobody is waiting for an answer there', said: (n) => tr('{n} conversations closed: no reply needed.', { n }),
    run: async ([t], _, did) => { for (const m of rules.toClose(t)) { await store.markMailHandled(m.id, true); did(() => store.markMailHandled(m.id, false)); } },
  },
  later: {
    can: (t, until) => !!t.tid && (until === null ? !!t.snoozed : t.waiting || !!t.snoozed), why: 'nobody is waiting for an answer there',
    said: (n, until) => (until ? tr('{n} conversations put off until {date}.', { n, date: fmtDay(until) }) : tr('{n} conversations back on the list.', { n })),
    run: async ([t], until, did) => { const was = t.snoozed || null; await store.snoozeMail(t.tid, until); did(() => store.snoozeMail(t.tid, was)); },
  },
  // The newest email carries who answers (0061). Only that one is given to the person, so they hear once about a
  // conversation, not once per email; an older email in somebody else's name lets go of it.
  owner: {
    can: (t) => !t.spam, why: 'in Spam',
    said: (n, to) => (!to ? tr('{n} conversations: nobody answers them now.', { n }) : to === ctx.me?.id ? tr('{n} conversations are yours to answer.', { n }) : tr('{name} answers {n} conversations now and has been told.', { n, name: nameOf(to) })),
    run: async ([t], to, did) => {
      if ((t.assignee || null) === to) return;
      const last = t.last, was = last.assignee_id || null, old = t.ms.filter((m) => m !== last && m.assignee_id && m.assignee_id !== to);
      if (was !== to) { await store.setMailAssignee([last.id], to); did(() => store.setMailAssignee([last.id], was)); }
      if (old.length) { await store.setMailAssignee(old.map((m) => m.id), null); group(old, (m) => m.assignee_id).forEach((ms) => did(() => store.setMailAssignee(ms.map((m) => m.id), ms[0].assignee_id))); }
    },
  },
  // Back means exactly as it was: filed by hand on another project, matched by the address, or unpinned.
  project: {
    can: (t) => !t.spam, why: 'in Spam', said: (n, p) => tr('{n} conversations filed on {ref}.', { n, ref: p.ref }),
    run: async ([t], p, did) => {
      for (const m of t.ms) {
        const was = m.manual_project || m.project_id || null; if (was === p.id) continue;
        await store.assignMail(m.id, p.id);
        did(() => (!was && m.auto_off ? store.unpinMail([m.id]) : store.assignMail(m.id, was)));
      }
    },
  },
  read: {
    can: (t) => t.unread, why: 'read already', quiet: true, said: (n) => tr('{n} conversations marked as read.', { n }),
    units: (ts) => Array.from({ length: Math.ceil(ts.length / 25) }, (_, i) => ts.slice(i * 25, (i + 1) * 25)), // one call takes many
    run: async (ts, _, did) => { const ids = ts.flatMap((t) => t.ms.filter((m) => m.unread).map((m) => m.id)); await store.markMailRead(ids, true); did(() => store.markMailRead(ids, false)); },
  },
  // Spam goes by the sender: two conversations of one sender are one step.
  spam: {
    can: (t) => rules.canSpam(t), why: 'on a project, a supplier, or we have written to them', said: (n) => tr('{n} conversations moved to Spam, with every other email from their senders.', { n }),
    units: (ts) => group(ts, (t) => t.sender.from_addr.toLowerCase()),
    run: async ([t], _, did) => { await store.markSpam(t.sender.id); did(() => store.notSpam(t.sender.from_addr)); },
  },
};
const nameOf = (id) => ctx.team.find((u) => u.id === id)?.full_name || '';

// Four at a time: quick, and the server is not flooded.
const pool = (list, go) => { let next = 0; return Promise.all(Array.from({ length: Math.min(4, list.length) }, async () => { while (next < list.length) await go(list[next++]); })); };
async function act(kind, list, arg = null, { single = false } = {}) {
  const a = ACTS[kind], ts = list.filter((t) => !doing.has(t.id)), fit = ts.filter((t) => a.can(t, arg)), out = ts.length - fit.length;
  if (!ts.length) return;
  if (!fit.length) { toast(tr('Nothing changed: {why}.', { why: tr(a.why) })); return; }
  const undo = [], bad = [], why = new Set(), at = ctx.shown.findIndex((t) => fit.includes(t));
  jobs += 1; steps += fit.length; fit.forEach((t) => doing.add(t.id)); paint();
  await pool((a.units || each)(fit), async (u) => {
    try { await a.run(u, arg, (f) => undo.push(f)); } catch (err) { bad.push(...u); why.add(tr(err.message)); }
    step += u.length; paint();
  });
  // What failed stays ticked, so trying again is one click. A single row leaves my ticks alone.
  if (bad.length && !single) { chosen.clear(); bad.forEach((t) => chosen.add(t.id)); }
  const ok = fit.length - bad.length;
  toast([ok && a.said(ok, arg), out && !a.quiet && tr('Skipped: {n} ({why}).', { n: out, why: tr(a.why) }), bad.length && tr('Not changed: {n} ({why}).', { n: bad.length, why: [...why].join(' ').replace(/\.$/, '') }), bad.length && !single && tr('They are still selected.')].filter(Boolean).join(' '),
    { tone: bad.length ? 'error' : 'ok', undo: undo.length ? () => back(undo) : null });
  await settle(fit, at);
}
async function back(list) {
  const left = []; jobs += 1; toast(tr('Undoing…'));
  await pool(list, async (f) => { try { await f(); } catch (err) { console.warn('undo', err?.message || err); left.push(f); } });
  toast(left.length ? tr('Not everything could be undone: {n} of {all} changes stayed.', { n: left.length, all: list.length }) : tr('Undone: everything is as it was.'), { tone: left.length ? 'error' : 'ok', undo: left.length ? () => back(left) : null });
  await settle([], -1);
}
// The list is read again after the last job; until then its rows stay locked, so nothing is decided on old facts.
async function settle(ts, at) {
  jobs -= 1;
  try { if (!jobs) { step = 0; steps = 0; if (here()) await ctx.again(); } } finally { ts.forEach((t) => doing.delete(t.id)); }
  if (!here()) return;
  paint();
  if (at >= 0 && document.activeElement === document.body && matchMedia('(hover:hover)').matches) { const rows = $$('.mx-row', ctx.app); rows[Math.min(at, rows.length - 1)]?.focus({ preventScroll: true }); }
}
const here = () => !!ctx?.app.isConnected && !!$('[data-mx]', ctx.app);

// ---------- choosing a day, a person, a project ----------
// Beside what was clicked on a computer, from the bottom edge on a phone (as every dialog of the CRM).
function sheet(title, html, from, wide = false) {
  const d = dialog(`mxp${wide ? ' is-wide' : ''}`, `${head(esc(title))}<div class="qd-body mxp-b">${html}</div>`), r = from?.getBoundingClientRect();
  bindClose(d);
  if (r?.width && !matchMedia('(max-width:767px)').matches) {
    const up = r.top > innerHeight / 2;
    d.classList.add('is-by');
    Object.assign(d.style, { margin: '0', right: 'auto', left: `${Math.max(12, Math.min(r.left, innerWidth - d.offsetWidth - 12))}px`, top: up ? 'auto' : `${r.bottom + 6}px`, bottom: up ? `${innerHeight - r.top + 6}px` : 'auto', maxHeight: `${(up ? r.top : innerHeight - r.bottom) - 18}px` });
  }
  return d;
}
const option = (attr, v, icon, text) => `<button type="button" class="mxp-o" ${attr}="${esc(v)}">${icon}<span>${esc(text)}</span></button>`;
function choose(kind, ts, from, o) {
  if (!ts.some((t) => ACTS[kind].can(t))) { act(kind, ts); return; } // says why not
  if (kind === 'later') {
    const day = (n) => addWorkingDays(new Date(), n), snoozed = ts.some((t) => t.snoozed);
    const d = sheet(tr('Put off until'), `${[1, 3, 5].map((n) => option('data-mxp-day', n, ICON.clock, n === 5 ? `${tr('In a week')} · ${fmtDay(day(n))}` : fmtDay(day(n)))).join('')}${snoozed ? option('data-mxp-day', 0, MI.undo, tr('Bring it back now')) : ''}
      <form class="mxp-on"><label for="mxp-on">${tr('Or on')}</label><input type="date" id="mxp-on" name="on" required min="${day(1).slice(0, 10)}"><button type="submit" class="btn btn-sm">${tr('OK')}</button></form>`, from);
    const go = (x) => { d.close(); if (x) x.setHours(8, 0, 0, 0); act('later', ts, x ? x.toISOString() : null, o); };
    $$('[data-mxp-day]', d).forEach((b) => b.addEventListener('click', () => go(+b.dataset.mxpDay ? new Date(day(+b.dataset.mxpDay)) : null)));
    $('form', d).addEventListener('submit', (e) => { e.preventDefault(); go(new Date(`${e.target.on.value}T08:00`)); });
    $('.mxp-o', d).focus();
  } else if (kind === 'owner') {
    const people = [...ctx.team].sort((a, b) => (b.id === ctx.me?.id) - (a.id === ctx.me?.id));
    const d = sheet(tr('Who answers'), `${people.map((u) => option('data-mxp-who', u.id, MI.person, `${u.full_name || u.email}${u.id === ctx.me?.id ? ` (${tr('me')})` : ''}`)).join('')}${option('data-mxp-who', '', MI.hide, tr('Nobody yet'))}`, from);
    $$('[data-mxp-who]', d).forEach((b) => b.addEventListener('click', () => { d.close(); act('owner', ts, b.dataset.mxpWho || null, o); }));
    $('.mxp-o', d).focus();
  } else {
    const only = ts.length === 1 ? ts[0].projects : [];
    const d = sheet(tr('File on project'), linker({ id: 'mxp-project', label: tr('Project number, name or client'), kinds: ['project'], name: 'project', placeholder: tr('Type a reference, a name or a site…'), exclude: only.length === 1 ? only : [] }), from, true);
    bindLinkers(d);
    // A pick files at once: there is Undo, so no second button to press.
    d.addEventListener('linker:pick', (e) => { const { id, label } = e.detail; d.close(); act('project', ts, { id, ref: label.split(' · ')[0] }, o); });
    // The list of projects is open from the start here, so one Escape leaves (the picker itself would only close the list).
    d.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); d.close(); } }, true);
    $('[data-linker-input]', d).focus();
  }
}
const go = (kind, ts, from, o) => (['later', 'owner', 'project'].includes(kind) ? choose(kind, ts, from, o) : act(kind, ts, null, o));

// ---------- what is on the screen ----------
const BAR = [['done', 'No reply needed', MI.done], ['later', 'Put off…', ICON.clock], ['owner', 'Assign…', MI.person], ['project', 'Project…', MI.pin], ['read', 'Mark as read', ICON.eye], ['spam', 'Spam', MI.spam]];
export const bulkBar = () => `<div class="mx-bulk" role="group" aria-label="${esc(tr('Selected conversations'))}" data-mx-bulkbar hidden>
    <strong class="mx-bulk-n" data-mx-bulk-n></strong><button type="button" class="icon-btn mx-bulk-x" data-mx-bulk-clear aria-label="${esc(tr('Clear the selection'))}" title="${esc(tr('Clear the selection'))} (Esc)">${MI.close}</button>
    <div class="mx-bulk-a">${BAR.map(([k, l, ic]) => `<button type="button" class="btn btn-sm btn-ghost" data-mx-bulk="${k}">${ic}<span>${tr(l)}</span></button>`).join('')}</div></div>`;
// filters: what narrows this queue, or how many there are; view: the menu with the groups (mail-frame.js).
export const bulkHead = (n, filters, view) => `<div class="mx-lh">${n ? `<label class="mx-lh-all" title="${esc(tr('Select all'))} (Ctrl A)"><input type="checkbox" data-mx-all><span>${tr('Select all')}</span></label>` : ''}<div class="mx-lh-f">${filters || `<span class="mx-lh-n">${n ? esc(tr('{n} conversations', { n })) : ''}</span>`}</div>
    ${view}${n ? '<button type="button" class="btn btn-sm btn-ghost mx-lh-pick" data-mx-pick></button><span class="visually-hidden" role="status" data-mx-said></span>' : ''}</div>`;
// On a row: the tick in place of the initials, the quick actions over the date (a computer) or "⋯" (a touch screen).
// They join the Tab order only on the row that has the focus: 58 rows must not mean 300 stops.
const quick = (t, me) => [rules.canDone(t) && ['done', 'No reply needed', MI.done], ACTS.later.can(t) && ['later', 'Put off…', ICON.clock], !t.spam && me && t.assignee !== me && ['me', 'Assign to me', MI.person], !t.spam && ['project', t.projects.length ? 'Move to project' : 'Pin to project', MI.pin]].filter(Boolean);
export const bulkRow = (t, me) => {
  const about = [t.people.join(', '), t.subject || tr('(no subject)')].join(': ');
  return `<span class="mx-ck"><input type="checkbox" tabindex="-1" data-mx-ck aria-label="${esc(tr('Select {about}', { about }))}"><span aria-hidden="true">${ICON.check}</span></span>
    <span class="mx-quick">${quick(t, me).map(([k, l, ic]) => `<button type="button" class="mx-q" tabindex="-1" data-mx-quick="${k}" aria-label="${esc(`${tr(l)} ${about}`)}" title="${esc(tr(l))}">${ic}</button>`).join('')}</span>
    <button type="button" class="mx-q mx-rm" tabindex="-1" data-mx-rowmenu aria-haspopup="dialog" aria-label="${esc(tr('Actions for {about}', { about }))}">${ICON.more}</button>`;
};
function paint() {
  if (!here()) return;
  const { app, shown } = ctx, n = chosen.size, busy = [...chosen].some((id) => doing.has(id)), bar = $('[data-mx-bulkbar]', app), all = $('[data-mx-all]', app);
  $('[data-mx]', app).classList.toggle('is-ticking', picking || n > 0);
  $('[data-mx]', app).classList.toggle('is-tapping', picking);
  $$('.mx-li', app).forEach((li) => { const on = chosen.has(li.dataset.li); li.classList.toggle('is-picked', on); li.classList.toggle('is-doing', doing.has(li.dataset.li)); $('[data-mx-ck]', li).checked = on; });
  bar.hidden = !n; bar.setAttribute('aria-busy', String(busy));
  $('[data-mx-bulk-n]', bar).textContent = busy ? tr('Working: {i} of {n}…', { i: step, n: steps }) : tr('Selected: {n}', { n });
  $$('button', bar).forEach((b) => { b.disabled = busy; });
  if (!all) return;
  all.checked = n > 0 && n === shown.length; all.indeterminate = n > 0 && n < shown.length;
  // A group: all of it, a part, none; a folded one shows here that some of it is ticked.
  $$('[data-mx-gck]', app).forEach((b) => { const ts = groupOf(b), on = ts.filter((t) => chosen.has(t.id)).length; b.checked = on > 0 && on === ts.length; b.indeterminate = on > 0 && on < ts.length; b.closest('.mx-gh').classList.toggle('is-picked', on > 0); });
  const pick = $('[data-mx-pick]', app), said = $('[data-mx-said]', app), text = n ? tr('Selected: {n}', { n }) : '';
  pick.textContent = tr(picking ? 'Cancel' : 'Select'); pick.setAttribute('aria-pressed', String(picking));
  if (said.textContent !== text) said.textContent = text;
}
const groupOf = (b) => ctx.groups.find((g) => g.key === b.dataset.mxGck)?.items || [];
function clear() { chosen.clear(); picking = false; anchor = null; paint(); }
const set = (id, on) => { if (on) chosen.add(id); else chosen.delete(id); anchor = id; paint(); };
// From the last ticked row (or the open conversation) to this one.
function range(id, on = true) {
  const ids = $$('.mx-li', ctx.app).map((li) => li.dataset.li), to = ids.indexOf(id), // what is in sight: not the folded groups
    a = [anchor, $('.mx-row.is-sel', ctx.app)?.dataset.thread].map((x) => ids.indexOf(x)).find((i) => i >= 0) ?? to;
  ids.slice(Math.min(a, to), Math.max(a, to) + 1).forEach((x) => { if (on) chosen.add(x); else chosen.delete(x); });
  anchor = ids[a]; paint();
}

// Before a redraw: another queue, filter or search starts with nothing ticked; a refresh keeps the ticks of the
// conversations still on the list (an older email read in makes the same conversation start with another one).
let held = null;
export function bulkSync(key, shown) {
  if (key !== filters) { chosen.clear(); picking = false; anchor = null; filters = key; }
  const on = shown.filter((t) => t.ms.some((m) => chosen.has(m.id)));
  chosen.clear(); on.forEach((t) => chosen.add(t.id));
  // The keyboard stays on the tick, the row's button or the bar, as mail.js does for the row itself.
  const f = document.activeElement?.closest?.('.mx-li :is(input, button), .mx-lh :is(input, button), .mx-gh input, .mx-bulk button'), name = f?.getAttributeNames().find((x) => x.startsWith('data-mx-'));
  held = f && { li: f.closest('.mx-li')?.dataset.li, q: `[${name}="${CSS.escape(f.getAttribute(name))}"]` };
}
export function bulkBind(c) {
  ctx = c;
  const { app } = c, list = $('.mx-rows', app), one = (id) => c.shown.filter((t) => t.id === id), picked = () => c.shown.filter((t) => chosen.has(t.id));
  $$('[data-mx-bulk]', app).forEach((b) => b.addEventListener('click', () => go(b.dataset.mxBulk, picked(), b)));
  $('[data-mx-bulk-clear]', app).addEventListener('click', () => { clear(); $('.mx-row', app)?.focus({ preventScroll: true }); });
  paint();
  if (!list) return;
  $('[data-mx-all]', app).addEventListener('change', (e) => { const on = e.target.checked; chosen.clear(); if (on) c.shown.forEach((t) => chosen.add(t.id)); paint(); });
  $('[data-mx-pick]', app).addEventListener('click', () => { if (picking) clear(); else { picking = true; paint(); } });
  $$('[data-mx-gck]', app).forEach((b) => b.addEventListener('change', () => { groupOf(b).forEach((t) => { if (b.checked) chosen.add(t.id); else chosen.delete(t.id); }); anchor = null; paint(); }));
  // A press with Shift would select the text between the rows.
  list.addEventListener('mousedown', (e) => { if (e.shiftKey) e.preventDefault(); });
  list.addEventListener('click', (e) => {
    const li = e.target.closest('.mx-li'), id = li?.dataset.li, b = e.target.closest('button'), tick = e.target.closest('[data-mx-ck]');
    if (!li) return;
    const row = $('.mx-row', li);
    if (tick) {
      if (e.shiftKey) range(id, tick.checked); else set(id, tick.checked);
      if (e.detail) row.focus({ preventScroll: true }); // after a mouse the keys work on the row: J, K, X, E
    } else if (b) {
      if (e.detail > 1) return; // the second half of a double click would hit the next conversation, just moved up here
      if (b.hasAttribute('data-mx-rowmenu')) rowMenu(one(id)[0], b);
      else if (b.dataset.mxQuick === 'me') act('owner', one(id), c.me?.id, { single: true });
      else go(b.dataset.mxQuick, one(id), b, { single: true });
    } else if (picking || e.shiftKey || e.ctrlKey || e.metaKey) {
      e.preventDefault(); e.stopPropagation(); // the row would open, or open in a new tab
      if (e.shiftKey) range(id); else set(id, !chosen.has(id));
      row.focus({ preventScroll: true });
    }
  }, true);
  // The row with the keyboard on it shows its buttons and lets Tab into them.
  const keys = (el) => {
    const on = el?.closest('.mx-li');
    $$('.mx-li [tabindex="0"]', list).forEach((x) => { if (!on?.contains(x)) x.tabIndex = -1; });
    $$('.mx-li.is-keys', list).forEach((x) => { if (x !== on) x.classList.remove('is-keys'); });
    if (on) { $$('[tabindex="-1"]', on).forEach((x) => { x.tabIndex = 0; }); on.classList.toggle('is-keys', el.matches(':focus-visible')); }
  };
  list.addEventListener('focusin', (e) => keys(e.target));
  list.addEventListener('focusout', (e) => { if (e.relatedTarget && !list.contains(e.relatedTarget)) keys(null); });
  if (list.contains(document.activeElement)) keys(document.activeElement);
  list.addEventListener('keydown', (e) => {
    const li = e.target.closest('.mx-li'); if (!li) return;
    if (e.key.toLowerCase() === 'a' && (e.ctrlKey || e.metaKey) && !e.altKey) { e.preventDefault(); c.shown.forEach((t) => chosen.add(t.id)); paint(); }
    // Shift with an arrow takes the next row in too; mail.js moves the focus.
    if (e.shiftKey && ['ArrowDown', 'ArrowUp'].includes(e.key)) { const lis = $$('.mx-li', app), next = lis[lis.indexOf(li) + (e.key === 'ArrowDown' ? 1 : -1)]; [li, next].filter(Boolean).forEach((x) => chosen.add(x.dataset.li)); anchor ??= li.dataset.li; paint(); }
  }, true);
  if (held?.li) $(`.mx-li[data-li="${CSS.escape(held.li)}"]`, app)?.classList.add('is-keys'); // a hidden button takes no focus
  if (held) { const root = held.li ? $(`.mx-li[data-li="${CSS.escape(held.li)}"]`, app) : app, el = root && $(held.q, root); (el || (held.li && root && $('.mx-row', root)))?.focus({ preventScroll: true }); held = null; }
}
// On a touch screen nothing hovers: the same actions, and the way into ticking, behind "⋯".
function rowMenu(t, from) {
  const items = [...quick(t, ctx.me?.id), t.unread && ['read', 'Mark as read', ICON.eye], rules.canSpam(t) && ['spam', 'Spam', MI.spam], ['pick', 'Select', ICON.check]].filter(Boolean);
  const d = sheet(t.subject || tr('(no subject)'), items.map(([k, l, ic]) => option('data-mxp-do', k, ic, tr(l))).join(''), from);
  $$('[data-mxp-do]', d).forEach((b) => b.addEventListener('click', () => {
    const k = b.dataset.mxpDo; d.close();
    if (k === 'pick') { picking = true; set(t.id, true); } else if (k === 'me') act('owner', [t], ctx.me?.id, { single: true }); else go(k, [t], from, { single: true });
  }));
  $('.mxp-o', d).focus();
}
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || e.defaultPrevented || !(chosen.size || picking) || !here()) return;
  if (document.querySelector('dialog[open]') || document.body.classList.contains('mx-compose-open') || e.target.closest?.('input:not([type=checkbox]), textarea, select')) return;
  if ([...chosen].some((id) => doing.has(id))) return;
  e.preventDefault(); clear();
});
addEventListener('hashchange', () => { if (!/^#\/mail(?![\w-])/.test(location.hash)) { chosen.clear(); picking = false; anchor = null; } });
