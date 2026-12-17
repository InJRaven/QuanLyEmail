import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHub } from '../hub/server.mjs';
import { remoteView, removeInput } from '../hub/remote-view.mjs';
import { analyzeSnapshot } from '../extension/lib/analyzer.js';
import { readyHealth } from './support.js';

const owner = 'owner@example.com';
const member = 'person@example.com';
const extensionOrigin = 'chrome-extension://' + 'a'.repeat(32);
const health = { ...readyHealth(), familySchedules: true, familyInvites: true };

function group(emails = [member]) {
  const familyRows = [
    { text: 'Tên chủ nhóm Người quản lý gia đình', current: true, role: 'manager' },
    ...emails.map(email => ({ text: 'Nguyễn An ' + email + ' Thành viên', role: 'member' })),
  ];
  return analyzeSnapshot({ url: 'https://myaccount.google.com/family/details', readyState: 'complete', identity: { email: owner },
    text: 'Gia đình của bạn trên Google\n' + familyRows.map(row => row.text).join('\n'),
    familyRows, familyCurrentRole: 'manager', familyRowsComplete: true });
}

async function setup(t) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'gmail-center-remote-'));
  const hub = await createHub({ port: 0, directory, inventoryProvider: async () => [], profileLauncher: async () => ({ opened: false }) });
  t.after(() => hub.close());
  const { store } = hub;
  const { id, secret } = await store.pair({ code: store.createPairing({ name: 'Work' }).code, instanceId: crypto.randomUUID() });
  await store.enqueue({ connectorId: id });
  const { job } = await store.poll(id, secret, { health });
  await store.report(id, secret, { jobId: job.id, discovered: [{ email: owner }], result: { email: owner, family: group() }, status: 'done' });
  await store.releaseExecution(id, secret, { jobId: job.id, cleaned: true });
  await store.heartbeat(id, secret, { health });
  const call = (route, { key, method = 'GET', body, origin = extensionOrigin } = {}) => fetch(hub.origin + route, {
    method, headers: { ...(key ? { Authorization: 'Bearer ' + key } : {}), ...(origin ? { Origin: origin } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body && JSON.stringify(body),
  });
  return { hub, store, directory, call, connector: { id, secret } };
}

test('remote keys are shown once, stored only as a hash, listed without the hash and revocable', async t => {
  const { store, directory, call } = await setup(t);
  await assert.rejects(store.createRemoteKey({ name: '' }), /tên/);
  const created = await store.createRemoteKey({ name: 'Laptop' });
  assert.match(created.key, /^gcr_[A-Za-z0-9_-]{43}$/);
  const saved = await readFile(path.join(directory, 'hub-state.json'), 'utf8');
  assert.ok(!saved.includes(created.key));
  const listed = store.publicState().remoteKeys;
  assert.deepEqual(listed.map(key => key.name), ['Laptop']);
  assert.ok(!JSON.stringify(listed).includes('hash'));
  assert.equal((await call('/remote/state', { key: created.key })).status, 200);
  await store.revokeRemoteKey(created.id);
  assert.equal((await call('/remote/state', { key: created.key })).status, 401);
});

test('remote API rejects missing, wrong and web-page callers, and rate limits wrong keys', async t => {
  const { store, call } = await setup(t);
  const { key } = await store.createRemoteKey({ name: 'Laptop' });
  assert.equal((await call('/remote/state')).status, 401);
  assert.equal((await call('/remote/state', { key: key + 'x' })).status, 401);
  assert.equal((await call('/remote/state', { key, origin: 'https://evil.example' })).status, 403);
  const preflight = await call('/remote/state', { method: 'OPTIONS' });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-origin'), extensionOrigin);
  assert.match(preflight.headers.get('access-control-allow-headers'), /CF-Access-Client-Id/);
  for (let index = 0; index < 10; index++) await call('/remote/state', { key: 'gcr_wrong' });
  assert.equal((await call('/remote/state', { key })).status, 429);
});

test('remote state lists owners and members; remove-now and invite go through the normal checks', async t => {
  const { store, call } = await setup(t);
  const { key } = await store.createRemoteKey({ name: 'Laptop' });
  const view = await (await call('/remote/state', { key })).json();
  assert.equal(view.owners.length, 1);
  assert.equal(view.owners[0].email, owner);
  assert.equal(view.owners[0].canInvite, true);
  const target = view.owners[0].members.find(row => row.memberEmail === member);
  assert.equal(target.canRemove, true);
  const removal = removeInput(target);
  assert.equal((await call('/remote/remove-now', { key, method: 'POST', body: { ...removal, confirm: false } })).status, 400);
  const queued = await call('/remote/remove-now', { key, method: 'POST', body: removal });
  assert.equal(queued.status, 200);
  const { jobId } = await queued.json();
  assert.equal(store.state.jobs.find(job => job.id === jobId).kind, 'remove-member');
  // Same membership cannot be queued twice; the profile is now busy for invites too.
  assert.equal((await call('/remote/remove-now', { key, method: 'POST', body: removal })).status, 400);
  const invite = await call('/remote/invite', { key, method: 'POST', body: { id: view.owners[0].id, memberEmail: 'new@example.org', confirm: true } });
  assert.equal(invite.status, 400);
  const job = await (await call('/remote/job?id=' + jobId, { key })).json();
  assert.equal(job.kind, 'remove');
  assert.equal(job.member, member);
  assert.equal(job.finished, false);
  await store.cancelJob(jobId);
  const invited = await call('/remote/invite', { key, method: 'POST', body: { id: view.owners[0].id, memberEmail: 'new@example.org', confirm: true } });
  assert.equal(invited.status, 200);
  assert.equal(remoteView(store.publicState()).jobs[0].kind, 'invite');
});

test('hub client used by Telegram reads the view and queues removal through the dashboard session and CSRF', async t => {
  const { hub, store } = await setup(t);
  const { createHubClient } = await import('../hub/hub-client.mjs');
  const client = createHubClient({ port: new URL(hub.origin).port });
  const view = await client.state();
  const target = view.owners[0].members.find(row => row.memberEmail === member);
  const { jobId } = await client.removeNow(removeInput(target));
  assert.equal(store.state.jobs.find(job => job.id === jobId).memberEmail, member);
  assert.equal((await client.job(jobId)).kind, 'remove');
  await assert.rejects(client.removeNow(removeInput(target)), /đồng bộ|profile|xác nhận/i);
  assert.equal(await createHubClient({ port: 1 }).state().catch(() => 'down'), 'down');
});
