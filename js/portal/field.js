// On site (top-CRM audit 28.11.2026): the fitter's day on a phone, and the handover record signed with a finger.
// STAFF ONLY: imported by admin.js alone. Nothing here sends anything to anyone; a handover PDF reaches the client's
// Documents only when the person ticks "share", and its date is the one the person enters.
import { store } from './store.js';
import { esc, fmtDay, SYSTEMS, stageLabel, looksAfter, $, $$, toast } from './core.js';
import { tr } from './i18n.js';
import { ICON } from './icons.js';
import { item, bindChecklists, bindTaskEdits, tickTask } from './tasks.js';
import { invalid, clearInvalid, confirmClientAction } from './flows.js';

const KIND = { survey: 'Survey', delivery: 'Delivery', install: 'Fitting', service: 'Service visit', other: 'Visit' };
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const dayOf = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return iso(d); };
let mineOnly = true;

export async function siteView(app, user) {
  document.title = `${tr('On site')} | CRM`;
  const from = dayOf(-1), to = dayOf(7);
  const [bookings, staff, projects] = await Promise.all([store.listBookings ? store.listBookings({ from, to }).catch(() => []) : [], store.listStaff ? store.listStaff().catch(() => []) : [], store.listProjects().catch(() => [])]);
  // A project in delivery, fitting or handover without a visit booked this week still belongs here (BP-K-15).
  const unbooked = projects.filter((p) => !p.archived_at && ['delivery', 'installation', 'handover'].includes(p.stage) && !bookings.some((b) => b.project_id === p.id) && (!mineOnly || looksAfter(p, user.id)));
  const list = bookings.filter((b) => !mineOnly || !b.staff_id || b.staff_id === user.id).filter((b) => b.ends_on >= dayOf(0));
  const ids = [...new Set(list.map((b) => b.project_id))].slice(0, 12);
  const data = new Map(await Promise.all(ids.map(async (id) => [id, await Promise.all([
    store.getProject(id).catch(() => null), store.listTasks ? store.listTasks({ projectId: id, open: true }).catch(() => []) : [], store.projectPeople ? store.projectPeople(id).catch(() => []) : []])])));
  const when = (b) => (b.starts_on <= dayOf(0) ? tr('Today') : b.starts_on === dayOf(1) ? tr('Tomorrow') : fmtDay(`${b.starts_on}T12:00:00`)) + (b.ends_on > b.starts_on ? ` – ${fmtDay(`${b.ends_on}T12:00:00`)}` : '');
  const card = (b) => {
    const [d, tasks, people] = data.get(b.project_id) || [];
    if (!d) return '';
    const p = d.project, main = people.find((x) => x.is_main)?.person || people[0]?.person;
    const maps = p.location ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(p.location)}` : '';
    const ops = d.openings || [];
    return `<article class="ctl site-card" data-site="${esc(p.id)}">
      <p class="site-when"><span class="tag tone-info">${esc(tr(KIND[b.kind] || 'Visit'))}</span> ${esc(when(b))}${b.note ? ` · ${esc(b.note)}` : ''}</p>
      <h2 class="site-h"><a href="#/p/${esc(p.id)}">${esc(p.ref)} · ${esc(p.name)}</a></h2>
      <p class="site-acts">${maps ? `<a class="btn btn-sm btn-ghost" href="${esc(maps)}" target="_blank" rel="noopener">${ICON.map}${esc(p.location)}</a>` : ''}
        ${main?.phone ? `<a class="btn btn-sm btn-ghost" href="tel:${esc(main.phone.replace(/[^\d+]/g, ''))}">${ICON.phone}${esc(main.full_name || tr('Call'))}</a>` : ''}
        <label class="btn btn-sm btn-ghost">${ICON.camera}<span>${tr('Photo')}</span><input type="file" accept="image/*" capture="environment" multiple class="visually-hidden" data-site-photo-p="${esc(p.id)}"></label>
        <a class="btn btn-sm" href="#/handover/${esc(p.id)}">${tr('Handover record')}</a></p>
      ${ops.length ? `<details class="site-ops" open><summary class="note">${esc(tr('{n} openings', { n: ops.reduce((n, o) => n + (o.qty || 1), 0) }))}</summary><table class="dash-table"><tbody>${ops.map((o) => `<tr><th scope="row">${esc(o.ref || '—')}</th><td>${esc(tr(SYSTEMS[o.system] || o.system || ''))}</td><td class="num">${o.width_mm && o.height_mm ? `${o.width_mm}×${o.height_mm}` : '—'}</td><td class="num">×${o.qty || 1}</td></tr>`).join('')}</tbody></table></details>` : ''}
      ${tasks.length ? `<ul class="task-list">${tasks.map((t) => item(t, staff)).join('')}</ul>` : `<p class="hint">${tr('No open tasks.')}</p>`}
    </article>`;
  };
  app.innerHTML = `<div class="container-wide section-tight site">
    <div class="dash-head"><h1 class="app-h1">${tr('On site')}</h1>
      <div class="seg" role="group" aria-label="${tr('Whose visits')}"><button type="button" data-site-mine="1" class="${mineOnly ? 'is-on' : ''}" aria-pressed="${mineOnly}">${tr('Mine')}</button><button type="button" data-site-mine="" class="${mineOnly ? '' : 'is-on'}" aria-pressed="${!mineOnly}">${tr('Everyone')}</button></div></div>
    <p class="hint">${tr('Surveys, deliveries and fitting from today for a week: the address, the openings and the checklists to tick on site.')}</p>
    ${list.length ? list.map(card).join('') : `<p class="callout">${tr('Nothing booked from today for a week. Bookings are made on the project card, in the calendar.')}</p>`}
    ${unbooked.length ? `<section class="today-sec"><h2 class="panel-h">${tr('On site, no visit booked')} <span class="today-n">${unbooked.length}</span></h2><ul class="today-list">${unbooked.map((p) => `<li><a class="today-row" href="#/p/${esc(p.id)}"><span class="today-t">${esc(p.ref)} · ${esc(p.name)}</span><span class="today-s">${esc(p.location || '')}</span></a> <a class="btn btn-sm btn-ghost" href="#/handover/${esc(p.id)}">${tr('Handover record')}</a></li>`).join('')}</ul></section>` : ''}
  </div>`;
  $$('[data-site-mine]', app).forEach((b) => b.addEventListener('click', () => { mineOnly = !!b.dataset.siteMine; siteView(app, user); }));
  bindChecklists(app); bindTaskEdits(app); // "Change" on site saves through the app, not as a page submit (BP-R3-10)
  $$('[data-site-photo-p]', app).forEach((inp) => inp.addEventListener('change', async (e) => {
    const files = [...e.target.files]; if (!files.length) return;
    const notImg = files.find((f) => !/^image\//.test(f.type) && !/\.(jpe?g|png|webp|heic|heif|gif)$/i.test(f.name));
    if (notImg) { e.target.value = ''; toast(tr('{name} is not a photo: add other files under Documents.', { name: notImg.name }), { tone: 'error' }); return; }
    toast(tr('Uploading {n} photo(s)…', { n: files.length }));
    try {
      const { shrinkPhoto } = await import('./project.js');
      const small = await Promise.all(files.map(shrinkPhoto));
      await store.uploadFiles(inp.dataset.sitePhotoP, small, { kind: 'survey', title: `${tr('Site photo')} ${fmtDay(new Date().toISOString())}`, visible: false });
      toast(tr('{n} photo(s) added for the team.', { n: files.length }), { tone: 'ok' });
    } catch (err) { toast(tr(err.message), { tone: 'error' }); }
  }));
  $$('[data-task-done]', app).forEach((c) => c.addEventListener('change', () => tickTask(c)));
}

// ---------- the handover record ----------
const CHECKS = ['Every sash opens, closes and locks', 'Drainage and seals checked', 'Glass checked for scratches and labels removed', 'Frames sealed and finished inside and out', 'Site cleaned, packaging removed', 'Client shown how to use and clean'];
let pdfLib = null;
const loadPdfLib = () => (pdfLib ||= new Promise((ok, fail) => {
  if (window.html2pdf) { ok(window.html2pdf); return; }
  const s = document.createElement('script'); s.src = new URL('../vendor/html2pdf.bundle.min.js', import.meta.url).href;
  s.onload = () => ok(window.html2pdf); s.onerror = () => { pdfLib = null; fail(new Error('pdf')); }; document.head.append(s);
}));

export async function handoverView(app, pid, user, holdRedraw) {
  const d = await store.getProject(pid);
  const p = d.project, ops = d.openings || [], past = store.listHandovers ? await store.listHandovers(pid).catch(() => []) : [];
  if (holdRedraw?.()) return false;
  document.title = `${tr('Handover record')} · ${p.ref} | CRM`;
  const opOpts = `<option value="">${tr('Whole job')}</option>${ops.map((o) => `<option value="${esc(o.ref)}">${esc(o.ref)}</option>`).join('')}`;
  const snagRow = () => `<li class="ho-snag"><select name="snag_op" aria-label="${esc(tr('Opening'))}">${opOpts}</select><input name="snag_t" maxlength="300" enterkeyhint="done" placeholder="${esc(tr('e.g. Scratch on the outer pane'))}" aria-label="${esc(tr('Snag'))}"><button type="button" class="q-icon" data-snag-del aria-label="${esc(tr('Remove'))}">×</button></li>`;
  app.innerHTML = `<div class="container-wide section-tight ho">
    <nav class="breadcrumb" aria-label="${tr('Breadcrumb')}"><ol><li><a href="#/site">${tr('On site')}</a></li><li><a href="#/p/${esc(p.id)}">${esc(p.ref)}</a></li><li aria-current="page">${tr('Handover record')}</li></ol></nav>
    <h1 class="app-h1">${tr('Handover record')}: ${esc(p.name)}</h1>
    ${['delivery', 'installation', 'handover', 'completed', 'closed'].includes(p.stage) ? '' : `<p class="callout" role="note">${esc(tr('{ref} is at “{stage}”: a handover record is made once the openings are fitted. Check the project before the client signs.', { ref: p.ref, stage: tr(stageLabel(p.stage, 'staff')) }))}</p>`}
    ${past.length ? `<p class="note">${esc(tr('Signed before: {list}', { list: past.map((h) => `${h.signed_name || '—'} ${h.signed_on ? fmtDay(`${h.signed_on}T12:00:00`) : ''}`).join(', ') }))}</p>` : ''}
    <form class="ctl ho-form" data-ho novalidate>
      <fieldset><legend class="panel-h">${tr('Checked with the client')}</legend>
        <ul class="task-cl-list">${CHECKS.map((c, i) => `<li><label><input type="checkbox" name="chk" value="${i}"> <span>${esc(tr(c))}</span></label></li>`).join('')}</ul></fieldset>
      <fieldset><legend class="panel-h">${tr('Snags left to put right')}</legend>
        <p class="hint">${tr('Each snag becomes a task on the project.')}</p>
        <ul class="ho-snags" data-snags></ul><button type="button" class="btn btn-sm btn-ghost" data-snag-add>${tr('+ Snag')}</button></fieldset>
      <div class="field"><label for="ho-notes">${tr('Notes')}</label><textarea id="ho-notes" name="notes" rows="2" maxlength="4000"></textarea></div>
      <div class="field-row">
        <div class="field"><label for="ho-name">${tr('Client’s name')}</label><input id="ho-name" name="name" maxlength="120" required autocomplete="off" autocapitalize="words" enterkeyhint="next"></div>
        <div class="field"><label for="ho-date">${tr('Date')}</label><input id="ho-date" name="date" type="date" required max="${dayOf(0)}" aria-describedby="ho-date-w"><span class="hint ho-date-w" id="ho-date-w" aria-live="polite"></span><span class="hint">${tr('The day the client signs, entered by you.')}</span></div>
      </div>
      <div class="field"><span class="label" id="ho-sig-l">${tr('Client’s signature')}</span>
        <canvas class="ho-sig" id="ho-sig" width="600" height="200" role="img" aria-labelledby="ho-sig-l" data-sig></canvas>
        <button type="button" class="btn btn-sm btn-ghost" data-sig-clear>${tr('Clear the signature')}</button></div>
      <label class="consent"><input type="checkbox" name="share"> <span>${tr('Share the PDF with the client in Documents')}</span></label>
      <p class="hint">${tr('The PDF is saved in Documents either way; nothing is emailed.')}</p>
      <div class="btn-row ho-acts"><button class="btn" type="submit">${tr('Save the handover record')}</button><a class="btn btn-ghost" href="#/p/${esc(p.id)}">${tr('Cancel')}</a></div>
    </form>
    <div class="ho-pdf" data-ho-pdf hidden></div>
  </div>`;
  const f = $('[data-ho]', app), snags = $('[data-snags]', app);
  const addSnag = () => { snags.insertAdjacentHTML('beforeend', snagRow()); $('li:last-child [name="snag_t"]', snags).focus(); };
  $('[data-snag-add]', app).addEventListener('click', addSnag);
  snags.addEventListener('click', (e) => { if (e.target.closest('[data-snag-del]')) e.target.closest('li').remove(); });
  // The signature: drawn with a finger, a stylus or a mouse.
  const cv = $('[data-sig]', app), ctx = cv.getContext('2d'); let drawn = false, down = false;
  ctx.lineWidth = 2.5; ctx.lineCap = 'round'; ctx.strokeStyle = '#111';
  const pt = (e) => { const r = cv.getBoundingClientRect(); return [(e.clientX - r.left) * (cv.width / r.width), (e.clientY - r.top) * (cv.height / r.height)]; };
  cv.addEventListener('pointerdown', (e) => { e.preventDefault(); down = true; cv.setPointerCapture(e.pointerId); ctx.beginPath(); ctx.moveTo(...pt(e)); });
  cv.addEventListener('pointermove', (e) => { if (!down) return; ctx.lineTo(...pt(e)); ctx.stroke(); if (!drawn) clearInvalid(cv); drawn = true; });
  ['pointerup', 'pointercancel'].forEach((ev) => cv.addEventListener(ev, () => { down = false; }));
  $('[data-sig-clear]', app).addEventListener('click', () => { ctx.clearRect(0, 0, cv.width, cv.height); drawn = false; });
  { const w = $('#ho-date-w', app), dIn = f.date; const say = () => { w.textContent = dIn.value ? new Date(`${dIn.value}T12:00:00`).toLocaleDateString(document.documentElement.lang === 'pl' ? 'pl-PL' : 'en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) : ''; }; dIn.addEventListener('input', say); dIn.addEventListener('change', say); say(); }
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = f.querySelector('button[type="submit"]');
    if (btn.disabled) return;
    const name = f.name.value.trim(), date = f.date.value;
    if (!name) return invalid(f.name, tr('Enter the client’s name.'));
    if (!date) return invalid(f.date, tr('Enter the date of the handover.'));
    if (date > dayOf(0)) return invalid(f.date, tr('The date cannot be in the future.'));
    if (!drawn) return invalid(cv, tr('Ask the client to sign in the box.'));
    const checks = CHECKS.map((t, i) => ({ t, ok: !!f.querySelector(`[name="chk"][value="${i}"]`).checked }));
    const snagList = $$('li', snags).map((li) => ({ op: $('[name="snag_op"]', li).value, t: $('[name="snag_t"]', li).value.trim() })).filter((x) => x.t);
    const share = f.share.checked, notes = f.notes.value.trim();
    const signature = cv.toDataURL('image/png'), route = location.hash;
    btn.disabled = true;
    try {
      if (share) {
        const snapshot = () => JSON.stringify([...new FormData(f)]);
        const before = snapshot();
        const effect = [
          tr('This shares the signed handover PDF in the client portal.'),
          tr('Project members will receive a notification in the portal.'),
          [p.ref, p.name].filter(Boolean).join(' · '),
        ].join('\n');
        if (!await confirmClientAction(effect) || !f.isConnected || location.hash !== route
          || snapshot() !== before || cv.toDataURL('image/png') !== signature) return;
      }
      const rec = await store.saveHandover(pid, { checks, snags: snagList, notes, signed_name: name, signature, signed_on: date });
      for (const s of snagList) await store.addTask({ title: `${tr('Snag')}: ${s.op ? `${s.op} · ` : ''}${s.t}`, kind: 'visit', project_id: pid, assignee_id: p.assignee_id || user.id });
      const file = await handoverPdf(app, p, rec, checks, snagList).catch(() => null);
      if (file) { const ids = await store.uploadFiles(pid, [file], { kind: 'other', title: `${tr('Handover record')} ${p.ref}`, visible: share }); if (ids?.[0] && store.linkHandoverDoc) await store.linkHandoverDoc(rec.id, ids[0]).catch(() => {}); }
      toast(tr(file ? 'Handover record saved, with its PDF in Documents.' : 'Handover record saved. The PDF could not be made; try again from this page.'), { tone: file ? 'ok' : 'error' });
      if (location.hash === route) location.hash = `#/p/${p.id}`;
    } catch (err) { toast(tr(err.message), { tone: 'error' }); }
    finally { btn.disabled = false; }
  });
}

async function handoverPdf(app, p, rec, checks, snags) {
  const html2pdf = await loadPdfLib(), box = $('[data-ho-pdf]', app);
  box.hidden = false;
  box.innerHTML = `<div class="ho-doc"><h1>${esc(tr('Handover record'))}</h1><p><strong>${esc(p.ref)} · ${esc(p.name)}</strong><br>${esc(p.location || '')}</p>
    <h2>${esc(tr('Checked with the client'))}</h2><ul>${checks.map((c) => `<li>${c.ok ? '☑' : '☐'} ${esc(tr(c.t))}</li>`).join('')}</ul>
    <h2>${esc(tr('Snags left to put right'))}</h2>${snags.length ? `<ul>${snags.map((s) => `<li>${s.op ? `${esc(s.op)}: ` : ''}${esc(s.t)}</li>`).join('')}</ul>` : `<p>${esc(tr('None'))}</p>`}
    ${rec.notes ? `<h2>${esc(tr('Notes'))}</h2><p>${esc(rec.notes)}</p>` : ''}
    <p>${esc(tr('Client’s name'))}: <strong>${esc(rec.signed_name)}</strong> · ${esc(tr('Date'))}: <strong>${esc(new Date(`${rec.signed_on}T12:00:00`).toLocaleDateString(document.documentElement.lang === 'pl' ? 'pl-PL' : 'en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' }))}</strong></p>
    <img src="${esc(rec.signature)}" alt="${esc(tr('Client’s signature'))}" width="300" height="100"><p class="ho-foot">Brick &amp; Pane</p></div>`;
  try {
    const blob = await html2pdf().set({ margin: [14, 14, 14, 14], image: { type: 'jpeg', quality: 0.92 }, html2canvas: { scale: 2, backgroundColor: '#ffffff' }, jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' } }).from(box.firstElementChild).outputPdf('blob');
    return new File([blob], `Handover-${p.ref}-${rec.signed_on}.pdf`.replace(/[^\w.-]+/g, '-'), { type: 'application/pdf' });
  } finally { box.hidden = true; box.innerHTML = ''; }
}
