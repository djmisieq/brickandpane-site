import { test, expect } from './fixtures.js';

test('CRM keyboard navigation and inbox stay usable across layouts', async ({page}) => {
  await page.goto('/pl/admin.html#/mail');
  await page.locator('[data-demo-login="staff"]').click();
  await expect(page.locator('.mx-row').first()).toBeVisible();
  const more = page.locator('.side-more');
  await more.focus();
  await page.keyboard.press('Enter');
  await expect(more).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('Tab');
  await expect(page.locator('.side-list a[href="#/enquiries"]')).toBeFocused();
  await more.click();
  await expect(page.locator('#crm-gq')).toHaveAttribute('placeholder','Szukaj w CRM');
  await page.locator('.mx-row').first().click();
  await expect(page.locator('.mx-thread h2').first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('Calendar owner is readable and a task can be added by touch', async ({page}) => {
  await page.goto('/pl/admin.html#/calendar');
  await page.locator('[data-demo-login="staff"]').click();
  const who = page.locator('#cal-who');
  await expect(who).toBeVisible();
  expect((await who.boundingBox()).width).toBeGreaterThan(100);
  await page.evaluate(() => location.hash = '#/my');
  await page.locator('#qt-mw').fill('Telefon do klienta');
  await page.locator('[data-quick-task] button[type=submit]').click();
  await expect(page.locator('#qt-mw')).toHaveValue('');
});

test('New person continues to the selected company and focuses the form', async ({page}) => {
  await page.goto('/admin.html#/companies?new=person');
  await page.locator('[data-demo-login="staff"]').click();
  await page.locator('#co-name').fill('Example UK Ltd');
  await page.locator('#co-name').press('Enter');
  await expect(page.locator('[data-person-add] input').first()).toBeFocused();
  await expect(page).not.toHaveURL(/new=person/);
});

test('Mailbox controls have names and Escape restores focus', async ({page}) => {
  await page.goto('/admin.html#/mail');
  await page.locator('[data-demo-login="staff"]').click();
  const settings = page.getByRole('button', {name:'Mailboxes and contacts',exact:true});
  await settings.click();
  await expect(page.locator('#mx-settings')).toBeVisible();
  await page.locator('[data-mx-settings-close]').press('Escape');
  await expect(settings).toBeFocused();
  await expect(settings).toHaveAttribute('aria-expanded','false');
});

test('A reply fits a narrow phone and starts above quoted history', async ({page},info) => {
  test.skip(info.project.name !== 'mobile', 'narrow phone');
  await page.setViewportSize({width:320,height:640});
  await page.goto('/pl/admin.html#/mail');
  await page.locator('[data-demo-login="staff"]').click();
  await page.locator('.mx-row').first().click();
  await page.locator('.mx-acts [data-mx-act="reply"]').click();
  const body = page.locator('#mx-c-text');
  await expect(body).toBeFocused();
  expect(await body.evaluate(el=>el.selectionStart)).toBe(0);
  const panel = page.locator('.mx-compose');
  expect(await panel.evaluate(el=>el.scrollWidth <= el.clientWidth)).toBe(true);
  await panel.locator('[data-mx-x]').click();
  await expect(panel).toBeHidden();
});

test('Quick task requires an explicit project match when typing a project', async ({page}) => {
  await page.goto('/admin.html#/mail');
  await page.locator('[data-demo-login="staff"]').click();
  await page.locator('[data-crm-new]').click();
  await page.locator('[data-new-kind=task]').last().click();
  await page.locator('#qt-title').fill('Review scope');
  const project = page.locator('#qt-project');
  await project.fill('No such project');
  await page.locator('[data-new="task"] button[type=submit]').click();
  await expect(project).toHaveAttribute('aria-invalid','true');
  await project.fill('Dulwich');
  await page.locator('[data-new="task"] [role=option]').first().click();
  await expect(page.locator('#qt-project-v')).not.toHaveValue('');
  await page.locator('[data-new="task"] button[type=submit]').click();
  await expect(page.locator('.qd-new')).toBeHidden();
});

test('Editing the project in a reply cannot silently file it under the old project', async ({page}) => {
  await page.goto('/admin.html#/mail');
  await page.locator('[data-demo-login="staff"]').click();
  await page.locator('.mx-row').first().click();
  await page.locator('.mx-acts [data-mx-act="reply"]').click();
  await page.locator('#mx-c-text').fill('Review scope');
  await page.locator('[data-mw-det]').click(); // mailbox, subject and project of an answer are folded
  const project = page.locator('.mx-c-project [data-linker-input]');
  await project.fill('Dulwich');
  await page.locator('.mx-c-project [role=option]').first().click();
  await expect(page.locator('.mx-c-project [data-linker-value]')).not.toHaveValue('');
  await project.fill('Different job');
  await page.locator('[data-mx-review]').click();
  await expect(project).toHaveAttribute('aria-invalid','true');
  await expect(page.locator('[data-mx-review-step]')).toHaveCount(0);
});

test('Uploading a revision selects its own document even with identical filenames', async ({page}) => {
  await page.goto('/admin.html#/mail');
  await page.locator('[data-demo-login="staff"]').click();
  await page.locator('[data-mx-new]').click();
  await page.locator('.mx-c-project [data-linker-input]').fill('Dulwich');
  await page.locator('.mx-c-project [role=option]').first().click();
  const upload = page.locator('[data-mx-upload]');
  const picks = page.locator('[data-pick^="doc:"]:checked');
  for (const revision of ['first', 'second']) {
    await upload.setInputFiles({name:'revised.pdf',mimeType:'application/pdf',buffer:Buffer.from(revision)});
    await expect(picks).toHaveCount(1);
    const latest = await page.evaluate(() => JSON.parse(localStorage.getItem('bp-portal-demo-v5')).documents.at(-1));
    expect(latest.visible_to_client).toBeFalsy();
    await expect(picks).toHaveAttribute('data-pick', 'doc:' + latest.id);
    await picks.click();
    await expect(picks).toHaveCount(0);
  }
});

test('Search keeps project hits if one source fails and explains a missing message', async ({page}) => {
  await page.goto('/admin.html#/mail');
  await page.locator('[data-demo-login="staff"]').click();
  await expect(page.locator('.mx-row').first()).toBeVisible();
  await page.evaluate(async () => {
    const {store} = await import('/js/portal/store.js');
    store.search = async () => { throw new Error('test failure'); };
    location.hash = '#/search/Dulwich';
  });
  await expect(page.locator('#search-results')).toContainText('Garden room, Dulwich');
  await expect(page.getByText('Some search results could not be loaded.',{exact:false}).first()).toBeVisible();
  await page.evaluate(() => location.hash = '#/mail/no-such-message');
  await expect(page.getByText('This email could not be found in the loaded messages.',{exact:false}).first()).toBeVisible();
});

test('Project upload distinguishes internal approval drafts from files visible to clients', async ({page}) => {
  await page.goto('/admin.html#/board');
  await page.locator('[data-demo-login="staff"]').click();
  await page.locator('.kcard', {hasText:'Hartley Road'}).click();
  await page.locator('[data-quick="doc"]').click();
  const form = page.locator('[data-doc]');
  await form.locator('#ctl-file').setInputFiles({name:'internal.pdf',mimeType:'application/pdf',buffer:Buffer.from('internal')});
  await form.locator('[name=approval]').check();
  await expect(form.locator('[data-approval-hint]')).toBeVisible();
  await expect(form.locator('[name=visible]')).not.toBeChecked();
  await form.locator('button[type=submit]').click();
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('bp-portal-demo-v5')).documents.at(-1)?.title)).toBe('internal.pdf');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('bp-portal-demo-v5')).documents.at(-1).visible_to_client)).toBeFalsy();
});

test('Client and internal drafts stay separate when switching audiences', async ({page}) => {
  await page.goto('/admin.html#/board');
  await page.locator('[data-demo-login="staff"]').click();
  await page.locator('.kcard', {hasText:'Hartley Road'}).click();
  await page.locator('[data-tab="messages"]').click();
  const body = page.locator('#msg-body');
  const mode = value => page.locator('.composer-mode input[value="' + value + '"]').check();
  await mode('internal');
  await body.fill('Team only');
  await mode('client');
  await expect(body).toHaveValue('');
  await body.fill('Survey booked');
  await mode('internal');
  await expect(body).toHaveValue('Team only');
  await mode('client');
  await expect(body).toHaveValue('Survey booked');
});

test('Replying from the inbox never copies a pending private note to the client', async ({page}) => {
  await page.goto('/admin.html#/board');
  await page.locator('[data-demo-login="staff"]').click();
  await page.locator('.kcard', {hasText:'Hartley Road'}).click();
  await page.locator('[data-tab="messages"]').click();
  const project = await page.evaluate(() => location.hash.split('?')[0]);
  const editor = page.locator('#msg-body');
  await expect(page.locator('.composer-mode input[value="internal"]')).toBeChecked();
  await editor.fill('For the team only');
  await page.evaluate(() => location.hash = '#/mail');
  await expect(page.locator('.mx-row').first()).toBeVisible();
  await page.evaluate(path => location.hash = path + '?tab=messages&reply=1', project);
  await expect(page.locator('.composer-mode input[value="client"]')).toBeChecked();
  await expect(editor).toHaveValue('');
  await expect(page).not.toHaveURL(/reply=1/);
  await page.locator('.composer-mode input[value="internal"]').check();
  await expect(editor).toHaveValue('For the team only');
});

test('A saved call is distinguished from a failed follow-up', async ({page}) => {
  await page.goto('/admin.html#/board');
  await page.locator('[data-demo-login="staff"]').click();
  await page.locator('.kcard', {hasText:'Hartley Road'}).click();
  await page.locator('[data-quick="call"]').click();
  const log = page.locator('[data-task-log]');
  await log.locator('[name=note]').fill('Discussed the site survey');
  await page.evaluate(async () => {
    const {store} = await import('/js/portal/store.js');
    window.testCallSaves = [];
    store.addTask = async task => {
      window.testCallSaves.push(!!task.done);
      if (!task.done) throw new Error('test failure');
    };
  });
  await log.locator('button[type=submit]').click();
  await expect(page.locator('.toast').last()).toContainText('Conversation saved. The next contact could not be scheduled.');
  await expect(log.locator('[name=note]')).toHaveValue('');
  expect(await page.evaluate(() => window.testCallSaves)).toEqual([true, false]);
});

test('An unfinished project lookup survives Cc and failed document checks block review until retry', async ({page}) => {
  await page.goto('/admin.html#/mail');
  await page.locator('[data-demo-login="staff"]').click();
  await page.locator('[data-mx-new]').click();
  await page.locator('#mx-c-to').fill('reader@example.com');
  const field = page.locator('.mx-c-project [data-linker-input]');
  await field.fill('Dulw');
  await page.locator('[data-mx-cc]').click();
  await expect(field).toHaveValue('Dulw');
  await page.evaluate(async () => {
    const {store} = await import('/js/portal/store.js');
    const original = store.getProject.bind(store);
    window.testRestoreProject = () => { store.getProject = original; };
    store.getProject = async () => { throw new Error('test document failure'); };
  });
  await field.fill('Dulwich');
  await page.locator('.mx-c-project [role=option]').first().click();
  await expect(page.locator('[data-mx-atts] [role="alert"]')).toHaveText('Could not load the project’s documents.');
  await page.locator('#mx-c-text').fill('Demo draft'); await page.locator('#mx-c-subj').fill('Demo'); // the server takes no email without a subject
  await page.locator('[data-mx-review]').click();
  await expect(page.locator('[data-mx-review-step]')).toHaveCount(0);
  await page.evaluate(() => window.testRestoreProject());
  await page.locator('[data-mx-review]').click();
  await expect(page.locator('[data-mx-review-step]')).toBeVisible();
});

test('On a narrow phone the snooze menu leaves the message header accessible', async ({page},info) => {
  test.skip(info.project.name !== 'mobile', 'narrow phone');
  await page.setViewportSize({width:320,height:700});
  await page.goto('/pl/admin.html#/mail');
  await page.locator('[data-demo-login="staff"]').click();
  await page.locator('.mx-row').first().click();
  const toggle = page.locator('[data-mc="state"] > summary');
  await toggle.click();
  await expect.poll(() => page.evaluate(() => {
    const menu = document.querySelector('[data-mc="state"] > .mc-m');
    return menu.getBoundingClientRect().bottom <= document.querySelector('.mx-acts').getBoundingClientRect().top;
  })).toBe(true);
  const menu = await page.locator('[data-mc="state"] > .mc-m').boundingBox();
  const sender = await page.locator('.mx-msg-h').first().boundingBox();
  expect(menu.y + menu.height).toBeLessThanOrEqual(sender.y);
  const date = page.locator('[data-mx-later-on]');
  await date.click({trial:true});
  await toggle.click();
  await page.locator('.mx-acts [data-mx-act="reply"]').click({trial:true});
});
