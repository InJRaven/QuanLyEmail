import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { familyData, subscriptionData } from '../extension/lib/domain.js';
import { delay, waitFor } from './cdp.mjs';

// Disposable dashboard data only. Statistics are read-only shortcuts, never jobs.
export async function verifyStatFilters({ hub, page, cdp, artifacts, record }) {
  const original = structuredClone(hub.store.state);
  const evaluate = expression => page.evaluate(expression);
  const ready = (expression, label) => waitFor(() => evaluate(expression), label);
  const click = selector => evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const select = (selector, value) => evaluate(`document.querySelector(${JSON.stringify(selector)}).value=${JSON.stringify(value)};document.querySelector(${JSON.stringify(selector)}).dispatchEvent(new Event(${JSON.stringify(selector === '#search' ? 'input' : 'change')}))`);
  const card = key => `#stats [data-stat="${key}"]`;
  const ids = () => evaluate(`Array.from(document.querySelectorAll('#accounts tr')).map(row=>row.dataset.accountId).sort()`);
  const totals = () => evaluate(`Object.fromEntries(Array.from(document.querySelectorAll('#stats [data-stat]')).map(card=>[card.dataset.stat,card.querySelector('.stat-value').textContent]))`);
  const activate = async (key, filter, expectedIds) => {
    await click('.nav-item[href="#overview"]');
    await click(card(key));
    assert.equal(await evaluate(`document.querySelector('#status-filter').value`), filter);
    assert.equal(await evaluate(`document.querySelector('#search').value`), '');
    assert.equal(await evaluate(`document.querySelector('#profile-filter').value`), '');
    assert.deepEqual(await ids(), [...expectedIds].sort());
    assert.equal(await evaluate(`document.querySelector('${card(key)}').getAttribute('aria-pressed')`), 'true');
    assert.equal(await evaluate(`document.activeElement.id`), 'accounts-heading');
    assert.equal(await evaluate(`document.querySelector('.table-scroll').scrollTop`), 0);
    assert.equal(await evaluate(`document.querySelector('#workspace-title').textContent`), 'Tài khoản Google');
  };
  const privacyKey = 'gmail-center.account-emails-hidden';
  const preference = await evaluate(`localStorage.getItem(${JSON.stringify(privacyKey)})`);
  try {
    await hub.store.write(() => {
      const older = '2026-11-23T16:00:00.000Z'; const newer = '2026-11-24T07:00:00.000Z';
      hub.store.state.connectors = [
        { id: 'stat-work', browser: 'Chrome', name: 'Work', lastSeenAt: new Date().toISOString() },
        { id: 'stat-home', browser: 'Edge', name: 'Home', lastSeenAt: null },
      ];
      const account = (id, extra = {}) => ({ id, email: `${id}@example.com`, connectorId: 'stat-work', session: 'verified', errors: {},
        subscription: subscriptionData({ plan: 'google-ai-pro', checkedAt: older }),
        family: familyData({ status: 'member', role: 'manager', count: 5, pendingCount: 1, checkedAt: older }), ...extra });
      hub.store.state.accounts = [
        account('stat-old', { email: 'manager@example.com', family: familyData({ status: 'member', role: 'manager', count: 2, pendingCount: 0, checkedAt: older }) }),
        account('stat-new', { email: 'manager@example.com', connectorId: 'stat-home', family: familyData({ status: 'member', role: 'manager', count: 4, pendingCount: 1, checkedAt: newer }) }),
        account('stat-open', { family: familyData({ status: 'member', role: 'manager', count: 3, pendingCount: 1, checkedAt: newer }) }),
        account('stat-full', { subscription: subscriptionData({ plan: 'none', status: 'none', checkedAt: newer }),
          lastSubscriptionChange: { fromPlan: 'google-ai-pro', toPlan: 'none', observedAt: newer, previousCheckedAt: older } }),
        account('stat-member', { subscription: subscriptionData({ plan: 'none', status: 'none', checkedAt: older }), family: familyData({ status: 'member', role: 'member', count: 4, pendingCount: 1, checkedAt: older }) }),
        account('stat-unread', { subscription: subscriptionData(), family: familyData(), session: 'candidate' }),
        account('stat-error', { family: familyData(), errors: { family: 'Test-only identity check needed.' },
          subscription: subscriptionData({ plan: 'none', status: 'none', checkedAt: newer }),
          lastSubscriptionChange: { fromPlan: 'google-ai-pro', toPlan: 'none', observedAt: newer, previousCheckedAt: older } }),
        account('stat-revoked', { connectorId: 'revoked', subscription: subscriptionData({ plan: 'google-one-other', checkedAt: older }), family: familyData({ status: 'none', checkedAt: older }) }),
      ];
      hub.store.state.jobs = []; hub.store.state.executionSlots = []; hub.store.state.schedulerPaused = true;
    });
    await ready(`document.querySelectorAll('#accounts tr').length===8`, 'statistical filter fixtures ready');
    const saved = structuredClone(hub.store.state);
    const overview = await totals();
    const profileCount = await evaluate(`document.querySelectorAll('#profiles .profile-card').length`);
    assert.deepEqual(overview, { profiles: String(profileCount), emails: '7', lost: '2', 'needs-review': '2', 'family-slots': '8' });
    assert.equal(await evaluate(`document.querySelectorAll('#stats [data-stat]')[2].dataset.stat`), 'lost');
    assert.equal(await evaluate(`document.querySelector('${card('lost')} .stat-label').textContent`), 'Phiên bị mất gói');
    assert.equal(await evaluate(`document.querySelector('${card('lost')}').getAttribute('aria-label').includes('Không gồm tài khoản miễn phí từ đầu')`), true);
    assert.equal(await evaluate(`Boolean(document.querySelector('#stats [data-stat="ai"]'))`), false);
    for (const key of Object.keys(overview)) {
      assert.equal(await evaluate(`document.querySelector('${card(key)}').tagName`), 'BUTTON');
      assert.equal(await evaluate(`document.querySelector('${card(key)}').getAttribute('aria-controls')`), 'accounts');
    }
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1366, height: 1000, deviceScaleFactor: 1, mobile: false }, page.sessionId);
    await select('#search', 'no-match'); await select('#profile-filter', 'stat-home'); await select('#status-filter', 'none');
    await activate('lost', 'lost', ['stat-full', 'stat-error']);
    await activate('needs-review', 'errors', ['stat-unread', 'stat-error']);
    await activate('profiles', 'managed-profiles', ['stat-old', 'stat-new', 'stat-open', 'stat-full', 'stat-member', 'stat-unread', 'stat-error']);
    await activate('emails', 'all', saved.accounts.map(account => account.id));
    await activate('family-slots', 'family-slots', ['stat-new', 'stat-open', 'stat-revoked']);
    assert.ok((await evaluate(`document.querySelector('#account-filter-state').textContent`)).includes('không phải số email'));
    assert.deepEqual(await totals(), overview, 'Global numbers cannot shrink with the account table.');
    assert.deepEqual(hub.store.state, saved, 'Clicking any statistical card cannot enqueue or mutate records.');
    record('All five native statistic buttons filter the matching account rows, clear stale search/profile selections, move to the table and preserve global totals and source data');

    await select('#search', 'manager@example.com');
    assert.deepEqual(await ids(), ['stat-new']);
    await select('#profile-filter', 'stat-work');
    assert.deepEqual(await ids(), [], 'An old profile cannot replace the newest manager source when narrowing slot results.');
    await click('#reset-account-filters');
    assert.equal(await evaluate(`document.querySelector('${card('emails')}').getAttribute('aria-pressed')`), 'true');
    await select('#status-filter', 'lost');
    assert.equal(await evaluate(`document.querySelector('${card('lost')}').getAttribute('aria-pressed')`), 'true');
    await select('#status-filter', 'ai');
    assert.equal(await evaluate(`document.querySelectorAll('#stats [aria-pressed="true"]').length`), 0);
    assert.deepEqual(await ids(), ['stat-new', 'stat-old', 'stat-open']);
    await select('#status-filter', 'none');
    assert.equal(await evaluate(`document.querySelectorAll('#stats [aria-pressed="true"]').length`), 0);
    await activate('family-slots', 'family-slots', ['stat-new', 'stat-open', 'stat-revoked']);
    const hidden = await evaluate(`document.querySelector('#toggle-account-emails').getAttribute('aria-pressed')==='true'`);
    if (!hidden) await click('#toggle-account-emails');
    await activate('lost', 'lost', ['stat-full', 'stat-error']);
    assert.ok(!(await evaluate(`document.querySelector('#accounts').outerHTML`)).includes('stat-full@example.com'));
    await activate('family-slots', 'family-slots', ['stat-new', 'stat-open', 'stat-revoked']);
    assert.equal(await evaluate(`document.querySelector('#toggle-account-emails').getAttribute('aria-pressed')`), 'true');
    record('Card selection stays synchronized with manual status filters and reset; slot filtering uses one newest unique manager and combines with search/profile without revealing masked email');

    await cdp.send('Page.bringToFront', {}, page.sessionId);
    await click('.nav-item[href="#overview"]');
    await evaluate(`document.querySelector('${card('lost')}').focus()`);
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' }, page.sessionId);
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 }, page.sessionId);
    await ready(`document.querySelector('#status-filter').value==='lost'`, 'Enter activates lost-plan statistic filter');
    assert.deepEqual(await ids(), ['stat-error', 'stat-full']);
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true }, page.sessionId);
    await click('.nav-item[href="#overview"]');
    await evaluate(`document.querySelector('${card('family-slots')}').focus()`);
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 }, page.sessionId);
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 }, page.sessionId);
    await ready(`document.querySelector('#status-filter').value==='family-slots'`, 'Space activates slot statistic on mobile');
    assert.deepEqual(await ids(), ['stat-new', 'stat-open', 'stat-revoked']);
    assert.equal(await evaluate(`document.documentElement.scrollWidth<=innerWidth`), true);
    record('Statistic filtering works with Enter, Space and mobile account cards, returning keyboard focus to the account heading');

    await hub.store.write(() => { hub.store.state.accounts.find(account => account.id === 'stat-new').subscription = subscriptionData({ plan: 'none', status: 'none', checkedAt: '2026-11-25T00:00:00.000Z' }); });
    await ready(`document.querySelector('${card('family-slots')} .stat-value').textContent==='7' && !document.querySelector('[data-account-id="stat-new"]')`, 'lost-plan manager is excluded without falling back to stale paid profile');
    await hub.store.write(() => { hub.store.state.accounts.find(account => account.id === 'stat-revoked').subscription = subscriptionData({ plan: 'none', status: 'none', checkedAt: '2026-11-25T00:00:00.000Z' }); });
    await ready(`document.querySelector('${card('family-slots')} .stat-value').textContent==='2' && document.querySelectorAll('#accounts tr').length===1`, 'unconfigured no-plan account loses its five slots');
    assert.deepEqual(await ids(), ['stat-open']);
    await hub.store.write(() => { hub.store.state.accounts.find(account => account.id === 'stat-open').subscription = subscriptionData({ plan: 'none', status: 'none', checkedAt: '2026-11-25T00:00:00.000Z' }); });
    await ready(`document.querySelector('${card('family-slots')} .stat-value').textContent==='0' && document.querySelectorAll('#accounts tr').length===0`, 'no-plan sources cannot appear in the slot filter');
    await hub.store.write(() => { hub.store.state = structuredClone(saved); });
    await ready(`document.querySelector('${card('family-slots')} .stat-value').textContent==='8' && document.querySelectorAll('#accounts tr').length===3`, 'paid group and paid no-group capacities restored');
    assert.equal(hub.store.state.jobs.length, 0);
    record('Slot card and active filter exclude no-plan managers and unconfigured accounts immediately, without resurrecting older paid observations or changing Family data');

    await hub.store.write(() => { hub.store.state.accounts.find(account => account.id === 'stat-new').family.pendingCount = 2; });
    await ready(`document.querySelectorAll('#accounts tr').length===2 && !document.querySelector('[data-account-id="stat-new"]')`, 'active slot results respond to live invitation update');
    assert.deepEqual(await ids(), ['stat-open', 'stat-revoked']);
    assert.equal(await evaluate(`document.querySelector('${card('family-slots')} .stat-value').textContent`), '7');
    assert.equal(await evaluate(`document.querySelector('${card('family-slots')}').getAttribute('aria-pressed')`), 'true');
    await hub.store.write(() => { hub.store.state.accounts.find(account => account.id === 'stat-open').family.pendingCount = 3; });
    await ready(`document.querySelector('${card('family-slots')} .stat-value').textContent==='5' && document.querySelectorAll('#accounts tr').length===1`, 'unconfigured email stays in slot filter after every existing group becomes full');
    assert.deepEqual(await ids(), ['stat-revoked']);
    assert.equal(await evaluate(`document.querySelector('[data-account-id="stat-revoked"] .family-badge').textContent`), 'Không có nhóm');
    assert.ok((await evaluate(`document.querySelector('${card('family-slots')} .stat-note').textContent`)).includes('1 email chưa có nhóm × 5 slot.'));
    assert.ok((await evaluate(`document.querySelector('#status-filter').selectedOptions[0].textContent`)).includes('chưa có nhóm'));
    await hub.store.write(() => {
      hub.store.state.accounts.find(account => account.id === 'stat-revoked').family = familyData({ status: 'member', role: 'member', count: 4, pendingCount: 0, checkedAt: '2026-11-24T09:00:00.000Z' });
    });
    await ready(`document.querySelector('${card('family-slots')} .stat-value').textContent==='0' && document.querySelectorAll('#accounts tr').length===0`, 'zero slots keep an honest empty result');
    assert.equal(await evaluate(`document.querySelector('#empty').hidden`), false);
    assert.equal(await evaluate(`document.querySelector('#reset-account-filters').hidden`), false);
    await activate('family-slots', 'family-slots', []);
    await click('#reset-account-filters');
    assert.equal((await ids()).length, 8);
    assert.equal(hub.store.state.jobs.length, 0);
    record('Active slot filtering includes five-slot unconfigured emails, follows live no-group/member transitions and full groups, and handles zero matches without generating jobs');

    await hub.store.write(() => { hub.store.state = structuredClone(saved); });
    await ready(`document.querySelector('${card('family-slots')} .stat-value').textContent==='8'`, 'restored statistics arrive');
    await click('.nav-item[href="#overview"]');
    await evaluate(`document.querySelector('${card('lost')}').focus()`);
    await hub.store.write(() => { hub.store.state.accounts[0].errors.family = 'Live refresh should preserve focused statistic.'; });
    await ready(`document.querySelector('${card('needs-review')} .stat-value').textContent==='3'`, 'overview redraw while keyboard is on a card');
    assert.equal(await evaluate(`document.activeElement.dataset.stat`), 'lost');
    await hub.store.write(() => { hub.store.state = structuredClone(saved); });
    await ready(`document.querySelector('${card('needs-review')} .stat-value').textContent==='2'`, 'overview fixture reset');
    await activate('lost', 'lost', ['stat-error', 'stat-full']);
    await hub.store.write(() => {
      for (const id of ['stat-error', 'stat-full']) {
        const account = hub.store.state.accounts.find(account => account.id === id);
        account.subscription = subscriptionData({ plan: 'google-ai-pro', checkedAt: '2026-11-25T06:00:00.000Z' });
        account.lastSubscriptionChange = { fromPlan: 'none', toPlan: 'google-ai-pro', observedAt: '2026-11-25T06:00:00.000Z' };
      }
    });
    await ready(`document.querySelector('${card('lost')} .stat-value').textContent==='0' && document.querySelectorAll('#accounts tr').length===0`, 'recovered plans leave both the lost count and active filter');
    await activate('lost', 'lost', []);
    assert.equal(await evaluate(`document.querySelector('#empty').hidden`), false);
    assert.equal(await evaluate(`document.querySelector('${card('lost')}').getAttribute('aria-pressed')`), 'true');
    await hub.store.write(() => {
      const account = hub.store.state.accounts.find(account => account.id === 'stat-open');
      account.subscription = subscriptionData({ plan: 'none', status: 'none', checkedAt: '2026-11-25T07:00:00.000Z' });
      account.lastSubscriptionChange = { fromPlan: 'google-ai-pro', toPlan: 'none', observedAt: '2026-11-25T07:00:00.000Z' };
    });
    await ready(`document.querySelector('${card('lost')} .stat-value').textContent==='1' && document.querySelectorAll('#accounts tr').length===1`, 'new plan loss reaches the selected lost-plan card and filter');
    assert.deepEqual(await ids(), ['stat-open']);
    await hub.store.write(() => { hub.store.state.accounts.find(account => account.id === 'stat-open').removedAt = '2026-11-25T07:30:00.000Z'; });
    await ready(`document.querySelector('${card('lost')} .stat-value').textContent==='0' && document.querySelectorAll('#accounts tr').length===0`, 'removed lost sessions are excluded');
    assert.equal(hub.store.state.jobs.length, 0);
    record('Lost-plan statistic counts recorded losses rather than first-time free or unread plans, follows recovery/new loss/deletion live and remains clickable with zero results without launching sync');
    await hub.store.write(() => { hub.store.state = structuredClone(saved); });
    await ready(`document.querySelector('${card('lost')} .stat-value').textContent==='2' && document.querySelectorAll('#accounts tr').length===2`, 'recorded-loss fixture restored');
    for (const width of [1366, 390]) {
      await cdp.send('Emulation.setDeviceMetricsOverride', { width, height: width < 600 ? 844 : 1100, deviceScaleFactor: 1, mobile: width < 600 }, page.sessionId);
      await activate('lost', 'lost', ['stat-error', 'stat-full']);
      assert.equal(await evaluate(`document.documentElement.scrollWidth<=innerWidth`), true);
      await ready(`document.querySelector('#toast').hidden`, 'toast clears before lost-plan screenshot');
      const lostImage = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false }, page.sessionId);
      await writeFile(path.join(artifacts, `stat-filter-lost-${width}.png`), Buffer.from(lostImage.data, 'base64'));
      await activate('family-slots', 'family-slots', ['stat-new', 'stat-open', 'stat-revoked']);
      await ready(`document.querySelector('#toast').hidden`, 'toast clears before filter screenshot');
      await delay(250);
      const image = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false }, page.sessionId);
      await writeFile(path.join(artifacts, `stat-filter-family-${width}.png`), Buffer.from(image.data, 'base64'));
    }
    assert.equal(hub.store.state.accounts.length, 8);
    record('Live statistics preserve keyboard focus on redraw and show the selected Family shortcut clearly on desktop and mobile');
  } finally {
    await select('#search', ''); await select('#profile-filter', ''); await select('#status-filter', 'all');
    const hidden = await evaluate(`document.querySelector('#toggle-account-emails').getAttribute('aria-pressed')==='true'`);
    if (hidden !== (preference === 'true')) await click('#toggle-account-emails');
    await evaluate(`${preference === null ? `localStorage.removeItem(${JSON.stringify(privacyKey)})` : `localStorage.setItem(${JSON.stringify(privacyKey)},${JSON.stringify(preference)})`}`);
    await hub.store.write(() => { hub.store.state = original; });
    await ready(`document.querySelectorAll('#accounts tr').length===0`, 'statistical fixtures restored');
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1500, height: 1100, deviceScaleFactor: 1, mobile: false }, page.sessionId);
  }
}