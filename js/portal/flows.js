// CRM UI 3 — E (flows and forms, 28.11.2026). Used by the CRM and by the shared panels (ui.js) the client portal uses too.
// Two things every form on the project card needs on a phone:
// 1) an error said where it happened: the field is marked (aria-invalid), the reason is written under it and the
//    cursor goes there; the same words go to the toast, which a screen reader announces;
// 2) a form opened from a quick action as a bottom sheet in place: the form stays where it is in the page (so a live
//    redraw keeps what was typed, and every selector keeps working), it is lifted over the page with a backdrop, the
//    rest of the page is inert, and its save button stays on the bottom edge.
import { $, $$, toast, esc } from './core.js';
import { tr } from './i18n.js';
import { ICON } from './icons.js';

export const isPhone = () => matchMedia('(max-width:767px)').matches;

// ---------- errors at the field ----------
const errId = (el) => `${el.id || el.name || 'f'}-err`;
export function clearInvalid(el) {
  if (!el) return;
  el.removeAttribute('aria-invalid');
  const id = errId(el);
  document.getElementById(id)?.remove();
  const by = (el.getAttribute('aria-describedby') || '').split(' ').filter((x) => x && x !== id);
  if (by.length) el.setAttribute('aria-describedby', by.join(' ')); else el.removeAttribute('aria-describedby');
}
// Marks the field, writes why under it, puts the cursor there and says it in the toast. Returns false, so a handler
// can `return invalid(...)`.
export function invalid(el, msg, { quiet = false } = {}) {
  if (!el) { toast(msg, { tone: 'error' }); return false; }
  clearInvalid(el);
  el.setAttribute('aria-invalid', 'true');
  const id = errId(el), p = document.createElement('span');
  p.className = 'field-err'; p.id = id; p.textContent = msg;
  const host = el.closest('.field, .linker, label.consent, .q-field') || el;
  if (host === el || host.tagName === 'LABEL') host.after(p); else host.append(p);
  el.setAttribute('aria-describedby', [el.getAttribute('aria-describedby'), id].filter(Boolean).join(' '));
  if (!el.dataset.errBound) {
    el.dataset.errBound = '1';
    const off = () => clearInvalid(el);
    el.addEventListener('input', off); el.addEventListener('change', off);
  }
  el.focus({ preventScroll: true });
  // Brought into view only when it is off screen, and at once: a moving page under a finger or a stylus is worse.
  const r = el.getBoundingClientRect(); if (r.top < 64 || r.bottom > innerHeight - 96) el.scrollIntoView({ block: 'center' });
  if (!quiet) toast(msg);
  return false;
}
export const clearForm = (form) => $$('[aria-invalid="true"]', form).forEach(clearInvalid);

// ---------- bottom sheet in place ----------
let cur = null; // { form, head, bg, inerted, back, key, onEsc }
export const sheetKey = () => cur?.key || null;

function undo() {
  if (!cur) return;
  const { form, head, bg, inerted, onEsc } = cur;
  form.classList.remove('e-sheet'); form.removeAttribute('role'); form.removeAttribute('aria-modal'); form.removeAttribute('aria-labelledby');
  head.remove(); bg.remove(); inerted.forEach((el) => { el.inert = false; });
  document.body.classList.remove('e-sheet-open');
  document.removeEventListener('keydown', onEsc, true);
  cur = null;
}
// Closes the sheet and gives back its key. keep: a redraw is about to open it again, so the focus is left alone.
export function closeSheet({ keep = false } = {}) {
  if (!cur) return null;
  const back = cur.back, key = cur.key, alive = cur.form.isConnected;
  undo();
  if (!keep && alive && back?.isConnected) back.focus({ preventScroll: true });
  return key;
}
// Opens `form` as a sheet titled `title`; focus goes to `focusSel` inside it. On a computer it does nothing and
// returns false (the form is in view already, on the side).
export function openSheet(form, { title, key, focus: focusSel } = {}) {
  if (!form || !isPhone()) return false;
  if (cur) undo();
  const back = document.activeElement;
  const hid = `e-sheet-h-${key || 'x'}`;
  const head = document.createElement('div');
  head.className = 'e-sheet-head';
  head.innerHTML = `<span class="qd-grip" aria-hidden="true"></span><h2 class="qd-h" id="${esc(hid)}">${esc(title || '')}</h2><button type="button" class="qd-x" data-sheet-x aria-label="${esc(tr('Close'))}">${ICON.close || '×'}</button>`;
  form.prepend(head);
  form.classList.add('e-sheet');
  form.setAttribute('role', 'dialog'); form.setAttribute('aria-modal', 'true'); form.setAttribute('aria-labelledby', hid);
  const bg = document.createElement('div'); bg.className = 'e-sheet-bg'; bg.setAttribute('aria-hidden', 'true');
  document.body.append(bg);
  // Everything but the sheet is out of reach: each sibling on the way up from the form to <body>.
  const inerted = [];
  for (let el = form; el && el !== document.body; el = el.parentElement) {
    [...(el.parentElement?.children || [])].forEach((s) => { if (s !== el && s !== bg && !s.inert && s.tagName !== 'SCRIPT') { s.inert = true; inerted.push(s); } });
  }
  document.body.classList.add('e-sheet-open');
  const onEsc = (e) => { if (e.key === 'Escape' && !document.querySelector('dialog[open]')) { e.preventDefault(); e.stopPropagation(); closeSheet(); } };
  document.addEventListener('keydown', onEsc, true);
  cur = { form, head, bg, inerted, back, key, onEsc };
  bg.addEventListener('click', () => closeSheet());
  $('[data-sheet-x]', head).addEventListener('click', () => closeSheet());
  // Pulled down by its header past 90 px, it closes, like the CRM's other sheets.
  let y0 = null, dy = 0;
  head.addEventListener('touchstart', (e) => { if (e.target.closest('button')) return; y0 = e.touches[0].clientY; dy = 0; form.style.transition = 'none'; }, { passive: true });
  head.addEventListener('touchmove', (e) => { if (y0 == null) return; dy = Math.max(0, e.touches[0].clientY - y0); form.style.transform = `translateY(${dy}px)`; }, { passive: true });
  head.addEventListener('touchend', () => { if (y0 == null) return; y0 = null; form.style.transition = ''; form.style.transform = ''; if (dy > 90) closeSheet(); });
  form.scrollTop = 0;
  const f = focusSel && $(focusSel, form);
  (f || $('input:not([type=hidden]), select, textarea', form))?.focus({ preventScroll: true });
  return true;
}
// Leaving the page closes the sheet (its backdrop lives on <body>).
addEventListener('hashchange', () => closeSheet());

// A short question with a typed answer, in a small dialog of the page (never window.prompt): resolves to the text or
// null when closed. Optional suggestions fill a list under the field (a project's reference, for instance).
// opts.note: a line under the question; opts.choices: [{ name, label, options: [[value, label]], value }] asked too —
// then the answer is { text, [name]: value } (round 3: what a merge moves, what a withdrawal does with the project).
// opts.text === false: no text field, only the choices (or a plain confirmation).
// opts.type, opts.value, opts.label: the field as a date, say, already filled in, with its own label; opts.optional: left
// empty it answers '' (closing the dialog is still null).
export function askText(question, suggestions = [], opts = {}) {
  return new Promise((done) => {
    const dlg = document.createElement('dialog'); dlg.className = 'mx-ask ask-text';
    const lid = `ask-${Date.now()}`;
    dlg.innerHTML = `<form method="dialog" novalidate><h2 id="${lid}-h">${esc(question)}</h2>
      ${opts.note ? `<p class="note">${esc(opts.note)}</p>` : ''}
      ${opts.text === false ? '' : `${opts.label ? `<label for="${lid}">${esc(opts.label)}</label>` : ''}<input id="${lid}" name="v" type="${esc(opts.type || 'text')}" value="${esc(opts.value || '')}" autocomplete="off" ${suggestions.length ? `list="${lid}-l"` : ''} ${opts.label ? '' : `aria-labelledby="${lid}-h"`}>`}
      ${(opts.choices || []).map((c, i) => `<div class="field"><label for="${lid}-c${i}">${esc(c.label)}</label><select id="${lid}-c${i}" name="${esc(c.name)}">${c.options.map(([v, l]) => `<option value="${esc(v)}" ${v === c.value ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></div>`).join('')}
      ${suggestions.length ? `<datalist id="${lid}-l">${suggestions.slice(0, 200).map((s) => `<option value="${esc(s)}">`).join('')}</datalist>` : ''}
      <div class="mx-ask-acts"><button type="button" class="btn btn-sm btn-ghost" data-no>${esc(tr('Cancel'))}</button><button type="submit" class="btn btn-sm" value="ok">${esc(tr('OK'))}</button></div></form>`;
    dlg.setAttribute('aria-labelledby', `${lid}-h`);
    document.body.append(dlg);
    let out = null;
    dlg.querySelector('[data-no]').addEventListener('click', () => dlg.close());
    dlg.querySelector('form').addEventListener('submit', (e) => {
      e.preventDefault();
      const text = opts.text === false ? 'ok' : dlg.querySelector('input').value.trim() || (opts.optional ? '' : null);
      out = opts.choices || opts.text === false ? (text ? Object.fromEntries([['text', text], ...(opts.choices || []).map((c) => [c.name, dlg.querySelector(`[name="${c.name}"]`).value])]) : null) : text;
      dlg.close();
    });
    dlg.addEventListener('close', () => { dlg.remove(); done(out); });
    dlg.showModal(); (dlg.querySelector('input') || dlg.querySelector('select') || dlg.querySelector('[type="submit"]')).focus();
  });
}

export function confirmClientAction(effect) {
  if ($('[data-client-confirm]')) return Promise.resolve(false);
  return new Promise((resolve) => {
    const origin = location.hash;
    const dialog = document.createElement('dialog');
    dialog.className = 'mx-ask ask-text';
    dialog.dataset.clientConfirm = '1';
    dialog.setAttribute('aria-labelledby', 'client-confirm-title');
    dialog.setAttribute('aria-describedby', 'client-confirm-effect');
    dialog.innerHTML = `<h2 id="client-confirm-title">${esc(tr('Check the effect (1 of 2)'))}</h2>
      <p id="client-confirm-effect">${esc(effect)}</p>
      <div class="mx-ask-acts"><button type="button" class="btn btn-sm btn-ghost" data-client-cancel>${esc(tr('Cancel'))}</button><button type="button" class="btn btn-sm" data-client-next>${esc(tr('Continue'))}</button></div>`;
    const cancel = $('[data-client-cancel]', dialog), next = $('[data-client-next]', dialog);
    let confirmed = false;
    const dismiss = () => dialog.close();
    addEventListener('hashchange', dismiss);
    dialog.addEventListener('close', () => {
      removeEventListener('hashchange', dismiss);
      dialog.remove();
      resolve(confirmed && location.hash === origin);
    }, { once: true });
    dialog.addEventListener('keydown', (event) => { if (event.repeat && ['Enter', ' '].includes(event.key)) event.preventDefault(); });
    cancel.addEventListener('click', dismiss);
    next.addEventListener('click', (event) => {
      if (event.detail > 1) { cancel.focus(); return; }
      if (dialog.dataset.clientConfirm === '2') { confirmed = true; dismiss(); return; }
      dialog.dataset.clientConfirm = '2';
      $('#client-confirm-title', dialog).textContent = tr('Confirm the action (2 of 2)');
      next.textContent = tr('Confirm and proceed');
      cancel.focus();
    });
    document.body.append(dialog);
    dialog.showModal();
    cancel.focus();
  });
}
