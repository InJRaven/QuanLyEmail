import test from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { mkdtemp, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { HubStore } from '../hub/store.mjs';
import { createHub } from '../hub/server.mjs';
import { readyHealth } from './support.js';
import { PLAN_DATE_EXPRESSION, subscriptionMilestone } from '../extension/lib/domain.js';
import { analyzeSnapshot } from '../extension/lib/analyzer.js';
import { collectOwnerPlans, isOwnerPlansPage } from '../extension/lib/owner-plans.js';

const email = 'owner@example.com';
const url = 'https://myaccount.google.com/subscriptions';
const pro = 'Google One\nGoogle AI Pro (5 TB)\nGia hạn vào: 18 thg 6, 2028';
const youtube = 'YouTube Premium\nĐăng ký gia đình\nGia hạn vào 21 thg 2, 2028';

test('dates preserve Google semantics, require a full calendar date and handle split labels', () => {
  for (const [label, kind, date] of [
    ['Gia hạn vào: 18 thg 6, 2028', 'renewal', '2028-06-18'],
    ['Gia hạn vào 21 thg 2, 2028', 'renewal', '2028-02-21'],
    ['Hết hạn vào ngày 18 tháng 6 năm 2028', 'expiry', '2028-06-18'],
    ['Ngày hết hạn\n08/04/2028', 'expiry', '2028-04-08'],
    ['Ngày thanh toán tiếp theo: 09/03/2028', 'payment', '2028-03-09'],
    ['Gói dùng thử kết thúc vào ngày 29 thg 2, 2028', 'trial', '2028-02-29'],
    ['Renews on June 18, 2028', 'renewal', '2028-06-18'],
    ['Trial ends on 29 Feb 2028', 'trial', '2028-02-29'],
    ['Access until December 20, 2026', 'expiry', '2026-12-20'],
    ['Next billing date: 2028-06-18', 'payment', '2028-06-18'],
  ]) {
    const result = subscriptionMilestone(label);
    assert.equal(result?.kind, kind, label);
    assert.equal(result?.date, date, label);
    assert.equal(subscriptionMilestone(result.label)?.date, date);
  }
  for (const text of ['Giao dịch\n18 thg 6, 2028', 'Thanh toán mới nhất của bạn là vào 18 thg 6, 2028',
    'Là thành viên kể từ 18 tháng 6, 2028', 'Gia hạn vào 29 thg 2, 2027', 'Ngày hết hạn 31/04/2026',
    'Đã thanh toán vào 11/12/2026', 'Không tự động gia hạn vào 12/12/2026', 'You were charged on May 5, 2028',
    'Gia hạn vào 12 thg 3', 'Ưu đãi hết hạn vào ngày 31/12/2026', 'Credit card expires on January 1, 2028',
    'Next payment 05/06/2028', 'Renews on June 1, 2028\nRenews on May 1, 2028']) assert.equal(subscriptionMilestone(text), null, text);
  const snapshot = text => analyzeSnapshot({ url: 'https://one.google.com/', text: 'Gói hiện tại\nGoogle AI Pro\n' + text, identity: { email } });
  assert.equal(snapshot('Hết hạn vào\n22 thg 3, 2028').data.dateLabel, 'Hết hạn vào 22 thg 3, 2028');
  assert.equal(snapshot('Nâng cấp\nGoogle AI Ultra\nHết hạn vào ngày 11/02/2027').data.dateLabel, '');
  assert.equal(snapshot('YouTube Premium\nGia hạn vào ngày 11/02/2027').data.dateLabel, '');
});

function snapshot({ address = url, identities = [email], cards = [pro, youtube], managed = 'Do Google quản lý' } = {}) {
  const node = (innerText, index, label = '') => ({ innerText, getAttribute: key => key === 'aria-label' ? label : '',
    index, compareDocumentPosition: other => other.index > index ? 4 : 2, getClientRects: () => [{}], closest: () => null });
  const main = {
    ...node('', 0),
    querySelectorAll(selector) {
      if (selector.includes('a[href]')) return [...cards.map((text, i) => node(text, i + 1)),
        node('Google One Google AI Pro Đã hết hạn vào 05/01/2025', 51), node('YouTube Premium', 52)];
      return [node(managed, 0), node('Không hoạt động', 50)];
    },
  };
  const document = { readyState: 'complete', querySelectorAll(selector) {
    if (selector.includes('Google Account')) return identities.map(value => node('', 0, 'Tài khoản Google: Test (' + value + '), Gói thành viên của Google'));
    return selector.startsWith('main') ? [main] : [];
  } };
  return structuredClone(runInNewContext('(' + collectOwnerPlans.toString() + ')(email,pattern)', {
    location: new URL(address), URL, Node: { DOCUMENT_POSITION_FOLLOWING: 4 }, document, email, pattern: PLAN_DATE_EXPRESSION,
    getComputedStyle: () => ({ visibility: 'visible', opacity: '1' }),
  }));
}

test('only current managed cards for a single matching email can supply a product or date', () => {
  assert.equal(isOwnerPlansPage('https://myaccount.google.com/u/3/subscriptions?authuser=test'), true);
  const result = snapshot();
  assert.equal(result.items[0].storageTotalGb, 5120);
  assert.deepEqual(result.items.map(item => [item.product, item.familyPlan, item.dates]), [
    ['google-ai-pro', false, ['Gia hạn vào: 18 thg 6, 2028']], ['youtube-premium', true, ['Gia hạn vào 21 thg 2, 2028']],
  ]);
  for (const address of [url + '/other', url.replace('https:', 'http:'), url.replace('myaccount.', 'user@myaccount.'),
    url.replace('google.com', 'google.com.invalid'), url.replace('subscriptions', 'payments-and-subscriptions')]) {
    assert.equal(isOwnerPlansPage(address), false);
    assert.equal(snapshot({ address }).error, 'unavailable');
  }
  for (const identities of [['another@example.com'], [], [email, 'another@example.com']]) {
    assert.equal(snapshot({ identities, address: url + '?authuser=' + email }).error, 'identity');
  }
  assert.equal(snapshot({ cards: [pro, pro] }).error, 'ambiguous');
  assert.deepEqual(snapshot({ cards: [pro, pro, youtube] }).items.map(row => row.product), ['youtube-premium']);
  assert.equal(snapshot({ cards: ['Google One Google AI Pro Đã hết hạn vào 05/01/2025'] }).items.length, 0);
  assert.equal(snapshot({ managed: 'Unrecognized' }).waiting, true);
});

const directory = () => mkdtemp(path.join(os.tmpdir(), 'gmail-center-owner-'));
const family = { detectedEmail: email, data: { status: 'member', role: 'manager', count: 1, pendingCount: 0 } };
const product = 'youtube-premium';
const reading = { detectedEmail: email, items: [{ product, source: 'subscriptions', status: 'active', familyPlan: true,
  milestone: { kind: 'renewal', date: '2028-02-21', id: 'PRIVATE' }, notes: 'PRIVATE' }], evidence: 'PRIVATE' };
async function connector(store) {
  const { id, secret } = await store.pair({ code: store.createPairing({ name: 'Test' }).code, instanceId: crypto.randomUUID() });
  return async (payments, group = family) => {
    await store.enqueue({ connectorId: id, kind: 'sync', email });
    const { job } = await store.poll(id, secret, { health: { ...readyHealth(), paymentsRead: true } });
    const report = input => store.report(id, secret, { jobId: job.id, ...input });
    try {
      await report({ discovered: [{ email }], result: { email, family: group } });
      await report({ result: { email, payments } });
    } finally {
      await report({ status: 'done' });
      await store.releaseExecution(id, secret, { jobId: job.id, cleaned: true });
    }
  };
}

test('manager verification, date validation and privacy apply to connector updates and failures', async () => {
  const store = await new HubStore(await directory()).initialize();
  const sync = await connector(store);
  await sync(reading);
  const original = store.publicState().accounts[0].payments;
  assert.equal(original.items[0].milestone.date, '2028-02-21');
  assert.ok(!JSON.stringify(original).includes('PRIVATE'));
  await assert.rejects(sync({ ...reading, detectedEmail: 'wrong@example.com' }), /không khớp/);
  await assert.rejects(sync({ ...reading, items: [...reading.items, ...reading.items] }), /trùng/);
  await assert.rejects(sync({ ...reading, items: [{ ...reading.items[0], milestone: { kind: 'payment', date: '2027-02-29' } }] }), /ngày/);
  await sync({ error: 'PRIVATE' });
  assert.deepEqual(store.publicState().accounts[0].payments, original);
  assert.ok(store.publicState().accounts[0].errors.payments);
  assert.ok(!(await readFile(store.file, 'utf8')).includes('PRIVATE'));
  await assert.rejects(sync(reading, { ...family, data: { ...family.data, role: 'member' } }), /chủ nhóm/);
  await assert.rejects(store.setOwnerPlanDate({ id: store.state.accounts[0].id, product, previous: null, kind: 'expiry', date: '2027-01-01' }), /chủ nhóm/);
});

test('owner notes survive restarts and sync across profiles, use CSRF and never schedule member removal', async t => {
  const hub = await createHub({ port: 0, directory: await directory(), inventoryProvider: async () => [] });
  t.after(() => hub.close());
  const sync = await connector(hub.store);
  await sync(reading);
  const syncElsewhere = await connector(hub.store);
  await syncElsewhere(reading);
  const page = await fetch(hub.origin);
  const Cookie = page.headers.get('set-cookie').split(';')[0];
  const get = () => fetch(hub.origin + '/api/state', { headers: { Cookie } }).then(response => response.json());
  const { csrf, accounts, capabilities } = await get();
  assert.equal(capabilities.ownerPlans, true);
  const manual = { kind: 'expiry', date: '2024-01-18' };
  const post = (changes, token = csrf) => fetch(hub.origin + '/api/family/plan-date', { method: 'POST',
    headers: { Cookie, Origin: hub.origin, 'Content-Type': 'application/json', 'X-Hub-CSRF': token },
    body: JSON.stringify({ id: accounts[0].id, product, previous: null, ...manual, ...changes }) });
  assert.equal((await post({}, 'bad')).status, 403);
  for (const bad of [{ product: '__proto__' }, { kind: 'transaction' }, { date: '2025-02-29' }, { date: '2027-01-01T00:00:00Z' },
    { product: 'google-ai-pro' }]) assert.equal((await post(bad)).status, 400);
  assert.equal((await post({})).status, 200);
  assert.equal((await post({ date: '2026-02-01' })).status, 400);
  await sync(reading);
  for (const row of (await get()).accounts) {
    assert.deepEqual(row.planDates[product], manual);
    assert.equal(row.payments.items[0].milestone.kind, 'renewal');
  }
  assert.deepEqual(await hub.store.queueDueRemovals(), []);
  assert.ok(hub.store.state.jobs.every(job => job.kind === 'sync'));
  const copy = await new HubStore(hub.store.directory).initialize();
  assert.deepEqual(copy.publicState().accounts[0].planDates[product], manual);
  assert.equal((await post({ date: null, previous: manual })).status, 200);
  assert.ok((await get()).accounts.every(row => !row.planDates));
});
