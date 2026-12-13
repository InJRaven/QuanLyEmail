import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { HubStore, ONLINE_MS } from '../hub/store.mjs';
import { createHub } from '../hub/server.mjs';
import { analyzeSnapshot } from '../extension/lib/analyzer.js';
import { isVerifiedFamilyRoster } from '../extension/lib/domain.js';
import { readyHealth } from './support.js';
import { inviteFamilyMember } from '../extension/lib/family-invite.js';

const owner = 'owner@example.com';
const member = 'person@example.com';
const health = { ...readyHealth(), familySchedules: true };
const options = { health };
const directory = () => mkdtemp(path.join(os.tmpdir(), 'gmail-center-member-'));

function group(manager = owner, emails = [member], complete = true) {
  const familyRows = [
    { text: 'Tên chủ nhóm Người quản lý gia đình', current: true, role: 'manager' },
    ...emails.map(email => ({ text: 'Nguyễn An ' + email + ' Thành viên', role: 'member' })),
  ];
  return analyzeSnapshot({ url: 'https://myaccount.google.com/family/details', readyState: 'complete', identity: { email: manager },
    text: 'Gia đình của bạn trên Google\n' + familyRows.map(row => row.text).join('\n'),
    familyRows, familyCurrentRole: 'manager', familyRowsComplete: complete });
}

async function setup(store) {
  store ||= await new HubStore(await directory()).initialize();
  const pair = await store.pair({ code: store.createPairing({ name: 'Work' }).code, instanceId: crypto.randomUUID() });
  const { id, secret } = pair;
  async function sync(family) {
    await store.enqueue({ connectorId: id });
    const { job } = await store.poll(id, secret, options);
    const email = family.detectedEmail;
    await store.report(id, secret, { jobId: job.id, discovered: [{ email }], result: { email, family }, status: 'done' });
    await store.releaseExecution(id, secret, { jobId: job.id, cleaned: true });
  }
  await sync(group());
  const row = store.state.familyMemberships[0];
  const schedule = { id: row.id, previousExpiresAt: null, expiresAt: new Date(Date.now() + 60000).toISOString(), confirmed: true };
  return { store, id, secret, sync, schedule };
}

function immediate(store) {
  const { id, managerEmail, memberEmail, connectorId, expiresAt, lastSeenAt } = store.state.familyMemberships[0];
  return { id, managerEmail, memberEmail, connectorId, previousExpiresAt: expiresAt, lastSeenAt, confirm: true };
}

test('remove now binds target and profile with and without a schedule, then verifies removal before closing membership', async () => {
  for (const scheduled of [false, true]) {
    const { store, id, secret, schedule } = await setup();
    if (scheduled) await store.setFamilySchedule(schedule);
    const data = immediate(store);
    for (const invalid of [{ confirm: false }, { memberEmail: owner }, { connectorId: 'wrong' }, { lastSeenAt: null }]) {
      await assert.rejects(store.removeNow({ ...data, ...invalid }));
    }
    const first = await store.removeNow(data);
    await assert.rejects(store.removeNow(data));
    await store.cancelJob(first.jobId);
    assert.equal(store.state.familyMemberships[0].status, scheduled ? 'scheduled' : 'active');
    assert.equal(store.state.familyMemberships[0].expiresAt, data.previousExpiresAt);
    await store.removeNow(data);
    const { job } = await store.poll(id, secret, options);
    assert.equal(job.immediate, true);
    const auth = { jobId: job.id, membershipId: data.id, memberEmail: member, email: owner, expiresAt: job.expiresAt, phase: 'preflight' };
    await assert.rejects(store.authorizeRemoval(id, secret, { ...auth, expiresAt: data.previousExpiresAt }));
    await store.authorizeRemoval(id, secret, auth);
    await store.authorizeRemoval(id, secret, { ...auth, phase: 'confirm' });
    await assert.rejects(store.cancelJob(job.id));
    await store.report(id, secret, { jobId: job.id, status: 'done', removal: { outcome: 'removed', family: group(owner, []) } });
    assert.equal(store.state.familyMemberships[0].removedNow, true);
    assert.equal(store.state.familyMemberships[0].status, 'ended');
    await assert.rejects(store.removeNow(data));
  }
});

test('invitation requires confirmation and cannot send twice, even with a duplicate connector poll', async () => {
  const { store, id, secret } = await setup();
  const target = 'new@example.org';
  const data = { id: store.state.accounts[0].id, memberEmail: target, confirm: true };
  await assert.rejects(store.inviteMember(data));
  const client = { health: { ...health, familyInvites: true } };
  await store.heartbeat(id, secret, client);
  for (const invalid of [{ confirm: false }, { memberEmail: owner }, { memberEmail: member }, { memberEmail: 'bad' }]) {
    await assert.rejects(store.inviteMember({ ...data, ...invalid }));
  }
  await store.inviteMember(data);
  await assert.rejects(store.inviteMember(data));
  const { job } = await store.poll(id, secret, client);
  const replay = (await store.poll(id, secret, client)).job;
  const auth = { jobId: job.id, email: owner, memberEmail: target };
  await assert.rejects(store.authorizeInvite(id, secret, { ...auth, memberEmail: member }));
  const steps = [];
  const ops = {
    inspectAccount: async () => steps.includes('send') ? group(owner, [member, target]) : group(),
    backgroundPage: async () => ({ id: 42 }), closeWorkTab: async () => {}, wait: async () => {},
    screen: async (tab, manager, recipient, step) => {
      assert.equal(manager, owner);
      assert.equal(recipient, target);
      steps.push(step);
      return { recipient, documentId: 'demo' };
    },
    authorize: async () => (await store.authorizeInvite(id, secret, auth)).authorized,
  };
  assert.equal((await inviteFamilyMember(replay, ops)).outcome, 'review');
  const invitation = await inviteFamilyMember(job, ops);
  assert.equal(invitation.outcome, 'sent');
  assert.deepEqual(steps, ['open','fill','select','check','send']);
  await assert.rejects(store.authorizeInvite(id, secret, auth));
  await store.report(id, secret, { jobId: job.id, status: 'done', invitation });
  assert.equal(store.state.jobs.at(-1).status, 'done');
  assert.equal(store.state.accounts[0].family.count, 3);
});

test('expired immediate commands cannot be executed later or restart a previously paused schedule', async () => {
  const { store, id, secret, schedule } = await setup();
  await store.setFamilySchedule(schedule);
  store.state.familyMemberships[0].status = 'review';
  const { jobId } = await store.removeNow(immediate(store));
  store.state.jobs.find(j => j.id === jobId).requestUntil = new Date(0).toISOString();
  assert.equal((await store.poll(id, secret, options)).job, null);
  assert.equal(store.state.familyMemberships[0].status, 'review');
});

test('a complete roster requires a unique email for each member and the exact manager, independent of similar names', () => {
  const roster = group(owner, [member, 'second@example.com']).data;
  assert.equal(isVerifiedFamilyRoster(roster, owner), true);
  assert.equal(isVerifiedFamilyRoster(roster, member), false);
  for (const emails of [[member, member], [''], ['pe***n@example.com'], ['a@example.com other@example.com']]) {
    assert.equal(isVerifiedFamilyRoster(group(owner, emails).data, owner), false);
  }
  assert.equal(group(owner, [member], false).data.roster.complete, false);
});

test('history preserves each period across profiles, transitions and rejoining; partial readings never close it', async () => {
  const { store, sync, schedule } = await setup();
  await store.setFamilySchedule(schedule);
  await sync(group(owner, [], false));
  assert.equal(store.publicState().familyMemberships[0].leftAt, null);
  assert.equal(store.publicState().familyMemberships[0].canSchedule, false);
  await sync(group());
  assert.equal(store.state.familyMemberships[0].expiresAt, schedule.expiresAt);
  await sync(group('next@example.com'));
  await sync(group());
  const rows = store.publicState().familyMemberships;
  assert.deepEqual(rows.map(row => row.managerEmail), [owner, 'next@example.com', owner]);
  assert.deepEqual(rows.map(row => row.status), ['ended', 'ended', 'active']);
  assert.ok(rows[0].leftAt && rows[1].leftAt);
  assert.equal(rows[2].expiresAt, null);
  assert.notEqual(rows[0].id, rows[2].id);
  assert.deepEqual((await new HubStore(store.directory).initialize()).publicState().familyMemberships, rows);
});

test('the period is validated against the deadline and its history survives cancellation and restart', async () => {
  const { store, schedule } = await setup();
  const period = { startsAt: new Date(Date.parse(schedule.expiresAt) - 30 * 86400000).toISOString(), days: 30 };
  for (const days of [0, 1.2, 31, '30']) {
    await assert.rejects(store.setFamilySchedule({ ...schedule, period: { ...period, days } }), /không khớp/);
  }
  await store.setFamilySchedule({ ...schedule, period });
  const restored = await new HubStore(store.directory).initialize();
  assert.deepEqual(restored.publicState().familyMemberships[0].period, period);
  await restored.setFamilySchedule({ ...schedule, previousExpiresAt: schedule.expiresAt, expiresAt: null });
  const row = restored.publicState().familyMemberships[0];
  assert.equal(row.period, null);
  assert.deepEqual(row.history.find(event => event.kind === 'scheduled').period, period);
});

test('two profiles of one manager share history without moving an existing schedule', async () => {
  const first = await setup();
  await first.store.setFamilySchedule(first.schedule);
  const second = await setup(first.store);
  assert.notEqual(first.id, second.id);
  assert.equal(first.store.state.familyMemberships.length, 1);
  assert.equal(first.store.state.familyMemberships[0].connectorId, first.id);
  await first.store.removeAccount({ id: first.store.state.accounts[0].id, confirmed: true });
  assert.equal(first.store.state.familyMemberships[0].status, 'review');
  assert.deepEqual(await first.store.queueDueRemovals(Date.now() + 120000), []);
});

test('a recently closed profile only reserves a window once offline, and a fresh connector can claim directly', async () => {
  for (const online of [true, false]) {
    const { store, id, secret, schedule } = await setup();
    const connector = store.state.connectors[0];
    connector.inventoryId = 'demo-profile';
    const now = Date.parse(schedule.expiresAt);
    connector.lastSeenAt = schedule.expiresAt;
    await store.setFamilySchedule(schedule);
    await store.queueDueRemovals(now);
    assert.equal(await store.prepareProfileLaunch({ now }), null);
    assert.equal(store.profileLaunches.length, 0);
    if (online) {
      const { job } = await store.poll(id, secret, options);
      assert.equal(job.kind, 'remove-member');
      assert.equal(job.claimed, true);
      assert.equal(store.launchRequests.size, 0);
    } else {
      const launch = await store.prepareProfileLaunch({ now: now + ONLINE_MS });
      assert.equal(launch.needsLaunch, true);
      assert.equal(launch.inventoryId, 'demo-profile');
      assert.equal(store.profileLaunches.length, 1);
    }
  }
});

test('renewal cancels an obsolete queued action; pause, duplicate ticks, old workers and stale edits are guarded', async () => {
  const { store, id, secret, schedule } = await setup();
  const due = Date.parse(schedule.expiresAt);
  await assert.rejects(store.setFamilySchedule({ ...schedule, confirmed: false }));
  await assert.rejects(store.setFamilySchedule({ ...schedule, expiresAt: new Date(0).toISOString() }));
  await assert.rejects(store.enqueue({ kind: 'remove-member' }));
  await store.setFamilySchedule(schedule);
  await assert.rejects(store.setFamilySchedule(schedule), /thay đổi/);
  assert.deepEqual(await store.queueDueRemovals(due - 1), []);
  await store.pauseScheduler(true);
  assert.deepEqual(await store.queueDueRemovals(due), []);
  await store.pauseScheduler(false);
  const ticks = await Promise.all([store.queueDueRemovals(due), store.queueDueRemovals(due)]);
  assert.deepEqual(ticks.flat(), [id]);
  assert.equal((await store.poll(id, secret, { health: readyHealth() })).job, null);
  await store.heartbeat(id, secret, options);
  const next = new Date(due + 60000).toISOString();
  await store.setFamilySchedule({ ...schedule, expiresAt: next, previousExpiresAt: schedule.expiresAt });
  assert.equal((await store.poll(id, secret, options)).job, null);
  assert.equal(store.state.familyMemberships[0].status, 'scheduled');
  await store.setFamilySchedule({ ...schedule, expiresAt: null, previousExpiresAt: next });
  assert.deepEqual(await store.queueDueRemovals(due + 120000), []);
  assert.deepEqual(store.state.familyMemberships[0].history.map(item => item.kind),
    ['observed', 'scheduled', 'queued', 'rescheduled', 'cancelled']);
});

test('one-use authorization checks time, job, target, active manager and profile; closing a period requires fresh evidence', async t => {
  const { store, id, secret, schedule } = await setup();
  await store.setFamilySchedule(schedule);
  const due = Date.parse(schedule.expiresAt);
  await store.queueDueRemovals(due);
  const { job } = await store.poll(id, secret, options);
  assert.equal(job.kind, 'remove-member');
  const auth = { jobId: job.id, memberEmail: member, email: owner, membershipId: schedule.id, expiresAt: schedule.expiresAt, phase: 'preflight' };
  await assert.rejects(store.authorizeRemoval(id, secret, auth));
  t.mock.method(Date, 'now', () => due);
  await assert.rejects(store.authorizeRemoval(id, 'other', auth));
  await assert.rejects(store.authorizeRemoval(id, secret, { ...auth, memberEmail: 'other@example.com' }));
  await assert.rejects(store.authorizeRemoval(id, secret, { ...auth, expiresAt: null }));
  await assert.rejects(store.authorizeRemoval(id, secret, { ...auth, phase: 'unknown' }));
  await assert.rejects(store.authorizeRemoval(id, secret, { ...auth, phase: 'confirm' }));
  assert.deepEqual(await store.authorizeRemoval(id, secret, auth), { authorized: true });
  await assert.rejects(store.authorizeRemoval(id, secret, auth));
  const confirm = { ...auth, phase: 'confirm' };
  assert.deepEqual(await store.authorizeRemoval(id, secret, confirm), { authorized: true });
  await assert.rejects(store.authorizeRemoval(id, secret, confirm));
  await assert.rejects(store.cancelJob(job.id));
  await assert.rejects(store.removeProfile({ connectorId: id, confirmed: true }), /kết quả gỡ/);
  await assert.rejects(store.removeAccount({ id: store.state.accounts[0].id, confirmed: true }), /kết quả gỡ/);
  await store.report(id, secret, { jobId: job.id, status: 'done', removal: { outcome: 'removed', family: group(owner, []) } });
  const row = store.publicState().familyMemberships[0];
  assert.equal(row.status, 'ended');
  assert.equal(row.endReason, 'removed');
  assert.equal(store.state.accounts[0].family.count, 1);
  await store.releaseExecution(id, secret, { jobId: job.id, cleaned: true });
  assert.deepEqual(await store.queueDueRemovals(due + 1), []);
});

test('unverified success and interrupted removals are sent for review without replay', async () => {
  for (const interrupted of [false, true]) {
    const { store, id, secret, schedule } = await setup();
    await store.setFamilySchedule(schedule);
    await store.queueDueRemovals(Date.parse(schedule.expiresAt));
    const { job } = await store.poll(id, secret, options);
    if (!interrupted) {
      await store.report(id, secret, { jobId: job.id, status: 'done', removal: { outcome: 'removed', family: group(owner, []) } });
    }
    const loaded = await new HubStore(store.directory).initialize();
    assert.equal(loaded.state.familyMemberships[0].status, 'review');
    assert.equal(loaded.state.familyMemberships[0].leftAt, null);
    assert.deepEqual(await loaded.queueDueRemovals(Date.now() + 120000), []);
    assert.equal((await loaded.poll(id, secret, options)).cleanupJobId, job.id);
  }
});

test('legacy data migrates without guessing memberships from diagnostic lines', async () => {
  const { store } = await setup();
  const saved = JSON.parse(await readFile(store.file, 'utf8'));
  delete saved.familyMemberships;
  delete saved.accounts[0].family.roster;
  await writeFile(store.file, JSON.stringify(saved));
  const migrated = await new HubStore(store.directory).initialize();
  assert.deepEqual(migrated.publicState().familyMemberships, []);
  assert.equal(migrated.state.accounts[0].family.count, 2);
});

test('schedules require a dashboard session and CSRF; the running hub dispatches persisted deadlines', async t => {
  const hub = await createHub({ port: 0, inventoryProvider: async () => [], directory: await directory() });
  t.after(() => hub.close());
  const { id, secret, schedule } = await setup(hub.store);
  const page = await fetch(hub.origin);
  const Cookie = page.headers.get('set-cookie').split(';')[0];
  const requestState = () => fetch(hub.origin + '/api/state', { headers: { Cookie } }).then(response => response.json());
  const { csrf } = await requestState();
  const post = token => fetch(hub.origin + '/api/family/schedule', { method: 'POST', body: JSON.stringify(schedule),
    headers: { Cookie, Origin: hub.origin, 'Content-Type': 'application/json', 'X-Hub-CSRF': token } });
  assert.equal((await post('bad')).status, 403);
  assert.equal((await post(csrf)).status, 200);
  t.mock.method(Date, 'now', () => Date.parse(schedule.expiresAt));
  await new Promise(resolve => setTimeout(resolve, 1300));
  const state = await requestState();
  assert.equal(state.familyMemberships[0].status, 'queued');
  const { job } = await hub.store.poll(id, secret, options);
  await hub.store.cancelJob(job.id);
  assert.equal((await requestState()).familyMemberships[0].status, 'review');
});
