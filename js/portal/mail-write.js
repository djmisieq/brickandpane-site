// Writing as in a full mail client (10 rounds of the mail, round 3, 26.12.2026): what the composer needs to know about
// addresses, about the text before it goes, and about the project one writes from. STAFF ONLY: used by mail-compose.js.
// Rules in the open, nothing guessed: every line here is a fact of the CRM, or a question to the person who sends.
import { store } from './store.js';
import { fmtGBP, docTitle } from './core.js';
import { tr, trIn } from './i18n.js';

// ---------- addresses ----------
export const EMAIL = /^[^@\s<>,;]+@[^@\s<>,;]+\.[^@\s<>,;]+$/;
const FOUND = /[^\s<>,;:"()[\]]+@[^\s<>,;:"()[\]]+\.[^\s<>,;:"()[\]]+/g;
// Several at once, as copied from another mail client: 'Anna <a@x.co>; "B, C" <b@x.co>'. bad: broken ones, never dropped in silence.
export function addressesIn(v) {
  const text = String(v || ''), ok = [...new Map((text.match(FOUND) || []).map((a) => a.replace(/^['.]+|['.]+$/g, '')).map((a) => [a.toLowerCase(), a])).values()];
  return { ok, bad: text.replace(FOUND, ' ').split(/[\s,;<>"()]+/).filter((x) => x.includes('@')) };
}
const domainOf = (a) => String(a).toLowerCase().split('@')[1] || '';
// One slip of the finger apart: a letter missing, added, changed, or two swapped.
export function oneSlip(a, b) {
  if (a === b || Math.abs(a.length - b.length) > 1) return false;
  let i = 0; while (i < a.length && a[i] === b[i]) i += 1;
  const x = a.slice(i), y = b.slice(i);
  return x.slice(1) === y.slice(1) || x.slice(1) === y || x === y.slice(1) || (x[0] === y[1] && x[1] === y[0] && x.slice(2) === y.slice(2));
}
const USUAL = ['gmail.com', 'googlemail.com', 'hotmail.com', 'hotmail.co.uk', 'outlook.com', 'yahoo.com', 'yahoo.co.uk', 'icloud.com', 'live.co.uk', 'btinternet.com', 'aol.com', 'brickandpane.co.uk'];
const REAL = ['mail.com', 'email.com', 'ymail.com', 'live.com', 'me.com', 'gmx.com'];
// "Did you mean …?": a usual address or somebody we know, one slip away. Only a question; nothing is changed by itself.
export function didYouMean(addr, book = []) {
  const a = String(addr || '').toLowerCase(), [local, dom] = a.split('@'); if (!dom) return '';
  const wrote = book.filter((x) => x.wrote || x.rank < 2 || x.saved).map((x) => x.email.toLowerCase());
  if (wrote.includes(a)) return '';
  const near = wrote.find((x) => { const [l, d] = x.split('@'); return (d === dom && l.length > 3 && oneSlip(l, local)) || (l === local && oneSlip(d, dom)); });
  if (near) return near;
  if (USUAL.includes(dom) || REAL.includes(dom) || wrote.some((x) => domainOf(x) === dom)) return '';
  const end = dom.replace(/\.(con|cmo|comm|vom|cim|xom)$/, '.com').replace(/\.co\.(ul|uj|ik|ku|yk)$/, '.co.uk'), usual = USUAL.find((u) => oneSlip(u, dom));
  return usual ? `${local}@${usual}` : end !== dom ? `${local}@${end}` : '';
}

// ---------- the text ----------
// What the person wrote themselves: before the quoted or forwarded email, without "> " lines.
export const ownText = (text) => String(text || '').split(/^\s*(?:-{4,}.*-{4,}|On .{4,200} wrote:|Wiadomość od .{4,200}:)\s*$/m)[0].replace(/^\s*>.*$/gm, '').trim();
// The answer alone: without the signature and the email it answers.
export const answerText = (text) => ownText(text).split(/^-- ?$/m)[0].trim();
const SAYS_FILE = /\b(attach(ed|ing|ment|ments)?|enclos(e|ed|ing))\b|załącz(am|amy|ony|one|nik|niku|eniu)|zalacz/i;

// What is worth a second look before it goes. people: address → who they are (mail-compose.js). quotes: the quotations
// among the files. here: the addresses on this email's project; ref: its number.
export function checks({ text, files, quotes, to, cc, people, pid, here, conv, ref, projects }) {
  const all = [...to, ...cc], who = (a) => people(a) || {}, name = (a) => who(a).name || a, names = (xs) => xs.map(name).join(', ');
  const outside = all.filter((a) => who(a).kind !== 'team'), sup = outside.filter((a) => who(a).kind === 'supplier'), cli = outside.filter((a) => who(a).kind !== 'supplier');
  const out = [];
  if (!files.length && SAYS_FILE.test(answerText(text))) out.push(tr('The text mentions an attachment, and there is none.'));
  if (sup.length && cli.length) out.push(tr('{supplier} is a supplier and {client} is not. They will see each other’s address and everything in this email.', { supplier: names(sup), client: names(cli) }));
  if (quotes.length && sup.length) out.push(tr('Careful: a client quotation shows the client’s prices to the supplier.'));
  // A price for another client: the person is on other projects, or on none, and the conversation is not about this one.
  const strangers = quotes.length && pid && !conv.includes(pid) ? cli.filter((a) => !here.has(a.toLowerCase()) && !who(a).pids?.has(pid)) : [];
  strangers.forEach((a) => { const theirs = [...(who(a).pids || [])].map((id) => projects.find((p) => p.id === id)?.ref).filter(Boolean).slice(0, 3); out.push(theirs.length ? tr('“{name}” is a quotation for {ref}, but {who} is on {other}.', { name: docTitle(quotes[0].title), ref, who: name(a), other: theirs.join(', ') }) : tr('“{name}” is a quotation for {ref}, and {who} is not on that project.', { name: docTitle(quotes[0].title), ref, who: name(a) })); });
  const lost = all.filter((a) => who(a).bounced); if (lost.length) out.push(tr('An earlier email to this address was not delivered: {list}.', { list: lost.join(', ') }));
  return out;
}

// ---------- facts of the project, put into the text with one click ----------
export const looksPolish = (text) => /[ąćęłńóśźż]/i.test(text) || /\b(dzien dobry|pozdrawiam|dziekuj)/i.test(text);
const longDay = (d, pl) => new Date(`${String(d).slice(0, 10)}T12:00:00`).toLocaleDateString(pl ? 'pl-PL' : 'en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const KIND = { survey: ['survey', 'pomiar'], delivery: ['delivery', 'dostawa'], install: ['fitting', 'montaż'], fitting: ['fitting', 'montaż'] };
// Only what is in the CRM today and still to come, worded for the client's language; the person sees the sentence first.
// A supplier gets no prices and no payments of the client.
export async function projectFacts(pid, { pl = false, supplier = false, offer = null } = {}) {
  const [d, bookings] = await Promise.all([store.getProject(pid), store.listBookings ? store.listBookings({ projectId: pid }).catch(() => []) : []]);
  const p = d.project, day = new Date().toISOString().slice(0, 10), out = [], done = new Set(), say = (en, pol) => (pl ? pol : en), add = (label, text) => out.push({ label, text });
  const when = (kind, at, firm) => { const k = KIND[kind]; if (!k || !at || String(at).slice(0, 10) < day || done.has(k[0])) return; done.add(k[0]); add(tr({ survey: 'Survey', delivery: 'Delivery', fitting: 'Fitting' }[k[0]]), say(`The ${k[0]} is ${firm ? 'booked' : 'planned'} for ${longDay(at, false)}.`, `${k[1][0].toUpperCase()}${k[1].slice(1)}: ${longDay(at, true)}${firm ? '' : ' (termin planowany)'}.`)); };
  [...(bookings || [])].sort((a, b) => String(a.starts_on).localeCompare(String(b.starts_on))).forEach((b) => when(b.kind, b.starts_on, true));
  when('survey', p.survey_at); when('delivery', p.delivery_at); when('install', p.install_at);
  if (!supplier && offer) {
    const net = Number(offer.amount), rate = Number(offer.vat_rate), title = `${offer.title}${offer.version && !offer.title.includes(offer.version) ? ` (${offer.version})` : ''}`;
    add(tr('Quotation'), offer.vat_rate == null ? say(`${title}: ${fmtGBP(net)} net.`, `${title}: ${fmtGBP(net)} netto.`) : rate ? say(`${title}: ${fmtGBP(net)} net, ${fmtGBP(net * (1 + rate / 100))} including VAT.`, `${title}: ${fmtGBP(net)} netto, ${fmtGBP(net * (1 + rate / 100))} z VAT.`) : say(`${title}: ${fmtGBP(net)}, no VAT.`, `${title}: ${fmtGBP(net)}, bez VAT.`));
  }
  const pays = supplier ? [] : d.payments || [], sum = (l) => fmtGBP(l.reduce((n, x) => n + Number(x.amount), 0)), next = pays.find((x) => !x.paid_at);
  if (pays.length) add(tr('Payments'), `${say(`Paid so far: ${sum(pays.filter((x) => x.paid_at))} of ${sum(pays)}.`, `Zapłacono dotąd: ${sum(pays.filter((x) => x.paid_at))} z ${sum(pays)}.`)}${next ? ` ${say(`Next: ${next.label}, ${fmtGBP(Number(next.amount))}`, `Następna: ${trIn('pl', next.label)}, ${fmtGBP(Number(next.amount))}`)}${next.due_date ? say(`, due ${longDay(next.due_date, false)}`, `, termin: ${longDay(next.due_date, true)}`) : ''}.` : ''}`);
  add(tr('Our reference'), say(`Our reference: ${p.ref}.`, `Nasz numer: ${p.ref}.`));
  if (p.location) add(tr('Site address'), say(`Site address: ${p.location}.`, `Adres budowy: ${p.location}.`));
  return out;
}
