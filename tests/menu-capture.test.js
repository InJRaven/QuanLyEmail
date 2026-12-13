import test from 'node:test';
import assert from 'node:assert/strict';
import { captureAccountMenu, isMenuHost, menuCaptureDiagnostics, menuCaptureTarget, menuFramePath, menuSeed, safeFrameLocation, validMenuSeed, MENU_SEED_MS } from '../extension/lib/menu-capture.js';
import { collectAccountChooser, inspectAccountMenuHost } from '../extension/lib/collector.js';

const now = Date.parse('2026-11-23T16:00:00.000Z');
const preview = overrides => ({ source: 'open-menu', sourceHost: 'www.google.com', capturedAt: new Date(now).toISOString(),
  accounts: [{ email: 'A@example.com', signedOut: false }, { email: 'b@example.com', signedOut: true }], ...overrides });

test('a missing tab and a tab with a withheld URL remain distinct, never trusting pendingUrl or a Google-looking title', () => {
  for (const tab of [undefined, {}, { id: -1 }, { id: '7' }]) {
    const target = menuCaptureTarget(tab);
    assert.equal(target.ok, false);
    assert.equal(target.tabCheck.state, 'tab-unavailable');
    assert.match(target.message, /Không tìm thấy tab/);
  }
  for (const url of [undefined, null, '', ' ']) {
    const tab = { id: 7, url, title: 'Google: private@example.com', pendingUrl: 'https://www.google.com/?secret=private' };
    const original = structuredClone(tab);
    const target = menuCaptureTarget(tab);
    assert.equal(target.ok, false);
    assert.deepEqual(target.tabCheck, { state: 'url-unavailable', protocol: null, host: null });
    assert.match(target.message, /Chrome chưa cung cấp URL/);
    assert.match(target.message, /thanh công cụ/);
    assert.ok(!JSON.stringify(target).includes('private'));
    assert.deepEqual(tab, original);
  }
});

test('target validation distinguishes a local center or extension page without exporting title, credentials, path, query or fragment', () => {
  const local = menuCaptureTarget({ id: 7, url: 'http://127.0.0.1:47831/private/path?secret=hidden#private' });
  assert.equal(local.ok, false);
  assert.deepEqual(local.tabCheck, { state: 'unsupported-tab', protocol: 'http:', host: '127.0.0.1' });
  assert.match(local.message, /trang trên máy/);
  const extension = menuCaptureTarget({ id: 7, url: 'chrome-extension://private-extension-id/popup.html?secret=hidden' });
  assert.equal(extension.ok, false);
  assert.deepEqual(extension.tabCheck, { state: 'unsupported-tab', protocol: 'chrome-extension:', host: null });
  assert.match(extension.message, /trang tiện ích/);
  const credentials = menuCaptureTarget({ id: 7, title: 'private title', url: 'https://private:password@www.google.com/private/path?secret=hidden#private' });
  assert.equal(credentials.ok, false);
  assert.equal(credentials.tabCheck.host, 'www.google.com');
  for (const target of [local, extension, credentials]) {
    for (const secret of ['private', 'password', 'secret', 'hidden']) assert.ok(!JSON.stringify(target).includes(secret), secret);
  }
});

test('only the selected supported HTTPS Google tab passes preflight; unsafe URLs cannot be rescued by pending navigation', () => {
  for (const host of ['google.com', 'www.google.com', 'google.com.vn', 'www.google.com.vn', 'mail.google.com', 'one.google.com', 'myaccount.google.com', 'families.google.com', 'accounts.google.com']) {
    const target = menuCaptureTarget({ id: 7, url: `https://${host}/private/path?secret=hidden#private` });
    assert.equal(target.ok, true, host);
    assert.deepEqual(target.tabCheck, { state: 'supported', protocol: 'https:', host });
    assert.ok(!JSON.stringify(target).includes('private'));
    assert.ok(!JSON.stringify(target).includes('hidden'));
  }
  for (const url of ['https://www.google.com.evil.test/', 'https://docs.google.com/', 'http://www.google.com/', 'https://www.google.com:1234/', 'chrome://extensions/', 'edge://newtab/', 'about:blank', 'not-a-url', 'data:text/html,private', 'blob:https://www.google.com/private']) {
    const target = menuCaptureTarget({ id: 7, url, pendingUrl: 'https://www.google.com/' });
    assert.equal(target.ok, false, url);
    assert.equal(target.tabCheck.state, 'unsupported-tab');
    assert.ok(!JSON.stringify(target).includes('private'));
  }
});

test('preflight error diagnostics preserve the recorded step and safe tab metadata, never stale preview data', () => {
  const target = menuCaptureTarget({ id: 7, url: 'http://127.0.0.1:47831/private?secret=hidden' });
  const exported = menuCaptureDiagnostics({ state: 'error', stage: 'popup-validate-tab', attempts: 0, message: target.message, tabCheck: target.tabCheck }, preview(), '2.4.9');
  assert.equal(exported.stage, 'popup-validate-tab');
  assert.deepEqual(exported.tabCheck, target.tabCheck);
  assert.equal(exported.error, target.message);
  assert.equal(exported.host, null);
  assert.equal(exported.source, null);
  assert.deepEqual(exported.frames, []);
  for (const secret of ['private', 'secret', 'hidden', 'example.com']) assert.ok(!JSON.stringify(exported).includes(secret), secret);
});

test('reported error with zero completed attempts exports its saved reason and never attributes an old preview to the failed capture', () => {
  const status = { state: 'error', message: 'Lỗi đọc menu: Cannot access contents of the page. Extension manifest must request permission to access the respective host.', attempts: 0 };
  const oldPreview = preview({ diagnostics: [{ state: 'inventory', domFrames: 0, treeFrames: 1 }] });
  const original = structuredClone({ status, oldPreview });
  const exported = menuCaptureDiagnostics(status, oldPreview, '2.4.9');
  assert.equal(exported.state, 'error');
  assert.equal(exported.attempts, 0);
  assert.equal(exported.message, status.message);
  assert.equal(exported.error, status.message);
  assert.equal(exported.stage, 'not-recorded', 'The failed stage is unknown in older records, not automatically a startup or menu-layout failure.');
  assert.equal(exported.tabCheck, null, 'Older failures did not record why tab validation failed.');
  assert.equal(exported.source, null);
  assert.equal(exported.host, null);
  assert.deepEqual(exported.frames, []);
  assert.equal(exported.previousPreview.ignored, true);
  assert.match(exported.attemptMeaning, /hoàn thành/);
  assert.deepEqual({ status, oldPreview }, original, 'Reading the saved error must not change it or start a new capture.');
});

test('the reported older popup validation error cannot reveal whether the tab URL was withheld or unsupported', () => {
  const status = { state: 'error', message: 'Mở trang Google trong đúng profile trước, rồi bấm biểu tượng tiện ích trên tab đó.' };
  const exported = menuCaptureDiagnostics(status, preview(), '2.4.9');
  assert.equal(exported.message, status.message);
  assert.equal(exported.stage, 'not-recorded');
  assert.equal(exported.tabCheck, null);
  assert.equal(exported.host, null);
  assert.deepEqual(exported.frames, []);
  assert.equal(exported.previousPreview.ignored, true);
});

test('diagnostic export includes current capture metadata while error URLs are stripped of query, fragment and path secrets', () => {
  const exported = menuCaptureDiagnostics({ state: 'error', attempts: 0, stage: 'inspect-host', source: 'open-menu', sourceHost: 'www.google.com',
    message: 'Cannot access contents of url "https://www.google.com/private-account-path?token=secret#private-fragment".', diagnostics: [{ state: 'frame-access-failed' }] }, null, '2.4.9');
  assert.equal(exported.stage, 'inspect-host');
  assert.equal(exported.host, 'www.google.com');
  assert.equal(exported.source, 'open-menu');
  assert.ok(exported.error.includes('Cannot access contents of url'));
  for (const value of ['private-account-path', 'token', 'secret', 'private-fragment']) assert.ok(!JSON.stringify(exported).includes(value), value);
  assert.deepEqual(exported.frames, [{ state: 'frame-access-failed' }]);
});

test('an error without a saved reason explicitly remains undiagnosed rather than inventing a permission cause', () => {
  const exported = menuCaptureDiagnostics({ state: 'error' }, preview(), '2.4.9');
  assert.match(exported.message, /chưa đủ dữ liệu/);
  assert.equal(exported.error, 'Thông báo lỗi chưa được lưu.');
  assert.ok(!exported.message.includes('quyền'));
  const idle = menuCaptureDiagnostics(undefined, preview(), '2.4.9');
  assert.equal(idle.state, 'idle');
  assert.equal(idle.host, null);
  assert.deepEqual(idle.frames, []);
});

test('current preview diagnostics remain available for successful and empty captures, without exporting candidate emails', () => {
  const current = preview({ diagnostics: [{ state: 'inline-menu-empty', count: 0 }], message: 'Chưa đọc được dòng email.' });
  const exported = menuCaptureDiagnostics({ state: 'preview', attempts: 3 }, current, '2.4.9');
  assert.equal(exported.message, current.message);
  assert.equal(exported.source, 'open-menu');
  assert.equal(exported.host, 'www.google.com');
  assert.equal(exported.previousPreview, null);
  assert.deepEqual(exported.frames, current.diagnostics);
  assert.equal(exported.error, null);
  assert.ok(!JSON.stringify(exported).includes('a@example.com'));
  const empty = menuCaptureDiagnostics({ state: 'empty', message: 'Không nhận diện menu.', attempts: 30, diagnostics: [{ state: 'inventory', domFrames: 2 }] }, current, '2.4.9');
  assert.equal(empty.message, 'Không nhận diện menu.');
  assert.deepEqual(empty.frames, [{ state: 'inventory', domFrames: 2 }]);
});

test('only exact supported Google hosts and account-widget paths can be read, never inbox/document frames or URL hints', () => {
  assert.equal(isMenuHost('https://www.google.com/'), true);
  assert.equal(isMenuHost('https://mail.google.com/mail/u/0/'), true);
  for (const url of ['https://www.google.com.evil.test/', 'http://www.google.com/', 'https://www.google.com:1234/', 'chrome://extensions/', 'https://docs.google.com/document/d/test']) assert.equal(isMenuHost(url), false);
  assert.equal(menuFramePath('https://ogs.google.com/u/0/widget/account?token=private'), 'https://ogs.google.com/u/0/widget/account');
  assert.equal(menuFramePath('https://accounts.google.com/SignOutOptions?token=private'), 'https://accounts.google.com/SignOutOptions');
  for (const url of ['https://ogs.google.com/u/0/widget/app', 'https://mail.google.com/mail/u/0/', 'https://accounts.google.com/ListAccounts', 'https://ogs.google.com.evil.test/u/0/widget/account']) assert.equal(menuFramePath(url), '');
});

test('top-frame menu inspection inventories unsupported frames too, without reading Gmail body text or scripts', () => {
  const old = { location: globalThis.location, document: globalThis.document, getComputedStyle: globalThis.getComputedStyle };
  try {
    globalThis.location = new URL('https://mail.google.com/mail/u/0/');
    globalThis.getComputedStyle = () => ({ visibility: 'visible' });
    const frame = (src, visible = true) => ({ getAttribute: name => name === 'src' ? src : null, getClientRects: () => visible ? [{}] : [], closest: () => null });
    globalThis.document = {
      get body() { throw new Error('Must not read inbox DOM'); },
      querySelectorAll: selector => selector === 'iframe' ? [frame('https://ogs.google.com/u/0/widget/account?secret=token'), frame('https://ogs.google.com/u/1/widget/account?secret=token', false), frame('https://mail.google.com/mail/u/0/#inbox'), frame('https://ads.example/private-frame-token')] : [],
    };
    const result = inspectAccountMenuHost();
    assert.equal(result.frames.length, 4);
    assert.equal(result.frameTotal, 4);
    assert.equal(result.frames[0].visible, true);
    assert.equal(result.frames[2].supported, false);
    assert.equal(result.frames[3].path, '/…');
    assert.ok(!JSON.stringify(result).includes('secret'));
    assert.ok(!JSON.stringify(result).includes('token'));
  } finally { for (const [key, value] of Object.entries(old)) { if (value === undefined) delete globalThis[key]; else globalThis[key] = value; } }
});

test('capture targets only visible supported menu frames and returns preview, never automatically a complete/verified profile', async () => {
  const calls = [];
  const api = {
    tabs: { get: async () => ({ url: 'https://mail.google.com/mail/u/0/' }) },
    permissions: { contains: async () => true },
    webNavigation: { getAllFrames: async () => [
      { frameId: 0, parentFrameId: -1, url: 'https://mail.google.com/mail/u/0/' },
      { frameId: 3, parentFrameId: 0, url: 'https://ogs.google.com/u/0/widget/account?secret=token' },
      { frameId: 4, parentFrameId: 0, url: 'https://ogs.google.com/u/1/widget/account' },
      { frameId: 5, parentFrameId: 0, url: 'https://mail.google.com/inbox-frame' },
    ] },
    scripting: { executeScript: async ({ target, func }) => {
      calls.push(target.frameIds);
      if (func === inspectAccountMenuHost) return [{ frameId: 0, result: { state: 'menu-host', host: 'mail.google.com', frames: [{ origin: 'https://ogs.google.com', path: '/u/0/widget/account', visible: true }, { origin: 'https://ogs.google.com', path: '/u/1/widget/account', visible: false }] } }];
      assert.equal(func, collectAccountChooser);
      if (target.frameIds[0] === 0) return [{ frameId: 0, result: { source: 'inline-menu', state: 'inline-menu-not-found', accounts: [], containers: 0 } }];
      if (target.frameIds[0] === 4) return [{ frameId: 4, result: { state: 'menu-frame-hidden', accounts: [], visibility: { visible: false, reason: 'outside-viewport' } } }];
      assert.deepEqual(target.frameIds, [3]);
      return [{ frameId: 3, result: { state: 'chooser', accounts: [{ email: 'a@example.com' }, { email: 'b@example.com', signedOut: true }], complete: true, visibility: { visible: true, reason: 'visible' } } }];
    } },
  };
  const result = await captureAccountMenu(7, api);
  assert.deepEqual(calls, [[0], [0], [3], [4]]);
  assert.equal(result.accounts.length, 2);
  assert.equal(result.complete, false);
  assert.equal(result.accounts[1].signedOut, true);
  assert.ok(!JSON.stringify(result).includes('secret'));
  const denied = { ...api, permissions: { contains: async () => false } };
  await assert.rejects(captureAccountMenu(7, denied), /Chưa cấp quyền/);
});

test('a denied menu iframe reports the source and failed frame without inventing addresses', async () => {
  const result = await captureAccountMenu(7, {
    tabs: { get: async () => ({ url: 'https://www.google.com/' }) }, permissions: { contains: async () => true },
    webNavigation: { getAllFrames: async () => [{ frameId: 3, parentFrameId: 0, url: 'https://ogs.google.com/u/0/widget/account' }] },
    scripting: { executeScript: async ({ func }) => {
      if (func === inspectAccountMenuHost) return [{ frameId: 0, result: { state: 'menu-host', host: 'www.google.com', frames: [{ origin: 'https://ogs.google.com', path: '/u/0/widget/account', visible: true }] } }];
      throw new Error('Access denied');
    } },
  });
  assert.equal(result.accounts.length, 0);
  assert.ok(result.diagnostics.some(frame => frame.state === 'frame-access-failed'));
});

test('the reported about:blank src mismatch uses the current allowlisted document, but accepts accounts only after frame visibility is confirmed', async () => {
  for (const visible of [true, false, undefined]) {
    const calls = [];
    const result = await captureAccountMenu(7, {
      tabs: { get: async () => ({ url: 'https://www.google.com/?private-token=do-not-store' }) }, permissions: { contains: async () => true },
      webNavigation: { getAllFrames: async () => [
        { frameId: 0, parentFrameId: -1, url: 'https://www.google.com/' },
        { frameId: 2706, parentFrameId: 0, url: 'https://accounts.google.com/RotateCookiesPage?secret=do-not-store' },
        { frameId: 2709, parentFrameId: 0, url: 'https://ogs.google.com/u/0/widget/app?secret=do-not-store' },
        { frameId: 2710, parentFrameId: 0, documentId: 'current-menu-document', url: 'https://ogs.google.com/u/0/widget/account?secret=do-not-store' },
      ] },
      scripting: { executeScript: async ({ target, func, args }) => {
        calls.push(target);
        if (func === inspectAccountMenuHost) return [{ frameId: 0, result: { state: 'menu-host', host: 'www.google.com', frameTotal: 3, accountControls: 1, expandedAccountControls: 0,
          frames: [{ origin: 'https://ogs.google.com', path: '/u/0/widget/app', visible: false }, { origin: 'https://accounts.google.com', path: '/RotateCookiesPage', visible: false }, { origin: 'about:', path: 'blank', visible: false }] } }];
        if (target.frameIds?.[0] === 0) return [{ frameId: 0, result: { state: 'inline-menu-not-found', source: 'inline-menu', accounts: [] } }];
        assert.deepEqual(target, { tabId: 7, documentIds: ['current-menu-document'] });
        assert.deepEqual(args, [{ visibleFrame: true }]);
        return [{ frameId: 2710, result: { state: visible ? 'chooser' : 'menu-frame-hidden', accounts: [{ email: 'a@example.com' }],
          visibility: visible === undefined ? undefined : { visible, reason: visible ? 'visible' : 'outside-viewport' } } }];
      } },
    });
    assert.equal(result.accounts.length, visible === true ? 1 : 0);
    assert.equal(calls.length, 3, 'App launcher and RotateCookiesPage must not even receive the visibility probe.');
    assert.ok(!JSON.stringify(result).includes('do-not-store'));
    assert.ok(!JSON.stringify(result).includes('current-menu-document'));
    assert.ok(!result.message.includes('chưa thấy menu tài khoản'), 'A known but unreadable/hidden menu is not an absent menu.');
  }
});

test('zero supported frames still returns inventory and unrecognized frame diagnostics rather than an empty array', async () => {
  const readFrames = [];
  const result = await captureAccountMenu(7, {
    tabs: { get: async () => ({ url: 'https://www.google.com/' }) }, permissions: { contains: async () => true },
    webNavigation: { getAllFrames: async () => [
      { frameId: 0, parentFrameId: -1, url: 'https://www.google.com/search?q=private' },
      { frameId: 3, parentFrameId: 0, url: 'https://ogs.google.com/u/0/unknown-menu?token=private' },
      { frameId: 4, parentFrameId: 0, url: 'https://ads.example/private-token?secret=hidden' },
    ] },
    scripting: { executeScript: async ({ target, func }) => {
      readFrames.push(target.frameIds[0]);
      if (func === inspectAccountMenuHost) return [{ frameId: 0, result: { state: 'menu-host', host: 'www.google.com', frameTotal: 2, accountControls: 1, expandedAccountControls: 1,
        frames: [{ origin: 'https://ogs.google.com', path: '/u/0/unknown-menu', visible: true, supported: false }] } }];
      return [{ frameId: 0, result: { source: 'inline-menu', state: 'inline-menu-not-found', accounts: [] } }];
    } },
  });
  assert.equal(result.accounts.length, 0);
  assert.ok(result.diagnostics.length >= 4);
  assert.ok(result.diagnostics.some(item => item.state === 'inventory' && item.domFrames === 2 && item.treeFrames === 3));
  assert.ok(result.diagnostics.some(item => item.state === 'unrecognized-frame-not-read' && item.path === '/u/0/unknown-menu'));
  assert.ok(result.diagnostics.some(item => item.state === 'inline-menu-not-found'));
  assert.ok(!JSON.stringify(result).includes('private'));
  assert.ok(!JSON.stringify(result).includes('hidden'));
  assert.deepEqual(readFrames, [0, 0], 'Unknown iframe content remains unread even when it may be the missing menu.');
});

test('a recognized inline Google account menu can be captured with no iframe, never a generic host-body email', async () => {
  const result = await captureAccountMenu(7, {
    tabs: { get: async () => ({ url: 'https://www.google.com/' }) }, permissions: { contains: async () => true },
    webNavigation: { getAllFrames: async () => [{ frameId: 0, parentFrameId: -1, url: 'https://www.google.com/' }] },
    scripting: { executeScript: async ({ target, func, args }) => {
      assert.deepEqual(target.frameIds, [0]);
      if (func === inspectAccountMenuHost) return [{ frameId: 0, result: { state: 'menu-host', host: 'www.google.com', frames: [], frameTotal: 0 } }];
      assert.equal(func, collectAccountChooser);
      assert.deepEqual(args, [{ inline: true }]);
      return [{ frameId: 0, result: { source: 'inline-menu', state: 'chooser', containers: 1, accounts: [{ email: 'a@example.com' }, { email: 'b@example.com' }] } }];
    } },
  });
  assert.equal(result.accounts.length, 2);
  assert.equal(result.complete, false);
  assert.ok(result.diagnostics.some(item => item.source === 'top-frame-menu' && item.containers === 1));
});

test('frame locations strip all query/fragment data, long path IDs, external paths and opaque content', () => {
  assert.deepEqual(safeFrameLocation('https://ogs.google.com/u/0/unknown-menu?token=private#secret'), { origin: 'https://ogs.google.com', path: '/u/0/unknown-menu' });
  assert.deepEqual(safeFrameLocation('https://ads.example/private-token?secret=hidden'), { origin: 'https://ads.example', path: '/…' });
  assert.ok(!JSON.stringify(safeFrameLocation('https://accounts.google.com/a/abcdefghijklmnopqrstuvwxyz1234')).includes('abcdefghijklmnopqrstuvwxyz1234'));
  assert.deepEqual(safeFrameLocation('about:blank'), { origin: 'about:', path: 'blank' });
  assert.ok(!JSON.stringify(safeFrameLocation('data:text/html,secret')).includes('secret'));
});

test('confirmed menu seeds are bound to one connector, expire, reject malformed data and preserve signed-out flags', () => {
  const seed = menuSeed(preview(), 'connector-a', now);
  assert.equal(seed.accounts[0].email, 'a@example.com');
  assert.equal(seed.accounts[1].signedOut, true);
  assert.equal(validMenuSeed(seed, 'connector-a', now).accounts.length, 2);
  assert.equal(validMenuSeed(seed, 'connector-b', now), null);
  assert.equal(validMenuSeed(seed, 'connector-a', now + MENU_SEED_MS + 1), null);
  assert.equal(validMenuSeed({ ...seed, accounts: [{ email: 'invalid' }] }, 'connector-a', now), null);
  assert.equal(validMenuSeed({ ...seed, capturedAt: null }, 'connector-a', now), null);
  assert.throws(() => menuSeed(preview({ source: 'other' }), 'connector-a', now));
  assert.throws(() => menuSeed(preview({ capturedAt: new Date(now - 11 * 60000).toISOString() }), 'connector-a', now));
  assert.throws(() => menuSeed(preview({ accounts: [] }), 'connector-a', now));
  assert.throws(() => menuSeed(preview(), '', now));
});