import test from 'node:test';
import assert from 'node:assert/strict';
import { ImmediateCommandListener } from '../extension/lib/background-runner.js';

const flush = () => new Promise(resolve => setTimeout(resolve, 0));
function fixture() {
  const data = { hubConnection: { id: 'work', secret: 'secret' }, backgroundStatus: { state: 'online' } };
  const requests = []; let ticks = 0;
  const api = { storage: { local: { get: async () => structuredClone(data) } } };
  const listener = new ImmediateCommandListener({ api, runner: { tick: async () => { ticks++; } },
    waitFor: (credentials, revision, signal) => new Promise((resolve, reject) => {
      requests.push({ credentials, revision, signal, resolve, reject });
      signal.addEventListener('abort', () => reject(new Error('Aborted')), { once: true });
    }) });
  return { listener, data, requests, ticks: () => ticks };
}

test('one idle listener wakes the existing runner only for a changed authenticated revision', async () => {
  const f = fixture(); await f.listener.refresh(); await f.listener.refresh();
  assert.equal(f.requests.length, 1);
  f.requests[0].resolve({ revision: 0, changed: true }); await flush();
  assert.equal(f.ticks(), 1); assert.equal(f.requests.length, 2); assert.equal(f.requests[1].revision, 0);
  f.requests[1].resolve({ revision: 0, changed: false }); await flush();
  assert.equal(f.ticks(), 1); assert.equal(f.requests.length, 3);
  f.listener.stop(); await flush(); assert.equal(f.requests[2].signal.aborted, true);
});

test('pause, unpair and suspended profiles abort or avoid the listener and never run work', async () => {
  for (const change of [{ backgroundPaused: true }, { hubConnection: null }, { backgroundStatus: { state: 'suspended' } }]) {
    const f = fixture(); await f.listener.refresh();
    Object.assign(f.data, change); await f.listener.refresh(); await flush();
    assert.equal(f.requests[0].signal.aborted, true); assert.equal(f.ticks(), 0);
    assert.equal(f.listener.inFlight, null);
  }
});

test('new pairing replaces the old wait and a late obsolete signal cannot execute a job', async () => {
  const f = fixture(); await f.listener.refresh();
  f.data.hubConnection = { id: 'home', secret: 'new-secret' };
  await f.listener.refresh(); await flush();
  assert.equal(f.requests[0].signal.aborted, true); assert.equal(f.requests[1].credentials.id, 'home');
  f.requests[1].resolve({ revision: 4, changed: true }); await flush();
  assert.equal(f.ticks(), 1);
  f.listener.stop();
});

test('old hub or network failure falls back without busy retries and alarm refresh can reconnect later', async () => {
  const f = fixture(); await f.listener.refresh();
  f.requests[0].reject(new Error('Hub unavailable')); await flush();
  assert.equal(f.requests.length, 1); assert.equal(f.ticks(), 0); assert.equal(f.listener.inFlight, null);
  await f.listener.refresh(); assert.equal(f.requests.length, 2);
  f.listener.stop();
});

test('idle signal timeout rechecks local pause and ends the connection without an unnecessary job poll', async () => {
  const f = fixture(); await f.listener.refresh();
  f.data.backgroundPaused = true;
  f.requests[0].resolve({ revision: 0, changed: false }); await flush();
  assert.equal(f.requests.length, 1); assert.equal(f.ticks(), 0); assert.equal(f.listener.inFlight, null);
});

test('signal arriving during an older idle poll triggers a fresh serialized poll after it finishes', async () => {
  let release;
  const existing = new Promise(resolve => { release = resolve; });
  let ticks = 0;
  const runner = { inFlight: existing, tick: async () => {
    ticks++;
    if (runner.inFlight) { await runner.inFlight; runner.inFlight = null; }
  } };
  let deliver;
  const listener = new ImmediateCommandListener({ runner, api: { storage: { local: { get: async () => ({ hubConnection: { id: 'work', secret: 'secret' } }) } } },
    waitFor: (_credentials, _revision, signal) => new Promise((resolve, reject) => {
      deliver = resolve;
      signal.addEventListener('abort', () => reject(new Error('Stopped')), { once: true });
    }) });
  await listener.refresh(); deliver({ revision: 1, changed: true }); await flush();
  assert.equal(ticks, 1);
  release(); await flush();
  assert.equal(ticks, 2, 'A fresh normal poll must observe work queued after the first idle snapshot.');
  listener.stop();
});