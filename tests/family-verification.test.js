import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanupWorkTabs, runJob } from '../extension/lib/sync-engine.js';
import { keepVerificationTab, verificationState, waitForVerification } from '../extension/lib/family-verification.js';

const manager = 'owner@example.com';
const none = { detectedEmail: manager, data: { status: 'none' } };
function fixture(sequence, reading = none) {
  let clock = 0;
  const events = [];
  const options = {
    manager, tabId: 5, now: () => clock, sleep: async ms => { clock += ms; },
    connected: async () => true, state: async id => {
      assert.equal(id, 5);
      return sequence.length > 1 ? sequence.shift() : sequence[0];
    },
    report: async data => {
      assert.equal(data.verificationRequired, true);
      assert.equal(data.status, 'running');
      events.push('pending');
      return { accepted: true };
    },
    inspectAccount: async (...args) => {
      assert.deepEqual(args, [manager, 'family']);
      events.push('read');
      return reading;
    },
  };
  return { options, events };
}
test('wait through redirects, debounce the return and only read the roster', async () => {
  const {options, events} = fixture(['challenge','ready','loading','challenge','ready','ready']);
  const result = await waitForVerification(options);
  assert.equal(result.outcome, 'verified-check');
  assert.deepEqual(result.family, none);
  assert.deepEqual(events, ['pending','read']);
});
test('closed tab still checks once and rejects the wrong owner', async () => {
  const {options, events} = fixture(['closed'], { ...none, detectedEmail: 'another@example.com' });
  assert.equal((await waitForVerification(options)).family, null);
  assert.deepEqual(events, ['pending','read']);
});
test('bounded wait sends heartbeats without reading during a challenge', async () => {
  const {options, events} = fixture(['challenge']);
  assert.equal((await waitForVerification(options)).family, null);
  assert.deepEqual(events, Array(30).fill('pending'));
});
test('pause or rejected job prevents further inspection', async () => {
  for (const key of ['connected','report']) {
    const {options, events} = fixture(['ready']);
    options[key] = async () => false;
    assert.equal((await waitForVerification(options)).family, null);
    assert.deepEqual(events, []);
  }
});
test('Google verification tab survives normal cleanup without sign-in script injection', async t => {
  const original = globalThis.chrome;
  t.after(() => { globalThis.chrome = original; });
  const data = { workTabs: [4,5] };
  const removed = [];
  globalThis.chrome = {
    storage: { session: { get: async () => data, set: async patch => Object.assign(data, patch),
      remove: async key => delete data[key] } },
    tabs: { get: async () => ({ url: 'https://accounts.google.com/signin' }),
      update: async () => {}, remove: async id => removed.push(id) },
  };
  assert.equal(await verificationState(5), 'challenge');
  await keepVerificationTab(5);
  await cleanupWorkTabs();
  assert.deepEqual(removed, [4]);
});
test('real runner hands off a challenged roster tab and sends only waiting and read-only result reports', async t => {
  const original = { chrome: globalThis.chrome, fetch: globalThis.fetch };
  t.after(() => Object.assign(globalThis, original));
  const reports = [];
  const removed = [];
  const session = {};
  const credentials = { id: 'fixture', secret: 'fake' };
  let created = 0;
  globalThis.chrome = {
    permissions: { contains: async () => true },
    storage: {
      session: { get: async () => session, set: async patch => Object.assign(session, patch) },
      local: { get: async () => ({hubConnection:credentials}) },
    },
    tabs: {
      create: async () => ({id: ++created}),
      update: async () => {},
      get: async id => {
        if (id === 1 && reports.length) throw Error('User closed tab');
        return {url:'https://accounts.google.com/signin'};
      },
      remove: async id => removed.push(id),
    },
  };
  globalThis.fetch = async (url, options) => {
    reports.push([new URL(url).pathname, JSON.parse(options.body)]);
    return Response.json({ accepted:true });
  };
  await runJob({ id:'job', kind:'remove-member', claimed:true, membershipId:'member',
    email:manager, memberEmail:'member@example.com', expiresAt:new Date(0).toISOString() }, credentials);
  assert.deepEqual(reports.map(([route,data]) => [route,data.status]), [
    ['/connector/report','running'], ['/connector/report','partial'],
  ]);
  assert.equal(reports[0][1].verificationRequired, true);
  assert.equal(reports[1][1].removal.outcome, 'verified-check');
  assert.equal(reports[1][1].removal.family, null);
  assert.deepEqual(removed,[2]);
  assert.deepEqual(session.workTabs,[]);
});
