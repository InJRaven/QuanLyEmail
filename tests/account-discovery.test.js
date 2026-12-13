import test from 'node:test';
import assert from 'node:assert/strict';
import { collectAccountChooser } from '../extension/lib/collector.js';

function chooserSnapshot({ href = 'https://accounts.google.com/AccountChooser', rows = [], labels = [], bodyText = '', busy = false, form = false, iframe = false } = {}) {
  const previous = { location: globalThis.location, document: globalThis.document, getComputedStyle: globalThis.getComputedStyle };
  const node = (text, options = {}) => ({
    innerText: text, children: [], parentElement: null,
    getAttribute: name => options[name] || null,
    getClientRects: () => options.hidden ? [] : [{}],
    closest: selector => selector.includes('input, textarea') ? options.form ? {} : null
      : selector === '[aria-hidden="true"]' ? options.ariaHidden ? {} : null
        : options.structured ? {} : null,
  });
  const structured = rows.map(({ text, ...options }) => node(text, options));
  const plain = labels.map(({ text, parentText, ...options }) => {
    const label = node(text, options);
    if (parentText) label.parentElement = node(parentText, options);
    return label;
  });
  try {
    globalThis.location = new URL(href);
    globalThis.getComputedStyle = () => ({ visibility: 'visible' });
    globalThis.document = {
      readyState: 'complete', body: { innerText: bodyText || [...structured, ...plain].map(value => value.innerText).join('\n') },
      querySelectorAll: selector => selector === 'div, span, p' ? plain : structured,
      querySelector: selector => selector === '[aria-busy="true"]' ? busy ? {} : null : selector === 'iframe' ? iframe ? {} : null : form ? {} : null,
    };
    return collectAccountChooser();
  } finally {
    for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete globalThis[key]; else globalThis[key] = value; }
  }
}

test('modern chooser and account-menu plain cards yield all visible emails, not just the primary header account', () => {
  for (const href of ['https://accounts.google.com/AccountChooser', 'https://accounts.google.com/SignOutOptions?hl=vi']) {
    const result = chooserSnapshot({ href, labels: [
      { text: 'primary@example.com', parentText: 'NanLux primary@example.com Pro' },
      { text: 'second@example.com', parentText: 'Second account second@example.com' },
      { text: 'third@work.example', parentText: 'Work account third@work.example' },
    ] });
    assert.deepEqual(result.accounts.map(account => account.email), ['primary@example.com', 'second@example.com', 'third@work.example']);
    assert.equal(result.complete, true);
  }
});

test('button, option and attribute rows are deduplicated and any signed-out reading remains signed out', () => {
  const result = chooserSnapshot({ rows: [
    { text: 'A a@example.com', 'data-identifier': 'a@example.com' },
    { text: 'A a@example.com Đã đăng xuất' }, { text: 'B b@example.com' },
  ], labels: [{ text: 'a@example.com', parentText: 'a@example.com' }] });
  assert.deepEqual(result.accounts, [{ email: 'a@example.com', signedOut: true }, { email: 'b@example.com', signedOut: false }]);
});

test('hidden, sign-in form, body prose and URL-only addresses are never discovered as account rows', () => {
  const result = chooserSnapshot({ href: 'https://accounts.google.com/AccountChooser?authuser=url@example.com',
    rows: [{ text: 'Hidden hidden@example.com', hidden: true }, { text: 'Form form@example.com', form: true }],
    labels: [{ text: 'Support: help@example.com' }, { text: 'form@example.com', form: true }, { text: 'hidden@example.com', ariaHidden: true }],
    bodyText: 'Arbitrary support@example.com text is not an account card.' });
  assert.deepEqual(result.accounts, []);
  assert.equal(result.complete, false);
});

test('ambiguous/mismatching rows and busy/show-more lists cannot be marked as complete', () => {
  const ambiguous = chooserSnapshot({ rows: [{ text: 'A a@example.com b@example.com' }, { text: 'A a@example.com', 'data-email': 'different@example.com' }] });
  assert.deepEqual(ambiguous.accounts, []);
  assert.equal(ambiguous.rejectedRows, 2);
  for (const extra of [{ bodyText: 'Xem thêm' }, { bodyText: 'Show more' }, { busy: true }]) {
    assert.equal(chooserSnapshot({ rows: [{ text: 'A a@example.com' }], ...extra }).complete, false);
  }
});

test('same collector cannot read account lists from Gmail, Google search, arbitrary accounts endpoints or challenge pages', () => {
  for (const href of ['https://mail.google.com/', 'https://www.google.com/', 'https://accounts.google.com/ListAccounts', 'https://accounts.google.com.evil.test/SignOutOptions', 'http://accounts.google.com/AccountChooser']) {
    assert.equal(chooserSnapshot({ href, labels: [{ text: 'a@example.com' }] }).state, 'unsupported', href);
  }
  assert.equal(chooserSnapshot({ href: 'https://accounts.google.com/v3/signin/challenge/pwd', labels: [{ text: 'a@example.com' }] }).state, 'signin-required');
});

test('more than 100 displayed accounts is explicitly incomplete, not silently treated as the entire profile', () => {
  const result = chooserSnapshot({ rows: Array.from({ length: 101 }, (_, index) => ({ text: `User ${index} a${index}@example.com` })) });
  assert.equal(result.accounts.length, 100);
  assert.equal(result.complete, false);
});

test('an iframe menu wrapper is distinguished from a genuinely empty account list', () => {
  assert.equal(chooserSnapshot({ iframe: true }).state, 'frame-container');
  assert.equal(chooserSnapshot({ iframe: true }).complete, false);
  assert.equal(chooserSnapshot().state, 'empty');
});

test('ogs account-widget frames are supported but app launcher or unrelated ogs paths are not', () => {
  const result = chooserSnapshot({ href: 'https://ogs.google.com/u/0/widget/account?origin=https%3A%2F%2Fwww.google.com', labels: [{ text: 'a@example.com' }, { text: 'b@example.com' }] });
  assert.equal(result.accounts.length, 2);
  assert.equal(result.source, 'account-widget');
  for (const href of ['https://ogs.google.com/u/0/widget/app', 'https://ogs.google.com/other', 'http://ogs.google.com/u/0/widget/account']) assert.equal(chooserSnapshot({ href }).state, 'unsupported');
});

function inlineSnapshot({ label = 'Tài khoản Google', hidden = false, anchored = false, actionLabels = [], dialog = true } = {}) {
  const old = { location: globalThis.location, document: globalThis.document, getComputedStyle: globalThis.getComputedStyle };
  const make = (text, attributes = {}, visible = true) => ({ innerText: text, children: [], parentElement: null,
    getAttribute: name => attributes[name] || null, getClientRects: () => visible ? [{}] : [], closest: () => null });
  const scope = make('Account A a@example.com Account B b@example.com', { 'aria-label': label }, !hidden);
  const labels = ['a@example.com', 'b@example.com'].map(text => { const node = make(text); node.parentElement = scope; return node; });
  const actions = actionLabels.map(text => make(text));
  scope.querySelectorAll = selector => selector === 'div, span, p' ? labels : selector === 'a, button, [role="button"]' ? actions : [];
  scope.querySelector = () => null;
  const control = make('', { 'aria-label': 'Google Account: Account A (a@example.com)', 'aria-controls': anchored ? 'account-panel' : '' });
  try {
    globalThis.location = new URL('https://mail.google.com/mail/u/0/#inbox');
    globalThis.getComputedStyle = () => ({ visibility: 'visible' });
    const body = { get innerText() { throw new Error('Must not read inbox/body text in inline mode.'); } };
    globalThis.document = { readyState: 'complete', body, documentElement: {},
      querySelectorAll: selector => selector.startsWith('[aria-label^=') ? [control] : selector.startsWith('[role="dialog"]') && dialog ? [scope] : [],
      getElementById: id => id === 'account-panel' ? scope : null };
    return collectAccountChooser({ inline: true });
  } finally { for (const [key, value] of Object.entries(old)) { if (value === undefined) delete globalThis[key]; else globalThis[key] = value; } }
}

test('inline collection is scoped to a visible account-labelled menu, never the inbox/body or arbitrary dialogs', () => {
  const result = inlineSnapshot();
  assert.deepEqual(result.accounts.map(account => account.email), ['a@example.com', 'b@example.com']);
  assert.equal(result.source, 'inline-menu');
  assert.equal(result.complete, false);
  assert.equal(result.containers, 1);
  for (const options of [{ hidden: true }, { label: 'Compose message' }, { label: 'Contact Google account support' }, { dialog: false }]) {
    const empty = inlineSnapshot(options);
    assert.deepEqual(empty.accounts, []);
    assert.equal(empty.state, 'inline-menu-not-found');
  }
});

test('inline panels without account labels require actual account controls, not just an email address or arbitrary prose', () => {
  const anchored = inlineSnapshot({ label: '', dialog: false, anchored: true, actionLabels: ['Quản lý tài khoản Google'] });
  assert.equal(anchored.accounts.length, 2);
  const unanchored = inlineSnapshot({ label: '', actionLabels: ['Manage your Google Account', 'Add another account'] });
  assert.equal(unanchored.accounts.length, 2);
  assert.equal(inlineSnapshot({ label: '', actionLabels: ['Manage your Google Account'] }).accounts.length, 0);
  assert.equal(inlineSnapshot({ label: '', actionLabels: ['Some support address a@example.com', 'Some email instructions'] }).accounts.length, 0);
});