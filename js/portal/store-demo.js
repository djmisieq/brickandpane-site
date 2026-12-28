// Demo store: same API as the Supabase store, kept in localStorage.
// Mirrors the database triggers (timeline, notifications) so the demo behaves like production.
// Open the client portal and the staff CRM in two tabs: changes appear live in both.
import { stage, MEMBER_ROLES } from './core.js';
import { netOf } from './cost-net.js';
import { demoFile } from './demo-files.js';
import { demoStates, demoKnown, demoOnProject, demoSpam, demoMailStats, dueAfter } from './demo-queue.js';

const KEY = 'bp-portal-demo-v5'; // v5: a second staff member and the stage playbook (projects audit 26.11.2026)
const SESSION = 'bp-portal-demo-session';
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : `id-${Date.now()}-${Math.random().toString(16).slice(2)}`);
const now = () => new Date().toISOString();
const daysAhead = (d, h = 9) => { const x = new Date(); x.setDate(x.getDate() + d); x.setHours(h, 0, 0, 0); return x.toISOString(); };
const daysAgo = (d, h = 10) => { const x = new Date(); x.setDate(x.getDate() - d); x.setHours(h, 15, 0, 0); return x.toISOString(); };

const listeners = new Set();
const emit = () => listeners.forEach((cb) => cb());
addEventListener('storage', (e) => { if (e.key === KEY) emit(); });

let mem = null; // fallback when storage is unavailable
const load = () => {
  try { const raw = localStorage.getItem(KEY); if (raw) return JSON.parse(raw); } catch { if (mem) return mem; }
  const s = seed(); save(s); return s;
};
const quiet = (s) => { mem = s; try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* memory only */ } }; // kept without redrawing this page
const save = (s) => { mem = s; try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* memory only */ } emit(); };
// Quotes from the CRM's quote builder: their own key and no emit(), so typing a quote never redraws other tabs.
const QKEY = 'bp-portal-demo-quotes';
let qmem = null;
const qload = () => { try { const raw = localStorage.getItem(QKEY); if (raw) return JSON.parse(raw); } catch { if (qmem) return qmem; } return qmem || { quotes: [], firm: {} }; };
const qsave = (d) => { qmem = d; try { localStorage.setItem(QKEY, JSON.stringify(d)); } catch { /* memory only */ } };
// Session is per tab, so one tab can be the architect and another the staff CRM.
let memSession = null;
const sessionId = () => { try { return sessionStorage.getItem(SESSION); } catch { return memSession; } };
const setSession = (id) => { try { id ? sessionStorage.setItem(SESSION, id) : sessionStorage.removeItem(SESSION); } catch { memSession = id; } emit(); };

function seed() {
  const anna = { id: 'u-anna', email: 'anna@example-studio.co.uk', full_name: 'Anna Clarke', company: 'Example Studio (demo)', phone: '', role: 'client', account_type: 'architect', notify_email: true, notify_digest: false };
  const ravi = { id: 'u-ravi', email: 'ravi@example-homes.co.uk', full_name: 'Ravi Patel', company: 'Example Homes (demo)', phone: '', role: 'client', account_type: 'developer', notify_email: true, notify_digest: false };
  const sam = { id: 'u-sam', email: 'sam@example.com', full_name: 'Sam Taylor', company: '', phone: '', role: 'client', account_type: 'homeowner', notify_email: true, notify_digest: false };
  const tom = { id: 'u-tom', email: 'tom@brickandpane.co.uk', full_name: 'Tom Reid', company: 'Brick & Pane', phone: '', role: 'staff', notify_email: true, notify_digest: false };
  const kate = { id: 'u-kate', email: 'kate@brickandpane.co.uk', full_name: 'Kate Nowak', company: 'Brick & Pane', phone: '', role: 'staff', notify_email: true, notify_digest: false };
  const s = { users: [anna, ravi, sam, tom, kate], projects: [], members: [], openings: [], events: [], documents: [], approvals: [], messages: [], notifications: [], internal: {}, changes: [], payments: [], invites: [], requests: [] };
  s.requests.push({ id: uid(), ref: 'BP-261018-3F2A', created_at: daysAgo(0, 8), status: 'new', lang: 'en', role: 'homeowner', name: 'Jo Bennett', email: 'jo@example.com', phone: '', company: '', topic: 'quote', systems: ['sliding'], material: ['alu'], location: 'Walthamstow, E17', riba_stage: '', building: '', units: '', start: '3–6 months', opening_width_mm: null, opening_height_mm: null, openings: [{ ref: 'D01', system: 'sliding', material: 'alu', width_mm: 3600, height_mm: 2200, qty: 1, note: '3 panels' }, { ref: 'W01', system: 'windows', material: '', width_mm: 1200, height_mm: 1400, qty: 2, note: 'Side return' }], message: 'Kitchen extension, would like a 3-panel slider to the garden.', files: [], files_link: null, consent_at: daysAgo(0, 8), project_id: null, staff_note: '' });

  const mk = (p, owner, history, extra = {}) => {
    const id = uid();
    const created = history[0][1];
    const last = history[history.length - 1];
    s.projects.push({ id, ref: `BP-2026-${String(s.projects.length + 1).padStart(4, '0')}`, owner_id: owner.id, assignee_id: tom.id, stage: last[0], stage_changed_at: last[1], created_at: created, updated_at: last[1], next_step: '', due_at: null, riba_stage: '', building_type: '', systems: ['lift-slide'], start_window: '', brief: '', ...p });
    s.members.push({ project_id: id, user_id: owner.id, role: 'owner' });
    s.internal[id] = { value_gbp: extra.value ?? null, probability: extra.prob ?? null, notes: extra.notes ?? '' };
    let prev = null;
    history.forEach(([to, at, note, visible = true]) => { s.events.push({ id: uid(), project_id: id, from_stage: prev, to_stage: to, note, visible_to_client: visible, actor_id: prev ? tom.id : owner.id, created_at: at }); prev = to; });
    return id;
  };

  const p1 = mk({ name: 'Hartley Road rear extension', location: 'Hackney, E5', riba_stage: '4 Technical design', building_type: 'Extension to an existing house', start_window: '3–6 months', brief: 'Full-width lift & slide to the garden, flush threshold, triple glazing.', next_step: 'Review the quotation and accept it, or ask for changes.' }, anna, [
    ['submitted', daysAgo(9), 'Project received.'],
    ['in_review', daysAgo(9, 14), 'Review started.'],
    ['clarification', daysAgo(8), 'Two questions on the threshold and the steel beam. See Messages.'],
    ['in_review', daysAgo(6), 'Thanks for the answers. Pricing now.'],
    ['quote_issued', daysAgo(4), 'Quotation Q1 is in Documents.'],
  ], { value: 23900, prob: 60, notes: 'Architect keen; client comparing with one other supplier. Follow up Friday.' });
  s.openings.push(
    { id: uid(), project_id: p1, ref: 'D01', system: 'lift-slide', width_mm: 5600, height_mm: 2700, config: '4C', glazing: 't', qty: 1, notes: 'Flush threshold to garden' },
    { id: uid(), project_id: p1, ref: 'W01', system: 'windows', width_mm: 1200, height_mm: 1400, config: '', glazing: 't', qty: 2, notes: 'Side return, tilt-turn' },
  );
  s.documents.push(
    { id: uid(), project_id: p1, kind: 'client_upload', title: 'Hartley Rd — GA plans & elevations.pdf', version: '', size_bytes: 4200000, visible_to_client: true, approval: 'none', uploaded_by: anna.id, created_at: daysAgo(9) },
    { id: uid(), project_id: p1, kind: 'client_upload', title: 'Hartley Rd — specification notes.docx', version: '', size_bytes: 2475, visible_to_client: true, approval: 'none', uploaded_by: anna.id, created_at: daysAgo(8) },
    { id: uid(), project_id: p1, kind: 'quote', amount: 23900, title: 'Quotation Q1 — Hartley Road', version: 'Q1', size_bytes: 380000, visible_to_client: true, approval: 'pending', uploaded_by: tom.id, created_at: daysAgo(4) },
  );
  s.messages.push(
    { id: uid(), project_id: p1, author_id: tom.id, body: 'Hi Anna, two questions before we price.\n1) Is the slab recess for a flush threshold possible, or should we allow a 15 mm upstand?\n2) Can your engineer design the beam to a 3 mm live-load deflection at the head?', internal: false, created_at: daysAgo(8) },
    { id: uid(), project_id: p1, author_id: anna.id, body: '1) Flush, the slab is being recast anyway. 2) Yes, engineer confirms 3 mm is achievable with a 254 UC.', internal: false, created_at: daysAgo(7) },
    { id: uid(), project_id: p1, author_id: tom.id, body: 'Perfect, thank you. Quotation to follow.', internal: false, created_at: daysAgo(6) },
  );

  const p2 = mk({ name: 'Mews house, corner glazing', location: 'Belsize Park, NW3', riba_stage: '5 Manufacturing & construction', building_type: 'New-build house', start_window: 'Within 3 months', brief: 'Post-free corner lift & slide, pocket on one side.', next_step: 'Approve shop drawings Rev A, or request changes.' }, anna, [
    ['submitted', daysAgo(40)], ['in_review', daysAgo(39)], ['quote_issued', daysAgo(35), 'Quotation Q2 issued.'],
    ['accepted', daysAgo(28), 'Order confirmed. Thank you.'], ['survey', daysAgo(20), 'Survey booked for Tuesday 9:00.'], ['drawings', daysAgo(2), 'Shop drawings Rev A are ready for your approval.'],
  ], { value: 33800, prob: 100 });
  s.openings.push({ id: uid(), project_id: p2, ref: 'D01', system: 'lift-slide', width_mm: 4200, height_mm: 2900, config: '2A', glazing: 't', qty: 2, notes: 'Corner, no post' });
  s.documents.push(
    { id: uid(), project_id: p2, kind: 'quote', amount: 33800, title: 'Quotation Q2 — accepted', version: 'Q2', size_bytes: 350000, visible_to_client: true, approval: 'approved', uploaded_by: tom.id, created_at: daysAgo(35) },
    { id: uid(), project_id: p2, kind: 'survey', title: 'Site survey report', version: '', size_bytes: 2100000, visible_to_client: true, approval: 'none', uploaded_by: tom.id, created_at: daysAgo(18) },
    { id: uid(), project_id: p2, kind: 'drawing', title: 'Shop drawings — corner slider', version: 'Rev A', size_bytes: 5200000, visible_to_client: true, approval: 'pending', uploaded_by: tom.id, created_at: daysAgo(2) },
  );

  const p3 = mk({ name: 'Garden room, Dulwich', location: 'SE21', riba_stage: '2 Concept', building_type: 'Extension to an existing house', start_window: '6–12 months', brief: 'Budget check for a 3-panel slider.', next_step: 'We’ll confirm receipt.' }, anna, [['submitted', daysAgo(0, 9), 'Project received.']], {});
  s.openings.push({ id: uid(), project_id: p3, ref: 'D01', system: 'lift-slide', width_mm: 4000, height_mm: 2400, config: '3T', glazing: 'd', qty: 1, notes: '' });

  const p4 = mk({ name: 'Northfield Terrace — 8 houses', location: 'Ealing, W13', riba_stage: '', building_type: 'New-build houses (8)', start_window: '6–12 months', brief: 'Rear sliders and windows for 8 houses. Budget needed for appraisal.', next_step: 'Quotation to follow.', due_at: daysAgo(1, 17) }, ravi, [['submitted', daysAgo(4)], ['in_review', daysAgo(3), 'Reviewing the schedule.']], { value: 86000, prob: 30 });
  s.openings.push({ id: uid(), project_id: p4, ref: 'Type A rear', system: 'lift-slide', width_mm: 3600, height_mm: 2400, config: '2A', glazing: 'd', qty: 8, notes: '' });

  const p5 = mk({ name: 'Kitchen extension doors', location: 'Walthamstow, E17', building_type: 'Extension to an existing house', start_window: 'Within 3 months', brief: 'Four-panel lift & slide to the garden.', next_step: 'We will confirm the delivery date.' }, sam, [
    ['submitted', daysAgo(46), 'Request received.'], ['in_review', daysAgo(45)], ['quote_issued', daysAgo(43), 'Your quote is in Documents.'],
    ['accepted', daysAgo(38), 'Thank you for your order.'], ['survey', daysAgo(33), 'Survey on Thursday at 10:00.'], ['drawings', daysAgo(27), 'Final drawings ready to approve.'],
    ['production', daysAgo(20), 'Approved — your doors are now being made.'],
  ], { value: 19400, prob: 100 });
  s.openings.push({ id: uid(), project_id: p5, ref: 'D01', system: 'lift-slide', width_mm: 4800, height_mm: 2400, config: '4C', glazing: 'd', qty: 1, notes: 'Flush threshold' });
  s.documents.push(
    { id: uid(), project_id: p5, kind: 'quote', amount: 19400, title: 'Quote — kitchen extension doors', version: 'Q1', size_bytes: 310000, visible_to_client: true, approval: 'approved', uploaded_by: tom.id, created_at: daysAgo(43) },
    { id: uid(), project_id: p5, kind: 'drawing', title: 'Final drawings', version: 'Rev A', size_bytes: 2400000, visible_to_client: true, approval: 'approved', uploaded_by: tom.id, created_at: daysAgo(27) },
  );
  s.changes.push(
    { id: uid(), project_id: p2, title: 'Handle finish: satin anodised → matt black', description: 'Client prefers black handles to match the kitchen. Same hardware range, finish only.', impact: 'No change to U-value, security or weather classes. Cost: no change. Programme: no change.', status: 'proposed', raised_by: tom.id, created_at: daysAgo(1), decided_by: null, decided_at: null, comment: '' },
    { id: uid(), project_id: p5, title: 'Glass: add laminated inner pane', description: 'Homeowner asked for extra security on the garden side.', impact: 'U-value unchanged. Security improved. Cost in the revised quotation. Programme: no change.', status: 'approved', raised_by: sam.id, created_at: daysAgo(35), decided_by: sam.id, decided_at: daysAgo(34), comment: 'Yes please.' },
  );
  const pp = s.projects.find((x) => x.id === p5); pp.delivery_at = daysAhead(12); pp.install_at = daysAhead(13);
  s.payments.push(
    { id: uid(), project_id: p5, label: 'Deposit', amount: 6984, due_date: daysAgo(38), paid_at: daysAgo(37) },
    { id: uid(), project_id: p5, label: 'On delivery', amount: 13968, due_date: daysAhead(12), paid_at: null },
    { id: uid(), project_id: p5, label: 'On completion', amount: 2328, due_date: daysAhead(14), paid_at: null },
  );
  const n = (u, p, type, title, body, at, read = false) => s.notifications.push({ id: uid(), user_id: u, project_id: p, type, title, body, created_at: at, read_at: read ? at : null });
  n(anna.id, p2, 'approval_request', 'Approval needed: Shop drawings — corner slider', 'Mews house, corner glazing', daysAgo(2));
  n(anna.id, p1, 'approval_request', 'Approval needed: Quotation Q1 — Hartley Road', 'Hartley Road rear extension', daysAgo(4), true);
  n(tom.id, p3, 'new_project', 'New project: Garden room, Dulwich', 'SE21', daysAgo(0, 9));
  // UX audit 27.11.2026 (B12): a delivery today and a survey tomorrow, so Today and the calendar show something.
  const day = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
  s.bookings = [
    { id: uid(), project_id: p5, kind: 'delivery', starts_on: day(0), ends_on: day(0), crew_company_id: null, staff_id: tom.id, note: 'Morning slot, parking bay booked', created_by: tom.id, created_at: daysAgo(3) },
    { id: uid(), project_id: p3, kind: 'survey', starts_on: day(1), ends_on: day(1), crew_company_id: null, staff_id: tom.id, note: '', created_by: tom.id, created_at: daysAgo(1) },
  ];
  return s;
}

// ---------- trigger mirrors ----------
// crm_log (migration 0049): who changed which link or key fact.
const log = (s, project_id, entity, entity_id, field, old_val, new_val) => { s.crmLog ||= []; s.crmLog.push({ id: s.crmLog.length + 1, project_id, entity, entity_id, field, old_val: old_val == null ? null : String(old_val), new_val: new_val == null ? null : String(new_val), actor_id: sessionId(), created_at: now() }); };
const note = (s, user_id, project_id, type, title, body = '') => s.notifications.push({ id: uid(), user_id, project_id, type, title, body, created_at: now(), read_at: null });
// The stage playbook (migration 0050), the same starting list.
const PLAYBOOK = [['in_review', 'Check the drawings and the openings; list the questions for the client', 'task', 1], ['quote_issued', 'Follow up the quotation', 'call', 5], ['accepted', 'Book the survey with the client', 'call', 1], ['accepted', 'Send the deposit invoice', 'task', 1], ['survey', 'Enter the measured sizes and photos', 'task', 1], ['drawings', 'Send the shop drawings for approval', 'task', 2], ['production', 'Place the order with the supplier', 'task', 1], ['production', 'Enter the supplier’s confirmation and production date', 'task', 3], ['delivery', 'Confirm transport, access and unloading', 'call', 1], ['delivery', 'Book the fitting crew', 'task', 1], ['installation', 'Handover: openings checked, photos taken', 'visit', 0], ['handover', 'Send the O&M manual, warranty and final invoice', 'task', 2], ['completed', 'Aftercare call', 'call', 30]];
// The starting checklists of migration 0058, by stage and task.
const CHECKLISTS = {
  'survey|Enter the measured sizes and photos': ['Every opening measured: width, height, diagonals', 'Photos of each opening, inside and out', 'Lintel and structural opening checked', 'Delivery route and access measured', 'Parking and unloading noted', 'Electrics and services near the openings noted'],
  'delivery|Confirm transport, access and unloading': ['Delivery date and time confirmed with the client', 'Lifting plan for heavy panels', 'Parking or a permit arranged', 'Storage on site agreed', 'Glass and frames checked on arrival'],
  'installation|Handover: openings checked, photos taken': ['Every sash opens, closes and locks', 'Drainage and seals checked', 'Glass checked for scratches and labels removed', 'Photos of every opening fitted', 'Site cleaned, packaging removed', 'Client shown how to use and clean', 'Handover record signed'],
  'handover|Send the O&M manual, warranty and final invoice': ['O&M manual uploaded to Documents', 'Declarations of performance uploaded', 'Warranty sent', 'Final invoice sent'],
};
// The automation rules of migrations 0051 and 0091, with the same defaults.
const RULES = [['enquiry_unanswered', 1], ['client_silent', 7], ['chase_date', 0], ['booking_confirm', 1], ['payment_late', 3], ['order_unconfirmed', 3], ['order_late', 1]]; // the last two: 0091
const rules = (s) => { s.rules ||= []; RULES.forEach(([id, days]) => { if (!s.rules.some((r) => r.id === id)) s.rules.push({ id, days, active: true }); }); return s.rules; };
const playbook = (s) => { if (!s.playbook) s.playbook = PLAYBOOK.map(([to_stage, title, kind, offset_days], i) => ({ id: `pb-${i + 1}`, to_stage, title, kind, offset_days, sort: i, active: true })); return s.playbook; };
const addWorkdays = (n) => { const d = new Date(); let left = Math.max(n, 0); while (left > 0) { d.setDate(d.getDate() + 1); if (d.getDay() % 6) left--; } while (!(d.getDay() % 6)) d.setDate(d.getDate() + 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const taskFor = (s, t) => { // on_task_assigned: a task given to someone else tells them
  if (t.assignee_id && t.assignee_id !== sessionId() && !t.done_at) { const p = s.projects.find((x) => x.id === t.project_id); note(s, t.assignee_id, t.project_id, 'task', `Task for you: ${t.title}`, p ? `${p.ref} · ${p.name}` : ''); }
};
const notifyMembers = (s, pid, type, title, body) => s.members.filter((m) => m.project_id === pid)
  .forEach((m) => s.notifications.push({ id: uid(), user_id: m.user_id, project_id: pid, type, title, body, created_at: now(), read_at: null }));
// Both owners of a project, the account manager first (migration 0076).
const ownerIds = (s, p) => [...new Set([p.assignee_id, s.additionalProjectOwners?.[p.id]])].filter((id) => s.users.some((u) => u.id === id && u.role === 'staff'));
const notifyStaff = (s, pid, type, title, body) => {
  const p = s.projects.find((x) => x.id === pid);
  const targets = p?.assignee_id ? ownerIds(s, p) : s.users.filter((u) => u.role === 'staff').map((u) => u.id);
  targets.forEach((u) => s.notifications.push({ id: uid(), user_id: u, project_id: pid, type, title, body, created_at: now(), read_at: null }));
};

const me = (s) => s.users.find((u) => u.id === sessionId()) || null;
const canSee = (s, u, pid) => u && s.projects.some((p) => p.id === pid) && (u.role === 'staff' || s.members.some((m) => m.project_id === pid && m.user_id === u.id));
const need = (s) => { const u = me(s); if (!u) throw new Error('Please sign in.'); return u; };
// Demo mail, added on first use so older saved demo data gets it too.
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const DEMO_ATTS = {
  'mail-1': [{ name: 'threshold-detail.pdf', type: 'application/pdf', size: 6400000, part: '2', enc: 'base64', path: null }],
  'mail-3': [{ name: 'Okna-offer-114.pdf', type: 'application/pdf', size: 1840000, part: '2', enc: 'base64', path: null }, { name: 'frame-section.jpg', type: 'image/jpeg', size: 620000, part: '3', enc: 'base64', path: null }],
};
// The thread of a mail, as public.mail_thread_key() (0059): subject without Re:/Fwd: and the other side.
const threadKey = (m) => `${String(m.subject || '').replace(/^\s*((re|fw|fwd|aw|odp|pd|wg)\s*(\[\d+\])?\s*:\s*)+/i, '').replace(/\s+/g, ' ').toLowerCase().trim()}|${String((m.direction === 'out' ? (m.to_addrs || [])[0] : m.from_addr) || '').toLowerCase()}`;
function demoMail(s) {
  s.mailQueueFrom ||= new Date().toISOString(); // our emails before the queue count as full answers (0078)
  // Attachments stay in the mailbox (0059): they carry their MIME section, and opening one makes a demo file.
  if (s.mail) { s.mailContacts ||= []; s.mail.forEach((m) => { if (DEMO_ATTS[m.id] && !(m.attachments || []).some((a) => a.part)) m.attachments = DEMO_ATTS[m.id]; }); if (s.mailSpam) demoSpam(s); return; }
  const anna = s.users.find((u) => u.id === 'u-anna')?.email || 'anna@example-studio.co.uk';
  const at = (h) => new Date(Date.now() - h * 3600e3).toISOString();
  const m = (id, direction, from_addr, from_name, to, subject, body, h, attachments = []) => ({ id, account: direction === 'out' ? 'kate@brickandpane.co.uk' : 'contact@brickandpane.co.uk', folder: direction === 'out' ? 'Sent' : 'INBOX', direction, from_addr, from_name, to_addrs: to, cc_addrs: [], subject, sent_at: at(h), body_text: body, attachments, too_large: false, message_id: id + '@demo', in_reply_to: null, dismissed: false, project_id: null });
  s.mail = [
    m('mail-1', 'in', anna, 'Anna Clarke', ['contact@brickandpane.co.uk'], 'Hartley Road: threshold detail', 'Hi Kate,\n\nCould the threshold be flush with the new patio? Drawing attached.\n\nAnna', 30, DEMO_ATTS['mail-1']),
    m('mail-2', 'out', 'kate@brickandpane.co.uk', 'Kate', [anna], 'Re: Hartley Road: threshold detail', 'Hi Anna,\n\nYes: a flush threshold with a drainage channel. We will add it to the quotation.\n\nKate', 26),
    m('mail-3', 'in', 'jan@okna-demo.pl', 'Jan (Okna demo)', ['contact@brickandpane.co.uk'], 'Offer for frames', 'Dear Sir,\n\nplease find our offer attached.', 5, DEMO_ATTS['mail-3']),
  ];
  s.mail.find((x) => x.id === 'mail-3').fresh = true; // came after the team's last look: unread (0061)
  s.mailContacts = [];
}
// An email of ours to somebody other than the project's client, about this order (order_mail_fits, 0091).
const demoClient = (s, pid, a) => [...s.members.filter((m) => m.project_id === pid).map((m) => s.users.find((u) => u.id === m.user_id && u.role !== 'staff')?.email), ...s.invites.filter((i) => i.project_id === pid).map((i) => i.email), ...(s.requests || []).filter((r) => r.project_id === pid).map((r) => r.email)].some((x) => x && x.toLowerCase() === a.toLowerCase());
const orderMailFits = (s, c, m) => {
  const to = [...(m.to_addrs || []), ...(m.cc_addrs || [])].map((a) => a.toLowerCase()).filter((a) => !/@brickandpane\.co\.uk$/.test(a)), co = (s.companies || []).find((x) => x.id === c.company_id);
  const theirs = [co?.email, ...(s.people || []).filter((p) => co && p.company_id === co.id).map((p) => p.email)].map((x) => String(x || '').toLowerCase()).filter(Boolean);
  return m.direction === 'out' && !m.dismissed && !!c.po_number && to.some((a) => !demoClient(s, c.project_id, a)) && (m.project_id === c.project_id || m.subject.toLowerCase().includes(c.po_number.toLowerCase()) || to.some((a) => theirs.includes(a)));
};
const needStaff = (s) => { const u = need(s); if (u.role !== 'staff') throw new Error('Staff only.'); return u; };
const UNCLEAR = 'The mail server did not confirm, so this email may already have gone. Check the Sent folder in Zimbra before you send it again.';
export const store = {
  mode: 'demo',
  onChange(cb) { listeners.add(cb); return () => listeners.delete(cb); },

  async getUser() { return me(load()); },
  async demoLogin(role) { const s = load(); const type = { homeowner: 'homeowner', developer: 'developer' }[role] || 'architect';
    const u = role === 'staff' ? s.users.find((x) => x.role === 'staff') : s.users.find((x) => x.role === 'client' && x.account_type === type); setSession(u.id); },
  async signIn(email) {
    const s = load(); const u = s.users.find((x) => x.email.toLowerCase() === email.trim().toLowerCase());
    if (!u) throw new Error('No demo account with that email. Create one, or use a demo account.');
    setSession(u.id);
  },
  async signUp({ email, full_name, company, account_type = 'architect' }) {
    const s = load();
    if (s.users.some((x) => x.email.toLowerCase() === email.toLowerCase())) throw new Error('An account with that email already exists.');
    const u = { id: uid(), email, full_name, company, phone: '', role: 'client', account_type, notify_email: true, notify_digest: false };
    s.users.push(u);
    s.invites.filter((i) => i.email === email.toLowerCase()).forEach((i) => s.members.push({ project_id: i.project_id, user_id: u.id, role: i.role }));
    s.invites = s.invites.filter((i) => i.email !== email.toLowerCase());
    save(s); setSession(u.id);
    return { needsConfirmation: false };
  },
  async authProviders() { return []; },
  async sendMagicLink() { throw new Error('Magic links are not available in demo mode.'); },
  async signOut() { setSession(null); },
  async setPassword() { need(load()); },
  async resetDemo() { try { localStorage.removeItem(KEY); localStorage.removeItem(QKEY); } catch { /* ignore */ } mem = null; qmem = null; load(); emit(); },

  async setNotifyNewProjects(on) { const s = load(); const u = need(s); u.notify_new_projects = !!on; save(s); },
  async updateProfile(patch) {
    const s = load(); const u = need(s);
    const { role, id, email, ...safe } = patch; void role; void id; void email;
    Object.assign(s.users.find((x) => x.id === u.id), safe); save(s);
  },

  async myEnquiries() {
    const u = me(load());
    if (u?.account_type !== 'homeowner') return [];
    return [{ id: 'demo-enquiry', ref: 'BP-261013-7A3C', created_at: new Date(Date.now() - 3 * 864e5).toISOString(), status: 'replied', topic: 'quote', systems: ['lift-slide'], project_id: null }];
  },
  async listQuotes() { needStaff(load()); return [...qload().quotes].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)); },
  async saveQuote(q) {
    needStaff(load()); const d = qload(); const i = d.quotes.findIndex((x) => x.id === q.id);
    if (i < 0) d.quotes.push(q); else d.quotes[i] = q;
    if (q.projectId) { d.meta ||= {}; d.meta[q.id] = { status: 'draft', status_source: null, ...(d.meta[q.id] || {}), id: q.id, project_id: q.projectId }; }
    qsave(d);
  },
  async saveEstimateMedia(quoteId, file, type) {
    needStaff(load());
    const { mediaRequest } = await import('./demo-estimate-media.js');
    const path = `${quoteId}/${uid()}.${type === 'image/png' ? 'png' : 'jpg'}`;
    await mediaRequest('readwrite', (images) => images.put(new Blob([file], { type }), path));
    return path;
  },
  async estimateMediaBlob(path) {
    needStaff(load());
    const { mediaRequest } = await import('./demo-estimate-media.js');
    const image = await mediaRequest('readonly', (images) => images.get(path));
    if (!image) throw new Error('Image not found.');
    return image;
  },
  async deleteQuote(id) { needStaff(load()); const d = qload(); d.quotes = d.quotes.filter((x) => x.id !== id); qsave(d); },
  async getQuoteSettings() { needStaff(load()); return qload().firm || {}; },
  async saveQuoteSettings(firm) { needStaff(load()); const d = qload(); d.firm = firm; qsave(d); },
  // Sends are kept in this browser (no PDF stored).
  async quoteLog() { needStaff(load()); const d = qload(); return { meta: Object.values(d.meta || {}), sends: [...(d.sends || [])].reverse() }; },
  async setQuoteStatus(id, status) { needStaff(load()); const d = qload(); d.meta ||= {}; d.meta[id] = { ...(d.meta[id] || { id }), status, status_source: 'crm' }; qsave(d); },
  async sendQuote({ quoteId, projectId = null, reference, revision, kind, total, vatRate, file, sentOn, snapshot }) {
    needStaff(load()); const d = qload(); d.sends ||= []; d.meta ||= {};
    const row = { id: uid(), quote_id: quoteId, project_id: projectId, reference, revision, kind, total, vat_rate: vatRate, pdf_path: '', pdf_name: file.name, snapshot, sent_on: sentOn, created_at: now() };
    d.sends.push(row);
    const m = d.meta[quoteId] || { id: quoteId };
    d.meta[quoteId] = { ...m, project_id: projectId ?? m.project_id ?? null, status: ['accepted', 'declined'].includes(m.status) ? m.status : 'sent', status_source: ['accepted', 'declined'].includes(m.status) ? m.status_source : 'crm' };
    qsave(d);
    return row;
  },
  async quotePdfUrl() { return null; },
  // Costs in demo mode: kept with the projects in this browser, no PDF stored;
  // the sale behind the margin is the Commercial value (the live order is in project_margin, migration 0031).
  async listCosts(pid) { const s = load(); needStaff(s); return (s.costs || []).filter((c) => c.project_id === pid).sort((a, b) => b.created_at.localeCompare(a.created_at)); },
  async projectMargin(pid) {
    const s = load(); needStaff(s);
    const acc = (s.costs || []).filter((c) => c.project_id === pid && c.status === 'accepted');
    const cost = Math.round(acc.reduce((n, c) => n + netOf(c), 0) * 100) / 100;
    const sale = s.internal[pid]?.value_gbp ?? null;
    return { sale_gbp: sale, sale_source: sale == null ? null : 'value', sale_refs: null, cost_gbp: cost, accepted: acc.length,
      margin_gbp: sale == null ? null : Math.round((sale - cost) * 100) / 100, margin_pct: sale ? Math.round((sale - cost) / sale * 1000) / 10 : null };
  },
  async addCost(pid, { supplier, reference = '', category, amount, quoted_on = null, valid_until = null, note = '', file = null, status = 'received', ...more }) {
    const s = load(); needStaff(s); s.costs ||= []; // more: the comparison fields of 0039
    const { vat_in_pct = 0, delivery_gbp = 0, lead_days = null, variant = '', requested_on = null } = more;
    s.costs.push({ id: uid(), project_id: pid, supplier, reference, category, amount: +amount, currency: 'GBP', fx_to_gbp: 1, status, quoted_on, valid_until, pdf_path: null, pdf_name: file?.name || '', note, ...more, vat_in_pct, delivery_gbp, lead_days, variant, requested_on, created_at: now() });
    save(s);
  },
  async updateCost(id, pid, { file = null, ...fields }) {
    const s = load(); needStaff(s); const c = (s.costs || []).find((x) => x.id === id);
    if (c) { Object.assign(c, fields, { amount: +fields.amount }, file ? { pdf_name: file.name } : {}); save(s); }
  },
  async moveCost(id, pid) { const s = load(); needStaff(s); const c = (s.costs || []).find((x) => x.id === id); if (c && c.project_id !== pid) { log(s, pid, 'supplier_quote', id, 'project_id', c.project_id, pid); log(s, c.project_id, 'supplier_quote', id, 'project_id', c.project_id, pid); c.project_id = pid; save(s); } },
  async setCostStatus(id, status) { const s = load(); needStaff(s); const c = (s.costs || []).find((x) => x.id === id); if (c) { c.status = status; save(s); } },
  async placeOrder(id) {
    const s = load(); needStaff(s); const c = (s.costs || []).find((x) => x.id === id); if (!c) throw new Error('Supplier quote not found.');
    if (c.po_number) return c.po_number;
    if (c.status !== 'accepted') throw new Error('Accept the supplier quote before ordering.');
    s.poSeq = (s.poSeq || 0) + 1; c.po_number = `PO-${new Date().getFullYear()}-${String(s.poSeq).padStart(4, '0')}`; c.ordered_at = now(); c.ordered_by = sessionId();
    log(s, c.project_id, 'supplier_quote', id, 'po_number', null, c.po_number); save(s); return c.po_number;
  },
  async updateCostOrder(id, patch = {}) {
    const s = load(); needStaff(s); const c = (s.costs || []).find((x) => x.id === id); if (!c) return;
    ['confirmed_on', 'eta', 'sent_on', 'shipped_on', 'delivered_on'].forEach((k) => { if (!(k in patch)) return; const v = patch[k] || null; if ((c[k] || null) !== v) log(s, c.project_id, 'supplier_quote', id, k, c[k], v); c[k] = v; });
    save(s);
  },
  async listOrders() { const s = load(); needStaff(s); return (s.costs || []).filter((c) => c.po_number).map((c) => ({ ...c, project: s.projects.find((p) => p.id === c.project_id) })).sort((a, b) => String(b.ordered_at).localeCompare(String(a.ordered_at))); },
  // The email an order went with (0091), as order_mails(), order_mail_options() and order_mail_set() do it.
  async orderMails(ids) {
    const s = load(); needStaff(s); demoMail(s); const st = demoStates(s);
    return (s.costs || []).filter((c) => ids.includes(c.id)).map((c) => ({ c, m: s.mail.find((x) => x.id === c.order_mail_id) })).filter((x) => x.m).map(({ c, m }) => {
      const ins = s.mail.filter((x) => x.direction === 'in' && !x.dismissed && x.sent_at > m.sent_at && st.get(x.id)?.thread_id === st.get(m.id)?.thread_id && !demoClient(s, c.project_id, x.from_addr) && !/(^|[._-])(no-?reply|mailer-daemon|postmaster)/i.test(x.from_addr));
      return { order_id: c.id, mail_id: m.id, sent_at: m.sent_at, replied_at: ins.map((x) => x.sent_at).sort().pop() || null, bounced: false, readable: true };
    });
  },
  async orderMailOptions(id) {
    const s = load(); needStaff(s); demoMail(s); const c = (s.costs || []).find((x) => x.id === id); if (!c) return [];
    const has = (m) => m.subject.toLowerCase().includes(c.po_number.toLowerCase());
    return s.mail.filter((m) => orderMailFits(s, c, m)).sort((a, b) => has(b) - has(a) || b.sent_at.localeCompare(a.sent_at)).slice(0, 30).map(({ id: mid, sent_at, to_addrs, subject }) => ({ id: mid, sent_at, to_addrs, subject }));
  },
  async setOrderMail(id, mailId) {
    const s = load(); needStaff(s); demoMail(s); const c = (s.costs || []).find((x) => x.id === id), m = s.mail.find((x) => x.id === (mailId || c?.order_mail_id));
    if (!c?.po_number) throw new Error('That order is not there.');
    if (mailId && !(m && orderMailFits(s, c, m))) throw new Error('Choose an email we sent about this order.');
    if (mailId) c.sent_on = m.sent_at.slice(0, 10); else if (m && c.sent_on === m.sent_at.slice(0, 10)) c.sent_on = null;
    c.order_mail_id = mailId || null; save(s);
  },
  async orderEmailed(id, messageId) {
    const s = load(); needStaff(s); const c = (s.costs || []).find((x) => x.id === id), m = (s.mail || []).find((x) => x.message_id === messageId && x.folder === 'CRM');
    if (!m) throw new Error('Choose an email we sent about this order.');
    if (!c?.po_number) throw new Error('That order is not there.');
    c.order_mail_id = m.id; c.sent_on = m.sent_at.slice(0, 10); save(s);
  },
  async ordersOfMail(ids) { const s = load(); needStaff(s); return (s.costs || []).filter((c) => c.po_number && ids.includes(c.order_mail_id)); },
  async mailStats(days = 30) { const list = await store.listMail(), s = load(); return demoMailStats(s, list, days); },
  async stageOf(pid) { return load().projects.find((p) => p.id === pid)?.stage || null; },
  async listPayments(pid) { const s = load(); return (s.payments || []).filter((x) => x.project_id === pid); },
  async paymentsMismatch() { return []; },
  async deleteCost(id) { const s = load(); needStaff(s); s.costs = (s.costs || []).filter((x) => x.id !== id); save(s); },
  async costPdfUrl() { return null; },
  // Tasks in demo mode: kept with the projects in this browser (live order in migration 0042).
  async listTasks({ projectId = null, requestId = null, open = false } = {}) {
    const s = load(); needStaff(s);
    return (s.tasks || []).filter((t) => (!projectId || t.project_id === projectId) && (!requestId || t.request_id === requestId) && (!open || !t.done_at))
      .sort((a, b) => (!!a.done_at - !!b.done_at) || String(a.due_on || '9999').localeCompare(String(b.due_on || '9999')) || b.created_at.localeCompare(a.created_at));
  },
  async addTask({ title, kind = 'task', note: text = '', due_on = null, assignee_id = null, project_id = null, request_id = null, done = false }) {
    const s = load(); needStaff(s); s.tasks ||= []; const me = needStaff(s).id;
    const t = { id: uid(), title, kind, note: text, due_on, assignee_id, project_id, request_id, done_at: done ? now() : null, done_by: done ? me : null, created_by: me, created_at: now(), updated_at: now() };
    s.tasks.push(t); taskFor(s, t);
    save(s); return t.id;
  },
  async updateTask(id, patch) {
    const s = load(); needStaff(s); const t = (s.tasks || []).find((x) => x.id === id); if (!t) throw new Error('It is not there any more: somebody has removed it. Nothing was changed.');
    const before = { ...t };
    ['title', 'note', 'due_on', 'assignee_id', 'project_id', 'request_id'].forEach((k) => { if (k in patch) t[k] = patch[k]; });
    if (t.project_id !== before.project_id) { log(s, t.project_id, 'task', id, 'project_id', before.project_id, t.project_id); if (before.project_id && t.project_id) log(s, before.project_id, 'task', id, 'project_id', before.project_id, t.project_id); }
    if (t.assignee_id !== before.assignee_id) { log(s, t.project_id, 'task', id, 'assignee_id', before.assignee_id, t.assignee_id); taskFor(s, t); }
    t.updated_at = now(); save(s);
  },
  async tickChecklist(id, item, done) {
    const s = load(); const me = needStaff(s).id; const t = (s.tasks || []).find((x) => x.id === id);
    if (!t || !Array.isArray(t.checklist) || !t.checklist[item]) throw new Error('That item is not on the list.');
    Object.assign(t.checklist[item], { done: !!done, by: me, at: now() }); save(s); return t.checklist;
  },
  async listHandovers(pid) { const s = load(); needStaff(s); return (s.handovers || []).filter((h) => h.project_id === pid).sort((a, b) => b.created_at.localeCompare(a.created_at)); },
  async saveHandover(pid, rec) {
    const s = load(); const me = needStaff(s).id; s.handovers ||= [];
    const row = { id: uid(), project_id: pid, checks: rec.checks || [], snags: rec.snags || [], notes: rec.notes || '', signed_name: rec.signed_name || '', signature: rec.signature || null, signed_on: rec.signed_on || null, document_id: null, created_by: me, created_at: now() };
    s.handovers.push(row); log(s, pid, 'handover', row.id, 'added', null, [row.signed_name, row.signed_on].join(' · ')); save(s); return row;
  },
  async setTaskDone(id, done) { const s = load(); needStaff(s); const t = (s.tasks || []).find((x) => x.id === id); if (t) { t.done_at = done ? now() : null; t.done_by = done ? (needStaff(s).id) : null; save(s); } else throw new Error('It is not there any more: somebody has removed it. Nothing was changed.'); },
  // The owner's dashboard in demo mode: the same figures as owner_dashboard (migration 0043), from this browser's data.
  // The server search of the live CRM (0057), over the demo's notes, messages, openings and tasks.
  async search(q) {
    const s = load(); needStaff(s);
    const fold = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ł/g, 'l');
    const words = fold(q).split(/\s+/).filter((w) => w.length >= 2); if (!words.length) return [];
    const hit = (hay) => words.every((w) => fold(hay).includes(w));
    demoMail(s);
    return [
      // as crm_search (0057, 0062): emails, documents and the files of emails too
      ...(s.mail || []).filter((m) => !m.dismissed && hit(`${m.subject} ${m.from_name} ${m.from_addr} ${(m.to_addrs || []).join(' ')} ${m.body_text}`)).map((m) => ({ kind: 'mail', id: m.id, project_id: m.project_id, title: m.subject || '(no subject)', snippet: `${m.from_name} · ${m.from_addr} — ${String(m.body_text || '').slice(0, 400)}`, at: m.sent_at })),
      ...s.documents.filter((x) => hit(`${x.title} ${x.version || ''}`)).map((x) => ({ kind: 'document', id: x.id, project_id: x.project_id, title: x.title, snippet: x.kind, at: x.created_at })),
      ...(s.mail || []).flatMap((m) => (m.attachments || []).filter((a) => hit(a.name)).map((a) => ({ kind: 'attachment', id: m.id, project_id: m.project_id, title: a.name, snippet: `${m.subject} · ${m.from_name}`, at: m.sent_at }))),
      ...s.messages.filter((m) => !m.trashed_at && hit(m.body)).map((m) => ({ kind: 'message', id: m.id, project_id: m.project_id, title: m.internal ? 'Note' : 'Message', snippet: m.body.slice(0, 400), at: m.created_at })),
      ...(s.tasks || []).filter((t) => hit(`${t.title} ${t.note || ''}`)).map((t) => ({ kind: 'task', id: t.id, project_id: t.project_id, title: t.title, snippet: t.note || '', at: t.created_at })),
      ...s.openings.filter((o) => hit(`${o.ref} ${o.system} ${o.notes || ''}`)).map((o) => ({ kind: 'opening', id: o.id, project_id: o.project_id, title: o.ref, snippet: `${o.system} · ${o.width_mm}×${o.height_mm} · ${o.notes || ''}`, at: o.created_at })),
    ].slice(0, 30);
  },
  async stageHistory() { const s = load(); needStaff(s); return s.events.map((e) => ({ project_id: e.project_id, to_stage: e.to_stage, created_at: e.created_at })).sort((a, b) => a.created_at.localeCompare(b.created_at)); },
  async allOrders() { const s = load(); needStaff(s); return (s.costs || []).filter((c) => c.po_number).map((c) => ({ id: c.id, project_id: c.project_id, supplier: c.supplier, po_number: c.po_number, eta: c.eta || null })); },
  async allPayments() { const s = load(); needStaff(s); return (s.payments || []).map((x) => ({ project_id: x.project_id, label: x.label, amount: x.amount, due_date: x.due_date, paid_at: x.paid_at })); },
  async ownerDashboard(days = 90) {
    const s = load(); needStaff(s);
    const since = Date.now() - days * 864e5, t = (x) => new Date(x).getTime(), med = (a) => { if (!a.length) return null; const b = [...a].sort((x, y) => x - y), m = b.length >> 1; return Math.round((b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2) * 10) / 10; };
    const reached = (pid, st) => s.events.filter((e) => e.project_id === pid && e.to_stage === st).map((e) => t(e.created_at)).sort()[0] ?? null;
    const enq = (s.requests || []).filter((r) => t(r.created_at) >= since && r.status !== 'spam');
    const won = s.projects.filter((p) => (reached(p.id, 'accepted') ?? 0) >= since);
    const lost = s.projects.filter((p) => (reached(p.id, 'closed') ?? 0) >= since && reached(p.id, 'accepted') == null);
    const fresh = s.projects.filter((p) => t(p.created_at) >= since);
    const bySrc = {}; fresh.forEach((p) => { const k = s.internal[p.id]?.source || 'unknown'; bySrc[k] = (bySrc[k] || 0) + 1; });
    const lostBy = {}; lost.forEach((p) => { const k = (s.internal[p.id]?.lost_reason || '').trim() || '—'; lostBy[k] = (lostBy[k] || 0) + 1; });
    const quoted = s.projects.map((p) => ({ p, at: reached(p.id, 'quote_issued') })).filter((x) => x.at);
    const pays = s.payments || [], sum = (a) => Math.round(a.reduce((n, x) => n + Number(x.amount), 0) * 100) / 100;
    const months = {}; pays.filter((x) => x.paid_at && t(x.paid_at) >= Date.now() - 183 * 864e5).forEach((x) => { const k = x.paid_at.slice(0, 7); months[k] = (months[k] || 0) + Number(x.amount); });
    const staff = s.users.filter((u) => u.role === 'staff');
    return {
      days, enquiries: enq.length, enquiries_by_source: Object.entries(bySrc).map(([source, n]) => ({ source, n })).sort((a, b) => b.n - a.n),
      projects_new: fresh.length, quoted: quoted.filter((x) => t(x.p.created_at) >= since).length,
      won: won.length, won_value: won.reduce((n, p) => n + (Number(s.internal[p.id]?.value_gbp) || 0), 0),
      lost: lost.length, lost_reasons: Object.entries(lostBy).map(([reason, n]) => ({ reason, n })),
      reply_hours_median: med(enq.filter((r) => r.replied_at).map((r) => (t(r.replied_at) - t(r.created_at)) / 36e5)), replied_known: enq.filter((r) => r.replied_at).length,
      unanswered: (s.requests || []).filter((r) => r.status === 'new').length,
      quote_days_median: med(quoted.filter((x) => x.at >= since).map((x) => (x.at - t(x.p.created_at)) / 864e5)),
      in_play: [], in_play_value: 0, margin: { projects: 0, sale: 0, cost: 0, low: [] },
      paid: sum(pays.filter((x) => x.paid_at && t(x.paid_at) >= since)), due_30: sum(pays.filter((x) => !x.paid_at && x.due_date && t(x.due_date) >= Date.now() && t(x.due_date) < Date.now() + 30 * 864e5)),
      overdue: sum(pays.filter((x) => !x.paid_at && x.due_date && t(x.due_date) < Date.now())),
      paid_by_month: Object.entries(months).sort().map(([month, gbp]) => ({ month, gbp })),
      workload: staff.map((u) => ({ id: u.id, name: u.full_name, projects: s.projects.filter((p) => ownerIds(s, p).includes(u.id) && !['completed', 'closed', 'on_hold'].includes(p.stage)).length, tasks: (s.tasks || []).filter((x) => x.assignee_id === u.id && !x.done_at).length })),
    };
  },
  // Companies and people in demo mode (live: migration 0044).
  async listCompanies() { const s = load(); needStaff(s); return [...(s.companies || [])].sort((a, b) => a.name.localeCompare(b.name)); },
  async listPeople() { const s = load(); needStaff(s); return [...(s.people || [])].sort((a, b) => a.full_name.localeCompare(b.full_name)); },
  async getCompany(id) {
    const s = load(); needStaff(s); const company = (s.companies || []).find((c) => c.id === id) || null;
    const projects = (s.projectCompanies || []).filter((l) => l.company_id === id).map((l) => ({ ...s.projects.find((p) => p.id === l.project_id), role: l.role })).filter((p) => p.id);
    return { company, people: (s.people || []).filter((p) => p.company_id === id), projects, quotes: (s.costs || []).filter((c) => c.company_id === id) };
  },
  async saveCompany({ id = null, ...c }) {
    const s = load(); needStaff(s); s.companies ||= [];
    const key = (x) => `${x.name.trim().toLowerCase()}|${x.kind}`;
    if (s.companies.some((x) => x.id !== id && key(x) === key({ kind: 'other', ...c }))) throw new Error('A company with this name and kind already exists.');
    let row = id && s.companies.find((x) => x.id === id);
    if (row) Object.assign(row, c, { updated_at: now() }); else { row = { id: uid(), kind: 'other', website: '', email: '', phone: '', address: '', notes: '', ...c, created_at: now(), updated_at: now() }; s.companies.push(row); }
    save(s); return row;
  },
  async deleteCompany(id) {
    const s = load(); needStaff(s); s.companies = (s.companies || []).filter((c) => c.id !== id);
    (s.people || []).forEach((p) => { if (p.company_id === id) p.company_id = null; }); s.projectCompanies = (s.projectCompanies || []).filter((l) => l.company_id !== id); save(s);
  },
  async savePerson({ id = null, ...p }) {
    const s = load(); needStaff(s); s.people ||= []; let row = id && s.people.find((x) => x.id === id);
    if (row) Object.assign(row, p); else { row = { id: uid(), job_title: '', email: '', phone: '', notes: '', ...p, created_at: now() }; s.people.push(row); }
    save(s); return row;
  },
  async deletePerson(id) {
    const s = load(); needStaff(s);
    if (!(s.people || []).some((p) => p.id === id)) throw new Error('It is not there any more: somebody has removed it. Nothing was changed.');
    s.people = s.people.filter((p) => p.id !== id);
    s.projectPeople = (s.projectPeople || []).filter((l) => l.person_id !== id);
    (s.mail || []).filter((m) => m.person_id === id).forEach((m) => { m.person_id = null; });
    save(s);
  },
  async projectCompanies(pid) { const s = load(); needStaff(s); return (s.projectCompanies || []).filter((l) => l.project_id === pid).map((l) => ({ role: l.role, company: (s.companies || []).find((c) => c.id === l.company_id) })).filter((x) => x.company); },
  async linkCompany(pid, companyId, role) {
    const s = load(); needStaff(s); s.projectCompanies ||= [];
    if (s.projectCompanies.some((l) => l.project_id === pid && l.company_id === companyId && l.role === role)) throw new Error('This company is already on the project in that role.');
    s.projectCompanies.push({ project_id: pid, company_id: companyId, role, created_at: now() }); log(s, pid, 'company', companyId, 'added', null, role); save(s);
  },
  async unlinkCompany(pid, companyId, role) { const s = load(); needStaff(s); s.projectCompanies = (s.projectCompanies || []).filter((l) => !(l.project_id === pid && l.company_id === companyId && l.role === role)); log(s, pid, 'company', companyId, 'removed', role, null); save(s); },
  async setCompanyRole(pid, companyId, from, to) {
    const s = load(); needStaff(s); const l = (s.projectCompanies || []).find((x) => x.project_id === pid && x.company_id === companyId && x.role === from); if (!l || from === to) return;
    if (s.projectCompanies.some((x) => x.project_id === pid && x.company_id === companyId && x.role === to)) throw new Error('This company is already on the project in that role.');
    l.role = to; log(s, pid, 'company', companyId, 'role', from, to); save(s);
  },
  // People on a project (migration 0049): one of them the main contact.
  async projectPeople(pid) { const s = load(); needStaff(s); return (s.projectPeople || []).filter((l) => l.project_id === pid).map((l) => ({ role: l.role, is_main: l.is_main, person: (s.people || []).find((p) => p.id === l.person_id) })).filter((x) => x.person); },
  async linkPerson(pid, personId, role = 'contact', isMain = false) {
    const s = load(); needStaff(s); s.projectPeople ||= [];
    if (s.projectPeople.some((l) => l.project_id === pid && l.person_id === personId)) throw new Error('This person is already on the project.');
    if (isMain) s.projectPeople.forEach((l) => { if (l.project_id === pid) l.is_main = false; });
    s.projectPeople.push({ project_id: pid, person_id: personId, role, is_main: !!isMain, created_at: now() }); log(s, pid, 'person', personId, 'added', null, role); save(s);
  },
  async updatePersonLink(pid, personId, { role, is_main }) {
    const s = load(); needStaff(s); const l = (s.projectPeople || []).find((x) => x.project_id === pid && x.person_id === personId); if (!l) return;
    if (is_main) s.projectPeople.forEach((x) => { if (x.project_id === pid) x.is_main = false; });
    if (role && role !== l.role) { log(s, pid, 'person', personId, 'role', l.role, role); l.role = role; }
    if (is_main !== undefined) l.is_main = !!is_main; save(s);
  },
  async unlinkPerson(pid, personId) { const s = load(); needStaff(s); const l = (s.projectPeople || []).find((x) => x.project_id === pid && x.person_id === personId); s.projectPeople = (s.projectPeople || []).filter((x) => x !== l); if (l) log(s, pid, 'person', personId, 'removed', l.role, null); save(s); },
  async personProjects(personId) { const s = load(); needStaff(s); return (s.projectPeople || []).filter((l) => l.person_id === personId).map((l) => ({ role: l.role, is_main: l.is_main, project: s.projects.find((p) => p.id === l.project_id) })).filter((x) => x.project); },
  async crmLog({ projectId = null, entity = null, entityId = null } = {}) {
    const s = load(); needStaff(s);
    return (s.crmLog || []).filter((l) => (!projectId || l.project_id === projectId) && (!entity || l.entity === entity) && (!entityId || l.entity_id === entityId))
      .map((l) => ({ ...l, actor: s.users.find((u) => u.id === l.actor_id) })).sort((a, b) => b.id - a.id).slice(0, 300);
  },
  // attach_enquiry (migration 0049): the enquiry joins an existing project; no new project.
  async attachEnquiry(rid, pid) {
    const s = load(); const u = needStaff(s); const r = (s.requests || []).find((x) => x.id === rid);
    if (!r) throw new Error('Enquiry not found.'); if (r.project_id) throw new Error('This enquiry is already on a project.');
    const p = s.projects.find((x) => x.id === pid); if (!p) throw new Error('Project not found.');
    const n = s.openings.filter((o) => o.project_id === pid).length;
    (r.openings || []).forEach((o, i) => s.openings.push({ id: uid(), project_id: pid, ref: o.ref || `E${String(n + i + 1).padStart(2, '0')}`, system: o.system || 'windows', material: ['alu', 'timber', 'pvc', 'alutimber'].includes(o.material) ? o.material : '', width_mm: o.width_mm ?? null, height_mm: o.height_mm ?? null, config: o.config || '', glazing: o.glazing || '', qty: o.qty || 1, notes: o.note || '' }));
    (s.tasks || []).forEach((t) => { if (t.request_id === rid) { t.project_id = pid; t.request_id = null; } });
    if (r.message || r.staff_note) s.messages.push({ id: uid(), project_id: pid, author_id: u.id, body: `Enquiry ${r.ref || ''} added to this project.${r.message ? `\n\n${r.message}` : ''}${r.staff_note ? `\n\nNote: ${r.staff_note}` : ''}`, internal: true, created_at: now() });
    const email = r.email.toLowerCase();
    const isStaff = s.users.some((x) => x.email.toLowerCase() === email && x.role === 'staff');
    const member = s.members.some((m) => m.project_id === pid && s.users.find((x) => x.id === m.user_id)?.email.toLowerCase() === email);
    if (!isStaff && !member && !s.invites.some((i) => i.project_id === pid && i.email === email)) s.invites.push({ id: uid(), project_id: pid, email, role: 'client', invited_by: u.id, created_at: now() });
    log(s, pid, 'enquiry', rid, 'project_id', null, pid);
    Object.assign(r, { status: 'converted', project_id: pid }); save(s); return pid;
  },
  async linkEnquiryContact(rid, companyId, personId) { const s = load(); needStaff(s); const r = (s.requests || []).find((x) => x.id === rid); if (!r) throw new Error('Enquiry not found.'); Object.assign(r, { company_id: companyId, person_id: personId }); save(s); },
  async mergeCompanies(keep, drop) {
    const s = load(); needStaff(s); if (keep === drop) throw new Error('Choose two different companies.');
    const k = (s.companies || []).find((c) => c.id === keep), d = (s.companies || []).find((c) => c.id === drop); if (!k || !d) throw new Error('Company not found.');
    (s.people || []).forEach((p) => { if (p.company_id === drop) p.company_id = keep; });
    (s.costs || []).forEach((c) => { if (c.company_id === drop) c.company_id = keep; });
    (s.requests || []).forEach((r) => { if (r.company_id === drop) r.company_id = keep; });
    s.projectCompanies = (s.projectCompanies || []).map((l) => (l.company_id === drop ? { ...l, company_id: keep } : l)).filter((l, i, a) => a.findIndex((x) => x.project_id === l.project_id && x.company_id === l.company_id && x.role === l.role) === i);
    ['website', 'email', 'phone', 'address'].forEach((f) => { if (!k[f]) k[f] = d[f] || ''; });
    if (d.notes && d.notes !== k.notes) k.notes = [k.notes, d.notes].filter(Boolean).join('\n');
    k.do_not_contact = !!(k.do_not_contact || d.do_not_contact); if (k.source === 'cold' && d.source && d.source !== 'cold') k.source = d.source;
    s.companies = s.companies.filter((c) => c.id !== drop); log(s, null, 'company', keep, 'merged', d.name, k.name); save(s);
  },
  async mergePeople(keep, drop) {
    const s = load(); needStaff(s); if (keep === drop) throw new Error('Choose two different people.');
    const k = (s.people || []).find((p) => p.id === keep), d = (s.people || []).find((p) => p.id === drop); if (!k || !d) throw new Error('Person not found.');
    s.projectPeople = (s.projectPeople || []).map((l) => (l.person_id === drop ? { ...l, person_id: keep } : l)).filter((l, i, a) => a.findIndex((x) => x.project_id === l.project_id && x.person_id === l.person_id) === i);
    (s.requests || []).forEach((r) => { if (r.person_id === drop) r.person_id = keep; });
    ['job_title', 'email', 'phone'].forEach((f) => { if (!k[f]) k[f] = d[f] || ''; }); if (!k.company_id) k.company_id = d.company_id || null;
    k.do_not_contact = !!(k.do_not_contact || d.do_not_contact);
    s.people = s.people.filter((p) => p.id !== drop); log(s, null, 'person', keep, 'merged', d.full_name, k.full_name); save(s);
  },
  // Bookings (migration 0050): surveys, deliveries, fitting and service visits for the calendar.
  async listBookings({ from = null, to = null, projectId = null } = {}) {
    const s = load(); needStaff(s);
    return (s.bookings || []).filter((b) => (!projectId || b.project_id === projectId) && (!from || b.ends_on >= from) && (!to || b.starts_on <= to)).sort((a, b) => a.starts_on.localeCompare(b.starts_on));
  },
  async saveBooking({ id = null, ...b }) {
    const s = load(); needStaff(s); s.bookings ||= [];
    const row = { kind: b.kind || 'install', starts_on: b.starts_on, ends_on: b.ends_on || b.starts_on, crew_company_id: b.crew_company_id || null, staff_id: b.staff_id || null, note: b.note || '' };
    if (!row.starts_on || row.ends_on < row.starts_on) throw new Error('The end date cannot be before the start.');
    const old = id && s.bookings.find((x) => x.id === id); let made = id;
    if (id && !old) throw new Error('It is not there any more: somebody has removed it. Nothing was changed.');
    if (old) { Object.assign(old, row, { updated_at: now() }); log(s, old.project_id, 'booking', id, 'starts_on', null, row.starts_on); }
    else { const nb = { id: uid(), project_id: b.project_id, ...row, created_by: sessionId(), created_at: now() }; s.bookings.push(nb); made = nb.id; log(s, b.project_id, 'booking', nb.id, 'added', null, `${row.kind} · ${row.starts_on}`); }
    save(s); return made;
  },
  async deleteBooking(id) { const s = load(); needStaff(s); const b = (s.bookings || []).find((x) => x.id === id); s.bookings = (s.bookings || []).filter((x) => x.id !== id); if (b) log(s, b.project_id, 'booking', id, 'removed', `${b.kind} · ${b.starts_on}`, null); save(s); },
  async listPlaybook() { const s = load(); needStaff(s); return [...playbook(s)]; }, // read only: saving here would redraw the page
  // Automation rules (migration 0051): the same rules as run_rules(), run here when someone asks.
  async listRules() { const s = load(); needStaff(s); return rules(s).map((r) => ({ ...r })); },
  async saveRule(id, patch) {
    const s = load(); needStaff(s); const r = rules(s).find((x) => x.id === id); if (!r) return;
    if ('days' in patch) { const d = Number(patch.days); if (!Number.isInteger(d) || d < 0 || d > 365) throw new Error('Days must be a whole number from 0 to 365.'); r.days = d; }
    if ('active' in patch) r.active = !!patch.active;
    save(s);
  },
  async ruleRuns() { const s = load(); needStaff(s); return [...(s.ruleRuns || [])]; },
  async runRules() {
    const s = load(); const me = needStaff(s).id; s.tasks ||= []; s.ruleRuns ||= [];
    const on = (id) => rules(s).find((r) => r.id === id && r.active);
    const ago = (iso, d) => iso && Date.now() - new Date(iso).getTime() > d * 864e5;
    const today = new Date().toISOString().slice(0, 10), plus = (d) => new Date(Date.now() + d * 864e5).toISOString().slice(0, 10);
    const done = (rule, obj, cycle = '') => s.ruleRuns.some((x) => x.rule_id === rule && x.object_id === obj && x.cycle === cycle);
    let n = 0;
    const make = (rule, obj, cycle, t) => { const task = { id: uid(), kind: 'task', note: '', due_on: today, assignee_id: null, project_id: null, request_id: null, done_at: null, done_by: null, created_by: null, created_at: now(), updated_at: now(), rule_id: rule, ...t }; s.tasks.push(task); taskFor(s, task); s.ruleRuns.push({ rule_id: rule, object_id: obj, cycle, task_id: task.id, created_at: now() }); n += 1; };
    let r = on('enquiry_unanswered');
    if (r) s.requests.filter((q) => q.status === 'new' && ago(q.created_at, r.days) && !ago(q.created_at, 30) && !done(r.id, q.id)).forEach((q) => make(r.id, q.id, '', { title: `Reply to the enquiry from ${q.name || 'the website'}${q.company ? `, ${q.company}` : ''}`, kind: 'email', request_id: q.id }));
    r = on('client_silent');
    if (r) s.projects.filter((p) => ['clarification', 'quote_issued', 'drawings'].includes(p.stage) && !s.internal[p.id]?.waiting_on && ago(p.stage_changed_at, Math.max(1, r.days)) && !ago(p.stage_changed_at, 60) && !done(r.id, p.id, p.stage_changed_at.slice(0, 10)))
      .forEach((p) => make(r.id, p.id, p.stage_changed_at.slice(0, 10), { title: `Chase the client: no answer for ${r.days} days`, kind: 'call', project_id: p.id, assignee_id: p.assignee_id }));
    r = on('chase_date');
    if (r) s.projects.filter((p) => { const i = s.internal[p.id]; return i?.waiting_on && i.chase_on && i.chase_on <= today && !['completed', 'closed', 'on_hold'].includes(p.stage) && !done(r.id, p.id, i.chase_on); })
      .forEach((p) => { const i = s.internal[p.id]; make(r.id, p.id, i.chase_on, { title: `Chase ${({ client: 'the client', supplier: 'the supplier' })[i.waiting_on] || 'them'}`, kind: 'call', due_on: i.chase_on, project_id: p.id, assignee_id: p.assignee_id }); });
    r = on('booking_confirm');
    if (r) (s.bookings || []).filter((b) => ['survey', 'delivery', 'install'].includes(b.kind) && b.starts_on >= today && b.starts_on <= plus(r.days) && !done(r.id, b.id, b.starts_on))
      .forEach((b) => { const p = s.projects.find((x) => x.id === b.project_id); make(r.id, b.id, b.starts_on, { title: `Confirm the ${b.kind === 'install' ? 'fitting' : b.kind} on ${b.starts_on} with the client and the crew`, kind: 'call', project_id: b.project_id, assignee_id: b.staff_id || p?.assignee_id || null }); });
    r = on('payment_late');
    if (r) (s.payments || []).filter((y) => !y.paid_at && y.due_date && ago(y.due_date, r.days) && !ago(y.due_date, 60) && !done(r.id, y.id))
      .forEach((y) => { const p = s.projects.find((x) => x.id === y.project_id); make(r.id, y.id, '', { title: `Payment reminder: ${y.label}`, kind: 'email', project_id: y.project_id, assignee_id: p?.assignee_id || null }); });
    // Orders (0091): not confirmed in time, unless the email queue already says it; late by the promised day.
    const orders = (s.costs || []).filter((c) => c.po_number && c.status === 'accepted' && !c.delivered_on).map((c) => ({ c, p: s.projects.find((x) => x.id === c.project_id) })).filter(({ p }) => p && !p.archived_at && !p.is_test && !/\(test\)/i.test(p.name) && !['completed', 'closed', 'on_hold'].includes(p.stage));
    r = on('order_unconfirmed');
    if (r) { demoMail(s); const st = demoStates(s); orders.filter(({ c }) => c.sent_on && !c.confirmed_on && !c.shipped_on && !done(r.id, c.id)).forEach(({ c, p }) => {
      const m = s.mail.find((x) => x.id === c.order_mail_id), q = m && st.get(m.id), at = [m?.sent_at || `${c.sent_on}T00:00:00.000Z`, q?.ball === 'supplier' ? q.ball_since : ''].sort().pop();
      if (q?.ball !== 'us' && dueAfter(at, Math.max(1, r.days)) <= now()) make(r.id, c.id, '', { title: `Chase the supplier: order ${c.po_number} not confirmed (${c.supplier})`, kind: 'call', project_id: p.id, assignee_id: p.assignee_id || null });
    }); }
    r = on('order_late');
    if (r) { const d = Math.max(1, r.days); orders.filter(({ c }) => c.eta && c.eta <= plus(-d) && c.eta > plus(-d - 14) && !done(r.id, c.id)).forEach(({ c, p }) => make(r.id, c.id, '', { title: `Order ${c.po_number} is late: ask ${c.supplier} for a delivery date`, kind: 'call', project_id: p.id, assignee_id: p.assignee_id || null })); }
    if (n) save(s);
    return n;
  },
  async savePlaybook({ id = null, ...b }) { const s = load(); needStaff(s); const list = playbook(s); const row = id && list.find((x) => x.id === id); if (row) Object.assign(row, b); else list.push({ id: uid(), kind: 'task', offset_days: 1, sort: list.length, active: true, ...b }); save(s); },
  async deletePlaybook(id) { const s = load(); needStaff(s); s.playbook = playbook(s).filter((x) => x.id !== id); save(s); },
  async deleteTask(id) { const s = load(); needStaff(s); s.tasks = (s.tasks || []).filter((x) => x.id !== id); save(s); },
  // Mail in demo mode: a few made-up mails, matched to projects the way mail_list does it (migration 0035).
  async listMail({ pid = null, unassigned = false } = {}) {
    const s = load(); needStaff(s); demoMail(s);
    if (s.mailBroken) throw new Error('We can’t reach the portal right now. Check your connection and try again.');
    const addrs = (m) => [m.from_addr, ...m.to_addrs, ...m.cc_addrs].map((a) => a.toLowerCase());
    const known = [
      ...s.members.map((mb) => ({ addr: s.users.find((u) => u.id === mb.user_id && u.role !== 'staff')?.email, pid: mb.project_id })),
      ...s.invites.map((i) => ({ addr: i.email, pid: i.project_id })),
      ...(s.requests || []).filter((r) => r.project_id).map((r) => ({ addr: r.email, pid: r.project_id })),
      ...s.mailContacts.filter((c) => c.project_id).map((c) => ({ addr: c.match, pid: c.project_id })),
    ].filter((k) => k.addr).map((k) => ({ ...k, addr: k.addr.toLowerCase() }));
    const words = s.mailKeywords || [];
    // The team inbox (0061): who has read each email; the seeded mails count as read (they came before 0061).
    const me = sessionId(); s.mailReads ||= {};
    const team = (m) => ({ readers: s.mailReads[m.id] || [], unread: m.direction === 'in' && !!m.fresh && !(s.mailReads[m.id] || []).includes(me) });
    const states = demoStates(s);
    return s.mail.map((m) => ({ ...m, ...team(m), queue: states.get(m.id), thread_id: states.get(m.id).thread_id, projects: m.project_id ? [m.project_id] : m.auto_off ? [] : [...new Set([...known.filter((k) => addrs(m).some((a) => a === k.addr || (k.addr.startsWith('@') && a.endsWith(k.addr)))).map((k) => k.pid), ...words.filter((w) => m.subject.toLowerCase().includes(w.keyword.toLowerCase())).map((w) => w.project_id)])] }))
      .filter((m) => (!pid || m.projects.includes(pid)) && (!unassigned || (!m.projects.length && !m.dismissed)))
      .sort((a, b) => b.sent_at.localeCompare(a.sent_at));
  },
  // Sending in demo mode: nothing leaves the browser; the mail is filed on the project like a sent one, with its
  // attachments as references (as mail-send keeps them, migration 0059).
  async sendMail({ from, to, cc = '', subject, text, reply_to = null, forward_of = null, project_id = null, attachments = [], full_reply = null, confirm, known = [], check_reply = false, send_anyway = false, send_id = null }) {
    const s = load(); const u = needStaff(s); demoMail(s);
    // Mirrors mail-send (0085): the same press again never sends twice; "mailUnclear" is a mail server that does not confirm.
    if (send_id && (s.mailSent || []).includes(send_id)) return { result: 'sent', repeated: true };
    if (send_id && (s.mailSends || []).includes(send_id)) throw Object.assign(new Error(UNCLEAR), { unclear: true });
    if (s.mailUnclear) { s.mailUnclear = false; s.mailSends = [...(s.mailSends || []), send_id]; save(s); throw Object.assign(new Error(UNCLEAR), { unclear: true }); }
    if (confirm !== true) throw new Error('Tick that you checked the recipients and the text.');
    // Mirrors mail_reply_check() (0084).
    if (reply_to && check_reply && !send_anyway) {
      const st = demoStates(s), tid = st.get(reply_to)?.thread_id, ms = s.mail.filter((x) => x.id === reply_to || (tid && st.get(x.id)?.thread_id === tid)), it = s.mail.find((x) => x.id === reply_to);
      const writing = (await store.listMailReplying()).filter((r) => ms.some((x) => x.id === r.thread_key)).map((r) => r.name);
      const ans = ms.filter((x) => x.direction === 'out' && !known.includes(x.id) && x.id !== reply_to && x.sent_at > it.sent_at && [...(x.to_addrs || []), ...(x.cc_addrs || [])].some((a) => a.toLowerCase() === it.from_addr.toLowerCase())).sort((a, b) => b.sent_at.localeCompare(a.sent_at))[0];
      if (writing.length || ans) return { conflict: { writing, answered: ans ? { name: ans.from_name || ans.from_addr, at: ans.sent_at } : null } };
    }
    const list = (v) => (Array.isArray(v) ? v : String(v || '').split(/[,;\s]+/)).map((x) => String(x).trim()).filter(Boolean);
    if (attachments.length > 10) throw new Error('Up to 10 attachments.');
    const kept = attachments.map((r) => {
      if (r?.kind === 'mail') { const a = s.mail.find((x) => x.id === r.message_id)?.attachments?.[r.index]; if (!a) throw new Error('An attachment could not be found.'); return { kind: 'mail', message_id: r.message_id, index: r.index, name: a.name, type: a.type, size: a.size }; }
      if (r?.kind === 'doc') { const d = s.documents.find((x) => x.id === r.document_id); if (!d) throw new Error('An attachment could not be found.'); return { kind: 'doc', document_id: d.id, name: `${d.title}.pdf`, type: 'application/pdf', size: d.size_bytes || 1200 }; }
      throw new Error('An attachment could not be found.');
    });
    if (kept.reduce((n, a) => n + (a.size || 0), 0) > 10 * 1024 * 1024) throw new Error('Attachments over 10 MB together: OVH guarantees delivery only up to 10 MB. Send fewer files or a link.');
    const message_id = `<${uid()}@brickandpane.co.uk>`;
    const orig = reply_to && s.mail.find((x) => x.id === reply_to);
    s.mail.unshift({ id: uid(), send_id, approved_by: u.id, account: from, folder: 'CRM', direction: 'out', from_addr: from, from_name: u.full_name, to_addrs: list(to), cc_addrs: list(cc), subject, body_text: text, sent_at: now(), attachments: kept, project_id, message_id, in_reply_to: orig?.message_id || null, forward_of, full_reply, too_large: false, dismissed: false });
    if (send_id) (s.mailSent ||= []).push(send_id);
    save(s);
    // Mirrors crm_private.offer_went() (0083): an email with a quotation in force moves the project to "Quote issued".
    const outs = [...list(to), ...list(cc)].filter((a) => !/@brickandpane\.co\.uk$/i.test(a) && !s.mailContacts.some((c) => c.kind === 'supplier' && (c.match === a.toLowerCase() || (c.match.startsWith('@') && a.toLowerCase().endsWith(c.match)))));
    const offer = outs.length && s.documents.find((d) => d.kind === 'quote' && Number(d.amount) > 0 && !d.superseded_at && kept.some((k) => k.document_id === d.id));
    const pr = offer && s.projects.find((p) => p.id === offer.project_id);
    if (pr && ['submitted', 'in_review', 'clarification'].includes(pr.stage)) await store.setStage(pr.id, 'quote_issued', { note: 'Quotation is in Documents.', visible: offer.visible_to_client, next_step: 'Review the quotation and accept it, or ask for changes.' });
    return { result: 'sent', message_id, appended_to: 'Sent' };
  },
  // Opening an attachment in demo mode: a small PDF or Word file made in the browser (nothing is stored).
  async mailAttachment(messageId, index, depth = 0) {
    const s = load(); needStaff(s); demoMail(s);
    const a = s.mail.find((x) => x.id === messageId)?.attachments?.[index];
    if (!a) throw new Error('That attachment is not on this email.');
    if (a.kind === 'mail' && depth < 3) return store.mailAttachment(a.message_id, a.index, depth + 1);
    if (a.kind === 'doc') return store.documentBlob(a.document_id);
    return demoFile(a);
  },
  async documentBlob(documentId) {
    const s = load(); const u = need(s);
    const d = s.documents.find((x) => x.id === documentId);
    if (!d || !canSee(s, u, d.project_id) || (u.role !== 'staff' && !d.visible_to_client)) throw new Error('That document has no file.');
    return demoFile({ name: `${d.title}.pdf`, type: 'application/pdf' });
  },
  // Mail by mailbox, folder and thread, as mail_folders / mail_threads / mail_thread do it (0059).
  async mailFolders() {
    const s = load(); needStaff(s); demoMail(s);
    const out = new Map();
    (await store.mailAccounts()).forEach((a) => ['INBOX', 'Sent', 'CRM'].forEach((f) => out.set(`${a.address}|${f}`, { account: a.address, folder: f, n: 0, last_at: null })));
    s.mail.filter((m) => !m.dismissed).forEach((m) => { const k = `${m.account}|${m.folder}`; const r = out.get(k) || { account: m.account, folder: m.folder, n: 0, last_at: null }; r.n += 1; if (!r.last_at || m.sent_at > r.last_at) r.last_at = m.sent_at; out.set(k, r); });
    return [...out.values()];
  },
  async mailThreads({ account = null, folder = null, q = null, before = null, limit = 50 } = {}) {
    const s = load(); needStaff(s); demoMail(s);
    const words = String(q || '').toLowerCase().split(/\s+/).filter(Boolean);
    const all = s.mail.filter((m) => !m.dismissed).map((m) => ({ ...m, k: threadKey(m) }));
    const hit = new Set(all.filter((m) => (!account || m.account === account) && (!folder || m.folder === folder)
      && words.every((w) => [m.subject, m.from_name, m.from_addr, ...(m.to_addrs || []), ...(m.cc_addrs || []), m.body_text].join(' ').toLowerCase().includes(w))).map((m) => m.k));
    const groups = new Map();
    all.filter((m) => hit.has(m.k)).forEach((m) => groups.set(m.k, [...(groups.get(m.k) || []), m]));
    return [...groups.entries()].map(([k, ms]) => {
      ms.sort((a, b) => b.sent_at.localeCompare(a.sent_at)); const l = ms[0];
      return { thread_key: k, subject: l.subject, last_at: l.sent_at, n: ms.length, last_id: l.id, last_direction: l.direction, last_from_addr: l.from_addr, last_from_name: l.from_name,
        snippet: String(l.body_text || '').replace(/\s+/g, ' ').trim().slice(0, 200), attachments_n: ms.reduce((n, m) => n + (m.attachments || []).length, 0),
        waiting: l.direction === 'in' && !l.handled_at, accounts: [...new Set(ms.map((m) => m.account))], folders: [...new Set(ms.map((m) => m.folder))], message_ids: ms.map((m) => m.id) };
    }).filter((t) => !before || t.last_at < before).sort((a, b) => b.last_at.localeCompare(a.last_at)).slice(0, Math.min(Math.max(limit || 50, 1), 200));
  },
  async mailThread(threadKeyOrMessageId) {
    const s = load(); needStaff(s); demoMail(s);
    const one = s.mail.find((m) => m.id === threadKeyOrMessageId);
    const k = one ? threadKey(one) : threadKeyOrMessageId;
    return s.mail.filter((m) => threadKey(m) === k).map((m) => ({ ...m, manual_project: m.project_id || null, handled_at: m.handled_at || null, thread_key: k })).sort((a, b) => a.sent_at.localeCompare(b.sent_at));
  },
  async clientHandover(docId) { const s = load(); const h = (s.handovers || []).filter((x) => x.document_id === docId).pop(); return h ? { id: h.id, client_decision: h.client_decision || null, client_note: h.client_note || null, client_decided_at: h.client_decided_at || null, ...(me(s)?.role === 'staff' ? { agreed_by: h.agreed_by, agreed_how: h.agreed_how, agreed_on: h.agreed_on } : {}) } : null; },
  // Mirrors client_untold() (0092): the client's notices of 14 days with no email of ours to them after.
  async clientUntold() {
    const s = load(); needStaff(s); const out = [];
    s.notifications.filter((n) => ['stage', 'document', 'approval_request', 'message', 'change'].includes(n.type) && Date.now() - Date.parse(n.created_at) < 14 * 864e5).forEach((n) => {
      const u = s.users.find((x) => x.id === n.user_id), p = s.projects.find((x) => x.id === n.project_id);
      if (!u || u.role === 'staff' || !p || p.archived_at || !s.members.some((m) => m.project_id === p.id && m.user_id === u.id)) return;
      if (n.created_at <= (s.internal[p.id]?.client_told_at || '')) return;
      if ((s.mail || []).some((m) => m.direction === 'out' && m.project_id === p.id && Date.parse(m.sent_at) > Date.parse(n.created_at) - 15 * 6e4 && [...(m.to_addrs || []), ...(m.cc_addrs || [])].some((a) => a.toLowerCase() === u.email.toLowerCase()))) return;
      const same = out.find((x) => x.project_id === p.id && x.kind === n.type && x.title === n.title && x.body === (n.body || ''));
      if (same) { if (!same.to_addrs.includes(u.email)) same.to_addrs.push(u.email); if (n.created_at > same.at) same.at = n.created_at; } else out.push({ project_id: p.id, kind: n.type, title: n.title, body: n.body || '', at: n.created_at, to_addrs: [u.email], who: u.full_name, lang: u.lang || 'en' });
    });
    return out.sort((a, b) => a.at.localeCompare(b.at));
  },
  async clientTold(pid) { const s = load(); needStaff(s); (s.internal[pid] ||= {}).client_told_at = now(); save(s); },
  async setMyMailboxShared(on) { const s = load(); needStaff(s); s.mailShared = !!on; save(s); },
  async myMailBoxes() { const s = load(), my = me(s); return (await store.mailAccounts()).map((a) => a.address).filter((a) => /^contact@/i.test(a) || (my?.email && a.toLowerCase() === my.email.toLowerCase())); },
  async portalWaiting() {
    const s = load(); needStaff(s); const staff = new Set(s.users.filter((u) => u.role === 'staff').map((u) => u.id)), out = [];
    s.projects.filter((p) => !p.archived_at).forEach((p) => {
      const mine = [
        ...s.messages.filter((m) => m.project_id === p.id && !m.internal && !staff.has(m.author_id)).map((m) => ({ kind: 'message', body: m.body, by: m.author_id, at: m.created_at })),
        ...(s.changes || []).filter((c) => c.project_id === p.id && c.status === 'proposed' && !staff.has(c.raised_by)).map((c) => ({ kind: 'change', body: c.title, by: c.raised_by, at: c.created_at })),
        ...s.documents.filter((d) => d.project_id === p.id && d.kind === 'client_upload' && Date.parse(d.created_at) > Date.parse(p.created_at) + 36e5).map((d) => ({ kind: 'file', body: d.title, by: d.uploaded_by, at: d.created_at })),
      ];
      const settled = [s.internal[p.id]?.portal_done_at, ...s.messages.filter((m) => m.project_id === p.id && !m.internal && staff.has(m.author_id)).map((m) => m.created_at), ...(s.mail || []).filter((m) => m.direction === 'out' && m.project_id === p.id && [...(m.to_addrs || []), ...(m.cc_addrs || [])].some((a) => demoClient(s, p.id, a))).map((m) => m.sent_at)].filter(Boolean).sort().pop() || '';
      const open = mine.filter((x) => x.at > settled && Date.now() - Date.parse(x.at) < 60 * 864e5).sort((a, b) => a.at.localeCompare(b.at));
      if (open.length) out.push({ project_id: p.id, kind: open[0].kind, body: open[0].body, who: s.users.find((u) => u.id === open[0].by)?.full_name || 'Client', at: open[0].at, n: open.length, due_at: new Date(Date.parse(open[0].at) + 864e5).toISOString() });
    });
    return out;
  },
  async portalReaders(pid, addrs) {
    const s = load(); needStaff(s); const set = new Set((addrs || []).map((a) => a.toLowerCase())), waiting = (await this.portalWaiting()).some((x) => x.project_id === pid);
    return s.members.filter((m) => m.project_id === pid).map((m) => s.users.find((u) => u.id === m.user_id)).filter((u) => u && u.role !== 'staff' && set.has(u.email.toLowerCase())).map((u) => ({ who: u.full_name || u.email, waiting }));
  },
  async portalDelivery(delivery) {
    const s = load(), u = needStaff(s);
    return s.mail.find((m) => m.send_id === delivery && m.approved_by === u.id && m.direction === 'out');
  },
  async portalAnswer(pid, answer, addrs, delivery, viewers) {
    const s = load();
    if (s.portalCopies?.includes(delivery)) return;
    if ((await this.portalDelivery(delivery))?.project_id !== pid || !(await this.portalReaders(pid, addrs)).length ||
      s.members.filter((m) => m.project_id === pid).map((m) => m.user_id).sort().join() !== [...viewers].sort().join()) throw new Error('Check the project members.');
    await this.addMessage(pid, answer, false);
    const latest = load(); (latest.portalCopies ||= []).push(delivery); save(latest);
  },
  async quotedProjects() { const s = load(); return [...new Set(s.documents.filter((x) => x.kind === 'quote' && x.visible_to_client && !x.superseded_at).map((x) => x.project_id))]; },
  async portalDone(pid) { const s = load(); needStaff(s); (s.internal[pid] ||= {}).portal_done_at = now(); save(s); },
  async recordAcceptance(docId, mailId) {
    const s = load(); const u = needStaff(s); const d = s.documents.find((x) => x.id === docId), m = (s.mail || []).find((x) => x.id === mailId);
    if (!d || d.kind !== 'quote' || d.superseded_at || d.approval !== 'pending') throw new Error('This quotation is not waiting for an answer.');
    if (!m || m.direction !== 'in' || (m.project_id && m.project_id !== d.project_id) ||
      !(demoClient(s, d.project_id, m.from_addr) || (s.mailContacts || []).some((c) => c.kind === 'client' && c.project_id === d.project_id && c.match.toLowerCase() === m.from_addr.toLowerCase()))) throw new Error('Choose the client’s email that accepts it.');
    d.approval = 'approved'; s.approvals.push({ id: uid(), mail_id: mailId, document_id: docId, project_id: d.project_id, decision: 'approved', comment: `Accepted by email on ${m.sent_at.slice(0, 10)} (${m.from_addr})`, on_behalf: false, actor_id: u.id, created_at: now(), agreed_by: m.from_name || m.from_addr, agreed_how: 'email', agreed_on: m.sent_at.slice(0, 10) });
    const pr = s.projects.find((x) => x.id === d.project_id);
    if (['submitted', 'in_review', 'clarification', 'quote_issued'].includes(pr.stage)) { s.events.push({ id: uid(), project_id: pr.id, from_stage: pr.stage, to_stage: 'accepted', note: 'Quotation accepted.', visible_to_client: true, actor_id: null, created_at: now() }); pr.stage = 'accepted'; pr.stage_changed_at = now(); }
    s.tasks ||= []; s.tasks.push({ id: uid(), title: 'Confirm the order with the client', kind: 'call', due_on: null, assignee_id: pr.assignee_id || null, project_id: pr.id, created_at: now(), checklist: [] });
    save(s);
  },
  async mailHealth() { const s = load(); needStaff(s); return s.mailHealth || (await store.mailAccounts()).map((a) => ({ address: a.address, last_ok_at: a.last_run_at, failing: false })); },
  async mailUnfetched() { const s = load(); needStaff(s); return s.mailUnfetched || []; },
  async mailUnfetchedChecked(id) { const s = load(); needStaff(s); s.mailUnfetched = (s.mailUnfetched || []).filter((x) => x.id !== id); save(s); },
  async snoozeMail(tid, until) { const s = load(); const u = needStaff(s); s.mailSnooze ||= {}; if (until) s.mailSnooze[tid] = { until, at: now() }; else delete s.mailSnooze[tid]; (s.mailLog ||= []).unshift({ tid, at: now(), actor: u.full_name, kind: until ? 'snoozed' : 'woken', data: until ? { until } : {} }); save(s); },
  // Mirrors mail_thread_remind() (0089).
  async remindMail(tid, { until = null, days = null } = {}) {
    const s = load(); const u = needStaff(s); demoMail(s); s.mailRemind ||= {}; const d = days ? dueAfter(now(), days) : until;
    if (d && d <= now()) throw new Error('Choose a day in the next 12 months.');
    const st = [...demoStates(s).values()].find((x) => x.thread_id === tid);
    if (d && st?.ball !== 'client' && st?.reason !== 'client_silent') throw new Error('A reminder is for a conversation that waits for the client.');
    if (d) { s.mailRemind[tid] = { until: d, at: now() }; delete (s.mailSnooze || {})[tid]; } else delete s.mailRemind[tid];
    (s.mailLog ||= []).unshift({ tid, at: now(), actor: u.full_name, kind: d ? 'remind' : 'remind_off', data: d ? { until: d } : {} }); save(s); return d;
  },
  async markFullReply(id, on = true) { const s = load(); const u = needStaff(s); demoMail(s); const m = s.mail.find((x) => x.id === id); if (m) { (s.mailLog ||= []).unshift({ tid: demoStates(s).get(id).thread_id, at: now(), actor: u.full_name, kind: 'full_reply', data: { on } }); m.full_reply = on; } save(s); },
  async mailThreadLog(tid) { const s = load(); needStaff(s); return (s.mailLog || []).filter((x) => x.tid === tid); },
  async mailAccounts() { const s = load(), u = needStaff(s), box = (address, mode, personal) => ({ address, mode, last_run_at: now(), last_error: null, personal, mine: personal && u.email.toLowerCase() === address, shared: !personal || !!s.mailShared }); return [box('contact@brickandpane.co.uk', 'all', false), box('kate@brickandpane.co.uk', 'known', true)]; },
  async assignMail(id, project_id) { const s = load(); needStaff(s); demoMail(s); const m = s.mail.find((x) => x.id === id); if (m) { if (m.project_id !== project_id) { log(s, project_id, 'mail', id, 'project_id', m.project_id, project_id); if (m.project_id) log(s, m.project_id, 'mail', id, 'project_id', m.project_id, project_id); } m.project_id = project_id; m.auto_off = false; save(s); } },
  // As in the live store: [{ id, project_id, auto_off }], also the way back for an undo.
  async fileMail(rows) {
    const s = load(); needStaff(s); demoMail(s);
    rows.forEach((r) => { const m = s.mail.find((x) => x.id === r.id), was = m?.project_id || null, to = r.project_id || null; if (!m) return; if (was !== to) [to, was].filter(Boolean).forEach((pid) => log(s, pid, 'mail', r.id, 'project_id', was, to)); m.project_id = to; m.auto_off = !!r.auto_off; });
    save(s);
  },
  async fileMailConversation(mid, pid, prior = null) {
    const s = load(); needStaff(s); demoMail(s);
    const states = demoStates(s), thread = states.get(mid)?.thread_id;
    const members = s.mail.filter((m) => thread && states.get(m.id)?.thread_id === thread && !m.dismissed && !m.spam_at);
    if (!members.some((m) => m.id === mid)) throw new Error('That conversation is not on your list.');
    if (prior) {
      const eligible = new Set(members.filter((m) => (m.project_id || null) === pid && !!m.auto_off === (pid === null)).map((m) => m.id));
      if (!prior.length || prior.some((m) => !eligible.has(m.id))) throw new Error('The conversation changed. Refresh and try again.');
      await store.fileMail(prior);
      return [];
    }
    if (pid && !s.projects.some((p) => p.id === pid && !p.archived_at)) throw new Error('That project is no longer available. Choose another project.');
    const saved = members.map((m) => ({ id: m.id, project_id: m.project_id || null, auto_off: !!m.auto_off }));
    await store.fileMail(saved.map((m) => ({ id: m.id, project_id: pid, auto_off: pid === null })));
    return saved;
  },
  async markMailRead(ids, on = true, { quiet = false } = {}) { const s = load(); const u = needStaff(s); demoMail(s); s.mailReads ||= {}; [].concat(ids).forEach((id) => { const r = new Set(s.mailReads[id] || []); if (on) r.add(u.id); else r.delete(u.id); s.mailReads[id] = [...r]; }); if (quiet) { mem = s; try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* memory only */ } } else save(s); },
  async setMailAssignee(ids, assigneeId, { free = false } = {}) { const s = load(); const u = needStaff(s); demoMail(s); [].concat(ids).forEach((id) => { const m = s.mail.find((x) => x.id === id); if (m && m.assignee_id !== (assigneeId || null) && !(free && m.assignee_id)) { m.assignee_id = assigneeId || null; if (assigneeId && assigneeId !== u.id) note(s, assigneeId, m.project_id, 'mail_assigned', `An email for you to answer: ${m.subject}`, m.from_addr); } }); save(s); },
  async mailReplying(key, on = true) { const s = load(); const u = needStaff(s); s.mailReplying = (s.mailReplying || []).filter((r) => !(r.thread_key === key && r.user_id === u.id)); if (on) s.mailReplying.push({ thread_key: key, user_id: u.id, at: now() }); mem = s; try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* memory only */ } },
  async listMailReplying() { const s = load(); const u = needStaff(s); const since = Date.now() - 3 * 60e3; return (s.mailReplying || []).filter((r) => Date.parse(r.at) >= since && r.user_id !== u.id).map((r) => ({ ...r, name: s.users.find((x) => x.id === r.user_id)?.full_name || '' })); },
  onReplying(cb) { const on = (e) => { if (e.key === KEY) cb(); }; addEventListener('storage', on); return () => removeEventListener('storage', on); },
  async syncMailNow() { const s = load(); needStaff(s); s.mailSyncedAt = now(); save(s); return { saved: 0 }; },
  async unpinMail(ids) { const s = load(); needStaff(s); demoMail(s); [].concat(ids).forEach((id) => { const m = s.mail.find((x) => x.id === id); if (m) { m.project_id = null; m.auto_off = true; } }); save(s); },
  async archiveMail(ids, on = true) { const s = load(); needStaff(s); demoMail(s); [].concat(ids).forEach((id) => { const m = s.mail.find((x) => x.id === id); if (m) m.archived_at = on ? now() : null; }); save(s); },
  async mailSettings() { const s = load(); const u = needStaff(s); return (s.mailSettings || {})[u.id] || { signature: '', templates: [] }; },
  async saveMailSettings(v) { const s = load(); const u = needStaff(s); s.mailSettings ||= {}; s.mailSettings[u.id] = { signature: v.signature || '', templates: v.templates || [] }; save(s); },
  // Mirrors 0090: every email being written; the one draft of 0069 (mailDrafts) is taken over once.
  async listMailDrafts() {
    const s = load(); const u = needStaff(s), old = (s.mailDrafts || {})[u.id]; s.mailDraftItems ||= []; s.mailDraftsMoved ||= {};
    if (old?.touched && s.mailDraftsMoved[u.id] !== JSON.stringify(old)) { s.mailDraftsMoved[u.id] = JSON.stringify(old); s.mailDraftItems.push({ user_id: u.id, id: uid(), data: { send_id: uid(), ...old }, version: uid(), writer: uid(), updated_at: now() }); }
    s.mailDraftItems = s.mailDraftItems.filter((d) => !(s.mailSent || []).includes(d.data.send_id)); quiet(s);
    return s.mailDraftItems.filter((d) => d.user_id === u.id);
  },
  async saveMailDraft({ id, data, version, base = null, writers }) {
    const s = load(); const u = needStaff(s), mine = (s.mailDraftItems ||= []).filter((d) => d.user_id === u.id), cur = mine.find((d) => d.id === id), at = now();
    if (!cur && base) return { gone: true };
    if (!cur && mine.length >= 30) return { full: 30 };
    if (cur && cur.version !== base && !writers.includes(cur.writer)) return { newer: cur };
    s.mailDraftItems = [...s.mailDraftItems.filter((d) => d !== cur), { user_id: u.id, id, data: JSON.parse(JSON.stringify(data)), version, writer: writers[writers.length - 1], updated_at: at }]; quiet(s);
    return { saved: at };
  },
  async removeMailDraft({ id, base = null, writers = [] }) {
    const s = load(); const u = needStaff(s), cur = (s.mailDraftItems ||= []).find((d) => d.user_id === u.id && d.id === id);
    if (cur && cur.version !== base && !writers.includes(cur.writer)) return false;
    s.mailDraftItems = s.mailDraftItems.filter((d) => d !== cur); quiet(s); return true;
  },
  async dismissMail(ids, on = true) { const s = load(); needStaff(s); demoMail(s); [].concat(ids).forEach((id) => { const m = s.mail.find((x) => x.id === id); if (m) m.dismissed = !!on; }); save(s); },
  // Mirrors mail_new_project() (0082) and mail_new_project_one() (0089).
  async projectFromMail(id, name = '', { one = false } = {}) {
    const s = load(); const staff = needStaff(s); demoMail(s);
    const m = s.mail.find((x) => x.id === id), a = m.from_addr.toLowerCase(), tid = demoStates(s).get(id).thread_id, st = demoStates(s), ms = s.mail.filter((x) => st.get(x.id).thread_id === tid);
    if (m.spam_at || (one && m.dismissed)) throw new Error('This email is in Spam or hidden, so no project starts from it.');
    if (one && m.project_id && (s.mailLog || []).some((x) => x.data?.mail === id)) throw new Error('This email has already started a project.');
    if (!one && ms.some((x) => x.project_id)) throw new Error('This conversation is already on a project.');
    if (/@brickandpane\.co\.uk$/.test(a) || s.mailContacts.some((c) => c.kind === 'supplier' && (c.match === a || (c.match.startsWith('@') && a.endsWith(c.match))))) throw new Error('A project starts from a client’s email, not from a supplier’s or our own.');
    if ((s.requests || []).some((r) => r.email.toLowerCase() === a && !r.project_id && ['new', 'replied'].includes(r.status))) throw new Error('This person has sent an enquiry from the website. Make the project from it, under Enquiries: this email will join it.');
    // The rest of the conversation stays where it is shown now, although the address is about to be known on the new project.
    const was = !one ? {} : Object.fromEntries((await store.listMail()).filter((x) => st.get(x.id)?.thread_id === tid && !x.project_id && !x.auto_off).map((x) => [x.id, x.projects]));
    const client = s.users.find((u) => u.email.toLowerCase() === a && u.role !== 'staff'), pid = uid(), t = now(), ref = `BP-2026-${String(s.projects.length + 1).padStart(4, '0')}`;
    const nm = name.trim() || String(m.subject || '').replace(/^\s*((re|fw|fwd|aw|odp|pd|wg)\s*(\[\d+\])?\s*:\s*)+/i, '').trim() || m.from_name || a;
    s.projects.push({ id: pid, ref, name: nm, owner_id: client?.id || staff.id, assignee_id: null, stage: 'submitted', stage_changed_at: t, created_at: t, updated_at: t, next_step: 'We’ll confirm receipt.', location: '', riba_stage: '', building_type: '', systems: [], start_window: '', brief: '' });
    if (client) s.members.push({ project_id: pid, user_id: client.id, role: 'owner' }); else s.invites.push({ id: uid(), project_id: pid, email: a, role: 'owner', invited_by: staff.id, created_at: t });
    s.internal[pid] = { value_gbp: null, probability: null, notes: '', source: 'email' };
    s.events.push({ id: uid(), project_id: pid, from_stage: null, to_stage: 'submitted', note: 'Project received.', visible_to_client: true, actor_id: staff.id, created_at: t });
    s.people ||= []; let pe = s.people.find((x) => String(x.email || '').toLowerCase() === a); if (!pe) { pe = { id: uid(), full_name: m.from_name || a, job_title: '', email: a, phone: '', notes: '', created_at: t }; s.people.push(pe); }
    (s.projectPeople ||= []).push({ project_id: pid, person_id: pe.id, role: 'contact', is_main: true, created_at: t });
    ms.forEach((x) => { if (one ? x === m : !x.dismissed) { x.project_id = pid; x.auto_off = false; } else if (was[x.id] && was[x.id].length < 2) { x.project_id = was[x.id][0] || null; x.auto_off = !was[x.id].length; } });
    (s.mailLog ||= []).unshift({ tid, at: t, actor: staff.full_name, kind: 'state', data: { project: ref, ...(one ? { mail: id } : {}) } });
    notifyStaff(s, pid, 'new_project', `New project: ${nm}`, ref); save(s); return { id: pid, ref, name: nm };
  },
  async markSpam(id) {
    const s = load(); const u = needStaff(s); demoMail(s); const m = s.mail.find((x) => x.id === id), a = m.from_addr.toLowerCase();
    if (demoKnown(s, a)) throw new Error('We know this sender or have written to them, so their emails do not go to Spam.');
    if (demoOnProject(s, m)) throw new Error('This email is on a project, so it does not go to Spam.');
    (s.mailSpam ||= {})[a] = { since: now(), by_name: u.full_name };
    const moved = demoSpam(s, [a]), st = demoStates(s); [...new Set(moved.map((x) => st.get(x).thread_id))].forEach((tid) => (s.mailLog ||= []).unshift({ tid, at: now(), actor: u.full_name, kind: 'state', data: { spam: true } }));
    save(s); return a;
  },
  async notSpam(addr) {
    const s = load(); const u = needStaff(s); demoMail(s); const a = addr.toLowerCase(); if (s.mailSpam) delete s.mailSpam[a];
    const back = s.mail.filter((m) => m.spam_at && m.from_addr.toLowerCase() === a); back.forEach((m) => { m.dismissed = false; m.spam_at = null; });
    const st = demoStates(s); [...new Set(back.map((m) => st.get(m.id).thread_id))].forEach((tid) => (s.mailLog ||= []).unshift({ tid, at: now(), actor: u.full_name, kind: 'state', data: { spam: false } }));
    save(s);
  },
  async listSpamSenders() { const s = load(); needStaff(s); demoMail(s); return Object.entries(s.mailSpam || {}).map(([a, v]) => ({ addr: a, ...v, n: s.mail.filter((m) => m.spam_at && m.from_addr.toLowerCase() === a).length })).sort((x, y) => y.since.localeCompare(x.since)); },
  async listMailContacts() { const s = load(); needStaff(s); demoMail(s); return [...s.mailContacts]; },
  async addMailContact(c) { const s = load(); needStaff(s); demoMail(s); if (s.mailContacts.some((x) => x.match === c.match)) throw new Error('That contact is already there.'); const row = { id: uid(), ...c, created_at: now() }; s.mailContacts.push(row); save(s); return row.id; },
  async updateMailContact(id, patch) { const s = load(); needStaff(s); const c = (s.mailContacts || []).find((x) => x.id === id); if (c) { Object.assign(c, patch); save(s); } else throw new Error('It is not there any more: somebody has removed it. Nothing was changed.'); },
  async deleteMailContact(id) { const s = load(); needStaff(s); s.mailContacts = (s.mailContacts || []).filter((x) => x.id !== id); save(s); },
  async listMailKeywords(pid) { const s = load(); needStaff(s); return (s.mailKeywords || []).filter((k) => k.project_id === pid); },
  async addMailKeyword(pid, keyword) { const s = load(); needStaff(s); s.mailKeywords ||= []; if (s.mailKeywords.some((k) => k.project_id === pid && k.keyword.toLowerCase() === keyword.toLowerCase())) throw new Error('That keyword is already there.'); s.mailKeywords.push({ id: uid(), project_id: pid, keyword }); save(s); },
  async deleteMailKeyword(id) { const s = load(); needStaff(s); s.mailKeywords = (s.mailKeywords || []).filter((k) => k.id !== id); save(s); },
  async mailFileUrl() { return null; },
  async addRequest({ name, email, phone = '', company = '', location = '', message = '' }) { const s = load(); needStaff(s); s.requests ||= []; const id = uid(); s.requests.push({ id, ref: `BP-${new Date().toISOString().slice(2, 10).replace(/-/g, '')}-${id.slice(0, 4).toUpperCase()}`, created_at: now(), status: 'new', lang: 'en', name, email, phone, company, location, message, systems: [], material: [], project_id: null }); save(s); return id; },
  async listRequests() {
    const s = load(); needStaff(s);
    return [...(s.requests || [])].sort((a, b) => b.created_at.localeCompare(a.created_at));
  },
  async updateRequest(id, { status, staff_note }) {
    const s = load(); needStaff(s);
    const r0 = (s.requests || []).find((r) => r.id === id); if (r0 && r0.status === 'new' && status !== 'new' && !r0.replied_at) r0.replied_at = now(); Object.assign(r0, { status, staff_note }); save(s);
  },
  async requestFileUrl() { return null; }, // demo: files are not stored
  // Mirrors convert_request() / convert_enquiry() in migrations 0008 and 0024 (demo sends no email).
  async convertRequest(id) {
    const s = load(); const staff = needStaff(s);
    const r = (s.requests || []).find((x) => x.id === id);
    if (!r) throw new Error('Enquiry not found.');
    if (r.project_id) return { project_id: r.project_id, client: 'linked', emailed: false };
    const client = s.users.find((u) => u.email.toLowerCase() === r.email.toLowerCase() && u.role !== 'staff');
    const staffEmail = s.users.some((u) => u.email.toLowerCase() === r.email.toLowerCase() && u.role === 'staff');
    const pid = uid(); const t = now();
    s.projects.push({ id: pid, ref: `BP-2026-${String(s.projects.length + 1).padStart(4, '0')}`, name: `${r.company || r.name}${r.location ? `, ${r.location}` : ''}`, owner_id: client?.id || staff.id, assignee_id: staff.id, stage: 'submitted', stage_changed_at: t, created_at: t, updated_at: t, next_step: 'We’ll confirm receipt.', location: r.location || '', riba_stage: r.riba_stage || '', building_type: r.building || '', systems: (r.systems || []).filter((x) => x !== 'unsure'), start_window: r.start || '', brief: r.message || '' });
    if (client) s.members.push({ project_id: pid, user_id: client.id, role: 'owner' });
    else if (!staffEmail) s.invites.push({ id: uid(), project_id: pid, email: r.email.toLowerCase(), role: 'owner', invited_by: staff.id, created_at: t });
    s.internal[pid] = { value_gbp: null, probability: null, notes: r.staff_note || '' };
    s.events.push({ id: uid(), project_id: pid, from_stage: null, to_stage: 'submitted', note: 'Project received.', visible_to_client: true, actor_id: staff.id, created_at: t });
    const list = r.openings?.length ? r.openings : r.opening_width_mm ? [{ ref: 'D01', system: (r.systems || []).find((x) => x !== 'unsure') || 'lift-slide', width_mm: r.opening_width_mm, height_mm: r.opening_height_mm }] : [];
    list.forEach((o) => s.openings.push({ id: uid(), project_id: pid, ref: o.ref || '', system: o.system || 'windows', material: ['alu', 'timber', 'pvc', 'alutimber'].includes(o.material) ? o.material : '', width_mm: o.width_mm ?? null, height_mm: o.height_mm ?? null, config: o.config || '', glazing: o.glazing || '', qty: o.qty || 1, notes: o.note || '' }));
    Object.assign(r, { status: 'converted', project_id: pid });
    save(s);
    return { project_id: pid, client: client ? 'linked' : staffEmail ? 'staff' : 'invited', emailed: false };
  },
  async listProjects() {
    const s = load(); const u = need(s);
    return s.projects.filter((p) => canSee(s, u, p.id))
      .map((p) => ({ ...p, owner: s.users.find((x) => x.id === p.owner_id), assignee: s.users.find((x) => x.id === p.assignee_id), internal: u.role === 'staff' ? s.internal[p.id] : undefined,
        owners: u.role === 'staff' ? ownerIds(s, p).map((x) => s.users.find((y) => y.id === x)) : [] }))
      .sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  },

  async getProject(id) {
    const s = load(); const u = need(s);
    if (!canSee(s, u, id)) throw new Error('Project not found.');
    const staff = u.role === 'staff';
    const p = s.projects.find((x) => x.id === id);
    const byId = (uid2) => s.users.find((x) => x.id === uid2);
    return {
      project: { ...p, owner: byId(p.owner_id), assignee: byId(p.assignee_id) },
      openings: s.openings.filter((o) => o.project_id === id).sort((a, b) => (a.sort || 0) - (b.sort || 0) || String(a.ref).localeCompare(String(b.ref))),
      events: s.events.filter((e) => e.project_id === id && (staff || e.visible_to_client)).sort((a, b) => a.created_at.localeCompare(b.created_at)).map((e) => ({ ...e, actor: byId(e.actor_id) })),
      documents: s.documents.filter((d) => d.project_id === id && (staff || d.visible_to_client)).sort((a, b) => b.created_at.localeCompare(a.created_at)).map((d) => ({ ...d, uploader: byId(d.uploaded_by) })),
      approvals: s.approvals.filter((a) => a.project_id === id).map((a) => ({ ...a, actor: byId(a.actor_id) })),
      messages: s.messages.filter((m) => m.project_id === id && !m.trashed_at && (staff || !m.internal)).sort((a, b) => a.created_at.localeCompare(b.created_at)).map((m) => ({ ...m, author: byId(m.author_id) })),
      internal: staff ? s.internal[id] : undefined,
      decisions: staff ? (s.decisions || []).filter((x) => x.project_id === id).map((x) => ({ ...x, recorder: byId(x.recorded_by) })) : [],
      members: s.members.filter((m) => m.project_id === id).map((m) => ({ ...m, user: byId(m.user_id) })),
      invites: s.invites.filter((i) => i.project_id === id),
      changes: (s.changes || []).filter((c) => c.project_id === id).sort((a, b) => b.created_at.localeCompare(a.created_at)).map((c) => ({ ...c, raiser: byId(c.raised_by), decider: byId(c.decided_by) })),
      payments: (s.payments || []).filter((x) => x.project_id === id).sort((a, b) => (a.due_date || '').localeCompare(b.due_date || '')),
    };
  },

  async markProjectTest(pid, on = true) { const s = load(); needStaff(s); const p = s.projects.find((x) => x.id === pid); if (p) p.is_test = !!on; save(s); },
  async listProjectOwners(id) {
    const s = load(); needStaff(s);
    const project = s.projects.find((p) => p.id === id);
    if (!project) throw new Error('Project not found.');
    return ownerIds(s, project);
  },
  async setMyProjectOwnership(id, assigned) {
    const s = load(); const user = needStaff(s);
    const project = s.projects.find((p) => p.id === id);
    if (!project) throw new Error('Project not found.');
    const owners = await this.listProjectOwners(id);
    if (assigned && !owners.includes(user.id)) {
      if (owners.length >= 2) throw new Error('A project can have at most two staff owners.');
      owners.push(user.id);
    } else if (!assigned && owners.includes(user.id)) {
      owners.splice(owners.indexOf(user.id), 1);
    }
    project.assignee_id = owners[0] ?? null;
    s.additionalProjectOwners ||= {};
    if (owners[1]) s.additionalProjectOwners[id] = owners[1];
    else delete s.additionalProjectOwners[id];
    save(s);
    return owners;
  },
  async setMemberRole(pid, uid, role) { const s = load(); needStaff(s); const m = s.members.find((x) => x.project_id === pid && x.user_id === uid); if (!m) throw new Error('Not saved: you cannot change this project.'); m.role = role; save(s); },
  async removeMember(pid, uid) { const s = load(); needStaff(s); s.members = s.members.filter((x) => !(x.project_id === pid && x.user_id === uid)); save(s); },
  async cancelInvite(id) { const s = load(); needStaff(s); s.invites = (s.invites || []).filter((x) => x.id !== id); save(s); },
  async sendInviteEmailById(id) { const s = load(); needStaff(s); const i = (s.invites || []).find((x) => x.id === id); if (i?.emailed_at && Date.now() - new Date(i.emailed_at) < 600e3) throw new Error('This invitation went a moment ago. Wait ten minutes before you send it again.'); if (i) i.emailed_at = now(); save(s); },
  async sendInviteEmail(pid, email) { const s = load(); const i = (s.invites || []).find((x) => x.project_id === pid && x.email.toLowerCase() === email.trim().toLowerCase()); if (i) await this.sendInviteEmailById(i.id); },
  async inviteMember(pid, email, role) {
    const s = load(); const u = need(s);
    const mine = s.members.find((m) => m.project_id === pid && m.user_id === u.id);
    if (u.role !== 'staff' && mine?.role !== 'owner') throw new Error('Only the project owner can invite people.');
    if (!MEMBER_ROLES[role] || role === 'owner') throw new Error('Choose a role.');
    const e = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e)) throw new Error('Enter a valid email.');
    const existing = s.users.find((x) => x.email.toLowerCase() === e);
    if (existing && s.members.some((m) => m.project_id === pid && m.user_id === existing.id)) throw new Error('Already on this project.');
    const p = s.projects.find((x) => x.id === pid);
    if (existing && existing.role !== 'staff') {
      s.members.push({ project_id: pid, user_id: existing.id, role });
      s.notifications.push({ id: uid(), user_id: existing.id, project_id: pid, type: 'invite', title: `You've been added to ${p.name}`, body: `As ${MEMBER_ROLES[role]}, by ${u.full_name}.`, created_at: now(), read_at: null });
    } else {
      s.invites.push({ id: uid(), project_id: pid, email: e, role, invited_by: u.id, created_at: now() });
    }
    save(s);
    return existing ? 'added' : 'invited';
  },

  async raiseChange(pid, { title, description, impact = '' }) {
    const s = load(); const u = need(s);
    if (!canSee(s, u, pid)) throw new Error('Project not found.');
    const p = s.projects.find((x) => x.id === pid);
    s.changes.push({ id: uid(), project_id: pid, title, description, impact, status: 'proposed', raised_by: u.id, created_at: now(), decided_by: null, decided_at: null, comment: '' });
    (u.role === 'staff' ? notifyMembers : notifyStaff)(s, pid, 'change', `Change ${u.role === 'staff' ? '' : 'requested'}: ${title}`.replace('Change : ', 'Proposed change: '), p.name);
    p.updated_at = now(); save(s);
  },

  async decideChange(changeId, decision, comment = '') {
    const s = load(); const u = need(s);
    const c = s.changes.find((x) => x.id === changeId);
    if (!c || c.status !== 'proposed') throw new Error('This change is not awaiting a decision.');
    // Mirrors decide_change (0092): the team answers a client's request; the client's own answer is recorded, not clicked.
    const raiserIsStaff = s.users.find((x) => x.id === c.raised_by)?.role === 'staff';
    if (decision === 'withdrawn') {
      if (c.raised_by !== u.id) throw new Error('Only the person who raised a change can withdraw it.');
    } else if (u.role === 'staff') {
      if (raiserIsStaff) throw new Error('Record who agreed to this change, how and when.');
    } else {
      throw new Error('Tell us by phone or email: Brick & Pane records your decision.');
    }
    Object.assign(c, { status: decision, decided_by: u.id, decided_at: now(), comment });
    const p = s.projects.find((x) => x.id === c.project_id);
    (u.role === 'staff' ? notifyMembers : notifyStaff)(s, c.project_id, 'change', `Change ${decision}: ${c.title}`, comment || p.name);
    p.updated_at = now(); save(s);
  },

  async addPayment(pid, { label, amount, due_date }) {
    const s = load(); needStaff(s);
    s.payments.push({ id: uid(), project_id: pid, label, amount: +amount, due_date, paid_at: null }); save(s);
  },
  async updateDocument(id, patch) { const s = load(); needStaff(s); const d = s.documents.find((x) => x.id === id); if (d) { ['visible_to_client', 'kind', 'title'].forEach((k) => { if (k in patch) d[k] = patch[k]; }); log(s, d.project_id, 'document', id, 'visible_to_client', null, String(d.visible_to_client)); save(s); } },
  async deleteDocument(id) { const s = load(); needStaff(s); const d = s.documents.find((x) => x.id === id); if (d?.kind === 'quote') throw new Error('A quotation is withdrawn, not deleted.'); s.documents = s.documents.filter((x) => x.id !== id); if (d) { (s.bin ||= []).push({ ...d, removed: now(), visible_to_client: false }); log(s, d.project_id, 'document', id, 'removed', d.title, null); } save(s); },
  async documentBin(pid) { const s = load(); needStaff(s); return (s.bin || []).filter((d) => d.project_id === pid).map((d) => ({ ...d, available: true })); },
  async restoreDocument(item) {
    const s = load(); needStaff(s);
    const entry = (s.bin || []).find((d) => d.id === item.id);
    if (!entry) throw new Error('Document status changed. Refresh the project.');
    s.bin = s.bin.filter((d) => d.id !== item.id);
    delete entry.removed; s.documents.push(entry); save(s);
  },
  async watchers(pid) { const s = load(); return (s.watchers || []).filter((w) => w.project_id === pid).map((w) => w.user_id); },
  async watchProject(pid, on = true) { const s = load(); const u = needStaff(s); s.watchers = (s.watchers || []).filter((w) => !(w.project_id === pid && w.user_id === u.id)); if (on) s.watchers.push({ project_id: pid, user_id: u.id }); save(s); },
  async projectFootprint(id) { const s = load(); needStaff(s); const n = (k, f = (x) => x.project_id === id) => (s[k] || []).filter(f).length; const out = { documents: n('documents'), messages: n('messages', (m) => m.project_id === id && !m.trashed_at), emails: n('mail'), tasks: n('tasks'), instalments: n('payments'), openings: n('openings') }; Object.keys(out).forEach((k) => { if (!out[k]) delete out[k]; }); return out; },
  async withdrawQuoteOffer(id, reason, backTo = null, unpaid = 'keep') { await store.withdrawQuoteDoc(id, reason); const s = load(); const d = s.documents.find((x) => x.id === id); const p = s.projects.find((x) => x.id === d?.project_id); if (p && backTo && ['quote_issued', 'accepted'].includes(p.stage)) { p.stage = backTo; p.stage_changed_at = now(); } if (p && unpaid === 'delete') s.payments = (s.payments || []).filter((x) => x.project_id !== p.id || x.paid_at); save(s); },
  async clientAddOpenings(pid, rows) { const s = load(); const p = s.projects.find((x) => x.id === pid); if (!p) throw new Error('Project not found.'); if (['closed', 'completed'].includes(p.stage)) throw new Error('This project is closed: start a new one.'); rows.forEach((o) => s.openings.push({ id: uid(), project_id: pid, ref: o.ref || '', system: o.system || 'lift-slide', material: o.material || '', width_mm: +o.width_mm || null, height_mm: +o.height_mm || null, config: o.config || '', glazing: o.glazing || '', qty: +o.qty || 1, notes: o.notes || '', added_at: now() })); save(s); return rows.length; },
  async withdrawQuoteDoc(id, reason) { const s = load(); needStaff(s); if (String(reason || '').trim().length < 3) throw new Error('Say why the quotation is withdrawn.'); const d = s.documents.find((x) => x.id === id && x.kind === 'quote' && x.approval === 'pending'); if (!d) throw new Error('Only a quotation still waiting for the client can be withdrawn.'); d.superseded_at = now(); d.withdrawn_reason = String(reason).trim(); save(s); },
  async archiveProject(id, on = true) { const s = load(); needStaff(s); const p = s.projects.find((x) => x.id === id); if (p) { p.archived_at = on ? now() : null; save(s); } },
  async mergeProjects(fromId, intoId) { const s = load(); needStaff(s); if (fromId === intoId) throw new Error('Choose another project to merge into.'); ['documents', 'messages', 'tasks', 'payments', 'openings', 'mail', 'events', 'decisions'].forEach((k) => (s[k] || []).forEach((x) => { if (x.project_id === fromId) x.project_id = intoId; })); const p = s.projects.find((x) => x.id === fromId); if (p) p.archived_at = now(); save(s); },
  async deleteProject(id, ref) { const s = load(); needStaff(s); const p = s.projects.find((x) => x.id === id); if (!p) throw new Error('Project not found.'); if (String(ref || '').trim().toUpperCase() !== p.ref.toUpperCase()) throw new Error(`Type the reference ${p.ref} to delete the project.`); if ((s.payments || []).some((x) => x.project_id === id && x.paid_at)) throw new Error('A payment was received on this project: archive it instead.'); const held = { ...(await store.projectFootprint(id)) }; delete held.openings; if (Object.keys(held).length) throw new Error('This project is not empty: archive it instead.'); s.projects = s.projects.filter((x) => x.id !== id); save(s); },
  async updatePayment(id, patch) { const s = load(); needStaff(s); const x = s.payments.find((p) => p.id === id); if (!x) return; if (x.paid_at && ('amount' in patch)) throw new Error('A paid instalment changes only through "Undo payment", with a reason.'); ['label', 'amount', 'due_date'].forEach((k) => { if (k in patch) x[k] = k === 'amount' ? +patch[k] : patch[k]; }); save(s); },
  async deletePayment(id) { const s = load(); needStaff(s); const x = s.payments.find((p) => p.id === id); if (x?.paid_at) throw new Error('A paid instalment cannot be deleted. Undo the payment first, with a reason.'); s.payments = s.payments.filter((p) => p.id !== id); save(s); },
  async markPaid(paymentId, { paid_on, note = '' } = {}) {
    const s = load(); needStaff(s);
    if (!paid_on) throw new Error('Enter the date the money arrived.');
    if (paid_on > new Date().toISOString().slice(0, 10)) throw new Error('The date the money arrived cannot be in the future.');
    const x = s.payments.find((y) => y.id === paymentId); if (!x || x.paid_at) throw new Error('This instalment is already paid, or it is gone.');
    x.paid_at = `${paid_on}T12:00:00.000Z`; x.paid_by = me(s)?.id || null; x.paid_note = String(note).slice(0, 300); save(s);
  },
  async voidPayment(paymentId, reason) {
    const s = load(); needStaff(s);
    if (String(reason || '').trim().length < 3) throw new Error('Say why the payment is undone.');
    const x = s.payments.find((y) => y.id === paymentId); if (!x || !x.paid_at) throw new Error('This instalment is not paid.');
    x.paid_at = null; x.paid_by = null; x.paid_note = `Undone: ${String(reason).trim()}`.slice(0, 300); save(s);
  },

  async createProject(data, openings, files) {
    const s = load(); const u = need(s);
    const id = uid(); const t = now();
    const p = { id, ref: `BP-2026-${String(s.projects.length + 1).padStart(4, '0')}`, owner_id: u.id, assignee_id: null, stage: 'submitted', stage_changed_at: t, created_at: t, updated_at: t, next_step: 'We’ll confirm receipt.', ...data };
    s.projects.push(p);
    s.members.push({ project_id: id, user_id: u.id, role: 'owner' });
    s.internal[id] = { value_gbp: null, probability: null, notes: '' };
    s.events.push({ id: uid(), project_id: id, from_stage: null, to_stage: 'submitted', note: 'Project received.', visible_to_client: true, actor_id: u.id, created_at: t });
    openings.forEach((o) => s.openings.push({ id: uid(), project_id: id, ...o }));
    files.forEach((f) => s.documents.push({ id: uid(), project_id: id, kind: 'client_upload', title: f.name, version: '', size_bytes: f.size, visible_to_client: true, approval: 'none', uploaded_by: u.id, created_at: t }));
    notifyStaff(s, id, 'new_project', `New project: ${p.name}`, `${p.ref} · ${p.location}`);
    save(s);
    return id;
  },

  async addMessage(pid, body, internal = false) {
    const s = load(); const u = need(s);
    if (!canSee(s, u, pid)) throw new Error('Project not found.');
    const isInternal = u.role === 'staff' && internal;
    const id = uid();
    s.messages.push({ id, project_id: pid, author_id: u.id, body, internal: isInternal, created_at: now() });
    const p = s.projects.find((x) => x.id === pid); p.updated_at = now();
    if (!isInternal) (u.role === 'staff' ? notifyMembers : notifyStaff)(s, pid, 'message', `${u.role === 'staff' ? 'New message' : 'Client message'}: ${p.name}`, body.slice(0, 200));
    // on_internal_mention (0050): "@Kate" in an internal note reaches Kate.
    if (isInternal) s.users.filter((x) => x.role === 'staff' && x.id !== u.id && x.full_name && new RegExp(`(^|[^\\w])@${x.full_name.split(' ')[0].replace(/[^\w]/g, '')}(\\W|$)`, 'i').test(body))
      .forEach((x) => note(s, x.id, pid, 'mention', `You were mentioned: ${p.ref} · ${p.name}`, body.slice(0, 200)));
    save(s);
    return id;
  },

  async moveProjectNote(pid, noteId, restoreFrom = null) {
    const s = load(); needStaff(s);
    const note = s.messages.find((m) => m.project_id === pid && m.id === noteId && m.internal);
    if (!note || (note.trashed_at || null) !== restoreFrom) throw new Error('Note status changed. Refresh the project.');
    note.trashed_at = restoreFrom ? null : now();
    save(s);
    return note.trashed_at;
  },

  async uploadFiles(pid, files, meta = {}) {
    const s = load(); const u = need(s);
    if (!canSee(s, u, pid)) throw new Error('Project not found.');
    const staff = u.role === 'staff';
    const p = s.projects.find((x) => x.id === pid);
    files.forEach((f) => {
      // 0065: a newer revision of the same quotation replaces the older one still waiting for the client.
      if (staff && meta.kind === 'quote' && meta.quote_id) s.documents.filter((x) => x.quote_id === meta.quote_id && x.kind === 'quote' && !x.superseded_at && x.approval === 'pending').forEach((x) => { x.superseded_at = now(); });
      const d = { id: uid(), project_id: pid, amount: staff && meta.amount ? +meta.amount : null, vat_rate: staff && meta.vat_rate != null ? +meta.vat_rate : null, quote_id: staff ? meta.quote_id || null : null, kind: staff ? (meta.kind || 'other') : 'client_upload', title: (staff && meta.title) || f.name, version: staff ? (meta.version || '') : '', size_bytes: f.size, visible_to_client: staff ? meta.visible !== false : true, approval: staff && meta.approval ? 'pending' : 'none', uploaded_by: u.id, created_at: now() };
      s.documents.push(d);
      demoFiles.set(d.id, f); // viewer (agent C): the file itself, for this tab's preview
      if (staff && d.visible_to_client) notifyMembers(s, pid, 'document', `New document: ${d.title}`, p.name);
      if (!staff) notifyStaff(s, pid, 'document', `Client uploaded: ${d.title}`, p.name);
    });
    p.updated_at = now();
    save(s); return s.documents.slice(-files.length).map((d) => d.id);
  },
  async linkHandoverDoc(id, docId) { const s = load(); needStaff(s); const h = (s.handovers || []).find((x) => x.id === id); if (h) h.document_id = docId; save(s); },

  // Mirrors record_client_decision() (0092).
  async recordDecision(what, item, { decision, who, how, on, note = '' }) {
    const s = load(); const u = needStaff(s), yes = decision === 'approved', said = { agreed_by: who, agreed_how: how, agreed_on: on };
    if (String(who || '').trim().length < 2) throw new Error('Write who answered.');
    if (!['phone', 'email', 'contract', 'meeting', 'other'].includes(how)) throw new Error('Choose how they answered.');
    if ((!yes || how === 'other') && note.trim().length < 3) throw new Error('Write a few words in the note.');
    if (what === 'change') {
      const c = s.changes.find((x) => x.id === item); if (!c || c.status !== 'proposed') throw new Error('This change is not awaiting a decision.');
      Object.assign(c, { status: yes ? 'approved' : 'rejected', decided_by: u.id, decided_at: now(), comment: note, ...said }); save(s); return;
    }
    if (what === 'handover') {
      const h = (s.handovers || []).filter((x) => x.document_id === item).pop(); if (!h) throw new Error('That handover record is not there.');
      Object.assign(h, { client_decision: yes ? 'confirmed' : 'issues', client_note: note || null, client_decided_at: now(), ...said }); save(s); return;
    }
    if (what === 'quote' || what === 'drawings') { // 0094: what went by email, on the project itself
      const p = s.projects.find((x) => x.id === item), t = now();
      if (!p || p.archived_at || p.stage !== (what === 'quote' ? 'quote_issued' : 'drawings')) throw new Error('The project is not waiting for this answer.');
      if (s.documents.some((x) => x.project_id === p.id && x.kind === (what === 'quote' ? 'quote' : 'drawing') && !x.superseded_at && !x.withdrawn_reason && x.approval !== 'approved')) throw new Error('Record this decision on the document, in Documents.');
      (s.decisions ||= []).push({ id: uid(), project_id: p.id, about: what, decision, note, recorded_by: u.id, created_at: t, ...said });
      if (what === 'quote') {
        const to = yes ? 'accepted' : 'in_review';
        s.events.push({ id: uid(), project_id: p.id, from_stage: p.stage, to_stage: to, note: yes ? 'Quotation accepted.' : 'Changes requested on the quotation.', visible_to_client: true, actor_id: null, created_at: t });
        p.stage = to; p.stage_changed_at = t;
        if (yes) (s.tasks ||= []).push({ id: uid(), title: 'Confirm the order with the client', kind: 'call', due_on: null, assignee_id: p.assignee_id || null, project_id: p.id, created_at: t, checklist: [] });
      }
      p.updated_at = t; save(s); return;
    }
    const d = s.documents.find((x) => x.id === item);
    if (!d || d.kind === 'client_upload' || d.superseded_at || d.approval === 'approved') throw new Error('This document is not waiting for a decision.');
    if (['closed', 'completed'].includes(s.projects.find((x) => x.id === d.project_id).stage)) throw new Error('The project is closed.');
    const docId = item, comment = note; decision = yes ? 'approved' : 'changes_requested'; d.approval = decision;
    s.approvals.push({ id: uid(), document_id: docId, project_id: d.project_id, decision, comment, on_behalf: false, actor_id: u.id, created_at: now(), ...said });
    const pr = s.projects.find((x) => x.id === d.project_id); pr.updated_at = now();
    // As quote_accept_moves (0072): accepting the quotation in force moves the project on and gives the assignee a task.
    if (decision === 'approved' && d.kind === 'quote' && !d.superseded_at && ['submitted', 'in_review', 'clarification', 'quote_issued'].includes(pr.stage)) {
      s.events.push({ id: uid(), project_id: pr.id, from_stage: pr.stage, to_stage: 'accepted', note: 'Quotation accepted.', visible_to_client: true, actor_id: null, created_at: now() });
      pr.stage = 'accepted'; pr.stage_changed_at = now();
      s.tasks ||= []; s.tasks.push({ id: uid(), title: 'Confirm the order with the client', kind: 'call', due_on: null, assignee_id: pr.assignee_id || null, project_id: pr.id, created_at: now(), checklist: [] });
    }
    (s.notifications || []).forEach((n) => { if (n.project_id === d.project_id && n.type === 'approval_request' && n.title === `Approval needed: ${d.title}` && !n.read_at) n.read_at = now(); });
    notifyStaff(s, d.project_id, 'approval', `${decision === 'approved' ? 'Approved' : 'Changes requested'}: ${d.title}`, comment);
    save(s);
  },

  async setStage(pid, to, { note: text = '', visible = true, next_step, due_at } = {}) {
    const s = load(); const u = needStaff(s);
    const p = s.projects.find((x) => x.id === pid);
    const t = now();
    s.events.push({ id: uid(), project_id: pid, from_stage: p.stage, to_stage: to, note: text, visible_to_client: visible, actor_id: u.id, created_at: t });
    // on_stage_playbook (0050): the stage's tasks, once per project, for the account manager.
    s.tasks ||= []; const who = p.assignee_id || u.id;
    playbook(s).filter((b) => b.active && b.to_stage === to && !s.tasks.some((x) => x.project_id === pid && x.template_id === b.id)).forEach((b) => {
      const tk = { id: uid(), title: b.title, kind: b.kind, note: '', due_on: addWorkdays(b.offset_days), assignee_id: who, project_id: pid, request_id: null, template_id: b.id, done_at: null, done_by: null, created_by: u.id, created_at: t, updated_at: t, checklist: (b.checklist || CHECKLISTS[`${b.to_stage}|${b.title}`] || []).map((x) => ({ t: x, done: false })) };
      s.tasks.push(tk); taskFor(s, tk);
    });
    if (due_at !== undefined && (due_at || null) !== (p.due_at || null)) log(s, pid, 'project', pid, 'due_at', p.due_at, due_at);
    // 0060: a text belongs to the stage it was written for; without a new one, the older text stops showing to the client.
    if (next_step === undefined && p.next_step_stage === undefined) p.next_step_stage = p.stage;
    Object.assign(p, { stage: to, stage_changed_at: t, updated_at: t });
    if (next_step !== undefined) { p.next_step = next_step; p.next_step_stage = next_step ? to : null; }
    p.due_at = due_at !== undefined ? due_at : null;
    if (visible) notifyMembers(s, pid, 'stage', `${p.name}: ${stage(to).label}`, text);
    save(s);
  },

  async updateProject(pid, patch) {
    const s = load(); needStaff(s);
    const p = s.projects.find((x) => x.id === pid);
    // The second owner takes a cleared first place, or gives theirs up when they become the account manager (0076).
    const second = s.additionalProjectOwners?.[pid];
    if ('assignee_id' in patch && second && (!patch.assignee_id || patch.assignee_id === second)) { patch = { ...patch, assignee_id: second }; delete s.additionalProjectOwners[pid]; }
    const changed = ['assignee_id', 'next_step', 'due_at', 'delivery_at', 'install_at', 'survey_at', 'name'].filter((k) => k in patch && (patch[k] || null) !== (p[k] || null));
    ['assignee_id', 'due_at', 'delivery_at', 'install_at', 'survey_at', 'name'].forEach((k) => { if (k in patch && (patch[k] || null) !== (p[k] || null)) log(s, pid, 'project', pid, k, p[k], patch[k]); });
    // on_assignee_change (0050): the new account manager hears that the project is theirs.
    if ('assignee_id' in patch && patch.assignee_id && patch.assignee_id !== p.assignee_id && patch.assignee_id !== sessionId()) note(s, patch.assignee_id, pid, 'assigned', `You now look after: ${p.name}`, p.ref);
    ['assignee_id', 'next_step', 'due_at', 'delivery_at', 'install_at', 'survey_at', 'name'].forEach((k) => { if (k in patch) p[k] = patch[k]; });
    if ('next_step' in patch) p.next_step_stage = patch.next_step ? p.stage : null;
    const dy = (x) => new Date(x).toDateString().replace(/^(\w+) (\w+) (\d+) \d+$/, (_, a, m, d) => `${a} ${Number(d)} ${m}`);
    if (changed.some((k) => ['delivery_at', 'install_at', 'survey_at'].includes(k))) notifyMembers(s, pid, 'dates', `${p.name}: dates updated`, [p.survey_at && `Survey ${dy(p.survey_at)}`, p.delivery_at && `Delivery ${dy(p.delivery_at)}`, p.install_at && `Fitting ${dy(p.install_at)}`].filter(Boolean).join(' · '));
    p.updated_at = now(); save(s); return changed;
  },
  async updateInternal(pid, patch) {
    const s = load(); needStaff(s); const i = s.internal[pid] ||= {};
    ['waiting_on', 'value_gbp', 'probability'].forEach((k) => { if (k in patch && (patch[k] ?? null) !== (i[k] ?? null)) log(s, pid, 'project', pid, k, i[k], patch[k]); });
    Object.assign(i, patch); save(s);
  },
  async listStaff() { return load().users.filter((u) => u.role === 'staff'); },

  async notifications() { const s = load(); const u = me(s); return u ? s.notifications.filter((n) => n.user_id === u.id).sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 50) : []; },
  async markRead(ids = 'all') {
    const s = load(); const u = need(s); const t = now();
    s.notifications.forEach((n) => { if (n.user_id === u.id && !n.read_at && (ids === 'all' || ids.includes(n.id))) n.read_at = t; });
    save(s);
  },
  async fileUrl() { return null; }, // demo: files are not stored
  // UX audit U3 (migration 0053): snoozed notifications, mail dealt with, the team's own project fields.
  async snoozeNote(id, until) { const s = load(); const u = need(s); const n = s.notifications.find((x) => x.id === id && x.user_id === u.id); if (n) { n.snooze_until = until; save(s); } },
  // Sheets (migration 0054): saved views and the openings schedule.
  async listViews(table) { const s = load(); const u = needStaff(s); return (s.views || []).filter((v) => v.table_key === table && (v.shared || v.owner_id === u.id)); },
  async saveView({ id = null, table_key, name, shared = true, state }) {
    const s = load(); const u = needStaff(s); s.views ||= [];
    if (!name?.trim()) throw new Error('Give the view a name.');
    const old = id && s.views.find((v) => v.id === id);
    const row = old ? Object.assign(old, { name, shared, state, updated_at: now() }) : { id: uid(), table_key, name, shared, state, owner_id: u.id, created_at: now(), updated_at: now() };
    if (!old) s.views.push(row); save(s); return { ...row };
  },
  async deleteView(id) { const s = load(); needStaff(s); s.views = (s.views || []).filter((v) => v.id !== id); save(s); },
  async updateOpening(id, patch) {
    const s = load(); needStaff(s); const o = s.openings.find((x) => x.id === id); if (!o) return;
    if ('width_mm' in patch && patch.width_mm != null && (patch.width_mm < 300 || patch.width_mm > 30000)) throw new Error('Width is from 300 to 30000 mm.');
    if ('height_mm' in patch && patch.height_mm != null && (patch.height_mm < 300 || patch.height_mm > 6000)) throw new Error('Height is from 300 to 6000 mm.');
    ['ref', 'system', 'material', 'width_mm', 'height_mm', 'config', 'glazing', 'qty', 'notes', 'sort'].forEach((k) => { if (k in patch) o[k] = patch[k]; });
    save(s);
  },
  async addOpenings(pid, list) {
    const s = load(); needStaff(s); let n = Math.max(0, ...s.openings.filter((o) => o.project_id === pid).map((o) => o.sort || 0));
    list.forEach((o) => s.openings.push({ id: uid(), project_id: pid, ref: o.ref || '', system: o.system || 'lift-slide', material: o.material || '', width_mm: o.width_mm, height_mm: o.height_mm, config: o.config || '', glazing: o.glazing || '', qty: o.qty || 1, notes: o.notes || '', sort: (n += 1) }));
    save(s); return s.openings.slice(-list.length).map((o) => ({ id: o.id }));
  },
  async deleteOpening(id) { const s = load(); needStaff(s); s.openings = s.openings.filter((o) => o.id !== id); save(s); },
  async markMailHandled(id, on = true) { const s = load(); const u = needStaff(s); demoMail(s); const m = s.mail.find((x) => x.id === id); if (m) { m.handled_at = on ? now() : null; m.handled_by = on ? u.id : null; save(s); } },
  async listFields() { const s = load(); needStaff(s); return [...(s.fields || [])].sort((a, b) => a.sort - b.sort); },
  async saveField(f) {
    const s = load(); needStaff(s); s.fields ||= [];
    if (!/^[a-z][a-z0-9_]{1,39}$/.test(f.key || '')) throw new Error('A field needs a short name of letters.');
    const row = { key: f.key, label: f.label, kind: f.kind || 'text', options: f.options || [], sort: f.sort || 0 };
    const i = s.fields.findIndex((x) => x.key === f.key); if (i >= 0) s.fields[i] = row; else s.fields.push(row); save(s);
  },
  async deleteField(key) { const s = load(); needStaff(s); s.fields = (s.fields || []).filter((x) => x.key !== key); save(s); },
};

// viewer (agent C): the bytes of a project document for js/portal/viewer.js. Demo mode keeps no files, so a file
// uploaded in this tab is shown from memory and every other document shows one of two sample files (assets/demo,
// no client data): the Word sample for a .docx title, the PDF sample for the rest.
const demoFiles = new Map();
const SAMPLE = (f) => new URL(`../../assets/demo/${f}`, import.meta.url).href;
store.documentBlob = async function documentBlob(documentId) {
  if (demoFiles.has(documentId)) return demoFiles.get(documentId);
  const s = load(); const u = need(s);
  const d = s.documents.find((x) => x.id === documentId);
  if (!d || !canSee(s, u, d.project_id) || (u.role !== 'staff' && !d.visible_to_client)) throw new Error('Document not found.');
  const ext = (/\.([a-z0-9]{1,5})$/i.exec(d.title || '')?.[1] || 'pdf').toLowerCase();
  const file = ext === 'docx' ? 'sample-specification.docx' : ext === 'pdf' ? 'sample-drawing.pdf' : null;
  if (!file) throw new Error('Files are not stored in demo mode.');
  const r = await fetch(SAMPLE(file));
  if (!r.ok) throw new Error('Files are not stored in demo mode.');
  return r.blob();
};
