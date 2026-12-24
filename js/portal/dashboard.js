// The owner's dashboard (CRM audit, phase 4; migration 0043). STAFF ONLY: imported by admin.js alone.
// One call (owner_dashboard) gives every figure: where work comes from, how fast we answer and quote, what is in
// play, what we won and lost and why, the margin, the money in and due, and who carries what.
import { store } from './store.js';
import { esc, fmtMoney, fmtDate, $$, STAGES } from './core.js';
import { tr, locale } from './i18n.js';
import { workloadSection } from './u3.js';

export const SOURCES = { website: 'Website', email: 'Email', phone: 'Phone', referral: 'Referral', repeat: 'Repeat client', cold: 'Cold campaign', other: 'Other', unknown: 'Not set' };
let period = 90;
const DAY = 86400000;
const num = (v) => (v == null ? '—' : String(v));

// Colour audit 26.11.2026: a tile is coloured only when it says something (true = late, a string = that tone).
// A tile with a link opens the list behind its number (UX audit U3: every number can be checked).
const tile = (label, value, sub = '', tone = false, href = '') => `<${href ? `a href="${href}"` : 'div'} class="dash-tile${href ? ' is-link' : ''}${tone ? ` tone-${tone === true ? 'danger' : tone}` : ''}"><span class="stat-dt">${esc(tr(label))}</span><span class="dash-v">${value}</span>${sub ? `<span class="note">${sub}</span>` : ''}</${href ? 'a' : 'div'}>`;
// CRM UI 2: money by month as columns (the eye compares heights), the way from enquiry to order as a funnel with the
// share that went on between the steps. Plain lists underneath, so a screen reader reads label and figure.
// CRM UI 3 (F): the columns stand on a scale rounded to a readable top (£10k, £25k, …) with its gridlines, so two
// charts side by side can be compared; the month we are in is marked; a zero month is a dash, not a figure.
const niceTop = (n) => { if (!(n > 0)) return 1; const p = 10 ** Math.floor(Math.log10(n)), f = n / p; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p; };
const shortMoney = (n) => (n >= 1e6 ? `£${Math.round(n / 1e5) / 10}m` : n >= 1e3 ? `£${Math.round(n / 100) / 10}k` : `£${Math.round(n)}`);
const columns = (rows, max, { money = true, now = -1 } = {}) => {
  const top = niceTop(max);
  return `<div class="dash-chart"><div class="dash-axis" aria-hidden="true"><span>${esc(money ? shortMoney(top) : String(top))}</span><span>${esc(money ? shortMoney(top / 2) : String(top / 2))}</span><span>${money ? '£0' : '0'}</span></div>
    <ol class="dash-cols" style="--n:${rows.length}">${rows.map(([label, n, text], i) => `<li class="${n ? '' : 'is-zero'}${i === now ? ' is-now' : ''}" title="${esc(`${label}: ${text ?? n}`)}"><span class="dash-cv">${n ? esc(text ?? String(n)) : '<span aria-hidden="true">–</span><span class="visually-hidden">0</span>'}</span><span class="dash-col" aria-hidden="true"><span style="height:${n ? Math.max(2, Math.round((n / top) * 100)) : 0}%"></span></span><span class="dash-cl">${esc(label)}</span></li>`).join('')}</ol></div>`;
};
const monthLabel = (m) => (/^\d{4}-\d{2}$/.test(m) ? new Date(`${m}-01T12:00:00`).toLocaleDateString(locale, { month: 'short', year: '2-digit' }) : m);
const funnelBars = (rows) => { const top = Math.max(1, rows[0]?.[1] || 0); return `<ol class="dash-funnel">${rows.map(([label, n], i) => `<li><span class="dash-fl">${esc(label)}</span><span class="dash-fb" aria-hidden="true"><span style="width:${Math.max(4, Math.round((n / top) * 100))}%"></span></span><span class="dash-fn">${esc(String(n ?? 0))}</span>${i && rows[i - 1][1] ? `<span class="dash-fc">${esc(tr('{pct}% went on', { pct: Math.min(100, Math.round((n / rows[i - 1][1]) * 100)) }))}</span>` : ''}</li>`).join('')}</ol>`; };
const bars = (rows, max) => `<ul class="dash-bars">${rows.map(([label, n, text]) => `<li><span class="dash-bl">${esc(label)}</span><span class="dash-bar"><span style="width:${max ? Math.max(2, Math.round((n / max) * 100)) : 0}%"></span></span><span class="dash-bn">${esc(text ?? String(n))}</span></li>`).join('')}</ul>`;

export async function dashboardView(app, nav) {
  document.title = `${tr('Dashboard')} | CRM`;
  let d = null, err = '';
  const mailP = store.mailStats ? store.mailStats(30).catch(() => null) : null; // asked together with the rest
  try { d = store.ownerDashboard ? await store.ownerDashboard(period) : null; } catch (e) { err = e.message; }
  const head = `<div class="dash-head"><div><h1 class="app-h1">${tr('Dashboard')}</h1></div>
    <div class="board-tools">${nav}<div class="seg" role="group" aria-label="${tr('Period')}">${[30, 90, 365].map((n) => `<button type="button" data-days="${n}" class="${period === n ? 'is-on' : ''}" aria-pressed="${period === n}">${tr('{n} days', { n })}</button>`).join('')}</div></div></div>`;
  if (!d) { app.innerHTML = `<div class="container-wide section-tight">${head}<p class="callout">${esc(tr(err || 'The dashboard is not available right now.'))}</p></div>`; bind(app, nav); return; }
  const m = d.margin || { sale: 0, cost: 0, low: [], projects: 0 };
  const mPct = Number(m.sale) > 0 ? Math.round(((m.sale - m.cost) / m.sale) * 1000) / 10 : null;
  // UX audit 27.11.2026 (B1): the bars counted different things (form enquiries vs all projects), so the funnel grew
  // downwards and showed "200%". Now one line of projects; form enquiries keep their own tile above.
  const funnel = [[tr('New projects'), d.projects_new], [tr('Quoted'), d.quoted], [tr('Won'), d.won]];
  const fMax = Math.max(1, ...funnel.map((x) => x[1]));
  const src = (d.enquiries_by_source || []).map((x) => [tr(SOURCES[x.source] || x.source), x.n]);
  // The six months up to this one, each shown even with nothing paid (one lone column read as a full bar).
  const paidBy = Object.fromEntries((d.paid_by_month || []).map((x) => [x.month, Number(x.gbp)]));
  const now = new Date(), last6 = Array.from({ length: 6 }, (_, k) => { const t = new Date(Date.UTC(now.getFullYear(), now.getMonth() - 5 + k, 1)); return t.toISOString().slice(0, 7); });
  const monthly = (d.paid_by_month || []).every((x) => /^\d{4}-\d{2}$/.test(x.month));
  const keys = monthly ? [...new Set([...last6, ...Object.keys(paidBy)])].sort().slice(-6) : (d.paid_by_month || []).map((x) => x.month);
  const months = (d.paid_by_month || []).length ? keys.map((k) => [k, paidBy[k] || 0, fmtMoney(paidBy[k] || 0)]) : [];
  const age = (iso) => Math.floor((Date.now() - new Date(iso)) / DAY);
  app.innerHTML = `<div class="container-wide section-tight" id="dashboard">
    ${head}
    <div class="dash-tiles">
      ${tile('New enquiries', num(d.enquiries), d.unanswered ? esc(tr('{n} without a reply now', { n: d.unanswered })) : esc(tr('all answered')), d.unanswered > 0 && 'warn', '#/enquiries')}
      ${tile('First reply, median', d.reply_hours_median == null ? '—' : esc(tr('{n} h', { n: d.reply_hours_median })), d.replied_known ? esc(tr('from {n} enquiries', { n: d.replied_known })) : esc(tr('measured from 25.11.2026')), Number(d.reply_hours_median) > 24 && 'warn')}
      ${tile('To the quote, median', d.quote_days_median == null ? '—' : esc(tr('{n} d', { n: d.quote_days_median })))}
      ${tile('Quotes in play', num((d.in_play || []).length), esc(fmtMoney(d.in_play_value)), (d.in_play || []).length > 0 && 'info', '#/quotes')}
      ${tile('Won', num(d.won), esc(fmtMoney(d.won_value)), d.won > 0 && 'ok', '#/list?group=stage')}
      ${tile('Margin', mPct == null ? '—' : `${esc(String(mPct))}%`, m.projects ? esc(tr('{n} projects with costs', { n: m.projects })) : esc(tr('no accepted costs yet')), mPct != null && (mPct < 0 ? 'danger' : mPct < 20 ? 'warn' : 'ok'))}
      ${tile('Paid in', esc(fmtMoney(d.paid)), '', Number(d.paid) > 0 && 'ok')}
      ${tile('Due in 30 days', esc(fmtMoney(d.due_30)))}
      ${tile('Overdue', esc(fmtMoney(d.overdue)), '', Number(d.overdue) > 0)}
    </div>
    ${mailSection(await mailP)}
    <div class="dash-grid dash-row">
      <section class="ctl"><h2 class="panel-h">${tr('From enquiry to order')}</h2>${funnelBars(funnel, fMax)}
        <p class="note">${d.projects_new ? esc(tr('{pct}% of new projects were won', { pct: Math.min(100, Math.round((d.won / d.projects_new) * 100)) })) : ''}</p></section>
      <section class="ctl"><h2 class="panel-h">${tr('Where new projects came from')}</h2>${src.length ? bars(src, Math.max(...src.map((x) => x[1]))) : `<p class="hint">${tr('No new projects in this period.')}</p>`}
        <p class="note">${tr('Set the source on each project, in Commercial.')}</p></section>
      <section class="ctl"><h2 class="panel-h">${tr('Quotes in play')}</h2>${(d.in_play || []).length ? `<ul class="today-list">${d.in_play.map((x) => `<li><a class="today-row${age(x.sent_at) >= 14 ? ' is-late' : ''}" href="#/quotes/${esc(x.id)}"><span class="today-t">${esc(x.reference)}</span><span class="today-s">${esc(fmtMoney(x.net))}</span><span class="today-age">${esc(tr('{n} d', { n: age(x.sent_at) }))}</span></a></li>`).join('')}</ul>` : `<p class="hint">${tr('No quote waiting for an answer.')}</p>`}</section>
    </div>
    ${await pipelineSection(months.length ? `<section class="ctl bars-ok"><h2 class="panel-h">${tr('Paid in by month')}</h2>${columns(months.map(([mm, n, t]) => [monthLabel(mm), n, t]), Math.max(...months.map((x) => x[1])), { now: monthly ? months.findIndex(([mm]) => mm === last6[5]) : -1 })}</section>` : `<section class="ctl bars-ok"><h2 class="panel-h">${tr('Paid in by month')}</h2><p class="hint">${tr('No payments recorded in the last six months.')}</p></section>`)}
    <div class="dash-grid dash-row">
      <section class="ctl"><h2 class="panel-h">${tr('Margin below 20%')}</h2>${(m.low || []).length ? `<ul class="today-list">${m.low.map((x) => `<li><a class="today-row ${x.pct < 0 ? 'is-late' : 'is-warn'}" href="#/p/${esc(x.id)}"><span class="today-t">${esc(x.ref)} · ${esc(x.name)}</span><span class="today-age">${esc(String(x.pct))}%</span></a></li>`).join('')}</ul>` : `<p class="hint">${tr('No project below 20%.')}</p>`}</section>
      <section class="ctl bars-neutral"><h2 class="panel-h">${tr('Lost, and why')}</h2>${(d.lost_reasons || []).length ? bars(d.lost_reasons.map((x) => [x.reason, x.n]), Math.max(...d.lost_reasons.map((x) => x.n))) : `<p class="hint">${tr('Nothing lost in this period.')}</p>`}</section>
      <section class="ctl"><h2 class="panel-h">${tr('Who carries what')}</h2><table class="dash-table"><thead><tr><th scope="col">${tr('Person')}</th><th scope="col" class="num">${tr('Open projects')}</th><th scope="col" class="num">${tr('Open tasks')}</th></tr></thead><tbody>${(d.workload || []).map((w) => `<tr><th scope="row">${esc(w.name || '—')}</th><td class="num">${w.projects}</td><td class="num">${w.tasks}</td></tr>`).join('')}</tbody></table></section>
    </div>
    ${await workloadSection()}
    ${await mismatchSection()}
  </div>`;
  bind(app, nav);
}
// Email (0091): who waits now, each figure with the queue behind it, and how fast clients get their full answer. Under
// five answers there is a dash and the reason instead of a figure that would mislead.
const ENOUGH = 5;
const workTime = (min) => (min == null ? '—' : min < 60 ? tr('{n} min', { n: min }) : tr('{n} h', { n: Math.round(min / 6) / 10 }));
function mailSection(m) {
  if (!m) return `<section class="dash-mail" id="dash-mail"><h2 class="panel-h">${tr('Email')}</h2><p class="hint">${tr('The email figures are not available right now.')}</p></section>`;
  const w = m.now, last = m.last, was = m.before, few = (x) => x && x.answers < ENOUGH;
  const cell = (x, v) => `<td class="num">${!x ? '—' : few(x) ? `—<br><span class="note">${esc(tr('not enough data yet'))}</span>` : esc(v(x))}</td>`;
  const line = (label, v) => `<tr><th scope="row">${esc(tr(label))}</th>${cell(last, v)}${cell(was, v)}</tr>`;
  const count = (label, k) => `<tr><th scope="row">${esc(tr(label))}</th><td class="num">${last[k]}</td><td class="num">${was ? was[k] : '—'}</td></tr>`;
  return `<section class="dash-mail" id="dash-mail" aria-labelledby="dash-mail-h"><h2 class="panel-h" id="dash-mail-h">${tr('Email')}</h2>
    <div class="dash-tiles">
      ${tile('Emails waiting for us', num(w.waiting), '', w.waiting > 0 && 'warn', '#/mail?queue=us')}
      ${tile('Overdue answers', num(w.overdue), esc(tr('of those waiting for us')), w.overdue > 0, '#/mail?queue=us')}
      ${tile('Waiting the longest', w.oldest_days == null ? '—' : esc(tr('{n} d', { n: w.oldest_days })), '', false, '#/mail?queue=us')}
      ${tile('Waiting for suppliers', num(w.suppliers), '', false, '#/mail?queue=supplier')}
      ${tile('Not on a project', num(w.loose), '', false, '#/mail?queue=loose')}
    </div>
    <div class="dash-grid dash-mail-g">
      <section class="ctl"><h3 class="panel-h">${tr('How fast clients are answered')}</h3><div class="table-scroll"><table class="dash-table"><thead><tr><th scope="col">${tr('What is counted')}</th><th scope="col" class="num">${tr('Last 30 days')}</th><th scope="col" class="num">${tr('30 days before')}</th></tr></thead><tbody>
        ${line('Time to the full answer, median', (x) => workTime(x.minutes))}${line('Answered within the deadline', (x) => `${x.in_time}%`)}${count('Full answers', 'answers')}${count('New conversations from clients', 'conversations')}</tbody></table></div>
        <p class="note">${esc(tr('Counted from {date}, when the email queue started. Only the hours from 9:00 to 17:00 count, Monday to Friday without bank holidays, from the client’s first unanswered email to our full answer. The deadline is the same as in the Email queue.', { date: fmtDate(m.counted_from) }))}${was ? '' : ` ${esc(tr('The 30 days before show once the queue has run for 60 days.'))}`}</p></section>
      <section class="ctl"><h3 class="panel-h">${tr('Who answered, last 30 days')}</h3>${m.people.length ? `<div class="table-scroll"><table class="dash-table"><thead><tr><th scope="col">${tr('Person')}</th><th scope="col" class="num">${tr('Full answers')}</th><th scope="col" class="num">${tr('Median time')}</th><th scope="col" class="num">${tr('Within the deadline')}</th></tr></thead><tbody>
        ${m.people.map((x) => `<tr><th scope="row">${esc(x.name || tr('Not recorded'))}</th><td class="num">${x.answers}</td>${cell(x, (y) => workTime(y.minutes))}${cell(x, (y) => `${y.in_time}%`)}</tr>`).join('')}</tbody></table></div>` : `<p class="hint">${tr('No full answers in the last 30 days yet.')}</p>`}
        <p class="note">${tr('Emails sent from the CRM and from a person’s own mailbox. From contact@ in Zimbra the person is not recorded. Suppliers, spam and test projects are left out, and so are private mailboxes you cannot read.')}</p></section>
    </div></section>`;
}
// Instalments that do not add up to the quotation in force (BP-K-43): listed for the team to put right by hand, project by
// project; nothing is changed for them.
async function mismatchSection() {
  const rows = store.paymentsMismatch ? (await store.paymentsMismatch().catch(() => [])).filter((x) => !x.is_test) : [];
  if (!rows.length) return '';
  return `<section class="ctl" id="dash-mismatch"><h2 class="panel-h">${tr('Instalments that do not match the quotation')} <span class="tag">${rows.length}</span></h2>
    <p class="hint">${tr('Open the project: its header offers to match the unpaid instalments to the quotation.')}</p>
    <div class="table-scroll"><table class="dash-table"><thead><tr><th scope="col">${tr('Project')}</th><th scope="col" class="num">${tr('Instalments')}</th><th scope="col" class="num">${tr('Quotation in force')}</th></tr></thead><tbody>
    ${rows.map((x) => `<tr><th scope="row"><a href="#/p/${esc(x.project_id)}?tab=money">${esc(x.ref)} · ${esc(x.name)}</a></th><td class="num">${esc(fmtMoney(x.instalments))}</td><td class="num">${x.quote_net == null ? esc(tr('none')) : `${esc(fmtMoney(x.quote_net))} ${esc(tr('net'))} · ${esc(fmtMoney(x.quote_gross))} ${esc(tr('inc. VAT'))}`}</td></tr>`).join('')}
    </tbody></table></div></section>`;
}
// The pipeline report (top-CRM audit 28.11.2026, "like Pipedrive"): of the projects that came in during the period,
// how many reached each stage and went on to the next; how long a stage takes (median); what is open in each stage
// now, its value and its value weighted by probability; and the money the instalments bring in, month by month.
// CRM UI 3 (F): money in (paid by month) and money to come (instalments) stand side by side on one scale each, above
// the pipeline table.
async function pipelineSection(paid = '') {
  const alone = paid ? `<div class="dash-grid dash-money">${paid}</div>` : '';
  if (!store.stageHistory) return alone;
  let projects, events, pays;
  try { [projects, events, pays] = await Promise.all([store.listProjects(), store.stageHistory(), store.allPayments()]); } catch { return alone; }
  // Test records stay out, as in owner_dashboard (is_test_name, 0064; BP-R3-26: the pipeline here still counted them).
  const isTest = (n) => /(\(test\)|^\s*test\b)/i.test(String(n || ''));
  projects = projects.filter((p) => !p.is_test && !isTest(p.name)); // the flag too (0074, BP-R4-10)
  { const ids = new Set(projects.map((p) => p.id)); events = events.filter((e) => ids.has(e.project_id)); pays = (pays || []).filter((x) => ids.has(x.project_id)); }
  const since = Date.now() - period * DAY, idx = Object.fromEntries(STAGES.map((s, i) => [s.id, i]));
  const byP = new Map(); events.forEach((e) => { if (!byP.has(e.project_id)) byP.set(e.project_id, []); byP.get(e.project_id).push(e); });
  const cohort = projects.filter((p) => new Date(p.created_at) >= since);
  const top = (p) => Math.max(idx[p.stage] ?? -1, ...(byP.get(p.id) || []).map((e) => idx[e.to_stage] ?? -1));
  const reached = STAGES.map((_, i) => cohort.filter((p) => top(p) >= i).length);
  const spans = STAGES.map(() => []);
  byP.forEach((list) => list.forEach((e, k) => {
    const end = list[k + 1] ? new Date(list[k + 1].created_at) : Date.now(), start = new Date(e.created_at);
    if (idx[e.to_stage] != null && end >= since) spans[idx[e.to_stage]].push((end - start) / DAY);
  }));
  const median = (a) => { if (!a.length) return null; const b = [...a].sort((x, y) => x - y), m = b.length >> 1; return Math.round((b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2) * 10) / 10; };
  const open = STAGES.map((s) => projects.filter((p) => p.stage === s.id));
  const val = (list) => list.reduce((n, p) => n + Number(p.internal?.value_gbp || 0), 0);
  const wtd = (list) => list.reduce((n, p) => n + (p.internal?.value_gbp != null && p.internal?.probability != null ? Number(p.internal.value_gbp) * p.internal.probability / 100 : 0), 0);
  const rows = STAGES.map((s, i) => {
    const conv = i < STAGES.length - 1 && reached[i] ? Math.round((reached[i + 1] / reached[i]) * 100) : null, med = median(spans[i]);
    return `<tr><th scope="row"><a href="#/board">${esc(tr(s.staffLabel || s.label || s.id))}</a></th><td class="num"><span class="dash-mini" style="--w:${Math.round((reached[i] / Math.max(1, reached[0])) * 100)}%">${reached[i]}</span></td>
      <td class="num${conv != null && conv < 50 && i < idx.accepted ? ' cf-warn' : ''}">${conv == null ? '—' : `${conv}%`}</td><td class="num">${med == null ? '—' : esc(tr('{n} d', { n: med }))}</td>
      <td class="num">${open[i].length || '—'}</td><td class="num">${open[i].length ? esc(fmtMoney(val(open[i]))) : '—'}</td><td class="num">${open[i].length && wtd(open[i]) ? esc(fmtMoney(Math.round(wtd(open[i])))) : '—'}</td></tr>`;
  }).join('');
  const openSales = STAGES.slice(0, idx.accepted).flatMap((_, i) => open[i]);
  // Money expected: unpaid instalments by the month they fall due (overdue and undated apart).
  const now = new Date(), mk = (d) => d.toISOString().slice(0, 7), months = [];
  for (let k = 0; k < 6; k += 1) months.push(mk(new Date(Date.UTC(now.getFullYear(), now.getMonth() + k, 1))));
  const unpaid = pays.filter((x) => !x.paid_at), due = Object.fromEntries(months.map((m) => [m, 0])); let overdue = 0, undated = 0, later = 0;
  unpaid.forEach((x) => { const a = Number(x.amount || 0); if (!x.due_date) undated += a; else if (new Date(x.due_date) < new Date(now.toDateString())) overdue += a; else { const m = String(x.due_date).slice(0, 7); if (m in due) due[m] += a; else later += a; } });
  const cash = [...(overdue ? [[tr('Overdue'), overdue]] : []), ...months.map((m) => [new Date(`${m}-01T12:00:00`).toLocaleDateString(locale, { month: 'short', year: '2-digit' }), due[m]]), ...(later ? [[tr('Later'), later]] : []), ...(undated ? [[tr('No due date'), undated]] : [])];
  const cMax = Math.max(1, ...cash.map((x) => x[1]));
  return `<div class="dash-grid dash-money">
    ${paid}
    <div class="dash-pipe dash-pipe-cash"><section class="ctl bars-ok"><h2 class="panel-h">${tr('Money expected from instalments')}</h2>${unpaid.length ? columns(cash.map(([l, n]) => [l, n, fmtMoney(n)]), cMax, { now: overdue ? 1 : 0 }) : `<p class="hint">${tr('No unpaid instalments.')}</p>`}
      <p class="note">${tr('Instalments without a due date count once a date is set.')}</p></section></div>
  </div>
  <div class="dash-grid dash-stages">
    <section class="ctl dash-wide"><h2 class="panel-h">${tr('Pipeline, stage by stage')}</h2>
      <p class="hint">${esc(tr('Of the {n} projects that came in during the period: how many reached each stage and went on to the next. Days in a stage are the median. Open now is every project in that stage today.', { n: cohort.length }))}</p>
      <div class="table-scroll"><table class="dash-table dash-pipe-t"><thead><tr><th scope="col">${tr('Stage')}</th><th scope="col" class="num">${tr('Reached')}</th><th scope="col" class="num">${tr('Went on')}</th><th scope="col" class="num">${tr('Days in stage')}</th><th scope="col" class="num">${tr('Open now')}</th><th scope="col" class="num">${tr('Value')}</th><th scope="col" class="num">${tr('Weighted')}</th></tr></thead>
      <tbody>${rows}</tbody><tfoot><tr><th scope="row">${tr('Open sales, weighted')}</th><td colspan="5"></td><td class="num">${esc(fmtMoney(Math.round(wtd(openSales))))}</td></tr></tfoot></table></div></section>
  </div>`;
}
function bind(app, nav) {
  $$('[data-days]', app).forEach((b) => b.addEventListener('click', () => { period = Number(b.dataset.days); dashboardView(app, nav); }));
}
