// Putting "Not on a project" in order (10 rounds of the mail, round 3, 26.12.2026): the pile sender by sender, each with
// the project the CRM suggests and why, one press to accept it, and the same suggestion on the rows of the list.
// STAFF ONLY: imported by mail.js alone. The CRM suggests, a person decides: nothing here is filed without a press.
// The suggestion comes from mail-crm.js, the actions and their Undo from mail-bulk.js, the rules from mail-rules.js.
import { store } from './store.js';
import { esc, fmtDate, $, $$, toast } from './core.js';
import { tr } from './i18n.js';
import { confirmClientAction } from './flows.js';
import { dialog, head, bindClose, keysOff } from './crm-quick.js';
import { MI } from './mail-compose.js';
import { candidates, whereNow, goesTo, ruleKind } from './mail-crm.js';
import { contactOf, theirs, ruleFor, ruleHtml, ruleWarning, saveRule } from './mail-rules.js';
import { companyOf } from './mail-frame.js';
import { perform, takeBack, fits, pickProject, sheet } from './mail-bulk.js';

const from = (t) => String(t.sender?.from_addr || '').toLowerCase();
const about = (t) => t.subject || tr('(no subject)');

// ---------- on the rows ----------
// Beside the link of the row, never inside it: a press files, it does not open the email.
export const sugButton = (t) => (t.sug ? `<button type="button" class="mx-sug" tabindex="-1" data-mx-quick="suggested" aria-label="${esc(`${tr('File on {ref}', { ref: t.sug.p.ref })} ${t.sug.why.join(', ')}: ${about(t)}`)}" title="${esc(`${t.sug.p.ref} · ${t.sug.p.name}: ${t.sug.why.join(', ')}`)} (F)">${MI.pin}<b>${esc(tr('File on {ref}', { ref: t.sug.p.ref }))}</b> <span>${esc(t.sug.why[0])}</span></button>` : '');
export const sortBar = (loose, only) => { const n = loose.filter((t) => t.sug).length; return loose.length ? `<div class="mx-sortbar"><p>${esc(n ? tr('{n} conversations have a suggested project', { n }) : tr('Put them in order, one sender at a time'))}${n && !only ? ` <button type="button" class="linkish" id="mx-only-sug" data-mx-f-on="sug">${tr('Show only them')}</button>` : ''}</p><button type="button" class="btn btn-sm" id="mx-sort-open" data-mx-sort-open aria-haspopup="dialog">${tr('Sort by sender')}</button></div>` : ''; };

// ---------- the pile ----------
let facts = null, version = 0; // what mail.js knows: { loose, all, projects, contacts, canStart, start, again, stale }
let S = null; // the sorting in progress; kept for ten minutes after the window closes, so one can come back to it
const KEEP = 10 * 60e3;
const fresh = () => ({ d: null, key: '', order: [], skipped: new Set(), gone: new Set(), off: new Set(), steps: [], saving: 0, rule: '', note: null, html: '', drawn: '' });
export function sortSync(f) {
  facts = f; if (!f.stale) version += 1;
  if (S?.d) draw();
}
// One group per company, one per person at a public address; all newsletters and robots nobody knows are one, the last.
function pile() {
  const out = new Map();
  facts.loose.forEach((t) => {
    if (S.gone.size && t.ms.every((m) => S.gone.has(m.id))) return;
    const c = from(t) ? contactOf(from(t), facts.contacts) : null, news = t.kind === 'other' && !c;
    const g = news ? { id: 'news', label: tr('Newsletters and robots') } : companyOf(t, facts.contacts), id = g.id || `t:${t.id}`;
    if (!out.has(id)) out.set(id, { ...g, id, news, contact: c, ts: [] });
    out.get(id).ts.push(t);
  });
  out.forEach((g) => { const people = [...new Set(g.ts.map(from).filter(Boolean))]; g.addrs = people; if (!g.news && people.length === 1) { g.label = g.contact?.label || g.ts[0].party; g.title = people[0]; } });
  const has = (g) => g.ts.filter((t) => t.sug).length;
  const add = [...out.values()].filter((g) => !S.order.includes(g.id)).sort((a, b) => !!a.news - !!b.news || !has(a) - !has(b) || b.ts.length - a.ts.length || a.label.localeCompare(b.label));
  // The order stays while one works through it; what came in meanwhile goes to the end, before the newsletters.
  const last = S.order.at(-1) === 'news' ? S.order.pop() : null;
  S.order.push(...add.map((g) => g.id)); if (last) S.order.push(last);
  return out;
}
const ticked = (g) => g.ts.filter((t) => !S.off.has(t.id));
// What Enter does here: the suggestion, else what fits this kind of sender.
function offer(g) {
  const on = ticked(g), sug = on.filter((t) => t.sug), to = [...new Map(sug.map((t) => [t.sug.p.id, t.sug.p])).values()];
  const main = sug.length ? 'accept' : g.news || ['supplier', 'other'].includes(g.contact?.kind) ? 'hide' : on.some(facts.canStart) ? 'start' : 'pick';
  // The other projects it could be, by everything in the ticked emails together.
  const sum = new Map();
  if (!g.news) on.slice(0, 20).forEach((t) => candidates(t, { projects: facts.projects, list: facts.all, contacts: facts.contacts }).forEach((c) => { const x = sum.get(c.p.id) || { p: c.p, score: 0, why: c.why }; x.score += c.score; sum.set(c.p.id, x); }));
  const more = [...sum.values()].filter((x) => to.length < 2 && !(to.length === 1 && sug.length === on.length && x.p.id === to[0].id)).sort((a, b) => b.score - a.score).slice(0, 3);
  return { on, sug, to, main, more };
}
// What the last drawing offered: the keys and the buttons act on what is on the screen.
let now = null;
const KIND = { client: 'Client', supplier: 'Supplier', other: 'Other' };
const key = (k) => `<kbd aria-hidden="true">${k}</kbd>`;
const btn = (act, k, html, { main = false, attrs = '' } = {}) => `<button type="button" class="btn${main ? ' sm-go' : ' btn-sm btn-ghost'}" data-sm="${act}" ${attrs}>${html}${key(main ? 'Enter' : k)}</button>`;
function convHtml(t, g) {
  const text = String(t.last.body_text || '').replace(/^\s*>.*$/gm, '').replace(/\n{3,}/g, '\n\n').trim();
  return `<li class="sm-c"><label class="sm-ck"><input type="checkbox" data-sm-ck="${esc(t.id)}" ${S.off.has(t.id) ? '' : 'checked'}><span class="visually-hidden">${esc(tr('Select {about}', { about: about(t) }))}</span></label>
    <details data-sm-more="${esc(t.id)}" ${g.ts.length < 3 ? 'open' : ''}><summary><span class="sm-subj">${esc(about(t))}</span><span class="sm-meta">${esc([g.news || g.addrs.length > 1 ? t.party : '', fmtDate(t.last.sent_at), t.ms.length > 1 ? tr('{n} emails', { n: t.ms.length }) : '', t.files ? tr('{n} attachments', { n: t.files }) : ''].filter(Boolean).join(' · '))}</span></summary><p class="sm-text">${esc(text.slice(0, 1500))}${text.length > 1500 ? '…' : ''}</p></details>
    ${t.sug ? `<p class="sm-sug">${MI.pin}<b>${esc(t.sug.p.ref)}</b> <span>${esc(t.sug.p.name)}</span> <i>${esc(t.sug.why.join(', '))}</i></p>` : g.news ? '' : `<p class="sm-sug is-none">${tr('no project suggested')}</p>`}</li>`;
}
function cardHtml(g) {
  const o = now = offer(g), n = o.on.length, kind = g.contact?.kind, one = o.to.length === 1 ? o.to[0] : null, none = n ? '' : 'disabled';
  const words = {
    accept: one ? tr('File {n} on {ref}', { n: o.sug.length, ref: `${one.ref} · ${one.name}` }) : tr('File {n} where suggested', { n: o.sug.length }), hide: tr('Not for the CRM ({n})', { n }), start: tr('Start a project…'), pick: tr('Choose a project…'),
  };
  const keys = { hide: 'H', start: 'N', pick: 'P' }, act = (k) => btn(k, keys[k], `<span>${esc(words[k])}</span>`, { attrs: none });
  const rule = g.news ? '' : o.to.length > 1 ? `<p class="hint">${tr('They go to different projects, so there is no rule to make here.')}</p>` : ruleHtml('sm-rule', g.addrs, S.rule);
  return `<div class="sm-h"><div><h3 id="sm-name">${esc(g.label)}</h3><p class="sm-who">${esc([g.title, tr('{n} conversations', { n: g.ts.length })].filter(Boolean).join(' · '))}${kind ? ` <span class="tag">${esc(tr(KIND[kind]))}</span>` : ''}</p></div></div>
    ${g.news ? `<p class="hint">${tr('Email with a way to unsubscribe, and automatic messages. Untick anything that matters before you hide the rest.')}</p>` : ''}
    <ul class="sm-list" tabindex="-1">${g.ts.map((t) => convHtml(t, g)).join('')}</ul>
    <div class="sm-do"><div class="sm-main">${btn(o.main, '', `<span>${esc(words[o.main])}</span>`, { main: true, attrs: `aria-describedby="sm-name" ${none}` })}${one ? `<p class="sm-why">${esc([...new Set(o.sug.flatMap((t) => t.sug.why))].slice(0, 3).join(', '))}</p>` : ''}</div>
      ${o.more.length ? `<div class="sm-row" role="group" aria-label="${esc(tr('Or on'))}"><span class="sm-l">${tr('Or on')}</span>${o.more.map((x, i) => btn(`c${i}`, i + 1, `<span><b>${esc(x.p.ref)}</b> ${esc(x.p.name)} <i>${esc(x.why[0])}</i></span>`, { attrs: `title="${esc(x.why.join(', '))}" ${none}` })).join('')}</div>` : ''}
      <div class="sm-row">${['pick', 'start', 'hide'].filter((k) => k !== o.main && (k !== 'start' || o.on.some(facts.canStart))).map(act).join('')}</div>
      ${rule ? `<div class="mr">${rule}<p class="mr-w" data-mr-warn role="status"></p></div>` : ''}
      <div class="sm-row" role="group" aria-label="${esc(tr('The sender is'))}"><span class="sm-l">${tr('The sender is')}</span>${[['supplier', 'S'], ['client', 'C'], ['other', 'O']].map(([k, l]) => btn(k, l, `<span>${tr(KIND[k])}</span>`, { attrs: `aria-pressed="${!g.news && kind === k}" ${none}` })).join('')}${btn('spam', 'M', `<span>${tr('Newsletter or spam')}</span>`, { attrs: `title="${esc(tr('All email from this sender, also what comes later, goes to Spam'))}" ${none}` })}</div></div>`;
}
const endHtml = (left) => `<div class="sm-end"><h3 id="sm-name" tabindex="-1">${left ? tr('That was the last one') : tr('Everything is sorted')}</h3><p>${left ? esc(tr('Skipped, still not on a project: {n} senders.', { n: left })) : tr('There is nothing left in “Not on a project”.')}</p>
    <div class="sm-row">${left ? `<button type="button" class="btn" data-sm="again">${tr('Go through the skipped ones')}</button>` : ''}<button type="button" class="btn${left ? ' btn-ghost' : ''}" data-sm="close">${tr('Close')}</button></div></div>`;

// ---------- on the screen ----------
const next = (groups, after) => { const i = S.order.indexOf(after); return [...S.order.slice(i + 1), ...S.order.slice(0, i + 1)].find((k) => groups.has(k) && !S.skipped.has(k)) || ''; };
function draw() {
  const { d } = S, groups = pile(); if (!d) return;
  // Done with this sender, or it is gone meanwhile: the next one.
  if (!groups.has(S.key)) { S.key = next(groups, S.key); S.rule = ''; }
  const g = groups.get(S.key), left = [...groups.values()].reduce((n, x) => n + x.ts.length, 0), done = S.order.filter((k) => !groups.has(k)).length, all = S.order.length;
  const count = $('.sm-count', d), say = `${tr('{i} of {n} senders done', { i: done, n: all })} · ${tr('conversations left: {n}', { n: left })}`;
  if (count.textContent !== say) count.textContent = say;
  $('.sm-bar i', d).style.width = `${all ? Math.round((done / all) * 100) : 100}%`;
  const html = g ? cardHtml(g) : endHtml(groups.size), card = $('.sm-card', d), moved = S.drawn !== S.key;
  if (!g) now = null;
  if (html !== S.html) {
    // The same sender drawn again (a new email, a saved step): what is open, scrolled to and in hand stays.
    const f = document.activeElement, at = !moved && card.contains(f) ? f.matches('[data-sm]') ? `[data-sm="${f.dataset.sm}"]` : f.matches('[data-sm-ck]') ? `[data-sm-ck="${CSS.escape(f.dataset.smCk)}"]` : f.matches('summary') ? `[data-sm-more="${CSS.escape(f.parentElement.dataset.smMore)}"]>summary` : f.id ? `#${f.id}` : '' : '';
    const open = moved ? [] : $$('details', card).map((x) => [x.dataset.smMore, x.open]), top = moved ? 0 : $('.sm-list', card)?.scrollTop || 0;
    card.innerHTML = S.html = html; open.forEach(([id, on]) => { const x = $(`[data-sm-more="${CSS.escape(id)}"]`, card); if (x) x.open = on; });
    if ($('.sm-list', card)) $('.sm-list', card).scrollTop = top;
    if (moved) $('.sm-scroll', d).scrollTop = 0;
    if (moved || !d.contains(document.activeElement) || document.activeElement === d) ((at && $(at, card)) || $('.sm-go:not(:disabled)', card) || $('#sm-name', card))?.focus({ preventScroll: true });
  }
  S.drawn = S.key; warn(); foot(groups);
}
function warn() { const p = $('[data-mr-warn]', S.d); if (!p) return; const say = ruleWarning(S.rule, now?.to[0]?.id, { list: facts.all, projects: facts.projects, contacts: facts.contacts }); if (p.textContent !== say) p.textContent = say; }
// What was just done, with Undo: the messages of the page lie behind this window.
function foot(groups) {
  const said = $('.sm-said', S.d), text = S.note?.text || '';
  if (said.textContent !== text) said.textContent = text;
  said.classList.toggle('is-bad', !!S.note?.bad);
  const project = S.note?.project, link = $('[data-sm-undo-project]', S.d);
  link.hidden = !project;
  if (project) link.href = `#/p/${encodeURIComponent(project.id)}`;
  $('[data-sm="undo"]', S.d).hidden = !S.steps.length;
  const inPile = S.order.filter((k) => groups.has(k)); $('[data-sm="skip"]', S.d).disabled = !S.key; $('[data-sm="back"]', S.d).disabled = !inPile.some((k) => k !== S.key);
}
const say = (text, bad = false) => { S.note = { text, bad }; if (S.d) foot(pile()); };

// ---------- the steps ----------
// The card goes at once and is saved behind it; what could not be saved comes back into the pile, and it says so.
function step(ts, said, work, pending = said) {
  const me = S, st = { key: S.key, ids: ts.flatMap((t) => t.ms.map((m) => m.id)), said, undo: [] };
  const note = { text: pending };
  S.steps.push(st); st.ids.forEach((id) => S.gone.add(id)); S.off.clear(); S.rule = ''; S.saving += 1; S.note = note;
  st.ready = work(st).catch((err) => ({ bad: ts, why: tr(err.message) })).then(async (r) => {
    const bad = r?.bad || [], ids = bad.flatMap((t) => t.ms.map((m) => m.id));
    ids.forEach((id) => me.gone.delete(id)); st.ids = st.ids.filter((id) => !ids.includes(id));
    if (!st.undo.length) me.steps = me.steps.filter((x) => x !== st);
    me.saving -= 1;
    const wrong = bad.length ? `${tr('Not changed: {n} ({why}).', { n: bad.length, why: String(r.why || '').replace(/\.$/, '') })} ${tr('They are back in the pile.')}` : r?.note || '';
    if (wrong) { if (S === me && me.d) { me.note = { text: wrong, bad: true }; bad.length && me.skipped.delete(st.key); } else toast(wrong, { tone: 'error' }); }
    else if (me.note === note) me.note = { text: said };
    settle(me);
  });
  draw();
  return st;
}
// After the last save the list is read again; only then may what was hidden here be forgotten.
async function settle(me) {
  if (me.saving) return;
  const v = version, n = me.steps.length; await facts.again();
  if (!me.saving && n === me.steps.length && version !== v) me.gone.clear();
  if (S === me && me.d) draw();
}
const act = (kind, ts, arg, said, rule = '') => {
  const fit = ts.filter((t) => fits(kind, t, arg)); if (!fit.length) { say(tr(kind === 'spam' ? 'Not possible here: you have written to them, or they are a known contact.' : 'Nothing changed.'), true); return; }
  step(fit, [said(fit), rule && tr('From now on email from {who} goes there by itself.', { who: rule })].filter(Boolean).join(' '), async (st) => {
    const r = await perform(kind, fit, arg); st.undo.push(...r.undo);
    return rule && !r.bad.length ? makeRule(st, rule, arg?.id || fit[0].sug.p.id, fit[0], r) : r;
  });
};
async function makeRule(st, match, pid, t, r = {}) {
  try { st.undo.push(await saveRule(match, pid, { kind: ruleKind(t), name: t.party })); return r; } catch (err) { console.warn('rule', err?.message || err); return { ...r, note: tr('The rule could not be saved. Try again.') }; }
}
const fileOn = (p) => act('project', now.on, p, (ts) => tr('{n} conversations filed on {ref}.', { n: ts.length, ref: p.ref }), S.rule);
// The project and its original invitation have the same server transaction timestamp.
async function unusedProjectInvite({ id, ref, name, email, enquiry }) {
  if (enquiry) throw new Error(tr('Project {ref} has been used or its portal access has changed. Open the project to review it.', { ref }));
  const { project, members, invites, openings, messages, documents, changes, payments } = await store.getProject(id);
  const original = (invite) => invite.email.toLowerCase() === email && invite.created_at === project.created_at &&
    invite.invited_by === project.owner_id && !invite.send_email && !invite.emailed_at &&
    (store.mode === 'demo' ? invite.role === 'owner' : invite.role === 'client' && invite.make_owner);
  if (project.owner?.role !== 'staff' || project.stage !== 'submitted' || project.merged_into || project.name !== name ||
    members.some((member) => member.user?.role !== 'staff') || invites.some((invite) => !original(invite)) ||
    openings.length || messages.length || documents.some((doc) => doc.visible_to_client) || changes.length || payments.length) {
    throw new Error(tr('Project {ref} has been used or its portal access has changed. Open the project to review it.', { ref }));
  }
  return invites[0];
}
async function reviewProjectUndo(st, active, report) {
  if (!st.startedProject) return true;
  const route = location.hash;
  try {
    await unusedProjectInvite(st.startedProject);
    if (!active() || location.hash !== route || !await confirmClientAction(st.clientUndo)) return false;
    await unusedProjectInvite(st.startedProject);
    return active() && location.hash === route;
  } catch (err) {
    if (active() && location.hash === route) report(tr(err.message));
    return null;
  }
}
function startProject() {
  const me = S, on = now.on, t = on.find(facts.canStart), rule = S.rule; if (!t) return;
  const d = sheet(tr('Start a project'), `<form class="mx-vf"><label for="sm-new">${tr('Project name')}</label><input id="sm-new" name="name" maxlength="200" required autocomplete="off" value="${esc(about(t).replace(/^((re|fwd?|odp|pd):\s*)+/i, ''))}"><button type="submit" class="btn btn-sm">${tr('Start')}</button></form><p class="hint">${esc(tr('The ticked conversations go there: {n}.', { n: on.length }))}</p>`, $('[data-sm="start"]', S.d), true);
  const f = $('form', d), submit = $('[type="submit"]', f); f.name.focus(); f.name.select();
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (submit.disabled) return;
    const name = f.name.value.trim(); if (!name) { f.name.focus(); return; }
    const start = facts.prepareStart(t, name); if (!start) return;
    submit.disabled = true; f.name.readOnly = true;
    try { if (!await confirmClientAction(start.effect) || !d.open || S !== me || !me.d?.open) return; }
    finally { submit.disabled = false; f.name.readOnly = false; }
    d.close(); const was = whereNow(on);
    step(on, tr('Project “{name}” started from {n} conversations.', { name, n: on.length }), async (st) => {
      const p = await start.run((text) => say(text, true)), rest = on.filter((x) => x !== t);
      st.startedProject = { id: p.id, ref: p.ref, name: p.name, email: start.email.toLowerCase(), enquiry: p.enquiry_id };
      st.clientUndo = tr('Archive {ref} and cancel its original portal invitation if it is still pending for {email}.', { ref: p.ref, email: start.email });
      st.undo.push(async () => {
        const invite = await unusedProjectInvite(st.startedProject);
        if (invite) {
          await store.cancelInvite(invite.id);
          await unusedProjectInvite(st.startedProject);
        }
        await store.archiveProject(p.id, true);
        await store.fileMail(was.map((r) => (r.project_id || invite ? r : { ...r, auto_off: true })));
      });
      try { if (rest.length) await store.fileMail(goesTo(rest, p)); } catch (err) { return { bad: rest, why: tr(err.message) }; }
      return rule ? makeRule(st, rule, p.id, t) : {};
    }, tr('Starting the project…'));
  });
}
// Pressed several times in a row: one step after another, in order.
function undo() { const me = S; me.undoing = (me.undoing || 0) + 1; me.back = (me.back || Promise.resolve()).then(() => undoOne(me)).catch((err) => console.warn('undo', err?.message || err)).then(() => { me.undoing -= 1; if (S === me && me.d) draw(); }); }
async function undoOne(me) {
  const st = me.steps.pop(); if (!st) return;
  await st.ready;
  if (!st.undo.length) return;
  const approved = await reviewProjectUndo(st, () => S === me && !!me.d?.open, (text) => {
    me.note = { text, bad: true, project: st.startedProject };
    foot(pile());
  });
  if (!approved) { me.steps.push(st); return; }
  if (S === me) say(tr('Undoing…'));
  const every = st.undo.length, left = await takeBack([...st.undo].reverse());
  if (left.length) { st.undo = left; me.steps.push(st); }
  st.ids.forEach((id) => me.gone.delete(id)); me.skipped.delete(st.key);
  await facts.again().catch(() => {});
  if (S !== me || !me.d) return;
  me.key = st.key; me.rule = ''; me.note = left.length ? { text: tr('Not everything could be undone: {n} of {all} changes stayed.', { n: left.length, all: every }), bad: true } : { text: `${tr('Undone.')} ${st.said}` };
  draw();
}
function walk(dir) {
  const groups = pile(); if (dir > 0) { if (!S.key) return; S.skipped.add(S.key); S.key = next(groups, S.key); }
  else {
    const inPile = S.order.filter((k) => groups.has(k)), i = S.key ? inPile.indexOf(S.key) : 0; if (!inPile.length) return;
    S.key = inPile[(i - 1 + inPile.length) % inPile.length]; S.skipped.delete(S.key);
  }
  S.rule = ''; S.note = null; S.off.clear(); draw();
}
const MARK = { supplier: 'Marked as suppliers: the senders of {n} conversations.', client: 'Marked as clients: the senders of {n} conversations.', other: 'Marked as other contacts: the senders of {n} conversations.' };
const mark = (k) => {
  const on = now.on.filter((t) => fits('kind', t, k)); if (!on.length) { say(tr('Nothing changed.'), true); return; }
  const off = [...S.off], rule = S.rule, st = step([], tr(MARK[k], { n: on.length }), async (x) => { const r = await perform('kind', on, k); x.undo.push(...r.undo); return r; });
  off.forEach((id) => S.off.add(id)); S.rule = rule; if (off.length || rule) draw(); return st; // the same card: what was set on it stays
};
const DO = {
  accept: () => act('suggested', now.on.filter((t) => t.sug), null, (ts) => (now.to.length === 1 ? tr('{n} conversations filed on {ref}.', { n: ts.length, ref: now.to[0].ref }) : tr('{n} conversations filed where the CRM suggested.', { n: ts.length })), now.to.length === 1 ? S.rule : ''),
  c0: () => fileOn(now.more[0].p), c1: () => fileOn(now.more[1].p), c2: () => fileOn(now.more[2].p),
  pick: (b) => pickProject(b, fileOn), start: startProject,
  hide: () => act('hide', now.on, null, (ts) => tr('{n} conversations are not for the CRM: hidden from the queues, still in All email.', { n: ts.length })),
  spam: () => act('spam', now.on, null, (ts) => tr('{n} conversations moved to Spam, with every other email from their senders.', { n: ts.length })),
  supplier: () => mark('supplier'), client: () => mark('client'), other: () => mark('other'),
  skip: () => walk(1), back: () => walk(-1), undo, close: () => S.d.close(), again: () => { S.skipped.clear(); S.key = ''; draw(); },
};
const KEYS = { 1: 'c0', 2: 'c1', 3: 'c2', p: 'pick', n: 'start', h: 'hide', m: 'spam', s: 'supplier', c: 'client', o: 'other', j: 'skip', arrowright: 'skip', k: 'back', arrowleft: 'back', u: 'undo' };

export function openSort() {
  if (!facts || S?.d) return;
  if (!S || (!S.saving && Date.now() - S.closed > KEEP)) S = fresh();
  Object.assign(S, { html: '', drawn: '', note: null });
  const d = S.d = dialog('sm', `${head(tr('Not on a project: sort by sender'))}
    <div class="sm-prog"><p class="sm-count"></p><div class="sm-bar" aria-hidden="true"><i></i></div></div>
    <div class="sm-scroll"><div class="sm-card"></div></div>
    <div class="sm-foot"><div class="sm-foot-copy"><p class="sm-said" role="status"></p><a class="linkish" data-sm-undo-project hidden>${tr('Open project')}</a></div><div class="sm-row">${[['undo', 'U', MI.undo, 'Undo'], ['back', 'K', MI.back, 'Previous'], ['skip', 'J', '', 'Skip']].map(([k, l, ic, w]) => `<button type="button" class="btn btn-sm btn-ghost" data-sm="${k}">${ic}<span>${tr(w)}</span>${key(l)}</button>`).join('')}</div></div>`);
  // Back on a phone, or a link: the window belongs to Email and does not stay over another page.
  const left = () => { if (!/^#\/mail(?![\w-])/.test(location.hash)) d.close(); }; addEventListener('hashchange', left); d.addEventListener('close', () => removeEventListener('hashchange', left));
  bindClose(d);
  d.classList.toggle('is-quiet', keysOff()); // the letters are switched off: they are not shown either
  const me = S;
  d.addEventListener('close', async () => {
    me.d = null; me.closed = Date.now();
    const st = me.steps.at(-1); // the last step can still be taken back from the page
    ($('#mx-sort-open') || $('.mx-list .mx-row') || $('#mx-q'))?.focus({ preventScroll: true });
    if (!st) return;
    await st.ready;
    if (!st.undo.length || me.d) return;
    const show = () => toast(st.said, { tone: 'ok', undo: async () => {
      const approved = await reviewProjectUndo(st, () => !me.d, (text) => toast(text, {
        tone: 'error', undoText: tr('Open project'), undo: () => { location.hash = `#/p/${encodeURIComponent(st.startedProject.id)}`; },
      }));
      if (!approved) { if (approved === false && !me.d) show(); return; }
      const left = await takeBack([...st.undo].reverse());
      st.undo = left;
      if (!left.length) me.steps = me.steps.filter((x) => x !== st);
      st.ids.forEach((id) => me.gone.delete(id)); await facts.again();
      toast(tr(left.length ? 'Not everything could be undone.' : 'Undone.'), { tone: left.length ? 'error' : 'ok' });
    } });
    show();
  });
  d.addEventListener('click', (e) => {
    const b = e.target.closest('[data-sm]'); if (!b || b.disabled) return;
    // The second half of a double click would land on the next sender, already under the pointer.
    if (e.detail > 1 && !['skip', 'back', 'undo'].includes(b.dataset.sm)) return;
    if (S.undoing && b.dataset.sm !== 'undo') return;
    DO[b.dataset.sm](b);
  });
  d.addEventListener('change', (e) => {
    const ck = e.target.dataset.smCk;
    if (ck) { if (e.target.checked) S.off.delete(ck); else S.off.add(ck); draw(); }
    if (e.target.matches('[data-mr]')) { S.rule = e.target.value; draw(); }
  });
  d.addEventListener('keydown', (e) => {
    const k = e.key.toLowerCase(), el = e.target;
    if (k === 'z' && (e.ctrlKey || e.metaKey) && !e.shiftKey) { e.preventDefault(); if (!e.repeat) undo(); return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (k === 'enter') {
      if (e.repeat) { e.preventDefault(); return; } // a key held down must not run through the pile
      if (!el.matches('button, a, select, summary')) { e.preventDefault(); $('.sm-go', d)?.click(); }
      return;
    }
    if (keysOff() || el.matches('select')) return;
    if (k === 'r') { const s = $('[data-mr]', d); if (s) { e.preventDefault(); s.selectedIndex = (s.selectedIndex + 1) % s.options.length; s.dispatchEvent(new Event('change', { bubbles: true })); } return; }
    const b = KEYS[k] && $(`[data-sm="${KEYS[k]}"]`, d); if (!b || b.hidden) return;
    e.preventDefault(); if (!e.repeat || /^arrow/.test(k)) b.click();
  });
  draw();
}
