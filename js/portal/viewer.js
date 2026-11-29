// File viewer (owner, 29.11.2026: "click a PDF or a Word file and a preview opens, with switching when a mail or a
// project has several attachments, without saving to disk and opening each one separately").
//
// API (portal, CRM, mail; agent B opens mail attachments with it):
//
//   import { openViewer, blobFromUrl } from './viewer.js';
//   const v = openViewer(items, startIndex = 0, { download = true } = {});
//   // items: [{ name, type?, size?, load: () => Promise<Blob> }]
//   //   name   shown in the bar and used as the download name (the extension picks the renderer)
//   //   type   MIME type, optional (used when the name has no extension; the bytes are sniffed last)
//   //   size   bytes, optional (shown next to the name)
//   //   load   called only when the file is shown, or as the next one (bytes are fetched lazily and kept for the
//   //          file shown and its neighbours only). Reject with an Error to show its message.
//   // returns { close(), show(index) }
//
//   blobFromUrl(getUrl): turns "a function that resolves a short-lived signed URL" into a `load`, e.g.
//   { name: doc.title, load: blobFromUrl(() => store.costPdfUrl(path)) }  (null URL = demo mode: "not stored").
//
// What it shows: PDF (pdf.js, pages drawn as they scroll into view; Android Chrome cannot show a PDF in a frame),
// Word .docx (docx-preview, as pages), images (jpg, png, webp, gif, avif, svg; heic where the browser can),
// spreadsheets .xlsx/.xls/.ods/.csv (SheetJS, one tab per sheet), text (.txt, .eml, .md, .json, .log).
// Old .doc, DWG/DXF and anything else: a short message and Download.
// Keys: ← → switch, + − 0 zoom, Esc closes (focus goes back to what opened it). Phone: swipe to switch, pinch to zoom.
//
// Libraries (js/vendor, pinned, loaded on first use only; licences next to them): pdfjs-6.4.299 (legacy build, its
// worker, standard fonts, wasm decoders), docx-preview-0.3.7 with jszip-3.10.2, xlsx-0.20.3 (mini build).
//
// Safety, for files from strangers: pdf.js runs no document JavaScript (no scripting layer is loaded, no eval:
// isEvalSupported false, and the CSP allows no eval anyway). A .docx is drawn by docx-preview into a shadow
// root, so its CSS cannot reach the page; scripts, frames, objects, forms and on* attributes are removed after
// drawing, links keep http(s)/mailto/tel only and open in a new tab, images keep data:/blob: only. Spreadsheets and
// text are written as text (textContent), never as HTML.
import { tr } from './i18n.js';
import { esc, fmtSize } from './core.js';

const VENDOR = new URL('../vendor/', import.meta.url);
const PDFJS = new URL('pdfjs-6.4.299/', VENDOR);
const LIB = {
  pdf: new URL('pdf.min.mjs', PDFJS).href,
  pdfWorker: new URL('pdf.worker.min.mjs', PDFJS).href,
  jszip: new URL('jszip-3.10.2.min.js', VENDOR).href,
  docx: new URL('docx-preview-0.3.7.min.js', VENDOR).href,
  xlsx: new URL('xlsx-0.20.3.mini.min.js', VENDOR).href,
};
const ROW_CAP = 1000; // spreadsheet rows drawn per sheet
const COL_CAP = 60;
const TEXT_CAP = 1_000_000; // characters of a text file drawn
const ZMIN = 0.5, ZMAX = 4;

const svg = (d) => `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${d}</svg>`;
const IC = {
  close: svg('<path d="M6 6l12 12M18 6 6 18"/>'),
  prev: svg('<path d="m15 5-7 7 7 7"/>'),
  next: svg('<path d="m9 5 7 7-7 7"/>'),
  down: svg('<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>'),
  plus: svg('<path d="M12 5v14M5 12h14"/>'),
  minus: svg('<path d="M5 12h14"/>'),
  file: svg('<path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5"/>'),
};

// ---------- libraries, on first use ----------
const script = (src) => new Promise((ok, fail) => {
  const s = document.createElement('script');
  s.src = src; s.onload = ok; s.onerror = () => { s.remove(); fail(new Error(tr('The viewer could not load. Check the connection and try again.'))); };
  document.head.append(s);
});
const once = (fn) => { let p = null; return () => (p ||= fn().catch((e) => { p = null; throw e; })); };
const loadPdfjs = once(async () => {
  const m = await import(LIB.pdf);
  m.GlobalWorkerOptions.workerSrc = LIB.pdfWorker;
  return m;
});
const loadDocx = once(async () => {
  if (!window.JSZip) await script(LIB.jszip);
  if (!window.docx?.renderAsync) await script(LIB.docx);
  return window.docx;
});
const loadXlsx = once(async () => { if (!window.XLSX?.read) await script(LIB.xlsx); return window.XLSX; });

// ---------- what a file is ----------
const extOf = (name = '') => (/\.([a-z0-9]{1,5})$/i.exec(String(name).trim())?.[1] || '').toLowerCase();
const EXT = {
  pdf: ['pdf'], docx: ['docx', 'docm', 'dotx'], 'word-old': ['doc', 'dot', 'rtf', 'odt', 'pages', 'wps'],
  sheet: ['xlsx', 'xlsm', 'xls', 'xlsb', 'ods'], csv: ['csv', 'tsv'],
  image: ['jpg', 'jpeg', 'png', 'webp', 'gif', 'avif', 'bmp', 'svg', 'heic', 'heif'],
  text: ['txt', 'eml', 'md', 'json', 'log', 'ics', 'vcf'], cad: ['dwg', 'dxf', 'dwf', 'rvt', 'ifc', 'skp', 'step', 'stp'],
};
export function kindOf(name, type = '') {
  const e = extOf(name);
  for (const [k, list] of Object.entries(EXT)) if (list.includes(e)) return k;
  const t = String(type || '').toLowerCase();
  if (t === 'application/pdf') return 'pdf';
  if (t.includes('wordprocessingml')) return 'docx';
  if (t === 'application/msword' || t === 'application/rtf') return 'word-old';
  if (t.includes('spreadsheetml') || t === 'application/vnd.ms-excel' || t.includes('opendocument.spreadsheet')) return 'sheet';
  if (t === 'text/csv') return 'csv';
  if (t.startsWith('image/')) return 'image';
  if (t.startsWith('text/') || t === 'message/rfc822') return 'text';
  if (/dwg|dxf/.test(t)) return 'cad';
  return e ? 'other' : '';
}
// A file without an extension (a document titled "Quotation Q1"): the first bytes decide.
async function sniff(blob) {
  const b = new Uint8Array(await blob.slice(0, 16).arrayBuffer());
  const s = String.fromCharCode(...b);
  if (s.startsWith('%PDF')) return 'pdf';
  if (b[0] === 0xff && b[1] === 0xd8) return 'image';
  if (s.startsWith('\x89PNG') || s.startsWith('GIF8') || (s.startsWith('RIFF') && s.slice(8, 12) === 'WEBP')) return 'image';
  if (s.startsWith('PK\x03\x04')) {
    const tail = await blob.slice(Math.max(0, blob.size - 65536)).text();
    if (tail.includes('word/')) return 'docx';
    if (tail.includes('xl/')) return 'sheet';
    return 'other';
  }
  if (s.startsWith('AC10')) return 'cad';
  if (s.startsWith('\xd0\xcf\x11\xe0')) return 'word-old'; // old Office (doc or xls); offered as a download
  return /^text\//.test(blob.type) ? 'text' : 'other';
}
const LABEL = { pdf: 'PDF', docx: 'DOCX', 'word-old': 'DOC', sheet: 'XLSX', csv: 'CSV', image: 'IMG', text: 'TXT', cad: 'CAD', other: 'FILE', '': 'FILE' };
const badgeOf = (it) => { const e = extOf(it.name); return (e && e.length <= 4 ? e : LABEL[kindOf(it.name, it.type)] || 'FILE').toUpperCase(); };
const DEXT = { pdf: 'pdf', docx: 'docx', sheet: 'xlsx', csv: 'csv', text: 'txt' };

// A `load` from "something that gives a short-lived signed URL" (store.costPdfUrl, store.quotePdfUrl, ...).
export const blobFromUrl = (getUrl) => async () => {
  const url = await getUrl();
  if (!url) throw new Error(tr('Files are not stored in demo mode.'));
  const r = await fetch(url, { credentials: 'omit' });
  if (!r.ok) throw new Error(tr('The file could not be fetched ({status}).', { status: r.status }));
  return r.blob();
};

function save(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name || 'file'; a.rel = 'noopener';
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
}
const el = (tag, cls, html) => { const n = document.createElement(tag); if (cls) n.className = cls; if (html != null) n.innerHTML = html; return n; };

// ---------- the dialog ----------
let current = null;

export function openViewer(items, startIndex = 0, { download = true } = {}) {
  const list = (items || []).filter((x) => x && typeof x.load === 'function');
  if (!list.length) return { close() {}, show() {} };
  current?.close();
  const v = new Viewer(list, Math.min(Math.max(0, startIndex | 0), list.length - 1), download);
  current = v;
  return { close: () => v.close(), show: (i) => v.show(i) };
}

class Viewer {
  constructor(items, start, download) {
    this.items = items; this.i = start; this.download = download;
    this.blobs = new Map(); this.kinds = new Map(); this.zoom = 1; this.seq = 0; this.r = null;
    this.back = document.activeElement;
    const many = items.length > 1;
    const d = this.d = el('dialog', 'fv');
    d.setAttribute('aria-label', tr('File viewer'));
    d.innerHTML = `
      <div class="fv-bar">
        <div class="fv-title"><span class="fv-name"></span><span class="fv-meta"></span></div>
        <span class="fv-count"${many ? '' : ' hidden'}></span>
        <div class="fv-tools">
          <span class="fv-page" hidden></span>
          <div class="fv-zoom" role="group" aria-label="${esc(tr('Zoom'))}" hidden>
            <button type="button" class="fv-btn" data-fv="out" aria-label="${esc(tr('Zoom out'))}" title="${esc(tr('Zoom out'))} (−)">${IC.minus}</button>
            <button type="button" class="fv-btn fv-pct" data-fv="fit" title="${esc(tr('Fit to width'))} (0)"><span>100%</span><span class="visually-hidden"> ${esc(tr('Fit to width'))}</span></button>
            <button type="button" class="fv-btn" data-fv="in" aria-label="${esc(tr('Zoom in'))}" title="${esc(tr('Zoom in'))} (+)">${IC.plus}</button>
          </div>
          ${download ? `<button type="button" class="fv-btn fv-dl" data-fv="download">${IC.down}<span class="fv-dl-t">${esc(tr('Download'))}</span></button>` : ''}
          <button type="button" class="fv-btn fv-x" data-fv="close" aria-label="${esc(tr('Close'))}" title="${esc(tr('Close'))} (Esc)">${IC.close}</button>
        </div>
      </div>
      <div class="fv-stage" tabindex="0" role="region" aria-label="${esc(tr('Preview'))}"></div>
      ${many ? `<div class="fv-foot">
        <button type="button" class="fv-btn fv-nav" data-fv="prev" aria-label="${esc(tr('Previous file'))}" title="${esc(tr('Previous file'))} (←)">${IC.prev}</button>
        <div class="fv-strip" role="list" aria-label="${esc(tr('Files'))}">${items.map((it, k) => `<div role="listitem"><button type="button" class="fv-chip" data-fv-go="${k}" title="${esc(it.name)}"><span class="fv-chip-k">${esc(badgeOf(it))}</span><span class="fv-chip-n">${esc(it.name)}</span></button></div>`).join('')}</div>
        <button type="button" class="fv-btn fv-nav" data-fv="next" aria-label="${esc(tr('Next file'))}" title="${esc(tr('Next file'))} (→)">${IC.next}</button>
      </div>` : ''}
      <p class="visually-hidden" aria-live="polite" data-fv-live></p>`;
    this.stage = d.querySelector('.fv-stage');
    d.addEventListener('click', (e) => this.onClick(e));
    d.addEventListener('keydown', (e) => this.onKey(e));
    d.addEventListener('cancel', (e) => { e.preventDefault(); this.close(); });
    this.touch();
    this.onResize = () => { clearTimeout(this.rt); this.rt = setTimeout(() => this.r?.zoom?.(this.zoom), 150); };
    addEventListener('resize', this.onResize);
    this.prevOverflow = document.documentElement.style.overflow;
    document.documentElement.style.overflow = 'hidden';
    document.body.append(d);
    d.showModal();
    this.stage.focus({ preventScroll: true }); // arrows switch, Up/Down and Page keys scroll the file
    this.show(start);
  }

  onClick(e) {
    const go = e.target.closest('[data-fv-go]');
    if (go) return this.show(+go.dataset.fvGo);
    const a = e.target.closest('[data-fv]')?.dataset.fv;
    if (a === 'close') this.close();
    else if (a === 'prev') this.step(-1);
    else if (a === 'next') this.step(1);
    else if (a === 'in') this.setZoom(this.zoom * 1.25);
    else if (a === 'out') this.setZoom(this.zoom / 1.25);
    else if (a === 'fit') this.setZoom(1);
    else if (a === 'download') this.save(this.i);
    else if (a === 'retry') { this.blobs.delete(this.i); this.show(this.i); }
  }

  onKey(e) {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.target.closest?.('input, textarea, select, [role=tab]')) return;
    const k = e.key;
    if (k === 'ArrowRight' && this.items.length > 1) { e.preventDefault(); this.step(1); }
    else if (k === 'ArrowLeft' && this.items.length > 1) { e.preventDefault(); this.step(-1); }
    else if (this.r?.zoom && (k === '+' || k === '=')) { e.preventDefault(); this.setZoom(this.zoom * 1.25); }
    else if (this.r?.zoom && (k === '-' || k === '_')) { e.preventDefault(); this.setZoom(this.zoom / 1.25); }
    else if (this.r?.zoom && k === '0') { e.preventDefault(); this.setZoom(1); }
  }

  // Phone: one finger swiped sideways switches the file (unless the content can still scroll that way);
  // two fingers pinch the zoom (the content scales at once and is redrawn sharp when the fingers lift).
  touch() {
    const s = this.stage;
    let x0 = 0, y0 = 0, t0 = 0, sl = 0, pinch = null;
    const dist = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    s.addEventListener('touchstart', (e) => {
      if (e.touches.length === 2 && this.r?.zoom) {
        const box = this.r.box || s.firstElementChild;
        const rb = box?.getBoundingClientRect();
        const cx = (e.touches[0].clientX + e.touches[1].clientX) / 2, cy = (e.touches[0].clientY + e.touches[1].clientY) / 2;
        pinch = { d0: dist(e.touches), z0: this.zoom, box, ratio: 1, ox: rb ? cx - rb.left : 0, oy: rb ? cy - rb.top : 0, cx, cy };
        if (box) box.style.transformOrigin = `${pinch.ox}px ${pinch.oy}px`;
      } else if (e.touches.length === 1) { x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; t0 = Date.now(); sl = s.scrollLeft; pinch = null; }
    }, { passive: true });
    s.addEventListener('touchmove', (e) => {
      if (!pinch || e.touches.length !== 2) return;
      e.preventDefault();
      const z = Math.min(ZMAX, Math.max(ZMIN, pinch.z0 * (dist(e.touches) / pinch.d0)));
      pinch.ratio = z / pinch.z0;
      if (pinch.box) pinch.box.style.transform = `scale(${pinch.ratio})`;
    }, { passive: false });
    s.addEventListener('touchend', (e) => {
      if (pinch) {
        if (e.touches.length) return;
        const p = pinch; pinch = null;
        if (p.box) { p.box.style.transform = ''; p.box.style.transformOrigin = ''; }
        if (Math.abs(p.ratio - 1) > 0.02) {
          // Keep the point under the fingers where it was.
          const sr = s.getBoundingClientRect();
          const fx = s.scrollLeft + (p.cx - sr.left), fy = s.scrollTop + (p.cy - sr.top);
          this.setZoom(p.z0 * p.ratio, { fx, fy, vx: p.cx - sr.left, vy: p.cy - sr.top, ratio: p.ratio });
        }
        return;
      }
      if (this.items.length < 2 || !e.changedTouches.length) return;
      const dx = e.changedTouches[0].clientX - x0, dy = e.changedTouches[0].clientY - y0;
      if (Date.now() - t0 > 700 || Math.abs(dx) < 60 || Math.abs(dy) > Math.abs(dx) * 0.6) return;
      const max = s.scrollWidth - s.clientWidth;
      if (max > 2 && ((dx < 0 && sl < max - 2) || (dx > 0 && sl > 2))) return; // the content was scrolling sideways
      this.step(dx < 0 ? 1 : -1);
    });
  }

  step(n) { const len = this.items.length; this.show((this.i + n + len) % len); }

  setZoom(z, anchor = null) {
    if (!this.r?.zoom) return;
    z = Math.round(Math.min(ZMAX, Math.max(ZMIN, z)) * 100) / 100;
    const s = this.stage;
    const ratio = z / this.zoom;
    const fx = anchor ? anchor.fx : s.scrollLeft + s.clientWidth / 2, fy = anchor ? anchor.fy : s.scrollTop + s.clientHeight / 2;
    const vx = anchor ? anchor.vx : s.clientWidth / 2, vy = anchor ? anchor.vy : s.clientHeight / 2;
    this.zoom = z;
    this.r.zoom(z);
    s.scrollLeft = fx * ratio - vx; s.scrollTop = fy * ratio - vy;
    this.bar();
  }

  blob(i) {
    if (!this.blobs.has(i)) {
      const it = this.items[i];
      const p = Promise.resolve().then(() => it.load()).then((b) => {
        if (!(b instanceof Blob)) throw new Error(tr('This file could not be opened.'));
        return b;
      });
      p.catch(() => this.blobs.delete(i));
      this.blobs.set(i, p);
    }
    return this.blobs.get(i);
  }

  async kind(i, blob) {
    if (this.kinds.has(i)) return this.kinds.get(i);
    const it = this.items[i];
    let k = kindOf(it.name, it.type || blob?.type);
    if ((!k || k === 'other') && blob && !extOf(it.name)) k = await sniff(blob);
    this.kinds.set(i, k);
    return k;
  }

  bar() {
    const it = this.items[this.i];
    const d = this.d;
    d.querySelector('.fv-name').textContent = it.name;
    d.querySelector('.fv-meta').textContent = it.size ? fmtSize(it.size) : '';
    const c = d.querySelector('.fv-count'); if (c) c.textContent = `${this.i + 1} / ${this.items.length}`;
    d.querySelector('.fv-zoom').hidden = !this.r?.zoom;
    d.querySelector('.fv-pct span').textContent = `${Math.round(this.zoom * 100)}%`;
    const pg = d.querySelector('.fv-page'); const info = this.r?.page?.();
    pg.hidden = !info; if (info) pg.textContent = tr('Page {n} / {total}', info);
    d.querySelectorAll('[data-fv-go]').forEach((b) => { const on = +b.dataset.fvGo === this.i; b.classList.toggle('is-on', on); if (on) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current'); });
  }

  async show(i) {
    const seq = ++this.seq;
    try { this.r?.destroy?.(); } catch (e) { console.warn('File viewer:', e); } this.r = null;
    this.i = i; this.zoom = 1;
    const s = this.stage;
    s.className = 'fv-stage'; s.replaceChildren(el('div', 'fv-wait', `<span class="fv-spin" aria-hidden="true"></span><span>${esc(tr('Loading…'))}</span>`));
    s.scrollTo(0, 0);
    this.bar();
    this.d.querySelector('[data-fv-live]').textContent = tr('{name}, file {n} of {total}', { name: this.items[i].name, n: i + 1, total: this.items.length });
    this.d.querySelector('.is-on')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    if (!this.d.contains(document.activeElement) || document.activeElement === document.body) s.focus({ preventScroll: true });
    // Keep the bytes of this file and its neighbours only.
    const len = this.items.length;
    const keep = new Set([i, (i + 1) % len, (i - 1 + len) % len]);
    [...this.blobs.keys()].forEach((k) => { if (!keep.has(k)) this.blobs.delete(k); });
    let blob;
    try {
      blob = await this.blob(i);
      if (seq !== this.seq) return;
      const kind = await this.kind(i, blob);
      const chip = this.d.querySelector(`[data-fv-go="${i}"] .fv-chip-k`);
      if (chip && !extOf(this.items[i].name) && LABEL[kind]) chip.textContent = LABEL[kind]; // a title without an extension: say what it turned out to be
      if (seq !== this.seq) return;
      const host = el('div', 'fv-host');
      s.classList.add(`is-${kind || 'other'}`);
      const r = await (RENDER[kind] || unsupported)(blob, host, this, kind);
      if (seq !== this.seq) { r?.destroy?.(); return; }
      s.replaceChildren(host);
      this.r = r || {};
      this.r.after?.();
      this.bar();
    } catch (err) {
      if (seq !== this.seq) return;
      console.warn('File viewer:', err);
      s.replaceChildren(failCard(err, this, !!blob));
      this.r = {};
      this.bar();
    }
    // The next file is fetched while this one is read.
    if (len > 1 && seq === this.seq) this.blob((i + 1) % len).catch(() => {});
  }

  async save(i) {
    const it = this.items[i];
    try {
      const b = await this.blob(i);
      let name = it.name || 'file';
      if (!extOf(name)) { const k = await this.kind(i, b); if (DEXT[k]) name += `.${DEXT[k]}`; }
      save(b, name);
    } catch (err) { this.note(err.message || tr('This file could not be opened.')); }
  }

  note(msg) { this.d.querySelector('[data-fv-live]').textContent = msg; const s = this.stage.querySelector('.fv-card-msg'); if (s) s.textContent = msg; }

  close() {
    if (this.closed) return;
    this.closed = true; this.seq += 1;
    try { this.r?.destroy?.(); } catch (e) { console.warn('File viewer:', e); } this.r = null;
    this.blobs.clear();
    removeEventListener('resize', this.onResize);
    document.documentElement.style.overflow = this.prevOverflow;
    if (this.d.open) this.d.close();
    this.d.remove();
    if (current === this) current = null;
    this.back?.focus?.({ preventScroll: true });
  }
}

// ---------- cards: not previewable, failed ----------
const WHY = {
  'word-old': 'Old Word files (.doc) can’t be previewed here. Download the file to open it.',
  cad: 'Drawings in DWG or DXF can’t be previewed here. Download the file to open it in your CAD program.',
  other: 'This type of file can’t be previewed here. Download it to open it on your device.',
};
function card(v, title, msg, buttons) {
  const it = v.items[v.i];
  const c = el('div', 'fv-card');
  c.innerHTML = `<span class="fv-card-ic">${IC.file}<span>${esc(badgeOf(it))}</span></span>
    <p class="fv-card-h">${esc(title)}</p><p class="fv-card-msg">${esc(msg)}</p>
    <div class="fv-card-btns">${buttons}</div>`;
  return c;
}
const dlBtn = (v, label) => (v.download ? `<button type="button" class="fv-btn fv-primary" data-fv="download">${IC.down}<span>${esc(tr(label))}</span></button>` : '');
async function unsupported(blob, host, v, kind) {
  host.classList.add('fv-center');
  host.append(card(v, v.items[v.i].name, tr(WHY[kind] || WHY.other), dlBtn(v, 'Download')));
  return {};
}
function failCard(err, v, loaded) {
  const box = el('div', 'fv-host fv-center');
  const msg = err?.name === 'PasswordException' ? tr('This PDF is protected with a password. Download it and open it on your device.')
    : err?.message && !/^(Failed to fetch|NetworkError|Load failed)/i.test(err.message) && err.message.length < 200 ? err.message : tr('This file could not be opened.');
  box.append(card(v, tr('This file could not be opened.'), msg, `${dlBtn(v, 'Download instead')}${loaded ? '' : `<button type="button" class="fv-btn" data-fv="retry"><span>${esc(tr('Try again'))}</span></button>`}`));
  box.firstChild.setAttribute('role', 'alert');
  return box;
}

// Width a page is fitted to: the stage less its padding, never wider than a comfortable reading width.
const fitWidth = (v, max = 1100) => Math.max(200, Math.min(max, v.stage.clientWidth - (v.stage.clientWidth < 600 ? 16 : 48)));

// ---------- PDF ----------
async function renderPdf(blob, host, v) {
  const pdfjs = await loadPdfjs();
  const task = pdfjs.getDocument({
    data: new Uint8Array(await blob.arrayBuffer()),
    isEvalSupported: false, enableXfa: false, disableAutoFetch: true,
    standardFontDataUrl: new URL('standard_fonts/', PDFJS).href, wasmUrl: new URL('wasm/', PDFJS).href,
  });
  // No onPassword handler: a locked PDF rejects with PasswordException, shown as its own message.
  let pdf;
  try { pdf = await task.promise; } catch (e) { task.destroy().catch(() => {}); throw e.name === 'PasswordException' ? e : new Error(tr('This PDF could not be read. It may be damaged; download it to check.')); }
  const first = await pdf.getPage(1);
  const base = first.getViewport({ scale: 1 });
  const wrap = el('div', 'fv-pages');
  host.append(wrap);
  const pages = Array.from({ length: pdf.numPages }, (_, k) => {
    const n = el('div', 'fv-pdf-page');
    n.dataset.n = k + 1;
    n.setAttribute('role', 'group'); n.setAttribute('aria-label', tr('Page {n} / {total}', { n: k + 1, total: pdf.numPages }));
    wrap.append(n);
    return { n, k, ratio: base.height / base.width, drawn: 0, task: null, page: k === 0 ? first : null };
  });
  let cssW = 0, cur = 1, alive = true;
  const size = () => {
    // Fitted to the width, but on a computer a page stops at its natural size (A4: about 800 px), so a portrait page reads whole.
    cssW = Math.round(Math.min(fitWidth(v), Math.max(320, base.width * 4 / 3)) * v.zoom);
    wrap.style.width = `${cssW}px`;
    pages.forEach((p) => { p.n.style.width = `${cssW}px`; p.n.style.height = `${Math.round(cssW * p.ratio)}px`; });
  };
  const drop = (p) => { p.task?.cancel(); p.task = null; p.n.querySelector('canvas')?.remove(); p.n.querySelector('.fv-text')?.remove(); p.n.querySelector('.fv-links')?.remove(); p.drawn = 0; };
  // Over the picture of the page: its text, to select, copy and find with Ctrl+F, and its web links (BP-K-25).
  // Text only (never the PDF's scripts or forms); a link opens in a new tab, and only http(s) and mailto.
  const extras = async (p, scale) => {
    const vp = p.page.getViewport({ scale });
    try {
      const box = el('div', 'fv-text');
      box.style.setProperty('--scale-factor', String(scale)); box.style.setProperty('--total-scale-factor', String(scale));
      await new pdfjs.TextLayer({ textContentSource: p.page.streamTextContent(), container: box, viewport: vp }).render();
      p.n.querySelector('.fv-text')?.remove(); p.n.append(box);
    } catch (e) { console.warn('PDF text', p.k + 1, e); }
    try {
      const links = (await p.page.getAnnotations({ intent: 'display' })).filter((a) => a.subtype === 'Link' && /^(https?:|mailto:)/i.test(a.url || ''));
      if (!links.length) return;
      const box = el('div', 'fv-links');
      links.forEach((a) => { const [x1, y1, x2, y2] = vp.convertToViewportRectangle(a.rect); const l = document.createElement('a'); l.href = a.url; l.target = '_blank'; l.rel = 'noopener noreferrer'; l.title = a.url; l.setAttribute('aria-label', a.url); Object.assign(l.style, { left: `${Math.min(x1, x2)}px`, top: `${Math.min(y1, y2)}px`, width: `${Math.abs(x2 - x1)}px`, height: `${Math.abs(y2 - y1)}px` }); box.append(l); });
      p.n.querySelector('.fv-links')?.remove(); p.n.append(box);
    } catch (e) { console.warn('PDF links', p.k + 1, e); }
  };
  const draw = async (p) => {
    if (!alive || p.drawn === cssW || p.task) return;
    try {
      p.page ||= await pdf.getPage(p.k + 1);
      if (!alive) return;
      const vp1 = p.page.getViewport({ scale: 1 });
      p.ratio = vp1.height / vp1.width; p.n.style.height = `${Math.round(cssW * p.ratio)}px`;
      const want = cssW;
      // Sharp on a phone's dense screen, but never a canvas so big a phone runs out of memory.
      let dpr = Math.min(window.devicePixelRatio || 1, 2);
      const px = (cssW * dpr) * (cssW * p.ratio * dpr);
      if (px > 12e6) dpr *= Math.sqrt(12e6 / px);
      const vp = p.page.getViewport({ scale: (cssW / vp1.width) * dpr });
      const c = document.createElement('canvas');
      c.width = Math.floor(vp.width); c.height = Math.floor(vp.height);
      p.task = p.page.render({ canvasContext: c.getContext('2d'), viewport: vp, background: '#ffffff' });
      await p.task.promise;
      p.task = null;
      if (!alive || want !== cssW) return;
      p.n.querySelector('canvas')?.remove();
      p.n.append(c); p.drawn = want;
      extras(p, cssW / vp1.width);
    } catch (e) { p.task = null; if (e?.name !== 'RenderingCancelledException') console.warn('PDF page', p.k + 1, e); }
  };
  const seen = new Set();
  const io = new IntersectionObserver((es) => es.forEach((e) => {
    const p = pages[e.target.dataset.n - 1];
    if (e.isIntersecting) { seen.add(p); draw(p); } else { seen.delete(p); drop(p); }
  }), { root: v.stage, rootMargin: '120% 0px' });
  const onScroll = () => {
    const mid = v.stage.getBoundingClientRect().top + v.stage.clientHeight / 3;
    let n = 1;
    for (const p of pages) { if (p.n.getBoundingClientRect().top <= mid) n = p.k + 1; else break; }
    if (n !== cur) { cur = n; v.bar(); }
  };
  // capture: a scroll by keyboard (PageDown, arrows, Space) in any inner scroller moves the page number too (BP-MAIL-10)
  v.stage.addEventListener('scroll', onScroll, { passive: true, capture: true });
  return {
    box: wrap,
    after() { size(); pages.forEach((p) => io.observe(p.n)); },
    zoom() { size(); seen.forEach((p) => draw(p)); },
    page: () => (pdf.numPages > 1 ? { n: cur, total: pdf.numPages } : null),
    destroy() { alive = false; io.disconnect(); v.stage.removeEventListener('scroll', onScroll, { capture: true }); pages.forEach(drop); task.destroy().catch(() => {}); },
  };
}

// ---------- Word .docx ----------
const DOCX_CSS = `:host{display:block}
.fv-docx-in{transform-origin:0 0}
.docx-wrapper{background:transparent!important;padding:0!important;display:flex;flex-direction:column;align-items:center;gap:16px}
.docx-wrapper>section.docx{margin:0!important;box-shadow:0 2px 12px rgba(0,0,0,.35)!important;color:#1c1b1a;background:#fff}
a{color:#2b4c69}`;
function sanitize(root) {
  root.querySelectorAll('script,iframe,frame,frameset,object,embed,applet,link,meta,base,form,input,button,textarea,select,audio,video,source,track,portal,template,noscript')
    .forEach((n) => n.remove());
  root.querySelectorAll('*').forEach((n) => {
    [...n.attributes].forEach((a) => {
      const k = a.name.toLowerCase(), val = a.value.trim();
      if (k.startsWith('on') || k === 'srcdoc' || k === 'formaction' || k === 'action' || k === 'ping' || k === 'background' || k === 'poster') n.removeAttribute(a.name);
      else if (k === 'href' || k === 'xlink:href') {
        if (n.localName === 'a' ? !/^(https?:|mailto:|tel:|#)/i.test(val) : !/^(#|data:image\/)/i.test(val)) n.removeAttribute(a.name);
      } else if (k === 'src' || k === 'srcset') { if (!/^(data:image\/|blob:)/i.test(val)) n.removeAttribute(a.name); }
    });
    if (n.localName === 'a' && /^(https?:|mailto:|tel:)/i.test(n.getAttribute('href') || '')) { n.target = '_blank'; n.rel = 'noopener noreferrer nofollow'; }
  });
}
async function renderDocx(blob, host, v) {
  const docx = await loadDocx();
  const shell = el('div', 'fv-docx');
  const root = shell.attachShadow({ mode: 'open' });
  const style = document.createElement('style'); style.textContent = DOCX_CSS;
  const inner = el('div', 'fv-docx-in');
  const css = document.createElement('div');
  root.append(style, css, inner);
  // Drawn off screen (but laid out, so tab stops and page sizes are measured), then shown.
  shell.style.cssText = 'position:fixed;left:-10000px;top:0;visibility:hidden';
  document.body.append(shell);
  try {
    await docx.renderAsync(blob, inner, css, {
      className: 'docx', inWrapper: true, ignoreWidth: false, ignoreHeight: false, ignoreFonts: true, breakPages: true,
      ignoreLastRenderedPageBreak: true, experimental: false, trimXmlDeclaration: true, useBase64URL: true,
      renderChanges: false, renderHeaders: true, renderFooters: true, renderFootnotes: true, renderEndnotes: true,
      renderComments: false, renderAltChunks: false, debug: false,
    });
  } catch (e) {
    shell.remove();
    throw new Error(tr('This Word file could not be read. It may be damaged or not a .docx; download it to check.'));
  }
  sanitize(inner); sanitize(css);
  css.querySelectorAll('*:not(style)').forEach((n) => n.remove());
  const pageW = Math.max(300, ...[...inner.querySelectorAll('section.docx')].map((s) => s.offsetWidth));
  shell.style.cssText = '';
  host.append(shell);
  const size = () => {
    const z = Math.min(1, fitWidth(v, pageW) / pageW) * v.zoom;
    inner.style.zoom = String(z);
    shell.style.width = `${Math.ceil(pageW * z)}px`;
  };
  return { box: shell, after: size, zoom: size, destroy() { shell.remove(); } };
}

// ---------- images ----------
async function renderImage(blob, host, v) {
  const url = URL.createObjectURL(blob);
  const img = new Image();
  img.alt = v.items[v.i].name; img.decoding = 'async'; img.src = url;
  try { await img.decode(); } catch {
    URL.revokeObjectURL(url);
    throw new Error(/heic|heif/i.test(extOf(v.items[v.i].name) + blob.type) ? tr('This browser can’t show HEIC photos. Download the file to open it.') : tr('This image could not be shown.'));
  }
  img.className = 'fv-img';
  host.classList.add('fv-center');
  host.append(img);
  const size = () => {
    const s = v.stage;
    const fit = Math.min(1, (s.clientWidth - 16) / img.naturalWidth, (s.clientHeight - 16) / img.naturalHeight);
    img.style.width = `${Math.max(16, Math.round(img.naturalWidth * fit * v.zoom))}px`;
  };
  return { box: img, after: size, zoom: size, destroy() { URL.revokeObjectURL(url); } };
}

// ---------- spreadsheets ----------
async function renderSheet(blob, host, v, kind) {
  const XLSX = await loadXlsx();
  let wb;
  try {
    wb = kind === 'csv'
      ? XLSX.read(await blob.text(), { type: 'string', sheetRows: ROW_CAP + 1, raw: false, FS: extOf(v.items[v.i].name) === 'tsv' ? '\t' : undefined })
      : XLSX.read(new Uint8Array(await blob.arrayBuffer()), { type: 'array', sheetRows: ROW_CAP + 1, cellHTML: false, cellFormula: false, cellStyles: false });
  } catch { throw new Error(tr('This spreadsheet could not be read. Download it to open it in Excel.')); }
  const names = wb.SheetNames || [];
  const box = el('div', 'fv-sheet');
  let tabs = null;
  if (names.length > 1) {
    tabs = el('div', 'fv-tabs'); tabs.setAttribute('role', 'tablist'); tabs.setAttribute('aria-label', tr('Sheets'));
    names.forEach((n, k) => { const b = el('button', 'fv-tab'); b.type = 'button'; b.setAttribute('role', 'tab'); b.dataset.k = k; b.textContent = n; tabs.append(b); });
    box.append(tabs);
  }
  const panel = el('div', 'fv-table-wrap'); panel.setAttribute('role', names.length > 1 ? 'tabpanel' : 'region'); panel.tabIndex = 0;
  box.append(panel);
  const show = (k) => {
    const ws = wb.Sheets[names[k]];
    const rows = ws ? XLSX.utils.sheet_to_json(ws, { header: 1, raw: false, defval: '', blankrows: false }) : [];
    const more = rows.length > ROW_CAP;
    const cols = Math.min(COL_CAP, Math.max(0, ...rows.slice(0, ROW_CAP).map((r) => r.length)));
    panel.replaceChildren();
    panel.setAttribute('aria-label', names[k] || tr('Sheet'));
    if (!rows.length) { panel.append(el('p', 'fv-sheet-note', esc(tr('This sheet is empty.')))); }
    else {
      const t = el('table', 'fv-table');
      const head = el('thead'); const hr = el('tr'); hr.append(el('th', 'fv-rn'));
      for (let c = 0; c < cols; c += 1) { const th = el('th'); th.scope = 'col'; th.textContent = XLSX.utils.encode_col(c); hr.append(th); }
      head.append(hr); t.append(head);
      const body = el('tbody');
      rows.slice(0, ROW_CAP).forEach((r, ri) => {
        const tr_ = el('tr'); const th = el('th', 'fv-rn'); th.scope = 'row'; th.textContent = ri + 1; tr_.append(th);
        for (let c = 0; c < cols; c += 1) { const td = el('td'); td.textContent = r[c] ?? ''; tr_.append(td); }
        body.append(tr_);
      });
      t.append(body); panel.append(t);
      if (more || rows.some((r) => r.length > COL_CAP)) panel.append(el('p', 'fv-sheet-note', esc(tr('Showing the first {rows} rows and {cols} columns. Download the file for the rest.', { rows: ROW_CAP, cols: COL_CAP }))));
    }
    tabs?.querySelectorAll('[role=tab]').forEach((b) => { const on = +b.dataset.k === k; b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1; });
  };
  // A click on a sheet hands the focus to the table, so ← → go on switching files (BP-MAIL-10); on a focused tab they switch sheets.
  tabs?.addEventListener('click', (e) => { const b = e.target.closest('[role=tab]'); if (b) { show(+b.dataset.k); if (e.detail) panel.focus({ preventScroll: true }); } });
  tabs?.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault(); e.stopPropagation();
    const all = [...tabs.querySelectorAll('[role=tab]')]; const k = all.findIndex((b) => b.getAttribute('aria-selected') === 'true');
    const n = (k + (e.key === 'ArrowRight' ? 1 : -1) + all.length) % all.length; show(n); all[n].focus();
  });
  show(0);
  host.append(box);
  return {};
}

// ---------- text ----------
async function renderText(blob, host) {
  let s = await blob.text();
  const cut = s.length > TEXT_CAP;
  if (cut) s = s.slice(0, TEXT_CAP);
  const pre = el('pre', 'fv-text'); pre.textContent = s; pre.tabIndex = 0;
  host.append(pre);
  if (cut) host.append(el('p', 'fv-sheet-note', esc(tr('Showing the first part of the file. Download it for the rest.'))));
  return {};
}

const RENDER = { pdf: renderPdf, docx: renderDocx, image: renderImage, sheet: renderSheet, csv: renderSheet, text: renderText };
