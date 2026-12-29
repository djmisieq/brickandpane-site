// UX audit 27.11.2026, stage U1: the quick ways in. One dialog to move a stage (from a drag on the board, the list
// or anywhere else), "+ New" for a project from a phone call or a task, and the Ctrl+K / "/" palette that finds
// anything and goes anywhere. Native <dialog>: Escape closes, focus returns to what opened it.
import { confirmClientAction } from './flows.js';
import { store } from './store.js';
import { ALL_STAGES, stage, stageLabel, esc, addWorkingDays, $, $$, toast } from './core.js';
import { tr } from './i18n.js';
import { ICON } from './icons.js';
import { linker, bindLinkers, picked } from './linker.js';
import { plainNote } from './tasks.js';

const isoDay = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const dayOf = (iso) => (iso ? isoDay(new Date(iso)) : '');

export function dialog(cls, html) {
  const d = document.createElement('dialog');
  d.className = `qd ${cls}`;
  d.innerHTML = html;
  // CRM UI 3 (D): every dialog is named by its title, so a screen reader says what opened.
  const h = $('.qd-h', d);
  if (h) { h.id ||= `qd-h-${(dialog.n = (dialog.n || 0) + 1)}`; d.setAttribute('aria-labelledby', h.id); } else { const l = $('label', d); if (l) d.setAttribute('aria-label', l.textContent.trim()); }
  document.body.append(d);
  const back = document.activeElement;
  d.addEventListener('close', () => { d.remove(); back?.focus?.(); });
  d.addEventListener('click', (e) => { if (e.target === d) d.close(); }); // a click on the backdrop
  d.showModal();
  sheetDrag(d);
  return d;
}
// CRM UI 2: on a phone the dialog is a bottom sheet; pulling its header down past 90 px closes it, like any app sheet.
export function sheetDrag(d) {
  const grip = $('.qd-head', d);
  if (!grip || !matchMedia('(max-width:767px)').matches) return;
  let y0 = null, dy = 0;
  grip.addEventListener('touchstart', (e) => { if (e.target.closest('button, a, input, select, textarea')) return; y0 = e.touches[0].clientY; dy = 0; d.style.transition = 'none'; }, { passive: true });
  grip.addEventListener('touchmove', (e) => { if (y0 == null) return; dy = Math.max(0, e.touches[0].clientY - y0); d.style.transform = `translateY(${dy}px)`; }, { passive: true });
  grip.addEventListener('touchend', () => { if (y0 == null) return; y0 = null; d.style.transition = ''; d.style.transform = ''; if (dy > 90) d.close(); });
}
export const head = (title) => `<div class="qd-head"><span class="qd-grip" aria-hidden="true"></span><h2 class="qd-h">${title}</h2><button type="button" class="qd-x" data-close aria-label="${esc(tr('Close'))}">${ICON.close}</button></div>`;
export const bindClose = (d) => $$('[data-close]', d).forEach((b) => b.addEventListener('click', () => d.close()));

// ---------- moving a stage ----------
// The checkbox controls the history entry and notification. The current stage is always on the project.
// Closing says why it was lost; putting on hold asks when to come back (audit 24.12.2026). Shared with the project page.
export function bindStageExtras(f) {
  const show = () => $$('[data-when]', f).forEach((x) => { x.hidden = x.dataset.when !== f.stage.value; });
  f.stage.addEventListener('change', show); show();
}
export const lostMissing = (f) => f.stage.value === 'closed' && !f.lost_reason.value.trim();
async function saveStageExtras(p, to, { lostReason, backOn }) {
  if (to === 'closed') await store.updateInternal(p.id, { lost_reason: lostReason });
  if (to === 'on_hold' && backOn) await store.addTask({ title: tr('Come back to the project: it was put on hold'), kind: 'call', due_on: backOn, project_id: p.id, assignee_id: p.assignee_id || null });
}
// One way to move a stage, wherever it is moved from: the project page, the board, the list and an open email share the
// date, the preview, the question before closing and what follows (26.12.2026: the dialog used to skip all of these).
export function stageDue(f) {
  if (stage(f.stage.value)?.court !== 'us' || !f.stage.value || f.due.value) return;
  f.due.value = isoDay(new Date(addWorkingDays(new Date(), 2))); f.due.dataset.dirty = '1';
}
let book = null; // the playbook, read once a minute at most: the preview follows every key of the note
const playbookNow = () => { if (!book || Date.now() - book.at > 60e3) book = { at: Date.now(), list: store.listPlaybook ? store.listPlaybook().catch(() => { book = null; return []; }) : [] }; return book.list; };
// What the client gets, and the playbook tasks that start, said before they are made (0050).
export async function stagePreview(p, f, { tasks, staff, user }) {
  const to = f.stage.value, s = to ? stage(to) : null;
  $('[data-stage-preview]', f).textContent = !f.visible.checked ? tr('The stage and next step are visible in the portal. The note stays internal.')
    : tr('The client sees “{stage}”{note} in the portal. No email goes by itself.', { stage: s ? tr(s.homeLabel || s.label || s.id) : '…', note: f.note.value.trim() ? tr(' with your note') : '' });
  const done = new Set((tasks || []).map((t) => t.template_id).filter(Boolean));
  const next = to ? (await playbookNow()).filter((b) => b.active && b.to_stage === to && !done.has(b.id)) : [];
  if (f.stage.value !== to) return; // another stage was chosen in the meantime
  $('[data-stage-tasks]', f).textContent = next.length ? tr('Starts {n} tasks for {who}: {list}', { n: next.length, who: staff.find((x) => x.id === p.assignee_id)?.full_name || user?.full_name || '', list: next.map((b) => tr(b.title)).join('; ') }) : '';
}
// Moves it and returns what to say; null when it asked first (closing with work left, BP-K-04) and waits for a second press.
export async function moveStage(p, f, { d, tasks, clientConfirmed = false }) {
  const to = f.stage.value, due = f.due.value ? new Date(`${f.due.value}T17:00:00`).toISOString() : null;
  // Closing asks first when work is left (BP-K-04): open tasks, unpaid instalments, a quotation not accepted.
  const closing = ['closed', 'completed'].includes(to);
  const openTasks = (tasks || []).filter((t) => !t.done_at), unpaid = (d.payments || []).filter((x) => !x.paid_at), pendingQ = (d.documents || []).filter((x) => x.kind === 'quote' && x.approval === 'pending' && !x.superseded_at);
  if (closing && (openTasks.length || unpaid.length || pendingQ.length) && f.dataset.sure !== to) {
    f.dataset.sure = to;
    const btn = $('button[type="submit"]', f);
    let box = $('[data-close-check]', f); if (!box) { box = document.createElement('div'); box.dataset.closeCheck = ''; box.className = 'pay-warn'; box.setAttribute('role', 'alert'); (btn.closest('.qd-acts') || btn).before(box); }
    box.innerHTML = `<div><strong>${esc(tr('Before you close it:'))}</strong><ul>${[openTasks.length ? tr('{n} open tasks (the stage tasks are marked done when you close)', { n: openTasks.length }) : '', unpaid.length ? tr('{n} instalments not paid', { n: unpaid.length }) : '', pendingQ.length ? tr('a quotation still waiting for the client (it stops asking once the project is closed)') : ''].filter(Boolean).map((x) => `<li>${esc(x)}</li>`).join('')}</ul>${esc(tr('Press the button again to close anyway.'))}</div>`;
    return null;
  }
  // The stage trigger updates the project even when the history entry is private.
  const clients = d.members?.some((m) => m.user?.role !== 'staff');
  const change = { note: f.note.value.trim(), visible: f.visible.checked, next_step: f.next_step?.value.trim(), due_at: due };
  const extras = { lostReason: f.lost_reason?.value.trim(), backOn: f.back_on?.value };
  if (clientConfirmed !== true && (change.visible || clients || d.invites?.length || !d.members || !d.invites)) {
    const effect = [
      tr('The portal will show the new stage for {ref}: {stage}.', { ref: p.ref, stage: stageLabel(to) }),
      change.visible ? tr('The stage update and any note will appear in the client’s history.') : tr('The stage and next step are visible in the portal. The note stays internal.'),
      change.visible && change.note, change.next_step,
    ].filter(Boolean).join(' ');
    if (!await confirmClientAction(effect) || !f.isConnected) return null;
  }
  const said = !change.visible ? 'Stage updated. The note stays internal.' : clients ? 'Stage updated. The client sees it in the portal; no email has gone.' : 'Stage updated. Nobody was told: the project has no client in the portal yet.';
  await store.setStage(p.id, to, change);
  await saveStageExtras(p, to, extras);
  // A closed project leaves nothing in anyone's work (BP-K-03): its stage tasks are marked done.
  if (closing) for (const t of openTasks.filter((x) => x.template_id)) await store.setTaskDone(t.id, true).catch(() => {});
  // Waiting on follows the stage (BP-K-13): the client's move sets 'the client', ours clears it; another person set by hand stays.
  const court = stage(to).court, w = d.internal?.waiting_on || '';
  if (court === 'you' && !w) await store.updateInternal(p.id, { waiting_on: 'client' }).catch(() => {});
  else if (court !== 'you' && w === 'client') await store.updateInternal(p.id, { waiting_on: null }).catch(() => {});
  return tr(said);
}
// ready: the stage is chosen already, so the cursor waits on "Move" and Enter confirms it.
export function stageDialog(p, to = '', { ready = false } = {}) {
  const d = dialog('qd-stage', `${head(esc(tr('Move {ref} to…', { ref: p.ref })))}
    <form class="qd-body" data-stage-go novalidate>
      <p class="note">${esc(p.name)}</p>
      <div class="field"><label for="qs-stage">${tr('New stage')}</label><select id="qs-stage" name="stage">${ALL_STAGES.filter((s) => s.id !== p.stage).map((s) => `<option value="${esc(s.id)}" ${s.id === to ? 'selected' : ''}>${esc(tr(s.staffLabel || s.label))}</option>`).join('')}</select></div>
      <div class="field" data-when="closed" hidden><label for="qs-lost">${tr('Why it was lost')}</label><input id="qs-lost" name="lost_reason" maxlength="500" value="${esc(p.internal?.lost_reason || '')}" placeholder="${esc(tr('e.g. price, lead time, went with the builder'))}"></div>
      <div class="field" data-when="on_hold" hidden><label for="qs-back">${tr('Come back to it on')}</label><input id="qs-back" name="back_on" type="date"><span class="hint">${tr('A task for that day, so the project is not forgotten.')}</span></div>
      <div class="field"><label for="qs-note">${tr('Note to client')}</label><textarea id="qs-note" name="note" rows="2"></textarea></div>
      <div class="field"><label for="qs-due">${tr('Next update by')}</label><input id="qs-due" name="due" type="date" value="${esc(dayOf(p.due_at))}"><span class="hint">${tr('Kept as it is unless you change it; blank = no date.')}</span></div>
      <label class="consent"><input type="checkbox" name="visible"> <span>${tr('Show the stage update in the client’s history')}</span></label>
      <p class="hint" data-stage-preview>${tr('The stage and next step are visible in the portal. The note stays internal.')}</p>
      <p class="hint" data-stage-tasks></p>
      <div class="qd-acts"><button class="btn" type="submit">${tr('Move')}</button><button class="btn btn-ghost" type="button" data-close>${tr('Cancel')}</button></div>
    </form>`);
  bindClose(d);
  const f = $('form', d); bindStageExtras(f); (ready && to ? $('button[type="submit"]', f) : f.stage).focus();
  // What the project page has at hand is read here, so the same questions are asked.
  let got = null;
  const facts = () => (got ||= Promise.all([store.getProject(p.id), store.listTasks ? store.listTasks({ projectId: p.id }) : [], store.listStaff ? store.listStaff().catch(() => []) : [], store.getUser()])
    .then(([data, tasks, staff, user]) => ({ d: data, tasks, staff, user })).catch((err) => { got = null; throw err; }));
  const preview = () => facts().then((x) => { if (d.open) return stagePreview(p, f, x); return null; }).catch(() => {});
  f.stage.addEventListener('change', () => { stageDue(f); preview(); });
  f.visible.addEventListener('change', preview); f.note.addEventListener('input', preview);
  if (to) stageDue(f);
  preview();
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (lostMissing(f)) { f.lost_reason.setAttribute('aria-invalid', 'true'); f.lost_reason.focus(); toast(tr('Say in a word why it was lost.'), { tone: 'error' }); return; }
    const btn = $('button[type="submit"]', f); if (btn.disabled) return; btn.disabled = true;
    try {
      const said = await moveStage(p, f, await facts());
      if (said) { d.close(); toast(said, { tone: 'ok' }); } else btn.disabled = false;
    } catch (err) { btn.disabled = false; toast(tr(err.message), { tone: 'error' }); }
  });
  return d;
}

// ---------- + New ----------
export function newDialog(user, kind = 'project') {
  const d = dialog('qd-new', `${head(tr('New'))}
    <div class="seg qd-tabs" role="tablist">${[['project', 'Project from a call'], ['enquiry', 'Enquiry'], ['task', 'Task']].map(([k, l]) => `<button type="button" role="tab" aria-selected="${k === kind}" class="${k === kind ? 'is-on' : ''}" data-new-kind="${k}">${tr(l)}</button>`).join('')}</div>
    <form class="qd-body" data-new="project" ${kind === 'project' ? '' : 'hidden'} novalidate>
      <div class="field"><label for="qn-name">${tr('Project name')}</label><input id="qn-name" name="name" required maxlength="200" placeholder="${esc(tr('e.g. Rear sliders, Hackney'))}"></div>
      <div class="field"><label for="qn-loc">${tr('Site / postcode')}</label><input id="qn-loc" name="location" maxlength="200"></div>
      <div class="field-row">
        <div class="field"><label for="qn-who">${tr('Contact name')}</label><input id="qn-who" name="who" maxlength="200"></div>
        <div class="field"><label for="qn-tel">${tr('Phone')}</label><input id="qn-tel" name="phone" type="tel" maxlength="60"></div>
      </div>
      <div class="field"><label for="qn-mail">${tr('Email address')}</label><input id="qn-mail" name="email" type="email" maxlength="200"></div>
      <div class="field"><label for="qn-brief">${tr('What they want')}</label><textarea id="qn-brief" name="brief" rows="2" maxlength="4000"></textarea></div>
      <div class="field"><label for="qn-am">${tr('Account manager')}</label><select id="qn-am" name="am"><option value="${esc(user.id)}">${esc(user.full_name || tr('me'))}</option></select></div>
      <p class="hint">${tr('The project starts at Received. The client gets nothing until you invite them.')}</p>
      <div class="qd-acts"><button class="btn" type="submit">${tr('Create the project')}</button><button class="btn btn-ghost" type="button" data-close>${tr('Cancel')}</button></div>
    </form>
    <form class="qd-body" data-new="enquiry" ${kind === 'enquiry' ? '' : 'hidden'} novalidate>
      <div class="field-row"><div class="field"><label for="qe-name">${tr('Name')}</label><input id="qe-name" name="name" required maxlength="200"></div>
        <div class="field"><label for="qe-co">${tr('Company')}</label><input id="qe-co" name="company" maxlength="200"></div></div>
      <div class="field-row"><div class="field"><label for="qe-mail">${tr('Email address')}</label><input id="qe-mail" name="email" type="email" required maxlength="200"></div>
        <div class="field"><label for="qe-tel">${tr('Phone')}</label><input id="qe-tel" name="phone" type="tel" maxlength="60"></div></div>
      <div class="field"><label for="qe-loc">${tr('Site / postcode')}</label><input id="qe-loc" name="location" maxlength="200"></div>
      <div class="field"><label for="qe-msg">${tr('What they want')}</label><textarea id="qe-msg" name="message" rows="3" maxlength="10000"></textarea></div>
      <div class="field"><label for="qe-am">${tr('Who answers it')}</label><select id="qe-am" name="am"><option value="${esc(user.id)}">${esc(user.full_name || tr('me'))}</option></select><span class="hint">${tr('They get a task to answer it, due today.')}</span></div>
      <p class="hint">${tr('It joins Enquiries like one from the website; turn it into a project from there. Nothing is emailed to them.')}</p>
      <div class="qd-acts"><button class="btn" type="submit">${tr('Add the enquiry')}</button><button class="btn btn-ghost" type="button" data-close>${tr('Cancel')}</button></div>
    </form>
    <form class="qd-body" data-new="task" ${kind === 'task' ? '' : 'hidden'} novalidate>
      <div class="field"><label for="qt-title">${tr('Task')}</label><input id="qt-title" name="title" required maxlength="300"></div>
      <div class="field"><label for="qt-due">${tr('Due')}</label><input id="qt-due" name="due" type="date" value="${isoDay()}"></div>
      ${linker({ id: 'qt-project', label: `${tr('Project')} (${tr('optional')})`, kinds: ['project'], name: 'project', placeholder: tr('Type a reference, a name or a site…') })}
      <div class="qd-acts"><button class="btn" type="submit">${tr('Add the task')}</button><button class="btn btn-ghost" type="button" data-close>${tr('Cancel')}</button></div>
    </form>
    <p class="qd-more note">${tr('Also new:')} <a href="#/companies?new=company" data-close>${tr('Company')}</a> · <a href="#/companies?new=person" data-close>${tr('Person')}</a> · <a href="#/quotes?new=1" data-close>${tr('Quote')}</a></p>`);
  // Who looks after the new project: the team to choose from (BP-K-51).
  if (store.listStaff) store.listStaff().then((staff) => { ['#qn-am', '#qe-am'].forEach((q) => { const sel = $(q, d); if (!sel) return; staff.filter((x) => x.id !== user.id).forEach((x) => sel.insertAdjacentHTML('beforeend', `<option value="${esc(x.id)}">${esc(x.full_name || '')}</option>`)); }); }).catch(() => {});
  bindClose(d);
  const show = (k) => { $$('[data-new]', d).forEach((f) => { f.hidden = f.dataset.new !== k; }); $$('[data-new-kind]', d).forEach((b) => { const on = b.dataset.newKind === k; b.classList.toggle('is-on', on); b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1; }); $(`[data-new="${k}"] input`, d).focus(); };
  $$('[data-new-kind]', d).forEach((b) => b.addEventListener('click', () => show(b.dataset.newKind)));
  show(kind);
  // The dialog opens on the chosen kind, so Tab goes forward into its fields and the other kinds are one Tab back
  // or the arrow keys away (BP-R3-19: the kinds could only be reached with Shift+Tab).
  $(`[data-new-kind="${kind}"]`, d)?.focus();
  $('.qd-tabs', d).addEventListener('keydown', (e) => { if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return; const bs = $$('[data-new-kind]', d), i = bs.indexOf(document.activeElement); if (i < 0) return; e.preventDefault(); const nb = bs[(i + (e.key === 'ArrowRight' ? 1 : bs.length - 1)) % bs.length]; show(nb.dataset.newKind); nb.focus(); });
  // The page toast sits behind a native dialog. Keep errors alongside the field that needs work.
  const invalid = (form, message, field) => {
    const error = $('[data-new-error]', form);
    if (field) {
      field.after(error); field.setAttribute('aria-invalid', 'true');
      field.setAttribute('aria-describedby', error.id); field.focus();
    } else $('.qd-acts', form).before(error);
    error.textContent = message || tr('Something went wrong. Please try again.'); error.hidden = false;
    error.scrollIntoView({ block: 'nearest' });
  };
  $$('[data-new]', d).forEach((form) => {
    form.insertAdjacentHTML('beforeend', `<span class="note tone-danger" data-new-error id="new-${form.dataset.new}-error" role="alert" hidden></span>`);
    const clear = () => {
      $('[data-new-error]', form).hidden = true;
      $$('[aria-invalid]', form).forEach((el) => { el.removeAttribute('aria-invalid'); el.removeAttribute('aria-describedby'); });
    };
    form.addEventListener('input', clear); form.addEventListener('linker:pick', clear); form.addEventListener('submit', clear);
  });
  $('[data-new="project"]', d).addEventListener('submit', async (e) => {
    e.preventDefault(); const f = e.currentTarget;
    if (!f.name.value.trim()) return invalid(f, tr('Give the project a name.'), f.name);
    if (!f.who.value.trim() && (f.phone.value.trim() || f.email.value.trim())) return invalid(f, tr('Write their name.'), f.who);
    if (!f.email.validity.valid) return invalid(f, tr('Enter a valid email.'), f.email);
    const btn = $('button[type="submit"]', f); if (btn.disabled) return; btn.disabled = true;
    try {
      const id = await store.createProject({ name: f.name.value.trim(), location: f.location.value.trim(), brief: f.brief.value.trim(), systems: [] }, [], []);
      const errors = [];
      const failed = (label) => (err) => { errors.push(`${tr(label)} · ${tr(err.message) || tr('Something went wrong. Please try again.')}`); };
      await store.updateProject(id, { assignee_id: f.am?.value || user.id }).catch(failed('Account manager'));
      if (f.who.value.trim() && store.savePerson) {
        const contact = { full_name: f.who.value.trim(), phone: f.phone.value.trim(), email: f.email.value.trim() };
        try {
          const saved = contact.email ? (await store.listPeople()).find((person) =>
            String(person.email || '').trim().toLowerCase() === contact.email.toLowerCase() &&
            person.full_name.trim().toLowerCase() === contact.full_name.toLowerCase()) : null;
          const person = saved || await store.savePerson(contact);
          if (store.linkPerson) await store.linkPerson(id, person.id, 'decision', true);
        } catch (err) { failed('Contact')(err); }
      }
      d.close(); toast([tr('Project created.'), ...errors].join(' '), { tone: errors.length ? 'error' : 'ok' }); location.hash = `#/p/${id}`;
    } catch (err) { btn.disabled = false; invalid(f, tr(err.message)); }
  });
  $('[data-new="enquiry"]', d).addEventListener('submit', async (e) => {
    e.preventDefault(); const f = e.currentTarget;
    if (!f.name.value.trim()) return invalid(f, tr('Write their name.'), f.name);
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(f.email.value.trim())) return invalid(f, tr('Write their email address.'), f.email);
    const btn = $('button[type="submit"]', f); if (btn.disabled) return; btn.disabled = true;
    try { const id = await store.addRequest({ name: f.name.value.trim(), email: f.email.value.trim(), phone: f.phone.value.trim(), company: f.company.value.trim(), location: f.location.value.trim(), message: f.message.value.trim() });
      // Somebody owns it from the start (BP-R3-17): a task to answer it, for the person chosen.
      let taskError = '';
      if (store.addTask) await store.addTask({ title: tr('Answer the enquiry from {name}', { name: f.name.value.trim() }), kind: 'call', request_id: id, due_on: isoDay(), assignee_id: f.am.value || user.id }).catch((err) => { taskError = ` ${tr('Task')} · ${tr(err.message) || tr('Something went wrong. Please try again.')}`; });
      d.close(); toast(tr('Enquiry added.') + taskError, { tone: taskError ? 'error' : 'ok' }); location.hash = `#/enquiries/${id}`; }
    catch (err) { btn.disabled = false; invalid(f, tr(err.message)); }
  });
  const task = $('[data-new="task"]', d);
  bindLinkers(task);
  task.addEventListener('submit', async (e) => {
    e.preventDefault();
    const button = $('button[type="submit"]', task), project = picked(task, 'project');
    if (button.disabled) return;
    if (!task.title.value.trim()) return invalid(task, tr('Write what needs doing.'), task.title);
    const field = $('#qt-project', task);
    if (field.value.trim() && !project) return invalid(task, tr('Choose the project from the list.'), field);
    button.disabled = true;
    try {
      await store.addTask({ title: task.title.value.trim(), due_on: task.due.value || null, assignee_id: user.id, project_id: project?.id || null });
      d.close(); toast(tr('Task added.'), { tone: 'ok' });
    } catch (err) { button.disabled = false; invalid(task, tr(err.message)); }
  });
}

// ---------- Ctrl+K: find anything, go anywhere ----------
const PLACES = [['#/today', 'Today'], ['#/my', 'My work'], ['#/board', 'Projects'], ['#/list', 'Projects: list'], ['#/enquiries', 'Enquiries'], ['#/calendar', 'Calendar'], ['#/mail', 'Email'], ['#/companies', 'Companies'], ['#/quotes', 'Quotes'], ['#/owner', 'Dashboard'], ['#/playbook', 'Stage tasks']];
// CRM UI 2: each row of the palette shows what it is at a glance.
const PAL_ICON = { action: ICON.plus, place: ICON.arrow, project: ICON.board, enquiry: ICON.enquiries, company: ICON.companies, person: ICON.person, deep: ICON.search };
export async function palette(user, { q: start = '', enterSearch = false } = {}) {
  let moved = false; // from the search box, Enter before any arrow opens all the results, as the box always did
  if ($('dialog.qd-pal')) return;
  const d = dialog('qd-pal', `<form class="pal" role="search" data-pal><label class="visually-hidden" for="pal-q">${tr('Find or go to')}</label>
    <span class="pal-ico">${ICON.search}</span><input id="pal-q" type="search" autocomplete="off" placeholder="${esc(tr('Find a project, enquiry, company or person… or type a command'))}" role="combobox" aria-expanded="true" aria-controls="pal-list" aria-autocomplete="list">
    <kbd class="pal-k">Esc</kbd><button type="button" class="pal-x" data-close aria-label="${esc(tr('Close'))}">${ICON.close}</button></form><p class="note" role="status" data-search-status>${tr('Loading…')}</p><ul class="pal-list" id="pal-list" role="listbox"></ul>`);
  bindClose(d);
  const q = $('#pal-q', d), list = $('#pal-list', d);
  q.value = start; q.focus(); // typed in the search box of the app bar: carried over (BP-K-08)
  const status = $('[data-search-status]', d);
  let partial = false, deepFailed = false;
  const failed = () => { partial = true; return []; };
  // Enter can arrive before the staff directory loads. Never submit the page form.
  $('[data-pal]', d).addEventListener('submit', (e) => {
    e.preventDefault();
    if (q.value.trim()) { d.close(); location.hash = `#/search/${encodeURIComponent(q.value.trim())}`; }
  });
  const [projects, reqs, cos, ppl] = await Promise.all([store.listProjects().catch(failed), store.listRequests?.().catch(failed) || [], store.listCompanies?.().catch(failed) || [], store.listPeople?.().catch(failed) || []]);
  if (!d.open) return;
  const companies = new Map(cos.map((c) => [c.id, c.name]));
  const client = (p) => (p.owner && p.owner.role !== 'staff' ? p.owner.company || p.owner.full_name || '' : '');
  const items = [
    { kind: 'action', label: tr('New project from a call'), sub: tr('Command'), run: () => newDialog(user, 'project') },
    { kind: 'action', label: tr('New task'), sub: tr('Command'), run: () => newDialog(user, 'task') },
    ...PLACES.map(([href, l]) => ({ kind: 'place', label: tr(l), sub: tr('Go to'), href })),
    ...projects.map((p) => ({ kind: 'project', label: `${p.ref} · ${p.name}`, sub: [p.archived_at ? tr('archived') : '', tr(stage(p.stage).staffLabel || stage(p.stage).label), p.location, client(p)].filter(Boolean).join(' · '), href: `#/p/${p.id}`, hay: [p.ref, p.name, p.location, client(p), p.assignee?.full_name].join(' ') })),
    ...reqs.map((r) => ({ kind: 'enquiry', label: `${r.ref || ''} · ${r.name || r.email}`, sub: [tr('Enquiry'), r.company, r.location].filter(Boolean).join(' · '), href: `#/enquiries/${r.id}`, hay: [r.ref, r.name, r.email, r.company, r.location, r.phone].join(' ') })),
    ...cos.map((c) => ({ kind: 'company', label: c.name, sub: tr('Company'), href: `#/company/${c.id}`, hay: [c.name, c.email, c.phone].join(' ') })),
    ...ppl.map((p) => ({ kind: 'person', label: p.full_name, sub: [tr('Person'), companies.get(p.company_id)].filter(Boolean).join(' · '), href: p.company_id ? `#/company/${p.company_id}` : `#/people/${p.id}`, hay: [p.full_name, p.email, p.phone].join(' ') })),
  ];
  // Recently opened projects first when nothing is typed (kept in this browser only).
  let recent = []; try { recent = JSON.parse(localStorage.getItem('bp-crm-recent') || '[]'); } catch { /* private mode */ }
  let shown = [], at = 0;
  const fold = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ł/g, 'l');
  // Top-CRM audit 28.11.2026: what the team wrote (emails, notes, messages, openings, tasks, quotations) is searched
  // on the server (crm_search, migration 0057) and listed under the names found here.
  let deep = [], request = 0, timer = 0;
  const KIND = { mail: 'Email', attachment: 'Email attachment', document: 'Document', message: 'Message', task: 'Task', opening: 'Opening', quote: 'Quote' };
  const hrefOf = (h) => (h.kind === 'enquiry' ? `#/enquiries/${h.id}` : h.kind === 'company' ? `#/company/${h.id}` : h.kind === 'quote' ? `#/quotes/${h.id}` : h.kind === 'mail' || h.kind === 'attachment' ? `#/mail/${h.id}` : h.kind === 'document' && h.project_id ? `#/p/${h.project_id}?tab=documents` : h.project_id ? `#/p/${h.project_id}` : h.kind === 'task' ? '#/my' : '#/board');
  const ask = () => {
    clearTimeout(timer);
    const text = q.value.trim(), seq = ++request;
    if (!store.search || text.length < 3) return;
    timer = setTimeout(async () => {
      const hits = await store.search(text).catch(() => null);
      if (!d.open || seq !== request) return;
      if (!hits) { deepFailed = true; draw(); return; }
      const proj = new Map(projects.map((p) => [p.id, p]));
      deep = hits.filter((h) => KIND[h.kind]).map((h) => ({ kind: 'deep', label: `${tr(KIND[h.kind])}: ${h.title || ''}`, sub: [proj.get(h.project_id)?.ref, plainNote(h.snippet).replace(/\s+/g, ' ').slice(0, 120)].filter(Boolean).join(' · '), href: hrefOf(h) }));
      draw();
    }, 250);
  };
  const draw = () => {
    status.hidden = !partial && !deepFailed;
    status.textContent = status.hidden ? '' : tr('Some search results could not be loaded.');
    const words = fold(q.value).split(/\s+/).filter(Boolean);
    // A short number is a reference, not a piece of a phone number (BP-R4-35: "120" found real companies' phones).
    const shortNum = words.length === 1 && /^\d{1,5}$/.test(words[0]);
    const all = q.value.trim() ? [{ kind: 'place', label: tr('All results for “{q}”', { q: q.value.trim() }), sub: tr('Search everywhere'), href: `#/search/${encodeURIComponent(q.value.trim())}` }] : [];
    shown = words.length
      ? [...items.filter((x) => { const h = fold(`${x.label} ${x.sub} ${shortNum && ['company', 'person', 'enquiry'].includes(x.kind) ? '' : x.hay || ''}`); return words.every((w) => h.includes(w)); }).slice(0, 10), ...deep].slice(0, 17).concat(all)
      : [...recent.map((h) => items.find((x) => x.href === h)).filter(Boolean).slice(0, 5), ...items.filter((x) => x.kind === 'action' || x.kind === 'place')].slice(0, 14);
    at = Math.min(at, Math.max(0, shown.length - 1));
    list.innerHTML = shown.length ? shown.map((x, i) => `<li role="option" id="pal-${i}" aria-selected="${i === at}" class="pal-i pal-${x.kind}${i === at ? ' is-on' : ''}" data-i="${i}"><span class="pal-ic">${PAL_ICON[x.kind] || ''}</span><span class="pal-t">${esc(x.label)}</span><span class="pal-s">${esc(x.sub || '')}</span></li>`).join('') : `<li class="pal-none">${tr('Nothing found.')}</li>`;
    q.setAttribute('aria-activedescendant', shown.length ? `pal-${at}` : '');
    $('.pal-i.is-on', list)?.scrollIntoView({ block: 'nearest' });
  };
  const go = (x) => {
    if (!x) return;
    d.close();
    if (x.run) { x.run(); return; }
    location.hash = x.href;
  };
  q.addEventListener('input', () => { at = 0; moved = false; deepFailed = false; deep = []; draw(); ask(); });
  q.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); moved = true; at = Math.min(shown.length - 1, at + 1); draw(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); moved = true; at = Math.max(0, at - 1); draw(); }
    else if (e.key === 'Enter') { e.preventDefault(); if (enterSearch && !moved && q.value.trim()) { d.close(); location.hash = `#/search/${encodeURIComponent(q.value.trim())}`; return; } go(shown[at]); }
  });
  list.addEventListener('click', (e) => { const li = e.target.closest('[data-i]'); if (li) go(shown[Number(li.dataset.i)]); });
  draw(); if (q.value.trim()) ask();
  d.addEventListener('close', () => clearTimeout(timer));
}
// Remember the last projects opened, for the palette (this browser only; nothing is stored on the server).
export const rememberRecent = (hash) => {
  if (!/^#\/p\/[\w-]+$/.test(hash)) return;
  try { const r = JSON.parse(localStorage.getItem('bp-crm-recent') || '[]').filter((h) => h !== hash); r.unshift(hash); localStorage.setItem('bp-crm-recent', JSON.stringify(r.slice(0, 8))); } catch { /* private mode */ }
};

// ---------- keyboard ----------
// Ctrl+K or / opens the palette; N then P / N then T makes a new project or task; G then T/M/P/E/C/D goes to a place;
// ? shows the list. Never while typing; no single letter does anything on its own (BP-R3-18: typing "motyw" outside a
// field opened a new task). The letter shortcuts can be switched off in that list (kept in this browser).
const GO = { t: '#/today', m: '#/my', p: '#/board', l: '#/list', e: '#/enquiries', c: '#/calendar', d: '#/owner', q: '#/quotes', o: '#/companies', i: '#/mail' };
export const setKeysOff = (on) => { try { localStorage.setItem('bp-keys-off', on ? '1' : ''); } catch { /* private mode */ } };
export const keysOff = () => { try { return localStorage.getItem('bp-keys-off') === '1'; } catch { return false; } };
export function bindKeys(getUser) {
  let g = 0, n = 0;
  document.addEventListener('keydown', (e) => {
    const typing = e.target.closest?.('input:not([type=checkbox]), textarea, select, [contenteditable="true"], [role=grid]') || document.querySelector('dialog[open]');
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); if (!document.querySelector('dialog[open]')) palette(getUser()); return; }
    // Ctrl Z presses the Undo that is on the screen, as in the window for sorting (mail-sort.js).
    const undo = !typing && !e.altKey && !e.shiftKey && !e.repeat && e.key.toLowerCase() === ((e.ctrlKey || e.metaKey) ? 'z' : 'u') && document.querySelector('.toast.is-on .toast-btn:not(.toast-x)');
    if (undo && (e.ctrlKey || e.metaKey || !keysOff())) { e.preventDefault(); undo.click(); return; }
    if (typing || e.altKey || e.ctrlKey || e.metaKey) return;
    // "?" works even with the letters off, so the list (and the switch to turn them back on) is never out of reach (BP-R4-07).
    if (e.key === '?') { e.preventDefault(); keysHelp(); return; }
    if (keysOff()) return;
    if (e.key === '/') { e.preventDefault(); palette(getUser()); return; }
    if (g && Date.now() - g < 1200 && GO[e.key.toLowerCase()]) { e.preventDefault(); g = 0; location.hash = GO[e.key.toLowerCase()]; return; }
    g = 0;
    if (n && Date.now() - n < 1200 && ['p', 't'].includes(e.key.toLowerCase())) { e.preventDefault(); n = 0; newDialog(getUser(), e.key.toLowerCase() === 'p' ? 'project' : 'task'); return; }
    n = 0;
    if (e.key === 'g') g = Date.now();
    else if (e.key === 'n') n = Date.now();
    else if (/^#\/mail/.test(location.hash)) mailKey(e);
  });
}
// In Email only: J and K walk the list, R / A answer, E closes, P files on a project, X ticks the conversation; with some
// ticked, E and P are for all of them. T takes the open conversation, S moves the project's stage, W changes the status
// (data-mx-key, mail-crm.js); H, D, B: a colleague, a task, the calendar (mail-follow.js). Each presses the button on the screen.
function mailKey(e) {
  const k = e.key.toLowerCase();
  if (k === 'j' || k === 'k') {
    const rows = [...document.querySelectorAll('.mx-list .mx-row[data-thread]')], on = rows.indexOf(document.activeElement), sel = rows.findIndex((r) => r.classList.contains('is-sel'));
    const from = on >= 0 ? on : sel, to = rows[from < 0 ? 0 : from + (k === 'j' ? 1 : -1)];
    // The open conversation has just left the list: the next one is the one after it, not the first (mail-next.js).
    const after = k === 'j' && from < 0 && document.querySelector('[data-mx-read] [data-mn-next]');
    if (after) { e.preventDefault(); after.click(); return; }
    if (to) { e.preventDefault(); to.click(); to.focus(); }
    return;
  }
  const tick = k === 'x' && (document.activeElement?.closest('.mx-li') || document.querySelector('.mx-row.is-sel')?.closest('.mx-li'))?.querySelector('[data-mx-ck]');
  if (tick) { e.preventDefault(); tick.click(); return; }
  // F files where the CRM suggests: the ticked ones, the row the keyboard is on, or the open conversation.
  const li = document.activeElement?.closest('.mx-li'), bar = document.querySelector('.mx-bulk:not([hidden])');
  const offer = k === 'f' && (bar ? bar.querySelector('[data-mx-bulk="suggested"]:not([hidden])') : li?.querySelector('[data-mx-quick="suggested"]') || ((!li || li.querySelector('.is-sel')) && document.querySelector('[data-mx-read] [data-mc-file]')));
  if (offer) { e.preventDefault(); if (!offer.disabled && offer.getClientRects().length) offer.click(); return; }
  // On a row the keyboard is on, or for the ticked ones, H and T need nothing open (mail-bulk.js).
  if ('ht'.includes(k) && (bar || (li && !li.querySelector('.is-sel')))) { e.preventDefault(); document.dispatchEvent(new CustomEvent('mx:key', { detail: { k, id: bar ? null : li.dataset.li } })); return; }
  const follow = { h: 'give', d: 'task', b: 'book' }[k], does = follow && document.querySelector(`[data-mx-read] [data-mf-do="${follow}"]`);
  if (does) { e.preventDefault(); does.click(); return; }
  const many = document.querySelector({ e: '.mx-bulk:not([hidden]) [data-mx-bulk="done"]', p: '.mx-bulk:not([hidden]) [data-mx-bulk="project"]' }[k] || 'none');
  if (many) { e.preventDefault(); if (!many.disabled) many.click(); return; }
  // R or A on a row of the list, with nothing open beside it: that conversation opens, and the answer with it.
  const onRow = 'ra'.includes(k) && !document.querySelector('[data-mx-read] [data-mx-act]') && document.activeElement?.closest?.('.mx-list .mx-row[data-thread]');
  if (onRow) onRow.click();
  const b = document.querySelector({ r: '[data-mx-read] [data-mx-act="reply"]', a: '[data-mx-read] [data-mx-act="replyAll"]', e: '[data-mx-read] [data-mx-handled]', p: '[data-mx-read] [data-mx-pin]' }[k] || `[data-mx-read] [data-mx-key="${/^[a-z]$/.test(k) ? k : '-'}"]`);
  if (b && !b.disabled && b.getClientRects().length) { e.preventDefault(); b.click(); }
}
export function keysHelp() {
  const groups = [
    ['Email: answer', [['R', 'Reply'], ['A', 'Reply all'], ['Ctrl Enter', 'Check the answer, then send it'], ['Esc', 'Back to the text, then close (the draft stays)']]],
    ['Email: decide', [['E', 'No reply needed'], ['W', 'Put off, remind, history'], ['T', 'I answer it'], ['H', 'Give it to a colleague'], ['F', 'File where suggested'], ['P', 'File on project'], ['S', 'Stage of the project'], ['D', 'Task from this email'], ['B', 'Put it in the calendar'], ['I', 'Show or hide the details']]],
    ['Email: move and select', [['J  K', 'Next, previous'], ['X', 'Select the conversation'], ['Shift click', 'Select a range'], ['Shift X', 'Select everything from this sender'], ['Ctrl A', 'Select the whole list'], ['Esc', 'Clear the selection']]],
    ['Everywhere', [['Ctrl Z  U', 'Undo'], ['Ctrl K  /', 'Find or go to'], ['N P', 'New project from a call'], ['N T', 'New task'], ['?', 'This list']]],
    ['Go to', [['G I', 'Email'], ['G T', 'Today'], ['G P', 'Projects'], ['G L', 'Projects: list'], ['G C', 'Calendar'], ['G M', 'My work'], ['G E', 'Enquiries'], ['G O', 'Companies'], ['G Q', 'Quotes'], ['G D', 'Dashboard']]],
  ];
  const d = dialog('qd-keys', `${head(tr('Keyboard shortcuts'))}<div class="keys">${groups.map(([h, rows]) => `<section><h3>${tr(h)}</h3><dl>${rows.map(([k, l]) => `<div><dt>${k.split('  ').map((x) => `<kbd>${esc(x)}</kbd>`).join(' ')}</dt><dd>${esc(tr(l))}</dd></div>`).join('')}</dl></section>`).join('')}</div>
    <label class="consent"><input type="checkbox" data-keys-off ${keysOff() ? 'checked' : ''}> <span>${tr('Switch off the letter shortcuts (Ctrl K stays)')}</span></label>`);
  d.querySelector('[data-keys-off]').addEventListener('change', (e) => { try { localStorage.setItem('bp-keys-off', e.currentTarget.checked ? '1' : ''); } catch { /* private mode */ } });
  bindClose(d);
}

// ---------- @mentions ----------
// Typing "@" in a team note lists the team; picking one writes "@Firstname" (what the database trigger looks for,
// migration 0050) and the line under the box says who will be told. UX audit U2.
export function bindMentions(ta, staff) {
  if (!ta || ta.dataset.mentions) return; ta.dataset.mentions = '1';
  const people = (staff || []).filter((s) => s.full_name).map((s) => ({ id: s.id, name: s.full_name, first: s.full_name.split(/\s+/)[0] }));
  if (!people.length) return;
  const box = document.createElement('ul'); box.className = 'mention-list'; box.setAttribute('role', 'listbox'); box.id = `${ta.id}-mentions`; box.hidden = true;
  const who = document.createElement('p'); who.className = 'hint mention-who'; who.setAttribute('aria-live', 'polite');
  ta.after(box); box.after(who);
  ta.setAttribute('aria-controls', box.id); ta.setAttribute('aria-autocomplete', 'list');
  let shown = [], at = 0;
  const word = () => { const m = ta.value.slice(0, ta.selectionStart).match(/(^|\s)@([\p{L}'-]*)$/u); return m ? m[2] : null; };
  const tellWho = () => { const named = people.filter((p) => new RegExp(`(^|\\s)@${p.first}(?![\\p{L}])`, 'iu').test(ta.value)); who.textContent = named.length ? tr('Will tell: {names}', { names: named.map((p) => p.name).join(', ') }) : ''; };
  const draw = () => {
    const w = word();
    shown = w == null ? [] : people.filter((p) => p.name.toLowerCase().split(/\s+/).some((x) => x.startsWith(w.toLowerCase()))).slice(0, 6);
    at = Math.min(at, Math.max(0, shown.length - 1));
    box.hidden = !shown.length;
    box.innerHTML = shown.map((p, i) => `<li role="option" id="${box.id}-${i}" aria-selected="${i === at}" class="${i === at ? 'is-on' : ''}" data-i="${i}">${esc(p.name)}</li>`).join('');
    ta.setAttribute('aria-expanded', String(!box.hidden));
    if (shown.length) ta.setAttribute('aria-activedescendant', `${box.id}-${at}`); else ta.removeAttribute('aria-activedescendant');
  };
  const pick = (p) => {
    const end = ta.selectionStart, start = ta.value.slice(0, end).lastIndexOf('@');
    ta.value = `${ta.value.slice(0, start)}@${p.first} ${ta.value.slice(end)}`;
    const c = start + p.first.length + 2; ta.setSelectionRange(c, c); ta.dataset.dirty = '1';
    box.hidden = true; shown = []; tellWho(); ta.focus();
  };
  ta.addEventListener('input', () => { at = 0; draw(); tellWho(); });
  ta.addEventListener('keydown', (e) => {
    if (box.hidden || !shown.length) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); at = (at + 1) % shown.length; draw(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); at = (at - 1 + shown.length) % shown.length; draw(); }
    else if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); pick(shown[at]); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); box.hidden = true; }
  });
  box.addEventListener('mousedown', (e) => { const li = e.target.closest('[data-i]'); if (li) { e.preventDefault(); pick(shown[Number(li.dataset.i)]); } });
  ta.addEventListener('blur', () => setTimeout(() => { box.hidden = true; }, 150));
  tellWho();
}
