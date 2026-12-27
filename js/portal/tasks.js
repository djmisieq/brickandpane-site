// Tasks and the conversation log (migration 0042, CRM audit phase 3). STAFF ONLY: imported by admin.js alone.
// A task is who does what by when, on a project or an enquiry. "Log a conversation" saves what was said as a done
// task and plans the next contact as an open one, so nothing lives only in someone's head.
import { store } from './store.js';
import { esc, fmtDay, $, $$, toast, softDelete } from './core.js';
import { tr, trDayMonth, LANG } from './i18n.js';
import { linker, bindLinkers, picked } from './linker.js';
import { invalid, closeSheet } from './flows.js';

const KINDS = { task: 'Task', call: 'Call', email: 'Email', visit: 'Visit' };
// Tasks made by an automation rule (0051) have English titles from the database: the Polish CRM reads them in Polish.
const RULE_TITLES = [
  [/^Reply to the enquiry from (.*)$/, (m) => tr('Reply to the enquiry from {who}', { who: m[1] })],
  [/^Chase the client: no answer for (\d+) days$/, (m) => tr('Chase the client: no answer for {n} days', { n: m[1] })],
  [/^Chase (the client|the supplier|the subcontractor|them)$/, (m) => tr('Chase {who}', { who: m[1] === 'the subcontractor' ? (LANG === 'pl' ? 'podwykonawcę' : m[1]) : tr(m[1]) })],
  [/^Confirm the (survey|delivery|fitting) on (.*) with the client and the crew$/, (m) => tr('Confirm the {what} on {date} with the client and the crew', { what: tr(m[1]), date: trDayMonth(m[2]) })],
  [/^Payment reminder: (.*)$/, (m) => tr('Payment reminder: {label}', { label: m[1] })],
  [/^Chase the supplier: order (\S+) not confirmed \((.*)\)$/, (m) => tr('Chase the supplier: order {po} not confirmed ({who})', { po: m[1], who: m[2] })],
  [/^Order (\S+) is late: ask (.*) for a delivery date$/, (m) => tr('Order {po} is late: ask {who} for a delivery date', { po: m[1], who: m[2] })],
];
// A stage's own task (template_id, 0050) reads in the CRM's language (BP-K-14); one a person typed stays as typed.
// A title the database wrote with no template ("Confirm the order with the client", 0072, created by nobody) reads in the
// CRM language too; one a person typed stays as typed, even when it matches a catalogue text.
const DB_TITLES = new Set(['Confirm the order with the client', 'Answer the client: changes to the quotation', 'Answer the client: issues at the handover']); // written by the database (0072, 0086), no template
export const taskTitle = (t) => { if (t.template_id || (!t.created_by && DB_TITLES.has(t.title))) return tr(t.title); if (!t.rule_id) return t.title; for (const [re, f] of RULE_TITLES) { const m = t.title.match(re); if (m) return f(m); } return t.title; };
const DAY = 86400000;
export const isoDay = (offset = 0) => { const d = new Date(Date.now() + offset * DAY); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
// Next working day: the default due date (audit: a due date as its own field, with a default).
export const nextWorkday = () => { let n = 1; for (;;) { const d = new Date(Date.now() + n * DAY).getDay(); if (d !== 0 && d !== 6) return isoDay(n); n++; } };
export const taskLate = (t) => !t.done_at && t.due_on && t.due_on < isoDay(0);
export const taskDue = (t) => !t.done_at && t.due_on && t.due_on <= isoDay(0);

// A task made from an email carries its number at the end of its note: [email:ID], or [email:ID word] when the note is what
// a colleague wrote while handing the email over (mail-follow.js). Shown as a link, never as text.
const MARK = /\s*\[email:([^\]\s]+)( word)?\]\s*$/;
export const mailOf = (t) => (String(t?.note || '').match(MARK) || [])[1] || null;
export const isWord = (t) => !!(String(t?.note || '').match(MARK) || [])[2];
export const plainNote = (s) => String(s || '').replace(MARK, '');
export const taskNote = (t) => plainNote(t?.note);
export const withMail = (text, id, word = false) => `${String(text || '').slice(0, 3800)}\n[email:${id}${word ? ' word' : ''}]`;

export async function loadTasks(where) { return store.listTasks ? store.listTasks(where).catch(() => null) : null; }

// opts.project: the project's ref and name, shown when the list mixes projects (My work).
export function item(t, staff, opts = {}) {
  const who = staff.find((s) => s.id === t.assignee_id)?.full_name;
  const staffOpts = staff.map((s) => `<option value="${esc(s.id)}" ${s.id === t.assignee_id ? 'selected' : ''}>${esc(s.full_name || s.email)}</option>`).join('');
  const when = t.done_at ? tr('done {date}', { date: fmtDay(t.done_at) }) : t.due_on ? (taskLate(t) ? tr('Overdue {date}', { date: fmtDay(t.due_on) }) : tr('Due {date}', { date: fmtDay(t.due_on) })) : '';
  return `<li data-who="${esc(who || '')}" class="task${t.done_at ? ' is-done' : ''}${taskLate(t) ? ' is-late' : !t.done_at && t.due_on === isoDay(0) ? ' is-today' : ''}" data-task="${esc(t.id)}">
    <label class="task-check"><input type="checkbox" data-task-done ${t.done_at ? 'checked' : ''} aria-label="${esc(tr('Done: {task}', { task: t.title }))}"><span><strong>${esc(taskTitle(t))}</strong>${t.rule_id ? ` <span class="tag tag-auto" title="${esc(tr('Made by an automation rule'))}">${tr('auto')}</span>` : ''}
      <span class="note">${esc(tr(KINDS[t.kind] || 'Task'))}${when ? ` · ${esc(when)}` : ''}${who ? ` · ${esc(who)}` : ''}</span>
      ${opts.project ? `<a class="note task-proj" href="${esc(opts.href)}">${esc(opts.project)}</a>` : ''}
      ${taskNote(t) ? `<span class="note task-note">${esc(taskNote(t))}</span>` : ''}
      ${mailOf(t) ? `<a class="note task-proj task-mail" href="#/mail/${esc(mailOf(t))}">${tr('Open the email')}</a>` : ''}</span></label>
    <button type="button" class="q-icon" data-task-del aria-label="${esc(tr('Delete task: {task}', { task: t.title }))}" title="${esc(tr('Delete task'))}">×</button>
    ${checklist(t)}
    ${t.done_at ? '' : `<details class="task-edit"><summary class="note">${tr('Change')}</summary><form class="task-form" data-task-edit novalidate>
      <div class="field"><label for="te-t-${esc(t.id)}">${tr('Task')}</label><input id="te-t-${esc(t.id)}" name="title" maxlength="300" value="${esc(t.title)}"></div>
      <div class="field-row"><div class="field"><label for="te-d-${esc(t.id)}">${tr('By')}</label><input id="te-d-${esc(t.id)}" name="due_on" type="date" value="${esc(t.due_on || '')}"></div>
        <div class="field"><label for="te-w-${esc(t.id)}">${tr('Who')}</label><select id="te-w-${esc(t.id)}" name="assignee_id"><option value="">${tr('Nobody yet')}</option>${staffOpts}</select></div></div>
      ${linker({ id: `te-p-${t.id}`, label: tr('Move to project'), kinds: ['project'], name: 'project', exclude: t.project_id ? [t.project_id] : [], placeholder: tr('Leave empty to keep it where it is') })}
      <button class="btn btn-sm" type="submit">${tr('Save')}</button></form></details>`}
  </li>`;
}

// where: { projectId } or { requestId }; uid: the box's id prefix (several boxes can be on one page).
export function tasksBox(list, staff, user, where, uid = 'tk') {
  if (list == null) return `<p class="hint">${tr('Tasks are not available right now.')}</p>`;
  const open = list.filter((t) => !t.done_at), done = list.filter((t) => t.done_at).slice(0, 5);
  const staffOpts = (sel) => staff.map((s) => `<option value="${esc(s.id)}" ${s.id === sel ? 'selected' : ''}>${esc(s.full_name || s.email)}</option>`).join('');
  return `<div class="tasks" data-tasks data-project="${esc(where.projectId || '')}" data-request="${esc(where.requestId || '')}">
    ${open.length ? `<ul class="task-list">${open.map((t) => item(t, staff)).join('')}</ul>` : `<p class="hint">${tr('No open tasks.')}</p>`}
    ${done.length ? `<details class="task-done"><summary class="note">${tr('Done recently')} (${done.length})</summary><ul class="task-list">${done.map((t) => item(t, staff)).join('')}</ul></details>` : ''}
    <form class="task-form" data-task-add novalidate>
      <div class="field"><label for="${uid}-title">${tr('New task')}</label><input id="${uid}-title" name="title" maxlength="300" enterkeyhint="done" autocomplete="off" placeholder="${esc(tr('e.g. Send the revised drawings'))}"></div>
      <div class="field-row">
        <div class="field"><label for="${uid}-due">${tr('By')}</label><input id="${uid}-due" name="due_on" type="date" value="${nextWorkday()}"></div>
        <div class="field"><label for="${uid}-who">${tr('Who')}</label><select id="${uid}-who" name="assignee_id">${staffOpts(user.id)}</select></div>
      </div>
      <button class="btn btn-sm" type="submit">${tr('Add task')}</button>
    </form>
    <form class="task-form" data-task-log novalidate>
      <h3 class="panel-h">${tr('Log a conversation')}</h3>
      <div class="field-row">
        <div class="field"><label for="${uid}-kind">${tr('How')}</label><select id="${uid}-kind" name="kind"><option value="call">${tr('Call')}</option><option value="email">${tr('Email')}</option><option value="visit">${tr('Visit')}</option></select></div>
      </div>
      <div class="field"><label for="${uid}-note">${tr('What was said')}</label><textarea id="${uid}-note" name="note" rows="3" maxlength="4000" placeholder="${esc(tr('e.g. Happy with the frames, wants the drawings by Friday'))}"></textarea></div>
      <label class="consent"><input type="checkbox" id="${uid}-plan" name="plan" checked> <span>${tr('Plan the next contact')}</span></label>
      <div class="field-row" data-plan-fields>
        <div class="field"><label for="${uid}-next">${tr('Next contact')}</label><input id="${uid}-next" name="next_title" maxlength="300" enterkeyhint="done" autocomplete="off" value="${esc(tr('Follow up'))}"></div>
        <div class="field"><label for="${uid}-ndue">${tr('On')}</label><input id="${uid}-ndue" name="next_due" type="date" value="${isoDay(3)}"></div>
      </div>
      <button class="btn btn-sm" type="submit">${tr('Save the conversation')}</button>
    </form>
  </div>`;
}

// A task's checklist (0058): ticked on site one item at a time, each with who and when.
export function checklist(t) {
  const list = Array.isArray(t.checklist) ? t.checklist : [];
  if (!list.length) return '';
  const n = list.filter((x) => x.done).length;
  return `<details class="task-cl"${n < list.length && !t.done_at ? ' open' : ''}><summary class="note"><span class="task-cl-n${n === list.length ? ' is-all' : ''}">${esc(tr('Checklist {n}/{all}', { n, all: list.length }))}</span></summary>
    <ul class="task-cl-list">${list.map((x, i) => `<li><label><input type="checkbox" data-cl="${i}" ${x.done ? 'checked' : ''}> <span>${esc(tr(x.t))}</span></label></li>`).join('')}</ul></details>`;
}
export function bindChecklists(root) {
  $$('[data-cl]', root).forEach((c) => { if (c.dataset.bound) return; c.dataset.bound = '1'; c.addEventListener('change', async () => {
    const id = c.closest('[data-task]')?.dataset.task; if (!id || !store.tickChecklist) return;
    try { await store.tickChecklist(id, Number(c.dataset.cl), c.checked); } catch (err) { c.checked = !c.checked; toast(tr(err.message), { tone: 'error' }); }
  }); });
}

// The change form on a task: what, by when, who, and on which project (projects audit 26.11.2026).
export function bindTaskEdits(root) {
  bindLinkers(root);
  bindChecklists(root);
  $$('[data-task-edit]', root).forEach((f) => { if (f.dataset.bound) return; f.dataset.bound = '1'; f.addEventListener('submit', async (e) => {
    e.preventDefault(); const title = f.title.value.trim(); if (!title) return invalid(f.title, tr('Write what needs doing.'));
    const to = picked(f, 'project'), patch = { title, due_on: f.due_on.value || null, assignee_id: f.assignee_id.value || null };
    if (to) Object.assign(patch, { project_id: to.id, request_id: null });
    const li = f.closest('[data-task]'), btn = $('button[type="submit"]', f); if (btn.disabled) return; btn.disabled = true;
    try {
      await store.updateTask(li.dataset.task, patch);
      // The row says the new person at once (BP-K-18: it showed the old one until a reload).
      const was = li.dataset.who || '', now = patch.assignee_id ? f.assignee_id.selectedOptions[0]?.text || '' : '', note = $('.task-check .note', li);
      if (note && was !== now) { const parts = note.textContent.split(' · ').filter((x) => x !== was); if (now) parts.push(now); note.textContent = parts.join(' · '); li.dataset.who = now; }
      const t = $('.task-check strong', li); if (t) t.textContent = title;
      f.closest('details')?.removeAttribute('open');
      toast(tr(to ? 'Task moved to the other project.' : 'Task saved.'), { tone: 'ok' });
    } catch (err) { toast(tr(err.message), { tone: 'error' }); } finally { btn.disabled = false; }
  }); });
  // A click on the title opens the task to change it; only the box ticks it off (BP-R3-11).
  $$('.task-check strong', root).forEach((s) => { if (s.dataset.bound) return; s.dataset.bound = '1'; s.addEventListener('click', (e) => {
    e.preventDefault(); const ed = s.closest('[data-task]')?.querySelector('details.task-edit'); if (!ed) return; ed.open = true; ed.querySelector('input[name="title"]')?.focus();
  }); });
}

// Ticking a task off says so, with a way back for a few seconds (a tap on the wrong row on site is easy).
export async function tickTask(c) {
  const id = c.closest('[data-task]')?.dataset.task, on = c.checked; if (!id) return;
  try {
    await store.setTaskDone(id, on);
    if (on) toast(tr('Task done.'), { undo: () => store.setTaskDone(id, false).catch((err) => toast(tr(err.message), { tone: 'error' })) });
  } catch (err) { c.checked = !on; toast(tr(err.message), { tone: 'error' }); }
}

export function bindTasks(root, user) {
  bindTaskEdits(root);
  $$('[data-tasks]', root).forEach((box) => {
    const where = { project_id: box.dataset.project || null, request_id: box.dataset.request || null };
    const add = $('[data-task-add]', box), log = $('[data-task-log]', box);
    add?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const title = add.title.value.trim(); if (!title) { delete add.dataset.saving; return invalid(add.title, tr('Write what needs doing.')); }
      const btn = $('button[type="submit"]', add); if (btn.disabled) return; btn.disabled = true;
      try { const who = add.assignee_id.value; await store.addTask({ ...where, title, due_on: add.due_on.value || null, assignee_id: who || null }); add.reset(); if (add.assignee_id) add.assignee_id.value = who; closeSheet(); toast(tr('Task added.'), { tone: 'ok' }); add.title?.focus({ preventScroll: true }); } catch (err) { delete add.dataset.saving; toast(tr(err.message), { tone: 'error' }); } finally { btn.disabled = false; }
    });
    log?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const note = log.note.value.trim(); if (!note) { delete log.dataset.saving; return invalid(log.note, tr('Write what was said.')); }
      if (log.plan.checked && !log.next_due.value) { delete log.dataset.saving; return invalid(log.next_due, tr('Choose the day of the next contact.')); }
      const kind = log.kind.value, plan = log.plan.checked;
      const followUp = { ...where, kind: 'task', title: log.next_title.value.trim() || tr('Follow up'), due_on: log.next_due.value || null, assignee_id: user.id };
      const btn = $('button[type="submit"]', log); if (btn.disabled) return; btn.disabled = true;
      let saved = false;
      try {
        await store.addTask({ ...where, kind, title: tr(`${KINDS[kind]} logged`), note, done: true, assignee_id: user.id });
        saved = true;
        log.reset();
        log.plan.dispatchEvent(new Event('change'));
        if (plan) await store.addTask(followUp);
        if (log.classList.contains('e-sheet')) closeSheet();
        toast(tr(plan ? 'Saved, next contact planned.' : 'Conversation saved.'), { tone: 'ok' });
      } catch (err) {
        delete log.dataset.saving;
        const reason = tr(err.message) || tr('Something went wrong. Please try again.');
        toast(saved ? `${tr('Conversation saved. The next contact could not be scheduled.')} ${reason}` : reason, { tone: 'error' });
      } finally { btn.disabled = false; }
    });
    if (log) { const sync = () => $$('[data-plan-fields] input', log).forEach((i) => { i.disabled = !log.plan.checked; }); log.plan.addEventListener('change', sync); sync(); }
    $$('[data-task-done]', box).forEach((c) => c.addEventListener('change', () => tickTask(c)));
    $$('[data-task-del]', box).forEach((b) => b.addEventListener('click', async () => {
      const row = b.closest('[data-task]'); softDelete(row, tr('Task deleted.'), () => store.deleteTask(row.dataset.task));
    }));
  });
}
