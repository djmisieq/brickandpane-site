// What comes of an email (10 rounds of the mail, round 4, 26.12.2026): giving it to a colleague with a word, a task, a
// survey or a delivery in the calendar, and the tasks made from it, shown over it. STAFF ONLY, like mail.js.
// A task remembers its email by a mark in its note (mailOf in tasks.js), so no new column was needed. Rules and a
// person's click only: the days found in the text are offered, and nothing is told to the client.
import { store } from './store.js';
import { esc, fmtDate, fmtDay, addWorkingDays, $, $$, toast } from './core.js';
import { tr } from './i18n.js';
import { ICON } from './icons.js';
import { invalid } from './flows.js';
import { MI } from './mail-compose.js';
import { BOOKING_KINDS } from './project.js';
import { taskTitle, taskLate, taskNote, tickTask, nextWorkday, isoDay, mailOf, isWord, withMail } from './tasks.js';
import { sheet, pickProject } from './mail-bulk.js';
import { undoing } from './mail-next.js';

const failed = (err) => toast(tr(err.message), { tone: 'error' });
export const undoOf = (run) => undoing()(run);
const bare = (s) => String(s || '').replace(/^\s*((re|fwd?|odp|pd)\s*:\s*)+/i, '').trim();
// The email a task is about: the last one that came in, else our own last.
const mainOf = (t) => [...t.ms].reverse().find((m) => m.direction === 'in') || t.last;
export const titleOf = (t) => [t.party, bare(t.subject)].filter(Boolean).join(': ').slice(0, 300);
export const noteOf = (t) => { const m = mainOf(t); return withMail(tr('From the email of {date}, {who}: “{subject}”', { date: fmtDate(m.sent_at, true), who: m.from_name || m.from_addr, subject: m.subject || '' }), m.id); };
const opt = (v, l, on) => `<option value="${esc(v)}" ${on ? 'selected' : ''}>${esc(l)}</option>`;
const people = (team, sel, none = '') => `${none ? opt('', none, !sel) : ''}${team.map((u) => opt(u.id, u.full_name || u.email, u.id === sel)).join('')}`;
const fitting = (t, o) => t.projects.map((id) => o.projects.find((p) => p.id === id)).filter(Boolean);
const projectField = (ps, none) => (ps.length > 1 ? `<label for="mf-project">${tr('Project')}</label><select id="mf-project" name="project">${opt('', none, true)}${ps.map((p) => opt(p.id, `${p.ref} · ${p.name}`)).join('')}</select>` : ps.length ? `<p class="note mf-on">${esc(`${ps[0].ref} · ${ps[0].name}`)}</p>` : '');

// ---------- a colleague answers, with a word from me ----------
// The word is a task for them with the email on it, for today: it stands over the email and in their My work.
export const wordFor = (t, text, to) => store.addTask({ title: tr('Answer {who}', { who: titleOf(t) }).slice(0, 300), note: withMail(text, mainOf(t).id, true), due_on: isoDay(0), assignee_id: to, project_id: t.projects.length === 1 ? t.projects[0] : null });
// one: a single conversation, so a word can go with it. done(id, note) is called with '' for nobody.
// closed: how many of them a colleague could not open (my own mailbox, no project): said before, not found out after.
export const closedSay = (n, of) => (!n ? '' : `<p class="mf-shut">${esc(of > 1 ? tr('{n} of these are only in your own mailbox and on no project: a colleague cannot open them. File them on a project first.', { n }) : tr('Only in your own mailbox and on no project: a colleague cannot open it. File it on a project first.'))}</p>`);
export function handOver(from, { team, me, one, now, closed = 0, of = 1 }, done) {
  const list = [...team].sort((a, b) => (a.id === me?.id) - (b.id === me?.id)), word = one && !!store.addTask;
  const face = (u) => `<button type="button" class="mxp-o" data-mxp-who="${esc(u.id)}" ${u.id === now ? 'aria-current="true"' : ''}>${MI.person}<span>${esc(u.full_name || u.email)}${u.id === me?.id ? ` (${tr('me')})` : ''}</span>${u.id === now ? ICON.check : ''}</button>`;
  const d = sheet(tr('Who answers'), `${closedSay(closed, of)}${word ? `<div class="mf-word"><label for="mf-word">${tr('A word for them (optional)')}</label><input id="mf-word" maxlength="1000" autocomplete="off" enterkeyhint="next"><p class="hint">${tr('They find it over the email and in My work, as a task for today.')}</p></div>` : ''}
    ${list.map(face).join('')}<button type="button" class="mxp-o" data-mxp-who="">${MI.hide}<span>${tr('Nobody yet')}</span></button>`, from, word);
  const say = $('#mf-word', d), btns = $$('[data-mxp-who]', d);
  btns.forEach((b) => b.addEventListener('click', () => { const text = say?.value.trim() || ''; d.close(); done(b.dataset.mxpWho, b.dataset.mxpWho ? text : ''); }));
  say?.addEventListener('input', () => { btns[btns.length - 1].hidden = !!say.value.trim(); }); // a word needs somebody to read it
  say?.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); btns[0].focus(); } });
  btns[0].focus();
}

// ---------- a task ----------
export function taskSheet(from, t, o) {
  const ps = fitting(t, o);
  const d = sheet(tr('Task from this email'), `<form class="mf-f" novalidate>
      <label for="mf-title">${tr('What needs doing')}</label><input id="mf-title" name="title" maxlength="300" autocomplete="off" enterkeyhint="done" value="${esc(titleOf(t))}">
      <div class="mf-2"><span><label for="mf-due">${tr('By')}</label><input id="mf-due" name="due_on" type="date" value="${nextWorkday()}"></span><span><label for="mf-who">${tr('Who')}</label><select id="mf-who" name="assignee_id">${people(o.team, t.assignee || (ps.length === 1 ? ps[0].assignee_id : null) || o.me?.id)}</select></span></div>
      ${projectField(ps, tr('No project'))}<p class="hint">${tr('The task keeps a link to this email.')}</p>
      <button class="btn btn-sm" type="submit">${tr('Add task')}</button></form>`, from, true);
  const f = $('form', d), title = f.elements.namedItem('title');
  title.focus(); title.select();
  f.addEventListener('submit', async (e) => {
    e.preventDefault(); const b = $('[type="submit"]', f); if (b.disabled) return;
    if (!title.value.trim()) { invalid(title, tr('Write what needs doing.')); return; }
    b.disabled = true;
    try {
      const id = await store.addTask({ title: title.value.trim(), due_on: f.due_on.value || null, assignee_id: f.assignee_id.value || null, note: noteOf(t), project_id: ps.length > 1 ? f.project.value || null : ps[0]?.id || null });
      d.close();
      if (id) toast(tr('Task added.'), { tone: 'ok', undo: undoOf(() => store.deleteTask(id)) });
    } catch (err) { b.disabled = false; failed(err); }
  });
}

// ---------- the days an email names ----------
const MONTHS = ['jan(?:uary)?|stycznia', 'feb(?:ruary)?|lutego', 'mar(?:ch)?|marca', 'apr(?:il)?|kwietnia', 'may|maja', 'june?|czerwca', 'july?|lipca', 'aug(?:ust)?|sierpnia', 'sept?(?:ember)?|września', 'oct(?:ober)?|października', 'nov(?:ember)?|listopada', 'dec(?:ember)?|grudnia'];
const WEEK = ['sunday|niedziel[aęi]', 'monday|poniedziałe?k(?:u)?', 'tuesday|wtor(?:ek|ku)', 'wednesday|środ[aęy]', 'thursday|czwart(?:ek|ku)', 'friday|piąt(?:ek|ku)', 'saturday|sobot[aęy]'];
const NOT = '(?![\\p{L}\\d])', YES = '(?<![\\p{L}\\d./])', all = MONTHS.join('|');
const pad = (y, m, d) => { const x = new Date(y, m, d, 12); return x.getMonth() === m && x.getDate() === d ? x : null; };
// Of the newest text only (what is quoted was said before), counted from the day it was sent; days gone by are left out.
export function daysIn(text, sent = new Date()) {
  const body = String(text || '').split(/^\s*(?:On .{4,200} wrote:|W dniu .{4,200}:|-{4,}.*|From: .*|Od: .*)\s*$/m)[0].replace(/^\s*>.*$/gm, ''), from = new Date(sent), out = [];
  const add = (at, d, say) => { if (d && Date.parse(d) - Date.now() < 400 * 864e5) out.push({ at, on: isoOf(d), say: say.trim() }); };
  const near = (m, d, y) => { if (y) return pad(y < 100 ? 2000 + y : y, m, d); const x = pad(from.getFullYear(), m, d); return x && isoOf(x) < isoOf(from) ? pad(from.getFullYear() + 1, m, d) : x; };
  const mon = (w) => MONTHS.findIndex((r) => new RegExp(`^(?:${r})$`, 'iu').test(w)), each = (re, go) => { for (const x of body.matchAll(re)) go(x); };
  each(new RegExp(`${YES}(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(${all})${NOT}\\.?(?:,?\\s+(20\\d\\d))?`, 'giu'), (x) => add(x.index, near(mon(x[2]), +x[1], +x[3]), x[0]));
  each(new RegExp(`${YES}(${all})\\s+(\\d{1,2})(?:st|nd|rd|th)?${NOT}(?!\\s*(?:${all})${NOT})(?:,?\\s+(20\\d\\d))?`, 'giu'), (x) => { if (x[1] !== 'may') add(x.index, near(mon(x[1]), +x[2], +x[3]), x[0]); }); // "may 2 people come" is no date
  each(new RegExp(`${YES}(\\d{1,2})([./-])(\\d{2})\\2(20\\d\\d|\\d\\d)${NOT}`, 'gu'), (x) => add(x.index, near(+x[3] - 1, +x[1], +x[4]), x[0]));
  each(new RegExp(`${YES}(\\d{2})/(\\d{2})(?![\\p{L}\\d/])`, 'gu'), (x) => add(x.index, near(+x[2] - 1, +x[1], 0), x[0]));
  // "Tuesday 14 January" is one day, said already.
  each(new RegExp(`${YES}(${WEEK.join('|')})${NOT}(?!,?\\s+(?:the\\s+)?(?:\\d{1,2}|${all})${NOT})`, 'giu'), (x) => { const n = WEEK.findIndex((r) => new RegExp(`^(?:${r})$`, 'iu').test(x[1])), d = new Date(from); d.setDate(d.getDate() + (((n - d.getDay() + 6) % 7) + 1)); add(x.index, d, x[0]); });
  each(new RegExp(`${YES}(tomorrow|jutro)${NOT}`, 'giu'), (x) => { const d = new Date(from); d.setDate(d.getDate() + 1); add(x.index, d, x[0]); });
  const seen = new Set(), today = isoDay(0);
  return out.sort((a, b) => a.at - b.at).filter((x) => x.on >= today && !seen.has(x.on) && seen.add(x.on)).slice(0, 5);
}
const isoOf = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const noon = (on) => `${on}T12:00:00`;

// ---------- the calendar ----------
const DATE_OF = { survey: 'survey_at', delivery: 'delivery_at', install: 'install_at' };
const kindOf = (text, supplier, p) => (supplier ? 'delivery' : /\b(measur|survey)|pomiar|zmierzy|wymierz/i.test(text) ? 'survey' : /\bdeliver|dostaw/i.test(text) ? 'delivery' : /\b(install|fitting|fitters)|montaż/iu.test(text) ? 'install' : ['production', 'delivery', 'installation'].includes(p?.stage) ? 'install' : 'survey');
// b: a booking to change; without it a new one. The team's calendar only: the portal shows no dates.
export function bookSheet(from, t, o, { p = null, b = null } = {}) {
  const ps = p ? [p] : fitting(t, o);
  if (!ps.length) { pickProject(from, (x) => bookSheet(from, t, o, { p: o.projects.find((y) => y.id === x.id) || x }), [], tr('Which project is it for?')); return; }
  const m = mainOf(t), text = `${bare(t.subject)}\n${m.body_text || ''}`, days = b ? [] : daysIn(text, m.sent_at), only = ps.length === 1 ? ps[0] : null;
  const on = b?.starts_on || (days.length === 1 ? days[0].on : days.length ? '' : addWorkingDays(new Date(), 2).slice(0, 10)), kind = b?.kind || kindOf(text, o.supplier, only);
  const d = sheet(tr(b ? 'Change the booking' : 'Put it in the calendar'), `<form class="mf-f" novalidate>
      ${projectField(ps, tr('Choose a project…'))}
      <div class="mf-2"><span><label for="mf-kind">${tr('What')}</label><select id="mf-kind" name="kind">${Object.entries(BOOKING_KINDS).map(([k, l]) => opt(k, tr(l), k === kind)).join('')}</select></span><span><label for="mf-staff">${tr('Who from the team')}</label><select id="mf-staff" name="staff_id">${people(o.team, b ? b.staff_id : only?.assignee_id || o.me?.id, tr('Nobody yet'))}</select></span></div>
      ${days.length ? `<fieldset class="mf-days"><legend>${tr('Days named in the email')}</legend>${days.map((x) => `<button type="button" class="mc-day" data-on="${x.on}" aria-pressed="${x.on === on}" title="${esc(`“${x.say}”`)}">${esc(fmtDay(noon(x.on)))}</button>`).join('')}</fieldset>` : ''}
      <div class="mf-2"><span><label for="mf-from">${tr('From')}</label><input id="mf-from" name="starts_on" type="date" value="${esc(on)}"></span><span><label for="mf-to">${tr('To')}</label><input id="mf-to" name="ends_on" type="date" value="${esc(b?.ends_on || on)}"></span></div>
      <p class="hint" data-mf-busy role="status"></p>
      <label for="mf-note">${tr('Note')}</label><input id="mf-note" name="note" maxlength="500" autocomplete="off" enterkeyhint="done" value="${esc(b?.note || '')}">
      <label class="consent" data-mf-also><input type="checkbox" name="also"> <span>${tr('Also set it as the date on the project')}</span></label>
      <p class="hint">${tr('For the team only. Tell the client the day yourself.')}</p>
      <div class="mf-acts"><button class="btn btn-sm" type="submit">${tr(b ? 'Save' : 'Add to the calendar')}</button>${b ? `<button class="btn btn-sm btn-ghost" type="button" data-mf-remove>${tr('Remove booking')}</button>` : ''}</div></form>`, from, true);
  const f = $('form', d), a = f.elements.namedItem('starts_on'), z = f.elements.namedItem('ends_on'), was = b && { project_id: b.project_id, kind: b.kind, starts_on: b.starts_on, ends_on: b.ends_on, crew_company_id: b.crew_company_id, staff_id: b.staff_id, note: b.note };
  let taken = [];
  const show = () => {
    $$('[data-on]', f).forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.on === a.value)));
    $('[data-mf-also]', f).hidden = !DATE_OF[f.kind.value];
    const end = z.value || a.value, there = a.value ? taken.filter((x) => x.id !== b?.id && x.starts_on <= end && (x.ends_on || x.starts_on) >= a.value) : [];
    $('[data-mf-busy]', f).textContent = there.length ? tr('Booked then already: {list}', { list: there.slice(0, 3).map((x) => [tr(BOOKING_KINDS[x.kind] || 'Other'), o.projects.find((y) => y.id === x.project_id)?.ref, o.team.find((u) => u.id === x.staff_id)?.full_name].filter(Boolean).join(' ')).join('; ') }) : '';
  };
  store.listBookings({ from: isoDay(0) }).then((l) => { taken = l; if (d.open) show(); }).catch(() => {});
  a.addEventListener('change', () => { if (!z.value || z.value < a.value) z.value = a.value; show(); }); z.addEventListener('change', show); f.kind.addEventListener('change', show);
  $$('[data-on]', f).forEach((x) => x.addEventListener('click', () => { a.value = z.value = x.dataset.on; show(); }));
  show(); (($('[data-on]', f)) || a).focus();
  f.addEventListener('submit', async (e) => {
    e.preventDefault(); const go = $('[type="submit"]', f); if (go.disabled) return;
    const pid = only?.id || f.project.value;
    if (!pid) { invalid(f.project, tr('Choose a project first.')); return; }
    if (!a.value) { invalid(a, tr('Choose the day.')); return; }
    if (z.value && z.value < a.value) { invalid(z, tr('The end date cannot be before the start.')); return; }
    go.disabled = true;
    const back = [];
    try {
      const id = await store.saveBooking({ ...(b ? { ...was, id: b.id } : { project_id: pid }), kind: f.kind.value, starts_on: a.value, ends_on: z.value || a.value, staff_id: f.staff_id.value || null, note: f.note.value.trim() });
      back.push(() => (b ? store.saveBooking({ ...was, id: b.id }) : id && store.deleteBooking(id)));
      const key = f.also.checked && DATE_OF[f.kind.value], had = o.projects.find((x) => x.id === pid)?.[key] || null;
      if (key) { await store.updateProject(pid, { [key]: new Date(`${a.value}T09:00:00`).toISOString() }); back.push(() => store.updateProject(pid, { [key]: had })); }
      d.close(); toast(tr(b ? 'Booking saved.' : 'Added to the calendar.'), { tone: 'ok', undo: undoOf(async () => { for (const run of back.reverse()) await run(); }) });
    } catch (err) {
      go.disabled = false;
      // In the calendar, and only the project's date failed: pressing again would book it twice.
      if (back.length) { d.close(); toast(`${tr('Added to the calendar.')} ${tr('The date on the project was not saved.')}`, { tone: 'error', undo: undoOf(back[0]) }); } else failed(err);
    }
  });
  $('[data-mf-remove]', f)?.addEventListener('click', async (e) => {
    const x = e.currentTarget; x.disabled = true;
    try { await store.deleteBooking(b.id); d.close(); toast(tr('Booking removed.'), { tone: 'ok', undo: undoOf(() => store.saveBooking(was)) }); } catch (err) { x.disabled = false; failed(err); }
  });
}

// ---------- the tasks of this conversation, over it ----------
let tasks = null, asked = null, cur = null, focus = null; // the open tasks, read once and again after a change
const read = () => (asked ||= store.listTasks({ open: true }).then((l) => { tasks = l; }).catch(() => { asked = null; }));
store.onChange?.(() => { asked = null; clearTimeout(read.t); read.t = setTimeout(() => { if (cur?.box.isConnected) read().then(draw); }, 300); });
export const linkedTo = (t) => (tasks || []).filter((x) => { const id = mailOf(x); return id && !x.done_at && t.ms.some((m) => m.id === id); });
function draw() {
  if (!cur?.box.isConnected || !tasks) return;
  const { box, t, o } = cur, list = linkedTo(t), name = (id) => o.team.find((u) => u.id === id)?.full_name?.split(/\s+/)[0] || '';
  const html = list.map((x) => {
    const word = isWord(x) ? taskNote(x) : '';
    return `<li class="mf-t${taskLate(x) ? ' is-late' : ''}" data-task="${esc(x.id)}"><label><input type="checkbox" data-task-done aria-label="${esc(tr('Done: {task}', { task: taskTitle(x) }))}"><span>${word ? `<strong>${esc(tr('{name} writes:', { name: name(x.created_by) || tr('Someone') }))}</strong> ${esc(word)}` : `<strong>${esc(taskTitle(x))}</strong>`}
      <span class="note">${esc([name(x.assignee_id) || tr('Nobody yet'), x.due_on ? tr(taskLate(x) ? 'Overdue {date}' : 'Due {date}', { date: fmtDay(noon(x.due_on)) }) : ''].filter(Boolean).join(' · '))}</span></span></label></li>`;
  }).join('');
  if (box._html !== html) { box._html = html; box.innerHTML = html ? `<ul aria-label="${esc(tr('Tasks from this email'))}">${html}</ul>` : ''; }
  box.hidden = !html;
  if (focus && (!document.activeElement || document.activeElement === document.body)) { const el = $(`[data-task="${CSS.escape(focus)}"] input`, box) || $('input', box) || document.getElementById('mx-subj'); focus = null; el?.focus({ preventScroll: true }); }
}
export const followLine = '<div class="mf" data-mf hidden></div>';
// The same on a wide screen in the bar and everywhere under "More".
const buttons = () => [['task', 'Task', ICON.my, 'D'], ['book', 'Calendar', ICON.calendar, 'B']];
export const followButtons = (cls) => buttons().map(([k, l, ic, key]) => `<button type="button" class="${cls}" data-mf-do="${k}" aria-haspopup="dialog" title="${esc(tr({ task: 'Task from this email', book: 'Put it in the calendar' }[k]))} (${key})">${ic}<span>${tr(l)}</span></button>`).join('');

// o: { projects, team, me, supplier, give(id, note) }
export function bindFollow(root, t, o) {
  const box = $('[data-mf]', root); if (!box) return;
  cur = { box, t, o };
  const from = () => $('[data-mc="person"] > summary', root);
  $$('[data-mf-do]', root).forEach((b) => b.addEventListener('click', () => {
    const at = b.getClientRects().length && !b.closest('.mx-more') ? b : $('.mx-more > summary', root);
    b.closest('details')?.removeAttribute('open'); at?.focus({ preventScroll: true }); // the dialog gives the keyboard back to it
    if (b.dataset.mfDo === 'task') taskSheet(at, t, o); else if (b.dataset.mfDo === 'book') bookSheet(at, t, o);
    else handOver(from(), { team: o.team, me: o.me, one: true, now: t.assignee, closed: +!!o.onlyMine }, o.give);
  }));
  box.addEventListener('change', async (e) => { if (!e.target.matches('[data-task-done]')) return; focus = e.target.closest('[data-task]').dataset.task; e.target.disabled = true; await tickTask(e.target); e.target.disabled = false; });
  // A redraw of the screen under the keyboard: it comes back to the same task.
  box.addEventListener('focusin', (e) => { focus = e.target.closest('[data-task]')?.dataset.task || null; });
  box.addEventListener('focusout', () => setTimeout(() => { if (box.isConnected && !box.contains(document.activeElement) && document.activeElement !== document.body) focus = null; }));
  draw(); if (store.listTasks) read()?.then(draw);
}
