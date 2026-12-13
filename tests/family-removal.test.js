import test from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { analyzeSnapshot } from '../extension/lib/analyzer.js';
import { enrichMemberEmails, inspectMemberScreen, removeDueMember } from '../extension/lib/family-removal.js';

const manager = 'owner@example.com';
const member = 'person@example.com';
const other = 'other@example.com';
const base = 'https://myaccount.google.com/family/';
const detail = base + 'member/second';
const due = { id: 'job', kind: 'remove-member', claimed: true, membershipId: 'membership',
  email: manager, memberEmail: member, expiresAt: new Date(0).toISOString() };

// Both members have the same name. The scheduled email belongs to the second card.
function snapshot(includeTarget = true) {
  const familyRows = [{ role: 'manager', current: true, text: 'Owner Family manager' },
    { role: 'member', text: 'An ' + other + ' Family member', memberUrl: base + 'member/first' }];
  if (includeTarget) familyRows.push({ role: 'member', text: 'An ' + member + ' Family member', memberUrl: detail });
  return { url: base + 'details', identity: { email: manager }, readyState: 'complete',
    text: 'Gia đình của bạn trên Google\n' + familyRows.map(row => row.text).join('\n'),
    familyCurrentRole: 'manager', familyRowsComplete: true, familyRows };
}

function fixture({ before = snapshot(), after = snapshot(false), deny, mismatch, failure } = {}) {
  const calls = [];
  const worker = {
    async inspectAccount(email, kind, options) {
      assert.equal(email, manager);
      assert.equal(kind, 'family');
      calls.push(options ? 'before' : 'after');
      options?.onFamilySnapshot(before);
      return analyzeSnapshot(options ? before : after);
    },
    async backgroundPage(url) {
      assert.equal(url, detail + '?authuser=owner%40example.com');
      calls.push('tab');
      return { id: 15 };
    },
    async closeWorkTab(id) { assert.equal(id, 15); calls.push('close'); },
    async inspectScreen(id, url, owner, target, step, documentId) {
      assert.equal(id, 15);
      assert.equal(new URL(url).pathname, '/family/member/second');
      assert.equal(owner, manager);
      assert.equal(target, member);
      assert.equal(documentId, step === 'select' ? undefined : 'doc');
      calls.push(step);
      if (failure === step) throw new Error('Document changed');
      return { email: mismatch === step ? other : member, matched: true, documentId: 'doc' };
    },
    async authorize(phase) { calls.push('authorize-' + phase); return phase !== deny; },
  };
  return { calls, worker, run: job => removeDueMember({ ...due, ...job }, worker) };
}

test('only the scheduled email is selected, authorized twice, confirmed once and verified absent after removal', async () => {
  const { run, calls } = fixture();
  const result = await run();
  assert.equal(result.outcome, 'removed');
  assert.deepEqual(result.family.data.roster.members.map(row => row.email), [manager, other]);
  assert.deepEqual(calls, ['before', 'tab', 'select', 'authorize-preflight', 'open', 'check', 'authorize-confirm', 'confirm', 'close', 'after']);
});

test('verification after confirmation keeps the tab without retrying or closing it', async () => {
  const { run, worker, calls } = fixture();
  worker.checkChallenge = async id => id === 15;
  worker.onVerification = async id => calls.push('hold-' + id);
  assert.equal((await run()).outcome, 'review');
  assert.deepEqual(calls.slice(-3), ['authorize-confirm', 'confirm', 'hold-15']);
  assert.equal(calls.filter(step => step === 'confirm').length, 1);
});

test('unclaimed, early, stale or self-targeting jobs do not inspect any account', async () => {
  for (const job of [{ claimed: false }, { expiresAt: new Date(Date.now() + 60000).toISOString() },
    { expiresAt: 'invalid' }, { membershipId: '' }, { memberEmail: manager }, { kind: 'sync' }]) {
    const { run, calls } = fixture();
    assert.equal((await run(job)).outcome, 'review');
    assert.deepEqual(calls, []);
  }
});

test('only a complete roster with the right manager can prove the member was already absent', async () => {
  for (const [changes, expected] of [[{}, 'absent'], [{ familyRowsComplete: false }, 'review'],
    [{ identity: { email: other } }, 'review'], [{ identity: { email: manager, ambiguous: true } }, 'review']]) {
    const { run, calls } = fixture({ before: { ...snapshot(false), ...changes } });
    assert.equal((await run()).outcome, expected);
    assert.deepEqual(calls, ['before']);
  }
});

test('ambiguous, supervised, invited or untrusted cards cannot open a detail tab', async () => {
  for (const patch of [{ ambiguous: true }, { invitation: 'pending' },
    { text: 'An (Family Link) ' + member + ' Family member' }, { text: 'An ' + other + ' Family member' },
    { memberUrl: '' }, { memberUrl: base + 'member/first' }, { memberUrl: detail + '?next=other' },
    { memberUrl: 'https://myaccount.google.com.example.org/family/member/second' }]) {
    const before = snapshot();
    Object.assign(before.familyRows[2], patch);
    const { run, calls } = fixture({ before });
    assert.equal((await run()).outcome, 'review');
    assert.deepEqual(calls, ['before']);
  }
});

test('either authorization can stop the job, including cancellation while the confirmation is open', async () => {
  for (const [options, last] of [[{ mismatch: 'select' }, 'select'], [{ deny: 'preflight' }, 'authorize-preflight'],
    [{ mismatch: 'check' }, 'check'], [{ deny: 'confirm' }, 'authorize-confirm']]) {
    const { run, calls } = fixture(options);
    assert.equal((await run()).outcome, 'review');
    assert.deepEqual(calls.slice(-2), [last, 'close']);
    assert.ok(!calls.includes('confirm'));
  }
  const { run, calls } = fixture({ failure: 'check' });
  await assert.rejects(run(), /Document changed/);
  assert.deepEqual(calls.slice(-2), ['check', 'close']);
});

test('a click followed by a roster still containing the member requires review without a second click', async () => {
  const { run, calls } = fixture({ after: snapshot() });
  assert.equal((await run()).outcome, 'review');
  assert.equal(calls.at(-1), 'after');
  assert.equal(calls.filter(step => step === 'confirm').length, 1);
});

// Run the serialized injected function with isolated DOM objects and no Chrome session.
function screen(step, { owner = manager, address = member, target = member, dialog = step === 'check' || step === 'confirm',
  action = dialog ? 'Xóa' : 'Xóa thành viên', copies = 1, disabled = false, prompt = false,
  heading = 'Xóa thành viên', main = true, outsideHeading = false, url = detail,
  func = inspectMemberScreen, args = [detail, manager, target, step] } = {}) {
  let clicks = 0;
  const element = { getClientRects: () => [{}], closest: () => null, getAttribute: () => null };
  const control = { ...element, getAttribute: key => key === 'aria-label' ? 'Tài khoản Google: Owner (' + owner + ')' : null };
  const buttons = Array.from({ length: copies }, () => ({ ...element, innerText: action, disabled, click() { clicks++; } }));
  const section = { ...element, innerText: [outsideHeading ? '' : heading, address, action].join('\n'),
    querySelector: () => prompt ? {} : null, querySelectorAll: () => buttons };
  const document = { readyState: 'complete', body: section, querySelectorAll(selector) {
    if (selector.startsWith('header')) return owner ? [control] : [];
    if (selector.startsWith('h1')) return heading ? [{ ...element, innerText: heading }] : [];
    if (selector.startsWith('dialog')) return dialog ? [section] : [];
    if (selector.startsWith('main')) return main ? [section] : [];
    return [];
  } };
  const inspect = runInNewContext('(' + func.toString() + ')', {
    document, location: new URL(url), URL, getComputedStyle: () => ({ visibility: 'visible', opacity: '1' }),
  });
  const result = inspect(...args);
  return { ...result, clicks };
}

function mockChrome(t, pageContent) {
  const previous = globalThis.chrome;
  t.after(() => { if (previous === undefined) delete globalThis.chrome; else globalThis.chrome = previous; });
  const opened = [], closed = [], reads = [];
  const tabs = {
    async backgroundPage(url) { return { id: opened.push(url) }; },
    async closeWorkTab(id) { closed.push(id); },
  };
  globalThis.chrome = {
    tabs: { async get(id) { return { status: 'complete', url: opened[id - 1] }; } },
    scripting: { async executeScript({ target, func, args }) {
      const url = opened[target.tabId - 1];
      const page = new URL(url).pathname.split('/').at(-1);
      reads.push([page, args[3]]);
      const result = screen(args[3], { func, args, url, ...pageContent(page) });
      return [{ frameId: 0, documentId: 'doc-' + target.tabId, result }];
    } },
  };
  return { tabs, opened, closed, reads };
}

test('Google verification stops removal before confirmation and does not retry', async t => {
  const { tabs, closed } = mockChrome(t, () => ({}));
  const phases = [];
  const worker = { ...tabs, authorize: async phase => { phases.push(phase); return true; },
    inspectAccount: async (_, kind, options) => { const s = snapshot(); options.onFamilySnapshot(s); return analyzeSnapshot(s); } };
  globalThis.chrome.tabs.get = async () => ({ status: 'complete', url: 'https://accounts.google.com/' });
  const result = await removeDueMember(due, worker);
  assert.equal(result.outcome, 'review');
  assert.match(result.message, /Cần xác minh Google/);
  assert.deepEqual(phases, []);
  assert.deepEqual(closed, [1]);
  const prompt = screen('confirm', { prompt: true });
  assert.equal(prompt.reason, 'verification-required');
  assert.equal(prompt.clicks, 0);
});

test('name-only twins resolve through their own detail pages while wrong, failed and missing pages stay unresolved', async t => {
  const { tabs, opened, closed, reads } = mockChrome(t, page => {
    if (page === 'failed') throw new Error('Tab closed');
    return { owner: page === 'wrong' ? other : manager, address: page === 'first' ? other : member };
  });
  const data = snapshot();
  for (const row of data.familyRows.slice(1)) Object.assign(row, { text: 'An Family member', name: 'An' });
  const collect = async () => {
    data.text = 'Gia đình của bạn trên Google\n' + data.familyRows.map(row => row.text).join('\n');
    return analyzeSnapshot(await enrichMemberEmails(data, manager, tabs)).data.roster;
  };
  const complete = await collect();
  assert.equal(complete.complete, true);
  assert.deepEqual(complete.members.map(row => row.email), [manager, other, member]);
  for (const page of ['wrong', 'failed', '']) {
    data.familyRows.push({ role: 'member', text: 'An Family member', name: 'An', memberUrl: page && base + 'member/' + page });
  }
  const partial = await collect();
  assert.equal(partial.complete, false);
  assert.deepEqual(partial.members.map(row => row.email), [manager, other, member, '', '', '']);
  assert.deepEqual(reads, ['first', 'second', 'wrong', 'failed'].map(page => [page, 'read']));
  assert.ok(opened.every(url => new URL(url).searchParams.get('authuser') === manager));
  assert.deepEqual(closed, [1, 2, 3, 4]);
});

const trackedDetail = base + 'member/g/123456789012345678901?utm_source=OGB&utm_medium=app';
const detailName = 'Nguyễn An';
const detailHeading = 'Chi tiết về thành viên gia đình';
const noHeader = { owner: '', heading: detailHeading, outsideHeading: true, address: [detailName, member, 'Thành viên'].join('\n') };

test('a unique link from the verified manager roster can resolve a Vietnamese detail page without a header', async t => {
  const { tabs, opened, closed, reads } = mockChrome(t, () => noHeader);
  const observed = snapshot(false);
  const card = { role: 'member', name: detailName, text: detailName + ' Thành viên', memberUrl: trackedDetail };
  observed.familyRows[1] = card;
  observed.text = 'Gia đình của bạn trên Google\n' + observed.familyRows.map(row => row.text).join('\n');
  const enrich = reading => enrichMemberEmails(reading, manager, tabs);
  for (const changes of [
    { familyRowsComplete: false }, { familyCurrentRole: 'member' }, { identity: { email: other } },
    { familyRows: [...observed.familyRows, { ...card, memberUrl: trackedDetail.replace('/family/', '/u/2/family/').split('?')[0] }] },
    { familyRows: [{ ...card, memberUrl: trackedDetail + '&next=external' }] },
    { familyRows: [{ ...card, memberUrl: trackedDetail.replace('myaccount.google.com', 'example.org') }] },
  ]) {
    const data = await enrich(structuredClone({ ...observed, ...changes }));
    assert.ok(data.familyRows.every(row => !row.email));
  }
  assert.deepEqual(opened, []);
  const roster = analyzeSnapshot(await enrich(observed)).data.roster;
  assert.deepEqual(roster.members.map(row => row.email), [manager, member]);
  assert.deepEqual(reads, [['123456789012345678901', 'read']]);
  assert.equal(new URL(opened[0]).searchParams.get('authuser'), manager);
  assert.ok(!opened[0].includes('utm_'));
  assert.deepEqual(closed, [1]);
});

test('headerless member details require the matching name, role and title and never authorize a click', () => {
  const inspect = (step, patch = {}) => screen(step, { ...noHeader, url: trackedDetail,
    args: [trackedDetail, manager, step === 'read' ? '' : member, step, detailName], ...patch });
  assert.deepEqual(inspect('read'), { email: member, clicks: 0 });
  assert.deepEqual(inspect('read', { main: false, url: trackedDetail.replace('/family/', '/u/2/family/') }), { email: member, clicks: 0 });
  for (const patch of [{ owner: other }, { heading: '' }, { address: 'An\n' + member + '\nThành viên' },
    { args: [trackedDetail, manager, '', 'read'] }, { address: noHeader.address + '\n' + noHeader.address },
    { address: detailName + '\n' + member }, { address: detailName + '\n' + member + '\nNgười quản lý gia đình' }]) {
    assert.equal(inspect('read', patch).email, undefined, JSON.stringify(patch));
  }
  for (const step of ['select', 'open', 'check', 'confirm']) {
    const result = inspect(step, { action: 'Xóa thành viên' });
    assert.equal(result.matched, undefined);
    assert.equal(result.clicks, 0);
  }
});

test('serialized inspector reads without clicks and only clicks the exact, enabled control on the correct screen', () => {
  assert.deepEqual(screen('read', { target: '' }), { email: member, clicks: 0 });
  for (const step of ['select', 'open', 'check', 'confirm']) {
    assert.deepEqual(screen(step), { email: member, matched: true, clicks: ['open', 'confirm'].includes(step) ? 1 : 0 });
  }
  assert.equal(screen('confirm', { heading: 'Remove from family group', action: 'Remove' }).clicks, 1);
});

test('serialized inspector rejects partial addresses, extra identities, sensitive prompts and ambiguous controls', () => {
  for (const address of ['p***n@example.com', 'p…n@example.com', 'á' + member, member + '2',
    member + ' ' + other, member + ' broken@', member + '\u200b']) {
    assert.equal(screen('read', { target: '', address }).email, undefined);
    assert.equal(screen('confirm', { address }).clicks, 0);
  }
  for (const patch of [{ owner: other }, { owner: manager + ' ' + other }, { owner: 'á' + manager },
    { address: other }, { address: manager }, { target: '' }, { copies: 0 }, { copies: 2 }, { disabled: true },
    { prompt: true }, { heading: 'Xóa thành viên đang được giám sát' }, { heading: 'Xóa nhóm gia đình' },
    { action: 'Delete account' }, { url: base + 'member/first' }, { url: 'https://example.org/family/member/second' }]) {
    for (const step of ['open', 'confirm']) assert.equal(screen(step, patch).clicks, 0, JSON.stringify(patch));
  }
  assert.equal(screen('open', { dialog: true }).clicks, 0);
  assert.equal(screen('confirm', { dialog: false }).clicks, 0);
});
