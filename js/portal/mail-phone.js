// Email under one thumb (round 4, 26.12.2026). STAFF ONLY: imported by mail.js alone. On a phone the actions of the open
// conversation stand in one bar at the bottom: answer, no reply needed, put off, file, give to, more. They are the
// buttons of the conversation itself, moved there, or the actions of the list (mail-bulk.js) for this one. A row of the
// list slides: right = no reply needed, left = put off. The same is always behind "⋯" too, and everything has Undo.
import { esc, fmtDay, $, $$ } from './core.js';
import { tr } from './i18n.js';
import { ICON } from './icons.js';
import { MI } from './mail-compose.js';
import { actOn, fits, sheet } from './mail-bulk.js';
import { finished, wentFrom } from './mail-next.js';
import { returnTo } from './mail-crm.js';

const phone = matchMedia('(max-width:767px)');
const may = (kind, t) => fits(kind, t, kind === 'later' ? '' : null); // '' = some day, null = bring it back now

// ---------- the bar under the open conversation ----------
const b = (k, icon, label, say) => `<button type="button" class="btn btn-sm btn-ghost mp-b" data-mp="${k}" aria-haspopup="dialog" aria-label="${esc(`${tr(label)}: ${say}`)}">${icon}<span aria-hidden="true">${esc(tr(label))}</span></button>`;
export const phoneBar = (t) => (t.spam ? '' : `${may('later', t) ? b('later', ICON.clock, 'Put it off', tr('Put off until')) : ''}${b('project', MI.pin, 'Project', tr(t.projects.length ? 'Move to project' : 'File on project'))}${b('owner', MI.person, 'Give to', tr('Who answers this email'))}`);
// The buttons that have a place of their own on a wide screen change it with the width (a phone turned on its side).
function arrange(read) {
  const bar = $('.mx-acts', read), reply = bar && $('[data-mx-act="reply"]', bar); if (!reply) return;
  const done = $('.mc-done', read), rest = ['[data-mx-act="replyAll"]', '[data-mx-act="forward"]', '[data-mx-spam]'].map((s) => $(s, bar)).filter(Boolean);
  const nx = $('.mc-next', read);
  if (phone.matches) {
    $('.mx-more-m', bar).prepend(...rest); if (nx) rest.at(-1).after(nx);
    if (done) { const full = done.dataset.full ||= done.getAttribute('aria-label') || done.textContent.trim(), short = tr(done.hasAttribute('data-mx-wake') || !done.dataset.mxHandled ? 'Bring back' : 'No reply'); done.dataset.short = short; done.setAttribute('aria-label', full.startsWith(short) ? full : `${short}: ${full}`); reply.after(done); }
  } else {
    reply.after(...rest); if (nx) $('.mc-stage', read)?.after(nx);
    if (done) { if (done.dataset.full) done.setAttribute('aria-label', done.dataset.full); reply.after(done); }
  }
  // The line with Back stays in sight; a very long subject scrolls away with the email.
  const h = $('.mx-th-h', read); h.classList.toggle('is-long', phone.matches && h.offsetHeight > 76);
}
phone.addEventListener('change', () => { const read = $('[data-mx-read]'); if (read) arrange(read); });
// open(id): shows a conversation in place of this one.
export function bindPhone(read, t, open, o) {
  arrange(read);
  $$('.mx-more-m > :is(.btn, .mc-next)', read).forEach((x) => x.addEventListener('click', () => x.closest('details')?.removeAttribute('open')));
  const how = (kind) => ({
    after: (arg) => { returnTo(t.id, kind === 'later' ? 'state' : 'person'); if (kind === 'later' && arg) finished(t, tr('“{subject}”: put off until {date}.', { subject: t.subject || tr('(no subject)'), date: fmtDay(arg) })); if (kind === 'owner' && arg) o.gave(arg); },
    undone: () => { if (wentFrom(t.id) && $('[data-mx]')) open(t.id); },
  });
  const projectPicker = () => {
    const summary = $('[data-mc-proj]', read);
    if (summary?.parentElement.open) $('[data-mc-q]', read)?.focus();
    else summary?.click();
  };
  $$('[data-mp]', read).forEach((x) => x.addEventListener('click', () => {
    const kind = x.dataset.mp;
    if (kind !== 'project') { actOn(kind, t, x, how(kind)); return; }
    if (!t.sug || t.projects.length) { projectPicker(); return; }
    const choices = [['suggested', MI.pin, `${t.sug.p.ref} · ${t.sug.p.name} (${t.sug.why[0]})`, () => o.file(t.sug.p)], ['project', ICON.search, tr('Another project…'), projectPicker]];
    if (o.canStart) choices.push(['start', MI.pen, tr('Start a project'), o.start]);
    const d = sheet(tr('File on project'), choices.map(([k, ic, l]) => `<button type="button" class="mxp-o" data-mp-file="${k}">${ic}<span>${esc(l)}</span></button>`).join(''), x);
    choices.forEach(([k, , , go]) => $(`[data-mp-file="${k}"]`, d).addEventListener('click', () => { d.close(); go(); }));
    $('.mxp-o', d).focus();
  }));
  $('[data-mx-early]', read)?.addEventListener('click', (e) => {
    conv.all = true; const box = $('.mx-msgs', read); box.classList.add('is-all'); e.currentTarget.hidden = true;
    $('.is-early > summary', box)?.focus({ preventScroll: true });
  });
}

// ---------- the earlier emails of a conversation ----------
// What was read before stands behind one line, so the newest email is on the first screen. An email that was unread when
// the conversation was opened, or one I unfolded, is never hidden.
let conv = { id: '', all: false, fresh: new Set() };
export function earlier(t, isOpen) {
  if (conv.id !== t.id) conv = { id: t.id, all: false, fresh: new Set(t.ms.filter((m) => m.unread).map((m) => m.id)) };
  const quiet = conv.all ? [] : t.ms.filter((m, i) => !isOpen(m, i) && !conv.fresh.has(m.id));
  return new Set(quiet.length > 1 ? quiet.map((m) => m.id) : []);
}
export const earlyLine = (ids) => (ids.size ? `<button type="button" class="mx-early" data-mx-early>${esc(tr('Show {n} earlier emails', { n: ids.size }))}</button>` : '');

// ---------- the list ----------
const SLIDE = { 1: ['done', 'No reply', MI.done], [-1]: ['later', 'Put it off', ICON.clock] };
// Rows out of sight are not laid out (css content-visibility), so their height is told: as measured on the rows in sight,
// or a list drawn again would move under the reader (letters enlarged on the phone, a half pixel times a hundred rows).
const heights = new Map();
const KINDS = [['--mx-rh-now', '.mx-li:not(.has-sug)'], ['--mx-rs-now', '.mx-li.has-sug']];
function tellHeights(list) {
  const key = `${innerWidth} ${!!list.closest('.is-dense')}`, was = heights.get(key) || {};
  KINDS.forEach(([v]) => { if (was[v]) list.style.setProperty(v, `${was[v]}px`); });
  requestAnimationFrame(() => requestAnimationFrame(() => { // the browser knows what is in sight after its first frame
    if (!list.isConnected || !list.checkVisibility()) return;
    const now = { ...was };
    KINDS.forEach(([v, q]) => { const li = $$(q, list).find((x) => $('.mx-row', x).checkVisibility({ contentVisibilityAuto: true })); if (li) now[v] = Math.round((li.getBoundingClientRect().height - parseFloat(getComputedStyle(li).borderTopWidth)) * 100) / 100; });
    heights.set(key, now);
  }));
}
export function bindList(app, shown) {
  // The menus over the list are sheets on a phone: the way out is a button at the thumb.
  $$('.mx-filt-m, .mx-view-m', app).forEach((m) => {
    m.insertAdjacentHTML('beforeend', `<div class="mp-ok"><button type="button" class="btn">${esc(tr('Show the list ({n})', { n: shown.length }))}</button></div>`);
    $('.mp-ok button', m).addEventListener('click', () => { const d = m.closest('details'); d.open = false; $('summary', d).focus({ preventScroll: true }); });
  });
  const list = $('.mx-rows', app); if (!list) return;
  tellHeights(list);
  let s = null;
  const end = () => { if (!s) return; const { li, row, back } = s; s = null; li.classList.remove('is-sliding'); row.style.transform = ''; back?.remove(); };
  list.addEventListener('pointerdown', (e) => {
    end();
    const li = e.target.closest('.mx-li');
    // The edges belong to the phone's own "back"; ticking is a tap on the row.
    if (e.pointerType !== 'touch' || !e.isPrimary || !li || e.target.closest('.mx-rm') || e.clientX < 24 || e.clientX > innerWidth - 24 || $('.mx.is-tapping', app)) return;
    s = { li, id: e.pointerId, row: $('.mx-row', li), t: shown.find((t) => t.id === li.dataset.li), x: e.clientX, y: e.clientY, dx: 0, side: 0, back: null };
  });
  list.addEventListener('pointermove', (e) => {
    if (!s || e.pointerId !== s.id || !s.t) return;
    const dx = e.clientX - s.x;
    if (!s.side) { if (Math.abs(dx) < 12 || Math.abs(dx) < 1.5 * Math.abs(e.clientY - s.y)) return; try { s.li.setPointerCapture(e.pointerId); } catch { /* lifted already */ } }
    const side = dx > 0 ? 1 : -1, [kind, label, icon] = SLIDE[side];
    if (side !== s.side) { // which way it goes now, and whether it may
      s.side = side; s.may = may(kind, s.t); s.back?.remove(); s.li.classList.add('is-sliding');
      s.li.insertAdjacentHTML('afterbegin', `<span class="mp-back${side < 0 ? ' is-left' : ''}${s.may ? '' : ' is-no'}" aria-hidden="true">${icon}<span>${esc(tr(s.may ? label : 'Nobody is waiting'))}</span></span>`); s.back = $('.mp-back', s.li);
    }
    s.dx = dx; s.far = s.may && Math.abs(dx) >= Math.min(120, s.li.offsetWidth * 0.3);
    s.back.classList.toggle('is-far', s.far);
    s.row.style.transform = `translateX(${s.may ? dx : dx * 0.2}px)`;
  });
  list.addEventListener('pointerup', (e) => {
    if (!s || e.pointerId !== s.id) return;
    const { side, far, t, li } = s; end();
    if (!side) return;
    // A slide is not a tap: the click that may follow opens nothing.
    const stop = (x) => { x.preventDefault(); x.stopPropagation(); }; li.addEventListener('click', stop, { capture: true, once: true }); setTimeout(() => li.removeEventListener('click', stop, true), 350);
    if (far) actOn(SLIDE[side][0], t, null);
  });
  list.addEventListener('pointercancel', end);
}
