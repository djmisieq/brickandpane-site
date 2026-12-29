// Many conversations at once in the list of Email (mail as the centre of the CRM, round 1): tick them, then one bar
// closes, puts off, hands over, files, marks read or as spam; the same few actions sit on every row. STAFF ONLY: imported
// by mail.js alone. Nothing new on the server: each action is the one the open conversation has, repeated.
import { store } from './store.js';
import { esc, fmtDay, addWorkingDays, $, $$, toast } from './core.js';
import { tr } from './i18n.js';
import { ICON } from './icons.js';
import { MI } from './mail-compose.js';
import { linker, bindLinkers } from './linker.js';
import { dialog, head, bindClose, keysOff } from './crm-quick.js';
import { markSender, matchFor, OURS } from './mail-rules.js';
import { handOver, wordFor } from './mail-follow.js';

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
const some = (n) => (ts) => Array.from({ length: Math.ceil(ts.length / n) }, (_, i) => ts.slice(i * n, (i + 1) * n)); // one call takes many
// The server takes a hundred emails in one request. Each hundred has its own way back at once: when the second one fails,
// Undo still covers the first (it was changed, and nothing on the screen said so).
const parts = async (list, go) => { for (const x of some(100)(list)) await go(x); };
// One transaction per conversation, including messages outside this page. Undo checks the destination again.
const fileOn = async ([t], p, did) => {
  const prior = await store.fileMailConversation(t.id, p.id);
  did(() => store.fileMailConversation(t.id, p.id, prior));
};
const outside = (t) => (t.sender ? t.sender.from_addr.toLowerCase() : '');
const group = (list, key) => [...list.reduce((m, x) => m.set(key(x), [...(m.get(key(x)) || []), x]), new Map()).values()];
const ACTS = {
  done: {
    can: (t) => rules.canDone(t), why: 'nobody is waiting for an answer there', said: (n) => tr('{n} conversations: no reply needed.', { n }),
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
    run: fileOn,
  },
  // Each on the project the CRM offers it (t.sug, mail-crm.js): a person has seen them on the rows, with the reasons.
  suggested: {
    can: (t) => !!t.sug && !t.projects.length && !t.spam, why: 'no project is suggested there', said: (n) => tr('{n} conversations filed where the CRM suggested.', { n }),
    run: (ts, _, did) => fileOn(ts, ts[0].sug.p, did),
  },
  archive: {
    can: (t) => !t.archived && !t.spam, why: 'in the archive already, or in Spam', said: (n) => tr('{n} conversations archived in the CRM. Nothing moves in Zimbra.', { n }),
    units: some(25), run: (ts, _, did) => parts(ts.flatMap((t) => t.ms.filter((m) => !m.archived_at).map((m) => m.id)), async (ids) => { await store.archiveMail(ids, true); did(() => store.archiveMail(ids, false)); }),
  },
  hide: {
    can: (t) => !t.projects.length && !t.dismissed && !t.spam, why: 'on a project, or hidden already', said: (n) => tr('{n} conversations are not for the CRM: hidden from the queues, still in All email.', { n }),
    units: some(25), run: (ts, _, did) => parts(ts.flatMap((t) => t.ms.filter((m) => !m.dismissed).map((m) => m.id)), async (ids) => { await store.dismissMail(ids, true); did(() => store.dismissMail(ids, false)); }),
  },
  // Who the sender is: a supplier with the whole company, the others by the address.
  kind: {
    can: (t) => !!outside(t) && !OURS.test(outside(t)), why: 'nobody from outside wrote there', said: (n, k) => tr({ supplier: 'Marked as suppliers: the senders of {n} conversations.', client: 'Marked as clients: the senders of {n} conversations.', other: 'Marked as other contacts: the senders of {n} conversations.' }[k], { n }),
    units: (ts, k) => group(ts, (t) => matchFor(outside(t), k)), run: async ([t], k, did) => { did(await markSender(outside(t), k, t.sender.from_name)); },
  },
  read: {
    can: (t) => t.unread, why: 'read already', quiet: true, said: (n) => tr('{n} conversations marked as read.', { n }),
    units: some(25),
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
// The work itself, without a word on the screen: for the bar and the rows, and for the pile (mail-sort.js).
export const fits = (kind, t, arg = null) => ACTS[kind].can(t, arg);
export async function perform(kind, fit, arg = null) {
  const a = ACTS[kind], undo = [], bad = [], why = new Set();
  jobs += 1;
  try {
    await pool((a.units || each)(fit, arg), async (u) => {
      try { await a.run(u, arg, (f) => undo.push(f)); } catch (err) { bad.push(...u); why.add(tr(err.message)); }
      step += u.length; paint();
    });
  } finally { jobs -= 1; }
  return { undo, bad, why: [...why].join(' ').replace(/\.$/, '') };
}
// Runs the ways back; returns those that failed.
export async function takeBack(list) {
  const left = []; jobs += 1;
  try { await pool(list, async (f) => { try { await f(); } catch (err) { console.warn('undo', err?.message || err); left.push(f); } }); } finally { jobs -= 1; }
  return left;
}
// after(arg): once it went through, before the list is drawn again; undone(): once it was taken back.
async function act(kind, list, arg = null, { single = false, after = null, undone = null, word = '' } = {}) {
  const a = ACTS[kind], ts = list.filter((t) => !doing.has(t.id)), fit = ts.filter((t) => a.can(t, arg)), out = ts.length - fit.length;
  if (!ts.length) return;
  if (!fit.length) { toast(tr('Nothing changed: {why}.', { why: tr(a.why) })); return; }
  const at = ctx.shown.findIndex((t) => fit.includes(t));
  steps += fit.length; fit.forEach((t) => doing.add(t.id)); const work = perform(kind, fit, arg); paint();
  const { undo, bad, why } = await work;
  // A word with it (one conversation only): a task for the colleague, taken back together with the rest.
  let told = false, queued = false;
  if (word && !bad.length) {
    try {
      const id = await wordFor(fit[0], word, arg);
      if (id) {
        told = true;
        undo.push(() => store.deleteTask(id));
      } else queued = true;
    } catch (err) {
      toast(`${tr('Your note was not saved. Try again.')} ${tr(err.message)}`, { tone: 'error' });
      await settle(fit, at);
      return;
    }
  }
  // What failed stays ticked, so trying again is one click. A single row leaves my ticks alone.
  if (bad.length && !single) { chosen.clear(); bad.forEach((t) => chosen.add(t.id)); }
  const ok = fit.length - bad.length; if (ok) after?.(arg);
  toast([ok && (told ? tr('{name} answers this email and has your note.', { name: nameOf(arg) }) : a.said(ok, arg)), queued && tr('Your note is waiting to sync.'), out && !a.quiet && tr('Skipped: {n} ({why}).', { n: out, why: tr(a.why) }), bad.length && tr('Not changed: {n} ({why}).', { n: bad.length, why }), bad.length && !single && tr('They are still selected.')].filter(Boolean).join(' '),
    { tone: bad.length ? 'error' : 'ok', undo: !queued && undo.length ? async () => { await back(undo); undone?.(); } : null });
  await settle(fit, at);
}
async function back(list) {
  toast(tr('Undoing…'));
  const left = await takeBack(list);
  toast(left.length ? tr('Not everything could be undone: {n} of {all} changes stayed.', { n: left.length, all: list.length }) : tr('Undone.'), { tone: left.length ? 'error' : 'ok', undo: left.length ? () => back(left) : null });
  await settle([], -1);
}
// The list is read again after the last job; until then its rows stay locked, so nothing is decided on old facts.
async function settle(ts, at) {
  try { if (!jobs) { step = 0; steps = 0; if (here()) await ctx.again(); } } finally { ts.forEach((t) => doing.delete(t.id)); }
  if (!here()) return;
  paint();
  if (at >= 0 && document.activeElement === document.body) { const rows = $$('.mx-row', ctx.app); rows[Math.min(at, rows.length - 1)]?.focus({ preventScroll: true }); }
}
const here = () => !!ctx?.app.isConnected && !!$('[data-mx]', ctx.app);

// ---------- choosing a day, a person, a project ----------
// Beside what was clicked on a computer, from the bottom edge on a phone (as every dialog of the CRM).
export function sheet(title, html, from, wide = false) {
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
    handOver(from, { team: ctx.team, me: ctx.me, one: ts.length === 1, closed: ts.filter(rules.onlyMine).length, of: ts.length, now: ts.length === 1 ? ts[0].assignee : null }, (id, word) => act('owner', ts, id || null, { ...o, word }));
  } else {
    const only = ts.length === 1 ? ts[0].projects : [];
    pickProject(from, (p) => act('project', ts, p, o), only.length === 1 ? only : []);
  }
}
// done({ id, ref }) as soon as one is picked: there is Undo, so no second button to press.
export function pickProject(from, done, exclude = [], title = tr('File on project')) {
  const d = sheet(title, linker({ id: 'mxp-project', label: tr('Project number, name or client'), kinds: ['project'], name: 'project', placeholder: tr('Type a reference, a name or a site…'), exclude }), from, true);
  bindLinkers(d);
  d.addEventListener('linker:pick', (e) => { const { id, label } = e.detail; d.close(); done({ id, ref: label.split(' · ')[0] }); });
  // The list of projects is open from the start here, so one Escape leaves (the picker itself would only close the list).
  d.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); d.close(); } }, true);
  $('[data-linker-input]', d).focus();
}
// What is needed less often: behind "More" on the bar, in the menu of a row on a phone.
const REST = [['archive', 'Archive', MI.done], ['hide', 'Not for the CRM', MI.hide], ['kind:supplier', 'The sender is a supplier', ICON.companies], ['kind:client', 'The sender is a client', MI.person], ['kind:other', 'The sender is another contact', MI.person]];
function more(ts, from) {
  const d = sheet(tr('Selected: {n}', { n: ts.length }), REST.map(([k, l, ic]) => option('data-mxp-do', k, ic, tr(l))).join(''), from);
  $$('[data-mxp-do]', d).forEach((b) => b.addEventListener('click', () => { d.close(); go(b.dataset.mxpDo, ts, from); }));
  $('.mxp-o', d).focus();
}
const go = (kind, ts, from, o) => (kind === 'more' ? more(ts, from) : ['later', 'owner', 'project'].includes(kind) ? choose(kind, ts, from, o) : act(kind.split(':')[0], ts, kind.split(':')[1] || null, o));

// One conversation, from the bar under it or a slide of its row (mail-phone.js).
export const actOn = (kind, t, from, o) => go(kind, [t], from, { single: true, ...o });

// ---------- what is on the screen ----------
const BAR = [['suggested', 'File where suggested', MI.pin], ['done', 'No reply needed', MI.done], ['later', 'Put off…', ICON.clock], ['owner', 'Who answers…', MI.person], ['project', 'Project…', MI.pin], ['read', 'Mark as read', ICON.eye], ['spam', 'Spam', MI.spam], ['more', 'More', ICON.more]];
export const bulkBar = () => `<div class="mx-bulk" role="group" aria-label="${esc(tr('Selected conversations'))}" data-mx-bulkbar hidden>
    <strong class="mx-bulk-n" data-mx-bulk-n></strong><button type="button" class="icon-btn mx-bulk-x" data-mx-bulk-clear aria-label="${esc(tr('Clear the selection'))}" title="${esc(tr('Clear the selection'))} (Esc)">${MI.close}</button>
    <div class="mx-bulk-a">${BAR.map(([k, l, ic]) => `<button type="button" class="btn btn-sm btn-ghost" data-mx-bulk="${k}" ${k === 'more' ? 'aria-haspopup="dialog"' : ''}>${ic}<span>${tr(l)}</span></button>`).join('')}</div>
    <button type="button" class="mx-bulk-same" data-mx-bulk-same hidden></button></div>`;
// filters: what narrows this queue, or how many there are; view: the menu with the groups (mail-frame.js).
export const bulkHead = (n, filters, view) => `<div class="mx-lh">${n ? `<label class="mx-lh-all" title="${esc(tr('Select all'))} (Ctrl A)"><input type="checkbox" data-mx-all><span>${tr('Select all')}</span></label>` : ''}<div class="mx-lh-f">${filters || `<span class="mx-lh-n">${n ? esc(tr('{n} conversations', { n })) : ''}</span>`}</div>
    ${view}${n ? '<button type="button" class="btn btn-sm btn-ghost mx-lh-pick" data-mx-pick></button><span class="visually-hidden" role="status" data-mx-said></span>' : ''}</div>`;
// On a row: the tick in place of the initials, the quick actions over the date (a computer) or "⋯" (a touch screen).
// They join the Tab order only on the row that has the focus: 58 rows must not mean 300 stops.
const quick = (t, me) => [rules.canDone(t) && ['done', 'No reply needed', MI.done], ACTS.later.can(t) && ['later', 'Put off…', ICON.clock], !t.spam && me && (t.assignee === me ? ['owner', 'Who answers…', MI.person] : ['me', 'Take it', MI.person]), !t.spam && ['project', t.projects.length ? 'Move to project' : 'File on project', MI.pin]].filter(Boolean);
const aboutOf = (t) => [t.people.join(', '), t.subject || tr('(no subject)')].join(': ');
// The buttons of a row are made when the pointer or the keyboard comes to it: in 180 rows they were a third of the page.
function fill(li) {
  const box = li && $('.mx-quick', li), t = box && !box.childElementCount && ctx.shown.find((x) => x.id === li.dataset.li); if (!t) return;
  box.innerHTML = quick(t, ctx.me?.id).map(([k, l, ic]) => `<button type="button" class="mx-q" tabindex="-1" data-mx-quick="${k}" aria-label="${esc(`${tr(l)} ${aboutOf(t)}`)}" title="${esc(tr(l))}">${ic}</button>`).join('');
}
export const bulkRow = (t) => {
  const about = aboutOf(t);
  return `<span class="mx-ck"><input type="checkbox" tabindex="-1" data-mx-ck aria-label="${esc(tr('Select {about}', { about }))}"><span aria-hidden="true">${ICON.check}</span></span>
    <span class="mx-quick"></span>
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
  const ticked = shown.filter((t) => chosen.has(t.id)), theirs = sameSender(ticked), same = $('[data-mx-bulk-same]', bar), offered = ticked.filter((t) => fits('suggested', t)).length;
  $('[data-mx-bulk="suggested"]', bar).hidden = !offered; if (offered) $('[data-mx-bulk="suggested"] span', bar).textContent = tr('File where suggested ({n})', { n: offered });
  same.hidden = !theirs.length; if (theirs.length) same.textContent = tr(new Set(ticked.map(outside)).size > 1 ? 'Add {n} more from these senders' : 'Add {n} more from this sender', { n: theirs.length });
  if (!all) return;
  all.checked = n > 0 && n === shown.length; all.indeterminate = n > 0 && n < shown.length;
  // A group: all of it, a part, none; a folded one shows here that some of it is ticked.
  $$('[data-mx-gck]', app).forEach((b) => { const ts = groupOf(b), on = ts.filter((t) => chosen.has(t.id)).length; b.checked = on > 0 && on === ts.length; b.indeterminate = on > 0 && on < ts.length; b.closest('.mx-gh').classList.toggle('is-picked', on > 0); });
  const pick = $('[data-mx-pick]', app), said = $('[data-mx-said]', app), text = n ? tr('Selected: {n}', { n }) : '';
  pick.textContent = tr(picking ? 'Cancel' : 'Select'); pick.setAttribute('aria-pressed', String(picking));
  if (said.textContent !== text) said.textContent = text;
}
// The rest of what the senders of these conversations wrote, on the list in front of me.
const sameSender = (ts) => { const who = new Set(ts.map(outside).filter(Boolean)); return who.size ? ctx.shown.filter((t) => !chosen.has(t.id) && who.has(outside(t))) : []; };
const takeSame = (ts) => { ts.forEach((t) => chosen.add(t.id)); sameSender(ts).forEach((t) => chosen.add(t.id)); paint(); };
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
  $('[data-mx-bulk-same]', app).addEventListener('click', (e) => { takeSame(picked()); if (e.currentTarget.hidden) $('[data-mx-bulk-clear]', app).focus({ preventScroll: true }); });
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
      else if (b.dataset.mxQuick === 'suggested') act('suggested', one(id), null, { single: true });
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
    const on = el?.closest('.mx-li'); fill(on);
    $$('.mx-li [tabindex="0"]', list).forEach((x) => { if (!on?.contains(x)) x.tabIndex = -1; });
    $$('.mx-li.is-keys', list).forEach((x) => { if (x !== on) x.classList.remove('is-keys'); });
    if (on) { $$('[tabindex="-1"]', on).forEach((x) => { x.tabIndex = 0; }); on.classList.toggle('is-keys', el.matches(':focus-visible')); }
  };
  list.addEventListener('pointerover', (e) => { if (e.pointerType !== 'touch') fill(e.target.closest('.mx-li')); });
  fill($('.mx-li:hover', list)); // the list was drawn again under a pointer that did not move
  list.addEventListener('focusin', (e) => keys(e.target));
  list.addEventListener('focusout', (e) => { if (e.relatedTarget && !list.contains(e.relatedTarget)) keys(null); });
  if (list.contains(document.activeElement)) keys(document.activeElement);
  list.addEventListener('keydown', (e) => {
    const li = e.target.closest('.mx-li'); if (!li) return;
    if (e.key.toLowerCase() === 'a' && (e.ctrlKey || e.metaKey) && !e.altKey) { e.preventDefault(); c.shown.forEach((t) => chosen.add(t.id)); paint(); }
    if (e.key === 'X' && e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey && !keysOff()) { e.preventDefault(); e.stopPropagation(); anchor = li.dataset.li; takeSame(one(li.dataset.li)); }
    // Shift with an arrow takes the next row in too; mail.js moves the focus.
    if (e.shiftKey && ['ArrowDown', 'ArrowUp'].includes(e.key)) { const lis = $$('.mx-li', app), next = lis[lis.indexOf(li) + (e.key === 'ArrowDown' ? 1 : -1)]; [li, next].filter(Boolean).forEach((x) => chosen.add(x.dataset.li)); anchor ??= li.dataset.li; paint(); }
  }, true);
  if (held?.li) { const li = $(`.mx-li[data-li="${CSS.escape(held.li)}"]`, app); fill(li); li?.classList.add('is-keys'); } // a hidden button takes no focus
  if (held) { const root = held.li ? $(`.mx-li[data-li="${CSS.escape(held.li)}"]`, app) : app, el = root && $(held.q, root); (el || (held.li && root && $('.mx-row', root)))?.focus({ preventScroll: true }); held = null; }
}
// On a touch screen nothing hovers: the same actions, and the way into ticking, behind "⋯".
function rowMenu(t, from) {
  const items = [...quick(t, ctx.me?.id), !t.spam && t.assignee !== ctx.me?.id && ['owner', 'Who answers…', MI.person], t.unread && ['read', 'Mark as read', ICON.eye], rules.canSpam(t) && ['spam', 'Spam', MI.spam], ...REST.filter(([k]) => (k === 'hide' || k === 'archive') && fits(k, t)), ['pick', 'Select', ICON.check], sameSender([t]).length && ['same', 'Select everything from this sender', ICON.check]].filter(Boolean);
  const d = sheet(t.subject || tr('(no subject)'), `${items.map(([k, l, ic]) => option('data-mxp-do', k, ic, tr(l))).join('')}<p class="hint mp-hint">${tr('Quicker: slide the row right when no reply is needed, left to put it off.')}</p>`, from);
  $$('[data-mxp-do]', d).forEach((b) => b.addEventListener('click', () => {
    const k = b.dataset.mxpDo; d.close();
    if (k === 'pick') { picking = true; set(t.id, true); } else if (k === 'same') { picking = true; takeSame([t]); } else if (k === 'me') act('owner', [t], ctx.me?.id, { single: true }); else go(k, [t], from, { single: true });
  }));
  $('.mxp-o', d).focus();
}
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || e.defaultPrevented || !(chosen.size || picking) || !here()) return;
  if (document.querySelector('dialog[open]') || document.body.classList.contains('mx-compose-open') || e.target.closest?.('input:not([type=checkbox]), textarea, select')) return;
  if ([...chosen].some((id) => doing.has(id))) return;
  e.preventDefault(); clear();
});
// T and H on the row the keyboard is on, or on everything ticked (crm-quick.js mailKey).
document.addEventListener('mx:key', ({ detail: { k, id } }) => {
  if (!here()) return;
  const ts = ctx.shown.filter((t) => (id ? t.id === id : chosen.has(t.id))), from = id ? $(`.mx-li[data-li="${CSS.escape(id)}"] .mx-row`, ctx.app) : $('[data-mx-bulk="owner"]', ctx.app);
  if (!ts.length || ts.some((t) => doing.has(t.id))) return;
  if (k === 't') { if (ctx.me) act('owner', ts, ctx.me.id, { single: !!id }); } else choose('owner', ts, from, { single: !!id });
});
addEventListener('hashchange', () => { if (!/^#\/mail(?![\w-])/.test(location.hash)) { chosen.clear(); picking = false; anchor = null; } });
