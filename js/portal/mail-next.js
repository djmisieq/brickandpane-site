// What comes after a finished conversation (10 rounds of the mail, round 2, 26.12.2026). STAFF ONLY, like mail.js.
// Closed, put off, answered, archived: the conversation leaves the list it was in, and the next one of THAT list opens
// by itself, on the phone too; so it does when one is given to a colleague, or filed from "Not on a project". A person can switch that off on the spot (kept in this browser); then a line over the
// conversation names the next one. When it left the list for another reason (somebody else changed it), nothing
// moves under the reader: there is only the line.
import { esc, $, toast } from './core.js';
import { tr } from './i18n.js';
import { ICON } from './icons.js';
import { MI } from './mail-compose.js';

const KEY = 'bp-mail-after';
const goesOn = () => { try { return localStorage.getItem(KEY) !== 'stay'; } catch { return true; } };
const keep = (on) => { try { localStorage.setItem(KEY, on ? 'next' : 'stay'); } catch { /* private mode: for this page only */ } };

let walk = { key: '', ids: [] }; // the list as it was when the open conversation was still in it
let done = null; // just finished by this person: { id, said, till }
let note = null; // the line on the screen: { at, said, from, next, went }
let wentAt = 0;

// on: answered, but still waiting for us (an acknowledgement), so it stays in the list: the person goes on all the same.
export const finished = (t, said, on = false) => { done = { id: t.id, said, on, till: Date.now() + 8000 }; };
// Was this conversation left behind by going on from it? Then its Undo brings it back on the screen.
export const wentFrom = (id) => !!note?.went && note.from.id === id;
// The one Undo of an open conversation: everything back, said in one word, and the conversation on the screen again.
export const undoing = (id, open) => (run) => () => Promise.resolve().then(run).then((result) => {
  if (result === null) return;
  toast(tr('Undone.'), { tone: 'ok' });
  if (open && wentFrom(id) && $('[data-mx]')) open(id);
}).catch((err) => toast(tr(err.message), { tone: 'error' }));

const next = (id, shown) => {
  const at = walk.ids.indexOf(id), there = new Set(shown.map((t) => t.id));
  return [...walk.ids.slice(at + 1), ...walk.ids.slice(0, Math.max(at, 0)).reverse()].find((x) => there.has(x)) || shown[0]?.id || null;
};
// Asked before every drawing: sel is the open conversation, shown the list. { to } = open that one instead (null: the
// list has ended), otherwise nothing changes.
export function step(sel, shown, key) {
  const ids = shown.map((t) => t.id);
  if (!sel || walk.key !== key) { walk = { key, ids }; if (sel && note?.at !== sel.id) note = null; return null; }
  const stays = ids.includes(sel.id), rest = stays ? shown.filter((t) => t.id !== sel.id) : shown;
  if (stays && !(done?.on && done.id === sel.id && Date.now() < done.till && goesOn() && rest.length)) { walk.ids = ids; if (note && note.at !== sel.id) note = null; return null; }
  if (!walk.ids.includes(sel.id)) return null; // opened by a link: it never was in this list
  const to = next(sel.id, rest), f = done?.id === sel.id && Date.now() < done.till ? done : null;
  if (f && goesOn()) {
    done = null; wentAt = Date.now(); walk.ids = ids;
    note = { at: to, said: f.said, from: { id: sel.id }, went: true };
    return { to };
  }
  note = { at: sel.id, said: f?.said || (note?.at === sel.id && !note.went && note.said) || '', next: to && shown.find((t) => t.id === to), went: false };
  return null;
}

// The line over the conversation (or over the empty pane, when that was the last one).
export function nextLine(t) {
  if (note && note.at !== (t?.id || null)) note = null;
  if (!note) return '';
  const b = (attr, text, cls = '') => `<button type="button" class="mn-b${cls}" ${attr}>${text}</button>`;
  const how = !note.said ? '' : goesOn() ? b(`data-mn-how="stay" title="${esc(tr('From now on stay on a finished email'))}"`, tr('Always stay')) : b(`data-mn-how="next" title="${esc(tr('From now on open the next one by itself'))}"`, tr('Always go on'));
  if (note.went) return `<div class="mn is-went" data-mn role="status"><p>${MI.done}<span>${esc(note.said)} ${t ? tr('This is the next one.') : tr('That was the last one in this list.')}</span></p><div class="mn-a">${b('data-mn-back', tr('Back to it'))}${how}</div></div>`;
  const n = note.next;
  return `<div class="mn" data-mn role="status"><p>${MI.done}<span>${esc(note.said || tr('No longer in this list.'))}${n ? '' : ` ${tr('That was the last one in this list.')}`}</span></p><div class="mn-a">${n ? b(`data-mn-next="${esc(n.id)}"`, `<span>${esc(tr('Next: {who}', { who: `${n.party}${n.subject ? `, ${n.subject}` : ''}` }))}</span>${ICON.arrow}`, ' is-main') : ''}${how}</div></div>`;
}
// open(id): shows that conversation in place of this one.
export function bindNext(root, open) {
  $('[data-mn-back]', root)?.addEventListener('click', () => open(note.from.id));
  $('[data-mn-next]', root)?.addEventListener('click', (e) => open(e.currentTarget.dataset.mnNext));
  $('[data-mn-how]', root)?.addEventListener('click', (e) => { const on = e.currentTarget.dataset.mnHow === 'next', to = note.next?.id; keep(on); if (on && to) open(to); else e.currentTarget.replaceWith(Object.assign(document.createElement('span'), { className: 'mn-ok', textContent: tr(on ? 'The next one opens by itself from now on.' : 'From now on it stays open.') })); });
}
// A double click, or E held down, must not finish the conversation that has just come under the hand as well. What opens
// or belongs to an answer, and Back on a phone, finish nothing: let through at once (R straight after sending is the usual way on).
document.addEventListener('click', (e) => { if (Date.now() - wentAt < 450 && e.target.closest?.('[data-mx-read]') && !e.target.closest('[data-mn], [data-mx-back], [data-mx-act], [data-mx-do], [data-mp], [data-mx-offer-reply], [data-mw-go], [data-ms="attach"], .mx-more > summary, .mx-cwrap')) { e.preventDefault(); e.stopPropagation(); } }, true);
