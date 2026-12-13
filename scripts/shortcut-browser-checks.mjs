import assert from 'node:assert/strict';
import { waitFor } from './cdp.mjs';

// Simulate the exact tabs.create error in an isolated connector, while the
// real windows.create API and production row-action/report flow run normally.
export async function verifyWindowlessShortcuts({ participant, hub, page, account, record, wake = async () => {} }) {
  const { targetInfos } = await participant.cdp.send('Target.getTargets');
  const worker = targetInfos.find(target => target.type === 'service_worker' && target.url === `${participant.extensionUrl}background.js`);
  assert.ok(worker);
  const session = await participant.cdp.attach(worker.targetId);
  const evaluate = expression => participant.cdp.evaluate(session, expression);
  const opened = [];
  try {
    await evaluate(`(()=>{globalThis.__shortcutOriginalCreate=chrome.tabs.create;chrome.tabs.create=async function(options){if(['https://one.google.com/','https://myaccount.google.com/','https://mail.google.com/'].some(origin=>(options?.url||'').startsWith(origin)))throw new Error('No current window');return globalThis.__shortcutOriginalCreate.call(chrome.tabs,options)}})()`);
    await page.evaluate(`document.querySelector('#status-filter').value='all';document.querySelector('#status-filter').dispatchEvent(new Event('change'));document.querySelector('#search').value='';document.querySelector('#search').dispatchEvent(new Event('input'));`);
    const before = structuredClone(hub.store.state.accounts);
    for (const target of ['one', 'family', 'gmail']) {
      const existing = await evaluate(`chrome.tabs.query({}).then(tabs=>tabs.map(tab=>tab.id))`);
      const existingTargets = new Set((await participant.cdp.send('Target.getTargets')).targetInfos.map(info => info.targetId));
      const jobCount = hub.store.state.jobs.length;
      await page.evaluate(`document.querySelector('[data-account-id="${account.id}"] [data-target="${target}"]').click()`);
      await waitFor(() => hub.store.state.jobs.length === jobCount + 1, `queued ${target} shortcut`);
      await wake();
      await waitFor(() => hub.store.state.jobs.length === jobCount + 1 && ['done', 'error'].includes(hub.store.state.jobs.at(-1).status)
        && hub.store.state.executionSlots.length === 0, `windowless ${target} shortcut completes`, 45000);
      const job = hub.store.state.jobs.at(-1);
      assert.equal(job.kind, 'open'); assert.equal(job.status, 'done', job.message);
      const tabs = await evaluate(`chrome.tabs.query({}).then(tabs=>tabs.map(tab=>({id:tab.id,url:tab.url,active:tab.active,windowId:tab.windowId})))`);
      const tab = tabs.find(tab => !existing.includes(tab.id));
      assert.ok(tab, `The real fallback window for ${target} must stay open after job cleanup.`);
      opened.push(tab.id);
      const hostname = `${target === 'one' ? 'one' : target === 'family' ? 'myaccount' : 'mail'}.google.com`;
      const createdTarget = await waitFor(async () => (await participant.cdp.send('Target.getTargets')).targetInfos.find(info => !existingTargets.has(info.targetId)
        && info.type === 'page' && info.url?.startsWith(`https://${hostname}/`)), `new ${target} target stays open`);
      // Gmail has no permanent host permission in production. Read its test URL
      // through CDP, never add tabs/Gmail permission just for an assertion.
      assert.equal(tab.active, true); assert.equal(new URL(createdTarget.url).searchParams.get('authuser'), account.email);
      assert.equal(await evaluate(`chrome.storage.session.get('workTabs').then(data=>(data.workTabs||[]).includes(${tab.id}))`), false);
      await evaluate(`chrome.tabs.remove(${tab.id})`); opened.pop();
    }
    assert.deepEqual(hub.store.state.accounts, before, 'Open-page jobs never change plan, Family, timestamps or errors.');
    record('Account-row Google AI, Family and Gmail shortcuts recover from No current window using real visible-window creation; user pages survive cleanup and stored observations are unchanged');
  } finally {
    await evaluate(`if(globalThis.__shortcutOriginalCreate){chrome.tabs.create=globalThis.__shortcutOriginalCreate;delete globalThis.__shortcutOriginalCreate}`).catch(() => {});
    for (const id of opened) await evaluate(`chrome.tabs.remove(${id})`).catch(() => {});
    await participant.cdp.send('Target.detachFromTarget', { sessionId: session }).catch(() => {});
  }
}

// The old defect was the first idle pickup, not time spent rendering Google.
// Disable the recovery alarm in a disposable profile to prove that a real
// queued action arrives through the signal channel without a test-only wake.
export async function verifyImmediateShortcuts({ participant, hub, page, account, record }) {
  const { targetInfos } = await participant.cdp.send('Target.getTargets');
  const worker = targetInfos.find(target => target.type === 'service_worker' && target.url === `${participant.extensionUrl}background.js`);
  assert.ok(worker);
  const session = await participant.cdp.attach(worker.targetId);
  const evaluate = expression => participant.cdp.evaluate(session, expression);
  const timing = [];
  const opened = [];
  const before = structuredClone(hub.store.state.accounts);
  try {
    await page.evaluate(`document.querySelector('#status-filter').value='all';document.querySelector('#status-filter').dispatchEvent(new Event('change'));document.querySelector('#search').value='';document.querySelector('#search').dispatchEvent(new Event('input'));`);
    for (const target of ['one', 'family', 'gmail']) {
      await waitFor(() => hub.commandSignals.waiters.has(account.connectorId), 'idle connector signal connection ready');
      await evaluate(`chrome.alarms.clear('gmail-center-poll')`);
      const existing = await evaluate('chrome.tabs.query({}).then(tabs=>tabs.map(tab=>tab.id))');
      const jobCount = hub.store.state.jobs.length;
      const started = Date.now();
      await page.evaluate(`document.querySelector('[data-account-id="${account.id}"] [data-target="${target}"]').click()`);
      await waitFor(() => hub.store.state.jobs.length === jobCount + 1 && hub.store.state.jobs.at(-1).status === 'done'
        && hub.store.state.executionSlots.length === 0, `immediate ${target} shortcut without alarm`, 5000);
      const elapsedMs = Date.now() - started;
      assert.ok(elapsedMs < 5000, `${target} picked up in ${elapsedMs}ms, expected signal rather than 30-second alarm.`);
      const tabs = await evaluate('chrome.tabs.query({}).then(tabs=>tabs.map(tab=>({id:tab.id,active:tab.active})))');
      const tab = tabs.find(tab => !existing.includes(tab.id)); assert.ok(tab); opened.push(tab.id);
      assert.equal(tab.active, true);
      timing.push({ target, elapsedMs });
      await evaluate(`chrome.tabs.remove(${tab.id})`); opened.pop();
    }
    assert.deepEqual(hub.store.state.accounts, before);
    record(`Idle account-row shortcuts arrive through authenticated command signals with recovery alarm disabled: ${timing.map(item=>`${item.target} ${item.elapsedMs}ms`).join(', ')}; no manual worker wake or data changes`);
    return timing;
  } finally {
    for (const id of opened) await evaluate(`chrome.tabs.remove(${id})`).catch(() => {});
    await evaluate(`chrome.alarms.create('gmail-center-poll',{periodInMinutes:0.5})`).catch(() => {});
    await participant.cdp.send('Target.detachFromTarget', { sessionId: session }).catch(() => {});
  }
}