// Shared UI for the client portal and the staff CRM.
import { VERSION } from './version.js';
import { store } from './store.js';
import {
  STAGES, PORTAL_STEPS, PHASES, DOC_KINDS, SYSTEMS, MATERIALS, stage, stageLabel, stageText, clientNextFresh, docTitle, noImport, noteTitle, noteBody, esc, fmtDate, fmtDay, ago, fmtSize,
  stageBadge, courtLabel, estimatePanel, $, $$, toast, softDelete, MEMBER_ROLES, decisionLabels, CHANGE_STATUS, fmtGBP, documentTotal,
} from './core.js';
import { tr, LANG } from './i18n.js';
import { layoutName } from '../layouts.js';
import { ICON } from './icons.js';
import { invalid, clearForm, clearInvalid, confirmClientAction } from './flows.js';
import { askDecision, recordButton, agreedLine } from './decide.js';

const ADMIN = 'admin.html';

// #/list?group=am&who=me: the part after "?" is the view's settings (UX audit U2), so a view can be linked and survives a reload.
export const route = () => {
  const [h, qs = ''] = location.hash.replace(/^#\/?/, '').split('?');
  const [name = '', id = ''] = h.split('/');
  return { name, id, q: Object.fromEntries(new URLSearchParams(qs)) };
};

// ---------- app bar with notifications ----------
// The bell (BP-R4-25/43/47): one line per thing (the same title on a project shows once, newest), requests already
// settled leave the list, new ones above the earlier ones, and a click goes to the tab the notice is about.
const noteTab = (n, area) => { const t = String(n.type || ''); if (/message/.test(t)) return 'messages'; if (/approv|document|upload|quote/.test(t)) return 'documents'; if (/change/.test(t)) return 'changes'; if (area === 'admin' && /payment/.test(t)) return 'money'; if (area === 'admin' && /opening/.test(t)) return 'openings'; if (area === 'admin' && /mail/.test(t)) return 'mail'; return ''; };
const noteHref = (n, area) => { const tab = n.project_id ? noteTab(n, area) : ''; return `${area === 'admin' ? 'admin.html' : 'portal.html'}#/${n.project_id ? `p/${esc(n.project_id)}${tab ? `?tab=${tab}` : ''}` : area === 'admin' ? 'my' : ''}`; };
const tidyNotes = (all) => { const seen = new Set(); return all.filter((n) => { if (n.type === 'approval_request' && n.read_at) return false; const k = `${n.project_id || ''}|${n.title}|${n.read_at ? 'r' : 'u'}`; if (seen.has(k)) return false; seen.add(k); return true; }); };
let lastNotes = [];
// `extra` adds the CRM's own buttons in the same go as the bar: two redraws that end together would otherwise both add theirs
// to the bar of the later one (seen live on 26.12.2026: "New" and "Ctrl K" twice).
export async function renderAppBar(el, user, area, extra = null) {
  const wasOpen = !!$('#notif-panel', el) && !$('#notif-panel', el).hidden; // a live redraw keeps the bell open
  // The bell alone never holds the page up: when it does not answer, it shows what it last knew.
  lastNotes = await store.notifications().catch(() => lastNotes);
  const notes = tidyNotes(lastNotes).filter((n) => area === 'admin' || n.type !== 'dates'); // the portal shows no dates (0092)
  const unread = notes.filter((n) => !n.read_at).length;
  const noteLi = (n) => `
                <li class="${n.read_at ? '' : 'is-unread'}"><a href="${noteHref(n, area)}" data-note="${esc(n.id)}">
                  <span class="notif-title">${esc(noteTitle(n.title))}</span>${n.body ? `<span class="notif-body">${esc(noteBody(n.body))}</span>` : ''}${area === 'admin' ? `<span class="notif-time" data-at="${esc(n.created_at)}">${ago(n.created_at)}</span>` : ''}</a></li>`;
  const fresh = notes.filter((n) => !n.read_at), older = notes.filter((n) => n.read_at);
  const home = area === 'admin' ? 'admin.html#/' : 'portal.html#/';
  const crmLink = area === 'admin' ? 'portal.html' : ADMIN;
  const ic = (k) => (area === 'admin' ? ICON[k] : ''); // CRM UI 2: icons in the CRM's menus only
  el.innerHTML = `
    ${store.mode === 'demo' ? `<div class="demo-bar" role="note"><strong>${tr('Demo mode.')}</strong> ${tr('Sample data stored in this browser only. Open the')} <a href="${crmLink}" target="_blank" rel="noopener">${tr(area === 'admin' ? 'client portal' : 'staff CRM')}</a> ${tr('in another tab to see updates arrive live.')} <button type="button" class="linkish" data-reset-demo>${tr('Reset demo')}</button></div>` : ''}
    <div class="appbar">
      <div class="${area === 'admin' ? 'container-wide' : 'container'} appbar-inner">
        <a class="appbar-title" href="${home}">${area === 'admin' ? tr('Projects CRM') : tr(user.account_type === 'homeowner' ? 'Your orders' : 'Your projects')}</a>
        ${area === 'admin' ? `<form class="crm-gsearch" role="search" data-gsearch><label class="visually-hidden" for="crm-gq">${tr('Search the CRM')}</label><input id="crm-gq" name="q" type="search" placeholder="${tr('Search the CRM')}" title="${tr('Search emails, projects, clients, files')}" autocomplete="off" role="combobox" aria-haspopup="listbox"></form>` : ''}
        <div class="appbar-actions">
          ${area === 'portal' ? `<a class="btn btn-sm" href="#/new${route().name === 'p' && route().id ? `/${esc(route().id)}` : ''}">${tr(user.account_type === 'homeowner' ? 'Add your opening' : 'New project')}</a>` : ''}
          <div class="notif">
            <button type="button" class="notif-btn" aria-expanded="false" aria-controls="notif-panel" aria-label="${tr('Notifications')}${unread ? `, ${tr('{n} unread', { n: unread })}` : ''}">
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M6 9a6 6 0 1 1 12 0c0 6 2 7 2 7H4s2-1 2-7"/><path d="M10 20a2 2 0 0 0 4 0"/></svg>
              ${unread ? `<span class="notif-count">${unread}</span>` : ''}
            </button>
            <div class="notif-panel" id="notif-panel" hidden>
              <div class="notif-head"><strong>${tr('Notifications')}</strong>${unread ? `<button type="button" class="linkish" data-read-all>${tr('Mark all read')}</button>` : ''}</div>
              <ul class="notif-list">${notes.length ? `${fresh.length ? `<li class="notif-sec" role="presentation">${tr('New')}</li>${fresh.map(noteLi).join('')}` : ''}${older.length ? `<li class="notif-sec" role="presentation">${tr('Earlier')}</li>${older.map(noteLi).join('')}` : ''}` : `<li class="notif-empty">${ic('bell')}<span>${tr('Nothing yet.')}</span></li>`}
              </ul>
            </div>
          </div>
          <details class="usermenu"><summary aria-label="${esc(tr('Your account: {name}', { name: user.full_name || user.email }))}"><span class="um-av" aria-hidden="true">${esc(String(user.full_name || user.email || '?').split(/[\s@.]+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase())}</span><span class="um-name">${esc(user.full_name || user.email)}</span></summary>
            <div class="usermenu-panel">
              ${area === 'admin' ? `<div class="um-head"><span class="um-av" aria-hidden="true">${esc(String(user.full_name || user.email || '?').split(/[\s@.]+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase())}</span><span class="um-who"><strong>${esc(user.full_name || user.email || '')}</strong><span class="note">${esc(user.email || '')}${user.role === 'staff' ? ` · ${tr('staff')}` : ''}</span></span></div>` : `<span class="note">${esc(user.email || '')}${user.role === 'staff' ? ` · ${tr('staff')}` : ''}</span>`}
              <div class="um-acts">
              ${area === 'portal' ? `<a href="#/settings">${ic('user')}<span>${tr('Settings')}</span></a>` : `<a href="portal.html${route().name === 'p' && route().id ? `#/p/${esc(route().id)}` : ''}">${ic('eye')}<span>${tr('Client view')}</span></a>`}
              ${user.role === 'staff' && area === 'portal' ? `<a href="${ADMIN}">${ic('board')}<span>${tr('Staff CRM')}</span></a>` : ''}
              </div>
              ${area === 'admin' ? `<label class="consent um-opt"><input type="checkbox" data-keys-on ${(() => { try { return localStorage.getItem('bp-keys-off') === '1' ? '' : 'checked'; } catch { return 'checked'; } })()}> <span>${tr('Letter shortcuts (press ? for the list)')}</span></label>` : ''}
              ${area === 'admin' && user.role === 'staff' ? `<div class="um-acts"><a href="#/inbox">${ic('inbox')}<span>${tr('All notifications')}</span></a></div><label class="consent um-opt"><input type="checkbox" data-notify-new ${user.notify_new_projects === false ? '' : 'checked'}> <span>${tr('Tell me about every new project')}</span></label>` : ''}
              <button type="button" class="linkish um-out" data-signout>${ic('logout')}<span>${tr('Sign out')}</span></button>
              <p class="note um-ver">${tr('Version')} ${esc(VERSION)}</p>
            </div>
          </details>
        </div>
      </div>
    </div>`;

  const btn = $('.notif-btn', el), panel = $('#notif-panel', el);
  // Opening the bell marks what it shows as read (BP-R4-43); the dots stay until it closes, so the new ones can still be seen.
  const seen = () => { const ids = fresh.map((n) => n.id); if (ids.length) store.markRead(ids).catch(() => {}); };
  btn.addEventListener('click', () => { const open = panel.hidden; panel.hidden = !open; btn.setAttribute('aria-expanded', String(open)); if (open) seen(); });
  if (wasOpen) { panel.hidden = false; btn.setAttribute('aria-expanded', 'true'); }
  clearInterval(renderAppBar.tick); renderAppBar.tick = setInterval(() => $$('.notif-time[data-at]', el).forEach((s) => { s.textContent = ago(s.dataset.at); }), 60e3); // "6 min ago" moves on
  // UX audit B4: the outside click and Escape close the panel every time (the old one-shot listener was used up by the click that opened it).
  const close = () => { if (!panel.hidden) { panel.hidden = true; btn.setAttribute('aria-expanded', 'false'); } };
  document.removeEventListener('click', renderAppBar.outside); document.removeEventListener('keydown', renderAppBar.esc);
  const um = $('.usermenu', el);
  // CRM UI 2: the user menu closes like the bell does, on a click outside and on Escape.
  renderAppBar.outside = (e) => { if (!e.target.closest('.notif')) close(); if (um?.open && !e.target.closest('.usermenu')) um.open = false; };
  renderAppBar.esc = (e) => { if (e.key === 'Escape' && !panel.hidden) { close(); btn.focus(); } if (e.key === 'Escape' && um?.open) { um.open = false; $('summary', um)?.focus(); } };
  document.addEventListener('click', renderAppBar.outside); document.addEventListener('keydown', renderAppBar.esc);
  removeEventListener('hashchange', renderAppBar.nav); renderAppBar.nav = () => { if (um?.open) um.open = false; close(); }; addEventListener('hashchange', renderAppBar.nav);
  $('[data-read-all]', el)?.addEventListener('click', () => store.markRead('all'));
  $$('[data-note]', el).forEach((a) => a.addEventListener('click', () => store.markRead([a.dataset.note])));
  $('[data-signout]', el).addEventListener('click', async () => { await store.signOut(); location.href = 'login.html'; });
  $('[data-notify-new]', el)?.addEventListener('change', async (e) => { const on = e.currentTarget.checked; try { await store.setNotifyNewProjects(on); toast(tr(on ? 'You hear about every new project.' : 'New projects reach you only when they are yours or you follow them.'), { tone: 'ok' }); } catch (err) { e.currentTarget.checked = !on; toast(tr(err.message), { tone: 'error' }); } });
  $('[data-keys-on]', el)?.addEventListener('change', (e) => { try { localStorage.setItem('bp-keys-off', e.currentTarget.checked ? '' : '1'); } catch { /* private mode */ } toast(tr(e.currentTarget.checked ? 'Letter shortcuts are on.' : 'Letter shortcuts are off. Ctrl K and ? still work.'), { tone: 'ok' }); });
  extra?.();
  newVersionCheck(el);
  $('[data-reset-demo]', el)?.addEventListener('click', async () => { await store.resetDemo(); toast(tr('Demo data reset.')); });
}

// A new version on the server (BP-R4-29/33): the modules are cached for up to 10 minutes, so a page could mix two
// versions. Once per page load the version file is read past the cache; when it differs, a bar offers a clean reload
// that first refreshes every module of this page.
let versionChecked = false;
function newVersionCheck(el) {
  if (versionChecked || store.mode === 'demo') return; versionChecked = true;
  setTimeout(async () => {
    try {
      const url = new URL('version.js', import.meta.url).href;
      const txt = await (await fetch(url, { cache: 'no-store' })).text();
      const live = (txt.match(/VERSION = '([^']+)'/) || [])[1];
      if (!live || live === VERSION) return;
      const bar = document.createElement('div'); bar.className = 'offline-bar version-bar'; bar.setAttribute('role', 'status');
      bar.innerHTML = `${esc(tr('A new version of the CRM is ready.'))} <button type="button" class="btn btn-sm">${esc(tr('Reload now'))}</button>`;
      document.body.prepend(bar);
      $('button', bar).addEventListener('click', async () => {
        const mods = performance.getEntriesByType('resource').map((r) => r.name).filter((n) => /\/js\/|\/css\//.test(n));
        await Promise.all([url, ...mods].map((u) => fetch(u, { cache: 'reload' }).catch(() => {})));
        location.reload();
      });
    } catch { /* offline: next time */ }
  }, 4000);
}

// ---------- pipeline ----------
export function pipeline(project, events, audience = 'trade') {
  const reached = new Map();
  events.forEach((e) => { if (!reached.has(e.to_stage)) reached.set(e.to_stage, e.created_at); });
  const staff = audience === 'staff';
  const steps = staff ? STAGES.map((s) => ({ ...s, ids: [s.id] }))
    : PORTAL_STEPS.map((step) => {
        const first = stage(step.ids[0]);
        return { ...first, ...step, homeLabel: step.homeLabel || step.label || first.homeLabel };
      });
  const completed = project.stage === 'completed', closed = project.stage === 'closed';
  const ended = completed || closed;
  const cur = ended ? steps.length : steps.findIndex((s) => s.ids.includes(project.stage));
  const side = cur < 0 || (!staff && closed) ? stage(project.stage) : null;
  const surveyed = staff && project.survey_at && project.survey_at <= new Date().toISOString();
  return `
    <div class="pipeline" aria-label="${tr('Project pipeline')}">
      ${side ? `<p class="pipeline-side">${stageBadge(project.stage, audience)} ${esc(tr(side.client))}</p>` : ''}
      ${PHASES.map((ph) => `
        <div class="pipeline-phase">
          <h3 class="pipeline-phase-title">${tr(ph)}</h3>
          <ol>${steps.map((s, i) => ({ s, i })).filter(({ s }) => s.phase === ph).map(({ s, i }) => {
            const surveyDone = surveyed && s.id === 'survey';
            const at = s.ids.map((id) => reached.get(id)).filter(Boolean).sort()[0] || (surveyDone ? project.survey_at : null);
            const finished = ended && (at || ((completed || staff) && s.ids.includes('completed')));
            const st = finished || surveyDone ? 'done' : ended ? 'skipped' : i < cur ? (at ? 'done' : 'skipped') : i === cur ? 'current' : 'todo';
            const court = st === 'current' ? stage(project.stage).court : s.court;
            const label = staff ? stageLabel(s.id, audience) : tr(audience === 'home' ? s.homeLabel || s.label : s.label);
            return `<li class="ps ps-${st}${court === 'you' ? ' ps-you' : ''}" ${st === 'current' ? 'aria-current="step"' : ''}>
              <span class="ps-dot" aria-hidden="true"></span>
              <span class="ps-label">${esc(label)}</span>
              <span class="ps-date">${st === 'skipped' && !ended ? tr('not needed') : staff && at && st !== 'todo' ? fmtDate(at) : ''}</span>
            </li>`;
          }).join('')}</ol>
        </div>`).join('')}
    </div>`;
}

export function nowCard(project, viewer, audience = viewer === 'staff' ? 'staff' : 'trade', docs = null, extra = '') {
  const s = stage(project.stage);
  // "Accept it in Documents" only when there is a quotation there to accept: one sent by email is answered by email.
  const noQuote = viewer === 'client' && docs && project.stage === 'quote_issued' && !docs.some((x) => x.kind === 'quote' && !x.superseded_at);
  const court = courtLabel(project.stage, viewer);
  // The client sees the stage and no dates (owner, 24.12.2026): the days of visits come by email or phone.
  const staff = viewer === 'staff', due = staff && project.due_at && s.court === 'us'
    ? `<li><span>${tr('Next update by')}</span><span>${fmtDay(project.due_at)}</span></li>` : '';
  const ended = ['closed', 'completed'].includes(project.stage), future = (x) => !ended || new Date(x) <= new Date(); // BP-R4-39
  const dates = !staff ? '' : [
    project.survey_at ? `<li><span>${tr('Survey')}</span><span>${fmtDay(project.survey_at)}</span></li>` : '',
    project.delivery_at && future(project.delivery_at) ? `<li><span>${tr('Delivery')}</span><span>${fmtDay(project.delivery_at)}</span></li>` : '',
    project.install_at && future(project.install_at) ? `<li><span>${tr('Fitting')}</span><span>${fmtDay(project.install_at)}</span></li>` : '',
  ].join('');
  return `
    <section class="now-card ${s.court === 'you' ? 'is-you' : ''}" aria-label="${tr('Current status')}">
      <div class="now-head">${stageBadge(project.stage, audience)}${court ? `<span class="court court-${s.court}">${court}</span>` : ''}</div>
      <p class="now-text">${esc(noQuote ? tr(QUOTE_BY_EMAIL) : viewer === 'client' ? stageText(project.stage, audience) : tr(s.staff || s.client))}</p>
      ${noQuote ? '' : clientNextFresh(project) ? `<p class="now-next"><strong>${tr(viewer === 'client' ? 'Next step' : 'Next step shown to client')}:</strong> ${esc(tr(project.next_step))}</p>`
        : viewer !== 'client' && project.next_step ? `<p class="now-next is-stale"><strong>${tr('The client sees the stage text')}:</strong> ${esc(stageText(project.stage, audience))} <span class="note">${tr('(the next step written earlier was for another stage and is not shown to the client)')}</span></p>` : ''}
      <ul class="proof-list">
        ${dates}${due}
        ${viewer !== 'client' || project.assignee ? `<li><span>${tr(viewer === 'client' ? 'Contact' : 'Account manager')}</span><span>${esc(project.assignee?.full_name || tr('Unassigned'))}</span></li>` : ''}
        ${staff ? `<li><span>${tr('In this stage since')}</span><span>${fmtDate(project.stage_changed_at)}</span></li>` : ''}
      </ul>${extra}
    </section>`;
}

// The same on the project's card in the list: `quoted` = projects with a quotation in Documents (null: not known).
export const quoteByEmail = (p, quoted) => !!quoted && p.stage === 'quote_issued' && !quoted.includes(p.id);
export const QUOTE_BY_EMAIL = 'We have sent you a quotation. Answer the email it came with, or write to us in Messages.';

// ---------- tabs ----------
export function tabs(active, c) {
  const t = [
    ['overview', tr('Overview')],
    ['documents', `${tr('Documents')}${c.documents ? ` (${c.documents})` : ''}`, c.pendingDocs],
    ['changes', `${tr('Changes')}${c.changes ? ` (${c.changes})` : ''}`, c.pendingChanges],
    ['messages', `${tr('Messages')}${c.messages ? ` (${c.messages})` : ''}`],
    ['timeline', tr('Timeline')],
  ];
  return `<div class="tabs" role="tablist">${t.map(([id, label, dot]) => `<button type="button" role="tab" id="tab-${id}" aria-selected="${id === active}" aria-controls="panel-${id}" data-tab="${id}">${label}${dot ? ` <span class="dot-you" aria-label="${tr('action needed')}"></span>` : ''}</button>`).join('')}</div>`;
}

export const money = (amount, rate) => fmtGBP(documentTotal(amount, rate));

export const paidLine = (payments) => {
  const sum = (items) => items.reduce((total, item) => total + Number(item.amount), 0);
  return tr('Paid {paid} of {total}', { paid: fmtGBP(sum(payments.filter((item) => item.paid_at))), total: fmtGBP(sum(payments)) });
};

export function overviewPanel(d, viewer = 'client', audience = 'trade', user = null) {
  const p = d.project;
  const members = d.members || [];
  const isOwner = viewer === 'staff' || members.some((m) => m.user_id === user?.id && m.role === 'owner');
  // Payments are the client's business (BP-R4-22): an architect, engineer or contractor on the project does not see them.
  const myRole = members.find((m) => m.user_id === user?.id)?.role;
  const payments = viewer === 'staff' || !myRole || ['owner', 'client'].includes(myRole) ? d.payments || [] : [];
  return `
    <div class="grid-12">
      <div class="span-8">
        <h3 class="panel-h">${tr('Openings')}</h3>
        ${d.openings.length ? `<table class="spec spec-compact"><thead><tr><th scope="col">${tr('Ref')}</th><th scope="col">${tr('System')}</th><th scope="col">${tr('W × H (mm)')}</th><th scope="col">${tr('Layout')}</th><th scope="col">${tr('Qty')}</th><th scope="col">${tr('Panel weight')}</th></tr></thead><tbody>
          ${d.openings.map((o) => { const e = estimatePanel(o); return `<tr><th scope="row">${esc(o.ref)}</th><td>${esc(tr(SYSTEMS[o.system] || o.system))}${o.material && MATERIALS[o.material] ? ` · ${esc(tr(MATERIALS[o.material]))}` : ''}</td><td>${esc(o.width_mm)} × ${esc(o.height_mm)}</td><td>${esc(layoutName(o.system, o.config, LANG === 'pl') || o.config || '—')}</td><td>${esc(o.qty)}</td><td>${e ? `${e.kg} kg${e.over ? ` <span class="tag tag-accent">${tr('check')}</span>` : ''}` : '—'}</td></tr>${o.notes ? `<tr class="sub"><td colspan="6">${esc(o.notes)}</td></tr>` : ''}`; }).join('')}
        </tbody></table>` : `<p class="note">${tr('No openings listed yet.')}</p>`}
        ${noImport(p.brief) ? `<h3 class="panel-h">${tr('Brief')}</h3><p class="measure">${esc(noImport(p.brief))}</p>` : ''}
        ${payments.length ? `
          <h3 class="panel-h">${tr('Payments')}</h3>
          <table class="spec spec-compact"><thead><tr><th scope="col">${tr('Stage')}</th><th scope="col">${tr('Amount')}</th><th scope="col">${tr('Due')}</th><th scope="col">${tr('Status')}</th></tr></thead><tbody>
            ${payments.map((x) => `<tr><th scope="row">${esc(tr(x.label))}</th><td>${fmtGBP(x.amount)}</td><td>${x.due_date ? fmtDay(x.due_date) : '—'}</td><td>${x.paid_at ? `<span class="badge badge-ok">${tr('Paid {date}', { date: fmtDate(x.paid_at) })}</span>` : x.due_date && x.due_date < new Date().toISOString().slice(0, 10) ? `<span class="badge tone-${viewer === 'staff' ? 'danger' : 'warn'}">${tr('Overdue')}</span>` : `<span class="badge">${tr('Not yet due')}</span>`}${viewer === 'staff' ? ` <button type="button" class="btn btn-sm btn-ghost pay-act" data-paid="${esc(x.id)}" aria-label="${esc(`${tr(x.paid_at ? 'Undo payment' : 'Mark paid')}: ${tr(x.label)}`)}">${tr(x.paid_at ? 'Undo payment' : 'Mark paid')}</button>` : ''}</td></tr>`).join('')}
          </tbody></table>
          <p class="note" style="margin-top:.6rem">${paidLine(payments)}.</p>` : ''}
      </div>
      <div class="start-9" style="grid-column:9 / span 4">
        <h3 class="panel-h">${tr('Project')}</h3>
        <ul class="proof-list">
          <li><span>${tr('Reference')}</span><span>${esc(p.ref)}</span></li>
          <li><span>${tr('Location')}</span><span>${esc(p.location || '—')}</span></li>
          ${p.riba_stage ? `<li><span>${tr('RIBA stage')}</span><span>${esc(tr(p.riba_stage))}</span></li>` : ''}
          ${p.building_type ? `<li><span>${tr('Building')}</span><span>${esc(tr(p.building_type))}</span></li>` : ''}
          ${p.start_window ? `<li><span>${tr('Start on site')}</span><span>${esc(tr(p.start_window))}</span></li>` : ''}
          ${viewer === 'staff' ? `<li><span>${tr('Submitted')}</span><span>${fmtDate(p.created_at)}</span></li>` : ''}
        </ul>
        <h3 class="panel-h">${tr('Team')}</h3>
        <ul class="team">
          ${p.assignee ? `<li><span>${esc(p.assignee.full_name)}</span><span class="tag">${tr(viewer === 'staff' ? 'Account manager' : 'Brick & Pane')}</span></li>` : ''}
          ${members.filter((m) => m.user_id !== p.assignee_id).map((m) => { const staffer = m.user?.role === 'staff'; const role = staffer ? 'Brick & Pane' : tr(MEMBER_ROLES[m.role] || m.role);
            // Staff change a role or take someone off the project (BP-R4-21); the history keeps it.
            const tools = viewer === 'staff' && !staffer ? `<span class="team-tools"><label class="visually-hidden" for="mr-${esc(m.user_id)}">${tr('Role')}</label><select id="mr-${esc(m.user_id)}" data-member-role="${esc(m.user_id)}">${Object.entries(MEMBER_ROLES).map(([k, v]) => `<option value="${k}" ${k === m.role ? 'selected' : ''}>${esc(tr(v))}</option>`).join('')}</select><button type="button" class="btn btn-sm btn-ghost" data-member-del="${esc(m.user_id)}" data-name="${esc(m.user?.full_name || '')}">${tr('Remove')}</button></span>` : `<span class="tag">${esc(role)}</span>`;
            return `<li><span>${esc(m.user?.full_name || m.user?.email || '')}${m.user_id === user?.id ? ` ${tr('(you)')}` : ''}</span>${tools}</li>`; }).join('')}
          ${(d.invites || []).map((i) => `<li><span>${esc(i.email)}</span><span class="tag">${esc(tr(MEMBER_ROLES[i.role] || i.role))} · ${i.emailed_at ? `${tr('invited by email')}${viewer === 'staff' ? ` ${fmtDay(i.emailed_at)}` : ''}` : viewer === 'staff' && i.send_email && Date.now() - new Date(i.send_requested_at || i.created_at) > 120e3 ? `<strong>${tr('the email did not go')}</strong>` : tr('waiting to register')}</span>${viewer === 'staff' ? `<span class="team-tools"><button type="button" class="btn btn-sm btn-ghost" data-invite-send="${esc(i.id)}">${tr(i.emailed_at ? 'Send again' : 'Send the invitation')}</button><button type="button" class="btn btn-sm btn-ghost" data-invite-del="${esc(i.id)}">${tr('Cancel')}</button></span>` : ''}</li>`).join('')}
        </ul>
        ${isOwner ? `
          <form class="invite" data-invite>
            <label for="inv-email" class="visually-hidden">${tr('Email')}</label>
            <input id="inv-email" name="email" type="email" placeholder="name@example.com" required>
            <label for="inv-role" class="visually-hidden">${tr('Role')}</label>
            <select id="inv-role" name="role">${Object.entries(MEMBER_ROLES).filter(([k]) => k !== 'owner').map(([k, v]) => `<option value="${k}">${esc(tr(v))}</option>`).join('')}</select>
            ${viewer === 'staff' ? `<label class="consent"><input type="checkbox" name="mail" checked> <span>${tr('Email the invitation to someone without an account')}</span></label>` : ''}
            <button class="btn btn-sm btn-ghost" type="submit">${tr('Invite')}</button>
            <p class="note">${tr('Invite your client, engineer or contractor. They see the project here and can write to us in Messages.')}</p>
          </form>` : ''}
      </div>
    </div>`;
}

export function documentsPanel(d, viewer, user = null) {
  const docs = d.documents;
  const row = (doc) => {
    const L = decisionLabels(doc.kind);
    const approvals = d.approvals.filter((a) => a.document_id === doc.id);
    const last = approvals[approvals.length - 1];
    // A replaced revision or a closed project asks for nothing (BP-K-40/32); the server refuses it too (0065).
    const closed = ['closed', 'completed'].includes(d.project?.stage), replaced = !!doc.superseded_at;
    // The team records the client's answer on anything but the client's own files (0092).
    const canRecord = viewer === 'staff' && !replaced && !closed && !doc.withdrawn_reason && doc.kind !== 'client_upload' && !/^(Handover record|Protokół odbioru)\b/.test(doc.title || '')
      && (doc.approval === 'pending' || doc.approval === 'changes_requested' || (doc.approval !== 'approved' && ['quote', 'drawing'].includes(doc.kind)));
    const asks = viewer === 'client' && doc.approval === 'pending' && !replaced && !closed && !doc.withdrawn_reason;
    const waiting = viewer === 'client' ? tr('Waiting for your answer') : tr('Awaiting client');
    const status = doc.withdrawn_reason && doc.approval === 'pending' ? `<span class="badge">${tr('Withdrawn')}</span>`
      : replaced && doc.approval === 'pending' ? `<span class="badge">${tr('Replaced by a newer revision')}</span>`
      : closed && doc.approval === 'pending' ? `<span class="badge">${tr('Not needed: the project is closed')}</span>`
      : doc.approval === 'pending' ? `<span class="badge badge-you">${waiting}</span>`
      : doc.approval === 'approved' ? `<span class="badge badge-ok">${tr(L.doneYes)}</span>`
      : doc.approval === 'changes_requested' ? `<span class="badge badge-warn">${tr(L.doneNo)}</span>` : '';
    const amount = doc.amount ? ` · ${money(doc.amount, doc.vat_rate)}` : '';
    return `
      <li class="doc">
        <div class="doc-main">
          <span class="doc-kind">${esc(/^(Handover record|Protokół odbioru)\b/.test(doc.title || '') ? tr('Handover record') : tr(DOC_KINDS[doc.kind] || 'Document'))}${/\.pdf$/i.test(doc.storage_path || doc.title || '') || doc.mime === 'application/pdf' ? ' · PDF' : ''}${doc.version ? ` · ${esc(doc.version)}` : ''}${viewer === 'staff' && !doc.visible_to_client ? ` · <span class="tag">${tr('internal')}</span>` : ''}</span>
          <span class="doc-title"><button type="button" class="doc-open" data-preview="${esc(doc.id)}" aria-label="${esc(tr('Open a preview of {name}', { name: doc.title }))}">${esc(docTitle(doc.title))}</button>${amount}</span>
          <span class="doc-meta">${viewer === 'staff' ? `${fmtDate(doc.created_at)} · ` : ''}${esc(doc.uploader?.full_name || '')}${doc.size_bytes ? ` · ${fmtSize(doc.size_bytes)}` : ''}</span>
          ${last ? `<span class="doc-meta">${tr(last.decision === 'approved' ? L.doneYes : L.doneNo)} ${tr('by')} ${viewer === 'staff' ? `${esc(agreedLine(last) || last.actor?.full_name || '')}${last.agreed_by ? ` · ${esc(tr('recorded by {who}', { who: last.actor?.full_name || '' }))}` : ''}, ${fmtDate(last.created_at, true)}` : esc(last.agreed_by || last.actor?.full_name || '')}${last.comment ? `: “${esc(last.comment)}”` : ''}</span>` : ''}
          ${asks ? `<span class="doc-meta">${tr('Tell us by email or phone if you accept it or want something changed.')}</span>` : ''}
        </div>
        <div class="doc-side">
          ${status}
          ${canRecord ? recordButton('document', doc.id, doc.title, doc.kind === 'quote' ? 'quote' : 'document') : ''}
          <button type="button" class="btn btn-sm btn-ghost" data-preview="${esc(doc.id)}">${tr('Preview')}</button>
          <button type="button" class="btn btn-sm btn-ghost" data-download="${esc(doc.id)}">${tr('Download')}</button>
          ${viewer === 'staff' ? `<label class="doc-vis"><input type="checkbox" data-doc-vis="${esc(doc.id)}" ${doc.visible_to_client ? 'checked' : ''}> <span>${tr('Client sees it')}</span></label>${doc.kind === 'quote' ? (doc.approval === 'pending' && !replaced ? `<button type="button" class="btn btn-sm btn-ghost" data-doc-withdraw="${esc(doc.id)}">${tr('Withdraw')}</button>` : '') : `<button type="button" class="btn btn-sm btn-ghost" data-doc-del="${esc(doc.id)}">${tr('Delete')}</button>`}` : ''}
        </div>
        ${/^(Handover record|Protokół odbioru)\b/.test(doc.title || '') ? `<div class="ho-decide" data-ho-doc="${esc(doc.id)}" data-viewer="${esc(viewer)}"></div>` : ''}
        ${doc.withdrawn_reason ? `<p class="doc-meta">${viewer === 'staff' ? `${esc(tr('Withdrawn: {why}', { why: doc.withdrawn_reason }))} <span class="note">${esc(tr('(the team only)'))}</span>` : esc(tr('This quotation was withdrawn.'))}</p>` : ''}
      </li>`;
  };
  return `
    ${(() => { // the client reads the version in force; replaced revisions fold under it (BP-R4-12)
      const older = viewer === 'client' ? docs.filter((x) => x.superseded_at) : [], now = docs.filter((x) => !older.includes(x));
      return docs.length ? `<ul class="doc-list">${now.map(row).join('')}</ul>${older.length ? `<details class="doc-older"><summary>${tr('Earlier versions ({n})', { n: older.length })}</summary><ul class="doc-list">${older.map(row).join('')}</ul></details>` : ''}` : `<p class="note">${tr('No documents yet.')}</p>`;
    })()}
    ${viewer === 'client' ? `
      <form class="upload-inline" data-client-upload>
        <h3 class="panel-h" id="client-files-h">${tr('Add files')}</h3>
        <span class="file-pick"><label for="client-files" class="btn btn-sm btn-ghost">${tr('Choose files')}</label><input id="client-files" class="visually-hidden" type="file" name="files" multiple aria-labelledby="client-files-h" accept=".pdf,.dwg,.dxf,.xlsx,.xls,.csv,.jpg,.jpeg,.png"><span class="note" data-file-names aria-live="polite">${tr('No file chosen')}</span></span>
        <button class="btn btn-sm" type="submit">${tr('Upload')}</button>
      </form>` : ''}`;
}

export function changesPanel(d, viewer, user) {
  const list = d.changes || [];
  // A client's request is answered by the team; the client's answer to our proposal is recorded by the team (0092).
  const canDecide = (c) => c.status === 'proposed' && viewer === 'staff' && c.raiser?.role !== 'staff';
  const ours = (c) => c.status === 'proposed' && c.raiser?.role === 'staff';
  return `
    <p class="note" style="margin-bottom:var(--s-m)">${esc(tr('Every change to the specification is recorded here with its effect on performance, cost and programme, and nothing changes until it’s approved. The client’s decision comes by email, by phone or with a signed contract, and Brick & Pane records it here.'))}</p>
    ${list.length ? `<ul class="doc-list">${list.map((c) => `
      <li class="doc">
        <div class="doc-main">
          <span class="doc-kind">${tr('Change · raised by')} ${esc(c.raiser?.full_name || '')}${c.raiser?.role === 'staff' ? ' (Brick &amp; Pane)' : ''}${viewer === 'staff' ? ` · ${fmtDate(c.created_at)}` : ''}</span>
          <span class="doc-title">${esc(c.title)}</span>
          ${c.description ? `<span class="doc-meta">${esc(c.description)}</span>` : ''}
          ${c.impact ? `<span class="change-impact"><strong>${tr('Impact:')}</strong> ${esc(c.impact)}</span>` : ''}
          ${viewer === 'client' && ours(c) ? `<span class="doc-meta">${tr('Tell us by email or phone if you agree.')}</span>` : ''}
          ${c.decided_at ? `<span class="doc-meta">${esc(tr(CHANGE_STATUS[c.status]))} ${tr('by')} ${viewer === 'staff' ? `${esc(agreedLine(c) || c.decider?.full_name || '')}${c.agreed_by ? ` · ${esc(tr('recorded by {who}', { who: c.decider?.full_name || '' }))}` : ''}, ${fmtDate(c.decided_at, true)}` : esc(c.agreed_by || c.decider?.full_name || '')}${c.comment ? `: “${esc(c.comment)}”` : ''}</span>` : ''}
        </div>
        <div class="doc-side">${viewer === 'staff' && ours(c) ? recordButton('change', c.id, c.title) : ''}<span class="badge ${c.status === 'approved' ? 'badge-ok' : c.status === 'proposed' ? 'badge-you' : c.status === 'rejected' ? 'badge-warn' : 'tone-neutral'}">${esc(tr(CHANGE_STATUS[c.status]))}</span></div>
        ${canDecide(c) ? `
          <form class="approve-form" data-change="${esc(c.id)}">
            <label class="visually-hidden" for="cc-${esc(c.id)}">${tr('Comment')}</label>
            <textarea id="cc-${esc(c.id)}" name="comment" rows="2" placeholder="${tr('Comment (required to reject)')}"></textarea>
            <div class="btn-row"><button class="btn btn-sm" value="approved">${tr('Approve change')}</button><button class="btn btn-sm btn-ghost" value="rejected">${tr('Reject')}</button></div>
          </form>` : ''}
        ${c.status === 'proposed' && c.raised_by === user.id ? `<div><button type="button" class="linkish" data-withdraw="${esc(c.id)}" data-viewer="${viewer}">${tr('Withdraw')}</button></div>` : ''}
      </li>`).join('')}</ul>` : `<p class="note">${tr('No changes so far. The specification is exactly as quoted.')}</p>`}
    <form class="ctl" data-raise style="margin-top:var(--s-l)" novalidate>
      <h3 class="panel-h">${tr(viewer === 'staff' ? 'Propose a change to the client' : 'Request a change')}</h3>
      <div class="field"><label for="ch-title">${tr('What should change?')}</label><input id="ch-title" name="title" required placeholder="${viewer === 'staff' ? tr('e.g. Handle finish satin → black') : tr('e.g. Add a third panel')}"></div>
      <div class="field"><label for="ch-desc">${tr('Details')}</label><textarea id="ch-desc" name="description" rows="2"></textarea></div>
      ${viewer === 'staff' ? `<div class="field"><label for="ch-impact">${tr('Impact on U-value, security, weather, cost and programme')}</label><textarea id="ch-impact" name="impact" rows="2" required placeholder="${tr('e.g. No change to U-value or security. Cost and programme: no change.')}"></textarea></div>` : ''}
      <div><button class="btn btn-sm" type="submit">${tr(viewer === 'staff' ? 'Put it in the portal' : 'Send request')}</button></div>
    </form>`;
}

export const removeNoteButton = (id) => `<button type="button" class="btn btn-sm btn-ghost" data-remove-note="${esc(id)}">${tr('Remove note')}</button>`;
export const undoAddedNote = (pid, id) => () => softDelete(null, tr('Undone.'), () => store.moveProjectNote(pid, id));

export function messagesPanel(d, user) {
  const staff = user.role === 'staff';
  return `
    <ol class="thread">${d.messages.length ? d.messages.map((m) => `
      <li class="msg ${m.author_id === user.id ? 'is-mine' : ''} ${m.internal ? 'is-internal' : ''}">
        <span class="msg-meta">${esc(m.author?.full_name || '')}${m.author?.role === 'staff' ? ' · Brick &amp; Pane' : ''} · ${fmtDate(m.created_at, true)}${m.internal ? ` · <span class="tag">${tr('internal note — client can’t see this')}</span>` : ''}</span>
        <div class="msg-body">${esc(m.body).replace(/\n/g, '<br>')}</div>
        ${staff && m.internal ? removeNoteButton(m.id) : ''}
      </li>`).join('') : `<li class="note">${tr('No messages yet. Ask anything here instead of phoning: the whole team sees it.')}</li>`}
    </ol>
    <form class="composer" data-message data-mode="${staff ? 'internal' : 'client'}">
      ${staff ? `<div class="seg composer-mode" role="radiogroup" aria-label="${tr('Message type')}">
        <label><input type="radio" name="mode" value="internal" checked> <span>${tr('Internal note')}</span></label>
        <label><input type="radio" name="mode" value="client"> <span>${tr('Message to client')}</span></label>
      </div>` : ''}
      <label for="msg-body" class="visually-hidden">${tr('Message')}</label>
      <textarea id="msg-body" name="body" rows="3" required enterkeyhint="send" placeholder="${tr(staff ? 'Write to the client…' : 'Write a message…')}"></textarea>
      <div class="btn-row"><span class="note composer-hint">${tr(staff ? 'The client sees this in the portal. No email goes by itself.' : d.project.assignee?.full_name ? 'Goes to {who} (your contact at Brick & Pane) and the team.' : 'Goes to the Brick & Pane team.', { who: (d.project.assignee?.full_name || '').split(' ')[0] })}</span><button class="btn btn-sm" type="submit">${tr(staff ? 'Send to client' : 'Send')}</button></div>
    </form>`;
}

export function timelinePanel(d, viewer, audience = viewer === 'staff' ? 'staff' : 'trade') {
  return `<ol class="timeline">${[...d.events].reverse().map((e) => `
    <li>${viewer === 'staff' ? `<span class="tl-date">${fmtDate(e.created_at, true)}</span>` : ''}
      <span class="tl-body">${stageBadge(e.to_stage, audience)}${viewer === 'staff' && !e.visible_to_client ? ` <span class="tag">${tr('hidden from client')}</span>` : ''}
      ${noImport(e.note) ? `<span class="tl-note">${esc(tr(noImport(e.note)))}</span>` : ''}<span class="tl-actor">${esc(e.actor?.full_name || '')}</span></span></li>`).join('')}
  </ol>`;
}

// The document's title, with the stored file's extension when the title has none (the viewer picks its renderer by it).
export const docFileName = (doc) => {
  const ext = /\.([a-z0-9]{1,5})$/i.exec(doc.storage_path || '')?.[0] || '';
  return !ext || /\.[a-z0-9]{1,5}$/i.test(doc.title || '') ? doc.title : `${doc.title}${ext}`;
};

// Message composer state per project, kept across live re-renders.
const composerDrafts = new Map();

// Wires the shared panels. `refresh` re-renders after a change.
export function bindDetail(root, d, refresh) {
  const pid = d.project.id;
  // A live refresh may replace the whole panel while the dialog is open.
  const confirmPortal = async (control, summary, ...details) => {
    const snapshot = () => control.tagName === 'FORM' ? JSON.stringify([...new FormData(control)]) : control.value;
    const before = snapshot(), route = location.hash;
    const project = [d.project.ref, d.project.name].filter(Boolean).join(' · ');
    const effect = [summary, project, ...details].filter(Boolean).join('\n');
    return await confirmClientAction(effect) && control.isConnected && root.contains(control)
      && d.project.id === pid && location.hash === route && snapshot() === before;
  };
  const confirmDecision = (el, id, decision, comment) => confirmPortal(el,
    tr('All project members can see this decision and comment in the portal.'),
    tr('Project members will receive a notification in the portal.'),
    d.changes?.find((x) => x.id === id)?.title, tr(CHANGE_STATUS[decision]), comment);
  $$('[data-tab]', root).forEach((b) => b.addEventListener('click', () => refresh(b.dataset.tab)));
  $$('[data-remove-note]', root).forEach((b) => b.addEventListener('click', () => {
    const pid = d.project.id, id = b.dataset.removeNote;
    let removedAt;
    softDelete(b.closest('li'), tr('Note removed.'), async () => {
      removedAt = await store.moveProjectNote(pid, id);
    }, () => store.moveProjectNote(pid, id, removedAt));
  }));
  const people = (d.members || []).filter((m) => m.user && m.user.role !== 'staff').sort((a, b) => (b.role === 'client') - (a.role === 'client')).map((m) => m.user.full_name || m.user.email).concat(d.contactNames || []).filter((x, i, all) => x && all.indexOf(x) === i);
  const bindRecord = (el) => $$('[data-record]', el).forEach((b) => b.addEventListener('click', () => {
    const { record: what, recordKind: kind, recordId: id, recordTitle: title } = b.dataset;
    const visible = what === 'change' || (['document', 'handover'].includes(what) && !!d.documents.find((doc) => doc.id === id)?.visible_to_client);
    askDecision({ what, kind, id, title, people, visible, origin: b });
  }));
  // The handover record (BP-R4-20): what the client said about it, recorded by the team (0092).
  $$('[data-ho-doc]', root).forEach(async (box) => {
    if (!store.clientHandover) return;
    const h = await store.clientHandover(box.dataset.hoDoc).catch(() => null); if (!h || !box.isConnected) return;
    const client = box.dataset.viewer !== 'staff';
    if (h.client_decision) { box.innerHTML = `<p class="doc-meta"><span class="badge ${h.client_decision === 'confirmed' ? 'badge-ok' : 'badge-you'}">${esc(tr(h.client_decision === 'confirmed' ? 'Handover confirmed by the client' : 'The client reported issues'))}</span> ${client ? '' : esc(agreedLine(h) || fmtDate(h.client_decided_at, true))}${h.client_note ? `: “${esc(h.client_note)}”` : ''}</p>${!client && h.client_decision === 'issues' ? recordButton('handover', box.dataset.hoDoc, tr('Handover record')) : ''}`; bindRecord(box); return; }
    if (!client) { box.innerHTML = `<p class="doc-meta note">${esc(tr('Waiting for the client to confirm the handover.'))}</p>${recordButton('handover', box.dataset.hoDoc, tr('Handover record'))}`; bindRecord(box); return; }
    box.innerHTML = `<p class="doc-meta">${tr('Tell us by email or phone if everything is as agreed.')}</p>`;
  });
  $$('[data-download]', root).forEach((b) => b.addEventListener('click', async () => {
    const doc = d.documents.find((x) => x.id === b.dataset.download);
    try { const url = await store.fileUrl(doc); url ? window.open(url, '_blank', 'noopener') : toast(tr('Demo mode: files are not stored, so there is nothing to download.')); } catch (e) { toast(tr(e.message)); }
  }));
  // File viewer (agent C): a click on a document opens it in place, with every document of the list to switch to.
  $$('[data-preview]', root).forEach((b) => b.addEventListener('click', async () => {
    const { openViewer } = await import('./viewer.js');
    const items = d.documents.map((doc) => ({ name: docFileName(doc), size: doc.size_bytes, load: () => store.documentBlob(doc.id) }));
    openViewer(items, Math.max(0, d.documents.findIndex((x) => x.id === b.dataset.preview)));
  }));
  bindRecord(root);
  $$('[data-change]', root).forEach((f) => f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const decision = e.submitter?.value; const comment = f.comment.value.trim();
    if (decision === 'rejected' && !comment) return invalid(f.comment, tr('Please say why.'));
    const id = f.dataset.change;
    if (!decision || !await confirmDecision(f, id, decision, comment)) return;
    try { await store.decideChange(id, decision, comment); toast(tr(decision === 'approved' ? 'Change approved.' : 'Change rejected.')); } catch (err) { toast(tr(err.message)); }
  }));
  $$('[data-withdraw]', root).forEach((b) => b.addEventListener('click', async () => {
    const id = b.dataset.withdraw;
    if (b.dataset.viewer === 'staff' && !await confirmDecision(b, id, 'withdrawn')) return;
    try { await store.decideChange(id, 'withdrawn'); } catch (err) { toast(tr(err.message)); }
  }));
  $('[data-raise]', root)?.addEventListener('submit', async (e) => {
    e.preventDefault(); const f = e.currentTarget; clearForm(f);
    if (!f.title.value.trim()) return invalid(f.title, tr('Say what should change.'));
    if (f.impact && !f.impact.value.trim()) return invalid(f.impact, tr('Say what it does to U-value, security, weather, cost and programme.'));
    const change = { title: f.title.value.trim(), description: f.description.value.trim(), impact: f.impact?.value.trim() || '' };
    if (f.impact && !await confirmPortal(f, tr('All project members can see this proposed change in the portal.'),
      tr('Project members will receive a notification in the portal.'), change.title, change.description, change.impact)) return;
    try { await store.raiseChange(pid, change); f.reset(); toast(tr('Sent.'), { tone: 'ok' }); } catch (err) { toast(tr(err.message), { tone: 'error' }); }
  });
  $('[data-invite]', root)?.addEventListener('submit', async (e) => {
    e.preventDefault(); const f = e.currentTarget, button = $('button[type="submit"]', f);
    if (button.disabled) return;
    const email = f.email.value.trim(), role = f.role.value, send = !!f.mail?.checked;
    button.disabled = true;
    try {
      if (!await confirmPortal(f, tr('Grant project access now or when this person registers.'), email, tr(MEMBER_ROLES[role]),
        tr('If this person already has an account, they will receive a notification in the portal.'),
        send && tr('Email an invitation if this person has no account.'))) return;
      const r = await store.inviteMember(pid, email, role);
      const emailRequested = r !== 'added' && send && !!store.sendInviteEmail;
      if (emailRequested) await store.sendInviteEmail(pid, email);
      f.reset(); toast(tr(r === 'added' ? 'Added to the project. They have been told in the portal.' : emailRequested ? 'The invitation is on its way.' : 'Invitation saved, no email sent. They’ll join when they create an account with that email.'), { tone: 'ok' });
    } catch (err) { toast(tr(err.message), { tone: 'error' }); }
    finally { button.disabled = false; }
  });
  $$('[data-member-role]', root).forEach((s) => s.addEventListener('change', async () => {
    const id = s.dataset.memberRole, role = s.value, member = d.members.find((m) => m.user_id === id);
    if (s.disabled || !member || role === member.role) return;
    let savedRole = member.role;
    s.value = savedRole;
    s.disabled = true;
    try {
      if (!await confirmPortal(s, tr('Change this person’s project access.'), member.user?.full_name || member.user?.email || id, tr(MEMBER_ROLES[role]))) return;
      await store.setMemberRole(pid, id, role);
      savedRole = role;
      toast(tr('Role changed.'), { tone: 'ok' });
    } catch (err) { toast(tr(err.message), { tone: 'error' }); }
    finally { s.value = savedRole; s.disabled = false; }
  }));
  $$('[data-member-del]', root).forEach((b) => b.addEventListener('click', async () => {
    const id = b.dataset.memberDel, member = d.members.find((m) => m.user_id === id);
    if (b.disabled || !member) return;
    b.disabled = true;
    try {
      if (!await confirmPortal(b, tr('Remove this person’s access to the project in the portal.'), member.user?.full_name || member.user?.email || id)) return;
      await store.removeMember(pid, id);
      toast(tr('Taken off the project.'), { tone: 'ok' });
    } catch (err) { toast(tr(err.message), { tone: 'error' }); }
    finally { b.disabled = false; }
  }));
  $$('[data-invite-del]', root).forEach((b) => b.addEventListener('click', async () => {
    const id = b.dataset.inviteDel, invite = d.invites.find((i) => i.id === id);
    if (b.disabled || !invite) return;
    b.disabled = true;
    try {
      if (!await confirmPortal(b, tr('Cancel the invitation so this person will not gain access to the project when they register.'), invite.email)) return;
      await store.cancelInvite(id);
      toast(tr('Invitation cancelled.'), { tone: 'ok' });
    } catch (err) { toast(tr(err.message), { tone: 'error' }); }
    finally { b.disabled = false; }
  }));
  $$('[data-invite-send]', root).forEach((b) => b.addEventListener('click', async () => {
    const id = b.dataset.inviteSend, invite = d.invites.find((i) => i.id === id);
    if (b.disabled || !invite) return;
    b.disabled = true;
    try {
      if (!await confirmPortal(b, tr('Send the project invitation by email.'), invite.email, tr(MEMBER_ROLES[invite.role]))) return;
      await store.sendInviteEmailById(id);
      toast(tr('The invitation is on its way.'), { tone: 'ok' });
    } catch (err) { toast(tr(err.message), { tone: 'error' }); }
    finally { b.disabled = false; }
  }));
  // Money in (0055): the date the money arrived is entered by a person; undoing a payment needs a reason.
  $$('[data-paid]', root).forEach((b) => b.addEventListener('click', async () => {
    const x = (d.payments || []).find((y) => y.id === b.dataset.paid); if (!x) return;
    const { dialog, head, bindClose } = await import('./crm-quick.js');
    const today = new Date().toISOString().slice(0, 10);
    const dlg = dialog('qd-pay', `${head(tr(x.paid_at ? 'Undo payment' : 'Mark paid'))}<form class="qd-body" novalidate>
      <p class="hint">${esc(tr(x.label))} · ${fmtGBP(x.amount)}</p>
      ${x.paid_at ? `<div class="field"><label for="pay-why">${tr('Why is the payment undone?')}</label><input id="pay-why" name="why" required minlength="3" maxlength="200" enterkeyhint="done" placeholder="${esc(tr('e.g. Marked by mistake; the bank returned it'))}"></div>`
        : `<div class="field"><label for="pay-on">${tr('Date the money arrived')}</label><input id="pay-on" name="on" type="date" required max="${today}"><button type="button" class="linkish" data-pay-today>${tr('Today')}</button></div>
      <div class="field"><label for="pay-note">${tr('Note (optional)')}</label><input id="pay-note" name="note" maxlength="200" enterkeyhint="done" autocomplete="off" placeholder="${esc(tr('e.g. BACS, ref BP-2026-0012'))}"></div>`}
      <p class="hint">${tr('Recorded in the project history with your name.')}</p>
      <div class="qd-acts"><button class="btn" type="submit">${tr(x.paid_at ? 'Undo payment' : 'Mark paid')}</button><button class="btn btn-ghost" type="button" data-close>${tr('Cancel')}</button></div></form>`);
    bindClose(dlg);
    $('[data-pay-today]', dlg)?.addEventListener('click', () => { const i = $('#pay-on', dlg); i.value = today; i.focus(); }); // one click, still a person's choice (BP-R4-40)
    $('form', dlg).addEventListener('submit', async (e) => {
      e.preventDefault(); const f = e.currentTarget; clearForm(f);
      if (x.paid_at && f.why.value.trim().length < 3) return invalid(f.why, tr('Write why the payment is undone.'));
      if (!x.paid_at && !f.on.value) return invalid(f.on, tr('Enter the date the money arrived.'));
      if (!x.paid_at && f.on.value > today) return invalid(f.on, tr('The date cannot be in the future.'));
      const btn = $('button[type="submit"]', f); if (btn.disabled) return; btn.disabled = true;
      try {
        const payment = x.paid_at ? { reason: f.why.value.trim() } : { paid_on: f.on.value, note: f.note.value.trim() };
        const snapshot = () => JSON.stringify([...new FormData(f)]);
        const before = snapshot(), route = location.hash;
        const effect = [
          tr(x.paid_at ? 'The client will see this instalment as unpaid in the portal.' : 'The client will see this instalment as paid in the portal.'),
          [d.project.ref, d.project.name].filter(Boolean).join(' · '),
          `${tr(x.label)} · ${fmtGBP(x.amount)}`,
          payment.paid_on && fmtDay(payment.paid_on),
        ].filter(Boolean).join('\n');
        if (!await confirmClientAction(effect) || !dlg.open || !b.isConnected || location.hash !== route || snapshot() !== before) return;
        if (x.paid_at) await store.voidPayment(x.id, payment.reason); else await store.markPaid(x.id, payment);
        dlg.close(); toast(tr(x.paid_at ? 'Payment undone.' : 'Payment recorded.'), { tone: 'ok' });
      } catch (err) { toast(tr(err.message), { tone: 'error' }); }
      finally { btn.disabled = false; }
    });
  }));
  const composer = $('[data-message]', root);
  // Live updates re-render the whole panel. Keep the chosen mode and the draft, or an internal note
  // the staff member is writing would silently flip modes. Staff start on an internal note (audit K6, 24.11.2026):
  // a call note typed on the phone must never reach the client by default; writing to the client is one deliberate tap.
  // A reply from the inbox changes the audience. Never carry staff-only text into a client reply.
  const staffComposer = !!(composer && $('input[name="mode"]', composer));
  const draft = composerDrafts.get(d.project.id) || { mode: staffComposer ? 'internal' : 'client', internal: '', client: '' };
  const setMode = (internal) => {
    composer.dataset.mode = internal ? 'internal' : 'client';
    const radio = $(`input[name="mode"][value="${internal ? 'internal' : 'client'}"]`, composer);
    if (radio) radio.checked = true;
    $('button[type=submit]', composer).textContent = tr(internal ? 'Save internal note' : (radio ? 'Send to client' : 'Send'));
    // Who gets it, by name and address (BP-K-17): the client members of the project, or nobody yet.
    const clients = (d.members || []).filter((m) => m.user && m.user.role !== 'staff').map((m) => [m.user.full_name, m.user.email].filter(Boolean).join(' · '));
    $('.composer-hint', composer).textContent = internal ? tr('Only Brick & Pane staff can see internal notes.') : radio ? (clients.length ? tr('Goes to {who} in the portal. No email goes by itself.', { who: clients.join(', ') }) : tr('Nobody gets it yet: the project has no client in the portal. It waits here for them.')) : d.project.assignee?.full_name ? tr('Goes to {who} (your contact at Brick & Pane) and the team.', { who: d.project.assignee.full_name.split(' ')[0] }) : tr('Goes to the Brick & Pane team.');
    composer.body.placeholder = tr(internal ? 'Internal note — staff only…' : (radio ? 'Write to the client…' : 'Write a message…'));
  };
  if (composer) {
    composer.body.value = draft[staffComposer ? draft.mode : 'client'];
    if ($('input[name="mode"]', composer)) setMode(draft.mode === 'internal');
  }
  composer?.addEventListener('change', (e) => {
    if (e.target.name !== 'mode') return;
    const mode = e.target.value === 'internal' ? 'internal' : 'client';
    if (mode === draft.mode) return;
    draft[draft.mode] = composer.body.value;
    draft.mode = mode;
    clearInvalid(composer.body);
    composer.body.value = draft[mode];
    composerDrafts.set(d.project.id, draft);
    setMode(draft.mode === 'internal');
  });
  composer?.addEventListener('input', (e) => { if (e.target.name === 'body') { draft[staffComposer ? draft.mode : 'client'] = e.target.value; composerDrafts.set(d.project.id, draft); } });
  composer?.addEventListener('submit', async (e) => {
    e.preventDefault(); const f = e.currentTarget; const body = f.body.value.trim();
    const internal = f.dataset.mode === 'internal';
    if (!body) return invalid(f.body, tr(internal ? 'Write the note first.' : 'Write the message first.'));
    // One click, one message: the button stays off until the first send finishes.
    const btn = $('button[type=submit]', f); if (btn?.disabled) return; const label = btn?.textContent; if (btn) { btn.disabled = true; btn.setAttribute('aria-busy', 'true'); btn.textContent = tr('Sending…'); }
    try {
      const sentMode = internal ? 'internal' : 'client';
      const clients = (d.members || []).filter((m) => m.user && m.user.role !== 'staff');
      if (staffComposer && !internal) {
        const recipients = clients.map(({ user }) => [user.full_name, user.email].filter(Boolean).join(' · ')).filter(Boolean);
        if (!await confirmPortal(f, tr('All project members can read this message in the portal.'),
          tr('Project members will receive a notification in the portal.'),
          recipients.length && tr('Portal recipients: {recipients}.', { recipients: recipients.join(', ') }), body)) return;
      }
      const id = await store.addMessage(pid, body, internal);
      // A new draft may already be underway while the save completes.
      if (draft[sentMode].trim() === body) draft[sentMode] = '';
      if (f.dataset.mode === sentMode && f.body.value.trim() === body) f.body.value = '';
      composerDrafts.set(d.project.id, draft);
      if (id === null) {
        toast(tr(internal ? 'Note queued on this device. The team will see it when the connection is back.' : 'Message queued on this device. It will be sent when the connection is back.'));
        return;
      }
      const clientNames = clients.map((m) => m.user.full_name || m.user.email).filter(Boolean);
      const staffSide = !!$('input[name="mode"]', f) || d.viewer === 'staff';
      toast(internal ? tr('Internal note saved. Only the team sees it.') : staffSide ? (clientNames.length ? tr('Sent to: {who}.', { who: clientNames.join(', ') }) : tr('Saved: the client sees it once they have an account.')) : tr('Sent to: {who}.', { who: d.project.assignee?.full_name || 'Brick & Pane' }), { tone: 'ok', undo: internal && id ? undoAddedNote(d.project.id, id) : null });
    } catch (err) { toast(tr(err.message), { tone: 'error' }); }
    finally { if (btn) { btn.disabled = false; btn.removeAttribute('aria-busy'); if (label && (f.dataset.mode === 'internal') === internal) btn.textContent = label; } }
  });
  $('[data-client-upload]', root)?.addEventListener('submit', async (e) => {
    e.preventDefault(); const form = e.currentTarget, files = [...form.files.files]; if (!files.length) return;
    if (files.some((x) => x.size > 50e6)) { toast(tr('Each file must be under 50 MB.')); return; }
    const btn = $('button[type=submit]', e.currentTarget); if (btn?.disabled) return; if (btn) btn.disabled = true;
    try { await store.uploadFiles(d.project.id, files); form.reset(); toast(tr('Uploaded. The project team has been told.'), { tone: 'ok' }); refresh?.('documents'); } catch (err) { toast(tr(err.message)); } // the list shows it at once (BP-K-34)
    finally { if (btn) btn.disabled = false; }
  });
}

export const counts = (d, viewer, user = null) => {
  const changes = d.changes || [];
  return {
    documents: d.documents.length,
    messages: d.messages.length,
    changes: changes.length,
    pendingDocs: viewer === 'client' && !['closed', 'completed'].includes(d.project?.stage) && d.documents.some((x) => x.approval === 'pending' && !x.superseded_at && !x.withdrawn_reason),
    pendingChanges: changes.some((c) => c.status === 'proposed' && (viewer === 'staff' ? c.raiser?.role !== 'staff' : c.raiser?.role === 'staff')),
  };
};
