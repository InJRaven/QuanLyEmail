import test from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { PLAN_DATE_EXPRESSION } from '../extension/lib/domain.js';
import { inspectPaymentsPage, isPaymentsPage, readOwnerPayments } from '../extension/lib/payments.js';

const owner = 'manager@example.com';
const list = 'https://payments.google.com/gp/w/u/0/home/subscriptionsandservices';
const account = 'Tài khoản Google: Name (' + owner + '), Gói thành viên của Google';
const pro = 'Google AI Pro (5 TB) (Google One)';
const youtube = 'YouTube Premium';

function read({ url = list, accounts = [account], rows = [pro, youtube], selected, active = 'Đã chọn xem các gói đăng ký đang hoạt động',
  script = inspectPaymentsPage, args = [owner, PLAN_DATE_EXPRESSION] } = {}) {
  const element = (innerText, attributes = {}) => ({
    innerText, getClientRects: () => [{}], closest: () => null, getAttribute: key => attributes[key] ?? null,
  });
  const main = {
    ...element('Gói thuê bao và dịch vụ'),
    querySelectorAll(selector) {
      if (selector === '[role="tab"]') return [element('Đang hoạt động', { 'aria-label': active, 'aria-selected': selected })];
      if (selector.includes('listitem')) return rows.map(text => element(text + '\nWallet •••• 4823\nQuản lý'));
      return [];
    },
  };
  const document = {
    readyState: 'complete',
    querySelectorAll(selector) {
      if (selector.includes('Google Account')) return accounts.map(label => element('', { 'aria-label': label }));
      if (selector.startsWith('main')) return [main];
      return [];
    },
  };
  // Like Chrome's injected function, this has no access to module scope.
  const context = { URL, location: new URL(url), document, args, getComputedStyle: () => ({ visibility: 'visible', opacity: '1' }) };
  return structuredClone(runInNewContext('(' + script.toString() + ')(...args)', context));
}

test('Payments only accepts the subscriptions list, including after a redirect between tabs.get and injection', () => {
  assert.ok(isPaymentsPage(list));
  assert.ok(isPaymentsPage(list.replace('/u/0', '') + '?authuser=manager%40example.com'));
  for (const url of [list.replace('https:', 'http:'), list.replace('google.com', 'google.com.test'), list.replace('payments.', 'name@payments.'),
    list + '/extra', ...['accountdetail', 'paymentmethods', 'activity', 'settings'].map(page => list.replace('subscriptionsandservices', page))]) {
    assert.equal(isPaymentsPage(url), false);
    assert.deepEqual(read({ url }), { error: 'unavailable' });
  }
});

test('verified active Google Payments cards expose neither method information nor past transaction dates', () => {
  const result = read({ rows: [pro + '\nGiao dịch\n11 thg 4, 2026', youtube + '\nThanh toán mới nhất của bạn là vào 15 thg 11, 2026',
    'Unknown product\nNext payment: December 22, 2026'] });
  assert.deepEqual(result, { verified: true, incomplete: false, items: [
    { product: 'google-ai-pro', status: 'active', dates: [] }, { product: 'youtube-premium', status: 'active', dates: [] },
  ] });
  assert.deepEqual(read({ rows: ['Google One (200 GB)', 'YouTube Premium Lite', 'YouTube Music Premium (Family plan)'],
    accounts: ['Google Account: Name (' + owner + ')'], selected: 'true', active: '' }).items.map(item => item.product),
    ['google-one-other', 'youtube-premium-lite', 'youtube-music-premium']);
});

test('wrong or missing identity, duplicate products and a non-active list never return any product data', () => {
  const other = 'Google Account: Someone (other@example.com)';
  for (const accounts of [[], [other], [other, account], [account.replace('manager', 'man***')]]) {
    assert.equal(read({ accounts, url: list + '?authuser=' + owner }).error, 'identity');
  }
  assert.deepEqual(read({ rows: [pro, pro] }), { error: 'ambiguous' });
  assert.deepEqual(read({ rows: [pro + '\n' + youtube] }), { error: 'ambiguous' });
  assert.deepEqual(read({ selected: 'false' }), { waiting: true });
  assert.deepEqual(read({ active: 'Đã chọn xem các gói đăng ký đã hủy' }), { waiting: true });
});

test('owner reader waits for stable, independent plan dates and always cleans the temporary tab', async t => {
  const previous = globalThis.chrome;
  t.after(() => { if (previous === undefined) delete globalThis.chrome; else globalThis.chrome = previous; });
  let url = list;
  let calls = 0;
  let pending = true;
  const closed = [];
  const paths = [];
  globalThis.chrome = {
    tabs: { get: async id => {
      if (pending) { pending = false; return { id, url: 'about:blank', pendingUrl: list, status: 'complete' }; }
      return { id, url, status: 'complete' };
    } },
    scripting: { executeScript: async ({ target, func, args }) => {
      assert.deepEqual(target, { tabId: 15, frameIds: [0] });
      const rows = ++calls === 1 ? [pro] : [pro + '\nNgày hết hạn\n20 thg 12, 2026', youtube + '\nNext payment: January 5, 2027'];
      return [{ frameId: 0, documentId: calls < 3 ? 'old' : 'new', result: read({ rows, script: func, args }) }];
    } },
  };
  const run = () => readOwnerPayments(owner, {
    backgroundPage: async path => { paths.push(path); return { id: 15 }; },
    closeWorkTab: async id => { closed.push(id); },
  });
  assert.deepEqual(await run(), { detectedEmail: owner, incomplete: false, items: [
    { product: 'google-ai-pro', status: 'active', milestone: { kind: 'expiry', date: '2026-12-20' } },
    { product: 'youtube-premium', status: 'active', milestone: { kind: 'payment', date: '2027-01-05' } },
  ] });
  assert.equal(new URL(paths[0]).searchParams.get('authuser'), owner);
  assert.equal(calls, 4);
  url = 'https://accounts.google.com/signin';
  assert.deepEqual(await run(), { error: 'signin' });
  url = list;
  chrome.scripting.executeScript = async () => { throw new Error('Secret account metadata'); };
  assert.deepEqual(await run(), { error: 'unavailable' });
  assert.deepEqual(closed, [15, 15, 15]);
});
