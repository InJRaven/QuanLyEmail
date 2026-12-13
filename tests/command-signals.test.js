import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { CommandSignals } from '../hub/command-signals.mjs';
import { createHub } from '../hub/server.mjs';
import { readyHealth } from './support.js';

test('command signal waits wake only the requested profile and retain notifications between connections', async () => {
  const signals = new CommandSignals({ timeout: 1000 });
  try {
    assert.deepEqual(await signals.wait('first'), { revision: 0, changed: true });
    const waiting = signals.wait('first', 0);
    signals.notify(['other']);
    assert.equal(signals.waiters.size, 1);
    signals.notify(['first', 'first']);
    assert.deepEqual(await waiting, { revision: 1, changed: true });
    assert.equal(signals.waiters.size, 0);
    signals.notify(['first']);
    assert.deepEqual(await signals.wait('first', 1), { revision: 2, changed: true });
  } finally { signals.close(); }
});

test('only one wait per profile survives replacement, timeout, abort or hub close without leaking timers', async () => {
  const signals = new CommandSignals({ timeout: 20 });
  const first = signals.wait('profile', 0);
  const replacement = signals.wait('profile', 0);
  assert.deepEqual(await first, { revision: 0, changed: false });
  assert.equal(signals.waiters.size, 1);
  assert.deepEqual(await replacement, { revision: 0, changed: false });
  assert.equal(signals.waiters.size, 0);
  const controller = new AbortController();
  const pending = signals.wait('profile', 0, controller.signal);
  controller.abort();
  assert.equal((await pending).changed, false); assert.equal(signals.waiters.size, 0);
  const closing = signals.wait('profile', 0);
  signals.close(); assert.equal((await closing).changed, false); assert.equal(signals.waiters.size, 0);
});

async function setup(t) {
  const hub = await createHub({ port: 0, directory: await mkdtemp(path.join(os.tmpdir(), 'gmail-center-signals-')), inventoryProvider: async () => [], commandWaitTimeout: 1000 });
  t.after(() => hub.close());
  const pair = async name => {
    const { code } = hub.store.createPairing({ name });
    const credentials = await hub.store.pair({ code, instanceId: crypto.randomUUID() });
    await hub.store.heartbeat(credentials.id, credentials.secret, { health: { ...readyHealth(), immediateCommands: true } });
    return credentials;
  };
  const home = await fetch(hub.origin); const cookie = home.headers.get('set-cookie').split(';')[0];
  const { csrf } = await (await fetch(`${hub.origin}/api/state`, { headers: { Cookie: cookie } })).json();
  const api = (route, input, extra = {}) => fetch(`${hub.origin}/api/${route}`, { method: 'POST', headers: {
    Cookie: cookie, Origin: hub.origin, 'Content-Type': 'application/json', 'X-Hub-CSRF': csrf, ...extra }, body: JSON.stringify(input) });
  const call = (credentials, route, input = {}, extra = {}) => fetch(`${hub.origin}/connector/${route}`, { method: 'POST', headers: {
    Origin: `chrome-extension://${'a'.repeat(32)}`, 'X-Connector-Request': '1', 'X-Connector-Id': credentials.id,
    Authorization: `Bearer ${credentials.secret}`, 'Content-Type': 'application/json', ...extra }, body: JSON.stringify(input) });
  return { hub, pair, api, call };
}
async function until(predicate) {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > 800) throw new Error('Signal connection not registered.');
    await new Promise(resolve => setTimeout(resolve, 5));
  }
}

test('protected HTTP row action wakes an idle connector without claiming its job or leaking account data', async t => {
  const { hub, pair, api, call } = await setup(t); const credentials = await pair('Work');
  const initial = await (await call(credentials, 'wait')).json();
  const waiting = call(credentials, 'wait', { revision: initial.revision });
  await until(() => hub.commandSignals.waiters.size === 1);
  const started = Date.now();
  const queued = await api('jobs', { connectorId: credentials.id, email: 'a@gmail.com', kind: 'open', target: 'one' });
  assert.equal(queued.status, 200);
  const response = await waiting; assert.equal(response.status, 200);
  const signal = await response.json();
  assert.deepEqual(Object.keys(signal).sort(), ['changed', 'revision']);
  assert.equal(signal.changed, true); assert.ok(Date.now() - started < 800);
  assert.equal(hub.store.state.jobs[0].status, 'queued');
  assert.equal(hub.store.state.executionSlots.length, 0, 'Signal cannot bypass normal poll/cleanup protocol.');
  const { job } = await (await call(credentials, 'poll', { health: readyHealth() })).json();
  assert.equal(job.kind, 'open'); assert.equal(job.claimed, true);
});

test('HTTP signals retain token, Origin, request identity and CSRF boundaries, including revocation during a wait', async t => {
  const { hub, pair, api, call } = await setup(t); const credentials = await pair('Work');
  assert.equal((await call(credentials, 'wait', {}, { Authorization: 'Bearer wrong' })).status, 401);
  assert.equal((await call(credentials, 'wait', {}, { Origin: 'https://evil.example' })).status, 403);
  assert.equal((await call(credentials, 'wait', {}, { 'X-Connector-Request': 'bad' })).status, 403);
  assert.equal((await call(credentials, 'wait', { revision: '0' })).status, 400);
  assert.equal(hub.commandSignals.waiters.size, 0);
  const initial = await (await call(credentials, 'wait')).json();
  const waiting = call(credentials, 'wait', { revision: initial.revision });
  await until(() => hub.commandSignals.waiters.size === 1);
  assert.equal((await api('jobs', { kind: 'sync' }, { 'X-Hub-CSRF': 'wrong' })).status, 403);
  assert.equal(hub.store.state.jobs.length, 0); assert.equal(hub.commandSignals.waiters.size, 1);
  assert.equal((await api('revoke', { id: credentials.id })).status, 200);
  assert.equal((await waiting).status, 401);
  assert.equal(hub.commandSignals.waiters.size, 0);
});

test('release and resume wake queued profiles, but a completion report alone never unlocks another scan', async t => {
  const { hub, pair, api, call } = await setup(t);
  const first = await pair('First'); const second = await pair('Second');
  await hub.store.enqueue();
  const { job } = await (await call(first, 'poll', { health: readyHealth() })).json();
  const initial = await (await call(second, 'wait')).json();
  const waiting = call(second, 'wait', { revision: initial.revision });
  await until(() => hub.commandSignals.waiters.size === 1);
  await call(first, 'report', { jobId: job.id, status: 'done' });
  assert.equal(hub.commandSignals.waiters.size, 1);
  assert.equal((await (await call(second, 'poll', { health: readyHealth() })).json()).job, null);
  await call(first, 'release', { jobId: job.id, cleaned: true });
  const signal = await (await waiting).json(); assert.equal(signal.changed, true);
  await api('scheduler', { paused: true });
  const next = await (await call(second, 'wait')).json();
  const resuming = call(second, 'wait', { revision: next.revision });
  await until(() => hub.commandSignals.waiters.size === 1);
  await api('scheduler', { paused: false });
  assert.equal((await (await resuming).json()).changed, true);
  assert.ok((await (await call(second, 'poll', { health: readyHealth() })).json()).job);
});