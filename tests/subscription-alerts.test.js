import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createFamilySource, familyRecords } from '../hub/family-source.mjs';
import { SubscriptionAlerts, reminderBucket } from '../hub/subscription-alerts.mjs';

const owner = 'primaryowner@example.org';
const product = 'google-ai-pro';
const now = new Date('2028-02-28T01:00:00Z');
const date = '2028-02-29';
const directory = () => mkdtemp(path.join(os.tmpdir(), 'gmail-center-alerts-'));
const alerts = async () => new SubscriptionAlerts(await directory()).initialize();
const feed = (service, records, at = now, hubStatus = 'connected') => service.feed({ records, hubStatus }, new Date(at));
const row = (extra = {}) => ({
  owner, product, source: 'google', id: 'plan-a', status: 'active', kind: 'renewal', date, stale: false, ...extra,
});
const manager = (extra = {}) => ({
  email: owner, connectorId: 'newer', session: 'verified', errors: {},
  family: { checkedAt: now.toISOString(), status: 'member', role: 'manager' },
  subscription: { plan: product, status: 'active', checkedAt: now.toISOString(), dateLabel: 'Hết hạn vào 12 thg 6, 2028' },
  payments: { checkedAt: now.toISOString(), items: [{ product, status: 'active', milestone: { date, kind: 'renewal' } }] },
  ...extra,
});

test('reminders start at 08:00 Vietnam time and use stable 7, 3, 1, today and past buckets across leap day', async () => {
  assert.deepEqual([8, 7, 6, 4, 3, 2, 1, 0, -1, -50].map(reminderBucket), [null, 7, 7, 7, 3, 3, 1, 0, 'past', 'past']);
  const service = await alerts();
  const check = at => feed(service, [row()], at);
  assert.equal((await check('2028-02-21T01:00:00Z')).notifications.length, 0);
  assert.equal((await check('2028-02-22T00:59:59.999Z')).notifications.length, 0);
  const seven = (await check('2028-02-22T01:00:00Z')).notifications;
  assert.equal(seven.length, 1);
  assert.match(seven[0].text, /còn 7 ngày/);
  const late = (await check('2028-02-25T16:59:59Z')).notifications;
  assert.equal(late[0].id, seven[0].id);
  assert.match(late[0].text, /còn 4 ngày/);
  const three = (await check('2028-02-26T01:00:00Z')).notifications[0];
  assert.match(three.text, /còn 3 ngày/);
  const one = (await check('2028-02-28T16:59:59Z')).notifications[0];
  assert.match(one.text, /còn 1 ngày/);
  const midnight = await check('2028-02-28T17:00:00Z');
  assert.equal(midnight.notifications.length, 0);
  assert.match(midnight.summary[0], /29\/02\/2028 \(VN\)/);
  assert.match(midnight.summary[0], /hôm nay/);
  const today = (await check('2028-02-29T01:00:00Z')).notifications[0];
  assert.match(today.text, /hôm nay/);
  const past = (await check('2028-03-01T01:00:00Z')).notifications[0];
  assert.match(past.text, /đã qua 1 ngày/);
  assert.equal((await check('2028-03-07T01:00:00Z')).notifications[0].id, past.id);
  assert.equal(new Set([seven[0].id, three.id, one.id, today.id, past.id]).size, 5);
});

test('past renewal and payment milestones never imply expiry, and expired or undated plans have no deadline reminders', async () => {
  const service = await alerts();
  const records = [
    row(), row({ id: 'second', product: 'youtube-premium', kind: 'payment' }),
    row({ id: 'ended', product: 'google-ai-plus', status: 'expired', kind: 'expiry' }),
    row({ id: 'unknown', product: 'youtube-music-premium', status: 'unknown', date: null, kind: null }),
  ];
  const { notifications, summary } = await feed(service, records, '2028-03-01T01:00:00Z');
  assert.equal(notifications.length, 2);
  const text = notifications.map(note => note.text).join('\n');
  assert.match(text, /Gia hạn 29\/02\/2028/);
  assert.match(text, /Thanh toán tiếp theo 29\/02\/2028/);
  assert.doesNotMatch(text, /hết hạn|mất quyền|đã hủy/i);
  assert.match(summary[0], /Chưa có ngày/);
  assert.match(summary[0], /Đã hết hạn/);
});

test('primary dates and manual expiry dates stay distinct, and a second copy of the same deadline yields only one reminder', async () => {
  const state = { version: 2, accounts: [manager()], ownerPlanDates: { [owner]: { [product]: { date, kind: 'expiry' } } } };
  const projected = familyRecords(state, now);
  const google = projected.find(item => item.source === 'google');
  const manual = projected.find(item => item.source === 'manual');
  assert.deepEqual([google.kind, google.date, google.status], ['renewal', date, 'active']);
  assert.deepEqual([manual.kind, manual.date, manual.status], ['expiry', date, 'unknown']);
  assert.notEqual(google.id, manual.id);
  assert.ok(projected.every(item => !item.editable && !item.stale));
  const service = await alerts();
  const imported = row({ id: 'copy', source: 'import' });
  const { notifications } = await feed(service, [{ ...google, stale: true }, manual, imported]);
  assert.equal(notifications.length, 2);
  assert.ok(notifications.some(note => /Nhập tay Family/.test(note.text) && /Hết hạn/.test(note.text)));
  assert.ok(notifications.some(note => /Sổ quản lý/.test(note.text) && /Gia hạn/.test(note.text)));
  assert.ok(notifications.every(note => !note.text.includes('Cần đồng bộ lại')));
  const fallback = familyRecords({ version: 2, accounts: [manager({ payments: null })] }, now);
  assert.equal(fallback[0].date, '2028-06-12');
  assert.equal(fallback[0].kind, 'expiry');
});

test('only current managers from visible profiles survive projection, including a conflicting profile at an equal timestamp', () => {
  const current = manager();
  const older = manager({
    connectorId: 'old', family: { ...current.family, checkedAt: '2028-02-27T00:00:00Z' },
    subscription: null, payments: { checkedAt: now.toISOString(), items: [{ product: 'youtube-premium', status: 'active' }] },
  });
  const ignored = [
    manager({ email: 'removed@example.org', removedAt: now.toISOString() }),
    manager({ email: 'profile@example.org', connectorId: 'hidden-profile' }),
    manager({ email: 'member@example.org', family: { ...current.family, role: 'member' } }),
    manager({ email: 'no-date@example.org', family: { ...current.family, checkedAt: null } }),
    manager({ email: 'invalid-email' }),
  ];
  const read = accounts => familyRecords({ version: 2, accounts: [...accounts, ...ignored], removedProfiles: [{ connectorId: 'hidden-profile' }] }, now);
  for (const accounts of [[older, current], [current, older]]) {
    assert.deepEqual(read(accounts).map(item => [item.owner, item.product]), [[owner, product]]);
  }
  for (const checkedAt of [current.family.checkedAt, '2028-02-28T02:00:00Z']) {
    const conflict = manager({ connectorId: 'other', family: { ...current.family, checkedAt, role: 'member' } });
    assert.deepEqual(read([conflict, current]), []);
    assert.deepEqual(read([current, conflict]), []);
  }
});

test('a fresh milestone does not hide stale status from the other subscription source', () => {
  const current = manager();
  const read = account => familyRecords({ version: 2, accounts: [account] }, now)[0];
  const old = new Date(+now - 72 * 3600000).toISOString();
  const oneDate = manager({
    subscription: { ...current.subscription, status: 'unknown' },
    payments: { ...current.payments, items: [{ product, status: 'active', milestone: null }] },
  });
  assert.equal(read(oneDate).date, '2028-06-12');
  assert.equal(read(oneDate).stale, false);
  assert.equal(read({ ...oneDate, errors: { payments: 'failed' } }).stale, true);
  assert.equal(read({ ...oneDate, payments: { ...oneDate.payments, checkedAt: old } }).stale, true);
  const paymentDate = manager({
    payments: { ...current.payments, items: [{ ...current.payments.items[0], status: 'unknown' }] },
  });
  assert.equal(read(paymentDate).date, date);
  assert.equal(read(paymentDate).stale, false);
  assert.equal(read({ ...paymentDate, errors: { subscription: 'failed' } }).stale, true);
  assert.equal(read({ ...paymentDate, subscription: { ...paymentDate.subscription, checkedAt: old } }).stale, true);
});

test('explicit paid-plan loss notifies the same owner and product without fabricating a date or reporting disappearance as expiry', async () => {
  const service = await alerts();
  const project = account => familyRecords({ version: 2, accounts: [account] }, now);
  const current = manager({ payments: null });
  const baseline = project(current);
  assert.deepEqual((await feed(service, baseline)).notifications, []);
  const free = manager({
    subscription: { plan: 'none', status: 'none', checkedAt: now.toISOString() }, payments: null,
  });
  assert.deepEqual(project(free), []);
  const transition = { fromPlan: product, toPlan: 'none', observedAt: now.toISOString() };
  const records = project({ ...free, lastSubscriptionChange: transition });
  assert.equal(records.length, 1);
  assert.equal(records[0].id, baseline[0].id);
  assert.equal(records[0].product, product);
  assert.equal(records[0].status, 'none');
  assert.equal(records[0].date, null);
  assert.equal(records[0].kind, null);
  const { notifications } = await feed(service, records);
  assert.equal(notifications.length, 1);
  assert.match(notifications[0].text, /Google AI Pro/);
  assert.match(notifications[0].text, /không còn ghi nhận gói/i);
  assert.doesNotMatch(notifications[0].text, /hết hạn|28\/02\/2028|12\/06\/2028/i);
  assert.deepEqual(project({ ...free, lastSubscriptionChange: { ...transition, fromPlan: 'unsupported' } }), []);
  assert.deepEqual(project({ ...free, lastSubscriptionChange: { ...transition, toPlan: 'google-ai-plus' } }), []);
});

test('Family source is read-only, rejects broken state and never passes connector secrets to the web or bot', async () => {
  const dir = await directory();
  const source = createFamilySource(dir);
  const file = path.join(dir, 'hub-state.json');
  assert.deepEqual(await source(now), { records: [], hubStatus: 'empty' });
  await writeFile(file, '{');
  assert.deepEqual(await source(now), { records: [], hubStatus: 'error' });
  const data = JSON.stringify({ version: 2, accounts: [manager({ message: 'PRIVATE', errors: { payments: 'PRIVATE' } })],
    connectors: [{ secretHash: 'PRIVATE' }], familyMemberships: [{ memberEmail: 'child@example.org' }] });
  await writeFile(file, data);
  const result = await source(now);
  assert.equal(result.hubStatus, 'connected');
  assert.equal(result.records[0].stale, true);
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE|child@example.org|connectorId|secretHash/);
  const messages = await (await alerts()).feed(result, now);
  assert.doesNotMatch(JSON.stringify(messages), /PRIVATE|primaryowner@example.org|child@example.org/);
  assert.match(messages.notifications[0].text, /Cần đồng bộ lại/);
  assert.equal(await readFile(file, 'utf8'), data);
  for (const extra of [{ session: 'signed-out' }, { presentInLastDiscovery: false }, { errors: { family: 'PRIVATE' } }]) {
    assert.equal(familyRecords({ version: 2, accounts: [manager(extra)] }, now)[0].stale, true);
  }
  assert.equal(familyRecords({ version: 2, accounts: [manager()] }, new Date(+now + 48 * 3600000 + 1))[0].stale, true);
});

test('change events persist across restarts and Family read errors without raw addresses, extra alerts or observation-time noise', async () => {
  const dir = await directory();
  let service = await new SubscriptionAlerts(dir).initialize();
  const baseline = row({ id: 'private-record-key', date: '2028-07-13' });
  assert.deepEqual((await feed(service, [baseline])).notifications, []);
  assert.deepEqual((await feed(service, [{ ...baseline, updatedAt: '2028-02-28T02:00:00Z' }])).notifications, []);
  const expired = { ...baseline, status: 'expired', kind: 'expiry' };
  const first = (await feed(service, [expired])).notifications;
  assert.equal(first.length, 1);
  assert.match(first[0].text, /Đã hết hạn/);
  const unavailable = await feed(service, [], now, 'error');
  assert.match(unavailable.summary[0], /Chưa đọc được dữ liệu Family/);
  assert.equal(unavailable.notifications.length, 0);
  const json = await readFile(path.join(dir, 'subscription-events.json'), 'utf8');
  assert.doesNotMatch(json, /primaryowner|example\.org|google-ai-pro|private-record-key|2028-07-13|expired/);
  service = await new SubscriptionAlerts(dir).initialize();
  const replay = await feed(service, [expired], +now + 30000);
  assert.equal(replay.notifications[0].id, first[0].id);
  assert.deepEqual((await feed(service, [expired], +now + 86400000)).notifications, []);
  const restored = (await feed(service, [baseline], +now + 86400001)).notifications;
  assert.equal(restored.length, 1);
  assert.notEqual(restored[0].id, first[0].id);
  const dateChange = (await feed(service, [{ ...baseline, date: '2028-09-07' }], +now + 86400002)).notifications;
  assert.equal(dateChange.length, 1);
  assert.notEqual(dateChange[0].id, restored[0].id);
  assert.match(dateChange[0].text, /07\/09\/2028/);
});

test('summary pages are bounded and mask even short owner addresses', async () => {
  const records = Array.from({ length: 100 }, (_, i) => row({ id: 'item' + i, owner: 'owner' + i + '@example.org' }));
  records.push(row({ id: 'short', owner: 'a@invalid.org' }));
  const { summary, notifications } = await feed(await alerts(), records);
  assert.ok(summary.length > 1);
  assert.ok(summary.every(text => text.length <= 3500));
  assert.equal(notifications.length, records.length);
  assert.doesNotMatch(JSON.stringify({ summary, notifications }), /owner\d+@example\.org|a@invalid\.org/);
  assert.equal((summary.join('\n').match(/Google AI Pro/g) || []).length, records.length);
});
