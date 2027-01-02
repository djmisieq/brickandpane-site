// Email when things go wrong (round 5 of the mail, 26.12.2026): slow answers, a request that fails half way, no connection,
// two people at once, a double click, a session that ends. Nothing lost, nothing done twice, nothing reported as done when it
// was not. The live store runs against a server inside the page (fake-live.js); no request leaves the computer.
import { test, expect } from '@playwright/test';
import { fakeLive } from './fake-live.js';

const row = (page, n) => page.locator(`.mx-row[data-thread="m${n}"]`);
const open = async (page, opts, hash = '#/mail') => { await fakeLive(page, opts); await page.goto(`/admin.html${hash}`); await expect(page.locator('[data-mx]')).toBeVisible(); };
const log = (page, kind, name) => page.evaluate(([k, n]) => window.fake.log.filter((x) => x.kind === k && x.name === n).length, [kind, name]);
// The server says no (or nothing) to what fits: a kind, a table or function, how many times it still works first.
const fail = (page, kind, name, { after = 0, how = 'lost', key = '' } = {}) => page.evaluate(([k, n, a, h, c]) => { let i = 0; window.fake.on = (x) => { if (x.kind !== k || (n && x.name !== n) || (c && !(c in (x.values || {})))) return null; i += 1; return i > a ? { error: h === 'lost' ? window.fake.drop : { message: h } } : null; }; }, [kind, name, after, how, key]);
const calm = (page) => page.evaluate(() => { window.fake.on = null; window.fake.offline = false; });

test('opening Email: each thing is asked once, in three steps, and nothing the first screen does not need', async ({ page }) => {
  await fakeLive(page, { emails: 450, projects: 30 }); await page.goto('/admin.html#/mail'); await expect(row(page, 0)).toBeVisible();
  const asked = await page.evaluate(() => window.fake.log.slice(0, window.fake.log.findIndex((x) => x.name === 'contact_requests') + 1 || undefined).map((x) => `${x.kind} ${x.name}`));
  const need = ['auth getUser', 'select profiles', 'select profiles', 'select notifications', 'rpc mail_list', 'rpc mail_extras', 'rpc portal_waiting', 'select mail_contacts', 'rpc mail_boxes_visible', 'rpc mail_unfetched_list', 'rpc mail_replying_list', 'rpc sync_health', 'rpc my_mail_boxes', 'rpc mail_drafts_mine', 'select projects', 'select project_internal', 'select project_owners'];
  // (profiles twice: mine, which says what I may see, and the team's names.) The enquiries come after the list, for the menu.
  expect(asked.filter((x) => x !== 'select contact_requests').sort()).toEqual([...need].sort());
  await expect.poll(() => log(page, 'select', 'contact_requests')).toBe(1);
  // The signature and the senders in Spam are read when their panel opens.
  expect(await log(page, 'select', 'mail_settings')).toBe(0);
  await page.locator('[data-mx-settings]').click(); await expect(page.locator('#mm-tpl')).toBeVisible();
  expect(await log(page, 'select', 'mail_settings')).toBe(1);
});

test('the bell or the list of projects not answering does not take Email away', async ({ page }) => {
  await fakeLive(page, {});
  await page.addInitScript(() => { const i = setInterval(() => { if (!window.fake) return; clearInterval(i); window.fake.on = (x) => (['notifications', 'projects', 'contact_requests'].includes(x.name) ? { error: window.fake.drop } : null); }, 0); });
  await page.goto('/admin.html#/mail');
  await expect(row(page, 1)).toBeVisible(); await expect(page.locator('[data-mail-failed]')).toBeVisible(); await expect(page.locator('.side-list')).toBeVisible();
  await calm(page); await page.locator('[data-mail-retry]').first().click(); await expect(page.locator('[data-mail-failed]')).toHaveCount(0); await expect(row(page, 1)).toBeVisible();
});

test('a connection lost with an expired key is not a sign-out; a real end of the session is', async ({ page }) => {
  await open(page);
  await page.evaluate(() => { window.fake.authError = Object.assign(new Error('Failed to fetch'), { name: 'AuthRetryableFetchError' }); window.fake.say('mail_messages'); });
  await page.waitForTimeout(800); await expect(row(page, 1)).toBeVisible(); expect(page.url()).toContain('admin.html');
  await page.evaluate(() => { location.hash = '#/today'; }); await expect(page.locator('[data-retry]')).toBeVisible(); expect(page.url()).toContain('admin.html');
  await page.evaluate(() => { window.fake.authError = null; location.hash = '#/mail/m1'; }); await expect(page.locator('#mx-subj')).toBeVisible();
  await page.evaluate(() => window.fake.signOut()); await page.waitForURL(/login\.html\?next=/); expect(decodeURIComponent(page.url())).toContain('admin.html#/mail/m1');
});

test('a slow answer from before a change never draws over the newer one', async ({ page }) => {
  await open(page);
  // The first reading waits; a colleague closes a conversation and the second reading comes back sooner.
  await page.evaluate(() => { let n = 0; window.fake.on = (x) => (x.name === 'portal_waiting' && ++n === 1 ? new Promise((r) => { window.late = () => r(null); }) : null); window.fake.say('mail_messages'); });
  await expect.poll(() => page.evaluate(() => !!window.late)).toBe(true); await page.waitForTimeout(200);
  await page.evaluate(() => { window.fake.tables.mail_messages[2].handled_at = new Date().toISOString(); window.fake.say('mail_messages'); });
  await expect(row(page, 2)).toHaveCount(0);
  await page.evaluate(() => { window.back = 0; new MutationObserver(() => { if (document.querySelector('.mx-row[data-thread="m2"]')) window.back += 1; }).observe(document.body, { childList: true, subtree: true }); window.late(); });
  await page.waitForTimeout(700); expect(await page.evaluate(() => window.back)).toBe(0); await expect(row(page, 2)).toHaveCount(0);
});

test('a chunk of archived or hidden emails goes through and Undo covers what went', async ({ page }) => {
  await open(page, { emails: 3 });
  const r = await page.evaluate(async () => {
    const { perform, takeBack } = await import('/js/portal/mail-bulk.js'), f = window.fake;
    f.tables.mail_messages.push(...Array.from({ length: 150 }, (_, i) => ({ ...f.tables.mail_messages[0], id: `x${i}` })));
    const ms = f.tables.mail_messages.filter((m) => m.id[0] === 'x'), t = { id: 'x', ms, last: ms[0], projects: [], sender: ms[0] }, out = {};
    for (const [kind, key] of [['archive', 'archived_at'], ['hide', 'dismissed']]) {
      let n = 0; f.on = (x) => (x.kind === 'update' && ++n > 1 ? { error: f.drop } : null);
      const { undo, bad } = await perform(kind, [t]), changed = ms.filter((m) => m[key]).length; f.on = null;
      const left = await takeBack(undo); out[kind] = [bad.length, changed, left.length, ms.filter((m) => m[key]).length];
    }
    return out;
  });
  expect(r).toEqual({ archive: [1, 100, 0, 0], hide: [1, 100, 0, 0] });
});

test('bulk filing has a separate result and Undo for each complete conversation', async ({ page }) => {
  await open(page, { emails: 3 });
  const result = await page.evaluate(async () => {
    const { perform, takeBack } = await import('/js/portal/mail-bulk.js');
    const f = window.fake, [first, second] = f.tables.mail_messages, tid = `t-${first.id}`;
    f.tables.mail_messages.push(...Array.from({ length: 150 }, (_, i) => ({ ...first, id: `old-${i}`, thread_id: tid })));
    const threads = [first, second].map((m) => ({ id: m.id, ms: [m], projects: [] }));
    f.on = (x) => x.name === 'file_mail_conversation' && x.args.mid === second.id ? { error: f.drop } : null;
    const { undo, bad } = await perform('project', threads, { id: 'p1', ref: 'R' });
    const filed = f.tables.mail_messages.filter((m) => m.project_id === 'p1').length;
    const left = await takeBack(undo);
    return { filed, failed: bad.map((t) => t.id), undoErrors: left.length, remaining: f.tables.mail_messages.filter((m) => m.project_id).length };
  });
  expect(result).toEqual({ filed: 151, failed: ['m1'], undoErrors: 0, remaining: 0 });
});

test('one of many conversations fails: it stays ticked and named, the others can be undone', async ({ page }) => {
  await open(page, { emails: 8 }); await page.locator('[data-mx-all]').evaluate((e) => e.click()); // behind Select on a phone
  await fail(page, 'update', 'mail_messages', { after: 5, key: 'handled_at' });
  await page.locator('[data-mx-bulk="done"]').click();
  await expect(page.locator('.toast').filter({ hasText: 'Not changed: 3' })).toBeVisible(); await expect(page.locator('.mx-li')).toHaveCount(3); await expect(page.locator('.mx-li.is-picked')).toHaveCount(3);
  await calm(page); await page.locator('.toast-btn', { hasText: 'Undo' }).first().click(); await expect(page.locator('.mx-li')).toHaveCount(8);
  expect(await page.evaluate(() => window.fake.tables.mail_messages.filter((m) => m.handled_at).length)).toBe(0);
});

test('a new project is started once, also when the screen is drawn again between two clicks', async ({ page }) => {
  await open(page, {}, '#/mail/m1');
  await page.evaluate(() => {
    window.fake.on = (x) => x.name === 'mail_new_project' ? new Promise((resolve) => {
      window.finishProjectWrite = () => resolve({ error: { message: 'Stop here' } });
    }) : null;
  });
  const start = page.locator('[data-mx-project]');
  await start.click();
  await page.locator('[data-client-confirm="1"] [data-client-next]').click();
  await page.locator('[data-client-confirm="2"] [data-client-next]').click();
  await expect.poll(() => log(page, 'rpc', 'mail_new_project')).toBe(1);
  await start.evaluate((button) => {
    window.originalStartButton = button;
    window.fake.say('mail_messages');
  });
  await expect.poll(() => page.evaluate(() => !window.originalStartButton.isConnected && !!document.querySelector('[data-mx-project]'))).toBe(true);
  await start.evaluate((button) => button.click());
  await expect(page.locator('[data-client-confirm]')).toHaveCount(0);
  await page.evaluate(() => window.finishProjectWrite());
  await expect(page.locator('.toast').filter({ hasText: 'Stop here' })).toHaveCount(1);
  expect(await log(page, 'rpc', 'mail_new_project')).toBe(1);
  await expect(start).toBeEnabled();
});

test('a failed project assignment keeps the picker and search ready for another try', async ({ page }) => {
  await open(page, {}, '#/mail/m1');
  const project = page.locator('[data-mc="project"] > summary'), q = page.locator('[data-mc-q]');
  await project.click();
  await q.fill('BP/2026/2');
  const found = page.locator('.mc-list [role="option"]').first();
  await expect(found).toContainText('BP-2026-002');
  await fail(page, 'rpc', 'file_mail_conversation', { how: 'Filing failed' });
  await found.click();
  await expect(page.locator('.toast').filter({ hasText: 'Filing failed' })).toBeVisible();
  await expect(q).toBeVisible();
  await expect(q).toHaveValue('BP/2026/2');
  expect(await page.evaluate(() => window.fake.tables.mail_messages[1].project_id)).toBeNull();
  await calm(page);
  await found.click();
  await expect(project).toContainText('BP-2026-002');
  expect(await page.evaluate(() => window.fake.tables.mail_messages[1].project_id)).toBe('p2');
});

test('filing and undo include visible replies that were not loaded in the inbox', async ({ page }) => {
  await open(page, { filed: 2 }, '#/mail/m1');
  await page.evaluate(() => {
    const list = window.fake.tables.mail_messages, first = list[1];
    list.push({ ...first, id: 'old-reply', message_id: '<old-reply@t>', subject: 'Earlier reply', thread_id: 't-m1', project_id: 'p1' });
  });
  const read = () => page.evaluate(() => window.fake.tables.mail_messages.filter((m) => ['m1', 'old-reply', 'm2'].includes(m.id)).map((m) => m.project_id));
  const project = page.locator('[data-mc="project"] > summary');
  await project.click();
  await page.locator('[data-mc-q]').fill('2');
  await page.locator('.mc-list [role="option"]').first().click();
  await expect(project).toContainText('BP-2026-002');
  expect(await read()).toEqual(['p2', null, 'p2']);
  await page.locator('.toast-btn', { hasText: 'Undo' }).click();
  await expect.poll(read).toEqual(['p0', null, 'p1']);
});

test('Undo of Archive leaves in the archive what was there before; a reply never takes an email from a colleague', async ({ page }) => {
  await open(page, {}, '#/mail/m1');
  const r = await page.evaluate(async () => {
    const { store } = await import('/js/portal/store.js'), t = window.fake.tables.mail_messages;
    t[3].assignee_id = 'u2'; await store.setMailAssignee(['m3', 'm4'], 'u1', { free: true }); return [t[3].assignee_id, t[4].assignee_id];
  });
  expect(r).toEqual(['u2', 'u1']);
  const before = await page.evaluate(() => { const l = window.fake.log.length; document.querySelector('[data-mx-archive]').click(); return l; });
  await expect(page.locator('.toast-btn', { hasText: 'Undo' }).first()).toBeVisible();
  expect(await page.evaluate((l) => window.fake.log.slice(l).filter((x) => x.kind === 'update' && 'archived_at' in x.values).map((x) => x.ids), before)).toEqual([['m1']]);
});

test('a row somebody has removed is not "saved"', async ({ page }) => {
  await open(page);
  const said = await page.evaluate(async () => {
    const { store } = await import('/js/portal/store.js'), out = [];
    for (const go of [() => store.updateMailContact('gone', { kind: 'client' }), () => store.updateTask('gone', { title: 'x' }), () => store.setTaskDone('gone', true), () => store.saveBooking({ id: 'gone', kind: 'survey', starts_on: '2027-01-04' })]) out.push(await go().then(() => 'saved', (e) => e.message));
    return out;
  });
  said.forEach((s) => expect(s).toContain('somebody has removed it'));
});

test('templates that could not be read are never offered as an empty list to save', async ({ page }) => {
  await open(page); await fail(page, 'select', 'mail_settings', { how: 'timeout' });
  await page.locator('[data-mx-settings]').click(); await expect(page.locator('[data-mx-mine] [role="alert"]')).toBeVisible(); await expect(page.locator('#mm-tpl')).toHaveCount(0);
  await page.evaluate(() => { window.fake.tables.mail_settings = [{ user_id: 'u1', signature: 'Kind regards', templates: [{ name: 'Example', text: 'Original template' }] }]; }); await calm(page);
  await page.locator('[data-mx-settings-close]').click(); await page.locator('[data-mx-settings]').click(); await expect(page.locator('#mm-tpl')).toHaveValue('Example\nOriginal template');
});

test('a change that went through is not reported as failed when only the next reading fails', async ({ page }) => {
  await open(page, {}, '#/mail/m1');
  await page.evaluate(() => { window.fake.on = (x) => (x.kind === 'select' && x.name === 'projects' ? { error: window.fake.drop } : null); });
  await page.evaluate(() => document.querySelector('[data-mx-handled]').click());
  await expect(page.locator('.toast').filter({ hasText: 'No reply needed' })).toBeVisible(); await expect(page.locator('.toast').filter({ hasText: 'reach the portal' })).toHaveCount(0);
  await expect(page.locator('[data-mail-failed]')).toBeVisible(); await expect(row(page, 2)).toHaveCount(1);
});

test('no connection while closing a conversation: the error is said, nothing moves, a second try works', async ({ page }) => {
  await open(page, {}, '#/mail/m1'); await page.evaluate(() => { window.fake.offline = true; });
  await page.evaluate(() => { const b = document.querySelector('[data-mx-handled]'); b.click(); b.click(); });
  await expect(page.locator('.toast').filter({ hasText: 'reach the portal' })).toHaveCount(1); await expect(page.locator('#mx-subj')).toContainText('Doors 1');
  expect(await log(page, 'update', 'mail_messages')).toBe(1);
  await calm(page); await page.evaluate(() => document.querySelector('[data-mx-handled]').click()); await expect(page.locator('.toast').filter({ hasText: 'No reply needed' })).toBeVisible();
  expect(await page.evaluate(() => !!window.fake.tables.mail_messages[1].handled_at)).toBe(true);
});

const reply = async (page, text) => { await page.locator('[data-mx-act="reply"]:visible').first().click(); await page.locator('#mx-c-text').fill(text); };
const review = async (page) => { await page.locator('[data-mx-review]').click(); await expect(page.locator('[data-mx-review-step]')).toBeVisible(); };
const sends = (page) => page.evaluate(() => window.fake.log.filter((x) => x.kind === 'fn' && x.name === 'mail-send' && x.args?.action !== 'signature-preview').map((x) => x.args.send_id));

test('a project attachment list can be retried without losing the reply', async ({ page }) => {
  await open(page, { filed: 2 }, '#/mail/m1');
  await fail(page, 'select', 'documents');
  await reply(page, 'Yes, on Monday.');
  await page.locator('[data-mx-review]').click();
  const retry = page.locator('[data-mx-docs-retry]');
  await expect(retry).toBeVisible();
  await expect(page.locator('[data-mx-review-step]')).toHaveCount(0);

  await page.evaluate(() => {
    window.fake.tables.documents = [{ id: 'plan', project_id: 'p0', kind: 'drawing', title: 'Elevation.pdf', size_bytes: 4096 }];
  });
  await calm(page);
  await retry.click();
  await page.getByRole('checkbox', { name: /Elevation\.pdf/ }).check();
  await expect(page.locator('#mx-c-text')).toHaveValue(/^Yes, on Monday\./);
  await review(page);
  await expect(page.locator('[data-mx-review-step]')).toContainText('Elevation.pdf');
  expect(await sends(page)).toHaveLength(0);
});

const secondStep = async (page) => {
  await page.locator('[data-client-confirm="1"] [data-client-next]').click();
  await expect(page.locator('[data-client-confirm="2"]')).toBeVisible();
};
const proceed = async (page) => {
  await secondStep(page);
  await page.locator('[data-client-confirm="2"] [data-client-next]').click();
};

test('external reply: cancelling either step keeps the review, recipients and draft without sending', async ({ page }) => {
  await open(page, {}, '#/mail/m1');
  await reply(page, 'Check the date.');
  await page.locator('[data-mx-cc]').click();
  await page.locator('#mx-c-cc').fill('copy@home.example,');
  await review(page);
  const send = page.locator('[data-mx-send]'), effect = page.locator('#client-confirm-effect');
  await send.click();
  await expect(effect).toContainText('person1@home.example');
  await expect(effect).toContainText('Cc: copy@home.example');
  await page.locator('[data-client-cancel]').click();
  await expect(send).toBeEnabled();
  expect(await sends(page)).toHaveLength(0);
  await send.click();
  await secondStep(page);
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-mx-edit]')).toBeEnabled();
  await expect(page.locator('[data-mx-review-step]')).toContainText('Check the date.');
  expect(await sends(page)).toHaveLength(0);
  await send.click();
  await proceed(page);
  await expect.poll(() => sends(page)).toHaveLength(1);
});

const forwardInternally = async (page) => {
  await open(page, { filed: 2 }, '#/mail/m1');
  if (page.viewportSize().width < 768) await page.locator('.mx-acts .mx-more > summary').click();
  await page.locator('.mx-acts [data-mx-act="forward"]').click();
  await page.locator('#mx-c-to').fill('kate@brickandpane.co.uk');
  await page.locator('#mx-c-to').press('Enter');
};

test('internal forward: an external Cc needs confirmation but a staff-only email does not', async ({ page }) => {
  await forwardInternally(page);
  await page.locator('[data-mx-cc]').click();
  await page.locator('#mx-c-cc').fill('copy@home.example,');
  await review(page);
  await page.locator('[data-mx-send]').click();
  await expect(page.locator('#client-confirm-effect')).toContainText('Cc: copy@home.example');
  await page.locator('[data-client-cancel]').click();
  await page.locator('[data-mx-edit]').click();
  await page.locator('#mx-c-cc').press('Backspace');
  await review(page);
  await page.locator('[data-mx-send]').click();
  await expect.poll(() => sends(page)).toHaveLength(1);
  await expect(page.locator('[data-client-confirm]')).toHaveCount(0);
});

test('internal forward: a stage change needs both steps even when its note stays internal', async ({ page }) => {
  await forwardInternally(page);
  await review(page);
  await page.locator('.ma-also > summary').click();
  const stage = page.locator('#ma-stage');
  const [selected] = await stage.selectOption({ index: 1 });
  await expect(page.locator('[data-ma-stage] [name="visible"]')).not.toBeChecked();
  await page.locator('[data-mx-send]').click();
  await expect(page.locator('#client-confirm-effect')).toContainText('The portal will show the new stage for BP-2026-000');
  await secondStep(page);
  expect(await sends(page)).toHaveLength(0);
  expect(await log(page, 'rpc', 'set_stage')).toBe(0);
  await page.locator('[data-client-next]').click();
  await expect.poll(() => log(page, 'rpc', 'set_stage')).toBe(1);
  expect(await sends(page)).toHaveLength(1);
  expect(await page.evaluate(() => window.fake.log.find((x) => x.name === 'set_stage').args.to_stage)).toBe(selected);
});

test('portal copy retry: both steps are required, without a second email', async ({ page }) => {
  await open(page);
  await page.evaluate(() => {
    window.fake.tables.mail_outbox = [{ project_id: 'p0', send_id: 'retry1', approved_by: 'u1', send_state: 'sent', subject: 'Garden', body_text: 'Friday works.', to_addrs: ['client@home.example'], cc_addrs: [] }];
    window.fake.tables.project_members = [{ project_id: 'p0', user_id: 'client', user: { full_name: 'Garden Client' } }];
    localStorage.setItem('bp-portal-copy:u1:retry1', '1');
    document.dispatchEvent(new Event('mx:copies'));
  });
  const retry = page.locator('[data-portal-retry]'), copies = () => log(page, 'rpc', 'portal_copy_once');
  await retry.click();
  await expect(page.locator('#client-confirm-effect')).toContainText('Garden Client');
  await expect(page.locator('#client-confirm-effect')).toContainText('Friday works.');
  await secondStep(page);
  await page.locator('[data-client-cancel]').click();
  await expect(retry).toBeEnabled();
  expect(await copies()).toBe(0);
  await retry.click();
  await proceed(page);
  await expect(retry).toHaveCount(0);
  expect(await copies()).toBe(1);
  expect(await sends(page)).toHaveLength(0);
});

test('the answer to Send never comes back: said so, and sending again is the same email, not a second one', async ({ page }) => {
  await open(page, {}, '#/mail/m1'); await reply(page, 'Yes, on Monday.'); await review(page);
  await page.evaluate(() => { window.fake.on = (x) => (x.name === 'mail-send' && x.args?.action !== 'signature-preview' ? { error: { message: 'Failed to send a request to the Edge Function' } } : null); });
  const go = page.locator('[data-mx-send]');
  await go.dblclick(); await proceed(page); await expect(page.locator('[data-mx-held-note]')).toContainText('may have gone already');
  await expect(page.locator('.toast').filter({ hasText: /Sent\.|Edge Function/ })).toHaveCount(0); expect(await sends(page)).toHaveLength(1);
  await calm(page); await go.click(); await proceed(page); await expect(page.locator('.toast').filter({ hasText: 'Sent.' })).toBeVisible();
  const ids = await sends(page); expect(ids).toHaveLength(2); expect(ids[1]).toBe(ids[0]);
});

test('what is being written outlives a lost connection, a new email, Back and the end of the session', async ({ page }) => {
  await open(page); await row(page, 1).click(); await reply(page, 'Half a sentence');
  await page.evaluate(() => { window.fake.offline = true; window.fake.say('mail_messages'); }); await page.waitForTimeout(500);
  await expect(page.locator('#mx-c-text')).toHaveValue(/^Half a sentence/); await page.locator('#mx-c-text').press('End'); await page.keyboard.type('!');
  await page.evaluate(() => { window.fake.offline = false; const m = window.fake.tables.mail_messages; m.unshift({ ...m[0], id: 'new1', subject: 'Just in', sent_at: new Date().toISOString() }); window.fake.say('mail_messages'); });
  await expect(page.locator('.mx-row[data-thread="new1"]')).toHaveCount(1); await expect(page.locator('#mx-c-text')).toHaveValue(/Half a sentence/);
  await page.goBack(); await page.waitForTimeout(400); expect(page.url()).toContain('admin.html');
  await page.route('**/login.html*', (r) => r.fulfill({ contentType: 'text/html', body: 'Sign in' }));
  await page.evaluate(() => window.fake.signOut()); await page.waitForURL(/login\.html/); await page.waitForLoadState();
  const kept = await page.evaluate(() => Object.values(localStorage).some((v) => v.includes('Half a sentence'))); expect(kept).toBe(true);
});

test('a small phone: every button of the bar is wide enough, no lone bracket, the name of a group at the very top', async ({ page }, info) => {
  test.skip(info.project.name === 'desktop', 'The page scrolls and the bar stands at the bottom only below 1100 px');
  const phone = info.project.name === 'mobile'; if (phone) await page.setViewportSize({ width: 320, height: 640 });
  for (const path of phone ? ['/admin.html', '/pl/admin.html'] : ['/admin.html']) {
    if (path === '/admin.html') await fakeLive(page, { emails: 30, filed: 15 });
    await page.goto(`${path}#/mail`); await expect(row(page, 1)).toBeVisible();
    await page.evaluate(() => scrollTo(0, 900)); await page.waitForTimeout(200);
    expect(await page.evaluate(() => { const at = [...document.querySelectorAll('.mx-gh')].map((e) => e.getBoundingClientRect().top); return Math.round(at.filter((y) => y < 100).pop()); })).toBeLessThanOrEqual(0);
    if (!phone) return;
    await row(page, 20).click(); await expect(page.locator('#mx-subj')).toBeVisible();
    const bar = await page.evaluate(() => ({ narrow: [...document.querySelectorAll('.mx-acts > .btn, .mx-acts > .mc-done, .mx-acts > .mx-more > summary')].filter((e) => e.checkVisibility()).map((e) => [e.textContent.trim(), e.getBoundingClientRect()]).filter(([, r]) => r.width < 44 || r.height < 44 || r.right > 320).map(([t, r]) => `${t} ${r.width}`), wide: document.documentElement.scrollWidth, address: document.querySelector('.mx-msg[open] .mx-addr').innerText }));
    expect(bar).toEqual({ narrow: [], wide: 320, address: 'person20@home.example' });
  }
});
