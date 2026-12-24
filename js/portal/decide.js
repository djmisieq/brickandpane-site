// The client approves nothing in the portal (0092): they agree by phone, by email or with a signed contract, and the
// team writes down who agreed, how and on what day. One window for a document, a change and a handover.
import { store } from './store.js';
import { esc, $, toast, fmtDay } from './core.js';
import { invalid, clearForm } from './flows.js';
import { tr } from './i18n.js';

export const HOW = { phone: 'By phone', email: 'By email', contract: 'Signed contract', meeting: 'In person', other: 'Another way' };
const ANSWERS = { quote: ['Accepted', 'Changes requested'], document: ['Approved', 'Changes requested'], change: ['Approved', 'Rejected'], handover: ['Everything as agreed', 'Reported issues'] };

// "Jo Client, by phone, 3 Dec": for the team only, the portal shows no dates.
export const agreedLine = (x) => (x?.agreed_by ? [x.agreed_by, x.agreed_how && tr(HOW[x.agreed_how] || x.agreed_how), x.agreed_on && fmtDay(x.agreed_on)].filter(Boolean).join(' · ') : '');

export const recordButton = (what, id, title, kind = what) => `<button type="button" class="btn btn-sm" data-record="${esc(what)}" data-record-kind="${esc(kind)}" data-record-id="${esc(id)}" data-record-title="${esc(title)}">${tr('Record the client’s decision')}</button>`;

export function askDecision({ what, kind = what, id, title, people = [] }) {
  const [yes, no] = ANSWERS[kind] || ANSWERS.document, today = new Date(Date.now() - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
  const dlg = document.createElement('dialog'); dlg.className = 'mx-ask ask-text'; dlg.setAttribute('aria-labelledby', 'rec-h');
  dlg.innerHTML = `<form method="dialog" novalidate data-record-form><h2 id="rec-h">${esc(tr('Record the client’s decision'))}</h2>
    <p class="note">${esc(title)}</p>
    <div class="field"><label for="rec-d">${tr('What did they say?')}</label><select id="rec-d" name="decision"><option value="approved">${esc(tr(yes))}</option><option value="refused">${esc(tr(no))}</option></select></div>
    <div class="field"><label for="rec-w">${tr('Who answered')}</label><input id="rec-w" name="who" maxlength="200" autocomplete="off" list="rec-l" value="${esc(people[0] || '')}"><datalist id="rec-l">${people.map((p) => `<option value="${esc(p)}">`).join('')}</datalist></div>
    <div class="field"><label for="rec-o">${tr('How')}</label><select id="rec-o" name="how"><option value="">${tr('Select')}</option>${Object.entries(HOW).map(([k, v]) => `<option value="${k}">${esc(tr(v))}</option>`).join('')}</select></div>
    <div class="field"><label for="rec-t">${tr('On what day')}</label><input id="rec-t" name="on" type="date" max="${today}" value="${today}"></div>
    <div class="field"><label for="rec-n">${tr('Note')}</label><textarea id="rec-n" name="note" rows="2" maxlength="2000"></textarea><span class="hint">${tr('The client sees the note in the portal.')}</span></div>
    <div class="mx-ask-acts"><button type="button" class="btn btn-sm btn-ghost" data-no>${esc(tr('Cancel'))}</button><button type="submit" class="btn btn-sm">${esc(tr('Save'))}</button></div></form>`;
  document.body.append(dlg);
  const f = $('form', dlg), back = document.activeElement;
  $('[data-no]', dlg).addEventListener('click', () => dlg.close());
  dlg.addEventListener('close', () => { dlg.remove(); if (back?.isConnected) back.focus(); });
  f.addEventListener('submit', async (e) => {
    e.preventDefault(); clearForm(f);
    const v = { decision: f.decision.value, who: f.who.value.trim(), how: f.how.value, on: f.on.value, note: f.note.value.trim() };
    if (v.who.length < 2) return invalid(f.who, tr('Write who answered.'));
    if (!v.how) return invalid(f.how, tr('Choose how they answered.'));
    if (!v.on || v.on > today) return invalid(f.on, tr('The day of the decision is not right.'));
    if ((v.decision === 'refused' || v.how === 'other') && v.note.length < 3) return invalid(f.note, tr('Write a few words in the note.'));
    const btn = $('[type="submit"]', f); if (btn.disabled) return; btn.disabled = true;
    try { await store.recordDecision(what, id, v); dlg.close(); toast(tr('Decision recorded.'), { tone: 'ok' }); } catch (err) { btn.disabled = false; toast(tr(err.message), { tone: 'error' }); }
  });
  dlg.showModal(); f.decision.focus();
}
