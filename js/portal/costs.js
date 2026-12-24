// Costs & margin on a project in the CRM (migration 0031, plan: brickandpane-docs/docs/PLAN-KOSZTY.md).
// STAFF ONLY: imported by admin.js alone, never by the client portal. Supplier and subcontractor quotes in £; the
// margin is the client's sale ex VAT minus the accepted costs.
// 0039 (supplier-mail review 25.11.2026): each supplier prices differently, so a quote is entered as they sent it
// (VAT in or not, a discount, delivery on top, lead time, variant) and compared at one net £ figure; suppliers asked
// and not answered yet sit in the list as "Requested" with the days we have waited.
import { store } from './store.js';
import { esc, fmtMoney, fmtDate, fmtDay, $, $$, toast } from './core.js';
import { tr, trIn, LANG } from './i18n.js';
import { netOf } from './cost-net.js';
import { linker, bindLinkers, picked } from './linker.js';
import { invalid, clearForm, openSheet, closeSheet, askText } from './flows.js';

// What the supplier gave: a discount, a lead time. The team's own entries, kept out of i18n.js (audit.spec keeps those
// words off client-facing text; quotes.js does the same).
const t = (en, pl, vars) => (LANG === 'pl' ? pl : en).replace(/\{(\w+)\}/g, (_, k) => vars?.[k] ?? '');

const HUBSPOT_DEAL = 'https://app-eu1.hubspot.com/contacts/149668825/record/0-3/';
const CATEGORIES = { production: 'Production', transport: 'Transport', installation: 'Installation', other: 'Other' };
const STATUS = { requested: 'Requested', received: 'Received', accepted: 'Accepted', rejected: 'Rejected', superseded: 'Superseded' };
const DAY = 86400000;
const money = (n, cur) => {
  const v = Number(n).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return cur === 'PLN' ? `${v} zł` : cur === 'EUR' ? `€${v}` : `£${v}`;
};
// What the order says it costs, as the supplier quoted it (0039): VAT out of the amount, the discount off, delivery on
// top, in the currency of the quotation. Delivery is kept in £, so next to another currency it is a line of its own.
export function orderAmounts(c, T) {
  const vat = Number(c.vat_in_pct) || 0, disc = Number(c.discount_pct) || 0, delivery = Number(c.delivery_gbp) || 0, cur = c.currency || 'GBP', r2 = (n) => Math.round(n * 100) / 100;
  const base = r2((Number(c.amount) || 0) / (1 + vat / 100)), off = r2(base * (disc / 100)), same = cur === 'GBP', net = r2(base - off + (same ? delivery : 0));
  const rows = [];
  if (off || (delivery && same)) rows.push([T('As quoted, net'), money(base, cur)]);
  if (off) rows.push([T('Less {n}%', { n: disc }), `-${money(off, cur)}`]);
  if (delivery && same) rows.push([T('Delivery'), money(delivery, cur)]);
  rows.push([T('Net'), money(net, cur)]);
  if (vat) { const v = r2(net * (vat / 100)); rows.push([T('VAT {n}%', { n: vat }), money(v, cur)], [T('Gross'), money(net + v, cur)]); }
  if (delivery && !same) rows.push([T('Delivery, on top'), `${money(delivery, 'GBP')} ${T('net')}`]);
  return rows;
}
const today = () => new Date().toISOString().slice(0, 10);
const daysSince = (d) => Math.max(0, Math.floor((Date.now() - new Date(`${d}T00:00:00`)) / DAY));

// Reads both; a missing migration or a network hiccup shows the panel empty rather than breaking the project page.
export async function loadCosts(pid) {
  const [costs, margin] = await Promise.all([
    store.listCosts ? store.listCosts(pid).catch(() => null) : null,
    store.projectMargin ? store.projectMargin(pid).catch(() => null) : null,
  ]);
  await withMails(costs);
  return { costs, margin };
}
// Each order with the email it went with (0091). A hiccup leaves the day it was sent, without the link.
async function withMails(list) {
  const ids = (list || []).filter((c) => c.po_number).map((c) => c.id);
  if (!ids.length || !store.orderMails) return;
  const by = new Map((await store.orderMails(ids).catch(() => [])).map((m) => [m.order_id, m]));
  list.forEach((c) => { c.mail = by.get(c.id) || null; });
}
// When it went and whether anybody answered in that conversation since. An answer is only said here: a person confirms.
function sentLine(c) {
  const m = c.mail;
  if (!m) return esc(c.sent_on ? tr('sent {d}', { d: fmtDate(c.sent_on) }) : tr('not sent yet'));
  const day = tr('Sent by email on {date}', { date: fmtDate(m.sent_at) });
  const then = m.replied_at ? tr('an answer came on {date}', { date: fmtDate(m.replied_at) }) : m.bounced ? tr('it was not delivered: check the address') : tr('no answer in that conversation yet');
  return `<span data-order-mail>${m.readable ? `<a href="#/mail/${esc(m.mail_id)}">${esc(day)}</a>` : `${esc(day)} (${esc(tr('from a colleague’s private mailbox'))})`} · <span class="${m.bounced && !m.replied_at ? 'q-warn' : ''}">${esc(then)}</span></span>`;
}
// The supplier confirmed: a person says so, with the delivery date if they gave one. Undone from the toast.
async function confirmOrder(c, after = () => {}) {
  const eta = await askText(tr('Has {who} confirmed order {po}?', { who: c.supplier || tr('the supplier'), po: c.po_number }), [], { type: 'date', value: c.eta || '', optional: true, label: tr('Delivery promised for'), note: tr('Leave the date empty if they gave none.') });
  if (eta === null) return;
  const was = { confirmed_on: c.confirmed_on || null, eta: c.eta || null };
  try {
    await store.updateCostOrder(c.id, { confirmed_on: today(), eta: eta || null }); await after();
    toast(tr('Order {po} confirmed.', { po: c.po_number }), { tone: 'ok', undo: () => store.updateCostOrder(c.id, was).then(after).catch((err) => toast(tr(err.message), { tone: 'error' })) });
  } catch (err) { toast(tr(err.message), { tone: 'error' }); }
}
// An order sent from Zimbra: a person picks the email of ours it went with, or takes a wrong one off.
async function tieOrder(c) {
  const list = await store.orderMailOptions(c.id);
  if (!list.length && !c.mail) { toast(tr('No email of ours to this supplier or on this project in the mailboxes you can read. An email with {po} in its subject shows up here too.', { po: c.po_number }), { tone: 'error' }); return; }
  const options = [...(c.mail ? [['', tr('None: it did not go with an email')]] : []), ...list.map((m) => [m.id, [fmtDate(m.sent_at, true), (m.to_addrs || []).join(', '), m.subject || tr('(no subject)')].join(' · ')])];
  if (c.mail && !list.some((m) => m.id === c.mail.mail_id)) options.push([c.mail.mail_id, tr('Sent by email on {date}', { date: fmtDate(c.mail.sent_at) })]);
  const pick = await askText(tr('Which email did order {po} go with?', { po: c.po_number }), [], { text: false, note: tr('The day of that email becomes the day the order was sent.'), choices: [{ name: 'mail', label: tr('Email'), value: c.mail?.mail_id || options[0][0], options }] });
  if (!pick || (pick.mail || null) === (c.mail?.mail_id || null)) return;
  await store.setOrderMail(c.id, pick.mail || null);
  const back = async () => { await store.setOrderMail(c.id, c.mail?.mail_id || null); if (c.sent_on && !c.mail) await store.updateCostOrder(c.id, { sent_on: c.sent_on }); };
  toast(tr(pick.mail ? 'The order is tied to that email.' : 'The order is no longer tied to an email.'), { tone: 'ok', undo: () => back().catch((err) => toast(tr(err.message), { tone: 'error' })) });
}

function saleLine(m) {
  if (m?.sale_gbp == null) return `<p class="hint">${tr('No sale yet: send a quote on the deal, or enter the value in Commercial.')}</p>`;
  const src = m.sale_source === 'accepted' ? tr('accepted quote {refs}', { refs: m.sale_refs || '' })
    : m.sale_source === 'sent' ? tr('latest quote sent {refs}', { refs: m.sale_refs || '' }) : tr('Commercial value');
  return `<dl class="cost-sum">
    <div><dt>${tr('Sale (ex VAT)')}</dt><dd>${fmtMoney(m.sale_gbp)} <span class="note">${esc(src)}</span></dd></div>
    <div><dt>${tr('Accepted costs')}</dt><dd>${fmtMoney(m.cost_gbp)}</dd></div>
    <div><dt>${tr('Margin')}</dt><dd><strong>${fmtMoney(m.margin_gbp)}</strong>${m.margin_pct == null ? '' : ` (${esc(String(m.margin_pct))}%)`}</dd></div>
  </dl>`;
}

// How the supplier priced it, when that differs from a plain net £ figure.
function asQuoted(c) {
  const bits = [];
  if (Number(c.vat_in_pct) > 0) bits.push(tr('incl. VAT {n}%', { n: Number(c.vat_in_pct) }));
  if (Number(c.discount_pct) > 0) bits.push(t('{n}% off', 'rabat {n}%', { n: Number(c.discount_pct) }));
  if (Number(c.delivery_gbp) > 0) bits.push(tr('+ delivery {v}', { v: money(c.delivery_gbp, 'GBP') }));
  return bits.length ? `${tr('quoted {v}', { v: money(c.amount, c.currency) })}, ${bits.join(', ')}` : '';
}

// Colour audit 26.11.2026: supplier quote statuses.
const COST_TONE = { requested: 'neutral', received: 'info', accepted: 'ok', rejected: 'neutral', superseded: 'neutral' };
function row(c, best) {
  const net = netOf(c), live = c.status === 'received' || c.status === 'accepted';
  const expired = c.valid_until && c.valid_until < today() && c.status === 'received';
  const vs = live && best != null && best.id !== c.id && best.net > 0 ? net - best.net : null;
  const facts = c.status === 'requested'
    ? [`<strong>${esc(tr('asked {d}, waiting {n} days', { d: fmtDate(c.requested_on || c.created_at), n: daysSince(c.requested_on || c.created_at.slice(0, 10)) }))}</strong>`]
    : [`<strong>${esc(money(net, 'GBP'))}</strong> ${esc(tr('net'))}`, esc(asQuoted(c)),
      c.currency === 'GBP' || Number(c.vat_in_pct) || Number(c.discount_pct) || Number(c.delivery_gbp) ? '' : `${esc(money(c.amount, c.currency))}`,
      c.lead_days != null ? esc(t('{n} days lead time', 'realizacja {n} dni', { n: c.lead_days })) : '',
      c.valid_until ? `<span class="${expired ? 'q-warn' : ''}">${esc(expired ? tr('expired {d}', { d: fmtDate(c.valid_until) }) : tr('valid until {d}', { d: fmtDate(c.valid_until) }))}</span>` : ''];
  const acts = c.status === 'requested'
    ? `<button type="button" class="btn btn-sm" data-cost-price>${tr('Price received')}</button><button type="button" class="btn btn-sm btn-ghost" data-cost-set="rejected">${tr('No reply')}</button>`
    : `${c.status !== 'accepted' ? `<button type="button" class="btn btn-sm btn-ghost" data-cost-set="accepted">${tr('Accept')}</button>` : ''}${c.status !== 'rejected' && !c.po_number ? `<button type="button" class="btn btn-sm btn-ghost" data-cost-set="rejected">${tr('Reject')}</button>` : ''}${c.status === 'accepted' && !c.po_number ? `<button type="button" class="btn btn-sm" data-cost-order>${tr('Place order')}</button>` : ''}`;
  // ERP audit 28.11.2026: the order to the supplier, its number, the supplier's confirmation and the delivery date
  // they promised (each change of that date is in the project's history).
  const order = c.po_number ? `<form class="cost-po" data-cost-po novalidate>
      <span class="tag tone-ok">${esc(c.po_number)}</span> ${orderBadge(c)} <span class="note">${esc(tr('placed {d}', { d: fmtDate(c.ordered_at) }))} · ${sentLine(c)}</span>
      <label>${tr('Confirmed by the supplier on')} <input type="date" name="confirmed_on" value="${esc(c.confirmed_on || '')}"></label>
      <label>${tr('Delivery promised for')} <input type="date" name="eta" value="${esc(c.eta || '')}"></label>
      <label>${tr('On its way since')} <input type="date" name="shipped_on" value="${esc(c.shipped_on || '')}"></label>
      <label>${tr('Delivered on')} <input type="date" name="delivered_on" value="${esc(c.delivered_on || '')}"></label>
      <button class="btn btn-sm btn-ghost" type="submit">${tr('Save')}</button>
      ${c.confirmed_on || c.delivered_on ? '' : `<button class="btn btn-sm" type="button" data-cost-confirm>${tr('Supplier confirmed')}</button>`}
      <button class="btn btn-sm${c.sent_on || c.mail ? ' btn-ghost' : ''}" type="button" data-cost-mail>${tr('Email the order to the supplier')}</button>
      ${store.setOrderMail ? `<button class="btn btn-sm btn-ghost" type="button" data-cost-tie>${tr(c.mail ? 'Change the email' : 'Choose the email it went with')}</button>` : ''}
      ${c.eta ? `<button class="btn btn-sm btn-ghost" type="button" data-cost-client-date="${esc(c.eta)}">${tr('Make it the client’s delivery date')}</button>` : ''}
      ${c.po_number && !c.confirmed_on && daysSince(String(c.ordered_at || '').slice(0, 10)) > 3 ? `<span class="note q-warn">${tr('Not confirmed by the supplier yet')}</span>` : ''}
    </form>` : '';
  // Projects audit 26.11.2026: a quote entered on the wrong project moves to the right one.
  const move = `<details class="cost-move"><summary class="btn btn-sm btn-ghost">${tr('Move')}</summary><form class="task-form" data-cost-move novalidate>${linker({ id: `cm-${c.id}`, label: tr('To project'), kinds: ['project'], name: 'project', exclude: [c.project_id] })}<button class="btn btn-sm" type="submit">${tr('Move here')}</button></form></details>`;
  return `<li data-cost="${esc(c.id)}" data-supplier="${esc(c.supplier)}" data-company="${esc(c.company_id || '')}" data-category="${esc(c.category)}" data-status="${esc(c.status)}"${c.status === 'rejected' || c.status === 'superseded' ? ' class="is-out"' : ''}>
      <div><strong>${c.company_id ? `<a href="#/company/${esc(c.company_id)}">${esc(c.supplier)}</a>` : esc(c.supplier)}</strong>${c.reference ? ` · ${esc(c.reference)}` : ''}${c.variant ? ` · ${esc(c.variant)}` : ''}
        <span class="tag tone-${expired ? 'warn' : COST_TONE[c.status] || 'neutral'}">${esc(tr(STATUS[c.status] || c.status))}</span>
        ${best?.id === c.id ? `<span class="tag tone-ok">↓ ${tr('Lowest')}</span>` : ''}
        ${vs != null ? `<span class="note">+${esc(money(vs, 'GBP'))} (+${esc(String(Math.round((vs / best.net) * 1000) / 10))}%) ${esc(tr('vs lowest'))}</span>` : ''}
        <span class="note">${facts.filter(Boolean).join(' · ')}${c.pdf_name ? ` · ${c.pdf_path ? `<button type="button" class="q-link" data-cost-pdf="${esc(c.pdf_path)}">${esc(c.pdf_name)}</button>` : esc(c.pdf_name)}` : ''}</span>
        ${c.note ? `<span class="note">${esc(c.note)}</span>` : ''}
        ${c.hubspot_deal_id ? `<a class="note" href="${HUBSPOT_DEAL}${encodeURIComponent(c.hubspot_deal_id)}" target="_blank" rel="noopener">${tr('Purchase deal in HubSpot')}</a>` : c.hubspot_error ? `<span class="note q-warn">${tr('Not in HubSpot yet')}: ${esc(c.hubspot_error)}</span>` : ''}</div>
      ${order}<div class="cost-acts">${acts}${move}</div>
    </li>`;
}

// One group per category, the priced quotes cheapest first, then those still awaited, then the ones out of the running.
function groups(costs) {
  const order = { accepted: 0, received: 0, requested: 1, rejected: 2, superseded: 2 };
  return Object.keys(CATEGORIES).map((cat) => {
    const list = costs.filter((c) => (CATEGORIES[c.category] ? c.category : 'other') === cat)
      .sort((a, b) => (order[a.status] ?? 3) - (order[b.status] ?? 3) || netOf(a) - netOf(b));
    if (!list.length) return '';
    const priced = list.filter((c) => c.status === 'received' || c.status === 'accepted');
    const best = priced.length > 1 ? { id: priced[0].id, net: netOf(priced[0]) } : null;
    return `<h3 class="panel-h cost-cat">${esc(tr(CATEGORIES[cat]))} <span class="note">${esc(tr('{n} quotes', { n: list.length }))}</span></h3>
      <ul class="cost-list">${list.map((c) => row(c, best)).join('')}</ul>`;
  }).join('');
}

const catSelect = (id) => `<select id="${id}" name="category">${Object.entries(CATEGORIES).map(([k, v]) => `<option value="${k}">${esc(tr(v))}</option>`).join('')}</select>`;

export function costsPanel({ costs, margin }) {
  if (costs == null) return `<section class="ctl" data-costs><h2 class="panel-h">${tr('Costs & margin')} <span class="tag">${tr('staff only')}</span></h2><p class="hint">${tr('Costs are not available right now.')}</p></section>`;
  return `<section class="ctl" data-costs>
    <h2 class="panel-h">${tr('Costs & margin')} <span class="tag">${tr('staff only')}</span></h2>
    ${saleLine(margin)}
    ${costs.length ? groups(costs) : `<p class="hint">${tr('No supplier quotes yet.')}</p>`}
    <form data-cost-ask class="cost-ask" novalidate>
      <h3 class="panel-h">${tr('Asked a supplier')}</h3>
      <p class="hint">${tr('Note who you asked, so the list shows who has not answered yet.')}</p>
      <div class="field-row">
        ${linker({ id: 'cost-ask-sup', label: tr('Supplier'), kinds: ['company'], textName: 'supplier', name: 'company_id', free: true, create: 'company:supplier', placeholder: tr('Type the supplier…') })}
        <div class="field"><label for="cost-ask-cat">${tr('Category')}</label>${catSelect('cost-ask-cat')}</div>
      </div>
      <button class="btn btn-sm btn-ghost" type="submit">${tr('Add to the list')}</button>
    </form>
    <form data-cost-add novalidate>
      <h3 class="panel-h">${tr('Add supplier quote')}</h3>
      <input type="hidden" name="from" value="">
      ${linker({ id: 'cost-sup', label: tr('Supplier'), kinds: ['company'], textName: 'supplier', name: 'company_id', free: true, create: 'company:supplier', placeholder: tr('Type the supplier…'), hint: tr('Pick the supplier’s company so its quotes show on the company card; a new one is added as a supplier.') })}
      <div class="field-row">
        <div class="field"><label for="cost-ref">${tr('Their quote no.')}</label><input id="cost-ref" name="reference" maxlength="60" autocomplete="off" autocapitalize="characters"></div>
        <div class="field"><label for="cost-cat">${tr('Category')}</label>${catSelect('cost-cat')}</div>
      </div>
      <div class="field"><label for="cost-var">${tr('Variant')}</label><input id="cost-var" name="variant" maxlength="120" placeholder="${esc(tr('e.g. Aluprof MB-86, triple glazed'))}"></div>
      <div class="field-row">
        <div class="field"><label for="cost-amt">${tr('Amount as quoted (£)')}</label><input id="cost-amt" name="amount" type="number" inputmode="decimal" min="0" step="0.01" required></div>
        <div class="field"><label for="cost-vat">${tr('VAT in this amount')}</label><select id="cost-vat" name="vat_in_pct"><option value="0">${tr('No, net')}</option><option value="20">${tr('Yes, 20%')}</option><option value="23">${tr('Yes, 23%')}</option></select></div>
      </div>
      <div class="field-row">
        <div class="field"><label for="cost-disc">${t('Discount (%)', 'Rabat (%)')}</label><input id="cost-disc" name="discount_pct" type="number" inputmode="decimal" min="0" max="100" step="0.1"></div>
        <div class="field"><label for="cost-del">${tr('Delivery on top (net, £)')}</label><input id="cost-del" name="delivery_gbp" type="number" inputmode="decimal" min="0" step="0.01"></div>
      </div>
      <div class="field-row">
        <div class="field"><label for="cost-lead">${t('Lead time (days)', 'Czas realizacji (dni)')}</label><input id="cost-lead" name="lead_days" type="number" inputmode="numeric" min="0" max="365" step="1"></div>
        <div class="field"><label for="cost-valid">${tr('Valid until')}</label><input id="cost-valid" name="valid_until" type="date"></div>
      </div>
      <p class="hint" data-cost-net></p>
      <label class="consent"><input type="checkbox" name="link_co" checked> <span>${tr('Also add the supplier’s company to this project (as supplier)')}</span></label>
      <div class="field"><label for="cost-pdf">${tr('Quote PDF')}</label><input id="cost-pdf" name="file" type="file" accept="application/pdf"></div>
      <div class="field"><label for="cost-note">${tr('Note')}</label><input id="cost-note" name="note" maxlength="2000" enterkeyhint="done"></div>
      <button class="btn btn-sm" type="submit">${tr('Add supplier quote')}</button>
    </form>
  </section>`;
}

const numOr = (v, d) => (v === '' || v == null ? d : Number(v));

export function bindCosts(root, pid) {
  const box = $('[data-costs]', root); if (!box) return;
  const form = $('[data-cost-add]', box), ask = $('[data-cost-ask]', box);
  bindLinkers(box);
  // The supplier's company goes on the quote and, as a supplier, on the project (once).
  const linkSupplier = async (co) => { if (co && store.linkCompany) await store.linkCompany(pid, co.id, 'supplier').catch(() => {}); };
  const fields = () => ({
    amount: numOr(form.amount.value, 0), vat_in_pct: numOr(form.vat_in_pct.value, 0), discount_pct: numOr(form.discount_pct.value, 0),
    delivery_gbp: numOr(form.delivery_gbp.value, 0), lead_days: numOr(form.lead_days.value, null),
  });
  // The comparable net while typing, so the team sees what the comparison will use.
  const preview = () => {
    const f = fields(), out = $('[data-cost-net]', form);
    out.textContent = form.amount.value === '' || (!f.vat_in_pct && !f.discount_pct && !f.delivery_gbp) ? '' : tr('Compared at {v} net.', { v: money(netOf({ ...f, fx_to_gbp: 1 }), 'GBP') });
  };
  form?.addEventListener('input', preview);
  ask?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const supplier = ask.supplier.value.trim();
    if (!supplier) return invalid(ask.supplier, tr('Enter the supplier.'));
    const co = picked(ask, 'company_id');
    try { await store.addCost(pid, { supplier, category: ask.category.value, amount: 0, status: 'requested', requested_on: today(), company_id: co?.id || null }); await linkSupplier(co); ask.reset(); toast(tr('Added. It shows as waiting until the price comes in.'), { tone: 'ok' }); }
    catch (err) { toast(tr(err.message), { tone: 'error' }); }
  });
  form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const supplier = form.supplier.value.trim(), amount = form.amount.value;
    clearForm(form);
    if (!supplier) return invalid(form.supplier, tr('Enter the supplier.'));
    if (amount === '' || Number(amount) < 0) return invalid(form.amount, tr('Enter the amount.'));
    const f = fields();
    if (f.discount_pct < 0 || f.discount_pct > 100) return invalid(form.discount_pct, t('The discount is a percentage from 0 to 100.', 'Rabat to procent od 0 do 100.'));
    if (f.lead_days != null && (f.lead_days < 0 || f.lead_days > 365 || !Number.isInteger(f.lead_days))) return invalid(form.lead_days, t('The lead time is whole days, up to 365.', 'Czas realizacji to pełne dni, najwyżej 365.'));
    const file = form.file.files[0] || null;
    if (file && file.type !== 'application/pdf') return invalid(form.file, tr('The quote file must be a PDF.'));
    const co = picked(form, 'company_id');
    const data = { supplier, reference: form.reference.value.trim(), category: form.category.value, variant: form.variant.value.trim(), note: form.note.value.trim(), valid_until: form.valid_until.value || null, ...f, file, company_id: co?.id || null };
    try {
      if (form.from.value) await store.updateCost(form.from.value, pid, { ...data, status: 'received' });
      else await store.addCost(pid, data);
      if (form.link_co?.checked !== false) await linkSupplier(co);
      // Cleared, so the next supplier's quote never inherits this one's VAT, discount or delivery.
      form.reset(); form.from.value = ''; preview();
      closeSheet(); toast(tr('Supplier quote added.'), { tone: 'ok' });
    } catch (err) { toast(tr(err.message), { tone: 'error' }); }
  });
  // A price came in for a supplier we asked: the form takes over that row instead of adding a second one.
  $$('[data-cost-price]', box).forEach((b) => b.addEventListener('click', () => {
    const li = b.closest('[data-cost]');
    form.from.value = li.dataset.cost; form.supplier.value = li.dataset.supplier; form.category.value = li.dataset.category;
    const h = $('[data-linker-value]', form); if (h) h.value = li.dataset.company || '';
    if (openSheet(form, { title: tr('Price received'), key: 'cost', focus: '#cost-amt' })) return; // a phone: the form comes up as a sheet
    form.scrollIntoView({ block: 'start', behavior: 'smooth' }); form.amount.focus({ preventScroll: true });
  }));
  $$('[data-cost-move]', box).forEach((f) => f.addEventListener('submit', async (e) => {
    e.preventDefault(); const to = picked(f, 'project');
    if (!to) { toast(tr('Choose the project from the list.')); return; }
    try { await store.moveCost(f.closest('[data-cost]').dataset.cost, to.id); toast(tr('Moved to the other project.')); } catch (err) { toast(tr(err.message)); }
  }));
  $$('[data-cost-set]', box).forEach((b) => b.addEventListener('click', async () => {
    // Accepted or rejected by a slip of the finger: the toast puts it back.
    const li = b.closest('[data-cost]'), cid = li.dataset.cost, was = li.dataset.status, to = b.dataset.costSet;
    try {
      await store.setCostStatus(cid, to);
      toast(tr(to === 'accepted' ? 'Supplier quote accepted.' : 'Supplier quote rejected.'), { undo: was && was !== to ? () => store.setCostStatus(cid, was).catch((err) => toast(tr(err.message), { tone: 'error' })) : null });
    } catch (err) { toast(tr(err.message), { tone: 'error' }); }
  }));
  // An order takes the next PO number for good, so the button asks once more (BP-K-30); then the order can go to the
  // supplier from the CRM, through the usual "Check and send" screen.
  $$('[data-cost-order]', box).forEach((b) => b.addEventListener('click', async () => {
    // Asked in a dialog that stays until answered (BP-R3-22: the two-click button reset itself and the layout moved).
    const li = b.closest('[data-cost]');
    const ok = await askText(tr('Place the order with {supplier}?', { supplier: li.dataset.supplier || '' }), [], { text: false, note: tr('It takes the next PO number. You can email it to the supplier next.') });
    if (!ok) return;
    try { const po = await store.placeOrder(b.closest('[data-cost]').dataset.cost); toast(tr('Order {po} placed. Email it to the supplier with the button next to it.', { po }), { tone: 'ok' }); } catch (err) { toast(tr(err.message), { tone: 'error' }); }
  }));
  $$('[data-cost-mail]', box).forEach((b) => b.addEventListener('click', async () => {
    const li = b.closest('[data-cost]');
    const [list, proj] = await Promise.all([store.listCosts(pid).catch(() => []), store.getProject(pid).catch(() => null)]);
    const c = (list || []).find((x) => x.id === li.dataset.cost); if (!c) return;
    const projectRef = proj?.project?.ref || '';
    // The supplier's language, chosen for this order (BP-R4-30): the email and the PDF are wholly in it.
    const pick = await askText(tr('Email order {po} to the supplier', { po: c.po_number }), [], { text: false, choices: [{ name: 'lang', label: tr('Language of the order'), value: LANG === 'pl' ? 'pl' : 'en', options: [['en', 'English'], ['pl', 'Polski']] }] });
    if (!pick) return;
    const T = (s, v) => trIn(pick.lang, s, v), lang = pick.lang;
    let to = '';
    if (c.company_id && store.getCompany) { try { const co = await store.getCompany(c.company_id); to = co?.company?.email || (co?.people || []).find((x) => x.email)?.email || co?.email || ''; } catch { /* no address: typed in the composer */ } }
    // The amounts said plainly (BP-R3-14), to the penny and in the supplier's currency.
    const amounts = orderAmounts(c, T), amountLines = amounts.map(([k, v]) => `${k}: ${v}`);
    const lines = [T('Hello,'), '', T('Please accept our order {po} for project {ref}, as per your quotation{q}.', { po: c.po_number, ref: projectRef || '', q: c.reference ? ` ${c.reference}` : '' }), ...amountLines, '', T('The order is attached as a PDF.'), T('Please confirm the order and the delivery date.'), '', T('Kind regards,')];
    // The order as a PDF, filed in the project's Documents for the team and attached from there.
    let attach = [];
    b.disabled = true;
    try { const file = await orderPdf(c, proj?.project, amounts, lang); await store.uploadFiles(pid, [file], { kind: 'other', visible: false }); attach = [file.name]; }
    catch { toast(tr('The order PDF could not be made: attach it by hand.'), { tone: 'error' }); }
    finally { b.disabled = false; }
    if (!to) toast(tr('No email address on the supplier’s company: type it in To.'), { tone: 'error' });
    const { compose } = await import('./mail-compose.js');
    // A supplier gets the order and supplier files only; the client's quotation stays out (BP-R4-16).
    compose({ mode: 'new', to, pid, subject: `${T('Order')} ${c.po_number}${projectRef ? ` · ${projectRef}` : ''}`, text: lines.join('\n'), attach, forSupplier: true, onSent: async (res) => {
      // The order keeps the email it went with (0091); if that fails, at least the day, and it is said.
      try { if (!store.orderEmailed || !res?.message_id) throw new Error('no email id'); await store.orderEmailed(c.id, res.message_id); }
      catch (err) { console.warn('order email', err?.message || err); await store.updateCostOrder(c.id, { sent_on: today() }); toast(tr('The email has gone, but the order is not tied to it. Choose the email on the order.'), { tone: 'error' }); }
    } });
  }));
  const orderOf = async (b) => { const id = b.closest('[data-cost]').dataset.cost, c = ((await store.listCosts(pid)) || []).find((x) => x.id === id); if (c) await withMails([c]); return c; };
  $$('[data-cost-confirm]', box).forEach((b) => b.addEventListener('click', async () => { try { const c = await orderOf(b); if (c) await confirmOrder(c); } catch (err) { toast(tr(err.message), { tone: 'error' }); } }));
  $$('[data-cost-tie]', box).forEach((b) => b.addEventListener('click', async () => { b.disabled = true; try { const c = await orderOf(b); if (c) await tieOrder(c); } catch (err) { toast(tr(err.message), { tone: 'error' }); } finally { b.disabled = false; } }));
  // The supplier's promised date becomes the client's delivery date in one click (BP-R3-13); the client is told.
  $$('[data-cost-client-date]', box).forEach((b) => b.addEventListener('click', async () => {
    try { await store.updateProject(pid, { delivery_at: new Date(`${b.dataset.costClientDate}T09:00:00`).toISOString() }); toast(tr('The client sees delivery on {date}.', { date: fmtDay(b.dataset.costClientDate) }), { tone: 'ok' }); } catch (err) { toast(tr(err.message), { tone: 'error' }); }
  }));
  $$('[data-cost-po]', box).forEach((f) => f.addEventListener('submit', async (e) => {
    e.preventDefault();
    try { await store.updateCostOrder(f.closest('[data-cost]').dataset.cost, { confirmed_on: f.confirmed_on.value || null, eta: f.eta.value || null, shipped_on: f.shipped_on.value || null, delivered_on: f.delivered_on.value || null }); toast(tr('Saved.'), { tone: 'ok' }); } catch (err) { toast(tr(err.message), { tone: 'error' }); }
  }));
  // File viewer (agent C): a supplier's PDF opens in place, with the other suppliers' PDFs of this project to switch to.
  const pdfs = $$('[data-cost-pdf]', box);
  pdfs.forEach((b, k) => b.addEventListener('click', async () => {
    try {
      const { openViewer, blobFromUrl } = await import('./viewer.js');
      openViewer(pdfs.map((x) => ({ name: /\.pdf$/i.test(x.textContent.trim()) ? x.textContent.trim() : `${x.textContent.trim()}.pdf`, type: 'application/pdf', load: blobFromUrl(() => store.costPdfUrl(x.dataset.costPdf)) })), k);
    } catch (err) { toast(tr(err.message)); }
  }));
}

// Where an order stands (0075): placed, sent, confirmed, on its way, delivered; late when the promised day has passed.
export const orderState = (c) => (c.delivered_on ? 'delivered' : c.shipped_on ? 'shipped' : c.confirmed_on ? 'confirmed' : c.sent_on ? 'sent' : 'placed');
const ORDER_STATES = { placed: 'Placed, not sent', sent: 'Sent to the supplier', confirmed: 'Confirmed', shipped: 'On its way', delivered: 'Delivered' };
export const orderBadge = (c) => { const s = orderState(c), late = s !== 'delivered' && c.eta && c.eta < new Date().toISOString().slice(0, 10); return `<span class="badge ${s === 'delivered' ? 'badge-ok' : late ? 'badge-you' : 'badge-us'}">${esc(tr(ORDER_STATES[s]))}${late ? ` · ${esc(tr('late'))}` : ''}</span>`; };

// Purchases (wytyczna 30): every order over all projects, what is still to come first.
let ordersFilter = 'open';
export async function purchasesView(app, nav = '') {
  document.title = `${tr('Purchases')} | CRM`;
  const all = await store.listOrders();
  const today = new Date().toISOString().slice(0, 10);
  const shown = all.filter((c) => (ordersFilter === 'all' ? true : ordersFilter === 'late' ? !c.delivered_on && c.eta && c.eta < today : !c.delivered_on));
  await withMails(shown);
  const seg = [['open', 'Still to come'], ['late', 'Late'], ['all', 'All']];
  app.innerHTML = `<div class="container-wide section-tight" id="purchases">
    <div class="dash-head"><div><h1 class="app-h1">${tr('Purchases')}</h1><p class="note">${tr('Orders placed with suppliers, over all projects. A new order is placed on its project, under Quotes and costs.')}</p></div><div class="board-tools">${nav}</div></div>
    <div class="board-tools"><div class="seg" role="group" aria-label="${tr('Show')}">${seg.map(([k, l]) => `<button type="button" data-of="${k}" aria-pressed="${ordersFilter === k}" class="${ordersFilter === k ? 'is-on' : ''}">${esc(tr(l))}</button>`).join('')}</div></div>
    ${shown.length ? `<div class="table-scroll"><table class="dash-table"><thead><tr><th scope="col">${tr('Order')}</th><th scope="col">${tr('Project')}</th><th scope="col">${tr('Supplier')}</th><th scope="col" class="num">${tr('Net, £')}</th><th scope="col">${tr('Status')}</th><th scope="col">${tr('Delivery promised for')}</th><th scope="col"><span class="visually-hidden">${tr('Actions')}</span></th></tr></thead><tbody>
      ${shown.map((c) => `<tr data-order="${esc(c.id)}"><th scope="row">${esc(c.po_number)}</th><td>${c.project ? `<a href="#/p/${esc(c.project.id)}?tab=money">${esc(c.project.ref)} · ${esc(c.project.name)}</a>` : '—'}</td><td>${esc(c.supplier || '')}</td><td class="num">${esc(money(netOf(c), 'GBP'))}</td><td>${orderBadge(c)}${c.mail ? `<br><span class="note">${sentLine(c)}</span>` : ''}</td><td>${c.eta ? esc(fmtDay(`${c.eta}T12:00:00`)) : '—'}</td>
        <td>${c.delivered_on ? '' : `<button type="button" class="btn btn-sm btn-ghost" data-order-step="${c.shipped_on ? 'delivered_on' : c.confirmed_on ? 'shipped_on' : 'confirmed_on'}">${esc(tr(c.shipped_on ? 'Mark delivered' : c.confirmed_on ? 'Mark on its way' : 'Mark confirmed'))}</button>`}</td></tr>`).join('')}
    </tbody></table></div>` : `<p class="note">${tr(ordersFilter === 'late' ? 'No order is late.' : 'No orders here.')}</p>`}</div>`;
  $$('[data-of]', app).forEach((b) => b.addEventListener('click', () => { ordersFilter = b.dataset.of; purchasesView(app, nav); }));
  $$('[data-order-step]', app).forEach((b) => b.addEventListener('click', async () => {
    const id = b.closest('[data-order]').dataset.order, field = b.dataset.orderStep;
    if (field === 'confirmed_on') { await confirmOrder(all.find((c) => c.id === id), () => purchasesView(app, nav)); return; }
    const on = await askText(tr('On which day?'), [], { type: 'date', value: today });
    if (!on) return;
    try { await store.updateCostOrder(id, { [field]: on }); toast(tr('Saved.'), { tone: 'ok' }); purchasesView(app, nav); } catch (err) { toast(tr(err.message), { tone: 'error' }); }
  }));
}

// A purchase order as a PDF (BP-R3-14), made in the browser with the html2pdf kept in js/vendor (as the quotation PDF).
let pdfLib = null;
const loadPdfLib = () => (pdfLib ||= new Promise((ok, fail) => { if (window.html2pdf) { ok(window.html2pdf); return; } const sc = document.createElement('script'); sc.src = new URL('../vendor/html2pdf.bundle.min.js', import.meta.url).href; sc.onload = () => ok(window.html2pdf); sc.onerror = () => { pdfLib = null; fail(new Error('pdf')); }; document.head.append(sc); }));
async function orderPdf(c, p, amounts, lang = LANG) {
  const tr = (s, v) => trIn(lang, s, v), fmtDay = (iso) => new Date(iso).toLocaleDateString(lang === 'pl' ? 'pl-PL' : 'en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
  const html2pdf = await loadPdfLib();
  const el = document.createElement('div');
  el.style.cssText = 'position:fixed;left:-10000px;top:0;width:186mm;background:#fff;color:#111;font:12px/1.5 Arial,sans-serif;padding:6mm';
  const row = (k, v) => `<tr><th style="text-align:left;padding:4px 8px 4px 0;font-weight:600">${esc(k)}</th><td style="padding:4px 0">${esc(v)}</td></tr>`;
  el.innerHTML = `<p style="font-size:11px;color:#555;margin:0 0 4mm">Brick and Pane</p><h1 style="font-size:20px;margin:0 0 4mm">${esc(tr('Purchase order'))} ${esc(c.po_number || '')}</h1>
    <table style="border-collapse:collapse;margin-bottom:6mm">${row(tr('Date'), fmtDay(c.ordered_at || new Date().toISOString()))}${row(tr('Supplier'), c.supplier || '')}${c.reference ? row(tr('Your quotation'), c.reference) : ''}${p ? row(tr('Project'), `${p.ref} · ${p.name}`) : ''}${p?.location ? row(tr('Site'), p.location) : ''}${c.eta ? row(tr('Delivery promised'), fmtDay(c.eta)) : ''}</table>
    <table style="border-collapse:collapse">${amounts.map(([k, v]) => row(k, v)).join('')}</table>
    <p style="margin-top:8mm">${esc(tr('Please confirm the order and the delivery date.'))}</p>`;
  document.body.append(el);
  try { const blob = await html2pdf().set({ margin: [12, 12, 14, 12], image: { type: 'jpeg', quality: 0.92 }, html2canvas: { scale: 2, backgroundColor: '#ffffff' }, jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' } }).from(el).outputPdf('blob'); return new File([blob], `${String(c.po_number || 'Order').replace(/[^\w.-]+/g, '-')}.pdf`, { type: 'application/pdf' }); }
  finally { el.remove(); }
}
