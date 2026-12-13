import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { CONNECTOR_VERSION, subscriptionData, familyData } from '../extension/lib/domain.js';
import { waitFor, delay } from './cdp.mjs';

// Isolated dashboard fixtures only. No real accounts or Google sessions.
export async function verifyAccountTable({ hub, page, cdp, artifacts, record }) {
  const original = structuredClone(hub.store.state);
  const now = new Date().toISOString();
  const health = version => ({ version, ready: true, checkedAt: now, runner: 'service-worker', executionProtocol: 1,
    googleAccess: Object.fromEntries(['one.google.com', 'myaccount.google.com', 'families.google.com', 'accounts.google.com'].map(host => [host, true])) });
  const evaluate = expression => page.evaluate(expression);
  const ready = (expression, label) => waitFor(() => evaluate(expression), label);
  const mutate = action => hub.store.write(action);
  const select = async (id, value) => evaluate(`document.querySelector(${JSON.stringify(id)}).value=${JSON.stringify(value)}; document.querySelector(${JSON.stringify(id)}).dispatchEvent(new Event(${JSON.stringify(id === '#search' ? 'input' : 'change')}));`);
  const row = id => `[data-account-id="${id}"]`;
  const capture = async (name, width, height) => {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 }, page.sessionId);
    await evaluate(`document.querySelector('#accounts-section').scrollIntoView({block:'start',behavior:'instant'});`);
    await delay(120);
    const shot = await cdp.send('Page.captureScreenshot', { format: 'png' }, page.sessionId);
    await writeFile(path.join(artifacts, name), Buffer.from(shot.data, 'base64'));
  };
  try {
    await mutate(() => {
      hub.store.state.schedulerPaused = true;
      hub.store.state.connectors = [
        { id: 'table-online', browser: 'Chrome', name: 'Gemini Pro 152 · Profile 554', lastSeenAt: now },
        { id: 'table-offline', browser: 'Edge', name: 'Family · Profile 12', lastSeenAt: null },
      ];
      const account = (id, email, overrides = {}) => ({ id, email, connectorId: 'table-online', session: 'verified', lastAttemptAt: now, errors: {},
        subscription: subscriptionData({ plan: 'google-ai-pro', storageTotalGb: 5120, checkedAt: now }),
        family: familyData({ status: 'member', role: 'manager', count: 6, pendingCount: 0, checkedAt: now }), ...overrides });
      const free = subscriptionData({ plan: 'none', status: 'none', storageTotalGb: 15, noPlanReason: 'free-15gb-layout', checkedAt: now });
      hub.store.state.accounts = [
        account('table-pro', 'pro.account@example.com'),
        account('table-free', 'free.account@example.com', { subscription: free, family: familyData({ status: 'member', role: 'unknown', count: 3, pendingCount: null, checkedAt: now }) }),
        account('table-lost', 'lost.account@example.com', { subscription: free, lastSubscriptionChange: { fromPlan: 'google-ai-pro', toPlan: 'none', observedAt: now }, connectorId: 'table-offline' }),
        account('table-unknown', 'new.account.with.a.long.address@example.com', { session: 'candidate', subscription: subscriptionData(), family: familyData(), lastAttemptAt: null }),
        account('table-error', 'error.account@example.com', { errors: { family: 'Google yêu cầu xác minh. Giữ kết quả Family đã lưu.' }, connectorId: 'table-offline' }),
        account('table-billing', 'billing.account@example.com', { subscription: subscriptionData({ plan: 'google-ai-ultra', status: 'cancelled-renewal', source: 'family', dateLabel: 'Quyền lợi đến 31/12/2026', checkedAt: now, storageTotalGb: 10240 }), family: familyData({ status: 'member', role: 'member', count: 4, pendingCount: 1, checkedAt: now }) }),
      ];
    });
    await ready(`document.querySelector('${row('table-pro')} .quota-value')?.textContent === '5120 GB'`, 'compact account table fixture');
    const stored = structuredClone(hub.store.state.accounts);
    for (const id of ['table-pro', 'table-billing']) {
      const content = await evaluate(`document.querySelector('${row(id)} .account-plan').textContent`);
      assert.ok(!/Chưa xác định|gia hạn|Quyền lợi|Được chia sẻ/.test(content), content);
    }
    assert.equal(await evaluate(`document.querySelector('${row('table-free')} .plan-badge').textContent`), 'Không có gói');
    assert.equal(await evaluate(`document.querySelector('${row('table-free')} .quota-value').textContent`), '15 GB');
    assert.equal(await evaluate(`document.querySelector('${row('table-unknown')} .plan-badge').textContent`), 'Chưa đọc được gói');
    assert.equal(await evaluate(`document.querySelector('${row('table-unknown')} .quota-value').textContent`), 'Chưa đọc được');
    assert.equal(await evaluate(`document.querySelector('${row('table-lost')} .account-plan .subscription-change') === null`), true);
    assert.equal(await evaluate(`document.querySelector('${row('table-lost')} .account-result').textContent.includes('Mất gói đã ghi nhận')`), true);
    assert.equal(await evaluate(`document.querySelector('${row('table-error')} .error-cell').textContent.startsWith('Family:')`), true);
    assert.equal(await evaluate(`document.querySelector('${row('table-error')} .account-sync-hint').textContent.includes('kết quả đã lưu')`), true);
    assert.equal(await evaluate(`document.querySelectorAll('${row('table-pro')} time[datetime]').length`), 2);
    assert.equal(await evaluate(`document.querySelector('${row('table-free')} .family-pending').textContent`), 'Lời mời chờ: chưa xác định');
    assert.equal(await evaluate(`document.querySelector('${row('table-billing')} .family-pending').textContent`), '1 lời mời chờ');
    assert.ok((await evaluate(`document.querySelector('${row('table-free')} .family-role-hint').textContent`)).includes('lần đọc cũ'));
    record('AI/One cells show only observed plan and total GB; unknown quotas, read errors, saved results and recorded plan loss remain explicit');

    await mutate(() => { hub.store.state.connectors.find(connector => connector.id === 'table-online').health = health('2.4.0'); });
    await ready(`document.querySelector('${row('table-free')} .family-role-hint')?.textContent.includes('v2.4.0')`, 'unknown family role labels the actual old connector version');
    assert.ok((await evaluate(`document.querySelector('${row('table-free')} .family-role-hint').textContent`)).includes(`v${CONNECTOR_VERSION}`));
    await mutate(() => { hub.store.state.connectors.find(connector => connector.id === 'table-online').health = health(CONNECTOR_VERSION); });
    await ready(`document.querySelector('${row('table-free')} .family-role-hint')?.textContent.includes('lần đọc cũ')`, 'updated connector still needs a new result rather than relabeling the old unknown role');
    record('Family role hints distinguish old connector versions from saved pre-update readings without changing unknown roles');

    await evaluate(`document.querySelector('${row('table-billing')} [data-action="account-details"]').click()`);
    assert.equal(await evaluate(`document.querySelector('#details-dialog').open`), true);
    const facts = await evaluate(`document.querySelector('.detail-facts').textContent`);
    for (const text of ['Đã hủy gia hạn', 'Được chia sẻ qua Family', 'Quyền lợi đến 31/12/2026']) assert.ok(facts.includes(text), facts);
    await evaluate(`document.querySelector('#details-dialog button[value="close"]').click()`);
    record('Billing/source/date metadata remains available in Details rather than repeating unknown fields in the main table');

    for (const [filter, count] of [['ai', 3], ['none', 2], ['lost', 1], ['family', 5], ['errors', 2], ['all', 6]]) {
      await select('#status-filter', filter);
      assert.equal(await evaluate(`document.querySelectorAll('#accounts tr').length`), count, filter);
    }
    await select('#search', 'PRO.ACCOUNT');
    assert.equal(await evaluate(`document.querySelectorAll('#accounts tr').length`), 1);
    await select('#search', 'no-match-at-all');
    assert.equal(await evaluate(`document.querySelectorAll('#accounts tr').length`), 0);
    assert.equal(await evaluate(`document.querySelector('#empty').hidden`), false);
    await select('#search', '');
    await select('#profile-filter', 'table-offline');
    assert.equal(await evaluate(`document.querySelectorAll('#accounts tr').length`), 2);
    await select('#profile-filter', '');
    record('Search, per-profile and AI/no-plan/lost/Family/error filters keep their original behavior');

    for (const [width, height, name] of [[1920, 1150, 'accounts-table-desktop-1920.png'], [1366, 1100, 'accounts-table-desktop-1366.png'], [1200, 1000, 'accounts-table-laptop-1200.png'], [900, 1000, 'accounts-table-tablet.png'], [390, 844, 'accounts-table-mobile.png']]) {
      await capture(name, width, height);
      assert.equal(await evaluate('document.documentElement.scrollWidth <= innerWidth'), true, `Page overflow at ${width}px`);
      assert.equal(await evaluate(`document.querySelector('${row('table-pro')} .account-plan').scrollWidth <= document.querySelector('${row('table-pro')} .account-plan').clientWidth`), true);
      assert.equal(await evaluate(`document.querySelector('.table-scroll').scrollWidth <= document.querySelector('.table-scroll').clientWidth`), true, `Table requires horizontal scroll at ${width}px`);
      if (width < 1251) {
        assert.equal(await evaluate(`getComputedStyle(document.querySelector('${row('table-pro')}')).display`), 'grid');
        assert.equal(await evaluate(`getComputedStyle(document.querySelector('${row('table-pro')} .account-plan .mobile-cell-heading')).display`), 'block');
        assert.equal(await evaluate(`document.querySelector('.table-scroll').scrollWidth <= document.querySelector('.table-scroll').clientWidth`), true);
      } else assert.equal(await evaluate(`getComputedStyle(document.querySelector('${row('table-pro')}')).display`), 'table-row');
    }
    record('Readable desktop table becomes labeled account cards at tablet/mobile widths with no horizontal page overflow');

    const actionSelector = `${row('table-pro')} [data-action="account-sync"]`;
    await evaluate(`document.querySelector('${actionSelector}').focus()`);
    assert.equal(await evaluate(`document.activeElement.dataset.action`), 'account-sync');
    assert.ok((await evaluate(`document.activeElement.getAttribute('aria-label')`)).includes('pro.account@example.com'));
    await evaluate(`document.querySelector('${actionSelector}').click()`);
    await waitFor(() => hub.store.state.jobs.some(job => job.kind === 'sync' && job.email === 'pro.account@example.com' && job.connectorId === 'table-online'), 'per-account sync route unchanged');
    await mutate(() => { hub.store.state.jobs = []; });
    for (const target of ['gmail', 'one', 'family']) {
      await evaluate(`document.querySelector('${row('table-pro')} [data-target="${target}"]').click()`);
      await waitFor(() => hub.store.state.jobs.some(job => job.kind === 'open' && job.target === target && job.email === 'pro.account@example.com' && job.connectorId === 'table-online'), `open ${target} through the correct profile`);
      await mutate(() => { hub.store.state.jobs = []; });
    }
    assert.deepEqual(hub.store.state.accounts, stored, 'Rendering, filters and queue actions must never rewrite account data.');
    record('Keyboard-labeled sync, Details and all three Google shortcuts preserve the selected email/profile without changing stored account data');
  } finally {
    await select('#search', ''); await select('#status-filter', 'all'); await select('#profile-filter', '');
    await mutate(() => { hub.store.state = original; });
    await ready(`document.querySelectorAll('#accounts tr').length === 0`, 'account table fixture restored');
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1500, height: 1100, deviceScaleFactor: 1, mobile: false }, page.sessionId);
    await evaluate(`window.scrollTo({top:0,behavior:'instant'});`);
  }
}