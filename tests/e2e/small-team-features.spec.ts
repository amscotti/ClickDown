import { expect, test } from '@playwright/test';
import { htmxTriggerChange, setupBoard } from './helpers';

test.describe('Small-team UI/UX & workflow features', () => {
  test('dark mode persists across reload and preserves core CSS variables', async ({ page }) => {
    const uid = Date.now();
    await setupBoard(page, uid, { withTask: true });

    await page.click('#theme-toggle');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(page.locator('#theme-toggle')).toHaveAttribute('aria-pressed', 'true');

    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

    const vars = await page.evaluate(() => {
      const style = getComputedStyle(document.documentElement);
      return {
        primary600: style.getPropertyValue('--primary-600').trim(),
        slate800: style.getPropertyValue('--slate-800').trim(),
        colorDanger: style.getPropertyValue('--color-danger').trim(),
        headerHeight: style.getPropertyValue('--header-height').trim(),
      };
    });
    expect(vars.primary600).toBeTruthy();
    expect(vars.slate800).toBeTruthy();
    expect(vars.colorDanger).toBeTruthy();
    expect(vars.headerHeight).toBeTruthy();
  });

  test('task modal: move column via dropdown, clear assignee & due date, auto-reset sub-forms, and card chips', async ({
    page,
  }) => {
    const uid = Date.now();
    await setupBoard(page, uid, { withTask: true });

    const columns = page.locator('.kanban-column');
    const toDoCol = columns.nth(1);
    const inProgCol = columns.nth(2);

    // Open task modal
    await toDoCol.locator('.task-card').first().click();
    const modal = page.locator('dialog[open]');
    await expect(modal).toBeVisible();

    // 1. Move task using Status / Column dropdown (no drag-and-drop)
    const inProgId = (await inProgCol.getAttribute('data-column-id')) ?? '';
    const moveRes = page.waitForResponse(
      (r) => r.url().includes('/move') && r.request().method() === 'POST'
    );
    await modal.locator('#taskColumnSelect').selectOption(inProgId);
    expect((await moveRes).status()).toBe(204);

    // 2. Assign task, then unassign ("")
    const assignRes = page.waitForResponse(
      (r) => r.url().includes('/assignee') && r.request().method() === 'PATCH'
    );
    await modal.locator('#taskAssigneeSelect').selectOption({ index: 1 });
    await assignRes;
    await expect(modal.locator('#taskAssigneeDisplay')).toContainText(`User ${uid}`);

    const unassignRes = page.waitForResponse(
      (r) => r.url().includes('/assignee') && r.request().method() === 'PATCH'
    );
    await modal.locator('#taskAssigneeSelect').selectOption('');
    await unassignRes;
    await expect(modal.locator('#taskAssigneeDisplay')).toContainText('Unassigned');

    // 3. Set due date, then clear it via Clear button
    const setDueRes = page.waitForResponse(
      (r) => r.url().includes('/dueDate') && r.request().method() === 'PATCH'
    );
    await modal.locator('#taskDueDateInput').fill('2027-06-15');
    await htmxTriggerChange(modal.locator('#taskDueDateInput'));
    await setDueRes;
    await expect(modal.locator('#taskDueDateDisplay')).toContainText('Jun 15, 2027');

    const clearDueRes = page.waitForResponse(
      (r) => r.url().includes('/dueDate') && r.request().method() === 'PATCH'
    );
    await modal.locator('#taskDueDateInput').fill('');
    await htmxTriggerChange(modal.locator('#taskDueDateInput'));
    await clearDueRes;
    await expect(modal.locator('#taskDueDateDisplay')).toContainText('No due date');

    // 4. Add label, checklist item, and comment → verify sub-form inputs auto-reset
    await modal.locator('input[name="name"][placeholder="New label name"]').fill('Frontend');
    await modal.locator('button:has-text("Add label")').click();
    await expect(modal.locator('#task-labels-list .task-label')).toContainText('Frontend');
    await expect(modal.locator('input[name="name"][placeholder="New label name"]')).toHaveValue('');

    await modal.locator('.checklist-add input[name="text"]').fill('Verify on phone');
    await modal.locator('.checklist-add button[type="submit"]').click();
    await expect(modal.locator('.checklist-item')).toContainText('Verify on phone');

    await modal.locator('.comment-add-form textarea[name="body"]').fill('Looks solid!');
    await modal.locator('.comment-add-form button[type="submit"]').click();
    await expect(modal.locator('#task-comments')).toContainText('Looks solid!');
    await expect(modal.locator('.comment-add-form textarea[name="body"]')).toHaveValue('');

    // Close modal & reload to verify persistence of column move, cleared fields, and card chips
    await page.keyboard.press('Escape');
    await expect(modal).toHaveCount(0);
    await page.reload();

    const card = page.locator('.kanban-column').nth(2).locator('.task-card').first();
    await expect(card).toBeVisible();
    await expect(card.locator('.task-card-label')).toContainText('Frontend');
    await expect(card).toContainText('0/1');
    await expect(card.locator('.task-due-date')).toHaveCount(0);
    await expect(card.locator('.task-assignee.unassigned')).toBeVisible();
  });

  test('breadcrumb, board switcher, WIP display/clear, filters, archive search, and shortcuts dialog', async ({
    page,
  }) => {
    const uid = Date.now();
    const { teamSlug, boardSlug } = await setupBoard(page, uid, { withTask: true });

    // Create a second board so the board switcher appears
    await page.goto(`/teams/${teamSlug}`);
    await page.click('text=+ Create Board');
    await page.fill('#boardName', `Second Board ${uid}`);
    await Promise.all([
      page.waitForURL(/\/boards\/second-board-/),
      page.click('button[type="submit"]:has-text("Create Board")'),
    ]);

    // Switch back to the first board via the breadcrumb board switcher
    await expect(page.locator('.breadcrumb-team')).toContainText(`Feature Team ${uid}`);
    await page.locator('.board-switcher').selectOption(`/teams/${teamSlug}/boards/${boardSlug}`);
    await expect(page).toHaveURL(new RegExp(`/boards/${boardSlug}$`));

    // Set WIP limit on To Do column → verify "1 / 2" display, then clear it
    const toDoCol = page.locator('.kanban-column').nth(1);
    await toDoCol.locator('.column-menu-btn').click();
    await page.fill('#columnWipLimit', '2');
    await page.click('dialog[open] button[type="submit"]:has-text("Save Changes")');
    await expect(page.locator('.kanban-column').nth(1).locator('.wip-limit')).toContainText('/ 2');

    await page.locator('.kanban-column').nth(1).locator('.column-menu-btn').click();
    await page.fill('#columnWipLimit', '');
    await page.click('dialog[open] button[type="submit"]:has-text("Save Changes")');
    await expect(page.locator('.kanban-column').nth(1).locator('.wip-limit')).toHaveCount(0);

    // Priority filter shows filter banner and Clear filters link
    await page.locator('select[name="priority"]').selectOption('urgent');
    await expect(page.locator('.filter-banner')).toBeVisible();
    await expect(page.locator('.task-card')).toHaveCount(0);
    await page.click('.filter-banner a:has-text("Clear filters")');
    await expect(page.locator('.task-card')).toHaveCount(1);

    // Archive task, enter archived view, search → must still stay in archive mode!
    await page.locator('.task-card').first().click();
    await page.locator('dialog[open] button:has-text("Archive")').click();
    await expect(page.locator('.task-card')).toHaveCount(0);

    await page.click('.board-toolbar a:has-text("Archived")');
    await expect(page.locator('.board-mode-banner')).toContainText('Viewing archived tasks');
    await expect(page.locator('.task-card')).toHaveCount(1);

    await page.fill('.board-search', `Feature Task ${uid}`);
    await page.waitForTimeout(600);
    await expect(page.locator('.task-card')).toHaveCount(1);

    // Keyboard shortcuts dialog via "?" and Esc
    await page.locator('body').click({ position: { x: 10, y: 10 } });
    await page.keyboard.press('?');
    await expect(page.locator('#shortcuts-dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#shortcuts-dialog')).not.toBeVisible();
  });

  test('invite link redirect preserved through Register, member blocked from invite, Leave Team, and Transfer Ownership', async ({
    browser,
    page,
  }) => {
    const uid = Date.now();
    const { teamSlug } = await setupBoard(page, uid);

    // Owner fetches invite link
    await page.goto(`/teams/${teamSlug}`);
    await page.click('button:has-text("Invite Members")');
    const inviteLink = await page.locator('#invite-link').inputValue();
    await page.keyboard.press('Escape');

    // New user (Member 1) opens invite link while logged out → Login → Register → auto-returns to Join page!
    const member1Ctx = await browser.newContext();
    const m1 = await member1Ctx.newPage();
    await m1.goto(inviteLink);
    await expect(m1).toHaveURL(/\/login\?redirect=/);
    await m1.click('main a:has-text("Register")');
    await expect(m1).toHaveURL(/\/register\?redirect=/);
    await m1.fill('#displayName', `Member One ${uid}`);
    await m1.fill('#email', `m1-${uid}@example.com`);
    await m1.fill('#password', 'Password123!');
    await m1.fill('#confirmPassword', 'Password123!');
    await m1.click('button[type="submit"]');

    await expect(m1).toHaveURL(new RegExp(`/teams/${teamSlug}/join\\?token=`));
    await m1.click('button:has-text("Join Team")');
    await expect(m1).toHaveURL(new RegExp(`/teams/${teamSlug}$`));

    // Regular member cannot fetch /teams/:slug/invite (403)
    const inviteCheck = await m1.request.get(`/teams/${teamSlug}/invite`);
    expect(inviteCheck.status()).toBe(403);

    // Member 1 sees Leave Team button and leaves cleanly
    page.once('dialog', (d) => d.accept());
    m1.once('dialog', (d) => d.accept());
    await m1.click('button:has-text("Leave Team")');
    await expect(m1).toHaveURL('/dashboard', { timeout: 10000 });
    await member1Ctx.close();

    // Member 2 joins, then Owner transfers ownership to Member 2
    const member2Ctx = await browser.newContext();
    const m2 = await member2Ctx.newPage();
    await m2.goto(inviteLink);
    await m2.click('main a:has-text("Register")');
    await m2.fill('#displayName', `Member Two ${uid}`);
    await m2.fill('#email', `m2-${uid}@example.com`);
    await m2.fill('#password', 'Password123!');
    await m2.fill('#confirmPassword', 'Password123!');
    await m2.click('button[type="submit"]');
    await m2.click('button:has-text("Join Team")');
    await expect(m2).toHaveURL(new RegExp(`/teams/${teamSlug}$`));
    await member2Ctx.close();

    await page.reload();
    await page.click('button:has-text("Edit Team")');
    const modal = page.locator('dialog[open]');
    await expect(modal.locator('#transferOwnerSelect')).toBeVisible();
    await modal.locator('#transferOwnerSelect').selectOption({ index: 1 });
    await modal.locator('button:has-text("Transfer Ownership")').click();

    await expect(page.locator('.member-card', { hasText: `Member Two ${uid}` })).toContainText(
      /owner/i
    );
    await expect(page.locator('.member-card', { hasText: `User ${uid}` })).toContainText(/admin/i);
  });

  test('ticket links, dynamic due date Clear button, inline comment delete, and checklist delete', async ({
    page,
  }) => {
    const uid = Date.now();
    await setupBoard(page, uid, { withTask: true });

    await page.locator('.task-card').first().click();
    const modal = page.locator('dialog[open]');
    await expect(modal).toBeVisible();

    // 1. Add PR link (with label) and Figma link (auto-derived title)
    await modal.locator('#taskLinkUrlInput').fill('https://github.com/acme/clickdown/pull/42');
    await modal.locator('#taskLinkTitleInput').fill('PR #42: OAuth');
    await modal.locator('.link-add-form button[type="submit"]').click();
    await expect(modal.locator('#task-links .task-link-item')).toHaveCount(1);
    await expect(modal.locator('#task-links')).toContainText('PR #42: OAuth');
    await expect(modal.locator('#task-links')).toContainText('github.com');
    await expect(modal.locator('#taskLinkUrlInput')).toHaveValue('');

    await modal.locator('#taskLinkUrlInput').fill('https://www.figma.com/file/abc/ClickDown-UI');
    await modal.locator('.link-add-form button[type="submit"]').click();
    await expect(modal.locator('#task-links .task-link-item')).toHaveCount(2);
    await expect(modal.locator('#task-links')).toContainText('figma.com/file/abc/ClickDown-UI');

    // Invalid URL is rejected by browser or server validation (bare hostname fails server validation)
    await modal.locator('#taskLinkUrlInput').fill('https://barehost/path');
    const badRes = page.waitForResponse(
      (r) => r.url().includes('/links') && r.request().method() === 'POST'
    );
    await modal.locator('.link-add-form button[type="submit"]').click();
    expect((await badRes).status()).toBe(400);
    await expect(modal.locator('#task-links .task-link-item')).toHaveCount(2);

    // 2. Dynamic due date Clear button appears immediately after setting a due date (no reload)
    const clearBtn = modal.locator('#taskDueDateClearBtn');
    await expect(clearBtn).toBeHidden();
    const setDueRes = page.waitForResponse(
      (r) => r.url().includes('/dueDate') && r.request().method() === 'PATCH'
    );
    await modal.locator('#taskDueDateInput').fill('2027-07-04');
    await htmxTriggerChange(modal.locator('#taskDueDateInput'));
    await setDueRes;
    await expect(clearBtn).toBeVisible();
    await clearBtn.click();
    await expect(modal.locator('#taskDueDateDisplay')).toContainText('No due date');
    await expect(clearBtn).toBeHidden();

    // 3. Checklist delete via inline trash icon button
    await modal.locator('.checklist-add input[name="text"]').fill('Remove me item');
    await modal.locator('.checklist-add button[type="submit"]').click();
    await expect(modal.locator('.checklist-item')).toHaveCount(1);
    page.once('dialog', (d) => d.accept());
    await modal.locator('.checklist-item .checklist-delete').click();
    await expect(modal.locator('.checklist-item')).toHaveCount(0);

    // 4. Remove one link, close modal, verify card shows link count chip = 1
    page.once('dialog', (d) => d.accept());
    await modal.locator('.task-link-item').last().locator('.link-remove').click();
    await expect(modal.locator('#task-links .task-link-item')).toHaveCount(1);

    await page.keyboard.press('Escape');
    await expect(modal).toHaveCount(0);
    await page.reload();
    await expect(page.locator('.task-card').first().locator('[title="1 link"]')).toBeVisible();
  });

  test('tall column scrolls independently while keeping Add Task visible in viewport', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    const uid = Date.now();
    await setupBoard(page, uid, { withTask: false });

    const firstCol = page.locator('.kanban-column').first();
    for (let i = 1; i <= 7; i++) {
      await firstCol.locator('.column-footer button').click();
      await page.fill('#taskTitle', `Scroll Task ${i}`);
      await page.click('dialog[open] button[type="submit"]:has-text("Create Task")');
      await expect(firstCol.locator('.task-card')).toHaveCount(i);
    }

    const metrics = await page.evaluate(() => {
      const col = document.querySelector('.kanban-column');
      const tasksEl = col?.querySelector('.column-tasks') as HTMLElement | null;
      const footerEl = col?.querySelector('.column-footer') as HTMLElement | null;
      if (!tasksEl || !footerEl) return null;
      const before = tasksEl.scrollTop;
      tasksEl.scrollTop = tasksEl.scrollHeight;
      const after = tasksEl.scrollTop;
      const footerRect = footerEl.getBoundingClientRect();
      return {
        scrollHeight: tasksEl.scrollHeight,
        clientHeight: tasksEl.clientHeight,
        scrolled: after > before,
        footerBottom: footerRect.bottom,
        viewportHeight: window.innerHeight,
      };
    });

    if (!metrics) throw new Error('Expected column metrics');
    expect(metrics.scrollHeight).toBeGreaterThan(metrics.clientHeight);
    expect(metrics.scrolled).toBe(true);
    expect(metrics.footerBottom).toBeLessThanOrEqual(metrics.viewportHeight + 1);
  });

  test('Bun.escapeHTML renders special characters safely across card, markdown preview, comments, and links', async ({
    page,
  }) => {
    const uid = Date.now();
    await setupBoard(page, uid, { withTask: false });

    const payload = `<script>window.__xss=1</script> 'quotes' "double" A & B`;
    const firstCol = page.locator('.kanban-column').first();
    await firstCol.locator('.column-footer button').click();
    await page.fill('#taskTitle', payload);
    await page.fill('#taskDescription', `Check ${payload}`);
    await page.click('dialog[open] button[type="submit"]:has-text("Create Task")');

    const card = firstCol.locator('.task-card').first();
    await expect(card).toContainText(payload);

    await card.click();
    const modal = page.locator('dialog[open]');
    await expect(modal).toBeVisible();

    // Preview markdown with escaped HTML
    await modal.locator('.md-toggle:has-text("Preview")').click();
    await expect(modal.locator('.markdown-preview')).toContainText(payload);

    // Comment with special chars
    await modal.locator('.comment-add-form textarea[name="body"]').fill(`Note: ${payload}`);
    await modal.locator('.comment-add-form button[type="submit"]').click();
    await expect(modal.locator('#task-comments')).toContainText(`Note: ${payload}`);

    // Link label with special chars
    await modal.locator('#taskLinkUrlInput').fill('https://github.com/acme/clickdown/pull/77');
    await modal.locator('#taskLinkTitleInput').fill(`PR: 'review' "now" & <verify>`);
    await modal.locator('.link-add-form button[type="submit"]').click();
    await expect(modal.locator('#task-links')).toContainText(`PR: 'review' "now" & <verify>`);

    // Confirm no script executed
    const xssFired = await page.evaluate(() => Boolean((window as { __xss?: number }).__xss));
    expect(xssFired).toBe(false);
  });

  test('viewer role is read-only across UI/requests and promoting to admin grants board controls', async ({
    page,
    browser,
  }) => {
    const uid = Date.now();
    const { teamSlug, boardSlug } = await setupBoard(page, uid, { withTask: true });

    // Capture invite link
    await page.goto(`/teams/${teamSlug}`);
    await page.click('button:has-text("Invite Members")');
    const inviteLink = await page.locator('#invite-link').inputValue();
    await page.keyboard.press('Escape');

    // Second user registers and joins
    const secondCtx = await browser.newContext();
    const u2 = await secondCtx.newPage();
    await u2.goto(inviteLink);
    await u2.click('main a:has-text("Register")');
    await u2.fill('#displayName', `Viewer User ${uid}`);
    await u2.fill('#email', `viewer-${uid}@example.com`);
    await u2.fill('#password', 'Password123!');
    await u2.fill('#confirmPassword', 'Password123!');
    await u2.click('button[type="submit"]');
    await u2.click('button:has-text("Join Team")');
    await expect(u2).toHaveURL(new RegExp(`/teams/${teamSlug}$`));

    // Owner demotes second user to viewer
    await page.reload();
    const memberCard = page.locator('.member-card', { hasText: `Viewer User ${uid}` });
    await memberCard.locator('select[name="role"]').selectOption('viewer');
    await expect(memberCard.locator('select[name="role"]')).toHaveValue('viewer');

    // Viewer visits board: sees view-only banner, no + Add Task, no Select, no Edit Board
    await u2.goto(`/teams/${teamSlug}/boards/${boardSlug}`);
    await expect(u2.locator('.readonly-banner')).toContainText('view-only access');
    await expect(u2.locator('.column-footer button')).toHaveCount(0);
    await expect(u2.locator('#bulk-toggle')).toHaveCount(0);
    await expect(u2.locator('button:has-text("Edit Board")')).toHaveCount(0);
    await expect(u2.locator('.kanban-board')).toHaveAttribute('data-readonly', 'true');

    // Viewer opens task modal: disabled fields and no mutation add-forms
    await u2.locator('.task-card').first().click();
    const modal = u2.locator('dialog[open]');
    await expect(modal.locator('#taskTitleInput')).toBeDisabled();
    await expect(modal.locator('#taskDescriptionInput')).toBeDisabled();
    await expect(modal.locator('.comment-add-form')).toHaveCount(0);
    await expect(modal.locator('.link-add-form')).toHaveCount(0);
    await expect(modal.locator('.checklist-add')).toHaveCount(0);

    // Direct mutation POST is rejected with 403
    const firstTaskId = await u2.locator('.task-card').first().getAttribute('data-task-id');
    const denyRes = await u2.request.post(`/tasks/${firstTaskId}/comments`, {
      form: { body: 'Unauthorized viewer comment' },
      headers: { Origin: 'http://localhost:3001' },
    });
    expect(denyRes.status()).toBe(403);

    // Owner promotes user to admin -> viewer reloads and sees admin controls
    await memberCard.locator('select[name="role"]').selectOption('admin');
    await expect(memberCard.locator('select[name="role"]')).toHaveValue('admin');

    await u2.goto(`/teams/${teamSlug}/boards/${boardSlug}`);
    await expect(u2.locator('.readonly-banner')).toHaveCount(0);
    await expect(u2.locator('button:has-text("Edit Board")')).toBeVisible();
    await expect(u2.locator('button:has-text("+ Add Column")')).toBeVisible();
    await expect(u2.locator('#bulk-toggle')).toBeVisible();

    await secondCtx.close();
  });
});
