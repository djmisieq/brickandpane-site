// The CRM strip over an open conversation (10 rounds of the mail, round 1, 26.12.2026): Project · Stage on the first
// line, Person · Status on the second, each changed in place. mail.js draws the conversation and hands over the facts;
// here are the strip, the suggested projects and what a click does. STAFF ONLY, like mail.js.
// Rules and a person's click only: a suggestion says why it is there and files nothing by itself.
import { store } from './store.js';
import { STAGES, ALL_STAGES, stage, stageLabel, stageTone, avatarTone, courtLabel, addWorkingDays, esc, fmtDate, fmtDay, $, $$, toast } from './core.js';
import { tr } from './i18n.js';
import { confirmClientAction } from './flows.js';
import { fold } from './linker.js';
import { ICON } from './icons.js';
import { MI } from './mail-compose.js';
import { stageDialog } from './crm-quick.js';
import { theirs, domain, ruleHtml, ruleWarning, saveRule } from './mail-rules.js';
import { wordFor, closedSay } from './mail-follow.js';
import { undoing } from './mail-next.js';
export { theirs, domain } from './mail-rules.js';

// ---------- which project is it about ----------
const DONE = ['completed', 'closed'];
// Words every other project has in its name: they name no site.
const COMMON = new Set('house home flat floor road street lane avenue drive close court gardens garden room place square rear front side corner loft kitchen extension london project window windows door doors slider sliders sliding bifold bifolds glazing glass frame frames roof lantern rooflight rooflights steel office offices building school project test demo with from west east north south upper lower ground first second third three four five seven eight site job quote quotation enquiry replacement refurbishment conversion renovation'.split(' '));
const own = (m) => m.manual_project || m.project_id || null;
const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Who writes about which project, from the emails already on the screen: address, company domain and name → projects.
const indexes = new WeakMap();
function index(list) {
  if (indexes.has(list)) return indexes.get(list);
  const ix = { addr: new Map(), domain: new Map(), name: new Map(), hay: new Map() };
  const put = (map, k, pid) => { if (k) map.set(k, (map.get(k) || new Set()).add(pid)); };
  list.forEach((m) => (m.projects || []).forEach((pid) => {
    theirs(m).forEach((a) => { put(ix.addr, a, pid); put(ix.domain, domain(a), pid); });
    if (m.direction === 'in' && !m.internal) put(ix.name, fold(m.from_name).trim(), pid);
    ix.hay.set(pid, (ix.hay.get(pid) || new Set()).add(theirs(m).join(' ')).add(m.direction === 'in' && !m.internal ? m.from_name || '' : ''));
  }));
  indexes.set(list, ix);
  return ix;
}
const siteWords = (p) => [...new Set(fold(`${p.name} ${p.location || ''}`).split(/[^\p{L}]+/u).filter((w) => w.length >= 4 && !COMMON.has(w)))];
const POSTCODE = /\b[a-z]{1,2}\d[a-z\d]? ?\d[a-z]{2}\b/i;
const compact = (text) => fold(text).replace(/[^a-z0-9]/g, '');
const refParts = (text) => compact(text).match(/^(?:bp)?(\d{4})(\d{1,9})$/);
function projectMatch(p, query) {
  const ref = refParts(p.ref), asked = refParts(query);
  if (ref && asked && ref[1] === asked[1] && Number(ref[2]) === Number(asked[2])) return 3;
  if (ref && /^\d+$/.test(query) && Number(ref[2]) === Number(query)) return 2;
  const postcode = p.location?.match(POSTCODE)?.[0];
  return postcode && compact(postcode) === compact(query) ? 1 : 0;
}
// What each project is looked for by; once per list of projects, however many conversations are asked about.
const sites = new WeakMap();
function sitesOf(projects) {
  if (sites.has(projects)) return sites.get(projects);
  const often = new Map(), all = projects.filter((p) => !p.archived_at).map((p) => ({ p, ref: fold(p.ref), words: siteWords(p), code: (String(p.location || '').match(POSTCODE) || [])[0] }));
  all.forEach((x) => x.words.forEach((w) => often.set(w, (often.get(w) || 0) + 1)));
  all.forEach((x) => { x.words = x.words.filter((w) => often.get(w) <= 3); });
  sites.set(projects, all);
  return all;
}
// The projects this conversation may belong to, the best first, each with the reasons in words.
export function candidates(t, { projects, list, contacts }) {
  const ix = index(list);
  const addrs = [...new Set(t.ms.flatMap(theirs))], domains = [...new Set(addrs.map(domain).filter(Boolean))], names = [...new Set(t.ms.filter((m) => m.direction === 'in' && !m.internal).map((m) => fold(m.from_name).trim()).filter((n) => n.includes(' ')))];
  const subject = fold(t.ms.map((m) => m.subject).join(' ')), text = fold(t.ms.map((m) => m.body_text).join(' ')), flat = (s) => s.replace(/\s+/g, '');
  const has = (hay, w) => hay.includes(w) && new RegExp(`(^|[^\\p{L}\\d])${escRe(w)}(?![\\p{L}\\d])`, 'u').test(hay);
  const letters = flat(subject + text), many = t.kind === 'supplier'; // who writes about many projects is no proof of one
  return sitesOf(projects).map(({ p, ref, words, code }) => {
    const why = [], add = (n, say) => why.push({ n, say });
    if (ref && has(subject, ref)) add(100, tr('reference in the subject')); else if (ref && has(text, ref)) add(60, tr('reference in the text'));
    if (words.some((w) => has(subject, w))) add(45, tr('names the site')); else if (code && letters.includes(flat(fold(code)))) add(45, tr('the site’s postcode')); else if (words.filter((w) => has(text, w)).length > 1) add(25, tr('names the site'));
    const client = p.owner && p.owner.role !== 'staff' ? p.owner : null;
    if (t.projects.includes(p.id) || (client?.email && addrs.includes(client.email.toLowerCase()))) add(40, tr(client?.email && addrs.includes(client.email.toLowerCase()) ? 'the project’s client' : 'address or site name on the project'));
    else if (addrs.some((a) => ix.addr.get(a)?.has(p.id))) add(many ? 20 : 50, tr('an earlier email with them is there'));
    else if (names.some((n) => ix.name.get(n)?.has(p.id) || fold(client?.full_name).trim() === n)) add(35, tr('the same name is on the project'));
    else { const d = domains.find((x) => ix.domain.get(x)?.has(p.id) || contacts.some((c) => c.project_id === p.id && c.match.endsWith(`@${x}`))); if (d) add(30, tr('the same company: @{domain}', { domain: d })); }
    return { p, why: why.sort((a, b) => b.n - a.n).map((x) => x.say), score: why.reduce((n, x) => n + x.n, 0) * (DONE.includes(p.stage) ? 0.6 : 1) };
  }).filter((x) => x.score >= 15).sort((a, b) => b.score - a.score || String(b.p.updated_at).localeCompare(String(a.p.updated_at)));
}
// One clear answer is offered on the strip itself; two equal ones are for the picker.
export const best = (cs) => (cs[0]?.score >= 40 && cs[0].score >= (cs[1]?.score || 0) + 20 ? cs[0] : null);
// The same for a whole list at once: t.sug is the project offered on the row and in the pile (mail-sort.js). When every
// email of a person that says something says the same project, the others of theirs are offered it too.
export function suggestAll(ts, o) {
  const by = new Map(), who = (t) => (t.kind !== 'supplier' && t.sender ? t.sender.from_addr.toLowerCase() : '');
  ts.forEach((t) => { t.sug = t.projects.length ? null : best(candidates(t, o)); if (t.sug && who(t)) by.set(who(t), (by.get(who(t)) || new Map()).set(t.sug.p.id, t.sug.p)); });
  ts.forEach((t) => { const one = !t.sug && !t.projects.length && by.get(who(t)); if (one?.size === 1) t.sug = { p: [...one.values()][0], why: [tr('another email of theirs is about it')], score: 40 }; });
}

// ---------- the strip ----------
const initials = (n) => esc(String(n || '').split(/\s+/).filter(Boolean).map((w) => w[0]).slice(0, 2).join('').toUpperCase() || '?');
const face = (u) => `<span class="avatar mc-av av-${avatarTone(u.id)}" aria-hidden="true">${initials(u.full_name)}</span>`;
const first = (u) => String(u?.full_name || u?.email || '').split(/\s+/)[0];
const chip = (key, icon, html, { cls = '', attrs = '', menu, label }) => `<details class="mc-c mc-${key}${cls}" data-mc="${key}" ${attrs}><summary class="mc-chip" ${label}>${icon}<span class="mc-v">${html}</span><span class="mc-down" aria-hidden="true"></span></summary><div class="mc-m" role="group">${menu}</div></details>`;
export const nextStage = (p) => { const i = STAGES.findIndex((s) => s.id === p.stage); return i >= 0 ? STAGES[i + 1] || null : null; };
export const ownersOf = (p, team) => [...new Set([p.assignee_id, ...(p.owners || []).map((o) => o.id)].filter(Boolean))].map((id) => team.find((u) => u.id === id)).filter(Boolean);
export const projectContactEffect = (p) => tr('Change the project contact shown in the client portal for {ref}.', { ref: p.ref });
export const projectFromMailHref = (pid, mid, tab = '') => `#/p/${encodeURIComponent(pid)}?fromMail=${encodeURIComponent(mid)}${tab ? `&amp;tab=${encodeURIComponent(tab)}` : ''}`;
const facts = (p, team, mid) => {
  const today = new Date().toISOString().slice(0, 10), next = [['Survey', p.survey_at], ['Delivery', p.delivery_at], ['Fitting', p.install_at]].filter(([, d]) => d && String(d).slice(0, 10) >= today).sort((a, b) => String(a[1]).localeCompare(String(b[1])))[0], court = courtLabel(p.stage, 'staff'), who = ownersOf(p, team);
  return `<p class="mc-facts" data-mx-proj><strong>${esc(p.name)}</strong><span>${esc([court, next ? `${tr(next[0])}: ${fmtDay(next[1])}` : '', who.length ? tr('Looks after the project: {name}', { name: who.map((u) => u.full_name).join(', ') }) : tr('Nobody looks after the project yet')].filter(Boolean).join(' · '))}</span>
    <span class="mc-links"><a href="${projectFromMailHref(p.id, mid)}">${tr('Open project')}</a><a href="${projectFromMailHref(p.id, mid, 'documents')}">${tr('Documents')}</a><a href="${projectFromMailHref(p.id, mid, 'messages')}">${tr('Messages')}</a></span></p>`;
};
// "by 17:00" today, "by 28 Dec" later: whole days are what one plans by.
const until = (iso) => { const d = new Date(iso); return d.toDateString() === new Date().toDateString() ? d.toLocaleTimeString(document.documentElement.lang === 'pl' ? 'pl-PL' : 'en-GB', { hour: '2-digit', minute: '2-digit' }) : fmtDate(iso); };
// Whose move and until when, in a few words; the whole sentence is in the menu under it.
function short(t) {
  const by = !t.due ? '' : t.late ? ` · ${tr('Overdue')} ${fmtDate(t.due)}` : ` · ${tr('by {date}', { date: until(t.due) })}`;
  if (t.snoozed) return esc(tr('Put off until {date}', { date: fmtDay(t.snoozed) }));
  if (t.closed) return esc(tr('No reply needed'));
  if (t.ball === 'us') return (t.reason === 'bounced' ? esc(tr('Not delivered: check the address')) : `${tr('Waiting for us')}${esc(by)}`);
  if (t.ball === 'supplier') return `${tr('Waiting for the supplier')}${esc(by)}`;
  if (t.ball === 'client') return `${tr('Waiting for the client')}${esc(t.remind ? ` · ${tr('reminder {date}', { date: fmtDate(t.remind) })}` : t.since ? ` · ${tr('since {date}', { date: fmtDate(t.since) })}` : '')}`;
  return tr('Nobody is waiting');
}
const day = (n) => esc(fmtDay(addWorkingDays(new Date(), n))), tomorrow = () => addWorkingDays(new Date(), 1).slice(0, 10);
const dates = (what, label, btns, hint = '') => `<fieldset class="mc-days"><legend>${label}</legend>${btns.map(([n, l]) => `<button type="button" class="mc-day" data-mx-${what}="${n}">${l}</button>`).join('')}<label class="mc-on"><span>${tr('Or on')}</span><input type="date" data-mx-${what}-on min="${tomorrow()}"></label>${hint}</fieldset>`;

// Who a rule made here would be about: whoever writes in the conversation, else whom we wrote to.
const senders = (t) => { const got = [...new Set(t.ms.filter((m) => m.direction === 'in').flatMap(theirs))]; return got.length ? got : [...new Set(t.ms.flatMap(theirs))]; };
// o: { projects, team, me, list, contacts, say, reason, canStart, canClose, flagged } (flagged: the spam band above says the state)
export function strip(t, o) {
  const ps = t.projects.map((id) => o.projects.find((x) => x.id === id)).filter(Boolean), p = ps.length === 1 ? ps[0] : null, pinned = new Set(t.ms.map(own).filter(Boolean));
  const rule = store.updateMailContact ? ruleHtml('mc-rule', senders(t), typed.tid === t.id ? typed.rule : '') : '';
  const guess = p ? null : best(candidates(t, o)), nx = p && nextStage(p), who = o.team.find((u) => u.id === t.assignee), owners = p ? ownersOf(p, o.team) : [];
  const project = chip('project', p ? `<span class="mc-dot st-${stageTone(p.stage)}" aria-hidden="true"></span>` : MI.pin,
    p ? `<b>${esc(p.ref)}</b> <span class="mc-name">${esc(p.name)}</span>` : ps.length ? esc(tr(pinned.size > 1 ? 'On {n} projects' : 'Fits {n} projects', { n: ps.length })) : tr('Not on a project'),
    { cls: p ? '' : ' is-open-q', label: `data-mx-pin data-mc-proj title="${esc(tr(ps.length ? 'Move to project' : 'File on project'))} (P)"`,
      menu: `${p ? facts(p, o.team, t.id) : ps.length ? `<p class="mc-links"><span>${tr('Open project')}:</span>${ps.map((x) => `<a href="${projectFromMailHref(x.id, t.id)}" title="${esc(x.name)}">${esc(x.ref)}</a>`).join('')}</p>` : ''}
        <label class="visually-hidden" for="mc-q">${tr('Find a project')}</label>
        <input id="mc-q" type="text" role="combobox" aria-autocomplete="list" aria-expanded="true" aria-controls="mc-list" autocomplete="off" maxlength="200" placeholder="${esc(tr('Number, name, client or address…'))}" data-mc-q>
        <ul id="mc-list" class="mc-list" role="listbox" aria-label="${esc(tr('Projects'))}"></ul><p class="hint">${esc(tr('This changes the project for all emails you can see in the conversation.'))}</p>${rule ? `<div class="mr">${rule}<p class="mr-w" data-mr-warn role="status"></p></div>` : ''}` });
  const beside = p ? `${chip('stage', '', esc(stageLabel(p.stage, 'staff')), { attrs: '', label: `data-mx-key="s" title="${esc(tr('Stage'))} (S)" aria-label="${esc(`${tr('Stage')}: ${stageLabel(p.stage, 'staff')}`)}"`,
    menu: `<p class="mc-h">${tr('Move to stage')}</p>${ALL_STAGES.map((s) => (s.id === p.stage ? `<p class="mc-now" aria-current="step">${MI.done}<span>${esc(stageLabel(s.id, 'staff'))}</span></p>` : `<button type="button" class="mc-i" data-mc-stage="${esc(s.id)}"><span class="mc-dot st-${stageTone(s.id)}" aria-hidden="true"></span><span>${esc(stageLabel(s.id, 'staff'))}${s === nx ? ` ${tr('(next)')}` : ''}</span></button>`)).join('')}` })}
      ${nx ? `<button type="button" class="mc-btn mc-next" data-mc-next="${esc(nx.id)}" title="${esc(tr('Next stage: {stage}', { stage: stageLabel(nx.id, 'staff') }))}" aria-label="${esc(tr('Next stage: {stage}', { stage: stageLabel(nx.id, 'staff') }))}"><span class="mc-nx" aria-hidden="true">${tr('Next')}</span><span class="mc-nx-l" aria-hidden="true">${esc(stageLabel(nx.id, 'staff'))}</span>${ICON.arrow}</button>` : ''}`
    : guess ? `<button type="button" class="mc-btn mc-guess" data-mc-file="${esc(guess.p.id)}" title="${esc(`${guess.p.ref} · ${guess.p.name}: ${guess.why.join(', ')}`)} (F)">${MI.pin}<span><b>${esc(tr('File on {ref}', { ref: guess.p.ref }))}</b> <span class="mc-name">${esc(guess.p.name)}</span></span><i>${esc(guess.why[0])}</i></button>` : '';
  const start = o.canStart ? `<button type="button" class="mc-btn mc-start" data-mx-project ${o.starting ? 'disabled' : ''}>${tr('Start a project')}</button>` : '';
  const person = chip('person', who ? face(who) : MI.person, `<span class="mc-l">${tr('Answered by')}</span> ${who ? esc(first(who)) : tr('Nobody yet')}`, { cls: who ? '' : ' is-open-q', label: `data-mx-owner ${who ? 'data-mx-key="t"' : ''} title="${esc(tr('Who answers this email'))}${who ? ' (T)' : ''}" aria-label="${esc(`${tr('Answered by')}: ${who ? who.full_name || who.email : tr('Nobody yet')}`)}"`,
    menu: `<p class="mc-h">${tr('Who answers this email')}</p>${closedSay(+!!o.onlyMine, 1)}${[...o.team].sort((a, b) => (b.id === o.me?.id) - (a.id === o.me?.id)).map((u) => `<button type="button" class="mc-i" data-mc-who="${esc(u.id)}" aria-pressed="${u.id === t.assignee}">${face(u)}<span>${esc(u.full_name || u.email)}${u.id === o.me?.id ? ` (${tr('me')})` : ''}</span>${u.id === t.assignee ? ICON.check : ''}</button>`).join('')}${who ? `<button type="button" class="mc-i" data-mc-who="">${MI.hide}<span>${tr('Nobody')}</span></button>` : ''}<button type="button" class="mc-i" data-mf-do="give" title="${esc(tr('Give it to a colleague, with a word if you like'))} (H)">${MI.pen}<span>${tr('With a word for them…')}</span></button>
      ${p ? `<div class="mc-own"><p><strong>${esc(owners.length ? tr('Looks after the project: {name}', { name: owners.map((u) => u.full_name).join(', ') }) : tr('Nobody looks after the project yet'))}</strong><span class="hint">${tr('Answering an email does not change that.')}</span></p>${owners.length || !store.setMyProjectOwnership ? '' : `<button type="button" class="btn btn-sm btn-ghost" data-mc-own>${tr('Look after the project')}</button>`}</div>` : ''}` });
  const take = who || !o.me ? '' : `<button type="button" class="mc-btn mc-take" data-mc-take data-mx-key="t" title="${esc(tr('I answer this email'))} (T)">${tr('Take it')}</button>`;
  const tone = t.snoozed || !t.ball ? '' : t.closed ? ' is-ok' : t.ball !== 'us' ? '' : t.hot ? ' is-late' : t.stale ? '' : ' is-us'; // the colours of the list (mail-frame.js RULE)
  const state = chip('state', t.closed ? MI.done : ICON.clock, short(t), { cls: tone, attrs: o.flagged ? '' : 'data-mx-state', label: `data-mx-key="w" title="${esc(o.say || tr('Nobody is waiting'))} (W)"`,
    menu: `<p class="mc-say">${esc(o.say || tr('Nobody is waiting'))}</p>
      ${t.waiting && t.reason === 'promised' ? `<button type="button" class="mc-i" data-mx-full>${MI.done}<span>${tr('That was the full answer')}</span></button>` : ''}
      ${t.tid && t.waiting ? dates('later', tr('Put off until'), [[1, day(1)], [3, day(3)], [5, tr('In a week')]]) : ''}
      ${t.tid && store.remindMail && t.ball === 'client' && !t.snoozed && !t.remind && !t.spam && !t.dismissed ? dates('remind', tr('Remind me if there is no answer'), [1, 3, 5].map((n) => [n, esc(tr(n === 1 ? 'After 1 day' : 'After {n} days', { n }))]), `<p class="hint">${tr('Weekends and bank holidays are not counted. No email goes out.')}</p>`) : ''}
      ${t.tid && store.remindMail && !t.snoozed && (t.remind || t.reason === 'client_silent') ? `<button type="button" class="mc-i" data-mx-remind-off>${MI.close}<span>${tr('Cancel the reminder')}</span></button>` : ''}
      ${t.snoozed && o.canClose ? `<button type="button" class="mc-i" data-mx-handled="1">${MI.done}<span>${tr('No reply needed')}</span></button>` : ''}
      ${t.tid ? `<details class="mx-log" data-mx-log><summary>${tr('History')}</summary><ul></ul></details>` : ''}` });
  // The one change of status that is most likely now, always in the same place.
  const done = t.tid && t.snoozed ? `<button type="button" class="mc-btn mc-done" data-mx-wake>${MI.undo}<span>${tr('Bring it back now')}</span></button>`
    : o.canClose ? `<button type="button" class="mc-btn mc-done" data-mx-handled="${t.closed ? '' : '1'}" aria-label="${esc(tr(t.closed ? 'Mark as waiting for us' : 'No reply needed'))}" title="${esc(tr(t.closed ? 'Mark as waiting for us' : 'No reply needed'))} (E)">${t.closed ? MI.undo : MI.done}<span aria-hidden="true">${tr(t.closed ? 'Mark as waiting for us' : 'No reply needed')}</span></button>` : '';
  return `<section class="mc" data-mc-strip aria-label="${esc(tr('Project, person, stage and status'))}"><div class="mc-row">${project}${start}${beside}</div><div class="mc-row">${person}${take}${state}${done}</div></section>`;
}

// ---------- what a click does ----------
let typed = { tid: '', q: '', rule: '' }; // what was being typed in the picker, when a new email redraws the screen under it
let back = null; // where the keyboard returns when an action redraws the conversation
export const returnTo = (tid, key) => { back = { tid, key, till: Date.now() + 2500 }; };
const shut = (d, focus = true) => { if (!d) return; d.open = false; if (focus) d.querySelector('summary').focus({ preventScroll: true }); };
document.addEventListener('pointerdown', (e) => $$('.mc-c[open], .mx-more[open]').forEach((d) => { if (!d.contains(e.target)) d.open = false; }));
document.addEventListener('focusin', (e) => $$('.mc-c[open]').forEach((d) => { if (!d.contains(e.target)) d.open = false; }));
document.addEventListener('keydown', (e) => {
  const d = e.target.closest?.('.mc-c[open], .mx-more[open]'); if (!d || document.querySelector('dialog[open]')) return;
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); shut(d); return; }
  if (!['ArrowDown', 'ArrowUp'].includes(e.key) || e.target.matches('input, select')) return;
  const all = $$('summary, button, a[href], input', d).filter((x) => x.getClientRects().length), to = all[all.indexOf(e.target) + (e.key === 'ArrowDown' ? 1 : -1)];
  if (to) { e.preventDefault(); to.focus(); }
});

// Where the emails of these conversations are now, for the way back, and the same rows with a project (or taken off it).
export const whereNow = (ts) => ts.flatMap((t) => t.ms).map((m) => ({ id: m.id, project_id: own(m), auto_off: !!m.auto_off }));
export const goesTo = (ts, to) => whereNow(ts).map((r) => ({ id: r.id, project_id: to?.id || null, auto_off: !to }));
// What a sender is, when a rule is the first thing the CRM learns about them.
export const ruleKind = (t) => ({ supplier: 'supplier', client: 'client', new: 'client' }[t.kind] || 'other');
const failed = (err) => toast(tr(err.message), { tone: 'error' });

// o as in strip(), and: again() redraws the screen, start() makes a project from the conversation, open(id) shows a
// conversation, gave(id): a colleague answers it now, filed(project): it is on one; either may finish it for me.
export function bindStrip(root, t, o) {
  const box = $('[data-mc-strip]', root); if (!box) return;
  const ps = t.projects.map((id) => o.projects.find((x) => x.id === id)).filter(Boolean), p = ps.length === 1 ? ps[0] : null;
  // A menu opened in the meantime stays open, with the cursor in it: the way back would close it.
  if (back && !$('.mc-c[open]', box) && back.tid === t.id && Date.now() < back.till && (!document.activeElement || document.activeElement === document.body)) $(`[data-mc="${back.key}"] > summary`, box)?.focus({ preventScroll: true });
  let busy = false; const undoOf = undoing(t.id, o.open);
  const act = async (key, go, said, undo, afterSave, undoEffect) => {
    if (busy) return; busy = true; returnTo(t.id, key);
    try {
      const canUndo = (await go()) !== false;
      afterSave?.();
      const message = typeof said === 'function' ? said() : said;
      const show = () => toast(message, { tone: 'ok', undo: canUndo && undo && (async () => {
        if (undoEffect && !await confirmClientAction(undoEffect)) { show(); return; }
        await undoOf(undo)();
      }) });
      show();
      await o.again();
    } catch (err) { failed(err); } finally { busy = false; }
  };
  // The project: the whole conversation, with the way back to where each email was.
  // With a rule, also whatever the same sender writes from now on (mail-rules.js); Undo takes both back.
  const file = (to, rule = '', afterSave) => {
    const pid = to?.id || null;
    let was, noRule = null;
    return act('project', async () => {
      was = await store.fileMailConversation(t.id, pid);
      if (to && rule) noRule = await saveRule(rule, to.id, { kind: ruleKind(t), name: t.party }).catch((err) => { console.warn('rule', err?.message || err); return null; });
      if (to) o.filed?.(to);
    }, () => [to ? tr('Filed on {ref} · {name}.', { ref: to.ref, name: to.name }) : tr('Off the project. It will not be matched again.'), to && rule && (noRule ? tr('From now on email from {who} goes there by itself.', { who: rule }) : tr('The rule could not be saved. Try again.'))].filter(Boolean).join(' '),
    async () => { await store.fileMailConversation(t.id, pid, was); await noRule?.(); }, afterSave);
  };
  $('[data-mc-file]', box)?.addEventListener('click', (e) => { const to = o.projects.find((x) => x.id === e.currentTarget.dataset.mcFile); if (to) file(to); });
  o.file = file; // the panel beside the conversation files by the same rules (mail-side.js)
  // Who answers.
  const answers = (id, word = '') => {
    const same = (id || null) === (t.assignee || null); let told = null;
    const before = new Map(); t.ms.forEach((m) => { const k = m.assignee_id || ''; before.set(k, [...(before.get(k) || []), m.id]); });
    if (same && !word) return;
    const name = o.team.find((u) => u.id === id)?.full_name || '';
    act('person', async () => {
      if (!same) await store.setMailAssignee(t.ms.map((m) => m.id), id || null);
      if (word) told = await wordFor(t, word, id);
      if (id && id !== o.me?.id) o.gave?.(id);
      return !word || !!told;
    }, () => {
      if (word && !told) return tr('Your note is waiting to sync.');
      if (!id) return tr('Nobody answers this email yet.');
      return tr(told ? '{name} answers this email and has your note.' : id === o.me?.id ? 'This email is yours to answer.' : '{name} answers this email and has been told.', { name });
    },
      async () => { if (told) await store.deleteTask(told); if (!same) for (const [k, ids] of before) await store.setMailAssignee(ids, k || null); });
  };
  o.give = answers; // the sheet with a word for them (mail-follow.js)
  $('[data-mc-take]', box)?.addEventListener('click', () => answers(o.me.id));
  $$('[data-mc-who]', box).forEach((b) => b.addEventListener('click', () => answers(b.dataset.mcWho)));
  $('[data-mc-own]', box)?.addEventListener('click', async (e) => {
    const b = e.currentTarget; if (busy || b.disabled) return;
    b.disabled = true;
    try {
      const effect = projectContactEffect(p);
      if (!await confirmClientAction(effect) || !b.isConnected) return;
      await act('person', () => store.setMyProjectOwnership(p.id, true), tr('You look after {ref} now.', { ref: p.ref }),
        () => store.setMyProjectOwnership(p.id, false), null, effect);
    } finally { b.disabled = false; }
  });
  // The stage: the dialog of the board and the list, by the rules of the project page (crm-quick.js moveStage).
  $$('[data-mc-stage], [data-mc-next]', box).forEach((b) => b.addEventListener('click', () => {
    shut($('[data-mc="stage"]', box)); returnTo(t.id, 'stage');
    stageDialog(p, b.dataset.mcStage || b.dataset.mcNext, { ready: true }).addEventListener('close', () => returnTo(t.id, 'stage'));
  }));
  // Choosing something closes its menu before the screen is drawn again.
  let showPicker;
  $$('.mc-c', box).forEach((d) => {
    if (d.dataset.mc === 'stage') {
      // Move focus during activation. The asynchronous toggle event can come after the next keypress.
      $('summary', d).addEventListener('click', (event) => {
        if (d.open) return;
        event.preventDefault();
        d.open = true;
        const next = nextStage(p);
        (next && $(`[data-mc-stage="${next.id}"]`, d) || $('.mc-m button', d))?.focus();
      });
    }
    d.addEventListener('click', (e) => { if (e.target.closest('.mc-m button')) shut(d); }, true);
    d.addEventListener('change', (e) => { if (e.target.type === 'date' && e.target.value) shut(d); }, true);
    d.addEventListener('toggle', (e) => {
      if (e.target !== d) return;
      if (!d.open) { if (d.dataset.mc === 'project') typed = { tid: '', q: '', rule: '' }; return; }
      // It ends where the window ends, and scrolls inside.
      const menu = $('.mc-m', d), phone = matchMedia('(max-width:767px)').matches; menu.style.maxHeight = phone ? '' : `${Math.min(560, Math.max(260, innerHeight - menu.getBoundingClientRect().top - 16))}px`;
      if (d.dataset.mc === 'project') openPicker(d);
      else if (!d.contains(document.activeElement) || document.activeElement.tagName === 'SUMMARY') {
        const to = (d.dataset.mc === 'stage' && $(`[data-mc-stage="${nextStage(p)?.id}"]`, d)) || $('.mc-m :is(button, input)', d);
        to?.focus({ preventScroll: true }); if (to && !phone) menu.scrollTop = to.offsetTop - menu.clientHeight / 2;
      }
      // On a phone the menu opens in the page: it is brought out from under the bar with Reply.
      if (phone) requestAnimationFrame(() => { const bar = $('.mx-acts', root); if (d.open && bar && d.getBoundingClientRect().bottom > bar.getBoundingClientRect().top) d.scrollIntoView({ block: 'start', behavior: 'instant' }); });
    });
  });
  // The project picker: suggestions first, then what is typed; the last lines start a project or take it off.
  function openPicker(d) {
    if (showPicker) return showPicker();
    const q = $('[data-mc-q]', d), list = $('.mc-list', d), cands = candidates(t, o), by = new Map(cands.map((c) => [c.p.id, c])), ix = index(o.list), rule = $('[data-mr]', d);
    const warn = () => { const p2 = $('[data-mr-warn]', d); if (p2) { const say = ruleWarning(rule.value, items[at]?.x?.id, o); if (p2.textContent !== say) p2.textContent = say; } };
    let items = [], at = -1;
    const mark = () => {
      q.removeAttribute('aria-activedescendant');
      $$('[role="option"]', list).forEach((li, i) => {
        li.setAttribute('aria-selected', String(i === at));
        if (i === at) { q.setAttribute('aria-activedescendant', li.id); li.scrollIntoView({ block: 'nearest' }); }
      });
      warn();
    };
    const draw = () => {
      const query = fold(q.value).trim(), words = query.split(/\s+/).filter(Boolean);
      const hay = (x) => fold([x.ref, x.name, x.location, x.owner?.role === 'staff' ? '' : x.owner?.full_name, x.owner?.company, ...(ix.hay.get(x.id) || [])].filter(Boolean).join(' '));
      const found = o.projects.filter((x) => x.id !== p?.id && !x.archived_at)
        .map((x) => ({ x, rank: query ? projectMatch(x, query) : 0, score: by.get(x.id)?.score || 0, why: by.get(x.id)?.why || [] }))
        .filter(({ x, rank }) => rank || !query || words.every((w) => hay(x).includes(w)))
        .sort((a, b) => b.rank - a.rank || b.score - a.score || DONE.includes(a.x.stage) - DONE.includes(b.x.stage) || String(b.x.updated_at).localeCompare(String(a.x.updated_at)))
        .slice(0, query ? 7 : Math.max(5, Math.min(cands.length, 7)));
      items = [...found, ...(o.canStart ? [{ start: true }] : []), ...(ps.length ? [{ off: true }] : [])];
      list.innerHTML = (found.length ? '' : `<li class="mc-none" role="presentation">${tr('Nothing found.')}</li>`) + items.map((i, n) => `<li role="option" id="mc-o${n}" aria-selected="false" data-n="${n}" class="mc-o${i.x ? '' : ' is-cmd'}">${i.x ? `<span class="mc-o-t"><b>${esc(i.x.ref)}</b> ${esc(i.x.name)}</span><span class="mc-o-s"><span class="mc-dot st-${stageTone(i.x.stage)}" aria-hidden="true"></span>${esc([stageLabel(i.x.stage, 'staff'), i.x.location].filter(Boolean).join(' · '))}</span>${i.why.length ? `<span class="mc-o-w">${esc(i.why.slice(0, 2).join(' · '))}</span>` : ''}`
        : `<span class="mc-o-t">${i.start ? MI.pen : MI.hide}${tr(i.start ? (ps.length ? 'Start a new project' : 'Start a project') : 'Take it off the project')}</span>`}</li>`).join('');
      // Nothing is picked for you unless there is a reason: a suggestion, or what you typed (BP-K-39).
      at = found.length && (query || items[0].why.length) ? 0 : -1; mark();
    };
    const pick = (i) => {
      if (!i || busy) return;
      if (i.start) { shut(d); o.start(); }
      else file(i.x || null, i.x ? rule?.value || '' : '', () => { if (d.open) shut(d); });
    };
    q.addEventListener('input', () => { typed = { ...typed, tid: t.id, q: q.value }; draw(); });
    rule?.addEventListener('change', () => { typed = { tid: t.id, q: q.value, rule: rule.value }; warn(); });
    q.addEventListener('keydown', (e) => {
      if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && items.length) { e.preventDefault(); at = Math.max(0, Math.min(items.length - 1, at + (e.key === 'ArrowDown' ? 1 : -1))); mark(); }
      else if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); pick(items[at]); }
    });
    list.addEventListener('mousedown', (e) => e.preventDefault()); // the cursor stays in the box
    list.addEventListener('click', (e) => { const li = e.target.closest('[data-n]'); if (li) pick(items[+li.dataset.n]); });
    showPicker = () => {
      q.value = typed.tid === t.id ? typed.q : ''; typed = { tid: t.id, q: q.value, rule: rule?.value || '' };
      draw(); q.focus({ preventScroll: true });
    };
    showPicker();
  }
}
