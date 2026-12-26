// The menu of the CRM as icons while somebody works in Email on a computer (round 4, 26.12.2026): its 150 px go to the
// conversation, so the project panel fits beside the list and the email on a laptop. Folded by itself on a screen up to
// 1500 px; what a person chooses with the button at its foot is kept in this browser, for that person. The order, the
// counters and every other screen stay as they were.
import { $, $$ } from './core.js';
import { tr } from './i18n.js';

const computer = matchMedia('(min-width:1100px)'), laptop = matchMedia('(max-width:1499px)');
let who = '', here = false, nav = null;
const mine = {}; // the choice for this page, when the browser keeps nothing (private mode)
const key = () => `bp-menu-icons-${who}`;
const chosen = () => { if (who in mine) return mine[who]; try { return localStorage.getItem(key()); } catch { return null; } };
const folded = () => { const c = chosen(); return here && computer.matches && (c === null ? laptop.matches : c === '1'); };

function apply() {
  const on = folded(), b = nav && $('[data-menu-fold]', nav);
  document.body.classList.toggle('menu-icons', on);
  if (!b) return;
  b.hidden = !here;
  b.setAttribute('aria-expanded', String(!on));
  const say = tr(on ? 'Show the names in the menu' : 'Fold the menu to icons');
  b.title = say; $('span', b).textContent = say;
  $$('.side-list a, .side-more', nav).forEach((a) => { if (on) a.title = $('.side-t', a).textContent; else a.removeAttribute('title'); });
}
// Before a screen is drawn, so it is measured at its final width.
export function menuFor(screen, user) { who = user || ''; here = screen === 'mail'; apply(); }
// After the menu itself is drawn (admin.js sideNav).
export function foldButton(side) {
  nav = side;
  $('.side-foot', side).insertAdjacentHTML('afterbegin', '<button type="button" class="side-fold" data-menu-fold aria-controls="side-nav"><svg class="ico" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m13 7-5 5 5 5M18 7l-5 5 5 5"/></svg><span></span></button>');
  $('[data-menu-fold]', side).addEventListener('click', () => { const v = folded() ? '0' : '1'; mine[who] = v; try { localStorage.setItem(key(), v); } catch { /* private mode */ } apply(); });
  apply();
}
[computer, laptop].forEach((m) => m.addEventListener('change', apply));
