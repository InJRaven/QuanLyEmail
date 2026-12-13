import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareBatchWindow, finishBatchWindow } from '../extension/lib/sync-engine.js';

const token = 'a'.repeat(48);
const markerUrl = `http://127.0.0.1:47831/batch-window/${token}`;
async function fixture(action, { markers = true, userTab = false } = {}) {
  const previous = globalThis.chrome;
  const tabs = new Map(); const data = {}; const removed = []; const created = [];
  if (markers) tabs.set(10, { id: 10, windowId: 5, url: markerUrl });
  if (userTab) tabs.set(11, { id: 11, windowId: 5, url: 'https://example.com/user-work' });
  globalThis.chrome = { storage: { session: {
    get: async key => ({ [key]: structuredClone(data[key]) }),
    set: async value => Object.assign(data, structuredClone(value)), remove: async key => { delete data[key]; },
  } }, tabs: {
    query: async query => [...tabs.values()].filter(tab => query.url ? tab.url === query.url : query.windowId === undefined || tab.windowId === query.windowId),
    get: async id => { if (!tabs.has(id)) throw new Error('Missing tab'); return tabs.get(id); },
    remove: async id => { removed.push(id); tabs.delete(id); },
  }, windows: { getAll: async () => [...new Set([...tabs.values()].map(tab => tab.windowId))].map(id => ({ id })),
    create: async options => { created.push(options); const tab = { id: 20, windowId: 6, url: options.url }; tabs.set(tab.id, tab); return { id: 6, tabs: [tab] }; },
    remove: async () => { throw new Error('Must never close an entire user window.'); },
  } };
  try { await action({ tabs, data, removed, created }); }
  finally { if (previous === undefined) delete globalThis.chrome; else globalThis.chrome = previous; }
}

test('owned marker is adopted only for the exact batch token; finishing removes just that tab and closes its empty window', async () => {
  await fixture(async ({ data, removed, tabs }) => {
    await prepareBatchWindow({ id: 'job', batchSync: true, launchToken: token });
    assert.deepEqual(data.batchWindow, { jobId: 'job', token, markerId: 10, windowId: 5 });
    assert.equal(await finishBatchWindow('job'), 'closed-owned-window');
    assert.deepEqual(removed, [10]); assert.equal(tabs.size, 0); assert.equal(data.batchWindow, undefined);
  });
});

test('preexisting window is never adopted or closed and a user tab in the owned window is preserved', async () => {
  await fixture(async ({ removed, tabs }) => {
    await prepareBatchWindow({ id: 'job', batchSync: true, launchToken: token });
    assert.equal(await finishBatchWindow('job'), 'kept-user-window');
    assert.deepEqual(removed, [10]); assert.equal(tabs.get(11).url, 'https://example.com/user-work');
  }, { userTab: true });
  await fixture(async ({ removed, data, created, tabs }) => {
    tabs.set(11, { id: 11, windowId: 5, url: 'https://example.com/user' });
    await prepareBatchWindow({ id: 'job', batchSync: true, launchToken: token });
    assert.equal(data.batchWindow, undefined); assert.equal(created.length, 0);
    assert.equal(await finishBatchWindow('job', token), 'not-owned'); assert.deepEqual(removed, []);
  }, { markers: false });
});

test('window used by a user after adoption is kept when marker navigates or moves, including pending navigation', async () => {
  for (const changes of [{ url: 'https://example.com/work' }, { pendingUrl: 'https://example.com/work' }, { windowId: 9 }]) {
    await fixture(async ({ tabs, removed }) => {
      await prepareBatchWindow({ id: 'job', batchSync: true, launchToken: token });
      Object.assign(tabs.get(10), changes);
      assert.equal(await finishBatchWindow('job', token), 'kept-user-window');
      assert.deepEqual(removed, []); assert.equal(tabs.size, 1);
    });
  }
});

test('a background-only profile creates one owned minimized window, but recovery cleanup never creates a new window', async () => {
  await fixture(async ({ data, created }) => {
    await prepareBatchWindow({ id: 'job', batchSync: true, launchToken: token });
    assert.equal(created.length, 1); assert.equal(created[0].state, 'minimized'); assert.equal(created[0].url, markerUrl);
    assert.equal(data.batchWindow.windowId, 6);
    assert.equal(await finishBatchWindow('job', token), 'closed-owned-window');
  }, { markers: false });
  await fixture(async ({ created }) => {
    assert.equal(await finishBatchWindow('job', token), 'not-owned'); assert.equal(created.length, 0);
  }, { markers: false });
});

test('mismatched, duplicate or invalid markers never grant permission to close unrelated tabs', async () => {
  await fixture(async ({ tabs, data, removed }) => {
    tabs.set(12, { id: 12, windowId: 8, url: markerUrl });
    await prepareBatchWindow({ id: 'job', batchSync: true, launchToken: token });
    assert.equal(data.batchWindow, undefined);
    await prepareBatchWindow({ id: 'job', batchSync: true, launchToken: 'bad' });
    assert.equal(await finishBatchWindow('job'), 'not-owned'); assert.deepEqual(removed, []);
  });
});

test('failed owned-tab removal remains a cleanup failure rather than dropping window ownership', async () => {
  await fixture(async ({ data }) => {
    await prepareBatchWindow({ id: 'job', batchSync: true, launchToken: token });
    chrome.tabs.remove = async () => { throw new Error('Cannot close tab'); };
    await assert.rejects(finishBatchWindow('job'), /Cannot close tab/);
    assert.equal(data.batchWindow.jobId, 'job');
  });
});

test('successful close receipt lets a retried release complete without recreating or waiting for the closed marker', async () => {
  await fixture(async ({ data, removed }) => {
    await prepareBatchWindow({ id: 'job', batchSync: true, launchToken: token });
    assert.equal(await finishBatchWindow('job', token, true), 'closed-owned-window');
    assert.equal(data.batchWindow, undefined);
    assert.equal(await finishBatchWindow('job', token, true), 'closed-owned-window');
    assert.deepEqual(removed, [10]);
  });
});