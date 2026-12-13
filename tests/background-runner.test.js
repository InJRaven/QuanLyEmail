import test from 'node:test';
import assert from 'node:assert/strict';
import { BackgroundRunner, POLL_ALARM, POLL_MINUTES } from '../extension/lib/background-runner.js';

function fixture({ state = {}, result = { job: null }, execute, call: customCall, cleanupResult = true, wait, now } = {}) {
  const data = { hubConnection: { id: 'profile', secret: 'secret', name: 'Work', browser: 'Chrome' }, ...state };
  const alarms = new Map(); const calls = []; let cleanups = 0; let executions = 0;
  const api = {
    storage: { local: {
      get: async keys => Object.fromEntries((Array.isArray(keys) ? keys : [keys]).map(key => [key, structuredClone(data[key])])),
      set: async changes => { Object.assign(data, structuredClone(changes)); },
      remove: async keys => { for (const key of Array.isArray(keys) ? keys : [keys]) delete data[key]; },
    } },
    alarms: { get: async name => alarms.get(name), create: async (name, options) => { alarms.set(name, options); } },
  };
  const runner = new BackgroundRunner({ api,
    prepareWindow: async () => {}, closeWindow: async () => 'not-owned',
    ...(wait ? { wait } : {}), ...(now ? { now } : {}),
    call: async (endpoint, input) => { calls.push({ endpoint, input }); if (customCall) return customCall(endpoint, input); return endpoint === '/connector/poll' ? result : {}; },
    health: async () => ({ version: '2.2.0', runner: 'service-worker' }),
    execute: async (...args) => { executions++; if (execute) await execute(...args); },
    cleanup: async () => { cleanups++; return cleanupResult; },
  });
  return { runner, data, alarms, calls, executions: () => executions, cleanups: () => cleanups };
}

test('background poll schedules a 30-second alarm and works without any extension page or DOM', async () => {
  const test = fixture();
  await test.runner.tick();
  assert.equal(test.alarms.get(POLL_ALARM).periodInMinutes, POLL_MINUTES);
  assert.equal(test.data.backgroundStatus.state, 'online');
  assert.match(test.data.backgroundStatus.message, /có thể đóng tab/);
  assert.equal(test.calls[0].input.health.runner, 'service-worker');
  assert.equal(test.executions(), 0);
});

test('a cleared alarm is recreated when the worker is awakened', async () => {
  const test = fixture(); await test.runner.schedule();
  test.alarms.clear(); await test.runner.tick();
  assert.equal(test.alarms.has(POLL_ALARM), true);
});

test('paused or unpaired background worker does not contact hub and never reads Google pages', async () => {
  const paused = fixture({ state: { backgroundPaused: true } });
  await paused.runner.tick(); assert.equal(paused.calls.length, 0); assert.equal(paused.data.backgroundStatus.state, 'paused');
  const unpaired = fixture({ state: { hubConnection: null } });
  await unpaired.runner.tick(); assert.equal(unpaired.calls.length, 0); assert.equal(unpaired.data.backgroundStatus.state, 'unpaired');
});

test('concurrent alarm and UI wake signals cannot run the same job twice', async () => {
  let release; const gate = new Promise(resolve => { release = resolve; });
  const test = fixture({ result: { job: { id: 'job', claimed: true, kind: 'sync' } }, execute: async (_job, _credentials, progress) => { progress('Đang đọc'); await gate; progress('Hoàn tất'); } });
  const first = test.runner.tick(); const second = test.runner.tick();
  assert.equal(first, second);
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(test.executions(), 1); assert.equal(test.data.pendingBackgroundJob.id, 'job');
  release(); await Promise.all([first, second]);
  assert.equal(test.data.backgroundStatus.busy, false);
  assert.equal(test.data.backgroundStatus.lastJobMessage, 'Hoàn tất');
  assert.equal(test.data.pendingBackgroundJob, undefined);
});

test('worker restart stops an interrupted job rather than replaying page-opening or sync commands', async () => {
  for (const state of [{}, { pendingBackgroundJob: { id: 'job' } }]) {
    const test = fixture({ state, result: { job: { id: 'job', claimed: false, kind: 'open' } } });
    await test.runner.tick();
    assert.equal(test.executions(), 0);
    assert.ok(test.calls.some(call => call.endpoint === '/connector/report' && call.input.status === 'error'));
    assert.equal(test.data.pendingBackgroundJob, undefined);
  }
});

test('removed profile remains paired but receives no jobs until restored at hub', async () => {
  const test = fixture({ result: { job: null, suspended: true } });
  await test.runner.tick();
  assert.equal(test.data.backgroundStatus.state, 'suspended');
  assert.equal(test.data.hubConnection.id, 'profile');
  assert.equal(test.executions(), 0);
});

test('hub outage preserves pairing and error state; next poll reconnects automatically', async () => {
  let available = false;
  const test = fixture({ call: async () => { if (!available) throw new Error('Hub unavailable'); return { job: null }; } });
  await test.runner.tick();
  assert.equal(test.data.backgroundStatus.state, 'unreachable');
  assert.equal(test.data.hubConnection.secret, 'secret');
  available = true; await test.runner.tick();
  assert.equal(test.data.backgroundStatus.state, 'online'); assert.equal(test.data.backgroundStatus.error, '');
});

test('execution is released only after cleanup succeeds; a failed cleanup retains the pending job', async () => {
  const test = fixture({ result: { job: null, cleanupJobId: 'job' }, state: { pendingBackgroundJob: { id: 'job' } }, cleanupResult: false });
  await test.runner.tick();
  assert.equal(test.calls.some(call => call.endpoint === '/connector/release'), false);
  assert.equal(test.data.pendingBackgroundJob.id, 'job');
  assert.match(test.data.backgroundStatus.error, /Chưa dọn xong/);
  test.runner.cleanup = async () => true;
  await test.runner.tick();
  assert.ok(test.calls.some(call => call.endpoint === '/connector/release' && call.input.jobId === 'job' && call.input.cleaned === true));
  assert.equal(test.data.pendingBackgroundJob, undefined);
});

test('another active profile keeps work queued without opening any browser pages', async () => {
  const test = fixture({ result: { job: null, waiting: 'Chờ lượt tuần tự' } });
  await test.runner.tick();
  assert.equal(test.executions(), 0);
  assert.equal(test.data.backgroundStatus.message, 'Chờ lượt tuần tự');
});

test('queued batch handoff retries locally without a full alarm delay and never executes a job twice', async () => {
  let now = 0; let polls = 0; const waits = [];
  const test = fixture({ now: () => now, wait: async milliseconds => { waits.push(milliseconds); now += milliseconds; },
    call: async endpoint => endpoint === '/connector/poll' ? ++polls < 3 ? { job: null, waiting: 'Chờ lượt tuần tự', retryAfterMs: 1500 }
      : { job: { id: 'fast', claimed: true, kind: 'sync' } } : {} });
  await test.runner.tick();
  assert.equal(polls, 3); assert.deepEqual(waits, [1500, 1500]);
  assert.equal(test.executions(), 1);
  assert.equal(test.data.pendingBackgroundJob, undefined);
  assert.equal(test.data.backgroundStatus.state, 'online');
  assert.equal(test.calls.filter(call => call.endpoint === '/connector/release').length, 1);
});

test('fast waiting is bounded to one minute and idle/paused/error responses never create an endless polling loop', async () => {
  let now = 0; let polls = 0;
  const test = fixture({ now: () => now, wait: async milliseconds => { now += milliseconds; },
    call: async () => { polls++; return { job: null, waiting: 'Chờ lượt', retryAfterMs: 1500 }; } });
  await test.runner.tick();
  assert.equal(now, 60000); assert.ok(polls <= 41); assert.equal(test.executions(), 0);
  for (const result of [{ job: null }, { job: null, waiting: 'Paused' }, { job: null, waiting: 'Bad retry', retryAfterMs: 0 },
    { job: null, waiting: 'Bad retry', retryAfterMs: 100000 }, { job: null, suspended: true }]) {
    let waits = 0;
    const idle = fixture({ result, wait: async () => { waits++; } });
    await idle.runner.tick(); assert.equal(waits, 0); assert.equal(idle.calls.length, 1);
  }
});

test('pause or pairing change during rapid handoff stops without claiming work under obsolete credentials', async () => {
  for (const change of [{ backgroundPaused: true }, { hubConnection: null }]) {
    let now = 0; let test;
    test = fixture({ now: () => now, wait: async milliseconds => { now += milliseconds; Object.assign(test.data, change); },
      result: { job: null, waiting: 'Chờ lượt', retryAfterMs: 1500 } });
    await test.runner.tick(); assert.equal(test.calls.length, 1); assert.equal(test.executions(), 0);
    if (change.backgroundPaused) assert.equal(test.data.backgroundStatus.state, 'paused');
  }
});

test('rapid waiting never bypasses failed cleanup or retries a previously claimed job after a restart', async () => {
  const blocked = fixture({ result: { job: null, waiting: 'Chờ dọn tab', retryAfterMs: 1500 }, cleanupResult: false });
  await blocked.runner.tick(); assert.equal(blocked.calls.length, 1); assert.equal(blocked.executions(), 0);
  assert.match(blocked.data.backgroundStatus.error, /Tab kiểm tra cũ chưa đóng/);
  let now = 0; let polls = 0;
  const restarted = fixture({ now: () => now, wait: async milliseconds => { now += milliseconds; }, call: async endpoint => {
    if (endpoint !== '/connector/poll') return {};
    return ++polls === 1 ? { job: null, waiting: 'Chờ lượt', retryAfterMs: 1500 } : { job: { id: 'old', claimed: false, kind: 'open' } };
  } });
  await restarted.runner.tick(); assert.equal(restarted.executions(), 0);
  assert.ok(restarted.calls.some(call => call.endpoint === '/connector/report' && call.input.status === 'error'));
});

test('batch window closure completes before releasing a lane and reports ownership outcome to the hub', async () => {
  const order = [];
  const f = fixture({ result: { job: { id: 'batch', claimed: true, batchSync: true, launchToken: 'a'.repeat(48) } },
    execute: async () => { order.push('execute'); }, call: async endpoint => { if (endpoint === '/connector/release') order.push('release');
      return endpoint === '/connector/poll' ? { job: { id: 'batch', claimed: true, batchSync: true, launchToken: 'a'.repeat(48) } } : {}; } });
  f.runner.prepareWindow = async () => order.push('prepare');
  f.runner.closeWindow = async () => { order.push('close'); return 'closed-owned-window'; };
  await f.runner.tick();
  assert.deepEqual(order, ['prepare', 'execute', 'close', 'release']);
  assert.equal(f.calls.find(call => call.endpoint === '/connector/release').input.windowCleanup, 'closed-owned-window');
});

test('failed batch-window cleanup retains pending job and does not release its lane', async () => {
  const f = fixture({ result: { job: null, cleanupJobId: 'batch', cleanupLaunchToken: 'a'.repeat(48) }, state: { pendingBackgroundJob: { id: 'batch' } } });
  f.runner.closeWindow = async () => { throw new Error('Owned window still closing'); };
  await f.runner.tick();
  assert.ok(!f.calls.some(call => call.endpoint === '/connector/release'));
  assert.equal(f.data.pendingBackgroundJob.id, 'batch');
});