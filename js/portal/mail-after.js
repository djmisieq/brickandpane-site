// "Send and …" (10 rounds of the mail, round 3, 26.12.2026): on the check screen, in one step with sending, a person says
// what comes after the email: whose move it is, a reminder when nobody answers, the project's stage, a task. STAFF ONLY.
// Nothing here is chosen by the CRM except what the screen says; nothing is done unless the email has really gone, and what
// is done then can be taken back at once (the email itself cannot).
import { store } from './store.js';
import { STAGES, ALL_STAGES, stageLabel, addWorkingDays, esc, fmtDay, $, $$, toast } from './core.js';
import { tr } from './i18n.js';
import { ICON } from './icons.js';
import { confirmClientAction } from './flows.js';
import { stagePreview, stageDue, moveStage } from './crm-quick.js';
import { nextWorkday, withMail } from './tasks.js';

const day = (iso) => String(iso || '').slice(0, 10), tomorrow = () => day(addWorkingDays(new Date(), 1));
// Closing and putting on hold ask why and until when: that stays with the stage itself (S), not in passing.
const MOVES = (p) => ALL_STAGES.filter((s) => s.id !== p.stage && !['closed', 'completed', 'on_hold'].includes(s.id));
const KEY = 'bp-mail-remind'; // the reminder I chose last time is offered again: seen on the screen, changed there
const lastRemind = () => { try { return localStorage.getItem(KEY) || ''; } catch { return ''; } };
const keepRemind = (v) => { try { if (v) localStorage.setItem(KEY, v); else localStorage.removeItem(KEY); } catch { /* private mode */ } };

// d: the draft (d.after keeps the choices). ctx: { asks: someone waits for our answer, files: n, waits: it may wait for the
// client after this email, project, taskTitle }.
export function afterHtml(d, { asks, files, waits, project, taskTitle }) {
  const a = (d.after ||= { remind: null, on: '', stage: '', due: '', visible: false, task: false, title: '', by: '' });
  if (a.remind == null) a.remind = lastRemind();
  const p = project, i = p ? STAGES.findIndex((s) => s.id === p.stage) : -1, nx = i >= 0 ? STAGES[i + 1] : null;
  const move = !asks ? '' : files ? `<p class="note">${tr('With a file attached it counts as the full answer: then it waits for the client.')}</p>`
    : `<div class="ma-move" role="radiogroup" aria-label="${esc(tr('Whose move is it after this email?'))}">
      <label><input type="radio" name="ma-move" value="client" data-mx-fullreply ${d.full ? 'checked' : ''}><span><strong>${tr('The client’s move')}</strong><span class="note">${tr('This is the full answer')}</span></span></label>
      <label><input type="radio" name="ma-move" value="us" data-ma-us ${d.full ? '' : 'checked'}><span><strong>${tr('Still our move')}</strong><span class="note">${tr('Only an acknowledgement: it stays in “Waiting for us”')}</span></span></label></div>`;
  const remind = waits && store.remindMail ? `<span class="ma-i" data-ma-remind ${asks && !files && !d.full ? 'hidden' : ''}><label for="ma-remind">${ICON.clock}<span>${tr('Remind me if there is no answer')}</span></label>
      <select id="ma-remind"><option value="">${tr('No')}</option>${[3, 5, 10].map((n) => `<option value="${n}" ${a.remind === String(n) ? 'selected' : ''}>${esc(tr('After {n} days', { n }))}</option>`).join('')}<option value="on" ${a.remind === 'on' ? 'selected' : ''}>${tr('On a day…')}</option></select>
      <input type="date" id="ma-on" aria-label="${esc(tr('The day of the reminder'))}" min="${tomorrow()}" value="${esc(a.on)}" ${a.remind === 'on' ? '' : 'hidden'}></span>` : '';
  const stage = p ? `<form class="ma-i ma-stage" data-ma-stage novalidate><label for="ma-stage">${ICON.board}<span>${esc(tr('Stage of {ref}', { ref: p.ref }))}</span></label>
      <select id="ma-stage" name="stage"><option value="">${esc(tr('Stays: {stage}', { stage: stageLabel(p.stage, 'staff') }))}</option>${[...(MOVES(p).includes(nx) ? [nx] : []), ...MOVES(p).filter((s) => s !== nx)].map((s) => `<option value="${esc(s.id)}" ${a.stage === s.id ? 'selected' : ''}>${esc(stageLabel(s.id, 'staff'))}${s === nx ? ` ${tr('(next)')}` : ''}</option>`).join('')}</select>
      <div class="ma-more" ${a.stage ? '' : 'hidden'}><label for="ma-due">${tr('Next update by')}</label><input type="date" id="ma-due" name="due" value="${esc(a.due || day(p.due_at))}"><label class="consent"><input type="checkbox" name="visible" ${a.visible ? 'checked' : ''}> <span>${tr('Show the stage update in the client’s history')}</span></label><input type="hidden" name="note" value=""><p class="hint" data-stage-preview></p><p class="hint" data-stage-tasks></p></div></form>` : '';
  const task = `<div class="ma-i ma-task"><label><input type="checkbox" id="ma-task" ${a.task ? 'checked' : ''}><span>${tr('Add a task')}</span></label>
      <div class="ma-more" ${a.task ? '' : 'hidden'}><label class="visually-hidden" for="ma-title">${tr('What needs doing')}</label><input id="ma-title" maxlength="300" autocomplete="off" value="${esc(a.title || taskTitle)}"><label for="ma-by">${tr('By')}</label><input type="date" id="ma-by" value="${esc(a.by || nextWorkday())}"></div></div>`;
  return `<section class="ma" data-ma aria-labelledby="ma-h"><h3 id="ma-h">${tr('After sending')}</h3>${move}<div class="ma-row">${remind}<details class="ma-also" ${a.stage || a.task ? 'open' : ''}><summary>${tr(p ? 'Stage or a task…' : 'A task…')}</summary>${stage}${task}</details></div></section>`;
}

export function bindAfter(root, d, { project, save }) {
  const box = $('[data-ma]', root); if (!box) return;
  const a = d.after, on = (sel, ev, go) => $(sel, box)?.addEventListener(ev, (e) => { go(e.target); save(); });
  $$('[name="ma-move"]', box).forEach((r) => r.addEventListener('change', () => { d.full = r.value === 'client'; const m = $('[data-ma-remind]', box); if (m) m.hidden = !d.full; save(); }));
  on('#ma-remind', 'change', (el) => { a.remind = el.value; const day0 = $('#ma-on', box); day0.hidden = el.value !== 'on'; if (el.value === 'on') { day0.value ||= day(addWorkingDays(new Date(), 5)); a.on = day0.value; day0.focus(); } else keepRemind(el.value); });
  on('#ma-on', 'change', (el) => { a.on = el.value; });
  on('#ma-task', 'change', (el) => { a.task = el.checked; el.closest('.ma-task').querySelector('.ma-more').hidden = !el.checked; if (el.checked) { a.title = $('#ma-title', box).value; a.by = $('#ma-by', box).value; $('#ma-title', box).focus(); } });
  on('#ma-title', 'input', (el) => { a.title = el.value; }); on('#ma-by', 'change', (el) => { a.by = el.value; });
  const f = $('[data-ma-stage]', box); if (!f) return;
  f.addEventListener('submit', (e) => e.preventDefault());
  // What the client sees and which tasks start, by the helpers of the stage dialog: the same words, the same rules.
  let got = null;
  const facts = () => (got ||= Promise.all([store.listTasks ? store.listTasks({ projectId: project.id }) : [], store.listStaff ? store.listStaff().catch(() => []) : [], store.getUser()]).then(([tasks, staff, user]) => ({ tasks, staff, user })).catch((err) => { got = null; throw err; }));
  const show = () => { $('.ma-more', f).hidden = !f.stage.value; if (f.stage.value) facts().then((x) => stagePreview(project, f, x)).catch(() => {}); };
  f.addEventListener('change', (e) => { if (e.target === f.stage) stageDue(f); Object.assign(a, { stage: f.stage.value, due: f.stage.value ? f.due.value : '', visible: f.visible.checked }); show(); save(); });
  if (f.stage.value) show();
}

// What was chosen, taken when Send is pressed: the screen may be gone by the time the email has.
export function planOf(root, d, project) {
  const box = $('[data-ma]', root), a = d.after; if (!box || !a) return null;
  const shown = (sel) => { const el = $(sel, box); return !!el && !el.hidden; };
  const remind = shown('[data-ma-remind]') && (a.remind === 'on' ? (a.on ? { until: new Date(`${a.on}T08:00`).toISOString() } : null) : a.remind ? { days: +a.remind } : null);
  const plan = { remind: remind || null, form: a.stage ? $('[data-ma-stage]', box) : null, project, task: a.task && a.title.trim() ? { title: a.title.trim(), due_on: a.by || null } : null };
  return plan.remind || plan.form || plan.task ? plan : null;
}
// The email has gone. Each thing by itself: one that fails is named and does not stop the others.
export async function runAfter(plan, { tid, messageId, note, pid, mail, clientConfirmed = false }) {
  const did = [], failed = [], back = [], go = async (what, run) => { try { await run(); } catch (err) { console.warn('after sending', err?.message || err); failed.push(`${what}: ${tr(err?.message) || tr('Something went wrong. Please try again.')}`); } };
  let stageUndo = '';
  if (plan.form) await go(tr('Stage'), async () => {
    // The email may have moved it already (a quotation went, 0083): read again.
    const [d, tasks] = await Promise.all([store.getProject(plan.project.id), store.listTasks ? store.listTasks({ projectId: plan.project.id }) : []]), was = d.project.stage, due = d.project.due_at || null, to = plan.form.stage.value;
    if (was === to) return;
    if (!await moveStage(plan.project, plan.form, { d, tasks, clientConfirmed })) return;
    stageUndo = tr('The portal will show the new stage for {ref}: {stage}.', { ref: plan.project.ref, stage: stageLabel(was) });
    // Back as it was: the stage, whom the project waits for, and without the tasks the stage has just started.
    const had = new Set(tasks.map((x) => x.id)), waits = d.internal?.waiting_on || null, id = plan.project.id;
    did.push(tr('stage: {stage}', { stage: stageLabel(to, 'staff') })); back.push(async () => {
      const current = await store.getProject(id);
      if (current.project.stage !== to) throw new Error('The project stage has changed since this action. Open the project to review it.');
      await store.setStage(id, was, { visible: false, due_at: due });
      await store.updateInternal(id, { waiting_on: waits });
      const extra = (await store.listTasks({ projectId: id, open: true })).filter((x) => x.template_id && !had.has(x.id));
      for (const x of extra) await store.deleteTask(x.id);
    });
  });
  if (plan.task) await go(tr('Task'), async () => {
    const me = await store.getUser().catch(() => null);
    const id = await store.addTask({ ...plan.task, note: mail ? withMail(note, mail) : note, project_id: pid || null, assignee_id: me?.id || null });
    if (id === null) return;
    did.push(tr('task added')); back.push(() => store.deleteTask(id));
  });
  if (plan.remind) await go(tr('Reminder'), async () => {
    // A new email has no conversation until it is filed: found by its number.
    const id = tid || (await store.listMail({ lim: 100 })).find((m) => messageId && m.message_id === messageId)?.queue?.thread_id;
    if (!id) throw new Error('This conversation could not be found.');
    const d = await store.remindMail(id, plan.remind);
    did.push(tr('reminder: {date}', { date: fmtDay(d) })); back.push(() => store.remindMail(id, {}));
  });
  if (failed.length) { toast(tr('The email has gone, but not everything after it was done. {list}', { list: failed.join(' ') }), { tone: 'error' }); return; }
  if (did.length) {
    const show = () => toast(tr('Sent. Also done: {list}.', { list: did.join(', ') }), { tone: 'ok', undoText: tr('Undo these (not the email)'), undo: async () => {
      try {
        if (stageUndo && !await confirmClientAction(stageUndo)) { show(); return; }
        for (const run of [...back].reverse()) await run();
        toast(tr('Undone. The email has gone.'), { tone: 'ok' });
      } catch (err) { toast(tr(err.message), { tone: 'error' }); }
    } });
    show();
  }
}
