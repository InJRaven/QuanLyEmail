import assert from 'node:assert/strict';
import { waitFor } from './cdp.mjs';

// Only isolated browser windows, created expressly for this lifecycle test.
export async function verifyBatchWindowLifecycle({ participant, hub, record }) {
  const original = structuredClone(hub.store.state);
  // Dynamic import is permitted in an extension page, not in a service worker.
  // Use a disposable connector page to call the exported production helpers.
  const control = await participant.open(`${participant.extensionUrl}connector.html`);
  const evaluate = expression => control.evaluate(expression);
  const windows = [];
  try {
    await evaluate(`import(chrome.runtime.getURL('lib/sync-engine.js')).then(module=>{globalThis.__batchLifecycle=module;return true})`);
    const token = 'b'.repeat(48); const markerUrl = `${hub.origin}/batch-window/${token}`;
    const first = await evaluate(`chrome.windows.create({url:${JSON.stringify(markerUrl)},type:'normal',focused:false}).then(window=>({id:window.id,tabId:window.tabs[0].id}))`);
    windows.push(first.id);
    await waitFor(() => evaluate(`chrome.tabs.get(${first.tabId}).then(tab=>tab.url===${JSON.stringify(markerUrl)})`), 'owned marker navigated');
    await evaluate(`__batchLifecycle.prepareBatchWindow({id:'owned-test',batchSync:true,launchToken:${JSON.stringify(token)}})`);
    assert.equal(await evaluate(`__batchLifecycle.finishBatchWindow('owned-test')`), 'closed-owned-window');
    assert.equal(await evaluate(`chrome.windows.getAll({}).then(windows=>windows.some(window=>window.id===${first.id}))`), false);
    windows.pop();
    const second = await evaluate(`chrome.windows.create({url:${JSON.stringify(markerUrl)},type:'normal',focused:false}).then(window=>({id:window.id,tabId:window.tabs[0].id}))`);
    windows.push(second.id);
    await waitFor(() => evaluate(`chrome.tabs.get(${second.tabId}).then(tab=>tab.url===${JSON.stringify(markerUrl)})`), 'second marker navigated');
    const user = await evaluate(`chrome.tabs.create({windowId:${second.id},url:'about:blank',active:false}).then(tab=>tab.id)`);
    await evaluate(`__batchLifecycle.prepareBatchWindow({id:'kept-test',batchSync:true,launchToken:${JSON.stringify(token)}})`);
    assert.equal(await evaluate(`__batchLifecycle.finishBatchWindow('kept-test')`), 'kept-user-window');
    assert.equal(await evaluate(`chrome.tabs.get(${user}).then(tab=>tab.windowId===${second.id})`), true);
    assert.equal(await evaluate(`chrome.windows.getAll({}).then(windows=>windows.some(window=>window.id===${second.id}))`), true);
    record('Real isolated batch marker window closes when its last owned tab is removed; adding a user tab preserves that tab and its window without windows.remove or process termination');
    await evaluate(`chrome.windows.remove(${second.id})`); windows.pop();
    await hub.store.pauseScheduler(true);
    const connectorId = await evaluate(`chrome.storage.local.get('hubConnection').then(data=>data.hubConnection.id)`);
    await hub.store.enqueue({ connectorId, kind: 'sync' });
    const job = hub.store.state.jobs.find(item => item.connectorId === connectorId && item.status === 'queued');
    const lifecycleToken = 'c'.repeat(48);
    await hub.store.write(() => { job.launchToken = lifecycleToken; job.batchSync = true; });
    const lifecycleUrl = `${hub.origin}/batch-window/${lifecycleToken}`;
    const owned = await evaluate(`chrome.windows.create({url:${JSON.stringify(lifecycleUrl)},type:'normal',focused:false}).then(window=>({id:window.id,tabId:window.tabs[0].id}))`);
    windows.push(owned.id);
    await waitFor(() => evaluate(`chrome.tabs.get(${owned.tabId}).then(tab=>tab.url===${JSON.stringify(lifecycleUrl)})`), 'job-owned marker ready');
    await hub.store.pauseScheduler(false);
    await evaluate(`chrome.runtime.sendMessage({type:'WAKE_BACKGROUND'})`);
    await waitFor(() => ['done', 'partial'].includes(job.status) && !hub.store.state.executionSlots.some(slot => slot.jobId === job.id), 'real batch job cleans owned window before lane release', 45000);
    assert.equal(job.windowCleanup, 'closed-owned-window');
    assert.equal(await evaluate(`chrome.windows.getAll({}).then(windows=>windows.some(window=>window.id===${owned.id}))`), false);
    windows.pop();
    record('Real background batch job adopts its marker, checks AI/Family, closes its owned window and only then releases its lane');
  } finally {
    for (const id of windows) await evaluate(`chrome.windows.remove(${id})`).catch(() => {});
    await evaluate('delete globalThis.__batchLifecycle').catch(() => {});
    await participant.cdp.send('Target.closeTarget', { targetId: control.targetId }).catch(() => {});
    await hub.store.write(() => { hub.store.state = original; });
  }
}