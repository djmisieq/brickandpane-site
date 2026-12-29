// Quote builder for staff (admin.html#/quotes, 06.11.2026): a copy of the team's offer desk built in Grok
// (wind-jolly-fern-cobalt.grok.me). Five steps — client, products, installation, terms — and the printable estimate.
// Quotes and the firm details shared by all quotes live in Supabase (migration 0025, staff only); in demo mode they
// stay in this browser. The team prints the estimate (or saves it as PDF) and emails it; then "Send to the client"
// records that send with the PDF (migration 0026) and, on a project, puts the PDF in its Documents. Each quote keeps
// its revisions; the team sets its status (accepted / declined).
// The estimate is a priced document whose amounts, discount and lead time the team types in itself, so
// tests/audit.spec.js lets this file (and only this file) use those words.
import { store } from './store.js';
import { esc, $$, toast } from './core.js';
import { LANG, tr } from './i18n.js';
import { netOf } from './cost-net.js';
import { estimateMedia, inspectImage, maxPaperWidth, mediaSize, MEDIA_KINDS } from './estimate-media.js';
import { compose, currentOffer, offerText } from './mail-compose.js';
import { confirmClientAction } from './flows.js';

const t = (en, pl) => (LANG === 'pl' ? pl : en);

// ---------- fixed data (same as the Grok desk) ----------
const FIRM = { name: 'Brick & Pane', email: 'contact@brickandpane.co.uk', phone: '+44 7575 626 775', web: 'brickandpane.co.uk' };
const FIRM_DEFAULT = { preparedBy: '', replyEmail: FIRM.email, phone: FIRM.phone, accountName: '', bankName: '', sortCode: '', accountNumber: '', legalEntity: '', companyNo: '', vatRegistered: false };
const FRAMES = [
  { id: 'aluminium', en: 'Aluminium', pl: 'Aluminium' },
  { id: 'timber', en: 'Timber', pl: 'Drewno' },
  { id: 'pvc', en: 'PVC', pl: 'PVC' },
  { id: 'timber-alu', en: 'Timber-aluminium', pl: 'Drewno z aluminium na zewnątrz' },
];
const GROUPS = [
  { id: 'windows', en: 'Windows', pl: 'Okna' },
  { id: 'doors', en: 'Doors', pl: 'Drzwi' },
  { id: 'sliding', en: 'Sliding and folding', pl: 'Przesuwne i składane' },
  { id: 'facades', en: 'Facades and roof glazing', pl: 'Fasady i dach' },
];
const KINDS = [
  { id: 'casement', group: 'windows', en: 'Casement', pl: 'Rozwierne' },
  { id: 'tilt', group: 'windows', en: 'Tilt and turn', pl: 'Uchylno-rozwierne' },
  { id: 'sash', group: 'windows', en: 'Sliding sash', pl: 'Skrzynkowe' },
  { id: 'steellook', group: 'windows', en: 'Steel-look', pl: 'W stylu stali' },
  { id: 'fixed', group: 'windows', en: 'Fixed', pl: 'Stałe' },
  { id: 'loft', group: 'windows', en: 'Loft screen', pl: 'Przegroda loftowa' },
  { id: 'entrance', group: 'doors', en: 'Entrance door', pl: 'Drzwi wejściowe' },
  { id: 'french', group: 'doors', en: 'French doors', pl: 'Drzwi francuskie' },
  { id: 'garden', group: 'doors', en: 'Garden door', pl: 'Drzwi ogrodowe' },
  { id: 'side', group: 'doors', en: 'Side door', pl: 'Drzwi boczne' },
  { id: 'liftslide', group: 'sliding', en: 'Lift and slide', pl: 'Unoszono-przesuwne' },
  { id: 'slimslide', group: 'sliding', en: 'Slim sliding', pl: 'Wąskie przesuwne' },
  { id: 'bifold', group: 'sliding', en: 'Bi-fold', pl: 'Harmonijkowe' },
  { id: 'lantern', group: 'facades', en: 'Roof lantern', pl: 'Świetlik dachowy' },
  { id: 'rooflight', group: 'facades', en: 'Flat rooflight', pl: 'Płaskie okno dachowe' },
  { id: 'curtain', group: 'facades', en: 'Curtain wall', pl: 'Ściana kurtynowa' },
  { id: 'gable', group: 'facades', en: 'Glazed gable', pl: 'Przeszklony szczyt' },
  { id: 'shopfront', group: 'facades', en: 'Shopfront', pl: 'Witryna' },
];
const SPEC = [
  { key: 'material', en: 'Species or note', pl: 'Gatunek lub dopisek' },
  { key: 'opening', en: 'Opening', pl: 'Otwieranie' },
  { key: 'finish', en: 'Finish', pl: 'Wykończenie' },
  { key: 'glazing', en: 'Glazing', pl: 'Szklenie' },
  { key: 'bars', en: 'Bars and panels', pl: 'Szprosy i panele' },
  { key: 'hardware', en: 'Hardware', pl: 'Okucia' },
  { key: 'vents', en: 'Vents', pl: 'Nawiewniki' },
  { key: 'cill', en: 'Cill and trims', pl: 'Parapet i listwy' },
  { key: 'performance', en: 'Performance', pl: 'Parametry' },
  { key: 'security', en: 'Security', pl: 'Bezpieczeństwo' },
];
// Work the client or others arrange, printed as one list under installation (analysis item 9: supplier and fitter
// mails asked the same "who does this" questions on every job).
const BY_OTHERS = {
  making: { en: 'Making good of plaster and render around the new frames', pl: 'Uzupełnienie tynków i elewacji wokół nowych ram' },
  decoration: { en: 'Decoration', pl: 'Malowanie' },
  structure: { en: 'Lintels and structural openings', pl: 'Nadproża i otwory konstrukcyjne' },
  upstands: { en: 'Upstands and roof work for rooflights', pl: 'Podstawy i prace dachowe pod świetliki' },
  electrics: { en: 'Electrical work', pl: 'Prace elektryczne' },
  scaffolding: { en: 'Scaffolding', pl: 'Rusztowanie' },
  approvals: { en: 'Planning, Building Control and party wall matters', pl: 'Pozwolenia, Building Control i sprawy party wall' },
  clearing: { en: 'Clearing furniture, blinds and curtains', pl: 'Usunięcie mebli, rolet i zasłon' },
};
const INSTALL_KEYS = ['windows', 'rooflights', 'screens', 'protection', 'removal', 'boards', 'access', 'other'];
const INSTALL = {
  windows: { en: 'Install windows, doors and glazing', pl: 'Montaż okien, drzwi i przeszkleń', hintEn: 'Including sliders and facade elements. Fixings and perimeter sealing.', hintPl: 'Także przesuwne i elementy fasady. Mocowania i uszczelnienie obwodu.' },
  rooflights: { en: 'Roof lanterns and rooflights', pl: 'Świetliki i okna dachowe', hintEn: 'Fitted to upstands prepared by others.', hintPl: 'Na podstawach przygotowanych przez innych.' },
  screens: { en: 'Internal screens and doors', pl: 'Przegrody i drzwi wewnętrzne', hintEn: 'Fixed with suitable brackets and screws.', hintPl: 'Mocowanie na kotwach i wkrętach.' },
  protection: { en: 'Property protection', pl: 'Zabezpieczenie wnętrza', hintEn: 'Floors and the immediate work area.', hintPl: 'Podłogi i bezpośrednie miejsce pracy.' },
  removal: { en: 'Removal and disposal', pl: 'Demontaż i utylizacja', hintEn: 'Existing windows, doors and trims on this visit.', hintPl: 'Istniejące okna, drzwi i opaski z tej wizyty.' },
  boards: { en: 'Boards, architraves and making good', pl: 'Parapety, opaski i uzupełnienia', hintEn: 'Only the agreed extent.', hintPl: 'Tylko uzgodniony zakres.' },
  access: { en: 'Access, lifting and parking', pl: 'Wniesienie i parking', hintEn: 'Allowances stated for this site.', hintPl: 'Koszty dostępu uzgodnione dla tej budowy.' },
  other: { en: 'Other works or certification', pl: 'Inne prace lub certyfikat', hintEn: 'Only what is described on this line.', hintPl: 'Tylko to, co opisano przy tej pozycji.' },
};
const PAY = {
  deposit: { en: 'Deposit', pl: 'Zaliczka', triggerEn: 'On acceptance of this quote', triggerPl: 'Po akceptacji tej oferty' },
  interim: { en: 'Before delivery', pl: 'Przed dostawą', triggerEn: 'When the order is manufactured, before delivery', triggerPl: 'Gdy zamówienie jest wyprodukowane, przed dostawą' },
  balance: { en: 'Balance', pl: 'Reszta', triggerEn: 'After installation, or with delivery if supply only', triggerPl: 'Po montażu, a przy samej dostawie razem z dostawą' },
};
const STEPS = [
  { id: 'client', en: 'Client', pl: 'Klient' },
  { id: 'products', en: 'Products', pl: 'Produkty' },
  { id: 'install', en: 'Installation', pl: 'Montaż' },
  { id: 'terms', en: 'Terms', pl: 'Warunki' },
  { id: 'offer', en: 'Quote', pl: 'Oferta' },
];

// ---------- calculations (same rules as the Grok desk) ----------
const uid = () => crypto.randomUUID();
const r2 = (n) => (Number.isFinite(n) ? Math.round((n + 2 ** -52) * 100) / 100 : 0);
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const today = () => ymd(new Date());
const addDays = (s, n) => { const [y, m, d] = s.split('-').map(Number); const x = new Date(y || 2026, (m || 1) - 1, d || 1); x.setDate(x.getDate() + n); return ymd(x); };
const longDate = (s, lang) => {
  if (!s) return '';
  const [y, m, d] = s.split('-').map(Number);
  return !y || !m || !d ? s : new Date(y, m - 1, d).toLocaleDateString(lang === 'pl' ? 'pl-PL' : 'en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
};
const money = (n, lang) => new Intl.NumberFormat(lang === 'pl' ? 'pl-PL' : 'en-GB', { style: 'currency', currency: 'GBP' }).format(r2(n));
const size = (w, h, lang) => {
  const f = (v) => { const s = String(v ?? '').trim(); if (!s) return ''; const n = Number(s.replace(/\s/g, '').replace(',', '.')); return Number.isFinite(n) ? new Intl.NumberFormat(lang === 'pl' ? 'pl-PL' : 'en-GB', { maximumFractionDigits: 1 }).format(n) : s; };
  const a = f(w), b = f(h);
  return a && b ? `${a} × ${b} mm` : a ? `${a} mm` : b ? `${b} mm` : '';
};
const named = (list, id, lang) => { const x = list.find((i) => i.id === id); return x ? x[lang === 'pl' ? 'pl' : 'en'] : id; };
const audienceName = (a, lang) => ({ home: { en: 'For the home', pl: 'Dom' }, architect: { en: 'Specifier quote', pl: 'Dla projektanta' }, developer: { en: 'Package quote', pl: 'Dla budowy' } }[a] || { en: '', pl: '' })[lang === 'pl' ? 'pl' : 'en'];
const specRows = (p, lang) => [...(Number(p.uw) > 0 ? [{ label: 'Uw', value: `${String(p.uw).replace('.', lang === 'pl' ? ',' : '.')} W/m²K` }] : []),
  ...SPEC.flatMap((s) => { const v = String(p[s.key] ?? '').trim(); return v ? [{ label: lang === 'pl' ? s.pl : s.en, value: v }] : []; })];
// Part L (Approved Document L 2021, vol. 1, Table 4.2): limiting U-values for new and replacement windows, doors and
// rooflights in existing homes, extensions included. New homes are designed to better (about 1.2). Curtain walling
// and shopfronts follow other rules, so no hint. Check the current edition before relying on it.
const uwLimit = (p) => (['lantern', 'rooflight'].includes(p.kind) ? 2.2 : ['curtain', 'gable', 'shopfront'].includes(p.kind) ? null : 1.4);
const uwWarn = (p) => { const lim = uwLimit(p), u = Number(p.uw); return lim && u > lim ? t(`Above the Part L limit of ${lim} for existing homes.`, `Powyżej limitu Part L ${lim} dla istniejących domów.`) : ''; };
const itemTitle = (p, lang) => p.system.trim() || named(KINDS, p.kind, lang);
const stageName = (s, lang) => (s.label.trim() ? s.label.trim() : s.key === 'custom' ? (lang === 'pl' ? 'Etap' : 'Stage') : PAY[s.key][lang === 'pl' ? 'pl' : 'en']);
const stageWhen = (s, lang) => (s.trigger.trim() ? s.trigger.trim() : s.key === 'custom' ? '' : lang === 'pl' ? PAY[s.key].triggerPl : PAY[s.key].triggerEn);

const newProduct = () => ({ id: uid(), kind: 'casement', frame: 'aluminium', location: '', system: '', material: '', opening: '', finish: '', glazing: '', bars: '', hardware: '', vents: '', cill: '', performance: '', security: '', widthMm: '', heightMm: '', drawingRef: '', ref: '', qty: 1, unitPrice: 0, unitCost: 0, notes: '', showSpec: false });
const newInstallLines = () => INSTALL_KEYS.map((key) => ({ key, included: key === 'windows', detail: '', amount: 0 }));
const newPayments = () => [
  { id: uid(), key: 'deposit', percent: 40, label: '', trigger: '' },
  { id: uid(), key: 'interim', percent: 50, label: '', trigger: '' },
  { id: uid(), key: 'balance', percent: 10, label: '', trigger: '' },
];
function nextRef(all) {
  const y = new Date().getFullYear(); const re = new RegExp(`^BP-${y}-(\\d+)$`); let n = 0;
  for (const q of all) { const m = String(q.reference || '').match(re); if (m) n = Math.max(n, Number(m[1])); }
  return `BP-${y}-${String(n + 1).padStart(3, '0')}`;
}
const DEFAULT_LEAD = { en: 'About 10–12 weeks from drawing approval', pl: 'Około 10–12 tygodni od zatwierdzenia rysunków' };
function newQuote(all, f) {
  const d = today();
  return {
    id: uid(), reference: nextRef(all), revision: '00', date: d, validUntil: addDays(d, 30),
    customerName: '', billingAddress: '', email: '', phone: '', siteAddress: '', postcode: '', sameAddress: true,
    audience: 'home', preparedBy: f.preparedBy, leadTime: DEFAULT_LEAD[LANG === 'pl' ? 'pl' : 'en'], guarantee: '', projectNotes: '', internalNote: '',
    discount: 0, surveyDelivery: 0, customsCharge: 120, vatRate: 0, products: [], extras: [], installMode: 'none',
    installLines: newInstallLines(), siteNotes: '', exclusions: '', programme: '', certification: '',
    payments: newPayments(), paymentOnGross: false, docLang: LANG === 'pl' ? 'pl' : 'en', // the team's language by default (BP-K-47)
    termsNote: '', installCost: 0, deliveryCost: 0, contingencyPct: 0, markupPct: 30, updatedAt: Date.now(),
  };
}
function sampleQuote(all, f) {
  const q = newQuote(all, f);
  const a = { ...newProduct(), kind: 'liftslide', location: 'Rear extension', system: 'Lift and slide', glazing: 'Double glazed, warm-edge spacer', widthMm: '4200', heightMm: '2400', unitPrice: 8900, showSpec: true };
  const b = { ...newProduct(), kind: 'lantern', location: 'Kitchen roof', system: 'Roof lantern', widthMm: '2000', heightMm: '1500', unitPrice: 2400 };
  const c = { ...newProduct(), kind: 'sash', frame: 'timber', location: 'Front elevation', system: 'Sliding sash', material: 'Accoya', finish: 'Paint, off-white, both faces', widthMm: '920', heightMm: '1450', qty: 2, unitPrice: 1860, showSpec: true };
  return {
    ...q, customerName: 'Hannah Clarke', billingAddress: '42 Lantern Mews\nLondon', siteAddress: '42 Lantern Mews\nLondon', postcode: 'E8 3AA',
    email: 'hannah@example.com', phone: '07700 900123', leadTime: '10–12 weeks from the drawings you sign',
    guarantee: 'As stated for each system, with the care notes',
    projectNotes: 'The system named on each line is the system we make. Colours are confirmed on the survey drawings.',
    installMode: 'included',
    installLines: newInstallLines().map((l) => (l.key === 'windows' ? { ...l, included: true, amount: 1600 } : l.key === 'rooflights' ? { ...l, included: true, amount: 480 } : { ...l, included: false })),
    siteNotes: 'Please move furniture away from the openings before we arrive.', programme: 'One visit, two days, after the frames are on site',
    products: [a, b, c],
  };
}
const QUOTE_OPTIONS = ['A', 'B'];
const itemOption = (p) => QUOTE_OPTIONS.includes(p.option) ? p.option : '';
const hasOptions = (q) => q.products.some(itemOption);
const optionHasItems = (q, option) => q.products.some((p) => !itemOption(p) || itemOption(p) === option);
const issuedOption = (q) => hasOptions(q) && QUOTE_OPTIONS.includes(q.issueOption) && optionHasItems(q, q.issueOption) ? q.issueOption : '';
const isComparison = (q) => hasOptions(q) && !issuedOption(q);
const optionName = (option, lang) => lang === 'pl' ? `Wariant ${option}` : `Option ${option}`;
const optionRequired = () => t('Choose the option to issue first.', 'Najpierw wybierz wariant do wystawienia.');
const priceInPence = (p) => Math.round(r2(p.qty * p.unitPrice) * 100);
const sumPence = (items) => items.reduce((sum, { product }) => sum + priceInPence(product), 0);

function allocatePrices(items, fees) {
  const price = sumPence(items);
  let priced = 0, allocated = 0;
  return items.map(({ product }) => {
    const amount = priceInPence(product);
    priced += amount;
    const throughLine = price > 0 ? Math.round(fees * priced / price) : 0;
    const total = (amount + throughLine - allocated) / 100;
    allocated = throughLine;
    return total;
  });
}

function estimateItems(q, option) {
  const items = q.products.map((product, index) => ({ product, index }));
  const fees = Math.round((Number(q.surveyDelivery || 0) + Number(q.customsCharge || 0)) * 100);
  if (!option) return { items, itemPrices: allocatePrices(items, fees) };

  const shared = items.filter(({ product }) => !itemOption(product));
  const alternatives = Object.fromEntries(QUOTE_OPTIONS.map((choice) => [choice, items.filter(({ product }) => itemOption(product) === choice)]));
  const base = sumPence(shared), a = sumPence(alternatives.A), b = sumPence(alternatives.B);
  // One common allocation across both options. Each option still includes the whole freight and customs amount.
  const share = base <= 0 ? 0 : a <= 0 || b <= 0 ? fees : Math.round(fees * base / (base + (a + b) / 2));
  const sharedPrices = allocatePrices(shared, share), alternativePrices = allocatePrices(alternatives[option], fees - share);
  const prices = new Map([
    ...shared.map(({ index }, i) => [index, sharedPrices[i]]),
    ...alternatives[option].map(({ index }, i) => [index, alternativePrices[i]]),
  ]);
  const included = items.filter(({ index }) => prices.has(index));
  return { items: included, itemPrices: included.map(({ index }) => prices.get(index)) };
}
function totals(q, option = issuedOption(q)) {
  const { items, itemPrices } = estimateItems(q, option || (hasOptions(q) ? 'A' : ''));
  const productNet = r2(itemPrices.reduce((sum, amount) => sum + amount, 0));
  const discount = r2(q.discount);
  const installNet = q.installMode === 'none' ? 0 : r2(q.installLines.filter((l) => l.included).reduce((s, l) => s + r2(l.amount), 0));
  // Extras (analysis item 7): lines such as scaffolding or a parking permit, in the total. Options are priced but
  // stay outside it until the client takes them.
  const extras = (q.extras || []).filter((x) => x.kind === 'extra'), extrasNet = r2(extras.reduce((s, x) => s + r2(x.amount), 0));
  const net = r2(productNet - discount + extrasNet + (q.installMode === 'included' ? installNet : 0));
  return { productNet, discount, items, itemPrices, extrasNet, installNet, net, units: items.reduce((s, { product }) => s + (Number(product.qty) || 0), 0) };
}
// Margin while pricing (audit K3): the team's own costs per line and for installation, never printed. Installation
// priced separately is still our sale, so it counts here even though it is outside the quote's main total.
// Our installation cost (analysis item 9): from the fitters when their days are typed in (days × fitters × day rate,
// plus travel and parking, plus the survey visit), otherwise the lump sum. Staff only, never printed.
const fitCost = (q) => r2((Number(q.fitDays) || 0) * (Number(q.fitCrew) || 0) * (Number(q.fitRate) || 0) + (Number(q.fitTravel) || 0) + (Number(q.fitSurvey) || 0));
const fitLine = (q) => ((Number(q.fitDays) || 0) > 0
  ? `${t('Installation cost', 'Koszt montażu')}: <strong>${esc(money(fitCost(q), 'en'))}</strong>`
  : `${t('Installation cost', 'Koszt montażu')}: ${esc(money(Number(q.installCost) || 0, 'en'))} ${t('(lump sum)', '(ryczałt)')}`);
const installCostOf = (q) => ((Number(q.fitDays) || 0) > 0 ? fitCost(q) : Number(q.installCost) || 0);
function marginOf(q) {
  const tot = totals(q);
  const sale = r2(tot.net + (q.installMode === 'separate' ? tot.installNet : 0));
  // Survey and delivery are sold (in the net total) and also cost us: freight from the factory, racks, the survey.
  const base = r2(tot.items.reduce((s, { product }) => s + r2(product.qty * (Number(product.unitCost) || 0)), 0) + (q.installMode === 'none' ? 0 : installCostOf(q)) + (Number(q.deliveryCost) || 0)
    + (q.extras || []).filter((x) => x.kind === 'extra').reduce((s, x) => s + (Number(x.cost) || 0), 0));
  // A reserve for what moves after the survey, the exchange rate on a factory order, transport damage: cost, never shown.
  const reserve = r2((base * (Number(q.contingencyPct) || 0)) / 100), cost = r2(base + reserve);
  return { sale, base, reserve, cost, margin: r2(sale - cost), pct: sale > 0 ? Math.round(((sale - cost) / sale) * 1000) / 10 : null, markup: cost > 0 ? Math.round(((sale - cost) / cost) * 1000) / 10 : null };
}
const paySum = (q) => r2(q.payments.reduce((s, p) => s + (Number(p.percent) || 0), 0));
const payOk = (q) => Math.abs(paySum(q) - 100) < 0.05;
function payAmounts(stages, base, exact) {
  const out = stages.map((s) => r2((base * (Number(s.percent) || 0)) / 100));
  if (!exact || !out.length) return out;
  out[out.length - 1] = r2(out[out.length - 1] + r2(base - out.reduce((a, b) => a + b, 0))); // pennies go to the last stage
  return out;
}
const units = (n, lang) => {
  if (lang === 'pl') { if (n === 1) return '1 element'; const a = n % 10, b = n % 100; return a >= 2 && a <= 4 && (b < 12 || b > 14) ? `${n} elementy` : `${n} elementów`; }
  return n === 1 ? '1 unit' : `${n} units`;
};
const scopeName = (q, lang) => (lang === 'pl'
  ? { included: 'Dostawa i montaż', separate: 'Dostawa, montaż osobno' }[q.installMode] || 'Tylko dostawa'
  : { included: 'Supply and installation', separate: 'Supply, installation separate' }[q.installMode] || 'Supply only');
const scopeShort = (q) => ({ included: t('With installation', 'Z montażem'), separate: t('Installation separate', 'Montaż osobno') }[q.installMode] || t('Supply only', 'Tylko dostawa'));
function intro(q, tot) {
  const pl = q.docLang === 'pl';
  const place = (q.sameAddress ? q.billingAddress : q.siteAddress).split('\n').map((s) => s.trim()).find(Boolean) || (pl ? 'wskazaną nieruchomość' : 'the property below');
  if (tot.units === 0) return pl ? `Okna, drzwi i przeszklenia na zamówienie — ${place}.` : `Made-to-order windows, doors and glazing for ${place}.`;
  const u = units(tot.units, q.docLang);
  if (pl) return q.installMode === 'included' ? `Dostawa i montaż ${u} na zamówienie — ${place}.` : q.installMode === 'separate' ? `Dostawa ${u} na zamówienie — ${place}. Montaż jest wyceniony osobno, pod spodem.` : `Dostawa ${u} na zamówienie — ${place}.`;
  return q.installMode === 'included' ? `Supply and installation of ${u}, made to order, for ${place}.` : q.installMode === 'separate' ? `Supply of ${u}, made to order, for ${place}. Installation is quoted separately below.` : `Supply only of ${u}, made to order, for ${place}.`;
}
const addrLines = (addr, postcode) => {
  const lines = String(addr || '').split('\n').map((s) => s.trim()).filter(Boolean);
  const pc = String(postcode || '').trim();
  if (pc && !lines.some((l) => l.toLowerCase().includes(pc.toLowerCase()))) lines.push(pc);
  return lines;
};

// ---------- loading old or partial records ----------
function normProduct(p) {
  const k = String(p.kind ?? '');
  const kind = KINDS.some((x) => x.id === k) ? k : { stable: 'side', aluclad: 'casement', screen: 'loft', other: 'fixed' }[k] ?? 'casement';
  let frame = FRAMES.some((f) => f.id === p.frame) ? p.frame : undefined;
  if (!frame) { const m = String(p.material ?? ''); frame = k === 'aluclad' ? 'timber-alu' : /pvc|upvc/i.test(m) ? 'pvc' : /aluminium|aluminum/i.test(m) ? 'aluminium' : 'timber'; }
  return { ...newProduct(), ...p, id: p.id || uid(), kind, frame, ref: String(p.ref ?? ''), unitCost: Number(p.unitCost) || 0 };
}
function normQuote(raw, f) {
  if (!raw || typeof raw.id !== 'string') return null;
  const base = newQuote([], f);
  const lines = new Map((raw.installLines ?? []).map((l) => [l.key, l]));
  return {
    ...base, ...raw, id: raw.id, reference: raw.reference || base.reference,
    audience: ['home', 'architect', 'developer'].includes(raw.audience) ? raw.audience : 'home',
    products: Array.isArray(raw.products) ? raw.products.map(normProduct) : [],
    extras: Array.isArray(raw.extras) ? raw.extras.filter((x) => x && typeof x === 'object').map((x) => ({ id: String(x.id || uid()), kind: x.kind === 'option' ? 'option' : 'extra', label: String(x.label ?? ''), amount: r2(Number(x.amount) || 0), cost: r2(Number(x.cost) || 0) })) : [],
    installLines: INSTALL_KEYS.map((key) => { const l = lines.get(key); return { key, included: !!l?.included, detail: l?.detail ?? '', amount: r2(l?.amount ?? 0) }; }),
    payments: Array.isArray(raw.payments) && raw.payments.length ? raw.payments.map((s) => ({ id: s.id || uid(), key: s.key || 'custom', percent: Number(s.percent) || 0, label: s.label || '', trigger: s.trigger || '' })) : base.payments,
    docLang: raw.docLang === 'pl' ? 'pl' : 'en',
    // Current estimates use the agreed figure. Issued documents keep their recorded send totals.
    vatRate: 0, paymentOnGross: false, customsCharge: Number(raw.customsCharge) || 0,
    installCost: Number(raw.installCost) || 0, ...Object.fromEntries(['fitDays', 'fitCrew', 'fitRate', 'fitTravel', 'fitSurvey'].map((k) => [k, Number(raw[k]) || 0])),
    byOthers: Array.isArray(raw.byOthers) ? raw.byOthers.filter((k) => BY_OTHERS[k]) : [], deliveryCost: Number(raw.deliveryCost) || 0, contingencyPct: Number(raw.contingencyPct) || 0,
    markupPct: raw.markupPct == null || raw.markupPct === '' || !Number.isFinite(Number(raw.markupPct)) ? 30 : Number(raw.markupPct),
    installMode: ['included', 'separate'].includes(raw.installMode) ? raw.installMode : 'none',
    updatedAt: Number(raw.updatedAt) || Date.now(),
  };
}
const normFirm = (raw) => ({ ...FIRM_DEFAULT, ...(raw || {}), vatRegistered: false });

// ---------- sends and status (migration 0026) ----------
const STATUS = {
  draft: { en: 'Draft', pl: 'Szkic' }, sent: { en: 'Sent', pl: 'Wysłana' },
  accepted: { en: 'Accepted', pl: 'Zaakceptowana' }, declined: { en: 'Declined', pl: 'Odrzucona' },
};
const KIND = { new: { en: 'new quote', pl: 'nowa oferta' }, revision: { en: 'revision', pl: 'rewizja' }, resend: { en: 'sent again, no changes', pl: 'ponownie, bez zmian' } };
const MAX_PDF = 10 * 1024 * 1024;
let log = { meta: new Map(), sends: [] }; // what the server keeps beside the builder's JSON
let sendForm = null; // { quoteId, file, error, busy }

const metaOf = (q) => log.meta.get(q.id) || { id: q.id, status: 'draft', status_source: null };
const sendsOf = (q) => log.sends.filter((s) => s.quote_id === q.id).sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
const setMeta = (id, patch) => log.meta.set(id, { ...metaOf({ id }), ...patch });
const statusName = (s) => t(STATUS[s]?.en ?? s, STATUS[s]?.pl ?? s);
const statusTag = (q) => { const m = metaOf(q), last = sendsOf(q)[0]; return `<span class="tag q-st q-st-${esc(m.status)}">${esc(statusName(m.status))}${m.status !== 'draft' && last ? ` · rev ${esc(last.revision)}` : ''}</span>`; };
// What the client sees, so the CRM can tell a changed quote from the one sent: no timestamps, private note or UI flags.
const stable = (v) => (Array.isArray(v) ? `[${v.map(stable).join(',')}]` : v && typeof v === 'object' ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stable(v[k])}`).join(',')}}` : JSON.stringify(v ?? null));
const content = (q) => { const { updatedAt, revision, internalNote, projectId, installCost, deliveryCost, contingencyPct, markupPct, fitDays, fitCrew, fitRate, fitTravel, fitSurvey, byOthers, ...rest } = q; void updatedAt; void revision; void internalNote; void projectId; void installCost; void deliveryCost; void contingencyPct; void markupPct; void fitDays; void fitCrew; void fitRate; void fitTravel; void fitSurvey; const { extras, ...base } = rest; return stable({ ...base, ...(byOthers?.length ? { byOthers } : {}), ...(extras?.length ? { extras: extras.map(({ cost, ...x }) => { void cost; return x; }) } : {}), products: (base.products || []).map(({ showSpec, unitCost, ref, ...p }) => { void showSpec; void unitCost; return ref ? { ...p, ref } : p; }) }); }; // an empty code is the same as none (older sends had no code)
export const nextRevision = (r) => {
  const s = String(r ?? '').trim();
  if (/^\d+$/.test(s)) return String(Number(s) + 1).padStart(Math.max(2, s.length), '0');
  if (/^[A-Ya-y]$/.test(s)) return String.fromCharCode(s.charCodeAt(0) + 1);
  return s ? `${s}.1` : '01';
};
// new: never sent. revision: the content (or the number) changed since the last send. resend: the same thing again.
// bump: the content changed but the number did not, so it must change before the PDF is saved.
function sendPlan(q) {
  const last = sendsOf(q)[0];
  if (!last) return { kind: 'new', last: null, bump: false };
  const changed = content(q) !== content(last.snapshot || {});
  if (changed) return { kind: 'revision', last, bump: q.revision.trim() === last.revision };
  return { kind: q.revision.trim() === last.revision ? 'resend' : 'revision', last, bump: false };
}
const pdfBase = (q) => `Brick-and-Pane-${q.reference}-rev${q.revision.trim() || '00'}${hasOptions(q) ? (issuedOption(q) ? `-option-${issuedOption(q)}` : '-comparison') : ''}`.replace(/[^\w.-]+/g, '-');
// The PDF made in the browser from the estimate on screen (no print dialog, no download and upload again).
// html2pdf.js 0.14.0 (MIT, html2canvas + jsPDF) is kept in js/vendor and loaded only when a PDF is made: the CRM's
// CSP runs scripts from this site alone. The pages are images of the estimate, A4, with items kept whole.
let pdfLib = null;
const loadPdfLib = () => (pdfLib ||= new Promise((ok, fail) => {
  if (window.html2pdf) { ok(window.html2pdf); return; }
  const s = document.createElement('script'); s.src = new URL('../vendor/html2pdf.bundle.min.js', import.meta.url).href;
  s.onload = () => ok(window.html2pdf); s.onerror = () => { pdfLib = null; fail(new Error('pdf')); }; document.head.append(s);
}));
const mediaCache = new Map();
const mediaUploads = new Set();
const mediaText = {
  drawing: { en: 'Drawing', pl: 'Rysunek' },
  photo: { en: 'Product photo', pl: 'Zdjęcie produktu' },
};
const mediaError = () => t('An estimate image could not be opened. Check your connection or replace the file.', 'Nie udało się otworzyć obrazu. Sprawdź połączenie lub wybierz plik ponownie.');
const mediaPending = () => t('Please wait for the estimate image to finish uploading.', 'Poczekaj na zapis obrazu do wyceny.');
const mediaChanged = () => t('The estimate changed. Generate the PDF again.', 'Wycena się zmieniła. Wygeneruj PDF ponownie.');
const filenameExt = /\.(?:png|jpg)$/;
function readMedia(path) {
  if (!mediaCache.has(path)) {
    const read = estimateMedia(path, store);
    mediaCache.set(path, read);
    if (mediaCache.size > 12) mediaCache.delete(mediaCache.keys().next().value);
    read.catch(() => { if (mediaCache.get(path) === read) mediaCache.delete(path); });
  }
  return mediaCache.get(path);
}
async function resolveMedia(el, forExport = false) {
  await Promise.all($$('img[data-estimate-image]', el).map(async (image) => {
    const state = image.parentElement.querySelector('[data-estimate-image-status]');
    try {
      image.src = await readMedia(image.dataset.estimateImage);
      image.hidden = false;
      await image.decode();
      state.hidden = true;
    } catch {
      image.hidden = true;
      state.textContent = mediaError();
      state.hidden = false;
      if (forExport) throw new Error(mediaError());
    }
  }));
}
function checkMedia(q) {
  if (mediaUploads.has(q.id)) throw new Error(mediaPending());
  const products = isComparison(q) ? q.products : totals(q).items.map(({ product }) => product);
  if (products.some((p) => p.drawing && p.drawingMm &&
      (Number(p.drawingMm) < 1 || Number(p.drawingMm) > maxPaperWidth(p.drawing) || !Number.isFinite(Number(p.drawingMm))))) {
    throw new Error(t('Check the drawing width in Products so the image fits on A4.', 'Sprawdź szerokość rysunku w Produktach, żeby zmieścił się na A4.'));
  }
}
async function saveMedia(el) {
  const q = current(), p = q?.products.find((row) => row.id === el.closest('[data-pid]')?.dataset.pid);
  const kind = el.dataset.estimateFile, file = el.files?.[0];
  if (!p || !file || !MEDIA_KINDS.includes(kind) || metaOf(q).status === 'accepted' || mediaUploads.has(q.id)) return;
  mediaUploads.add(q.id);
  el.disabled = true;
  const state = el.closest('.q-media').querySelector('[data-q-media-status]');
  state.textContent = t('Saving image…', 'Zapisuję obraz…');
  try {
    let details;
    try { details = await inspectImage(file); } catch (error) {
      throw new Error(error.message === 'size'
        ? t('Choose a PNG or JPEG up to 5 MB and 24 megapixels that fits on the page.', 'Wybierz PNG lub JPEG do 5 MB i 24 megapikseli o proporcjach mieszczących się na stronie.')
        : t('Choose a valid PNG or JPEG image.', 'Wybierz poprawny obraz PNG lub JPEG.'));
    }
    const path = await store.saveEstimateMedia(q.id, file, details.type);
    if (!quotes.includes(q) || !q.products.includes(p)) return;
    p[kind] = { path, name: file.name.slice(0, 200), width: details.width, height: details.height };
    if (kind === 'drawing' && Number(p.drawingMm) > maxPaperWidth(p.drawing)) p.drawingMm = '';
    touch(q);
    await flush();
    if (dirty.has(q.id)) throw new Error(t('The image is uploaded, but the estimate did not save. Try again before closing.', 'Obraz przesłano, ale wycena nie została zapisana. Spróbuj ponownie przed zamknięciem.'));
    if (current() === q && root?.isConnected && routeIsEstimate(q.id)) {
      const y = scrollY;
      draw();
      scrollTo(0, y);
      root.querySelector(`[data-pid="${CSS.escape(p.id)}"] [data-estimate-file="${kind}"]`)?.focus({ preventScroll: true });
    }
  } catch (error) {
    toast(error.message, { tone: 'error' });
  } finally {
    mediaUploads.delete(q.id);
    state.textContent = '';
    el.disabled = false;
    el.value = '';
  }
}
const routeIsEstimate = (id) => location.hash.split('?')[0] === `#/quotes/${id}`;

async function makePdf(q) {
  checkMedia(q);
  const html2pdf = await loadPdfLib(), el = root.querySelector('.offer');
  if (!el) throw new Error('no estimate');
  el.classList.add('is-pdf');
  try {
    await resolveMedia(el, true);
    const blob = await html2pdf().set({
      margin: [12, 12, 14, 12], image: { type: 'jpeg', quality: 0.9 },
      html2canvas: { scale: 2, backgroundColor: '#ffffff', ignoreElements: (n) => n.classList?.contains('no-print') },
      jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait', compress: true },
      pagebreak: { mode: ['css', 'legacy'], avoid: ['.of-item', '.of-item-media figure', '.of-keep', '.of-row'] },
    }).from(el).outputPdf('blob');
    return new File([blob], `${pdfBase(q)}.pdf`, { type: 'application/pdf' });
  } finally { el.classList.remove('is-pdf'); }
}
// ---------- the project a quote belongs to (migration 0038, CRM audit K2) ----------
// The builder's JSON names it (projectId) once a person chose it; quotes.project_id on the server also holds what was
// linked before that.
let projectsList = [];
const projectOf = (q) => (q.projectId === '' ? null : q.projectId || metaOf(q).project_id || null); // '' = "No project" chosen: unpinned
const projectRow = (q) => projectsList.find((p) => p.id === projectOf(q)) || null;
// Enquiry wording to the builder's: what the client's openings were, as the first product lines.
const KIND_OF = { 'lift-slide': 'liftslide', sliding: 'slimslide', bifold: 'bifold', hinged: 'french', windows: 'casement', facades: 'curtain', rooflights: 'lantern' };
const FRAME_OF = { alu: 'aluminium', timber: 'timber', pvc: 'pvc', alutimber: 'timber-alu' };

// The CRM's one search (app bar): quotes by reference, client, email or site.
export async function findQuotes(q) {
  if (!q) return [];
  await flush(); await load();
  return quotes.filter((x) => [x.reference, x.customerName, x.email, x.company, x.siteAddress, x.postcode].filter(Boolean).join(' ').toLowerCase().includes(q))
    .map((x) => ({ id: x.id, reference: x.reference, customer: x.customerName.trim(), site: [x.siteAddress, x.postcode].filter((s) => String(s || '').trim()).join(', ') }));
}
// Today's follow-ups (trade practice: quotes chased early win more): sent quotes still waiting for an answer.
export async function sentQuotes() {
  await flush(); await load();
  return quotes.filter((q) => metaOf(q).status === 'sent').map((q) => {
    const last = sendsOf(q)[0], pr = projectRow(q);
    return { id: q.id, reference: q.reference, customer: q.customerName.trim(), project: pr ? `${pr.ref} · ${pr.name}` : '', sentAt: last?.created_at || null, validUntil: q.validUntil || null };
  }).filter((x) => x.sentAt);
}
// The project card's list of its quotes.
export async function projectQuotes(pid) {
  await flush(); await load();
  return quotes.filter((q) => projectOf(q) === pid).sort((a, b) => b.updatedAt - a.updatedAt).map((q) => {
    // The amount the client was sent, not the one being edited (BP-K-44); changes not sent yet said apart.
    const last = sendsOf(q)[0], working = isComparison(q) ? null : totals(q).net;
    const sent = last ? Number(last.total) : null;
    return { id: q.id, reference: q.reference, revision: last?.revision || q.revision, total: sent ?? working, unsent: sent != null && working != null && Math.abs(sent - working) > 0.5 ? working : null, status: metaOf(q).status, statusName: statusName(metaOf(q).status), lang: q.docLang };
  });
}
// "New quote" on a project card: client, site and openings come along, so nobody types them twice.
export async function newQuoteFor(d, crm = null) {
  if (!quotes) await load();
  const p = d.project, c = p.owner && p.owner.role !== 'staff' ? p.owner : null, inv = (d.invites || [])[0];
  // No portal client yet: the project's main contact or client company from People & companies (BP-K-09).
  const k = c ? null : crm;
  const q = newQuote(quotes, firm);
  Object.assign(q, {
    projectId: p.id,
    customerName: c?.company || c?.full_name || k?.company || k?.name || '', email: c?.email || inv?.email || k?.email || '', phone: c?.phone || k?.phone || '',
    siteAddress: p.location || '', sameAddress: !p.location,
    audience: c?.account_type === 'homeowner' ? 'home' : c?.account_type === 'developer' ? 'developer' : 'architect',
    products: (d.openings || []).map((o) => ({ ...newProduct(), kind: KIND_OF[o.system] || 'casement', ref: o.ref || '', widthMm: o.width_mm ? String(o.width_mm) : '', heightMm: o.height_mm ? String(o.height_mm) : '', qty: Number(o.qty) || 1, notes: o.notes || '' })),
  });
  await saveNewQuote(q);
  return q.id;
}

// ---------- state and saving ----------
let quotes = null; // loaded once, refreshed whenever the list is shown
let firm = { ...FIRM_DEFAULT };
let openId = null;
let step = 'client';
let pendingDelete = null;
let root = null;
const dirty = new Set();
let firmDirty = false;
let saveTimer = null;
let chain = Promise.resolve();

const current = () => quotes?.find((q) => q.id === openId) || null;
async function load() {
  const [list, settings, h] = await Promise.all([store.listQuotes(), store.getQuoteSettings(), store.quoteLog().catch(() => null)]);
  firm = normFirm(settings);
  quotes = list.flatMap((r) => { const q = normQuote(r, firm); return q ? [q] : []; });
  log = { meta: new Map((h?.meta || []).map((m) => [m.id, m])), sends: h?.sends || [] };
  projectsList = await store.listProjects().catch(() => []);
  projCosts.clear(); // supplier quotes entered on the project since are read again
}
function flush() {
  clearTimeout(saveTimer);
  const ids = [...dirty]; dirty.clear();
  const doFirm = firmDirty; firmDirty = false;
  for (const id of ids) {
    const q = quotes?.find((x) => x.id === id);
    if (q) chain = chain.then(() => store.saveQuote(JSON.parse(JSON.stringify(q)))).catch((e) => { dirty.add(id); toast(e.message); });
  }
  if (doFirm) chain = chain.then(() => store.saveQuoteSettings({ ...firm })).catch((e) => { firmDirty = true; toast(e.message); });
  return chain;
}
const later = () => { clearTimeout(saveTimer); saveTimer = setTimeout(flush, 600); };
function touch(q) { if (q.issueOption && !issuedOption(q)) delete q.issueOption; q.updatedAt = Date.now(); dirty.add(q.id); later(); }
addEventListener('pagehide', () => { flush(); });
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush(); });

// ---------- small building blocks ----------
const field = (label, control, hint = '', cls = '') => `<label class="field q-field ${cls}"><span class="q-lab">${esc(label)}</span>${control}${hint ? `<span class="hint">${esc(hint)}</span>` : ''}</label>`;
const text = (b, value, ph = '', type = 'text') => `<input type="${type}" data-b="${esc(b)}" value="${esc(value)}"${ph ? ` placeholder="${esc(ph)}"` : ''}>`;
const area = (b, value, ph = '', rows = 3) => `<textarea data-b="${esc(b)}" rows="${rows}"${ph ? ` placeholder="${esc(ph)}"` : ''}>${esc(value)}</textarea>`;
const num = (b, value, ph = '0') => `<input type="text" inputmode="decimal" class="q-numin" data-b="${esc(b)}" data-t="num" value="${value ? esc(String(value)) : ''}" placeholder="${esc(ph)}">`;
const qty = (b, value) => `<input type="text" inputmode="numeric" class="q-numin" data-b="${esc(b)}" data-t="int" value="${value ? esc(String(value)) : ''}" placeholder="1">`;
const check = (b, on, label, hint = '') => `<label class="q-check"><input type="checkbox" data-b="${esc(b)}" data-re ${on ? 'checked' : ''}><span>${esc(label)}${hint ? `<small>${esc(hint)}</small>` : ''}</span></label>`;
const head = (kicker, title, textLine) => `<header class="q-head"><span class="eyebrow">${esc(kicker)}</span><h2>${esc(title)}</h2><p>${esc(textLine)}</p></header>`;
const cards = (act, value, items) => `<div class="q-cards">${items.map(([id, title, line]) => `<button type="button" class="q-card" data-act="${act}" data-v="${id}" aria-pressed="${value === id}"><strong>${esc(title)}</strong><span>${esc(line)}</span></button>`).join('')}</div>`;
const ICON = {
  up: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="m6 15 6-6 6 6"/></svg>',
  down: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>',
  bin: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>',
  print: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M7 9V3h10v6M7 17H4v-7h16v7h-3M7 14h10v7H7z"/></svg>',
};
const MARK = '<svg class="brand-mark" viewBox="0 0 32 32" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="2" width="28" height="28"/><rect x="8" y="8" width="16" height="18" stroke-width="1.6"/><path d="M15.2 8v18M17.8 8v18" stroke-width="1.6"/></svg>';

// ---------- the estimate the client gets (EN or PL, whatever the quote's language is) ----------
function words(lang) {
  const p = lang === 'pl';
  return {
    estimate: p ? 'Oferta' : 'Estimate',
    tagline: p ? 'Okna, drzwi i przeszklone fasady' : 'Windows, doors and glazed facades',
    line: p ? 'Na zamówienie i z montażem. Londyn.' : 'Made to order and fitted. London.',
    products: p ? 'Produkty' : 'Products', discount: p ? 'Rabat' : 'Discount',
    options: p ? 'Opcje poza sumą' : 'Options, not in the total',
    optionsNote: p ? 'Do wyboru. Każdą opcję, którą Państwo wybiorą, doliczamy do sumy.' : 'Yours to choose. Each one you take is added to the total.',
    installation: p ? 'Montaż' : 'Installation', included: p ? 'w cenie' : 'included',
    total: p ? 'Razem' : 'Total',
    sterling: p ? 'Kwoty w funtach brytyjskich.' : 'Amounts in pounds sterling.',
    separateTitle: p ? 'Montaż — osobna wycena' : 'Installation, quoted separately',
    separateNote: p ? 'Ta kwota nie wchodzi w sumę powyżej i jest fakturowana osobno.' : 'This amount is not part of the total above. It is invoiced on its own.',
    each: p ? 'szt.' : 'each', site: p ? 'Adres realizacji' : 'Site', preparedBy: p ? 'Przygotował' : 'Prepared by',
    valid: p ? 'Ważna do' : 'Valid until', revision: p ? 'Rewizja' : 'Revision', next: p ? 'Jak to idzie dalej' : 'What happens next',
    lead: p ? 'Czas realizacji' : 'Lead time', guarantee: p ? 'Gwarancja' : 'Guarantee',
    terms: p
      ? 'Wycena opiera się na przekazanych danych. Termin pomiaru ustalamy dla projektu, a specyfikację potwierdzamy przed produkcją. Czas realizacji liczy się od zatwierdzenia rysunków.'
      : 'This estimate is based on the information you supplied. We agree the survey timing for each project and confirm the specification before production. Lead time runs from drawing approval.',
    promise: {
      home: p ? 'Termin pomiaru ustalamy dla projektu. Szczegóły potwierdzamy przed produkcją.' : 'We agree the survey timing for your project and confirm details before manufacture.',
      architect: p ? 'Przegląd rysunków przed produkcją. Parametry tylko tam, gdzie są wpisane.' : 'Drawing review before manufacture. Performance figures only where this quote states them.',
      developer: p ? 'Program i termin pomiaru ustalamy dla projektu.' : 'We confirm the programme and survey timing for each project.',
    },
    payment: p ? 'Płatność' : 'Payment',
    basisPlain: p ? 'Etapy liczone od tej kwoty.' : 'Stages are shares of this total.',
    mismatch: p ? 'Procenty etapów nie sumują się do 100% — proszę to uzgodnić przed akceptacją.' : 'These percentages do not add up to 100%. Please agree the split before acceptance.',
    bank: p ? 'Przelew' : 'Bank transfer', sort: 'Sort code', accountNo: p ? 'Numer konta' : 'Account number', payRef: p ? 'Tytuł' : 'Reference',
    acceptance: p ? 'Akceptacja' : 'Acceptance',
    acceptLine: p ? 'Potwierdzam systemy, wymiary i kwotę tej oferty.' : 'I confirm the systems, the sizes and the total in this quote.',
    signature: p ? 'Podpis i data' : 'Signature and date', customer: p ? 'Klient' : 'Customer',
    emptyInstall: p ? 'Montaż jest w zakresie. Szczegóły potwierdzimy na pomiarze.' : 'Installation is included. The detailed scope is confirmed at survey.',
    sitePrep: p ? 'Po stronie klienta' : 'Before we arrive', exclusions: p ? 'Poza zakresem' : 'Not included',
    standardExclusion: p
      ? 'O ile nie wpisano wyżej: malowanie, prace konstrukcyjne i uzupełnienia poza uzgodnionym zakresem nie wchodzą w cenę.'
      : 'Unless it is listed above, decoration, structural work and making good beyond the agreed items are not included.',
    byOthers: p ? 'Po stronie innych' : 'By others',
    programme: p ? 'Program' : 'Programme', certification: p ? 'Certyfikat' : 'Certification', notes: p ? 'Uwagi' : 'Notes',
    drawing: p ? 'Rysunek' : 'Drawing', supplier: p ? 'Sprzedawca' : 'Supplier', legal: p ? 'Podmiot' : 'Legal entity',
    companyNo: p ? 'Nr spółki' : 'Company no.', missingName: p ? 'Imię klienta' : 'Customer name',
    noItems: p ? 'Brak pozycji.' : 'No items yet.',
  };
}
const row = (label, value, strong = false) => `<div class="of-row${strong ? ' is-strong' : ''}"><span>${esc(label)}</span><span>${esc(value)}</span></div>`;
const labelled = (label, value) => (value ? `<p><span class="of-label">${esc(label)}</span>${esc(value)}</p>` : '');

function estimateFigures(p, lang) {
  const images = MEDIA_KINDS.flatMap((kind) => {
    const image = p[kind];
    if (!image?.path || !filenameExt.test(image.path) || !Number.isFinite(image.width) || !Number.isFinite(image.height) || image.width <= 0 || image.height <= 0) return [];
    const size = mediaSize(image, kind === 'drawing' ? p.drawingMm : 0);
    const caption = mediaText[kind][lang];
    return [`<figure>
      <figcaption class="of-muted of-small">${esc(caption)}</figcaption>
      <img hidden alt="${esc(caption)}" data-estimate-image="${esc(image.path)}" data-mm-width="${size.width}" data-mm-height="${size.height}" style="width:${size.width}mm">
      <span class="of-muted of-small" data-estimate-image-status>${lang === 'pl' ? 'Wczytuję obraz…' : 'Loading image…'}</span>
    </figure>`];
  });
  return images.length ? `<div class="of-item-media">${images.join('')}</div>` : '';
}

function estimate(q) {
  const L = q.docLang, w = words(L), tot = totals(q), ok = payOk(q);
  const comparison = isComparison(q), chosen = issuedOption(q);
  const options = comparison ? QUOTE_OPTIONS : [chosen];
  const base = tot.net;
  const amounts = payAmounts(q.payments, base, ok);
  const stages = q.payments.map((s, i) => ({ s, amount: amounts[i] ?? 0 })).filter(({ s }) => (Number(s.percent) || 0) > 0 || s.label.trim());
  const billing = addrLines(q.billingAddress, q.sameAddress ? q.postcode : '');
  const site = q.sameAddress ? [] : addrLines(q.siteAddress, q.postcode);
  const contact = [q.email.trim(), q.phone.trim()].filter(Boolean);
  const lines = q.installLines.filter((l) => l.included);
  const showRev = q.revision.trim() !== '' && q.revision.trim() !== '00';
  const legal = [firm.legalEntity.trim() && `${w.legal}: ${firm.legalEntity.trim()}`, firm.companyNo.trim() && `${w.companyNo}: ${firm.companyNo.trim()}`].filter(Boolean);
  const bank = !comparison && !!(firm.accountName.trim() || firm.sortCode.trim() || firm.accountNumber.trim());
  const item = (p, i, price) => {
    const spec = specRows(p, L);
    const meta = [named(FRAMES, p.frame, L), p.system.trim() ? named(KINDS, p.kind, L) : '', size(p.widthMm, p.heightMm, L), p.drawingRef.trim() ? `${w.drawing} ${p.drawingRef.trim()}` : ''].filter(Boolean);
    return `<div class="of-item of-keep">
      <p class="of-no">${esc(p.ref.trim() || String(i + 1).padStart(2, '0'))}</p>
      <div>
        ${p.location.trim() ? `<p class="of-muted of-small">${esc(p.location.trim())}</p>` : ''}
        <h3>${esc(itemTitle(p, L))}</h3>
        ${meta.length ? `<p class="of-muted of-small">${esc(meta.join('  ·  '))}</p>` : ''}
        ${spec.length ? `<dl class="of-spec">${spec.map((s) => `<div><dt class="of-label">${esc(s.label)}</dt><dd>${esc(s.value)}</dd></div>`).join('')}</dl>` : ''}
        ${p.notes.trim() ? `<p class="of-muted of-small of-gap">${esc(p.notes.trim())}</p>` : ''}
      </div>
      <div class="of-price"><p class="of-amount">${esc(money(price, L))}</p><p class="of-muted of-small">${p.qty === 1 ? esc(w.each) : `${p.qty} ${L === 'pl' ? 'szt.' : 'units'}`}</p></div>
    </div>${estimateFigures(p, L)}`;
  };
  return `<article class="offer" id="offer" lang="${L}">
    <header class="of-head">
      <div><span class="of-brand">${MARK}<span>Brick &amp; Pane</span></span><p class="of-muted of-small of-gap">${esc(w.tagline)}</p><p class="of-muted of-small">${esc(w.line)}</p></div>
      <div class="of-right"><p class="of-title">${esc(w.estimate)}</p><p class="of-small of-gap">${esc(q.reference)}</p><p class="of-muted of-small">${esc(longDate(q.date, L))}</p>${q.validUntil ? `<p class="of-muted of-small">${esc(w.valid)} ${esc(longDate(q.validUntil, L))}</p>` : ''}</div>
    </header>
    <div class="of-rule"></div>
    <div class="of-client">
      <div>
        <h2>${q.customerName.trim() ? esc(q.customerName.trim()) : `<span class="of-muted no-print">${esc(w.missingName)}</span>`}</h2>
        ${billing.length ? `<p class="of-muted of-gap">${billing.map((l) => `<span class="of-block">${esc(l)}</span>`).join('')}</p>` : ''}
        ${contact.length ? `<p class="of-muted of-small">${esc(contact.join('  ·  '))}</p>` : ''}
      </div>
      <p class="of-tag">${esc(audienceName(q.audience, L))} · ${esc(scopeName(q, L))}</p>
    </div>
    ${site.length ? `<p class="of-small of-gap"><span class="of-muted">${esc(w.site)}. </span>${esc(site.join(', '))}</p>` : ''}
    <p class="of-lead">${esc(comparison ? (L === 'pl' ? 'Porównanie wariantów. Brick & Pane potwierdzi osobno wybraną wycenę i jej warunki płatności.' : 'Comparison of options. Brick & Pane will confirm the selected estimate and its payment terms separately.') : intro(q, tot))}</p>
    <p class="of-muted of-small of-gap">${esc(w.promise[q.audience])}</p>
    ${options.map((option) => {
      const priced = option ? totals(q, option) : tot;
      return `${option ? `<h3 class="of-gap">${esc(optionName(option, L))}</h3>` : ''}
      <section class="of-items">${priced.items.length ? priced.items.map(({ product, index }, i) => item(product, index, priced.itemPrices[i])).join('') : `<p class="of-empty of-muted no-print">${esc(w.noItems)}</p>`}</section>
      ${priced.items.length || !option ? `<section class="of-totals of-keep">
        ${row(w.products, money(priced.productNet, L))}
        ${priced.discount ? row(w.discount, `− ${money(Math.abs(priced.discount), L)}`) : ''}
        ${(q.extras || []).filter((x) => x.kind === 'extra' && (x.label.trim() || x.amount)).map((x) => row(x.label.trim() || w.products, money(x.amount, L))).join('')}
        ${q.installMode === 'included' ? row(w.installation, priced.installNet === 0 ? w.included : money(priced.installNet, L)) : ''}
        ${row(w.total, money(priced.net, L), true)}
        <p class="of-muted of-tiny">${esc(w.sterling)}</p>
      </section>` : ''}`;
    }).join('')}
    ${optionsSection(q, w, L)}
    ${q.projectNotes.trim() ? `<p class="of-small of-notes"><span class="of-muted">${esc(w.notes)}. </span>${esc(q.projectNotes.trim())}</p>` : ''}
    ${q.installMode === 'none' ? '' : `<section class="of-sec of-keep">
      <h3>${esc(q.installMode === 'separate' ? w.separateTitle : w.installation)}</h3>
      ${q.installMode === 'separate' ? `<p class="of-muted of-small of-gap">${esc(w.separateNote)}</p>` : ''}
      ${lines.length ? `<ul class="of-lines">${lines.map((l) => { const d = INSTALL[l.key]; return `<li><div><p>${esc(L === 'pl' ? d.pl : d.en)}</p><p class="of-muted of-small">${esc(l.detail.trim() || (L === 'pl' ? d.hintPl : d.hintEn))}</p></div><p class="of-mono">${l.amount ? esc(money(l.amount, L)) : '—'}</p></li>`; }).join('')}</ul>` : `<p class="of-small of-gap">${esc(w.emptyInstall)}</p>`}
      ${q.installMode === 'separate' ? `<div class="of-totals of-plain">${row(w.total, money(tot.installNet, L), true)}</div>` : ''}
      <div class="of-cols">
        ${labelled(w.sitePrep, q.siteNotes.trim())}
        <p><span class="of-label">${esc(w.exclusions)}</span>${q.exclusions.trim() ? `${esc(q.exclusions.trim())} ` : ''}${esc(w.standardExclusion)}</p>
        ${labelled(w.programme, q.programme.trim())}
        ${labelled(w.certification, q.certification.trim())}
        ${labelled(w.byOthers, (q.byOthers || []).filter((k) => BY_OTHERS[k]).map((k) => BY_OTHERS[k][L === 'pl' ? 'pl' : 'en']).join('; '))}
      </div>
    </section>`}
    <section class="of-sec of-keep">
      <h3>${esc(w.next)}</h3>
      <p>${L === 'pl' ? 'Pomiar na miejscu £______' : 'Site survey £______'}</p>
      <div class="of-cols">${labelled(w.lead, q.leadTime.trim())}${labelled(w.guarantee, q.guarantee.trim())}</div>
      <p class="of-muted of-small of-gap">${esc(q.termsNote.trim() || w.terms)}</p>
      ${showRev ? `<p class="of-muted of-small">${esc(w.revision)} ${esc(q.revision)}</p>` : ''}
    </section>
    ${!comparison && stages.length ? `<section class="of-keep of-pay">
      <h3>${esc(w.payment)}</h3>
      <p class="of-muted of-small">${esc(w.basisPlain)}</p>
      ${ok ? '' : `<p class="of-warn of-small">${esc(w.mismatch)}</p>`}
      <ul class="of-lines">${stages.map(({ s, amount }) => `<li><div><p>${esc(stageName(s, L))}</p>${stageWhen(s, L) ? `<p class="of-muted of-small">${esc(stageWhen(s, L))}</p>` : ''}</div><p class="of-mono"><span class="of-muted of-pct">${esc(s.percent)}%</span>${esc(money(amount, L))}</p></li>`).join('')}</ul>
    </section>` : ''}
    ${bank || legal.length ? `<section class="of-cols of-keep of-bank">
      ${bank ? `<div><p class="of-label">${esc(w.bank)}</p>${firm.accountName.trim() ? `<p>${esc(firm.accountName.trim())}</p>` : ''}${firm.bankName.trim() ? `<p>${esc(firm.bankName.trim())}</p>` : ''}<p class="of-muted">${esc([firm.sortCode.trim() && `${w.sort} ${firm.sortCode.trim()}`, firm.accountNumber.trim() && `${w.accountNo} ${firm.accountNumber.trim()}`].filter(Boolean).join('  ·  '))}</p><p class="of-muted">${esc(w.payRef)}: ${esc(q.reference)}</p></div>` : ''}
      ${legal.length ? `<div><p class="of-label">${esc(w.supplier)}</p><p>Brick &amp; Pane</p>${legal.map((l) => `<p class="of-muted">${esc(l)}</p>`).join('')}</div>` : ''}
    </section>` : ''}
    ${comparison ? '' : `<section class="of-sec of-keep">
      <h3>${esc(w.acceptance)}</h3>
      <p class="of-small of-gap">${esc(w.acceptLine)}</p>
      <div class="of-sign">
        <div><p class="of-label">${esc(w.customer)}</p><p class="of-gap">${esc(q.customerName.trim()) || '&nbsp;'}</p><div class="of-sign-line"></div><p class="of-muted of-small of-gap">${esc(w.signature)}</p></div>
        <div><p class="of-label">Brick &amp; Pane</p><p class="of-gap">${esc(q.preparedBy.trim() || FIRM.name)}</p><div class="of-sign-line"></div><p class="of-muted of-small of-gap">${esc(w.signature)}</p></div>
      </div>
    </section>`}
    <footer class="of-foot"><span>${esc(firm.replyEmail.trim() || FIRM.email)}</span><span>${esc(firm.phone.trim() || FIRM.phone)}</span><span>${FIRM.web}</span>${q.preparedBy.trim() ? `<span>${esc(w.preparedBy)}: ${esc(q.preparedBy.trim())}</span>` : ''}</footer>
  </article>`;
}

// ---------- the sending panel ----------
const fmtDay = (s) => longDate(String(s || '').slice(0, 10), LANG);

function sendPanel(q) {
  const m = metaOf(q), sends = sendsOf(q), plan = sendPlan(q), pr = projectRow(q);
  const hist = sends.length ? `<ol class="q-sends">${sends.map((s, i) => {
    return `<li${i ? ' class="is-old"' : ''}><div><strong>rev ${esc(s.revision)}</strong> · ${esc(fmtDay(s.sent_on))} · ${esc(money(Number(s.total) || 0, q.docLang))} · ${esc(t(KIND[s.kind]?.en ?? s.kind, KIND[s.kind]?.pl ?? s.kind))}${i ? ` · ${t('replaced', 'zastąpiona')}` : ''}</div>
      <div class="q-item-meta"><span class="note">${t('Saved in the CRM', 'Zapisana w CRM')}</span>${s.pdf_path ? ` · <button type="button" class="q-link" data-act="send-pdf" data-v="${esc(s.id)}">PDF</button>` : ''}</div></li>`;
  }).join('')}</ol>` : '';
  const statusBtns = m.status === 'draft' ? '' : `<div class="btn-row q-gap">${m.status !== 'accepted' ? `<button type="button" class="btn btn-sm btn-ghost" data-act="st-accepted">${t('Mark accepted', 'Oznacz: przyjęta')}</button>` : ''}${m.status !== 'declined' ? `<button type="button" class="btn btn-sm btn-ghost" data-act="st-declined">${t('Mark declined', 'Oznacz: odrzucona')}</button>` : ''}${m.status !== 'sent' ? `<button type="button" class="btn btn-sm btn-ghost" data-act="st-sent">${t('Back to sent', 'Wróć do: wysłana')}</button>` : ''}</div>`;
  const what = plan.kind === 'new' ? t('New quote', 'Nowa oferta')
    : plan.kind === 'resend' ? t(`The same revision ${q.revision} again, with no changes`, `Ta sama rewizja ${q.revision} jeszcze raz, bez zmian`)
    : t(`Revision ${q.revision}, replacing revision ${plan.last.revision} of ${fmtDay(plan.last.sent_on)}`, `Rewizja ${q.revision} w miejsce rewizji ${plan.last.revision} z ${fmtDay(plan.last.sent_on)}`);
  let form = '';
  if (sendForm?.quoteId === q.id && !isComparison(q)) {
    const f = sendForm.file, nameOk = !f || f.name.toLowerCase().includes(q.reference.toLowerCase());
    form = `<div class="q-sendform q-gap">
      <p><strong>${esc(what)}</strong> · ${esc(money(totals(q).net, q.docLang))}</p>
      <ol class="q-steps-list">
        <li>${t('Make the PDF the client gets:', 'Zrób PDF, który dostaje klient:')} <button type="button" class="btn btn-sm" data-act="send-make" ${sendForm.busy ? 'disabled' : ''}>${sendForm.making ? t('Making the PDF…', 'Robię PDF…') : t('Make the PDF', 'Zrób PDF')}</button>${f?.made ? ` <button type="button" class="btn btn-sm btn-ghost" data-act="send-make-open">${t('Look at it', 'Podgląd')}</button>` : ''}<span class="hint">${t('Made from the estimate below. Or print it yourself:', 'Z oferty poniżej. Albo wydrukuj samodzielnie:')}</span> <button type="button" class="btn btn-sm btn-ghost" data-act="print">${ICON.print}${t('Print → Save as PDF', 'Drukuj → Zapisz jako PDF')}</button><span class="hint">${t('File name', 'Nazwa pliku')}: ${esc(pdfBase(q))}.pdf</span></li>
        <li><label class="field q-field"><span class="q-lab">${t('The PDF sent to the client', 'PDF wysłany do klienta')}</span><input type="file" id="q-send-file" accept="application/pdf,.pdf"></label>
          ${f ? `<span class="hint">${t('Chosen', 'Wybrany')}: ${esc(f.name)} (${Math.round(f.size / 1024)} KB)</span>` : ''}
          ${issuedOption(q) && f && !f.made ? `<label class="q-check"><input type="checkbox" id="q-send-option"><span>${t('This PDF contains only the selected option.', 'Ten PDF zawiera tylko wybrany wariant.')}</span></label>` : ''}
          ${nameOk ? '' : `<label class="q-check"><input type="checkbox" id="q-send-sure"><span>${t(`The file name has no ${q.reference}. It is the PDF of this quote.`, `W nazwie pliku nie ma ${q.reference}. To jest PDF tej oferty.`)}</span></label>`}</li>
        <li><label class="field q-field"><span class="q-lab">${t('Sent to the client on', 'Wysłana do klienta dnia')}</span><input type="date" id="q-send-date" value="${today()}" max="${today()}"></label></li>
      </ol>
      ${projectOf(q) ? `<label class="q-check"><input type="checkbox" id="q-send-share" ${sendForm.share === false ? '' : 'checked'}><span>${t(`Put it on project ${pr?.ref || ''}`, `Wstaw do projektu ${pr?.ref || ''}`)}<small>${t('The PDF goes to Documents, where the client sees it; their answer comes by email or phone and you record it there. The value and the payment schedule fill in. The stage moves to Quote issued when an email with this PDF goes to the client.', 'PDF trafia do Dokumentów, gdzie widzi go klient; jego odpowiedź przychodzi mailem lub telefonicznie i tam ją wpisujesz. Wartość i harmonogram płatności wypełnią się same. Etap zmieni się na Oferta wysłana, gdy mail z tym PDF wyjdzie do klienta.')}</small></span></label>` : ''}
      ${sendForm.error ? `<p class="q-warn q-send-err" role="alert">${esc(sendForm.error)}</p>` : ''}
      <div class="btn-row q-gap"><button type="button" class="btn btn-sm" data-act="send-go" ${sendForm.busy ? 'disabled' : ''}>${sendForm.busy ? esc(sendForm.step || t('Sending…', 'Wysyłam…')) : t('Save the send', 'Zapisz wysyłkę')}</button><button type="button" class="btn btn-sm btn-ghost" data-act="send-cancel">${t('Cancel', 'Anuluj')}</button></div>
    </div>`;
  }
  const canSend = projectOf(q);
  const locked = m.status === 'accepted' && sends.length > 0;
  const openBtn = locked
    ? canSend ? `<button type="button" class="btn btn-sm btn-ghost" data-act="send-mail">${t('Email the saved PDF…', 'Wyślij zapisany PDF…')}</button>` : ''
    : sendForm?.quoteId === q.id ? '' : `<div class="btn-row q-gap"><button type="button" class="btn btn-sm" data-act="send-open" ${canSend && !isComparison(q) ? '' : 'disabled'}>${sends.length ? t('Send again or send a revision…', 'Wyślij ponownie albo rewizję…') : t('Send to the client…', 'Wyślij do klienta…')}</button>${sends.length && projectOf(q) ? ` <button type="button" class="btn btn-sm btn-ghost" data-act="send-mail">${t('Email the PDF to the client…', 'Wyślij PDF mailem do klienta…')}</button>` : ''}</div>
    ${canSend ? '' : `<p class="hint">${t('Choose the project first (step 01, Client).', 'Najpierw wybierz projekt (krok 01, Klient).')}</p>`}`;
  return `<section class="q-box q-send no-print" id="q-send">
    <div class="q-subrow"><h3 class="q-sub">${t('Sending', 'Wysyłka')}</h3>${statusTag(q)}</div>
    ${pr ? `<p class="q-item-meta">${t('Project', 'Projekt')}: <a href="#/p/${esc(pr.id)}">${esc(pr.ref)} · ${esc(pr.name)}</a></p>` : ''}
    ${hist}${statusBtns}${openBtn}${isComparison(q) && !locked ? `<p class="hint">${esc(optionRequired())}</p>` : ''}${form}
  </section>`;
}
// Above the steps: a sent quote that has changed since must go out as a new revision.
function changedNote(q) {
  const last = sendsOf(q)[0];
  if (!last || content(q) === content(last.snapshot || {})) return '';
  return `<p class="callout q-changed no-print">${t(`You are changing a quote sent as revision ${last.revision} on ${fmtDay(last.sent_on)}. When you send it, it goes as a new revision.`, `Zmieniasz ofertę wysłaną jako rewizja ${last.revision} dnia ${fmtDay(last.sent_on)}. Przy wysłaniu pójdzie jako nowa rewizja.`)}</p>`;
}

// ---------- the five steps ----------
function stepClient(q) {
  const pl = q.docLang === 'pl';
  const projectPick = `<section class="q-box" id="q-project"><h3 class="q-sub">${t('Project', 'Projekt')}</h3>
      ${field(t('The CRM project this quote is for', 'Projekt w CRM, którego dotyczy oferta'), `<select data-b="q:projectId" data-re><option value="">${t('No project', 'Bez projektu')}</option>${projectsList.map((p) => `<option value="${esc(p.id)}" ${projectOf(q) === p.id ? 'selected' : ''}>${esc(p.ref)} · ${esc(p.name)}</option>`).join('')}</select>`, t('Sending then puts the PDF in the project’s Documents.', 'Wysyłka wstawi wtedy PDF do Dokumentów projektu.'))}</section>`;
  return `${head(t('01 / client', '01 / klient'), t('Who this quote is for', 'Dla kogo jest ta oferta'), t('Home, designer or site — the same as on the website. Then the address and the date. The language at the top is the language of the document.', 'Dom, projektant albo budowa — tak samo jak na stronie. Potem adres i termin. Język u góry jest językiem dokumentu.'))}
    ${projectPick}
    ${cards('audience', q.audience, [
      ['home', t('Home', 'Dom'), t('The owner. Survey of the openings, and installation if they want it.', 'Właściciel. Pomiar otworów i montaż, jeśli go chce.')],
      ['architect', t('Design', 'Projekt'), t('Drawings, performance figures and a review before production.', 'Rysunki, parametry i przegląd przed produkcją.')],
      ['developer', t('Site', 'Budowa'), t('A package, and a programme from the signed drawings.', 'Pakiet i program od podpisanych rysunków.')],
    ])}
    <div class="q-grid">
      ${field(t('Client', 'Klient'), text('q:customerName', q.customerName, pl ? 'Imię i nazwisko' : 'Customer name'), '', 'wide')}
      ${field(t('Phone', 'Telefon'), text('q:phone', q.phone, '07700 900000', 'tel'))}
      ${field('E-mail', text('q:email', q.email, 'name@email.com', 'email'))}
      ${field(t('Correspondence address', 'Adres do korespondencji'), area('q:billingAddress', q.billingAddress, pl ? 'Ulica\nMiasto' : 'Street\nTown'), '', 'wide')}
      <div class="wide">${check('q:sameAddress', q.sameAddress, t('The site address is the same', 'Adres realizacji jest taki sam'))}</div>
      ${q.sameAddress ? '' : field(t('Site address', 'Adres budowy'), area('q:siteAddress', q.siteAddress), '', 'wide')}
      ${field(t('Postcode', 'Kod pocztowy'), text('q:postcode', q.postcode, 'BA1 5BG'))}
      ${field(t('Prepared by', 'Przygotował'), text('q:preparedBy', q.preparedBy, t('Name', 'Imię')))}
    </div>
    <h3 class="q-sub">${t('Reference', 'Oznaczenie')}</h3>
    <div class="q-grid">
      ${field(t('Quote number', 'Numer oferty'), text('q:reference', q.reference))}
      ${field(t('Revision', 'Rewizja'), text('q:revision', q.revision), t('00 is not printed on the quote.', '00 nie drukuje się na ofercie.'))}
      ${field(t('Date', 'Data'), text('q:date', q.date, '', 'date'))}
      ${field(t('Valid until', 'Ważna do'), text('q:validUntil', q.validUntil, '', 'date'))}
      <div class="wide btn-row"><button type="button" class="btn btn-sm btn-ghost" data-act="copy-reference">${t('Copy estimate number', 'Skopiuj numer oferty')}</button><button type="button" class="btn btn-sm btn-ghost" data-act="valid30">${t('Set validity to 30 days', 'Ustaw ważność na 30 dni')}</button></div>
      ${field(t('Note just for you', 'Notatka tylko dla Ciebie'), area('q:internalNote', q.internalNote, t('For example: call after 5 pm', 'Na przykład: dzwonić po 17')), t('It never goes into the quote or the printout.', 'Nie trafia do oferty ani na wydruk.'), 'wide')}
    </div>`;
}

function mediaFields(p) {
  return `<div class="q-grid q-gap">${MEDIA_KINDS.map((kind) => {
    const image = p[kind];
    return `<div class="q-media">
      ${field(mediaText[kind][LANG === 'pl' ? 'pl' : 'en'], `<input type="file" data-estimate-file="${kind}" accept="image/png,image/jpeg">`, t('PNG or JPEG, up to 5 MB. Included in the estimate.', 'PNG lub JPEG do 5 MB. Obraz trafi do wyceny.'))}
      <p class="hint" role="status" data-q-media-status></p>
      ${image ? `<p class="hint">${esc(image.name)}</p><button class="btn btn-sm btn-ghost" type="button" data-act="media-remove" data-v="${kind}">${t('Remove image', 'Usuń obraz')}</button>` : ''}
    </div>`;
  }).join('')}
  ${p.drawing ? field(t('Drawing width on paper (mm)', 'Szerokość rysunku na papierze (mm)'),
    `<input type="number" min="1" max="${maxPaperWidth(p.drawing)}" step="any" data-b="p:${esc(p.id)}:drawingMm" value="${esc(p.drawingMm || '')}">`,
    t('Enter the original printed width for 1:1. Print at actual size. Leave blank to fit the image to the page.', 'Do skali 1:1 wpisz oryginalną szerokość na papierze. Drukuj w rzeczywistym rozmiarze. Puste pole dopasuje obraz do strony.')) : ''}</div>`;
}
function optionChoice(q) {
  if (!hasOptions(q)) return '';
  const selected = issuedOption(q);
  const select = `<select data-b="q:issueOption" data-re>
    <option value="">${t('Compare both options', 'Porównaj oba warianty')}</option>
    ${QUOTE_OPTIONS.filter((option) => optionHasItems(q, option)).map((option) => `<option value="${option}" ${option === selected ? 'selected' : ''}>${esc(optionName(option, LANG))}</option>`).join('')}
  </select>`;
  return `<div class="q-box no-print">${field(t('Option to issue', 'Wariant do wystawienia'), select,
    t('Choose the agreed option to issue it and set its payments.', 'Wybierz uzgodniony wariant, aby wystawić ofertę i ustalić raty.'))}</div>`;
}

function stepProducts(q) {
  const pl = q.docLang === 'pl', L = q.docLang;
  const opts = (list, value) => list.map((x) => `<option value="${x.id}" ${x.id === value ? 'selected' : ''}>${esc(pl ? x.pl : x.en)}</option>`).join('');
  return `${head(t('02 / products', '02 / produkty'), t('What you are pricing', 'Co wyceniasz'), t('Material first, as on the website: aluminium, timber, PVC or timber-aluminium. Then a window, door, slider or facade.', 'Najpierw materiał, jak na stronie: aluminium, drewno, PVC albo drewno z aluminium. Potem okno, drzwi, przesuw albo fasada.'))}
    ${optionChoice(q)}
    <div class="q-stack">${q.products.map((p, i) => {
      const filled = specRows(p, L).length;
      return `<article class="q-box" data-pid="${esc(p.id)}">
        <div class="q-box-head"><span class="q-num">${String(i + 1).padStart(2, '0')}</span>
          <div class="q-icons">
            <button type="button" class="q-icon" data-act="up" aria-label="${t('Move up', 'Wyżej')}" ${i === 0 ? 'disabled' : ''}>${ICON.up}</button>
            <button type="button" class="q-icon" data-act="down" aria-label="${t('Move down', 'Niżej')}" ${i === q.products.length - 1 ? 'disabled' : ''}>${ICON.down}</button>
            <button type="button" class="q-icon" data-act="copy-item" aria-label="${t('Copy item', 'Kopiuj pozycję')}" title="${t('Copy item', 'Kopiuj pozycję')}">⧉</button>
            <button type="button" class="q-icon" data-act="lib-save" aria-label="${t('Save to the library', 'Zapisz w bibliotece')}" title="${t('Save to the library', 'Zapisz w bibliotece')}">☆</button>
            <button type="button" class="q-icon" data-act="del-item" aria-label="${t('Remove item', 'Usuń pozycję')}">${ICON.bin}</button>
          </div></div>
        <div class="q-grid">
          ${field(t('Code', 'Kod'), text(`p:${p.id}:ref`, p.ref, `W${String(i + 1).padStart(2, '0')}`), t('As on the drawings and the schedule: W01, D01, RL01.', 'Jak na rysunkach i w zestawieniu: W01, D01, RL01.'), 'q-ref')}
          <label class="field q-field q-uw"><span class="q-lab">Uw, W/m²K</span>${num(`p:${p.id}:uw`, p.uw, '')}<span class="hint">${esc(uwLimit(p) ? t(`Part L, existing homes and extensions: up to ${uwLimit(p)}. New homes about 1.2.`, `Part L, istniejące domy i rozbudowy: najwyżej ${uwLimit(p)}. Nowe domy ok. 1,2.`) : t('Curtain walling and shopfronts: check with the system data.', 'Ściany kurtynowe i witryny: według danych systemu.'))}</span><span class="q-warn" data-uw-warn="${esc(p.id)}">${esc(uwWarn(p))}</span></label>
          ${field(t('Where', 'Gdzie'), text(`p:${p.id}:location`, p.location, pl ? 'Elewacja frontowa' : 'Front elevation'))}
          ${field(t('Included in', 'Zakres wariantu'), `<select data-b="p:${esc(p.id)}:option" data-re>
            <option value="">${t('Both options', 'Oba warianty')}</option>
            ${QUOTE_OPTIONS.map((option) => `<option value="${option}" ${option === itemOption(p) ? 'selected' : ''}>${esc(optionName(option, LANG))}</option>`).join('')}
          </select>`)}
          ${field(t('Material', 'Materiał'), `<select data-b="p:${esc(p.id)}:frame">${opts(FRAMES, p.frame)}</select>`)}
          ${field(t('Type', 'Rodzaj'), `<select data-b="p:${esc(p.id)}:kind">${GROUPS.map((g) => `<optgroup label="${esc(pl ? g.pl : g.en)}">${opts(KINDS.filter((k) => k.group === g.id), p.kind)}</optgroup>`).join('')}</select>`)}
          ${field(t('Name on the quote', 'Nazwa w ofercie'), text(`p:${p.id}:system`, p.system, pl ? 'Zostaw puste, jeśli wystarczy rodzaj' : 'Leave blank to use the product type'), t('Leave blank if the type is enough.', 'Zostaw puste, jeśli wystarczy rodzaj.'), 'wide')}
          ${field(t('Width, mm', 'Szerokość, mm'), text(`p:${p.id}:widthMm`, p.widthMm, '920'))}
          ${field(t('Height, mm', 'Wysokość, mm'), text(`p:${p.id}:heightMm`, p.heightMm, '1450'))}
          ${field(t('Quantity', 'Ilość'), qty(`p:${p.id}:qty`, p.qty))}
          ${field(t('Price each, net', 'Cena za sztukę, netto'), num(`p:${p.id}:unitPrice`, p.unitPrice, '0.00'))}
          ${field(t('Our cost each, net', 'Nasz koszt za sztukę, netto'), num(`p:${p.id}:unitCost`, p.unitCost, '0.00'), t('Only for the margin: never on the quote.', 'Tylko do marży: nie trafia do oferty.'), 'q-cost')}
        </div>
        <button type="button" class="btn btn-sm btn-ghost q-gap" data-act="spec" aria-expanded="${p.showSpec}">${p.showSpec ? t('Hide the details', 'Zwiń szczegóły') : t('Add technical details', 'Dodaj szczegóły techniczne')}${filled && !p.showSpec ? ` · ${filled}` : ''}</button>
        ${p.showSpec ? `<div class="q-grid q-gap">
          ${SPEC.map((s) => field(pl ? s.pl : s.en, text(`p:${p.id}:${s.key}`, p[s.key]), s.key === 'opening' ? t('Describe the direction as viewed on the drawing.', 'Opisz kierunek zgodnie z widokiem na rysunku.') : '')).join('')}
          ${field(pl ? 'Rysunek' : 'Drawing', text(`p:${p.id}:drawingRef`, p.drawingRef, 'A-01'))}
          ${field(pl ? 'Uwaga przy pozycji' : 'Note on this item', area(`p:${p.id}:notes`, p.notes, '', 2), '', 'wide')}
        </div>${mediaFields(p)}` : ''}
      </article>`;
    }).join('')}</div>
    <button type="button" class="btn q-gap" data-act="add-item">+ ${t('Add a window or door', 'Dodaj okno lub drzwi')}</button>
    ${libraryBox(q)}
    ${extrasBox(q)}
    ${rfqBox(q)}
    ${costBox(q)}`;
}

function stepInstall(q) {
  return `${head(t('03 / installation', '03 / montaż'), t('Is installation in the scope', 'Czy montaż jest w zakresie'), t('One question. If yes, tick only the windows, doors, facade and roof work that really goes into the price.', 'Jedno pytanie. Jeśli tak, zaznacz tylko okna, drzwi, fasadę i dach, które naprawdę wchodzą w cenę.'))}
    ${cards('mode', q.installMode, [
      ['none', t('Supply only', 'Tylko dostawa'), t('Installation does not appear on the quote.', 'Montaż nie pojawia się w ofercie.')],
      ['included', t('In this amount', 'W tej kwocie'), t('One total: products and installation.', 'Jedna suma: produkty i montaż.')],
      ['separate', t('Separately', 'Osobno'), t('Installation priced, but not added to the main total.', 'Montaż policzony, ale nie doliczony do głównej ceny.')],
    ])}
    ${q.installMode === 'none' ? '' : `<div class="q-stack">
      ${q.installLines.map((l) => { const d = INSTALL[l.key]; return `<div class="q-box">
        ${check(`il:${l.key}:included`, l.included, t(d.en, d.pl), t(d.hintEn, d.hintPl))}
        ${l.included ? `<div class="q-grid q-grid-install q-gap">
          ${field(t('Net, £', 'Netto, £'), num(`il:${l.key}:amount`, l.amount))}
          ${field(t('Detail', 'Doprecyzowanie'), text(`il:${l.key}:detail`, l.detail), t('If blank, the quote keeps the short sentence beside it.', 'Jeśli puste, w ofercie zostaje krótkie zdanie obok.'))}
        </div>` : ''}
      </div>`; }).join('')}
      <div class="q-box" id="q-fit"><h3 class="q-sub">${t('Our installation cost', 'Nasz koszt montażu')} <span class="tag">${t('staff only', 'tylko zespół')}</span></h3>
        <p class="hint">${t('From the fitters: days × fitters × day rate, plus travel and parking, plus the survey visit. Only for the margin, never on the quote.', 'Z monterów: dni × monterzy × stawka dzienna, plus dojazd i parking, plus wizyta pomiarowa. Tylko do marży, nie trafia do oferty.')}</p>
        <div class="q-grid">
          ${field(t('Days on site', 'Dni na budowie'), num('q:fitDays', q.fitDays), '', 'q-cost')}
          ${field(t('Fitters', 'Monterzy'), num('q:fitCrew', q.fitCrew, '2'), '', 'q-cost')}
          ${field(t('Day rate per fitter, £', 'Stawka dzienna montera, £'), num('q:fitRate', q.fitRate), '', 'q-cost')}
          ${field(t('Travel, parking, congestion charge, £', 'Dojazd, parking, opłata za wjazd, £'), num('q:fitTravel', q.fitTravel), '', 'q-cost')}
          ${field(t('Survey visit, £', 'Wizyta pomiarowa, £'), num('q:fitSurvey', q.fitSurvey), '', 'q-cost')}
          ${field(t('Or a lump sum, £', 'Albo kwota ryczałtowa, £'), num('q:installCost', q.installCost, '0.00'), t('Used while no days are typed in.', 'Liczy się, dopóki nie wpiszesz dni.'), 'q-cost')}
        </div>
        <p class="q-fit-sum" id="q-fit-sum">${fitLine(q)}</p>
      </div>
      <div class="q-box"><h3 class="q-sub">${t('By others', 'Po stronie innych')}</h3><p class="hint">${t('Ticked items print as one list under installation.', 'Zaznaczone drukują się jedną listą przy montażu.')}</p>
        <div class="q-checks">${Object.entries(BY_OTHERS).map(([k, d]) => `<label class="q-check"><input type="checkbox" data-act-check="by-others" data-v="${k}" ${(q.byOthers || []).includes(k) ? 'checked' : ''}><span>${esc(t(d.en, d.pl))}</span></label>`).join('')}</div>
      </div>
      ${field(t('What the client needs to prepare', 'Co klient ma przygotować'), area('q:siteNotes', q.siteNotes, '', 2))}
      ${field(t('Further exclusions', 'Dodatkowe wyłączenia'), area('q:exclusions', q.exclusions, '', 2), t('The standard exclusion — decoration and structural work — is added on its own.', 'Standardowe wyłączenie — malowanie i konstrukcja — dopisze się samo.'))}
      <div class="q-grid">
        ${field(t('Programme', 'Program'), text('q:programme', q.programme, t('One visit, two days', 'Jedna wizyta, dwa dni')))}
        ${field(t('Certificate', 'Certyfikat'), text('q:certification', q.certification, t('FENSA, if it applies', 'FENSA, jeśli dotyczy')))}
      </div>
    </div>`}`;
}

function paySumLine(q) {
  return payOk(q) ? `<p class="hint" id="q-paysum">${t('Stages add up to 100%.', 'Suma etapów: 100%.')}</p>` : `<p class="q-warn" id="q-paysum">${t(`The stages add up to ${paySum(q)}%. It should be 100%.`, `Suma etapów to ${paySum(q)}%. Powinno być 100%.`)}</p>`;
}
function stepTerms(q) {
  const pl = q.docLang === 'pl', L = q.docLang;
  const tot = totals(q), amounts = payAmounts(q.payments, tot.net, payOk(q));
  return `${head(t('04 / terms', '04 / warunki'), t('Payment and timing', 'Płatność i terminy'), t('Three stages on delivery: deposit, delivery, balance. Write the sentences in the language of the quote.', 'Trzy etapy przy dostawie: zaliczka, dostawa, reszta. Zdania wpisujesz w języku oferty.'))}
    <div class="q-grid">
      ${field(t('Discount, net £', 'Rabat, netto £'), num('q:discount', q.discount))}
      ${field(t('Freight to allocate, £', 'Transport do rozłożenia, £'), num('q:surveyDelivery', q.surveyDelivery))}
      ${field(t('Customs to allocate, £', 'Cło do rozłożenia, £'), num('q:customsCharge', q.customsCharge), t('Freight and customs are included in the product lines.', 'Transport i cło doliczane są do pozycji produktów.'))}
      ${field(t('Our survey and freight cost, net £', 'Nasz koszt pomiaru i transportu, netto £'), num('q:deliveryCost', q.deliveryCost), t('Freight from the factory, racks, the survey visit: only for the margin.', 'Transport z fabryki, stojaki, wizyta pomiarowa: tylko do marży.'), 'q-cost')}
      ${field(t('Reserve on our cost, %', 'Rezerwa na koszt, %'), num('q:contingencyPct', q.contingencyPct), t('Changes after the survey, the rate on a factory order, damage. Never on the quote.', 'Zmiany po pomiarze, kurs przy zamówieniu w fabryce, uszkodzenia. Nie trafia do oferty.'), 'q-cost')}
      ${field(pl ? 'Czas realizacji' : 'Lead time', text('q:leadTime', q.leadTime, pl ? '10–12 tygodni od podpisanych rysunków' : '10–12 weeks from the drawings you sign'))}
      ${field(pl ? 'Gwarancja' : 'Guarantee', text('q:guarantee', q.guarantee, pl ? 'Według systemu, z instrukcją pielęgnacji' : 'As stated for the system, with the care notes'), '', 'wide')}
      ${field(pl ? 'Uwaga widoczna w ofercie' : 'Note on the estimate', area('q:projectNotes', q.projectNotes, '', 2), '', 'wide')}
      ${field(pl ? 'Zdanie o warunkach' : 'Terms sentence', area('q:termsNote', q.termsNote, '', 2), t('Leave blank to use the standard estimate wording based on client information.', 'Zostaw puste, aby użyć informacji, że wycena opiera się na danych przekazanych przez klienta.'), 'wide')}
    </div>
    <div class="q-subrow"><h3 class="q-sub">${t('Payment stages', 'Etapy płatności')}</h3></div>
    ${paySumLine(q)}
    <div class="q-stack q-gap">${q.payments.map((s, i) => `<div class="q-box q-pay" data-sid="${esc(s.id)}">
      ${field(t('Name', 'Nazwa'), text(`pay:${s.id}:label`, s.label, stageName({ ...s, label: '' }, L)))}
      ${field('%', num(`pay:${s.id}:percent`, s.percent))}
      ${field(t('When', 'Kiedy'), text(`pay:${s.id}:trigger`, s.trigger, stageWhen({ ...s, trigger: '' }, L)))}
      <div class="q-pay-end"><span class="q-pay-amt" data-pay-amt="${i}">${isComparison(q) ? '—' : esc(money(amounts[i] ?? 0, L))}</span><button type="button" class="q-icon" data-act="del-stage" aria-label="${t('Remove stage', 'Usuń etap')}" ${q.payments.length <= 1 ? 'disabled' : ''}>${ICON.bin}</button></div>
    </div>`).join('')}</div>
    <button type="button" class="btn btn-sm btn-ghost q-gap" data-act="add-stage">+ ${t('Add a stage', 'Dodaj etap')}</button>
    <details class="q-firm q-box">
      <summary>${t('Company and bank details — shared by all quotes', 'Dane firmy i przelew — wspólne dla wszystkich ofert')}</summary>
      <div class="q-grid q-gap">
        ${field(t('Account name', 'Odbiorca przelewu'), text('firm:accountName', firm.accountName))}
        ${field('Bank', text('firm:bankName', firm.bankName))}
        ${field('Sort code', text('firm:sortCode', firm.sortCode, '00-00-00'))}
        ${field(t('Account number', 'Numer konta'), text('firm:accountNumber', firm.accountNumber))}
        ${field(t('Legal entity', 'Podmiot prawny'), text('firm:legalEntity', firm.legalEntity))}
        ${field(t('Company no.', 'Nr spółki'), text('firm:companyNo', firm.companyNo))}
        ${field(t('Email on the quote', 'E-mail na ofercie'), text('firm:replyEmail', firm.replyEmail))}
        ${field(t('Phone on the quote', 'Telefon na ofercie'), text('firm:phone', firm.phone))}
        ${field(t('Default “prepared by”', 'Domyślne „przygotował”'), text('firm:preparedBy', firm.preparedBy), t('New quotes take this name. This quote has its own field in the Client step.', 'Nowe oferty biorą to imię. Ta oferta ma własne pole w kroku Klient.'))}
      </div>
    </details>`;
}

function summary(q) {
  const tot = totals(q), L = q.docLang;
  const li = (label, value) => `<li><span>${esc(label)}</span><span>${esc(value)}</span></li>`;
  if (isComparison(q)) return `<ul class="q-sum-list">${QUOTE_OPTIONS.filter((option) => optionHasItems(q, option)).map((option) => li(optionName(option, LANG), money(totals(q, option).net, L))).join('')}</ul>`;
  return `<p class="q-sum-k">${issuedOption(q) ? esc(optionName(issuedOption(q), LANG)) : t('TOTAL', 'RAZEM')}</p>
    <p class="q-sum-v">${esc(money(tot.net, L))}</p>
    <ul class="q-sum-list">
      ${li(t('Products', 'Produkty'), money(tot.productNet, L))}
      ${tot.discount ? li(t('Discount', 'Rabat'), `− ${money(Math.abs(tot.discount), L)}`) : ''}
      ${tot.extrasNet ? li(t('Extras', 'Dopłaty'), money(tot.extrasNet, L)) : ''}
      ${q.installMode === 'included' ? li(t('Installation', 'Montaż'), money(tot.installNet, L)) : ''}
      ${q.installMode === 'separate' ? li(t('Installation separate', 'Montaż osobno'), money(tot.installNet, L)) : ''}
    </ul>
    ${payOk(q) ? '' : `<p class="q-warn">${t(`Payments: ${paySum(q)}%, not 100%.`, `Płatności: ${paySum(q)}%, a nie 100%.`)}</p>`}
    ${marginBox(q)}
    ${q.internalNote.trim() ? `<p class="q-sum-note">${esc(q.internalNote.trim())}</p>` : ''}`;
}

// The margin box beside the steps: staff only (the aside is never printed).
// ---------- item library and a schedule pasted from Excel (analysis item 10) ----------
// The library: items the team prices again and again (a standard casement, a lantern size), saved with the firm
// settings (quote_settings, staff only), so no table is needed. Price and our cost go with it; code, location and
// quantity do not. The schedule: cells copied from Excel (tab separated) or a CSV, with or without a header row;
// the CSV of a request for quotes reads back the same way.
const libItems = () => (Array.isArray(firm.library) ? firm.library : []);
const libName = (p) => [p.system.trim() || named(KINDS, p.kind, 'en'), named(FRAMES, p.frame, 'en'), p.widthMm && p.heightMm ? `${p.widthMm}×${p.heightMm}` : ''].filter(Boolean).join(' · ');
function libraryBox(q) {
  const lib = libItems();
  return `<section class="q-box no-print" id="q-lib"><h3 class="q-sub">${t('Library and schedule', 'Biblioteka i zestawienie')}</h3>
    ${lib.length ? `<div class="q-lib-row"><label class="field q-field"><span class="q-lab">${t('From the library', 'Z biblioteki')}</span><select id="q-lib-pick">${lib.map((x, i) => `<option value="${i}">${esc(x.name)}${x.unitPrice ? ` · ${esc(money(x.unitPrice, 'en'))}` : ''}</option>`).join('')}</select></label>
      <div class="btn-row"><button type="button" class="btn btn-sm" data-act="lib-add">${t('Add to the quote', 'Dodaj do oferty')}</button><button type="button" class="btn btn-sm btn-ghost" data-act="lib-del">${t('Remove from the library', 'Usuń z biblioteki')}</button></div></div>`
    : `<p class="hint">${t('Save an item with ☆ on its card to use it again in any quote.', 'Zapisz pozycję gwiazdką ☆ na jej karcie, żeby użyć jej w każdej ofercie.')}</p>`}
    <label class="field q-field q-gap"><span class="q-lab">${t('Paste a schedule from Excel', 'Wklej zestawienie z Excela')}</span><textarea id="q-import" rows="4" placeholder="${esc(t('code  description  width  height  qty', 'kod  opis  szerokość  wysokość  ilość'))}"></textarea><span class="hint">${t('Copy the cells in Excel and paste them here, or choose a CSV. With a header row the columns are found by name (code, description, width, height, qty, price, notes); without one they are read in that order.', 'Skopiuj komórki w Excelu i wklej tutaj albo wybierz CSV. Z wierszem nagłówków kolumny są rozpoznawane po nazwie (kod, opis, szerokość, wysokość, ilość, cena, uwagi); bez niego czytane w tej kolejności.')}</span></label>
    <div class="btn-row"><button type="button" class="btn btn-sm" data-act="import">${t('Add the lines', 'Dodaj pozycje')}</button><label class="btn btn-sm btn-ghost q-file">${t('Choose a CSV', 'Wybierz CSV')}<input type="file" id="q-import-file" accept=".csv,.tsv,.txt,text/csv,text/plain" hidden></label></div>
  </section>`;
}
const COLS = { ref: /^(code|ref|item|kod|nr|no\.?)$/i, system: /^(description|name|type|item name|opis|nazwa|typ|system)$/i, widthMm: /^(width|width_mm|w|szer(okość)?|szerokosc)/i, heightMm: /^(height|height_mm|h|wys(okość)?|wysokosc)/i, qty: /^(qty|quantity|ilość|ilosc|szt|pcs)/i, unitPrice: /^(price|unit price|cena)/i, notes: /^(notes?|uwagi|remarks)$/i, material: /^(material|materiał|frame)$/i };
const ORDER = ['ref', 'system', 'widthMm', 'heightMm', 'qty'];
const guessKind = (s) => { const x = s.toLowerCase(); return /lantern|świetlik/.test(x) ? 'lantern' : /rooflight|dachow/.test(x) ? 'rooflight' : /lift|unosz/.test(x) ? 'liftslide' : /bi-?fold|harmonij/.test(x) ? 'bifold' : /slid|przesuw/.test(x) ? 'slimslide' : /sash|skrzynk/.test(x) ? 'sash' : /french|francus/.test(x) ? 'french' : /entrance|wejści/.test(x) ? 'entrance' : /door|drzwi/.test(x) ? 'garden' : /tilt|uchyl/.test(x) ? 'tilt' : /fixed|stał|fix/.test(x) ? 'fixed' : /curtain|kurtyn/.test(x) ? 'curtain' : 'casement'; };
const guessFrame = (s) => { const x = s.toLowerCase(); return /alu.?clad|timber.?alu|drewno.?alu/.test(x) ? 'timber-alu' : /u?pvc/.test(x) ? 'pvc' : /timber|wood|oak|accoya|drewn|sosn|dąb/.test(x) ? 'timber' : 'aluminium'; };
export function parseSchedule(textIn) {
  const rows = String(textIn || '').replace(/^\ufeff/, '').split(/\r?\n/).filter((l) => l.trim());
  if (!rows.length) return [];
  const sep = rows[0].includes('\t') ? '\t' : (rows[0].match(/;/g) || []).length > (rows[0].match(/,/g) || []).length ? ';' : ',';
  const split = (l) => { if (sep === '\t') return l.split('\t'); const out = []; let cur = '', inQ = false; for (let i = 0; i < l.length; i++) { const c = l[i]; if (inQ) { if (c === '"' && l[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') inQ = false; else cur += c; } else if (c === '"') inQ = true; else if (c === sep) { out.push(cur); cur = ''; } else cur += c; } out.push(cur); return out; };
  // A comma inside an amount is not a column (BP-R4-08): "£1,000" split by commas comes back together.
  const glue = (cs) => cs.reduce((out, c) => { const prev = out[out.length - 1]; if (sep === ',' && prev != null && /£\s*-?[\d,]*\d$/.test(prev) && /^\d{3}(\.\d+)?\b/.test(c)) out[out.length - 1] = `${prev},${c}`; else out.push(c); return out; }, []);
  let cells = rows.map((l) => glue(split(l)).map((c) => c.trim()));
  const head = cells[0].map((h) => Object.keys(COLS).find((k) => COLS[k].test(h)) || null);
  // A header names its columns without numbers: "W01, Window, 900…" is a row ("W…" read as Width made it a header).
  const named2 = head.filter(Boolean).length >= 2 && !cells[0].some((c) => /\d/.test(c));
  const map = named2 ? head : ORDER;
  if (named2) cells = cells.slice(1);
  // A number as people write it (BP-R4-08): "£1,000" and "1,200" are thousands, "1.234,50" is Polish, "12,5" a decimal, "2 400" spaced.
  const numOf = (v) => {
    let t = String(v ?? '').replace(/[^\d.,-]/g, '');
    if (!t) return 0;
    const lc = t.lastIndexOf(','), ld = t.lastIndexOf('.');
    if (lc >= 0 && ld >= 0) t = lc > ld ? t.replace(/\./g, '').replace(',', '.') : t.replace(/,/g, '');
    else if (/^-?\d{1,3}(,\d{3})+$/.test(t)) t = t.replace(/,/g, '');
    else if (/^-?\d{1,3}(\.\d{3}){2,}$/.test(t)) t = t.replace(/\./g, '');
    else t = t.replace(',', '.');
    const n = Number(t); return Number.isFinite(n) ? n : 0;
  };
  return cells.flatMap((r) => {
    const v = {};
    if (named2) map.forEach((k, i) => { if (k && r[i] != null && r[i] !== '') v[k] = r[i]; });
    else {
      // No header (BP-K-46): read the cells by what they hold — numbers are width, height, quantity in that order; a short code
      // with a digit (W01, D2) is the reference; the other words are the description.
      // Round 3 (BP-K-46): an amount with £ (or a fourth number) is the price; the first words are the description and
      // words after the numbers are the notes, not glued to the name.
      const cellsIn = r.filter((c) => c !== '');
      const isMoney = (c) => /£|gbp|zł|pln/i.test(c) && /\d/.test(c);
      const isNum = (c) => /^[\d\s.,]+(mm|szt|pcs)?$/i.test(c);
      const money = cellsIn.find(isMoney);
      const nums = cellsIn.filter((c) => isNum(c) && c !== money);
      const code = cellsIn.find((c) => !isNum(c) && !isMoney(c) && c.length <= 10 && !/\s/.test(c) && /\d/.test(c));
      if (code) v.ref = code;
      const firstNum = cellsIn.findIndex((c) => isNum(c) || isMoney(c));
      const words = cellsIn.map((c, i) => [c, i]).filter(([c]) => c !== code && !isNum(c) && !isMoney(c));
      const before = words.filter(([, i]) => firstNum < 0 || i < firstNum).map(([c]) => c), after = words.filter(([, i]) => firstNum >= 0 && i > firstNum).map(([c]) => c);
      if (before.length) v.system = before.join(' '); else if (after.length) v.system = after.shift();
      if (after.length) v.notes = after.join(' · ');
      if (nums[0]) v.widthMm = nums[0]; if (nums[1]) v.heightMm = nums[1]; if (nums[2]) v.qty = nums[2];
      if (money) v.unitPrice = money; else if (nums[3]) v.unitPrice = nums[3];
    }
    if (!v.system && !v.ref && !v.widthMm) return [];
    const desc = [v.system, v.material].filter(Boolean).join(' ');
    return [{ ...newProduct(), ref: (v.ref || '').slice(0, 20), system: v.system || '', material: v.material || '', kind: guessKind(desc), frame: guessFrame(desc),
      widthMm: v.widthMm ? String(Math.round(numOf(v.widthMm))) : '', heightMm: v.heightMm ? String(Math.round(numOf(v.heightMm))) : '',
      qty: Math.max(1, Math.round(numOf(v.qty)) || 1), unitPrice: r2(numOf(v.unitPrice)), notes: v.notes || '' }];
  });
}

// ---------- extras and options (analysis item 7) ----------
// An extra is a priced line in the total (scaffolding, a skip, a parking permit, out-of-hours work). An option is an
// alternative or add-on priced beside the quote (triple glazing, a second colour, laminated glass) that stays out of
// the total, instead of writing a second quote. Our cost on an extra counts in the margin; never printed.
function extrasBox(q) {
  const xs = q.extras || [];
  return `<section class="q-box" id="q-extras"><h3 class="q-sub">${t('Extras and options', 'Dopłaty i opcje')}</h3>
    <p class="hint">${t('Extra: a line in the total, e.g. scaffolding or a parking permit. Option: priced for the client to choose, not in the total.', 'Dopłata: linia w sumie, np. rusztowanie albo pozwolenie na parkowanie. Opcja: wyceniona do wyboru klienta, poza sumą.')}</p>
    ${xs.map((x) => `<div class="q-x" data-xid="${esc(x.id)}">
      <div class="seg q-x-kind" role="group"><button type="button" data-act="x-kind" data-v="extra" aria-pressed="${x.kind === 'extra'}">${t('Extra', 'Dopłata')}</button><button type="button" data-act="x-kind" data-v="option" aria-pressed="${x.kind === 'option'}">${t('Option', 'Opcja')}</button></div>
      <div class="q-grid">
        ${field(t('Description', 'Opis'), text(`x:${x.id}:label`, x.label, x.kind === 'option' ? t('Triple glazing on all items', 'Trzy szyby we wszystkich pozycjach') : t('Scaffolding, two weeks', 'Rusztowanie, dwa tygodnie')), '', 'wide')}
        ${field(t('Price, net £', 'Cena, netto £'), num(`x:${x.id}:amount`, x.amount))}
        ${field(t('Our cost, net £', 'Nasz koszt, netto £'), num(`x:${x.id}:cost`, x.cost), x.kind === 'option' ? t('Counts in the margin once the client takes it.', 'Liczy się do marży, gdy klient ją wybierze.') : '', 'q-cost')}
      </div>
      <button type="button" class="btn btn-sm btn-ghost" data-act="del-x">${t('Remove', 'Usuń')}</button>
    </div>`).join('')}
    <div class="btn-row q-gap"><button type="button" class="btn btn-sm btn-ghost" data-act="add-x" data-v="extra">+ ${t('Extra', 'Dopłata')}</button><button type="button" class="btn btn-sm btn-ghost" data-act="add-x" data-v="option">+ ${t('Option', 'Opcja')}</button></div>
  </section>`;
}
function optionsSection(q, w, L) {
  const os = (q.extras || []).filter((x) => x.kind === 'option' && x.label.trim());
  if (!os.length) return '';
  return `<section class="of-sec of-keep of-options" data-options><h3>${esc(w.options)}</h3>
    <p class="of-muted of-small">${esc(w.optionsNote)}</p>
    <div class="of-totals of-plain">${os.map((x) => `<div class="of-row"><span>${esc(x.label.trim())}</span><span>+ ${esc(money(x.amount, L))}</span></div>`).join('')}</div>
  </section>`;
}

function marginBox(q) {
  const m = marginOf(q);
  if (!m.base) return `<div class="q-margin" id="q-margin"><p class="q-sum-k">${t('MARGIN', 'MARŻA')}</p><p class="hint">${t('Type our cost on each line to see the margin here.', 'Wpisz nasz koszt przy pozycjach, a marża pokaże się tutaj.')}</p></div>`;
  const low = m.pct != null && m.pct < 20;
  return `<div class="q-margin${low ? ' is-low' : ''}" id="q-margin"><p class="q-sum-k">${t('MARGIN', 'MARŻA')}</p>
    <p class="q-margin-v">${esc(money(m.margin, 'en'))}${m.pct == null ? '' : ` <span>${esc(String(m.pct))}%</span>`}</p>
    <ul class="q-sum-list"><li><span>${t('Sale, net', 'Sprzedaż, netto')}</span><span>${esc(money(m.sale, 'en'))}</span></li><li><span>${t('Our cost', 'Nasz koszt')}</span><span>${esc(money(m.base, 'en'))}</span></li>${m.reserve ? `<li><span>${t('Reserve', 'Rezerwa')} ${esc(String(q.contingencyPct))}%</span><span>${esc(money(m.reserve, 'en'))}</span></li>` : ''}${m.markup == null ? '' : `<li><span>${t('Markup on cost', 'Narzut na koszt')}</span><span>${esc(String(m.markup))}%</span></li>`}</ul>
    ${low ? `<p class="q-warn">${t('Below 20%.', 'Poniżej 20%.')}</p>` : ''}</div>`;
}

// ---------- our cost from a supplier quote on the project, then the price as cost + markup (analysis item 6) ----------
// The supplier quotes the whole job; the builder needs a cost per line. The chosen quote's comparable net (0039) is
// spread over the lines by their price (by size when nothing is priced yet); installation and transport quotes fill
// those costs. Then one click prices every line at its cost plus the markup. Staff only, never printed.
const projCosts = new Map(); // project id → priced supplier quotes, or 'loading'
let costPick = null;
const COST_CAT = { production: ['Production', 'Produkcja'], transport: ['Transport', 'Transport'], installation: ['Installation', 'Montaż'], other: ['Other', 'Inne'] };
function projectCosts(q) {
  const pid = projectOf(q); if (!pid || !store.listCosts) return null;
  if (!projCosts.has(pid)) {
    projCosts.set(pid, 'loading');
    store.listCosts(pid).catch(() => []).then((list) => {
      projCosts.set(pid, (list || []).filter((c) => c.status === 'received' || c.status === 'accepted'));
      if (current() && projectOf(current()) === pid && root?.querySelector('#q-costs')) { const y = scrollY; draw(); scrollTo(0, y); }
    });
  }
  return projCosts.get(pid);
}
function pickedCost(list) {
  const prod = list.filter((c) => c.category === 'production').sort((a, b) => netOf(a) - netOf(b));
  return list.find((c) => c.id === costPick) || prod.find((c) => c.status === 'accepted') || prod[0] || list[0] || null;
}
function costBox(q) {
  if (!q.products.length) return '';
  const list = projectCosts(q), head3 = `<h3 class="q-sub">${t('Our cost from a supplier quote', 'Koszt z oferty dostawcy')}</h3>`;
  if (list == null) return `<section class="q-box no-print" id="q-costs">${head3}<p class="hint">${t('Link the quote to a project in step 01 to use the supplier quotes entered on it.', 'Połącz ofertę z projektem w kroku 01, żeby użyć ofert dostawców wpisanych na projekcie.')}</p></section>`;
  if (list === 'loading') return `<section class="q-box no-print" id="q-costs">${head3}<p class="hint">${t('Loading the supplier quotes…', 'Wczytuję oferty dostawców…')}</p></section>`;
  if (!list.length) return `<section class="q-box no-print" id="q-costs">${head3}<p class="hint">${t('No priced supplier quote on the project yet. Enter them on the project card, under Costs & margin.', 'Na projekcie nie ma jeszcze wycenionej oferty dostawcy. Wpisz je na karcie projektu, w Kosztach i marży.')}</p></section>`;
  const pick = pickedCost(list);
  return `<section class="q-box no-print" id="q-costs">${head3}
    <p class="hint">${t('Choose the quote: production is spread over the lines by their price, installation and transport fill those costs. Then set the prices from the cost.', 'Wybierz ofertę: produkcja rozkłada się na pozycje według ich cen, montaż i transport wpisują się w te koszty. Potem ustaw ceny od kosztu.')}</p>
    <div class="q-stack q-gap">${list.map((c) => `<button type="button" class="q-card q-cost-pick" data-act="cost-pick" data-v="${esc(c.id)}" aria-pressed="${pick?.id === c.id}"><strong>${esc(c.supplier)}${c.variant ? ` · ${esc(c.variant)}` : ''}</strong><span>${esc(t(...(COST_CAT[c.category] || COST_CAT.other)))} · ${esc(money(netOf(c), 'en'))} ${t('net', 'netto')}${c.status === 'accepted' ? ` · ${t('accepted', 'przyjęta')}` : ''}</span></button>`).join('')}</div>
    <div class="btn-row q-gap"><button type="button" class="btn btn-sm" data-act="cost-spread">${t('Use this cost', 'Użyj tego kosztu')}</button></div>
    <div class="q-grid q-gap">${field(t('Markup on cost, %', 'Narzut na koszt, %'), num('q:markupPct', q.markupPct), t('30% markup is a 23% margin.', 'Narzut 30% to marża 23%.'), 'q-cost')}</div>
    <div class="btn-row q-gap"><button type="button" class="btn btn-sm btn-ghost" data-act="cost-price">${t('Set the prices: cost + markup', 'Ustaw ceny: koszt + narzut')}</button></div>
  </section>`;
}
function spreadCost(q, c) {
  const net = netOf(c);
  if (c.category === 'installation') { q.installCost = net; return t('Installation cost set.', 'Wpisano koszt montażu.'); }
  if (c.category === 'transport') { q.deliveryCost = net; return t('Freight cost set.', 'Wpisano koszt transportu.'); }
  const ps = q.products.filter((p) => p.qty > 0);
  const byPrice = ps.map((p) => p.qty * (Number(p.unitPrice) || 0)), bySize = ps.map((p) => p.qty * ((Number(p.widthMm) || 0) * (Number(p.heightMm) || 0) || 1));
  const w = byPrice.some((x) => x > 0) ? byPrice : bySize, all = w.reduce((s, x) => s + x, 0);
  ps.forEach((p, i) => { p.unitCost = r2((net * w[i]) / all / p.qty); });
  return t(`Cost spread over ${ps.length} lines.`, `Koszt rozłożony na ${ps.length} pozycje.`);
}

// ---------- request for quotes to suppliers (supplier-mail review, 25.11.2026) ----------
// The team asked 2–7 suppliers per job and pasted the same description by hand each time; every supplier priced
// differently (VAT in or out, delivery in or extra, minimums). One text per language with the items and the same
// questions, plus a CSV of the schedule. No client name or address: only the postcode district for delivery.
const RFQ_ASK = {
  en: ['Price per item, net of VAT (say if VAT is included)', 'Delivery to the postcode above: included, a separate amount, or to be agreed; any minimum order', 'Lead time from the signed order', 'How long the price is valid', 'U-value of each item and the glass make-up', 'Trickle vents, cills and flashings: included or priced separately', 'If you offer an alternative system or glass, price it as a separate option'],
  pl: ['Cena netto za pozycję (proszę napisać, czy z VAT)', 'Dostawa na kod pocztowy powyżej: w cenie, osobna kwota czy do ustalenia; minimum logistyczne', 'Czas realizacji od podpisanego zamówienia', 'Ważność oferty', 'Współczynnik U każdej pozycji i pakiet szybowy', 'Nawiewniki, parapety i obróbki: w cenie czy osobno', 'Jeśli proponują Państwo inny system albo szybę, proszę wycenić to jako osobną opcję'],
};
const itemCode = (p, i) => p.ref.trim() || `${String(i + 1).padStart(2, '0')}`;
function rfqText(q, lang) {
  const pl = lang === 'pl', district = String(q.postcode || '').trim().split(/\s+/)[0].toUpperCase();
  const items = q.products.map((p, i) => `${itemCode(p, i)}: ${[named(FRAMES, p.frame, lang), itemTitle(p, lang), size(p.widthMm, p.heightMm, lang), `${pl ? 'ilość' : 'qty'} ${p.qty}`,
    ...specRows(p, lang).map((s) => `${s.label.toLowerCase()}: ${s.value}`), p.drawingRef.trim() ? `${pl ? 'rysunek' : 'drawing'} ${p.drawingRef.trim()}` : '', p.notes.trim()].filter(Boolean).join('; ')}`);
  const firmLines = [firm.legalEntity.trim(), firm.companyNo.trim() && `${pl ? 'Nr firmy' : 'Company no.'} ${firm.companyNo.trim()}`].filter(Boolean);
  return [
    pl ? 'Dzień dobry,' : 'Hello,', '',
    pl ? `prosimy o wycenę poniższych pozycji (nasze oznaczenie ${q.reference}).` : `Please quote for the items below (our reference ${q.reference}).`,
    district ? (pl ? `Dostawa: Wielka Brytania, kod ${district}.` : `Delivery: ${district}, UK.`) : '', '',
    ...items, '',
    pl ? 'Prosimy w ofercie podać:' : 'In your quote please state:', ...RFQ_ASK[pl ? 'pl' : 'en'].map((x) => `- ${x}`), '',
    pl ? 'Rysunki i zestawienie w załączniku.' : 'Drawings and the schedule are attached.', '',
    pl ? 'Pozdrawiamy,' : 'Kind regards,', q.preparedBy.trim() || firm.preparedBy.trim(), 'Brick & Pane', ...firmLines,
  ].filter((l, i, a) => l !== '' || a[i - 1] !== '').join('\n');
}
const csvCell = (v) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
function rfqCsv(q) {
  const head = ['code', 'material', 'type', 'name', 'width_mm', 'height_mm', 'qty', ...SPEC.map((s) => s.key), 'drawing', 'notes'];
  const rows = q.products.map((p, i) => [itemCode(p, i), named(FRAMES, p.frame, 'en'), named(KINDS, p.kind, 'en'), p.system, p.widthMm, p.heightMm, p.qty, ...SPEC.map((s) => p[s.key] ?? ''), p.drawingRef, p.notes]);
  return [head, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n');
}
let rfqLang = null; // the language of the request shown under the products, or null
function rfqBox(q) {
  if (!q.products.length) return '';
  return `<section class="q-box no-print" id="q-rfq"><h3 class="q-sub">${t('Request for quotes to suppliers', 'Zapytanie do dostawców')}</h3>
    <p class="hint">${t('The items above as one email text with the same questions for every supplier, and the schedule as CSV. No client name or address goes in it.', 'Pozycje powyżej jako jeden tekst maila z tymi samymi pytaniami do każdego dostawcy i zestawienie w CSV. Bez nazwiska i adresu klienta.')}</p>
    <div class="btn-row q-gap"><button type="button" class="btn btn-sm btn-ghost" data-act="rfq" data-v="pl">${t('Text in Polish', 'Tekst po polsku')}</button><button type="button" class="btn btn-sm btn-ghost" data-act="rfq" data-v="en">${t('Text in English', 'Tekst po angielsku')}</button><button type="button" class="btn btn-sm btn-ghost" data-act="rfq-csv">${t('Schedule (CSV)', 'Zestawienie (CSV)')}</button></div>
    ${rfqLang ? `<label class="field q-field q-gap"><span class="q-lab">${t('Copy into the email', 'Skopiuj do maila')}</span><textarea id="q-rfq-text" rows="14" readonly>${esc(rfqText(q, rfqLang))}</textarea></label>` : ''}
  </section>`;
}

// ---------- pages ----------
function estimateAmount(q) {
  return isComparison(q) ? QUOTE_OPTIONS.filter((option) => optionHasItems(q, option)).map((option) => `${option} ${money(totals(q, option).net, q.docLang)}`).join(' · ')
    : money(totals(q).net, q.docLang);
}

function listPage(nav) {
  const sorted = [...quotes].sort((a, b) => b.updatedAt - a.updatedAt);
  return `<div class="container section-tight q-list-page">
    <div class="dash-head"><div><span class="eyebrow">${t('Internal', 'Wewnętrzne')}</span><h1 class="app-h1">${t('Quotes', 'Oferty')}</h1></div></div>
    <div class="board-tools">${nav}</div>
    <p class="q-intro">${t('The same offer as on the website. Aluminium, timber, PVC or timber-aluminium. The client sees the system on every line and one total. Empty fields are left out.', 'Ta sama oferta co na stronie. Aluminium, drewno, PVC albo drewno z aluminium na zewnątrz. Klient widzi system przy każdej pozycji i jedną sumę. Puste pola nie wchodzą.')}</p>
    <div class="btn-row"><button type="button" class="btn" data-act="new">+ ${t('New quote', 'Nowa oferta')}</button><button type="button" class="btn btn-ghost" data-act="word-number">${t('Reserve a number for Word', 'Zarezerwuj numer do Worda')}</button><button type="button" class="btn btn-ghost" data-act="sample">${t('See an example', 'Zobacz na przykładzie')}</button></div>
    <p class="note q-gap">${store.mode === 'demo' ? t('Demo mode: quotes stay in this browser.', 'Tryb demo: oferty zostają w tej przeglądarce.') : t('Saved for the whole team. Nothing is sent on its own: print the quote or save it as PDF.', 'Zapisuje się dla całego zespołu. Nic nie wysyła się samo: wydrukuj ofertę albo zapisz ją jako PDF.')}</p>
    <h2 class="q-sub">${t('Saved', 'Zapisane')}</h2>
    ${sorted.length ? `<ul class="q-list">${sorted.map((q) => { const tot = totals(q); return `<li class="q-item" data-qid="${esc(q.id)}">
      <a class="q-item-open" href="#/quotes/${esc(q.id)}"><span class="q-item-head"><span class="q-item-name">${esc(q.customerName.trim() || t('Untitled', 'Bez nazwy'))}</span><span class="q-item-total">${(() => { const last = sendsOf(q)[0], working = tot.net; const shown = last ? Number(last.total) : working; return `${esc(last ? money(shown, q.docLang) : estimateAmount(q))}${last && !isComparison(q) && Math.abs(shown - working) > 0.5 ? ` <span class="q-warn">${esc(t(`changes not sent: ${money(working, q.docLang)}`, `zmiany niewysłane: ${money(working, q.docLang)}`))}</span>` : ''}`; })()}</span></span>
      <span class="q-item-meta">${esc(q.reference)} · ${esc(longDate(q.date, LANG))} · ${esc(scopeShort(q))} · ${q.docLang === 'pl' ? 'PL' : 'EN'}</span>
      <span class="q-item-meta q-item-st">${statusTag(q)}</span></a>
      <div class="btn-row q-gap"><button type="button" class="btn btn-sm btn-ghost" data-act="dup">${t('Duplicate', 'Duplikuj')}</button>${sendsOf(q).length ? `<span class="hint">${t('Sent quotes are kept.', 'Wysłanych ofert się nie usuwa.')}</span>` : pendingDelete === q.id
        ? `<button type="button" class="btn btn-sm" data-act="del-yes">${t('Delete for good', 'Usuń na pewno')}</button><button type="button" class="btn btn-sm btn-ghost" data-act="del-no">${t('Keep it', 'Zostaw')}</button>`
        : `<button type="button" class="btn btn-sm btn-ghost" data-act="del-ask">${t('Delete', 'Usuń')}</button>`}</div>
    </li>`; }).join('')}</ul>` : `<p class="callout">${t('Nothing yet. A new quote, or the example of an extension in London.', 'Jeszcze nic. Nowa oferta albo przykład rozbudowy w Londynie.')}</p>`}
  </div>`;
}

function reviewWarnings(q) {
  const productText = q.products.flatMap((item) => [item.system, item.material, item.notes, ...specRows(item, q.docLang).map((field) => field.value)]);
  const text = [...productText, q.projectNotes, q.termsNote, q.guarantee, q.certification].join(' ');
  const warnings = [];
  if (/\b(?:eko[ -]?okna|evolve)\b/i.test(text)) warnings.push(t('Check the estimate for supplier names before sharing.', 'Sprawdź, czy w wycenie nie ma nazw dostawców.'));
  if (q.docLang === 'en' && /[ąćęłńóśźż]/iu.test(text)) warnings.push(t('Check the estimate for Polish text before sharing.', 'Sprawdź, czy w angielskiej wycenie nie ma polskiego tekstu.'));
  return warnings.length ? `<ul class="callout q-warn no-print">${warnings.map((warning) => `<li>${esc(warning)}</li>`).join('')}</ul>` : '';
}
function editorPage(q) {
  const i = STEPS.findIndex((s) => s.id === step);
  const accepted = metaOf(q).status === 'accepted' ? sendsOf(q)[0] : null;
  const body = { client: stepClient, products: stepProducts, install: stepInstall, terms: stepTerms,
    offer: (x) => accepted ? sendPanel(x) : optionChoice(x) + reviewWarnings(x) + sendPanel(x) + estimate(x) }[step](q);
  return `<div class="container-wide section-tight q-desk">
    <div class="q-top no-print">
      <nav class="breadcrumb" aria-label="${t('Breadcrumb', 'Ścieżka')}"><ol><li><a href="#/board">${t('Pipeline', 'Lejek')}</a></li><li><a href="#/quotes">${t('Quotes', 'Oferty')}</a></li><li aria-current="page" id="q-crumb">${esc(q.customerName.trim() || t('New quote', 'Nowa oferta'))}</li></ol></nav>
      <div class="btn-row">
        <div class="seg q-lang" role="group" aria-label="${t('Language of the quote for the client', 'Język oferty dla klienta')}">${['en', 'pl'].map((l) => `<button type="button" data-act="lang" data-v="${l}" aria-pressed="${q.docLang === l}" class="${q.docLang === l ? 'is-on' : ''}">${l.toUpperCase()}</button>`).join('')}</div>
        ${accepted ? '' : `<button type="button" class="btn btn-sm btn-ghost" data-act="print">${ICON.print}${t('Print', 'Drukuj')}</button>
        <button type="button" class="btn btn-sm btn-ghost" data-act="word">${t('Download Word', 'Pobierz Word')}</button>`}
      </div>
    </div>
    ${accepted ? '' : changedNote(q)}
    ${metaOf(q).status === 'accepted' ? `<div class="callout q-locked-note no-print" data-qid="${esc(q.id)}"><p>${t('The client accepted this quotation, so it no longer changes: it is the contract. For a revision, make a copy.', 'Klient zaakceptował tę ofertę, więc już się nie zmienia: to umowa. Na rewizję zrób kopię.')}</p><button type="button" class="btn btn-sm" data-act="dup">${t('Make a copy', 'Zrób kopię')}</button></div>` : ''}
    <div class="q-frame${step === 'offer' ? ' is-offer' : ''}">
      <nav class="q-steps no-print" aria-label="${t('Quote steps', 'Kroki oferty')}">${STEPS.map((s, n) => `<button type="button" class="q-step" data-act="step" data-v="${s.id}" ${s.id === step ? 'aria-current="step"' : ''}><span>${String(n + 1).padStart(2, '0')}</span>${t(s.en, s.pl)}</button>`).join('')}</nav>
      <div class="q-main">${metaOf(q).status === 'accepted' && step !== 'offer' ? `<fieldset class="q-locked" disabled>${body}</fieldset>` : body}</div>
      ${accepted || step === 'offer' ? '' : `<aside class="q-aside no-print" id="q-sum">${summary(q)}</aside>`}
    </div>
    <div class="q-foot no-print">
      <button type="button" class="btn btn-sm btn-ghost" data-act="prev" ${i === 0 ? 'disabled' : ''}>← ${t('Back', 'Wstecz')}</button>
      <p class="q-foot-total"><small>${t('Total', 'Razem')}</small><strong id="q-total">${esc(accepted ? money(Number(accepted.total), q.docLang) : estimateAmount(q))}</strong></p>
      ${accepted ? '' : step === 'offer' ? `<button type="button" class="btn btn-sm" data-act="print">${ICON.print}${t('Print', 'Drukuj')}</button>` : `<button type="button" class="btn btn-sm" data-act="next">${t('Next', 'Dalej')} →</button>`}
    </div>
  </div>`;
}

// Redraws the parts that depend on amounts while someone types, without touching the fields.
function live() {
  const q = current(); if (!q || !root) return;
  const tot = totals(q);
  const sum = root.querySelector('#q-sum'); if (sum) sum.innerHTML = summary(q);
  const total = root.querySelector('#q-total'); if (total) total.textContent = estimateAmount(q);
  const crumb = root.querySelector('#q-crumb'); if (crumb) crumb.textContent = q.customerName.trim() || t('New quote', 'Nowa oferta');
  const ps = root.querySelector('#q-paysum'); if (ps) ps.outerHTML = paySumLine(q);
  const amounts = payAmounts(q.payments, tot.net, payOk(q));
  $$('[data-pay-amt]', root).forEach((el) => { el.textContent = isComparison(q) ? '—' : money(amounts[+el.dataset.payAmt] ?? 0, q.docLang); });
  const fit = root.querySelector('#q-fit-sum'); if (fit) fit.innerHTML = fitLine(q);
  $$('[data-uw-warn]', root).forEach((el) => { const p = q.products.find((x) => x.id === el.dataset.uwWarn); el.textContent = p ? uwWarn(p) : ''; });
}

function draw() {
  const q = current();
  if (!q) return;
  root.innerHTML = editorPage(q);
  const preview = root.querySelector('.offer');
  if (preview) resolveMedia(preview);
  // On a phone the steps are one row of pills that scrolls sideways: keep the open step in view (sideways only).
  const bar = root.querySelector('.q-steps'), on = bar?.querySelector('[aria-current]');
  if (bar && on && bar.scrollWidth > bar.clientWidth) { const a = bar.getBoundingClientRect(), b = on.getBoundingClientRect(); bar.scrollLeft += b.left - a.left - (a.width - b.width) / 2; }
  document.title = `${q.reference} · ${t('Quote', 'Oferta')} | CRM`;
}

// ---------- events (bound once on the CRM's #app) ----------
function setValue(el) {
  let v = el.type === 'checkbox' ? el.checked : el.value;
  if (el.dataset.t === 'num') {
    let c = el.value.replace(/[^\d.,]/g, '').replace(',', '.');
    if (c.split('.').length > 2) c = el.dataset.last ?? '';
    if (c !== el.value) el.value = c;
    el.dataset.last = c;
    v = c === '' || c === '.' ? 0 : Number.isFinite(Number(c)) ? Number(c) : 0;
  } else if (el.dataset.t === 'int') {
    const c = el.value.replace(/\D/g, '');
    if (c !== el.value) el.value = c;
    v = c === '' ? 0 : Number(c);
  }
  const [scope, a, b] = el.dataset.b.split(':');
  if (scope === 'firm') { firm[a] = v; firmDirty = true; later(); return; }
  const q = current(); if (!q) return;
  if (scope === 'q') {
    q[a] = v;
    if (a === 'issueOption') { if (!v) delete q.issueOption; sendForm = null; }
  } else if (scope === 'p') {
    const p = q.products.find((x) => x.id === a);
    if (p) {
      if (b === 'option' && !v) delete p.option;
      else p[b] = v;
    }
  }
  else if (scope === 'il') { const l = q.installLines.find((x) => x.key === a); if (l) l[b] = v; }
  else if (scope === 'pay') { const s = q.payments.find((x) => x.id === a); if (s) s[b] = v; }
  else if (scope === 'x') { const x = (q.extras || []).find((e) => e.id === a); if (x) x[b] = v; }
  touch(q);
}

async function act(btn) {
  const a = btn.dataset.act, v = btn.dataset.v;
  if (['new', 'word-number', 'sample', 'dup', 'del-ask', 'del-yes', 'del-no'].includes(a)) return listAct(a, btn);
  const q = current(); if (!q) return;
  if (a === 'copy-reference') {
    try {
      await navigator.clipboard.writeText(q.reference);
      toast(t('Estimate number copied.', 'Skopiowano numer oferty.'), { tone: 'ok' });
    } catch {
      const input = root.querySelector('[data-b="q:reference"]');
      input?.focus(); input?.select();
      toast(t('The number is selected. Copy it from the field.', 'Numer jest zaznaczony. Skopiuj go z pola.'));
    }
    return;
  }
  if (/^(send|st)-/.test(a)) return sendAct(a, v, q);
  if (a === 'cost-pick') { costPick = v; const y = scrollY; draw(); scrollTo(0, y); return; }
  if (a === 'cost-spread' || a === 'cost-price') {
    const list = projectCosts(q); const c = Array.isArray(list) ? pickedCost(list) : null;
    let msg;
    if (a === 'cost-spread') { if (!c) return; msg = spreadCost(q, c); }
    else {
      const m = Number(q.markupPct) || 0, lines = q.products.filter((p) => Number(p.unitCost) > 0);
      if (!lines.length) { toast(t('Type or spread the cost on the lines first.', 'Najpierw wpisz albo rozłóż koszt na pozycje.')); return; }
      lines.forEach((p) => { p.unitPrice = r2(p.unitCost * (1 + m / 100)); });
      msg = t(`Prices set on ${lines.length} lines.`, `Ceny ustawione na ${lines.length} pozycjach.`);
    }
    touch(q); const y = scrollY; draw(); scrollTo(0, y); toast(msg);
    return;
  }
  if (a === 'rfq') {
    rfqLang = v; const y = scrollY; draw(); scrollTo(0, y);
    const box = root.querySelector('#q-rfq-text'); box?.select();
    navigator.clipboard?.writeText(box?.value || '').then(() => toast(t('Copied. Paste it into the email to each supplier.', 'Skopiowane. Wklej do maila do każdego dostawcy.')), () => {});
    return;
  }
  if (a === 'rfq-csv') {
    const blob = new Blob([`\ufeff${rfqCsv(q)}`], { type: 'text/csv' });
    const link = document.createElement('a'); link.href = URL.createObjectURL(blob); link.download = `${q.reference}-schedule.csv`; link.click(); URL.revokeObjectURL(link.href);
    return;
  }
  const pid = btn.closest('[data-pid]')?.dataset.pid, sid = btn.closest('[data-sid]')?.dataset.sid;
  const i = STEPS.findIndex((s) => s.id === step);
  switch (a) {
    case 'step': step = v; break;
    case 'prev': step = STEPS[i - 1]?.id || 'client'; break;
    case 'next': step = STEPS[i + 1]?.id || 'offer'; break;
    case 'word': {
      try {
        checkMedia(q);
        const body = document.createElement('div');
        body.innerHTML = estimate(q);
        body.querySelectorAll('.no-print, svg').forEach((el) => el.remove());
        await resolveMedia(body, true);
        const { makeDocx } = await import('./docx.js');
        const paragraphs = [...body.querySelectorAll('h2, h3, p, .of-row, .of-spec > div, figcaption, img[data-estimate-image]')].flatMap((el) => {
          if (el.closest('.of-brand')) return [];
          if (el.matches('img')) return [{ image: el.src, alt: el.alt, width: Number(el.dataset.mmWidth), height: Number(el.dataset.mmHeight) }];
          const text = el.matches('.of-row, .of-spec > div')
            ? [...el.children].map((child) => child.textContent.trim()).join(' — ')
            : el.textContent.trim();
          return text ? [{ text, heading: el.matches('h2, h3') }] : [];
        });
        const url = URL.createObjectURL(makeDocx('Brick & Pane', paragraphs));
        const link = document.createElement('a');
        link.href = url;
        link.download = `${pdfBase(q)}.docx`;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      } catch (error) { toast(error.message, { tone: 'error' }); }
      return;
    }
    case 'print': {
      try {
        checkMedia(q);
        step = 'offer'; draw();
        await flush();
        await resolveMedia(root.querySelector('.offer'), true);
        const title = document.title;
        document.title = pdfBase(q);
        addEventListener('afterprint', () => { document.title = title; }, { once: true });
        print();
      } catch (error) { toast(error.message, { tone: 'error' }); }
      return;
    }
    case 'media-remove': {
      const p = q.products.find((row) => row.id === pid);
      if (!p || !MEDIA_KINDS.includes(v) || mediaUploads.has(q.id)) return;
      delete p[v];
      if (v === 'drawing') delete p.drawingMm;
      break;
    }
    case 'lang':
      if (q.leadTime === DEFAULT_LEAD[q.docLang]) q.leadTime = DEFAULT_LEAD[v];
      q.docLang = v;
      break;
    case 'audience': q.audience = v; break;
    case 'mode': q.installMode = v; break;
    case 'valid30': q.validUntil = addDays(q.date || today(), 30); break;
    case 'add-item': q.products.push(newProduct()); break;
    case 'lib-save': {
      const p = q.products.find((x) => x.id === pid); if (!p) return;
      const item = JSON.parse(JSON.stringify(p));
      for (const key of ['id', 'ref', 'location', 'qty', 'showSpec', 'drawing', 'drawingMm', 'drawingRef', 'photo', 'option']) delete item[key];
      const name = libName(p), lib = libItems().filter((x) => x.name !== name);
      firm.library = [...lib, { ...item, name }].slice(-200); firmDirty = true; later();
      toast(t(`Saved to the library: ${name}.`, `Zapisano w bibliotece: ${name}.`)); const y = scrollY; draw(); scrollTo(0, y); return;
    }
    case 'lib-add': { const x = libItems()[Number(root.querySelector('#q-lib-pick')?.value)]; if (!x) return; const { name, ...item } = x; void name; q.products.push({ ...newProduct(), ...item, id: uid(), ref: '', qty: 1 }); break; }
    case 'lib-del': { const i = Number(root.querySelector('#q-lib-pick')?.value); if (!libItems()[i]) return; firm.library = libItems().filter((_, j) => j !== i); firmDirty = true; later(); const y = scrollY; draw(); scrollTo(0, y); return; }
    case 'import': {
      const lines = parseSchedule(root.querySelector('#q-import')?.value);
      if (!lines.length) { toast(t('Nothing to add: paste the cells with at least a description or a size.', 'Nic do dodania: wklej komórki z opisem albo wymiarem.')); return; }
      q.products.push(...lines); toast(t(lines.length === 1 ? "1 line added. Check its type and material." : `${lines.length} lines added. Check the type and material of each.`, `Dodano pozycje: ${lines.length}. Sprawdź typ i materiał każdej.`)); break;
    }
    case 'add-x': (q.extras ||= []).push({ id: uid(), kind: v === 'option' ? 'option' : 'extra', label: '', amount: 0, cost: 0 }); break;
    case 'x-kind': { const x = (q.extras || []).find((e) => e.id === btn.closest('[data-xid]')?.dataset.xid); if (x) x.kind = v === 'option' ? 'option' : 'extra'; break; }
    case 'del-x': q.extras = (q.extras || []).filter((e) => e.id !== btn.closest('[data-xid]')?.dataset.xid); break;
    case 'copy-item': { const i = q.products.findIndex((p) => p.id === pid); if (i >= 0) q.products.splice(i + 1, 0, { ...JSON.parse(JSON.stringify(q.products[i])), id: uid(), ref: '' }); break; }
    case 'del-item': q.products = q.products.filter((p) => p.id !== pid); break;
    case 'up': case 'down': {
      const from = q.products.findIndex((p) => p.id === pid), to = from + (a === 'up' ? -1 : 1);
      if (from < 0 || to < 0 || to >= q.products.length) return;
      const [p] = q.products.splice(from, 1); q.products.splice(to, 0, p); break;
    }
    case 'spec': { const p = q.products.find((x) => x.id === pid); if (p) p.showSpec = !p.showSpec; break; }
    case 'add-stage': q.payments.push({ id: uid(), key: 'custom', percent: 0, label: '', trigger: '' }); break;
    case 'del-stage': if (q.payments.length > 1) q.payments = q.payments.filter((s) => s.id !== sid); break;
    default: return;
  }
  touch(q);
  const y = scrollY; draw();
  if (['step', 'prev', 'next'].includes(a)) scrollTo(0, 0); else scrollTo(0, y);
}

const failed = (e) => e?.message || t('Something went wrong. Try again.', 'Coś poszło nie tak. Spróbuj ponownie.');

async function sendAct(a, v, q) {
  const redraw = () => { const y = scrollY; draw(); scrollTo(0, y); };
  try {
    if (a === 'send-pdf') {
      const s = log.sends.find((x) => x.id === v);
      if (!s?.pdf_path) { toast(t('No file in demo mode.', 'W trybie demo nie ma pliku.')); return; }
      // File viewer (agent C): the PDF opens in place, with the other sent revisions of this quote to switch to.
      const { openViewer, blobFromUrl } = await import('./viewer.js');
      const revs = log.sends.filter((x) => x.quote_id === s.quote_id && x.pdf_path);
      openViewer(revs.map((x) => ({ name: x.pdf_name || `${x.reference || 'Quote'} rev ${x.revision}.pdf`, type: 'application/pdf', load: blobFromUrl(() => store.quotePdfUrl(x.pdf_path)) })), Math.max(0, revs.indexOf(s)));
      return;
    }
    if (a === 'st-accepted' || a === 'st-declined' || a === 'st-sent') {
      const status = a.slice(3);
      await store.setQuoteStatus(q.id, status); setMeta(q.id, { status, status_source: 'crm' });
      toast(t(`Status: ${statusName(status)}.`, `Status: ${statusName(status)}.`)); redraw(); return;
    }
    if (a === 'send-open') {
      if (isComparison(q)) { toast(optionRequired(), { tone: 'error' }); return; }
      const plan = sendPlan(q);
      if (plan.bump) {
        q.revision = nextRevision(plan.last.revision); touch(q);
        toast(t(`The quote changed since it was sent, so it is now revision ${q.revision}. Save the PDF with this number.`, `Oferta zmieniła się od wysłania, więc teraz to rewizja ${q.revision}. Zapisz PDF z tym numerem.`));
      }
      sendForm = { quoteId: q.id, file: null, error: '', busy: false }; redraw(); return;
    }
    if (a === 'send-cancel') { sendForm = null; redraw(); return; }
    // The PDF in force, from the project's Documents, in an email the person checks and sends (0083).
    if (a === 'send-mail') {
      const pid = projectOf(q), pr = projectsList.find((p) => p.id === pid), d = await currentOffer(pid, q.id);
      if (!d) { toast(totals(q).net > 0 ? t('The PDF is not on the project. Save the send with “Put it on project” ticked first.', 'PDF nie jest w projekcie. Najpierw zapisz wysyłkę z zaznaczonym „Wstaw do projektu”.') : t('This quote has no prices yet, so it is not a quotation to send.', 'Ta oferta nie ma jeszcze cen, więc nie ma czego wysłać.'), { tone: 'error' }); return; }
      // The client wrote to us: the quotation goes as the answer, in the same conversation, not as a new one beside it.
      const who = String(q.email || '').trim().toLowerCase();
      const came = who && store.listMail ? (await store.listMail({ pid }).catch(() => [])).filter((m) => m.direction === 'in' && !m.spam_at && ((m.manual_project || m.project_id) ? (m.manual_project || m.project_id) === pid : (m.projects || []).length < 2) && String(m.from_addr || '').toLowerCase() === who && Date.now() - Date.parse(m.sent_at) < 90 * 864e5).sort((x, y) => String(y.sent_at).localeCompare(String(x.sent_at)))[0] : null;
      if (came) { await compose({ mode: 'reply', m: came, pid, pidLabel: pr ? `${pr.ref} · ${pr.name}` : '', lead: offerText(d), attach: [d.id] }); return; }
      await compose({ mode: 'new', to: q.email || '', pid, pidLabel: pr ? `${pr.ref} · ${pr.name}` : '', subject: d.title, text: offerText(d), attach: [d.id] });
      return;
    }
    if (a === 'send-make') {
      if (!sendForm || sendForm.busy || isComparison(q)) return;
      const form = sendForm;
      form.making = true; form.busy = true; form.error = ''; form.file = null; redraw();
      try {
        checkMedia(q);
        const revision = q.revision, version = content(q);
        await flush();
        const file = await makePdf(q);
        if (version !== content(q) || revision !== q.revision) throw new Error(mediaChanged());
        file.made = true;
        form.file = file;
        form.version = version;
        form.revision = revision;
      } catch (error) { form.error = failed(error); }
      form.making = false; form.busy = false;
      if (sendForm === form && routeIsEstimate(q.id)) redraw();
      return;
    }
    if (a === 'send-make-open') { const f = sendForm?.file; if (f) { const u = URL.createObjectURL(f); open(u, '_blank', 'noopener'); setTimeout(() => URL.revokeObjectURL(u), 60000); } return; }
    if (a === 'send-go') return await sendGo(q, redraw);
  } catch (e) { toast(failed(e)); }
}

async function sendGo(q, redraw) {
  const f = sendForm; if (!f || f.busy) return;
  const m = metaOf(q), plan = sendPlan(q);
  const fail = (msg) => { f.error = msg; redraw(); root?.querySelector('.q-send-err')?.scrollIntoView({ block: 'center', behavior: 'smooth' }); };
  const pid = projectOf(q);
  if (m.status === 'accepted' && sendsOf(q).length) return fail(t('Use the saved PDF for this accepted estimate.', 'Użyj zapisanego PDF zaakceptowanej wyceny.'));
  if (isComparison(q)) return fail(optionRequired());
  if (!pid) return fail(t('Choose the project first.', 'Najpierw wybierz projekt.'));
  const share = !!root.querySelector('#q-send-share')?.checked; f.share = share;
  // Changed after the form opened: the number must move first, and the PDF be saved again with it.
  if (plan.bump) { q.revision = nextRevision(plan.last.revision); touch(q); return fail(t(`The quote changed, so it is now revision ${q.revision}. Save the PDF again with this number and choose it.`, `Oferta się zmieniła, więc teraz to rewizja ${q.revision}. Zapisz PDF jeszcze raz z tym numerem i wybierz go.`)); }
  try { checkMedia(q); } catch (error) { return fail(error.message); }
  if (!f.file) return fail(t('Choose the PDF you sent to the client.', 'Wybierz PDF wysłany do klienta.'));
  if (issuedOption(q) && !f.file.made && !root.querySelector('#q-send-option')?.checked) return fail(t('Confirm that the PDF contains only the selected option.', 'Potwierdź, że PDF zawiera tylko wybrany wariant.'));
  if (f.file.made && (f.version !== content(q) || f.revision !== q.revision)) return fail(mediaChanged());
  if (!/\.pdf$/i.test(f.file.name) && f.file.type !== 'application/pdf') return fail(t('This is not a PDF.', 'To nie jest PDF.'));
  if (f.file.size > MAX_PDF) return fail(t('The PDF is over 10 MB.', 'PDF ma ponad 10 MB.'));
  if (!f.file.name.toLowerCase().includes(q.reference.toLowerCase()) && !root.querySelector('#q-send-sure')?.checked) return fail(t(`Tick that this is the PDF of ${q.reference}.`, `Zaznacz, że to PDF oferty ${q.reference}.`));
  const dateInput = root.querySelector('#q-send-date');
  const sentOn = dateInput?.value || today();
  const file = f.file, version = JSON.stringify(q), issued = JSON.parse(version);
  const tot = totals(issued);
  if (share) {
    const project = projectsList.find((p) => p.id === pid);
    const effect = [
      tr('This publishes estimate {reference} in the client portal and may change its payment schedule.', { reference: q.reference }),
      tr('Project members will receive a notification in the portal.'),
      tot.net > 0 && tr('If the quotation advances the project, the new stage will also appear in the portal.'),
      project && [project.ref, project.name].filter(Boolean).join(' · '),
      file.name,
    ].filter(Boolean).join('\n');
    f.busy = true;
    const confirmed = await confirmClientAction(effect);
    f.busy = false;
    if (!confirmed || sendForm !== f || !routeIsEstimate(q.id) || !dateInput?.isConnected
      || (dateInput.value || today()) !== sentOn || !root.querySelector('#q-send-share')?.checked
      || f.file !== file || projectOf(q) !== pid || JSON.stringify(q) !== version) return;
  }
  // What is happening is said on the button (BP-R4-38), step by step.
  const step = (s) => { f.step = s; const b = root?.querySelector('[data-act="send-go"]'); if (b) b.textContent = s; };
  f.busy = true; f.error = ''; redraw();
  try {
    step(t('1/3 Saving the quote…', '1/3 Zapisuję ofertę…'));
    await flush();
    step(t('2/3 Archiving the PDF…', '2/3 Zapisuję PDF w archiwum…'));
    const res = await store.sendQuote({ quoteId: issued.id, projectId: pid, reference: issued.reference, revision: issued.revision.trim() || '00', kind: plan.kind, total: tot.net, vatRate: 0, file, sentOn, snapshot: issued });
    log.sends.unshift(res);
    const keep = ['accepted', 'declined'].includes(m.status);
    setMeta(q.id, { status: keep ? m.status : 'sent', status_source: keep ? m.status_source : 'crm' });
    // The client sees the quotation only once its send is recorded, never the other way round.
    if (share) { step(t('3/3 Putting it on the project…', '3/3 Dodaję do projektu…')); await toProject(issued, pid, file, tot, plan.last); }
    sendForm = null;
    toast(t(share ? 'Saved on the project. The client sees it in Documents. A matching email can move the project to “Quote issued”.' : 'Saved.', share ? 'Zapisano w projekcie. Klient widzi wycenę w Dokumentach. Dopasowany e-mail może zmienić etap na „Oferta wysłana”.' : 'Zapisane.'));
    redraw();
  } catch (e) { f.busy = false; fail(failed(e)); }
}

// The rest of "Send" on a project (audit K4): what the team used to do by hand after printing the quote.
async function toProject(q, pid, file, tot, last) {
  const rev = q.revision.trim() || '00';
  await store.uploadFiles(pid, [file], { kind: 'quote', version: rev === '00' ? '' : `rev ${rev}`, title: `${q.docLang === 'pl' ? 'Wycena' : 'Estimate'} ${q.reference}`, amount: tot.net, vat_rate: 0, approval: true, visible: true, quote_id: q.id });
  await store.updateInternal(pid, { value_gbp: tot.net });
  // Only the instalments are needed here, not the whole project (BP-R4-38: the send took 10–20 s).
  const d = store.listPayments ? { payments: await store.listPayments(pid) } : await store.getProject(pid);
  // Payments only into an empty schedule: a revision must not double them. A revision re-prices the schedule while
  // nothing is paid and it has the quotation's stages (BP-K-43: rev 01 at £7,500 left instalments of £5,100).
  const base = tot.net; // as the PDF reckons them
  if (!(d.payments || []).length && payOk(q)) {
    const amounts = payAmounts(q.payments, base, true);
    for (const [i, s] of q.payments.entries()) await store.addPayment(pid, { label: stageName(s, q.docLang), amount: amounts[i], due_date: null });
  } else if (payOk(q) && store.updatePayment && !(d.payments || []).some((x) => x.paid_at)) {
    // Match the previous issue before writing anything. A translated label is not a new instalment.
    const previous = last?.snapshot?.payments;
    if (last?.project_id !== pid || !Array.isArray(previous) || previous.length !== d.payments.length || previous.length !== q.payments.length) return;
    const before = payAmounts(previous, Number(last.total), true), amounts = payAmounts(q.payments, base, true);
    const matches = q.payments.map((stage) => {
      const index = previous.findIndex((old) => old.id === stage.id);
      const old = previous[index];
      if (!old || old.key !== stage.key || old.label !== stage.label) return null;
      const rows = d.payments.filter((x) => x.label === stageName(old, last.snapshot.docLang));
      return rows.length === 1 && Number(rows[0].amount) === before[index] ? rows[0] : null;
    });
    if (matches.includes(null) || new Set(matches).size !== matches.length) return;
    for (const [i, row] of matches.entries()) {
      const label = stageName(q.payments[i], q.docLang);
      if (row.label !== label || Number(row.amount) !== amounts[i]) await store.updatePayment(row.id, { label, amount: amounts[i] });
    }
  }
  // Migration 0083 matches this PDF to sent mail, either on publication or when a matching email arrives.
}

async function saveNewQuote(q) {
  if (store.nextQuoteReference) {
    const ref = await store.nextQuoteReference();
    if (!ref) throw new Error(t('Could not reserve an estimate number. Try again.', 'Nie udało się zarezerwować numeru oferty. Spróbuj ponownie.'));
    q.reference = ref;
  }
  await store.saveQuote(q);
  quotes.unshift(q);
}

async function listAct(a, btn) {
  const id = btn.closest('[data-qid]')?.dataset.qid;
  if (btn.disabled) return;
  btn.disabled = true;
  try {
    if (a === 'new' || a === 'word-number' || a === 'sample') {
      const q = a === 'sample' ? sampleQuote(quotes, firm) : newQuote(quotes, firm);
      await saveNewQuote(q);
      location.hash = `#/quotes/${q.id}`;
      if (a === 'word-number') toast(t(`Reserved ${q.reference} in a draft. Copy the number to your Word estimate.`, `Zarezerwowano ${q.reference} w szkicu. Skopiuj numer do oferty w Wordzie.`), { tone: 'ok' });
      return;
    }
    if (a === 'dup') {
      const src = quotes.find((q) => q.id === id); if (!src) return;
      const copy = JSON.parse(JSON.stringify(src));
      Object.assign(copy, { id: uid(), reference: nextRef(quotes), revision: '00', updatedAt: Date.now() });
      copy.products.forEach((p) => { p.id = uid(); }); copy.payments.forEach((s) => { s.id = uid(); });
      await saveNewQuote(copy);
      // A copy is a separate quote (say, timber beside aluminium), on the same project, with its own number.
      toast(t(`Copied as ${copy.reference}.`, `Skopiowano jako ${copy.reference}.`));
    }
    if (a === 'del-ask') pendingDelete = id;
    if (a === 'del-no') pendingDelete = null;
    if (a === 'del-yes') {
      dirty.delete(id);
      await store.deleteQuote(id);
      quotes = quotes.filter((q) => q.id !== id); pendingDelete = null;
      toast(t('Quote deleted.', 'Oferta usunięta.'));
    }
    root.innerHTML = listPage(root.dataset.nav || '');
  } catch (e) { toast(e.message, { tone: 'error' }); }
  finally { btn.disabled = false; }
}

function bind(app) {
  if (app.dataset.quotesBound) return;
  app.dataset.quotesBound = '1';
  const inDesk = (el) => el.closest('.q-desk, .q-list-page');
  app.addEventListener('input', (e) => { const el = e.target; if (el.dataset?.b && inDesk(el) && el.type !== 'checkbox' && el.tagName !== 'SELECT') { setValue(el); live(); } });
  app.addEventListener('change', (e) => {
    const el = e.target; if (!inDesk(el)) return;
    if (el.dataset.estimateFile) { saveMedia(el); return; }
    if (el.id === 'q-send-share') { if (sendForm) sendForm.share = el.checked; return; }
    if (el.id === 'q-import-file') { const file = el.files?.[0]; if (file) file.text().then((txt) => { const box = root.querySelector('#q-import'); if (box) { box.value = txt; box.focus(); } }); return; }
    if (el.dataset.actCheck === 'by-others') { const q = current(); if (!q) return; const set = new Set(q.byOthers || []); if (el.checked) set.add(el.dataset.v); else set.delete(el.dataset.v); q.byOthers = Object.keys(BY_OTHERS).filter((k) => set.has(k)); touch(q); return; }
    if (el.id === 'q-send-file') { if (sendForm) { sendForm.file = el.files?.[0] || null; sendForm.error = ''; const y = scrollY; draw(); scrollTo(0, y); } return; }
    if (!el.dataset.b) return;
    if (el.dataset.t === 'int' && !(Number(el.value) >= 1)) el.value = '1';
    if (el.type === 'checkbox' || el.tagName === 'SELECT' || el.dataset.t === 'int') { setValue(el); if (el.dataset.re !== undefined) { const y = scrollY; draw(); scrollTo(0, y); } else live(); }
  });
  app.addEventListener('click', (e) => { const btn = e.target.closest('[data-act]'); if (btn && btn.tagName === 'BUTTON' && inDesk(btn)) act(btn); });
}

// Entry point from admin.js: #/quotes (list) and #/quotes/<id> (editor). `nav` is the CRM's view switch.
export async function quotesView(app, id, nav = '') {
  root = app; bind(app);
  app.dataset.nav = nav;
  if (!id) {
    await flush();
    await load();
    openId = null;
    document.title = `${t('Quotes', 'Oferty')} | CRM`;
    app.innerHTML = listPage(nav);
    return;
  }
  if (!quotes || !quotes.some((q) => q.id === id)) { await flush(); await load(); }
  const q = quotes.find((x) => x.id === id);
  if (!q) { app.innerHTML = `<div class="container section-tight"><p class="callout">${t('This quote no longer exists.', 'Tej oferty już nie ma.')} <a href="#/quotes">${t('Back to quotes', 'Wróć do ofert')}</a></p></div>`; return; }
  // Opening a quote: a finished one shows the estimate, anything else starts at the client step (as in the Grok desk).
  if (openId !== id) { openId = id; step = q.customerName.trim() && q.products.length ? 'offer' : 'client'; sendForm = null; rfqLang = null; }
  draw();
}
