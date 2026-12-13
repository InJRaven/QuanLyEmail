import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { HubStore } from '../hub/store.mjs';
import { readyHealth } from './support.js';

const email = 'owner@example.com';
const memberEmail = 'member@example.com';
const options = { health: { ...readyHealth(), familySchedules: true } };

function group(present = true) {
  const members = [{ email, status: 'active', role: 'manager' }];
  if (present) members.push({ email: memberEmail, status: 'active', role: 'member' });
  return { pageUrl: 'https://myaccount.google.com/family/details', detectedEmail: email,
    data: { status: 'member', role: 'manager', count: members.length, pendingCount: 0, roster: { complete: true, members } } };
}

async function setup(t, authorized = false) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'gmail-center-verification-'));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 4 }));
  const store = await new HubStore(dir).initialize();
  const { id, secret } = await store.pair({ code: store.createPairing({ name: 'Test' }).code, instanceId: crypto.randomUUID() });
  await store.enqueue({ connectorId: id });
  const { job: sync } = await store.poll(id, secret, options);
  await store.report(id, secret, { jobId: sync.id, discovered: [{ email }], result: { email, family: group() }, status: 'done' });
  await store.releaseExecution(id, secret, { jobId: sync.id, cleaned: true });
  const row = store.state.familyMemberships[0];
  await store.removeNow({ ...row, previousExpiresAt: null, confirm: true });
  const { job } = await store.poll(id, secret, options);
  const authorize = phase => store.authorizeRemoval(id, secret, { phase, jobId: job.id, membershipId: row.id, memberEmail, email, expiresAt: job.expiresAt });
  if (authorized) {
    await authorize('preflight');
    await authorize('confirm');
  }
  const wait = () => store.report(id, secret, { jobId: job.id, status: 'running', verificationRequired: true });
  const finish = family => store.report(id, secret, { jobId: job.id, status: 'partial', removal: { outcome: 'verified-check', family } });
  assert.deepEqual(await wait(), { accepted: true });
  return { store, dir, wait, authorize, finish, current: () => store.state.jobs.find(j => j.id === job.id) };
}

test('verification heartbeats keep one waiting event and revoke removal authorization', async t => {
  const { store, wait, authorize, current, finish } = await setup(t);
  const at = current().verificationAt;
  assert.ok(Number.isFinite(Date.parse(at)));
  await wait();
  assert.equal(current().status, 'running');
  assert.equal(current().verificationAt, at);
  assert.ok(current().updatedAt >= at);
  assert.equal(store.state.familyMemberships[0].history.filter(event => event.kind === 'verification').length, 1);
  await assert.rejects(authorize('preflight'));
  await assert.rejects(authorize('confirm'));
  await finish(group());
  assert.equal(current().verificationResult, 'present');
  assert.equal(current().status, 'partial');
  assert.equal(store.state.familyMemberships[0].status, 'review');
  assert.equal(store.state.executionSlots[0].phase, 'cleanup');
  await assert.rejects(wait());
  await assert.rejects(finish(group(false)));
});

test('verified absence updates owner and history without claiming the worker removed anyone', async t => {
  for (const authorized of [true, false]) {
    const { store, current, finish } = await setup(t, authorized);
    const family = group(false);
    if (!authorized) family.data = { status: 'none', count: 0, pendingCount: 0 };
    await finish(family);
    assert.equal(current().verificationResult, 'absent');
    assert.equal(current().status, 'done');
    assert.equal(current().removalOutcome, 'absent');
    assert.equal(store.state.accounts[0].family.count, family.data.count);
    assert.equal(store.state.familyMemberships[0].history.at(-1).kind, 'absent');
    assert.equal(store.state.familyMemberships[0].status, 'ended');
  }
});

test('missing, conflicting or incomplete readings cannot close membership or overwrite the roster', async t => {
  const partial = group(false);
  partial.data.roster.complete = false;
  const wrongManager = group(false);
  wrongManager.data.roster.members[0].email = 'other@example.com';
  for (const family of [null, partial, wrongManager, { ...group(false), detectedEmail: 'other@example.com' },
    { ...group(false), pageUrl: 'https://accounts.google.com/' }, { ...group(false), detectedEmail: '' }]) {
    const { store, current, finish } = await setup(t, true);
    const before = structuredClone(store.state.accounts[0].family);
    await finish(family);
    assert.equal(current().verificationResult, 'unknown');
    assert.equal(current().status, 'partial');
    assert.deepEqual(store.state.accounts[0].family, before);
    assert.equal(store.state.familyMemberships[0].status, 'review');
  }
});

test('restart while waiting interrupts the job without replay', async t => {
  const { dir, current } = await setup(t);
  const { state } = await new HubStore(dir).initialize();
  const job = state.jobs.find(item => item.id === current().id);
  assert.equal(job.status, 'interrupted');
  assert.equal(job.verificationResult, 'unknown');
  assert.equal(state.familyMemberships[0].status, 'review');
  assert.equal(state.familyMemberships[0].jobId, null);
});
