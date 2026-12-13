import test from 'node:test';
import assert from 'node:assert/strict';
import { familyEmptySlotSummary } from '../extension/lib/domain.js';

const older = '2026-11-23T16:00:00.000Z';
const newer = '2026-11-24T07:00:00.000Z';
const account = (email, count, overrides = {}) => ({ email, connectorId: 'profile-a',
  subscription: { plan: 'google-ai-pro', checkedAt: older },
  family: { status: 'member', role: 'manager', count, pendingCount: 0, checkedAt: older, ...overrides } });

test('Family capacity subtracts both joined members and every pending invitation', () => {
  for (let count = 1; count <= 6; count++) {
    for (let pendingCount = 0; pendingCount <= 6 - count; pendingCount++) {
      assert.deepEqual(familyEmptySlotSummary([account('manager@example.com', count, { pendingCount })]), { slots: 6 - count - pendingCount, managers: 1, unconfigured: 0, unresolved: 0 });
    }
  }
  assert.deepEqual(familyEmptySlotSummary([account('first@example.com', 5, { pendingCount: 1 }), account('second@example.com', 4, { pendingCount: 2 })]),
    { slots: 0, managers: 2, unconfigured: 0, unresolved: 0 });
  assert.deepEqual(familyEmptySlotSummary([account('first@example.com', 4, { pendingCount: 1 })]), { slots: 1, managers: 1, unconfigured: 0, unresolved: 0 });
});

test('same manager email in multiple profiles is counted once from its newest Family observation, not most generous capacity', () => {
  const old = account('Manager@Example.COM', 2);
  const recent = { ...account('manager@example.com', 5, { checkedAt: newer, pendingCount: 1 }), connectorId: 'profile-b' };
  for (const accounts of [[old, recent], [recent, old], [recent, recent]]) {
    assert.deepEqual(familyEmptySlotSummary(accounts), { slots: 0, managers: 1, unconfigured: 0, unresolved: 0 });
  }
});

test('a new member/no-group/unknown-count result cannot be replaced by an older known manager role', () => {
  const old = account('manager@example.com', 3);
  for (const [family, slots, unconfigured] of [[{ role: 'member', count: 4 }, 0, 0], [{ status: 'none', role: 'unknown', count: 0 }, 5, 1]]) {
    assert.deepEqual(familyEmptySlotSummary([old, account('manager@example.com', family.count, { ...family, checkedAt: newer })]),
      { slots, managers: 0, unconfigured, unresolved: 0 });
  }
  for (const family of [{ count: null }, { pendingCount: null }, { status: 'unknown', role: 'unknown', count: null }, { role: 'unknown' }]) {
    assert.deepEqual(familyEmptySlotSummary([old, account('manager@example.com', 3, { ...family, checkedAt: newer })]),
      { slots: null, managers: 0, unconfigured: 0, unresolved: 1 });
  }
});

test('equal-time duplicates must agree on role, member and pending invitation counts rather than choosing a profile', () => {
  const full = account('manager@example.com', 5);
  const invitation = account('manager@example.com', 5, { pendingCount: 1 });
  assert.deepEqual(familyEmptySlotSummary([invitation, invitation]), { slots: 0, managers: 1, unconfigured: 0, unresolved: 0 });
  for (const other of [invitation, account('manager@example.com', 4), account('manager@example.com', 5, { role: 'member' }), account('manager@example.com', null), account('manager@example.com', 5, { pendingCount: null })]) {
    for (const accounts of [[full, other], [other, full]]) assert.deepEqual(familyEmptySlotSummary(accounts), { slots: null, managers: 0, unconfigured: 0, unresolved: 1 });
  }
});

test('unknown, malformed and over-capacity pending invitations are unresolved, never treated as zero or negative slots', () => {
  for (const pendingCount of [undefined, null, '', '1', -1, 6, 1.5, true, NaN, Infinity]) {
    assert.deepEqual(familyEmptySlotSummary([account('manager@example.com', 4, { pendingCount })]), { slots: null, managers: 0, unconfigured: 0, unresolved: 1 });
  }
  for (const [count, pendingCount] of [[6, 1], [5, 2], [2, 5]]) {
    assert.deepEqual(familyEmptySlotSummary([account('manager@example.com', count, { pendingCount })]), { slots: null, managers: 0, unconfigured: 0, unresolved: 1 });
  }
});

test('missing, invalid, out-of-range counts and undated observations never become a fabricated six-slot empty Family', () => {
  for (const count of [undefined, null, '', '5', 0, -1, 7, 2.5, true, NaN, Infinity]) {
    assert.deepEqual(familyEmptySlotSummary([account('manager@example.com', count)]), { slots: null, managers: 0, unconfigured: 0, unresolved: 1 });
  }
  for (const checkedAt of [undefined, null, '', 'not-a-date', 1234]) {
    assert.deepEqual(familyEmptySlotSummary([account('manager@example.com', 5, { checkedAt })]), { slots: null, managers: 0, unconfigured: 0, unresolved: 1 });
  }
  assert.deepEqual(familyEmptySlotSummary([]), { slots: null, managers: 0, unconfigured: 0, unresolved: 0 });
});

test('known full groups and known non-managers show zero, while a partially known total reports uncounted emails separately', () => {
  assert.deepEqual(familyEmptySlotSummary([account('full@example.com', 6)]), { slots: 0, managers: 1, unconfigured: 0, unresolved: 0 });
  assert.deepEqual(familyEmptySlotSummary([account('member@example.com', 4, { role: 'member' })]), { slots: 0, managers: 0, unconfigured: 0, unresolved: 0 });
  assert.deepEqual(familyEmptySlotSummary([account('known@example.com', 5), account('unread@example.com', null), account('unknown@example.com', 4, { role: 'unknown' })]),
    { slots: 1, managers: 1, unconfigured: 0, unresolved: 2 });
});

test('removed accounts and invalid addresses are excluded; Gmail dot/plus aliases are not incorrectly merged', () => {
  assert.deepEqual(familyEmptySlotSummary([{ ...account('removed@example.com', 1), removedAt: newer }, account('not-an-email', 1),
    account('test.name@gmail.com', 5), account('testname@gmail.com', 4), account('test.name+ai@gmail.com', 3)]),
  { slots: 6, managers: 3, unconfigured: 0, unresolved: 0 });
});

test('statistics use saved Family observations without changing record data, errors, timestamps, sessions or ordering', () => {
  const accounts = [account('known@example.com', 5, { pendingCount: 1 }), account('full@example.com', 6)];
  accounts[0].errors = { family: 'Last attempt failed; preserve the known observation.' };
  accounts[0].session = 'signed-out';
  const original = structuredClone(accounts);
  assert.deepEqual(familyEmptySlotSummary(accounts), { slots: 0, managers: 2, unconfigured: 0, unresolved: 0 });
  assert.deepEqual(accounts, original);
});

test('confirmed no-group accounts contribute five slots each without inventing a manager or a one-person group', () => {
  for (const count of [0, null, undefined]) for (const pendingCount of [0, null, undefined]) {
    const records = [account('unconfigured@example.com', count, { status: 'none', role: 'unknown', pendingCount })];
    const original = structuredClone(records);
    assert.deepEqual(familyEmptySlotSummary(records), { slots: 5, managers: 0, unconfigured: 1, unresolved: 0 });
    assert.deepEqual(records, original);
  }
  const empty = account('empty@example.com', 0, { status: 'none', role: 'unknown' });
  assert.deepEqual(familyEmptySlotSummary([empty, account('another@example.com', 0, { status: 'none', role: 'unknown' }), account('manager@example.com', 4, { pendingCount: 1 })]),
    { slots: 11, managers: 1, unconfigured: 2, unresolved: 0 });
});

test('no-group capacity is deduplicated across profiles and only the newest Family state contributes', () => {
  const empty = account('Empty@Example.COM', 0, { status: 'none', role: 'unknown' });
  const latest = { ...account('empty@example.com', 0, { status: 'none', role: 'unknown', checkedAt: newer }), connectorId: 'profile-b' };
  for (const records of [[empty, latest], [latest, empty], [latest, latest]]) {
    assert.deepEqual(familyEmptySlotSummary(records), { slots: 5, managers: 0, unconfigured: 1, unresolved: 0 });
  }
  for (const [family, slots, managers, unresolved] of [
    [{ status: 'member', role: 'manager', count: 4, pendingCount: 1 }, 1, 1, 0],
    [{ status: 'member', role: 'manager', count: 6, pendingCount: 0 }, 0, 1, 0],
    [{ status: 'member', role: 'member', count: 4, pendingCount: 0 }, 0, 0, 0],
    [{ status: 'unknown', role: 'unknown', count: null, pendingCount: null }, null, 0, 1],
  ]) {
    assert.deepEqual(familyEmptySlotSummary([empty, account('empty@example.com', family.count, { ...family, checkedAt: newer })]),
      { slots, managers, unconfigured: 0, unresolved });
  }
});

test('same-time no-group observations must agree on absence and never override a member, manager or unresolved state', () => {
  const empty = account('empty@example.com', 0, { status: 'none', role: 'unknown' });
  const duplicate = account('empty@example.com', null, { status: 'none', role: 'unknown', pendingCount: null });
  assert.deepEqual(familyEmptySlotSummary([empty, duplicate]), { slots: 5, managers: 0, unconfigured: 1, unresolved: 0 });
  for (const other of [account(empty.email, 4), account(empty.email, 4, { role: 'member' }), account(empty.email, null, { status: 'unknown', role: 'unknown' })]) {
    for (const records of [[empty, other], [other, empty]]) {
      assert.deepEqual(familyEmptySlotSummary(records), { slots: null, managers: 0, unconfigured: 0, unresolved: 1 });
    }
  }
});

test('undated, contradictory or removed no-group data cannot create potential slots', () => {
  const empty = account('empty@example.com', 0, { status: 'none', role: 'unknown' });
  for (const changes of [{ checkedAt: null }, { checkedAt: 'not-a-date' }, { count: 1 }, { count: '0' }, { pendingCount: 1 }, { pendingCount: '0' }, { role: 'manager' }, { role: 'member' }]) {
    assert.deepEqual(familyEmptySlotSummary([{ ...empty, family: { ...empty.family, ...changes } }]), { slots: null, managers: 0, unconfigured: 0, unresolved: 1 });
  }
  assert.deepEqual(familyEmptySlotSummary([{ ...empty, removedAt: newer }]), { slots: null, managers: 0, unconfigured: 0, unresolved: 0 });
});

test('no-plan accounts contribute zero slots for both unconfigured and already managed groups', () => {
  for (const family of [{ status: 'none', role: 'unknown', count: 0 }, { status: 'member', role: 'manager', count: 2 },
    { status: 'unknown', role: 'unknown', count: null }]) {
    const record = { ...account('free@example.com', family.count, family), subscription: { plan: 'none', status: 'none', checkedAt: newer } };
    const before = structuredClone(record);
    assert.deepEqual(familyEmptySlotSummary([record]), { slots: 0, managers: 0, unconfigured: 0, unresolved: 0 });
    assert.deepEqual(record, before);
  }
});

test('unread or undated plans never create five slots, while named One/AI plans allow the same Family rules', () => {
  const empty = account('empty@example.com', 0, { status: 'none', role: 'unknown' });
  for (const subscription of [undefined, {}, { plan: 'unknown', checkedAt: newer }, { plan: 'google-ai-pro' },
    { plan: 'google-ai-pro', checkedAt: 'invalid' }, { plan: 'not-a-plan', checkedAt: newer }, { plan: 'google-ai-pro', status: 'none', checkedAt: newer }]) {
    assert.deepEqual(familyEmptySlotSummary([{ ...empty, subscription }]), { slots: null, managers: 0, unconfigured: 0, unresolved: 1 });
  }
  for (const plan of ['google-ai-plus', 'google-ai-pro', 'google-ai-ultra', 'google-one-other']) {
    assert.deepEqual(familyEmptySlotSummary([{ ...empty, subscription: { plan, checkedAt: newer } }]), { slots: 5, managers: 0, unconfigured: 1, unresolved: 0 });
  }
});

test('newest plan is checked independently of Family dates and prevents stale cross-profile capacity after plan loss', () => {
  const paid = account('same@example.com', 0, { status: 'none', role: 'unknown', checkedAt: newer });
  const free = { ...account('same@example.com', 3), connectorId: 'profile-b', subscription: { plan: 'none', checkedAt: newer } };
  for (const records of [[paid, free], [free, paid]]) {
    assert.deepEqual(familyEmptySlotSummary(records), { slots: 0, managers: 0, unconfigured: 0, unresolved: 0 });
  }
  const recovered = { ...free, subscription: { plan: 'google-ai-pro', checkedAt: '2026-11-25T00:00:00.000Z' } };
  assert.deepEqual(familyEmptySlotSummary([paid, recovered]), { slots: 5, managers: 0, unconfigured: 1, unresolved: 0 });
  const unread = { ...free, subscription: { plan: 'unknown', checkedAt: newer } };
  assert.deepEqual(familyEmptySlotSummary([paid, unread]), { slots: null, managers: 0, unconfigured: 0, unresolved: 1 });
});

test('same-time contradictory plans cannot choose the generous profile, while duplicate no-plan observations are known zero', () => {
  const empty = account('same@example.com', 0, { status: 'none', role: 'unknown' });
  for (const plan of ['none', 'unknown', 'google-ai-ultra']) {
    const other = { ...empty, subscription: { plan, checkedAt: older } };
    assert.deepEqual(familyEmptySlotSummary([empty, other]), { slots: null, managers: 0, unconfigured: 0, unresolved: 1 });
  }
  const free = { ...empty, subscription: { plan: 'none', checkedAt: older } };
  assert.deepEqual(familyEmptySlotSummary([free, free]), { slots: 0, managers: 0, unconfigured: 0, unresolved: 0 });
});