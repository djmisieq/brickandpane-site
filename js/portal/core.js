// Shared definitions and helpers for the project portal and the internal CRM.
import { tr, locale, trDates } from './i18n.js';

// Pipeline. `court` says who the ball is with: 'us' (Brick & Pane) or 'you' (the client).
export const STAGES = [
  { id: 'submitted', staff: 'New project. Assign an owner and confirm receipt to the client.', homeLabel: 'Request received', home: 'We have your request and will be in touch.', label: 'Received', phase: 'Quotation', court: 'us', client: 'We have your project and will review it.' },
  { id: 'in_review', staff: 'Check sizes, panel weights, compliance and interfaces, then price it.', homeLabel: 'Preparing your price', home: "We're checking your sizes and preparing your price.", label: 'Technical review', phase: 'Quotation', court: 'us', client: "We're checking sizes, panel weights, compliance and interfaces." },
  { id: 'clarification', staff: 'Waiting for the client to answer our questions in Messages.', homeLabel: 'A question for you', home: 'We need a quick answer before we can finish your price. See Messages.', label: 'Questions for you', staffLabel: 'Questions to client', phase: 'Quotation', court: 'you', client: 'We need a few answers before we can price accurately. See Messages.' },
  { id: 'quote_issued', staff: 'Quotation issued. When the client answers, record it here.', homeLabel: 'Your quote is ready', home: 'Your quote is in Documents. Tell us by email or phone if you accept it or want something changed.', label: 'Quote issued', phase: 'Quotation', court: 'you', client: 'Your quotation is in Documents. Tell us by email or phone if you accept it or want changes.' },
  { id: 'accepted', staff: 'Order confirmed. Agree the next step for this project.', homeLabel: 'Order confirmed', home: "Thank you for your order. We’ll confirm the next step by email.", label: 'Order confirmed', phase: 'Design', court: 'us', client: 'Thank you. We’ll confirm the next step by email.' },
  { id: 'survey', staff: 'Survey the openings and delivery route, then prepare shop drawings.', homeLabel: 'Home survey', home: "We measure the openings and check how we'll get the glass in.", label: 'Site survey', phase: 'Design', court: 'us', client: 'We confirm the timing and scope of the survey for your project.' },
  { id: 'drawings', staff: 'Shop drawings issued. When the client answers, record it here.', homeLabel: 'Check your drawings', home: 'Your final drawings are in Documents. Tell us by email or phone if you approve them or want something changed.', label: 'Drawings for approval', phase: 'Design', court: 'you', client: 'Shop drawings are in Documents. Tell us by email or phone if you approve them or want changes.' },
  { id: 'production', staff: 'In production to the signed drawings. Confirm delivery and fitting dates.', homeLabel: 'Being made', home: 'Your doors and windows are being made to your approved drawings.', label: 'In production', phase: 'Delivery', court: 'us', client: 'Your doors and windows are being made to the signed drawings.' },
  { id: 'delivery', staff: 'Delivery booked. Confirm the lifting plan and access.', homeLabel: 'Delivery booked', home: 'Your delivery is booked. We give you the date by email or phone.', label: 'Delivery scheduled', phase: 'Delivery', court: 'us', client: 'Delivery and the lifting plan are arranged. We give you the date by email or phone.' },
  { id: 'installation', staff: 'Installation is under way on site.', homeLabel: 'Installation', home: 'Your doors and windows are being fitted.', label: 'Installation', phase: 'Delivery', court: 'us', client: 'Installation is under way on site.' },
  { id: 'handover', staff: 'Upload the O&M manual, declarations of performance and guarantee.', homeLabel: 'Finished — your documents', home: 'Check Documents for the handover information agreed for your project.', label: 'Handover', phase: 'Delivery', court: 'us', client: 'Check Documents for the handover information agreed for your project.' },
  { id: 'completed', staff: 'Complete. Schedule the first-season check-in.', homeLabel: 'Completed', home: "All done. We'll check in after the first season.", label: 'Completed', phase: 'Delivery', court: 'none', client: 'Project complete. We will check in after the first season.' },
];
export const SIDE_STAGES = [
  { id: 'on_hold', label: 'On hold', court: 'none', client: 'This project is paused.' },
  { id: 'closed', label: 'Closed', court: 'none', client: 'This project is closed.' },
];
export const ALL_STAGES = [...STAGES, ...SIDE_STAGES];
export const PHASES = ['Quotation', 'Design', 'Delivery'];
// Colour of a stage (colour audit 26.11.2026): one hue per phase, so the board reads as a funnel
// without fourteen colours. css/style.css .st-quote/.st-design/.st-delivery/.st-done/.st-side.
export const stageTone = (id) => {
  const s = ALL_STAGES.find((x) => x.id === id);
  if (!s) return 'side';
  if (s.id === 'completed') return 'done';
  return s.phase ? { Quotation: 'quote', Design: 'design', Delivery: 'delivery' }[s.phase] : 'side';
};
// A team member's avatar colour, fixed per person (a hash of the id into eight muted hues).
export const avatarTone = (id = '') => { let h = 0; for (const c of String(id)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h % 8; };
export const stage = (id) => ALL_STAGES.find((s) => s.id === id) || ALL_STAGES[0];
// Another screen gets its own element. A slower screen still loading keeps writing into the one it was given, now off
// the page, so it can not cover the newer one (seen live 24.12.2026: Quotes in the menu, Enquiries on the page).
// What is shown moves along, so nothing blinks while the next screen loads.
export function newScreen(old) {
  const el = document.createElement(old.tagName); el.id = old.id; el.className = old.className; el.classList.remove('is-dragging');
  el.append(...old.childNodes); old.replaceWith(el);
  return el;
}
export const audienceOf = (user) => (user?.role === 'staff' ? 'staff' : user?.account_type === 'homeowner' ? 'home' : 'trade');
export const stageLabel = (id, audience = 'trade') => { const s = stage(id); return tr(audience === 'home' && s.homeLabel ? s.homeLabel : audience === 'staff' && s.staffLabel ? s.staffLabel : s.label); };
export const stageText = (id, audience = 'trade') => { const s = stage(id); return tr(audience === 'home' && s.home ? s.home : s.client); };
// The team's next step for the client counts only at the stage it was written for (migration 0060, BP-K-01/02):
// an older text, or one from before 0060 (next_step_stage null), gives way to the stage's own text. Demo rows
// without the field keep their text.
// A title the system wrote ("Quotation BP-2026-118") in the reader's language; a title a person typed stays (BP-K-03).
// A notification the database wrote in English, read in the reader's language (BP-K-19): its fixed opening is translated,
// the name after it stays as it is.
const NOTE_HEADS = ['New project: ', 'Client uploaded: ', 'Client message: ', 'Approved: ', 'Changes requested: ', 'New message: ', 'New document: ', 'Proposed change: ', 'Approval needed: ', 'Task for you: ', 'You now look after: ', 'An email for you to answer: ', 'New email: ', 'You were mentioned: ', 'Payment received: ', 'Client added openings: '];
// Also "You've been added to <project>" and "<project>: <stage label>" (the client's bell in Polish, BP-K-36).
export const noteTitle = (t) => {
  const s = String(t || ''); const h = NOTE_HEADS.find((x) => s.startsWith(x));
  if (h) return `${tr(h.trim())} ${trDates(tr(s.slice(h.length)))}`;
  const added = s.match(/^You(?:'|’)ve been added to (.+)$/); if (added) return tr('You’ve been added to {name}', { name: added[1] });
  const st = s.match(/^(.+): ([^:]+)$/); const lab = st && ALL_STAGES.find((x) => x.label.toLowerCase() === st[2].toLowerCase() || x.id.replace(/_/g, ' ') === st[2].toLowerCase());
  if (lab) return `${st[1]}: ${tr(lab.label)}`;
  if (st && st[2] === 'dates updated') return `${st[1]}: ${tr('dates updated')}`;
  if (st && st[2] === 'opening added') return `${st[1]}: ${tr('opening added')}`;
  return tr(s);
};
// The body the database wrote ("As client.", "Quotation is in Documents.") in the reader's language; a person's text stays.
export const noteBody = (b) => { const s = String(b || ''); const r = s.match(/^As (\w+)\.$/); if (r) return tr('As {role}.', { role: tr(MEMBER_ROLES[r[1]] || r[1]).toLowerCase() }); if (/^(Survey|Delivery|Fitting) /.test(s)) return trDates(s.replace(/(Survey|Delivery|Fitting)/g, (w) => tr(w))); const n = s.match(/^(\d+) openings?$/); if (n) return tr('{n} openings', { n: +n[1] }); return trDates(tr(s)); };
export const docTitle = (t) => String(t || '').replace(/^Quotation(?= (BP-|Q\d))/, tr('Estimate'));
export const clientNextFresh = (p) => !!(p?.next_step && (p.next_step_stage === undefined || p.next_step_stage === p.stage));
export const clientNext = (p, audience = 'trade') => (clientNextFresh(p) ? tr(p.next_step) : stageText(p?.stage, audience));
export const ACCOUNT_TYPES = { architect: 'Architect / designer', developer: 'Developer / contractor', homeowner: 'Homeowner' };

// Shop-style order tracker for homeowners: five milestones over the 12 stages.
export const MILESTONES = [
  { label: 'Quote', until: 'quote_issued' },
  { label: 'Order', until: 'drawings' },
  { label: 'Being made', until: 'production' }, // the same words as the stage (BP-K-35)
  { label: 'Delivered', until: 'delivery' },
  { label: 'Installed', until: 'completed' },
];
export const stageIndex = (id) => STAGES.findIndex((s) => s.id === id);

// The customer timeline groups related states while the CRM keeps the operational stages.
export const PORTAL_STEPS = [
  { ids: ['submitted'] },
  { ids: ['in_review', 'clarification'], label: 'Review and questions' },
  { ids: ['quote_issued'], label: 'Estimate issued', homeLabel: 'Your estimate is ready' },
  { ids: ['accepted'] },
  { ids: ['survey', 'drawings'], label: 'Survey and drawings' },
  { ids: ['production'] },
  { ids: ['delivery', 'installation'], label: 'Delivery or installation' },
  { ids: ['handover', 'completed'], label: 'Handover and completion' },
];

export const DOC_KINDS = {
  client_upload: 'Your upload', quote: 'Estimate', drawing: 'Shop drawing', survey: 'Survey',
  certificate: 'Certificate / DoP', om_manual: 'O&M manual', other: 'Document',
};
export const SYSTEMS = { 'lift-slide': 'Lift & slide', sliding: 'Slim sliding', bifold: 'Bi-fold', hinged: 'French / entrance', windows: 'Windows', facades: 'Curtain walling', rooflights: 'Roof lantern / rooflight' };
export const MATERIALS = { alu: 'Aluminium', timber: 'Timber', pvc: 'PVC', alutimber: 'Timber-aluminium' };

// ---------- formatting ----------
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ESC[c]);
// Making a formatter costs a hundred times more than using one, and a list of emails needs a thousand dates.
const formats = new Map();
const say = (d, opts) => { if (Number.isNaN(+d)) return String(d); const k = Object.keys(opts).filter((x) => opts[x]).join(); if (!formats.has(k)) formats.set(k, new Intl.DateTimeFormat(locale, opts)); return formats.get(k).format(d); };
const localDate = (value) => new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T12:00:00` : value);
export function dateFromInput(input, time = '17:00:00') {
  if (input.validity.badInput || (input.value && !/^(?:19\d{2}|[2-9]\d{3})-\d{2}-\d{2}$/.test(input.value))) {
    throw new Error('Enter a complete date with a four-digit year.');
  }
  return input.value ? new Date(`${input.value}T${time}`).toISOString() : null;
}
export const fmtDate = (iso, withTime = false) => {
  if (!iso) return '—';
  const d = localDate(iso);
  const opts = { day: 'numeric', month: 'short', year: d.getFullYear() !== new Date().getFullYear() ? 'numeric' : undefined };
  if (withTime) Object.assign(opts, { hour: '2-digit', minute: '2-digit' });
  return say(d, opts);
};
export const fmtDay = (iso) => (iso ? say(localDate(iso), { weekday: 'short', day: 'numeric', month: 'short' }) : '—');
export const ago = (iso) => {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return tr('just now');
  if (s < 3600) return tr('{n} min ago', { n: Math.floor(s / 60) });
  if (s < 86400) return tr('{n} h ago', { n: Math.floor(s / 3600) });
  if (s < 86400 * 7) return tr('{n} d ago', { n: Math.floor(s / 86400) });
  return fmtDate(iso);
};
export const fmtGBP = (n) => `£${Math.round(n).toLocaleString('en-GB')}`;
// Only recorded rates apply to historical documents. A missing rate means the saved amount is the total.
export const documentTotal = (amount, rate) => Math.round(Number(amount) * (100 + (Number(rate) || 0))) / 100;
export const fmtMoney = (n) => (n == null || n === '' ? '—' : `£${Number(n).toLocaleString('en-GB', { maximumFractionDigits: 0 })}`);
export const fmtSize = (b) => (b == null ? '' : b > 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1e3))} KB`);

export const addWorkingDays = (from, days) => {
  const d = new Date(from);
  let left = days;
  while (left > 0) { d.setDate(d.getDate() + 1); if (d.getDay() !== 0 && d.getDay() !== 6) left--; }
  return d.toISOString();
};
// One of the project's owners (0076): the account manager or the second person who assigned themselves.
export const looksAfter = (p, uid) => !!p && !!uid && (p.assignee_id === uid || (p.owners || []).some((o) => o.id === uid));
export const isOverdue = (p) => p.due_at && stage(p.stage).court === 'us' && new Date(p.due_at) < new Date();

// ---------- opening estimate (same assumptions as the public sizing tool) ----------
const PANELS = { '2A': 2, '3T': 3, '4C': 4, '6C': 6 };
const GLASS_MM = { d: 12, dl: 14.8, t: 16, tl: 18.8 };
export const estimatePanel = ({ width_mm: W, height_mm: H, config, glazing }) => {
  const n = PANELS[config]; const t = GLASS_MM[glazing];
  if (!n || !t || !W || !H) return null;
  const sashW = (W - 140 + (n - 1) * 70) / n;
  const kg = (Math.max(sashW - 140, 0) * Math.max(H - 150 - 140, 0) / 1e6) * t * 2.5 * 1.15;
  return { sashW: Math.round(sashW), kg: Math.round(kg / 5) * 5, over: kg > 400 || sashW > 3300 };
};

// ---------- tiny UI helpers ----------
export const $ = (s, el = document) => el.querySelector(s);
export const $$ = (s, el = document) => [...el.querySelectorAll(s)];
// UX audit 27.11.2026: tone 'error' stays until closed (role alert); undo adds "Undo" for a few seconds.
// It stands in the CRM from the start: a screen reader announces only what changes in a place it already knows (round 4).
if (document.body?.classList.contains('crm')) { const t = document.createElement('div'); t.className = 'toast'; t.setAttribute('role', 'status'); document.body.append(t); }
export const toast = (msg, { tone = '', undo = null, undoText = '' } = {}) => {
  let t = $('.toast');
  if (!t) { t = document.createElement('div'); document.body.append(t); }
  t.className = `toast${tone ? ` tone-${tone}` : ''}`;
  t.setAttribute('role', tone === 'error' ? 'alert' : 'status');
  // An error without words still says something (BP-R4-32).
  const text = document.createElement('span'); text.textContent = msg || tr('Something went wrong. Please try again.'); t.replaceChildren(text);
  const hide = () => t.classList.remove('is-on');
  if (undo) { const b = document.createElement('button'); b.type = 'button'; b.className = 'toast-btn'; b.textContent = undoText || tr('Undo'); b.addEventListener('click', () => { hide(); undo(); }); t.append(b); }
  if (tone === 'error') { const x = document.createElement('button'); x.type = 'button'; x.className = 'toast-btn toast-x'; x.innerHTML = '<svg class="ico" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>'; x.setAttribute('aria-label', tr('Close')); x.addEventListener('click', hide); t.append(x); }
  requestAnimationFrame(() => t.classList.add('is-on'));
  t.classList.add('is-on');
  // It waits while the pointer or the keyboard is on it: Undo does not go from under the hand.
  const wait = (ms) => { clearTimeout(t._h); if (tone !== 'error') t._h = setTimeout(hide, ms); };
  t.onpointerenter = t.onfocusin = () => clearTimeout(t._h); t.onpointerleave = t.onfocusout = () => wait(4000);
  wait(undo ? 10500 : 3200);
};
// A file field in the page's language (BP-R4-60): the browser's "Choose Files / No file chosen" is hidden.
document.addEventListener('change', (e) => { const i = e.target; if (!(i instanceof HTMLInputElement) || i.type !== 'file') return; const out = i.closest('.file-pick')?.querySelector('[data-file-names]'); if (out) out.textContent = i.files.length ? [...i.files].map((f) => f.name).join(', ') : tr('No file chosen'); });
// Wait for durable storage to confirm removal before telling the user that it succeeded.
export const softDelete = async (el, msg, run, restore = null) => {
  if (el?.dataset.deleting) return;
  if (el) {
    el.dataset.deleting = 'true';
    el.inert = true;
    el.setAttribute('aria-busy', 'true');
  }
  try {
    await run();
    if (el) el.hidden = true;
    const undo = restore && (async () => {
      try {
        await restore();
        if (el) el.hidden = false;
        toast(tr('Undone.'), { tone: 'ok' });
      } catch (err) { toast(tr(err.message), { tone: 'error' }); }
    });
    toast(msg, { undo });
  } catch (err) {
    toast(tr(err.message), { tone: 'error' });
  } finally {
    if (el) {
      delete el.dataset.deleting;
      el.inert = false;
      el.removeAttribute('aria-busy');
    }
  }
};
export const stageBadge = (id, audience = 'trade') => {
  const s = stage(id);
  return `<span class="badge badge-${s.court} st-${stageTone(s.id)}">${esc(stageLabel(id, audience))}</span>`;
};
export const tracker = (id) => {
  const i = stageIndex(id);
  const cur = i < 0 ? -1 : MILESTONES.findIndex((m) => stageIndex(m.until) >= i);
  const done = id === 'completed' || id === 'closed'; // a closed project shows its road as walked (BP-K-35)
  return `<ol class="tracker" aria-label="${tr('Order progress')}">${MILESTONES.map((m, j) => `<li class="${done || j < cur ? 'is-done' : j === cur ? 'is-current' : ''}" ${j === cur && !done ? 'aria-current="step"' : ''}><span class="tracker-dot" aria-hidden="true"></span><span>${tr(m.label)}</span></li>`).join('')}</ol>`;
};
export const courtLabel = (id, viewer = 'client') => {
  const c = stage(id).court;
  if (c === 'none') return '';
  if (viewer !== 'staff') return tr(c === 'you' ? 'Waiting on you' : 'With Brick & Pane');
  return tr(c === 'you' ? 'Waiting on client' : 'With us');
};
export const progressBar = (id, client = false) => {
  const count = client ? PORTAL_STEPS.length : STAGES.length;
  const i = client ? PORTAL_STEPS.findIndex((step) => step.ids.includes(id)) : stageIndex(id);
  if (client && i < 0) return '';
  const pct = i < 0 ? 0 : Math.round(((i + 1) / count) * 100);
  return `<div class="progress" role="img" aria-label="${tr('Stage {i} of {n}', { i: i + 1, n: count })}"><span class="st-${stageTone(id)}" style="width:${pct}%"></span></div>`;
};

// ---------- project team & decision rights ----------
export const MEMBER_ROLES = { owner: 'Owner', architect: 'Architect', client: 'Client', contractor: 'Contractor', engineer: 'Engineer' };

// The client decides by phone, by email or with a signed contract, and the team records it (0092, decide.js).
export const DECISION_LABELS = {
  quote: { doneYes: 'Accepted', doneNo: 'Changes requested' },
  default: { doneYes: 'Approved', doneNo: 'Changes requested' },
};
export const decisionLabels = (kind) => DECISION_LABELS[kind] || DECISION_LABELS.default;
export const CHANGE_STATUS = { proposed: 'Awaiting decision', approved: 'Approved', rejected: 'Rejected', withdrawn: 'Withdrawn' };

// What the import of 25.11.2026 wrote says only which old CRM a row came from: shown to nobody, and kept in the row.
const IMPORTED = /^(?:From HubSpot (?:deal|company) \d+ \(import [\d.]+\)\.?|Quote sent \(from HubSpot\)\.)\s*/;
export const noImport = (text) => String(text || '').replace(IMPORTED, '');
export const keepImport = (was, text) => { const mark = String(was || '').match(IMPORTED)?.[0].trim(); return mark ? [mark, text].filter(Boolean).join('\n') : text; };
