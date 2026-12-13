import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { HubStore } from '../hub/store.mjs';
import { createHub } from '../hub/server.mjs';
import { readyHealth } from './support.js';

async function setup() {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'gmail-center-scheduler-'));
  const store = await new HubStore(directory).initialize();
  const connectors = [];
  for (const name of ['A', 'B', 'C']) {
    const { code } = store.createPairing({ name });
    const connector = await store.pair({ code, instanceId: crypto.randomUUID() });
    await store.heartbeat(connector.id, connector.secret, { health: readyHealth() });
    connectors.push(connector);
  }
  return { store, directory, connectors };
}
const poll = (store, connector) => store.poll(connector.id, connector.secret);
const report = (store, connector, job, input) => store.report(connector.id, connector.secret, { jobId: job.id, ...input });
const release = (store, connector, job) => store.releaseExecution(connector.id, connector.secret, { jobId: job.id, cleaned: true });

test('simultaneous profile polls claim only one global slot; completion alone does not release it', async () => {
  const { store, connectors } = await setup(); await store.enqueue();
  const responses = await Promise.all(connectors.map(connector => poll(store, connector)));
  assert.equal(responses.filter(response => response.job).length, 1);
  assert.equal(store.state.executionSlots.length, 1);
  assert.equal(store.state.jobs.filter(job => job.status === 'running').length, 1);
  const index = responses.findIndex(response => response.job); const winner = connectors[index]; const job = responses[index].job;
  const other = connectors[(index + 1) % 3];
  await report(store, winner, job, { status: 'done' });
  assert.equal((await poll(store, other)).job, null);
  assert.equal(store.state.executionSlots[0].phase, 'cleanup');
  await release(store, winner, job);
  assert.ok((await poll(store, other)).job);
});

test('old RAM-blocked queued jobs migrate automatically without changing results, IDs or serial cleanup holds', async () => {
  const { store, directory, connectors: [first, second] } = await setup();
  await store.enqueue();
  const oldJob = store.state.jobs[0];
  oldJob.waitReason = 'low-memory';
  oldJob.message = 'Đang chờ RAM: khả dụng 817 MiB, ngưỡng hiện tại 1536 MiB.';
  oldJob.memoryOverride = { approvedAt: '2026-11-23T00:00:00.000Z' };
  store.state.memoryPolicy = { mode: 'fixed', minimumMiB: 1536 };
  store.state.jobs.push({ id: 'historical', connectorId: first.id, kind: 'sync', status: 'partial',
    message: 'Hoàn tất 1 tài khoản.', memoryOverride: { usedAt: '2026-11-23T00:00:00.000Z' } });
  store.state.accounts.push({ id: 'account', connectorId: first.id, email: 'a@gmail.com', subscription: { plan: 'google-ai-pro' } });
  await store.persist();
  const before = JSON.parse(await readFile(store.file, 'utf8'));
  const restored = await new HubStore(directory).initialize();
  assert.equal(Object.hasOwn(restored.state, 'memoryPolicy'), false);
  assert.equal(restored.state.jobs[0].waitReason, undefined);
  assert.equal(restored.state.jobs[0].memoryOverride, undefined);
  assert.ok(!/RAM|MiB/i.test(restored.state.jobs[0].message));
  assert.equal(restored.state.jobs.find(job => job.id === 'historical').status, 'partial');
  assert.equal(restored.state.jobs.find(job => job.id === 'historical').memoryOverride, undefined);
  assert.deepEqual(restored.state.accounts, before.accounts);
  assert.deepEqual(restored.state.jobs.map(job => job.id), before.jobs.map(job => job.id));
  const claimed = await poll(restored, first);
  assert.equal(claimed.job.id, oldJob.id);
  assert.equal((await poll(restored, second)).job, null, 'Serial execution is still enforced.');
  const state = restored.publicState();
  assert.equal(Object.hasOwn(state, 'resources'), false);
  assert.equal(Object.hasOwn(state.scheduler, 'memory'), false);
  assert.equal(state.scheduler.maxConcurrentChecks, 2);
  const persisted = JSON.parse(await readFile(restored.file, 'utf8'));
  assert.equal(Object.hasOwn(persisted, 'memoryPolicy'), false);
});

test('legacy RAM settings cannot block initialization and pending open-page jobs no longer need RAM approval', async () => {
  const { store, directory, connectors: [first] } = await setup();
  await store.enqueue({ connectorId: first.id, kind: 'open', target: 'one', email: 'a@gmail.com' });
  store.state.memoryPolicy = { mode: 'broken-removed-policy' };
  store.state.jobs[0].waitReason = 'low-memory';
  store.state.jobs[0].message = 'Chờ đủ RAM';
  await writeFile(store.file, JSON.stringify(store.state));
  const restored = await new HubStore(directory).initialize();
  const { job } = await poll(restored, first);
  assert.equal(job.kind, 'open');
  assert.equal(job.status, 'running');
  assert.equal(job.waitReason, undefined);
});

test('scheduler never consults operating-system memory when granting a new execution slot', async () => {
  const { store, connectors: [connector] } = await setup();
  await store.enqueue({ connectorId: connector.id });
  const originalFree = os.freemem; const originalTotal = os.totalmem;
  try {
    os.freemem = () => { throw new Error('RAM access must not happen'); };
    os.totalmem = () => { throw new Error('RAM access must not happen'); };
    const { job } = await poll(store, connector);
    assert.equal(job.status, 'running');
    assert.equal(store.publicState().scheduler.maxConcurrentChecks, 2);
    assert.equal(Object.hasOwn(store.publicState(), 'resources'), false);
  } finally { os.freemem = originalFree; os.totalmem = originalTotal; }
});

test('pause stops new claims without stopping an existing scan; resume keeps queued requests', async () => {
  const { store, connectors: [first, second] } = await setup(); await store.enqueue();
  await store.pauseScheduler(true); assert.equal((await poll(store, first)).job, null);
  assert.equal(store.publicState().scheduler.paused, true);
  await store.pauseScheduler(false); const { job } = await poll(store, first);
  await store.pauseScheduler(true); assert.equal((await poll(store, second)).job, null);
  await report(store, first, job, { status: 'done' }); await release(store, first, job);
  assert.match((await poll(store, second)).waiting, /tạm dừng/);
  await store.pauseScheduler(false); assert.ok((await poll(store, second)).job);
});

test('cancel does not overlap work: another profile waits until the cancelled worker confirms cleanup', async () => {
  const { store, connectors: [first, second] } = await setup(); await store.enqueue();
  const { job } = await poll(store, first); await store.cancelJob(job.id);
  assert.equal((await poll(store, second)).job, null);
  assert.equal((await poll(store, first)).cleanupJobId, job.id);
  await assert.rejects(release(store, second, job), /profile khác/);
  await assert.rejects(store.releaseExecution(first.id, first.secret, { jobId: job.id, cleaned: false }), /xác nhận/);
  await release(store, first, job); assert.ok((await poll(store, second)).job);
});

test('interrupted/disconnected work never times out into an overlapping slot and late results cannot overwrite a new run', async () => {
  const { store, connectors: [first, second] } = await setup(); await store.enqueue();
  const { job } = await poll(store, first);
  store.state.jobs.find(record => record.id === job.id).updatedAt = new Date(Date.now() - 300000).toISOString();
  assert.equal((await poll(store, second)).job, null);
  assert.equal((await poll(store, first)).cleanupJobId, job.id);
  assert.equal((await poll(store, second)).job, null);
  await release(store, first, job);
  assert.ok((await poll(store, second)).job);
  await assert.rejects(report(store, first, job, { status: 'done' }), /không còn hoạt động/);
});

test('hub restart preserves a cleanup hold, while offline queued profiles cannot block a different ready profile', async () => {
  const { store, directory, connectors: [first, second, third] } = await setup(); await store.enqueue();
  const { job } = await poll(store, first);
  const restored = await new HubStore(directory).initialize();
  assert.equal((await poll(restored, second)).job, null);
  assert.equal((await poll(restored, first)).cleanupJobId, job.id);
  await release(restored, first, job);
  assert.ok((await poll(restored, third)).job, 'A queued but offline second profile must not block an online third profile.');
});

test('old connectors cannot receive expensive jobs without cleanup protocol and active slots cannot be revoked', async () => {
  const { store, connectors: [first] } = await setup(); await store.enqueue({ connectorId: first.id });
  delete store.state.connectors.find(record => record.id === first.id).health;
  assert.match((await poll(store, first)).waiting, /Reload extension/);
  await store.heartbeat(first.id, first.secret, { health: readyHealth() });
  const { job } = await poll(store, first);
  await assert.rejects(release(store, first, job), /chưa kết thúc/);
  await assert.rejects(store.revoke(first.id), /lượt kiểm tra/);
});

test('scheduler control API requires CSRF and release API requires the owning connector token', async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'gmail-center-scheduler-http-'));
  const hub = await createHub({ port: 0, directory, inventoryProvider: async () => [] });
  t.after(() => hub.close());
  const home = await fetch(hub.origin); const cookie = home.headers.get('set-cookie').split(';')[0];
  const state = await (await fetch(`${hub.origin}/api/state`, { headers: { Cookie: cookie } })).json();
  const post = (pathname, input, overrides = {}) => fetch(`${hub.origin}${pathname}`, { method: 'POST', headers: {
    'Content-Type': 'application/json', Origin: hub.origin, Cookie: cookie, 'X-Hub-CSRF': state.csrf, ...overrides,
  }, body: JSON.stringify(input) });
  assert.equal((await post('/api/scheduler', { paused: true }, { 'X-Hub-CSRF': 'wrong' })).status, 403);
  assert.equal((await post('/api/scheduler', { paused: 'yes' })).status, 400);
  assert.equal((await post('/api/scheduler', { paused: true })).status, 200);
  assert.equal(hub.store.publicState().scheduler.paused, true);
  await post('/api/scheduler', { paused: false });
  assert.equal((await post('/api/memory-policy', { policy: { mode: 'auto' }, confirmed: true })).status, 404);
  assert.equal((await post('/api/jobs/allow-low-memory', { id: 'unused', confirmed: true })).status, 404);
  const { code } = hub.store.createPairing();
  const connector = await hub.store.pair({ code, instanceId: crypto.randomUUID() });
  await hub.store.heartbeat(connector.id, connector.secret, { health: readyHealth() });
  await hub.store.enqueue({ connectorId: connector.id }); const { job } = await hub.store.poll(connector.id, connector.secret);
  await hub.store.cancelJob(job.id);
  const headers = { Origin: `chrome-extension://${'a'.repeat(32)}`, 'X-Connector-Request': '1', 'X-Connector-Id': connector.id, Authorization: `Bearer ${connector.secret}` };
  assert.equal((await post('/connector/release', { jobId: job.id, cleaned: true }, { ...headers, Authorization: 'Bearer wrong' })).status, 401);
  assert.equal(hub.store.state.executionSlots.length, 1);
  assert.equal((await post('/connector/release', { jobId: job.id, cleaned: true }, headers)).status, 200);
  assert.equal(hub.store.state.executionSlots.length, 0);
});