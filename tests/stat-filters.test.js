import test from 'node:test';
import assert from 'node:assert/strict';
import { familyEmptySlotSummary, familyData, filterAccountsByStatus, needsAccountSync, subscriptionData } from '../extension/lib/domain.js';

const older = '2026-11-23T16:00:00.000Z';
const newer = '2026-11-24T07:00:00.000Z';
const account = (id, overrides = {}) => ({ id, email: `${id}@example.com`, connectorId: 'work', session: 'verified', errors: {},
  subscription: subscriptionData({ plan: 'google-ai-pro', checkedAt: older }),
  family: familyData({ status: 'member', role: 'manager', count: 4, pendingCount: 1, checkedAt: older }), ...overrides });
const ids = records => records.map(record => record.id);

test('statistical and existing status filters share observed plan, error and Family rules without changing records', () => {
  const records = [account('pro'), account('free', { subscription: subscriptionData({ plan: 'none', status: 'none', checkedAt: older }) }),
    account('lost', { subscription: subscriptionData({ plan: 'none', status: 'none', checkedAt: older }), lastSubscriptionChange: { fromPlan: 'google-ai-pro', toPlan: 'none' } }),
    account('unread', { subscription: subscriptionData(), family: familyData(), session: 'candidate' }),
    account('error', { errors: { family: 'Verify Google identity.' } }),
    account('no-group', { family: familyData({ status: 'none', checkedAt: older }) })];
  const original = structuredClone(records);
  assert.deepEqual(ids(filterAccountsByStatus(records, 'ai')), ['pro', 'error', 'no-group']);
  assert.deepEqual(ids(filterAccountsByStatus(records, 'errors')), ids(records.filter(needsAccountSync)));
  assert.deepEqual(ids(filterAccountsByStatus(records, 'none')), ['free', 'lost']);
  assert.deepEqual(ids(filterAccountsByStatus(records, 'lost')), ['lost']);
  assert.deepEqual(ids(filterAccountsByStatus(records, 'family')), ['pro', 'free', 'lost', 'error']);
  assert.deepEqual(filterAccountsByStatus(records, 'all'), records);
  assert.deepEqual(filterAccountsByStatus(records, 'unsupported-filter'), []);
  assert.deepEqual(records, original);
});

test('managed-profile filter includes offline paired sources but not disconnected sources, while all emails retain separate profile rows', () => {
  const records = [account('work'), account('home', { connectorId: 'home', email: 'work@example.com' }), account('disconnected', { connectorId: 'revoked' }),
    { ...account('removed'), removedAt: newer }];
  const connectors = [{ id: 'work', online: true }, { id: 'home', online: false }];
  assert.deepEqual(ids(filterAccountsByStatus(records, 'managed-profiles', connectors)), ['work', 'home']);
  assert.deepEqual(ids(filterAccountsByStatus(records, 'all')), ['work', 'home', 'disconnected']);
  assert.deepEqual(filterAccountsByStatus(records, 'managed-profiles', []), []);
});

test('lost-plan statistic counts recorded paid-to-none sessions, not first-time free, unknown or recovered subscriptions', () => {
  const loss = { fromPlan: 'google-ai-pro', toPlan: 'none', observedAt: newer, previousCheckedAt: older };
  const free = subscriptionData({ plan: 'none', status: 'none', checkedAt: newer });
  const records = [
    account('lost', { subscription: free, lastSubscriptionChange: loss }),
    account('lost-other-profile', { email: 'lost@example.com', connectorId: 'home', subscription: free, lastSubscriptionChange: loss }),
    account('free-from-start', { subscription: free }),
    account('unread', { subscription: subscriptionData(), lastSubscriptionChange: loss }),
    account('recovered', { lastSubscriptionChange: loss }),
    account('changed-tier', { lastSubscriptionChange: { fromPlan: 'google-ai-ultra', toPlan: 'google-ai-pro' } }),
    account('no-prior-plan', { subscription: free, lastSubscriptionChange: { fromPlan: 'none', toPlan: 'none' } }),
    { ...account('removed', { subscription: free, lastSubscriptionChange: loss }), removedAt: newer },
  ];
  const original = structuredClone(records);
  assert.deepEqual(ids(filterAccountsByStatus(records, 'lost')), ['lost', 'lost-other-profile']);
  assert.equal(filterAccountsByStatus(records, 'lost').length, 2, 'Count sessions per profile rather than deduplicating email addresses.');
  assert.deepEqual(records, original);
});

test('lost-plan statistic and filtered sessions follow recovery, new loss and removal without changing unrelated filters', () => {
  const records = [account('changing'), account('free', { subscription: subscriptionData({ plan: 'none', status: 'none', checkedAt: older }) })];
  assert.equal(filterAccountsByStatus(records, 'lost').length, 0);
  records[0].subscription = subscriptionData({ plan: 'none', status: 'none', checkedAt: newer });
  records[0].lastSubscriptionChange = { fromPlan: 'google-ai-pro', toPlan: 'none', observedAt: newer };
  assert.deepEqual(ids(filterAccountsByStatus(records, 'lost')), ['changing']);
  assert.deepEqual(ids(filterAccountsByStatus(records, 'none')), ['changing', 'free']);
  records[0].subscription = subscriptionData({ plan: 'google-ai-pro', checkedAt: newer });
  assert.equal(filterAccountsByStatus(records, 'lost').length, 0);
  assert.deepEqual(ids(filterAccountsByStatus(records, 'ai')), ['changing']);
});

test('Family slot filter returns only newest unique manager source rows that contribute positive capacity', () => {
  const old = account('stale', { email: 'MANAGER@example.com' });
  const recent = account('current', { email: 'manager@example.com', connectorId: 'home', family: familyData({ status: 'member', role: 'manager', count: 3, pendingCount: 1, checkedAt: newer }) });
  const full = account('full', { family: familyData({ status: 'member', role: 'manager', count: 5, pendingCount: 1, checkedAt: newer }) });
  const member = account('member', { family: familyData({ status: 'member', role: 'member', count: 3, pendingCount: 1, checkedAt: newer }) });
  const unknown = account('unknown', { family: familyData({ status: 'member', role: 'manager', count: 4, pendingCount: null, checkedAt: newer }) });
  const records = [old, recent, full, member, unknown, account('other')];
  const original = structuredClone(records);
  const filtered = filterAccountsByStatus(records, 'family-slots');
  assert.deepEqual(ids(filtered), ['current', 'other']);
  assert.equal(filtered[0], recent, 'The row must retain its original identity, profile and event-handler data.');
  const total = filtered.reduce((sum, record) => sum + 6 - record.family.count - record.family.pendingCount, 0);
  assert.equal(total, familyEmptySlotSummary(records).slots);
  assert.equal(total, 3, 'Two emails may account for more than two free slots.');
  assert.deepEqual(records, original);
});

test('latest full, unknown and non-manager results cannot be rescued by a stale positive-capacity manager row', () => {
  const old = account('old', { email: 'manager@example.com' });
  for (const family of [familyData({ status: 'member', role: 'manager', count: 4, pendingCount: 2, checkedAt: newer }),
    familyData({ status: 'member', role: 'manager', count: null, pendingCount: 0, checkedAt: newer }),
    familyData({ status: 'member', role: 'manager', count: 4, pendingCount: null, checkedAt: newer }),
    familyData({ status: 'member', role: 'member', count: 4, pendingCount: 0, checkedAt: newer })]) {
    assert.deepEqual(filterAccountsByStatus([old, account('new', { email: old.email, family })], 'family-slots'), []);
  }
});

test('same-time Family observations agree before selecting one deterministic source, and conflicts stay excluded', () => {
  const first = account('a', { email: 'manager@example.com' });
  const second = account('b', { email: first.email, connectorId: 'home' });
  for (const records of [[first, second], [second, first]]) assert.deepEqual(ids(filterAccountsByStatus(records, 'family-slots')), ['a']);
  const conflict = account('c', { email: first.email, family: familyData({ status: 'member', role: 'manager', count: 4, pendingCount: 2, checkedAt: older }) });
  assert.deepEqual(filterAccountsByStatus([first, conflict], 'family-slots'), []);
  assert.deepEqual(filterAccountsByStatus([account('undated', { family: { status: 'member', role: 'manager', count: 4, pendingCount: 1 } })], 'family-slots'), []);
});

test('deleted slot records stay excluded, and Gmail aliases are not merged or masked in filtered identities', () => {
  const records = [account('dot', { email: 'test.name@gmail.com' }), account('plain', { email: 'testname@gmail.com' }),
    account('alias', { email: 'test.name+ai@gmail.com' }), { ...account('removed'), removedAt: newer }];
  assert.deepEqual(ids(filterAccountsByStatus(records, 'family-slots')), ['dot', 'plain', 'alias']);
  assert.equal(filterAccountsByStatus(records, 'family-slots')[2].email, 'test.name+ai@gmail.com');
});

test('slot filter includes each newest confirmed no-group email once alongside managers with free slots', () => {
  const old = account('stale', { email: 'Empty@example.com' });
  const recent = account('new-empty', { email: 'empty@example.com', connectorId: 'home', family: familyData({ status: 'none', count: 0, pendingCount: 0, checkedAt: newer }) });
  const manager = account('manager');
  const records = [old, recent, manager];
  const original = structuredClone(records);
  const filtered = filterAccountsByStatus(records, 'family-slots');
  assert.deepEqual(ids(filtered), ['new-empty', 'manager']);
  assert.equal(filtered[0], recent);
  assert.equal(filtered[0].family.role, 'unknown', 'No group must not be relabelled manager.');
  assert.equal(filtered[0].family.count, 0);
  assert.equal(familyEmptySlotSummary(records).slots, 6);
  assert.deepEqual(filterAccountsByStatus(records, 'family-slots').filter(record => record.connectorId === 'work'), [manager], 'Narrowing a profile cannot resurrect the old group.');
  assert.deepEqual(records, original);
});

test('no-group slot filtering is deterministic, rejects tied conflicts and never rescues an old unconfigured state', () => {
  const first = account('a', { email: 'empty@example.com', family: familyData({ status: 'none', checkedAt: older }) });
  const second = account('b', { email: first.email, connectorId: 'home', family: familyData({ status: 'none', count: 0, pendingCount: 0, checkedAt: older }) });
  for (const records of [[first, second], [second, first]]) assert.deepEqual(ids(filterAccountsByStatus(records, 'family-slots')), ['a']);
  for (const family of [familyData({ status: 'member', role: 'member', count: 4, checkedAt: older }),
    familyData({ status: 'member', role: 'manager', count: 4, pendingCount: 1, checkedAt: older }), familyData({ checkedAt: older })]) {
    assert.deepEqual(filterAccountsByStatus([first, account('conflict', { email: first.email, family })], 'family-slots'), []);
  }
  for (const family of [familyData({ status: 'member', role: 'member', count: 4, checkedAt: newer }),
    familyData({ status: 'member', role: 'manager', count: 4, pendingCount: 2, checkedAt: newer }), familyData({ checkedAt: newer })]) {
    assert.deepEqual(filterAccountsByStatus([first, account('current', { email: first.email, family })], 'family-slots'), []);
  }
  assert.deepEqual(filterAccountsByStatus([{ ...first, removedAt: newer }], 'family-slots'), []);
  assert.deepEqual(filterAccountsByStatus([account('undated', { family: familyData({ status: 'none' }) })], 'family-slots'), []);
});

test('slot filter never returns no-plan or unknown-plan sessions even when Family has capacity', () => {
  const records = ['none', 'member'].flatMap(status => ['none', 'unknown', 'google-ai-pro'].map(plan => account(`${status}-${plan}`, {
    subscription: subscriptionData({ plan, status: plan === 'none' ? 'none' : 'unknown', checkedAt: newer }),
    family: status === 'none' ? familyData({ status, count: 0, pendingCount: 0, checkedAt: newer })
      : familyData({ status, role: 'manager', count: 4, pendingCount: 1, checkedAt: newer }),
  })));
  assert.deepEqual(ids(filterAccountsByStatus(records, 'family-slots')), ['none-google-ai-pro', 'member-google-ai-pro']);
  assert.equal(familyEmptySlotSummary(records).slots, 6);
  const olderPaid = account('old-paid', { email: 'same@example.com' });
  const newerFree = account('new-free', { email: olderPaid.email, subscription: subscriptionData({ plan: 'none', status: 'none', checkedAt: newer }) });
  assert.deepEqual(filterAccountsByStatus([olderPaid, newerFree], 'family-slots'), []);
});

test('latest Family filter source is never a no-plan row even if another profile has a newer paid observation', () => {
  const olderFamily = account('paid', { email: 'same@example.com', subscription: subscriptionData({ plan: 'google-ai-pro', checkedAt: newer }) });
  const latestFamily = account('free', { email: olderFamily.email, family: familyData({ status: 'none', checkedAt: newer }),
    subscription: subscriptionData({ plan: 'none', status: 'none', checkedAt: older }) });
  assert.deepEqual(filterAccountsByStatus([olderFamily, latestFamily], 'family-slots'), [], 'Do not show a free row or use an older Family observation to force eligibility.');
  assert.equal(familyEmptySlotSummary([olderFamily, latestFamily]).slots, null);
});