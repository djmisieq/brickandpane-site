// Internal CRM for Brick & Pane staff: pipeline board, list, enquiries from the public form, project control panel.
import { confirmClientAction } from './flows.js';
import { store } from './store.js';
import { dateFromInput, STAGES, SIDE_STAGES, ALL_STAGES, DOC_KINDS, ACCOUNT_TYPES, SYSTEMS, stage, clientNextFresh, esc, fmtDate, fmtDay, fmtMoney, ago, stageBadge, stageTone, newScreen, avatarTone, courtLabel, isOverdue, looksAfter, $, $$, toast } from './core.js';
// Colour audit 26.11.2026: what each Today counter signals when it is not zero, and each enquiry status.
const TODAY_TONE = { fresh: 'info', tell: 'info', tasks: 'warn', overdue: 'danger', answer: 'info', quotes: 'warn', soon: 'neutral', chase: 'warn', waiting: 'warn' };
const REQ_TONE = { new: 'info', replied: 'ok', converted: 'ok', closed: 'neutral', spam: 'neutral' };
import { tr } from './i18n.js';
import { route, renderAppBar } from './ui.js';
import { quotesView, sentQuotes, findQuotes } from './quotes.js';
import { mailView, mailAhead, mailCounts, waitingNow, waitingThreads, knowContacts, byTurn, portalHref, portalLate, portalKind, mailDownHtml, mailFailedHtml } from './mail.js';
import { untoldText } from './tell.js';
import { loadTasks, tasksBox, bindTasks, taskDue, taskLate, taskTitle, mailOf, plainNote } from './tasks.js';
import { dashboardView, SOURCES } from './dashboard.js';
import { replyBox, bindEnquiryReply } from './enquiry-reply.js';
import { linker, bindLinkers, picked, linkerBusy } from './linker.js';
import { projectView, WAITING, BOOKING_KINDS } from './project.js';
import { ICON } from './icons.js';
import { menuFor, foldButton } from './menu-fold.js';
import { stageDialog, newDialog, palette, bindKeys, rememberRecent } from './crm-quick.js';
import { automationsView } from './automations.js';
import { gridBusy, gridCSV } from './grid.js';
import { projectSheet } from './sheets.js';
import { inboxView, peekProject, timelineView, watchOnline } from './u3.js';
import { myWorkView, calendarView, playbookView } from './work.js';
import { siteView, handoverView } from './field.js';
import { companiesView, companyView, peopleView, KINDS as CO_KINDS } from './companies.js';

let page = $('#app'); // the screen on the page now; every view draws into the one it was given (newScreen)
let drawing = 0;
const bar = $('#appbar');
let user = null;
// Search text per view: a search typed on the board must not silently filter the enquiries (audit 24.11.2026).
const queries = { board: '', enquiries: '' };
let reqFilter = 'open';

// Values the contact form stores in contact_requests (src/pages/contact.html).
const REQ_STATUS = { new: 'New', replied: 'Replied', converted: 'Now a project', closed: 'Closed', spam: 'Spam' };
const REQ_ROLES = { architect: 'Architect / designer', developer: 'Developer / contractor', homeowner: 'Homeowner', other: 'Other' };
const REQ_TOPICS = { quote: 'A quotation', review: 'A drawing / schedule review', budget: 'A quotation for a scheme', 'spec-pack': 'Technical files (old form)', samples: 'Samples', cpd: 'Training session (old form)', pqq: 'The pre-qualification pack', founding: 'A project for a case study', question: 'Just a question' };
const REQ_MATERIALS = { alu: 'Aluminium', timber: 'Timber', pvc: 'PVC', alutimber: 'Timber-aluminium', unsure: 'Not sure' };
// What happened to the client on conversion (convert_enquiry, migration 0024).
const CONVERTED = {
  linked: () => 'Project created. The client’s account owns it.',
  // Said as it is (BP-R3-17): with the box unticked nothing is emailed; the project waits for a sign-up with that address.
  invited: (r) => r.emailed ? 'Project created. Invitation emailed to the client.' : 'Project created. No invitation was emailed; if the client signs up with the enquiry’s email, the project becomes theirs.',
  staff: () => 'Project created without a client: the enquiry’s email belongs to a staff account. Invite the client by hand in Team.',
};
// Until the client signs up, a converted enquiry's project is held by the staff member who converted it:
// show the waiting client instead of that staff profile (leads bot test, 01.11.2026).
const clientOf = (p) => (p.owner && p.owner.role !== 'staff' ? p.owner : null);
const clientName = (p) => { const c = clientOf(p); return c ? c.company || c.full_name || '' : ''; };
const isOpenReq = (r) => r.status === 'new' || r.status === 'replied';
let enqFocused = null; // the enquiry a #/enquiries/<id> link already opened and scrolled to
// One read of the enquiries per redraw: the side menu, the view and its counters share it (UX audit 27.11.2026).
let reqP = null;
const listRequests = (report = false) => {
  reqP ||= store.listRequests ? store.listRequests() : Promise.resolve([]);
  return report ? reqP : reqP.catch(() => []);
};

// CRM-only styles (css: body.crm): tool density, red reserved for what needs action.
document.body.classList.add('crm');
const setTheme = (t) => { if (t === 'dark') document.documentElement.dataset.theme = 'dark'; else delete document.documentElement.dataset.theme; try { localStorage.setItem('bp-crm-theme', t); } catch { /* private mode */ } };
try { if (localStorage.getItem('bp-crm-theme') === 'dark') document.documentElement.dataset.theme = 'dark'; } catch { /* private mode */ }

// CRM UI 3 (D): while a view takes longer than a blink, its skeleton stands in for it (the old page used to dim and
// flash back). Shown only if nothing has been drawn into the page after 160 ms, so a quick view never flickers.
const SKEL_BOARD = new Set(['board']), SKEL_CARD = new Set(['p', 'company', 'handover']), SKEL_FIGS = new Set(['owner', 'enquiries', 'list', 'my']);
function skeleton(name = '') {
  const b = (c = '') => `<span class="skel-b${c ? ` ${c}` : ''}"></span>`;
  const rows = (n) => `<div class="skel-list">${'<div>'.concat(b(), b(), b(), '</div>').repeat(n)}</div>`;
  const body = SKEL_BOARD.has(name) ? `<div class="skel-board">${`<div>${b()}${`<div class="skel-card">${b()}${b()}${b()}</div>`.repeat(2)}</div>`.repeat(5)}</div>`
    : SKEL_CARD.has(name) ? `<div class="skel-figs">${b().repeat(4)}</div><div class="skel-row">${b().repeat(4)}</div>${rows(4)}`
    : `${SKEL_FIGS.has(name) ? `<div class="skel-figs">${b().repeat(4)}</div>` : `<div class="skel-row">${b().repeat(2)}</div>`}${rows(name === 'today' || !name ? 3 : 6)}`;
  return `<div class="container-wide section-tight skel" aria-hidden="true">${b('is-e')}${b('is-t')}${body}</div><p class="visually-hidden" role="status">${esc(tr('Loading…'))}</p>`;
}
async function render(fromStore = false) {
  if (fromStore && holdDialogRedraw()) return;
  reqP = null;
  if (fromStore) { await draw(fromStore); return; }
  // Only on the way into another view: a redraw of the same view keeps what it reads back from the page (open rows).
  const r = route(), place = `${r.name}/${r.id}`, fresh = place !== render.at;
  if (fresh && side?.classList.contains('is-more') && compactNav()) setMore(false);
  if (fresh && (drawing || r.name !== render.screen)) { page = newScreen(page); bindScreen(page); render.title = ''; }
  render.at = place; render.screen = r.name;
  const app = page;
  document.body.classList.add('is-loading'); app.setAttribute('aria-busy', 'true');
  let drawn = !fresh;
  const watch = new MutationObserver(() => { drawn = true; });
  watch.observe(app, { childList: true, subtree: true, characterData: true });
  const skel = setTimeout(() => { if (!drawn) { watch.disconnect(); app.innerHTML = skeleton(r.name); } }, 160);
  try { await draw(fromStore); } finally { clearTimeout(skel); watch.disconnect(); app.removeAttribute('aria-busy'); if (app === page) document.body.classList.remove('is-loading'); }
  if (app !== page) return; // somebody went on to another screen meanwhile
  // From "New" (BP-K-51): ?new=company|person opens the form to add one, ?new=1 on Quotes starts a quote.
  const nw = r.q?.new;
  if (nw && route().q.new === nw) {
    if (r.name === 'quotes') $('[data-act="new"]', app)?.click();
    else {
      const field = r.name === 'company' ? '[data-person-add] input' : r.name === 'companies' ? (nw === 'person' && $('.co-table', app) ? '#co-q' : '#co-name') : '';
      const el = field && $(field, app);
      if (el) {
        if (r.name === 'company' || nw === 'company') history.replaceState(history.state, '', location.hash.split('?')[0]);
        el.scrollIntoView({ block: 'center' }); el.focus({ preventScroll: true });
      }
    }
  }
}
async function draw(fromStore) {
  const app = page; drawing++;
  try { await drawInto(app, fromStore); } finally {
    drawing--;
    if (app === page) render.title = document.title; else if (render.title) document.title = render.title;
  }
}
const sorry = (app, e) => { const gone = /not found|coerce|uuid/i.test(String(e?.message || '')); app.innerHTML = `<div class="container-wide section-tight"><p class="callout tone-danger" role="alert">${esc(tr(e?.message) || tr('Something went wrong. Please try again.'))} ${gone ? `<a class="btn btn-sm btn-ghost" href="#/board">${tr('Back to projects')}</a>` : `<button type="button" class="btn btn-sm btn-ghost" data-retry>${tr('Try again')}</button>`}</p></div>`; $('[data-retry]', app)?.addEventListener('click', () => render()); };
async function drawInto(app, fromStore) {
  // No connection is not a sign-out: a live redraw leaves the screen as it is, a new screen says why it is empty.
  try { user = await store.getUser(); } catch (e) { if (!fromStore) sorry(app, e); return; }
  if (!user) {
    // Preserve CRM actions, filters and project tabs when a session expires.
    const dest = /^#\/[\w/-]*(?:\?[\w-]+=[\w.-]*(?:&[\w-]+=[\w.-]*)*)?$/.test(location.hash) ? location.hash : '';
    location.href = `login.html?next=${encodeURIComponent('admin.html' + dest)}`;
    return;
  }
  if (user.role !== 'staff') { app.innerHTML = `<div class="container section-tight"><p class="callout">${esc(tr('This area is for Brick & Pane staff.'))} <a href="portal.html">${tr('Go to your projects')}</a>.</p></div>`; await renderAppBar(bar, user, 'portal'); return; }
  // A live update redraws the page: fields the user has changed keep their values (lists too), others refill empty ones.
  const keep = {}, dirty = new Set(), ticks = {}; if (fromStore) $$('textarea[id], input[id], select[id]', app).forEach((el) => { if (el.matches(SAVE_ON_CHANGE) || el.closest('form[data-saving], [data-message], .project-card [data-doc], .project-card [data-task-add], .project-card [data-task-log]')) return; if (el.type !== 'file' && el.type !== 'checkbox' && el.value) keep[el.id] = el.value; if (el.dataset.dirty) dirty.add(el.id); if (el.type === 'checkbox' && el.dataset.dirty) ticks[el.id] = el.checked; });
  const focused = document.activeElement?.id;
  // The app bar is drawn again on every update: what someone is typing in its search must survive that.
  const gq = $('#crm-gq', bar), typed = gq ? { v: gq.value, focus: document.activeElement === gq, at: gq.selectionStart } : null;
  // Email is the first screen: its questions go out together with the bell's, not after them (26.12.2026).
  if (/^$|^mail$/.test(route().name)) mailAhead();
  await renderAppBar(bar, user, 'admin', () => {
    bindSearch(fromStore ? typed : null);
    // UX audit U1: "+ New" and the palette button sit in the app bar on every view.
    $('.appbar-actions', bar)?.insertAdjacentHTML('afterbegin', `<button type="button" class="btn btn-sm crm-new" data-crm-new aria-label="${esc(tr('New'))}" title="${esc(tr('New'))} (N)">${ICON.plus}<span>${tr('New')}</span></button>`);
    $('.crm-gsearch', bar)?.insertAdjacentHTML('beforeend', `<button type="button" class="crm-k" data-palette title="${esc(tr('Find or go to'))}"><kbd>Ctrl K</kbd></button>`);
    $('[data-crm-new]', bar)?.addEventListener('click', () => newDialog(user));
    $('[data-palette]', bar)?.addEventListener('click', () => palette(user));
    // Dark mode (UX audit U3): a choice for this browser, in the user menu.
    $('.usermenu-panel .um-acts', bar)?.insertAdjacentHTML('afterbegin', `<button type="button" class="linkish" data-theme-toggle>${document.documentElement.dataset.theme === 'dark' ? ICON.sun : ICON.moon}<span>${tr(document.documentElement.dataset.theme === 'dark' ? 'Light mode' : 'Dark mode')}</span></button>`);
    $('[data-theme-toggle]', bar)?.addEventListener('click', () => { const dark = document.documentElement.dataset.theme !== 'dark'; setTheme(dark ? 'dark' : 'light'); render(true); });
  });
  // The start screen is Email, on "Waiting for us" (owner, 24.12.2026; Today before that).
  if (!route().name) history.replaceState(history.state, '', '#/mail');
  const r = route();
  if (!fromStore) rememberRecent(location.hash);
  menuFor(r.name, user.id);
  await sideNav(r);
  const holdRedraw = fromStore ? holdDialogRedraw : undefined;
  if (holdRedraw?.()) return;
  // The quote builder keeps its own state: live updates of projects must not redraw it while someone types.
  if (fromStore && r.name === 'quotes') return;
  // Someone is picking in a search box: the redraw waits until they have picked (it would close the list).
  if (fromStore && linkerBusy()) { clearTimeout(render.wait); render.wait = setTimeout(() => render(true), 1500); return; }
  // Someone is editing a cell or dragging a selection in a sheet: the redraw waits too.
  if (fromStore && gridBusy()) { clearTimeout(render.wait); render.wait = setTimeout(() => render(true), 1500); return; }
  try {
    if (r.name === 'p' && r.id) { if (await projectView(app, r.id, { user, listRequests, REQ_TOPICS, bindReqFiles, holdRedraw }) === false) return; if (!fromStore) { const h = $('h1', app); if (h && !app.contains(document.activeElement)) { h.tabIndex = -1; h.focus({ preventScroll: true }); } } }
    else if (r.name === 'quotes') await quotesView(app, r.id, r.id ? '' : viewSwitch('quotes', await listRequests()));
    else if (r.name === 'enquiries') await enquiries(app);
    else if (r.name === 'companies') await companiesView(app, viewSwitch('companies', await listRequests()));
    else if (r.name === 'company' && r.id) await companyView(app, r.id);
    else if (r.name === 'purchases') { const { purchasesView } = await import('./costs.js'); await purchasesView(app); }
    else if (r.name === 'people') await peopleView(app, viewSwitch('companies', await listRequests()));
    else if (r.name === 'owner') await dashboardView(app, viewSwitch('owner', await listRequests()));
    else if (r.name === 'search') await searchView(searchTerm(r.id), app);
    else if (r.name === 'today') await today(app);
    else if (r.name === 'my') await myWorkView(app, viewSwitch('my', await listRequests()), user);
    else if (r.name === 'calendar') await calendarView(app, viewSwitch('calendar', await listRequests()), user);
    else if (r.name === 'site') await siteView(app, user);
    else if (r.name === 'handover' && r.id) { if (await handoverView(app, r.id, user, holdRedraw) === false) return; }
    else if (r.name === 'playbook') await playbookView(app, viewSwitch('', await listRequests()));
    else if (r.name === 'automations') await automationsView(app);
    else if (r.name === 'inbox') await inboxView(app);
    else if (r.name === 'timeline') await timelineView(app);
    else if (r.name === 'mail') await mailView(app, '');
    else if (r.name === 'board' || r.name === 'list') { if (await board(r.name === 'list', app, holdRedraw) === false) return; }
    else await today(app); // an address the CRM does not know
  } catch (e) { sorry(app, e); }
  if (r.name === 'mail') newEnquiries();
  if (app !== page) return;
  Object.entries(keep).forEach(([id, v]) => { const el = document.getElementById(id); if (el && (dirty.has(id) || (!el.value && el.tagName !== 'SELECT'))) { el.value = v; if (dirty.has(id)) el.dataset.dirty = '1'; } });
  // A box someone ticked (e.g. tell the client) stays ticked through a live redraw.
  Object.entries(ticks).forEach(([id, on]) => { const el = document.getElementById(id); if (el && el.checked !== on) { el.checked = on; el.dataset.dirty = '1'; el.dispatchEvent(new Event('change', { bubbles: true })); } });
  if (focused) document.getElementById(focused)?.focus();
}

let boardMine = false, listSort = { by: 'updated', dir: 1 };
// Group by: label, the group of a project, the order of the groups.
const GROUPS = {
  none: ['No grouping', () => '', () => 0],
  stage: ['Group by stage', (p) => tr(stage(p.stage).staffLabel || stage(p.stage).label), (p) => ALL_STAGES.findIndex((s) => s.id === p.stage)],
  phase: ['Group by phase', (p) => tr(stage(p.stage).phase || 'Other'), (p) => ['Quotation', 'Design', 'Delivery'].indexOf(stage(p.stage).phase) + 1 || 9],
  am: ['Group by account manager', (p) => p.assignee?.full_name || tr('Unassigned'), (p) => (p.assignee ? 0 : 1)],
  waiting: ['Group by who we wait on', (p) => (p.internal?.waiting_on ? tr(WAITING[p.internal.waiting_on]) : tr('Nobody: our move')), (p) => (p.internal?.waiting_on ? 0 : 1)],
};
async function board(asList, app = page, holdRedraw) {
  document.title = `${tr('Projects CRM')} | Brick & Pane`;
  const [every, requests, openT, staff] = await Promise.all([store.listProjects(), listRequests(), loadTasks({ open: true }), asList ? store.listStaff().catch(() => []) : []]);
  if (holdRedraw?.()) return false;
  // Archived projects are off the board and the list (0068), behind ?archive=1; the search still finds them.
  const showArchive = route().q.archive === '1', archived = every.filter((p) => p.archived_at);
  const all = every.filter((p) => (showArchive ? p.archived_at : !p.archived_at));
  const archiveQuery = showArchive ? '?archive=1' : '';
  const q = queries.board.trim().toLowerCase();
  // Projects audit 26.11.2026: mine or everyone's, and the list sorts by any column.
  const projects = (q ? all.filter((p) => [p.ref, p.name, p.location, clientOf(p)?.full_name, clientOf(p)?.company, p.assignee?.full_name, ...(p.owners || []).map((o) => o.full_name)].join(' ').toLowerCase().includes(q)) : all)
    .filter((p) => !boardMine || looksAfter(p, user.id));
  const tasksOf = (pid) => (openT || []).filter((t) => t.project_id === pid);
  const initials = (n) => String(n || '').split(/\s+/).filter(Boolean).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
  const SORT = { ref: (p) => p.ref, name: (p) => p.name.toLowerCase(), client: (p) => clientName(p).toLowerCase(), stage: (p) => ALL_STAGES.findIndex((s) => s.id === p.stage), am: (p) => p.assignee?.full_name || '~', due: (p) => p.due_at || '9999', value: (p) => -(Number(p.internal?.value_gbp) || 0), waiting: (p) => p.internal?.waiting_on || '~', updated: (p) => `${9e15 - new Date(p.updated_at).getTime()}` };
  const sorted = [...projects].sort((a, b) => { const f = SORT[listSort.by] || SORT.updated, x = f(a), y = f(b); return (x < y ? -1 : x > y ? 1 : 0) * listSort.dir; });
  // UX audit U2: the list groups by a field, each group with its count and value; the setting lives in the address.
  const group = GROUPS[route().q.group] ? route().q.group : 'none';
  const grouped = group === 'none' ? [[null, sorted]] : [...sorted.reduce((m, p) => { const k = GROUPS[group][1](p); m.set(k, [...(m.get(k) || []), p]); return m; }, new Map())].sort((a, b) => GROUPS[group][2](a[1][0]) - GROUPS[group][2](b[1][0]));
  const th = (k, label) => `<th scope="col" aria-sort="${listSort.by === k ? (listSort.dir > 0 ? 'ascending' : 'descending') : 'none'}"><button type="button" class="th-sort" data-sort="${k}">${tr(label)}${listSort.by === k ? (listSort.dir > 0 ? ' ▲' : ' ▼') : ''}</button></th>`;
  const open = all.filter((p) => !['completed', 'closed'].includes(p.stage));
  // The figures leave test records out (BP-K-12) and say how many quoting projects have no value yet (BP-K-13).
  const isTest = (p) => /\(test\)|^\s*test\b/i.test(p.name || '');
  const quoting = open.filter((p) => stage(p.stage).phase === 'Quotation' && !isTest(p));
  const noValue = quoting.filter((p) => !(Number(p.internal?.value_gbp) > 0)).length;
  const sum = (arr, w = false) => arr.reduce((t, p) => t + (Number(p.internal?.value_gbp) || 0) * (w ? (p.internal?.probability ?? 0) / 100 : 1), 0);
  const face = (u) => `<span class="avatar av-${avatarTone(u.id || u.full_name)}" title="${esc(u.full_name)}">${esc(initials(u.full_name))}</span> `;
  const card = (p) => `
    <div class="kwrap"><button type="button" class="kpeek" data-peek="${esc(p.id)}" aria-label="${esc(tr('Preview {ref}', { ref: p.ref }))}" title="${esc(tr('Preview'))}">${ICON.eye}</button>
    <a class="kcard ${isOverdue(p) ? 'is-overdue' : ''}" href="#/p/${esc(p.id)}" draggable="true" data-pid="${esc(p.id)}">
      <span class="kcard-ref">${esc(p.ref)}</span>
      <span class="kcard-name">${esc(p.name)}</span>
      <span class="kcard-client">${esc(clientName(p))}${clientOf(p)?.account_type === 'homeowner' ? ` <span class="tag">${tr('homeowner')}</span>` : ''}</span>
      ${p.internal?.waiting_on || tasksOf(p.id).length ? `<span class="kcard-tags">${p.internal?.waiting_on ? `<span class="tag tag-wait">${esc(tr('waiting on {who}', { who: tr(WAITING[p.internal.waiting_on]) }))}</span>` : ''}${tasksOf(p.id).length ? `<span class="tag${tasksOf(p.id).some(taskLate) ? ' tag-late' : ''}">${esc(tr('{n} tasks', { n: tasksOf(p.id).length }))}</span>` : ''}</span>` : ''}
      <span class="kcard-foot"><span>${[p.assignee, ...(p.owners || []).filter((o) => o.id !== p.assignee_id)].filter(Boolean).map(face).join('')}${p.internal?.value_gbp ? fmtMoney(p.internal.value_gbp) : '—'}</span><span>${isOverdue(p) ? tr('Overdue {date}', { date: fmtDay(p.due_at) }) : p.due_at && stage(p.stage).court === 'us' ? tr('Due {date}', { date: fmtDay(p.due_at) }) : courtLabel(p.stage, 'staff')}</span></span>
    </a></div>`;
  app.innerHTML = `
    <div class="container-wide section-tight">
      <div class="dash-head">
        <div><h1 class="app-h1">${tr(showArchive ? 'Archive' : 'Projects')}</h1>${showArchive ? `<a class="note" href="#/board">${tr('Back to the board')}</a>` : archived.length ? `<a class="note" href="#/board?archive=1">${esc(tr('Archive ({n})', { n: archived.length }))}</a>` : ''}</div>
        <dl class="stats">
          <div class="stat ${open.filter(isOverdue).length ? 'tone-danger' : 'is-zero'}"><dt>${tr('Overdue (with us)')}</dt><dd>${open.filter(isOverdue).length}</dd></div>
          <div class="stat"><dt>${tr('With us')}</dt><dd>${open.filter((p) => stage(p.stage).court === 'us').length}</dd></div>
          <div class="stat"><dt>${tr('Waiting on client')}</dt><dd>${open.filter((p) => stage(p.stage).court === 'you').length}</dd></div>
          <div class="stat"><dt>${tr('Quotes in play')}</dt><dd>${fmtMoney(sum(quoting))}${noValue ? `<span class="stat-note" title="${esc(tr('Enter the value in Commercial on the project card.'))}">${esc(tr('{n} without a value', { n: noValue }))}</span>` : ''}</dd></div>
          <div class="stat"><dt>${tr('Weighted')}</dt><dd>${fmtMoney(sum(quoting, true))}</dd></div>
        </dl>
      </div>
      <div class="board-tools">
        ${viewSwitch(asList ? 'list' : 'board', requests)}
        <div class="seg" role="group" aria-label="${tr('Show as')}"><a href="#/board${archiveQuery}" aria-current="${!asList}" class="${asList ? '' : 'is-on'}" data-as="board">${tr('Board')}</a><a href="#/list${archiveQuery}" aria-current="${asList}" class="${asList ? 'is-on' : ''}" data-as="list">${tr('List')}</a></div>
        <div class="seg" role="group" aria-label="${tr('Projects of')}"><button type="button" class="${boardMine ? 'is-on' : ''}" aria-pressed="${boardMine}" data-board-mine="1">${tr('Mine')}</button><button type="button" class="${boardMine ? '' : 'is-on'}" aria-pressed="${!boardMine}" data-board-mine="">${tr('Everyone')}</button></div>
        <label class="visually-hidden" for="crm-q">${tr('Search projects')}</label>
        <input id="crm-q" type="search" placeholder="${tr('Search ref, name, client, location')}" value="${esc(queries.board)}">
        ${asList ? `<label class="visually-hidden" for="list-group">${tr('Group by')}</label><select id="list-group" data-list-group>${Object.entries(GROUPS).map(([k, [l]]) => `<option value="${k}" ${k === group ? 'selected' : ''}>${esc(tr(l))}</option>`).join('')}</select>
          <button type="button" class="btn btn-sm btn-ghost" data-list-csv>${tr('Export CSV')}</button>` : ''}
      </div>
      ${q || boardMine ? `<p class="note" role="status">${projects.length ? tr('{n} of {all}', { n: projects.length, all: all.length }) : tr('Nothing found.')} <button type="button" class="linkish" data-all-projects>${tr('Show all')}</button></p>` : ''}
      ${asList && group === 'none' ? '<div data-grid-host="projects"></div>' : asList ? `
        <div style="overflow-x:auto"><table class="spec spec-compact crm-table"><thead><tr>${th('ref', 'Ref')}${th('name', 'Project')}${th('client', 'Client')}${th('stage', 'Stage')}${th('am', 'Account manager')}${th('waiting', 'Waiting on')}${th('due', 'Due')}${th('value', 'Value')}${th('updated', 'Updated')}</tr></thead>${grouped.map(([gl, rows]) => `<tbody>${gl == null ? '' : `<tr class="grp-h"><th colspan="9" scope="rowgroup"><span>${esc(gl)}</span> <span class="grp-n">${rows.length}</span><span class="grp-sum">${fmtMoney(sum(rows))}</span></th></tr>`}
          ${rows.map((p) => `<tr class="${isOverdue(p) ? 'is-overdue' : ''}" data-row="${esc(p.id)}"><th scope="row"><a href="#/p/${esc(p.id)}">${esc(p.ref)}</a> <button type="button" class="kpeek kpeek-row" data-peek="${esc(p.id)}" aria-label="${esc(tr('Preview {ref}', { ref: p.ref }))}">${ICON.eye}</button></th><td><a class="row-link" href="#/p/${esc(p.id)}">${esc(p.name)}</a></td><td>${esc(clientName(p))}</td>
            <td><button type="button" class="cell-btn" data-cell-stage="${esc(p.id)}" aria-label="${esc(tr('Move {ref} to another stage', { ref: p.ref }))}">${stageBadge(p.stage, 'staff')}</button></td>
            <td><label class="visually-hidden" for="am-${esc(p.id)}">${tr('Account manager')}</label><select class="cell-in" id="am-${esc(p.id)}" data-cell-am="${esc(p.id)}"><option value="">—</option>${staff.map((s) => `<option value="${esc(s.id)}" ${s.id === p.assignee_id ? 'selected' : ''}>${esc(s.full_name)}</option>`).join('')}</select></td>
            <td>${p.internal?.waiting_on ? esc(tr(WAITING[p.internal.waiting_on])) : '—'}</td>
            <td><label class="visually-hidden" for="due-${esc(p.id)}">${tr('Due')}</label><input class="cell-in${isOverdue(p) ? ' is-late' : ''}" type="date" id="due-${esc(p.id)}" data-cell-due="${esc(p.id)}" value="${p.due_at ? esc(new Date(p.due_at).toISOString().slice(0, 10)) : ''}"></td>
            <td class="num">${fmtMoney(p.internal?.value_gbp)}</td><td>${ago(p.updated_at)}</td></tr>`).join('')}
        </tbody>`).join('')}</table></div>`
      : `<div class="board">${[...STAGES, ...SIDE_STAGES].filter((s) => s.id !== 'closed' || projects.some((p) => p.stage === 'closed')).map((s) => {
          const items = projects.filter((p) => p.stage === s.id);
          // CRM UI 3 (F): each lane says what it is worth and how much of it is late; an empty lane folds to a
          // narrow strip on a computer (it opens again while a card is dragged), so the full pipeline fits.
          const val = sum(items), late = items.filter(isOverdue).length, name = tr(s.staffLabel || s.label);
          return `<section class="col st-${stageTone(s.id)} ${s.court === 'you' ? 'col-you' : ''} ${items.length ? '' : 'col-empty'}" data-stage="${esc(s.id)}" aria-label="${esc(name)}"${items.length ? '' : ` title="${esc(tr('{stage}: no projects', { stage: name }))}"`}><h2 class="col-h"><span class="col-dot" aria-hidden="true"></span><span class="col-t">${esc(name)}</span>${s.court === 'you' ? ` <span class="col-wait" title="${esc(tr('Waiting on client'))}">⏳</span>` : ''} <span class="col-n">${items.length}</span>${val || late ? `<span class="col-sum">${val ? `<span class="col-val">${esc(fmtMoney(val))}</span>` : ''}${late ? `<span class="col-late">${esc(tr('{n} overdue', { n: late }))}</span>` : ''}</span>` : ''}</h2>${items.map(card).join('')}</section>`;
        }).join('')}</div>`}
    </div>`;
  // A match can sit several screens to the right of the first pipeline stage.
  const lanes = $('.board', app), hit = $('.col:not(.col-empty)', app);
  if ((q || boardMine) && lanes && hit) lanes.scrollLeft = hit.offsetLeft - lanes.firstElementChild.offsetLeft;
  $('[data-all-projects]', app)?.addEventListener('click', async () => {
    queries.board = ''; boardMine = false;
    await board(asList, app); $('#crm-q', app)?.focus({ preventScroll: true });
  });
  // The stage knows only whose move the stage is; an email or a portal message we owe an answer to is said on the card.
  waitingNow().then(({ threads, portal }) => {
    const since = new Map(); [...threads.flatMap((t) => t.projects.map((id) => [id, t.since, t.hot])), ...portal.map((x) => [x.project_id, x.at, portalLate(x)])].forEach(([id, at, late]) => { const o = since.get(id); since.set(id, { at: !o || at < o.at ? at : o.at, late: late || !!o?.late }); });
    $$('.kcard[data-pid]', app).forEach((c) => { const w = since.get(c.dataset.pid); if (w && !$('.kcard-mail', c)) $('.kcard-foot', c)?.insertAdjacentHTML('beforebegin', `<span class="kcard-mail${w.late ? ' is-late' : ''}">${esc(tr('Email waiting since {date}', { date: fmtDay(w.at) }))}</span>`); });
  }).catch(() => {});
  // UX audit U1: a card dragged to another column opens the stage dialog (the client hears only when ticked).
  const byId = (id) => all.find((p) => p.id === id);
  $$('.kcard[draggable]', app).forEach((c) => {
    c.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/plain', c.dataset.pid); e.dataTransfer.effectAllowed = 'move'; c.classList.add('is-drag'); app.classList.add('is-dragging'); });
    c.addEventListener('dragend', () => { c.classList.remove('is-drag'); app.classList.remove('is-dragging'); $$('.col.is-over', app).forEach((x) => x.classList.remove('is-over')); });
  });
  $$('.col[data-stage]', app).forEach((col) => {
    col.addEventListener('dragover', (e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; col.classList.add('is-over'); });
    col.addEventListener('dragleave', (e) => { if (!col.contains(e.relatedTarget)) col.classList.remove('is-over'); });
    col.addEventListener('drop', (e) => { e.preventDefault(); col.classList.remove('is-over'); const p = byId(e.dataTransfer.getData('text/plain')); if (p && p.stage !== col.dataset.stage) stageDialog(p, col.dataset.stage); });
  });
  // The list edits in place: stage through the dialog, account manager and due date saved on change.
  $$('[data-cell-stage]', app).forEach((b) => b.addEventListener('click', () => { const p = byId(b.dataset.cellStage); if (p) stageDialog(p); }));
  $$('[data-cell-am]', app).forEach((s) => s.addEventListener('change', async () => {
    const p = byId(s.dataset.cellAm), assignee = s.value || null;
    if (!p || (p.assignee_id || null) === assignee) return;
    s.disabled = true;
    try {
      const effect = tr('The client portal will show a change of project contact for {refs}.', { refs: p.ref });
      if (!await confirmClientAction(effect) || !s.isConnected) { s.value = p.assignee_id || ''; return; }
      if (await store.updateProject(p.id, { assignee_id: assignee }) === null) { s.value = p.assignee_id || ''; return; }
      toast(tr('Account manager saved.'), { tone: 'ok' });
    } catch (err) { s.value = p.assignee_id || ''; toast(tr(err.message), { tone: 'error' }); }
    finally { s.disabled = false; }
  }));
  $$('[data-cell-due]', app).forEach((i) => i.addEventListener('change', async () => { try { await store.updateProject(i.dataset.cellDue, { due_at: dateFromInput(i) }); toast(tr('Due date saved.'), { tone: 'ok' }); } catch (err) { toast(tr(err.message), { tone: 'error' }); } }));
  $$('[data-peek]', app).forEach((b) => b.addEventListener('click', (e) => { e.preventDefault(); peekProject(b.dataset.peek); }));
  $$('[data-board-mine]', app).forEach((b) => b.addEventListener('click', () => { boardMine = !!b.dataset.boardMine; board(asList, app); }));
  $('[data-list-group]', app)?.addEventListener('change', (e) => { const params = new URLSearchParams(archiveQuery);
    if (e.target.value !== 'none') params.set('group', e.target.value);
    history.replaceState(history.state, '', `#/list${params.size ? '?' + params : ''}`);
    board(true, app); });
  // CSV of what the list shows now (search, mine and order kept); amounts in £ as plain numbers.
  // Excel audit 28.11.2026: without grouping the list is a spreadsheet (grid.js): edit in the cell, filter, sort, sum.
  const gh = $('[data-grid-host="projects"]', app);
  let sheet = null;
  if (gh) sheet = await projectSheet(gh, projects, { staff, tasksOf });
  $('[data-list-csv]', app)?.addEventListener('click', (e) => { if (sheet) { e.stopImmediatePropagation(); gridCSV(sheet, 'projects'); } }, { capture: true });
  $('[data-list-csv]', app)?.addEventListener('click', () => {
    const cell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const head = ['Ref', 'Project', 'Client', 'Location', 'Stage', 'Account manager', 'Waiting on', 'Due', 'Value (GBP)', 'Probability (%)', 'Updated'].map((h) => tr(h));
    const lines = sorted.map((p) => [p.ref, p.name, clientName(p), p.location, tr(stage(p.stage).staffLabel || stage(p.stage).label), p.assignee?.full_name, p.internal?.waiting_on ? tr(WAITING[p.internal.waiting_on]) : '', p.due_at ? p.due_at.slice(0, 10) : '', p.internal?.value_gbp ?? '', p.internal?.probability ?? '', (p.updated_at || '').slice(0, 10)]);
    const blob = new Blob(['﻿' + [head, ...lines].map((r) => r.map(cell).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `projects-${new Date().toISOString().slice(0, 10)}.csv`; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });
  $$('[data-sort]', app).forEach((b) => b.addEventListener('click', () => { const k = b.dataset.sort; listSort = { by: k, dir: listSort.by === k ? -listSort.dir : 1 }; board(true, app); }));
  const qi = $('#crm-q', app);
  qi.addEventListener('input', () => { queries.board = qi.value; clearTimeout(qi._t); qi._t = setTimeout(() => board(asList, app).then(() => { const n = $('#crm-q', app); n.focus(); n.setSelectionRange(n.value.length, n.value.length); }), 200); });
}

// "Today" (CRM audit K1, 24.11.2026): what needs doing now, built only from data the CRM already has (no new tables).
// Each list is sorted oldest first: the longest wait is the first thing to deal with.
const DAY = 86400e3;
const WAIT_DAYS = 7; // a project waiting on the client this long needs a nudge
const daysSince = (iso) => (iso ? Math.floor((Date.now() - new Date(iso).getTime()) / DAY) : 0);
let todayMine = false;

async function today(app = page) {
  document.title = `${tr('Today')} | CRM`;
  const iso = (d) => d.toISOString().slice(0, 10), now = new Date(), tomorrow = iso(new Date(Date.now() + DAY));
  let mailFailed = false, portalFailed = false, untoldFailed = false;
  const [all, requests, mail, sent, openT, books, mailDown, portal, untoldAll] = await Promise.all([store.listProjects(), listRequests(), store.listMail ? store.listMail({}).catch((err) => { console.error(err); mailFailed = true; return []; }) : [], sentQuotes().catch(() => []), loadTasks({ open: true }), store.listBookings ? store.listBookings({ from: iso(now), to: tomorrow }).catch(() => []) : [], mailDownHtml(), store.portalWaiting ? store.portalWaiting().catch(() => { portalFailed = true; return []; }) : [], store.clientUntold ? store.clientUntold().catch(() => { untoldFailed = true; return []; }) : []]);
  // Tasks due today or late (phase 3); "mine" = given to me, or made by me for nobody in particular.
  const dueT = (openT || []).filter(taskDue).filter((t) => !todayMine || t.assignee_id === user.id || (!t.assignee_id && t.created_by === user.id)).sort((a, b) => a.due_on.localeCompare(b.due_on));
  await knowContacts();
  const pOf = (pid) => all.find((p) => p.id === pid);
  const open = all.filter((p) => !p.archived_at && !['completed', 'closed', 'on_hold'].includes(p.stage));
  const mine = todayMine ? open.filter((p) => looksAfter(p, user.id)) : open;
  const oldest = (f) => (a, b) => new Date(f(a)) - new Date(f(b));
  const fresh = requests.filter((r) => r.status === 'new').sort(oldest((r) => r.created_at));
  const overdue = mine.filter(isOverdue).sort(oldest((p) => p.due_at));
  const soon = mine.filter((p) => !isOverdue(p) && p.due_at && stage(p.stage).court === 'us' && new Date(p.due_at) - Date.now() < 3 * DAY).sort(oldest((p) => p.due_at));
  // The same queue as Email (0078): everybody waiting for our answer, on a project or not, and what came through the
  // portal (0086). "Mine": given to me, or to nobody on a project I look after.
  const ours = (pids, who) => !todayMine || (who ? who === user.id : pids.some((id) => looksAfter(pOf(id), user.id)));
  const answer = [...portal.filter((x) => pOf(x.project_id) && ours([x.project_id])).map((x) => ({ x, at: x.at })).sort(oldest((a) => a.at)), ...waitingThreads(mail).filter((t) => ours(t.projects, t.assignee)).sort(byTurn).map((t) => ({ t, at: t.since }))];
  // What clients got in the portal and no email about (0092), a line per project.
  const tell = [...new Set(untoldAll.map((x) => x.project_id))].filter((id) => pOf(id) && ours([id])).map((id) => { const of = untoldAll.filter((x) => x.project_id === id); return { p: pOf(id), of, at: of[0].at }; }).sort(oldest((x) => x.at));
  const waiting = mine.filter((p) => stage(p.stage).court === 'you' && !p.internal?.waiting_on && daysSince(p.stage_changed_at) >= WAIT_DAYS).sort(oldest((p) => p.stage_changed_at));
  // "Waiting on" with a chase date (migration 0049): today's and the missed ones.
  const chaseToday = mine.filter((p) => p.internal?.waiting_on && p.internal.chase_on && p.internal.chase_on <= new Date().toISOString().slice(0, 10)).sort(oldest((p) => p.internal.chase_on));
  // Sent quotes: chase after 3 days without an answer, and before they lapse (validity in the next 5 days).
  const chase = sent.filter((x) => daysSince(x.sentAt) >= 3 || (x.validUntil && new Date(`${x.validUntil}T23:59:59`) - Date.now() < 5 * DAY)).sort(oldest((x) => x.sentAt));
  const loose = mailCounts(mail).loose;
  const liveOnly = (arr) => arr.filter((p) => !p.archived_at); // conversations, as the Email view counts them

  const pname = (p) => `${esc(p.ref)} · ${esc(p.name)}`;
  const projectStage = (p) => {
    const description = clientNextFresh(p) ? p.next_step : stage(p.stage).staff;
    return `${stageBadge(p.stage, 'staff')} ${esc(tr(description || ''))}`;
  };
  const days = (iso) => (daysSince(iso) < 1 ? esc(ago(iso)) : tr('{n} d', { n: daysSince(iso) }));
  const row = ({ href, title, sub, age, late }) => `<li><a class="today-row${late ? ' is-late' : ''}" href="${href}"><span class="today-t">${title}</span><span class="today-s">${sub}</span><span class="today-age">${age}</span></a></li>`;
  const SECTIONS = [
    ['answer', 'Waiting for us', answer, ({ t, x, at }) => {
      const ps = (t ? t.projects : [x.project_id]).map(pOf).filter(Boolean), where = ps.length > 1 ? esc(tr('Fits {n} projects', { n: ps.length })) : ps[0] ? pname(ps[0]) : esc(tr('Not on a project'));
      return t ? row({ href: `#/mail/${esc(t.id)}`, title: esc(`${t.party}: ${t.subject || tr('(no subject)')}`), sub: `${where}${t.reason === 'supplier_silent' ? ` · ${esc(tr('the supplier is silent'))}` : t.reason === 'client_silent' ? ` · ${esc(tr('no answer from the client'))}` : ''}`, age: days(at), late: t.hot })
        : row({ href: esc(portalHref(x)), title: esc(`${x.who}: ${String(x.body || '').replace(/\s+/g, ' ').slice(0, 90)}`), sub: `${where} · ${esc(portalKind(x))}`, age: days(at), late: portalLate(x) });
    }, 'Nobody is waiting for us.'],
    ['fresh', 'New enquiries, no reply yet', fresh, (r) => row({ href: `#/enquiries/${esc(r.id)}`, title: esc(`${r.name}${r.company ? `, ${r.company}` : ''}`), sub: `${esc(r.location || r.email || '')}${Date.now() - new Date(r.created_at) > 2 * DAY ? ` · <strong>${esc(tr('no reply for over 48 h'))}</strong>` : ''}`, age: days(r.created_at), late: Date.now() - new Date(r.created_at) > DAY }), 'No new enquiries.'],
    ['tell', 'The client has had no email about this', tell, ({ p, of, at }) => row({ href: `#/p/${esc(p.id)}`, title: pname(p), sub: esc(`${untoldText(of[of.length - 1])}${of.length > 1 ? ` (+${of.length - 1})` : ''}`), age: days(at) }), 'Clients know everything that is in their portal.'],
    ['tasks', 'Tasks for today and late', dueT, (t) => { const p = t.project_id && pOf(t.project_id); return row({ href: mailOf(t) ? `#/mail/${esc(mailOf(t))}` : p ? `#/p/${esc(p.id)}` : t.request_id ? `#/enquiries/${esc(t.request_id)}` : '#/today', title: esc(taskTitle(t)), sub: `${p ? pname(p) : esc(tr(t.request_id ? 'Enquiry' : 'General'))}${mailOf(t) ? ` · ${esc(tr('from an email'))}` : ''}`, age: esc(taskLate(t) ? tr('Overdue {date}', { date: fmtDay(t.due_on) }) : tr('Today')), late: taskLate(t) }); }, 'No task due today.'],
    ['overdue', 'Overdue (with us)', overdue, (p) => row({ href: `#/p/${esc(p.id)}`, title: pname(p), sub: projectStage(p), age: esc(tr('Overdue {date}', { date: fmtDay(p.due_at) })), late: true }), 'Nothing overdue.'],
    ['quotes', 'Quotes sent, no answer: chase', chase, (x) => {
      const lapse = x.validUntil ? Math.floor((new Date(`${x.validUntil}T23:59:59`) - Date.now()) / DAY) : null; // whole days left after today
      return row({ href: `#/quotes/${esc(x.id)}`, title: esc(`${x.reference}${x.customer ? ` · ${x.customer}` : ''}`), sub: `${esc(x.project)}${lapse != null && lapse <= 5 ? ` · <strong>${esc(lapse < 0 ? tr('expired') : tr('valid {n} more days', { n: lapse }))}</strong>` : ''}`, age: days(x.sentAt), late: daysSince(x.sentAt) >= 7 || (lapse != null && lapse <= 5) });
    }, 'No quote waiting for an answer.'],
    ['soon', 'Due in the next 3 days', soon, (p) => row({ href: `#/p/${esc(p.id)}`, title: pname(p), sub: projectStage(p), age: esc(tr('Due {date}', { date: fmtDay(p.due_at) })) }), 'Nothing due in the next 3 days.'],
    ['chase', 'Chase today (waiting on someone)', chaseToday, (p) => row({ href: `#/p/${esc(p.id)}`, title: pname(p), sub: `${esc(tr('Waiting on {who}', { who: tr(WAITING[p.internal.waiting_on]) }))}${p.internal.waiting_note ? `: ${esc(p.internal.waiting_note)}` : ''}`, age: esc(fmtDay(p.internal.chase_on)), late: p.internal.chase_on < new Date().toISOString().slice(0, 10) }), 'Nobody to chase today.'],
    ['waiting', `Waiting on the client for ${WAIT_DAYS}+ days: chase`, waiting, (p) => row({ href: `#/p/${esc(p.id)}`, title: pname(p), sub: stageBadge(p.stage, 'staff'), age: days(p.stage_changed_at) }), 'No client has kept us waiting that long.'],
  ];
  // UX audit 27.11.2026: who is out on site today and tomorrow comes first; empty lists fold into one "all clear" line.
  const fieldOf = (d) => (books || []).filter((b) => b.starts_on <= d && (b.ends_on || b.starts_on) >= d && (!todayMine || b.staff_id === user.id || looksAfter(pOf(b.project_id), user.id)));
  const fieldToday = fieldOf(iso(now)), fieldTomorrow = fieldOf(tomorrow);
  const fieldCard = (b) => { const p = pOf(b.project_id); return `<li><a class="field-card cal-${esc(b.kind)}" href="#/p/${esc(b.project_id)}"><span class="field-k">${esc(tr(BOOKING_KINDS[b.kind] || b.kind))}</span><span class="field-p">${esc(p ? `${p.ref} · ${p.name}` : '')}</span>${p?.location ? `<span class="field-l">${esc(p.location)}</span>` : ''}</a></li>`; };
  const syncWarning = mailDown.includes('data-mail-down');
  const filled = SECTIONS.filter(([, , items]) => items.length), clear = SECTIONS.filter(([id, , items]) => !items.length && !(id === 'answer' && (mailFailed || portalFailed || syncWarning)) && !(id === 'tell' && untoldFailed));
  app.innerHTML = `
    <div class="container-wide section-tight">
      <div class="dash-head today-head">
        <div><span class="eyebrow">${esc(fmtDay(new Date().toISOString()))}</span><h1 class="app-h1">${tr('Today')}</h1></div>
        <div class="board-tools">
          ${viewSwitch('today', requests)}
          <div class="seg" role="group" aria-label="${tr('Projects of')}">
            <button type="button" class="${todayMine ? 'is-on' : ''}" aria-pressed="${todayMine}" data-mine="1">${tr('Mine')}</button>
            <button type="button" class="${todayMine ? '' : 'is-on'}" aria-pressed="${!todayMine}" data-mine="">${tr('Everyone')}</button>
          </div>
        </div>
      </div>
      ${mailFailed ? mailFailedHtml() : ''}${mailDown}
      ${portalFailed || untoldFailed ? `<p class="callout tone-danger" role="alert">${esc(tr('The portal queue could not be loaded.'))}</p>` : ''}
      ${filled.length ? `<div class="stats today-stats" role="group" aria-label="${esc(tr('Jump to a list'))}">${filled.map(([id, label, items]) => `<button type="button" class="stat tone-${TODAY_TONE[id] || 'neutral'}" data-jump="${id}"><span class="stat-dd">${items.length}</span><span class="stat-dt">${tr(label)}</span></button>`).join('')}</div>` : ''}
      <section class="field-strip" aria-labelledby="th-field">
        <h2 class="panel-h" id="th-field">${tr('Out on site today')} <span class="today-n">${fieldToday.length}</span></h2>
        ${fieldToday.length ? `<ul class="field-list">${fieldToday.map(fieldCard).join('')}</ul>` : `<p class="note">${tr('Nobody out on site today.')}${fieldTomorrow.length ? ` <a href="#/calendar">${tr('Tomorrow: {n}', { n: fieldTomorrow.length })} →</a>` : ''}</p>`}
      </section>
      <div class="today">${filled.map(([id, label, items, html]) => `
        <section class="today-sec" id="t-${id}" aria-labelledby="th-${id}">
          <h2 class="panel-h" id="th-${id}">${tr(label)} <span class="today-n">${items.length}</span></h2>
          <ul class="today-list">${items.map(html).join('')}</ul>
        </section>`).join('')}
        ${filled.length || syncWarning || mailFailed || portalFailed || untoldFailed ? '' : `<div class="empty-state">${ICON.check}<p class="today-done">${tr('All done for now.')}</p><button type="button" class="btn btn-sm btn-ghost" data-today-task>${ICON.plus}<span>${tr('New task')}</span></button></div>`}
        ${clear.length ? `<div class="today-clear"><span class="today-ok" aria-hidden="true">${ICON.check}</span><p><strong>${tr('Clear:')}</strong> ${clear.map(([, , , , empty]) => esc(tr(empty))).join(' ')}</p></div>` : ''}
        ${loose ? `<p class="note"><a href="#/mail?queue=loose">${tr(loose === 1 ? '1 conversation is not on any project yet' : '{n} conversations are not on any project yet', { n: loose })}</a></p>` : ''}
      </div>
    </div>`;
  $$('[data-jump]', app).forEach((b) => b.addEventListener('click', () => document.getElementById(`t-${b.dataset.jump}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })));
  $('[data-mail-retry]', app)?.addEventListener('click', (e) => { e.currentTarget.disabled = true; today(app); });
  $$('[data-mine]', app).forEach((b) => b.addEventListener('click', () => { todayMine = !!b.dataset.mine; today(app); }));
  $('[data-today-task]', app)?.addEventListener('click', () => newDialog(user, 'task'));
}

// UX audit 27.11.2026: the menu lives in one fixed side bar (a bottom bar on a phone), not inside each view, so it
// never moves and stays on project, company and quote cards. Views still call viewSwitch(): it draws nothing now.
const viewSwitch = () => '';
// The owner's order (24.12.2026): Email first; the first five stay in the bar of a phone, the rest are under "More".
// Notifications (#/inbox) are under the bell only.
const NAV = [
  ['mail', '#/mail', 'Email', 1], ['today', '#/today', 'Today', 1], ['board', '#/board', 'Projects', 1], ['calendar', '#/calendar', 'Calendar', 1], ['my', '#/my', 'My work', 1],
  ['enquiries', '#/enquiries', 'Enquiries', 0], ['site', '#/site', 'On site', 0], ['companies', '#/companies', 'Companies', 0], ['quotes', '#/quotes', 'Quotes', 0], ['purchases', '#/purchases', 'Purchases', 0], ['owner', '#/owner', 'Dashboard', 0], ['automations', '#/automations', 'Automations', 0],
];
const NAV_OF = { list: 'board', p: 'board', company: 'companies', people: 'companies', playbook: 'automations', timeline: 'calendar', handover: 'site' };
let side = null, navWaits = null, navRequest = 0, navFresh = 0;
// New enquiries, on Enquiries and on More: the menu does not wait for them (the first screen of Email stood behind this
// question); drawn from the last count and corrected when the new one is in.
const freshMarks = () => {
  const li = $('.side-list a[href="#/enquiries"]', side), more = $('[data-more]', side); if (!li) return;
  $('.seg-count', li)?.remove(); $('.side-dot', more)?.remove();
  if (navFresh) { li.insertAdjacentHTML('beforeend', `<span class="seg-count">${navFresh}</span>`); more.insertAdjacentHTML('beforeend', '<span class="side-dot" aria-hidden="true"></span>'); }
};
const newEnquiries = () => listRequests(true).then((l) => { navFresh = l.filter((x) => x.status === 'new').length; if (side) freshMarks(); }).catch(() => {});
const phoneNav = () => matchMedia('(max-width:767px)').matches;
const compactNav = () => matchMedia('(max-width:1099px)').matches;
function setMore(open) {
  side.classList.toggle('is-more', open);
  $('[data-more]', side)?.setAttribute('aria-expanded', String(open));
  if (!phoneNav()) try { localStorage.setItem('bp-menu-more', open ? '1' : ''); } catch { /* private mode */ }
}

async function sideNav(r) {
  if (!side) {
    side = document.createElement('nav'); side.className = 'side-nav'; side.id = 'side-nav'; side.setAttribute('aria-label', tr('CRM menu'));
    document.querySelector('main').prepend(side);
    // CRM UI 2: "More" says whether it is open; Escape and a tap outside close it.
    // On a computer the rest of the menu stays as the person left it; on a phone it is a sheet that closes.
    try { if (!phoneNav() && localStorage.getItem('bp-menu-more') === '1') side.classList.add('is-more'); } catch { /* private mode */ }
    side.addEventListener('click', (e) => {
      if (e.target.closest('[data-more]')) setMore(!side.classList.contains('is-more'));
      else if (compactNav() && side.classList.contains('is-more') && e.target.closest('a')) setMore(false);
    });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && compactNav() && side.classList.contains('is-more')) { setMore(false); $('[data-more]', side)?.focus(); } });
    document.addEventListener('click', (e) => { if (phoneNav() && side.classList.contains('is-more') && !side.contains(e.target)) setMore(false); });
  }
  // How many wait for our answer, on Email in the menu: drawn from the last count, then corrected when the new one is in.
  const request = ++navRequest;
  const badge = () => { const li = $('.side-list a[href="#/mail"]', side); if (!li) return; $('.seg-count', li)?.remove(); if (navWaits?.failed) li.insertAdjacentHTML('beforeend', `<span class="seg-count is-late" role="alert" title="${esc(tr('The portal queue could not be loaded.'))}"><span aria-hidden="true">!</span><span class="visually-hidden">${esc(tr('The portal queue could not be loaded.'))}</span></span>`); else if (navWaits?.n) li.insertAdjacentHTML('beforeend', `<span class="seg-count${navWaits.late ? ' is-late' : ''}" title="${esc(tr('Waiting for us: {n}', { n: navWaits.n }))}">${navWaits.n}</span>`); };
  waitingNow().then(({ threads, portal, incomplete }) => {
    if (request !== navRequest) return;
    navWaits = { failed: incomplete, n: threads.length + portal.length, late: threads.some((t) => t.hot) || portal.some(portalLate) };
    badge();
  }).catch(() => {
    if (request !== navRequest) return;
    navWaits = { failed: true };
    badge();
  });
  if (r.name !== 'mail') newEnquiries(); // on Email once the emails are there
  r = route(); // where they are now, not where they were when this began
  const on = NAV_OF[r.name] ?? r.name;
  const lang = document.querySelector('.site-header .lang-switch')?.outerHTML || '';
  const brand = document.querySelector('.site-header .brand-mark')?.outerHTML || '';
  side.innerHTML = `<a class="side-brand" href="#/mail">${brand}<span>${tr('Brick & Pane CRM')}</span></a>
    <ul class="side-list">${NAV.map(([id, href, label, main]) => `<li class="${main ? 'is-main' : ''}"><a href="${on === 'board' && id === 'board' && r.name === 'list' ? '#/list' : href}" class="${on === id ? 'is-on' : ''}" ${on === id ? 'aria-current="page"' : ''}>${ICON[id] || ''}<span class="side-t">${tr(label)}</span></a></li>`).join('')}
      <li class="side-more-li"><button type="button" class="side-more" data-more aria-controls="side-nav" aria-expanded="${side.classList.contains('is-more')}">${ICON.more}<span class="side-t">${tr('More')}</span></button></li></ul>
    <div class="side-foot">${lang}</div>`;
  // Tab from More into the links it reveals, in the same order as the desktop menu.
  const extras = $$('.side-list > li:not(.is-main):not(.side-more-li)', side);
  extras[0]?.before($('.side-more-li', side));
  $('[data-more]', side).setAttribute('aria-controls', extras.map((li, i) => (li.id = `side-extra-${i}`)).join(' '));
  foldButton(side);
  badge(); freshMarks();
}

// One search for the whole CRM in the app bar (audit, phase 1): projects, enquiries and quotes at once.
function searchTerm(id = '') {
  try { return decodeURIComponent(id); } catch { return id; }
}
async function searchView(raw, app = page) {
  const q = raw.trim().toLowerCase();
  document.title = `${tr('Search')} | CRM`;
  let partial = false;
  const failed = () => { partial = true; return []; };
  const [all, reqs, qs, cos, ppl, deep] = await Promise.all([
    store.listProjects().catch(failed), listRequests(true).catch(failed), findQuotes(q).catch(failed),
    store.listCompanies?.().catch(failed) || [], store.listPeople?.().catch(failed) || [],
    q && store.search ? store.search(raw.trim()).catch(failed) : [],
  ]);
  const companies = new Map(cos.map((c) => [c.id, c]));
  const projName = (pid) => { const p = all.find((x) => x.id === pid); return p ? `${p.ref} · ${p.name}` : ''; };
  // Every word, in any order, without Polish marks (BP-K-05: "Runda3 Firma" found nothing); a short number is a
  // reference, not a phone number ("120" hit real companies by their phone).
  const fold = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ł/g, 'l');
  const words = fold(q).split(/\s+/).filter(Boolean), shortNum = /^\d{1,5}$/.test(q);
  const has = (...xs) => q && words.length && words.every((w) => fold(xs.filter(Boolean).join(' ')).includes(w));
  const ps = all.filter((p) => has(p.ref, p.name, p.location, clientOf(p)?.full_name, clientOf(p)?.company, p.assignee?.full_name)).sort((a, b) => Number(!!a.archived_at) - Number(!!b.archived_at));
  const rs = reqs.filter((r) => has(r.ref, r.name, r.email, r.company, r.location, shortNum ? '' : r.phone, r.message));
  const li = (href, title, sub) => `<li><a class="today-row" href="${href}"><span class="today-t">${title}</span><span class="today-s">${sub}</span></a></li>`;
  const sec = (label, list, html) => `<section class="today-sec"><h2 class="panel-h">${tr(label)} <span class="tag">${list.length}</span></h2>${list.length ? `<ul class="today-list">${list.map(html).join('')}</ul>` : `<p class="hint">${tr('Nothing found.')}</p>`}</section>`;
  app.innerHTML = `<div class="container-wide section-tight" id="search-results">
    <h1 class="app-h1">${q ? tr('Search: {q}', { q: esc(raw.trim()) }) : tr('Search')}</h1>
    ${partial ? `<p class="callout" role="alert">${tr('Some search results could not be loaded.')} <button type="button" class="linkish" data-retry-search>${tr('Try again')}</button></p>` : ''}
    ${q ? `${sec('Projects', ps, (p) => li(`#/p/${esc(p.id)}`, `${esc(p.ref)} · ${esc(p.name)}`, `${stageBadge(p.stage, 'staff')}${p.archived_at ? ` <span class="tag">${tr('archived')}</span>` : ''} ${esc(p.location || '')}`))}
    ${sec('Enquiries', rs, (r) => li(`#/enquiries/${esc(r.id)}`, esc(r.name || r.email || ''), `${esc(fmtDate(r.created_at))} · ${esc(r.location || r.email || '')}`))}
    ${sec('Companies and people', [...cos.filter((c) => has(c.name, c.email, shortNum ? '' : c.phone, c.website)).map((c) => ({ c })), ...ppl.filter((p) => has(p.full_name, p.email, shortNum ? '' : p.phone, p.job_title)).map((p) => ({ p, c: companies.get(p.company_id) }))], (x) => x.p ? li(x.c ? `#/company/${esc(x.c.id)}` : `#/people/${esc(x.p.id)}`, esc(x.p.full_name), esc([x.p.job_title, x.c?.name, x.p.email].filter(Boolean).join(' · '))) : li(`#/company/${esc(x.c.id)}`, esc(x.c.name), esc(tr(CO_KINDS[x.c.kind] || x.c.kind))))}
    ${sec('Quotes', qs, (x) => li(`#/quotes/${esc(x.id)}`, esc(x.reference), esc([x.customer, x.site].filter(Boolean).join(' · '))))}
    ${sec('Emails and their files', deep.filter((h) => h.kind === 'mail' || h.kind === 'attachment'), (h) => li(`#/mail/${esc(h.id)}`, `${h.kind === 'attachment' ? '📎 ' : ''}${esc(h.title || tr('(no subject)'))}`, esc(String(h.snippet || '').replace(/\s+/g, ' ').slice(0, 140))))}
    ${sec('Documents', deep.filter((h) => h.kind === 'document'), (h) => li(`#/p/${esc(h.project_id)}?tab=documents`, esc(h.title), esc(projName(h.project_id))))}
    ${sec('Notes, messages, tasks and openings', deep.filter((h) => ['message', 'task', 'opening'].includes(h.kind)), (h) => li(h.project_id ? `#/p/${esc(h.project_id)}` : '#/my', esc(tr(h.title || h.kind)), esc([projName(h.project_id), plainNote(h.snippet).replace(/\s+/g, ' ').slice(0, 120)].filter(Boolean).join(' · '))))}` : `<p class="hint">${tr('Type a name, a reference, an email or a postcode in the search box above.')}</p>`}
  </div>`;
  $('[data-retry-search]', app)?.addEventListener('click', () => render(), { once: true });
}
function bindSearch(typed) {
  const f = $('[data-gsearch]', bar); if (!f) return;
  const r = route();
  if (typed) { f.q.value = typed.v; if (typed.focus) { f.q.focus(); try { f.q.setSelectionRange(typed.at, typed.at); } catch { /* search inputs in some browsers */ } } }
  else if (r.name === 'search') f.q.value = searchTerm(r.id);
  f.addEventListener('submit', (e) => { e.preventDefault(); const v = f.q.value.trim(); location.hash = `#/search/${encodeURIComponent(v)}`; });
  // Results as you type (BP-K-08): the first hits under the box (projects, people, emails, files, documents…);
  // ↓ walks them, Enter on the box still opens the full page, Esc closes the list.
  let pop = null, timer = 0, asked = '';
  const KINDS = { project: 'Project', enquiry: 'Enquiry', company: 'Company', person: 'Person', mail: 'Email', attachment: 'Email attachment', document: 'Document', message: 'Message', task: 'Task', opening: 'Opening', quote: 'Quote' };
  const hrefOf = (h) => (h.kind === 'enquiry' ? `#/enquiries/${h.id}` : h.kind === 'project' ? `#/p/${h.id}` : h.kind === 'company' ? `#/company/${h.id}` : h.kind === 'person' ? '#/companies' : h.kind === 'quote' ? `#/quotes/${h.id}` : h.kind === 'mail' || h.kind === 'attachment' ? `#/mail/${h.id}` : h.kind === 'document' && h.project_id ? `#/p/${h.project_id}?tab=documents` : h.project_id ? `#/p/${h.project_id}` : '#/my');
  const close = () => { pop?.remove(); pop = null; f.q.setAttribute('aria-expanded', 'false'); };
  f.q.setAttribute('aria-autocomplete', 'list'); f.q.setAttribute('aria-controls', 'gs-pop'); f.q.setAttribute('aria-expanded', 'false');
  // One search (BP-R4-35): what is typed in the box goes on in the Ctrl+K finder, so both give the same list; its last
  // line opens every result on a page.
  f.q.addEventListener('input', () => {
    if (f.q.value.trim() && !document.querySelector('dialog[open]')) { const v = f.q.value; f.q.value = ''; close(); f.q.blur(); palette(user, { q: v, enterSearch: true }); return; }
    clearTimeout(timer);
    const v = f.q.value.trim();
    if (v.length < 2 || !store.search) { close(); return; }
    timer = setTimeout(async () => {
      if (v === asked && pop) return; asked = v;
      const hits = (await store.search(v).catch(() => [])).slice(0, 8);
      if (f.q.value.trim() !== v) return;
      close();
      pop = document.createElement('ul'); pop.className = 'gs-pop'; pop.id = 'gs-pop'; pop.setAttribute('role', 'listbox'); pop.setAttribute('aria-label', tr('Results'));
      pop.innerHTML = hits.length
        ? hits.map((h) => `<li role="option"><a href="${esc(hrefOf(h))}"><span class="gs-k">${esc(tr(KINDS[h.kind] || h.kind))}</span><span class="gs-t">${esc(h.title || tr('(no subject)'))}</span><span class="gs-s">${esc(plainNote(h.snippet).replace(/\s+/g, ' ').slice(0, 90))}</span></a></li>`).join('') + `<li role="option"><a class="gs-all" href="#/search/${encodeURIComponent(v)}">${esc(tr('All results for “{q}”', { q: v }))}</a></li>`
        : `<li class="gs-none">${esc(tr('Nothing found. Press Enter to search everywhere.'))}</li>`;
      f.append(pop); f.q.setAttribute('aria-expanded', 'true');
      pop.addEventListener('click', (e) => { if (e.target.closest('a')) close(); });
      pop.addEventListener('keydown', (e) => {
        const links = [...pop.querySelectorAll('a')], i = links.indexOf(document.activeElement);
        if (e.key === 'ArrowDown') { e.preventDefault(); links[Math.min(links.length - 1, i + 1)]?.focus(); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); if (i <= 0) f.q.focus(); else links[i - 1].focus(); }
        else if (e.key === 'Escape') { close(); f.q.focus(); }
      });
    }, 220);
  });
  f.q.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' && pop) { e.preventDefault(); pop.querySelector('a')?.focus(); }
    else if (e.key === 'Escape') close();
  });
  f.addEventListener('focusout', () => setTimeout(() => { if (!f.contains(document.activeElement)) close(); }, 150));
  f.addEventListener('submit', close);
}

async function enquiries(app = page) {
  document.title = `${tr('Enquiries')} | CRM`;
  const [projectsAll, peopleAll, companiesAll] = await Promise.all([store.listProjects().catch(() => []), store.listPeople ? store.listPeople().catch(() => []) : [], store.listCompanies ? store.listCompanies().catch(() => []) : []]);
  const [all, tasks, staff] = await Promise.all([listRequests(), loadTasks({}), store.listStaff().catch(() => [])]);
  const tasksOf = (rid) => (tasks || []).filter((t) => t.request_id === rid);
  // Projects audit 26.11.2026: a known client's next enquiry joins their project instead of making a duplicate.
  const dom = (e) => { const d = String(e || '').toLowerCase().split('@')[1] || ''; return /^(gmail|googlemail|outlook|hotmail|live|yahoo|icloud|me|aol|btinternet|sky|wp|onet|o2|interia)\./.test(d) ? '' : d; };
  const pOf = (id) => projectsAll.find((p) => p.id === id);
  const likely = (r) => {
    const ids = new Set(all.filter((x) => x.id !== r.id && x.project_id && (x.email.toLowerCase() === r.email.toLowerCase() || (dom(r.email) && dom(x.email) === dom(r.email)))).map((x) => x.project_id));
    const name = (r.company || '').trim().toLowerCase();
    if (name.length >= 3) projectsAll.filter((p) => [p.owner?.company, p.name].some((v) => String(v || '').toLowerCase().includes(name))).forEach((p) => ids.add(p.id));
    return [...ids].map(pOf).filter((p) => p && !['completed', 'closed'].includes(p.stage)).slice(0, 4);
  };
  const attachBox = (r) => { const sug = likely(r); return `<form class="ctl enq-attach" data-req-attach novalidate><h3 class="panel-h">${tr('Or add it to an existing project')}</h3>
    ${sug.length ? `<p class="enq-sug"><span class="note">${tr('Same client or company:')}</span> ${sug.map((p) => `<button type="button" class="btn btn-sm btn-ghost" data-req-attach-to="${esc(p.id)}">${esc(p.ref)} · ${esc(p.name)}</button>`).join(' ')}</p>` : ''}
    ${linker({ id: `ra-${r.id}`, label: tr('Project'), kinds: ['project'], name: 'project', placeholder: tr('Type a reference, a name or a site…') })}
    <button class="btn btn-sm btn-ghost" type="submit">${tr('Add to this project')}</button>
    <span class="hint">${tr('Its openings, tasks and message join the project; the writer is invited to it. No new project is made.')}</span></form>`; };
  const contactBox = (r) => {
    const pe = r.person_id && peopleAll.find((p) => p.id === r.person_id), co = r.company_id && companiesAll.find((c) => c.id === r.company_id);
    if (pe || co) return `<p class="enq-contact note">${tr('Contact:')} ${pe ? `<strong>${esc(pe.full_name)}</strong>` : ''}${co ? ` · <a href="#/company/${esc(co.id)}">${esc(co.name)}</a>` : ''}</p>`;
    const known = peopleAll.find((p) => p.email && p.email.toLowerCase() === r.email.toLowerCase());
    return `<p class="enq-contact"><button type="button" class="btn btn-sm btn-ghost" data-req-contact>${tr(known ? 'Link to {name} in Companies' : 'Save as a contact in Companies', { name: known?.full_name || '' })}</button></p>`;
  };
  const focus = route().id || null; // #/enquiries/<id>: that enquiry is always listed and opened
  const q = queries.enquiries.toLowerCase();
  const shown = all
    .filter((r) => r.id === focus || (reqFilter === 'open' ? isOpenReq(r) : reqFilter === 'all' || r.status === reqFilter))
    .filter((r) => !q || [r.ref, r.name, r.email, r.company, r.location, r.phone].join(' ').toLowerCase().includes(q));
  const row = (label, value) => (value ? `<tr><th scope="row">${esc(tr(label))}</th><td>${value}</td></tr>` : '');
  const list = (arr, map) => (arr || []).map((v) => esc(tr(map[v] || (v === 'unsure' ? 'Not sure' : v)))).join(', ');
  // CRM UI 3 (F): one enquiry open at a time (name=…), so on a computer the list stays on the left and the open one
  // reads in the pane beside it (css: .enq-list as master and detail); on a phone it is the same list folding open.
  const item = (r) => `
    <details class="enq${r.status === 'new' ? ' is-new' : ''}" data-req="${esc(r.id)}" name="enq-open">
      <summary>
        <span class="enq-ref">${esc(r.ref)}</span>
        <span class="enq-name">${esc(r.name)}${r.company ? `, ${esc(r.company)}` : ''}</span>
        <span class="enq-meta">${esc(tr(REQ_ROLES[r.role] || r.role || ''))}${r.topic ? ` · ${esc(tr(REQ_TOPICS[r.topic] || r.topic))}` : ''}</span>
        <span class="enq-foot"><span class="badge tone-${REQ_TONE[r.status] || 'neutral'}">${esc(tr(REQ_STATUS[r.status] || r.status))}</span> <span>${ago(r.created_at)}</span></span>
      </summary>
      <div class="enq-body">
        <div class="enq-read-h"><h2>${esc(r.name)}${r.company ? `, ${esc(r.company)}` : ''}</h2><p class="note"><span class="enq-ref">${esc(r.ref)}</span> · <span class="enq-st tone-${REQ_TONE[r.status] || 'neutral'}">${esc(tr(REQ_STATUS[r.status] || r.status))}</span> ·${esc(tr(REQ_ROLES[r.role] || r.role || ''))}${r.topic ? ` · ${esc(tr(REQ_TOPICS[r.topic] || r.topic))}` : ''}</p></div>
        <table class="spec spec-compact"><tbody>
          ${row('Received', esc(fmtDate(r.created_at, true)))}
          ${row('Email address', `<a href="mailto:${esc(r.email)}?subject=${encodeURIComponent(r.ref)}">${esc(r.email)}</a>`)}
          ${row('Phone', r.phone ? `<a href="tel:${esc(r.phone)}">${esc(r.phone)}</a>` : '')}
          ${row('Location', esc(r.location || ''))}
          ${row('Products', list(r.systems, { ...SYSTEMS, 'roof-windows': 'Pitched roof windows' }))}
          ${row('Material', list(r.material, REQ_MATERIALS))}
          ${row('Opening', r.opening_width_mm && r.opening_height_mm ? `${r.opening_width_mm} × ${r.opening_height_mm} mm` : '')}
          ${row('RIBA stage', esc(r.riba_stage || ''))}
          ${row('Building', esc(tr(r.building || '')))}
          ${row('Units', esc(r.units || ''))}
          ${row('Start on site', esc(tr(r.start || '')))}
          ${row('Language', r.lang === 'pl' ? 'Polski' : 'English')}
        </tbody></table>
        ${r.openings?.length ? `<div class="table-scroll"><table class="spec spec-compact"><caption>${tr('Openings')} (${r.openings.reduce((n, o) => n + (o.qty || 1), 0)})</caption><thead><tr><th scope="col">${tr('Ref')}</th><th scope="col">${tr('Product')}</th><th scope="col">${tr('Material')}</th><th scope="col">${tr('Size')}</th><th scope="col">${tr('Qty')}</th><th scope="col">${tr('Note')}</th></tr></thead><tbody>
          ${r.openings.map((o) => `<tr><th scope="row">${esc(o.ref || '')}</th><td>${esc(tr(SYSTEMS[o.system] || o.system || ''))}</td><td>${esc(tr(REQ_MATERIALS[o.material] || 'Not sure'))}</td><td>${o.width_mm || '?'} × ${o.height_mm || '?'} mm</td><td>${o.qty || 1}</td><td>${esc(o.note || '')}</td></tr>`).join('')}
        </tbody></table></div>` : ''}
        ${r.message ? `<p class="enq-msg">${esc(r.message)}</p>` : ''}
        <p class="enq-convert">${r.project_id
          ? `<a class="btn btn-sm btn-ghost" href="#/p/${esc(r.project_id)}">${tr('Open the project')}</a>`
          : `<label class="visually-hidden" for="rq-pname-${esc(r.id)}">${tr('Project name')}</label><input id="rq-pname-${esc(r.id)}" class="enq-pname" data-req-pname maxlength="200" placeholder="${esc(tr('Project name (optional)'))}" value=""> <button type="button" class="btn btn-sm" data-req-convert>${tr('Turn into a project')}</button> <label class="enq-invite"><input type="checkbox" data-req-invite checked> ${tr('Email the client an invitation to the portal')}</label> <span class="note">${tr('Copies the details and openings into a portal project. Without an account on this email, the client becomes its owner when they sign up with it.')}</span>`}</p>
        ${r.project_id ? '' : attachBox(r)}
        ${contactBox(r)}
        ${r.files?.length || r.files_link ? `<p class="enq-files">${(r.files || []).map((f) => `<button type="button" class="btn btn-sm btn-ghost" data-req-file="${esc(f)}">${esc(f.split('/').pop())}</button>`).join(' ')}${r.files_link ? ` <a href="${esc(r.files_link)}" target="_blank" rel="noopener noreferrer">${tr('Link to larger files')}</a>` : ''}</p>` : ''}
        ${replyBox(r)}
        <form class="ctl" data-req-form>
          <div class="field"><label for="rq-status-${esc(r.id)}">${tr('Status')}</label><select id="rq-status-${esc(r.id)}" name="status">${Object.entries(REQ_STATUS).map(([k, v]) => `<option value="${k}" ${k === r.status ? 'selected' : ''}>${esc(tr(v))}</option>`).join('')}</select></div>
          <div class="field"><label for="rq-note-${esc(r.id)}">${tr('Team note')} <span class="tag">${tr('staff only')}</span></label><textarea id="rq-note-${esc(r.id)}" name="staff_note" rows="2">${esc(r.staff_note || '')}</textarea></div>
          <button class="btn btn-sm" type="submit">${tr('Save')}</button>
        </form>
        <section class="ctl"><h3 class="panel-h">${tr('Tasks')}</h3>${tasksBox(tasks == null ? null : tasksOf(r.id), staff, user, { requestId: r.id }, `tk-${esc(r.id).slice(0, 8)}`)}</section>
      </div>
    </details>`;
  const openIds = new Set($$('details.enq[open]', app).map((d) => d.dataset.req));
  // #/enquiries/<id> opens that enquiry (links from Today and the search), once per visit of the address.
  if (focus && enqFocused !== focus) openIds.add(focus);
  app.innerHTML = `
    <div class="container-wide section-tight enq-view">
      <div class="dash-head">
        <div><h1 class="app-h1">${tr('Enquiries')}</h1></div>
        <dl class="stats">
          <div class="stat ${all.some((r) => r.status === 'new') ? 'tone-info' : 'is-zero'}"><dt>${tr('New')}</dt><dd>${all.filter((r) => r.status === 'new').length}</dd></div>
          <div class="stat"><dt>${tr('Replied')}</dt><dd>${all.filter((r) => r.status === 'replied').length}</dd></div>
        </dl>
      </div>
      <p class="note mb-m">${tr('Requests sent through the website form, with or without an account.')}</p>
      <div class="board-tools">
        ${viewSwitch('enquiries', all)}
        <label class="visually-hidden" for="rq-filter">${tr('Show')}</label>
        <select id="rq-filter"><option value="open">${tr('Open (new and replied)')}</option><option value="all">${tr('All')}</option>${Object.entries(REQ_STATUS).map(([k, v]) => `<option value="${k}">${esc(tr(v))}</option>`).join('')}</select>
        <label class="visually-hidden" for="crm-q">${tr('Search enquiries')}</label>
        <input id="crm-q" type="search" placeholder="${tr('Search ref, name, email, location')}" value="${esc(queries.enquiries)}">
      </div>
      ${shown.length ? `<div class="enq-list md-list" style="--md-n:${shown.length}">${shown.map(item).join('')}<p class="md-pick" aria-hidden="true">${tr('Choose an enquiry on the left to read it here.')}</p></div>` : `<p class="callout md-empty">${tr(all.length ? 'No enquiries match.' : 'No enquiries yet.')}</p>`}
    </div>`;
  openIds.forEach((id) => { const d = $$('details.enq', app).find((x) => x.dataset.req === id); if (d) d.open = true; });
  // Up and down arrows walk the list (as in a mail client); Enter or Space opens.
  $$('details.enq > summary', app).forEach((s, i, all) => s.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const next = all[i + (e.key === 'ArrowDown' ? 1 : -1)]; if (next) { e.preventDefault(); next.focus(); }
  }));
  const sel = $('#rq-filter', app); sel.value = reqFilter;
  sel.addEventListener('change', () => { reqFilter = sel.value; enquiries(app); });
  const qi = $('#crm-q', app);
  qi.addEventListener('input', () => { queries.enquiries = qi.value; clearTimeout(qi._t); qi._t = setTimeout(() => enquiries(app).then(() => { const n = $('#crm-q', app); n.focus(); n.setSelectionRange(n.value.length, n.value.length); }), 200); });
  bindTasks(app, user);
  bindEnquiryReply(app, user, (rid) => all.find((x) => x.id === rid), () => enquiries(app));
  if (focus && enqFocused !== focus) { enqFocused = focus; document.querySelector(`details.enq[data-req="${CSS.escape(focus)}"]`)?.scrollIntoView({ block: 'start' }); }
  $$('[data-req-form]', app).forEach((f) => f.addEventListener('submit', async (e) => {
    e.preventDefault();
    try { await store.updateRequest(f.closest('[data-req]').dataset.req, { status: f.status.value, staff_note: f.staff_note.value.trim() }); toast(tr('Saved.')); await enquiries(app); } catch (err) { toast(tr(err.message)); }
  }));
  bindLinkers(app);
  const attach = async (box, pid) => {
    const req = all.find((x) => x.id === box.dataset.req);
    if (!req || !await confirmClientAction(tr('Adding this enquiry can give {email} access to project {ref} in the portal.', { email: req.email, ref: pOf(pid)?.ref || pid })) || !box.isConnected) return;
    try { await store.attachEnquiry(box.dataset.req, pid); toast(tr('Added to the project.')); location.hash = `#/p/${pid}`; } catch (err) { toast(tr(err.message)); }
  };
  $$('[data-req-attach]', app).forEach((f) => f.addEventListener('submit', (e) => {
    e.preventDefault(); const to = picked(f, 'project');
    if (!to) { $('[data-linker-input]', f).focus(); toast(tr('Choose the project from the list.')); return; }
    attach(f.closest('[data-req]'), to.id);
  }));
  $$('[data-req-attach-to]', app).forEach((b) => b.addEventListener('click', () => attach(b.closest('[data-req]'), b.dataset.reqAttachTo)));
  // The person who wrote (and their company) become a contact, or the existing contact with that email is linked.
  const KIND = { architect: 'architect', developer: 'developer', homeowner: 'homeowner' };
  $$('[data-req-contact]', app).forEach((b) => b.addEventListener('click', async () => {
    const r = all.find((x) => x.id === b.closest('[data-req]').dataset.req); if (!r) return; b.disabled = true;
    try {
      let pe = peopleAll.find((p) => p.email && p.email.toLowerCase() === r.email.toLowerCase());
      let co = pe?.company_id ? companiesAll.find((c) => c.id === pe.company_id) : null;
      if (!co && r.company?.trim()) co = companiesAll.find((c) => c.name.trim().toLowerCase() === r.company.trim().toLowerCase()) || await store.saveCompany({ name: r.company.trim(), kind: KIND[r.role] || 'other', source: 'website' });
      if (!pe) pe = await store.savePerson({ full_name: r.name || r.email, email: r.email, phone: r.phone || '', company_id: co?.id || null });
      else if (co && !pe.company_id) await store.savePerson({ id: pe.id, company_id: co.id });
      await store.linkEnquiryContact(r.id, co?.id || null, pe.id);
      toast(tr('Saved as a contact.'));
    } catch (err) { b.disabled = false; toast(tr(err.message)); }
  }));
  $$('[data-req-convert]', app).forEach((b) => b.addEventListener('click', async () => {
    b.disabled = true;
    const box = b.closest('[data-req]');
    try {
      const invite = !!$('[data-req-invite]', box)?.checked, pname = $('[data-req-pname]', box)?.value.trim();
      const req = all.find((x) => x.id === box.dataset.req);
      // Without an invitation email the client still gets access now or at sign-up.
      const effect = [pname, tr('The new project will be available to {email} in the portal, now or when they sign up.', { email: req.email }),
        invite && tr('An invitation email will be requested if they need an account.')].filter(Boolean).join(' ');
      if (!await confirmClientAction(effect) || !box.isConnected) { b.disabled = false; return; }
      const res = await store.convertRequest(box.dataset.req, { invite });
      if (pname) await store.updateProject(res.project_id, { name: pname }).catch(() => {});
      const rq = (await listRequests().catch(() => [])).find((x) => x.id === box.dataset.req);
      if (rq && /(\(test\)|^\s*test\b)/i.test([rq.name, rq.company, rq.message, pname].join(' ')) && store.markProjectTest) await store.markProjectTest(res.project_id).catch(() => {});
      toast(tr(CONVERTED[res.client]?.(res) || 'Project created.'));
      location.hash = `#/p/${res.project_id}`;
    } catch (err) { b.disabled = false; toast(tr(err.message)); }
  }));
  bindReqFiles();
}

// Files sent with an enquiry: opened through a short-lived signed link.
function bindReqFiles() {
  // File viewer (agent C): the file opens in place, with the enquiry's other files to switch to.
  $$('[data-req-file]', page).forEach((b) => b.addEventListener('click', async () => {
    if (store.mode === 'demo') { toast(tr('Files are not stored in demo mode.')); return; }
    try {
      const { openViewer, blobFromUrl } = await import('./viewer.js');
      const group = $$('[data-req-file]', b.closest('.enq-files') || page);
      openViewer(group.map((x) => ({ name: x.dataset.reqFile.split('/').pop(), load: blobFromUrl(() => store.requestFileUrl(x.dataset.reqFile)) })), Math.max(0, group.indexOf(b)));
    } catch (err) { toast(tr(err.message)); }
  }));
}

// On every screen, a new one included (newScreen).
const SAVE_ON_CHANGE = '[data-member-role], [data-doc-vis], [data-head-assignee], [data-pay-due], [data-cell-am]';
function bindScreen(app) {
  ['input', 'change'].forEach((type) => app.addEventListener(type, (ev) => { if (ev.target.matches?.('input, select, textarea') && !ev.target.matches(SAVE_ON_CHANGE)) ev.target.dataset.dirty = '1'; }));
  // A form emptied after saving stays empty through the live redraw (BP-K-18: the task and the supplier quote came back,
  // one click from a duplicate): reset() forgets what was typed.
  app.addEventListener('reset', (ev) => { [...(ev.target.elements || [])].forEach((el) => { delete el.dataset.dirty; }); }, true);
  // A form being saved is not carried into the redraw its own save causes (the redraw came before the form was emptied).
  // A failed save causes no redraw, so what was typed stays; the mark goes after a few seconds either way.
  app.addEventListener('submit', (ev) => { const f = ev.target; if (!(f instanceof HTMLFormElement) || f.matches('[data-gsearch]')) return; f.dataset.saving = '1'; setTimeout(() => { delete f.dataset.saving; }, 4000); }, true);
}
bindScreen(page);
let t = null;
// A change from someone else while you are typing on the same page (BP-K-69): your typing is kept, and you are told.
let toldAt = 0;
// A live redraw waits while a dialog is open, so what is typed in it stays and its OK still works (BP-R4-14).
let heldRedraw = false;
function holdDialogRedraw() {
  if (!document.querySelector('dialog[open]')) return false;
  heldRedraw = true;
  return true;
}
document.addEventListener('close', () => { if (heldRedraw && !document.querySelector('dialog[open]')) { heldRedraw = false; clearTimeout(t); t = setTimeout(() => render(true), 120); } }, true);
store.onChange(() => {
  if (holdDialogRedraw()) return;
  clearTimeout(t); t = setTimeout(() => render(true), 120);
  const typing = [...page.querySelectorAll('textarea[data-dirty], input[data-dirty]:not([type=checkbox]):not([type=radio]):not([type=file]):not([type=search]):not([type=date])')].some((el) => el.value.trim() && !el.closest('form[data-saving]') && (el === document.activeElement || !!el.closest('[data-stage], [data-message], [data-quick-note], .task-form, [data-cost-add]')));
  if (typing && !page.querySelector('form[data-saving]') && Date.now() - toldAt > 30000) { toldAt = Date.now(); toast(tr('Something on this page has just changed (maybe a colleague). What you are typing is kept: check it before you save.')); }
});
addEventListener('hashchange', () => render());
// Keyboard: Ctrl+K or / finds anything, N a new project, T a task, G then a letter goes to a place, ? lists them.
bindKeys(() => user);
watchOnline();
// The CRM opens without a connection on the live site (sw-crm.js: network first, the kept copy only offline).
if ('serviceWorker' in navigator && location.hostname === 'brickandpane.co.uk') navigator.serviceWorker.register('/sw-crm.js', { scope: '/' }).catch(() => {});
render();
