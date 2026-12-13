import test from 'node:test';
import assert from 'node:assert/strict';
import { CONNECTOR_VERSION, familyRoleHint, maskEmailAddresses, subscriptionOverview, subscriptionData } from '../extension/lib/domain.js';

test('email masking preserves five leading and four trailing characters and the domain in the requested format', () => {
  for (const [value, expected] of [
    ['hongnguyen2000@gmail.com', 'hongn***2000@gmail.com'],
    ['abcdefghij@example.com', 'abcde***ghij@example.com'],
    ['pro.account@example.com', 'pro.a***ount@example.com'],
    ['NAME+long.tag@company.example', 'NAME+***.tag@company.example'],
  ]) {
    assert.equal(maskEmailAddresses(value), expected);
    assert.notEqual(expected, value);
  }
});

test('short local parts reduce visible characters without overlap or exposing the full original address', () => {
  for (const [local, masked] of [['a', '***'], ['ab', '***'], ['abc', 'a***c'], ['abcd', 'a***d'],
    ['abcde', 'ab***de'], ['abcdefghi', 'ab***hi'], ['NAME+tag', 'NA***ag'], ['a.b-c_d', 'a.***_d']]) {
    const email = `${local}@sub.example.vn`;
    assert.equal(maskEmailAddresses(email), `${masked}@sub.example.vn`);
    assert.ok(!maskEmailAddresses(email).includes(email));
  }
});

test('table privacy also masks multiple emails embedded in errors and profile labels without changing input data', () => {
  const account = { email: 'first@example.com', profile: 'Chrome · first@example.com (Profile 39)',
    error: 'Trang trả về second@example.org nhưng cần first@example.com.' };
  const original = structuredClone(account);
  assert.equal(maskEmailAddresses(account.profile), 'Chrome · fi***st@example.com (Profile 39)');
  assert.equal(maskEmailAddresses(account.error), 'Trang trả về se***nd@example.org nhưng cần fi***st@example.com.');
  assert.deepEqual(account, original);
  for (const value of [undefined, null, {}, 12]) assert.equal(maskEmailAddresses(value), '');
  assert.equal(maskEmailAddresses('Vai trò: Người quản lý gia đình · 6/6 người'), 'Vai trò: Người quản lý gia đình · 6/6 người');
});

test('table overview shows only the observed plan and total quota, never unknown billing or benefit source metadata', () => {
  const subscription = subscriptionData({ plan: 'google-ai-pro', storageTotalGb: 5120 });
  const original = structuredClone(subscription);
  assert.deepEqual(subscriptionOverview(subscription), { planLabel: 'Google AI Pro', planClass: 'badge-violet', storageLabel: '5120 GB' });
  assert.deepEqual(subscription, original);
  assert.equal(subscription.status, 'unknown');
  assert.equal(subscription.source, 'unknown');
});

test('free accounts do not duplicate no-plan status and keep the actual total storage quota', () => {
  assert.deepEqual(subscriptionOverview(subscriptionData({ plan: 'none', status: 'none', storageTotalGb: 15, noPlanReason: 'free-15gb-layout' })), {
    planLabel: 'Không có gói', planClass: 'badge-red', storageLabel: '15 GB',
  });
  assert.equal(subscriptionOverview(subscriptionData({ plan: 'none', status: 'none' })).storageLabel, 'Chưa đọc được');
});

test('unknown plan and quota remain explicit, never guessed from each other or defaulted to free', () => {
  assert.deepEqual(subscriptionOverview(), { planLabel: 'Chưa đọc được gói', planClass: 'badge-neutral', storageLabel: 'Chưa đọc được' });
  assert.equal(subscriptionOverview({ plan: 'unknown', storageTotalGb: 5120 }).planLabel, 'Chưa đọc được gói');
  for (const storageTotalGb of [undefined, null, 0, -1, '5120', Infinity, NaN, true]) {
    assert.equal(subscriptionOverview({ plan: 'google-ai-pro', storageTotalGb }).storageLabel, 'Chưa đọc được');
  }
});

test('every supported plan retains its label, while renewal/source/date details are preserved outside the overview', () => {
  for (const [plan, planLabel] of [['google-ai-plus', 'Google AI Plus'], ['google-ai-pro', 'Google AI Pro'], ['google-ai-ultra', 'Google AI Ultra'], ['google-one-other', 'Google One (gói khác)']]) {
    const subscription = subscriptionData({ plan, status: 'cancelled-renewal', source: 'family', dateLabel: 'Quyền lợi đến 31/12/2026', storageTotalGb: 200 });
    assert.equal(subscriptionOverview(subscription).planLabel, planLabel);
    assert.deepEqual(Object.keys(subscriptionOverview(subscription)), ['planLabel', 'planClass', 'storageLabel']);
    assert.equal(subscription.status, 'cancelled-renewal');
    assert.equal(subscription.source, 'family');
    assert.equal(subscription.dateLabel, 'Quyền lợi đến 31/12/2026');
  }
});

test('unknown family roles distinguish an old connector, a saved old result and a current unmatched result', () => {
  const account = { family: { status: 'member', role: 'unknown', evidence: [] } };
  assert.match(familyRoleHint(account, { health: { version: '2.4.0' } }), /v2\.4\.0.*cần tải lại/);
  assert.match(familyRoleHint(account, { health: { version: CONNECTOR_VERSION } }), /lần đọc cũ.*đồng bộ lại/);
  const current = { family: { ...account.family, evidence: [`Bộ đọc Family v${CONNECTOR_VERSION}: tên không khớp.`] } };
  assert.match(familyRoleHint(current, { health: { version: CONNECTOR_VERSION } }), /xem Chi tiết/);
  assert.equal(familyRoleHint({ family: { status: 'member', role: 'manager' } }), '');
  assert.equal(familyRoleHint({ family: { status: 'member', role: 'manager', evidence: ['Tên tài khoản không khớp từ báo cáo cũ.'] } }), '', 'A known manager must never render an unmatched-account hint.');
  assert.equal(familyRoleHint({ family: { status: 'none', role: 'unknown' } }), '');
  assert.equal(familyRoleHint({}), '');
});