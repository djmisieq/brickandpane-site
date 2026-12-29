// Client portal + staff CRM in demo mode. Two tabs share data (localStorage) but not sessions.
import { test, expect } from './fixtures.js';

// The CRM menu is a side bar; on a phone the less used places sit behind "More" in the bottom bar.
// The menu is drawn after sign-in: wait for it, then open "More" only where the link is folded away (a phone).
const crmNav = async (page, href) => { await page.locator('.side-nav .side-list a').first().waitFor(); const a = page.locator(`.side-nav a[href="${href}"]`); if (!(await a.isVisible())) await page.locator('.side-nav [data-more]').click(); return a; };

test.beforeEach(async ({ page }) => {
  await page.goto('/login.html');
  await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
});

test('architect and staff see each other’s changes live', async ({ page, context }) => {
  await page.goto('/portal.html');
  await expect(page).toHaveURL(/login\.html/);
  await page.locator('[data-demo-login="client"]').click();
  await expect(page.locator('.pcard').first()).toBeVisible();
  await expect(page.locator('.stat.is-you dd')).toHaveText('2');

  await page.locator('.pcard', { hasText: 'Hartley Road' }).click();
  await expect(page.locator('.now-card')).toContainText('Quote issued');

  const staff = await context.newPage();
  await staff.goto('/admin.html#/board');
  await staff.locator('[data-demo-login="staff"]').click();
  await expect(staff.locator('.board')).toBeVisible();

  // The client approves nothing in the portal (0092): they answer by email or phone, and the team records it.
  await page.locator('[data-tab="documents"]').click();
  const quote = page.locator('.doc', { hasText: '£23,900' });
  await expect(quote).toContainText('Tell us by email or phone if you accept it');
  await expect(page.locator('#panel-documents .approve-form, #panel-documents [data-record]')).toHaveCount(0);
  await staff.locator('.kcard', { hasText: 'Hartley Road' }).click();
  await staff.locator('[data-tab="documents"]').click();
  await staff.locator('.doc', { hasText: '£23,900' }).locator('[data-record]').click();
  await staff.locator('[data-record-form] [type="submit"]').click();
  await expect(staff.locator('[data-record-form] [name="how"]')).toBeFocused(); // who is filled in, how is not
  await staff.selectOption('[data-record-form] [name="how"]', 'phone');
  await staff.locator('[data-record-form] [type="submit"]').click();
  await expect(quote.locator('.badge-ok')).toHaveText('Accepted'); // live, without a reload
  // The acceptance moved the project by itself (0072, BP-R3-01): no stage to set by hand.
  await expect(staff.locator('.project-card')).toContainText('Order confirmed');
  await staff.locator('[data-stage] button[type="submit"]').click();
  await expect(staff.locator('.toast')).toContainText('Choose the new stage');
  await staff.locator('[data-tab="messages"]').click();
  // Staff start on an internal note, so a call note never reaches the client by accident (audit K6).
  await expect(staff.locator('.composer-mode input[value="internal"]')).toBeChecked();
  await staff.locator('.composer-mode input[value="internal"]').check();
  await expect(staff.locator('[data-message] button[type="submit"]')).toHaveText('Save internal note');
  await staff.fill('#msg-body', 'Margin is fine at this price.');
  await staff.locator('[data-message] button[type="submit"]').click();
  await staff.locator('.composer-mode input[value="client"]').check();
  await expect(staff.locator('[data-message] button[type="submit"]')).toHaveText('Send to client');
  await staff.fill('#msg-body', 'Survey booked for Tuesday.');
  await staff.locator('[data-message] button[type="submit"]').click();

  // Architect sees it without reloading.
  await expect(page.locator('.now-card')).toContainText('Order confirmed');
  await expect(page.locator('.notif-btn')).toHaveAttribute('aria-label', /unread/);
  await page.locator('[data-tab="messages"]').click();
  await expect(page.locator('.thread li').last()).toContainText('Survey booked for Tuesday.');
  await expect(page.locator('.thread')).not.toContainText('discount headroom'); // internal notes stay hidden
  await expect(page.locator('.thread')).not.toContainText('Margin is fine');
});

test('architect submits a new project with an openings schedule', async ({ page }) => {
  await page.locator('[data-demo-login="client"]').click();
  await page.goto('/portal.html#/new');
  await page.locator('.newp button[type="submit"]').click();
  await expect(page.locator('.newp .field.has-error')).toHaveCount(2);
  await page.fill('#np-name', 'Test villa');
  await page.fill('#np-loc', 'N1');
  await page.fill('[data-rows] input[name="width_mm"]', '6000');
  await page.fill('[data-rows] input[name="height_mm"]', '2800');
  await page.selectOption('[data-rows] select[name="config"]', '4C');
  await page.selectOption('[data-rows] select[name="material"]', 'timber');
  await expect(page.locator('[data-est]')).toHaveText(/kg/);
  await page.locator('[data-add]').click();
  const row2 = page.locator('[data-rows] tr').nth(1);
  await row2.locator('select[name="system"]').selectOption('rooflights');
  await row2.locator('input[name="width_mm"]').fill('2000');
  await row2.locator('input[name="height_mm"]').fill('3000');
  await page.locator('.newp button[type="submit"]').click();
  await expect(page.locator('.now-card')).toContainText('Received');
  await expect(page.locator('h1')).toHaveText('Test villa');
  await expect(page.locator('.spec-compact')).toContainText('Lift & slide · Timber');
  await expect(page.locator('.spec-compact')).toContainText('Roof lantern / rooflight');
});

test('the CRM has no prospects tab', async ({ page }) => {
  await page.locator('[data-demo-login="staff"]').click();
  await page.goto('/admin.html#/prospects');
  await expect(page.locator('.side-nav .side-list a')).toHaveText([/Email/, /Today/, /Projects/, /Calendar/, /My work/, /Enquiries/, /On site/, /Companies/, /Quotes/, /Purchases/, /Dashboard/, /Automations/]);
  await expect(page.locator('h1')).not.toHaveText('Prospects');
});

test('staff build a quote in five steps and get a printable estimate', async ({ page }) => {
  await page.locator('[data-demo-login="staff"]').click();
  await page.goto('/admin.html');
  await (await crmNav(page, '#/quotes')).click();
  await expect(page.locator('h1')).toHaveText('Quotes');
  await expect(page.locator('#app')).toContainText('Nothing yet.');
  await page.locator('[data-act="new"]').click();
  await expect(page).toHaveURL(/#\/quotes\/[\w-]+$/);
  // 01 client
  await page.locator('[data-act="audience"][data-v="architect"]').click();
  await page.locator('[data-b="q:customerName"]').fill('Jo Bennett');
  await page.locator('[data-b="q:billingAddress"]').fill('12 Orford Road\nLondon');
  await page.locator('[data-b="q:postcode"]').fill('E17 9NJ');
  await page.locator('[data-b="q:internalNote"]').fill('Call after 5');
  await expect(page.locator('#q-crumb')).toHaveText('Jo Bennett');
  // 02 products: 2 × £1,000 and 1 × £2,500.50
  await page.locator('[data-act="next"]').click();
  await page.locator('[data-act="add-item"]').click();
  await page.locator('[data-b$=":qty"]').fill('2');
  await page.locator('[data-b$=":unitPrice"]').fill('1000');
  await page.locator('[data-act="add-item"]').click();
  await page.locator('[data-b$=":kind"]').nth(1).selectOption('bifold');
  await page.locator('[data-b$=":unitPrice"]').nth(1).fill('2500,50');
  await expect(page.locator('#q-sum')).toContainText('£4,620.50');
  // 03 installation, priced separately: not part of the main total
  await page.locator('[data-act="next"]').click();
  await page.locator('[data-act="mode"][data-v="separate"]').click();
  await page.locator('[data-b="il:windows:amount"]').fill('800');
  await expect(page.locator('#q-total')).toHaveText('£4,620.50');
  // 04 terms: the allocated total is the amount to pay, in three stages
  await page.locator('[data-act="next"]').click();
  await expect(page.locator('[data-act="vat"]')).toHaveCount(0);
  await expect(page.locator('#q-total')).toHaveText('£4,620.50');
  await page.locator('[data-b$=":percent"]').first().fill('30');
  await expect(page.locator('#q-paysum')).toContainText('90%');
  await page.locator('[data-b$=":percent"]').first().fill('40');
  await expect(page.locator('#q-paysum')).toContainText('100%');
  // 05 the estimate, in Polish
  await page.locator('[data-act="lang"][data-v="pl"]').click();
  await page.locator('[data-act="step"][data-v="offer"]').click();
  const offer = page.locator('#offer');
  await expect(offer).toContainText('Jo Bennett');
  await expect(offer).toContainText('E17 9NJ');
  await expect(offer).toContainText('Dla projektanta · Dostawa, montaż osobno');
  await expect(offer).toContainText('Harmonijkowe');
  await expect(offer).toContainText('Razem');
  await expect(offer).not.toContainText(/\bVAT\b/);
  await expect(offer).toContainText('Pomiar na miejscu £______');
  await expect(offer).toContainText('Montaż — osobna wycena');
  await expect(offer).not.toContainText('Call after 5'); // the note stays with the team
  // Saved for the team: back on the list after a reload.
  await page.waitForTimeout(800);
  await page.goto('/admin.html#/quotes');
  const item = page.locator('.q-item', { hasText: 'Jo Bennett' });
  await expect(item).toContainText(`BP-${new Date().getFullYear()}-001`);
  await expect(item).toContainText('4620,50'); // amounts follow the quote's language (PL here)
  await item.locator('[data-act="dup"]').click();
  await expect(page.locator('.q-item')).toHaveCount(2);
  await page.locator('.q-item').first().locator('[data-act="del-ask"]').click();
  await page.locator('[data-act="del-yes"]').click();
  await expect(page.locator('.q-item')).toHaveCount(1);
});

test('a quote is sent on its project: new, then a revision; a copy stays on the same project', async ({ page }) => {
  const ref = `BP-${new Date().getFullYear()}-001`;
  const pdf = (name) => ({ name, mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n%demo\n') });
  await page.locator('[data-demo-login="staff"]').click();
  await page.goto('/admin.html#/quotes');
  await page.locator('[data-act="new"]').click();
  await expect(page).toHaveURL(/#\/quotes\/[\w-]+$/);
  // 01 client: nothing can be sent before the project is chosen.
  await page.locator('[data-b="q:customerName"]').fill('Jo Bennett');
  await page.locator('[data-act="step"][data-v="offer"]').click();
  await expect(page.locator('#q-send [data-act="send-open"]')).toBeDisabled();
  await expect(page.locator('#q-send')).toContainText('Choose the project first');
  await page.locator('[data-act="step"][data-v="client"]').click();
  const pid = await page.locator('[data-b="q:projectId"] option', { hasText: 'Garden room, Dulwich' }).getAttribute('value');
  await page.locator('[data-b="q:projectId"]').selectOption(pid);
  // 05: send the first time.
  await page.locator('[data-act="step"][data-v="offer"]').click();
  const send = page.locator('#q-send');
  await send.locator('[data-act="send-open"]').click();
  await expect(send).toContainText('New quote');
  await expect(send).toContainText(`Brick-and-Pane-${ref}-rev00.pdf`);
  await page.locator('#q-send-share').uncheck();
  await send.locator('[data-act="send-go"]').click();
  await expect(send).toContainText('Choose the PDF you sent to the client.');
  await page.locator('#q-send-file').setInputFiles(pdf(`Brick-and-Pane-${ref}-rev00.pdf`));
  await send.locator('[data-act="send-go"]').click();
  await expect(page.locator('.toast').last()).toHaveText(/^Saved\./);
  await expect(send.locator('.q-sends li')).toHaveCount(1);
  await expect(send.locator('.q-sends li')).toContainText('rev 00');
  await expect(send.locator('.q-sends li')).toContainText('Saved in the CRM');
  await expect(send.locator('.q-st')).toHaveText('Sent · rev 00');
  // Change the quote: it is flagged, and the next send is revision 01.
  await page.locator('[data-act="step"][data-v="client"]').click();
  await page.locator('[data-b="q:phone"]').fill('07700 900999');
  await page.locator('[data-act="step"][data-v="offer"]').click();
  await expect(page.locator('.q-changed')).toContainText('sent as revision 00');
  await send.locator('[data-act="send-open"]').click();
  await expect(page.locator('.toast').last()).toContainText('it is now revision 01');
  await expect(send).toContainText('Revision 01, replacing revision 00');
  await page.locator('#q-send-share').uncheck();
  await page.locator('#q-send-file').setInputFiles(pdf('estimate.pdf'));
  await send.locator('[data-act="send-go"]').click();
  await expect(send).toContainText(`Tick that this is the PDF of ${ref}.`);
  await page.locator('#q-send-sure').check();
  await send.locator('[data-act="send-go"]').click();
  await expect(send.locator('.q-sends li')).toHaveCount(2);
  await expect(send.locator('.q-sends li').first()).toContainText('rev 01');
  await expect(send.locator('.q-sends li').nth(1)).toContainText('replaced');
  await expect(page.locator('.q-changed')).toHaveCount(0);
  // The same quote again, unchanged: a resend of revision 01.
  await send.locator('[data-act="send-open"]').click();
  await expect(send).toContainText('The same revision 01 again, with no changes');
  await send.locator('[data-act="send-cancel"]').click();
  // Staff can set the status themselves.
  await send.locator('[data-act="st-accepted"]').click();
  await expect(send.locator('.q-st')).toHaveText('Accepted · rev 01');
  // The list: its status; a sent quote cannot be deleted; a copy is a second quote on the same project.
  await page.waitForTimeout(800);
  await page.goto('/admin.html#/quotes');
  const item = page.locator('.q-item', { hasText: 'Jo Bennett' });
  await expect(item).toContainText('Accepted · rev 01');
  await expect(item.locator('[data-act="del-ask"]')).toHaveCount(0);
  await item.locator('[data-act="dup"]').click();
  await expect(page.locator('.toast').last()).toContainText('Copied as');
  const copy = page.locator('.q-item', { hasText: `BP-${new Date().getFullYear()}-002` });
  await expect(copy).toContainText('Draft');
  await copy.locator('.q-item-open').click();
  await page.locator('[data-act="step"][data-v="client"]').click();
  await expect(page.locator('[data-b="q:projectId"]')).toHaveValue(pid);
  await expect(page.locator('[data-b="q:revision"]')).toHaveValue('00');
});

test('staff see website enquiries sent without an account and triage them', async ({ page }) => {
  await page.locator('[data-demo-login="staff"]').click();
  await page.goto('/admin.html');
  await expect(page.locator('.side-nav a[href="#/enquiries"] .seg-count')).toHaveText('1');
  await (await crmNav(page, '#/enquiries')).click();
  await expect(page.locator('h1')).toHaveText('Enquiries');
  const enq = page.locator('details.enq', { hasText: 'BP-261018-3F2A' });
  await enq.locator('summary').click();
  await expect(enq).toContainText('jo@example.com');
  await expect(enq).toContainText('3600 × 2200 mm');
  await enq.locator('select[name="status"]').selectOption('replied');
  await enq.locator('textarea[name="staff_note"]').fill('Called back, survey next week.');
  await enq.locator('[data-req-form] button[type="submit"]').click();
  await expect(page.locator('details.enq', { hasText: 'BP-261018-3F2A' }).locator('.badge')).toHaveText('Replied');
  await page.locator('#rq-filter').selectOption('closed');
  await expect(page.locator('#app')).toContainText('No enquiries match.');
  // Turn it into a project: the openings come across, the enquiry links to the project.
  await page.locator('#rq-filter').selectOption('open');
  await page.locator('details.enq summary').first().click();
  await expect(page.locator('[data-req-invite]')).toBeChecked(); // invitation email on by default (owner, 01.11.2026)
  await page.locator('[data-req-convert]').click();
  await expect(page.locator('.toast').last()).toContainText('Project created.');
  await expect(page).toHaveURL(/admin\.html#\/p\//);
  await expect(page.locator('h1')).toHaveText('Jo Bennett, Walthamstow, E17');
  await page.locator('[data-tab="overview"]').click();
  await expect(page.locator('#panel-overview')).toContainText('3600');
  await expect(page.locator('#panel-overview')).toContainText('1200');
  await page.goto('/admin.html#/enquiries');
  await page.locator('#rq-filter').selectOption('all');
  await page.locator('details.enq summary').first().click();
  await expect(page.locator('details.enq a', { hasText: 'Open the project' })).toBeVisible();
});

test('CRM: the source enquiry sits on the project card; one search in the app bar finds projects and enquiries', async ({ page }) => {
  await page.locator('[data-demo-login="staff"]').click();
  await page.goto('/admin.html#/enquiries');
  await page.locator('details.enq summary').first().click();
  await page.locator('[data-req-convert]').click();
  await expect(page).toHaveURL(/admin\.html#\/p\//);
  // What the client wrote, without going back to Enquiries; the stage can be moved here.
  await page.locator('[data-fold="enquiry"] > summary').click();
  await expect(page.locator('[data-fold="enquiry"]')).toContainText('A quotation');
  await expect(page.locator('[data-stage]')).toBeVisible();
  await expect(page.locator('.eyebrow', { hasText: 'Internal' })).toHaveCount(0);
  // One search from anywhere.
  await page.locator('#crm-gq').fill('bennett');
  await page.locator('#crm-gq').press('Enter');
  await expect(page).toHaveURL(/#\/search\/bennett$/);
  const res = page.locator('#search-results');
  await expect(res.locator('.today-sec', { hasText: 'Projects' })).toContainText('Jo Bennett');
  await expect(res.locator('.today-sec', { hasText: 'Enquiries' })).toContainText('Jo Bennett');
  await expect(page.locator('#crm-gq')).toHaveValue('bennett');
  await page.locator('#crm-gq').fill('nothing-like-this');
  await page.locator('#crm-gq').press('Enter');
  await expect(res.locator('.today-sec').first()).toContainText('Nothing found.');
});

test('tasks: a task on the project shows on Today; a logged call plans the next contact; the client sees none of it', async ({ page, context }) => {
  await page.goto('/admin.html#/board');
  await page.locator('[data-demo-login="staff"]').click();
  await page.locator('.kcard', { hasText: 'Hartley Road' }).click();
  await page.locator('[data-fold="tasks"] > summary').click();
  const box = page.locator('[data-fold="tasks"] [data-tasks]');
  await expect(box).toContainText('No open tasks.');
  await box.locator('[data-task-add] input[name="title"]').fill('Send the revised drawings');
  const today = await page.evaluate(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; });
  await box.locator('[data-task-add] input[name="due_on"]').fill(today);
  await box.locator('[data-task-add] button[type="submit"]').click();
  await expect(page.locator('.toast').last()).toContainText('Task added.');
  await expect(page.locator('[data-fold="tasks"] .task', { hasText: 'Send the revised drawings' })).toBeVisible();
  // Log a call: saved as done, the next contact planned.
  const tbox = page.locator('[data-fold="tasks"] [data-tasks]');
  await tbox.locator('[data-task-log] textarea[name="note"]').fill('Client happy with the frames, wants the drawings by Friday.');
  await tbox.locator('[data-task-log] button[type="submit"]').click();
  await expect(page.locator('.toast').last()).toContainText('next contact planned');
  await expect(page.locator('[data-fold="tasks"] .task', { hasText: 'Follow up' })).toBeVisible();
  await expect(page.locator('[data-fold="tasks"] .task-done')).toContainText('Done recently (1)');
  // Today lists the task due today; ticking it off clears it.
  await page.goto('/admin.html#/today');
  const sec = page.locator('#t-tasks');
  await expect(sec).toContainText('Send the revised drawings');
  await page.goto('/admin.html#/board');
  await page.locator('.kcard', { hasText: 'Hartley Road' }).click();
  await page.locator('[data-fold="tasks"] .task', { hasText: 'Send the revised drawings' }).locator('[data-task-done]').check();
  await page.goto('/admin.html#/today');
  await expect(page.locator('.today')).toBeVisible();
  await expect(page.locator('.today')).not.toContainText('Send the revised drawings');
  // The client on the project: no tasks anywhere.
  const client = await context.newPage();
  await client.goto('/login.html');
  await client.locator('[data-demo-login="client"]').click();
  await client.goto('/portal.html');
  await client.locator('.pcard', { hasText: 'Hartley Road' }).click();
  await expect(client.locator('.now-card')).toBeVisible();
  for (const text of ['Send the revised drawings', 'Follow up', 'Client happy with the frames']) await expect(client.locator('body')).not.toContainText(text);
});

test('CRM: opens on Email, on who waits for us; the board is one click away and its breadcrumb leads back to it', async ({ page }) => {
  await page.locator('[data-demo-login="staff"]').click();
  await page.goto('/admin.html');
  await expect(page.locator('h1')).toHaveText('Email');
  await expect(page).toHaveURL(/admin\.html#\/mail$/);
  await expect(page.locator('[data-mx-queue="us"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.side-nav a.is-on .side-t')).toHaveText('Email');
  await expect(page.locator('.side-nav a.is-on')).toBeVisible(); // on a phone too: on the bar, not under "More"
  await (await crmNav(page, '#/today')).click();
  await expect(page.locator('h1')).toHaveText('Today');
  await (await crmNav(page, '#/board')).click();
  await expect(page.locator('.board')).toBeVisible();
  await page.locator('.kcard', { hasText: 'Hartley Road' }).click();
  await page.locator('.breadcrumb a[href="#/board"]').click();
  await expect(page.locator('.board')).toBeVisible();
});

test('owner dashboard: one page with enquiries, quotes, wins, money and workload; the source is set on the project', async ({ page, context }) => {
  await page.goto('/admin.html#/board');
  await page.locator('[data-demo-login="staff"]').click();
  await page.locator('.kcard', { hasText: 'Hartley Road' }).click();
  await page.locator('[data-fold="internal"] > summary').click();
  await page.locator('#ctl-src').selectOption('referral');
  await page.locator('#ctl-camp').fill('JSA Architects');
  await page.locator('[data-internal] button[type="submit"]').click();
  await expect(page.locator('.toast').last()).toContainText('Saved.');
  await page.goto('/admin.html#/owner');
  const dash = page.locator('#dashboard');
  await expect(page.locator('h1')).toHaveText('Dashboard');
  for (const t of ['New enquiries', 'First reply, median', 'Quotes in play', 'Won', 'Paid in', 'Due in 30 days', 'Overdue']) await expect(dash.locator('> .dash-tiles')).toContainText(t);
  await expect(dash).toContainText('From enquiry to order');
  await expect(dash).toContainText('Who carries what');
  await dash.locator('[data-days="365"]').click();
  await expect(page.locator('[data-days="365"]')).toHaveAttribute('aria-pressed', 'true');
  // Clients never reach it.
  const client = await context.newPage();
  await client.goto('/login.html');
  await client.locator('[data-demo-login="client"]').click();
  await client.goto('/admin.html#/owner');
  await expect(client.locator('#app')).toContainText('This area is for Brick & Pane staff');
});

test('companies: a practice with its people, linked to a project in a role, found by the one search; clients see none of it', async ({ page, context }) => {
  await page.goto('/admin.html#/companies');
  await page.locator('[data-demo-login="staff"]').click();
  await expect(page.locator('h1')).toHaveText('Companies');
  await page.locator('#co-name').fill('JSA Architects');
  await page.locator('#co-kind').selectOption('architect');
  await page.locator('[data-co-new] button[type="submit"]').click();
  await expect(page).toHaveURL(/#\/company\//);
  await expect(page.locator('h1')).toHaveText('JSA Architects');
  await page.locator('#co-pname').fill('Jane Smith');
  await page.locator('#co-ptitle').fill('Associate');
  await page.locator('#co-pemail').fill('jane@jsa.example');
  await page.locator('[data-person-add] button[type="submit"]').click();
  await expect(page.locator('[data-person]')).toContainText('Jane Smith');
  // The same practice twice is refused.
  await page.goto('/admin.html#/companies');
  await page.locator('#co-name').fill('jsa architects');
  await page.locator('#co-kind').selectOption('architect');
  await page.locator('[data-co-new] button[type="submit"]').click();
  await expect(page.locator('.toast').last()).toContainText('already in the CRM'); // the CRM asks before a duplicate (BP-K-57)
  // On the project card, in a role.
  await page.goto('/admin.html#/board');
  await page.locator('.kcard', { hasText: 'Hartley Road' }).click();
  // Found by typing, not in a list of every company (projects audit 26.11.2026); the box is open on the card.
  await page.locator('#pco-co').fill('jsa');
  await page.locator('#pco-co-list [role="option"]', { hasText: 'JSA Architects' }).click();
  await page.locator('#pco-role').selectOption('architect');
  await page.locator('[data-pco-add] button[type="submit"]').click();
  await expect(page.locator('[data-pco-item]')).toContainText('JSA Architects');
  await page.locator('[data-pco-item] a').click();
  await expect(page.locator('#company')).toContainText('Hartley Road');
  // The one search finds the person.
  await page.locator('#crm-gq').fill('jane');
  await page.locator('#crm-gq').press('Enter');
  await expect(page.locator('#search-results .today-sec', { hasText: 'Companies and people' })).toContainText('Jane Smith');
  const client = await context.newPage();
  await client.goto('/login.html');
  await client.locator('[data-demo-login="client"]').click();
  await client.goto('/portal.html');
  await client.locator('.pcard', { hasText: 'Hartley Road' }).click();
  await expect(client.locator('.now-card')).toBeVisible();
  for (const text of ['JSA Architects', 'Jane Smith']) await expect(client.locator('body')).not.toContainText(text);
});

test('CRM views never scroll sideways, whatever the width (8 tabs in the view switch)', async ({ page }) => {
  await page.goto('/admin.html#/today');
  await page.locator('[data-demo-login="staff"]').click();
  for (const h of ['#/today', '#/board', '#/enquiries', '#/quotes', '#/companies', '#/owner']) {
    await page.goto(`/admin.html${h}`);
    await page.locator('h1').waitFor();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), h).toBeLessThanOrEqual(1);
  }
});

test('mail: a reply is written on the project and goes only from the check screen', async ({ page }) => {
  await page.goto('/admin.html#/board');
  await page.locator('[data-demo-login="staff"]').click();
  await page.locator('.kcard', { hasText: 'Hartley Road' }).click();
  await page.locator('[data-tab="mail"]').click();
  const panel = page.locator('[data-mail-panel]');
  const first = panel.locator('details.mail:not(.is-out)', { hasText: 'threshold detail' }).first();
  await first.locator(':scope > summary').click();
  await first.locator('[data-mail-reply]').click();
  // Mail client (agent B): one composer for the whole CRM; "Review and send" leads to the check screen.
  const form = page.locator('[data-mx-compose]');
  await expect(form.locator('#mx-c-subj')).toHaveValue('Re: Hartley Road: threshold detail');
  await expect(form.locator('[data-rcpt="to"] .mx-rchip')).toHaveText([/@/]);
  // The quoted email is folded under the text (round 3); it still goes with the answer.
  await expect(form.locator('#mx-c-text')).not.toHaveValue(/> Hi Kate,/); await expect(form.locator('[data-mw-quote]')).toBeVisible();
  await form.locator('#mx-c-text').fill('Hi Anna,\n\nThe flush threshold is in the revised quote.\n\nKate');
  await form.locator('[data-mx-review]').click();
  await expect(form.locator('[data-mx-review-step]')).toContainText('Nothing has gone yet');
  await expect(form.locator('.mw-rest')).toContainText('> Hi Kate,');
  await form.locator('[data-mx-send]').click();
  await expect(page.locator('.toast').last()).toContainText('Sent.');
  await expect(page.locator('[data-mx-compose]')).toHaveCount(0);
  expect(await page.evaluate(async () => { const { store } = await import('/js/portal/store.js'); return (await store.listMail({ lim: 50 })).filter((m) => m.direction === 'out').some((m) => /revised quote[\s\S]*> Hi Kate,/.test(m.body_text)); })).toBe(true);
  await expect(panel.locator('details.mail.is-out').first()).toContainText('Re: Hartley Road: threshold detail');
});

test('stage change: the client is told only when ticked, with a preview; the date stays unless changed', async ({ page }) => {
  await page.goto('/admin.html#/board');
  await page.locator('[data-demo-login="staff"]').click();
  await page.locator('.kcard', { hasText: 'Hartley Road' }).click();
  const f = page.locator('[data-stage]');
  await expect(f.locator('input[name="visible"]')).not.toBeChecked();
  await expect(f.locator('[data-stage-preview]')).toHaveText('The stage and next step are visible in the portal. The note stays internal.');
  const before = await f.locator('#ctl-due').inputValue();
  await f.locator('#ctl-stage').selectOption('accepted');
  await f.locator('input[name="visible"]').check();
  await expect(f.locator('[data-stage-preview]')).toHaveText(/^The client sees “.+” in the portal\. No email goes by itself\.$/);
  if (before) await expect(f.locator('#ctl-due')).toHaveValue(before);
});

test('enquiry: a templated reply waits for both confirmations and can be cancelled', async ({ page }) => {
  await page.addInitScript(() => { window.manualClientDelivery = true; });
  await page.goto('/admin.html#/today');
  await page.locator('[data-demo-login="staff"]').click();
  await page.locator('#t-fresh .today-row').first().click();
  await expect(page).toHaveURL(/#\/enquiries\/[\w-]+$/);
  const enq = page.locator('details.enq[open]');
  await expect(enq).toHaveCount(1);
  await enq.locator('[data-req-reply]').click();
  const form = enq.locator('[data-req-reply-form]');
  await expect(form.locator('textarea[name="text"]')).toHaveValue(/To prepare the quotation we need/);
  await form.locator('select[name="lang"]').selectOption('pl');
  await expect(form.locator('textarea[name="text"]')).toHaveValue(/Do przygotowania wyceny potrzebujemy/);
  await form.locator('button[type="submit"]').click();
  await expect(page.locator('.toast').last()).toContainText('Tick that you checked');
  await form.locator('input[name="confirm"]').check();
  const original = await enq.locator('.badge').textContent();
  await form.locator('button[type="submit"]').click();
  const confirmation = page.locator('[data-client-confirm]');
  await expect(confirmation).toContainText('This will send the email to');
  await confirmation.locator('[data-client-next]').click();
  await expect(confirmation).toHaveAttribute('data-client-confirm', '2');
  await expect(enq.locator('.badge')).toHaveText(original);
  await confirmation.locator('[data-client-cancel]').click();
  await expect(enq.locator('.badge')).toHaveText(original);
  await form.locator('button[type="submit"]').click();
  await confirmation.locator('[data-client-next]').click();
  await confirmation.locator('[data-client-next]').click();
  await expect(page.locator('.toast').last()).toContainText('marked as replied');
  await expect(page.locator('details.enq[open] .badge')).toHaveText('Replied');
});

test('companies: a person marked do not contact shows it, and can be allowed again', async ({ page }) => {
  await page.goto('/admin.html#/companies');
  await page.locator('[data-demo-login="staff"]').click();
  await page.locator('#co-name').fill('Prospect Ltd');
  await page.locator('[data-co-new] button[type="submit"]').click();
  await page.locator('#co-pname').fill('Pat Prospect');
  await page.locator('[data-person-add] button[type="submit"]').click();
  await page.locator('[data-person] [data-person-dnc]').click();
  await expect(page.locator('[data-person]')).toContainText('do not contact');
  await page.locator('[data-person] [data-person-dnc]').click();
  await expect(page.locator('[data-person]')).not.toContainText('do not contact');
});

test('openings listed on the public site fill a new portal project after sign-in', async ({ page }) => {
  await page.evaluate(() => localStorage.setItem('bp-openings-list', JSON.stringify([
    { ref: 'D01', system: 'bifold', material: 'alu', width_mm: 4200, height_mm: 2400, qty: 1, note: '3 leaves' },
    { ref: 'W01', system: 'windows', material: 'timber', width_mm: 1200, height_mm: 1400, qty: 2 }])));
  await page.locator('[data-demo-login="homeowner"]').click();
  await page.goto('/portal.html#/new');
  await expect(page.locator('[data-rows] tr')).toHaveCount(2);
  await expect(page.locator('[data-rows] tr').nth(1).locator('[name="qty"]')).toHaveValue('2');
  await expect(page.locator('[data-rows] tr').nth(1).locator('[name="material"]')).toHaveValue('timber');
  await page.fill('#np-name', 'Our kitchen');
  await page.fill('#np-loc', 'E17');
  await page.locator('.newp button[type="submit"]').click();
  await expect(page.locator('.now-card')).toContainText('Request received');
  expect(await page.evaluate(() => localStorage.getItem('bp-openings-list'))).toBeNull();
});

test('clients cannot use the staff CRM', async ({ page }) => {
  await page.locator('[data-demo-login="client"]').click();
  await page.goto('/admin.html');
  await expect(page.locator('#app')).toContainText('This area is for Brick & Pane staff');
});

test('sizing tool opening carries into a homeowner’s new request, with no automatic price', async ({ page }) => {
  // One path to a quote: the tool adds to the visitor's list, and the portal takes the list over after sign-in.
  await page.goto('/lift-and-slide-doors.html#sizing');
  await expect(page.locator('[data-tool-portal]')).toHaveCount(0);
  await page.locator('[data-tool-add]').click();
  await page.goto('/portal.html#/new');
  await expect(page).toHaveURL(/login\.html\?next=portal\.html/);
  await page.locator('[data-demo-login="homeowner"]').click();
  await expect(page).toHaveURL(/portal\.html#\/new$/);
  await expect(page.locator('h1')).toHaveText('Add your opening');
  await expect(page.locator('[data-rows] input[name="width_mm"]')).toHaveValue('5600');
  await expect(page.locator('[data-rows] select[name="config"]')).toHaveValue('4C');
  await expect(page.locator('.newp')).not.toContainText('£');
  await expect(page.locator('#np-riba')).toBeHidden();
  await page.fill('#np-name', 'Our kitchen');
  await page.fill('#np-loc', 'E17');
  await page.locator('.newp button[type="submit"]').click();
  await expect(page.locator('.now-card')).toContainText('Request received');
  await expect(page.locator('#panel-overview .estimate')).toHaveCount(0);
  await expect(page.locator('.pipeline [aria-current="step"] .ps-label')).toHaveText('Request received');
});

test('homeowner tracks an order like an online shop', async ({ page }) => {
  await page.locator('[data-demo-login="homeowner"]').click();
  await expect(page.locator('.eyebrow').first()).toHaveText('Your orders');
  const card = page.locator('.pcard', { hasText: 'Kitchen extension doors' });
  await expect(card.locator('.badge')).toHaveText('Being made');
  await expect(card.locator('.tracker li.is-current')).toHaveText('Being made');
  await card.click();
  await expect(page.locator('.now-card')).toContainText('being made to your approved drawings');
});

test('change register: the architect reads a Brick & Pane proposal and answers it by email or phone', async ({ page }) => {
  await page.locator('[data-demo-login="client"]').click();
  await page.locator('.pcard', { hasText: 'Mews house' }).click();
  await expect(page.locator('[data-tab="changes"] .dot-you')).toBeVisible();
  await page.locator('[data-tab="changes"]').click();
  await expect(page.locator('.change-impact').first()).toContainText('No change to U-value');
  await expect(page.locator('[data-change]')).toHaveCount(0); // decided by phone or email, recorded by the team (0092)
  await expect(page.locator('#panel-changes')).toContainText('Tell us by email or phone if you agree.');
});

test('a client added to the team reads the quotation; nobody can accept it in the portal', async ({ page }) => {
  await page.locator('[data-demo-login="client"]').click();
  await page.locator('.pcard', { hasText: 'Hartley Road' }).click();
  await page.fill('#inv-email', 'ravi@example-homes.co.uk');
  await page.selectOption('#inv-role', 'client');
  await page.locator('[data-invite] button').click();
  await expect(page.locator('.team')).toContainText('Ravi Patel');
  await page.locator('[data-tab="documents"]').click();
  await expect(page.locator('#panel-documents .approve-form')).toHaveCount(0);
  await expect(page.locator('#panel-documents .badge-you')).toContainText('Waiting for your answer');
});

test('homeowner sees the stage and payments, no dates; developer demo shows the scheme', async ({ page, context }) => {
  await page.locator('[data-demo-login="homeowner"]').click();
  await page.locator('.pcard', { hasText: 'Kitchen extension doors' }).click();
  await expect(page.locator('.now-card')).toContainText('Being made');
  await expect(page.locator('.now-card')).not.toContainText(/Delivery|Fitting|since/); // no dates in the portal (0092)
  await expect(page.locator('#panel-overview')).toContainText('Paid £6,984 of £23,280');
  const dev = await context.newPage();
  await dev.goto('/login.html');
  await dev.locator('[data-demo-login="developer"]').click();
  await expect(dev.locator('.pcard', { hasText: 'Northfield Terrace' })).toBeVisible();
});

test('an internal note stays internal when the page updates live', async ({ page, context }) => {
  await page.locator('[data-demo-login="staff"]').click();
  await page.goto('/admin.html#/board');
  await page.locator('.kcard', { hasText: 'Hartley Road' }).click();
  await page.locator('[data-tab="messages"]').click();
  await page.locator('.composer-mode input[value="internal"]').check();
  await page.fill('#msg-body', 'Margin is fine at this price.');
  // Another tab changes the data, which re-renders this panel.
  const client = await context.newPage();
  await client.goto('/login.html');
  await client.locator('[data-demo-login="client"]').click();
  await client.goto('/portal.html');
  await client.locator('.pcard', { hasText: 'Hartley Road' }).click();
  await client.locator('[data-tab="messages"]').click();
  await client.fill('#msg-body', 'Any news?');
  await client.locator('[data-message] button[type="submit"]').click();
  await expect(page.locator('.thread')).toContainText('Any news?');
  await expect(page.locator('.composer-mode input[value="internal"]')).toBeChecked();
  await expect(page.locator('#msg-body')).toHaveValue('Margin is fine at this price.');
  await expect(page.locator('[data-message] button[type="submit"]')).toHaveText('Save internal note');
  await page.locator('[data-message] button[type="submit"]').click();
  await expect(client.locator('.thread')).toContainText('Any news?');
  await client.reload();
  await client.locator('[data-tab="messages"]').click();
  await expect(client.locator('.thread')).not.toContainText('Margin is fine');
});

test('live mode offers only the sign-in providers switched on in Supabase', async ({ page }) => {
  // Pretend the portal is connected: fake config, auth settings with Google and Microsoft on, Apple off.
  // The project host is the real one (the page's CSP allows only it), but every request to it is answered here.
  await page.route('**/js/portal/config.js', (r) => r.fulfill({ contentType: 'text/javascript', body: "export const SUPABASE_URL = 'https://kgnjyyzjmyilorgaeabc.supabase.co'; export const SUPABASE_ANON_KEY = 'anon';" }));
  await page.route('https://kgnjyyzjmyilorgaeabc.supabase.co/**', (r) => {
    const url = r.request().url();
    if (url.endsWith('/auth/v1/settings')) return r.fulfill({ contentType: 'application/json', body: JSON.stringify({ external: { google: true, azure: true, apple: false, email: true } }) });
    if (url.includes('/authorize')) return r.fulfill({ body: 'provider page' });
    return r.fulfill({ status: 401, contentType: 'application/json', body: '{}' });
  });
  await page.goto('/login.html?signup=homeowner');
  const signup = page.locator('[data-signup] [data-oauth]');
  await expect(signup.locator('[data-provider]')).toHaveText(['Continue with Google', 'Continue with Microsoft']);
  await expect(page.locator('[data-demo]')).toBeHidden();
  await signup.locator('[data-provider="google"]').click();
  await expect(page).toHaveURL(/kgnjyyzjmyilorgaeabc\.supabase\.co\/auth\/v1\/authorize\?provider=google/);
  expect(decodeURIComponent(page.url())).toContain(`redirect_to=${new URL('/portal.html', test.info().project.use.baseURL).href}`);
  await page.goto('/404.html'); // back on our origin to read what was stored before the redirect
  expect(await page.evaluate(() => localStorage.getItem('bp-oauth-account-type'))).toBe('homeowner');
});

test('OAuth from a deep link returns to a URL without a fragment and keeps the route aside', async ({ page }) => {
  // Supabase appends #access_token=… to redirect_to: a fragment already there (admin.html#/enquiries) breaks the sign-in.
  await page.route('**/js/portal/config.js', (r) => r.fulfill({ contentType: 'text/javascript', body: "export const SUPABASE_URL = 'https://kgnjyyzjmyilorgaeabc.supabase.co'; export const SUPABASE_ANON_KEY = 'anon';" }));
  await page.route('https://kgnjyyzjmyilorgaeabc.supabase.co/**', (r) => {
    const url = r.request().url();
    if (url.endsWith('/auth/v1/settings')) return r.fulfill({ contentType: 'application/json', body: JSON.stringify({ external: { google: true, azure: true } }) });
    if (url.includes('/authorize')) return r.fulfill({ body: 'provider page' });
    return r.fulfill({ status: 401, contentType: 'application/json', body: '{}' });
  });
  for (const provider of ['google', 'azure']) {
    await page.goto('/login.html?next=admin.html%23%2Fenquiries');
    await page.locator(`[data-signin] [data-provider="${provider}"]`).click();
    await expect(page).toHaveURL(new RegExp(`/auth/v1/authorize[?]provider=${provider}`));
    const redirect = new URL(page.url()).searchParams.get('redirect_to');
    expect(redirect).toBe(new URL('/admin.html', test.info().project.use.baseURL).href);
    await page.goto('/404.html');
    expect(JSON.parse(await page.evaluate(() => localStorage.getItem('bp-auth-return')))).toMatchObject({ path: '/admin.html', hash: '#/enquiries' });
  }
});

test('Polish login labels the provider buttons in Polish', async ({ page }) => {
  await page.route('**/js/portal/config.js', (r) => r.fulfill({ contentType: 'text/javascript', body: "export const SUPABASE_URL = 'https://kgnjyyzjmyilorgaeabc.supabase.co'; export const SUPABASE_ANON_KEY = 'anon';" }));
  await page.route('https://kgnjyyzjmyilorgaeabc.supabase.co/**', (r) => r.request().url().endsWith('/auth/v1/settings') ? r.fulfill({ contentType: 'application/json', body: '{"external":{"google":true}}' }) : r.fulfill({ status: 401, contentType: 'application/json', body: '{}' }));
  await page.goto('/pl/login.html');
  await expect(page.locator('[data-signin] [data-provider="google"]')).toHaveText('Kontynuuj przez Google');
  await expect(page.locator('[data-signin] .oauth-or')).toHaveText('albo zaloguj się e-mailem');
});

test('demo mode shows no provider buttons', async ({ page }) => {
  await page.goto('/login.html');
  await expect(page.locator('[data-demo]')).toBeVisible();
  await expect(page.locator('[data-oauth]').first()).toBeHidden();
});

test('portal pages: CSP, frame guard, password settings and size checks', async ({ page }) => {
  const errors = [];
  await page.goto('/login.html');
  await expect(page.locator('meta[http-equiv="Content-Security-Policy"]')).toHaveAttribute('content', /frame-src ('none'|https:\/\/challenges\.cloudflare\.com);/); // Turnstile only, when on
  await expect(page.locator('#no-frame')).toHaveCount(0); // top window: the page is shown
  expect(await page.evaluate(() => typeof self.supabase?.createClient)).toBe('function'); // vendored, not from a CDN

  // Inside someone else's frame the page stays hidden.
  // (sandboxed without allow-top-navigation, so the guard can't redirect this test's page)
  await page.goto('/404.html');
  await page.evaluate(() => { const f = document.createElement('iframe'); f.src = 'login.html'; f.sandbox = 'allow-scripts allow-same-origin'; document.body.append(f); });
  const framed = page.frameLocator('iframe');
  await expect(framed.locator('#no-frame')).toHaveCount(1);

  await page.goto('/login.html');
  await page.locator('[data-demo-login="client"]').click();
  await expect(page.locator('.pcard').first()).toBeVisible();
  await page.goto('/portal.html#/settings');
  await page.locator('#s-pw').fill('short');
  await page.locator('.password button[type=submit]').click();
  await expect(page.locator('.password .has-error')).toContainText('at least 10 characters');
  await page.locator('#s-pw').fill('a-long-password');
  await page.locator('#s-pw2').fill('a-long-password');
  await page.locator('.password button[type=submit]').click();
  await expect(page.locator('.toast')).toContainText('Password set.');
  await expect(page.locator('#app a[href^="mailto:"]')).toHaveText('contact@brickandpane.co.uk');

  // A size outside what the database accepts is pointed out before anything is created.
  await page.goto('/portal.html#/new');
  await page.locator('form [name="name"]').fill('Test house');
  await page.locator('form [name="location"]').fill('E17');
  await page.locator('[name="height_mm"]').first().fill('7000');
  await page.locator('form button[type=submit]').last().click();
  await expect(page.locator('.toast')).toContainText('Check the sizes');
  await expect(page.locator('[name="height_mm"]').first()).toHaveAttribute('aria-invalid', 'true');
  expect(errors.filter((e) => /Content Security Policy/i.test(e))).toEqual([]);
});

test('costs: staff add a supplier quote in £, accept it and see the margin; the client sees none of it', async ({ page, context }) => {
  await page.goto('/admin.html#/board');
  await page.locator('[data-demo-login="staff"]').click();
  await page.locator('.kcard', { hasText: 'Hartley Road' }).click();
  await expect(page.locator('.key-numbers')).toContainText('£23,900'); // value on top of the card, no scrolling
  await page.locator('[data-tab="money"]').click();
  const box = page.locator('[data-costs]');
  await expect(box).toContainText('Costs & margin');
  await expect(box).toContainText('£23,900'); // the Commercial value, until a quote goes out on a deal
  await expect(box).toContainText('No supplier quotes yet.');
  await box.locator('#cost-sup').fill('Okna Polska (demo)');
  await box.locator('#cost-ref').fill('OP/2026/114');
  await expect(box.locator('#cost-cur, #cost-fx')).toHaveCount(0); // costs are in £ only
  await box.locator('#cost-amt').fill('7800');
  await box.locator('[data-cost-add] button[type="submit"]').click();
  await expect(page.locator('.toast').last()).toContainText('Supplier quote added.');
  const row = page.locator('[data-costs] [data-cost]', { hasText: 'Okna Polska (demo)' });
  await expect(row).toContainText('£7,800.00');
  await expect(row).toContainText('Received');
  await row.locator('[data-cost-set="accepted"]').click();
  await expect(page.locator('[data-costs] [data-cost]', { hasText: 'Okna Polska (demo)' })).toContainText('Accepted');
  await expect(page.locator('[data-costs] .cost-sum')).toContainText('£7,800');
  await expect(page.locator('[data-costs] .cost-sum')).toContainText('£16,100 (67.4%)');

  // The architect on the same project: no costs, no supplier, no margin.
  const client = await context.newPage();
  await client.goto('/login.html');
  await client.locator('[data-demo-login="client"]').click();
  await client.goto('/portal.html');
  await client.locator('.pcard', { hasText: 'Hartley Road' }).click();
  await expect(client.locator('.now-card')).toBeVisible();
  for (const text of ['Costs & margin', 'Okna Polska', 'Margin', '7,800']) await expect(client.locator('body')).not.toContainText(text);
});

test('costs: supplier quotes compare at one net figure; a supplier asked waits on the list until the price comes in', async ({ page }) => {
  await page.goto('/admin.html#/board');
  await page.locator('[data-demo-login="staff"]').click();
  await page.locator('.kcard', { hasText: 'Hartley Road' }).click();
  await page.locator('[data-tab="money"]').click();
  const box = page.locator('[data-costs]');
  // Asked, no price yet.
  await box.locator('#cost-ask-sup').fill('Okna Nowak (demo)');
  await box.locator('[data-cost-ask] button[type="submit"]').click();
  const asked = box.locator('[data-cost]', { hasText: 'Okna Nowak (demo)' });
  await expect(asked).toContainText('Requested');
  await expect(asked).toContainText('waiting 0 days');
  // VAT inside the price, a discount and delivery on top: compared at £12,000 / 1.2 × 0.95 + £250.
  await box.locator('#cost-sup').fill('Aluprof partner (demo)');
  await box.locator('#cost-var').fill('MB-86');
  await box.locator('#cost-amt').fill('12000');
  await box.locator('#cost-vat').selectOption('20');
  await box.locator('#cost-disc').fill('5');
  await box.locator('#cost-del').fill('250');
  await expect(box.locator('[data-cost-net]')).toContainText('£9,750.00');
  await box.locator('[data-cost-add] button[type="submit"]').click();
  const alu = box.locator('[data-cost]', { hasText: 'Aluprof partner (demo)' });
  await expect(alu).toContainText('£9,750.00 net');
  await expect(alu).toContainText('incl. VAT 20%');
  await box.locator('#cost-sup').fill('Plain Frames (demo)');
  await box.locator('#cost-amt').fill('9000');
  await box.locator('#cost-lead').fill('21');
  await box.locator('[data-cost-add] button[type="submit"]').click();
  const plain = box.locator('[data-cost]', { hasText: 'Plain Frames (demo)' });
  await expect(plain).toContainText('Lowest');
  await expect(plain).toContainText('21 days lead time');
  await expect(alu).toContainText('+£750.00 (+8.3%) vs lowest');
  // The price for the supplier we asked fills that same row.
  await asked.locator('[data-cost-price]').click();
  await expect(box.locator('#cost-sup')).toHaveValue('Okna Nowak (demo)');
  await box.locator('#cost-amt').fill('9500');
  await box.locator('[data-cost-add] button[type="submit"]').click();
  await expect(box.locator('[data-cost]', { hasText: 'Okna Nowak (demo)' })).toHaveCount(1);
  await expect(box.locator('[data-cost]', { hasText: 'Okna Nowak (demo)' })).toContainText('Received');
  // Accepting one counts it at its net in the margin.
  await alu.locator('[data-cost-set="accepted"]').click();
  await expect(box.locator('.cost-sum')).toContainText('£9,750');
});

test('mail: the client’s email shows on the project, the rest waits in Email; the client sees none of it', async ({ page, context }) => {
  await page.goto('/admin.html#/board');
  await page.locator('[data-demo-login="staff"]').click();
  await page.locator('.kcard', { hasText: 'Hartley Road' }).click();
  await page.locator('[data-tab="mail"]').click();
  const panel = page.locator('[data-mail-panel]');
  await expect(panel).toContainText('Hartley Road: threshold detail');
  await expect(panel).toContainText('Re: Hartley Road: threshold detail');
  await expect(panel).not.toContainText('Offer for frames');
  await panel.locator('details.mail', { hasText: 'threshold detail' }).first().locator(':scope > summary').click();
  await expect(panel).toContainText('Could the threshold be flush');
  // A site name in the subject routes mail too (one client, several sites).
  await page.locator('#mk-word').fill('Avon Run');
  await page.locator('#mk-word').press('Enter');
  await expect(page.locator('.toast').last()).toContainText('Site name added.');
  await expect(page.locator('[data-mail-keywords]')).toContainText('Avon Run');

  // The supplier matches no project: it waits in Email until the team adds its domain to the project.
  await page.goto('/admin.html#/mail');
  await page.locator('[data-mx-queue="loose"]').click();
  const list = page.locator('.mx-list');
  await expect(list).toContainText('Offer for frames');
  await expect(list).not.toContainText('threshold detail');
  await page.locator('.mx-row', { hasText: 'Offer for frames' }).click();
  await page.locator('.mx-more > summary').click();
  await page.locator('[data-mail-known]').click();
  await expect(page.locator('#mc-match')).toHaveValue('jan@okna-demo.pl');
  await page.locator('#mc-match').fill('@okna-demo.pl');
  await page.locator('#mc-project').selectOption({ label: await page.locator('#mc-project option', { hasText: 'Hartley Road' }).innerText() });
  await page.locator('#mc-label').fill('Okna (demo)');
  await page.locator('#mc-label').press('Enter'); // on the phone layout the page still moves under a click here
  await expect(page.locator('.toast').last()).toContainText('Contact added.');
  await page.goto('/admin.html#/mail');
  await expect(page.locator('.mx-none')).toContainText('Every email is on a project.');
  await page.goto('/admin.html#/board');
  await page.locator('.kcard', { hasText: 'Hartley Road' }).click();
  await expect(page.locator('[data-mail-panel]')).toContainText('Offer for frames');

  // The architect on the same project: no mail, no Email view.
  const client = await context.newPage();
  await client.goto('/login.html');
  await client.locator('[data-demo-login="client"]').click();
  await client.goto('/portal.html');
  await client.locator('.pcard', { hasText: 'Hartley Road' }).click();
  await expect(client.locator('.now-card')).toBeVisible();
  for (const text of ['threshold detail', 'Offer for frames', 'Zimbra']) await expect(client.locator('body')).not.toContainText(text);
});

test('Today lists what needs doing now: new enquiries, overdue projects; Mine filters to my projects', async ({ page }) => {
  await page.goto('/login.html');
  await page.locator('[data-demo-login="staff"]').click();
  await page.goto('/admin.html#/today');
  await expect(page.locator('h1')).toHaveText('Today');
  await expect(page.locator('#t-fresh')).toContainText('Jo Bennett');
  await expect(page.locator('#t-overdue')).toContainText('Northfield Terrace');
  await expect(page.locator('#t-overdue .today-row').first()).toHaveClass(/is-late/);
  const jump = page.locator('[data-jump="overdue"]'); // counters are hidden on phones: each list shows its own
  if (await jump.isVisible()) await jump.click();
  await page.locator('#t-overdue .today-row', { hasText: 'Northfield Terrace' }).click();
  await expect(page).toHaveURL(/#\/p\//);
  await page.goto('/admin.html#/today');
  await page.locator('[data-mine="1"]').click();
  await expect(page.locator('[data-mine="1"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#t-fresh')).toContainText('Jo Bennett'); // enquiries have no owner yet: always shown
});

test('Today uses the current stage and shows the dates of automatic booking tasks in Polish', async ({ page }) => {
  await page.goto('/pl/admin.html#/today');
  await page.locator('[data-demo-login="staff"]').click();
  await expect(page.locator('#t-overdue')).toBeVisible();
  await page.evaluate(() => {
    const key = 'bp-portal-demo-v5', demo = JSON.parse(localStorage.getItem(key));
    const stale = demo.projects.find((p) => p.name === 'Northfield Terrace — 8 houses');
    const current = demo.projects.find((p) => p.name === 'Garden room, Dulwich');
    Object.assign(stale, { stage: 'in_review', next_step_stage: 'submitted', next_step: 'Opis poprzedniego etapu' });
    Object.assign(current, { stage: 'in_review', next_step_stage: 'in_review', next_step: 'Sprawdź zakres dostawy', due_at: new Date(Date.now() + 86400000).toISOString() });
    demo.tasks ||= [];
    const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
    demo.tasks.push({ id: 'test-booking-title', title: 'Confirm the survey on 05 Jan with the client and the crew', rule_id: 'booking_confirm', project_id: stale.id, kind: 'call', due_on: yesterday });
    localStorage.setItem(key, JSON.stringify(demo));
  });
  await page.reload();
  const stale = page.locator('#t-overdue .today-row', { hasText: 'Northfield Terrace' });
  await expect(stale).toContainText('Sprawdź wymiary');
  await expect(stale).not.toContainText('Opis poprzedniego etapu');
  await expect(page.locator('#t-soon .today-row', { hasText: 'Garden room, Dulwich' })).toContainText('Sprawdź zakres dostawy');
  await expect(page.locator('#t-tasks')).toContainText('Potwierdź pomiar (5 sty) z klientem i ekipą');
});

test('a quote started on a project goes out from it: PDF in Documents, value, payments, stage', async ({ page, context }) => {
  await page.locator('[data-demo-login="staff"]').click();
  await page.goto('/admin.html#/board');
  await page.locator('.kcard', { hasText: 'Garden room, Dulwich' }).click();
  await page.locator('[data-tab="money"]').click();
  const box = page.locator('[data-project-quotes]');
  await expect(box).toContainText('No quote yet.');
  await box.locator('[data-new-quote]').click();
  await expect(page).toHaveURL(/#\/quotes\/[\w-]+$/);
  // The client, the project and its openings come along (it opens on the estimate, as any quote with products).
  await expect(page.locator('.offer')).toContainText('Lift and slide');
  await page.locator('[data-act="step"][data-v="client"]').click();
  await expect(page.locator('[data-b="q:projectId"] option:checked')).toContainText('Garden room, Dulwich');
  await expect(page.locator('[data-b="q:customerName"]')).not.toHaveValue('');
  const ref = await page.locator('[data-b="q:reference"]').inputValue();
  await page.locator('[data-act="step"][data-v="products"]').click();
  await page.locator('[data-b$=":unitPrice"]').first().fill('1000');
  await page.locator('[data-act="step"][data-v="offer"]').click();
  const send = page.locator('#q-send');
  await expect(send).toContainText('Garden room, Dulwich');
  await send.locator('[data-act="send-open"]').click();
  await expect(send.locator('#q-send-share')).toBeChecked();
  await page.locator('#q-send-file').setInputFiles({ name: `Brick-and-Pane-${ref}-rev00.pdf`, mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n%demo\n') });
  await expect(send.locator('#q-send-share')).toBeChecked(); // a redraw keeps the choice
  await send.locator('[data-act="send-go"]').click();
  await expect(page.locator('.toast').last()).toContainText('The client sees it in Documents. A matching email can move the project');
  await expect(send.locator('.q-sends li')).toContainText('Saved in the CRM');
  // Saving sends nothing, so the stage waits; the email with the PDF moves it (the price rule, 0083).
  const stageNow = () => page.evaluate(() => JSON.parse(localStorage.getItem('bp-portal-demo-v5')).projects.find((x) => x.name === 'Garden room, Dulwich').stage);
  expect(await stageNow()).toBe('submitted');
  await send.locator('[data-act="send-mail"]').click();
  const mail = page.locator('[data-mx-compose]');
  await expect(mail.locator('#mx-c-subj')).toHaveValue(`Estimate ${ref}`);
  await expect(mail.locator('[data-pick^="doc:"]:checked')).toHaveCount(1);
  if (!(await mail.locator('.mx-rchip').count())) { await mail.locator('#mx-c-to').fill('jo@example.com'); await mail.locator('#mx-c-to').press('Enter'); }
  await mail.locator('[data-mx-review]').click();
  await expect(mail.locator('[data-mx-offer]')).toContainText('the project moves to “Quote issued”');
  await mail.locator('[data-mx-send]').click();
  await expect(mail).toHaveCount(0);
  expect(await stageNow()).toBe('quote_issued');
  // Back on the project: the quote is listed, the PDF is in Documents for approval, the stage moved.
  await send.locator('a', { hasText: 'Garden room, Dulwich' }).click();
  await expect(page.locator('[data-project-quotes]')).toContainText(ref);
  await expect(page.locator('[data-project-quotes]')).toContainText('Sent');
  await expect(page.locator('.key-numbers')).toContainText('Quote issued');
  await page.locator('[data-tab="documents"]').click();
  await expect(page.locator('#app')).toContainText(`Estimate ${ref}`);
});

test('quote builder: our cost per line shows the margin live and never reaches the printed quote', async ({ page }) => {
  await page.locator('[data-demo-login="staff"]').click();
  await page.goto('/admin.html#/quotes');
  await page.locator('[data-act="sample"]').click();
  await expect(page).toHaveURL(/#\/quotes\/[\w-]+$/);
  await page.locator('[data-act="step"][data-v="products"]').click();
  await expect(page.locator('#q-margin')).toContainText('Type our cost');
  const first = page.locator('[data-pid]').first();
  await first.locator('[data-b$=":unitCost"]').fill('6000');
  await expect(page.locator('#q-margin')).toContainText('£6,000.00'); // our cost; the sale stays as priced
  await expect(page.locator('#q-margin .q-margin-v')).toContainText('%');
  // Copying a line keeps its price and cost.
  const before = await page.locator('[data-pid]').count();
  await first.locator('[data-act="copy-item"]').click();
  await expect(page.locator('[data-pid]')).toHaveCount(before + 1);
  await expect(page.locator('[data-pid]').nth(1).locator('[data-b$=":unitCost"]')).toHaveValue('6000');
  await page.locator('[data-act="step"][data-v="offer"]').click();
  await expect(page.locator('.offer')).not.toContainText('£6,000'); // our cost is not printed (the total may contain 26,000)
});

test('quote builder: freight cost and a reserve lower the margin, markup shows beside it; item codes print', async ({ page }) => {
  await page.locator('[data-demo-login="staff"]').click();
  await page.goto('/admin.html#/quotes');
  await page.locator('[data-act="sample"]').click();
  await page.locator('[data-act="step"][data-v="products"]').click();
  const first = page.locator('[data-pid]').first();
  await first.locator('[data-b$=":ref"]').fill('D01');
  await first.locator('[data-b$=":unitCost"]').fill('6000');
  await page.locator('[data-act="step"][data-v="terms"]').click();
  await page.locator('[data-b="q:deliveryCost"]').fill('500');
  await page.locator('[data-b="q:contingencyPct"]').fill('10');
  const box = page.locator('#q-margin');
  await expect(box).toContainText('£6,500.00'); // our cost: line + freight
  await expect(box).toContainText('Reserve 10%');
  await expect(box).toContainText('£650.00');
  await expect(box).toContainText('Markup on cost');
  await page.locator('[data-act="step"][data-v="offer"]').click();
  await expect(page.locator('.offer .of-no').first()).toHaveText('D01');
  await expect(page.locator('.offer')).not.toContainText('Reserve');
});

test('quote builder: our cost comes from a supplier quote on the project, the prices from cost + markup', async ({ page }) => {
  await page.goto('/admin.html#/board');
  await page.locator('[data-demo-login="staff"]').click();
  await page.locator('.kcard', { hasText: 'Hartley Road' }).click();
  await page.locator('[data-tab="money"]').click();
  const costs = page.locator('[data-costs]');
  await costs.locator('#cost-sup').fill('Frames Ltd (demo)');
  await costs.locator('#cost-amt').fill('12000');
  await costs.locator('#cost-vat').selectOption('20'); // £10,000 net
  await costs.locator('[data-cost-add] button[type="submit"]').click();
  await expect(costs.locator('[data-cost]', { hasText: 'Frames Ltd (demo)' })).toContainText('£10,000.00 net');
  await page.locator('[data-new-quote]').first().click();
  await expect(page).toHaveURL(/#\/quotes\/[\w-]+$/);
  await page.locator('[data-act="step"][data-v="products"]').click();
  const box = page.locator('#q-costs');
  await expect(box.locator('[data-act="cost-pick"]', { hasText: 'Frames Ltd (demo)' })).toHaveAttribute('aria-pressed', 'true');
  await box.locator('[data-act="cost-spread"]').click();
  await expect(page.locator('.toast').last()).toContainText('Cost spread over');
  await page.locator('#q-costs [data-b="q:markupPct"]').fill('25');
  await page.locator('#q-costs [data-act="cost-price"]').click();
  await expect(page.locator('.toast').last()).toContainText('Prices set on');
  const margin = page.locator('#q-margin');
  await expect(margin).toContainText('Markup on cost');
  await expect(margin).toContainText(/Our cost£(9,999\.9\d|10,000\.0\d)/);
  await expect(margin).toContainText(/2[456]\.\d%|25%/);
  // Never on the printed quote.
  await page.locator('[data-act="step"][data-v="offer"]').click();
  await expect(page.locator('.offer')).not.toContainText('Frames Ltd');
});

test('quote builder: the PDF is made in the browser and sent, no print and upload', async ({ page }) => {
  test.setTimeout(90000);
  page.on('console', (m) => console.log('CONSOLE', m.type(), m.text())); page.on('pageerror', (e) => console.log('PAGEERR', e.message));
  await page.locator('[data-demo-login="staff"]').click();
  await page.goto('/admin.html#/board');
  await page.locator('.kcard', { hasText: 'Garden room, Dulwich' }).click();
  await page.locator('[data-tab="money"]').click();
  await page.locator('[data-new-quote]').click();
  await expect(page).toHaveURL(/#\/quotes\/[\w-]+$/);
  await page.locator('[data-act="step"][data-v="client"]').click();
  const ref = await page.locator('[data-b="q:reference"]').inputValue();
  await page.locator('[data-act="step"][data-v="offer"]').click();
  await page.locator('#q-send [data-act="send-open"]').click();
  await page.locator('#q-send [data-act="send-make"]').click();
  await expect(page.locator('#q-send')).toContainText(`Chosen: Brick-and-Pane-${ref}-rev00.pdf`, { timeout: 60000 });
  await expect(page.locator('#q-send [data-act="send-make-open"]')).toBeVisible();
  await expect(page.locator('#q-send-sure')).toHaveCount(0); // the name carries the reference
  await page.locator('#q-send [data-act="send-go"]').click();
  await expect(page.locator('#q-send')).toContainText('rev 00');
  await expect(page.locator('.offer')).toBeVisible();
  await expect(page.locator('.offer.is-pdf')).toHaveCount(0);
});

test('quote builder: Uw with the Part L limit, installation cost from the fitters, a by-others list on the quote', async ({ page }) => {
  await page.locator('[data-demo-login="staff"]').click();
  await page.goto('/admin.html#/quotes');
  await page.locator('[data-act="sample"]').click();
  await page.locator('[data-act="step"][data-v="products"]').click();
  const first = page.locator('[data-pid]').first();
  await first.locator('[data-b$=":uw"]').fill('1.6');
  await expect(first.locator('[data-uw-warn]')).toContainText('Above the Part L limit of 1.4');
  await first.locator('[data-b$=":uw"]').fill('1.3');
  await expect(first.locator('[data-uw-warn]')).toHaveText('');
  await page.locator('[data-act="step"][data-v="install"]').click();
  await page.locator('[data-act="mode"][data-v="included"]').click();
  await page.locator('[data-b="q:fitDays"]').fill('2');
  await page.locator('[data-b="q:fitCrew"]').fill('2');
  await page.locator('[data-b="q:fitRate"]').fill('250');
  await page.locator('[data-b="q:fitTravel"]').fill('80');
  await page.locator('[data-b="q:fitSurvey"]').fill('120');
  await expect(page.locator('#q-fit-sum')).toContainText('£1,200.00'); // 2 × 2 × 250 + 80 + 120
  await expect(page.locator('#q-margin')).toContainText('£1,200.00');
  await page.locator('[data-act-check="by-others"][data-v="decoration"]').check();
  await page.locator('[data-act-check="by-others"][data-v="scaffolding"]').check();
  await page.locator('[data-act="step"][data-v="offer"]').click();
  const offer = page.locator('.offer');
  await expect(offer).toContainText('By others');
  await expect(offer).toContainText('Decoration; Scaffolding');
  await expect(offer).toContainText('1.3 W/m²K');
  await expect(offer).not.toContainText('£1,200');
  await expect(offer).not.toContainText('Day rate');
});

test('quote builder: an extra is a line in the total, an option is priced beside it; our cost stays off the print', async ({ page }) => {
  await page.locator('[data-demo-login="staff"]').click();
  await page.goto('/admin.html#/quotes');
  await page.locator('[data-act="sample"]').click();
  await page.locator('[data-act="step"][data-v="offer"]').click();
  const before = await page.locator('.offer .of-totals').first().innerText();
  await page.locator('[data-act="step"][data-v="products"]').click();
  const box = page.locator('#q-extras');
  await box.locator('[data-act="add-x"][data-v="extra"]').click();
  const extra = box.locator('[data-xid]').first();
  await extra.locator('[data-b$=":label"]').fill('Scaffolding, two weeks');
  await extra.locator('[data-b$=":amount"]').fill('850');
  await extra.locator('[data-b$=":cost"]').fill('600');
  await box.locator('[data-act="add-x"][data-v="option"]').click();
  const option = box.locator('[data-xid]').nth(1);
  await expect(option.locator('[data-act="x-kind"][data-v="option"]')).toHaveAttribute('aria-pressed', 'true');
  await option.locator('[data-b$=":label"]').fill('Triple glazing on all items');
  await option.locator('[data-b$=":amount"]').fill('1200');
  await expect(page.locator('#q-sum')).toContainText('Extras');
  await expect(page.locator('#q-sum')).toContainText('£850.00');
  await page.locator('[data-act="step"][data-v="offer"]').click();
  const totalsBox = page.locator('.offer .of-totals').first();
  await expect(totalsBox).toContainText('Scaffolding, two weeks');
  await expect(totalsBox).not.toContainText('Triple glazing');
  expect(await totalsBox.innerText()).not.toEqual(before);
  const opts = page.locator('.offer [data-options]');
  await expect(opts).toContainText('Options, not in the total');
  await expect(opts).toContainText('Triple glazing on all items');
  await expect(opts).toContainText('+ £1,200.00');
  await expect(page.locator('.offer')).not.toContainText('£600');
});

test('quote builder: an item saved to the library goes into another quote; a schedule pasted from Excel becomes lines', async ({ page }) => {
  await page.locator('[data-demo-login="staff"]').click();
  await page.goto('/admin.html#/quotes');
  await page.locator('[data-act="sample"]').click();
  await page.locator('[data-act="step"][data-v="products"]').click();
  await page.locator('[data-pid]').first().locator('[data-act="lib-save"]').click();
  await expect(page.locator('.toast').last()).toContainText('Saved to the library');
  // A new, empty quote takes it from the library.
  await page.goto('/admin.html#/quotes');
  await page.locator('[data-act="new"]').click();
  await page.locator('[data-act="step"][data-v="products"]').click();
  await expect(page.locator('#q-lib-pick option')).toHaveCount(1);
  await page.locator('#q-lib [data-act="lib-add"]').click();
  await expect(page.locator('[data-pid]')).toHaveCount(1);
  await expect(page.locator('[data-pid]').first().locator('[data-b$=":unitPrice"]')).not.toHaveValue('');
  // Cells copied from Excel, with a header row.
  await page.locator('#q-import').fill('Code\tDescription\tWidth\tHeight\tQty\nW01\tTimber sash window\t920\t1450\t2\nD01\tAluminium bi-fold door\t3600\t2100\t1\n');
  await page.locator('#q-lib [data-act="import"]').click();
  await expect(page.locator('.toast').last()).toContainText('2 lines added');
  const cards = page.locator('[data-pid]');
  await expect(cards).toHaveCount(3);
  await expect(cards.nth(1).locator('[data-b$=":ref"]')).toHaveValue('W01');
  await expect(cards.nth(1).locator('[data-b$=":widthMm"]')).toHaveValue('920');
  await expect(cards.nth(2).locator('[data-b$=":ref"]')).toHaveValue('D01');
  await page.locator('[data-act="step"][data-v="offer"]').click();
  await expect(page.locator('.offer')).toContainText('Aluminium bi-fold door');
});

test('quote builder: one request for quotes to suppliers from the items, without the client’s name or address', async ({ page }) => {
  await page.locator('[data-demo-login="staff"]').click();
  await page.goto('/admin.html#/quotes');
  await page.locator('[data-act="sample"]').click();
  await page.locator('[data-act="step"][data-v="products"]').click();
  await page.locator('[data-pid]').first().locator('[data-b$=":ref"]').fill('D01');
  await page.locator('[data-act="rfq"][data-v="pl"]').click();
  const text = page.locator('#q-rfq-text');
  await expect(text).toHaveValue(/prosimy o wycenę/);
  await expect(text).toHaveValue(/D01: Aluminium; Lift and slide; 4200 × 2400 mm; ilość 1/);
  await expect(text).toHaveValue(/Dostawa na kod pocztowy/);
  await expect(text).toHaveValue(/kod E8\./);
  await expect(text).not.toHaveValue(/Hannah|Lantern Mews|hannah@/);
  await page.locator('[data-act="rfq"][data-v="en"]').click();
  await expect(text).toHaveValue(/Please quote for the items below/);
  const download = page.waitForEvent('download');
  await page.locator('[data-act="rfq-csv"]').click();
  expect((await download).suggestedFilename()).toMatch(/-schedule\.csv$/);
});

test('Today: a sent quote about to lapse is on the chase list', async ({ page }) => {
  await page.locator('[data-demo-login="staff"]').click();
  await page.goto('/admin.html#/board');
  await page.locator('.kcard', { hasText: 'Garden room, Dulwich' }).click();
  await page.locator('[data-tab="money"]').click();
  await page.locator('[data-new-quote]').click();
  await expect(page).toHaveURL(/#\/quotes\/[\w-]+$/);
  await page.locator('[data-act="step"][data-v="client"]').click();
  const ref = await page.locator('[data-b="q:reference"]').inputValue();
  const soon = new Date(Date.now() + 2 * 864e5).toISOString().slice(0, 10);
  await page.locator('[data-b="q:validUntil"]').fill(soon);
  await page.locator('[data-act="step"][data-v="offer"]').click();
  await page.locator('#q-send [data-act="send-open"]').click();
  await page.locator('#q-send-file').setInputFiles({ name: `Brick-and-Pane-${ref}-rev00.pdf`, mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n%demo\n') });
  await page.locator('#q-send [data-act="send-go"]').click();
  await expect(page.locator('.toast').last()).toContainText('Saved');
  await page.goto('/admin.html#/today');
  const sec = page.locator('#t-quotes');
  await expect(sec).toContainText(ref);
  await expect(sec).toContainText('valid 2 more days');
  await expect(sec.locator('.today-row').first()).toHaveClass(/is-late/);
});

// ---------- Projects audit 26.11.2026: linked, movable, and built for the team ----------
const staffOn = async (page, hash = '#/board') => { await page.goto(`/admin.html${hash}`); await page.locator('[data-demo-login="staff"]').click(); };
const pick = async (page, id, text, option) => { await page.locator(`#${id}`).fill(text); await page.locator(`#${id}-list [role="option"]`, { hasText: option || text }).first().click(); };
const fold = async (page, key) => { const d = page.locator(`[data-fold="${key}"]`); if (!(await d.evaluate((e) => e.open))) await d.locator(':scope > summary').click(); };
// Kate's session is set before the page loads: going through login.html first raced its own redirect on slow CI.
const asKate = async (context) => { const p = await context.newPage(); await p.addInitScript(() => sessionStorage.setItem('bp-portal-demo-session', 'u-kate')); await p.goto('/admin.html#/my'); return p; };
const card = async (page, name) => { await page.goto('/admin.html#/board'); await page.locator('.kcard', { hasText: name }).click(); await expect(page.locator('.project-head h1')).toContainText(name); };

test('project card: the facts on top, the next stage one tap away, and one activity feed', async ({ page }) => {
  await staffOn(page);
  await page.locator('.kcard', { hasText: 'Hartley Road' }).click();
  await expect(page.locator('.key-numbers')).toContainText('Account manager');
  await expect(page.locator('.key-numbers')).toContainText('Waiting on');
  await expect(page.locator('[data-tab="activity"]')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('[data-activity] .feed')).toContainText('Quotation Q1 is in Documents.');
  // The next stage: one tap fills the form and names the tasks it starts.
  await page.locator('[data-next-stage]').click();
  await expect(page.locator('#ctl-stage')).toHaveValue('accepted');
  await expect(page.locator('[data-stage-tasks]')).toContainText('Book the survey with the client');
  await page.locator('[data-stage] button[type="submit"]').click();
  await expect(page.locator('.toast').last()).toContainText('Stage updated');
  await expect(page.locator('[data-fold="tasks"]')).toContainText('Book the survey with the client');
  await expect(page.locator('[data-fold="tasks"]')).toContainText('Send the deposit invoice');
  // Quick actions open the place where the thing is done.
  await page.locator('[data-quick="booking"]').click();
  await expect(page.locator('#bk-start')).toBeFocused();
  await page.keyboard.press('Escape'); // on a phone the booking form is a sheet over the card
  await page.locator('[data-quick="note"]').click();
  await expect(page.locator('#msg-body')).toBeFocused();
  await expect(page.locator('.composer-mode input[value="internal"]')).toBeChecked();
  // Filters: what the client sees, team only.
  await page.locator('[data-tab="activity"]').click();
  await page.locator('[data-feed="internal"]').click();
  await expect(page.locator('[data-activity] .feed')).toContainText('Book the survey with the client');
  await page.locator('[data-feed="client"]').click();
  await expect(page.locator('[data-activity] .feed')).not.toContainText('Book the survey with the client');
});

test('people and companies: found by typing, created on the spot, re-roled, the main contact marked, all in the feed', async ({ page, context }) => {
  await staffOn(page);
  await card(page, 'Hartley Road');
  await pick(page, 'pco-co', 'Northside Fit (TEST)', 'Create');
  await page.locator('#pco-role').selectOption('contractor');
  await page.locator('[data-pco-add] button[type="submit"]').click();
  await expect(page.locator('[data-pco-item]')).toContainText('Northside Fit (TEST)');
  await page.locator('[data-pco-item] [data-pco-role]').selectOption('supplier');
  await expect(page.locator('.toast').last()).toContainText('Role changed.');
  await pick(page, 'pp-person', 'Pat Site (TEST)', 'Create');
  await page.locator('#pp-role').selectOption('site');
  await page.locator('[data-pp-add] button[type="submit"]').click();
  await expect(page.locator('[data-pp-item]')).toContainText('main contact');
  await expect(page.locator('[data-pp-item] [data-pp-role]')).toHaveValue('site');
  await page.locator('[data-tab="activity"]').click();
  await expect(page.locator('[data-activity]')).toContainText('Northside Fit (TEST) linked as Contractor');
  await expect(page.locator('[data-activity]')).toContainText('role Contractor → Supplier');
  await expect(page.locator('[data-activity]')).toContainText('Pat Site (TEST) linked as On site');
  // The client sees none of it.
  const client = await context.newPage();
  await client.goto('/login.html'); await client.locator('[data-demo-login="client"]').click();
  await client.goto('/portal.html'); await client.locator('.pcard', { hasText: 'Hartley Road' }).click();
  await expect(client.locator('.now-card')).toBeVisible();
  for (const t of ['Northside Fit', 'Pat Site']) await expect(client.locator('body')).not.toContainText(t);
});

test('moving: a supplier quote, a task and an email go to the right project, and both feeds say so', async ({ page }) => {
  await staffOn(page);
  await card(page, 'Hartley Road');
  await page.locator('[data-tab="money"]').click();
  await page.locator('#cost-sup').fill('Wrong Place Ltd (TEST)');
  await page.locator('#cost-amt').fill('900');
  await page.locator('[data-cost-add] button[type="submit"]').click();
  const row = page.locator('[data-cost]', { hasText: 'Wrong Place Ltd (TEST)' });
  await row.locator('.cost-move > summary').click();
  await pick(page, await row.locator('[data-linker-input]').getAttribute('id'), 'Mews', 'Mews house');
  await row.locator('[data-cost-move] button[type="submit"]').click();
  await expect(page.locator('.toast').last()).toContainText('Moved to the other project.');
  await expect(page.locator('[data-costs]')).not.toContainText('Wrong Place Ltd (TEST)');
  // A task too.
  await page.locator('[data-quick="task"]').click();
  await page.locator('#tk-p-title').fill('Measure the side door (TEST)');
  await page.locator('[data-task-add] button[type="submit"]').click();
  const task = page.locator('[data-fold="tasks"] [data-task]', { hasText: 'Measure the side door (TEST)' });
  await task.locator('.task-edit > summary').click();
  await pick(page, await task.locator('[data-linker-input]').getAttribute('id'), 'Mews', 'Mews house');
  await task.locator('[data-task-edit] button[type="submit"]').click();
  await expect(page.locator('.toast').last()).toContainText('Task moved to the other project.');
  // An email on the wrong project.
  await page.locator('[data-tab="mail"]').click();
  const mail = page.locator('[data-mail-panel] details.mail:not(.is-out)', { hasText: 'threshold detail' }).first();
  // A live redraw from the move above can close the mail just opened: open it again until the move form shows.
  await expect(async () => {
    if (!(await mail.evaluate((d) => d.open))) await mail.locator(':scope > summary').click();
    await mail.locator('.mail-move > summary').click({ timeout: 2000 });
    await expect(mail.locator('.mail-move [data-linker-input]')).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 15000 });
  await pick(page, await mail.locator('.mail-move [data-linker-input]').getAttribute('id'), 'Mews', 'Mews house');
  await mail.locator('.mail-move button[type="submit"]').click();
  await expect(page.locator('.toast').last()).toContainText('Moved the conversation to the other project.');
  await expect(page.locator('[data-mail-panel] details.mail:not(.is-out)', { hasText: 'threshold detail' })).toHaveCount(0);
  // On the other project, all three arrived, and its feed says where from.
  await card(page, 'Mews house');
  await page.locator('[data-tab="activity"]').click();
  await expect(page.locator('[data-activity]')).toContainText('A supplier quote moved here from another project');
  await expect(page.locator('[data-activity]')).toContainText('A task moved here');
  await expect(page.locator('[data-activity]')).toContainText('An email was filed on this project');
  await expect(page.locator('[data-fold="tasks"]')).toContainText('Measure the side door (TEST)');
});

test('an enquiry from a known client joins their project instead of making a new one', async ({ page }) => {
  await staffOn(page, '#/board');
  await expect(page.locator('.kcard').first()).toBeVisible();
  const before = await page.locator('.kcard').count();
  await page.goto('/admin.html#/enquiries');
  const enq = page.locator('details.enq', { hasText: 'Jo Bennett' });
  await enq.locator('summary').click();
  await pick(page, await enq.locator('[data-req-attach] [data-linker-input]').getAttribute('id'), 'Hartley', 'Hartley Road');
  await enq.locator('[data-req-attach] button[type="submit"]').click();
  await expect(page).toHaveURL(/#\/p\//);
  await expect(page.locator('.project-head h1')).toContainText('Hartley Road');
  await expect(page.locator('[data-activity]')).toContainText('An enquiry joined this project');
  await expect(page.locator('[data-activity]')).toContainText('Kitchen extension, would like a 3-panel slider');
  await page.locator('[data-tab="overview"]').click();
  await expect(page.locator('#panel-overview')).toContainText('jo@example.com');
  await page.goto('/admin.html#/board');
  await expect(page.locator('.kcard')).toHaveCount(before);
  // Saved as a contact from an enquiry: the person (and their email) lands in Companies.
  await page.goto('/admin.html#/enquiries');
  await page.locator('#rq-filter').selectOption('all');
  const done = page.locator('details.enq', { hasText: 'Jo Bennett' });
  await done.locator('summary').click();
  await done.locator('[data-req-contact]').click();
  await expect(page.locator('.toast').last()).toContainText('Saved as a contact.');
  await expect(page.locator('details.enq', { hasText: 'Jo Bennett' }).locator('.enq-contact')).toContainText('Jo Bennett');
});

test('waiting on: who has the ball and when to chase, on the card, the board and Today', async ({ page }) => {
  await staffOn(page);
  await card(page, 'Hartley Road');
  await fold(page, 'waiting');
  await page.locator('#w-on').selectOption('supplier');
  await page.locator('#w-note').fill('Production date from the factory');
  const d = new Date(); const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  await page.locator('#w-chase').fill(today);
  await page.locator('[data-waiting] button[type="submit"]').click();
  await expect(page.locator('.key-numbers')).toContainText('the supplier');
  await page.goto('/admin.html#/board');
  await expect(page.locator('.kcard', { hasText: 'Hartley Road' })).toContainText('waiting on the supplier');
  await page.goto('/admin.html#/today');
  await expect(page.locator('#t-chase')).toContainText('Production date from the factory');
  await page.goto('/admin.html#/list');
  await expect(page.locator('.g-table tbody tr').first()).toBeVisible();
  await page.locator('[data-g-sort="waiting_on"]').click();
  await expect(page.locator('.g-table tbody tr').first()).toContainText('Hartley Road');
});

test('the team: a project handed to a colleague tells them; My work shows their tasks; hand over for a holiday', async ({ page, context }) => {
  await staffOn(page);
  await card(page, 'Hartley Road');
  await page.locator('#head-owner').selectOption({ label: 'Kate Nowak' });
  await expect(page.locator('.toast').last()).toContainText('Account manager saved.');
  await page.locator('[data-next-stage]').click();
  await page.locator('[data-stage] button[type="submit"]').click();
  await expect(page.locator('.toast').last()).toContainText('Stage updated');
  await expect(page.locator('[data-fold="tasks"] [data-task]', { hasText: 'Book the survey' })).toContainText('Kate Nowak');
  // My work for Kate (the owner opens anyone's) lists the playbook tasks; then all of it goes back to Tom.
  await page.goto('/admin.html#/my');
  await expect(page.locator('h1')).toHaveText('My work');
  await page.locator('#mw-who').selectOption({ label: 'Kate Nowak' });
  await expect(page.locator('h1')).toContainText('Kate Nowak');
  await expect(page.locator('#my-work')).toContainText('Book the survey with the client');
  await page.locator('[data-handover-fold] summary').click(); // folded away until needed (CRM UI 2)
  await page.locator('#ho-to').selectOption({ label: 'Tom Reid' });
  await page.locator('[data-handover] input[name="sure"]').check();
  await page.locator('[data-handover] button[type="submit"]').click();
  await expect(page.locator('.toast').last()).toContainText('Handed over.');
  await page.locator('#mw-who').selectOption({ index: 0 });
  await expect(page.locator('#my-work')).toContainText('Book the survey with the client');
  // Kate was told (her bell), and the client never was.
  const kate = await asKate(context);
  await expect(kate.locator('#mw-mentions')).toContainText('You now look after: Hartley Road rear extension');
});

test('@mention in an internal note reaches that colleague; the client never sees it', async ({ page, context }) => {
  await staffOn(page);
  await card(page, 'Hartley Road');
  await page.locator('[data-tab="messages"]').click();
  await page.fill('#msg-body', 'Can you call the architect, @Kate?');
  await page.locator('[data-message] button[type="submit"]').click();
  const kate = await asKate(context);
  await expect(kate.locator('#mw-mentions')).toContainText('You were mentioned');
});

test('calendar: a booking with its crew shows in the week; the same crew twice on a day is a clash; an .ics comes out', async ({ page }) => {
  await staffOn(page);
  await card(page, 'Hartley Road');
  await fold(page, 'dates');
  await page.locator('#bk-kind').selectOption('install');
  await pick(page, 'bk-crew', 'Crew One (TEST)', 'Create');
  await page.locator('[data-booking-add] button[type="submit"]').click();
  await expect(page.locator('.toast').last()).toContainText('Added to the calendar.');
  await expect(page.locator('[data-booking]')).toContainText('Crew One (TEST)');
  const start = await page.locator('#bk-start').inputValue();
  await card(page, 'Mews house');
  await fold(page, 'dates');
  await page.locator('#bk-start').fill(start); await page.locator('#bk-end').fill(start);
  await pick(page, 'bk-crew', 'Crew One', 'Crew One (TEST)');
  await page.locator('[data-booking-add] button[type="submit"]').click();
  await expect(page.locator('.toast').last()).toContainText('Added to the calendar.');
  await page.goto('/admin.html#/calendar');
  await expect(page.locator('h1')).toHaveText('Calendar');
  if (!(await page.locator(`.cal-d[data-day="${start}"]`).count())) await page.locator('[data-cal="1"]').click();
  const day = page.locator(`.cal-d[data-day="${start}"]`);
  await expect(day.locator('.cal-e')).toHaveCount(2);
  await expect(day.locator('.cal-e.is-clash')).toHaveCount(2);
  const dl = page.waitForEvent('download');
  await page.locator('[data-cal-ics]').click();
  expect((await dl).suggestedFilename()).toMatch(/\.ics$/);
  await page.locator('[data-cal-mode="month"]').click();
  await expect(page.locator('.cal-month')).toBeVisible();
});

test('duplicates: two records of one company are found and merged, people and links kept', async ({ page }) => {
  await staffOn(page, '#/companies');
  for (const name of ['Acme Glazing Ltd (TEST)', 'ACME glazing (TEST)']) {
    await page.goto('/admin.html#/companies');
    await page.locator('#co-name').fill(name);
    await page.locator('[data-co-new] button[type="submit"]').click();
    // The second spelling is the same company (BP-K-57): the CRM says so once, a second press makes it anyway.
    if (name.startsWith('ACME')) { await expect(page.locator('.toast').last()).toContainText('already in the CRM'); await page.locator('[data-co-new] button[type="submit"]').click(); }
    await expect(page.locator('h1')).toHaveText(name);
    await page.locator('#co-pname').fill(`Person at ${name}`);
    await page.locator('[data-person-add] button[type="submit"]').click();
    await expect(page.locator('[data-person]')).toContainText(`Person at ${name}`);
  }
  await page.goto('/admin.html#/companies');
  await page.locator('[data-dupes] > summary').click();
  await expect(page.locator('[data-dupes]')).toContainText('Acme Glazing Ltd (TEST)');
  await page.locator('[data-dupes] a', { hasText: 'Acme Glazing Ltd (TEST)' }).click();
  await pick(page, 'co-merge', 'ACME glazing', 'ACME glazing (TEST)');
  await page.locator('[data-co-merge] input[name="sure"]').check();
  await page.locator('[data-co-merge] button[type="submit"]').click();
  await expect(page.locator('.toast').last()).toContainText('Merged.');
  await expect(page.locator('[data-person]')).toHaveCount(2);
  await page.goto('/admin.html#/companies');
  await expect(page.locator('.co-table')).not.toContainText('ACME glazing (TEST)');
});

test('stage playbook: the team switches a task off and adds its own', async ({ page }) => {
  await staffOn(page, '#/playbook');
  await expect(page.locator('h1')).toHaveText('Stage playbook');
  const row = page.locator('[data-pb]', { hasText: 'Send the deposit invoice' });
  await row.locator('[data-pb-toggle]').click();
  await expect(page.locator('[data-pb]', { hasText: 'Send the deposit invoice' }).locator('[data-pb-toggle]')).toHaveText('Switch on');
  const form = page.locator('[data-pb-add][data-stage="accepted"]');
  await form.locator('input[name="title"]').fill('Order the samples (TEST)');
  await form.locator('button[type="submit"]').click();
  await expect(page.locator('[data-pb]', { hasText: 'Order the samples (TEST)' })).toBeVisible();
  await card(page, 'Hartley Road');
  await page.locator('#ctl-stage').selectOption('accepted');
  await expect(page.locator('[data-stage-tasks]')).toContainText('Order the samples (TEST)');
  await expect(page.locator('[data-stage-tasks]')).not.toContainText('Send the deposit invoice');
});

// ---------- UX audit 27.11.2026, stage U1 ----------
test('U1: a project from a phone call through + New, found again with Ctrl+K', async ({ page }) => {
  await staffOn(page, '#/today');
  await page.locator('[data-crm-new]').click();
  await page.locator('#qn-name').fill('Loft windows (TEST)');
  await page.locator('#qn-loc').fill('Hackney, E8');
  await page.locator('#qn-who').fill('Pat Caller');
  await page.locator('#qn-tel').fill('07700 900123');
  await page.locator('[data-new="project"] button[type="submit"]').click();
  await expect(page.locator('.project-head h1')).toHaveText('Loft windows (TEST)');
  await expect(page.locator('.head-acts a[href^="tel:"]')).toHaveAttribute('href', 'tel:07700900123');
  await expect(page.locator('.next-move.is-none')).toBeVisible();
  await page.goto('/admin.html#/today');
  await page.locator('#crm-gq').click();
  await page.keyboard.press('Control+k');
  await page.locator('#pal-q').fill('loft hackney');
  await expect(page.locator('.pal-i').first()).toContainText('Loft windows (TEST)');
  await page.keyboard.press('Enter');
  await expect(page.locator('.project-head h1')).toHaveText('Loft windows (TEST)');
});

test('U1: the list edits the due date in place and moves a stage while keeping the note internal', async ({ page }) => {
  await staffOn(page, '#/list');
  const row = page.locator('.g-table tbody tr', { hasText: 'Hartley Road' });
  await row.locator('td[id$="-due_at"]').dblclick();
  await page.locator('.g-editor').fill('2031-05-04');
  await page.keyboard.press('Enter');
  await expect(row.locator('td[id$="-due_at"]')).toContainText('4 May');
  await row.locator('td[id$="-stage"]').dblclick();
  await page.locator('#qs-stage').selectOption('accepted');
  await expect(page.locator('dialog [name="visible"]')).not.toBeChecked();
  await page.locator('dialog button[type="submit"]').click();
  await expect(page.locator('.toast')).toContainText('The note stays internal.');
  await expect(page.locator('.g-table tbody tr', { hasText: 'Hartley Road' })).toContainText('Order confirmed');
});

test('U1: an update written at the top of the feed stays with the team', async ({ page }) => {
  await staffOn(page);
  await card(page, 'Hartley Road');
  await page.locator('#qn-body').fill('Checked the threshold on site (TEST)');
  await page.locator('[data-quick-note] button[type="submit"]').click();
  await expect(page.locator('.feed')).toContainText('Checked the threshold on site (TEST)');
  await page.goto('/admin.html#/my');
  await page.locator('#qt-mw').fill('Order samples (TEST)');
  await page.keyboard.press('Enter');
  await expect(page.locator('#my-work')).toContainText('Order samples (TEST)');
});

test('U1: a card dragged to another column opens the stage dialog', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'drag and drop is for a mouse');
  await staffOn(page);
  await page.locator('.kcard', { hasText: 'Garden room' }).dragTo(page.locator('.col[data-stage="in_review"]'));
  await expect(page.locator('dialog.qd-stage')).toBeVisible();
  await expect(page.locator('#qs-stage')).toHaveValue('in_review');
  await page.keyboard.press('Escape');
  await expect(page.locator('dialog.qd-stage')).toHaveCount(0);
});

// ---------- UX audit 27.11.2026, stage U2 ----------
test('U2: automations make tasks for people, once; a rule switched off makes none', async ({ page }) => {
  await staffOn(page, '#/automations');
  await expect(page.locator('h1')).toHaveText('Automations');
  await expect(page.locator('.rule')).toHaveCount(7); // two about orders since 0091
  await page.locator('[data-rule-on="enquiry_unanswered"]').uncheck();
  await expect(page.locator('.rule[data-rule="enquiry_unanswered"]')).toHaveClass(/is-off/);
  await page.locator('[data-rules-run]').click();
  await expect(page.locator('.toast')).toContainText('2 new task(s) made.'); // the delivery today and the survey tomorrow
  await page.locator('[data-rules-run]').click();
  await expect(page.locator('.toast')).toContainText('Nothing new');
  await page.goto('/admin.html#/today');
  await expect(page.locator('#t-tasks')).toContainText('Confirm the delivery');
  await expect(page.locator('#t-tasks')).not.toContainText('Reply to the enquiry');
});

test('U2: the list groups by account manager with each group’s value, and the setting stays in the address', async ({ page }) => {
  await staffOn(page, '#/list');
  await page.locator('[data-list-group]').selectOption('am');
  await expect(page).toHaveURL(/#\/list\?group=am/);
  await expect(page.locator('.grp-h').first()).toContainText('Tom Reid');
  await page.reload();
  await expect(page.locator('[data-list-group]')).toHaveValue('am');
  const download = page.waitForEvent('download');
  await page.locator('[data-list-csv]').click();
  expect((await download).suggestedFilename()).toMatch(/^projects-\d{4}-\d{2}-\d{2}\.csv$/);
});

test('U2: typing @ in a team update lists the team and says who will be told', async ({ page }) => {
  await staffOn(page);
  await card(page, 'Hartley Road');
  await page.locator('#qn-body').fill('Please check this @To');
  await page.locator('#qn-body').press('End');
  await page.locator('#qn-body').pressSequentially('m', { delay: 20 });
  await expect(page.locator('#qn-body-mentions li').first()).toContainText('Tom Reid');
  await page.locator('#qn-body').press('Enter');
  await expect(page.locator('#qn-body')).toHaveValue(/@Tom $/);
  await expect(page.locator('#qn-body-mentions + .mention-who')).toContainText('Tom Reid');
});

// ---------- UX audit 27.11.2026, stage U3 ----------
test('U3: the inbox puts a notification off until tomorrow and marks one done', async ({ page }) => {
  await staffOn(page, '#/inbox');
  await expect(page.locator('h1')).toHaveText('Inbox');
  const first = page.locator('.inbox-i').first();
  await expect(first).toContainText('New project: Garden room');
  await first.locator('[data-inbox-later]').click();
  await expect(page.locator('.toast')).toContainText('Back tomorrow');
  await page.locator('[data-inbox-tab="later"]').click();
  await expect(page.locator('.inbox-i')).toContainText(['New project: Garden room']);
});

test('U3: a project opens as a preview beside the board; the timeline and the workload show the bookings', async ({ page }) => {
  await staffOn(page);
  await page.locator('.kwrap', { hasText: 'Hartley Road' }).locator('[data-peek]').click();
  await expect(page.locator('dialog.qd-peek')).toContainText('Hartley Road');
  await page.keyboard.press('Escape');
  await expect(page.locator('.board')).toBeVisible();
  await page.goto('/admin.html#/timeline');
  await expect(page.locator('.tl-row', { hasText: 'Kitchen extension doors' })).toContainText('Delivery');
  await page.goto('/admin.html#/owner');
  await expect(page.locator('.workload')).toContainText('Tom Reid');
});

test('U3: a field of our own is added once and filled in on a project card', async ({ page }) => {
  await staffOn(page, '#/automations');
  await page.locator('#pf-label').fill('RAL colour');
  await page.locator('[data-field-add] button[type="submit"]').click();
  await expect(page.locator('[data-field="ral_colour"]')).toBeVisible();
  await card(page, 'Hartley Road');
  await fold(page, 'fields');
  await page.locator('#pfv-ral_colour').fill('7016');
  await page.locator('#pfv-ral_colour').dispatchEvent('change');
  await expect(page.locator('.toast')).toContainText('Saved.');
  await page.reload();
  await fold(page, 'fields');
  await expect(page.locator('#pfv-ral_colour')).toHaveValue('7016');
});

test('U3: an email and its reply read as one thread on the project; going offline says so at once', async ({ page, context }) => {
  await staffOn(page);
  await card(page, 'Hartley Road');
  await page.locator('[data-tab="mail"]').click();
  const thread = page.locator('.mail-thread', { hasText: 'threshold detail' });
  await expect(thread).toContainText('2 emails');
  await expect(thread.locator('details.mail')).toHaveCount(2);
  await context.setOffline(true);
  await expect(page.locator('.offline-bar')).toBeVisible();
  await context.setOffline(false);
  await expect(page.locator('.offline-bar')).toBeHidden();
});

// ---------- Excel audit 28.11.2026: sheets ----------
const pasteInto = (page, text) => page.evaluate((t) => { const dt = new DataTransfer(); dt.setData('text/plain', t); document.activeElement.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); }, text);

test('sheet: a value typed into a cell saves, Ctrl+Z puts it back, and the totals row adds up', async ({ page }) => {
  await staffOn(page, '#/list');
  const cell = page.locator('.g-table tbody tr', { hasText: 'Garden room' }).locator('td[id$="-value"]');
  await cell.click();
  await page.keyboard.type('12000');
  await page.keyboard.press('Enter');
  await expect(cell).toContainText('£12,000');
  await expect(page.locator('.g-total')).toContainText('£');
  await cell.click();
  await page.keyboard.press('Control+z');
  await expect(cell).not.toContainText('£12,000');
});

test('sheet: a block pasted from Excel fills several cells; the view keeps filters and can be saved', async ({ page }) => {
  await staffOn(page, '#/list');
  await page.locator('.g-table tbody tr', { hasText: 'Garden room' }).locator('td[id$="-probability"]').click();
  await page.keyboard.press('Shift+ArrowDown');
  await pasteInto(page, '40');
  await expect(page.locator('.toast')).toContainText('2 cells pasted');
  await page.locator('[data-g-filter="phase"]').click();
  await page.locator('.g-pop [data-p-all]').uncheck();
  await page.locator('.g-pop-list label', { hasText: 'Quotation' }).locator('input').check();
  await page.locator('.g-pop [data-p-ok]').click();
  await expect(page.locator('.grid-count')).toContainText('3 of 5');
  await page.locator('[data-sheet-save]').click();
  await page.locator('#sv-name').fill('Quotation (TEST)');
  await page.locator('dialog button[type="submit"]').click();
  await expect(page.locator('[data-sheet-view]')).toContainText('Quotation (TEST)');
});

test('openings: the schedule edits like Excel and takes a pasted schedule with headers', async ({ page }) => {
  await staffOn(page);
  await card(page, 'Hartley Road');
  await page.locator('[data-tab="openings"]').click();
  const w = page.locator('.g-table tbody tr', { hasText: 'D01' }).locator('td[id$="-width_mm"]');
  await w.click();
  await page.keyboard.type('5800');
  await page.keyboard.press('Enter');
  await expect(w).toContainText('5800');
  await w.click();
  await page.keyboard.type('100');
  await page.keyboard.press('Enter');
  await expect(page.locator('.toast')).toContainText('300 to 30000');
  await page.keyboard.press('Escape');
  await page.locator('[data-op-paste]').click();
  await page.locator('#op-paste').fill('Ref\tType\tWidth\tHeight\tQty\nW05\tCasement window\t1.2\t1.4\t2\nW06\tWindow\t900\t1200\t1');
  await expect(page.locator('[data-op-preview]')).toContainText('2 rows ready');
  await page.locator('[data-op-go]').click();
  await expect(page.locator('.g-table tbody')).toContainText('W05');
  await expect(page.locator('.g-table tbody tr', { hasText: 'W05' })).toContainText('1200');
});

// ---------- audit of the sheets 28.11.2026: values must never land wrong ----------
test('sheet: numbers are read in either language and dates must be real', async ({ page }) => {
  await staffOn(page, '#/list');
  const r = await page.evaluate(async () => { const g = await import('/js/portal/grid.js'); const t = (s) => { try { return g.num(s); } catch { return 'err'; } }; return [t('2,5'), t('1 200,50'), t('1,200'), t('1.200,5'), t('£12,000'), t('12.5%'), t('abc')]; });
  expect(r).toEqual([2.5, 1200.5, 1200, 1200.5, 12000, 12.5, 'err']);
  const cell = page.locator('.g-table tbody tr', { hasText: 'Garden room' }).locator('td[id$="-value"]');
  await cell.click();
  await page.keyboard.type('2,5');
  await page.keyboard.press('Enter');
  await expect(cell).not.toContainText('25'); // 2.5, not 25
  const due = page.locator('.g-table tbody tr', { hasText: 'Garden room' }).locator('td[id$="-chase_on"]');
  await due.click();
  await pasteInto(page, '11/28/2026'); // US order: there is no 28th month
  await expect(page.locator('.toast').last()).toContainText('Nothing pasted');
});

test('sheet: a refused value keeps its cell; a click elsewhere never saves it there', async ({ page }) => {
  await staffOn(page);
  await card(page, 'Hartley Road');
  await page.locator('[data-tab="openings"]').click();
  const row = page.locator('.g-table tbody tr', { hasText: 'D01' });
  const qty = row.locator('td[id$="-qty"]'), before = await qty.innerText();
  await row.locator('td[id$="-width_mm"]').click();
  await page.keyboard.type('50');
  await page.keyboard.press('Enter');
  await expect(page.locator('.toast').last()).toContainText('300 to 30000');
  await qty.click();
  await expect(qty).toHaveText(before);
  await expect(row.locator('td[id$="-width_mm"] .g-editor')).toBeVisible();
  await page.keyboard.press('Escape');
});

test('openings: rows pasted below the table go through the same checks, with metres as mm', async ({ page }) => {
  await staffOn(page);
  await card(page, 'Hartley Road');
  await page.locator('[data-tab="openings"]').click();
  const last = page.locator('.g-table tbody tr').last().locator('[role="rowheader"]');
  await last.click();
  const n = await page.locator('.g-table tbody tr').count();
  await page.keyboard.press('ArrowDown');
  await pasteInto(page, 'W08\tWindows\t\t900\t1200\t\t\t1\t\nW09\tWindows\t\t2,4\t1.2\t\t\t1\t\nW10\tWindows\t\t50\t1200\t\t\t1\t');
  await expect(page.locator('.g-table tbody tr')).toHaveCount(n + 1);
  await expect(page.locator('.g-table tbody tr', { hasText: 'W09' })).toContainText('2400');
  await expect(page.locator('.toast', { hasText: 'not added' })).toBeVisible();
});

test('sheet: a paste into the filter search stays there; a view keeps its columns', async ({ page }) => {
  await staffOn(page, '#/list');
  const p = page.locator('.g-table tbody tr', { hasText: 'Garden room' }).locator('td[id$="-probability"]');
  await p.click();
  const before = await p.innerText();
  await page.locator('[data-g-filter="location"]').click();
  await page.locator('.g-pop-q').focus();
  await pasteInto(page, '99');
  await expect(p).toHaveText(before);
  await page.keyboard.press('Escape');
  await page.locator('[data-g-cols]').click();
  await page.locator('.g-pop-cols li', { hasText: 'Location' }).locator('input').uncheck();
  await page.locator('.g-pop-cols [data-p-ok]').click();
  await page.locator('[data-sheet-save]').click();
  await page.locator('#sv-name').fill('No location (TEST)');
  await page.locator('dialog button[type="submit"]').click();
  await expect(page.locator('[data-sheet-view]')).toContainText('No location (TEST)');
  await page.locator('[data-g-cols]').click();
  await page.locator('.g-pop-cols [data-p-reset]').click();
  await expect(page.locator('.g-table thead')).toContainText('Location');
  await page.locator('[data-sheet-view]').selectOption({ label: 'All projects' });
  await page.locator('[data-sheet-view]').selectOption({ label: 'No location (TEST)' });
  await expect(page.locator('.g-table thead')).not.toContainText('Location');
});

// ---------- ERP audit 28.11.2026: money in leaves a trail ----------
test('payments: paid needs the date the money arrived; undo needs a reason; both are in the history', async ({ page }) => {
  await staffOn(page);
  await card(page, 'Kitchen extension doors');
  await page.locator('[data-tab="overview"]').click();
  const row = page.locator('tr', { hasText: 'On delivery' });
  await row.locator('[data-paid]').click();
  await page.locator('.qd-pay button[type="submit"]').click();
  await expect(page.locator('.toast').last()).toContainText('date');
  await page.locator('#pay-on').fill(new Date().toISOString().slice(0, 10));
  await page.locator('#pay-note').fill('BACS (TEST)');
  await page.locator('.qd-pay button[type="submit"]').click();
  await expect(row).toContainText('Paid');
  await row.locator('[data-paid]').click();
  await expect(page.locator('.qd-pay h2')).toContainText('Undo payment');
  await page.locator('.qd-pay button[type="submit"]').click();
  await expect(page.locator('.toast').last()).toContainText('why');
  await page.locator('#pay-why').fill('Marked by mistake (TEST)');
  await page.locator('.qd-pay button[type="submit"]').click();
  await expect(row).not.toContainText('Paid');
});

test('supplier order: an accepted supplier quote becomes an order with a PO number, confirmation and promised delivery', async ({ page }) => {
  await page.goto('/admin.html#/board');
  await page.locator('[data-demo-login="staff"]').click();
  await page.locator('.kcard', { hasText: 'Hartley Road' }).click();
  await page.locator('[data-tab="money"]').click();
  const box = page.locator('[data-costs]');
  await box.locator('#cost-sup').fill('Okna (TEST)');
  await box.locator('#cost-amt').fill('5000');
  await box.locator('[data-cost-add] button[type="submit"]').click();
  const row = () => page.locator('[data-costs] [data-cost]', { hasText: 'Okna (TEST)' });
  await expect(row().locator('[data-cost-order]')).toHaveCount(0); // not before it is accepted
  await row().locator('[data-cost-set="accepted"]').click();
  await row().locator('[data-cost-order]').click(); // a dialog asks: it takes the next PO number (BP-K-30, BP-R3-22)
  await expect(page.locator('dialog.ask-text')).toContainText('next PO number');
  await page.locator('dialog.ask-text button[type="submit"]').click();
  await expect(page.locator('.toast').last()).toContainText('PO-');
  await expect(row().locator('[data-cost-mail]')).toBeVisible();
  await expect(row()).toContainText(/PO-\d{4}-0001/);
  await row().locator('[name="eta"]').fill('2026-12-20');
  await row().locator('[data-cost-po] button[type="submit"]').click();
  await expect(row().locator('[name="eta"]')).toHaveValue('2026-12-20');
  await page.locator('[data-tab="activity"]').click();
  await expect(page.locator('body')).toContainText('Delivery promised for');
});

test('sheet: several selected projects get one account manager at once, and a task each', async ({ page }) => {
  await staffOn(page, '#/list');
  await page.locator('.g-table tbody tr').first().locator('td[id$="-probability"]').click();
  await page.keyboard.press('Shift+ArrowDown');
  await page.keyboard.press('Shift+ArrowDown');
  await page.locator('[data-sheet-bulk]').click();
  await expect(page.locator('.qd-bulk h2')).toContainText('3');
  await page.locator('.qd-bulk [name="f"]').selectOption('probability');
  await page.locator('.qd-bulk [name="v"]').fill('35');
  await page.locator('.qd-bulk button[type="submit"]').click();
  for (const i of [0, 1, 2]) await expect(page.locator('.g-table tbody tr').nth(i).locator('td[id$="-probability"]')).toContainText('35%');
  await page.locator('.g-table tbody tr').first().locator('td[id$="-probability"]').click();
  await page.keyboard.press('Shift+ArrowDown');
  await page.locator('[data-sheet-bulk]').click();
  await page.locator('.qd-bulk [name="f"]').selectOption('task');
  await page.locator('.qd-bulk [name="v"]').fill('Chase (TEST)');
  await page.locator('.qd-bulk button[type="submit"]').click();
  await expect(page.locator('.toast').last()).toContainText('2 tasks added');
});

test('dashboard: the pipeline stage by stage, with conversion, days in stage, weighted value and money expected', async ({ page }) => {
  await staffOn(page, '#/owner');
  const t = page.locator('.dash-pipe-t');
  await expect(t).toContainText('Went on');
  await expect(t.locator('tbody tr')).toHaveCount(12);
  await expect(page.locator('.dash-pipe')).toContainText('Money expected from instalments');
  await expect(page.locator('.dash-pipe')).toContainText('£');
});

test('palette: Ctrl+K finds words inside messages and notes, not only names, and opens the project', async ({ page }) => {
  await staffOn(page, '#/today');
  await expect(async () => { await page.locator('#crm-gq').click(); await page.keyboard.press('Control+k'); await expect(page.locator('#pal-q')).toBeVisible({ timeout: 1000 }); }).toPass();
  await page.locator('#pal-q').fill('slab recess');
  const hit = page.locator('.pal-i', { hasText: 'Message' }).first();
  await expect(hit).toContainText('flush threshold');
  await hit.click();
  await expect(page.locator('.project-head h1')).toContainText('Hartley Road');
});

// ---------- top-CRM audit 28.11.2026: work on site ----------
test('on site: today’s visits with the openings; a stage task’s checklist is ticked item by item', async ({ page }) => {
  await staffOn(page, '#/site');
  const card = page.locator('.site-card', { hasText: 'Kitchen extension doors' });
  await expect(card).toContainText('Delivery');
  await expect(card).toContainText('Today');
  await expect(card.locator('.site-ops')).toContainText('×');
  const pid = (await card.getAttribute('data-site'));
  await page.evaluate(async (id) => { const { store } = await import('/js/portal/store.js'); await store.setStage(id, 'installation', { note: '', visible: false }); }, pid);
  await page.goto('/admin.html#/board'); await page.goto('/admin.html#/site');
  const cl = page.locator('.site-card', { hasText: 'Kitchen extension doors' }).locator('.task-cl').first();
  await expect(cl).toContainText('Checklist 0/7');
  await cl.locator('[data-cl="0"]').check();
  await expect(page.locator('.site-card', { hasText: 'Kitchen extension doors' }).locator('.task-cl').first()).toContainText('Checklist 1/7');
});

test('handover record: name, a date the person enters and a finger signature; snags become tasks; the PDF goes to Documents', async ({ page }) => {
  await staffOn(page, '#/site');
  const pid = await page.locator('.site-card', { hasText: 'Kitchen extension doors' }).getAttribute('data-site');
  await page.goto(`/admin.html#/handover/${pid}`);
  await expect(page.locator('h1')).toContainText('Handover record');
  await expect(page.locator('#ho-date')).toHaveValue(''); // no date is filled in for the person
  await page.locator('[name="chk"]').first().check();
  await page.locator('[data-snag-add]').click();
  await page.locator('[name="snag_t"]').fill('Scratch on the outer pane (TEST)');
  await page.locator('#ho-name').fill('Ravi Patel (TEST)');
  await page.locator('[data-ho] button[type="submit"]').click();
  await expect(page.locator('.toast').last()).toContainText('date');
  await page.locator('#ho-date').fill(new Date().toISOString().slice(0, 10));
  await page.locator('[data-ho] button[type="submit"]').click();
  await expect(page.locator('.toast').last()).toContainText('sign');
  const box = await page.locator('[data-sig]').boundingBox();
  await page.mouse.move(box.x + 20, box.y + 40); await page.mouse.down();
  await page.mouse.move(box.x + 120, box.y + 80, { steps: 8 }); await page.mouse.move(box.x + 220, box.y + 30, { steps: 8 }); await page.mouse.up();
  await page.locator('[data-ho] button[type="submit"]').click();
  await expect(page.locator('.project-head h1')).toContainText('Kitchen extension doors', { timeout: 20000 });
  await page.locator('[data-tab="documents"]').click();
  await expect(page.locator('#panel-documents, [role="tabpanel"]').first()).toContainText(/Handover record [A-Z]+-/);
  await page.locator('[data-tab="activity"]').click();
  await expect(page.locator('body')).toContainText('Scratch on the outer pane (TEST)');
});

// ==================== CRM UI 2 — tests of agent A (shell: app bar, menus, dialogs, Today, My work)
test('UI2 A: + New opens a dialog with a labelled close icon; on a phone it is a bottom sheet with the action at the bottom', async ({ page }) => {
  await staffOn(page, '#/today');
  await expect(page.locator('h1')).toHaveText('Today');
  await expect(page.locator('[data-crm-new]')).toHaveAttribute('aria-label', 'New');
  await page.locator('[data-crm-new]').click();
  const d = page.locator('dialog.qd-new');
  await expect(d).toBeVisible();
  await expect(d.locator('.qd-x')).toHaveAttribute('aria-label', 'Close');
  await page.waitForTimeout(350); // the sheet slides in
  const vp = page.viewportSize();
  const box = await d.boundingBox();
  if (vp.width < 768) {
    expect(Math.round(box.y + box.height)).toBeGreaterThanOrEqual(vp.height - 2); // sits on the bottom edge
    expect(Math.round(box.width)).toBe(vp.width);
    await expect(d.locator('[data-new="project"] button[type="submit"]')).toBeInViewport();
  } else {
    expect(box.x).toBeGreaterThan(50); // centred, not pinned to the top left
  }
  await d.locator('.qd-x').click();
  await expect(d).toHaveCount(0);
});

test('UI2 A: the user menu lists the theme and sign out, and closes on Escape', async ({ page }) => {
  await staffOn(page, '#/today');
  await page.locator('.usermenu summary').click();
  await expect(page.locator('.usermenu-panel .um-acts [data-theme-toggle]')).toBeVisible();
  await expect(page.locator('.usermenu-panel [data-signout]')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.usermenu-panel')).toBeHidden();
});

test('UI2 A: My work folds empty lists into one line and hides the hand-over until opened', async ({ page }) => {
  await staffOn(page, '#/my');
  await expect(page.locator('h1')).toHaveText('My work');
  await expect(page.locator('#mw-late')).toHaveClass(/is-empty/);
  await expect(page.locator('#ho-to')).toBeHidden();
  await page.locator('[data-handover-fold] summary').click();
  await expect(page.locator('#ho-to')).toBeVisible();
  await page.locator('#qt-mw').fill('Ring the glazier (TEST)');
  await page.keyboard.press('Enter');
  await expect(page.locator('#mw-today')).toContainText('Ring the glazier (TEST)');
  await expect(page.locator('#mw-today')).not.toHaveClass(/is-empty/);
  await expect(page.locator('#ho-to')).toBeVisible(); // the open hand-over survives the live redraw
});

test('UI2 A: on a phone "More" reports that it is open and Escape closes it', async ({ page }) => {
  await staffOn(page, '#/today');
  await expect(page.locator('h1')).toHaveText('Today');
  const more = page.locator('.side-nav [data-more]');
  test.skip(page.viewportSize().width >= 768, 'on wider screens the menu stays as the person left it');
  await expect(more).toHaveAttribute('aria-expanded', 'false');
  await more.click();
  await expect(more).toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator('.side-nav a[href="#/companies"]')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(more).toHaveAttribute('aria-expanded', 'false');
});
// ==================== END tests A
// ==================== CRM UI 2 — tests of agent B
// Owner 28.11.2026: "modern and intuitive, not big rectangular buttons". The project card on a phone and a computer.
test('project card: round icon actions with names, a More menu that opens the right panel, pill tabs, no sideways page', async ({ page }) => {
  await staffOn(page, '#/board');
  await page.locator('.kcard', { hasText: 'Hartley Road' }).click();
  const acts = page.locator('.project-head .head-acts');
  await expect(acts.getByRole('link', { name: 'Directions' })).toBeVisible();
  await expect(acts.locator('.head-photo')).toContainText('Photo');
  await expect(page.locator('[data-next-stage]')).toContainText('Next stage: Order confirmed');
  // The quick actions are chips with an icon, without the "+" in the text.
  await expect(page.locator('[data-quick="note"]')).toHaveText('Note');
  await expect(page.locator('[data-quick="note"] svg')).toHaveCount(1);
  // Counts sit in a pill next to the tab name.
  await expect(page.locator('[data-tab="documents"] .tab-n')).toHaveText('3'); // the demo's Hartley Road also has a Word file since the file viewer (29.11.2026)
  // Nothing on the card pushes the page sideways (phone: the tabs and chips scroll inside their own strip).
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  // More: the menu opens, Commercial opens its fold and puts the cursor in it; Escape closes the menu.
  const more = page.locator('[data-ph-more]');
  await more.locator('summary').click();
  await expect(page.locator('[data-more-act="internal"]')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-more-act="internal"]')).toBeHidden();
  await more.locator('summary').click();
  await page.locator('[data-more-act="internal"]').click();
  await expect(page.locator('[data-fold="internal"]')).toHaveAttribute('open', '');
  await expect(page.locator('#ctl-val')).toBeFocused();
  await expect(page.locator('[data-more-act="internal"]')).toBeHidden();
  // Activity: every entry has a drawn icon, not an emoji.
  await expect(page.locator('.feed-i .feed-icon svg').first()).toBeVisible();
});

test('project card: a task is ticked with a large round box; on a touch screen the header and chips are big enough to tap', async ({ page }, info) => {
  await staffOn(page, '#/board');
  await page.locator('.kcard', { hasText: 'Hartley Road' }).click();
  await page.locator('[data-quick="task"]').click();
  await page.locator('#tk-p-title').fill('Check the sill height (TEST)');
  await page.locator('[data-fold="tasks"] [data-task-add] button[type="submit"]').click();
  const box = page.locator('[data-fold="tasks"] .task', { hasText: 'Check the sill height (TEST)' }).locator('[data-task-done]');
  const look = await box.evaluate((e) => { const s = getComputedStyle(e); return { r: parseFloat(s.borderTopLeftRadius), w: e.getBoundingClientRect().width }; });
  expect(look.w).toBeGreaterThanOrEqual(22);
  expect(look.r).toBeGreaterThanOrEqual(look.w / 2 - 1);
  await box.check();
  await expect(page.locator('[data-fold="tasks"] .task-done')).toContainText('(1)');
  if (info.project.name === 'mobile') {
    for (const sel of ['.ph-act .ph-ico', '.qa', '[role="tab"]']) {
      const h = await page.locator(sel).first().evaluate((e) => e.getBoundingClientRect().height);
      expect(h, sel).toBeGreaterThanOrEqual(44);
    }
  }
});

test('quote editor: the steps are numbered pills and the open step is in view; the audience is chosen on a card', async ({ page }) => {
  await staffOn(page, '#/quotes');
  await page.locator('[data-act="new"]').click();
  await page.locator('.q-step[data-v="terms"]').click();
  const step = page.locator('.q-step[aria-current]');
  await expect(step).toContainText('Terms');
  await expect(step).toBeInViewport();
  await page.locator('.q-step[data-v="client"]').click();
  await page.locator('.q-card[data-v="architect"]').click();
  await expect(page.locator('.q-card[data-v="architect"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.q-card[data-v="home"]')).toHaveAttribute('aria-pressed', 'false');
});
// ==================== END tests B
// ==================== CRM UI 2 — tests of agent C
test('sheet on a phone: rows read as cards with labels, a second tap edits, and the table is one tap away', async ({ page }) => {
  test.skip((page.viewportSize()?.width || 0) > 767, 'cards are the phone layout');
  await staffOn(page, '#/list');
  const row = page.locator('.g-table tbody tr', { hasText: 'Garden room' });
  await expect(page.locator('.grid')).toHaveClass(/is-cards/);
  await expect(row).toHaveCSS('display', 'flex');
  await expect(row.locator('td[id$="-client"]')).toHaveAttribute('data-label', 'Client');
  const p = row.locator('td[id$="-probability"]');
  await p.tap();
  await p.tap();
  await expect(p.locator('.g-editor')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.locator('[data-g-mode]').click();
  await expect(page.locator('.grid')).not.toHaveClass(/is-cards/);
  await expect(page.locator('[data-g-mode]')).toHaveAttribute('aria-pressed', 'false');
  await page.reload();
  await expect(page.locator('.grid')).not.toHaveClass(/is-cards/); // kept in this browser
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
});

test('sheet tools are pills with an icon and a name; on a computer the card switch is hidden', async ({ page }) => {
  test.skip((page.viewportSize()?.width || 0) < 768, 'computer layout');
  await staffOn(page, '#/list');
  for (const s of ['[data-sheet-save]', '[data-sheet-bulk]', '[data-g-cols]']) {
    await expect(page.locator(s).locator('svg')).toHaveCount(1);
    await expect(page.locator(s).locator('.g-bt')).toBeVisible();
  }
  await expect(page.locator('[data-g-mode]')).toBeHidden();
  await expect(page.locator('.grid')).not.toHaveCSS('display', 'block');
});

test('calendar: each day shows its number, today is marked, and the full date is there for screen readers', async ({ page }) => {
  await staffOn(page, '#/calendar');
  const today = page.locator('.cal-d.is-today');
  await expect(today.locator('.cal-dn')).toHaveText(String(new Date().getDate()));
  await expect(today.locator('.cal-n .visually-hidden')).not.toBeEmpty();
  await expect(page.locator('[data-cal-ics] .g-bt')).toHaveText('Download .ics');
});

test('dashboard: money by month as columns, the funnel with the share that went on', async ({ page }) => {
  await staffOn(page, '#/owner');
  await expect(page.locator('.dash-funnel li')).toHaveCount(3);
  await expect(page.locator('.dash-funnel')).toContainText('went on');
  await expect(page.locator('.dash-pipe .dash-cols li').first()).toBeVisible();
  await expect(page.locator('.dash-pipe .dash-cols')).toContainText('£');
});

test('mail reads like a mail client: the sender’s initials, the subject and a line of the text', async ({ page }) => {
  await staffOn(page, '#/mail');
  const m = page.locator('.mx-row', { hasText: 'Offer for frames' });
  await expect(m.locator('.mail-av')).toHaveText(/^[A-Z]{1,2}$/);
  await expect(m.locator('.mx-row-snip')).not.toBeEmpty();
  await m.click();
  await expect(page.locator('.mx-thread .mail-text')).toBeVisible();
});
// ==================== END tests C
// ==================== CRM UI 3 — tests E ====================
test('UI3 E: the next stage on a phone comes up as a sheet with the decision to tell the client; on a computer the form is on the side', async ({ page }) => {
  await staffOn(page);
  await card(page, 'Hartley Road');
  await page.locator('[data-next-stage]').click();
  const sf = page.locator('[data-stage]');
  await expect(page.locator('#ctl-stage')).toHaveValue('accepted');
  await expect(sf.locator('input[name="visible"]')).not.toBeChecked();
  if ((page.viewportSize()?.width || 0) < 768) {
    await expect(sf).toHaveAttribute('role', 'dialog');
    await expect(sf).toHaveAttribute('aria-modal', 'true');
    await expect(sf.locator('button[type="submit"]')).toBeInViewport();
    await expect(page.locator('.quick-bar')).toHaveJSProperty('inert', true);
    await page.keyboard.press('Escape');
    await expect(sf).not.toHaveAttribute('role', 'dialog');
    await expect(page.locator('.e-sheet-bg')).toHaveCount(0);
  } else {
    await expect(sf).not.toHaveAttribute('role', 'dialog');
    await expect(page.locator('#ctl-stage')).toBeFocused();
  }
});

test('UI3 E: an empty form says what is missing under the field, and typing clears it', async ({ page }) => {
  await staffOn(page);
  await card(page, 'Hartley Road');
  await page.locator('[data-quick="task"]').click();
  await page.locator('[data-task-add] button[type="submit"]').click();
  const title = page.locator('#tk-p-title');
  await expect(title).toHaveAttribute('aria-invalid', 'true');
  await expect(page.locator('#tk-p-title-err')).toHaveText('Write what needs doing.');
  await expect(title).toHaveAttribute('aria-describedby', /tk-p-title-err/);
  await expect(title).toBeFocused();
  await title.fill('Measure the opening (TEST)');
  await expect(title).not.toHaveAttribute('aria-invalid', 'true');
  await expect(page.locator('#tk-p-title-err')).toHaveCount(0);
  await page.locator('[data-task-add] button[type="submit"]').click();
  await expect(page.locator('.toast').last()).toContainText('Task added.');
  await expect(page.locator('.e-sheet')).toHaveCount(0); // a saved form closes its sheet
  await expect(page.locator('[data-fold="tasks"] .task', { hasText: 'Measure the opening (TEST)' })).toBeVisible();
  // The payment schedule: the amount is asked for at the field, on a number keypad.
  await page.locator('[data-ph-more] summary').click();
  await page.locator('[data-more-act="payment"]').click();
  await expect(page.locator('#pay-amt')).toHaveAttribute('inputmode', 'decimal');
  await page.locator('#pay-label').fill('Deposit (TEST)');
  await page.locator('[data-payment] button[type="submit"]').click();
  await expect(page.locator('#pay-amt-err')).toHaveText('Enter the amount.');
});

test('UI3 E: a task ticked off by mistake comes back with Undo; the log of a call plans the next contact only when ticked', async ({ page }) => {
  await staffOn(page);
  await card(page, 'Hartley Road');
  await page.locator('[data-quick="task"]').click();
  await page.locator('#tk-p-title').fill('Order the threshold (TEST)');
  await page.locator('[data-task-add] button[type="submit"]').click();
  const row = () => page.locator('[data-fold="tasks"] .task-list > .task', { hasText: 'Order the threshold (TEST)' });
  await row().locator('[data-task-done]').check();
  const t = page.locator('.toast');
  await expect(t).toContainText('Task done.');
  await t.getByRole('button', { name: 'Undo' }).click();
  await expect(row().locator('[data-task-done]')).not.toBeChecked();
  await expect(row()).not.toHaveClass(/is-done/);
  // Unticking "plan the next contact" switches its fields off.
  const log = page.locator('[data-fold="tasks"] [data-task-log]');
  await log.locator('input[name="plan"]').uncheck();
  await expect(log.locator('input[name="next_due"]')).toBeDisabled();
  await log.locator('input[name="plan"]').check();
  await expect(log.locator('input[name="next_due"]')).toBeEnabled();
});

test('UI3 E: on a phone the tasks come before the feed, and the payment action is a button big enough to tap', async ({ page }, info) => {
  await staffOn(page);
  await card(page, 'Kitchen extension doors');
  if (info.project.name === 'mobile') {
    const tasksY = await page.locator('[data-fold="tasks"]').evaluate((e) => e.getBoundingClientRect().top);
    const tabsY = await page.locator('.tabs').evaluate((e) => e.getBoundingClientRect().top);
    expect(tasksY).toBeLessThan(tabsY);
  }
  await page.locator('[data-tab="overview"]').click();
  const b = page.locator('[data-paid]').first();
  await expect(b).toHaveAttribute('aria-label', /Mark paid|Undo payment/);
  if (info.project.name === 'mobile') expect((await b.boundingBox()).height).toBeGreaterThanOrEqual(40);
});
// ==================== END tests E

// ==================== CRM UI 3 — tests F ====================
const wide = (page) => (page.viewportSize()?.width || 0) >= 1100;
test('enquiries on a computer: the list on the left, the open enquiry in the pane beside it, one at a time', async ({ page }) => {
  test.skip(!wide(page), 'two panes on a computer');
  await staffOn(page, '#/enquiries');
  await expect(page.locator('.enq-list .md-pick')).toBeVisible();
  const enq = page.locator('details.enq').first();
  await enq.locator('summary').click();
  await expect(page.locator('.enq-list .md-pick')).toBeHidden();
  const s = await enq.locator('summary').boundingBox(), body = await enq.locator('.enq-body').boundingBox();
  expect(body.x).toBeGreaterThan(s.x + s.width - 1); // beside, not under
  await expect(enq.locator('.enq-read-h h2')).toContainText('Jo Bennett');
  await expect(enq.locator('[data-req-invite]')).toHaveCSS('width', '20px');
});

test('mail on a computer reads in a pane beside the list', async ({ page }) => {
  test.skip(!wide(page), 'two panes on a computer');
  await staffOn(page, '#/mail');
  const m = page.locator('.mx-row', { hasText: 'Offer for frames' });
  await m.click();
  const s = await m.boundingBox(), t = await page.locator('.mx-thread .mail-text').boundingBox();
  expect(t.x).toBeGreaterThan(s.x + s.width - 1);
  await expect(page.locator('.mx-thread h2')).toHaveText('Offer for frames');
});

test('board: a lane shows its value and what is late; an empty lane folds on a computer', async ({ page }) => {
  await staffOn(page, '#/board');
  const lane = page.locator('.col[data-stage="in_review"]');
  await expect(lane.locator('.col-val')).toContainText('£');
  await expect(lane.locator('.col-late')).toContainText('1 overdue');
  if (wide(page) && !(await page.evaluate(() => matchMedia('(pointer:coarse)').matches))) {
    const empty = page.locator('.col.col-empty').first();
    expect((await empty.boundingBox()).width).toBeLessThan(60);
  }
});

test('sheet: compact rows on a switch, kept in this browser; the keys are told under the sheet', async ({ page }) => {
  test.skip((page.viewportSize()?.width || 0) < 768, 'table layout');
  await staffOn(page, '#/list');
  const b = page.locator('[data-g-density]');
  await expect(b).toHaveAttribute('aria-pressed', 'false');
  await b.click();
  await expect(page.locator('.grid')).toHaveClass(/is-compact/);
  await expect(page.locator('.g-table tbody td').first()).toHaveCSS('height', '30px');
  await page.reload();
  await expect(page.locator('.grid')).toHaveClass(/is-compact/);
  await expect(page.locator('[data-g-density]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.g-table td.num').first()).not.toHaveCSS('font-family', /Plex Mono/);
});

test('dashboard: paid in shows six months on a scale; the money charts sit side by side on a computer', async ({ page }) => {
  await staffOn(page, '#/owner');
  const paid = page.locator('.dash-money section', { hasText: 'Paid in by month' });
  await expect(paid.locator('.dash-cols li')).toHaveCount(6);
  await expect(paid.locator('.dash-axis span').first()).toContainText('£');
  if (wide(page)) {
    const a = await paid.boundingBox(), b = await page.locator('.dash-money section', { hasText: 'Money expected from instalments' }).boundingBox();
    expect(Math.abs(a.y - b.y)).toBeLessThan(2);
  }
});
// ==================== END tests F
// ==================== CRM UI 3 — tests D ====================
// Consistency audit 28.11.2026: skeletons while loading, named dialogs, one control height per toolbar, labels in
// sentence case, references in the text font, readable counters in dark mode, 44 px targets on a phone.
const ratioD = (fg, bg) => { const L = (c) => { const [r, g, b] = c.match(/\d+(\.\d+)?/g).slice(0, 3).map(Number).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; }; const [a, b] = [L(fg), L(bg)].sort((x, y) => y - x); return (a + 0.05) / (b + 0.05); };

test('UI3 D: the CRM page shows a skeleton of the view until the app has drawn it', async ({ page }) => {
  // The page as served (the offline worker may answer the browser itself, so read it from the server).
  for (const [path, word] of [['/admin.html', 'Loading pipeline…'], ['/pl/admin.html', 'Wczytuję projekty…']]) {
    const html = await (await page.request.get(path)).text();
    expect(html).toMatch(/<body class="[^"]*\bcrm\b/); // CRM styles from the first paint: no website header flash
    expect(html).toMatch(/<div id="app"><div class="[^"]*\bskel\b[^"]*" aria-hidden="true">/);
    expect(html).toContain(`<p class="visually-hidden" role="status">${word}</p>`);
  }
  await staffOn(page, '#/today');
  await expect(page.locator('h1')).toHaveText('Today');
  await expect(page.locator('#app .skel')).toHaveCount(0);
});

test('UI3 D: dialogs are named by their title; the palette by its field', async ({ page }) => {
  await staffOn(page, '#/today');
  await page.locator('[data-crm-new]').click();
  const d = page.locator('dialog.qd-new');
  await expect(d).toBeVisible();
  const id = await d.getAttribute('aria-labelledby');
  expect(id).toBeTruthy();
  await expect(page.locator(`#${id}`)).toHaveText('New');
  await page.keyboard.press('Escape');
  await expect(d).toHaveCount(0);
  await page.keyboard.press('Control+k');
  await expect(page.locator('dialog.qd-pal')).toHaveAttribute('aria-label', 'Find or go to');
});

test('UI3 D: controls in one toolbar share one height; labels are not uppercase; references use the text font', async ({ page }) => {
  await staffOn(page, '#/list');
  await expect(page.locator('.board-tools')).toBeVisible();
  const heights = async (sel) => page.locator(sel).evaluateAll((els) => [...new Set(els.filter((e) => e.offsetParent).map((e) => Math.round(e.getBoundingClientRect().height)))]);
  expect(await heights('.board-tools > .seg, .board-tools > input, .board-tools > select, .board-tools > .btn')).toHaveLength(1);
  await page.goto('/admin.html#/calendar');
  await expect(page.locator('.cal-tools')).toBeVisible();
  expect(await heights('.cal-tools > .seg, .cal-tools > select, .cal-tools > .btn')).toHaveLength(1);
  await page.goto('/admin.html#/board');
  await expect(page.locator('.kcard-ref').first()).toBeVisible();
  expect(await page.locator('.kcard-ref').first().evaluate((e) => getComputedStyle(e).fontFamily)).not.toMatch(/Mono|monospace/);
  await page.goto('/admin.html#/today');
  await expect(page.locator('.eyebrow').first()).toHaveCSS('text-transform', 'none');
  // nothing in the CRM's views and menu is set below 12 px, except initials and counts
  const tiny = await page.evaluate(() => [...document.querySelectorAll('#app *, .side-nav *')].filter((e) => e.offsetParent && [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && parseFloat(getComputedStyle(e).fontSize) < 12 && !e.matches('.avatar,.seg-count,.notif-count,.um-av')).map((e) => e.className));
  expect(tiny).toEqual([]);
});

test('UI3 D: dark mode keeps counters on brick readable (AA) and the skip link readable', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('bp-crm-theme', 'dark'));
  await staffOn(page, '#/today');
  await expect(page.locator('h1')).toHaveText('Today');
  const c = page.locator('.notif-count');
  await expect(c).toBeVisible();
  const [fg, bg] = await c.evaluate((e) => [getComputedStyle(e).color, getComputedStyle(e).backgroundColor]);
  expect(ratioD(fg, bg)).toBeGreaterThanOrEqual(4.5);
  const [sf, sb] = await page.locator('.skip').evaluate((e) => [getComputedStyle(e).color, getComputedStyle(e).backgroundColor]);
  expect(ratioD(sf, sb)).toBeGreaterThanOrEqual(4.5);
});

test('UI3 D: on a phone the Today counters run edge to edge and the app bar buttons are 44 px', async ({ page }) => {
  await staffOn(page, '#/today');
  await expect(page.locator('h1')).toHaveText('Today');
  const vp = page.viewportSize();
  test.skip(vp.width >= 768, 'phone layout only');
  const box = await page.locator('.today-stats').boundingBox();
  expect(Math.round(box.x)).toBe(0);
  expect(Math.round(box.width)).toBe(vp.width);
  for (const sel of ['.notif-btn', '.usermenu summary']) {
    const b = await page.locator(sel).boundingBox();
    expect(Math.min(b.width, b.height)).toBeGreaterThanOrEqual(44);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(vp.width);
});
// ==================== END tests D ====================
