import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { CONNECTOR_VERSION, familyData, subscriptionData } from '../extension/lib/domain.js';
import { delay, waitFor } from './cdp.mjs';

// Whole-page layout fixtures only; no real account/profile is modified.
export async function verifyDashboardLayout({ hub, page, cdp, artifacts, record }) {
  const original = structuredClone(hub.store.state);
  const evaluate = expression => page.evaluate(expression);
  const ready = (expression, label) => waitFor(() => evaluate(expression), label);
  const click = selector => evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const select = (selector, value) => evaluate(`document.querySelector(${JSON.stringify(selector)}).value=${JSON.stringify(value)};document.querySelector(${JSON.stringify(selector)}).dispatchEvent(new Event(${JSON.stringify(selector === '#search' ? 'input' : 'change')}))`);
  const size = async (width, height) => {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 }, page.sessionId);
    await delay(250);
  };
  const screenshot = async (name, selector) => {
    await evaluate(`document.querySelector('.nav-item[href="${selector}"]').click()`);
    await ready(`document.querySelector('#toast').hidden`, 'toast clears before layout screenshot');
    await evaluate(`(()=>{document.activeElement?.blur();const target=document.querySelector(${JSON.stringify(selector)});window.scrollTo({top:${selector === '#overview' ? '0' : "scrollY+target.getBoundingClientRect().top-document.querySelector('.app-header').getBoundingClientRect().height-18"},behavior:'instant'})})()`);
    await delay(180);
    const image = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false }, page.sessionId);
    await writeFile(path.join(artifacts, name), Buffer.from(image.data, 'base64'));
  };
  try {
    await hub.store.write(() => {
      const now = new Date().toISOString();
      const health = { version: CONNECTOR_VERSION, ready: true, checkedAt: now, runner: 'service-worker', executionProtocol: 1,
        googleAccess: Object.fromEntries(['one.google.com', 'myaccount.google.com', 'families.google.com', 'accounts.google.com'].map(host => [host, true])) };
      hub.store.state.connectors = [
        { id: 'layout-work', browser: 'Chrome', name: 'NanLux · Profile 39', lastSeenAt: now, health },
        { id: 'layout-home', browser: 'Edge', name: 'Family · Profile 12', lastSeenAt: null, health },
      ];
      const account = (id, overrides = {}) => ({ id, email: `${id}@example.com`, connectorId: 'layout-work', session: 'verified', lastAttemptAt: now, errors: {},
        subscription: subscriptionData({ plan: 'google-ai-pro', storageTotalGb: 5120, checkedAt: now }),
        family: familyData({ status: 'member', role: 'manager', count: 5, pendingCount: 1, checkedAt: now }), ...overrides });
      hub.store.state.accounts = [account('layout-manager'), account('layout-ultra', {
        subscription: subscriptionData({ plan: 'google-ai-ultra', storageTotalGb: 10240, checkedAt: now }), family: familyData({ status: 'member', role: 'member', count: 6, pendingCount: 0, checkedAt: now }) }),
      account('layout-free', { subscription: subscriptionData({ plan: 'none', status: 'none', storageTotalGb: 15, noPlanReason: 'free-15gb-layout', checkedAt: now }), connectorId: 'layout-home' }),
      account('layout-long-address', { email: 'an.account.with.a.very.long.address+family-check@example.com', session: 'candidate', subscription: subscriptionData(), family: familyData(), errors: { family: 'Google yêu cầu xác minh. Giữ kết quả đã lưu; hãy mở Family trong đúng profile để kiểm tra.' } }),
      ...Array.from({ length: 5 }, (_, index) => account(`layout-secondary-${index}`, { family: familyData({ status: 'member', role: 'member', count: 5, pendingCount: 1, checkedAt: now }) }))];
      hub.store.state.jobs = [
        { id: 'layout-running', connectorId: 'layout-work', email: 'layout-manager@example.com', kind: 'sync', status: 'running', completed: 2, total: 9,
          createdAt: now, updatedAt: now, message: 'Đang đọc Family: layout-manager@example.com' },
        { id: 'layout-waiting', connectorId: 'layout-home', kind: 'sync', status: 'queued', createdAt: now, updatedAt: now },
        { id: 'layout-done', connectorId: 'layout-work', kind: 'sync', status: 'done', completed: 9, total: 9, createdAt: now, updatedAt: now, finishedAt: now, message: 'Hoàn tất 9 tài khoản.' },
      ];
      hub.store.state.executionSlots = [{ jobId: 'layout-running', connectorId: 'layout-work', phase: 'running', claimedAt: now }];
      hub.store.state.schedulerPaused = false;
    });
    await ready(`document.querySelectorAll('#accounts tr').length===9 && Boolean(document.querySelector('[data-job-id="layout-running"]'))`, 'whole-page layout fixture loaded');
    await evaluate('document.fonts.ready');
    const saved = structuredClone(hub.store.state);
    for (const width of [1920, 1440, 1366, 1200, 1024, 900, 768, 390, 320]) {
      await size(width, width < 600 ? 844 : 1100);
      assert.equal(await evaluate('document.documentElement.scrollWidth<=innerWidth'), true, `Page overflows at ${width}px`);
      const overflowing = await evaluate(`Array.from(document.querySelectorAll('#stats .stat-card,.section-heading,.filters,.account-view-actions,.profile-card,.queue-stat,.job,.row-actions,.toolbar-exports')).filter(element=>element.scrollWidth>element.clientWidth+1).map(element=>element.className)`);
      assert.deepEqual(overflowing, [], `Component overflow at ${width}px`);
      const clippedButtons = await evaluate(`Array.from(document.querySelectorAll('main .btn')).filter(element=>element.getClientRects().length && element.scrollWidth>element.clientWidth+1).map(element=>element.textContent)`);
      assert.deepEqual(clippedButtons, [], `Clipped action labels at ${width}px`);
      assert.equal(await evaluate(`Number.parseFloat(getComputedStyle(document.querySelector('.stat-label')).fontSize)>=11`), true);
      assert.equal(await evaluate(`Number.parseFloat(getComputedStyle(document.querySelector('.email-text')).fontSize)>=13`), true);
      if (width > 1250) {
        await evaluate(`document.querySelector('.nav-item[href="#accounts-section"]').click()`);
        assert.equal(await evaluate(`getComputedStyle(document.querySelector('.account-table th')).position`), 'sticky');
        assert.equal(await evaluate(`document.querySelector('.table-scroll').scrollHeight>document.querySelector('.table-scroll').clientHeight`), true);
        await evaluate(`document.querySelector('.table-scroll').scrollTop=240`);
        assert.equal(await evaluate(`Math.abs(document.querySelector('.account-table th').getBoundingClientRect().top-document.querySelector('.table-scroll').getBoundingClientRect().top)<3`), true);
        await evaluate(`document.querySelector('.table-scroll').scrollTop=0`);
      } else assert.equal(await evaluate(`getComputedStyle(document.querySelector('#accounts tr')).display`), 'grid');
      if (width <= 900) assert.equal(await evaluate(`document.querySelector('#sidebar').inert && document.querySelector('#sidebar-backdrop').hidden`), true);
      if ([1920, 1366, 390].includes(width)) {
        await screenshot(`layout-overview-${width}.png`, '#overview');
        await screenshot(`layout-accounts-${width}.png`, '#accounts-section');
        await screenshot(`layout-profiles-${width}.png`, '#profiles-section');
        await screenshot(`layout-queue-${width}.png`, '#jobs-section');
      }
    }
    record('Refreshed dashboard sections, five statistics, profile cards and action labels fit 1920–320px; sticky desktop columns and labeled mobile account cards remain readable');

    await size(1366, 1000);
    await evaluate(`document.querySelector('.nav-item[href="#accounts-section"]').click()`);
    await select('#search', 'no-matching-email');
    await select('#profile-filter', 'layout-home');
    await select('#status-filter', 'family');
    assert.equal(await evaluate(`document.querySelector('#account-empty-title').textContent`), 'Không tìm thấy tài khoản phù hợp');
    assert.equal(await evaluate(`document.querySelector('#reset-account-filters').hidden`), false);
    await click('#reset-account-filters');
    assert.deepEqual(await evaluate(`['#search','#profile-filter','#status-filter'].map(selector=>document.querySelector(selector).value)`), ['', '', 'all']);
    assert.equal(await evaluate(`document.querySelectorAll('#accounts tr').length`), 9);
    assert.equal(await evaluate(`document.activeElement.id`), 'search');
    assert.equal(await evaluate(`document.querySelector('#reset-account-filters').hidden`), true);
    await click('.account-panel .panel-notes summary');
    assert.equal(await evaluate(`document.querySelector('.account-panel .panel-notes').open`), true);
    await click('.account-panel .panel-notes summary');
    record('Visible filter labels, reset action and contextual empty states help navigation without rewriting accounts; data/privacy notes remain available in expandable sections');

    await size(390, 844);
    await cdp.send('Page.bringToFront', {}, page.sessionId);
    await click('#sidebar-toggle');
    assert.equal(await evaluate(`document.querySelector('#sidebar-toggle').getAttribute('aria-expanded')`), 'true');
    assert.equal(await evaluate(`document.querySelector('.admin-shell').inert && !document.querySelector('#sidebar-backdrop').hidden && document.body.classList.contains('is-sidebar-open')`), true);
    assert.equal(await evaluate(`document.activeElement.id`), 'sidebar-close');
    await evaluate(`document.querySelector('.sidebar-brand').focus()`);
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, modifiers: 8 }, page.sessionId);
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, modifiers: 8 }, page.sessionId);
    assert.equal(await evaluate(`document.activeElement.hash`), '#guide', 'Shift+Tab wraps within the mobile drawer.');
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 }, page.sessionId);
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 }, page.sessionId);
    assert.equal(await evaluate(`document.activeElement.classList.contains('sidebar-brand')`), true);
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }, page.sessionId);
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }, page.sessionId);
    assert.equal(await evaluate(`document.activeElement.id`), 'sidebar-toggle');
    assert.equal(await evaluate(`document.querySelector('#sidebar-backdrop').hidden && !document.querySelector('.admin-shell').inert`), true);
    await click('#sidebar-toggle'); await click('#sidebar-backdrop');
    assert.equal(await evaluate(`document.querySelector('#sidebar-toggle').getAttribute('aria-expanded')`), 'false');
    await click('#sidebar-toggle'); await click('#sidebar-close');
    assert.equal(await evaluate(`document.querySelector('#sidebar').inert`), true);
    await click('#sidebar-toggle'); await click('.nav-item[href="#profiles-section"]');
    assert.equal(await evaluate(`document.querySelector('#workspace-title').textContent`), 'Trình duyệt & profile');
    assert.equal(await evaluate(`document.querySelector('#sidebar-backdrop').hidden && !document.querySelector('.admin-shell').inert`), true);
    await click('#sidebar-toggle');
    await size(1366, 1000);
    assert.equal(await evaluate(`!document.querySelector('#sidebar').inert && document.querySelector('#sidebar-backdrop').hidden && !document.querySelector('.admin-shell').inert`), true);
    assert.deepEqual(hub.store.state, saved);
    record('Mobile navigation has an overlay, close button, Escape, focus containment/return and scroll lock; navigation labels and desktop resizing retain access without triggering account operations');
  } finally {
    await select('#search', ''); await select('#profile-filter', ''); await select('#status-filter', 'all');
    await size(1500, 1100);
    await hub.store.write(() => { hub.store.state = original; });
    await ready(`document.querySelectorAll('#accounts tr').length===0`, 'layout fixtures restored');
    await evaluate(`document.querySelector('.nav-item[href="#accounts-section"]').click();window.scrollTo({top:0,behavior:'instant'})`);
  }
}