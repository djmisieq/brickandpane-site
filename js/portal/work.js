// How the team works (projects audit 26.11.2026, teamwork review). STAFF ONLY: imported by admin.js alone.
//  - My work: one person's tasks by when they are due, what they gave to others, the projects to chase today, the
//    calendar for the week and the notes that mention them; the owner can open anyone's, and hand it all over to
//    someone else for a holiday in one step.
//  - Calendar: surveys, deliveries, fitting and service visits (migration 0050) by week or month, with clashes of a
//    crew or a person on the same day, and an .ics file to send to a crew.
//  - Stage playbook: the tasks each stage starts, edited by the team.
import { store } from './store.js';
import { ALL_STAGES, STAGES, esc, fmtDay, fmtMoney, stageBadge, stageLabel, noteTitle, noteBody, $, $$, toast, softDelete, looksAfter } from './core.js';
import { tr } from './i18n.js';
import { waitingNow, portalHref, portalLate, portalKind } from './mail.js';
import { loadTasks, item as taskItem, bindTasks, taskLate, taskTitle } from './tasks.js';
import { names } from './linker.js';
import { BOOKING_KINDS, WAITING, t } from './project.js';
import { ICON } from './icons.js';
import { confirmClientAction } from './flows.js';

const DAY = 86400e3;
const isoDay = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const today = () => isoDay(new Date());
const plus = (iso, n) => { const d = new Date(`${iso}T12:00:00`); d.setDate(d.getDate() + n); return isoDay(d); };
const monday = (iso) => { const d = new Date(`${iso}T12:00:00`); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return isoDay(d); };

// ---------- My work ----------
let whose = null, handoverOpen = false; // CRM UI 2: the folded hand-over stays open through a live redraw
export async function myWorkView(app, nav, user) {
  document.title = `${tr('My work')} | CRM`;
  whose ||= user.id;
  const [tasks, projects, staff, notes, nameOf] = await Promise.all([loadTasks({ open: true }), store.listProjects(), store.listStaff(), store.notifications().catch(() => []), names()]);
  const bookings = store.listBookings ? await store.listBookings({ from: today(), to: plus(today(), 7) }).catch(() => []) : [];
  const me = staff.find((s) => s.id === whose) || user, mine = whose === user.id;
  const pOf = (id) => projects.find((p) => p.id === id);
  const label = (t) => { const p = pOf(t.project_id); return p ? { project: `${p.ref} · ${p.name}`, href: `#/p/${p.id}` } : t.request_id ? { project: tr('Enquiry'), href: `#/enquiries/${t.request_id}` } : {}; };
  const open = (tasks || []).filter((t) => t.assignee_id === whose || (!t.assignee_id && t.created_by === whose));
  const t0 = today(), wk = plus(t0, 7);
  const buckets = [
    ['late', 'Late', open.filter(taskLate)],
    ['today', 'Today', open.filter((t) => t.due_on === t0)],
    ['week', 'Next 7 days', open.filter((t) => t.due_on > t0 && t.due_on <= wk)],
    ['later', 'Later', open.filter((t) => t.due_on > wk)],
    ['nodate', 'No date', open.filter((t) => !t.due_on)],
  ];
  // Tasks the CRM made on a project nobody looks after yet: nobody's list had them (audit 24.12.2026).
  const nobody = (tasks || []).filter((t) => !t.assignee_id && !t.created_by);
  // Emails and portal messages waiting for this person's answer, the same ones as in Email under "Mine".
  const { threads, portal, incomplete } = await waitingNow();
  const waits = [...threads.filter((t) => (t.assignee ? t.assignee === whose : t.projects.some((id) => looksAfter(pOf(id), whose)))).map((t) => ({ href: `#/mail/${t.id}`, late: t.hot, title: `${t.party}: ${t.subject || tr('(no subject)')}`, sub: t.projects.map((id) => pOf(id)?.ref).filter(Boolean).join(', ') || tr('Not on a project'), at: t.since })),
    ...portal.filter((x) => pOf(x.project_id) && looksAfter(pOf(x.project_id), whose)).map((x) => ({ href: portalHref(x), late: portalLate(x), title: `${x.who}: ${String(x.body || '').slice(0, 90)}`, sub: `${pOf(x.project_id).ref} · ${portalKind(x)}`, at: x.at }))].sort((a, b) => String(a.at).localeCompare(String(b.at)));
  const given = (tasks || []).filter((t) => t.created_by === whose && t.assignee_id && t.assignee_id !== whose);
  const myProjects = projects.filter((p) => looksAfter(p, whose) && !['completed', 'closed'].includes(p.stage));
  // Handing over moves the first place only: on a project they share, the other owner stays where they are.
  const toHand = myProjects.filter((p) => p.assignee_id === whose);
  const chase = myProjects.filter((p) => p.internal?.waiting_on && p.internal.chase_on && p.internal.chase_on <= t0);
  const waiting = myProjects.filter((p) => p.internal?.waiting_on && !chase.includes(p));
  const myBookings = bookings.filter((b) => b.staff_id === whose || looksAfter(pOf(b.project_id), whose));
  const mentions = mine ? notes.filter((n) => ['mention', 'task', 'assigned'].includes(n.type) && !n.read_at) : [];
  const list = (arr, empty) => (arr.length ? `<ul class="task-list">${arr.map((t) => taskItem(t, staff, label(t))).join('')}</ul>` : `<p class="note">${tr(empty)}</p>`);
  const prow = (p, sub) => `<li><a class="today-row" href="#/p/${esc(p.id)}"><span class="today-t">${esc(p.ref)} · ${esc(p.name)}</span><span class="today-s">${sub}</span></a></li>`;
  app.innerHTML = `<div class="container-wide section-tight" id="my-work">
    <div class="dash-head"><div><span class="eyebrow">${esc(fmtDay(new Date().toISOString()))}</span><h1 class="app-h1">${mine ? tr('My work') : tr('Work of {name}', { name: esc(me.full_name || '') })}</h1></div>
      <dl class="stats"><div class="stat ${buckets[0][2].length ? 'is-you' : ''}"><dt>${tr('Late')}</dt><dd>${buckets[0][2].length}</dd></div><div class="stat"><dt>${tr('Today')}</dt><dd>${buckets[1][2].length}</dd></div><div class="stat ${chase.length ? 'is-you' : ''}"><dt>${tr('Chase today')}</dt><dd>${chase.length}</dd></div><div class="stat"><dt>${tr('Projects')}</dt><dd>${myProjects.length}</dd></div></dl></div>
    <div class="board-tools mw-tools">${nav}
      <label class="visually-hidden" for="mw-who">${tr('Whose work')}</label><select id="mw-who" data-mw-who>${staff.map((s) => `<option value="${esc(s.id)}" ${s.id === whose ? 'selected' : ''}>${esc(s.id === user.id ? tr('Me ({name})', { name: s.full_name }) : s.full_name)}</option>`).join('')}</select>
      <a class="btn btn-sm btn-text" href="#/playbook">${ICON.book}<span>${tr('Stage playbook')}</span></a></div>
    <div class="work-grid">
      <div data-tasks data-project="" data-request="">
        <form class="quick-task" data-quick-task novalidate><label class="visually-hidden" for="qt-mw">${tr('New task')}</label><input id="qt-mw" name="title" maxlength="300" enterkeyhint="done" placeholder="${esc(tr('New task'))}"><label class="visually-hidden" for="qt-mw-due">${tr('Due')}</label><input id="qt-mw-due" name="due" type="date" value="${t0}"><button type="submit" class="icon-btn" aria-label="${tr('Add task')}" title="${tr('Add task')}">${ICON.plus}</button></form>
        ${incomplete ? `<p class="callout tone-danger" role="alert">${esc(tr('The waiting list may be incomplete.'))}</p>` : ''}
        ${waits.length ? `<section class="today-sec" id="mw-mail"><h2 class="panel-h">${tr('Waiting for us')} <span class="today-n">${waits.length}</span></h2><ul class="today-list">${waits.map((x) => `<li><a class="today-row${x.late ? ' is-late' : ''}" href="${esc(x.href)}"><span class="today-t">${esc(x.title)}</span><span class="today-s">${esc(x.sub)}</span><span class="today-age">${esc(fmtDay(x.at))}</span></a></li>`).join('')}</ul></section>` : ''}
        ${buckets.map(([id, name, arr]) => `<section class="today-sec${arr.length ? '' : ' is-empty'}" id="mw-${id}"><h2 class="panel-h">${tr(name)} <span class="today-n">${arr.length}</span></h2>${list(arr, id === 'late' ? 'Nothing late.' : 'Nothing here.')}</section>`).join('')}
        ${nobody.length ? `<section class="today-sec" id="mw-nobody"><h2 class="panel-h">${tr('Nobody’s yet')} <span class="today-n">${nobody.length}</span></h2>${list(nobody, '')}</section>` : ''}
        <section class="today-sec${given.length ? '' : ' is-empty'}" id="mw-given"><h2 class="panel-h">${tr('Given to others')} <span class="today-n">${given.length}</span></h2>${list(given, 'Nothing given to others.')}</section>
      </div>
      <div>
        ${mentions.length ? `<section class="today-sec" id="mw-mentions"><h2 class="panel-h">${tr('For you')} <span class="today-n">${mentions.length}</span></h2><ul class="today-list">${mentions.map((n) => `<li><a class="today-row" href="${n.project_id ? `#/p/${esc(n.project_id)}` : '#/my'}" data-note="${esc(n.id)}"><span class="today-t">${esc(noteTitle(n.title))}</span><span class="today-s">${esc(noteBody(n.body || ''))}</span></a></li>`).join('')}</ul></section>` : ''}
        <section class="today-sec${chase.length ? '' : ' is-empty'}" id="mw-chase"><h2 class="panel-h">${tr('Chase today')} <span class="today-n">${chase.length}</span></h2>${chase.length ? `<ul class="today-list">${chase.map((p) => prow(p, `${esc(tr('Waiting on {who}', { who: tr(WAITING[p.internal.waiting_on]) }))}${p.internal.waiting_note ? `: ${esc(p.internal.waiting_note)}` : ''}`)).join('')}</ul>` : `<p class="note">${tr('Nobody to chase today.')}</p>`}</section>
        <section class="today-sec" id="mw-week"><h2 class="panel-h">${tr('Calendar, next 7 days')} <span class="today-n">${myBookings.length}</span></h2>${myBookings.length ? `<ul class="today-list">${myBookings.map((b) => { const p = pOf(b.project_id); return `<li><a class="today-row" href="#/p/${esc(b.project_id)}"><span class="today-t">${esc(tr(BOOKING_KINDS[b.kind] || b.kind))} · ${esc(fmtDay(b.starts_on))}</span><span class="today-s">${esc(p ? `${p.ref} · ${p.name}` : '')}${b.crew_company_id ? ` · ${esc(nameOf(b.crew_company_id))}` : ''}</span></a></li>`; }).join('')}</ul>` : `<p class="note">${tr('Nothing booked.')} <a href="#/calendar">${tr('Open the calendar')}</a></p>`}</section>
        <section class="today-sec"><h2 class="panel-h">${tr('Projects I look after')} <span class="today-n">${myProjects.length}</span></h2>${myProjects.length ? `<ul class="today-list">${myProjects.map((p) => prow(p, `${stageBadge(p.stage, 'staff')}${p.internal?.waiting_on ? ` <span class="tag tag-wait">${esc(tr(WAITING[p.internal.waiting_on]))}</span>` : ''}`)).join('')}</ul>` : `<p class="note">${tr('No open projects.')}</p>`}${waiting.length ? `<p class="note">${tr('{n} waiting on others.', { n: waiting.length })}</p>` : ''}</section>
        <details class="ctl ho-fold" data-handover-fold ${handoverOpen ? 'open' : ''}><summary class="panel-h">${ICON.swap}<span>${tr('Hand over (holiday, sick leave)')}</span></summary>
        <form data-handover novalidate>
          <p class="hint">${tr('Gives every open task and every open project of {name} to someone else. Each one is logged and the new person is told.', { name: esc(me.full_name || '') })}</p>
          <div class="field"><label for="ho-to">${tr('To')}</label><select id="ho-to" name="to"><option value="">${tr('Choose…')}</option>${staff.filter((s) => s.id !== whose).map((s) => `<option value="${esc(s.id)}">${esc(s.full_name)}</option>`).join('')}</select></div>
          <label class="consent"><input type="checkbox" name="sure"> <span>${tr('Hand over {t} tasks and {p} projects', { t: open.length, p: toHand.length })}</span></label>
          <button class="btn btn-sm btn-ghost" type="submit">${tr('Hand over')}</button></form></details>
      </div>
    </div></div>`;
  bindTasks(app, user);
  // UX audit U1: a task is added where the tasks are read; Enter saves it for the person whose work this is.
  $('[data-quick-task]', app)?.addEventListener('submit', async (e) => {
    e.preventDefault(); const f = e.currentTarget, title = f.title.value.trim();
    if (!title) { f.title.focus(); return; }
    const save = f.querySelector('button[type=submit]');
    if (save.disabled) return;
    save.disabled = true;
    try { await store.addTask({ title, due_on: f.due.value || null, assignee_id: whose }); if (f.title.value.trim() === title) { f.title.value = ''; delete f.title.dataset.dirty; } toast(tr('Task added.'), { tone: 'ok' }); } catch (err) { toast(tr(err.message), { tone: 'error' }); }
    finally { save.disabled = false; }
  });
  $('[data-mw-who]', app).addEventListener('change', (e) => { whose = e.target.value; myWorkView(app, nav, user); });
  $$('[data-note]', app).forEach((a) => a.addEventListener('click', () => store.markRead([a.dataset.note])));
  $('[data-handover-fold]', app)?.addEventListener('toggle', (e) => { handoverOpen = e.currentTarget.open; });
  $('[data-handover]', app).addEventListener('submit', async (e) => {
    e.preventDefault(); const f = e.currentTarget;
    if (!f.to.value) { f.to.focus(); toast(tr('Choose who takes it over.')); return; }
    if (!f.sure.checked) { toast(tr('Tick the box to hand it over.')); return; }
    const btn = $('button[type="submit"]', f), assignee = f.to.value;
    if (btn.disabled) return;
    btn.disabled = true;
    try {
      if (toHand.length) {
        const effect = tr('The client portal will show a change of project contact for {refs}.', { refs: toHand.map((p) => p.ref).join(', ') });
        if (!await confirmClientAction(effect) || !f.isConnected) return;
      }
      let queued = false;
      for (const t of open) if (await store.updateTask(t.id, { assignee_id: assignee }) === null) queued = true;
      for (const p of toHand) if (await store.updateProject(p.id, { assignee_id: assignee }) === null) queued = true;
      if (!queued) toast(tr('Handed over.'));
    } catch (err) { toast(tr(err.message)); }
    finally { btn.disabled = false; }
  });
}

// ---------- Calendar ----------
let anchor = null, mode = 'week', calWho = '', calKind = '';
const ics = (rows) => {
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  const txt = (s) => String(s || '').replace(/[\\,;]/g, (c) => `\\${c}`).replace(/\n/g, '\\n');
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Brick & Pane//CRM//EN', 'CALSCALE:GREGORIAN',
    ...rows.flatMap((r) => ['BEGIN:VEVENT', `UID:${r.id}@brickandpane.co.uk`, `DTSTAMP:${stamp}`, `DTSTART;VALUE=DATE:${r.starts_on.replace(/-/g, '')}`, `DTEND;VALUE=DATE:${plus(r.ends_on, 1).replace(/-/g, '')}`,
      `SUMMARY:${txt(r.summary)}`, `LOCATION:${txt(r.location)}`, `DESCRIPTION:${txt(r.description)}`, 'END:VEVENT']), 'END:VCALENDAR'].join('\r\n');
};
const DEADLINES = { due: 'Update due', po: 'Delivery promised', pay: 'Instalment due', task: 'Task due' };
export async function calendarView(app, nav, user) {
  document.title = `${tr('Calendar')} | CRM`;
  anchor ||= today();
  const start = mode === 'week' ? monday(anchor) : monday(`${anchor.slice(0, 8)}01`);
  const days = mode === 'week' ? 7 : 42, end = plus(start, days - 1);
  const [bookings, projects, staff, nameOf, everyBooking] = await Promise.all([store.listBookings ? store.listBookings({ from: start, to: end }).catch(() => []) : [], store.listProjects(), store.listStaff(), names(), store.listBookings ? store.listBookings({ from: today() }).catch(() => []) : []]);
  // UX audit U2: what still needs a date. An ordered project needs a survey; one being made needs its fitting.
  const NEEDS = { accepted: 'survey', survey: 'install', drawings: 'install', production: 'install', delivery: 'install' };
  const toSchedule = projects.filter((p) => NEEDS[p.stage] && !everyBooking.some((b) => b.project_id === p.id && b.kind === NEEDS[p.stage]));
  const pOf = (id) => projects.find((p) => p.id === id);
  const shown = bookings.filter((b) => (!calWho || b.staff_id === calWho || looksAfter(pOf(b.project_id), calWho)) && (!calKind || b.kind === calKind));
  // The client's delivery and fitting dates, where no booking of that kind covers them yet.
  const client = projects.flatMap((p) => [['delivery', p.delivery_at], ['install', p.install_at]].filter(([, at]) => at && at.slice(0, 10) >= start && at.slice(0, 10) <= end)
    .filter(([k, at]) => !bookings.some((b) => b.project_id === p.id && b.kind === k && b.starts_on <= at.slice(0, 10) && b.ends_on >= at.slice(0, 10)))
    .map(([k, at]) => ({ id: `c-${p.id}-${k}`, project_id: p.id, kind: k, starts_on: at.slice(0, 10), ends_on: at.slice(0, 10), clientOnly: true })))
    .filter((b) => (!calKind || b.kind === calKind) && (!calWho || looksAfter(pOf(b.project_id), calWho)));
  // Deadlines next to the bookings (BP-K-14): the project's "update by" date, deliveries promised on orders, instalments due
  // and tasks due. They show faded, like client dates, and open the project.
  const [pays, orders, dueTasks] = await Promise.all([store.allPayments ? store.allPayments().catch(() => []) : [], store.allOrders ? store.allOrders().catch(() => []) : [], loadTasks({ open: true }).catch(() => [])]);
  const inRange = (d) => d && d >= start && d <= end;
  const mark = (id, project_id, kind, d, note = '') => ({ id, project_id, kind, starts_on: d, ends_on: d, clientOnly: true, deadline: true, note });
  const deadlines = [
    ...projects.filter((p) => !p.archived_at && p.due_at && inRange(p.due_at.slice(0, 10))).map((p) => mark(`due-${p.id}`, p.id, 'due', p.due_at.slice(0, 10))),
    ...(orders || []).filter((o) => inRange(String(o.eta || '').slice(0, 10))).map((o) => mark(`po-${o.id}`, o.project_id, 'po', String(o.eta).slice(0, 10), `${o.po_number} · ${o.supplier}`)),
    ...(pays || []).filter((x) => !x.paid_at && inRange(String(x.due_date || '').slice(0, 10))).map((x, i) => mark(`pay-${x.project_id}-${i}`, x.project_id, 'pay', String(x.due_date).slice(0, 10))),
    ...(dueTasks || []).filter((x) => x.project_id && inRange(x.due_on)).map((x) => mark(`tk-${x.id}`, x.project_id, 'task', x.due_on, taskTitle(x))),
  ].filter((b) => !calKind || calKind === 'deadline').filter((b) => !calWho || looksAfter(pOf(b.project_id), calWho));
  const all = [...shown, ...client, ...deadlines];
  // Instalments still to be paid with no due date: they cannot sit on a day, so they are listed (BP-K-14).
  const undated = (pays || []).filter((x) => !x.paid_at && !x.due_date && pOf(x.project_id) && !pOf(x.project_id).archived_at && !['closed', 'completed'].includes(pOf(x.project_id).stage) && (!calWho || looksAfter(pOf(x.project_id), calWho)));
  // A crew or a person on two jobs the same day.
  const clash = new Set();
  for (let i = 0; i < days; i++) {
    const d = plus(start, i), on = shown.filter((b) => b.starts_on <= d && b.ends_on >= d);
    const by = (k) => { const m = {}; on.forEach((b) => { if (b[k]) (m[b[k]] ||= []).push(b.id); }); Object.values(m).filter((x) => x.length > 1).flat().forEach((id) => clash.add(`${id}|${d}`)); };
    by('crew_company_id'); by('staff_id');
  }
  const entry = (b, d) => { const p = pOf(b.project_id); return `<a class="cal-e cal-${esc(b.kind)}${b.clientOnly ? ' is-client' : ''}${clash.has(`${b.id}|${d}`) ? ' is-clash' : ''}" href="#/p/${esc(b.project_id)}" title="${esc([p?.name, nameOf(b.crew_company_id), staff.find((s) => s.id === b.staff_id)?.full_name, b.note].filter(Boolean).join(' · '))}">
    <span class="cal-k">${esc(tr(BOOKING_KINDS[b.kind] || DEADLINES[b.kind] || b.kind))}${b.note ? ` · ${esc(b.note)}` : ''}${b.clientOnly && !b.deadline ? ` · ${tr('client date')}` : ''}${clash.has(`${b.id}|${d}`) ? ` · ${tr('clash')}` : ''}</span><span class="cal-p">${esc(p ? `${p.ref} · ${p.name}` : '')}</span>${b.crew_company_id || b.staff_id ? `<span class="cal-w">${esc([nameOf(b.crew_company_id), staff.find((s) => s.id === b.staff_id)?.full_name].filter(Boolean).join(' · '))}</span>` : ''}</a>`; };
  const cells = Array.from({ length: days }, (_, i) => plus(start, i));
  const month = anchor.slice(0, 7), t0 = today();
  // CRM UI 2: a day reads as its number, large, with the weekday beside it on a phone (the header row has it on a
  // computer); the full date stays for screen readers. Tools as small pills with an icon.
  const loc = document.documentElement.lang === 'pl' ? 'pl-PL' : 'en-GB';
  const dayHead = (d) => { const x = new Date(`${d}T12:00:00`); return `<span class="cal-n"><span class="visually-hidden">${esc(fmtDay(`${d}T12:00:00`))}</span><span class="cal-dn" aria-hidden="true">${x.getDate()}</span><span class="cal-wd" aria-hidden="true">${esc(x.toLocaleDateString(loc, { weekday: 'short' }))}</span></span>`; };
  const ico = (p) => `<svg class="ico" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`;
  const title = mode === 'week' ? tr('Week of {date}', { date: fmtDay(`${start}T12:00:00`) }) : new Date(`${anchor.slice(0, 8)}15T12:00:00`).toLocaleDateString(loc, { month: 'long', year: 'numeric' });
  app.innerHTML = `<div class="container-wide section-tight" id="calendar">
    <div class="dash-head"><div><h1 class="app-h1">${tr('Calendar')}</h1><p class="note">${esc(title)}${clash.size ? ` · <strong class="kn-late">${tr('{n} clashes', { n: new Set([...clash].map((x) => x.split('|')[0])).size })}</strong>` : ''}</p></div></div>
    <div class="board-tools">${nav}</div>
    <div class="board-tools cal-tools">
      <div class="seg" role="group" aria-label="${tr('Move')}"><button type="button" data-cal="-1" aria-label="${tr('Earlier')}">‹</button><button type="button" data-cal="0">${tr('Today')}</button><button type="button" data-cal="1" aria-label="${tr('Later')}">›</button></div>
      <div class="seg" role="group" aria-label="${tr('View')}"><button type="button" data-cal-mode="week" aria-pressed="${mode === 'week'}" class="${mode === 'week' ? 'is-on' : ''}">${tr('Week')}</button><button type="button" data-cal-mode="month" aria-pressed="${mode === 'month'}" class="${mode === 'month' ? 'is-on' : ''}">${tr('Month')}</button></div>
      <label class="visually-hidden" for="cal-who">${tr('Whose')}</label><select id="cal-who" data-cal-who><option value="">${tr('Everyone')}</option>${staff.map((s) => `<option value="${esc(s.id)}" ${s.id === calWho ? 'selected' : ''}>${esc(s.id === user.id ? tr('Me ({name})', { name: s.full_name }) : s.full_name)}</option>`).join('')}</select>
      <label class="visually-hidden" for="cal-kind">${tr('What')}</label><select id="cal-kind" data-cal-kind><option value="">${tr('Everything')}</option><option value="deadline" ${calKind === 'deadline' ? 'selected' : ''}>${tr('Deadlines')}</option>${Object.entries(BOOKING_KINDS).map(([k, v]) => `<option value="${k}" ${k === calKind ? 'selected' : ''}>${esc(tr(v))}</option>`).join('')}</select>
      <a class="btn btn-sm btn-ghost g-tool" href="#/timeline" title="${esc(tr('Timeline'))}">${ico('<path d="M4 6h9M8 12h12M4 18h7"/>')}<span class="g-bt">${tr('Timeline')}</span></a><button type="button" class="btn btn-sm btn-ghost g-tool" data-cal-ics ${shown.length ? '' : 'disabled'} title="${esc(tr('Download .ics'))}">${ico('<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>')}<span class="g-bt">${tr('Download .ics')}</span></button>
    </div>
    <ul class="cal-legend" aria-label="${tr('Colours')}">${Object.entries(BOOKING_KINDS).map(([k, v]) => `<li class="cal-${k}">${esc(tr(v))}</li>`).join('')}<li class="is-clash">${tr('clash')}</li></ul>
    <div class="cal cal-${mode}">
      ${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => `<div class="cal-h" aria-hidden="true">${tr(d)}</div>`).join('')}
      ${cells.map((d) => { const on = all.filter((b) => b.starts_on <= d && b.ends_on >= d); return `<div class="cal-d${d === t0 ? ' is-today' : ''}${mode === 'month' && d.slice(0, 7) !== month ? ' is-out' : ''}${new Date(`${d}T12:00:00`).getDay() % 6 ? '' : ' is-weekend'}" data-day="${d}">
        ${dayHead(d)}<div class="cal-es">${on.map((b) => entry(b, d)).join('')}</div></div>`; }).join('')}
    </div>
    <p class="hint">${tr('Bookings are added on the project card, in Dates & bookings. Client dates without a booking show faded.')}</p>
    <section class="today-sec cal-todo" aria-labelledby="cal-todo-h"><h2 class="panel-h" id="cal-todo-h">${tr('To schedule')} <span class="today-n">${toSchedule.length}</span></h2>
      ${toSchedule.length ? `<ul class="today-list">${toSchedule.map((p) => `<li><a class="today-row" href="#/p/${esc(p.id)}"><span class="today-t">${esc(p.ref)} · ${esc(p.name)}</span><span class="today-s">${esc(tr('needs a {what} date', { what: tr(NEEDS[p.stage] === 'install' ? 'fitting' : 'survey') }))}${p.location ? ` · ${esc(p.location)}` : ''}</span></a></li>`).join('')}</ul>` : `<p class="note">${tr('Every ordered project has its next date.')}</p>`}
    </section>
    ${undated.length ? `<section class="today-sec" aria-labelledby="cal-pay-h"><h2 class="panel-h" id="cal-pay-h">${tr('Instalments without a due date')} <span class="today-n">${undated.length}</span></h2><ul class="today-list">${undated.map((x) => { const p = pOf(x.project_id); return `<li><a class="today-row" href="#/p/${esc(p.id)}?tab=money"><span class="today-t">${esc(tr(x.label))} · ${esc(fmtMoney(x.amount))}</span><span class="today-s">${esc(p.ref)} · ${esc(p.name)}</span></a></li>`; }).join('')}</ul></section>` : ''}
  </div>`;
  const again = () => calendarView(app, nav, user);
  $$('[data-cal]', app).forEach((b) => b.addEventListener('click', () => { const n = +b.dataset.cal; anchor = n === 0 ? today() : mode === 'week' ? plus(anchor, 7 * n) : (() => { const d = new Date(`${anchor.slice(0, 8)}15T12:00:00`); d.setMonth(d.getMonth() + n); return isoDay(d); })(); again(); }));
  $$('[data-cal-mode]', app).forEach((b) => b.addEventListener('click', () => { mode = b.dataset.calMode; again(); }));
  $('[data-cal-who]', app).addEventListener('change', (e) => { calWho = e.target.value; again(); });
  $('[data-cal-kind]', app).addEventListener('change', (e) => { calKind = e.target.value; again(); });
  $('[data-cal-ics]', app).addEventListener('click', () => {
    const rows = shown.map((b) => { const p = pOf(b.project_id); return { id: b.id, starts_on: b.starts_on, ends_on: b.ends_on, summary: `${tr(BOOKING_KINDS[b.kind] || b.kind)}: ${p?.name || ''}`, location: p?.location || '', description: [p?.ref, nameOf(b.crew_company_id), b.note].filter(Boolean).join(' · ') }; });
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([ics(rows)], { type: 'text/calendar' })); a.download = `brickandpane-${start}.ics`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });
}

// ---------- Stage playbook ----------
const KINDS = { task: 'Task', call: 'Call', email: 'Email', visit: 'Visit' };
export async function playbookView(app, nav) {
  document.title = `${tr('Stage playbook')} | CRM`;
  const list = store.listPlaybook ? await store.listPlaybook() : [];
  const stages = ALL_STAGES.filter((s) => STAGES.some((x) => x.id === s.id));
  // CRM UI 3 (F): the stages as cards side by side on a computer, each with its tasks and one line to add another.
  app.innerHTML = `<div class="container-wide section-tight" id="playbook">
    <nav class="breadcrumb" aria-label="${tr('Breadcrumb')}"><ol><li><a href="#/my">${tr('My work')}</a></li><li aria-current="page">${tr('Stage playbook')}</li></ol></nav>
    <h1 class="app-h1">${tr('Stage playbook')}</h1>
    <p class="note mb-m">${t('When a project reaches a stage, these tasks are made for its account manager, once per project, due the given number of working days later. Switch one off to stop it.', 'Gdy projekt dochodzi do etapu, te zadania powstają dla jego opiekuna, raz na projekt, z terminem po podanej liczbie dni roboczych. Wyłącz zadanie, żeby przestało powstawać.')}</p>
    <div class="board-tools">${nav}</div>
    <div class="pb-grid">
    ${stages.map((s, si) => { const rows = list.filter((b) => b.to_stage === s.id); return `<section class="ctl pb-stage" aria-labelledby="pb-h-${s.id}"><h2 class="panel-h" id="pb-h-${s.id}"><span class="pb-step" aria-hidden="true">${si + 1}</span><span class="pb-name">${esc(stageLabel(s.id, 'staff'))}</span> <span class="today-n">${rows.filter((b) => b.active).length}</span></h2>
      ${rows.length ? `<ul class="task-list">${rows.map((b) => `<li class="task${b.active ? '' : ' is-done'}" data-pb="${esc(b.id)}"><span><strong>${esc(tr(b.title))}</strong><span class="note">${esc(tr(KINDS[b.kind] || b.kind))} · ${esc(t('{n} working days', 'dni robocze: {n}', { n: b.offset_days }))}</span></span>
        <button type="button" class="btn btn-sm btn-ghost" data-pb-toggle>${b.active ? tr('Switch off') : tr('Switch on')}</button><button type="button" class="q-icon" data-pb-del aria-label="${esc(tr('Delete'))}" title="${esc(tr('Delete'))}">×</button></li>`).join('')}</ul>` : `<p class="hint">${tr('No tasks for this stage.')}</p>`}
      <form class="task-form" data-pb-add data-stage="${esc(s.id)}" novalidate><div class="field-row">
        <div class="field"><label for="pb-t-${s.id}">${tr('New task')}</label><input id="pb-t-${s.id}" name="title" maxlength="300"></div>
        <div class="field"><label for="pb-k-${s.id}">${tr('How')}</label><select id="pb-k-${s.id}" name="kind">${Object.entries(KINDS).map(([k, v]) => `<option value="${k}">${esc(tr(v))}</option>`).join('')}</select></div>
        <div class="field"><label for="pb-d-${s.id}">${t('Working days later', 'Ile dni roboczych później')}</label><input id="pb-d-${s.id}" name="offset_days" type="number" min="0" max="90" value="1"></div></div>
        <button class="btn btn-sm btn-ghost" type="submit">${tr('Add')}</button></form></section>`; }).join('')}
    </div>
  </div>`;
  $$('[data-pb-add]', app).forEach((f) => f.addEventListener('submit', async (e) => {
    e.preventDefault(); const title = f.title.value.trim(); if (!title) { f.title.focus(); toast(tr('Write what needs doing.')); return; }
    try { await store.savePlaybook({ to_stage: f.dataset.stage, title, kind: f.kind.value, offset_days: Math.max(0, Math.min(90, +f.offset_days.value || 0)), sort: list.filter((b) => b.to_stage === f.dataset.stage).length + 1 }); toast(tr('Added.')); playbookView(app, nav); } catch (err) { toast(tr(err.message)); }
  }));
  $$('[data-pb-toggle]', app).forEach((b) => b.addEventListener('click', async () => { const row = list.find((x) => x.id === b.closest('[data-pb]').dataset.pb); try { await store.savePlaybook({ id: row.id, active: !row.active }); playbookView(app, nav); } catch (err) { toast(tr(err.message)); } }));
  $$('[data-pb-del]', app).forEach((b) => b.addEventListener('click', async () => { const row = b.closest('[data-pb]'); softDelete(row, tr('Rule removed.'), () => store.deletePlaybook(row.dataset.pb)); }));
}
