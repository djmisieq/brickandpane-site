// Senders and filing rules (10 rounds of the mail, round 3, 26.12.2026): who an address belongs to, and "always file
// email from this sender on this project". STAFF ONLY, like mail.js. A rule is nothing new: it is a known contact with a
// project (mail_contacts, 0035), which the server already matches every email against, past and future. A person makes
// it, here, while filing; the list of rules and the way to remove one are here too.
import { store } from './store.js';
import { esc, $$, toast } from './core.js';
import { tr } from './i18n.js';

// ---------- addresses ----------
export const OURS = /@brickandpane\.co\.uk$/i;
// Addresses half the country has: the same domain says nothing about the company.
const FREE = /^(gmail|googlemail|outlook|hotmail|live|msn|yahoo|ymail|icloud|me|mac|aol|btinternet|btopenworld|sky|talktalk|virginmedia|ntlworld|blueyonder|proton|protonmail|gmx|wp|o2|onet|op|interia|poczta|mail)\./i;
export const theirs = (m) => (m.direction === 'out' ? [...(m.to_addrs || []), ...(m.cc_addrs || [])] : [m.from_addr]).map((a) => String(a || '').toLowerCase()).filter((a) => a && !OURS.test(a));
export const domain = (a) => { const d = a.split('@')[1] || ''; return FREE.test(d) ? '' : d; };
// What the CRM knows about an address: the contact for exactly this one first, then the one for its whole domain.
const covers = (match, addr) => addr === match || (match.startsWith('@') && addr.endsWith(match));
export const contactOf = (addr, contacts) => contacts.find((c) => c.match === addr) || contacts.find((c) => covers(c.match, addr)) || null;

// ---------- writing it down ----------
// Changes the contact there is, or adds one; gives back the way to undo it.
async function put(match, patch, fresh = {}) {
  const was = (await store.listMailContacts()).find((c) => c.match === match);
  if (!was) { const id = await store.addMailContact({ kind: 'other', label: '', project_id: null, ...fresh, ...patch, match }); return () => store.deleteMailContact(id); }
  await store.updateMailContact(was.id, patch);
  return () => store.updateMailContact(was.id, Object.fromEntries(Object.keys(patch).map((k) => [k, was[k] ?? null])));
}
// A supplier is the whole company, unless the address is a public one; a client or another contact is one person.
export const matchFor = (addr, kind) => (kind === 'supplier' && domain(addr) ? `@${domain(addr)}` : addr);
const label = (match, name) => (match.startsWith('@') ? '' : String(name || '').slice(0, 120));
export const markSender = (addr, kind, name = '') => { const match = matchFor(addr, kind); return put(match, { kind }, { label: label(match, name) }); };
export const saveRule = (match, pid, { kind = 'other', name = '' } = {}) => put(match, { project_id: pid }, { kind, label: label(match, name) });

// ---------- the choice while filing ----------
// Whom a rule could cover: this one address, and everybody at the company. Several people: only the company they share.
export function ruleFor(addrs) {
  const all = [...new Set(addrs)], doms = [...new Set(all.map(domain))];
  return [all.length === 1 && all[0], doms.length === 1 && doms[0] && `@${doms[0]}`].filter(Boolean);
}
export function ruleHtml(id, addrs, value = '') {
  const opts = ruleFor(addrs); if (!opts.length) return '';
  const option = (v, l) => `<option value="${esc(v)}" ${v === value ? 'selected' : ''}>${esc(l)}</option>`;
  return `<label class="mr-l" for="${id}">${tr('From now on')}</label><select id="${id}" class="mr-s" data-mr>${option('', tr('No rule: only what is here'))}${opts.map((m) => option(m, tr(m.startsWith('@') ? 'Always there: everyone at {who}' : 'Always there: {who}', { who: m }))).join('')}</select>`;
}
// Suppliers and architects work on several projects: a rule would put the rest of their email in the wrong place.
export function ruleWarning(match, pid, { list, projects, contacts }) {
  if (!match) return '';
  const ref = (id) => projects.find((p) => p.id === id)?.ref, now = contacts.find((c) => c.match === match)?.project_id;
  if (now && now !== pid && ref(now)) return tr('A rule already sends {who} to {ref}. This one takes its place.', { who: match, ref: ref(now) });
  const other = [...new Set(list.filter((m) => theirs(m).some((a) => covers(match, a))).flatMap((m) => m.projects || []))].filter((id) => id !== pid).map(ref).filter(Boolean);
  if (other.length) return tr('Careful: {who} also writes about {refs}. With a rule, new emails about those would come here too.', { who: match, refs: other.slice(0, 3).join(', ') + (other.length > 3 ? '…' : '') });
  return contactOf(match, contacts)?.kind === 'supplier' ? tr('Careful: {who} is a supplier, and suppliers write about many projects.', { who: match }) : '';
}

// ---------- the list of rules ----------
export const rulesOf = (contacts, pid = null) => contacts.filter((c) => c.project_id && (!pid || c.project_id === pid));
export function rulesList(rules, projects = []) {
  return `<ul class="mail-contacts">${rules.map((c) => {
    const p = projects.find((x) => x.id === c.project_id);
    return `<li data-rule="${esc(c.id)}"><strong>${esc(c.match)}</strong>${c.label ? ` <span class="note">${esc(c.label)}</span>` : ''}${p ? ` → <a href="#/p/${esc(p.id)}">${esc(p.ref)}</a> <span class="note">${esc(p.name)}</span>` : ''} <button type="button" class="q-link" data-rule-off aria-label="${esc(tr('Remove the rule for {who}', { who: c.match }))}">${tr('Remove the rule')}</button></li>`;
  }).join('')}</ul>`;
}
export const rulesHtml = (contacts, projects) => {
  const rules = rulesOf(contacts);
  return `<section class="ctl" data-mr-all><h2 class="panel-h">${tr('Filing rules')}</h2>
    <p class="hint">${tr('Every email from these addresses, or to them, shows on that project by itself. You make a rule while filing an email. An email filed by hand stays where it is.')}</p>
    ${rules.length ? rulesList(rules, projects) : `<p class="note">${tr('No rules yet.')}</p>`}</section>`;
};
// The rule goes, the contact stays: who they are is a separate thing.
export function bindRules(root, again = async () => {}) {
  $$('[data-rule-off]', root).forEach((b) => b.addEventListener('click', async () => {
    const id = b.closest('[data-rule]').dataset.rule, set = (pid) => store.updateMailContact(id, { project_id: pid }), failed = (err) => toast(tr(err.message), { tone: 'error' });
    b.disabled = true;
    try {
      const c = (await store.listMailContacts()).find((x) => x.id === id); if (!c?.project_id) { await again(); return; }
      await set(null);
      toast(tr('The rule for {who} is gone.', { who: c.match }), { tone: 'ok', undo: () => set(c.project_id).then(again).then(() => toast(tr('Undone.'), { tone: 'ok' })).catch(failed) });
      await again();
    } catch (err) { b.disabled = false; failed(err); }
  }));
}
