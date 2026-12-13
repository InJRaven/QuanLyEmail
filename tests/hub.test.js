import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, mkdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { HubStore } from '../hub/store.mjs';
import { createHub } from '../hub/server.mjs';
import { discoverProfiles } from '../hub/inventory.mjs';
import { readyHealth } from './support.js';

const temporary = () => mkdtemp(path.join(os.tmpdir(), 'gmail-center-unit-'));
async function setup() {
  const directory = await temporary();
  const store = await new HubStore(directory).initialize();
  const pair = async name => {
    const { code } = store.createPairing({ name });
    const connector = await store.pair({ code, instanceId: crypto.randomUUID(), browser: 'Edge' });
    await store.heartbeat(connector.id, connector.secret, { health: readyHealth() });
    return connector;
  };
  return { store, directory, pair };
}

test('pairs each profile with a one-time code, stores only hashed tokens, hides secrets from dashboard', async () => {
  const { store, directory } = await setup();
  const { code } = store.createPairing({ name: 'Work' });
  const credentials = await store.pair({ code, instanceId: crypto.randomUUID(), browser: 'Chrome' });
  await assert.rejects(store.pair({ code, instanceId: crypto.randomUUID() }), /Mã kết nối/);
  assert.ok(!JSON.stringify(store.publicState()).includes(credentials.secret));
  assert.ok(!JSON.stringify(store.publicState()).includes('secretHash'));
  assert.ok(!(await readFile(path.join(directory, 'hub-state.json'), 'utf8')).includes(credentials.secret));
  assert.throws(() => store.connector(credentials.id, 'wrong'), /không hợp lệ/);
});

test('pairing code cannot be redeemed concurrently by different profiles', async () => {
  const { store } = await setup(); const { code } = store.createPairing();
  const attempts = await Promise.allSettled([
    store.pair({ code, instanceId: crypto.randomUUID() }), store.pair({ code, instanceId: crypto.randomUUID() }),
  ]);
  assert.equal(attempts.filter(result => result.status === 'fulfilled').length, 1);
  assert.equal(store.state.connectors.length, 1);
});

test('central queue targets two profiles, isolates same email by connector, and verifies observed identities', async () => {
  const { store, pair } = await setup();
  const first = await pair('Chrome — Work'); const second = await pair('Edge — Home');
  assert.equal((await store.enqueue({ kind: 'sync' })).queued, 2);
  assert.equal((await store.enqueue({ kind: 'sync' })).queued, 0);
  for (const connector of [first, second]) {
    const { job } = await store.poll(connector.id, connector.secret);
    await store.report(connector.id, connector.secret, { jobId: job.id, discovered: [{ email: 'shared@gmail.com' }] });
    await assert.rejects(store.report(connector.id, connector.secret, { jobId: job.id, result: { email: 'shared@gmail.com', subscription: { detectedEmail: 'wrong@gmail.com', data: { plan: 'google-ai-pro' } } } }), /không khớp/);
    await store.report(connector.id, connector.secret, { jobId: job.id, result: { email: 'shared@gmail.com', subscription: { detectedEmail: 'shared@gmail.com', data: { plan: connector.id === first.id ? 'google-ai-pro' : 'google-ai-ultra' }, pageUrl: 'https://one.google.com/?token=secret', evidence: ['Gói hiện tại'] } } });
    await store.report(connector.id, connector.secret, { jobId: job.id, status: 'done' });
    await store.releaseExecution(connector.id, connector.secret, { jobId: job.id, cleaned: true });
  }
  assert.equal(store.state.accounts.length, 2);
  assert.equal(new Set(store.state.accounts.map(item => item.connectorId)).size, 2);
  assert.equal(store.state.accounts[0].subscription.provenance, 'page-auto');
  assert.equal(store.state.accounts[0].subscription.pageUrl, 'https://one.google.com/');
});

test('failed / unknown sync preserves prior data and timestamp while surfacing errors', async () => {
  const { store, pair } = await setup(); const connector = await pair('Work');
  await store.enqueue(); const { job } = await store.poll(connector.id, connector.secret);
  const report = data => store.report(connector.id, connector.secret, { jobId: job.id, ...data });
  await report({ discovered: [{ email: 'a@gmail.com' }], result: { email: 'a@gmail.com', subscription: { detectedEmail: 'a@gmail.com', data: { plan: 'google-ai-pro' } } } });
  const before = structuredClone(store.state.accounts[0].subscription);
  await report({ result: { email: 'a@gmail.com', subscription: { error: 'Need verification' } } });
  assert.deepEqual(store.state.accounts[0].subscription, before);
  await report({ result: { email: 'a@gmail.com', subscription: { detectedEmail: 'a@gmail.com', data: { plan: 'unknown' } } } });
  assert.deepEqual(store.state.accounts[0].subscription, before);
  assert.match(store.state.accounts[0].errors.subscription, /Giữ kết quả cũ/);
  await report({ status: 'done' });
  await assert.rejects(report({ result: { email: 'a@gmail.com' } }), /không còn hoạt động/);
});

test('confirmed free quota replaces old paid plan and records loss observation without changing Family', async () => {
  const { store, pair } = await setup(); const connector = await pair('Work');
  const pollNew = async () => { await store.enqueue({ connectorId: connector.id }); return (await store.poll(connector.id, connector.secret)).job; };
  const complete = async job => {
    await store.report(connector.id, connector.secret, { jobId: job.id, status: 'done' });
    await store.releaseExecution(connector.id, connector.secret, { jobId: job.id, cleaned: true });
  };
  const first = await pollNew();
  await store.report(connector.id, connector.secret, { jobId: first.id, discovered: [{ email: 'a@gmail.com' }], result: {
    email: 'a@gmail.com', subscription: { detectedEmail: 'a@gmail.com', data: { plan: 'google-ai-pro', storageTotalGb: 5120 } },
    family: { detectedEmail: 'a@gmail.com', data: { status: 'member', role: 'manager', count: 6, pendingCount: 0 } },
  } });
  await complete(first);
  const before = structuredClone(store.state.accounts[0]);
  const second = await pollNew();
  const free = { detectedEmail: 'a@gmail.com', pageUrl: 'https://one.google.com/', evidence: ['Bộ nhớ 0 GB/15 GB'],
    data: { plan: 'none', status: 'none', source: 'unknown', storageTotalGb: 15, noPlanReason: 'free-15gb-layout' } };
  await store.report(connector.id, connector.secret, { jobId: second.id, result: { email: 'a@gmail.com', subscription: free } });
  const account = store.state.accounts[0];
  assert.equal(account.subscription.plan, 'none');
  assert.equal(account.subscription.status, 'none');
  assert.equal(account.subscription.storageTotalGb, 15);
  assert.equal(account.lastSubscriptionChange.fromPlan, 'google-ai-pro');
  assert.equal(account.lastSubscriptionChange.toPlan, 'none');
  assert.equal(account.lastSubscriptionChange.previousCheckedAt, before.subscription.checkedAt);
  assert.equal(account.lastSubscriptionChange.observedAt, account.subscription.checkedAt);
  assert.equal(account.subscription.dateLabel, '', 'Observation time must not become a guessed cancellation date.');
  assert.deepEqual(account.family, before.family, 'No paid plan does not mean no Family.');
  const change = structuredClone(account.lastSubscriptionChange);
  await store.report(connector.id, connector.secret, { jobId: second.id, result: { email: 'a@gmail.com', subscription: free } });
  assert.deepEqual(account.lastSubscriptionChange, change, 'Repeated free observations keep the original loss observation.');
  await store.report(connector.id, connector.secret, { jobId: second.id, result: { email: 'a@gmail.com', subscription: {
    detectedEmail: 'a@gmail.com', data: { plan: 'unknown' },
  } } });
  assert.equal(account.subscription.plan, 'none');
  assert.deepEqual(account.lastSubscriptionChange, change);
  await complete(second);
  const third = await pollNew();
  await store.report(connector.id, connector.secret, { jobId: third.id, result: { email: 'a@gmail.com', subscription: {
    detectedEmail: 'a@gmail.com', data: { plan: 'google-ai-pro' },
  } } });
  assert.equal(account.subscription.plan, 'google-ai-pro');
  assert.equal(account.lastSubscriptionChange.fromPlan, 'none');
  assert.equal(account.lastSubscriptionChange.toPlan, 'google-ai-pro');
});

test('first observation of a free account does not invent paid history and mismatched identity never erases a known plan', async () => {
  const { store, pair } = await setup(); const connector = await pair('Work');
  await store.enqueue(); const { job } = await store.poll(connector.id, connector.secret);
  const free = { detectedEmail: 'a@gmail.com', data: { plan: 'none', status: 'none', storageTotalGb: 15, noPlanReason: 'free-15gb-layout' } };
  await store.report(connector.id, connector.secret, { jobId: job.id, discovered: [{ email: 'a@gmail.com' }], result: { email: 'a@gmail.com', subscription: free } });
  assert.equal(store.state.accounts[0].lastSubscriptionChange, undefined);
  const before = structuredClone(store.state.accounts[0]);
  await assert.rejects(store.report(connector.id, connector.secret, { jobId: job.id, result: { email: 'a@gmail.com', subscription: { ...free, detectedEmail: 'b@gmail.com' } } }), /không khớp/);
  assert.deepEqual(store.state.accounts[0], before);
});

test('persistent store survives restart and marks unfinished work interrupted and connectors offline', async () => {
  const { store, directory, pair } = await setup(); const connector = await pair('Work');
  await store.enqueue(); await store.poll(connector.id, connector.secret);
  const restored = await new HubStore(directory).initialize();
  assert.equal(restored.state.connectors.length, 1);
  assert.equal(restored.state.jobs[0].status, 'interrupted');
  assert.equal(restored.publicState().connectors[0].online, false);
});

test('restart preserves unclaimed requests queued for an offline profile', async () => {
  const { store, directory, pair } = await setup(); const connector = await pair('Offline');
  await store.enqueue({ connectorId: connector.id });
  const savedId = store.state.jobs[0].id;
  const restored = await new HubStore(directory).initialize();
  assert.equal(restored.state.jobs[0].status, 'queued');
  assert.equal((await restored.poll(connector.id, connector.secret)).job.id, savedId);
});

test('online grace covers background alarm intervals; disconnect retains cached accounts and pending jobs', async () => {
  const { store, pair } = await setup(); const connector = await pair('Background');
  await store.enqueue(); const first = await store.poll(connector.id, connector.secret);
  assert.equal(first.job.claimed, true);
  assert.equal((await store.poll(connector.id, connector.secret)).job.claimed, false);
  await store.report(connector.id, connector.secret, { jobId: first.job.id, discovered: [{ email: 'a@gmail.com' }], status: 'done' });
  await store.releaseExecution(connector.id, connector.secret, { jobId: first.job.id, cleaned: true });
  const health = { version: '2.2.0', runner: 'service-worker', googleAccess: {
    'one.google.com': true, 'myaccount.google.com': true, 'families.google.com': true, 'accounts.google.com': true,
  } };
  await store.heartbeat(connector.id, connector.secret, { health });
  const saved = store.state.connectors[0];
  saved.lastSeenAt = new Date(Date.now() - 60000).toISOString();
  assert.equal(store.publicState().connectors[0].online, true);
  assert.equal(store.publicState().connectors[0].health.runner, 'service-worker');
  saved.lastSeenAt = new Date(Date.now() - 120000).toISOString();
  assert.equal(store.publicState().connectors[0].online, false);
  assert.equal(store.publicState().accounts.length, 1);
  assert.equal((await store.enqueue()).queued, 1);
  assert.equal(store.state.jobs.at(-1).status, 'queued');
});

test('missing emails in a complete discovery retain old data with an unavailable marker', async () => {
  const { store, pair } = await setup(); const connector = await pair('Work');
  await store.enqueue(); let { job } = await store.poll(connector.id, connector.secret);
  await store.report(connector.id, connector.secret, { jobId: job.id, discovered: [{ email: 'a@gmail.com' }, { email: 'b@gmail.com' }], status: 'done' });
  await store.releaseExecution(connector.id, connector.secret, { jobId: job.id, cleaned: true });
  await store.enqueue(); ({ job } = await store.poll(connector.id, connector.secret));
  await store.report(connector.id, connector.secret, { jobId: job.id, discovered: [{ email: 'a@gmail.com' }], discoveryComplete: true, status: 'done' });
  assert.equal(store.publicState().accounts.find(item => item.email === 'b@gmail.com').unavailable, true);
  assert.equal(store.state.accounts.length, 2);
});

test('revocation blocks future connector reports and polls', async () => {
  const { store, pair } = await setup(); const connector = await pair('Work');
  await store.revoke(connector.id);
  await assert.rejects(store.poll(connector.id, connector.secret), /không hợp lệ/);
});

test('authenticated health reports expose Google permissions and connector version without secret leakage', async () => {
  const { store, pair } = await setup(); const connector = await pair('Work');
  const health = { version: '2.1.0', googleAccess: {
    'one.google.com': true, 'myaccount.google.com': true, 'families.google.com': true, 'accounts.google.com': false,
  } };
  await store.poll(connector.id, connector.secret, { health });
  let publicConnector = store.publicState().connectors[0];
  assert.equal(publicConnector.online, true);
  assert.equal(publicConnector.health.ready, false);
  assert.equal(publicConnector.health.version, '2.1.0');
  health.googleAccess['accounts.google.com'] = true;
  await store.heartbeat(connector.id, connector.secret, { health });
  publicConnector = store.publicState().connectors[0];
  assert.equal(publicConnector.health.ready, true);
  await store.poll(connector.id, connector.secret, {}); // Old connector requests remain compatible.
  assert.equal(store.publicState().connectors[0].health.ready, true);
  await assert.rejects(store.heartbeat(connector.id, 'wrong', { health }), /không hợp lệ/);
  await assert.rejects(store.heartbeat(connector.id, connector.secret, { health: { version: 'oops' } }), /Thông tin quyền/);
  assert.ok(!JSON.stringify(store.publicState()).includes(connector.secret));
});

test('warning discovery is partial, distinct from actual AI/Family sync', async () => {
  const { store, pair } = await setup(); const connector = await pair('Work');
  await store.enqueue({ kind: 'discover' }); const { job } = await store.poll(connector.id, connector.secret);
  await store.report(connector.id, connector.secret, { jobId: job.id, discovered: [{ email: 'a@gmail.com' }], discoveryComplete: false, discoveryWarnings: ['Chooser redirected'], status: 'done', message: 'Only email was read.' });
  const saved = store.state.jobs.find(item => item.id === job.id);
  assert.equal(saved.status, 'partial');
  assert.equal(saved.kind, 'discover');
  assert.equal(saved.discoveryComplete, false);
  assert.equal(store.state.accounts[0].subscription.checkedAt, null);
  assert.equal(store.state.accounts[0].family.checkedAt, null);
});

test('profile inventory reads only configured names, never treats saved email metadata as session proof', async () => {
  const directory = await temporary(); const folder = path.join(directory, 'Google', 'Chrome', 'User Data');
  await mkdir(folder, { recursive: true });
  await writeFile(path.join(folder, 'Local State'), JSON.stringify({ profile: { info_cache: { Default: { name: 'Work', user_name: 'private@gmail.com' }, 'Profile 2': { name: 'Home' }, '../bad': { name: 'Bad' } } } }));
  const inventory = await discoverProfiles(directory);
  assert.equal(inventory.length, 2);
  assert.ok(!JSON.stringify(inventory).includes('private@gmail.com'));
  assert.equal(inventory[0].browser, 'Chrome');
});

test('HTTP hub enforces Host, browser session, Origin / CSRF, connector token and strict static routes', async t => {
  const hub = await createHub({ port: 0, directory: await temporary(), inventoryProvider: async () => [] });
  t.after(() => hub.close());
  const home = await fetch(hub.origin); assert.equal(home.status, 200);
  const cookie = home.headers.get('set-cookie').split(';')[0];
  assert.equal((await fetch(`${hub.origin}/api/state`)).status, 403);
  const state = await (await fetch(`${hub.origin}/api/state`, { headers: { Cookie: cookie } })).json();
  const post = (route, data, overrides = {}) => fetch(`${hub.origin}${route}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: hub.origin, Cookie: cookie, 'X-Hub-CSRF': state.csrf, ...overrides }, body: JSON.stringify(data) });
  assert.equal((await post('/api/pairing', {}, { Origin: 'https://evil.example' })).status, 403);
  assert.equal((await post('/api/pairing', {}, { 'X-Hub-CSRF': 'bad' })).status, 403);
  const pairing = await (await post('/api/pairing', { name: 'Work' })).json();
  const credentialsResponse = await post('/connector/pair', { code: pairing.code, instanceId: crypto.randomUUID(), browser: 'Chrome' }, { Origin: `chrome-extension://${'a'.repeat(32)}`, 'X-Connector-Request': '1' });
  assert.equal(credentialsResponse.status, 200);
  const credentials = await credentialsResponse.json();
  const headers = { 'Content-Type': 'application/json', 'X-Connector-Request': '1', 'X-Connector-Id': credentials.id, Authorization: `Bearer ${credentials.secret}` };
  assert.equal((await fetch(`${hub.origin}/connector/poll`, { method: 'POST', headers, body: '{}' })).status, 200);
  assert.equal((await fetch(`${hub.origin}/connector/poll`, { method: 'POST', headers: { ...headers, Authorization: 'Bearer wrong' }, body: '{}' })).status, 401);
  assert.equal((await fetch(`${hub.origin}/data/hub-state.json`)).status, 404);
  const wrongHostStatus = await new Promise((resolve, reject) => {
    const request = http.get(`${hub.origin}/api/state`, { headers: { Host: 'evil.example', Cookie: cookie } }, response => { response.resume(); resolve(response.statusCode); });
    request.on('error', reject);
  });
  assert.equal(wrongHostStatus, 403);
  const exported = await (await fetch(`${hub.origin}/api/export.json`, { headers: { Cookie: cookie } })).text();
  assert.ok(!exported.includes(credentials.secret)); assert.ok(!exported.includes('secretHash'));
});

test('starting a second server on the same port cannot rewrite data owned by a running hub', async t => {
  const directory = await temporary();
  const hub = await createHub({ port: 0, directory, inventoryProvider: async () => [] });
  t.after(() => hub.close());
  const { code } = hub.store.createPairing({ name: 'Work' });
  const credentials = await hub.store.pair({ code, instanceId: crypto.randomUUID() });
  await hub.store.enqueue(); await hub.store.poll(credentials.id, credentials.secret);
  const before = await readFile(path.join(directory, 'hub-state.json'), 'utf8');
  await assert.rejects(createHub({ port: Number(new URL(hub.origin).port), directory, inventoryProvider: async () => [] }), { code: 'EADDRINUSE' });
  assert.equal(await readFile(path.join(directory, 'hub-state.json'), 'utf8'), before);
});