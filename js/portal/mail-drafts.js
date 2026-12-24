// Drafts of emails (0090): every email being written is its own draft. STAFF ONLY, used by mail-compose.js and mail.js.
// A draft lives in this browser (one localStorage key each, so two tabs never rewrite each other's) and on the server for
// its author (public.mail_draft_items), so it opens on another device. Nothing here sends anything.
//
// Which copy is the newer one, without trusting anybody's clock:
//   v   the version of the text, a new number with every change      sv  the version the server is known to have
//   ws  the windows OF THIS BROWSER it comes from, current last      lv  the version this window last saw in this browser
//   w   on a copy read from the server: the window that wrote it (another device's window is never among ws)
// A save goes through when the other side still has what this window saw, or what one of its own windows wrote. Otherwise
// somebody else (another tab, another device) has written meanwhile: then BOTH stay, this one under a new number.
import { store } from './store.js';

const OLD = 'bp-crm-mail-draft-v1', PRE = 'bp-crm-mail-draft-2:';
const uuid = () => crypto.randomUUID();
const last = (xs) => xs?.[xs.length - 1];
let me = null; // drafts are their author's: another person in this browser does not see them
let server = new Map(); // id → the server's copy, as last read
const memory = new Map(); // a private window that keeps nothing
const removed = new Set(), sending = new Set();
export const hooks = new Map(); // draft id → what to do once it has gone (an order marked as sent, 0075); this window only
let open = null; // the draft open in this window
export const setOpen = (d) => { open = d; };
export const isSending = (id) => sending.has(id);
export const markSending = (id, on) => { if (on) sending.add(id); else sending.delete(id); };
const changed = () => document.dispatchEvent(new CustomEvent('mx:draft'));

// ---------- this browser ----------
const read = (id) => { try { const raw = localStorage.getItem(PRE + id); if (raw) return JSON.parse(raw); } catch { /* broken or refused */ } return memory.get(id) || null; };
const write = (d) => {
  const { lv, dead, step, ...rec } = d;
  try { localStorage.setItem(PRE + d.id, JSON.stringify(rec)); memory.delete(d.id); } catch { try { localStorage.removeItem(PRE + d.id); } catch { /* refused altogether */ } memory.set(d.id, JSON.parse(JSON.stringify(rec))); } // no room: an older text must not stay there as the newest
};
const forget = (id) => { memory.delete(id); try { localStorage.removeItem(PRE + id); } catch { /* memory only */ } };
const here = () => {
  const ids = new Set(memory.keys());
  try { for (let i = 0; i < localStorage.length; i += 1) { const k = localStorage.key(i); if (k.startsWith(PRE)) ids.add(k.slice(PRE.length)); } } catch { /* memory only */ }
  return [...ids].map(read).filter((d) => d && d.id && d.by === me);
};
// Another tab writes, sends or discards one: the button and the marks follow.
addEventListener('storage', (e) => { if (e.key === null || e.key.startsWith(PRE)) changed(); });

const fromServer = (r) => ({ ...r.data, id: r.id, by: me, v: r.version, sv: r.version, ws: [], w: r.writer, sat: Date.now(), at: r.data.at || r.updated_at, server: 'saved' });
const body = ({ id, by, v, sv, ws, w, sat, lv, dead, step, server: _s, ...data }) => data; // the text and the choices, without the bookkeeping

// A draft of its own, with a new number and a new "send once" number (0085): the two are two emails from now on.
function part(d, why) {
  const was = d.id;
  Object.assign(d, { id: uuid(), send_id: uuid(), v: uuid(), sv: null, ws: [last(d.ws) || uuid()], split: why });
  if (hooks.has(was)) { hooks.set(d.id, hooks.get(was)); hooks.delete(was); }
  write(d); d.lv = d.v; changed();
}

// ---------- one draft ----------
export const begin = (content) => ({ ...content, id: uuid(), v: null, sv: null, lv: null, ws: [uuid()] });
// Opened again: this window takes it from here. From this browser it goes on from every window it comes from.
export function reopen(id) {
  const mine = read(id), d = mine && mine.by === me ? mine : server.get(id);
  return d ? { ...JSON.parse(JSON.stringify(d)), split: null, ws: [...(mine ? d.ws : []), uuid()].slice(-12), lv: mine ? d.v : null } : null;
}
// In this browser, at once. An untouched email is not a draft.
export function keep(d) {
  if (!d || d.dead || !d.touched) return;
  const cur = read(d.id);
  d.by = me; d.at = new Date().toISOString();
  if (cur ? last(cur.ws) !== last(d.ws) && cur.v !== d.lv : !!d.lv) { part(d, cur ? 'newer' : 'gone'); return; }
  d.v = uuid(); write(d); d.lv = d.v;
}
// On the server. One save of a draft at a time. Resolves saved | newer | gone | full | failed | skip.
const queue = new Map();
const inLine = (key, go) => { const p = (queue.get(key) || Promise.resolve()).then(go, go); queue.set(key, p); p.finally(() => { if (queue.get(key) === p) queue.delete(key); }).catch(() => {}); return p; };
export const push = (d) => inLine(d.id, async () => {
  if (d.dead || !d.touched || !d.v) return 'skip';
  if (!store.saveMailDraft) return 'failed';
  const v = d.v; let r;
  try { r = await store.saveMailDraft({ id: d.id, data: body(d), version: v, base: d.sv, writers: d.ws }); } catch { d.server = 'failed'; return 'failed'; }
  if (r.saved) {
    Object.assign(d, { sv: v, ws: [last(d.ws)], sat: Date.now(), server: 'saved' });
    const cur = read(d.id);
    if (cur && (cur.v === v || last(cur.ws) === last(d.ws))) write({ ...cur, sv: v, ws: d.ws, sat: d.sat, server: 'saved' });
    server.set(d.id, { ...JSON.parse(JSON.stringify(body(d))), id: d.id, by: me, at: d.at, v, sv: v, ws: d.ws, w: last(d.ws), sat: d.sat, server: 'saved' });
    return 'saved';
  }
  if (r.full) { d.server = 'full'; const cur = read(d.id); if (cur) write({ ...cur, server: 'full' }); changed(); return 'full'; }
  // Written, sent or discarded somewhere else: what is there stays there, this one goes on by itself.
  const id = d.id;
  if (r.newer) { const theirs = fromServer(r.newer); server.set(id, theirs); write(theirs); } else { server.delete(id); forget(id); }
  if (d.dead) return r.newer ? 'newer' : 'gone';
  part(d, r.newer ? 'newer' : 'gone');
  return d.split;
});
// Right before it goes: is it still the draft this window opened? Then it may go; a changed or a missing one is said.
export async function check(d) {
  if (!d.touched) return 'skip';
  const cur = read(d.id);
  if (cur ? last(cur.ws) !== last(d.ws) && cur.v !== d.lv : !!d.lv) { part(d, cur ? 'newer' : 'gone'); return d.split; }
  return push(d);
}
// Sent or discarded: this draft only. Resolves true, or 'newer' (another window wrote on: that version stays), or 'failed'.
export async function remove(d, { sent = false } = {}) {
  d.dead = true;
  const out = await inLine(d.id, async () => {
    if (!store.removeMailDraft || !d.touched) return true;
    try { return (await store.removeMailDraft({ id: d.id, base: d.sv, writers: d.ws })) || 'newer'; } catch { return 'failed'; }
  });
  // After sending the server clears it by itself on the next look (its "send once" number has gone).
  if (out === 'failed' && !sent && d.sv) { d.dead = false; return out; }
  const cur = read(d.id);
  if (cur && (last(cur.ws) === last(d.ws) || cur.v === d.lv)) forget(d.id);
  if (out === 'newer') server.delete(d.id); else { removed.add(d.id); hooks.delete(d.id); }
  changed();
  if (out === 'newer') await syncDrafts(true);
  return out;
}
export const removeById = (id) => { const d = reopen(id); return d ? remove(d) : Promise.resolve(true); };

// ---------- all of them ----------
export function drafts() {
  const all = new Map([...server.values()].filter((d) => !removed.has(d.id)).map((d) => [d.id, d]));
  here().forEach((d) => all.set(d.id, d));
  if (open?.touched && !open.dead && open.v) all.set(open.id, open);
  return [...all.values()].filter((d) => d.touched).sort((a, b) => String(b.at).localeCompare(String(a.at)));
}
const idsOf = (d) => [d.reply_to, d.forward_of, d.thread, ...(d.threadIds || [])].filter(Boolean);
export const draftsOf = (ids, list = drafts()) => (ids?.length ? list.filter((d) => idsOf(d).some((x) => ids.includes(x))) : []);
export const isFull = () => drafts().some((d) => d.server === 'full' && !d.sv);

// The one draft the page before this one kept in this browser (its server copy is taken over by mail_drafts_mine()).
// Taken as today, by whoever opens the page; one written from a mailbox I may not use is a colleague's and waits for them.
const same = (a, b) => (a.send_id ? a.send_id === b.send_id : a.text === b.text && a.subject === b.subject && String(a.to) === String(b.to));
function takeOld(boxes) {
  let d = null; try { d = JSON.parse(localStorage.getItem(OLD) || 'null'); } catch { return; }
  if (!d) return;
  if (d.touched && d.from && boxes?.length && !boxes.some((b) => String(b).toLowerCase() === String(d.from).toLowerCase())) return;
  if (d.touched && ![...server.values(), ...here()].some((x) => same(d, x))) { const rec = { ...begin(d), send_id: d.send_id || uuid(), by: me, v: uuid(), at: new Date().toISOString() }; write(rec); if (memory.has(rec.id)) return; }
  try { localStorage.removeItem(OLD); } catch { /* memory only */ }
}

let at = 0, running = null;
const who = async () => { const user = await store.getUser(); if (user?.id !== me) { me = user?.id || null; server = new Map(); } };
// Reads the server's drafts and puts the two sides together. Every 30 s at most, or now (force).
export function syncDrafts(force = false, boxes = null) {
  // Writing an email never waits long for this: a slow server, or another tab asleep in the middle of it.
  const soon = () => Promise.race([running, new Promise((go) => { setTimeout(go, 4000); })]);
  if (running) return soon();
  if (!force && Date.now() - at < 30e3) return Promise.resolve();
  // One tab at a time puts them together, so two tabs never split the same draft twice.
  running = who().then(() => (navigator.locks ? navigator.locks.request('bp-mail-drafts', () => both(boxes)) : both(boxes))).catch((e) => console.warn('mail drafts', e?.message || e)).finally(() => { running = null; });
  return soon();
}
async function both(boxes) {
  const t0 = Date.now();
  if (!me) return;
  let rows = null;
  try { if (store.listMailDrafts) rows = await store.listMailDrafts(); } catch (e) { console.warn('mail drafts', e?.message || e); } // this browser's only, for now
  if (rows) {
    const now = new Map(rows.filter((r) => !removed.has(r.id)).map((r) => [r.id, fromServer(r)]));
    // Saved while the list was on its way.
    server.forEach((d, id) => { if (!now.has(id) && d.sat >= t0) now.set(id, d); });
    server = now;
    here().forEach((d) => {
      if (d.id === open?.id || sending.has(d.id) || d.sat >= t0) return; // the open one compares by itself when it is saved
      const s = server.get(d.id), clean = d.v === d.sv, busy = Date.now() - Date.parse(d.at) < 60e3; // busy: just written, the tab it is open in says it itself
      if (!s) {
        if (!d.sv && [...server.values()].some((x) => same(d, x))) forget(d.id); // the same old draft, already taken over there
        else if (d.sv) { if (clean) forget(d.id); else if (!busy) { forget(d.id); part(d, 'gone'); } } // sent or discarded on another device
      } else if (s.v !== d.v && s.v !== d.sv && !d.ws.includes(s.w)) {
        if (clean) write(s);
        else if (!busy) { write(s); part(d, 'newer'); }
      }
    });
  }
  takeOld(boxes);
  at = Date.now(); changed();
  // What the server has not got yet goes now, except what a tab is just writing.
  if (rows) here().filter((d) => d.id !== open?.id && !sending.has(d.id) && server.get(d.id)?.v !== d.v && Date.now() - Date.parse(d.at) > (d.sv ? 5000 : 0)).reduce((p, d) => p.then(() => push(d)), Promise.resolve()).catch(() => {});
}
