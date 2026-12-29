// The project card in the CRM (projects audit 26.11.2026, five reviews). STAFF ONLY: imported by admin.js alone.
// One header with the facts that matter (stage and days in it, due, value and margin, account manager, who we are
// waiting on), the next stage one tap away, a bar of quick actions, and one Activity feed that puts stages, notes,
// messages, email, files, tasks, supplier quotes, bookings and every relink in time order. The side keeps the forms:
// stage, waiting on, who is on the project, tasks, dates and bookings, commercial, sharing a file, payments.
import { store } from './store.js';
import { dateFromInput, STAGES, ALL_STAGES, DOC_KINDS, ACCOUNT_TYPES, SYSTEMS, stage, stageLabel, stageText, audienceOf, docTitle, noImport, esc, fmtDate, fmtDay, fmtMoney, documentTotal, ago, stageBadge, isOverdue, $, $$, toast, softDelete } from './core.js';
import { tr, LANG } from './i18n.js';
import { route, pipeline, nowCard, overviewPanel, documentsPanel, changesPanel, messagesPanel, bindDetail, counts, removeNoteButton, undoAddedNote } from './ui.js';
import { projectQuotes, newQuoteFor } from './quotes.js';
import { loadCosts, costsPanel, bindCosts } from './costs.js';
import { loadMail, mailPanel, bindMail, waitingThreads, waitingNow, portalHref, portalLate, portalKind } from './mail.js';
import { loadTasks, tasksBox, bindTasks, taskLate, taskTitle, taskNote } from './tasks.js';
import { SOURCES } from './dashboard.js';
import { answerBox, agreedLine, decisionTitle } from './decide.js';
import { loadProjectCompanies, projectCompaniesBox, bindProjectCompanies, ROLES as CO_ROLES, PERSON_ROLES } from './companies.js';
import { linker, bindLinkers, picked, names } from './linker.js';
import { ICON } from './icons.js';
import { bindMentions } from './crm-quick.js';
import { projectFieldsBox, bindProjectFields } from './u3.js';
import { openingsSheet } from './sheets.js';
import { parseTSV, gridWant } from './grid.js';
import { dialog, head, bindClose, bindStageExtras, lostMissing, stageDue, stagePreview, moveStage } from './crm-quick.js';
import { isPhone, invalid, clearForm, openSheet, closeSheet, askText, confirmClientAction } from './flows.js';
import { untoldFor, untoldHtml, bindUntold } from './tell.js';

async function confirmProjectChange(effect, control, hash = location.hash) {
  return (!control || control.isConnected) && location.hash === hash && await confirmClientAction(effect);
}

// The openings schedule as a sheet (Excel audit 28.11.2026), plus a paste box for a whole schedule with headers.
const COLS_OF = { ref: /^(ref|mark|no|nr|item|pozycja|oznaczenie)/i, system: /^(type|system|product|produkt|rodzaj)/i, material: /^(material|materiał|frame)/i, width_mm: /^(w|width|szer)/i, height_mm: /^(h|height|wys)/i, config: /^(layout|config|układ|konfig)/i, glazing: /^(glaz|glass|szyb|szkl)/i, qty: /^(qty|quantity|ilo|szt|no\.? off)/i, notes: /^(note|notes|uwag|comment|remarks)/i };
const guessSystem = (v) => { const t = String(v || '').toLowerCase(); return /lift|hs|podnosz/.test(t) ? 'lift-slide' : /bi-?fold|fold|harmon/.test(t) ? 'bifold' : /slid|przesuw/.test(t) ? 'sliding' : /door|drzwi/.test(t) ? 'doors' : /roof|lantern|dach/.test(t) ? 'rooflight' : /window|okno|casement|tilt/.test(t) ? 'windows' : ''; };
const guessGlazing = (v) => { const t = String(v || '').toLowerCase(); const tri = /tri|potr|3/.test(t), lam = /lam/.test(t); return tri ? (lam ? 'tl' : 't') : /doub|dwu|2/.test(t) ? (lam ? 'dl' : 'd') : ''; };
const guessMaterial = (v) => { const t = String(v || '').toLowerCase(); return /alu.*tim|tim.*alu|drew.*alu/.test(t) ? 'alutimber' : /alu/.test(t) ? 'alu' : /timber|wood|drew/.test(t) ? 'timber' : /pvc|upvc/.test(t) ? 'pvc' : ''; };
const mm = (v) => { const n = Number(String(v || '').replace(/[^\d.,]/g, '').replace(',', '.')); return !n ? null : n < 30 ? Math.round(n * 1000) : Math.round(n); }; // 2.4 (metres) → 2400
function bindOpenings(app, pid, openings, project = {}) {
  const host = $('[data-grid-host="openings"]', app); if (!host) return;
  openingsSheet(host, pid, openings);
  // One click, one row (BP-R4-18): the button waits for the row, the reference is the next free one, the product is the
  // one the project is about (or the last row's), and the cursor lands on its width so typing goes where it should.
  $('[data-op-add]', app)?.addEventListener('click', async (e) => {
    const b = e.currentTarget; if (b.disabled) return; b.disabled = true;
    const used = new Set(openings.map((o) => String(o.ref || '').toUpperCase()));
    let n = openings.length + 1; while (used.has(`W${String(n).padStart(2, '0')}`) || used.has(`D${String(n).padStart(2, '0')}`)) n++;
    const system = openings[openings.length - 1]?.system || (project.systems || [])[0] || 'windows';
    const ref = `${['windows', 'rooflights', 'facades'].includes(system) ? 'W' : 'D'}${String(n).padStart(2, '0')}`;
    try {
      if (!await confirmProjectChange(tr('Opening {ref} will be added to the schedule the client sees in the portal.', { ref }), b)) return;
      const made = await store.addOpenings(pid, [{ ref, system, qty: 1 }]);
      const nid = Array.isArray(made) ? (made[0]?.id || made[0]) : made?.id;
      if (nid) gridWant(`openings-${pid}`, nid, 'width_mm');
      toast(tr('Opening {ref} added: type its width.', { ref }), { tone: 'ok' });
    } catch (err) { toast(tr(err.message), { tone: 'error' }); } finally { setTimeout(() => { b.disabled = false; }, 600); }
  });
  $('[data-op-remove]', app)?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const opening = openings.find((item) => item.id === form.elements.opening.value);
    if (!opening) return;
    if (!await confirmProjectChange(tr('Opening {ref} will be removed from the schedule the client sees in the portal.', { ref: opening.ref }), form)) return;
    await softDelete(form, tr('Opening removed.'), () => store.deleteOpening(opening.id));
  });
  $('[data-op-paste]', app)?.addEventListener('click', () => {
    const d = dialog('qd-paste', `${head(tr('Paste a schedule from Excel'))}<div class="qd-body">
      <p class="hint">${tr('Copy the rows from Excel, with the header row, and paste them here. Columns are matched by their names (ref, type, width, height, layout, glazing, qty, notes). Sizes in metres become mm.')}</p>
      <label class="visually-hidden" for="op-paste">${tr('Schedule')}</label><textarea id="op-paste" rows="8"></textarea>
      <div data-op-preview></div>
      <div class="qd-acts"><button class="btn" type="button" data-op-go disabled>${tr('Add the openings')}</button><button class="btn btn-ghost" type="button" data-close>${tr('Cancel')}</button></div></div>`);
    bindClose(d);
    let ready = [];
    $('#op-paste', d).addEventListener('input', (e) => {
      const rows = parseTSV(e.target.value.trim()); const headRow = rows[0] || [];
      const map = headRow.map((h) => Object.keys(COLS_OF).find((k) => COLS_OF[k].test(String(h).trim())) || null);
      const body = map.some(Boolean) ? rows.slice(1) : rows;
      ready = body.filter((r) => r.some((x) => String(x).trim())).map((r) => {
        const v = (k) => { const i = map.indexOf(k); return i < 0 ? '' : r[i]; };
        const o = { ref: String(v('ref') || '').trim().slice(0, 20), system: guessSystem(v('system')) || 'lift-slide', material: guessMaterial(v('material')), width_mm: mm(v('width_mm')), height_mm: mm(v('height_mm')), config: String(v('config') || '').trim().slice(0, 20), glazing: guessGlazing(v('glazing')), qty: Math.max(1, parseInt(v('qty'), 10) || 1), notes: String(v('notes') || '').trim().slice(0, 500) };
        o.bad = !o.width_mm || o.width_mm < 300 || o.width_mm > 30000 ? 'width' : !o.height_mm || o.height_mm < 300 || o.height_mm > 6000 ? 'height' : '';
        return o;
      });
      $('[data-op-preview]', d).innerHTML = ready.length ? `<div class="table-scroll"><table class="dash-table"><thead><tr><th>${tr('Ref')}</th><th>${tr('Product')}</th><th>${tr('Width (mm)')}</th><th>${tr('Height (mm)')}</th><th>${tr('Qty')}</th></tr></thead><tbody>${ready.map((o) => `<tr class="${o.bad ? 'cf-danger' : ''}"><td>${esc(o.ref || '—')}</td><td>${esc(tr(SYSTEMS[o.system] || o.system))}</td><td>${o.width_mm ?? '?'}</td><td>${o.height_mm ?? '?'}</td><td>${o.qty}</td></tr>`).join('')}</tbody></table></div><p class="note">${tr('{n} rows ready, {bad} with a size out of range (left out).', { n: ready.filter((o) => !o.bad).length, bad: ready.filter((o) => o.bad).length })}</p>` : '';
      $('[data-op-go]', d).disabled = !ready.some((o) => !o.bad);
    });
    $('[data-op-go]', d).addEventListener('click', async (event) => {
      const b = event.currentTarget;
      const good = ready.filter((o) => !o.bad).map(({ bad, ...o }) => o);
      b.disabled = true;
      try {
        if (!await confirmProjectChange(tr('The schedule the client sees in the portal will gain {n} openings.', { n: good.length }), b)) return;
        await store.addOpenings(pid, good);
        d.close();
        toast(tr('{n} openings added from the paste.', { n: good.length }), { tone: 'ok' });
      } catch (err) { toast(tr(err.message), { tone: 'error' }); }
      finally { b.disabled = !ready.some((o) => !o.bad); }
    });
  });
}

// Team words kept out of i18n.js (audit.spec keeps them off client-facing text; costs.js does the same).
export const t = (en, pl, vars) => (LANG === 'pl' ? pl : en).replace(/\{(\w+)\}/g, (_, k) => vars?.[k] ?? '');
export const WAITING = { client: 'the client', supplier: 'the supplier', subcontractor: t('the subcontractor', 'podwykonawcę'), other: 'someone else' };
export const BOOKING_KINDS = { survey: 'Survey', delivery: 'Delivery', install: 'Fitting', service: 'Service visit', other: 'Other' };
const TABS = [['activity', 'Activity'], ['openings', 'Openings'], ['overview', 'Overview'], ['documents', 'Documents'], ['changes', 'Changes'], ['messages', 'Messages'], ['mail', 'Email'], ['money', 'Quotes & costs']];
const DAY = 86400e3;
const daysSince = (iso) => (iso ? Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / DAY)) : 0);
const isoDay = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const isoDayOf = (iso) => isoDay(new Date(iso));
// The number to call from the card: the project's main contact, else anyone on it with a phone, else the enquiry's.
const phoneOf = (pco, src) => { const ppl = pco?.people || []; return (ppl.find((x) => x.is_main && x.person?.phone) || ppl.find((x) => x.person?.phone))?.person.phone || src?.phone || ''; };
// Phone photos are 3–8 MB: a 2000 px JPEG is plenty for a site record and uploads quickly over 4G.
export const shrinkPhoto = (file) => new Promise((resolve) => {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) { resolve(file); return; }
  const img = new Image(), url = URL.createObjectURL(file);
  img.onload = () => {
    const k = Math.min(1, 2000 / Math.max(img.width, img.height)), c = document.createElement('canvas');
    c.width = Math.round(img.width * k); c.height = Math.round(img.height * k); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    URL.revokeObjectURL(url);
    c.toBlob((b) => resolve(b ? new File([b], file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' }) : file), 'image/jpeg', 0.85);
  };
  img.onerror = () => { URL.revokeObjectURL(url); resolve(file); };
  img.src = url;
});
const workdays = (n) => { const d = new Date(); while (n > 0) { d.setDate(d.getDate() + 1); if (d.getDay() % 6) n--; } return isoDay(d); };

// CRM UI 2 (owner feedback 28.11.2026: "modern and intuitive, not big rectangular buttons"): line icons for the card,
// drawn like icons.js (20 px, stroke 1.6, currentColor, aria-hidden), kept here so the shared set stays as it is.
const ico = (d) => `<svg class="ico" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const PI = {
  phone: ICON.phone, map: ICON.map, camera: ICON.camera, more: ICON.more, mail: ICON.mail, calendar: ICON.calendar, file: ICON.quotes,
  next: ico('<path d="M5 12h13M13 6l6 6-6 6"/>'),
  note: ico('<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13.5 6.5 4 4"/>'),
  task: ico('<rect x="4" y="4" width="16" height="16" rx="4"/><path d="m8.5 12 2.5 2.5 4.5-5"/>'),
  call: ico('<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2"/><path d="M15 3.5a5.5 5.5 0 0 1 5.5 5.5"/>'),
  cost: ico('<path d="M15.5 6.5A3.5 3.5 0 0 0 9 8.5V12H7.5M9 12v4.5L7 19h10M9 12h5"/>'),
  people: ico('<circle cx="9" cy="8" r="3.5"/><path d="M3 20a6 6 0 0 1 12 0"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14.5a6 6 0 0 1 3 5.5"/>'),
  handover: ico('<path d="M9 4h6v3H9z"/><path d="M15 5.5h3v15H6v-15h3"/><path d="m9 13.5 2 2 4-4"/>'),
  stage: ico('<path d="M5 21V4M5 4h11l-2 4 2 4H5"/>'),
  chat: ico('<path d="M4 5h16v11H9l-5 4z"/>'),
  change: ico('<path d="M4 8h13l-3-3M20 16H7l3 3"/>'),
  log: ico('<path d="M4 12a8 8 0 1 0 2.4-5.7L4 8.5"/><path d="M4 4v4.5h4.5M12 8v4l3 2"/>'),
  money: ico('<rect x="3" y="6" width="18" height="12" rx="2"/><circle cx="12" cy="12" r="2.5"/><path d="M6.5 9.5v5M17.5 9.5v5"/>'),
  ok: ico('<path d="m5 12.5 4.5 4.5L19 7.5"/>'),
};
// One icon per kind of thing in the Activity feed; a decision on a file says which way it went.
const FEED_ICON = { stage: PI.stage, note: PI.note, message: PI.chat, file: PI.file, change: PI.change, money: PI.money, task: PI.task, mail: PI.mail, booking: PI.calendar, log: PI.log };
const QUICK_ICON = { note: PI.note, task: PI.task, call: PI.call, mail: PI.mail, doc: PI.file, cost: PI.cost, booking: PI.calendar, person: PI.people };

let activeTab = 'activity', lastId = null, feedFilter = 'all';
const openFolds = new Set(['companies']);

// The client on the card: the portal owner, or who the project waits for.
// The schedule against the quotation in force (BP-K-43): the instalments should add up to it, net or with VAT.
// What a project holds, in words (project_footprint, 0072): "2 tasks, 1 instalment, 3 emails".
const FOOT = { documents: 'document||documents', messages: 'message||messages', emails: 'email||emails', tasks: 'task||tasks', instalments: 'instalment||instalments', people: 'person||people', clients: 'client account||client accounts', openings: 'opening||openings', bookings: 'booking||bookings', supplier_quotes: 'supplier quote||supplier quotes', quotes: 'quotation||quotations' };
export const footprintText = (h) => Object.entries(h || {}).map(([k, n]) => `${n} ${tr(FOOT[k] || k, { n })}`).join(', ');
const quoteInForce = (d) => (d.documents || []).filter((x) => x.kind === 'quote' && x.amount && !x.superseded_at).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0] || null;
function payWarn(d) {
  const q = quoteInForce(d), pays = d.payments || [];
  if (!pays.length) return '';
  // Instalments with no quotation in force (it was withdrawn): the client would still be asked to pay (BP-K-43/BP-R3-08).
  if (!q) { const due = pays.filter((x) => !x.paid_at); return due.length ? `<p class="pay-warn" role="alert">${esc(tr('{n} unpaid instalments ({sum}) but no quotation in force: delete them or send a quotation.', { n: due.length, sum: fmtMoney(due.reduce((t, x) => t + Number(x.amount || 0), 0)) }))}</p>` : ''; }
  const sum = pays.reduce((t, x) => t + Number(x.amount || 0), 0), total = documentTotal(q.amount, q.vat_rate);
  if (Math.abs(sum - total) <= 0.01) return '';
  const unpaid = pays.some((x) => !x.paid_at);
  return `<p class="pay-warn" role="alert">${esc(tr('The instalments add up to {sum}, the quotation in force is {quote}.', { sum: fmtMoney(sum), quote: fmtMoney(total) }))}${unpaid ? ` <button type="button" class="btn btn-sm" data-pay-match="${total}">${tr('Match the unpaid instalments to it')}</button>` : ''}</p>`;
}
const clientOf = (p) => (p.owner && p.owner.role !== 'staff' ? p.owner : null);
// The client in the CRM when nobody has a portal account yet: the main contact, or the company in the client role (BP-K-10).
export const crmClient = (pco) => {
  const ppl = pco?.people || [], main = (ppl.find((x) => x.is_main) || ppl.find((x) => /client|decision/i.test(x.role || '')))?.person;
  const co = (pco?.links || []).find((l) => /client|owner|homeowner/i.test(l.role || ''))?.company || (main?.company_id ? (pco?.links || []).find((l) => l.company.id === main.company_id)?.company : null);
  return main || co ? { name: main?.full_name || co?.name || '', company: co?.name || '', email: main?.email || co?.email || '', phone: main?.phone || co?.phone || '' } : null;
};
const headClient = (p, invites = [], pco = null, members = []) => {
  // The portal account in the Client role counts too, not only the owner (BP-K-23).
  const c = clientOf(p) || (members.find((m) => m.role === 'client' && m.user && m.user.role !== 'staff') || members.find((m) => m.role === 'owner' && m.user && m.user.role !== 'staff') || members.find((m) => m.user && m.user.role !== 'staff'))?.user || null; // any client account on the team (BP-K-23)
  if (c) return `${esc(c.full_name || '')}${c.company ? `, ${esc(c.company)}` : ''}${c.account_type ? ` · ${esc(tr(ACCOUNT_TYPES[c.account_type] || ''))}` : ''}`;
  const inv = invites.find((i) => i.make_owner) || invites[0];
  const crm = crmClient(pco);
  if (!inv && crm) return `${esc(crm.name)}${crm.company && crm.company !== crm.name ? `, ${esc(crm.company)}` : ''} · <span class="note">${esc(tr('no portal account yet'))}</span>`;
  if (!inv) return esc(tr('No client yet'));
  return esc(tr(inv.make_owner && !inv.emailed_at ? 'Awaiting client sign-up: {email}' : 'Client invited: {email}', { email: inv.email }));
};

// ---------- the activity feed ----------
// Everything the card already loaded, as one list newest first. internal: only the team sees it.
function feed(d, ctx) {
  const { tasks, mail, costs, log, staff, pco, bookings, nameOf } = ctx;
  const who = (id) => staff.find((s) => s.id === id)?.full_name || d.members?.find((m) => m.user_id === id)?.user?.full_name || '';
  const out = [];
  const push = (at, kind, icon, title, body = '', actor = '', internal = true, extra = '') => { if (at) out.push({ at, kind, icon, title, body, actor, internal, extra }); };
  d.events.forEach((e) => push(e.created_at, 'stage', '▸', `${tr('Stage')}: ${stageBadge(e.to_stage, 'staff')}${e.visible_to_client ? '' : ` <span class="tag">${tr('hidden from client')}</span>`}`, noImport(e.note) ? esc(tr(noImport(e.note))) : '', e.actor?.full_name || '', !e.visible_to_client));
  d.messages.forEach((m) => {
    const title = esc(tr(m.internal ? 'Internal note' : m.author?.role === 'staff' ? 'Message to the client' : 'Message from the client'));
    push(m.created_at, m.internal ? 'note' : 'message', m.internal ? '✎' : '💬',
      title + (m.internal ? ` ${removeNoteButton(m.id)}` : ''), esc(m.body).replace(/\n/g, '<br>'), m.author?.full_name || '', m.internal);
  });
  d.documents.forEach((x) => push(x.created_at, 'file', '📄', `${esc(tr(DOC_KINDS[x.kind] || 'Document'))}: ${esc(docTitle(x.title))}${x.version ? ` · ${esc(x.version)}` : ''}${x.visible_to_client ? '' : ` <span class="tag">${tr('internal')}</span>`}`, '', x.uploader?.full_name || '', !x.visible_to_client));
  (d.approvals || []).forEach((a) => { const doc = d.documents.find((x) => x.id === a.document_id); push(a.created_at, 'file', a.decision === 'approved' ? '✓' : '↺', `${esc(tr(a.decision === 'approved' ? 'Approved' : 'Changes requested'))}: ${esc(doc?.title || '')}`, a.comment ? esc(a.comment) : '', a.actor?.full_name || '', false); });
  (d.decisions || []).forEach((x) => push(x.created_at, 'file', x.decision === 'approved' ? '✓' : '↺', `${esc(decisionTitle(x))}: ${esc(agreedLine(x))}`, x.note ? esc(x.note) : '', x.recorder?.full_name || '', true));
  (d.changes || []).forEach((c) => { push(c.created_at, 'change', '⇄', `${esc(tr('Change raised'))}: ${esc(c.title)}`, c.impact ? esc(c.impact) : '', c.raiser?.full_name || '', false); if (c.decided_at) push(c.decided_at, 'change', '⇄', `${esc(tr('Change {status}', { status: tr(c.status) }))}: ${esc(c.title)}`, c.comment ? esc(c.comment) : '', c.decider?.full_name || '', false); });
  (d.payments || []).forEach((x) => { if (x.paid_at) push(x.paid_at, 'money', '£', `${esc(tr('Payment received'))}: ${esc(tr(x.label))} · ${esc(fmtMoney(x.amount))}`, '', '', false); });
  (tasks || []).forEach((t) => {
    push(t.created_at, 'task', '☐', `${esc(tr('Task'))}: ${esc(taskTitle(t))}`, esc([who(t.assignee_id), t.due_on ? tr('by {date}', { date: fmtDay(t.due_on) }) : '', t.template_id ? tr('from the stage playbook') : ''].filter(Boolean).join(' · ')), who(t.created_by));
    if (t.done_at) push(t.done_at, 'task', '☑', `${esc(tr('Done'))}: ${esc(taskTitle(t))}`, esc(taskNote(t)), who(t.done_by));
  });
  (mail || []).forEach((m) => push(m.sent_at, 'mail', m.direction === 'out' ? '↗' : '↙', `<a href="#/mail/${esc(m.id)}" class="feed-mail-a">${esc(m.subject || tr('(no subject)'))}</a>`, esc(m.direction === 'out' ? `${tr('To')} ${(m.to_addrs || []).join(', ')}` : `${m.from_name || ''} <${m.from_addr}>`), '', true, `data-feed-mail="${esc(m.id)}"`));
  (costs?.costs || []).forEach((c) => push(c.created_at, 'money', '£', `${esc(tr(c.status === 'requested' ? 'Supplier asked' : 'Supplier quote'))}: ${esc(c.supplier)}`, c.status === 'requested' ? '' : esc(fmtMoney(c.net_gbp ?? c.amount)), '', true));
  (bookings || []).forEach((b) => push(b.created_at, 'booking', '📅', `${esc(tr(BOOKING_KINDS[b.kind] || b.kind))}: ${esc(fmtDay(b.starts_on))}${b.ends_on !== b.starts_on ? ` – ${esc(fmtDay(b.ends_on))}` : ''}`, esc([nameOf(b.crew_company_id), who(b.staff_id), b.note].filter(Boolean).join(' · ')), who(b.created_by)));
  // The log of links and key facts (migration 0049), in words.
  const coName = (id) => pco?.links?.find((l) => l.company.id === id)?.company.name || nameOf(id) || tr('a company');
  const peName = (id) => pco?.people?.find((x) => x.person.id === id)?.person.full_name || nameOf(id) || tr('a person');
  const day = (v) => (v ? fmtDay(v) : tr('no date'));
  const LOG = {
    'project.assignee_id': (l) => tr('Account manager: {from} → {to}', { from: who(l.old_val) || tr('Unassigned'), to: who(l.new_val) || tr('Unassigned') }),
    'project.due_at': (l) => tr('Next update by: {date}', { date: day(l.new_val) }),
    'project.delivery_at': (l) => tr('Delivery date: {date}', { date: day(l.new_val) }),
    'project.install_at': (l) => tr('Fitting date: {date}', { date: day(l.new_val) }),
    'project.waiting_on': (l) => (l.new_val ? tr('Waiting on {who}', { who: tr(WAITING[l.new_val] || l.new_val) }) : tr('No longer waiting')),
    'project.value_gbp': (l) => tr('Value: {v}', { v: fmtMoney(l.new_val) }),
    'project.probability': (l) => tr('Probability: {v}%', { v: l.new_val ?? '—' }),
    'project.name': (l) => tr('Renamed: {v}', { v: l.new_val || '' }),
    'project.location': (l) => tr('Site: {v}', { v: l.new_val || '' }),
    'company.added': (l) => tr('{name} linked as {role}', { name: coName(l.entity_id), role: tr(CO_ROLES[l.new_val] || l.new_val || '') }),
    'company.removed': (l) => tr('{name} removed from the project', { name: coName(l.entity_id) }),
    'company.role': (l) => tr('{name}: role {from} → {to}', { name: coName(l.entity_id), from: tr(CO_ROLES[l.old_val] || l.old_val || ''), to: tr(CO_ROLES[l.new_val] || l.new_val || '') }),
    'person.added': (l) => tr('{name} linked as {role}', { name: peName(l.entity_id), role: tr(PERSON_ROLES[l.new_val] || l.new_val || '') }),
    'person.removed': (l) => tr('{name} removed from the project', { name: peName(l.entity_id) }),
    'person.role': (l) => tr('{name}: role {from} → {to}', { name: peName(l.entity_id), from: tr(PERSON_ROLES[l.old_val] || l.old_val || ''), to: tr(PERSON_ROLES[l.new_val] || l.new_val || '') }),
    'supplier_quote.project_id': (l) => (l.new_val === d.project.id ? tr('A supplier quote moved here from another project') : tr('A supplier quote moved to another project')),
    'supplier_quote.company_id': () => tr('Supplier quote linked to its company'),
    'task.project_id': (l) => (l.new_val === d.project.id ? tr('A task moved here') : tr('A task moved to another project')),
    'task.assignee_id': (l) => tr('Task handed over: {from} → {to}', { from: who(l.old_val) || tr('nobody'), to: who(l.new_val) || tr('nobody') }),
    'mail.assignee_id': (l) => (l.new_val ? tr('Email handed to {name}', { name: who(l.new_val) || tr('Someone') }) : tr('Nobody answers an email any more')),
    'mail.project_id': (l) => (l.new_val === d.project.id ? tr('An email was filed on this project') : tr('An email moved to another project')),
    'quote.project_id': (l) => (l.new_val === d.project.id ? tr('A quote was pinned to this project') : tr('A quote was unpinned from this project')),
    'enquiry.project_id': (l) => (l.new_val === d.project.id ? tr('An enquiry joined this project') : tr('An enquiry left this project')),
    'booking.added': (l) => tr('Booked: {what}', { what: String(l.new_val || '').split(' · ').slice(0, 2).map((v, i) => (i ? fmtDay(v) : tr(BOOKING_KINDS[v] || v))).join(' ') }),
    'booking.removed': () => tr('A booking was removed'),
    // Money and documents (0055): every change to an instalment, a shared file or the team leaves a line here.
    'payment.added': (l) => tr('Instalment added: {what}', { what: String(l.new_val || '').split(' · ').slice(0, 2).map((v, i) => (i ? fmtMoney(v) : tr(v))).join(' ') }),
    'payment.removed': (l) => tr('Instalment removed: {what}', { what: tr(String(l.old_val || '').split(' · ')[0]) }),
    'payment.paid_at': (l) => (l.new_val ? tr('Payment recorded as received on {date}', { date: day(l.new_val) }) : tr('Payment undone')),
    'payment.amount': (l) => tr('Instalment amount: {from} → {to}', { from: fmtMoney(l.old_val), to: fmtMoney(l.new_val) }),
    'payment.due_date': (l) => tr('Instalment due: {date}', { date: day(l.new_val) }),
    'payment.paid_note': (l) => (l.new_val ? tr('Payment note: {v}', { v: l.new_val }) : ''),
    'document.added': (l) => tr('Document added: {v}', { v: String(l.new_val || '').split(' · ')[0] }),
    'document.removed': (l) => tr('Document removed: {v}', { v: String(l.old_val || '').split(' · ')[0] }),
    'document.visible_to_client': (l) => tr(l.new_val === 'true' ? 'A document was shared with the client' : 'A document was hidden from the client'),
    'document.approval': (l) => tr('Document decision: {v}', { v: tr(String(l.new_val || '').replace(/_/g, ' ')) }),
    'approval.added': (l) => tr('Decision recorded: {v}', { v: tr(String(l.new_val || '').split(' · ')[0].replace(/_/g, ' ')) }),
    'member.added': (l) => tr('{name} joined the project team as {role}', { name: who(l.entity_id) || tr('Someone'), role: tr(String(l.new_val || '')) }),
    'member.removed': (l) => tr('{name} left the project team', { name: who(l.entity_id) || tr('Someone') }),
    'member.role': (l) => tr('{name}: team role {from} → {to}', { name: who(l.entity_id) || tr('Someone'), from: tr(l.old_val || ''), to: tr(l.new_val || '') }),
    'supplier_quote.added': (l) => tr('Supplier quote added: {v}', { v: String(l.new_val || '').split(' · ').filter(Boolean).slice(2, 3).join('') || '' }),
    'supplier_quote.removed': () => tr('A supplier quote was removed'),
    'supplier_quote.amount': (l) => tr('Supplier quote amount: {from} → {to}', { from: l.old_val ?? '—', to: l.new_val ?? '—' }),
    'supplier_quote.status': (l) => tr('Supplier quote: {from} → {to}', { from: tr(l.old_val || ''), to: tr(l.new_val || '') }),
    'quote.status': (l) => tr('Quotation status: {from} → {to}', { from: tr(l.old_val || ''), to: tr(l.new_val || '') }),
    'project.lost_reason': (l) => (l.new_val ? tr('Reason lost: {v}', { v: l.new_val }) : ''),
    'project.contract_gbp': (l) => tr('The client accepted the quotation: contract {v}', { v: fmtMoney(l.new_val) }),
    'supplier_quote.po_number': (l) => tr('Order {po} placed with the supplier', { po: l.new_val || '' }),
    'supplier_quote.confirmed_on': (l) => (l.new_val ? tr('The supplier confirmed the order on {date}', { date: day(l.new_val) }) : ''),
    'supplier_quote.eta': (l) => (l.old_val ? tr('Delivery promised: {from} → {to}', { from: day(l.old_val), to: day(l.new_val) }) : tr('Delivery promised for {date}', { date: day(l.new_val) })),
  };
  (log || []).forEach((l) => { const f = LOG[`${l.entity}.${l.field}`], t = f && !(l.entity === 'booking' && l.field !== 'added' && l.field !== 'removed') ? f(l) : ''; if (t) push(l.created_at, 'log', '⟲', l.entity === 'mail' && l.entity_id ? `<a href="#/mail/${encodeURIComponent(l.entity_id)}">${esc(t)}</a>` : esc(t), '', l.actor?.full_name || '', true); }); // a filed email opens in Email (BP-MAIL-05)
  return out.sort((a, b) => String(b.at).localeCompare(String(a.at)));
}
const FILTERS = { all: 'Everything', client: 'What the client sees', internal: 'Team only', mail: 'Email', task: 'Tasks', log: 'Changes to links and dates' };
function activityPanel(items) {
  const shown = items.filter((x) => feedFilter === 'all' || (feedFilter === 'client' ? !x.internal : feedFilter === 'internal' ? x.internal : feedFilter === 'task' ? x.kind === 'task' : feedFilter === 'log' ? x.kind === 'log' || x.kind === 'booking' : x.kind === feedFilter));
  // UX audit U1: an update is written where it is read, at the top of the feed (team only; the client gets
  // messages from the Messages tab, on purpose a separate step).
  return `<div class="activity" data-activity>
    <form class="feed-compose" data-quick-note novalidate><label class="visually-hidden" for="qn-body">${tr('Write an update for the team')}</label>
      <textarea id="qn-body" name="body" rows="2" maxlength="8000" enterkeyhint="send" placeholder="${esc(tr('Write an update for the team… (@Name tells a colleague)'))}"></textarea>
      <div class="feed-compose-acts"><span class="tag tag-internal">${tr('team only')}</span><button class="btn btn-sm" type="submit">${tr('Add update')}</button></div></form>
    <div class="seg seg-wrap feed-filter" role="group" aria-label="${tr('Show')}">${Object.entries(FILTERS).map(([k, v]) => `<button type="button" data-feed="${k}" aria-pressed="${feedFilter === k}" class="${feedFilter === k ? 'is-on' : ''}">${esc(tr(v))}</button>`).join('')}</div>
    ${shown.length ? `<ol class="feed">${shown.slice(0, 200).map((x) => `<li class="feed-i feed-${x.kind}${x.internal ? ' is-internal' : ''}" ${x.extra}>
      <span class="feed-icon" aria-hidden="true">${x.icon === '✓' ? PI.ok : FEED_ICON[x.kind] || PI.log}</span>
      <div class="feed-main"><span class="feed-t">${x.title}</span>${x.body ? `<span class="feed-b">${x.body}</span>` : ''}
        <span class="feed-meta" title="${esc(fmtDate(x.at, true))}">${esc(ago(x.at))}${x.actor ? ` · ${esc(x.actor)}` : ''}${x.internal ? '' : ` · <span class="tag">${tr('client sees')}</span>`}</span></div></li>`).join('')}</ol>`
      : `<p class="hint">${tr('Nothing here yet.')}</p>`}
  </div>`;
}

// "Next move" (UX audit U1): the nearest open task, else who we wait on; nothing at all is flagged with a way to fix it.
export function nextMove(openTasks, wait, staff) {
  const t = [...(openTasks || [])].sort((a, b) => (a.due_on || '9999').localeCompare(b.due_on || '9999'))[0];
  if (t) {
    const who = staff.find((s) => s.id === t.assignee_id)?.full_name;
    return `<p class="next-move${taskLate(t) ? ' is-late' : ''}"><span class="next-l">${tr('Next move:')}</span> <strong>${esc(taskTitle(t))}</strong>${who ? ` · ${esc(who)}` : ''}${t.due_on ? ` · ${esc(taskLate(t) ? tr('Overdue {date}', { date: fmtDay(t.due_on) }) : fmtDay(t.due_on))}` : ''}</p>`;
  }
  if (wait?.waiting_on) return `<p class="next-move"><span class="next-l">${tr('Next move:')}</span> ${esc(tr('waiting on {who}', { who: tr(WAITING[wait.waiting_on]) }))}${wait.chase_on ? ` · ${esc(tr('chase {date}', { date: fmtDay(wait.chase_on) }))}` : ''}</p>`;
  return `<p class="next-move is-none"><span class="next-l">${tr('No next step.')}</span> <button type="button" class="linkish" data-next-add>${tr('Add a task')}</button></p>`;
}

// ---------- the header ----------
function headFacts(p, d, margin, staff, wait, owners, user) {
  const m = margin || {};
  const sale = m.sale_gbp ?? d.internal?.value_gbp;
  const inStage = daysSince(p.stage_changed_at);
  const due = isOverdue(p) ? `<strong class="kn-late">${esc(tr('Overdue {date}', { date: fmtDay(p.due_at) }))}</strong>` : p.due_at ? esc(fmtDay(p.due_at)) : '—';
  const item = (label, value, cls = '') => `<div class="${cls}"><dt>${tr(label)}</dt><dd>${value}</dd></div>`;
  const legacyOwner = `<label class="visually-hidden" for="head-owner">${tr('Account manager')}</label><select id="head-owner" class="head-owner" data-head-assignee><option value="">${tr('Unassigned')}</option>${staff.map((s) => `<option value="${esc(s.id)}" ${s.id === p.assignee_id ? 'selected' : ''}>${esc(s.full_name)}</option>`).join('')}</select>`;
  const assigned = owners?.includes(user.id);
  const ownerControl = owners ? `<span>${esc(owners.map((id) => staff.find((s) => s.id === id)?.full_name).filter(Boolean).join(', ') || tr('Unassigned'))}</span>
    <button class="btn btn-sm btn-ghost" type="button" data-head-my-owner="${assigned ? 'leave' : 'join'}" ${!assigned && owners.length >= 2 ? 'disabled' : ''}>${tr(assigned ? 'Leave project team' : 'Assign myself')}</button>` : legacyOwner;
  return `<dl class="key-numbers">
    ${item('Stage', `${stageBadge(p.stage, 'staff')} <span class="note">${esc(tr('{n} d', { n: inStage }))}</span>`)}
    ${item('Due', `<label class="visually-hidden" for="head-due">${tr('Due')}</label><input id="head-due" class="head-due${isOverdue(p) ? ' is-late' : ''}" type="date" data-head-due value="${p.due_at ? esc(isoDayOf(p.due_at)) : ''}">${isOverdue(p) ? ` <strong class="kn-late">${esc(tr('Overdue'))}</strong>` : ''}`)}
    ${item('Value', sale == null || sale === '' ? '—' : `${esc(fmtMoney(sale))} <span class="note">${tr('net')}</span>`)}
    ${item('Margin', m.margin_gbp == null ? '—' : !Number(m.cost_gbp) ? `<span class="note">${tr('no costs entered')}</span>` : `${esc(fmtMoney(m.margin_gbp))}${m.margin_pct == null ? '' : ` (${esc(String(m.margin_pct))}%)`}`)}
    ${item(owners ? 'Project owners' : 'Account manager', ownerControl)}
    ${item('Waiting on', wait?.waiting_on ? `<span class="tag tag-wait">${esc(tr(WAITING[wait.waiting_on]))}</span> <span class="note">${esc(tr('{n} d', { n: daysSince(wait.waiting_since) }))}${wait.chase_on ? ` · ${esc(tr('chase {date}', { date: fmtDay(wait.chase_on) }))}` : ''}</span>` : '<span class="note">—</span>', wait?.waiting_on && wait.chase_on && wait.chase_on <= isoDay() ? 'kn-chase' : '')}
  </dl>`;
}
const QUICK = [['note', '+ Note'], ['task', '+ Task'], ['call', '+ Log a call'], ['mail', '+ Email'], ['doc', '+ File'], ['cost', '+ Supplier quote'], ['booking', '+ Booking'], ['person', '+ Person']];

// ---------- the card ----------
export async function projectView(app, id, ctx) {
  const { user, listRequests, REQ_TOPICS, bindReqFiles } = ctx;
  const current = () => app.isConnected && route().name === 'p' && route().id === id;
  if (!current()) return;
  const sameProject = id === lastId;
  if (id !== lastId) { activeTab = 'activity'; lastId = id; feedFilter = 'all'; }
  const { tab: wantTab, fromMail } = route().q;
  if (wantTab && TABS.some(([tab]) => tab === wantTab)) activeTab = wantTab;
  const [d, staff, costs, mail, pq, reqs, tasks, pco, log, bookings, ownFields, nameOf, queue, notices, watchIds] = await Promise.all([store.getProject(id), store.listStaff(), loadCosts(id), loadMail(id), projectQuotes(id).catch(() => []), listRequests(), loadTasks({ projectId: id }),
    loadProjectCompanies(id), store.crmLog ? store.crmLog({ projectId: id }).catch(() => []) : [], store.listBookings ? store.listBookings({ projectId: id }).catch(() => []) : [], store.listFields ? store.listFields().catch(() => []) : [],
    names(), waitingNow(), untoldFor(id).catch(() => null), store.watchers ? store.watchers(id).catch(() => []) : []]);
  const openTasks = (tasks || []).filter((t) => !t.done_at), lateTasks = openTasks.filter(taskLate).length;
  const src = (reqs || []).find((r) => r.project_id === id) || null;
  const p = d.project, wait = d.internal || {};
  const previewOwners = store.mode !== 'demo' || sessionStorage.getItem('bp-mail-crm-preview') === '1';
  const owners = previewOwners && store.listProjectOwners ? (await store.listProjectOwners(id))?.filter((o) => staff.some((s) => s.id === o)) ?? null : null;
  if (!current()) return;
  document.title = `${p.ref} · ${p.name} | CRM`;
  // Somebody on this project waits for our answer: said above the stage, which only knows whose move the stage is.
  const portalNow = queue.portal.find((x) => x.project_id === id);
  const untold = notices || []; // in the portal, and no email about it yet (0092)
  const waitStrip = [...waitingThreads(mail || []).slice(0, 2).map((t) => ({ href: `#/mail/${t.id}`, late: t.hot, text: `${t.party}: ${t.subject || tr('(no subject)')}`, at: t.since })), ...(portalNow ? [{ href: portalHref(portalNow), late: portalLate(portalNow), text: `${portalNow.who}, ${portalKind(portalNow)}: ${String(portalNow.body || '').slice(0, 90)}`, at: portalNow.at }] : [])]
    .map((x) => `<a class="ph-waits${x.late ? ' is-late' : ''}" data-ph-waits href="${esc(x.href)}"><strong>${esc(tr('Waiting for us since {date}', { date: fmtDay(x.at) }))}</strong> <span>${esc(x.text)}</span></a>`).join('');
  // Who follows the project (0073, BP-K-33): the account manager and people with tasks hear the client anyway.
  const watching = watchIds.includes(user.id);
  const watchersLine = watchIds.length ? tr('Following: {names}', { names: watchIds.map((w) => staff.find((s) => s.id === w)?.full_name || '').filter(Boolean).join(', ') }) : tr('Following: only the account manager and people with tasks on it');
  const nextIdx = STAGES.findIndex((s) => s.id === p.stage) + 1;
  // A closed or held project has no next stage (BP-R3-09: closed showed "Next stage: Received").
  const suggested = nextIdx > 0 ? STAGES[nextIdx]?.id || null : null;
  const c = counts(d, 'staff', user);
  const tabCount = (tid) => (tid === 'documents' ? c.documents : tid === 'changes' ? c.changes : tid === 'messages' ? c.messages : tid === 'mail' ? mail?.length : tid === 'money' ? pq.length + (costs.costs?.length || 0) : 0);
  const tabLabel = (tid, label) => `<span>${tr(label)}</span>${tabCount(tid) ? ` <span class="tab-n">${tabCount(tid)}</span>` : ''}`;
  const items = feed(d, { tasks, mail, costs, log, staff, pco, bookings, nameOf });
  const bin = activeTab === 'documents' ? await store.documentBin(id).catch(() => null) : [];
  if (!current()) return;
  if (ctx.holdRedraw?.()) return false;
  const previousSheet = closeSheet({ keep: true });
  const again = sameProject && previousSheet;
  const recovery = !bin ? `<p class="callout" role="alert">${tr('Could not load deleted documents.')}</p>` : bin.length ? `
    <details class="callout" data-doc-bin><summary>${tr('Deleted documents')} (${bin.length})</summary>
      <p class="note">${tr('Restored files are visible to the team only.')}</p>
      <ul class="doc-list">${bin.map((item) => `<li class="doc"><div><strong>${esc(item.title)}</strong> · ${esc(fmtDate(item.removed, true))}</div>
        ${item.available ? `<button type="button" class="btn btn-sm" data-restore-doc="${esc(item.id)}">${tr('Restore document')}</button>` : `<span role="alert">${tr('The original file is missing.')}</span>`}</li>`).join('')}</ul>
    </details>` : '';
  const panel = activeTab === 'documents' ? recovery + documentsPanel(d, 'staff', user) : activeTab === 'changes' ? changesPanel(d, 'staff', user) : activeTab === 'messages' ? messagesPanel(d, user)
    : activeTab === 'overview' ? overviewPanel(d, 'staff', 'staff', user) : activeTab === 'mail' ? mailPanel(mail)
    : activeTab === 'openings' ? `<section class="ctl" data-openings-tab>
        <div class="pq-head"><h2 class="panel-h">${tr('Openings schedule')} <span class="today-n">${(d.openings || []).reduce((n, o) => n + (o.qty || 1), 0)}</span></h2>
          <span class="btn-row"><button type="button" class="btn btn-sm btn-ghost" data-op-add>${tr('+ Opening')}</button><button type="button" class="btn btn-sm btn-ghost" data-op-paste>${tr('Paste a schedule from Excel')}</button></span></div>
        ${['drawings', 'production', 'delivery', 'installation', 'handover', 'completed'].includes(p.stage) ? `<p class="callout">${tr('Drawings are approved at this stage: a change to an opening is a change for the client. Record it in Changes as well.')}</p>` : ''}
        <p class="hint">${tr('Click a cell and type; Enter or Tab saves. Copy and paste blocks from Excel; rows pasted below the last one are added. The client sees these openings.')}</p>
        <div data-grid-host="openings"></div>
        ${(d.openings || []).length ? `<details class="mt-m"><summary>${tr('Remove an opening')}</summary>
          <form class="task-form" data-op-remove>
            <label for="remove-opening">${tr('Opening')}</label>
            <select id="remove-opening" name="opening" required><option value="">${tr('Choose')}</option>${d.openings.map((item) => `<option value="${esc(item.id)}">${esc(item.ref)} · ${esc(tr(SYSTEMS[item.system] || item.system))}</option>`).join('')}</select>
            <button type="submit" class="btn btn-sm btn-ghost">${tr('Remove')}</button>
          </form></details>` : ''}
      </section>`
    : activeTab === 'money' ? `<section class="ctl pq" data-project-quotes>
        <div class="pq-head"><h2 class="panel-h">${tr('Quotes')}</h2><button type="button" class="btn btn-sm" data-new-quote>+ ${tr('New quote')}</button></div>
        ${pq.length ? `<ul class="pq-list">${pq.map((x) => `<li><a href="#/quotes/${esc(x.id)}">${esc(x.reference)}${x.revision && x.revision !== '00' ? ` rev ${esc(x.revision)}` : ''}</a> <span class="tag">${esc(x.statusName)}</span> <span class="pq-total">${esc(fmtMoney(x.total))}</span>${x.unsent != null ? ` <span class="q-warn">${esc(tr('changes not sent: {amount}', { amount: fmtMoney(x.unsent) }))}</span>` : ''}</li>`).join('')}</ul>` : `<p class="hint">${tr('No quote yet. A new one takes the client, the site and the openings from this project.')}</p>`}
        ${d.internal?.contract_gbp != null ? `<p class="callout" data-contract>${tr('Contract: {v}, accepted by the client on {d}. Sending another revision does not change it.', { v: fmtMoney(d.internal.contract_gbp), d: fmtDay(d.internal.contract_at) })}</p>` : ''}
      </section>${costsPanel(costs)}`
    : activityPanel(items);
  const fold = (key, title, body, open = false) => `<details class="ctl fold" data-fold="${key}" ${openFolds.has(key) || open ? 'open' : ''}><summary class="panel-h">${title}</summary>${body}</details>`;
  const coName = (cid) => nameOf(cid);
  // CRM UI 3 — E: on a phone the tasks (the day's work) come first, before the status and the feed.
  const phone = isPhone();
  const tasksFold = fold('tasks', `${tr('Tasks')} ${openTasks.length ? `<span class="tag${lateTasks ? ' tag-late' : ''}">${openTasks.length}</span>` : ''}`, `<div class="fold-body">${tasksBox(tasks, staff, user, { projectId: id }, 'tk-p')}</div>`, !!lateTasks);
  // Keep the actual file input through tab changes and live redraws, only on the same project.
  const previousUpload = $('[data-doc]', app);
  // Read at render time so edits made while the tab loads survive. Never reuse fields across projects.
  const drafts = previousUpload?.dataset.uploadProject === id
    ? $$('[data-task-add] [data-dirty][id], [data-task-log] [data-dirty][id]', app)
      .filter((el) => !el.closest('form[data-saving]')) : [];
  app.innerHTML = `
    <div class="container-wide section-tight project-card">
      <nav class="breadcrumb" aria-label="${tr('Breadcrumb')}"><ol><li><a href="#/board">${tr('Projects')}</a></li><li aria-current="page">${esc(p.ref)}</li></ol></nav>
      ${fromMail ? `<a class="btn btn-sm btn-text" href="#/mail/${encodeURIComponent(fromMail)}" data-back-to-mail>${tr('Back to the conversation')}</a>` : ''}
      <div class="detail-head project-head">
        <div class="ph-title"><h1 class="app-h1">${esc(p.name)}<button type="button" class="icon-btn ph-rename" data-rename aria-label="${esc(tr('Rename the project'))}" title="${esc(tr('Rename the project'))}">${PI.note}</button></h1><p class="note ph-meta"><span class="ph-ref">${esc(p.ref)}</span>${p.location ? ` · ${esc(p.location)}` : ''} · ${headClient(p, d.invites, pco, d.members || [])}</p>
          ${['closed', 'completed'].includes(p.stage) ? `<p class="next-move"><span class="next-l">${tr('Next move:')}</span> ${esc(tr('none: the project is closed'))}</p>` : nextMove(openTasks, wait, staff)}
          ${p.merged_into ? `<p class="callout" data-merged>${tr('Merged into another project: everything on it moved there.')} <a href="#/p/${esc(p.merged_into)}">${tr('Open that project')}</a></p>` : p.archived_at ? `<p class="callout" data-archived>${tr('In the archive: off the board, still found by the search.')}</p>` : ''}
          ${payWarn(d)}</div>
        <div class="ph-bar">
          <div class="head-acts" role="group" aria-label="${esc(tr('Contact and site'))}">
            ${phoneOf(pco, src) ? `<a class="ph-act" href="tel:${esc(phoneOf(pco, src).replace(/[^\d+]/g, ''))}"><span class="ph-ico">${PI.phone}</span><span class="ph-lab">${tr('Call now')}</span></a>` : ''}
            ${p.location ? `<a class="ph-act" href="https://www.google.com/maps/search/?api=1&amp;query=${encodeURIComponent(p.location)}" target="_blank" rel="noopener"><span class="ph-ico">${PI.map}</span><span class="ph-lab">${tr('Directions')}</span></a>` : ''}
            <label class="ph-act head-photo"><span class="ph-ico">${PI.camera}</span><span class="ph-lab">${tr('Photo')}</span><input type="file" accept="image/*" capture="environment" multiple data-site-photo class="visually-hidden"></label>
            ${['delivery', 'installation', 'handover', 'completed'].includes(p.stage) ? `<a class="ph-act" href="#/handover/${esc(p.id)}" data-handover title="${esc(tr('Handover record'))}"><span class="ph-ico">${PI.handover}</span><span class="ph-lab">${tr('Handover')}</span></a>` : ''}
            <details class="ph-more" data-ph-more><summary class="ph-act" aria-label="${esc(tr('More actions'))}"><span class="ph-ico">${PI.more}</span><span class="ph-lab">${tr('More')}</span></summary>
              <div class="ph-menu"><button type="button" data-watch="${watching ? '' : '1'}" aria-pressed="${watching}">${PI.people}<span>${esc(tr(watching ? 'Stop following this project' : 'Follow this project'))}</span></button><p class="note ph-watch-n">${esc(watchersLine)}</p><hr class="ph-sep">${[['stage', 'Move stage', PI.stage], ['waiting', 'Waiting on', ICON.clock], ['dates', 'Dates & bookings', PI.calendar], ['internal', 'Commercial', PI.cost], ['doc', 'Share a document', PI.file], ['payment', 'Payment schedule', PI.money]].map(([k, v, i]) => `<button type="button" data-more-act="${k}">${i}<span>${esc(tr(v))}</span></button>`).join('')}<a href="#/calendar">${PI.calendar}<span>${esc(tr('Open the calendar'))}</span></a><hr class="ph-sep"><button type="button" data-life="duplicate">${PI.file}<span>${esc(tr('Duplicate project'))}</span></button><button type="button" data-life="merge">${PI.next}<span>${esc(tr('Merge into another project'))}</span></button><button type="button" data-life="archive">${ICON.clock}<span>${esc(tr(p.archived_at ? 'Restore from the archive' : 'Archive project'))}</span></button><button type="button" data-life="delete" class="is-danger">${ICON.close}<span>${esc(tr('Delete project'))}</span></button></div></details>
          </div>
          ${suggested ? `<button type="button" class="btn ph-next" data-next-stage="${esc(suggested)}"><span>${esc(tr('Next stage: {stage}', { stage: tr(stage(suggested).staffLabel || stage(suggested).label) }))}</span>${PI.next}</button>` : ''}
        </div>
      </div>
      ${headFacts(p, d, costs.margin, staff, wait, owners, user)}
      <div class="quick-bar" role="toolbar" aria-label="${tr('Quick actions')}">${QUICK.map(([k, v]) => `<button type="button" class="qa" data-quick="${k}">${QUICK_ICON[k] || ''}<span>${esc(tr(v).replace(/^\+\s*/, ''))}</span></button>`).join('')}</div>
      <div class="crm-grid">
        <div class="crm-main">
          ${phone ? tasksFold : ''}
          ${queue.incomplete || !notices ? `<p class="callout tone-danger" role="alert">${esc(tr('The waiting list may be incomplete.'))}</p>` : ''}${waitStrip}${untoldHtml(untold)}${nowCard(p, 'staff', 'staff', null, answerBox(d))}
          <details class="ctl fold ph-stages" data-fold="stages" ${openFolds.has('stages') ? 'open' : ''}><summary class="panel-h">${tr('Project pipeline')}</summary>${pipeline(p, d.events, 'staff')}</details>
          <div class="tabs" role="tablist">${TABS.map(([tid, label]) => `<button type="button" role="tab" id="tab-${tid}" aria-selected="${tid === activeTab}" aria-controls="panel-${tid}" data-tab="${tid}">${tabLabel(tid, label)}${tid === 'changes' && c.pendingChanges ? ` <span class="dot-you" aria-label="${tr('action needed')}"></span>` : ''}</button>`).join('')}</div>
          <div class="tabpanel" role="tabpanel" id="panel-${activeTab}" aria-labelledby="tab-${activeTab}">${panel}</div>
        </div>
        <aside class="crm-side">
          <form class="ctl" data-stage novalidate>
            <h2 class="panel-h">${tr('Move stage')}</h2>
            <div class="field"><label for="ctl-stage">${tr('New stage')}</label><select id="ctl-stage" name="stage" required><option value="">${tr('Choose the new stage…')}</option>${ALL_STAGES.filter((s) => s.id !== p.stage).map((s) => `<option value="${s.id}">${esc(tr(s.staffLabel || s.label))}${s.id === suggested ? ` ${tr('(next)')}` : ''}</option>`).join('')}</select><span class="hint">${tr('Current:')} ${esc(tr(stage(p.stage).staffLabel || stage(p.stage).label))}</span></div>
            <div class="field" data-when="closed" hidden><label for="ctl-lost-why">${tr('Why it was lost')}</label><input id="ctl-lost-why" name="lost_reason" maxlength="500" value="${esc(d.internal?.lost_reason || '')}" placeholder="${esc(tr('e.g. price, lead time, went with the builder'))}"></div>
      <div class="field" data-when="on_hold" hidden><label for="ctl-back">${tr('Come back to it on')}</label><input id="ctl-back" name="back_on" type="date"><span class="hint">${tr('A task for that day, so the project is not forgotten.')}</span></div>
            <div class="field"><label for="ctl-note">${tr('Note to client')}</label><textarea id="ctl-note" name="note" rows="2" placeholder="${tr('e.g. Quotation Q1 is in Documents.')}"></textarea></div>
            <div class="field"><label for="ctl-next">${tr('Next step for the client (optional)')}</label><input id="ctl-next" name="next_step" maxlength="300" value="" aria-describedby="ctl-next-hint"><span class="hint" id="ctl-next-hint" data-next-hint>${tr('Written to the client, in their language. Blank = the client sees the text of the new stage. Tasks for the team go in Tasks, not here.')}</span></div>
            <div class="field"><label for="ctl-due">${tr('Next update by')}</label><input id="ctl-due" name="due" type="date" value="${p.due_at ? esc(new Date(p.due_at).toISOString().slice(0, 10)) : ''}"><span class="hint">${tr('Kept as it is unless you change it; blank = no date.')}</span></div>
            <label class="consent"><input type="checkbox" id="ctl-visible" name="visible"> <span>${tr('Show the stage update in the client’s history')}</span></label>
            <p class="hint" data-stage-preview>${tr('The stage and next step are visible in the portal. The note stays internal.')}</p>
            <p class="hint" data-stage-tasks></p>
            <button class="btn btn-sm" type="submit">${tr('Update stage')}</button>
          </form>

          ${fold('waiting', `${tr('Waiting on')}${wait.waiting_on ? ` <span class="tag tag-wait">${esc(tr(WAITING[wait.waiting_on]))}</span>` : ''}`, `<form class="fold-body" data-waiting novalidate>
            <div class="field"><label for="w-on">${tr('Who has the ball')}</label><select id="w-on" name="waiting_on"><option value="">${tr('Nobody: our move')}</option>${Object.entries(WAITING).map(([k, v]) => `<option value="${k}" ${wait.waiting_on === k ? 'selected' : ''}>${esc(tr(v))}</option>`).join('')}</select></div>
            <div class="field"><label for="w-note">${tr('What for')}</label><input id="w-note" name="waiting_note" maxlength="300" enterkeyhint="next" value="${esc(wait.waiting_note || '')}" placeholder="${esc(tr('e.g. Production date from the factory'))}"></div>
            <div class="field"><label for="w-chase">${tr('Chase on')}</label><input id="w-chase" name="chase_on" type="date" value="${esc(wait.chase_on || '')}"><span class="hint">${tr('It shows in Today and My work on that day.')}</span></div>
            <button class="btn btn-sm btn-ghost" type="submit">${tr('Save')}</button></form>`, !!wait.waiting_on)}

          ${fold('companies', `${tr('People & companies')} ${(pco?.links?.length || 0) + (pco?.people?.length || 0) ? `<span class="tag">${(pco?.links?.length || 0) + (pco?.people?.length || 0)}</span>` : ''}`, `<div class="fold-body">${projectCompaniesBox(pco)}</div>`)}
          ${phone ? '' : tasksFold}

          ${fold('dates', `${tr('Dates & bookings')} ${bookings.length ? `<span class="tag">${bookings.length}</span>` : ''}`, `<div class="fold-body">
            <form data-dates>
              <p class="hint">${tr('For the team: the portal shows no dates. Give them to the client by email or phone.')}</p>
              <div class="field-row">
                <div class="field"><label for="ctl-sur">${tr('Survey')}</label><input id="ctl-sur" name="survey" type="date" value="${p.survey_at ? p.survey_at.slice(0, 10) : ''}"></div>
                <div class="field"><label for="ctl-del">${tr('Delivery')}</label><input id="ctl-del" name="delivery" type="date" value="${p.delivery_at ? p.delivery_at.slice(0, 10) : ''}"></div>
                <div class="field"><label for="ctl-ins">${tr('Fitting')}</label><input id="ctl-ins" name="install" type="date" value="${p.install_at ? p.install_at.slice(0, 10) : ''}"></div>
              </div>
              <button class="btn btn-sm btn-ghost" type="submit">${tr('Save the dates')}</button>
            </form>
            <h3 class="panel-h">${tr('Team calendar')}</h3>
            ${bookings.length ? `<ul class="task-list">${bookings.map((b) => `<li class="task" data-booking="${esc(b.id)}"><span><strong>${esc(tr(BOOKING_KINDS[b.kind] || b.kind))}</strong> · ${esc(fmtDay(b.starts_on))}${b.ends_on !== b.starts_on ? ` – ${esc(fmtDay(b.ends_on))}` : ''}<span class="note">${esc([coName(b.crew_company_id), staff.find((s) => s.id === b.staff_id)?.full_name, b.note].filter(Boolean).join(' · '))}</span></span><button type="button" class="q-icon" data-booking-del aria-label="${esc(tr('Remove booking'))}" title="${esc(tr('Remove booking'))}">×</button></li>`).join('')}</ul>` : `<p class="hint">${tr('Nothing booked yet.')}</p>`}
            <form class="task-form" data-booking-add novalidate>
              <div class="field-row">
                <div class="field"><label for="bk-kind">${tr('What')}</label><select id="bk-kind" name="kind">${Object.entries(BOOKING_KINDS).map(([k, v]) => `<option value="${k}" ${k === (['production', 'delivery', 'installation'].includes(p.stage) ? 'install' : 'survey') ? 'selected' : ''}>${esc(tr(v))}</option>`).join('')}</select></div>
                <div class="field"><label for="bk-staff">${tr('Who from the team')}</label><select id="bk-staff" name="staff_id"><option value="">—</option>${staff.map((s) => `<option value="${esc(s.id)}" ${s.id === (p.assignee_id || user.id) ? 'selected' : ''}>${esc(s.full_name)}</option>`).join('')}</select></div>
              </div>
              <div class="field-row">
                <div class="field"><label for="bk-start">${tr('From')}</label><input id="bk-start" name="starts_on" type="date" value="${workdays(2)}"></div>
                <div class="field"><label for="bk-end">${tr('To')}</label><input id="bk-end" name="ends_on" type="date" value="${workdays(2)}"></div>
              </div>
              ${linker({ id: 'bk-crew', label: t('Crew or subcontractor', 'Ekipa lub podwykonawca'), kinds: ['company'], name: 'crew', create: 'company:contractor', placeholder: tr('Type the company (optional)') })}
              <div class="field"><label for="bk-note">${tr('Note')}</label><input id="bk-note" name="note" maxlength="500" enterkeyhint="done" placeholder="${esc(tr('e.g. 2 fitters, crane at 8:00'))}"></div>
              <label class="consent"><input type="checkbox" name="client_date"> <span>${tr('Also set it as the date on the project')}</span></label>
              <button class="btn btn-sm" type="submit">${tr('Add to the calendar')}</button>
            </form>
            <a class="note" href="#/calendar">${tr('Open the calendar')}</a></div>`)}

          ${ownFields.length ? fold('fields', `${tr('Our fields')} <span class="tag">${tr('staff only')}</span>`, `<div class="fold-body" data-own-fields>${projectFieldsBox(ownFields, wait.custom || {})}<p class="hint"><a href="#/automations">${tr('Change the fields')}</a></p></div>`) : ''}
          ${fold('internal', `${tr('Commercial')} <span class="tag">${tr('staff only')}</span>`, `<form class="fold-body" data-internal>
            <div class="field-row">
              <div class="field"><label for="ctl-val">${tr('Value (£)')}</label><input id="ctl-val" name="value_gbp" type="number" inputmode="decimal" min="0" step="100" value="${esc(d.internal?.value_gbp ?? '')}"></div>
              <div class="field"><label for="ctl-prob">${tr('Probability (%)')}</label><input id="ctl-prob" name="probability" type="number" inputmode="numeric" min="0" max="100" step="5" value="${esc(d.internal?.probability ?? '')}"></div>
            </div>
            <div class="field-row">
              <div class="field"><label for="ctl-src">${tr('Source')}</label><select id="ctl-src" name="source"><option value="">${tr('Not set')}</option>${Object.entries(SOURCES).filter(([k]) => k !== 'unknown').map(([k, v]) => `<option value="${k}" ${d.internal?.source === k ? 'selected' : ''}>${esc(tr(v))}</option>`).join('')}</select></div>
              <div class="field"><label for="ctl-camp">${tr('Campaign or referrer')}</label><input id="ctl-camp" name="campaign" maxlength="120" value="${esc(d.internal?.campaign || '')}"></div>
            </div>
            ${p.stage === 'closed' ? `<div class="field"><label for="ctl-lost">${tr('Why it was lost')}</label><input id="ctl-lost" name="lost_reason" maxlength="500" value="${esc(d.internal?.lost_reason || '')}" placeholder="${esc(tr('e.g. price, lead time, went with the builder'))}"></div>` : ''}
            <div class="field"><label for="ctl-notes">${tr('Notes')}</label><textarea id="ctl-notes" name="notes" rows="3">${esc(d.internal?.notes || '')}</textarea></div>
            <button class="btn btn-sm btn-ghost" type="submit">${tr('Save')}</button>
          </form>`)}

          ${fold('doc', tr('Share a document'), `<form class="fold-body" data-doc data-upload-project="${esc(id)}" novalidate>
            <div class="field"><label for="ctl-file">${tr('File')}</label><input id="ctl-file" name="file" type="file" required aria-describedby="ctl-file-h"><span class="hint" id="ctl-file-h">${tr('Up to 50 MB a file. For email, 10 MB in all is the safe size.')}</span></div>
            <div class="field-row">
              <div class="field"><label for="ctl-kind">${tr('Type')}</label><select id="ctl-kind" name="kind">${Object.entries(DOC_KINDS).filter(([k]) => k !== 'client_upload').map(([k, v]) => `<option value="${k}" ${k === 'other' ? 'selected' : ''}>${esc(tr(v))}</option>`).join('')}</select></div>
              <div class="field"><label for="ctl-ver">${tr('Version')}</label><input id="ctl-ver" name="version" placeholder="Q1 / Rev A"></div>
            </div>
            <div class="field"><label for="ctl-title">${tr('Title')}</label><input id="ctl-title" name="title" placeholder="${tr('Defaults to file name')}"></div>
            <div class="field"><label for="ctl-amt">${tr('Estimate amount (£)')}</label><input id="ctl-amt" name="amount" type="number" inputmode="decimal" min="0" step="1" placeholder="${tr('For quotations')}"></div>
            <label class="consent"><input type="checkbox" name="approval"> <span>${tr('Needs the client’s approval')}</span></label>
            <label class="consent"><input type="checkbox" name="visible"> <span>${tr('Visible to client')}</span></label>
            <p class="hint" data-approval-hint hidden role="status">${tr('The client can approve this file once it is visible to them.')}</p>
            <button class="btn btn-sm" type="submit">${tr('Upload')}</button>
          </form>`)}

          ${fold('payment', `${tr('Payment schedule')}${(d.payments || []).length ? ` <span class="tag">${(d.payments || []).length}</span>` : ''}`, `${payWarn(d)}${(d.payments || []).length ? `<ul class="pay-mini" aria-label="${esc(tr('Instalments'))}">${(d.payments || []).map((x) => `<li data-pay="${esc(x.id)}"><span>${esc(tr(x.label))}</span><strong>${esc(fmtMoney(x.amount))}</strong><span class="note">${x.paid_at ? esc(tr('Paid {date}', { date: fmtDate(x.paid_at) })) : `<label>${tr('Due')} <input type="date" data-pay-due value="${x.due_date ? esc(String(x.due_date).slice(0, 10)) : ''}"></label> <button type="button" class="q-link" data-pay-del>${tr('Delete')}</button>`}</span></li>`).join('')}</ul><p class="hint">${tr('Mark a payment as received in Overview.')}</p>` : `<p class="hint">${tr('No instalments yet: sending a quotation adds them, or add one here.')}</p>`}<form class="fold-body" data-payment novalidate>
            <div class="field"><label for="pay-label">${tr('Stage')}</label><input id="pay-label" name="label" maxlength="120" enterkeyhint="next" placeholder="${tr('e.g. Deposit')}" required></div>
            <div class="field-row">
              <div class="field"><label for="pay-amt">${tr('Amount (£)')}</label><input id="pay-amt" name="amount" type="number" inputmode="decimal" min="0" step="1" required></div>
              <div class="field"><label for="pay-due">${tr('Due')}</label><input id="pay-due" name="due" type="date"></div>
            </div>
            <button class="btn btn-sm" type="submit">${tr('Add payment')}</button>
          </form>`)}

          ${src ? fold('enquiry', tr('Source enquiry'), `<div class="fold-body enq-src">
            <p class="note">${esc(fmtDate(src.created_at))} · ${esc(tr(REQ_TOPICS[src.topic] || src.topic || ''))}${src.ref ? ` · ${esc(src.ref)}` : ''}</p>
            ${src.message ? `<p class="enq-msg">${esc(src.message)}</p>` : ''}
            ${src.files?.length || src.files_link ? `<p class="enq-files">${(src.files || []).map((f) => `<button type="button" class="btn btn-sm btn-ghost" data-req-file="${esc(f)}">${esc(f.split('/').pop())}</button>`).join(' ')}${src.files_link ? ` <a href="${esc(src.files_link)}" target="_blank" rel="noopener noreferrer">${tr('Link to larger files')}</a>` : ''}</p>` : ''}
            <a class="note" href="#/enquiries/${esc(src.id)}">${tr('Open the enquiry')}</a></div>`) : ''}
        </aside>
      </div>
    </div>`;

  if (previousUpload?.dataset.uploadProject === id) $('[data-doc]', app).replaceWith(previousUpload);
  const redraw = () => projectView(app, id, ctx);
  // The tab bar scrolls sideways on a phone: keep the open tab in view (sideways only, the page stays put).
  const tabBar = $('.tabs', app), onTab = $('[role="tab"][aria-selected="true"]', app);
  if (tabBar && onTab && tabBar.scrollWidth > tabBar.clientWidth) { const a = tabBar.getBoundingClientRect(), b = onTab.getBoundingClientRect(); tabBar.scrollLeft += b.left - a.left - (a.width - b.width) / 2; }
  d.contactNames = [crmClient(pco)?.name, ...(pco?.people || []).map((x) => x.person?.full_name)].filter(Boolean); // who may have answered, when nobody has an account
  bindDetail(app, d, (tab) => { activeTab = tab; redraw(); });
  if (activeTab === 'money') bindCosts(app, id);
  if (activeTab === 'openings') bindOpenings(app, id, d.openings || [], d.project);
  bindTasks(app, user);
  for (const old of drafts) {
    const field = document.getElementById(old.id);
    if (!field || !app.contains(field)) continue;
    if (field.type === 'checkbox') field.checked = old.checked;
    else field.value = old.value;
    field.dispatchEvent(new Event('change', { bubbles: true }));
  }
  bindProjectCompanies(app, id);
  if (activeTab === 'mail') bindMail(app, id);
  // Opened from a client's message: the answer is to the client, so the box is set to that and in sight.
  const [path, query] = location.hash.split('?'), params = new URLSearchParams(query);
  const reply = activeTab === 'messages' && params.get('reply') === '1';
  // Consume the link after loading succeeds, keeping any other query parameters intact.
  if (params.get('tab') === activeTab || reply) {
    if (params.get('tab') === activeTab) params.delete('tab');
    if (reply) params.delete('reply');
    history.replaceState(history.state, '', path + (params.size ? `?${params}` : ''));
  }
  if (reply) {
    const r = $('.composer-mode input[value="client"]', app); if (r && !r.checked) { r.checked = true; r.dispatchEvent(new Event('change', { bubbles: true })); }
    const box = $('#msg-body', app); box?.scrollIntoView({ block: 'center' }); box?.focus({ preventScroll: true });
  }
  bindLinkers(app);
  bindReqFiles();
  $$('[data-feed]', app).forEach((b) => b.addEventListener('click', () => { feedFilter = b.dataset.feed; redraw(); }));
  // An email in the feed opens that email in its conversation in Email (mail client, agent B).
  $$('[data-feed-mail]', app).forEach((li) => li.addEventListener('click', (e) => { if (e.target.closest('a, button')) return; location.hash = `#/mail/${encodeURIComponent(li.dataset.feedMail)}`; }));
  $('[data-new-quote]', app)?.addEventListener('click', async (e) => {
    const b = e.currentTarget; if (b.disabled) return; b.disabled = true;
    try { location.hash = `#/quotes/${await newQuoteFor(d, crmClient(pco))}`; } catch (err) { b.disabled = false; toast(tr(err.message)); }
  });
  $$('[data-fold]', app).forEach((el) => el.addEventListener('toggle', () => { if (el.open) openFolds.add(el.dataset.fold); else openFolds.delete(el.dataset.fold); }));

  // Quick actions: each opens the place where that thing is done and puts the cursor in it.
  const openFold = (key, sel) => { const f = $(`[data-fold="${key}"]`, app); if (f) { f.open = true; openFolds.add(key); } const el = sel && $(sel, app); el?.scrollIntoView({ block: 'center', behavior: 'smooth' }); el?.focus({ preventScroll: true }); };
  // CRM UI 3 — E: key → [fold, form, title, first field]. On a phone the form opens as a sheet over the card, with its
  // save button on the bottom edge; on a computer the fold opens on the side as before.
  const PLACES = { stage: [null, '[data-stage]', 'Move stage', '#ctl-stage'], task: ['tasks', '[data-task-add]', 'New task', '#tk-p-title'], call: ['tasks', '[data-task-log]', 'Log a conversation', '#tk-p-note'],
    booking: ['dates', '[data-booking-add]', 'Add to the calendar', '#bk-start'], dates: ['dates', '[data-dates]', 'Dates & bookings', '#ctl-del'], waiting: ['waiting', '[data-waiting]', 'Waiting on', '#w-on'],
    internal: ['internal', '[data-internal]', 'Commercial', '#ctl-val'], doc: ['doc', '[data-doc]', 'Share a document', '#ctl-file'], payment: ['payment', '[data-payment]', 'Payment schedule', '#pay-label'], cost: [null, '[data-cost-add]', 'Add supplier quote', '#cost-sup'] };
  const openPlace = (k) => {
    const [fk, sel, title, first] = PLACES[k];
    if (fk) { const f = $(`[data-fold="${fk}"]`, app); if (f) { f.open = true; openFolds.add(fk); } }
    if (openSheet($(sel, app), { title: tr(title), key: k, focus: first })) return;
    if (fk) { openFold(fk, first); return; }
    $(sel, app)?.scrollIntoView({ block: 'start', behavior: 'smooth' }); $(first, app)?.focus({ preventScroll: true });
  };
  const toTab = async (tab, after) => { activeTab = tab; await redraw(); if (current() && activeTab === tab) after?.(); };
  const QUICK_DO = {
    note: () => toTab('messages', () => { const r = $('.composer-mode input[value="internal"]', app); if (r && !r.checked) { r.checked = true; r.dispatchEvent(new Event('change', { bubbles: true })); } $('#msg-body', app)?.focus(); $('#msg-body', app)?.scrollIntoView({ block: 'center' }); }),
    task: () => openPlace('task'), call: () => openPlace('call'), doc: () => openPlace('doc'),
    booking: () => openPlace('booking'), person: () => openFold('companies', '#pp-person'),
    mail: () => toTab('mail', () => $('[data-mail-new]', app)?.click()),
    cost: () => toTab('money', () => openPlace('cost')),
  };
  $$('[data-quick]', app).forEach((b) => b.addEventListener('click', () => QUICK_DO[b.dataset.quick]?.()));
  $('[data-next-add]', app)?.addEventListener('click', () => QUICK_DO.task?.());
  // The "More" menu in the header: each item opens its panel on the side and closes the menu; Escape or a tap
  // elsewhere closes it too.
  const more = $('[data-ph-more]', app);
  // The life of the project (0068, BP-K-50): duplicate, merge, archive / restore, delete (empty projects only).
  $('[data-watch]', app)?.addEventListener('click', async (e) => {
    const on = !!e.currentTarget.dataset.watch; more && (more.open = false);
    try { await store.watchProject(id, on); toast(tr(on ? 'You follow this project: what the client does reaches you too.' : 'You no longer follow this project.'), { tone: 'ok' }); } catch (err) { toast(tr(err.message), { tone: 'error' }); }
  });
  $$('[data-life]', app).forEach((b) => b.addEventListener('click', async () => {
    // Only the page on screen acts (BP-R4-06: a project made a moment ago showed the previous one's contents).
    if (!b.isConnected || (location.hash.match(/^#\/p\/([^/?]+)/) || [])[1] !== d.project.id) return;
    more && (more.open = false);
    const k = b.dataset.life, p = d.project, hash = location.hash;
    try {
      if (k === 'archive') { await store.archiveProject(p.id, !p.archived_at); toast(tr(p.archived_at ? 'Back on the board.' : 'Archived: off the board, still found by the search.'), { tone: 'ok', undo: () => store.archiveProject(p.id, !!p.archived_at) }); return; }
      if (k === 'duplicate') {
        // What goes with the copy is chosen (BP-R3-28); emails, documents and payments received stay with the original.
        const yes = [['1', tr('Yes')], ['', tr('No')]];
        const openT = (tasks || []).filter((t) => !t.done_at), unpaid = (d.payments || []).filter((x) => !x.paid_at);
        const choice = await askText(tr('Duplicate {ref}?', { ref: p.ref }), [], { text: false, note: tr('The copy takes the openings. Emails, documents and payments received stay with this project.'), choices: [
          { name: 'people', label: tr('People and companies'), value: '1', options: yes },
          ...(openT.length ? [{ name: 'tasks', label: tr('Open tasks ({n})', { n: openT.length }), value: '', options: yes }] : []),
          ...(unpaid.length ? [{ name: 'pays', label: tr('Unpaid instalments ({n})', { n: unpaid.length }), value: '', options: yes }] : []),
        ] });
        if (!choice) return;
        const nid = await store.createProject({ name: `${p.name} (${tr('copy')})`, location: p.location || '', brief: noImport(p.brief), systems: p.systems || [] }, (d.openings || []).map((o) => ({ ref: o.ref, system: o.system, material: o.material, width_mm: o.width_mm, height_mm: o.height_mm, config: o.config, glazing: o.glazing, qty: o.qty, notes: o.notes })), []);
        await store.updateProject(nid, { assignee_id: p.assignee_id || user.id }).catch(() => {});
        const took = [tr('the openings')];
        if (choice.people) { for (const x of pco?.people || []) await store.linkPerson?.(nid, x.person.id, x.role, x.is_main).catch(() => {}); for (const x of pco?.links || []) await store.linkCompany?.(nid, x.company.id, x.role).catch(() => {}); took.push(tr('people and companies')); }
        if (choice.tasks) { for (const t of openT) await store.addTask({ title: t.title, kind: t.kind, note: t.note || '', due_on: t.due_on || null, assignee_id: t.assignee_id || null, project_id: nid }).catch(() => {}); took.push(tr('open tasks')); }
        if (choice.pays) { for (const x of unpaid) await store.addPayment(nid, { label: x.label, amount: x.amount, due_date: x.due_date || null }).catch(() => {}); took.push(tr('unpaid instalments')); }
        toast(tr('Copy made, with {what}.', { what: took.join(', ') }), { tone: 'ok' }); location.hash = `#/p/${nid}`; return;
      }
      if (k === 'merge') {
        const all = (await store.listProjects()).filter((x) => x.id !== p.id && !x.archived_at);
        const ref = (await askText(tr('Merge {ref} into which project? Type its reference (e.g. BP-2026-0027).', { ref: p.ref }), all.map((x) => `${x.ref} · ${x.name}`))) || '';
        const into = all.find((x) => x.ref.toUpperCase() === ref.trim().split(/\s/)[0].toUpperCase());
        if (!into) { if (ref) toast(tr('No project with that reference.'), { tone: 'error' }); return; }
        // Say what moves before it moves (BP-R3-06), then show the project it went into at once.
        const held = store.projectFootprint ? await store.projectFootprint(p.id).catch(() => null) : null;
        const effect = [
          tr('Merge {from} into {into}?', { from: p.ref, into: into.ref }),
          held && (footprintText(held) || tr('Nothing on it yet.')),
          tr('It all moves to {ref}; {from} goes to the archive with a link to it.', { ref: into.ref, from: p.ref }),
          tr('The merged project can give clients and invitees from both projects access to its combined data in the portal.'),
        ].filter(Boolean).join('\n');
        if (!await confirmProjectChange(effect, null, hash)) return;
        await store.mergeProjects(p.id, into.id); location.hash = `#/p/${into.id}`; toast(tr('Merged into {ref}: emails, documents, tasks, payments and people moved; this one is archived.', { ref: into.ref }), { tone: 'ok' }); return;
      }
      if (k === 'delete') {
        // Only an empty project goes for good (BP-R3-04): what it holds is named, and archiving is offered instead.
        const held = store.projectFootprint ? await store.projectFootprint(p.id).catch(() => ({})) : {};
        const keep = { ...held }; delete keep.openings;
        if (Object.keys(keep).length) {
          const ok = await askText(tr('{ref} is not empty: {what}. Archive it instead?', { ref: p.ref, what: footprintText(keep) }), [], { text: false, note: tr('An archived project is off the board, still found by the search, and can be restored.') });
          if (ok) { await store.archiveProject(p.id, true); toast(tr('Archived: off the board, still found by the search.'), { tone: 'ok', undo: () => store.archiveProject(p.id, false) }); }
          return;
        }
        const typed = await askText(tr('Delete {ref} for good? Type the reference to confirm. A project with a quotation sent, a payment or emails is archived instead.', { ref: p.ref }));
        if (!typed || location.hash !== hash) return;
        if (typed.toUpperCase() === p.ref.toUpperCase() && !await confirmProjectChange(tr('If clients have access to {ref}, deleting it will remove the project from their portal.', { ref: p.ref }), null, hash)) return;
        await store.deleteProject(p.id, typed); toast(tr('Project deleted.'), { tone: 'ok' }); location.hash = '#/board';
      }
    } catch (err) { toast(tr(err.message), { tone: 'error' }); }
  }));
  // Renaming (BP-R4-42): the history keeps the old name, the portal and the search show the new one.
  $('[data-rename]', app)?.addEventListener('click', async () => {
    const p = d.project, hash = location.hash;
    const name = await askText(tr('New name for {ref}', { ref: p.ref }), [p.name], { note: tr('The client sees the new name in the portal. The history keeps the old one.') });
    if (!name || name === p.name) return;
    if (name.length > 200) { toast(tr('Keep the name under 200 characters.'), { tone: 'error' }); return; }
    const effect = (value) => tr('The client will see the project name “{name}” in the portal.', { name: value });
    const undo = async () => {
      if (!await confirmProjectChange(effect(p.name))) return;
      try { if (await store.updateProject(p.id, { name: p.name }) !== null) toast(tr('Undone.'), { tone: 'ok' }); }
      catch (err) { toast(tr(err.message), { tone: 'error' }); }
    };
    try {
      if (!await confirmProjectChange(effect(name), null, hash)) return;
      if (await store.updateProject(p.id, { name }) === null) return;
      toast(tr('Renamed.'), { tone: 'ok', undo });
    } catch (err) { toast(tr(err.message), { tone: 'error' }); }
  });
  // Documents (BP-K-16/55/45): who sees it, delete with a way back, withdraw a quotation with a reason.
  $$('[data-doc-vis]', app).forEach((c) => c.addEventListener('change', async (event) => {
    event.stopPropagation();
    delete c.dataset.dirty;
    const doc = d.documents.find((item) => item.id === c.dataset.docVis);
    if (!doc) return;
    const visible = c.checked, hash = location.hash;
    c.disabled = true; c.checked = doc.visible_to_client;
    try {
      const effect = tr(visible ? 'The client will be able to open “{title}” in the portal.' : 'The client will lose access to “{title}” in the portal.', { title: doc.title });
      if (!await confirmProjectChange(effect, c)) return;
      const latest = (await store.getProject(id)).documents.find((item) => item.id === doc.id);
      if (location.hash !== hash) return;
      if (!latest || latest.title !== doc.title) throw new Error('Document status changed. Refresh the project.');
      if (latest.visible_to_client !== visible) await store.updateDocument(doc.id, { visible_to_client: visible });
      c.checked = visible;
      toast(tr(visible ? 'The client sees this document now.' : 'Hidden from the client.'), { tone: 'ok' });
    } catch (err) { toast(tr(err.message), { tone: 'error' }); }
    finally { c.disabled = false; }
  }));
  $$('[data-restore-doc]', app).forEach((b) => b.addEventListener('click', async () => {
    b.disabled = true;
    try {
      await store.restoreDocument(bin.find((item) => item.id === b.dataset.restoreDoc));
      toast(tr('Document restored for the team only.'), { tone: 'ok' });
    } catch (e) { b.disabled = false; toast(tr(e.message), { tone: 'error' }); }
  }));
  $$('[data-doc-del]', app).forEach((b) => b.addEventListener('click', async () => {
    const doc = d.documents.find((item) => item.id === b.dataset.docDel);
    if (!doc || (doc.visible_to_client && !await confirmProjectChange(tr('Deleting “{title}” will remove it from the client portal. Restoring it will make it available to the team only.', { title: doc.title }), b))) return;
    await softDelete(b.closest('.doc'), tr('Document deleted.'), () => store.deleteDocument(doc.id), async () => {
      const item = (await store.documentBin(id)).find((x) => x.id === doc.id);
      if (!item) throw new Error('Document status changed. Refresh the project.');
      await store.restoreDocument(item);
    });
  }));
  $$('[data-doc-withdraw]', app).forEach((b) => b.addEventListener('click', async () => {
    // What happens to the project and its unpaid instalments is asked with the reason (BP-R3-08).
    const p = d.project, unpaid = (d.payments || []).filter((x) => !x.paid_at), hash = location.hash;
    const doc = d.documents.find((item) => item.id === b.dataset.docWithdraw);
    if (!doc) return;
    const otherPending = (d.documents || []).some((x) => x.kind === 'quote' && x.approval === 'pending' && !x.superseded_at && x.id !== b.dataset.docWithdraw);
    const choices = [];
    if (['quote_issued', 'accepted'].includes(p.stage) && !otherPending) choices.push({ name: 'back', label: tr('The project goes to'), value: 'in_review', options: [['in_review', tr(stage('in_review').label)], ['clarification', tr(stage('clarification').label)], ['on_hold', tr(stage('on_hold').label)], ['closed', tr(stage('closed').label)], ['', tr('Stays at {stage}', { stage: tr(stage(p.stage).label) })]] });
    if (unpaid.length) choices.push({ name: 'unpaid', label: tr('Unpaid instalments ({n})', { n: unpaid.length }), value: 'keep', options: [['keep', tr('Keep them')], ['delete', tr('Delete them')]] });
    const useOffer = store.withdrawQuoteOffer && choices.length;
    const a = await askText(tr('Why is this quotation withdrawn? The client no longer sees it as waiting for acceptance.'), [], useOffer ? { choices } : {});
    const why = typeof a === 'string' ? a : a?.text;
    if (!why || location.hash !== hash) return;
    const back = useOffer ? a.back || null : null, remove = useOffer && a.unpaid === 'delete';
    const effect = [
      doc.visible_to_client && tr('The client portal will show “{title}” as withdrawn. The reason remains with the team.', { title: doc.title }),
      back && tr('The project stage shown to the client will change to {stage}.', { stage: stageLabel(back, audienceOf(p.owner)) }),
      remove && tr('{n} unpaid instalments will be removed from the client’s payment schedule.', { n: unpaid.length }),
    ].filter(Boolean).join('\n');
    try {
      if (effect && !await confirmProjectChange(effect, null, hash)) return;
      const latest = await store.getProject(id);
      if (location.hash !== hash) return;
      const quote = latest.documents.find((item) => item.id === doc.id);
      const latestUnpaid = (latest.payments || []).filter((x) => !x.paid_at);
      if (!quote || quote.title !== doc.title || quote.visible_to_client !== doc.visible_to_client || quote.superseded_at !== doc.superseded_at || quote.approval !== doc.approval) {
        throw new Error('Document status changed. Refresh the project.');
      }
      if ((back && latest.project.stage !== p.stage) || (remove && (latestUnpaid.length !== unpaid.length || unpaid.some((x) => !latestUnpaid.some((item) => item.id === x.id))))) {
        throw new Error('The project changed while you were reviewing. Check the latest details and try again.');
      }
      if (useOffer) await store.withdrawQuoteOffer(doc.id, why, back, remove ? 'delete' : 'keep');
      else await store.withdrawQuoteDoc(doc.id, why);
      toast(tr('Quotation withdrawn.'), { tone: 'ok' });
    } catch (err) { toast(tr(err.message), { tone: 'error' }); }
  }));
  $$('[data-more-act]', app).forEach((b) => b.addEventListener('click', () => {
    more.open = false; const k = b.dataset.moreAct;
    openPlace(k);
  }));
  if (more) {
    const shut = (e) => { if (!app.contains(more)) { document.removeEventListener('click', shut); return; } if (more.open && (!more.contains(e.target) || e.target === more)) more.open = false; };
    document.addEventListener('click', shut);
    more.addEventListener('keydown', (e) => { if (e.key === 'Escape' && more.open) { more.open = false; $('summary', more).focus(); } });
  }
  bindMentions($('#qn-body', app), staff); bindMentions($('#msg-body', app), staff);
  $$('textarea[name="body"], textarea[name="note"]', app).forEach((ta) => { if (ta.id) bindMentions(ta, staff); });
  bindProjectFields(app, id, wait.custom || {});
  $('[data-quick-note]', app)?.addEventListener('submit', async (e) => {
    e.preventDefault(); const f = e.currentTarget, body = f.body.value.trim();
    if (!body) return invalid(f.body, tr('Write the update first.'));
    const btn = $('button[type="submit"]', f); if (btn.disabled) return; btn.disabled = true;
    try {
      const note = await store.addMessage(id, body, true);
      f.body.value = ''; delete f.body.dataset.dirty;
      if (note === null) return;
      toast(tr('Note added. Only the team sees it.'), { tone: 'ok', undo: undoAddedNote(id, note) });
    } catch (err) { toast(tr(err.message), { tone: 'error' }); } finally { btn.disabled = false; }
  });
  $('[data-quick-note] textarea', app)?.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) e.currentTarget.form.requestSubmit(); });

  // The stage form: the next stage one tap away; the client is told only when ticked, and sees in advance what they
  // get; the stage's playbook tasks are named before they are made (0050).
  const sf = $('[data-stage]', app);
  // A team instruction typed where the client reads it (BP-K-01): "Call the client…", "Prepare the quotation.", "Zadzwoń do klienta…".
  const looksInternal = (t) => /\b(the client|client's|klient(a|owi|em)?)\b|^(call|ring|prepare|send|chase|check|decide|book|order|follow up|email|zadzwo|przygotuj|wyślij|sprawdź|zdecyduj|zamów|umów)/i.test(String(t || '').trim());
  const preview = () => {
    // The client's step starts blank at every move (BP-K-02): the stage's own text shows unless the team writes one.
    sf.next_step.placeholder = sf.stage.value ? stageText(sf.stage.value) : '';
    const nx = sf.next_step.value.trim(), hint = $('[data-next-hint]', sf);
    hint.classList.toggle('is-warn', looksInternal(nx));
    hint.textContent = looksInternal(nx) ? tr('This reads like a task for the team; the client would see it as their next step. Put it in Tasks instead.') : tr('Written to the client, in their language. Blank = the client sees the text of the new stage. Tasks for the team go in Tasks, not here.');
    return stagePreview(p, sf, { tasks, staff, user });
  };
  sf.stage.addEventListener('change', () => { stageDue(sf); preview(); });
  sf.visible.addEventListener('change', preview); sf.note.addEventListener('input', preview); sf.next_step.addEventListener('input', preview);
  $('[data-next-stage]', app)?.addEventListener('click', (e) => {
    sf.stage.value = e.currentTarget.dataset.nextStage; sf.stage.dispatchEvent(new Event('change', { bubbles: true })); // bubbles: marks it changed, so a live redraw keeps it
    if (openSheet(sf, { title: tr('Move stage'), key: 'stage', focus: '#ctl-stage' })) return; // a phone: the form comes up as a sheet
    sf.scrollIntoView({ block: 'start', behavior: 'smooth' }); sf.stage.focus({ preventScroll: true }); sf.classList.add('is-flash'); setTimeout(() => sf.classList.remove('is-flash'), 1200);
  });
  bindStageExtras(sf);
  sf.addEventListener('submit', async (e) => {
    e.preventDefault(); const f = e.currentTarget;
    if (!f.stage.value) return invalid(f.stage, tr('Choose the new stage first.'));
    if (lostMissing(f)) return invalid(f.lost_reason, tr('Say in a word why it was lost.'));
    const btn = $('button[type="submit"]', f); if (btn.disabled) return; btn.disabled = true;
    try {
      const said = await moveStage(p, f, { d, tasks });
      if (said) { closeSheet(); toast(said, { tone: 'ok' }); } else btn.disabled = false;
    } catch (err) { btn.disabled = false; toast(tr(err.message), { tone: 'error' }); }
  });
  // UX audit 27.11.2026: the date of the next update is set on its own, without moving the stage.
  $('[data-head-due]', app)?.addEventListener('change', async (e) => {
    try { await store.updateProject(id, { due_at: dateFromInput(e.target) }); toast(tr('Due date saved.')); } catch (err) { toast(tr(err.message), { tone: 'error' }); }
  });
  // Site photos from the phone camera: smaller copies, for the team only (shown to the client later, by choice).
  $('[data-site-photo]', app)?.addEventListener('change', async (e) => {
    const files = [...e.target.files]; if (!files.length) return;
    // Photos only (BP-R3-20: a .txt went in as a site photo); other files go to Documents.
    const notImg = files.find((f) => !/^image\//.test(f.type) && !/\.(jpe?g|png|webp|heic|heif|gif)$/i.test(f.name));
    if (notImg) { e.target.value = ''; toast(tr('{name} is not a photo: add other files under Documents.', { name: notImg.name }), { tone: 'error' }); return; }
    toast(tr('Uploading {n} photo(s)…', { n: files.length }));
    try {
      const small = await Promise.all(files.map(shrinkPhoto));
      await store.uploadFiles(id, small, { kind: 'survey', title: `${tr('Site photo')} ${fmtDay(new Date().toISOString())}`, visible: false });
      toast(tr('{n} photo(s) added for the team.', { n: files.length }), { tone: 'ok' });
    } catch (err) { toast(tr(err.message), { tone: 'error' }); }
  });
  const accountManagerEffect = (next) => {
    const name = staff.find((member) => member.id === next)?.full_name;
    return name ? tr('The client will see {name} as their project contact in the portal.', { name })
      : tr('The person assigned as the client’s project contact will be removed from the portal.');
  };
  $('[data-head-assignee]', app)?.addEventListener('change', async (e) => {
    const select = e.currentTarget, assignee = select.value || null;
    if (assignee === (p.assignee_id || null)) return;
    select.value = p.assignee_id || '';
    select.disabled = true;
    try {
      if (!await confirmProjectChange(accountManagerEffect(assignee), select)) return;
      if (await store.updateProject(id, { assignee_id: assignee }) === null) return;
      select.value = assignee || '';
      toast(tr('Account manager saved.'));
    } catch (err) { toast(tr(err.message), { tone: 'error' }); }
    finally { select.disabled = false; }
  });
  $('[data-head-my-owner]', app)?.addEventListener('click', async (e) => {
    const button = e.currentTarget;
    const join = button.dataset.headMyOwner === 'join';
    button.disabled = true;
    try {
      const currentManager = p.assignee_id || null;
      const next = join ? (owners.includes(currentManager) ? currentManager : owners[0] || user.id)
        : currentManager === user.id ? owners.find((owner) => owner !== user.id) || null : currentManager;
      if (next !== currentManager && !await confirmProjectChange(accountManagerEffect(next), button)) return;
      await store.setMyProjectOwnership(id, join);
    }
    catch (err) { toast(tr(err.message), { tone: 'error' }); }
    finally { button.disabled = false; }
  });
  bindUntold(app, untold, p, d.documents);
  $('[data-waiting]', app).addEventListener('submit', async (e) => {
    e.preventDefault(); const f = e.currentTarget, on = f.waiting_on.value || null;
    try {
      await store.updateInternal(id, { waiting_on: on, waiting_note: on ? f.waiting_note.value.trim() : '', chase_on: on ? f.chase_on.value || null : null, waiting_since: on ? (on === wait.waiting_on && wait.waiting_since ? wait.waiting_since : new Date().toISOString()) : null });
      closeSheet(); toast(tr(on ? 'Saved: waiting on {who}.' : 'Saved: our move.', { who: tr(WAITING[on] || '') }), { tone: 'ok' });
    } catch (err) { toast(tr(err.message), { tone: 'error' }); }
  });
  const uploadForm = $('[data-doc]', app);
  uploadForm.onchange = () => {
    $('[data-approval-hint]', uploadForm).hidden = !uploadForm.approval.checked || uploadForm.visible.checked;
  };
  uploadForm.onsubmit = async (e) => {
    e.preventDefault();
    const f = e.currentTarget, file = f.file.files[0], btn = $('button[type="submit"]', f);
    if (btn.disabled) return;
    if (!file) return invalid(f.file, tr('Choose the file first.'));
    if (file.size > 50e6) return invalid(f.file, tr('{name} is over 50 MB.', { name: file.name }));
    if (f.amount.validity.badInput || f.amount.validity.rangeUnderflow) return invalid(f.amount, tr('Enter the amount.'));
    const meta = { kind: f.kind.value, version: f.version.value.trim(), title: f.title.value.trim(), amount: f.amount.value, approval: f.approval.checked, visible: f.visible.checked };
    const fields = $$('input, select, button[type="submit"]', f);
    fields.forEach((field) => { field.disabled = true; });
    try {
      const effect = [
        meta.visible && tr('“{title}” will be available in the client portal and project members will receive a portal notification.', { title: meta.title || file.name }),
        meta.kind === 'quote' && Number(meta.amount) > 0 && tr('If the quotation advances the project, the new stage will also appear in the portal.'),
      ].filter(Boolean).join('\n');
      if (effect && !await confirmProjectChange(effect, f)) return;
      btn.textContent = tr('Uploading…');
      await store.uploadFiles(id, [file], meta);
      f.reset(); f.onchange();
      if (f.classList.contains('e-sheet')) closeSheet();
      toast(tr(meta.visible ? ((d.members || []).some((m) => m.user && m.user.role !== 'staff') ? 'Shared: the client sees it in the portal; no email has gone.' : 'Shared: the client will see it once they have an account.') : 'Added to Documents (team only).'), { tone: 'ok' });
    } catch (err) { delete f.dataset.saving; toast(tr(err.message), { tone: 'error' }); }
    finally { fields.forEach((field) => { field.disabled = false; }); btn.textContent = tr('Upload'); }
  };
  const iso = (v) => (v ? new Date(`${v}T09:00:00`).toISOString() : null);
  $('[data-dates]', app).addEventListener('submit', async (e) => {
    e.preventDefault(); const f = e.currentTarget;
    // The message says what really happened (BP-R4-03): nothing changed, saved for the team, or saved and the client told.
    try {
      const changed = await store.updateProject(id, { survey_at: iso(f.survey.value), delivery_at: iso(f.delivery.value), install_at: iso(f.install.value) });
      closeSheet();
      toast(tr(!changed || !changed.length ? 'No date changed.' : 'Dates saved. The portal does not show them: tell the client by email or phone.'), { tone: changed && changed.length ? 'ok' : '' });
    } catch (err) { toast(tr(err.message), { tone: 'error' }); }
  });
  const bf = $('[data-booking-add]', app);
  bf.starts_on.addEventListener('change', () => { if (!bf.ends_on.value || bf.ends_on.value < bf.starts_on.value) bf.ends_on.value = bf.starts_on.value; });
  bf.addEventListener('submit', async (e) => {
    e.preventDefault(); const f = e.currentTarget;
    if (!f.starts_on.value) return invalid(f.starts_on, tr('Choose the day.'));
    if (f.ends_on.value && f.ends_on.value < f.starts_on.value) return invalid(f.ends_on, tr('The end date cannot be before the start.'));
    const crew = picked(f, 'crew');
    try {
      await store.saveBooking({ project_id: id, kind: f.kind.value, starts_on: f.starts_on.value, ends_on: f.ends_on.value || f.starts_on.value, crew_company_id: crew?.id || null, staff_id: f.staff_id.value || null, note: f.note.value.trim() });
      if (crew && store.linkCompany) await store.linkCompany(id, crew.id, 'contractor').catch(() => {});
      // The client's date for a survey too (BP-R3-13: a survey visit never reached the portal).
      if (f.client_date.checked && ['delivery', 'install', 'survey'].includes(f.kind.value)) await store.updateProject(id, f.kind.value === 'delivery' ? { delivery_at: iso(f.starts_on.value) } : f.kind.value === 'survey' ? { survey_at: iso(f.starts_on.value) } : { install_at: iso(f.starts_on.value) });
      closeSheet(); toast(tr('Added to the calendar.'), { tone: 'ok' });
    } catch (err) { toast(tr(err.message), { tone: 'error' }); }
  });
  $$('[data-booking-del]', app).forEach((b) => b.addEventListener('click', async () => { const row = b.closest('[data-booking]'); softDelete(row, tr('Booking removed.'), () => store.deleteBooking(row.dataset.booking)); }));
  // Instalments: a due date, a delete (unpaid only), matching the schedule to the quotation (BP-K-24/43/56).
  const paymentAddEffect = (payment) => tr('The client’s portal payment schedule will show “{label}” for {amount}{due}.', {
    label: tr(payment.label), amount: fmtMoney(payment.amount),
    due: payment.due_date ? tr(', due {date}', { date: fmtDate(payment.due_date) }) : '',
  });
  $$('[data-pay-due]', app).forEach((inp) => inp.addEventListener('change', async () => {
    const x = d.payments.find((item) => item.id === inp.closest('[data-pay]').dataset.pay);
    if (!x) return;
    const before = String(x.due_date || '').slice(0, 10), selected = inp.value;
    inp.disabled = true;
    try {
      const due = dateFromInput(inp, '09:00:00');
      inp.value = before;
      if (before === selected) return;
      const effect = tr(due ? 'The client will see {date} as the due date for “{label}”.' : 'The due date for “{label}” will be removed from the client’s payment schedule.', { date: fmtDate(due), label: tr(x.label) });
      if (!await confirmProjectChange(effect, inp)) return;
      await store.updatePayment(x.id, { due_date: due });
      inp.value = selected;
      toast(tr('Saved.'), { tone: 'ok' });
    } catch (err) { inp.value = before; toast(tr(err.message), { tone: 'error' }); }
    finally { inp.disabled = false; }
  }));
  $$('[data-pay-del]', app).forEach((b) => b.addEventListener('click', async () => {
    // A way back for a few seconds (BP-R3-07): Undo puts the same instalment back, with its amount and due date.
    const x = d.payments.find((y) => y.id === b.closest('[data-pay]').dataset.pay);
    if (!x) return;
    const undo = async () => {
      if (!await confirmProjectChange(paymentAddEffect(x))) return;
      try { await store.addPayment(id, { label: x.label, amount: x.amount, due_date: x.due_date || null }); toast(tr('Undone.'), { tone: 'ok' }); }
      catch (err) { toast(tr(err.message), { tone: 'error' }); }
    };
    b.disabled = true;
    try {
      if (!await confirmProjectChange(tr('“{label}” for {amount} will be removed from the client’s payment schedule.', { label: tr(x.label), amount: fmtMoney(x.amount) }), b)) return;
      await store.deletePayment(x.id);
      toast(tr('Instalment deleted.'), { tone: 'ok', undo });
    } catch (err) { toast(tr(err.message), { tone: 'error' }); }
    finally { b.disabled = false; }
  }));
  $$('[data-pay-match]', app).forEach((pm) => pm.addEventListener('click', async (e) => {
    const target = Number(e.currentTarget.dataset.payMatch), pays = d.payments || [], paid = pays.filter((x) => x.paid_at).reduce((t, x) => t + Number(x.amount), 0);
    const open = pays.filter((x) => !x.paid_at), base = open.reduce((t, x) => t + Number(x.amount), 0), left = target - paid;
    if (!open.length || left < 0) { toast(tr('The paid instalments are already over the quotation: change it by hand.'), { tone: 'error' }); return; }
    if (base === left) return;
    pm.disabled = true;
    try {
      if (!await confirmProjectChange(tr('The client will see new amounts for {n} unpaid instalments, adding up to {amount}.', { n: open.length, amount: fmtMoney(left) }), pm)) return;
      let given = 0;
      for (const [i, x] of open.entries()) { const a = i === open.length - 1 ? Math.round(left - given) : Math.round(base ? (Number(x.amount) / base) * left : left / open.length); given += a; await store.updatePayment(x.id, { amount: a }); }
      toast(tr('The instalments now add up to the quotation.'), { tone: 'ok' });
    } catch (err) { toast(tr(err.message), { tone: 'error' }); }
    finally { pm.disabled = false; }
  }));
  $('[data-payment]', app).addEventListener('submit', async (e) => {
    e.preventDefault(); const f = e.currentTarget, btn = $('button[type="submit"]', f);
    if (btn.disabled) return;
    clearForm(f);
    if (!f.label.value.trim()) return invalid(f.label, tr('Name the instalment, e.g. Deposit.'));
    if (f.amount.value === '' || !(Number(f.amount.value) > 0)) return invalid(f.amount, tr('Enter the amount.'));
    btn.disabled = true;
    try {
      const payment = { label: f.label.value.trim(), amount: f.amount.value, due_date: dateFromInput(f.due, '09:00:00') };
      if (!await confirmProjectChange(paymentAddEffect(payment), f)) return;
      await store.addPayment(id, payment);
      f.reset(); closeSheet(); toast(tr('Payment added.'), { tone: 'ok' });
    } catch (err) { toast(tr(err.message), { tone: 'error' }); }
    finally { btn.disabled = false; }
  });
  $('[data-internal]', app).addEventListener('submit', async (e) => {
    e.preventDefault(); const f = e.currentTarget; clearForm(f);
    if (f.probability.value !== '' && !(Number(f.probability.value) >= 0 && Number(f.probability.value) <= 100)) return invalid(f.probability, tr('A percentage from 0 to 100.'));
    try { await store.updateInternal(id, { value_gbp: f.value_gbp.value === '' ? null : +f.value_gbp.value, probability: f.probability.value === '' ? null : +f.probability.value, notes: f.notes.value, source: f.source.value || null, campaign: f.campaign.value.trim(), ...(f.lost_reason ? { lost_reason: f.lost_reason.value.trim() } : {}) }); closeSheet(); toast(tr('Saved.'), { tone: 'ok' }); } catch (err) { toast(tr(err.message), { tone: 'error' }); }
  });
  if (again && PLACES[again] && (again !== 'cost' || activeTab === 'money')) openPlace(again);
}
