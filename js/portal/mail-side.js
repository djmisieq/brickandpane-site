// The panel beside an open conversation (10 rounds of the mail, round 2, 26.12.2026): what one had to leave Email for.
// With a project: stage and what is next, people, quotation, money, dates, documents, tasks, supplier orders, its other
// emails and team notes. Without one: who the sender is, and the one-click ways to put them where they belong. STAFF
// ONLY, like mail.js. Money, stages, tasks and orders are read and worded by the helpers of the project page.
// Beside the conversation where there is room; on a laptop it lies over the list, so the email stays readable; on a
// tablet a drawer, on a phone a sheet. The panel's own element moves from one drawing of the screen to the next, so what
// is typed in it, where it is scrolled to and what has the keyboard survive every refresh.
import { store } from './store.js';
import { esc, fmtDate, fmtDay, fmtMoney, fmtGBP, ago, stageBadge, stageLabel, docTitle, decisionLabels, DOC_KINDS, SYSTEMS, $, $$, toast } from './core.js';
import { tr } from './i18n.js';
import { ICON } from './icons.js';
import { invalid, confirmClientAction } from './flows.js';
import { money, paidLine, docFileName } from './ui.js';
import { nextMove, BOOKING_KINDS } from './project.js';
import { bookSheet, noteOf, titleOf } from './mail-follow.js';
import { sheet } from './mail-bulk.js';
import { undoing } from './mail-next.js';
import { taskTitle, taskLate, tickTask, nextWorkday, isoDay } from './tasks.js';
import { loadCosts, orderBadge, orderState, sentLine } from './costs.js';
import { loadProjectCompanies, KINDS as CO_KINDS, PERSON_ROLES } from './companies.js';
import { MI, OUR, fileBadge, isOffer } from './mail-compose.js';
import { bindMentions, sheetDrag, stageDialog } from './crm-quick.js';
import { best, candidates, theirs, domain, ownersOf, nextStage, projectFromMailHref, projectContactEffect } from './mail-crm.js';

const KEY = 'bp-mail-side', ROOM = 800; // the conversation needs about 490 px beside a panel of 300
const LIST = 320, FOLDERS = 192; // the list gives its spare width to the panel
const TIGHT = { list: 300, folders: 140, room: 770 }; // a laptop: all four columns, each a little narrower (css .is-tight)
let wanted = null; // beside the conversation: open until someone closes it (kept in this browser)
const isWanted = () => { if (wanted === null) { try { wanted = localStorage.getItem(KEY) !== 'closed'; } catch { wanted = true; } } return wanted; };
const want = (on) => { wanted = on; try { localStorage.setItem(KEY, on ? 'open' : 'closed'); } catch { /* private mode: for this page only */ } };
let shown = false; // over the list, as a drawer or a sheet: only when asked for
let cur = null; // the panel of the open conversation: { key, el, t, o, pid, at, focus, more }
let read = null, mode = 'beside', wrap = null, tight = false;

export const sideButton = (t) => (t.spam ? '' : `<button type="button" class="ms-btn" data-ms-toggle data-mx-key="i" aria-expanded="false" aria-controls="mail-side" title="${esc(tr('Project and people beside the email'))} (I)">${ico.panel}<span>${tr('Details')}</span></button>`);
const svg = (d) => `<svg class="ico" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ico = { panel: svg('<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M14.5 5v14M17 9h1.5M17 12h1.5"/>') };

// ---------- what is read, and when ----------
const cache = new Map(); // project → { at, stale, data }
store.onChange(() => { cache.forEach((c) => { c.stale = true; }); people = null; clearTimeout(refresh.t); refresh.t = setTimeout(refresh, 300); });
const refresh = () => { if (cur?.el.isConnected) load(cur, true); };
let people = null; // everybody we know: { people, companies, requests }
const known = () => { people ||= Promise.all([store.listPeople ? store.listPeople() : [], store.listCompanies ? store.listCompanies() : [], store.listRequests ? store.listRequests().catch(() => []) : []]).then(([p, c, r]) => ({ people: p, companies: c, requests: r })); people.catch(() => { people = null; }); return people; };

async function projectFacts(pid, c) {
  const [d, tasks, costs, pco, bookings] = await Promise.all([store.getProject(pid), store.listTasks({ projectId: pid, open: true }).catch(() => null), loadCosts(pid), loadProjectCompanies(pid), store.listBookings ? store.listBookings({ projectId: pid }).catch(() => []) : []]);
  // The number from the website's form, when nobody on the project has one (as the project page does).
  const phone = (pco?.people || []).some((x) => x.person?.phone) ? '' : (await known().catch(() => null))?.requests.find((r) => r.project_id === pid)?.phone || '';
  const f = { d, tasks, costs, pco, bookings, phone };
  // Who writes, when the project does not have them yet: found once, by the address.
  f.sender = c.addr && !peopleOf(f).some((x) => x.email.toLowerCase() === c.addr) ? await knownAs(c).catch(() => null) : null;
  return f;
}
// The person and the company behind an address.
async function knownAs(c) {
  const k = await known(), a = c.addr, dom = domain(a), low = (x) => String(x || '').toLowerCase(), at = (x) => low(x).split('@')[1] || '';
  const person = k.people.find((x) => low(x.email) === a) || null;
  const company = (person?.company_id && k.companies.find((x) => x.id === person.company_id)) || k.companies.find((x) => low(x.email) === a)
    || (dom && (k.companies.find((x) => at(x.email) === dom || low(x.website).replace(/^(https?:\/\/)?(www\.)?/, '').split('/')[0] === dom) || k.companies.find((x) => k.people.some((y) => y.company_id === x.id && at(y.email) === dom)))) || null;
  return { k, person, company, low };
}
async function senderFacts(c) {
  const a = c.addr, { k, person, company, low } = await knownAs(c);
  const [mine, co] = await Promise.all([person && store.personProjects ? store.personProjects(person.id).catch(() => []) : [], company ? store.getCompany(company.id).catch(() => null) : null]);
  return { person, company, requests: k.requests.filter((r) => low(r.email) === a && r.status !== 'spam'), ids: [...mine.map((x) => x.project.id), ...(co?.projects || []).map((x) => x.id), ...(co?.quotes || []).map((x) => x.project_id)].filter(Boolean) };
}
async function load(c, quiet = false) {
  const turn = (c.turn = (c.turn || 0) + 1), old = c.pid ? cache.get(c.pid) : c.who;
  if (old) { draw(c, old.data); if (!quiet && !old.stale && Date.now() - old.at < 60e3) return; }
  else wait(c);
  // J and K walk through the list: what is only passed by is not read.
  if (!quiet && !old) { await new Promise((go) => { setTimeout(go, 120); }); if (cur !== c || c.turn !== turn) return; }
  try {
    const data = c.pid ? await projectFacts(c.pid, c) : await senderFacts(c), kept = { at: Date.now(), stale: false, data };
    if (c.pid) cache.set(c.pid, kept); else c.who = kept;
    if (c.turn === turn) draw(c, data);
  } catch (err) {
    if (c.turn !== turn) return;
    if (old) { toast(tr('The panel could not be refreshed.'), { tone: 'error' }); return; }
    body(c).removeAttribute('aria-busy');
    put(c, 'head', `<div class="callout tone-danger" role="alert"><p>${esc(tr(err.message) || tr('Something went wrong. Please try again.'))}</p><button type="button" class="btn btn-sm" data-ms="again" data-k="again">${tr('Try again')}</button></div>`);
  }
}

// ---------- drawing ----------
const body = (c) => $('.ms-b', c.el);
// Only the part that changed is replaced, and the keyboard stays on the same button in it.
function put(c, name, html) {
  const el = $(`[data-s="${name}"]`, c.el); if (!el || el._html === html) return;
  const on = el.contains(document.activeElement) ? document.activeElement.dataset.k : null;
  el._html = html; el.innerHTML = html; el.hidden = !html;
  if (on) ($(`[data-k="${CSS.escape(on)}"]`, el) || $('button, a[href], input', el) || $('#ms-h', c.el))?.focus({ preventScroll: true });
}
function wait(c) {
  body(c).setAttribute('aria-busy', 'true');
  const line = (n) => '<span class="skel-b"></span>'.repeat(n);
  put(c, 'head', `<div class="ms-skel" aria-hidden="true">${line(3)}</div><div class="ms-skel" aria-hidden="true">${line(2)}</div><div class="ms-skel" aria-hidden="true">${line(3)}</div><p class="visually-hidden" role="status">${esc(tr('Loading…'))}</p>`);
}
const h = (title, extra = '') => `<div class="ms-h"><h3>${title}</h3>${extra}</div>`;
const btn = (act, key, icon, text, { say = '', cls = '', data = '' } = {}) => `<button type="button" class="ms-a${cls}" data-ms="${act}" data-k="${esc(`${act}-${key}`)}" ${data} ${say ? `aria-label="${esc(say)}" title="${esc(say)}"` : ''}>${icon}${text ? `<span>${text}</span>` : ''}</button>`;
// The first few, the rest on request; what is unfolded stays unfolded through a refresh.
const some = (c, key, list, n, one) => { const all = c.more.has(key) || list.length <= n + 1, l = all ? list : list.slice(0, n); return `<ul class="ms-l">${l.map(one).join('')}</ul>${all ? '' : `<button type="button" class="ms-more" data-ms="more" data-what="${key}" data-k="more-${key}">${esc(tr('Show {n} more', { n: list.length - n }))}</button>`}`; };
const tel = (n) => `<a class="ms-a" data-k="tel-${esc(n)}" href="tel:${esc(String(n).replace(/[^\d+]/g, ''))}">${ICON.phone}<span>${esc(n)}</span></a>`;
const today = () => isoDay(0);

function personRow(c, x) {
  return `<li class="ms-p"><p><strong>${esc(x.name || x.email)}</strong>${x.sub ? ` <span class="note">${esc(x.sub)}</span>` : ''}${x.email && c.t.ms.some((m) => theirs(m).includes(x.email.toLowerCase())) ? ` <span class="ms-tag">${tr('in this conversation')}</span>` : ''}</p>
    ${x.phone || x.email ? `<div class="ms-acts">${x.phone ? tel(x.phone) : ''}${x.email ? btn('write', x.email, ICON.mail, tr('Write'), { say: tr('Write to {who}', { who: x.email }), data: `data-to="${esc(x.email)}"` }) : ''}</div>` : `<p class="note">${tr('No phone or email yet.')}</p>`}</li>`;
}
function peopleOf(f) {
  const out = [], add = (x) => { const e = String(x.email || '').toLowerCase(), was = out.find((y) => (e && y.email.toLowerCase() === e) || (!e && y.name === x.name)); if (was) { was.phone ||= x.phone || ''; return; } if (x.name || x.email) out.push({ name: '', phone: '', sub: '', ...x, email: x.email || '' }); };
  const cos = new Map((f.pco?.links || []).map((l) => [l.company.id, l.company]));
  [...(f.pco?.people || [])].sort((a, b) => !!b.is_main - !!a.is_main).forEach(({ person: p, role, is_main }) => add({ name: p.full_name, email: p.email, phone: p.phone, sub: [is_main ? tr('Main contact') : role && role !== 'contact' ? tr(PERSON_ROLES[role] || role) : '', cos.get(p.company_id)?.name].filter(Boolean).join(' · ') }));
  [f.d.project.owner, ...(f.d.members || []).map((m) => m.user)].filter((u) => u && u.role !== 'staff').forEach((u) => add({ name: u.full_name, email: u.email, sub: [u.company, tr('portal account')].filter(Boolean).join(' · ') }));
  (f.d.invites || []).forEach((i) => add({ name: '', email: i.email, sub: tr('invited to the portal') }));
  (f.pco?.links || []).filter((l) => l.role === 'client' && (l.company.phone || l.company.email)).forEach((l) => add({ name: l.company.name, email: l.company.email, phone: l.company.phone, sub: tr('Company') }));
  if (f.phone && out[0] && !out.some((x) => x.phone)) out[0].phone = f.phone;
  return out;
}
// A client's prices never go to a supplier by a slip of one click.
const attach = (c, d, text = '') => (c.supplier && d.kind === 'quote' ? '' : btn('attach', d.id, MI.clip, text, { say: text ? `${text}: ${docTitle(d.title)}` : tr('Reply with {name} attached', { name: docTitle(d.title) }), cls: text ? ' is-main' : '', data: `data-doc="${esc(d.id)}"` }));
const docRow = (c, d) => `<li class="ms-doc"><button type="button" class="ms-doc-n" data-ms="open" data-doc="${esc(d.id)}" data-k="name-${esc(d.id)}">${fileBadge({ name: docFileName(d) })}<span><strong>${esc(docTitle(d.title))}</strong><span class="note">${esc([d.version, tr(d.kind === 'client_upload' ? 'From the client' : DOC_KINDS[d.kind] || 'Document'), fmtDate(d.created_at)].filter(Boolean).join(' · '))}</span></span></button>${attach(c, d)}</li>`;

function drawProject(c, f) {
  const { d } = f, p = d.project, t = c.t, o = c.o, open = f.tasks ? [...f.tasks].sort((a, b) => String(a.due_on || '9999').localeCompare(String(b.due_on || '9999'))) : null;
  const row = o.projects.find((x) => x.id === p.id) || p, owners = ownersOf(row, o.team), closed = ['completed', 'closed'].includes(p.stage), day = today();
  $('#ms-h', c.el).textContent = p.name;
  const fits = t.projects.length > 1 ? t.projects.map((id) => o.projects.find((x) => x.id === id)).filter(Boolean) : [];
  const to = nextStage(p);
  put(c, 'head', `${fits.length ? `<div class="ms-pick"><label for="ms-pick">${esc(tr('This conversation fits {n} projects. Shown here:', { n: fits.length }))}</label><select id="ms-pick" data-ms-pick data-k="pick">${fits.map((x) => `<option value="${esc(x.id)}" ${x.id === p.id ? 'selected' : ''}>${esc(`${x.ref} · ${x.name}`)}</option>`).join('')}</select></div>` : ''}
    <p class="ms-ref"><a href="${projectFromMailHref(p.id, t.id)}" data-k="project">${esc(p.ref)}</a>${p.location ? ` · ${esc(p.location)}` : ''}</p>
    <p class="ms-stage">${stageBadge(p.stage, 'staff')}${to ? btn('next', 'x', ICON.arrow, esc(tr('Next: {who}', { who: stageLabel(to.id, 'staff') }))) : ''}</p>
    ${closed ? '' : nextMove(open || [], d.internal, o.team)}
    <p class="note ms-own">${esc(owners.length ? tr('Looks after the project: {name}', { name: owners.map((u) => u.full_name).join(', ') }) : tr('Nobody looks after the project yet'))} ${change('owner', tr('Change who looks after the project'))}</p>`);

  const who = peopleOf(f);
  put(c, 'people', `${h(tr('People'))}${writer(c, f)}${who.length ? some(c, 'people', who, 1, (x) => personRow(c, x)) : f.sender ? '' : `<p class="note">${tr('Nobody from the client’s side yet.')} <a href="${projectFromMailHref(p.id, t.id)}" data-k="add-person">${tr('Add on the project')}</a></p>`}`);

  // The quotation in force, by the rule the composer attaches by (isOffer), and what is on the project's list of openings.
  const docs = (d.documents || []).filter((x) => !x.superseded_at && !x.withdrawn_reason).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
  const offer = docs.find(isOffer) || null, L = offer && decisionLabels('quote');
  const says = offer && ({ pending: `<span class="badge badge-you">${tr('Awaiting client')}</span>`, approved: `<span class="badge badge-ok">${tr(L.doneYes)}</span>`, changes_requested: `<span class="badge badge-warn">${tr(L.doneNo)}</span>` }[offer.approval] || '');
  const by = new Map(); (d.openings || []).forEach((x) => by.set(x.system, (by.get(x.system) || 0) + (Number(x.qty) || 0)));
  const openings = by.size ? `<details class="ms-open" data-ms-open ${c.more.has('openings') ? 'open' : ''}><summary data-k="openings">${esc([...by].map(([s, n]) => `${n} × ${tr(SYSTEMS[s] || s)}`).join(', '))}</summary><ul>${d.openings.map((x) => `<li><strong>${esc(x.ref)}</strong> ${esc(`${tr(SYSTEMS[x.system] || x.system)}, ${x.width_mm} × ${x.height_mm} mm${Number(x.qty) > 1 ? ` · ${x.qty} ×` : ''}`)}${x.notes ? `<span class="note">${esc(x.notes)}</span>` : ''}</li>`).join('')}</ul></details>` : '';
  put(c, 'offer', `${h(tr('Quotation in force'))}${offer ? `<div class="ms-offer"><p><strong>${esc(docTitle(offer.title))}</strong>${offer.version && !docTitle(offer.title).includes(offer.version) ? ` · ${esc(offer.version)}` : ''} ${says}</p><p class="ms-sum">${esc(money(offer.amount, offer.vat_rate))}</p><p class="note">${esc(tr('from {date}', { date: fmtDate(offer.created_at) }))}</p>
      <div class="ms-acts">${btn('open', offer.id, ICON.eye, tr('Open'), { say: tr('Open {name}', { name: docTitle(offer.title) }), data: `data-doc="${esc(offer.id)}"` })}${attach(c, offer, tr('Reply with it'))}</div></div>` : `<p class="note">${tr('No quotation on the project yet.')} <a href="${projectFromMailHref(p.id, t.id, 'money')}" data-k="quotes">${tr('Quotes and costs')}</a></p>`}${openings ? `<p class="ms-sub">${tr('Openings on the project')}</p>${openings}` : ''}`);

  const pays = d.payments || [], left = pays.filter((x) => !x.paid_at), nx = left[0], late = nx?.due_date && String(nx.due_date).slice(0, 10) < day;
  put(c, 'money', pays.length ? `${h(tr('Payments'))}<p><strong>${paidLine(pays)}</strong></p>${left.length ? `<p>${esc(tr('Still to be paid: {sum}', { sum: fmtGBP(left.reduce((n, x) => n + Number(x.amount), 0)) }))}</p><p class="note">${esc(`${tr('Next instalment')}: ${tr(nx.label)}, ${fmtMoney(nx.amount)}`)}${nx.due_date ? ` · ${late ? `<span class="ms-late">${esc(`${tr('Overdue')} ${fmtDay(nx.due_date)}`)}</span>` : esc(fmtDay(nx.due_date))}` : ''}</p>` : ''}` : '');

  // "When?" in one place: what is booked, and what suppliers have promised.
  const orders = (f.costs.costs || []).filter((x) => x.po_number), going = orders.filter((x) => orderState(x) !== 'delivered');
  const dates = [...(f.bookings || []).filter((b) => (b.ends_on || b.starts_on) >= day).map((b) => ({ id: b.id, at: b.starts_on, what: tr(BOOKING_KINDS[b.kind] || 'Other'), more: [o.team.find((u) => u.id === b.staff_id)?.full_name, b.note].filter(Boolean).join(' · ') }))];
  [['Survey', p.survey_at], ['Delivery', p.delivery_at], ['Fitting', p.install_at]].forEach(([l, v]) => { const at = String(v || '').slice(0, 10); if (at >= day && !dates.some((x) => x.at === at && x.what === tr(l))) dates.push({ at, what: tr(l) }); });
  going.filter((x) => x.eta).forEach((x) => dates.push({ at: x.eta, what: tr('Supplier promised: {po}', { po: x.po_number }), late: x.eta < day }));
  dates.sort((a, b) => a.at.localeCompare(b.at));
  put(c, 'dates', `${h(tr('Dates'), btn('book', 'add', ICON.plus, tr('Add')))}${dates.length ? some(c, 'dates', dates, 4, (x) => `<li class="ms-date"><strong${x.late ? ' class="ms-late"' : ''}>${esc(fmtDay(`${x.at}T12:00:00`))}</strong><span>${esc(x.what)}${x.more ? `<span class="note">${esc(x.more)}</span>` : ''}</span>${x.id ? btn('rebook', x.id, MI.pen, '', { say: tr('Change the booking: {what}, {date}', { what: x.what, date: fmtDay(`${x.at}T12:00:00`) }), data: `data-id="${esc(x.id)}"` }) : ''}</li>`) : `<p class="note">${tr('Nothing is booked yet.')}</p>`}`);

  // For a supplier the drawings come first; for a client the newest.
  const list = docs.filter((x) => x !== offer), first = (x) => (c.supplier ? !['drawing', 'survey'].includes(x.kind) + 2 * (x.kind === 'quote') : 0);
  list.sort((a, b) => first(a) - first(b));
  put(c, 'docs', `${h(tr('Documents'), `<a href="${projectFromMailHref(p.id, t.id, 'documents')}" data-k="docs">${tr('All')}</a>`)}${list.length ? some(c, 'docs', list, 4, (x) => docRow(c, x)) : `<p class="note">${tr(offer ? 'Nothing besides the quotation.' : 'No documents yet.')}</p>`}`);

  put(c, 'tasks', `${h(tr('Tasks'), btn('task', 'add', ICON.plus, tr('Add')))}${!open ? `<p class="note">${tr('Tasks are not available right now.')}</p>` : open.length ? some(c, 'tasks', open, 4, (x) => `<li class="ms-t${taskLate(x) ? ' is-late' : ''}" data-task="${esc(x.id)}"><label><input type="checkbox" data-task-done data-k="task-${esc(x.id)}" aria-label="${esc(tr('Done: {task}', { task: taskTitle(x) }))}"><span>${esc(taskTitle(x))}<span class="note">${esc([x.due_on ? (taskLate(x) ? tr('Overdue {date}', { date: fmtDay(x.due_on) }) : fmtDay(x.due_on)) : '', o.team.find((u) => u.id === x.assignee_id)?.full_name].filter(Boolean).join(' · '))}</span></span></label></li>`) : `<p class="note">${tr('No open tasks.')}</p>`}`);

  const asked = (f.costs.costs || []).filter((x) => x.status === 'requested');
  const state = (x) => (orderState(x) === 'placed' ? tr('It has not gone to the supplier yet.') : orderState(x) === 'sent' ? tr('Waiting for the supplier to confirm.') : x.eta ? tr(x.eta < day ? 'Promised for {date}, not here yet.' : 'Promised for {date}.', { date: fmtDay(`${x.eta}T12:00:00`) }) : tr('No delivery date from the supplier yet.'));
  put(c, 'orders', going.length || asked.length || (!f.costs.costs && c.supplier) ? `${h(tr('Supplier orders'), `<a href="${projectFromMailHref(p.id, t.id, 'money')}" data-k="orders">${tr('Open')}</a>`)}${!f.costs.costs ? `<p class="note">${tr('Orders are not available right now.')}</p>` : `<ul class="ms-l">${going.map((x) => `<li class="ms-o"><p><strong>${esc(x.po_number)}</strong> ${esc(x.supplier || '')} ${orderBadge(x)}</p><p>${esc(state(x))}</p><p class="note">${sentLine(x)}</p></li>`).join('')}${asked.map((x) => `<li class="ms-o"><p><strong>${esc(x.supplier || '')}</strong></p><p class="note">${esc(tr('Asked for a price on {date}, no price yet.', { date: fmtDate(x.requested_on || x.created_at) }))}</p></li>`).join('')}</ul>`}` : '');

  mails(c, o.others(p.id), tr('Other emails of the project'));
  const notes = (d.messages || []).filter((m) => m.internal).reverse();
  put(c, 'notes', `${h(tr('Team notes'), `<span class="note">${tr('Only the team sees them.')}</span>`)}${notes.length ? some(c, 'notes', notes, 2, (m) => `<li class="ms-n"><p>${esc(m.body)}</p><p class="note">${esc([m.author?.full_name, ago(m.created_at)].filter(Boolean).join(' · '))}</p></li>`) : ''}`);
}
const change = (act, say) => btn(act, 'change', MI.pen, '', { say, cls: ' is-pen' });
// The one who writes is not on the project: who they are, and one click to put them there.
function writer(c, f) {
  const s = f.sender; if (!s) return '';
  const { o, addr } = c, { person, company: co } = s, name = person?.full_name || c.name || addr, on = (f.pco?.links || []).some((l) => l.company.id === co?.id);
  const other = [...new Set(o.all.filter((x) => !x.spam && x.ms.some((m) => theirs(m).includes(addr))).flatMap((x) => x.projects))].filter((id) => id !== c.pid).map((id) => o.projects.find((x) => x.id === id)).filter((x) => x && !x.archived_at);
  const does = c.supplier ? (co && !on ? btn('join', 'co', ICON.companies, esc(tr('Add {company} as a supplier here', { company: co.name })), { cls: ' is-main' }) : '') : btn('join', 'x', MI.person, tr('Add to the project'), { cls: ' is-main', say: tr('Add to the project: {who}', { who: name }) });
  return `<div class="ms-new"><p><strong>${esc(name)}</strong> <span class="ms-tag">${tr('in this conversation')}</span></p><p class="ms-addr">${esc(addr)}</p>
    <p class="note">${esc([co ? `${co.name} (${tr(CO_KINDS[co.kind] || 'Other')})` : c.supplier ? tr('Supplier') : '', on && c.supplier ? tr('their company is on the project') : tr(person ? 'in our contacts, not on this project' : 'not in our contacts yet')].filter(Boolean).join(' · '))}</p>
    ${other.length ? `<p class="note">${tr('Also writes about:')} ${other.slice(0, 4).map((x) => `<a href="${projectFromMailHref(x.id, c.t.id)}" title="${esc(x.name)}" data-k="also-${esc(x.id)}">${esc(x.ref)}</a>`).join(', ')}</p>` : ''}
    ${does || (!c.contact && !c.supplier) ? `<div class="ms-acts">${does}${!c.contact && !c.supplier && !person ? btn('kind', 'supplier', '', tr('This is a supplier'), { data: 'data-kind="supplier"' }) : ''}</div>` : ''}</div>`;
}
const MOVE = { us: 'Waiting for us', client: 'Waiting for the client', supplier: 'Waiting for the supplier' };
const mails = (c, list, title) => put(c, 'mails', list.length ? `${h(title)}${some(c, 'mails', list, 3, (x) => `<li class="ms-m"><a href="#/mail/${esc(x.id)}" data-k="mail-${esc(x.id)}"><strong>${esc(x.subject || tr('(no subject)'))}</strong><span class="note">${esc([x.party, fmtDate(x.last.sent_at), x.snoozed ? tr('Put off until {date}', { date: fmtDay(x.snoozed) }) : x.closed ? tr('No reply needed') : MOVE[x.ball] ? tr(MOVE[x.ball]) : ''].filter(Boolean).join(' · '))}</span></a></li>`)}` : '');

function drawSender(c, f) {
  const { o, addr } = c, dom = domain(addr), contact = c.contact, per = f.person, co = f.company;
  const name = per?.full_name || c.name || addr, mine = o.all.filter((x) => x.id !== c.t.id && !x.spam);
  const same = mine.filter((x) => x.ms.some((m) => theirs(m).includes(addr))), near = dom ? mine.filter((x) => !same.includes(x) && x.ms.some((m) => theirs(m).some((a) => domain(a) === dom))) : [];
  const ids = [...new Set([...f.ids, contact?.project_id, ...f.requests.map((r) => r.project_id), ...same.flatMap((x) => x.projects)].filter(Boolean))], ps = ids.map((id) => o.projects.find((x) => x.id === id)).filter((x) => x && !x.archived_at);
  const asWhat = contact ? tr({ client: 'Client', supplier: 'Supplier', other: 'Other' }[contact.kind] || 'Other') : '';
  const isNew = !per && !co && !contact && !f.requests.length && !same.length && !ps.length;
  $('#ms-h', c.el).textContent = name;
  put(c, 'head', `<p class="ms-stage">${isNew ? `<span class="badge badge-us">${tr('New person')}</span>` : asWhat ? `<span class="badge">${esc(asWhat)}</span>` : `<span class="badge">${esc(tr(per || co ? 'In our contacts' : f.requests.length ? 'Sent an enquiry' : 'Wrote before'))}</span>`}${co ? ` <a href="#/company/${esc(co.id)}" data-k="company">${esc(co.name)}</a> <span class="note">${esc(tr(CO_KINDS[co.kind] || 'Other'))}</span>` : contact?.label && contact.label !== name ? ` <span class="note">${esc(contact.label)}</span>` : ''}</p>
    ${per?.job_title ? `<p class="note">${esc(per.job_title)}</p>` : ''}
    <div class="ms-acts">${per?.phone || co?.phone || f.requests[0]?.phone ? tel(per?.phone || co?.phone || f.requests[0].phone) : ''}<span class="ms-addr">${esc(addr)}</span></div>
    ${isNew ? `<p class="note">${esc(dom ? tr('Nobody from @{domain} has written here before.', { domain: dom }) : tr('This address has not written here before.'))}</p>` : ''}`);
  // The strip over the email offers a project to start, or the one that fits; then the other of the two stands here.
  // A sheet covers that strip, so on a phone the button is here as well.
  const guess = o.supplierish(addr), start = o.canStart && (mode === 'sheet' || !!best(candidates(c.t, o)));
  put(c, 'do', `${start || !contact || !per ? h(tr('Put them where they belong')) : ''}
    ${start ? `<div class="ms-acts">${btn('start', 'x', ICON.board, tr('Start a project'))}</div>` : ''}${!per ? `<div class="ms-acts">${btn('person', 'x', MI.person, tr(co ? 'Save as a contact at {company}' : 'Save as a contact', { company: esc(co?.name || '') }))}${!co && dom ? btn('company', 'x', ICON.companies, tr('With their company…')) : ''}</div>` : !co && dom ? `<div class="ms-acts">${btn('company', 'x', ICON.companies, tr('Add their company…'))}</div>` : ''}
    ${!contact && !guess && store.addMailContact ? `<p class="ms-sub" id="ms-kind">${tr('This is a')}</p><div class="ms-acts" role="group" aria-labelledby="ms-kind">${btn('kind', 'supplier', '', dom ? esc(tr('Supplier: everyone at @{domain}', { domain: dom })) : tr('Supplier'), { data: 'data-kind="supplier"' })}${btn('kind', 'client', '', tr('Client'), { data: 'data-kind="client"' })}${btn('kind', 'other', '', tr('Other'), { data: 'data-kind="other"' })}</div><p class="note">${tr('A supplier’s emails wait for them, not for the client, and start no project.')}</p>` : ''}`);
  put(c, 'projects', ps.length ? `${h(tr('Their projects'))}${some(c, 'projects', ps, 4, (x) => `<li class="ms-pr"><p><a href="${projectFromMailHref(x.id, c.t.id)}" data-k="p-${esc(x.id)}">${esc(x.ref)}</a> ${esc(x.name)}</p><p>${stageBadge(x.stage, 'staff')}</p>${btn('file', x.id, MI.pin, tr('File here'), { say: `${tr('File here')}: ${x.ref}`, data: `data-pid="${esc(x.id)}"` })}</li>`)}` : '');
  put(c, 'asked', f.requests.length ? `${h(tr('From the website’s form'))}<ul class="ms-l">${f.requests.slice(0, 3).map((r) => `<li class="ms-n"><p><a href="#/enquiries" data-k="r-${esc(r.id)}">${esc(r.ref || tr('Enquiry'))}</a> · ${esc(fmtDate(r.created_at))}</p>${r.message ? `<p class="note">${esc(String(r.message).slice(0, 200))}</p>` : ''}</li>`).join('')}</ul>` : '');
  mails(c, [...same, ...near], tr(same.length ? 'Their earlier emails' : 'Others from the same company'));
}
function draw(c, data) { body(c).removeAttribute('aria-busy'); (c.pid ? drawProject : drawSender)(c, data); tools(c); }
// The two small forms are there once and only shown and hidden, so a refresh never touches what is typed in them.
const tools = (c) => { const f = $('[data-ms-task]', c.el), n = $('[data-ms-note]', c.el); if (n) n.hidden = false; if (f) f.hidden = !c.adding; };

function build(c) {
  const el = document.createElement('aside'); el.className = 'ms'; el.id = 'mail-side'; el.setAttribute('aria-labelledby', 'ms-h');
  const part = (s) => `<section data-s="${s}" class="ms-s" hidden></section>`, t = c.t;
  const task = `<form class="ms-f" data-ms-task novalidate hidden>
      <label for="ms-task">${tr('What needs doing')}</label><input id="ms-task" name="title" maxlength="300" autocomplete="off" enterkeyhint="done" value="${esc(titleOf(t))}">
      <div class="ms-f2"><span><label for="ms-due">${tr('By')}</label><input id="ms-due" name="due_on" type="date" value="${nextWorkday()}"></span>
      <span><label for="ms-who">${tr('Who')}</label><select id="ms-who" name="assignee_id">${c.o.team.map((u) => `<option value="${esc(u.id)}" ${u.id === c.o.me?.id ? 'selected' : ''}>${esc(u.full_name || u.email)}</option>`).join('')}</select></span></div>
      <input type="hidden" name="note" value="${esc(noteOf(t))}">
      <div class="ms-acts"><button class="btn btn-sm" type="submit">${tr('Add task')}</button><button class="btn btn-sm btn-ghost" type="button" data-ms="notask">${tr('Cancel')}</button></div></form>`;
  const note = `<form class="ms-f" data-ms-note novalidate hidden><label class="visually-hidden" for="ms-note">${tr('Write a note for the team')}</label><textarea id="ms-note" name="body" rows="2" maxlength="8000" placeholder="${esc(tr('Write a note for the team… (@Name tells a colleague)'))}"></textarea><button class="btn btn-sm btn-ghost" type="submit">${tr('Add note')}</button></form>`;
  const order = !c.pid ? ['head', 'do', 'projects', 'asked', 'mails'] : c.supplier ? ['head', 'orders', 'docs', 'dates', 'tasks', 'people', 'offer', 'money', 'mails', 'notes'] : ['head', 'people', 'offer', 'dates', 'money', 'docs', 'tasks', 'orders', 'mails', 'notes'];
  el.innerHTML = `<header class="ms-head qd-head"><span class="qd-grip" aria-hidden="true"></span><h2 id="ms-h" tabindex="-1">${esc(c.pid ? tr('Project') : c.name || c.addr || tr('Sender'))}</h2><button type="button" class="qd-x" data-ms="close" aria-label="${esc(tr('Close the details'))}" title="${esc(tr('Close the details'))} (I)">${ICON.close}</button></header>
    <div class="ms-b">${order.map((s) => part(s) + (s === 'tasks' ? task : s === 'notes' ? note : '')).join('')}</div>`;
  c.el = el;
  const f = $('[data-ms-note] textarea', el); if (f) { bindMentions(f, c.o.team); f.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); f.form.requestSubmit(); } }); }
  bind(c);
}

// ---------- what a click does ----------
const failed = (err) => toast(tr(err.message), { tone: 'error' });
const undo = (run) => undoing()(run);
function bind(c) {
  const { el } = c;
  el.addEventListener('scroll', () => { if (el.isConnected) c.at = el.scrollTop; }, { passive: true });
  el.addEventListener('focusin', (e) => { c.focus = e.target; });
  // Taken off the screen by a refresh the panel loses the keyboard; only a person moving on makes it forget where it was.
  el.addEventListener('focusout', () => setTimeout(() => { if (el.isConnected && !el.contains(document.activeElement)) c.focus = null; }));
  el.addEventListener('keydown', (e) => { if (e.key === 'Escape' && mode !== 'beside' && !e.defaultPrevented) { e.preventDefault(); e.stopPropagation(); toggle(false); } });
  el.addEventListener('toggle', (e) => { if (e.target.matches('[data-ms-open]')) { if (e.target.open) c.more.add('openings'); else c.more.delete('openings'); const s = e.target.closest('[data-s]'); if (s) s._html = null; } }, true);
  el.addEventListener('change', async (e) => {
    if (e.target.matches('[data-task-done]')) { e.target.disabled = true; await tickTask(e.target); e.target.disabled = false; }
    if (e.target.matches('[data-ms-pick]')) { chosen.set(c.t.id, e.target.value); bindSide(read, c.t, c.o); $('#ms-pick', cur.el)?.focus({ preventScroll: true }); }
  });
  el.addEventListener('click', async (e) => {
    if (e.target.closest('a[href^="#"]') && mode === 'sheet') toggle(false, false);
    if (e.target.closest('[data-next-add]')) { adding(c, true); return; }
    const b = e.target.closest('[data-ms]'); if (!b || b.disabled) return;
    const { o, t } = c, facts = c.pid ? cache.get(c.pid)?.data : c.who?.data, doc = b.dataset.doc && facts?.d.documents.find((x) => x.id === b.dataset.doc);
    const away = () => { if (mode === 'sheet') toggle(false, false); };
    b.disabled = true;
    try {
      switch (b.dataset.ms) {
        case 'close': toggle(false); break;
        case 'again': await load(c); break;
        case 'more': c.more.add(b.dataset.what); { const s = b.closest('[data-s]'), n = $$('.ms-l>li', s).length; draw(c, facts); $$('.ms-l>li', s)[n]?.querySelector('a, button, input')?.focus({ preventScroll: true }); } break;
        case 'task': adding(c, !c.adding); break;
        case 'notask': adding(c, false); break;
        case 'open': { const { openViewer } = await import('./viewer.js'), l = facts.d.documents; openViewer(l.map((x) => ({ name: docFileName(x), size: x.size_bytes, load: () => store.documentBlob(x.id) })), Math.max(0, l.indexOf(doc))); break; }
        case 'attach': away(); await o.reply(c.pid, doc); break;
        case 'next': { const p = o.projects.find((x) => x.id === c.pid), to = p && nextStage(p); if (to) stageDialog(p, to.id, { ready: true }); break; }
        case 'owner': owner(c, b); break;
        case 'book': bookSheet(b, t, o, { p: o.projects.find((x) => x.id === c.pid) }); break;
        case 'rebook': { const x = facts.bookings.find((y) => y.id === b.dataset.id); if (x) bookSheet(b, t, o, { p: o.projects.find((y) => y.id === c.pid), b: x }); break; }
        case 'join': await join(c, facts); break;
        case 'company': company(c, b, facts); break;
        case 'write': away(); await o.write(b.dataset.to, c.pid); break;
        case 'start': away(); await o.start(); break;
        case 'file': away(); await o.file(o.projects.find((x) => x.id === b.dataset.pid)); break;
        case 'person': {
          const row = await store.savePerson({ full_name: c.name || c.addr, email: c.addr, company_id: facts.company?.id || null });
          toast(tr('{name} is in Companies and people.', { name: c.name || c.addr }), { tone: 'ok', undo: undo(() => store.deletePerson(row.id)) }); break;
        }
        case 'kind': {
          const kind = b.dataset.kind, dom = kind === 'supplier' && domain(c.addr), match = dom ? `@${dom}` : c.addr;
          const id = await store.addMailContact({ match, kind, label: (facts.company?.name || (dom ? '' : c.name) || '').slice(0, 120), project_id: null });
          toast(tr(kind === 'supplier' ? 'Marked as a supplier: {who}' : kind === 'client' ? 'Marked as a client: {who}' : 'Marked as other: {who}', { who: match }), { tone: 'ok', undo: undo(() => store.deleteMailContact(id)) });
          await o.again(); break;
        }
        default:
      }
    } catch (err) { failed(err); } finally { b.disabled = false; }
  });
  el.addEventListener('submit', async (e) => {
    e.preventDefault(); const f = e.target, b = $('[type="submit"]', f); if (b.disabled) return;
    const text = (f.title?.value ?? f.body.value).trim(), task = f.matches('[data-ms-task]');
    if (!text) { invalid(task ? f.elements.namedItem('title') : f.body, tr(task ? 'Write what needs doing.' : 'Write the note first.')); return; }
    b.disabled = true;
    try {
      if (!task) {
        const id = await store.addMessage(c.pid, text, true);
        f.body.value = '';
        f.body.dispatchEvent(new Event('input'));
        if (id) toast(tr('Note added. Only the team sees it.'), { tone: 'ok' });
        f.body.focus({ preventScroll: true });
        return;
      }
      const id = await store.addTask({ title: text, due_on: f.due_on.value || null, assignee_id: f.assignee_id.value || null, note: f.note.value, project_id: c.pid });
      adding(c, false);
      if (id) toast(tr('Task added.'), { tone: 'ok', undo: undo(() => store.deleteTask(id)) });
    } catch (err) { failed(err); } finally { b.disabled = false; }
  });
}
// Who looks after the project. With two people on it only the first changes here, and only for a third one: then Undo is
// exact. The second place each person takes and leaves for themselves, as on the project (0076).
function owner(c, from) {
  const { o } = c, p = o.projects.find((x) => x.id === c.pid); if (!p) return;
  const two = ownersOf(p, o.team).length > 1, was = p.assignee_id || null, can = o.team.filter((u) => u.id !== was && !(two && (p.owners || []).some((x) => x.id === u.id)));
  const meOn = ownersOf(p, o.team).some((u) => u.id === o.me?.id), self = !o.me || !was || !store.setMyProjectOwnership ? '' : !two && !meOn ? 'on' : two && meOn && was !== o.me.id ? 'off' : '';
  const line = (id, icon, text) => `<button type="button" class="mxp-o" data-own="${esc(id)}">${icon}<span>${esc(text)}</span></button>`;
  const d = sheet(tr('Who looks after {ref}', { ref: p.ref }), `${two ? `<p class="hint">${esc(tr('In place of {name}. The second person stays.', { name: o.team.find((u) => u.id === was)?.full_name || '' }))}</p>` : ''}${can.map((u) => line(u.id, MI.person, `${u.full_name || u.email}${u.id === o.me?.id ? ` (${tr('me')})` : ''}`)).join('')}${was && !two ? line('', MI.hide, tr('Nobody yet')) : ''}${can.length ? '' : `<p class="hint">${tr('There is nobody else to choose.')}</p>`}${self ? `<button type="button" class="mxp-o" data-own-me="${self === 'on' ? 1 : ''}">${self === 'on' ? ICON.plus : MI.hide}<span>${tr(self === 'on' ? 'I look after it too' : 'I no longer look after it')}</span></button>` : ''}`, from);
  $('[data-own-me]', d)?.addEventListener('click', async (e) => {
    const on = !!e.currentTarget.dataset.ownMe; d.close();
    try { await store.setMyProjectOwnership(p.id, on); toast(tr(on ? 'You look after {ref} now.' : 'You no longer look after {ref}.', { ref: p.ref }), { tone: 'ok', undo: undo(() => store.setMyProjectOwnership(p.id, !on)) }); } catch (err) { failed(err); }
  });
  $$('[data-own]', d).forEach((b) => b.addEventListener('click', async () => {
    if (b.disabled) return;
    const id = b.dataset.own || null, effect = projectContactEffect(p);
    b.disabled = true;
    try {
      if (!await confirmClientAction(effect) || !d.open) return;
      d.close();
      if (await store.updateProject(p.id, { assignee_id: id }) === null) return;
      const message = id ? tr(id === o.me?.id ? 'You look after {ref} now.' : '{name} looks after {ref} now and has been told.', { ref: p.ref, name: o.team.find((u) => u.id === id)?.full_name || '' }) : tr('Nobody looks after {ref} now.', { ref: p.ref });
      const show = () => toast(message, { tone: 'ok', undo: async () => {
        if (!await confirmClientAction(effect)) { show(); return; }
        await undo(() => store.updateProject(p.id, { assignee_id: was }))();
      } });
      show();
    } catch (err) { failed(err); } finally { b.disabled = false; }
  }));
  ($('[data-own], [data-own-me]', d) || $('[data-close]', d)).focus();
}
// The writer joins the project: a supplier as their company, anyone else as a person, saved to our contacts when new.
async function join(c, f) {
  const { person, company: co } = f.sender;
  if (c.supplier) { await store.linkCompany(c.pid, co.id, 'supplier'); toast(tr('{who} is on the project now.', { who: co.name }), { tone: 'ok', undo: undo(() => store.unlinkCompany(c.pid, co.id, 'supplier')) }); return; }
  const made = person ? null : await store.savePerson({ full_name: c.name || c.addr, email: c.addr, company_id: co?.id || null }), id = (person || made).id;
  try { await store.linkPerson(c.pid, id, 'contact', !(f.pco?.people || []).length); } catch (err) { if (made) await store.deletePerson(id).catch(() => {}); throw err; }
  toast(tr('{who} is on the project now.', { who: person?.full_name || c.name || c.addr }), { tone: 'ok', undo: undo(async () => { await store.unlinkPerson(c.pid, id); if (made) await store.deletePerson(id); }) });
}
// Their company, with its name written by a person: an address says only the domain.
function company(c, from, f) {
  const dom = domain(c.addr), guess = dom.split('.')[0], kind = c.contact?.kind === 'supplier' ? 'supplier' : 'other';
  const d = sheet(tr('Their company'), `<form class="mf-f" novalidate><label for="mf-co">${tr('Company name')}</label><input id="mf-co" name="company" maxlength="200" autocomplete="off" value="${esc(guess.charAt(0).toUpperCase() + guess.slice(1))}"><label for="mf-ck">${tr('Kind')}</label><select id="mf-ck" name="kind">${Object.entries(CO_KINDS).map(([k, l]) => `<option value="${k}" ${k === kind ? 'selected' : ''}>${esc(tr(l))}</option>`).join('')}</select><p class="hint">${esc(tr('Everyone from @{domain} is recognised by it.', { domain: dom }))}</p><button class="btn btn-sm" type="submit">${tr('Save')}</button></form>`, from, true), form = $('form', d);
  form.company.focus(); form.company.select();
  form.addEventListener('submit', async (e) => {
    e.preventDefault(); const b = $('[type="submit"]', form), name = form.company.value.trim(); if (b.disabled) return;
    if (!name) { invalid(form.company, tr('Write the name of the company.')); return; }
    b.disabled = true; let co = null;
    try {
      co = await store.saveCompany({ name, kind: form.kind.value, website: dom });
      const was = f.person, row = await store.savePerson(was ? { id: was.id, company_id: co.id } : { full_name: c.name || c.addr, email: c.addr, company_id: co.id });
      d.close(); toast(tr('{name} is in Companies and people.', { name }), { tone: 'ok', undo: undo(async () => { if (was) await store.savePerson({ id: was.id, company_id: was.company_id || null }); else await store.deletePerson(row.id); await store.deleteCompany(co.id); }) });
    } catch (err) { b.disabled = false; if (co) await store.deleteCompany(co.id).catch(() => {}); failed(err); }
  });
}
function adding(c, on) {
  c.adding = on; tools(c); const f = $('[data-ms-task]', c.el), i = $('#ms-task', c.el); if (!f) return;
  if (on) { f.scrollIntoView({ block: 'nearest' }); i.focus({ preventScroll: true }); i.select(); } else { f.reset(); $('[data-ms="task"]', c.el)?.focus({ preventScroll: true }); }
}

// ---------- where it is ----------
const isOpen = () => (mode === 'beside' ? isWanted() : shown);
function toggle(on = !isOpen(), focus = true) {
  if (mode === 'beside') want(on); else shown = on;
  place();
  if (on && mode !== 'beside') $('#ms-h', cur.el)?.focus({ preventScroll: true });
  if (!on && focus) $('[data-ms-toggle]', read)?.focus({ preventScroll: true });
}
const listOf = (frame) => $('.mx-col', frame) || $('.mx-list', frame); // the list with its header, where it has one
function where() {
  if (innerWidth < 768) return 'sheet';
  const frame = read.parentElement;
  tight = false;
  if (innerWidth >= 1240 && /auto|scroll/.test(getComputedStyle(read).overflowY)) {
    const all = frame.clientWidth; if (all - FOLDERS - LIST >= ROOM) return 'beside';
    tight = all - TIGHT.folders - TIGHT.list >= TIGHT.room; return tight ? 'beside' : 'over';
  }
  const list = listOf(frame), w = list?.getClientRects().length ? list.offsetWidth : 0;
  return read.offsetWidth + Math.max(0, w - LIST) >= ROOM ? 'beside' : w ? 'over' : 'sheet';
}
// The page under a sheet waits: neither the keyboard nor a screen reader goes there.
const still = (on) => { document.body.classList.toggle('ms-sheet', on); [...document.body.children].forEach((x) => { if (x !== wrap && !x.matches('.toast, .mx-cwrap, dialog, script')) x.inert = on; }); };
function place() {
  const c = cur; if (!c || !read?.isConnected) return;
  mode = where();
  const open = isOpen(), frame = read.parentElement, list = listOf(frame);
  frame.classList.toggle('has-side', open && mode === 'beside'); frame.classList.toggle('is-tight', open && mode === 'beside' && tight);
  // A reading pane that scrolls by itself: the panel is as tall as the pane, not as the window.
  frame.classList.toggle('is-pane', /auto|scroll/.test(getComputedStyle(read).overflowY));
  if (list) list.inert = open && mode === 'over';
  $('[data-ms-toggle]', read)?.setAttribute('aria-expanded', String(open));
  if (wrap && !(open && mode === 'sheet')) { still(false); wrap.remove(); wrap = null; }
  c.el.dataset.mode = mode;
  if (!open) { c.el.remove(); return; }
  if (mode === 'sheet') {
    if (!wrap) {
      wrap = document.createElement('div'); wrap.className = 'ms-wrap'; wrap.setAttribute('role', 'dialog'); wrap.setAttribute('aria-modal', 'true'); wrap.setAttribute('aria-labelledby', 'ms-h');
      wrap.innerHTML = '<div class="ms-bg"></div>'; wrap.firstChild.addEventListener('click', () => toggle(false)); document.body.append(wrap); still(true);
    }
    if (c.el.parentElement !== wrap) { $('.ms', wrap)?.remove(); wrap.append(c.el); if (!c.drag) { c.drag = true; c.el.close = () => toggle(false); sheetDrag(c.el); } }
  } else if (c.el.parentElement !== read) read.append(c.el);
  if (mode === 'sheet') c.el.style.cssText = ''; else fit();
  if (c.at && c.el.scrollTop !== c.at) c.el.scrollTop = c.at;
  if (c.focus && c.el.contains(c.focus) && document.activeElement === document.body) c.focus.focus({ preventScroll: true });
  if (!c.loaded) { c.loaded = true; load(c); } else if (cache.get(c.pid)?.stale || c.who?.stale) load(c, true);
}
// On a laptop: exactly over the list, down to the bottom of the window.
function fit() {
  if (!cur?.el.isConnected || !read?.isConnected || mode === 'sheet') return;
  if (mode === 'beside') { cur.el.style.cssText = `--ms-h:${read.clientHeight}px`; return; }
  const list = listOf(read.parentElement); if (!list) return;
  const r = list.getBoundingClientRect(), bar = (document.querySelector('.appbar')?.getBoundingClientRect().bottom || 0) + 8, top = Math.max(bar, r.top);
  cur.el.style.cssText = `left:${r.left}px;width:${r.width}px;top:${top}px;height:${Math.max(240, innerHeight - top - 16, Math.min(r.bottom, innerHeight) - top)}px`;
}
addEventListener('scroll', fit, { passive: true });
const seen = new ResizeObserver(() => requestAnimationFrame(() => { if (read?.isConnected && cur) { const was = tight; if (where() !== mode || was !== tight) place(); else fit(); } }));
const chosen = new Map(); // which of several fitting projects is shown, by conversation

// t: the open conversation (null: none). o: { projects, team, me, list, contacts, all, others(pid), canStart, start(), again(),
// file(project), reply(pid, doc), write(address, pid), supplierish(address) }.
export function bindSide(root, t, o) {
  seen.disconnect(); read = root;
  if (!t || t.spam) { cur?.el.remove(); cur = null; if (wrap) { still(false); wrap.remove(); wrap = null; } shown = shown && mode === 'over'; root.parentElement?.classList.remove('has-side', 'is-tight'); return; }
  const fits = t.projects.filter((id) => o.projects.some((p) => p.id === id));
  const pid = fits.length < 2 ? fits[0] || null : fits.includes(chosen.get(t.id)) ? chosen.get(t.id) : candidates(t, o).find((x) => fits.includes(x.p.id))?.p.id || fits[0];
  const from = t.sender || [...t.ms].reverse().find((m) => theirs(m).length) || t.last, addr = theirs(from)[0] || '', name = from.direction === 'in' && !OUR.test(from.from_addr) ? from.from_name || '' : '';
  const supplier = o.supplierish(addr), contact = o.contacts.find((x) => x.match === addr) || o.contacts.find((x) => x.match.startsWith('@') && addr.endsWith(x.match)) || null;
  const key = [t.id, pid || addr, supplier].join('|');
  if (cur?.key !== key) {
    const was = cur; cur = { key, t, o, pid, addr, name, supplier, contact, at: 0, focus: null, more: new Set(), adding: false };
    if (mode === 'sheet' && was && was.t.id !== t.id) shown = false; // the next conversation starts without the sheet over it
    was?.el.remove(); build(cur);
  } else { Object.assign(cur, { t, o, contact }); if (!pid && cur.who) draw(cur, cur.who.data); }
  $('[data-ms-toggle]', root)?.addEventListener('click', () => toggle());
  place(); seen.observe(root);
}
// Gone to another screen of the CRM: nothing of it may stay over the page.
addEventListener('hashchange', () => { if (!/^#\/mail(?![\w-])/.test(location.hash) && cur) { shown = false; if (wrap) { still(false); wrap.remove(); wrap = null; } cur.el.remove(); cur = null; } });
