const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');

let browser;
before(async () => { browser = await chromium.launch(); });
after(async () => { await browser?.close(); });

async function openList(t, timezoneId) {
    const page = await browser.newPage({
        timezoneId, locale: 'en-US', viewport: { width: 390, height: 720 },
    });
    t.after(() => page.close());
    // Do not contact a PHP server or overwrite a real task list.
    await page.route('**/*', route => {
        const url = new URL(route.request().url());
        if (url.origin !== 'https://tasks.test') return route.abort();
        if (url.pathname === '/save_tasks.php') return route.fulfill({ json: { success: true } });
        if (!['/index.html', '/styles.css', '/script.js'].includes(url.pathname)) return route.abort();
        return route.fulfill({ path: path.join(__dirname, '..', url.pathname) });
    });
    await page.goto('https://tasks.test/index.html');
    return page;
}

for (const zone of ['Asia/Manila', 'America/Los_Angeles']) {
    test('due dates stay on the selected calendar day in ' + zone, async t => {
        const page = await openList(t, zone);
        // March 8 in both zones, including the US daylight saving change.
        await page.clock.setFixedTime(new Date('2026-03-08T15:30:00Z'));
        await page.evaluate(() => {
            const dates = ['2026-03-08', '2026-03-07', '', '2026-03-09', '2026-03-06', ''];
            const tasks = dates.map((dueDate, id) => ({ id, text: 'Task ' + id, dueDate, completed: id === 4 }));
            localStorage.setItem('tasks', JSON.stringify(tasks));
        });
        await page.reload();
        await page.selectOption('#sortBy', 'dueDate');
        const rows = await page.locator('.task-item').evaluateAll(items => items.map(item => {
            const badge = item.querySelector('.date-badge');
            return [item.dataset.taskId, badge.textContent.trim(), badge.classList.contains('overdue')];
        }));
        assert.deepEqual(rows, [
            ['4', '3/6/2026', false], ['1', '3/7/2026', true], ['0', '3/8/2026', false],
            ['3', '3/9/2026', false], ['2', '', false], ['5', '', false],
        ]);
    });
}

test('notes persist and edit and delete dialogs support keyboard cancellation', async t => {
    const page = await openList(t, 'Asia/Manila');
    const notes = 'First line\n' + 'b'.repeat(120);
    await page.fill('#taskInput', 'Meeting');
    await page.fill('#taskNotes', notes);
    await page.click('#addButton');
    await page.reload();
    await page.click('.expand-button');
    const details = page.locator('.task-notes');
    assert.ok(await details.isVisible());
    assert.equal(await details.textContent(), notes);
    assert.ok(await details.evaluate(el => el.scrollWidth <= el.clientWidth));
    await page.click('.expand-button');
    assert.ok(await details.isHidden());

    await page.click('.edit-button');
    assert.equal(await page.locator(':focus').getAttribute('id'), 'editTaskInput');
    await page.fill('#editTaskInput', 'Discard this');
    await page.keyboard.press('Escape');
    assert.equal(await page.textContent('.task-label'), 'Meeting');
    assert.ok(await page.locator('.edit-button:focus').isVisible());

    await page.setViewportSize({ width: 568, height: 320 });
    await page.click('.edit-button');
    await page.fill('#editTaskInput', 'Edited');
    await page.click('#saveEdit');
    assert.equal(await page.textContent('.task-label'), 'Edited');
    assert.ok(await page.locator('.edit-button:focus').isVisible());

    await page.click('.delete-button');
    assert.ok(await page.locator('#cancelDelete:focus').isVisible());
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('.task-item').count(), 1);
    await page.click('.delete-button');
    await page.click('#confirmDelete');
    assert.ok(await page.locator('#taskInput:focus').isVisible());
    await page.reload();
    assert.equal(await page.locator('.task-item').count(), 0);
});
