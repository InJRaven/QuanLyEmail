import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { jobDiscoveryWarning, jobPhase, jobProgress, jobReadStatus, jobResultStatus, jobStatusLabel, jobWaitReason, queueView } from '../extension/lib/domain.js';
import { HubStore } from '../hub/store.mjs';

const history = count => Array.from({ length: count }, (_, index) => ({ id: `history-${index}`, connectorId: 'profile', kind: 'sync', status: 'done' }));

test('all active jobs stay ahead of recent history, including old queued jobs and completed jobs still cleaning up', () => {
  const jobs = [
    { id: 'old-queued', status: 'queued' }, { id: 'cleanup', status: 'partial' },
    { id: 'running', status: 'running' }, { id: 'new-queued', status: 'queued' }, ...history(30),
  ];
  const original = structuredClone(jobs);
  const slots = [{ jobId: 'cleanup', phase: 'cleanup' }];
  const view = queueView(jobs, slots);
  assert.deepEqual(view.counts, { queued: 2, running: 1, cleanup: 1, finished: 30 });
  assert.deepEqual(view.active.map(item => item.job.id), ['running', 'cleanup', 'old-queued', 'new-queued']);
  assert.equal(view.history.length, 20);
  assert.equal(view.historyCount, 30);
  assert.equal(view.history[0].job.id, 'history-29');
  assert.deepEqual(jobs, original, 'Rendering must not change queued operations or results.');
  assert.equal(jobPhase(jobs[1], []), 'finished', 'Only a current cleanup slot holds a finished job in the active group.');
});

test('empty queues and every terminal result are counted without treating them all as successful', () => {
  assert.deepEqual(queueView().counts, { queued: 0, running: 0, cleanup: 0, finished: 0 });
  const jobs = ['done', 'partial', 'error', 'interrupted'].map(status => ({ id: status, status }));
  assert.equal(queueView(jobs).counts.finished, 4);
  for (const job of jobs) assert.equal(jobPhase(job), 'finished');
});

test('a cleanup hold for a removed profile remains visible without inventing the hidden job result', () => {
  const view = queueView([], [{ jobId: 'hidden', connectorId: 'removed', phase: 'cleanup', claimedAt: '2026-11-23T12:00:00.000Z' }]);
  assert.deepEqual(view.counts, { queued: 0, running: 0, cleanup: 1, finished: 0 });
  assert.equal(view.active[0].slotOnly, true);
  assert.equal(view.active[0].job.status, undefined);
  assert.equal(view.active[0].job.connectorId, 'removed');
});

test('progress uses valid reported account counts only; discovery, unknown totals and invalid numbers never invent a percentage', () => {
  const job = { kind: 'sync', status: 'running', completed: 1, total: 3 };
  assert.deepEqual(jobProgress(job), { completed: 1, total: 3 });
  assert.deepEqual(jobProgress({ ...job, completed: 0 }), { completed: 0, total: 3 });
  assert.deepEqual(jobProgress({ ...job, status: 'partial', completed: 3 }), { completed: 3, total: 3 }, 'Processed does not mean successful.');
  for (const changes of [{ kind: 'discover' }, { kind: 'open' }, { status: 'queued' }, { total: 0 }, { total: null }, { total: '3' }, { completed: undefined }, { completed: -1 }, { completed: 4 }, { completed: 0.5 }, { total: Infinity }]) {
    assert.equal(jobProgress({ ...job, ...changes }), null, JSON.stringify(changes));
  }
});

test('queued labels use current slot and pause state, not an obsolete waitReason left over from the last poll', () => {
  const scheduler = { slots: [], paused: false };
  const connector = { online: true, health: { executionProtocol: 1 } };
  const job = { status: 'queued', waitReason: 'paused' };
  assert.equal(jobWaitReason(job, scheduler, connector), '');
  assert.equal(jobWaitReason(job, { ...scheduler, paused: true }, connector), 'paused');
  assert.equal(jobWaitReason(job, { slots: [{ phase: 'running' }], paused: true }, connector), 'other-profile');
  assert.equal(jobWaitReason(job, { slots: [{ phase: 'cleanup' }], paused: false }, connector), 'cleanup');
  assert.equal(jobWaitReason(job, scheduler, { ...connector, online: false }), 'offline');
  assert.equal(jobWaitReason(job, scheduler, { online: true, health: { executionProtocol: 0 } }), 'upgrade');
  assert.equal(jobWaitReason(job, undefined, connector), 'paused', 'Older hubs can still use their last reported reason.');
});

test('authorized profile startup is shown separately from offline, scanning and cleanup, including other queued profiles', () => {
  const scheduler = { slots: [], paused: false, profileLaunch: { jobId: 'starting', connectorId: 'first' } };
  assert.equal(jobWaitReason({ id: 'starting' }, scheduler, { online: false }), 'starting-profile');
  assert.equal(jobWaitReason({ id: 'starting' }, { ...scheduler, paused: true }, { online: false }), 'paused');
  assert.equal(jobWaitReason({ id: 'next' }, scheduler, { online: false }), 'other-profile');
  assert.equal(jobStatusLabel({ status: 'queued', waitReason: 'starting-profile' }), 'Đang mở / chờ profile');
});

test('unproven partial history is never promoted to a successful read just because it has warnings', () => {
  for (const changes of [{ status: 'partial' }, { message: 'Hoàn tất 3 tài khoản, 1 mục cần xử lý' }, { message: 'Danh sách chưa đầy đủ' }, { message: 'Bộ chọn tài khoản: timeout' }, { warnings: ['One account could not be listed'] }]) {
    const job = { kind: 'sync', status: 'done', ...changes };
    assert.equal(jobResultStatus(job), 'partial');
    assert.equal(jobReadStatus(job), 'partial');
    assert.equal(jobStatusLabel(job), changes.message?.includes('1 mục cần xử lý') ? 'AI/Family có mục cần xử lý' : 'AI/Family cần kiểm tra lại');
  }
  assert.equal(jobStatusLabel({ kind: 'sync', status: 'running' }), 'Đang kiểm tra AI/Family');
  assert.equal(jobStatusLabel({ kind: 'discover', status: 'running' }), 'Đang tìm email');
  assert.equal(jobStatusLabel({ kind: 'open', status: 'running' }), 'Đang mở trang');
  assert.match(jobStatusLabel({ kind: 'discover', status: 'done' }), /chưa đọc AI\/Family/);
  assert.match(jobStatusLabel({ kind: 'discover', status: 'done', warnings: ['Incomplete'] }), /chưa đầy đủ/);
  assert.equal(jobStatusLabel({ status: 'unexpected' }), 'Chưa xác định trạng thái');
});

test('successful reads with incomplete email discovery show success separately without rewriting the historical partial status', () => {
  const warning = 'Bộ chọn tài khoản: Không thấy dòng tài khoản trong bộ chọn Google sau thời gian chờ; chưa xác nhận được danh sách đầy đủ.';
  const job = { kind: 'sync', status: 'partial', completed: 1, total: 1, discoveryComplete: false, warnings: [warning],
    message: `Hoàn tất 1 tài khoản. Danh sách có thể chưa đầy đủ: ${warning}` };
  const original = structuredClone(job);
  assert.equal(jobReadStatus(job), 'done');
  assert.equal(jobStatusLabel(job), 'Đã đọc AI/Family');
  assert.equal(jobDiscoveryWarning(job), warning);
  assert.equal(jobResultStatus(job), 'partial', 'Stored overall scope is still incomplete.');
  assert.deepEqual(job, original, 'Only presentation changes, never account data or the stored job status.');
  assert.equal(jobDiscoveryWarning({ ...job, warnings: undefined }), warning, 'Historical message-only warnings are preserved.');
  assert.equal(jobDiscoveryWarning({ ...job, warnings: undefined, message: 'Hoàn tất 1 tài khoản.' }), 'Bộ chọn Google chưa xác nhận danh sách email đầy đủ.');
});

test('real read failures remain partial even if email discovery also has a warning', () => {
  for (const warnings of [[], ['Bộ chọn tài khoản: timeout']]) {
    const job = { kind: 'sync', status: 'partial', completed: 1, total: 1, warnings,
      message: 'Hoàn tất 1 tài khoản, 1 mục cần xử lý (xem lỗi từng tài khoản). Danh sách có thể chưa đầy đủ: Bộ chọn tài khoản: timeout' };
    assert.equal(jobReadStatus(job), 'partial');
    assert.equal(jobStatusLabel(job), 'AI/Family có mục cần xử lý');
    assert.ok(jobDiscoveryWarning(job));
  }
});

test('processed counts, incomplete runs and missing summaries cannot turn unknown read results into success', () => {
  const job = { kind: 'sync', status: 'partial', completed: 1, total: 1, message: 'Hoàn tất 1 tài khoản.' };
  for (const changes of [{ message: '' }, { message: 'Đã xử lý 1/1 tài khoản.' }, { message: 'Hoàn tất 2 tài khoản.' }, { completed: 0 }, { total: 2 }, { total: 0 }, { completed: undefined }, { message: 'Hoàn tất 1 tài khoản, kết quả chưa rõ.' }]) {
    assert.equal(jobReadStatus({ ...job, ...changes }), 'partial', JSON.stringify(changes));
  }
  for (const status of ['queued', 'running', 'error', 'interrupted']) assert.equal(jobReadStatus({ ...job, status }), status);
});

test('discovery-only jobs never claim AI/Family success, and explicit single-email sync does not warn about profile completeness', () => {
  const job = { kind: 'sync', status: 'partial', completed: 1, total: 1, message: 'Hoàn tất 1 tài khoản.' };
  assert.equal(jobReadStatus({ ...job, kind: 'discover' }), 'partial');
  assert.match(jobStatusLabel({ ...job, kind: 'discover' }), /Chỉ tìm email/);
  assert.equal(jobDiscoveryWarning({ ...job, email: 'a@gmail.com', discoveryComplete: false }), '');
  assert.equal(jobDiscoveryWarning({ ...job, status: 'running', warnings: ['Still discovering'] }), '');
  assert.equal(jobDiscoveryWarning({ ...job, kind: 'discover', warnings: ['Still discovering'] }), '');
});

test('public state and history trimming never hide old pending work or a cleanup hold behind the history limit', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'gmail-center-queue-'));
  const store = await new HubStore(directory).initialize();
  store.state.connectors = [{ id: 'profile', name: 'A' }, { id: 'old', name: 'B' }, { id: 'queued', name: 'C' }];
  store.state.jobs = [
    { id: 'old-queued', connectorId: 'queued', status: 'queued' },
    { id: 'old-running', connectorId: 'old', status: 'running' },
    { id: 'old-cleanup', connectorId: 'old', status: 'partial' }, ...history(220),
  ];
  store.state.executionSlots = [{ jobId: 'old-cleanup', connectorId: 'old', phase: 'cleanup' }];
  const before = structuredClone(store.state);
  const visible = store.publicState().jobs;
  for (const id of ['old-queued', 'old-running', 'old-cleanup']) assert.ok(visible.some(job => job.id === id), id);
  assert.deepEqual(store.state, before);
  await store.enqueue({ connectorId: 'profile' });
  const saved = JSON.parse(await readFile(store.file, 'utf8'));
  for (const id of ['old-queued', 'old-running', 'old-cleanup']) assert.ok(saved.jobs.some(job => job.id === id), id);
  assert.equal(saved.executionSlots.length, 1);
});

test('dashboard has named queue regions and a reduced-motion fallback for the loading indicator', async () => {
  const root = new URL('../', import.meta.url);
  const html = await readFile(new URL('hub/public/index.html', root), 'utf8');
  const css = await readFile(new URL('hub/public/hub.css', root), 'utf8');
  const shared = await readFile(new URL('extension/styles.css', root), 'utf8');
  for (const id of ['queue-summary', 'queue-state', 'jobs']) assert.ok(html.includes(`id="${id}"`));
  assert.ok(css.includes('.is-spinning'));
  assert.match(shared, /prefers-reduced-motion: reduce/);
  assert.match(shared, /animation: none !important/);
});

test('dashboard modules remain loadable through the routes supported by an already-running hub', async () => {
  const root = new URL('../', import.meta.url);
  const pending = ['/app.js']; const visited = new Set();
  const routes = new Map([
    ['/app.js', 'hub/public/app.js'],
    ['/shared/domain.js', 'extension/lib/domain.js'],
    ['/shared/icons.js', 'extension/lib/icons.js'],
  ]);
  while (pending.length) {
    const pathname = pending.pop();
    if (visited.has(pathname)) continue;
    assert.ok(routes.has(pathname), `New module route ${pathname} would break an already-running hub after a frontend update.`);
    visited.add(pathname);
    const source = await readFile(new URL(routes.get(pathname), root), 'utf8');
    for (const match of source.matchAll(/(?:from\s*|import\s*)['"]([^'"]+)['"]/g)) {
      const dependency = new URL(match[1], `http://127.0.0.1:47831${pathname}`);
      assert.equal(dependency.origin, 'http://127.0.0.1:47831');
      pending.push(dependency.pathname);
    }
  }
  assert.deepEqual([...visited].sort(), [...routes.keys()].sort());
});