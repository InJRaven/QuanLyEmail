import test from 'node:test';
import assert from 'node:assert/strict';
import { MenuCaptureRunner } from '../extension/lib/menu-capture-runner.js';
import { menuCaptureDiagnostics } from '../extension/lib/menu-capture.js';

function fixture({ capture, granted = true, url = 'https://www.google.com/', duration = 5000 } = {}) {
  let clock = 0; let reads = 0;
  const data = {}; const states = [];
  const api = {
    tabs: { get: async () => ({ url }) }, permissions: { contains: async () => granted },
    storage: { local: {
      remove: async key => { delete data[key]; },
      set: async changes => { Object.assign(data, structuredClone(changes)); if (changes.menuCaptureStatus) states.push(structuredClone(changes.menuCaptureStatus)); },
    } },
  };
  const runner = new MenuCaptureRunner({ api, duration, now: () => clock, delay: async milliseconds => { clock += milliseconds; },
    capture: async () => {
      reads++;
      return capture ? capture(reads) : { accounts: [], diagnostics: [{ path: 'https://ogs.google.com/u/0/widget/account', state: 'hidden-menu-frame', count: 0 }], message: 'Menu chưa mở.' };
    } });
  return { runner, data, states, reads: () => reads };
}

test('worker acknowledges a waiting session before capture finishes, polls late-opened menus and stores a stable preview', async () => {
  const test = fixture({ capture: reads => ({ accounts: reads < 3 ? [] : [{ email: 'a@example.com' }, ...(reads < 4 ? [] : [{ email: 'b@example.com' }])], diagnostics: [], message: 'Đọc menu.' }) });
  const acknowledged = await test.runner.start(1);
  const work = test.runner.inFlight;
  assert.equal(acknowledged.deadline, 5000);
  assert.equal(test.states[0].state, 'waiting');
  assert.match(test.states[0].message, /Đã bắt đầu chờ menu/);
  await work;
  assert.equal(test.data.menuCapturePreview.accounts.length, 2);
  assert.equal(test.data.menuCaptureStatus.state, 'preview');
  assert.ok(test.states.some(state => state.state === 'reading'));
  assert.equal(test.runner.session, null);
});

test('an unopened menu reaches a visible terminal result with attempts and source diagnostics, never stays at the default text', async () => {
  const test = fixture();
  await test.runner.start(1); await test.runner.inFlight;
  assert.equal(test.data.menuCaptureStatus.state, 'empty');
  assert.equal(test.data.menuCaptureStatus.attempts, 5);
  assert.equal(test.data.menuCaptureStatus.stage, 'capture-deadline');
  assert.equal(test.data.menuCaptureStatus.source, 'open-menu');
  assert.equal(test.data.menuCaptureStatus.sourceHost, 'www.google.com');
  const diagnostic = menuCaptureDiagnostics(test.data.menuCaptureStatus, test.data.menuCapturePreview, '2.4.10');
  assert.equal(diagnostic.source, 'open-menu');
  assert.equal(diagnostic.host, 'www.google.com');
  assert.equal(diagnostic.stage, 'capture-deadline');
  assert.match(test.data.menuCaptureStatus.message, /chưa đọc được email/);
  assert.equal(test.data.menuCapturePreview.accounts.length, 0);
  assert.ok(test.data.menuCaptureStatus.diagnostics.length);
});

test('denied permissions and unsupported tabs reject before scheduling a capture', async () => {
  const denied = fixture({ granted: false });
  await assert.rejects(denied.runner.start(1), /Cấp quyền đọc menu/);
  assert.equal(denied.reads(), 0);
  assert.equal(denied.runner.session, null);
  const unsupported = fixture({ url: 'https://unrelated.example/' });
  await assert.rejects(unsupported.runner.start(1), /tab Google/);
  assert.equal(unsupported.reads(), 0);
});

test('a pending frame read cannot be duplicated and cancelling prevents a late preview from being accepted', async () => {
  let release; const gate = new Promise(resolve => { release = resolve; });
  const test = fixture({ capture: async () => { await gate; return { accounts: [{ email: 'late@example.com' }], diagnostics: [], message: 'Late reading' }; } });
  await test.runner.start(1); const work = test.runner.inFlight;
  await assert.rejects(test.runner.start(1), /Đang chờ đọc menu/);
  await test.runner.cancel(); release(); await work;
  assert.equal(test.data.menuCaptureStatus.state, 'cancelled');
  assert.equal(test.data.menuCapturePreview, undefined);
});

test('capture errors are persisted with a visible failure message rather than leaving a waiting session forever', async () => {
  const test = fixture({ capture: () => { throw new Error('No activeTab permission'); } });
  await test.runner.start(1); await test.runner.inFlight;
  assert.equal(test.data.menuCaptureStatus.state, 'error');
  assert.match(test.data.menuCaptureStatus.message, /No activeTab permission/);
  assert.equal(test.runner.session, null);
});

test('a menu frame briefly seen during the wait remains in final diagnostics after it disappears', async () => {
  const test = fixture({ capture: reads => ({ accounts: [], message: 'Menu chưa được nhận diện.', diagnostics: reads === 2
    ? [{ state: 'unrecognized-frame-not-read', path: 'https://ogs.google.com/new-layout' }] : [{ state: 'inventory', domFrames: 0, treeFrames: 1 }] }) });
  await test.runner.start(1); await test.runner.inFlight;
  assert.equal(test.data.menuCaptureStatus.state, 'empty');
  assert.ok(test.data.menuCaptureStatus.diagnostics.some(item => item.path === 'https://ogs.google.com/new-layout'));
  assert.ok(test.data.menuCapturePreview.diagnostics.some(item => item.state === 'inventory'));
});

test('changing menu visibility and frame inventory remain separate observations, not overwritten by the final hidden sample', async () => {
  const test = fixture({ capture: reads => ({ accounts: [], sourceHost: 'www.google.com', message: 'Menu đang chờ.', diagnostics: [
    { state: 'inventory', domFrames: reads === 2 ? 3 : 2, treeFrames: reads === 2 ? 4 : 3, supportedVisibleFrames: reads === 2 ? 1 : 0, accountControls: 1, expandedAccountControls: 0 },
    { state: 'visible-menu-frame', path: 'about:blank', visible: reads === 2, visibilityReason: reads === 2 ? 'dom-visible' : 'no-layout' },
  ] }) });
  await test.runner.start(1); await test.runner.inFlight;
  const frames = test.data.menuCaptureStatus.diagnostics;
  assert.equal(frames.filter(entry => entry.state === 'inventory').length, 2);
  assert.equal(frames.filter(entry => entry.path === 'about:blank').length, 2);
  assert.ok(frames.some(entry => entry.visible === true));
  assert.ok(frames.some(entry => entry.visible === false));
});