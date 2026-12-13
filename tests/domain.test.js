import test from 'node:test';
import assert from 'node:assert/strict';
import { applyMutation, createAccount, emptyState, exportCsv, familyData, normalizeEmail, pageKind, accountUrl, parseBackup, subscriptionData, subscriptionChange, subscriptionChangeLabel } from '../extension/lib/domain.js';

const NOW = '2026-11-23T12:00:00.000Z';

test('normalizes email but keeps plus and dot aliases distinct', () => {
  assert.equal(normalizeEmail('  Test.Name+AI@Gmail.COM '), 'test.name+ai@gmail.com');
  assert.throws(() => normalizeEmail('not-an-email'));
  assert.throws(() => normalizeEmail('https://hello@gmail.com'));
  assert.notEqual(normalizeEmail('test.name@gmail.com'), normalizeEmail('testname@gmail.com'));
});

test('limits collection to exact supported HTTPS pages', () => {
  assert.equal(pageKind('https://one.google.com/u/0/home'), 'subscription');
  assert.equal(pageKind('https://myaccount.google.com/u/1/family/details'), 'family');
  assert.equal(pageKind('https://families.google.com/families'), 'family');
  for (const url of ['https://mail.google.com/mail/u/0/', 'http://one.google.com/', 'https://one.google.com.evil.test/', 'https://one.google.com:1234/', 'https://myaccount.google.com/payments-and-subscriptions', 'https://myaccount.google.com/family-not-real', 'https://user@one.google.com/', 'chrome://extensions']) assert.equal(pageKind(url), null, url);
});

test('builds safe entry URLs with email hints, no fixed /u/N assumption', () => {
  const url = new URL(accountUrl('test+ai@gmail.com', 'family'));
  assert.equal(url.origin, 'https://myaccount.google.com');
  assert.equal(url.searchParams.get('authuser'), 'test+ai@gmail.com');
  assert.equal(url.pathname, '/family/details');
});

test('adds bulk emails, deduplicates, reports invalid entries without inventing status', () => {
  const original = emptyState();
  const { state, summary } = applyMutation(original, { type: 'ADD_EMAILS', text: 'A@gmail.com; a@gmail.com\nb@gmail.com, invalid' }, NOW);
  assert.equal(original.accounts.length, 0);
  assert.equal(state.accounts.length, 2);
  assert.equal(state.accounts[0].subscription.plan, 'unknown');
  assert.equal(state.accounts[0].family.count, null);
  assert.match(summary, /1 email trùng/);
  assert.match(summary, /1 email không hợp lệ/);
});

test('notes-only edit does not refresh subscription or family verification timestamps', () => {
  const account = createAccount('a@gmail.com', NOW);
  const { state } = applyMutation({ version: 1, accounts: [account] }, { type: 'EDIT_ACCOUNT', id: account.id, notes: 'A note' }, '2026-11-24T12:00:00.000Z');
  assert.equal(state.accounts[0].subscription.checkedAt, null);
  assert.equal(state.accounts[0].family.checkedAt, null);
  assert.equal(state.accounts[0].notes, 'A note');
});

test('explicit manual update affects only the confirmed section', () => {
  const account = createAccount('a@gmail.com', NOW);
  const { state } = applyMutation({ version: 1, accounts: [account] }, { type: 'EDIT_ACCOUNT', id: account.id, subscription: { plan: 'google-ai-pro', status: 'trial' } }, NOW);
  assert.equal(state.accounts[0].subscription.plan, 'google-ai-pro');
  assert.equal(state.accounts[0].subscription.provenance, 'manual');
  assert.equal(state.accounts[0].subscription.checkedAt, NOW);
  assert.equal(state.accounts[0].family.checkedAt, null);
});

test('family unknown counts are null, not zero; enforces roles, limits and consistency', () => {
  assert.equal(familyData({}).count, null);
  assert.equal(familyData({ status: 'member', role: 'manager', count: '5', pendingCount: '1' }).count, 5);
  for (const data of [{ status: 'member', count: 7 }, { status: 'member', count: '2.5' }, { status: 'member', count: true }, { status: 'member', count: '0x2' }, { status: 'none', count: 2 }, { status: 'unknown', role: 'manager' }, { status: 'member', count: 0 }, { status: 'member', count: 6, pendingCount: 1 }]) assert.throws(() => familyData(data));
});

test('rejects contradictory plan / status values', () => {
  assert.throws(() => subscriptionData({ plan: 'none', status: 'active' }));
  assert.throws(() => subscriptionData({ plan: 'google-ai-pro', status: 'none' }));
  assert.throws(() => subscriptionData({ plan: 'none', status: 'none', source: 'family' }));
  assert.throws(() => subscriptionData({ plan: '<script>' }));
});

test('storage quota and no-plan detection metadata are validated and remain compatible with old records', () => {
  assert.equal(subscriptionData({ plan: 'google-ai-pro' }).storageTotalGb, null);
  assert.equal(subscriptionData({ plan: 'none', status: 'none', storageTotalGb: 15, noPlanReason: 'free-15gb-layout' }).noPlanReason, 'free-15gb-layout');
  for (const value of ['15', 0, -1, Infinity, NaN, true, 1000001]) assert.throws(() => subscriptionData({ storageTotalGb: value }));
  assert.throws(() => subscriptionData({ plan: 'google-ai-pro', noPlanReason: 'free-15gb-layout', storageTotalGb: 15 }));
  assert.throws(() => subscriptionData({ plan: 'none', status: 'none', noPlanReason: 'free-15gb-layout', storageTotalGb: 100 }));
});

test('plan loss is a transition of a previously observed plan, not invented for a newly discovered free account', () => {
  const free = subscriptionData({ plan: 'none', status: 'none' });
  const previous = subscriptionData({ plan: 'google-ai-pro', checkedAt: NOW });
  const observed = '2026-11-24T12:00:00.000Z';
  const change = subscriptionChange(previous, free, observed);
  assert.deepEqual(change, { fromPlan: 'google-ai-pro', toPlan: 'none', observedAt: observed, previousCheckedAt: NOW });
  assert.match(subscriptionChangeLabel({ subscription: free, lastSubscriptionChange: change }), /Mất gói.*Google AI Pro/);
  assert.equal(subscriptionChange(subscriptionData(), free, observed), null);
  assert.equal(subscriptionChange(free, free, observed), null);
  assert.equal(subscriptionChangeLabel({ subscription: free }), '');
  assert.equal(subscriptionChangeLabel({ subscription: previous, lastSubscriptionChange: change }), '');
});

test('CSV exports free quota and recorded plan-loss time without replacing Google billing dates', () => {
  const account = createAccount('a@gmail.com', NOW);
  account.subscription = subscriptionData({ plan: 'none', status: 'none', storageTotalGb: 15, noPlanReason: 'free-15gb-layout', checkedAt: NOW });
  account.lastSubscriptionChange = { fromPlan: 'google-ai-pro', toPlan: 'none', observedAt: NOW, previousCheckedAt: '2026-11-22T12:00:00.000Z' };
  const csv = exportCsv([account]);
  assert.ok(csv.includes('Tổng dung lượng (GB)'));
  assert.ok(csv.includes('Mất gói đã ghi nhận'));
  assert.ok(csv.includes('"15"'));
  assert.equal(account.subscription.dateLabel, '');
});

test('page review requires confirmation and preserves evidence without source query tokens', () => {
  const account = createAccount('a@gmail.com', NOW);
  const state = { version: 1, accounts: [account] };
  const command = { type: 'SAVE_REVIEW', id: account.id, kind: 'subscription', data: { plan: 'google-ai-pro' }, pageUrl: 'https://one.google.com/u/5/?secret=token', evidence: ['Your plan Google AI Pro'] };
  assert.throws(() => applyMutation(state, command, NOW), /xác nhận/);
  const saved = applyMutation(state, { ...command, confirmed: true }, NOW).state.accounts[0];
  assert.equal(saved.subscription.pageUrl, 'https://one.google.com/');
  assert.equal(saved.subscription.provenance, 'page-reviewed');
  assert.equal(saved.family.checkedAt, null);
});

test('backup import validates version, duplicate addresses and fields', () => {
  const account = createAccount('a@gmail.com', NOW);
  assert.equal(parseBackup({ version: 1, accounts: [account] }).accounts[0].email, account.email);
  assert.throws(() => parseBackup({ version: 2, accounts: [] }));
  assert.throws(() => parseBackup({ version: 1, accounts: [account, account] }));
  assert.throws(() => parseBackup({ version: 1, accounts: [{ ...account, family: { status: 'member', count: -1 } }] }));
});

test('backup restore merges without overwriting existing records or trusting imported IDs', () => {
  const account = createAccount('a@gmail.com', NOW);
  const incoming = createAccount('b@gmail.com', NOW);
  incoming.id = account.id;
  const { state } = applyMutation({ version: 1, accounts: [account] }, { type: 'IMPORT_BACKUP', backup: { version: 1, accounts: [{ ...account, id: crypto.randomUUID(), notes: 'Overwrite?' }, incoming] } }, NOW);
  assert.equal(state.accounts.length, 2);
  assert.equal(state.accounts[0].notes, '');
  assert.notEqual(state.accounts[1].id, account.id);
});

test('CSV uses UTF-8 BOM, escapes quotes, preserves multiline notes and blocks formula injection', () => {
  const account = createAccount('a@gmail.com', NOW);
  account.label = '=HYPERLINK("bad")'; account.notes = ' \t+SUM(1,1)\nNext line';
  const csv = exportCsv([account]);
  assert.equal(csv[0], '\uFEFF');
  assert.ok(csv.includes('"\'=HYPERLINK(""bad"")"'));
  assert.ok(csv.includes('"\' \t+SUM(1,1)\nNext line"'));
});

test('deletion removes local record only and unknown command is rejected', () => {
  const account = createAccount('a@gmail.com', NOW);
  const state = { version: 1, accounts: [account] };
  assert.equal(applyMutation(state, { type: 'DELETE_ACCOUNT', id: account.id }).state.accounts.length, 0);
  assert.throws(() => applyMutation(state, { type: 'UNKNOWN', id: account.id }));
});