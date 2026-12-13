import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { HubStore } from '../hub/store.mjs';
import { createHub } from '../hub/server.mjs';
import { readyHealth } from './support.js';

async function setup() {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'gmail-center-accounts-'));
  const store = await new HubStore(directory).initialize();
  const pair = async name => {
    const { code } = store.createPairing({ name });
    const connector = await store.pair({ code, instanceId: crypto.randomUUID(), browser: 'Chrome' });
    await store.heartbeat(connector.id, connector.secret, { health: readyHealth() });
    return connector;
  };
  const seed = async (connector, emails = ['same@example.com', 'other@example.com']) => {
    await store.enqueue({ connectorId: connector.id });
    const { job } = await store.poll(connector.id, connector.secret);
    await store.report(connector.id, connector.secret, { jobId: job.id, discovered: emails.map(email => ({ email })),
      result: { email: emails[0], subscription: { detectedEmail: emails[0], data: { plan: 'google-ai-pro', storageTotalGb: 5120 } },
        family: { detectedEmail: emails[0], data: { status: 'member', role: 'manager', count: 6, pendingCount: 0 } } }, status: 'done' });
    await store.releaseExecution(connector.id, connector.secret, { jobId: job.id, cleaned: true });
    return store.state.accounts.find(account => account.email === emails[0] && account.connectorId === connector.id).id;
  };
  return { store, directory, pair, seed };
}

test('account removal requires explicit confirmation and an existing account ID, never an email or profile path', async () => {
  const { store, pair, seed } = await setup();
  const connector = await pair('Work'); const id = await seed(connector);
  for (const input of [{ id }, { id, confirmed: 'true' }, { confirmed: true }, { id: {}, confirmed: true },
    { id: 'same@example.com', confirmed: true }, { id: '../../Default', confirmed: true }]) {
    await assert.rejects(store.removeAccount(input));
  }
  assert.equal(store.publicState().accounts.length, 2);
  assert.deepEqual(store.publicState().removedAccounts, []);
  assert.equal((await store.removeAccount({ id, confirmed: true })).removed, true);
  await assert.rejects(store.removeAccount({ id, confirmed: true }), /đã được xóa/);
});

test('removing one email/profile keeps other profiles and stored observations, and restoration does not enqueue work', async () => {
  const { store, pair, seed } = await setup();
  const first = await pair('Work'); const second = await pair('Home');
  const id = await seed(first); await seed(second, ['same@example.com']);
  const saved = structuredClone(store.state.accounts.find(account => account.id === id));
  const jobs = structuredClone(store.state.jobs);
  await store.removeAccount({ id, confirmed: true });
  const state = store.publicState();
  assert.equal(state.capabilities.accountRemoval, true);
  assert.equal(state.connectors.length, 2);
  assert.equal(state.accounts.length, 2);
  assert.ok(state.accounts.some(account => account.email === 'same@example.com' && account.connectorId === second.id));
  assert.ok(state.accounts.some(account => account.email === 'other@example.com' && account.connectorId === first.id));
  assert.deepEqual(Object.keys(state.removedAccounts[0]).sort(), ['connectorId', 'email', 'id', 'removedAt']);
  assert.ok(!JSON.stringify(state).includes(first.secret));
  assert.ok(!JSON.stringify(state).includes('secretHash'));
  assert.deepEqual(store.state.accounts.find(account => account.id === id), { ...saved, removedAt: state.removedAccounts[0].removedAt });
  assert.deepEqual(store.state.jobs, jobs);
  await store.restoreAccount(id);
  assert.equal(store.publicState().accounts.length, 3);
  assert.deepEqual(store.state.accounts.find(account => account.id === id), saved);
  assert.deepEqual(store.state.jobs, jobs);
  await assert.rejects(store.restoreAccount(id), /không còn/);
});

test('rediscovery and in-flight whole-profile results cannot resurrect or overwrite a removed account', async () => {
  const { store, pair, seed } = await setup();
  const connector = await pair('Work'); const id = await seed(connector);
  await store.enqueue({ connectorId: connector.id });
  const { job } = await store.poll(connector.id, connector.secret);
  await store.removeAccount({ id, confirmed: true });
  const saved = structuredClone(store.state.accounts.find(account => account.id === id));
  await store.report(connector.id, connector.secret, { jobId: job.id, discovered: [{ email: 'same@example.com', signedOut: true }, { email: 'other@example.com' }], discoveryComplete: true,
    result: { email: 'same@example.com', subscription: { detectedEmail: 'same@example.com', data: { plan: 'none' } } }, completed: 1, total: 2 });
  await store.report(connector.id, connector.secret, { jobId: job.id,
    result: { email: 'other@example.com', subscription: { detectedEmail: 'other@example.com', data: { plan: 'google-ai-ultra' } } }, completed: 2, total: 2, status: 'done' });
  assert.deepEqual(store.state.accounts.find(account => account.id === id), saved);
  assert.equal(store.publicState().accounts.length, 1);
  assert.equal(store.publicState().accounts[0].subscription.plan, 'google-ai-ultra');
  assert.equal(store.state.jobs.find(record => record.id === job.id).status, 'done');
  assert.equal(store.state.executionSlots[0].phase, 'cleanup');
  await store.releaseExecution(connector.id, connector.secret, { jobId: job.id, cleaned: true });
  await assert.rejects(store.enqueue({ connectorId: connector.id, email: 'same@example.com' }), /Khôi phục/);
  await assert.rejects(store.enqueue({ connectorId: connector.id, email: 'same@example.com', kind: 'open' }), /Khôi phục/);
});

test('email-scoped jobs are cancelled on removal and their execution slot remains until authenticated cleanup', async () => {
  const { store, pair, seed } = await setup();
  const first = await pair('Work'); const second = await pair('Home');
  const id = await seed(first); const otherId = await seed(second, ['same@example.com']);
  await store.enqueue({ connectorId: first.id, email: 'same@example.com' });
  await store.enqueue({ connectorId: second.id, email: 'same@example.com' });
  const queuedJob = store.state.jobs.at(-1).id;
  const { job } = await store.poll(first.id, first.secret);
  await store.removeAccount({ id, confirmed: true });
  assert.equal(store.state.jobs.find(record => record.id === job.id).status, 'interrupted');
  assert.equal(store.state.executionSlots[0].phase, 'cleanup');
  assert.equal(store.state.jobs.find(record => record.id === queuedJob).status, 'queued');
  assert.equal((await store.poll(first.id, first.secret)).cleanupJobId, job.id);
  await assert.rejects(store.releaseExecution(second.id, second.secret, { jobId: job.id, cleaned: true }), /profile khác/);
  await store.releaseExecution(first.id, first.secret, { jobId: job.id, cleaned: true });
  await store.removeAccount({ id: otherId, confirmed: true });
  assert.equal(store.state.jobs.find(record => record.id === queuedJob).status, 'interrupted');
  assert.equal(store.state.executionSlots.length, 0);
  await store.restoreAccount(id);
  assert.equal((await store.poll(first.id, first.secret)).job, null, 'Restore never resumes cancelled work.');
});

test('removal persists over restart, works for disconnected profiles and does not require a state schema migration', async () => {
  const { store, directory, pair, seed } = await setup();
  const connector = await pair('Work'); const id = await seed(connector);
  await store.revoke(connector.id);
  await store.removeAccount({ id, confirmed: true });
  const restored = await new HubStore(directory).initialize();
  assert.equal(restored.publicState().accounts.length, 1);
  assert.equal(restored.publicState().removedAccounts[0].id, id);
  await restored.restoreAccount(id);
  assert.equal(restored.publicState().accounts.length, 2);
  assert.equal(restored.state.connectors.length, 0);
  const state = JSON.parse(await readFile(path.join(directory, 'hub-state.json'), 'utf8'));
  assert.equal(state.version, 2);
  assert.ok(state.accounts.every(account => !account.removedAt));
  await writeFile(path.join(directory, 'hub-state.json'), JSON.stringify(state));
  assert.equal((await new HubStore(directory).initialize()).publicState().removedAccounts.length, 0);
});

test('profile removal and account removal are independent and recovery requires restoring the profile first', async () => {
  const { store, pair, seed } = await setup();
  const connector = await pair('Work'); const id = await seed(connector);
  await store.removeAccount({ id, confirmed: true });
  const profile = await store.removeProfile({ connectorId: connector.id, confirmed: true });
  assert.equal(store.publicState().accounts.length, 0);
  assert.equal(store.publicState().removedAccounts.length, 0);
  await assert.rejects(store.restoreAccount(id), /khôi phục profile/);
  await store.restoreProfile(profile.id);
  assert.equal(store.publicState().accounts.length, 1);
  assert.equal(store.publicState().removedAccounts.length, 1);
  await store.restoreAccount(id);
  assert.equal(store.publicState().accounts.length, 2);
});

test('failed disk writes roll back account removal and restoration without losing prior observations', async () => {
  const { store, pair, seed } = await setup();
  const connector = await pair('Work'); const id = await seed(connector);
  const persist = store.persist.bind(store);
  const before = structuredClone(store.state);
  store.persist = async () => { throw new Error('Disk unavailable'); };
  await assert.rejects(store.removeAccount({ id, confirmed: true }), /Disk unavailable/);
  assert.deepEqual(store.state, before);
  store.persist = persist;
  await store.removeAccount({ id, confirmed: true });
  const removed = structuredClone(store.state);
  store.persist = async () => { throw new Error('Disk unavailable'); };
  await assert.rejects(store.restoreAccount(id), /Disk unavailable/);
  assert.deepEqual(store.state, removed);
});

test('account removal and restoration APIs enforce browser session, Origin, CSRF and confirmation; CSV excludes only removed rows', async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'gmail-center-account-http-'));
  const hub = await createHub({ port: 0, directory, inventoryProvider: async () => [] });
  t.after(() => hub.close());
  for (const name of ['Work', 'Home']) {
    const { code } = hub.store.createPairing({ name });
    const connector = await hub.store.pair({ code, instanceId: crypto.randomUUID() });
    await hub.store.heartbeat(connector.id, connector.secret, { health: readyHealth() });
    await hub.store.enqueue({ connectorId: connector.id });
    const { job } = await hub.store.poll(connector.id, connector.secret);
    await hub.store.report(connector.id, connector.secret, { jobId: job.id, discovered: [{ email: 'same@example.com' }], status: 'done' });
    await hub.store.releaseExecution(connector.id, connector.secret, { jobId: job.id, cleaned: true });
  }
  const home = await fetch(hub.origin); const cookie = home.headers.get('set-cookie').split(';')[0];
  const getState = async () => (await fetch(`${hub.origin}/api/state`, { headers: { Cookie: cookie } })).json();
  const { csrf } = await getState();
  const id = hub.store.state.accounts[0].id;
  const post = (route, input, extra = {}) => fetch(`${hub.origin}/api/${route}`, { method: 'POST',
    headers: { Cookie: cookie, Origin: hub.origin, 'Content-Type': 'application/json', 'X-Hub-CSRF': csrf, ...extra }, body: JSON.stringify(input) });
  const target = { id, confirmed: true };
  for (const headers of [{ Cookie: '' }, { Origin: 'https://evil.example' }, { 'X-Hub-CSRF': 'bad' }]) {
    assert.equal((await post('accounts/remove', target, headers)).status, 403);
  }
  assert.equal((await post('accounts/remove', { id })).status, 400);
  assert.equal((await fetch(`${hub.origin}/api/accounts/remove`, { headers: { Cookie: cookie } })).status, 403);
  assert.equal((await post('accounts/remove', target)).status, 200);
  assert.equal((await getState()).accounts.length, 1);
  assert.equal((await getState()).removedAccounts[0].id, id);
  const csv = await (await fetch(`${hub.origin}/api/export.csv`, { headers: { Cookie: cookie } })).text();
  assert.equal((csv.match(/same@example.com/g) || []).length, 1);
  assert.ok(!csv.includes('Work'));
  assert.ok(csv.includes('Home'));
  assert.equal((await post('accounts/restore', { id }, { 'X-Hub-CSRF': 'bad' })).status, 403);
  assert.equal((await post('accounts/restore', { id }, { Origin: 'https://evil.example' })).status, 403);
  assert.equal((await post('accounts/restore', { id })).status, 200);
  assert.equal((await getState()).accounts.length, 2);
});