import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { HubStore } from '../hub/store.mjs';
import { launchBrowserProfile, ProfileLaunchRunner } from '../hub/profile-launcher.mjs';
import { readyHealth } from './support.js';

const inventory = ['Default', 'Profile 2', 'Profile 3', 'Profile 4'].map((folder, index) => ({ id: `profile-${index}`, browser: 'Chrome', folder, name: `Profile ${index}` }));
async function setup() {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'gmail-center-launch-'));
  const store = await new HubStore(directory).initialize();
  const credentials = [];
  for (const profile of inventory) {
    const { code } = store.createPairing({ inventoryId: profile.id }, inventory);
    const credential = await store.pair({ code, instanceId: crypto.randomUUID() });
    await store.heartbeat(credential.id, credential.secret, { health: readyHealth() });
    credentials.push(credential);
  }
  for (const connector of store.state.connectors) connector.lastSeenAt = null;
  let now = Date.now(); const launched = [];
  const runner = new ProfileLaunchRunner({ store, inventory: () => inventory, launch: async (profile, options) => { launched.push({ id: profile.id, ...options }); }, now: () => now });
  return { store, directory, credentials, runner, launched, advance: milliseconds => { now += milliseconds; } };
}
const poll = (store, credentials) => store.poll(credentials.id, credentials.secret, { health: readyHealth() });
const finish = (store, credentials, job) => store.report(credentials.id, credentials.secret, { jobId: job.id, status: 'done' });
const release = (store, credentials, job) => store.releaseExecution(credentials.id, credentials.secret, { jobId: job.id, cleaned: true, windowCleanup: 'closed-owned-window' });

test('only explicit Sync all authorizes opening and reserves at most two lanes including pending startups', async () => {
  const { store, runner, launched } = await setup();
  await store.enqueue(); await runner.tick(); assert.equal(launched.length, 0);
  assert.deepEqual(await store.enqueue({ launchProfiles: true }), { queued: 0, launchRequested: 4 });
  await Promise.all([runner.tick(), runner.tick(), runner.tick()]);
  assert.deepEqual(launched.map(item => item.id), ['profile-0', 'profile-1']);
  assert.equal(store.profileLaunches.length, 2);
  assert.deepEqual(store.profileLaunches.map(item => item.lane), [1, 2]);
  assert.ok(launched.every(item => /^http:\/\/127\.0\.0\.1:47831\/batch-window\/[a-f0-9]{48}$/.test(item.markerUrl)));
  await runner.tick(); assert.equal(launched.length, 2);
  assert.equal(store.state.jobs.filter(job => job.status === 'running').length, 0);
});

test('simultaneous batch polls claim exactly two lanes and completion alone does not free a cleanup lane', async () => {
  const { store, credentials } = await setup(); await store.enqueue({ launchProfiles: true });
  const responses = await Promise.all(credentials.map(credential => poll(store, credential)));
  assert.equal(responses.filter(response => response.job).length, 2);
  assert.equal(store.state.executionSlots.length, 2);
  const first = responses[0].job; const second = responses[1].job;
  assert.deepEqual([first.lane, second.lane], [1, 2]);
  assert.notEqual(first.launchToken, second.launchToken);
  await finish(store, credentials[0], first);
  assert.equal((await poll(store, credentials[2])).job, null);
  await assert.rejects(release(store, credentials[1], first), /profile khác/);
  await release(store, credentials[0], first);
  const third = (await poll(store, credentials[2])).job;
  assert.equal(third.lane, 1);
  assert.equal(store.state.executionSlots.length, 2);
  assert.equal(store.state.jobs[0].windowCleanup, 'closed-owned-window');
});

test('finishing either lane starts one replacement without waiting for the other profile', async () => {
  const { store, runner, launched, credentials } = await setup();
  await store.enqueue({ launchProfiles: true }); await runner.tick();
  const first = (await poll(store, credentials[0])).job;
  const second = (await poll(store, credentials[1])).job;
  await finish(store, credentials[1], second); await runner.tick(); assert.equal(launched.length, 2);
  await release(store, credentials[1], second); await runner.tick();
  assert.deepEqual(launched.map(item => item.id), ['profile-0', 'profile-1', 'profile-2']);
  assert.equal(store.profileLaunches[0].lane, 2);
  assert.equal(store.state.executionSlots[0].jobId, first.id);
});

test('startup timeout and cancellation retain their lane until authenticated late cleanup, never leak a third window', async () => {
  const { store, runner, launched, advance, credentials } = await setup();
  await store.enqueue({ launchProfiles: true }); await runner.tick();
  advance(91000); await runner.tick();
  assert.equal(launched.length, 2);
  assert.equal(store.state.executionSlots.filter(slot => slot.phase === 'cleanup').length, 2);
  const cleanup = await poll(store, credentials[0]);
  assert.equal(cleanup.cleanupJobId, store.state.jobs[0].id);
  assert.match(cleanup.cleanupLaunchToken, /^[a-f0-9]{48}$/);
  await release(store, credentials[0], store.state.jobs[0]); await runner.tick();
  assert.equal(launched.length, 3);
  await store.cancelJob(store.state.jobs[2].id); await runner.tick();
  assert.equal(launched.length, 3);
  assert.equal(store.state.executionSlots.length, 2);
});

test('pause prevents opening; restart preserves cleanup but drops launch permission and never reopens from stored requests', async () => {
  const { store, runner, launched, directory } = await setup();
  await store.enqueue({ launchProfiles: true }); await store.pauseScheduler(true); await runner.tick();
  assert.equal(launched.length, 0);
  await store.pauseScheduler(false); await runner.tick();
  assert.equal(launched.length, 2);
  await store.cancelJob(store.state.jobs[0].id); await store.persist();
  const restored = await new HubStore(directory).initialize();
  const secondRunner = new ProfileLaunchRunner({ store: restored, inventory: () => inventory, launch: async profile => launched.push(profile) });
  await secondRunner.tick();
  assert.equal(launched.length, 2); assert.equal(restored.launchRequests.size, 0); assert.equal(restored.profileLaunches.length, 0);
  assert.equal(restored.state.executionSlots[0].phase, 'cleanup');
  assert.ok(!(await readFile(store.file, 'utf8')).includes('launchRequests'));
});

test('old readers cannot receive batch close/concurrency instructions, while explicit single scans remain compatible', async () => {
  const { store, runner, launched, credentials } = await setup();
  for (const connector of store.state.connectors) connector.health.managedBatchWindows = false;
  await store.enqueue({ launchProfiles: true }); await runner.tick(); assert.equal(launched.length, 0);
  const oldHealth = { ...readyHealth(), managedBatchWindows: false };
  assert.equal((await store.poll(credentials[0].id, credentials[0].secret, { health: oldHealth })).job, null);
  assert.match(store.state.jobs[0].message, /Reload/);
  for (const job of [...store.state.jobs]) await store.cancelJob(job.id);
  await store.enqueue({ connectorId: credentials[0].id });
  assert.ok((await store.poll(credentials[0].id, credentials[0].secret, { health: oldHealth })).job);
});

test('failed preparation releases a reservation without guessing paths, and failed writes restore all reservations', async () => {
  const { store, runner, launched } = await setup();
  store.state.connectors[0].inventoryId = '';
  await store.enqueue({ launchProfiles: true }); await runner.tick();
  assert.equal(store.state.jobs[0].status, 'error'); assert.match(store.state.jobs[0].message, /thủ công/);
  assert.ok(!launched.some(item => item.id === 'profile-0'));
  const broken = await setup(); broken.store.persist = async () => { throw new Error('Disk failed'); };
  await assert.rejects(broken.store.enqueue({ launchProfiles: true }), /Disk failed/);
  assert.equal(broken.store.launchRequests.size, 0); assert.equal(broken.store.state.jobs.length, 0);
});

test('startup marker tokens are private and Windows launches use fixed validated arguments, never a shell', async () => {
  const { store, runner, launched } = await setup();
  await store.enqueue({ launchProfiles: true }); await runner.tick();
  const exported = JSON.stringify(store.publicState());
  assert.ok(!exported.includes(store.state.jobs[0].launchToken)); assert.ok(!exported.includes('launchToken'));
  const opened = [];
  const options = { platform: 'win32', markerUrl: launched[0].markerUrl,
    env: { LOCALAPPDATA: 'C:\\Test\\Local', ProgramFiles: 'C:\\Program Files' }, inventory: async () => inventory, exists: async () => {},
    start: (executable, args, flags) => { opened.push({ executable, args, flags }); const child = new EventEmitter(); child.unref = () => {}; queueMicrotask(() => child.emit('spawn')); return child; } };
  assert.deepEqual(await launchBrowserProfile(inventory[0], options), { opened: true });
  assert.equal(opened[0].flags.shell, false); assert.equal(opened[0].args.at(-1), options.markerUrl);
  for (const markerUrl of ['https://evil.example/', 'http://127.0.0.1:47831/other', 'file:///C:/test']) await assert.rejects(launchBrowserProfile(inventory[0], { ...options, markerUrl }));
  await assert.rejects(launchBrowserProfile({ ...inventory[0], folder: '../bad' }, options));
});

test('fast batch retains only active emails of the owning profile and never persists a copied account list', async () => {
  const { store, credentials } = await setup();
  store.state.accounts = [{ id: 'a', connectorId: credentials[0].id, email: 'a@example.com' },
    { id: 'removed', connectorId: credentials[0].id, email: 'removed@example.com', removedAt: '2026-11-01' },
    { id: 'other', connectorId: credentials[1].id, email: 'other@example.com' }];
  await store.enqueue({ launchProfiles: true });
  const { job } = await store.poll(credentials[0].id, credentials[0].secret, { health: { ...readyHealth(), knownAccountSync: true } });
  assert.deepEqual(job.knownAccounts, [{ email: 'a@example.com' }]);
  assert.equal(store.state.jobs[0].knownAccounts, undefined);
});

test('claim during OS launch validation keeps the one reserved marker launch, without spawning extra lanes', async () => {
  const { store, runner, credentials, launched } = await setup();
  await store.enqueue({ launchProfiles: true });
  runner.launch = async (profile, options) => {
    const index = inventory.findIndex(item => item.id === profile.id);
    const { job } = await poll(store, credentials[index]);
    assert.equal(job.launchWindowExpected, true);
    assert.equal(options.shouldLaunch(), true, 'Claimed job is still waiting for its own startup marker.');
    launched.push(profile.id); return { opened: true };
  };
  await runner.tick();
  assert.equal(launched.length, 2); assert.equal(store.state.executionSlots.length, 2);
});

test('OS failure after a worker claim becomes cleanup with no expected marker rather than locking the lane permanently', async () => {
  const { store, runner, credentials } = await setup();
  await store.enqueue({ launchProfiles: true });
  runner.launch = async profile => {
    const index = inventory.findIndex(item => item.id === profile.id);
    await poll(store, credentials[index]);
    throw new Error('Windows denied process creation');
  };
  await runner.tick();
  assert.equal(store.state.jobs[0].status, 'error');
  assert.equal(store.state.jobs[0].launchWindowExpected, false);
  const cleanup = await poll(store, credentials[0]);
  assert.equal(cleanup.cleanupWindowExpected, false);
  await release(store, credentials[0], store.state.jobs[0]);
  assert.equal(store.state.executionSlots.length, 1);
});

test('a new batch cannot reserve the second lane for a profile still cleaning its previous job', async () => {
  const { store, runner, credentials, launched } = await setup();
  await store.enqueue({ launchProfiles: true }); await runner.tick();
  const first = (await poll(store, credentials[0])).job;
  const second = (await poll(store, credentials[1])).job;
  await finish(store, credentials[0], first);
  await finish(store, credentials[1], second); await release(store, credentials[1], second);
  await store.enqueue({ launchProfiles: true });
  await runner.tick();
  assert.equal(launched.filter(item => item.id === inventory[0].id).length, 1);
  assert.ok(!store.profileLaunches.some(item => item.connectorId === credentials[0].id));
  assert.equal(store.state.executionSlots.length + store.profileLaunches.length, 2);
});