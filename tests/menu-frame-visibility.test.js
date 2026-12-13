import test from 'node:test';
import assert from 'node:assert/strict';
import { collectAccountChooser } from '../extension/lib/collector.js';

async function frameSnapshot({ href = 'https://ogs.google.com/u/0/widget/account', intersecting = true, visible = true,
  width = 300, height = 400, tabVisible = true, available = true, tracking = true, timeout = false, throws = false, laterVisible = false, changeHref = '' } = {}) {
  const keys = ['location', 'document', 'getComputedStyle', 'IntersectionObserver', 'IntersectionObserverEntry', 'setTimeout', 'clearTimeout'];
  const old = Object.fromEntries(keys.map(key => [key, globalThis[key]]));
  let bodyReads = 0; let disconnected = 0; let observed = 0; let timers = 0; let finishTimer;
  const root = {};
  const row = { innerText: 'Visible account a@example.com', getAttribute: () => null, getClientRects: () => [{}], closest: () => null };
  class Observer {
    constructor(callback, options) {
      assert.deepEqual(options, { root: null, threshold: 0, trackVisibility: true, delay: 100 });
      if (throws) throw new Error('Visibility unavailable');
      this.callback = callback; this.trackVisibility = tracking;
    }
    observe(target) {
      observed++;
      assert.equal(bodyReads, 0, 'No body/rows may be read before a visibility result.');
      if (timeout) queueMicrotask(() => finishTimer());
      else {
        if (changeHref) globalThis.location = new URL(changeHref);
        this.callback([{ target, isIntersecting: intersecting, isVisible: visible, intersectionRect: { width, height } }]);
        queueMicrotask(() => {
          if (laterVisible) {
            assert.equal(bodyReads, 0);
            this.callback([{ target, isIntersecting: true, isVisible: true, intersectionRect: { width: 300, height: 400 } }]);
          }
          finishTimer();
        });
      }
    }
    disconnect() { disconnected++; }
  }
  class Entry {}
  Entry.prototype.isVisible = false;
  try {
    globalThis.location = new URL(href);
    globalThis.document = {
      visibilityState: tabVisible ? 'visible' : 'hidden', documentElement: root, readyState: 'complete',
      get body() { bodyReads++; return { innerText: 'Visible account a@example.com' }; },
      querySelectorAll: selector => selector === 'div, span, p' ? [] : [row], querySelector: () => null,
    };
    globalThis.getComputedStyle = () => ({ visibility: 'visible' });
    globalThis.IntersectionObserver = available ? Observer : undefined;
    globalThis.IntersectionObserverEntry = available ? Entry : undefined;
    globalThis.setTimeout = callback => { timers++; finishTimer = callback; return 1; };
    globalThis.clearTimeout = () => {};
    // Mirror Chrome's serialization boundary: the guarded collector may not
    // depend on an imported helper or closure from its source module.
    const serialized = (0, eval)(`(${collectAccountChooser.toString()})`);
    const result = await serialized({ visibleFrame: true });
    return { result, bodyReads, disconnected, observed, timers };
  } finally {
    for (const [key, value] of Object.entries(old)) { if (value === undefined) delete globalThis[key]; else globalThis[key] = value; }
  }
}

test('a known menu frame reads rows only after positive intersection and browser visibility confirmation', async () => {
  for (const href of ['https://ogs.google.com/u/0/widget/account?private=hidden', 'https://accounts.google.com/SignOutOptions', 'https://accounts.google.com/AccountChooser']) {
    const snapshot = await frameSnapshot({ href });
    assert.deepEqual(snapshot.result.accounts, [{ email: 'a@example.com', signedOut: false }]);
    assert.deepEqual(snapshot.result.visibility, { visible: true, reason: 'visible' });
    assert.ok(snapshot.bodyReads > 0);
    assert.equal(snapshot.disconnected, 1);
    assert.equal(snapshot.timers, 1);
    assert.ok(!JSON.stringify(snapshot.result).includes('private'));
  }
});

test('hidden, transparent, occluded, zero-area, offscreen or background menus never expose body text or email rows', async () => {
  for (const options of [{ intersecting: false }, { visible: false }, { width: 0 }, { height: 0 }, { tabVisible: false }]) {
    const snapshot = await frameSnapshot(options);
    assert.deepEqual(snapshot.result.accounts, []);
    assert.equal(snapshot.result.state, 'menu-frame-hidden');
    assert.equal(snapshot.bodyReads, 0);
    assert.equal(snapshot.result.visibility.visible, false);
  }
});

test('an initially occluded animation can become visible before the deadline, without reading rows after the negative entry', async () => {
  const snapshot = await frameSnapshot({ visible: false, laterVisible: true });
  assert.equal(snapshot.result.accounts.length, 1);
  assert.equal(snapshot.result.visibility.visible, true);
  assert.equal(snapshot.disconnected, 1);
});

test('visibility failures and timeouts fail closed, disconnect observers and never fall back to reading a hidden frame', async () => {
  for (const options of [{ available: false }, { tracking: false }, { timeout: true }, { throws: true }]) {
    const snapshot = await frameSnapshot(options);
    assert.equal(snapshot.result.state, 'menu-frame-visibility-unavailable');
    assert.deepEqual(snapshot.result.accounts, []);
    assert.equal(snapshot.bodyReads, 0);
    if (options.tracking === false || options.timeout) assert.equal(snapshot.disconnected, 1);
  }
});

test('the visibility option cannot probe app launchers, cookie helpers, opaque frames or navigation to arbitrary pages', async () => {
  for (const href of ['https://ogs.google.com/u/0/widget/app', 'https://accounts.google.com/RotateCookiesPage', 'about:blank',
    'https://mail.google.com/', 'https://www.google.com/', 'https://ogs.google.com.evil.test/u/0/widget/account',
    'https://accounts.google.com/ServiceLogin', 'http://ogs.google.com/u/0/widget/account']) {
    const snapshot = await frameSnapshot({ href });
    assert.deepEqual(snapshot.result.accounts, [], href);
    assert.equal(snapshot.observed, 0, href);
    assert.equal(snapshot.bodyReads, 0, href);
  }
});

test('navigation during the visibility wait invalidates the reading before inspecting rows', async () => {
  for (const changeHref of ['https://accounts.google.com/ServiceLogin', 'https://ogs.google.com/u/0/widget/app', 'https://ogs.google.com/u/0/widget/account?changed=1']) {
    const snapshot = await frameSnapshot({ changeHref });
    assert.equal(snapshot.result.state, 'menu-frame-changed');
    assert.equal(snapshot.bodyReads, 0);
    assert.deepEqual(snapshot.result.accounts, []);
  }
});