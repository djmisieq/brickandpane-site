/* Brick & Pane — site behaviour. No dependencies. */
import { readList, writeList, addToList, clearList, nextRef, encodeList, decodeList, mergeIntoList } from './openings-list.js';
import { hasSession, startAccountList } from './account-list.js';
import { SUPABASE_URL } from './portal/config.js';
import { saveFiles, loadFiles, clearFiles } from './file-draft.js';
import { layoutName } from './layouts.js';
import { captcha } from './captcha.js';

(() => {
  const PL = document.documentElement.lang === 'pl';
  const t = (en, pl) => (PL ? pl : en);
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];

  /* ---------- where the visit started (sent with an enquiry, see privacy notice) ---------- */
  // First page of this tab's session only, kept in sessionStorage (no cookies). The landing page keeps just
  // campaign tags and the product links' own parameters, so sign-in codes or references never leave the browser.
  const ATTR = 'bp-attribution';
  const KEEP = /^(utm_\w+|role|type|system|material|topic|config|glass|w|h)$/;
  try {
    if (!sessionStorage.getItem(ATTR)) {
      const q = new URLSearchParams(location.search);
      const kept = new URLSearchParams([...q].filter(([k]) => KEEP.test(k))).toString();
      sessionStorage.setItem(ATTR, JSON.stringify({
        utm_source: q.get('utm_source') || '', utm_medium: q.get('utm_medium') || '', utm_campaign: q.get('utm_campaign') || '',
        landing_page: (location.pathname + (kept ? `?${kept}` : '')).slice(0, 500),
      }));
    }
  } catch { /* storage blocked: the enquiry simply goes without it */ }
  const attribution = () => { try { return JSON.parse(sessionStorage.getItem(ATTR) || '{}'); } catch { return {}; } };

  /* ---------- header & navigation ---------- */
  const header = $('.site-header');
  const nav = $('#primary-nav');
  const toggle = $('.menu-toggle');
  const desktopNav = matchMedia('(min-width:1100px) and (min-width:68.75em)');

  const navTop = () => nav?.style.setProperty('--nav-top', `${Math.max(0, header.getBoundingClientRect().bottom)}px`);
  const setMenu = (open) => {
    if (!nav || !toggle) return;
    if (open) {
      navTop();
      $$('.has-sub[data-current] .sub-toggle', nav).forEach((b) => b.setAttribute('aria-expanded', 'true'));
    }
    nav.classList.toggle('is-open', open);
    toggle.setAttribute('aria-expanded', String(open));
    $('.menu-toggle-label', toggle).textContent = open ? t('Close', 'Zamknij') : 'Menu';
    document.body.classList.toggle('nav-open', open);
    // Keep the focus order aligned with what is visible in the open mobile menu.
    $$('.skip, main, .site-footer, .action-bar, .header-cta, .header-inner > .brand, .header-inner > .list-btn, .list-fab')
      .forEach((el) => { el.inert = open; });
    if (open) $('a, button', nav)?.focus();
  };
  addEventListener('resize', () => { if (nav?.classList.contains('is-open')) navTop(); });
  toggle?.addEventListener('click', () => setMenu(!nav.classList.contains('is-open')));
  nav?.addEventListener('click', (e) => { if (e.target.closest('a')) setMenu(false); });
  document.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || !nav?.classList.contains('is-open')) return;
    if (e.key === 'Escape') { setMenu(false); toggle.focus(); return; }
    if (e.key !== 'Tab') return;
    const visible = (selector) => $$(selector, nav).filter((el) => el.getClientRects().length);
    const order = [toggle, ...visible('ul a, ul button'), ...visible('.nav-login, .nav-cta'), ...visible('.lang-switch a')];
    const i = order.indexOf(document.activeElement);
    const next = i < 0 ? 1 : (i + (e.shiftKey ? -1 : 1) + order.length) % order.length;
    e.preventDefault();
    order[next].focus();
  });
  desktopNav.addEventListener('change', (e) => { if (e.matches) setMenu(false); });

  // Dropdowns (desktop: floating panel; mobile: accordion inside the menu)
  const subs = $$('.sub-toggle');
  const closeSubs = (except) => subs.forEach((b) => { if (b !== except) b.setAttribute('aria-expanded', 'false'); });
  subs.forEach((b) => b.addEventListener('click', (e) => {
    e.stopPropagation();
    const open = b.getAttribute('aria-expanded') !== 'true';
    closeSubs(b); b.setAttribute('aria-expanded', String(open));
  }));
  document.addEventListener('click', (e) => { if (!e.target.closest('.has-sub') && desktopNav.matches) closeSubs(); });
  $$('.has-sub').forEach((li) => li.addEventListener('focusout', (e) => { if (!li.contains(e.relatedTarget) && desktopNav.matches) closeSubs(); }));
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    const open = subs.find((b) => b.getAttribute('aria-expanded') === 'true');
    if (open && desktopNav.matches) { closeSubs(); open.focus(); }
  });

  // House explorer: hovering a list item lights up its opening in the drawing, and the other way round.
  $$('[data-explorer]').forEach((ex) => {
    const set = (n) => $$('[data-hot]', ex).forEach((el) => el.classList.toggle('is-hot', el.dataset.hot === n));
    $$('[data-hot]', ex).forEach((el) => {
      el.addEventListener('mouseenter', () => set(el.dataset.hot));
      el.addEventListener('focusin', () => set(el.dataset.hot));
      el.addEventListener('mouseleave', () => set(null));
      el.addEventListener('focusout', () => set(null));
    });
  });

  // Small screens: matrix tables become stacked cards, so give each cell its column name.
  const labelTable = (table) => {
    if (table.matches('[role=grid]')) return; // CRM sheets (js/portal/grid.js) lay themselves out on phones
    const heads = $$('thead th', table).map((th) => th.textContent.trim());
    if (!heads.length) return;
    $$('tbody tr', table).forEach((row) => [...row.cells].forEach((cell, i) => {
      if (!cell.dataset.label && heads[i] && cell.colSpan === 1) cell.dataset.label = heads[i];
    }));
    // The product matrix already has its own mobile layout.
    if (!table.classList.contains('matrix')) table.classList.add('has-labels');
  };
  $$('table').forEach(labelTable);
  new MutationObserver((changes) => {
    // When the form, navigation or status changes, leave unrelated tables alone.
    const changed = new Set();
    changes.forEach((change) => {
      const table = change.target.closest?.('table');
      if (table) changed.add(table);
      for (const node of change.addedNodes) {
        if (!(node instanceof Element)) continue;
        if (node.matches('table')) changed.add(node);
        $$('table', node).forEach((added) => changed.add(added));
      }
    });
    changed.forEach(labelTable);
  }).observe(document.body, { childList: true, subtree: true });

  // Hide the sticky mobile action bar while typing so it never covers a field.
  document.addEventListener('focusin', (e) => { if (e.target.matches('input, select, textarea')) document.body.classList.add('is-typing'); });
  document.addEventListener('focusout', () => setTimeout(() => { if (!document.activeElement?.matches?.('input, select, textarea')) document.body.classList.remove('is-typing'); }, 50));

  const syncLanguageLinks = () => $$('.lang-switch a').forEach((a) => { if (!a.hasAttribute('aria-current')) a.href = a.href.split(/[?#]/)[0] + location.search + location.hash; });
  syncLanguageLinks();
  // A handoff is applied once. Reloading or switching language must not restore removed rows or reset choices.
  const dropParams = (...keys) => {
    const url = new URL(location.href);
    if (!keys.some((key) => url.searchParams.has(key))) return;
    keys.forEach((key) => url.searchParams.delete(key));
    history.replaceState(history.state, '', url);
    syncLanguageLinks();
  };

  // The sticky action bar can wrap to two lines on narrow phones: pad the page by its real height.
  const actionBar = $('.action-bar');
  const barHeight = () => { if (actionBar?.offsetHeight) document.documentElement.style.setProperty('--action-bar-h', `${actionBar.offsetHeight}px`); };
  barHeight(); addEventListener('resize', barHeight);

  const onScroll = () => header?.classList.toggle('is-scrolled', scrollY > 8);
  addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  $$('[data-year]').forEach((el) => { el.textContent = new Date().getFullYear(); });

  /* ---------- folded technical sections: open when a link or the address points into them ---------- */
  const openTech = (hash) => {
    if (!hash || hash.length < 2) return;
    let id;
    try { id = decodeURIComponent(hash.slice(1)); } catch { return; }
    const el = document.getElementById(id);
    const d = el && (el.querySelector(':scope > .container > details.tech') || el.closest('details.tech'));
    if (d && !d.open) d.open = true;
  };
  openTech(location.hash);
  addEventListener('hashchange', () => openTech(location.hash));
  document.addEventListener('click', (e) => { const a = e.target.closest('a[href^="#"]'); if (a) openTech(a.getAttribute('href')); });

  /* ---------- on-page section nav ---------- */
  const secNav = $('.section-nav');
  if (secNav && 'IntersectionObserver' in window) {
    const links = $$('a', secNav);
    const byId = new Map(links.map((a) => [a.hash.slice(1), a]));
    const visible = new Set();
    const mark = () => {
      const current = [...byId.keys()].find((id) => visible.has(id));
      const a = byId.get(current);
      if (a?.hasAttribute('aria-current')) return;
      links.forEach((link) => link.removeAttribute('aria-current'));
      if (!a) return;
      a.setAttribute('aria-current', 'location');
      const ul = a.closest('ul');
      // Keep the active chip fully visible without scrolling the document or overriding keyboard focus.
      if (ul.contains(document.activeElement) || !ul.clientWidth) return;
      const chip = a.getBoundingClientRect();
      const bounds = ul.getBoundingClientRect();
      if (chip.left < bounds.left || chip.right > bounds.right) {
        ul.scrollBy({ left: chip.left - bounds.left - (ul.clientWidth - chip.width) / 2, behavior: 'instant' });
      }
    };
    const so = new IntersectionObserver((entries) => {
      entries.forEach((en) => (en.isIntersecting ? visible.add(en.target.id) : visible.delete(en.target.id)));
      mark();
    }, { rootMargin: '-35% 0px -60% 0px' });
    byId.forEach((_, id) => { const el = document.getElementById(id); if (el) so.observe(el); });
  }

  /* ---------- sizing tools (lift & slide, slim sliding, bi-fold) ---------- */
  // Indicative envelopes for each system class. Update from the certified system data sheets.
  const GLASS = { // total glass thickness in mm; glass weighs ~2.5 kg per m² per mm
    d: { t: 12, label: 'Double glazed' },
    dl: { t: 14.8, label: 'Double, laminated' },
    t: { t: 16, label: 'Triple glazed' },
    tl: { t: 18.8, label: 'Triple, laminated' },
  };
  // dirs: sliding panels and the direction they open (-1 left, 1 right).
  const SLIDERS = {
    'lift-slide': {
      limits: { panelKg: 400, heavyKg: 300, sashH: 3200, sashHMax: 3500, sashW: 3300, sashWMin: 700, handKg: 150, liftKg: 250 },
      okText: t('Panel weight is fine: standard rollers carry up to 300 kg, heavy-duty ones 400 kg.', 'Waga skrzydła w porządku: standardowe rolki uniosą do 300 kg, wzmocnione do 400 kg.'),
      heavyText: t('Heavy panels (300–400 kg): they need heavy-duty rollers. The doors can take it, but it changes the track and how the floor is finished at the door.', 'Ciężkie skrzydła (300–400 kg): potrzebne są wzmocnione rolki. Drzwi to udźwigną, ale zmienia to szynę i wykończenie podłogi przy drzwiach.'),
      configs: {
        '2A': { panels: 2, dirs: { 1: -1 }, open: 1 / 2, label: '2 panels — 1 sliding, 1 fixed' },
        '3T': { panels: 3, dirs: { 1: -1, 2: -1 }, open: 2 / 3, label: '3 panels on 3 tracks — 2 sliding' },
        '4C': { panels: 4, dirs: { 1: -1, 2: 1 }, open: 1 / 2, label: '4 panels — centre opening' },
        '6C': { panels: 6, dirs: { 1: -1, 2: -1, 3: 1, 4: 1 }, open: 2 / 3, label: '6 panels on 3 tracks — centre opening' },
      },
    },
    sliding: {
      limits: { panelKg: 250, heavyKg: 200, sashH: 3000, sashHMax: 3200, sashW: 2800, sashWMin: 600, handKg: 150, liftKg: 220 },
      okText: t('Panel weight is fine: the rollers of these doors carry up to 250 kg.', 'Waga skrzydła w porządku: rolki tych drzwi uniosą do 250 kg.'),
      heavyText: t('Close to the 250 kg these doors can carry (over 200 kg). If the panels get bigger, lift & slide doors are the safer choice.', 'Blisko granicy 250 kg, którą udźwigną te drzwi (ponad 200 kg). Jeśli skrzydła będą większe, bezpieczniejsze będą drzwi podnoszono-przesuwne.'),
      configs: {
        '2A': { panels: 2, dirs: { 1: -1 }, open: 1 / 2, label: '2 panels — 1 sliding, 1 fixed' },
        '2B': { panels: 2, dirs: { 0: 1, 1: -1 }, open: 1 / 2, label: '2 panels — both sliding' },
        '3T': { panels: 3, dirs: { 1: -1, 2: -1 }, open: 2 / 3, label: '3 panels on 3 tracks — 2 sliding' },
        '4C': { panels: 4, dirs: { 1: -1, 2: 1 }, open: 1 / 2, label: '4 panels — centre opening' },
      },
    },
  };
  const BIFOLD = { leafKg: 100, warnKg: 80, leafW: 1200, leafWMin: 500, leafH: 2600, leafHMax: 3000, frame: 60, stackPerLeaf: 70 };
  const FRAME = 70, OVERLAP = 70, SASH_PROFILE = 140, HEAD_SILL = 150;
  const fmt = (n, d = 0) => n.toLocaleString(PL ? 'pl-PL' : 'en-GB', { maximumFractionDigits: d, minimumFractionDigits: d });
  const partL = (totalM2, area) => {
    if (!(area > 0)) return null;
    const pct = (totalM2 / area) * 100;
    return [pct > 25 ? 'warn' : 'ok', pct > 25
      ? t(`Lots of glass: this door is ${fmt(pct)}% of the extension floor area. That's allowed. Above about 25%, Building Regulations (Part L) just ask for an energy calculation called SAP instead of the simple check. An energy assessor or your architect does it routinely, and we supply the figures. Tell them early.`,
          `Dużo szkła: te drzwi to ${fmt(pct)}% powierzchni dobudowy. To dozwolone. Powyżej ok. 25% brytyjskie przepisy (część L) wymagają po prostu obliczeń energetycznych SAP zamiast prostego sprawdzenia. Rutynowo robi je audytor energetyczny lub architekt, a my dostarczamy dane. Powiedz im o tym wcześnie.`)
      : t(`This door is ${fmt(pct)}% of the extension floor area, inside the simple 25% allowance in Building Regulations. Remember to count rooflights and other windows too.`,
          `Te drzwi to ${fmt(pct)}% powierzchni dobudowy, w granicach prostej reguły 25% z przepisów. Pamiętaj, żeby doliczyć świetliki i inne okna.`)];
  };

  const drawSlider = (svg, cfg, W, H) => {
    const vbW = 600, pad = 20;
    const s = Math.min((vbW - pad * 2) / W, 260 / H);
    const w = W * s, x0 = (vbW - w) / 2, y0 = pad, h = H * s;
    const pw = w / cfg.panels;
    let g = `<rect class="ln2" x="${x0}" y="${y0}" width="${w}" height="${h}"/>`;
    for (let i = 0; i < cfg.panels; i++) {
      const x = x0 + i * pw, dir = cfg.dirs[i];
      g += `<rect class="${dir ? 'acc' : 'ln'}" x="${x + 4}" y="${y0 + 4}" width="${pw - 8}" height="${h - 8}"/>`;
      if (dir) {
        const cx = x + pw / 2, cy = y0 + h / 2, a = Math.min(pw * 0.28, 40);
        g += `<path class="acc" d="M${cx - a * dir} ${cy}H${cx + a * dir}m${-8 * dir} -6l${8 * dir} 6l${-8 * dir} 6"/>`;
      } else {
        g += `<text class="dim" x="${x + pw / 2}" y="${y0 + h / 2 + 4}" text-anchor="middle">${t('F', 'S')}</text>`;
      }
    }
    g += `<text class="dim" x="${x0 + w / 2}" y="${y0 + h + 16}" text-anchor="middle">${fmt(W)} mm</text>`;
    svg.setAttribute('viewBox', `0 0 ${vbW} ${y0 + h + 24}`);
    svg.innerHTML = g;
  };

  const drawBifold = (svg, left, right, W, H) => {
    const n = left + right, vbW = 600, pad = 20;
    const s = Math.min((vbW - pad * 2) / W, 260 / H);
    const w = W * s, x0 = (vbW - w) / 2, y0 = pad, h = H * s, lw = w / n;
    let g = `<rect class="ln2" x="${x0}" y="${y0}" width="${w}" height="${h}"/>`;
    for (let i = 0; i < n; i++) {
      const x = x0 + i * lw;
      g += `<rect class="ln" x="${x + 3}" y="${y0 + 4}" width="${lw - 6}" height="${h - 8}"/>`;
      // Hinge chevron points to the side the leaf folds towards.
      const toLeft = i < left;
      const xa = toLeft ? x + lw - 6 : x + 6, xb = toLeft ? x + 8 : x + lw - 8;
      g += `<path class="acc" d="M${xa} ${y0 + 8}L${xb} ${y0 + h / 2}L${xa} ${y0 + h - 8}"/>`;
    }
    const door = (count, side) => (count % 2 === 1 ? (side === 'L' ? 0 : n - 1) : -1);
    [door(left, 'L'), door(right, 'R')].filter((i) => i >= 0 && n > 0).forEach((i) => {
      g += `<text class="dim" x="${x0 + i * lw + lw / 2}" y="${y0 + h - 14}" text-anchor="middle">${t('door', 'drzwi')}</text>`;
    });
    g += `<text class="dim" x="${x0 + w / 2}" y="${y0 + h + 16}" text-anchor="middle">${fmt(W)} mm</text>`;
    svg.setAttribute('viewBox', `0 0 ${vbW} ${y0 + h + 24}`);
    svg.innerHTML = g;
  };

  const DRAFT_OPENING = 'bp-draft-opening';
  // No automatic prices: every project is quoted individually by the team.
  const renderEstimate = (tool) => {
    const box = $('[data-estimate]', tool);
    if (!box) return;
    box.innerHTML = t('<span class="estimate-label">Price</span><span class="estimate-text">Every project is priced individually. Add this opening to your list or send it to us, and we’ll prepare a quote.</span>',
      '<span class="estimate-label">Wycena</span><span class="estimate-text">Każdy projekt wyceniamy indywidualnie. Dodaj ten otwór do listy albo wyślij go nam, a przygotujemy wycenę.</span>');
  };
  const bindPortalDraft = (tool, opening) => {
    const a = $('[data-tool-portal]', tool);
    if (a) a.onclick = () => { try { localStorage.setItem(DRAFT_OPENING, JSON.stringify(opening)); } catch { /* ignore */ } };
    // Build a list of several openings across product pages, then send it with the quote form.
    const add = $('[data-tool-add]', tool), note = $('[data-tool-list]', tool);
    if (add) add.onclick = () => {
      const { kg, ...o } = opening; void kg;
      const saved = addToList({ ...o, note: openingNote(o) });
      const n = readList().length;
      note.innerHTML = t(`Added as ${saved.ref}. Your list has ${n} opening${n === 1 ? '' : 's'}. <button type="button" class="linkish" data-list-open>See your list</button> · <a href="contact.html">Send the list for a quote</a>`,
        `Dodano jako ${saved.ref}. Na liście: ${countPl(n)}. <button type="button" class="linkish" data-list-open>Zobacz listę</button> · <a href="contact.html">Wyślij listę do wyceny</a>`);
      note.hidden = false;
      openList(t(`Added ${saved.ref} to your list.`, `Dodano ${saved.ref} do listy.`), add);
    };
  };

  const tool = $('[data-sizing-tool]');
  if (tool) {
    const system = tool.dataset.sizingTool || 'lift-slide';
    const f = $('form', tool);
    const out = (k, v) => { const el = $(`[data-out="${k}"]`, tool); if (el) el.textContent = v; };
    // Severity is spelled out for screen readers, not only shown by colour (WCAG 1.4.1). A screen reader hears
    // the messages once typing pauses, from a separate live region, instead of the whole panel on every key.
    const SEV = { warn: t('Check: ', 'Uwaga: '), stop: t('Out of range: ', 'Poza zakresem: ') };
    const msgBox = $('[data-messages]', tool);
    const live = document.createElement('p');
    live.className = 'visually-hidden'; live.setAttribute('aria-live', 'polite');
    msgBox.after(live);
    let liveTimer;
    const show = (msgs) => {
      msgBox.innerHTML = msgs.filter(Boolean).map(([c, txt]) => `<li class="${c === 'ok' ? '' : c}">${SEV[c] ? `<span class="visually-hidden">${SEV[c]}</span>` : ''}${txt}</li>`).join('');
      clearTimeout(liveTimer);
      liveTimer = setTimeout(() => { live.textContent = msgBox.textContent; }, 800);
    };
    const invalid = (W, H) => {
      const widthOK = Number.isInteger(W) && W >= 1200 && W <= 20000;
      const heightOK = Number.isInteger(H) && H >= 1800 && H <= 4000;
      const valid = widthOK && heightOK;
      for (const [field, ok] of [[f.width, widthOK], [f.height, heightOK]]) {
        if (ok) field.removeAttribute('aria-invalid');
        else field.setAttribute('aria-invalid', 'true');
      }
      $('[data-tool-add]', tool).disabled = !valid;
      $('[data-tool-quote]', tool).hidden = !valid;
      if (valid) return false;
      $('[data-tool-quote]', tool).removeAttribute('href');
      $('[data-elevation]', tool).replaceChildren();
      $$('[data-out]', tool).forEach((el) => { el.textContent = '—'; });
      show([['warn', t('Enter whole millimetres. Width can be 1,200–20,000 mm and height 1,800–4,000 mm.', 'Podaj pełne milimetry. Szerokość może wynosić 1200–20 000 mm, a wysokość 1800–4000 mm.')]]);
      return true;
    };

    const runSlider = () => {
      const def = SLIDERS[system], L = def.limits;
      const W = +f.width.value, H = +f.height.value, cfg = def.configs[f.config.value], glass = GLASS[f.glass.value];
      if (invalid(W, H)) return;
      const sashW = (W - 2 * FRAME + (cfg.panels - 1) * OVERLAP) / cfg.panels;
      const sashH = H - HEAD_SILL;
      const kg = (Math.max(sashW - SASH_PROFILE, 0) * Math.max(sashH - SASH_PROFILE, 0) / 1e6) * glass.t * 2.5 * 1.15;
      const totalM2 = (W * H) / 1e6;
      out('panelw', `${fmt(sashW)} mm`);
      out('weight', `${fmt(Math.round(kg / 5) * 5)} kg`);
      out('clear', `${fmt(Math.round((W * cfg.open - 100) / 10) * 10)} mm`);
      out('area', `${fmt(totalM2, 1)} m²`);
      const msgs = [];
      if (kg > L.panelKg) msgs.push(['stop', t(`At about ${fmt(kg)} kg per panel this is more than the rollers of these doors can carry (${L.panelKg} kg). Add a panel, reduce the height${system === 'sliding' ? ', or consider lift &amp; slide' : ''}.`, `Przy ok. ${fmt(kg)} kg na skrzydło to więcej, niż udźwigną rolki tych drzwi (${L.panelKg} kg). Dodaj skrzydło, zmniejsz wysokość${system === 'sliding' ? ' albo rozważ drzwi podnoszono-przesuwne' : ''}.`)]);
      else if (kg > L.heavyKg) msgs.push(['warn', def.heavyText]);
      else msgs.push(['ok', def.okText]);
      if (sashW > L.sashW) msgs.push(['stop', t(`Each panel would be about ${fmt(sashW)} mm wide, over the ${fmt(L.sashW)} mm limit. Choose a layout with more panels.`, `Każde skrzydło miałoby ok. ${fmt(sashW)} mm szerokości, ponad limit ${fmt(L.sashW)} mm. Wybierz układ z większą liczbą skrzydeł.`)]);
      if (sashW < L.sashWMin) msgs.push(['warn', t(`Panels under ~${fmt(L.sashWMin)} mm wide just add frames. Fewer panels will look better and cost less.`, `Skrzydła węższe niż ok. ${fmt(L.sashWMin)} mm to tylko więcej ram. Mniej skrzydeł będzie wyglądać lepiej i kosztować mniej.`)]);
      if (sashH > L.sashHMax) msgs.push(['stop', t(`A ${fmt(sashH)} mm panel height is outside the system range. Talk to us about a fixed glass panel above the doors or a different system.`, `Wysokość skrzydła ${fmt(sashH)} mm wykracza poza zakres systemu. Porozmawiaj z nami o stałej szybie nad drzwiami albo innym systemie.`)]);
      else if (sashH > L.sashH) msgs.push(['warn', t(`Panel height over ${fmt(L.sashH)} mm needs an extra technical check (the beam above, the glass, getting it into the house).`, `Skrzydło wyższe niż ${fmt(L.sashH)} mm wymaga dodatkowego sprawdzenia (belka nad otworem, szkło, wniesienie do domu).`)]);
      if (kg > L.liftKg) msgs.push(['warn', t('Handling: plan for a glazing robot or a crane. On a London terrace with no rear access, that can mean a road licence or parking suspension from the borough, so build it into the programme.', 'Transport: zaplanuj robota do szkła albo dźwig. W londyńskim szeregowcu bez dojazdu od tyłu może to oznaczać pozwolenie na zajęcie drogi lub zawieszenie miejsc parkingowych z urzędu dzielnicy, więc uwzględnij to w harmonogramie.')]);
      else if (kg > L.handKg) msgs.push(['warn', t('Handling: too heavy to carry by hand safely. We plan a vacuum lifter and check the route from the kerb to the opening at survey.', 'Transport: za ciężkie, żeby bezpiecznie przenieść ręcznie. Przy pomiarze planujemy przyssawkę próżniową i sprawdzamy trasę od krawężnika do otworu.')]);
      msgs.push(partL(totalM2, +f.floor.value));
      show(msgs);
      drawSlider($('[data-elevation]', tool), cfg, W, H);
      const opening = { system, width_mm: W, height_mm: H, config: f.config.value, glazing: f.glass.value, qty: 1, kg };
      renderEstimate(tool); bindPortalDraft(tool, opening);
      $('[data-tool-quote]', tool).href = `contact.html?${new URLSearchParams({ system, w: W, h: H, config: f.config.value, glass: f.glass.value, topic: 'review' })}`;
    };

    const runBifold = () => {
      const B = BIFOLD, W = +f.width.value, H = +f.height.value, glass = GLASS[f.glass.value];
      const [left, right] = f.layout.value.split('+').map(Number); const n = left + right;
      if (invalid(W, H)) return;
      const leafW = (W - 2 * B.frame) / n, leafH = H - 100;
      const kg = (Math.max(leafW - 120, 0) * Math.max(leafH - 120, 0) / 1e6) * glass.t * 2.5 * 1.2;
      const stack = (count) => (count ? count * B.stackPerLeaf + 30 : 0);
      const clear = W - 2 * B.frame - stack(left) - stack(right);
      const totalM2 = (W * H) / 1e6;
      out('panelw', `${fmt(leafW)} mm`);
      out('weight', `${fmt(Math.round(kg / 5) * 5)} kg`);
      out('clear', `${fmt(Math.round(clear / 10) * 10)} mm`);
      out('stack', `${fmt(Math.round(leafW / 10) * 10)} mm`);
      const msgs = [];
      if (kg > B.leafKg) msgs.push(['stop', t(`At about ${fmt(kg)} kg per leaf this is more than bi-fold hinges carry (${B.leafKg} kg). Add leaves or consider a slider.`, `Przy ok. ${fmt(kg)} kg na skrzydło to więcej, niż udźwigną zawiasy drzwi harmonijkowych (${B.leafKg} kg). Dodaj skrzydła albo rozważ drzwi przesuwne.`)]);
      else if (kg > B.warnKg) msgs.push(['warn', t('Heavy leaves (80–100 kg): the doors can take it, but the beam above the opening must be stiff. Your structural engineer designs it to the limit the door maker gives.', 'Ciężkie skrzydła (80–100 kg): drzwi to udźwigną, ale belka nad otworem musi być sztywna. Konstruktor projektuje ją według limitu podanego przez producenta drzwi.')]);
      else msgs.push(['ok', t(`Leaf weight is fine (comfortable up to ${B.warnKg} kg).`, `Waga skrzydła w porządku (bez problemu do ${B.warnKg} kg).`)]);
      if (leafW > B.leafW) msgs.push(['stop', t(`Each leaf would be about ${fmt(leafW)} mm wide, over the ${fmt(B.leafW)} mm limit. Choose a layout with more leaves.`, `Każde skrzydło miałoby ok. ${fmt(leafW)} mm szerokości, ponad limit ${fmt(B.leafW)} mm. Wybierz układ z większą liczbą skrzydeł.`)]);
      if (leafW < B.leafWMin) msgs.push(['warn', t('Leaves under ~500 mm wide look busy and add frames. Choose fewer leaves.', 'Skrzydła węższe niż ok. 500 mm wyglądają na zatłoczone i dodają ram. Wybierz mniej skrzydeł.')]);
      if (leafH > B.leafHMax) msgs.push(['stop', t(`A ${fmt(leafH)} mm leaf height is outside the bi-fold range. Consider a slider for this opening.`, `Wysokość skrzydła ${fmt(leafH)} mm wykracza poza zakres drzwi harmonijkowych. Rozważ drzwi przesuwne.`)]);
      else if (leafH > B.leafH) msgs.push(['warn', t('Tall leaves (over 2.6 m) need stiffer frames and a carefully designed top detail. We check it on your drawings.', 'Wysokie skrzydła (ponad 2,6 m) wymagają sztywniejszych ram i starannie zaprojektowanej góry otworu. Sprawdzamy to na rysunkach.')]);
      const doors = (left % 2) + (right % 2);
      msgs.push([doors ? 'ok' : 'warn', doors
        ? t(`This layout has ${doors === 2 ? 'a door on each side' : 'a door'} that opens on its own, so you can go in and out without folding the whole set.`, `Ten układ ma ${doors === 2 ? 'dwoje drzwi przechodnich' : 'drzwi przechodnie'}, więc wychodzisz bez składania całości.`)
        : t('No door that opens on its own: with an even number of leaves on each side you fold the set every time you go out. Choose an odd number on one side.', 'Brak drzwi przechodnich: parzysta liczba skrzydeł po każdej stronie oznacza składanie całości przy każdym wyjściu. Rozważ nieparzystą liczbę po jednej stronie.')]);
      msgs.push(['ok', t(`When folded, the leaves stick out about ${fmt(Math.round(leafW / 10) * 10)} mm ${f.swing?.value === 'in' ? 'into the room' : 'into the garden'}. Keep it clear of steps, furniture and planting.`, `Po złożeniu skrzydła wystają na ok. ${fmt(Math.round(leafW / 10) * 10)} mm ${f.swing?.value === 'in' ? 'do pomieszczenia' : 'do ogrodu'}. Zostaw tam wolne miejsce, bez schodów, mebli i roślin.`)]);
      msgs.push(partL(totalM2, +f.floor.value));
      show(msgs);
      drawBifold($('[data-elevation]', tool), left, right, W, H);
      const opening = { system, width_mm: W, height_mm: H, config: f.layout.value, glazing: f.glass.value, swing: f.swing.value, qty: 1, kg };
      renderEstimate(tool); bindPortalDraft(tool, opening);
      $('[data-tool-quote]', tool).href = `contact.html?${new URLSearchParams({ system, w: W, h: H, config: f.layout.value, glass: f.glass.value, swing: f.swing.value, topic: 'review' })}`;
    };

    // Small screens: the results sit below the inputs, so mirror the two key figures in a bar that stays in view.
    const peek = document.createElement('div');
    peek.className = 'tool-peek';
    peek.setAttribute('aria-hidden', 'true');
    peek.innerHTML = ['panelw', 'weight']
      .map((k) => `<span>${$(`[data-out="${k}"]`, tool)?.previousElementSibling?.textContent || ''}<b data-peek="${k}"></b></span>`).join('');
    f.append(peek);
    const syncPeek = () => {
      $$('[data-peek]', peek).forEach((el) => { el.textContent = $(`[data-out="${el.dataset.peek}"]`, tool).textContent; });
      const msgs = $('[data-messages]', tool);
      peek.dataset.state = $('li.stop', msgs) ? 'stop' : $('li.warn', msgs) ? 'warn' : 'ok';
    };
    const run = () => { (system === 'bifold' ? runBifold : runSlider)(); syncPeek(); };
    f.addEventListener('input', run);
    f.addEventListener('submit', (e) => { e.preventDefault(); run(); });
    run();
  }

  /* ---------- the visitor's list of openings: header counter and list panel ---------- */
  const SYS_NAMES = PL
    ? { 'lift-slide': 'Podnoszono-przesuwne', sliding: 'Przesuwne slim', bifold: 'Harmonijkowe', hinged: 'Balkonowe / wejściowe', windows: 'Okna', facades: 'Fasada słupowo-ryglowa', rooflights: 'Latarnia dachowa / świetlik' }
    : { 'lift-slide': 'Lift & slide', sliding: 'Slim sliding', bifold: 'Bi-fold', hinged: 'French / entrance door', windows: 'Windows', facades: 'Curtain walling', rooflights: 'Roof lantern / rooflight' };
  const GLASS_PL = { d: 'szyba podwójna', dl: 'szyba podwójna laminowana', t: 'szyba potrójna', tl: 'szyba potrójna laminowana' };
  // "4 panels, opening from the centre, Triple glazed": layout and glass from a sizing tool, as the note on a row.
  const openingNote = (o, pl = PL) => {
    const layout = layoutName(o.system, o.config, pl);
    const swing = o.swing === 'in' ? (pl ? 'do środka' : 'opens inwards') : o.swing === 'out' ? (pl ? 'na zewnątrz' : 'opens outwards') : '';
    return [layout, pl ? GLASS_PL[o.glazing] : GLASS[o.glazing]?.label, swing].filter(Boolean).join(', ');
  };
  const displayNote = (o) => o.note && o.note === openingNote(o, !PL) ? openingNote(o) : o.note;
  const countPl = (n) => `${n} ${n === 1 ? 'otwór' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? 'otwory' : 'otworów'}`;
  const countText = (n) => t(`${n} opening${n === 1 ? '' : 's'}`, countPl(n));
  const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

  // Phones and tablets: the button in the header. Desktop has no room left there, so the list floats bottom right.
  const headerListBtn = $('[data-list-count]')?.closest('button');
  const listFab = headerListBtn?.cloneNode(true);
  if (listFab) { listFab.className = 'list-btn list-fab'; document.body.append(listFab); }
  const listBtns = [headerListBtn, listFab].filter(Boolean);
  const drawer = document.createElement('dialog');
  drawer.className = 'list-drawer';
  drawer.setAttribute('aria-labelledby', 'list-title');
  drawer.innerHTML = `
    <div class="list-head"><h2 id="list-title">${t('Your list of openings', 'Twoja lista otworów')}</h2><button type="button" class="list-close" data-list-close>${t('Close', 'Zamknij')}</button></div>
    <p class="list-status" data-list-status role="status"></p>
    <div class="list-rows" data-list-rows></div>
    <div class="list-actions">
      <a class="btn" href="contact.html" data-list-send>${t('Send the list for a quote', 'Wyślij listę do wyceny')}</a>
      <button type="button" class="btn btn-ghost" data-list-share aria-describedby="list-share-info">${t('Share a link to the list', 'Udostępnij link do listy')}</button>
      <p class="note" id="list-share-info">${t('Anyone with the link can read the list, including your notes.', 'Każdy, kto ma link, zobaczy listę razem z notatkami.')}</p>
      ${SUPABASE_URL ? `<button type="button" class="btn btn-ghost" data-list-mail-open aria-expanded="false" aria-controls="list-mail">${t('Email me this list', 'Wyślij mi listę e-mailem')}</button>
      <form class="list-mail" id="list-mail" data-list-mail hidden novalidate>
        <label for="list-mail-email">${t('Your email address', 'Twój adres e-mail')}</label>
        <div class="list-mail-row"><input id="list-mail-email" name="email" type="email" autocomplete="email" required><button class="btn" type="submit">${t('Send', 'Wyślij')}</button></div>
        <p class="note">${t('We send the list with a link back to it, and don’t keep the address.', 'Wyślemy listę z linkiem do niej. Adresu nie zapisujemy.')}</p>
      </form>` : ''}
    </div>
    <p class="note list-where">${hasSession()
      ? `${t('Saved in this browser and on your account.', 'Lista jest zapisana w tej przeglądarce i na Twoim koncie.')} <a href="portal.html#/new">${t('Start a project from this list in the client portal.', 'Załóż z niej projekt w panelu klienta.')}</a>`
      : `${t('Saved in this browser.', 'Lista jest zapisana w tej przeglądarce.')} <a href="portal.html#/new">${t('Have an account? Sign in and the list is saved on it too.', 'Masz konto? Zaloguj się, a lista zapisze się też na nim.')}</a>`}</p>`;
  document.body.append(drawer);
  const listRows = $('[data-list-rows]', drawer), listStatus = $('[data-list-status]', drawer);
  let listOpener = null;

  const renderCount = () => {
    const n = readList().length;
    listBtns.forEach((b) => {
      b.hidden = !n;
      $('[data-list-count]', b).textContent = n;
      b.setAttribute('aria-label', t(`Your list: ${countText(n)}`, `Twoja lista: ${countText(n)}`));
    });
  };
  const renderList = () => {
    const list = readList();
    listRows.innerHTML = list.length ? list.map((o) => `
      <div class="list-row" role="group" aria-label="${esc(o.ref)}">
        <p class="list-row-name"><span class="op-ref">${esc(o.ref)}</span> ${esc(SYS_NAMES[o.system] || o.system)}</p>
        ${o.note || openingNote(o) ? `<p class="list-row-note">${esc(displayNote(o) || openingNote(o))}</p>` : ''}
        <div class="list-row-fields">
          <label><span>${t('Width (mm)', 'Szerokość (mm)')}</span><input data-k="width_mm" type="number" inputmode="numeric" min="300" max="30000" value="${+o.width_mm || ''}"></label>
          <label><span>${t('Height (mm)', 'Wysokość (mm)')}</span><input data-k="height_mm" type="number" inputmode="numeric" min="300" max="6000" value="${+o.height_mm || ''}"></label>
          <label class="list-qty"><span>${t('Qty', 'Szt.')}</span><input data-k="qty" type="number" inputmode="numeric" min="1" max="999" value="${Number(o.qty ?? 1)}"></label>
          <button type="button" class="linkish" data-list-remove aria-label="${t('Remove', 'Usuń')} ${esc(o.ref)}">${t('Remove', 'Usuń')}</button>
        </div>
      </div>`).join('')
      : `<p class="list-empty">${t('Your list is empty. Add an opening with the sizing tool on a door page, or straight in the quote form.', 'Lista jest pusta. Dodaj otwór kalkulatorem na stronie drzwi albo od razu w formularzu wyceny.')}</p>`;
    $$('.list-actions, .list-where', drawer).forEach((el) => { el.hidden = !list.length; });
  };
  const openList = (msg = '', opener = document.activeElement) => {
    listOpener = opener;
    renderList();
    listStatus.textContent = msg;
    if (!drawer.open) drawer.showModal();
    $('[data-list-close]', drawer).focus();
  };
  const closeList = () => { drawer.close(); };
  drawer.addEventListener('close', () => {
    const fallback = $('.menu-toggle:not([hidden])');
    if (listOpener?.getClientRects().length) listOpener.focus();
    else if (fallback?.getClientRects().length) fallback.focus();
    else $('.brand')?.focus();
  });
  // Clicks on the backdrop target the dialog too. Leave clicks on its padding alone.
  drawer.addEventListener('click', (e) => {
    if (e.target !== drawer) return;
    const rect = drawer.getBoundingClientRect();
    if (e.clientX < rect.left || e.clientX >= rect.right || e.clientY < rect.top || e.clientY >= rect.bottom) closeList();
  });
  $('[data-list-close]', drawer).addEventListener('click', closeList);
  document.addEventListener('click', (e) => { const b = e.target.closest('[data-list-open]'); if (b) openList('', b); });
  listRows.addEventListener('input', (e) => {
    const row = e.target.closest('.list-row'); if (!row) return;
    const list = readList(); const o = list[$$('.list-row', listRows).indexOf(row)]; if (!o) return;
    const v = e.target.value === '' ? null : +e.target.value;
    o[e.target.dataset.k] = e.target.dataset.k === 'qty' ? (v ?? 1) : v;
    writeList(list, 'drawer');
  });
  listRows.addEventListener('click', (e) => {
    const rm = e.target.closest('[data-list-remove]'); if (!rm) return;
    const list = readList(); const i = $$('.list-row', listRows).indexOf(rm.closest('.list-row'));
    const [gone] = list.splice(i, 1);
    writeList(list, 'drawer'); renderList();
    listStatus.textContent = t(`Removed ${gone.ref}.`, `Usunięto ${gone.ref}.`);
    const rows = $$('[data-list-remove]', listRows);
    (rows[Math.min(i, rows.length - 1)] || $('[data-list-close]', drawer)).focus();
  });
  $('[data-list-share]', drawer).addEventListener('click', async () => {
    const url = new URL(`contact.html?list=${encodeList(readList())}`, location.href).href;
    try {
      if (navigator.share && matchMedia('(pointer:coarse)').matches) { await navigator.share({ title: t('List of openings', 'Lista otworów'), url }); return; }
      await navigator.clipboard.writeText(url);
      listStatus.textContent = t('Link copied. Whoever opens it gets this list in the quote form.', 'Link skopiowany. Kto go otworzy, dostanie tę listę w formularzu wyceny.');
    } catch (err) {
      if (err?.name === 'AbortError') return; // share sheet closed
      listStatus.innerHTML = `${t('Copy this link:', 'Skopiuj ten link:')} <input class="list-link" type="text" readonly value="${esc(url)}" aria-label="${t('Link to the list', 'Link do listy')}">`;
      $('.list-link', listStatus).select();
    }
  });
  // "Email me this list": the list goes as a link code; the email repeats only products and sizes (supabase/functions/list-email).
  const mailForm = $('[data-list-mail]', drawer), mailOpen = $('[data-list-mail-open]', drawer);
  mailOpen?.addEventListener('click', () => {
    mailForm.hidden = !mailForm.hidden; mailOpen.setAttribute('aria-expanded', String(!mailForm.hidden));
    if (!mailForm.hidden) mailForm.email.focus();
  });
  mailForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = mailForm.email.value.trim();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { listStatus.textContent = t('Check the email address.', 'Sprawdź adres e-mail.'); mailForm.email.focus(); return; }
    const btn = $('button[type=submit]', mailForm); btn.disabled = true;
    try {
      const res = await fetch(`${SUPABASE_URL}/functions/v1/list-email`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, lang: PL ? 'pl' : 'en', list: encodeList(readList()) }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || String(res.status));
      listStatus.textContent = t(`Sent to ${email}. If it isn’t there in a few minutes, check spam.`, `Wysłane na ${email}. Jeśli nie dojdzie w ciągu kilku minut, zajrzyj do spamu.`);
      mailForm.hidden = true; mailOpen.setAttribute('aria-expanded', 'false'); mailOpen.focus();
    } catch (err) {
      listStatus.textContent = err.message === 'rate'
        ? t('We’ve sent this list several times in the last hour. Try again later, or share the link instead.', 'W ciągu ostatniej godziny wysłaliśmy już kilka list. Spróbuj później albo udostępnij link.')
        : t('We couldn’t send it. Try again, or share the link instead.', 'Nie udało się wysłać. Spróbuj ponownie albo udostępnij link.');
    } finally { btn.disabled = false; }
  });
  addEventListener('bp-list', (e) => { renderCount(); if (drawer.open && e.detail.source !== 'drawer') renderList(); });
  renderCount();
  startAccountList();

  // Arriving from a shared link: add its openings, then drop the code from the address.
  const sharedList = new URLSearchParams(location.search).get('list');
  if (sharedList) {
    // Links from email omit notes: describe layout and glass in words, as the sizing tools do.
    const added = mergeIntoList(decodeList(sharedList).map((o) => ({ ...o, note: o.note || openingNote(o) })));
    dropParams('list');
    if (added) openList(t(`We’ve added ${countText(added)} from the shared list.`, `Dodaliśmy z udostępnionej listy: ${countPl(added)}.`), null);
  }

  /* ---------- quote form ---------- */
  const form = $('[data-quote-form]');
  if (form) {
    const steps = $$('.form-step', form);
    const markers = $$('.steps-indicator li', form);
    const status = $('[data-form-status]', form);
    let current = 0;
    const DRAFT = 'bp-quote-draft';

    const params = new URLSearchParams(location.search);
    // Match known choices directly. A malformed campaign link must never break the form.
    const preset = (name, value) => {
      const input = $$('input', form).find((el) => el.name === name && el.value === value);
      if (input) input.checked = true;
    };
    preset('role', params.get('role') || params.get('type'));
    preset('systems', params.get('system'));
    preset('material', params.get('material'));
    const topic = params.get('topic');
    const presetTopic = topic && [...form.topic.options].some((option) => option.value === topic);
    if (presetTopic) form.topic.value = topic;
    if (!form.dataset.endpoint) { const note = $('[data-preview-note]', form); if (note) note.hidden = false; }
    /* Openings: one row per window or door, kept in the visitor's list (js/openings-list.js). */
    const MAT_NAMES = PL ? { '': 'Doradźcie', alu: 'Aluminium', timber: 'Drewno', pvc: 'PVC', alutimber: 'Drewno-aluminium' } : { '': 'Advise me', alu: 'Aluminium', timber: 'Timber', pvc: 'PVC', alutimber: 'Timber-aluminium' };
    const opBox = $('[data-openings-rows]', form);
    if (params.get('w') && params.get('h')) {
      // Arriving from a sizing tool: add that opening to the list once, with its layout and glass in the note.
      const sysKey = Object.hasOwn(SYS_NAMES, params.get('system')) ? params.get('system') : 'lift-slide';
      const o = { system: sysKey, width_mm: +params.get('w'), height_mm: +params.get('h'), config: params.get('config') || '', glazing: params.get('glass') || '' };
      if (sysKey === 'bifold' && ['in', 'out'].includes(params.get('swing'))) o.swing = params.get('swing');
      if (!layoutName(sysKey, o.config)) o.config = '';
      if (!Object.hasOwn(GLASS, o.glazing)) o.glazing = '';
      if (Number.isInteger(o.width_mm) && Number.isInteger(o.height_mm) && o.width_mm >= 300 && o.width_mm <= 30000 && o.height_mm >= 300 && o.height_mm <= 6000) {
        o.note = openingNote(o);
        const same = (x) => ['system', 'width_mm', 'height_mm', 'config', 'glazing', 'swing'].every((k) => (x[k] || '') === (o[k] || ''));
        if (!readList().some(same)) addToList(o);
        if (readList().some(same)) dropParams('w', 'h', 'config', 'glass', 'swing');
      }
    }
    // Each row is a group named by its reference, so "Width" or "Remove" says which opening it belongs to.
    const opRow = (o) => { const ref = String(o.ref || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;'); return `
      <div class="op-row" data-op role="group" aria-label="${ref || t('Opening', 'Otwór')}">
        <span class="op-ref" data-op-ref aria-hidden="true">${ref}</span>
        <label class="op-f op-sys"><span>${t('Product', 'Produkt')}</span><select data-k="system">${Object.entries(SYS_NAMES).map(([k, v]) => `<option value="${k}"${k === o.system ? ' selected' : ''}>${v}</option>`).join('')}</select></label>
        <label class="op-f op-mat"><span>${t('Material', 'Materiał')}</span><select data-k="material">${Object.entries(MAT_NAMES).map(([k, v]) => `<option value="${k}"${k === (o.material || '') ? ' selected' : ''}>${v}</option>`).join('')}</select></label>
        <label class="op-f op-w"><span>${t('Width (mm)', 'Szerokość (mm)')}</span><input data-k="width_mm" type="number" inputmode="numeric" min="300" max="30000" placeholder="${t('e.g. 4800', 'np. 4800')}" value="${+o.width_mm || ''}"></label>
        <label class="op-f op-h"><span>${t('Height (mm)', 'Wysokość (mm)')}</span><input data-k="height_mm" type="number" inputmode="numeric" min="300" max="6000" placeholder="${t('e.g. 2400', 'np. 2400')}" value="${+o.height_mm || ''}"></label>
        <label class="op-f op-qty"><span>${t('Qty', 'Szt.')}</span><input data-k="qty" type="number" inputmode="numeric" min="1" max="999" value="${Number(o.qty ?? 1)}"></label>
        <label class="op-f op-note"><span>${t('Note', 'Uwagi')}</span><input data-k="note" type="text" maxlength="200" value="${esc(displayNote(o))}"></label>
        <button type="button" class="linkish op-remove" data-op-remove aria-label="${t('Remove', 'Usuń')} ${ref}">${t('Remove', 'Usuń')}</button>
      </div>`; };
    // Keys the rows don't show (layout, glass) ride along unchanged.
    const opRead = () => (opBox ? $$('[data-op]', opBox) : []).map((row) => {
      const o = { ...row._o };
      $$('[data-k]', row).forEach((el) => { o[el.dataset.k] = el.type === 'number' ? (el.value === '' ? null : +el.value) : el.value; });
      o.qty ??= 1;
      return o;
    });
    const opRender = (list) => {
      opBox.innerHTML = list.map(opRow).join('');
      $$('[data-op]', opBox).forEach((row, i) => { row._o = list[i]; });
    };
    if (opBox) {
      // An empty list still shows one blank row; it is only saved once something is typed in it.
      const start = readList();
      const sys0 = SYS_NAMES[params.get('system')] ? params.get('system') : 'windows';
      const blank = () => [{ system: sys0, material: '', ref: nextRef([], sys0), qty: 1 }];
      opRender(start.length ? start : blank());
      opBox.addEventListener('input', () => writeList(opRead(), 'form'));
      // Changed in the list panel or another tab: redraw the rows.
      addEventListener('bp-list', (e) => { if (e.detail.source !== 'form') { const l = readList(); opRender(l.length ? l : blank()); } });
      opBox.addEventListener('change', (e) => {
        // A new product type gets a matching reference (W for windows, D for doors) if it still has the default one.
        if (e.target.dataset.k !== 'system') return;
        const list = opRead(); const row = e.target.closest('[data-op]'); const i = $$('[data-op]', opBox).indexOf(row);
        if (list[i].note === openingNote(row._o)) list[i].note = '';
        list[i].ref = nextRef(list.filter((_, j) => j !== i), list[i].system); list[i].config = ''; list[i].glazing = ''; delete list[i].swing;
        writeList(list, 'form'); opRender(list);
        $$('[data-op]', opBox)[i].querySelector('[data-k="system"]').focus();
      });
      opBox.addEventListener('click', (e) => {
        const rm = e.target.closest('[data-op-remove]'); if (!rm) return;
        const list = opRead(); list.splice($$('[data-op]', opBox).indexOf(rm.closest('[data-op]')), 1);
        writeList(list, 'form'); opRender(list);
        $('[data-openings-add]', form).focus();
      });
      $('[data-openings-add]', form).addEventListener('click', () => {
        const list = opRead(); const last = list[list.length - 1];
        const sys = last?.system || params.get('system') || 'windows';
        list.push({ system: SYS_NAMES[sys] ? sys : 'windows', material: last?.material || '', ref: nextRef(list, SYS_NAMES[sys] ? sys : 'windows'), qty: 1 });
        writeList(list, 'form'); opRender(list);
        $('[data-op]:last-child [data-k="width_mm"]', opBox).focus();
      });
    }
    const openingsValid = () => {
      if ($('[data-op] [data-k=qty]:invalid', form)) return t('Enter a whole quantity between 1 and 999.', 'Podaj liczbę całkowitą od 1 do 999.');
      if ($('[data-op] input:invalid', form)) return t('Use whole millimetres. Width can be 300–30,000 mm and height 300–6,000 mm. Leave an unknown size blank.', 'Podaj pełne milimetry. Szerokość może wynosić 300–30 000 mm, a wysokość 300–6000 mm. Nieznany wymiar zostaw pusty.');
      if (opRead().length > 100) return t('Include up to 100 openings. Attach a schedule for larger projects.', 'Dodaj do 100 otworów. Przy większym projekcie załącz zestawienie.');
      return true;
    };

    // Restore an unsent draft: text, and the choices (who you are, products, material) unless the link already set them.
    // Consent is never restored: it has to be given again each time.
    const choiceGroups = () => [...new Set($$('input[type=radio][name],input[type=checkbox][name]:not([name="consent"])', form).map((el) => el.name))];
    try {
      const d = JSON.parse(localStorage.getItem(DRAFT) || '{}');
      Object.entries(d).forEach(([k, v]) => {
        const group = $$(`input[name="${CSS.escape(k)}"]`, form).filter((el) => el.type === 'radio' || el.type === 'checkbox');
        if (group.length) { if (k !== 'consent' && !group.some((el) => el.checked)) group.forEach((el) => { el.checked = [].concat(v).includes(el.value); }); return; }
        const el = form.elements[k];
        if (el === form.topic && !presetTopic && [...el.options].some((option) => option.value === v)) el.value = v;
        else if (el && 'value' in el && !el.value && el.type !== 'file' && k !== 'company_website') el.value = v;
      });
    } catch { /* storage unavailable */ }
    const saveDraft = () => {
      try {
        const d = {};
        $$('input[type=text],input[type=email],input[type=tel],input[type=url],textarea,select', form).forEach((el) => { if (el.name && el.name !== 'company_website') d[el.name] = el.value; });
        choiceGroups().forEach((n) => { const on = $$(`input[name="${CSS.escape(n)}"]:checked`, form).map((el) => el.value); if (on.length) d[n] = on; });
        localStorage.setItem(DRAFT, JSON.stringify(d));
      } catch { /* ignore */ }
    };
    form.addEventListener('input', saveDraft);

    const showRoleFields = () => {
      const r = form.querySelector('input[name="role"]:checked')?.value;
      $$('[data-for-role]', form).forEach((el) => {
        el.hidden = !el.dataset.forRole.split(' ').includes(r);
        // Keep the draft if the visitor switches back, but omit hidden answers from FormData.
        $$('input, select, textarea', el).forEach((field) => { field.disabled = el.hidden; });
      });
      // Only offer what makes sense for this kind of client.
      const sel = form.topic;
      if (sel) {
        [...sel.options].forEach((o) => { const roles = o.dataset.roles; const show = !roles || !r || roles.split(' ').includes(r); o.hidden = !show; o.disabled = !show; });
        if (sel.selectedOptions[0]?.disabled) sel.value = 'quote';
      }
    };
    const choices = Object.fromEntries(['systems', 'material'].map((name) => [name, $$(`input[name="${name}"]`, form)]));
    for (const group of Object.values(choices)) {
      const unsure = group.find((choice) => choice.value === 'unsure');
      if (unsure && group.some((choice) => choice !== unsure && choice.checked)) unsure.checked = false;
    }
    form.addEventListener('change', (e) => {
      const name = e.target.name;
      if (name === 'role') { showRoleFields(); dropParams('role', 'type'); }
      const group = Object.hasOwn(choices, name) ? choices[name] : null;
      if (group) {
        const unsure = group.find((choice) => choice.value === 'unsure');
        if (e.target.checked && unsure) {
          if (e.target === unsure) group.forEach((choice) => { if (choice !== unsure) choice.checked = false; });
          else unsure.checked = false;
        }
        dropParams(name === 'systems' ? 'system' : name);
        saveDraft();
      }
      if (name === 'topic') dropParams(name);
    });
    showRoleFields();

    const validators = {
      name: (v) => v.trim().length > 1 || t('Enter your name.', 'Wpisz imię i nazwisko.'),
      email: (v) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.trim()) || t('Enter an email like name@practice.co.uk.', 'Wpisz e-mail, np. imie@firma.co.uk.'),
      files_link: (v) => {
        const link = v.trim();
        if (!link) return true;
        if (link.length > 1000) return t('This link is longer than 1,000 characters. Create a shorter sharing link or attach the files.', 'Link ma ponad 1000 znaków. Wygeneruj krótszy link do udostępniania lub załącz pliki.');
        try {
          const url = new URL(link);
          if (/^https?:\/\/[^/\s]+/i.test(link) && !/\s/.test(link) && url.hostname.includes('.') && !url.username && !url.password) return true;
        } catch { /* Ask for the full sharing URL below. */ }
        return t('Paste the full link, starting with https://', 'Wklej pełny link, zaczynający się od https://');
      },
      location: (v) => v.trim().length > 1 || t('Enter a postcode or borough.', 'Wpisz kod pocztowy lub dzielnicę.'),
    };
    let errId = 0;
    const fieldError = (field, msg) => {
      field.classList.toggle('has-error', !!msg);
      const err = $('.error', field);
      if (err && err.textContent !== (msg || '')) err.textContent = msg || '';
      const ctl = $('[role=radiogroup], input:not([type=hidden]), select, textarea', field);
      if (!ctl || !err) return;
      if (!err.id) err.id = `err-${++errId}`;
      // The openings list marks the size boxes that are out of range, not the first control in the list.
      const sizes = $$('[data-op] input[type=number]', field);
      if (sizes.length) {
        sizes.forEach((inp) => {
          const bad = !!msg && !inp.validity.valid;
          if (bad) { inp.setAttribute('aria-invalid', 'true'); inp.setAttribute('aria-describedby', err.id); }
          else { inp.removeAttribute('aria-invalid'); inp.removeAttribute('aria-describedby'); }
        });
        return;
      }
      const descriptions = (ctl.getAttribute('aria-describedby') || '').split(/\s+/).filter((id) => id && id !== err.id);
      if (msg) {
        ctl.setAttribute('aria-invalid', 'true');
        descriptions.push(err.id);
      } else ctl.removeAttribute('aria-invalid');
      if (descriptions.length) ctl.setAttribute('aria-describedby', descriptions.join(' '));
      else ctl.removeAttribute('aria-describedby');
    };
    const checkField = (el) => {
      let result = true;
      if (el.dataset.validate === 'radio') result = !!form.querySelector(`input[name="${el.dataset.name}"]:checked`) || t('Choose one option.', 'Wybierz jedną opcję.');
      else if (el.dataset.validate === 'consent') result = el.checked || t('Please confirm so we can reply to you.', 'Potwierdź, żebyśmy mogli Ci odpowiedzieć.');
      else if (el.dataset.validate === 'openings') result = openingsValid();
      else if (validators[el.name]) result = validators[el.name](el.value);
      fieldError(el.closest('.field'), result === true ? '' : result);
      return result === true;
    };
    const validateStep = (i) => {
      let first = null;
      $$('[data-validate]', steps[i]).forEach((el) => {
        if (!checkField(el) && !first) first = el;
      });
      if (first) ($('input[aria-invalid=true], input[type=radio]', first) || first).focus();
      return !first;
    };
    // Update an existing message as the visitor corrects it, without flagging untouched fields.
    form.addEventListener('input', (e) => {
      const field = e.target.closest?.('.field.has-error');
      const control = field && (field.matches('[data-validate]') ? field : $('[data-validate]', field));
      if (control) checkField(control);
    });
    const go = (i) => {
      steps[current].hidden = true; current = i; steps[current].hidden = false;
      markers.forEach((m, j) => { m.classList.toggle('is-active', j === current); m.classList.toggle('is-done', j < current); m.removeAttribute('aria-current'); });
      markers[current]?.setAttribute('aria-current', 'step');
      const h = $('h2', steps[current]); if (h) { h.setAttribute('tabindex', '-1'); h.focus(); }
    };
    $$('[data-next]', form).forEach((b) => b.addEventListener('click', () => { if (validateStep(current)) go(current + 1); }));
    $$('[data-prev]', form).forEach((b) => b.addEventListener('click', () => go(current - 1)));
    // Files
    const fileInput = $('input[type=file]', form), list = $('[data-file-list]', form), zone = $('.dropzone', form);
    const MAX_MB = 50, MAX_TOTAL = 100, MAX_FILES = 20;
    // Picking files again adds to the ones already chosen; all of them are kept in this browser until sending (js/file-draft.js).
    const extensions = fileInput?.accept.toLowerCase().split(',').map((ext) => ext.trim()) || [];
    let kept = [], sending = false;
    const setFiles = (files, save = true) => {
      kept = files;
      try { const dt = new DataTransfer(); kept.forEach((f) => dt.items.add(f)); fileInput.files = dt.files; } catch { /* FormData is populated from kept below. */ }
      if (save) saveFiles(kept);
      renderFiles();
    };
    const addFiles = (incoming) => {
      if (sending) return;
      const id = (f) => `${f.name}|${f.size}|${f.lastModified}`;
      const have = new Set(kept.map(id));
      setFiles([...kept, ...[...incoming].filter((f) => !have.has(id(f)))]);
    };
    const renderFiles = () => {
      const files = kept;
      let total = 0, err = '';
      list.innerHTML = files.map((fl, i) => {
        total += fl.size;
        if (!fl.size) err = t(`${fl.name} is empty. Remove it and choose a file with content.`, `Plik ${fl.name} jest pusty. Usuń go i wybierz plik z zawartością.`);
        else if (!extensions.some((ext) => fl.name.toLowerCase().endsWith(ext))) err = t(`${fl.name} has an unsupported file type. Remove it and attach a supported file or paste a link below.`, `Format pliku ${fl.name} nie jest obsługiwany. Usuń go i dodaj plik w obsługiwanym formacie lub wklej link poniżej.`);
        else if (fl.size > MAX_MB * 1e6) err = t(`${fl.name} is over ${MAX_MB} MB. Remove it and attach a smaller file or paste a link below.`, `${fl.name} ma ponad ${MAX_MB} MB. Usuń go i dodaj mniejszy plik lub wklej link poniżej.`);
        return `<li><span><strong>${esc(fl.name)}</strong> <span class="hint">· ${(fl.size / 1e6).toFixed(1)} MB</span></span><button type="button" class="linkish" data-file-remove="${i}" aria-label="${t('Remove', 'Usuń')} ${esc(fl.name)}">${t('Remove', 'Usuń')}</button></li>`;
      }).join('');
      if (total > MAX_TOTAL * 1e6) err = t(`Files total over ${MAX_TOTAL} MB — paste a WeTransfer or Dropbox link in the field below instead.`, `Pliki mają łącznie ponad ${MAX_TOTAL} MB — zamiast tego wklej link WeTransfer lub Dropbox w polu poniżej.`);
      if (files.length > MAX_FILES) err = t(`Choose up to ${MAX_FILES} files. Remove some files or paste a link below.`, `Możesz dodać do ${MAX_FILES} plików. Usuń część plików lub wklej link poniżej.`);
      fieldError(fileInput.closest('.field'), err);
      return !err;
    };
    if (fileInput) {
      fileInput.addEventListener('change', () => addFiles(fileInput.files));
      list.addEventListener('click', (e) => {
        const b = e.target.closest('[data-file-remove]'); if (!b) return;
        const index = +b.dataset.fileRemove;
        setFiles(kept.filter((_, i) => i !== index));
        const buttons = $$('[data-file-remove]', list);
        (buttons[Math.min(index, buttons.length - 1)] || fileInput).focus();
      });
      loadFiles().then((files) => { if (files.length && !kept.length && !sending) setFiles(files, false); });
    }
    if (zone && fileInput) {
      ['dragenter', 'dragover'].forEach((t) => zone.addEventListener(t, (e) => { e.preventDefault(); zone.classList.add('is-over'); }));
      ['dragleave', 'drop'].forEach((t) => zone.addEventListener(t, (e) => { e.preventDefault(); zone.classList.remove('is-over'); }));
      zone.addEventListener('drop', (e) => { if (e.dataTransfer?.files?.length) addFiles(e.dataTransfer.files); });
    }

    // The existing enquiry endpoint stores notes with the project and includes them in the team email.
    const enquiryNotes = () => {
      const names = PL
        ? { service: 'Zakres', removal: 'Demontaż', finish: 'Kolor lub wykończenie', ventilation: 'Nawiewniki', thermal: 'Współczynnik U (W/m²K)' }
        : { service: 'Service', removal: 'Removal', finish: 'Colour or finish', ventilation: 'Trickle vents', thermal: 'U-value (W/m²K)' };
      const details = $$('[data-enquiry-detail]', form).filter((field) => field.value.trim()).map((field) =>
        `${names[field.name]}: ${field.selectedOptions?.[0]?.textContent || field.value.trim()}`);
      return [details.join('\n'), form.elements.message.value.trim()].filter(Boolean).join('\n\n');
    };

    const SUBMIT = t('Send enquiry', 'Wyślij zapytanie');
    const ERRORS = {
      files: t('The files are too large or too many (up to 20 files, 50 MB each, 100 MB in total). Paste a WeTransfer or Dropbox link instead.', 'Pliki są za duże albo jest ich za dużo (do 20 plików, po 50 MB, łącznie 100 MB). Zamiast tego wklej link WeTransfer lub Dropbox.'),
      consent: t('Please tick the consent box so we can reply to you.', 'Zaznacz zgodę, żebyśmy mogli Ci odpowiedzieć.'),
      name_email: t('Check your name and email address on step 1.', 'Sprawdź imię i adres e-mail w kroku 1.'),
      rate: t('We’ve already received several enquiries from you or your network in the last hour. Please try again later.', 'W ciągu ostatniej godziny dostaliśmy już kilka zapytań od Ciebie lub z Twojej sieci. Spróbuj ponownie później.'),
      captcha: t('We couldn’t confirm the form was sent by a person. Please try again.', 'Nie udało się potwierdzić, że formularz wysyła człowiek. Spróbuj ponownie.'),
      timeout: t('This is taking too long, probably because of large files. Try again with a link to the files instead.', 'To trwa za długo, pewnie przez duże pliki. Spróbuj ponownie z linkiem do plików zamiast załączników.'),
    };
    const cap = captcha($('button[type=submit]', form));
    const lockSubmission = (active) => {
      sending = active;
      // Disable the editable controls after taking the snapshot. Turnstile must remain interactive.
      steps.forEach((step) => { step.disabled = active; });
      listBtns.forEach((button) => { button.disabled = active; });
      form.setAttribute('aria-busy', String(active));
    };
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (sending) return;
      // Enter in a field on step 1 or 2 means "Continue", not "send the whole form".
      if (current < steps.length - 1) { if (validateStep(current)) go(current + 1); return; }
      // The list drawer or another tab can change step two even after the visitor has continued.
      if (openingsValid() !== true) { go(1); validateStep(1); return; }
      if (!validateStep(current)) return;
      if (fileInput && !renderFiles()) { fileInput.focus(); return; }
      const endpoint = form.dataset.endpoint;
      const btn = $('button[type=submit]', form);
      status.hidden = false; status.classList.remove('is-error');
      if (!endpoint) {
        status.innerHTML = t('<strong>Preview mode — nothing has been sent.</strong> The form isn’t connected yet. Please email your drawings to <a href="mailto:contact@brickandpane.co.uk">contact@brickandpane.co.uk</a>. Your details are still in the form.', '<strong>Tryb podglądu — nic nie zostało wysłane.</strong> Formularz nie jest jeszcze podłączony. Wyślij rysunki na <a href="mailto:contact@brickandpane.co.uk">contact@brickandpane.co.uk</a>. Twoje dane nadal są w formularzu.');
        status.focus();
        return;
      }
      if (form.openings) form.openings.value = JSON.stringify(opRead().filter((o) => o.width_mm || o.height_mm || o.note));
      const notes = enquiryNotes();
      if (notes.length > 10000) {
        status.textContent = t('Please shorten your notes so we can save all your project details.', 'Skróć uwagi, żebyśmy mogli zapisać wszystkie dane projektu.');
        status.classList.add('is-error');
        status.focus();
        return;
      }
      const big = kept.reduce((n, x) => n + x.size, 0) > 10e6;
      btn.disabled = true; btn.textContent = t('Sending…', 'Wysyłanie…');
      status.textContent = big ? t('Uploading your files. With large drawings this can take a minute or two, please keep this page open.', 'Wysyłamy pliki. Przy dużych rysunkach może to potrwać minutę lub dwie, nie zamykaj tej strony.') : '';
      status.hidden = !big;
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 5 * 60e3);
      try {
        const body = new FormData(form);
        body.set('message', notes);
        $$('[data-enquiry-detail]', form).forEach((field) => body.delete(field.name));
        body.delete('files');
        kept.forEach((file) => body.append('files', file));
        lockSubmission(true);
        // Keep edits made in another tab while the upload is in progress.
        let draft;
        try { draft = localStorage.getItem(DRAFT); } catch { /* storage unavailable */ }
        const openings = JSON.stringify(readList());
        const token = await cap.token();
        if (token) body.set('cf-turnstile-response', token);
        for (const [k, v] of Object.entries(attribution())) if (typeof v === 'string' && v) body.set(k, v.slice(0, k === 'landing_page' ? 500 : 200));
        const res = await fetch(endpoint, { method: 'POST', body, headers: { Accept: 'application/json' }, signal: ctrl.signal });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data?.error || String(res.status));
        // The enquiry endpoint returns a reference for each saved request. Keep the draft on an unconfirmed response.
        if (data?.ok !== true || typeof data.ref !== 'string' || !data.ref.trim()) throw new Error('unconfirmed');
        try { if (localStorage.getItem(DRAFT) === draft) localStorage.removeItem(DRAFT); } catch { /* ignore */ }
        if (JSON.stringify(readList()) === openings) clearList();
        // A blocked local database must not strand someone after the server confirmed receipt.
        await Promise.race([clearFiles(kept), new Promise((resolve) => setTimeout(resolve, 2000))]);
        // The thank-you page shows the reference, any files that didn't upload, and offers the portal for this email.
        try { sessionStorage.setItem('bp-enquiry', JSON.stringify({ ref: data.ref || '', email: body.get('email').trim(), rejected: data.rejected || [] })); } catch { /* ignore */ }
        location.replace(`thank-you.html?ref=${encodeURIComponent(data.ref)}`);
      } catch (err) {
        lockSubmission(false);
        const code = err.name === 'AbortError' ? 'timeout' : err.message;
        status.hidden = false;
        status.classList.add('is-error');
        status.innerHTML = `${ERRORS[code] || t('We couldn’t send that.', 'Nie udało się wysłać.')} ${t('Your details are still here. Try again, or email <a href="mailto:contact@brickandpane.co.uk">contact@brickandpane.co.uk</a>.', 'Twoje dane nadal tu są. Spróbuj ponownie albo napisz na <a href="mailto:contact@brickandpane.co.uk">contact@brickandpane.co.uk</a>.')}`;
        status.focus();
        btn.disabled = false; btn.textContent = SUBMIT;
        cap.reset();
      } finally { clearTimeout(timer); }
    });
    // Leave working contact links in place until the form can handle a submission.
    const fallback = $('[data-contact-fallback]');
    if (fallback) fallback.hidden = true;
    form.hidden = false;
  }

  /* ---------- thank-you page ---------- */
  const refBox = $('[data-ref]');
  if (refBox) {
    let saved = {};
    try { saved = JSON.parse(sessionStorage.getItem('bp-enquiry') || '{}'); } catch { /* ignore */ }
    const ref = new URLSearchParams(location.search).get('ref') || saved.ref;
    if (ref) {
      $('[data-ref-value]', refBox).textContent = ref;
      refBox.hidden = false;
      $('[data-no-receipt]').hidden = true;
      $('[data-receipt-next]').hidden = false;
      if (saved.ref === ref) {
        $('[data-receipt-heading]').textContent = t('Thank you. We received your enquiry.', 'Dziękujemy. Otrzymaliśmy Twoje zapytanie.');
        $('[data-receipt-lead]').hidden = false;
      }
    }
    const rej = $('[data-rejected]');
    if (rej && saved.ref === ref && saved.rejected?.length) { $('[data-rejected-list]', rej).textContent = saved.rejected.join(', '); rej.hidden = false; }
  }

  // Material advisor (materials page): three answers -> a suggested material, with the reasons and caveats.
  const adv = $('[data-advisor]');
  if (adv) {
    const NAME = {
      alu: t('Aluminium', 'Aluminium'), timber: t('Timber', 'Drewno'), pvc: t('PVC', 'PVC'), alutimber: t('Timber-aluminium', 'Drewno-aluminium'),
    };
    const SYS = { windows: 'windows', doors: 'hinged', facades: 'facades', sliding: '' };
    const recommend = (where, what, why) => {
      const notes = [];
      let mat; let text;
      if (what === 'facades') {
        mat = why === 'look' || why === 'carbon' ? 'alutimber' : 'alu';
        text = mat === 'alu'
          ? t('Curtain walling, rooflights and lanterns are engineered mainly in aluminium: it carries large panes on slim mullions and needs almost no upkeep.', 'Fasady, świetliki i latarnie dachowe powstają głównie z aluminium: uniesie duże tafle na smukłych słupkach i prawie nie wymaga konserwacji.')
          : t('Timber-aluminium curtain walling puts warm timber mullions inside the room and a weatherproof aluminium cap outside.', 'Fasada drewniano-aluminiowa daje ciepłe drewniane słupki od środka i odporną na pogodę aluminiową nakładkę na zewnątrz.');
        notes.push(t('Flat rooflights are aluminium only.', 'Świetliki płaskie robimy tylko z aluminium.'));
        if (where === 'listed' || where === 'conservation') notes.push(t('Large new glazing in a sensitive building needs early talks with the planners.', 'Duże nowe przeszklenia w chronionym budynku wymagają wczesnych rozmów z urzędem.'));
      } else if (where === 'listed') {
        mat = 'timber';
        text = t('Listed buildings almost always need like-for-like timber, and new windows or doors need listed building consent first.', 'Budynki zabytkowe prawie zawsze wymagają drewna wiernego oryginałowi, a nowe okna i drzwi najpierw zgody konserwatora (listed building consent).');
        notes.push(t('Slimline double or vacuum glazing can often keep the original glazing bars.', 'Cienkie szyby zespolone lub próżniowe często pozwalają zachować oryginalne szprosy.'));
        if (what === 'sliding') notes.push(t('A large slider in a listed building is decided case by case. Timber lift & slide is the usual starting point.', 'O dużych drzwiach przesuwnych w zabytku decyduje się indywidualnie. Zwykle zaczynamy od drewnianych podnoszono-przesuwnych.'));
      } else if (where === 'conservation' && what !== 'sliding') {
        mat = 'timber';
        text = t('In conservation areas, timber is the material planners most often accept for windows and doors on the street side.', 'W strefach ochrony konserwatorskiej drewno to materiał, który urząd najczęściej akceptuje w oknach i drzwiach od strony ulicy.');
        if (why === 'cost') notes.push(t('PVC is often refused in conservation areas. Check with your council before choosing it.', 'PVC jest w tych strefach często odrzucane. Zanim je wybierzesz, sprawdź w urzędzie dzielnicy.'));
        if (why === 'slim') notes.push(t('Steel-look aluminium can be accepted where it replaces original metal windows.', 'Aluminium w stylu stalowym bywa akceptowane, gdy zastępuje oryginalne okna metalowe.'));
        if (why === 'upkeep') notes.push(t('Factory-finished timber needs a recoat only every 6–10 years.', 'Drewno malowane fabrycznie wymaga odnowienia powłoki tylko co 6–10 lat.'));
      } else {
        mat = { slim: 'alu', look: 'timber', cost: 'pvc', upkeep: 'alu', carbon: 'timber' }[why];
        text = {
          alu: t('Aluminium gives the slimmest frames and the largest panes, in any colour, with almost no upkeep.', 'Aluminium daje najsmuklejsze ramy i największe tafle, w dowolnym kolorze, prawie bez konserwacji.'),
          timber: why === 'carbon'
            ? t('FSC-certified timber stores carbon and has the lowest embodied carbon of the main frame materials.', 'Drewno z certyfikatem FSC magazynuje węgiel i ma najniższy ślad węglowy z głównych materiałów ram.')
            : t('Timber gives proportions and detail that suit period houses, and it can be repaired and repainted for decades.', 'Drewno daje proporcje i detal pasujące do starych domów, a naprawiać i malować je można przez dziesięciolecia.'),
          pvc: t('PVC gives the best thermal performance for the money and needs almost no upkeep.', 'PVC daje najlepszą izolacyjność za tę cenę i prawie nie wymaga konserwacji.'),
        }[mat];
        if (mat === 'pvc' && what === 'sliding') notes.push(t('PVC lift & slide suits openings up to about 4–5 m. For wider openings, aluminium.', 'Drzwi podnoszono-przesuwne z PVC sprawdzą się w otworach do ok. 4–5 m. Szersze: aluminium.'));
        if (why === 'upkeep') notes.push(t('PVC is also low-upkeep and costs less, with wider frames.', 'PVC też jest bezobsługowe i tańsze, ale ma szersze ramy.'));
        if (why === 'carbon') notes.push(t('Aluminium with high recycled content is the low-carbon option where you need slim frames.', 'Gdy potrzebne są smukłe ramy, niskoemisyjną opcją jest aluminium z dużym udziałem recyklingu.'));
        if (why === 'look' && what === 'sliding') notes.push(t('Timber-aluminium gives timber inside with an aluminium shell outside.', 'Drewno-aluminium daje drewno od środka i aluminiową osłonę na zewnątrz.'));
        if (where === 'conservation') notes.push(t('Rear elevations that can’t be seen from the street are often treated more flexibly. Check your council’s Article 4 direction.', 'Elewacje tylne niewidoczne z ulicy są często traktowane łagodniej. Sprawdź dyrektywę Article 4 w swojej dzielnicy.'));
      }
      if (where === 'unsure') notes.push(t('Check your council’s website to see whether your street is in a conservation area. It can change the answer.', 'Sprawdź na stronie urzędu dzielnicy, czy ulica leży w strefie ochrony konserwatorskiej. To może zmienić odpowiedź.'));
      return { mat, text, notes };
    };
    const out = $('[data-advisor-out]', adv);
    const update = () => {
      const f = $('form', adv);
      const v = (n) => (f.querySelector(`input[name="${n}"]:checked`) || {}).value;
      const r = recommend(v('where'), v('what'), v('why'));
      $('[data-out-material]', out).textContent = NAME[r.mat];
      $('[data-out-why]', out).textContent = r.text;
      $('[data-out-notes]', out).innerHTML = r.notes.map((n) => `<li>${n}</li>`).join('');
      const q = new URLSearchParams();
      if (SYS[v('what')]) q.set('system', SYS[v('what')]);
      q.set('material', r.mat);
      q.set('topic', 'question');
      $('[data-out-link]', out).href = `contact.html?${q}`;
    };
    // The last answers come back on the next visit.
    const ADV = 'bp-advisor';
    try {
      const saved = JSON.parse(localStorage.getItem(ADV) || '{}');
      Object.entries(saved).forEach(([n, v]) => { const r = $(`form input[name="${CSS.escape(n)}"][value="${CSS.escape(v)}"]`, adv); if (r) r.checked = true; });
    } catch { /* storage unavailable */ }
    adv.addEventListener('change', () => {
      update();
      try { localStorage.setItem(ADV, JSON.stringify(Object.fromEntries($$('form input[type=radio]:checked', adv).map((r) => [r.name, r.value])))); } catch { /* ignore */ }
    });
    update();
  }
})();
