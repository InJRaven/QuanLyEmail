import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { familyData, subscriptionData } from '../extension/lib/domain.js';
import { delay, waitFor } from './cdp.mjs';

// A disposable hub and synthetic records only. Masking must never rewrite the
// source identity, profile, observations, queue targets or exported reports.
export async function verifyEmailVisibility({ hub, page, cdp, artifacts, record }) {
  const original = structuredClone(hub.store.state);
  const key = 'gmail-center.account-emails-hidden';
  const evaluate = expression => page.evaluate(expression);
  const ready = (expression, label) => waitFor(() => evaluate(expression), label);
  const click = selector => evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const select = (selector, value) => evaluate(`document.querySelector(${JSON.stringify(selector)}).value=${JSON.stringify(value)};document.querySelector(${JSON.stringify(selector)}).dispatchEvent(new Event('input'))`);
  const row = id => `#accounts [data-account-id="${id}"]`;
  const preference = await evaluate(`localStorage.getItem(${JSON.stringify(key)})`);
  const refresh = async () => {
    await cdp.send('Page.reload', {}, page.sessionId);
    await ready(`document.querySelectorAll('#accounts tr').length===3`, 'privacy fixture rendered after reload');
  };
  const assertMasked = async () => {
    const html = await evaluate(`document.querySelector('#accounts').outerHTML`);
    for (const email of ['private.account@example.com', 'other.account@example.net', 'wrong.account@example.org', 'profile.name@example.com']) {
      assert.ok(!html.includes(email), `Hidden table leaked ${email}`);
    }
    assert.equal(await evaluate(`document.querySelector('${row('privacy-one')} .email-text').textContent`), 'priva***ount@example.com');
    assert.equal(await evaluate(`document.querySelector('${row('privacy-two')} .email-text').textContent`), 'other***ount@example.net');
    assert.equal(await evaluate(`document.querySelector('#toggle-account-emails').getAttribute('aria-pressed')`), 'true');
    assert.equal(await evaluate(`document.querySelector('#toggle-account-emails').textContent`), 'Hiện email');
  };
  try {
    await evaluate(`localStorage.removeItem(${JSON.stringify(key)})`);
    await hub.store.write(() => {
      const now = new Date().toISOString();
      hub.store.state.schedulerPaused = true;
      hub.store.state.connectors = [
        { id: 'privacy-first', browser: 'Chrome', name: 'Work profile.name@example.com', lastSeenAt: now },
        { id: 'privacy-second', browser: 'Edge', name: 'Home', lastSeenAt: null },
      ];
      const account = (id, email, connectorId) => ({ id, email, connectorId, session: 'verified', errors: {},
        subscription: subscriptionData({ plan: 'google-ai-pro', storageTotalGb: 5120, checkedAt: now }),
        family: familyData({ status: 'member', role: 'manager', count: 6, pendingCount: 0, checkedAt: now }) });
      hub.store.state.accounts = [account('privacy-one', 'private.account@example.com', 'privacy-first'),
        account('privacy-two', 'other.account@example.net', 'privacy-first'), account('privacy-shared', 'private.account@example.com', 'privacy-second')];
      hub.store.state.accounts[0].errors.family = 'Trang trả về wrong.account@example.org nhưng cần private.account@example.com.';
      hub.store.state.jobs = []; hub.store.state.executionSlots = [];
    });
    await refresh();
    const saved = structuredClone(hub.store.state.accounts);
    const connectors = structuredClone(hub.store.state.connectors);
    assert.equal(await evaluate(`document.querySelector('${row('privacy-one')} .email-text').textContent`), 'private.account@example.com');
    assert.equal(await evaluate(`document.querySelector('#toggle-account-emails').getAttribute('aria-pressed')`), 'false');
    await cdp.send('Page.bringToFront', {}, page.sessionId);
    await evaluate(`document.querySelector('#toggle-account-emails').focus()`);
    assert.equal(await evaluate(`document.activeElement.id`), 'toggle-account-emails');
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' }, page.sessionId);
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 }, page.sessionId);
    await ready(`document.querySelector('#toggle-account-emails').getAttribute('aria-pressed')==='true'`, 'keyboard activates hide-email toggle');
    await assertMasked();
    assert.equal(await evaluate(`document.activeElement.id`), 'toggle-account-emails');
    const copied = await evaluate(`(()=>{const selection=window.getSelection();const range=document.createRange();range.selectNodeContents(document.querySelector('#accounts'));selection.removeAllRanges();selection.addRange(range);const text=selection.toString();selection.removeAllRanges();return text})()`);
    assert.ok(copied.includes('priva***ount@example.com'));
    assert.ok(copied.includes('wrong***ount@example.org'));
    assert.ok(!copied.includes('private.account@example.com'));
    assert.ok(!copied.includes('wrong.account@example.org'));
    assert.ok((await evaluate(`document.querySelector('#account-email-visibility-state').textContent`)).includes('CSV/JSON'));
    assert.deepEqual(hub.store.state.accounts, saved);
    assert.deepEqual(hub.store.state.connectors, connectors);
    assert.equal(hub.store.state.jobs.length, 0);
    record('Keyboard hide/show toggle masks email labels, error text, profile tooltips, accessibility labels and copied table text without changing account data');

    await select('#search', 'other.account@example.net');
    assert.equal(await evaluate(`document.querySelectorAll('#accounts tr').length`), 1);
    assert.equal(await evaluate(`document.querySelector('#accounts tr').dataset.accountId`), 'privacy-two');
    await click('#toggle-account-emails');
    assert.equal(await evaluate(`document.querySelector('#accounts .email-text').textContent`), 'other.account@example.net');
    await click('#toggle-account-emails');
    assert.equal(await evaluate(`document.querySelector('#accounts .email-text').textContent`), 'other***ount@example.net');
    assert.equal(await evaluate(`document.querySelector('#search').value`), 'other.account@example.net');
    await select('#search', '');
    const requestedExample = await evaluate(`import('/shared/domain.js').then(module=>module.maskEmailAddresses('hongnguyen2000@gmail.com'))`);
    assert.equal(requestedExample, 'hongn***2000@gmail.com');
    await refresh();
    await assertMasked();
    await hub.store.write(() => { hub.store.state.accounts[1].errors.family = 'Cập nhật mới có wrong.account@example.org.'; });
    await ready(`document.querySelector('${row('privacy-two')} .error-cell')?.textContent.includes('Cập nhật mới')`, 'background refresh redraws masked rows');
    await assertMasked();
    await hub.store.write(() => { hub.store.state.accounts = structuredClone(saved); });
    const exportState = await evaluate(`fetch('/api/export.json').then(response=>response.json())`);
    assert.equal(exportState.accounts.find(account => account.id === 'privacy-one').email, 'private.account@example.com');
    const csv = await evaluate(`fetch('/api/export.csv').then(response=>response.text())`);
    assert.ok(csv.includes('private.account@example.com'));
    record('Email masking persists across reload and live refresh, keeps search/filter data intact, and leaves CSV/JSON exports explicitly unmasked');

    await click(`${row('privacy-one')} [data-action="account-sync"]`);
    await waitFor(() => hub.store.state.jobs.some(job => job.connectorId === 'privacy-first' && job.email === 'private.account@example.com' && job.kind === 'sync'), 'masked sync keeps real identity and profile');
    await hub.store.write(() => { hub.store.state.jobs = []; });
    for (const target of ['gmail', 'one', 'family']) {
      await click(`${row('privacy-one')} [data-target="${target}"]`);
      await waitFor(() => hub.store.state.jobs.some(job => job.connectorId === 'privacy-first' && job.email === 'private.account@example.com' && job.target === target && job.kind === 'open'), `masked open ${target} keeps real identity`);
      await hub.store.write(() => { hub.store.state.jobs = []; });
    }
    await click(`${row('privacy-one')} [data-action="account-details"]`);
    assert.equal(await evaluate(`document.querySelector('#details h3').textContent`), 'private.account@example.com', 'Details intentionally retain the original identity.');
    await click('#details-dialog button[value="close"]');
    await click(`${row('privacy-one')} [data-action="remove-account"]`);
    assert.equal(await evaluate(`document.querySelector('#remove-account-email').textContent`), 'private.account@example.com', 'Destructive confirmation must identify the account unambiguously.');
    await click('#remove-account-confirm');
    await ready(`!document.querySelector('${row('privacy-one')}') && document.querySelectorAll('#accounts tr').length===2`, 'masked delete removes only the chosen record');
    assert.equal(hub.store.state.accounts.find(account => account.id === 'privacy-shared').removedAt, undefined);
    await click('#removed-accounts-open');
    await click('#removed-accounts-list [data-action="restore-account"]');
    await ready(`Boolean(document.querySelector('${row('privacy-one')}'))`, 'restored account remains masked');
    await click('#removed-accounts-dialog button[value="close"]');
    await assertMasked();
    assert.deepEqual(hub.store.state.accounts, saved);
    assert.equal(hub.store.state.jobs.length, 0);
    record('Masked rows still sync, open Google and delete/restore the exact email/profile; Details and deletion confirmation deliberately show the real identity');

    for (const [width, height] of [[1366, 1100], [390, 844]]) {
      await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 }, page.sessionId);
      await ready(`document.querySelector('#toast').hidden`, 'operation toast clears before privacy screenshots');
      await delay(250);
      await evaluate(`(()=>{document.activeElement?.blur();const panel=document.querySelector('.account-panel');const header=document.querySelector('.app-header');window.scrollTo({top:scrollY+panel.getBoundingClientRect().top-header.getBoundingClientRect().height-16,behavior:'instant'})})()`);
      await delay(200);
      assert.equal(await evaluate(`document.documentElement.scrollWidth<=innerWidth`), true);
      assert.equal(await evaluate(`document.querySelector('.account-view-actions').scrollWidth<=document.querySelector('.account-view-actions').clientWidth`), true);
      assert.equal(await evaluate(`document.querySelector('.app-header').getBoundingClientRect().top`), 0);
      if (width < 600) assert.equal(await evaluate(`document.querySelector('#sidebar').getBoundingClientRect().right<=1 && document.querySelector('#sidebar').inert`), true);
      await assertMasked();
      const shot = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false }, page.sessionId);
      await writeFile(path.join(artifacts, `accounts-emails-hidden-${width}.png`), Buffer.from(shot.data, 'base64'));
    }
    record('Hide/show email controls remain available on desktop and 390px account cards without horizontal overflow');

    await evaluate(`window.originalStorageGet=Storage.prototype.getItem;window.originalStorageSet=Storage.prototype.setItem;Storage.prototype.setItem=function(name,value){if(name===${JSON.stringify(key)})throw new Error('Test-only blocked storage');return window.originalStorageSet.call(this,name,value)}`);
    await click('#toggle-account-emails');
    assert.equal(await evaluate(`document.querySelector('${row('privacy-one')} .email-text').textContent`), 'private.account@example.com');
    await click('#toggle-account-emails');
    await assertMasked();
    assert.ok((await evaluate(`document.querySelector('#toast').textContent`)).includes('chặn lưu'));
    await evaluate(`Storage.prototype.setItem=window.originalStorageSet`);
    // Test storage denial on initial module load, not just at click time.
    const preload = await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: `Storage.prototype.getItem=function(){throw new Error('Test-only blocked storage')}` }, page.sessionId);
    try {
      await refresh();
      assert.equal(await evaluate(`document.querySelector('#toggle-account-emails').getAttribute('aria-pressed')`), 'false');
      await click('#toggle-account-emails');
      await assertMasked();
    } finally { await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: preload.identifier }, page.sessionId); }
    record('Blocked local storage cannot break dashboard startup or the hide/show toggle; a failed preference write is explained instead of losing the current display choice');
  } finally {
    await cdp.send('Page.reload', {}, page.sessionId);
    await ready(`Boolean(document.querySelector('#toggle-account-emails .ui-icon'))`, 'normal storage APIs restored');
    await evaluate(`for(const dialog of document.querySelectorAll('dialog[open]'))dialog.close();${preference === null ? `localStorage.removeItem(${JSON.stringify(key)})` : `localStorage.setItem(${JSON.stringify(key)},${JSON.stringify(preference)})`}`);
    await hub.store.write(() => { hub.store.state = original; });
    await cdp.send('Page.reload', {}, page.sessionId);
    await ready(`document.querySelectorAll('#accounts tr').length===0 && Boolean(document.querySelector('#toggle-account-emails .ui-icon'))`, 'privacy fixture restored');
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1500, height: 1100, deviceScaleFactor: 1, mobile: false }, page.sessionId);
  }
}