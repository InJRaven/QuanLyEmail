import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { HubStore } from '../hub/store.mjs';
import { createHub } from '../hub/server.mjs';
import { readyHealth } from './support.js';

const inventory = [
  { id: 'profile-work', name: 'Work', browser: 'Chrome', folder: 'Default' },
  { id: 'profile-home', name: 'Home', browser: 'Edge', folder: 'Profile 2' },
];
async function setup() {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'gmail-center-profiles-'));
  const store = await new HubStore(directory).initialize();
  const pair = async (inventoryId = '', name = 'Custom profile') => {
    const { code } = store.createPairing({ inventoryId, name }, inventory);
    const connector = await store.pair({ code, instanceId: crypto.randomUUID(), browser: 'Chrome' });
    await store.heartbeat(connector.id, connector.secret, { health: readyHealth() }); return connector;
  };
  return { directory, store, pair };
}

test('removing an unpaired profile requires confirmation and accepts only known profile identifiers', async () => {
  const { store } = await setup();
  for (const input of [
    { inventoryId: 'profile-work' },
    { inventoryId: 'profile-work', confirmed: 'true' },
    { inventoryId: '../../Default', confirmed: true },
    { connectorId: 'unknown', confirmed: true },
    { inventoryId: 'profile-work', connectorId: 'unknown', confirmed: true },
    { confirmed: true },
  ]) await assert.rejects(store.removeProfile(input, inventory));
  assert.equal(store.state.removedProfiles.length, 0);
  const result = await store.removeProfile({ inventoryId: 'profile-work', confirmed: true }, inventory);
  assert.equal(result.removed, true);
  assert.deepEqual(store.publicState(inventory).inventory.map(profile => profile.id), ['profile-home']);
  await assert.rejects(store.removeProfile({ inventoryId: 'profile-work', confirmed: true }, inventory), /đã được xóa/);
  await store.restoreProfile(result.id);
  assert.equal(store.publicState(inventory).inventory.length, 2);
  await assert.rejects(store.restoreProfile(result.id), /không còn/);
});

test('removal survives inventory rescans and restart without touching browser profile files', async () => {
  const { store, directory } = await setup();
  const profileDirectory = path.join(directory, 'browser-data', 'Default');
  await mkdir(profileDirectory, { recursive: true });
  const marker = path.join(profileDirectory, 'session-marker.txt');
  await writeFile(marker, 'keep browser session data');
  const { id } = await store.removeProfile({ inventoryId: 'profile-work', confirmed: true }, inventory);
  const restored = await new HubStore(directory).initialize();
  assert.deepEqual(restored.publicState([...inventory]).inventory.map(profile => profile.id), ['profile-home']);
  assert.equal(restored.publicState(inventory).removedProfiles[0].id, id);
  assert.equal(await readFile(marker, 'utf8'), 'keep browser session data');
  await restored.restoreProfile(id);
  assert.equal(restored.publicState(inventory).inventory.length, 2);
  const restartedAgain = await new HubStore(directory).initialize();
  assert.equal(restartedAgain.publicState(inventory).removedProfiles.length, 0);
  assert.equal(restartedAgain.publicState(inventory).inventory.length, 2);
});

test('removing a connected profile cancels work, suspends polling, hides only its data and restores without resuming old jobs', async () => {
  const { store, pair } = await setup();
  const work = await pair('profile-work'); const home = await pair('profile-home');
  await store.enqueue();
  const { job } = await store.poll(work.id, work.secret);
  await store.report(work.id, work.secret, { jobId: job.id, discovered: [{ email: 'same@gmail.com' }], result: {
    email: 'same@gmail.com', subscription: { detectedEmail: 'same@gmail.com', data: { plan: 'google-ai-pro' } },
  } });
  const saved = structuredClone(store.state.accounts);
  const removed = await store.removeProfile({ connectorId: work.id, confirmed: true }, inventory);
  assert.equal(store.state.jobs.find(record => record.id === job.id).status, 'interrupted');
  const visible = store.publicState(inventory);
  assert.equal(visible.inventory.length, 1); assert.equal(visible.connectors.length, 1);
  assert.equal(visible.accounts.length, 0); assert.equal(visible.jobs.length, 1);
  assert.equal(visible.connectors[0].id, home.id);
  assert.equal(visible.removedProfiles[0].accountCount, 1);
  assert.equal(JSON.stringify(visible).includes('secretHash'), false);
  assert.equal(JSON.stringify(visible).includes(work.secret), false);
  assert.deepEqual(await store.poll(work.id, work.secret), { job: null, suspended: true, cleanupJobId: job.id });
  await assert.rejects(store.report(work.id, work.secret, { jobId: job.id }), /xóa khỏi trung tâm/);
  await assert.rejects(store.enqueue({ connectorId: work.id }), /Chưa có profile/);
  assert.equal((await store.enqueue()).queued, 0, 'Sync all must not queue removed profiles.');
  await assert.rejects(store.revoke(work.id), /lượt kiểm tra/);
  assert.deepEqual(store.state.accounts, saved);
  await store.restoreProfile(removed.id);
  const publicAfter = store.publicState(inventory);
  assert.equal(publicAfter.accounts.length, 1); assert.equal(publicAfter.connectors.length, 2);
  assert.equal((await store.poll(work.id, work.secret)).cleanupJobId, job.id);
  await store.releaseExecution(work.id, work.secret, { jobId: job.id, cleaned: true });
  assert.equal((await store.poll(work.id, work.secret)).job, null);
  await assert.rejects(store.report(work.id, work.secret, { jobId: job.id }), /không còn hoạt động/);
  assert.equal((await store.enqueue({ connectorId: work.id })).queued, 1);
  assert.deepEqual(store.state.accounts, saved);
});

test('removal by inventory ID also suspends its paired connector and cancels queued work', async () => {
  const { store, pair } = await setup(); const connector = await pair('profile-work');
  await store.enqueue({ connectorId: connector.id });
  await store.removeProfile({ inventoryId: 'profile-work', confirmed: true }, inventory);
  assert.equal(store.state.removedProfiles[0].connectorId, connector.id);
  assert.equal(store.state.jobs[0].status, 'interrupted');
  assert.deepEqual(await store.poll(connector.id, connector.secret), { job: null, suspended: true });
});

test('manually paired profiles can be removed and recovered without an inventory entry', async () => {
  const { store, pair } = await setup(); const connector = await pair();
  const result = await store.removeProfile({ connectorId: connector.id, confirmed: true }, inventory);
  assert.equal(store.publicState(inventory).connectors.length, 0);
  assert.equal(store.publicState(inventory).removedProfiles[0].inventoryId, '');
  await store.restoreProfile(result.id);
  assert.equal(store.publicState(inventory).connectors[0].id, connector.id);
});

test('removal invalidates issued pairing codes and rejects concurrent re-pairing of a removed instance', async () => {
  const { store } = await setup(); const instanceId = crypto.randomUUID();
  const first = store.createPairing({ inventoryId: 'profile-work' }, inventory);
  const connector = await store.pair({ code: first.code, instanceId });
  const issued = store.createPairing({ inventoryId: 'profile-work' }, inventory);
  await store.removeProfile({ connectorId: connector.id, confirmed: true }, inventory);
  assert.throws(() => store.createPairing({ inventoryId: 'profile-work' }, inventory), /khôi phục/);
  await assert.rejects(store.pair({ code: issued.code, instanceId }), /Mã kết nối/);
  const manual = store.createPairing();
  await assert.rejects(store.pair({ code: manual.code, instanceId }), /khôi phục/);
  const { store: other } = await setup();
  const code = other.createPairing({ inventoryId: 'profile-work' }, inventory).code;
  const removal = other.removeProfile({ inventoryId: 'profile-work', confirmed: true }, inventory);
  const pairing = other.pair({ code, instanceId: crypto.randomUUID() });
  await removal;
  await assert.rejects(pairing, /khôi phục/);
});

test('existing v2 data migrates with an empty removed list and disk failure rolls back removal', async () => {
  const { store, directory } = await setup();
  const legacy = { ...store.state }; delete legacy.removedProfiles;
  await writeFile(path.join(directory, 'hub-state.json'), JSON.stringify(legacy));
  const migrated = await new HubStore(directory).initialize();
  assert.deepEqual(migrated.state.removedProfiles, []);
  migrated.persist = async () => { throw new Error('Disk is unavailable'); };
  await assert.rejects(migrated.removeProfile({ inventoryId: 'profile-work', confirmed: true }, inventory), /Disk is unavailable/);
  assert.equal(migrated.state.removedProfiles.length, 0);
});

test('profile removal and restoration HTTP endpoints enforce Origin, CSRF and confirmation', async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'gmail-center-profile-http-'));
  const hub = await createHub({ port: 0, directory, inventoryProvider: async () => [...inventory] });
  t.after(() => hub.close());
  const home = await fetch(hub.origin); const cookie = home.headers.get('set-cookie').split(';')[0];
  const getState = async () => (await fetch(`${hub.origin}/api/state`, { headers: { Cookie: cookie } })).json();
  const { csrf } = await getState();
  const post = (route, input, headers = {}) => fetch(`${hub.origin}/api/${route}`, { method: 'POST',
    headers: { Cookie: cookie, Origin: hub.origin, 'Content-Type': 'application/json', 'X-Hub-CSRF': csrf, ...headers }, body: JSON.stringify(input) });
  const target = { inventoryId: 'profile-work', confirmed: true };
  assert.equal((await post('profiles/remove', target, { 'X-Hub-CSRF': 'bad' })).status, 403);
  assert.equal((await post('profiles/remove', target, { Origin: 'https://evil.example' })).status, 403);
  assert.equal((await post('profiles/remove', { inventoryId: 'profile-work' })).status, 400);
  const response = await post('profiles/remove', target); assert.equal(response.status, 200);
  const removed = await response.json();
  const rescan = await (await post('rescan', {})).json();
  assert.deepEqual(rescan.inventory.map(profile => profile.id), ['profile-home']);
  assert.deepEqual((await getState()).inventory.map(profile => profile.id), ['profile-home']);
  assert.equal((await post('profiles/restore', { id: removed.id }, { 'X-Hub-CSRF': 'bad' })).status, 403);
  assert.equal((await post('profiles/restore', { id: removed.id })).status, 200);
  assert.equal((await getState()).inventory.length, 2);
});

test('CSV excludes removed profile data while retaining another profile with the same email', async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'gmail-center-profile-csv-'));
  const hub = await createHub({ port: 0, directory, inventoryProvider: async () => inventory });
  t.after(() => hub.close());
  for (const profile of inventory) {
    const { code } = hub.store.createPairing({ inventoryId: profile.id }, inventory);
    const connector = await hub.store.pair({ code, instanceId: crypto.randomUUID() });
    await hub.store.heartbeat(connector.id, connector.secret, { health: readyHealth() });
    await hub.store.enqueue({ connectorId: connector.id });
    const { job } = await hub.store.poll(connector.id, connector.secret);
    await hub.store.report(connector.id, connector.secret, { jobId: job.id, discovered: [{ email: 'shared@gmail.com' }], status: 'done' });
    await hub.store.releaseExecution(connector.id, connector.secret, { jobId: job.id, cleaned: true });
  }
  const home = await fetch(hub.origin); const cookie = home.headers.get('set-cookie').split(';')[0];
  await hub.store.removeProfile({ inventoryId: 'profile-work', confirmed: true }, inventory);
  const csv = await (await fetch(`${hub.origin}/api/export.csv`, { headers: { Cookie: cookie } })).text();
  assert.equal((csv.match(/shared@gmail.com/g) || []).length, 1);
  assert.ok(!csv.includes('Work (Default)'));
  assert.ok(csv.includes('Home (Profile 2)'));
});