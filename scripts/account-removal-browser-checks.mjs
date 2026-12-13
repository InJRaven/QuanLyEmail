import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { subscriptionData, familyData } from '../extension/lib/domain.js';
import { waitFor } from './cdp.mjs';

// Dashboard-only fixtures and a disposable hub. Never remove a real account.
export async function verifyAccountRemoval({ hub, page, cdp, artifacts, record }) {
  const original = structuredClone(hub.store.state);
  const evaluate = expression => page.evaluate(expression);
  const ready = (expression, label) => waitFor(() => evaluate(expression), label);
  const row = id => `#accounts [data-account-id="${id}"]`;
  const click = selector => evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
  try {
    await hub.store.write(() => {
      const now = new Date().toISOString();
      hub.store.state.connectors = [
        { id: 'remove-first', browser: 'Chrome', name: 'Account removal · Profile 1', lastSeenAt: now },
        { id: 'remove-second', browser: 'Edge', name: 'Same email · Profile 2', lastSeenAt: null },
      ];
      const account = (id, email, connectorId) => ({ id, email, connectorId, session: 'verified', errors: {},
        subscription: subscriptionData({ plan: 'google-ai-pro', checkedAt: now, storageTotalGb: 5120 }),
        family: familyData({ status: 'member', count: 6, role: 'manager', pendingCount: 0, checkedAt: now }) });
      hub.store.state.accounts = [account('remove-one', 'same@example.com', 'remove-first'),
        account('remove-two', 'another@example.com', 'remove-first'), account('remove-other', 'same@example.com', 'remove-second')];
      hub.store.state.jobs = []; hub.store.state.executionSlots = []; hub.store.state.schedulerPaused = true;
    });
    await ready(`document.querySelectorAll('#accounts tr').length===3 && document.querySelector('#account-removal-unavailable').hidden`, 'account removal fixtures ready');
    const saved = structuredClone(hub.store.state.accounts);
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1366, height: 1100, deviceScaleFactor: 1, mobile: false }, page.sessionId);
    assert.ok((await evaluate(`document.querySelector('${row('remove-one')} [data-action="remove-account"]').getAttribute('aria-label')`)).includes('same@example.com'));
    await click(`${row('remove-one')} [data-action="remove-account"]`);
    assert.equal(await evaluate(`document.querySelector('#remove-account-dialog').open`), true);
    assert.equal(await evaluate(`document.activeElement.id`), 'remove-account-cancel');
    const dialogText = await evaluate(`document.querySelector('#remove-account-dialog').textContent`);
    for (const text of ['same@example.com', 'Profile 1', 'Không xóa tài khoản Google', 'Cùng email ở profile khác không bị ảnh hưởng']) assert.ok(dialogText.includes(text), text);
    await click('#remove-account-cancel');
    assert.deepEqual(hub.store.state.accounts, saved);
    await click(`${row('remove-one')} [data-action="remove-account"]`);
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }, page.sessionId);
    await ready(`!document.querySelector('#remove-account-dialog').open`, 'Escape cancels account removal');
    assert.deepEqual(hub.store.state.accounts, saved);
    record('Account-row deletion confirmation identifies the exact email/profile and Google-safe scope; Cancel and Escape leave all data unchanged');

    await click(`${row('remove-one')} [data-action="remove-account"]`);
    const shot = await cdp.send('Page.captureScreenshot', { format: 'png' }, page.sessionId);
    await writeFile(path.join(artifacts, 'account-remove-confirmation.png'), Buffer.from(shot.data, 'base64'));
    await click('#remove-account-confirm');
    await ready(`!document.querySelector('${row('remove-one')}') && document.querySelectorAll('#accounts tr').length===2 && document.querySelector('#removed-accounts-open').textContent.includes('(1)')`, 'confirmed removal hides only the selected account row');
    assert.equal(hub.store.state.connectors.length, 2);
    assert.ok(await evaluate(`Boolean(document.querySelector('${row('remove-other')}'))`));
    assert.equal((await evaluate(`document.querySelector('#account-count').textContent`)).includes('2/2'), true);
    assert.deepEqual(hub.store.state.accounts.find(account => account.id === 'remove-other'), saved[2]);
    await cdp.send('Page.reload', {}, page.sessionId);
    await ready(`!document.querySelector('${row('remove-one')}') && document.querySelectorAll('#accounts tr').length===2 && document.querySelector('#removed-accounts-open').textContent.includes('(1)')`, 'removed account stays hidden after page reload');
    await click('#removed-accounts-open');
    assert.ok((await evaluate(`document.querySelector('#removed-accounts-list').textContent`)).includes('Profile 1'));
    await click('#removed-accounts-list [data-action="restore-account"]');
    await ready(`Boolean(document.querySelector('${row('remove-one')}')) && document.querySelector('#removed-accounts-open').textContent.includes('(0)')`, 'restoration recovers the original account row');
    await click('#removed-accounts-dialog button[value="close"]');
    assert.deepEqual(hub.store.state.accounts, saved);
    assert.equal(hub.store.state.jobs.length, 0);
    record('Deleting from the account list preserves another profile with the same email, survives reload, and restores saved results without launching a sync');

    await click(`${row('remove-one')} [data-action="remove-account-profile"]`);
    assert.equal(await evaluate(`document.querySelector('#remove-profile-dialog').open`), true);
    assert.ok((await evaluate(`document.querySelector('#remove-profile-impact').textContent`)).includes('2 bản ghi'));
    await click('#remove-profile-cancel');
    assert.equal(hub.store.state.removedProfiles.length, original.removedProfiles.length);
    await click(`${row('remove-one')} [data-action="remove-account-profile"]`);
    await click('#remove-profile-confirm');
    await ready(`document.querySelectorAll('#accounts tr').length===1 && Boolean(document.querySelector('${row('remove-other')}'))`, 'row-level profile removal hides all and only that profile');
    assert.deepEqual(hub.store.state.accounts, saved);
    await click('#removed-profiles-open');
    await click('#removed-profiles-list [data-action="restore-profile"]');
    await ready(`document.querySelectorAll('#accounts tr').length===3`, 'existing profile recovery restores the account list');
    await click('#removed-profiles-dialog button[value="close"]');
    assert.equal(hub.store.state.jobs.length, 0);
    record('Delete profile on an account row reuses the existing reversible profile-removal API, hiding all its emails without touching other profiles');

    // An older already-running server serves new assets but lacks new routes.
    // Verify the UI explains restart requirements instead of failing with 404.
    await evaluate(`window.originalAccountFetch=window.fetch;window.fetch=async (...args)=>{const response=await window.originalAccountFetch(...args);if(typeof args[0]==='string' && args[0]==='/api/state'){const data=await response.json();delete data.capabilities;return new Response(JSON.stringify(data),{status:response.status,headers:response.headers})}return response}`);
    await ready(`!document.querySelector('#account-removal-unavailable').hidden && document.querySelector('${row('remove-one')} [data-action="remove-account"]').disabled`, 'old server clearly disables unsupported account deletion');
    assert.ok((await evaluate(`document.querySelector('#account-removal-unavailable').textContent`)).includes('khởi động lại'));
    await evaluate(`window.fetch=window.originalAccountFetch`);
    await ready(`document.querySelector('#account-removal-unavailable').hidden && !document.querySelector('${row('remove-one')} [data-action="remove-account"]').disabled`, 'capability restoration enables deletion');
    record('A running older hub shows explicit restart guidance and disables unsupported account deletion while other dashboard functions stay available');

    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true }, page.sessionId);
    await click(`${row('remove-two')} [data-action="remove-account"]`);
    assert.equal(await evaluate(`document.documentElement.scrollWidth<=innerWidth && document.querySelector('#remove-account-dialog').scrollWidth<=document.querySelector('#remove-account-dialog').clientWidth`), true);
    await click('#remove-account-cancel');
    assert.equal(await evaluate(`document.querySelector('${row('remove-two')} .row-removals').scrollWidth<=document.querySelector('${row('remove-two')} .row-removals').clientWidth`), true);
    record('Account/profile deletion controls and native themed confirmation remain usable at 390px mobile without horizontal overflow');
  } finally {
    await evaluate(`if(window.originalAccountFetch)window.fetch=window.originalAccountFetch;for(const dialog of document.querySelectorAll('dialog[open]'))dialog.close()`);
    await hub.store.write(() => { hub.store.state = original; });
    await ready(`document.querySelectorAll('#accounts tr').length===0`, 'removal fixture restored');
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1500, height: 1100, deviceScaleFactor: 1, mobile: false }, page.sessionId);
  }
}