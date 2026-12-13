import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createWebServer } from '../hub/web-server.mjs';
import { createHub } from '../hub/server.mjs';

test('invitation link only opens the local Family form and never queues a recipient via the URL', async t => {
  const hub = await createHub({ port: 0, directory: await temp(), inventoryProvider: async () => [] });
  let web;
  try {
    web = await open(t, { centerPort: hub.server.address().port });
    const url = web.origin + '/center/invite?memberEmail=recipient@example.org';
    const response = await fetch(url, { redirect: 'manual' });
    assert.equal(response.status, 302);
    assert.equal(response.headers.get('location'), hub.origin + '/#family-invite');
    assert.equal(hub.store.state.jobs.length, 0);
    assert.equal((await web.submit('/api/family/invite', { confirm: true })).status, 404);
  } finally { await hub.close(); }
  const offline = await fetch(web.origin + '/center/invite');
  assert.equal(offline.status, 503);
  assert.match(await offline.text(), /Start-Center\.cmd/);
});

const temp = () => mkdtemp(path.join(os.tmpdir(), 'gmail-center-web-api-'));
const plan = { owner: 'web@example.com', product: 'youtube-premium', status: 'active', kind: 'renewal', date: '2028-06-18' };
const file = { format: 'json', content: JSON.stringify([{ ...plan, owner: 'import@example.com' }]) };
const revision = row => ({ id: row.id, previousUpdatedAt: row.updatedAt });

async function open(t, options = {}) {
  let calls = 0;
  const web = await createWebServer({
    port: 0, directory: await temp(), runBot: false, ...options,
    fetchImpl: async () => { calls++; throw new Error('No external calls in API tests'); },
  });
  let closed = false;
  async function close() {
    if (!closed) { closed = true; await web.close(); }
    assert.equal(calls, 0);
  }
  t.after(close);
  const { origin } = web;
  const page = await fetch(origin + '/manage.html');
  assert.equal(page.status, 200);
  const cookie = page.headers.get('set-cookie');
  assert.match(cookie, /^planSession=[a-f0-9]{64}; HttpOnly; SameSite=Strict; Path=\/api\//);
  const Cookie = cookie.split(';')[0];
  await page.text();
  const get = (url = '/api/manage', headers = {}) => fetch(origin + url, { headers: { Cookie, ...headers } });
  const state = async () => {
    const response = await get();
    assert.equal(response.status, 200);
    return response.json();
  };
  const { csrf } = await state();
  assert.match(csrf, /^[a-f0-9]{64}$/);
  const submit = (url, data, overrides = {}) => {
    const headers = { Cookie, Origin: origin, 'Content-Type': 'application/json', 'X-Hub-CSRF': csrf, ...overrides };
    for (const [name, value] of Object.entries(headers)) if (value === null) delete headers[name];
    return fetch(origin + url, { method: 'POST', headers, body: typeof data === 'string' ? data : JSON.stringify(data) });
  };
  const post = async (task, input, status = 200) => {
    const response = await submit('/api/manage/' + task, input);
    assert.equal(response.status, status, task);
    return response.json();
  };
  return { origin, Cookie, get, state, submit, post, close };
}

test('web session and same-origin CSRF checks protect state, exports, edits, preview and import', async t => {
  const { origin, get, post, submit, state } = await open(t);
  const foreign = 'http://127.0.0.1:1';
  for (const path of ['/api/manage', '/api/manage/export.csv', '/api/manage/export.json']) {
    assert.equal((await fetch(origin + path)).status, 403);
    assert.equal((await get(path, { Origin: foreign })).status, 403);
    assert.equal((await get(path, { 'Sec-Fetch-Site': 'same-site' })).status, 403);
  }
  const saved = await post('save', plan);
  const { fingerprint } = await post('preview', file);
  for (const [task, body] of [
    ['save', { ...plan, ...revision(saved), status: 'trial' }],
    ['remove', revision(saved)], ['preview', file], ['import', { ...file, fingerprint }],
  ]) {
    for (const override of [{ Cookie: null }, { Cookie: 'hubSession=unrelated' }, { Origin: null }, { Origin: foreign },
      { 'X-Hub-CSRF': null }, { 'X-Hub-CSRF': 'bad' }, { 'Sec-Fetch-Site': 'cross-site' }]) {
      const response = await submit('/api/manage/' + task, body, override);
      assert.equal(response.status, 403, task + ' ' + Object.keys(override)[0]);
    }
  }
  assert.equal((await submit('/api/manage/save', plan, { 'Content-Type': 'text/plain' })).status, 415);
  assert.equal((await submit('/api/manage/save', { note: 'a'.repeat(10000) })).status, 413);
  const bad = await submit('/api/manage/save', '{"token":"PRIVATE"');
  assert.equal(bad.status, 400);
  assert.doesNotMatch(await bad.text(), /PRIVATE/);
  assert.deepEqual((await state()).records.map(row => [row.id, row.status]), [[saved.id, 'active']]);
});

test('standalone API commits whole files, rejects stale edits and previews, and round-trips both exports across restarts', async t => {
  const directory = await temp();
  const importDirectory = await temp();
  const first = await open(t, { directory, importDirectory });
  assert.equal((await first.state()).hubStatus, 'empty');
  const original = await first.post('save', plan);
  const preview = await first.post('preview', file);
  assert.equal(preview.added, 1);
  assert.equal((await first.state()).records.length, 1);
  const edit = { ...plan, ...revision(original), kind: 'expiry', status: 'cancelled-renewal' };
  const updated = await first.post('save', edit);
  await first.post('save', edit, 409);
  await first.post('remove', revision(original), 409);
  await first.post('import', { ...file, fingerprint: preview.fingerprint }, 409);
  const invalid = { format: 'json', content: JSON.stringify([plan, { ...plan, token: 'PRIVATE' }]) };
  const rejected = await first.post('preview', invalid);
  assert.equal(rejected.errors[0].line, 2);
  assert.doesNotMatch(JSON.stringify(rejected), /PRIVATE/);
  await first.post('import', { ...invalid, fingerprint: rejected.fingerprint }, 400);
  assert.equal((await first.state()).records[0].kind, 'expiry');
  const commit = async (api, input) => {
    const { fingerprint, errors } = await api.post('preview', input);
    assert.deepEqual(errors, []);
    return api.post('import', { ...input, fingerprint });
  };
  assert.deepEqual(await commit(first, file), { added: 1, updated: 0, unchanged: 0 });
  const snapshots = [];
  for (const format of ['csv', 'json']) {
    const response = await first.get('/api/manage/export.' + format);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-disposition'), /^attachment; filename="subscriptions\.(csv|json)"$/);
    const content = await response.text();
    assert.doesNotMatch(content, /csrf|telegram|planSession|PRIVATE/i);
    snapshots.push({ format, content });
  }
  const stored = JSON.parse(await readFile(path.join(importDirectory, 'subscriptions.json'), 'utf8'));
  assert.deepEqual(JSON.parse(snapshots[1].content), stored);
  assert.equal(stored.records[0].updatedAt, updated.updatedAt);
  await first.close();
  const second = await open(t, { directory, importDirectory });
  assert.equal((await second.get('/api/manage', { Cookie: first.Cookie })).status, 403);
  assert.equal((await second.state()).records.length, 2);
  for (const snapshot of snapshots) {
    const [before] = (await second.state()).records;
    assert.equal(before.source, 'import');
    assert.equal(before.editable, true);
    await second.post('remove', revision(before));
    assert.deepEqual(await commit(second, snapshot), { added: 1, updated: 0, unchanged: 1 });
    const after = (await second.state()).records.find(row => row.owner === before.owner);
    assert.notEqual(after.id, before.id);
    assert.deepEqual([after.kind, after.date, after.status], [before.kind, before.date, before.status]);
    assert.deepEqual(await commit(second, snapshot), { added: 0, updated: 0, unchanged: 2 });
  }
  await assert.rejects(readFile(path.join(directory, 'hub-state.json')), { code: 'ENOENT' });
});

test('site exposes only projected Family fields, import exports and public assets, leaving private files and hub jobs untouched', async t => {
  const directory = await temp();
  const privateDirectory = path.join(directory, 'private');
  await mkdir(privateDirectory);
  const checkedAt = new Date().toISOString();
  const hub = JSON.stringify({
    version: 2, jobs: [{ id: 'PRIVATE_JOB', status: 'queued' }], connectors: [{ secretHash: 'PRIVATE_KEY' }],
    accounts: [{ email: 'family@example.com', connectorId: 'PRIVATE_PROFILE',
      family: { status: 'member', role: 'manager', checkedAt, evidence: ['PRIVATE_FAMILY'] },
      subscription: { plan: 'google-ai-plus', status: 'active', checkedAt, evidence: ['PRIVATE_EVIDENCE'] } }],
  });
  const bot = JSON.stringify({
    token: '123:' + 'PRIVATE_TEST_ONLY_'.repeat(2), username: 'test_example_bot', offset: 0,
    chatId: 867531001, code: null, expires: null, enabled: false, lastSent: null, sent: { PRIVATE_LEDGER: 1 },
  });
  const hubFile = path.join(directory, 'hub-state.json');
  const botFile = path.join(privateDirectory, 'telegram-private.json');
  await writeFile(hubFile, hub);
  await writeFile(botFile, bot);
  const { state, get, post, submit, close } = await open(t, { directory });
  const snapshot = await state();
  assert.equal(snapshot.hubStatus, 'connected');
  assert.ok(snapshot.telegram.linked);
  assert.doesNotMatch(JSON.stringify(snapshot), /PRIVATE_|867531001/);
  const [fromHub] = snapshot.records;
  assert.equal(fromHub.owner, 'family@example.com');
  assert.equal(fromHub.editable, false);
  await post('remove', revision(fromHub), 409);
  await post('save', { ...plan, ...revision(fromHub) }, 409);
  await post('save', plan);
  for (const route of ['/api/manage/export.csv', '/api/manage/export.json']) {
    const text = await (await get(route)).text();
    assert.match(text, /web@example\.com/);
    assert.doesNotMatch(text, /family@example\.com|PRIVATE_|867531001|test_example_bot/);
  }
  for (const route of ['/hub-state.json', '/data/hub-state.json', '/private/telegram-private.json', '/data/private/telegram-private.json',
    '/management/subscriptions.json', '/subscriptions.json', '/hub/web-server.mjs', '/api/state', '/api/manage/telegram-private.json',
    '/shared/telegram.mjs', '/examples/hub-state.json', '/app.js', '/connector/poll']) {
    const response = await get(route);
    assert.equal(response.status, 404, route);
    assert.doesNotMatch(await response.text(), /PRIVATE_|867531001|@example\.com/);
  }
  for (const route of ['/api/jobs', '/api/family/schedule']) assert.equal((await submit(route, {})).status, 404);
  for (const route of ['/', '/manage.html', '/manage.js', '/manage.css', '/theme.css', '/shared/domain.js', '/shared/icons.js',
    '/examples/subscriptions.csv', '/examples/subscriptions.json', '/health']) {
    const response = await get(route);
    assert.equal(response.status, 200, route);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.match(response.headers.get('content-security-policy'), /connect-src 'self'/);
    assert.doesNotMatch(await response.text(), /PRIVATE_|867531001|family@example\.com|web@example\.com/);
  }
  await close();
  assert.equal(await readFile(hubFile, 'utf8'), hub);
  assert.equal(await readFile(botFile, 'utf8'), bot);
});
