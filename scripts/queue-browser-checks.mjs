import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { waitFor, delay } from './cdp.mjs';

// Run before pairing real test connectors, using only the isolated test hub.
// This keeps short-lived cleanup/stalled/offline states deterministic without
// changing the production engine or depending on Google timing.
export async function verifyQueueUI({ hub, page, cdp, artifacts, record }) {
  const original = structuredClone(hub.store.state);
  const now = new Date().toISOString();
  const card = '[data-job-id="queue-running"]';
  const evaluate = expression => page.evaluate(expression);
  const mutate = action => hub.store.write(action);
  const ready = (expression, description) => waitFor(() => evaluate(expression), description);
  const capture = async name => {
    await evaluate(`document.querySelector('#jobs-section').scrollIntoView({block:'start', behavior:'instant'});`);
    await delay(100);
    const shot = await cdp.send('Page.captureScreenshot', { format: 'png' }, page.sessionId);
    await writeFile(path.join(artifacts, name), Buffer.from(shot.data, 'base64'));
  };
  try {
    // Exercise both motion preferences even when Windows animations are disabled.
    await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] }, page.sessionId);
    await evaluate(`document.querySelector('.nav-item[href="#jobs-section"]').click()`);
    await mutate(() => {
      hub.store.state.connectors = [
        { id: 'queue-a', browser: 'Chrome', name: 'Queue running', lastSeenAt: now },
        { id: 'queue-b', browser: 'Edge', name: 'Queue waiting', lastSeenAt: now },
        { id: 'queue-offline', browser: 'Chrome', name: 'Queue offline', lastSeenAt: null },
      ];
      hub.store.state.jobs = [
        { id: 'queue-waiting', connectorId: 'queue-b', kind: 'sync', status: 'queued', createdAt: now, updatedAt: now, waitReason: 'paused', total: 0, completed: 0 },
        { id: 'queue-offline', connectorId: 'queue-offline', kind: 'sync', status: 'queued', createdAt: now, updatedAt: now },
        { id: 'queue-running', connectorId: 'queue-a', email: 'running@example.com', kind: 'sync', status: 'running', message: 'Đang đọc Google AI: running@example.com', createdAt: now, updatedAt: now, completed: 1, total: 3 },
        ...Array.from({ length: 26 }, (_, index) => ({ id: `queue-history-${index}`, connectorId: 'queue-b', kind: index === 25 ? 'discover' : 'sync', status: index === 24 ? 'partial' : 'done', message: 'Kết quả thử nghiệm', createdAt: now, updatedAt: now, finishedAt: now, completed: 3, total: 3 })),
      ];
      Object.assign(hub.store.state.jobs.find(job => job.id === 'queue-history-23'), { status: 'partial', discoveryComplete: false,
        warnings: ['Bộ chọn tài khoản: Không thấy dòng tài khoản trong bộ chọn Google sau thời gian chờ; chưa xác nhận được danh sách đầy đủ.'],
        message: 'Hoàn tất 3 tài khoản. Danh sách có thể chưa đầy đủ: Bộ chọn tài khoản: Không thấy dòng tài khoản trong bộ chọn Google sau thời gian chờ; chưa xác nhận được danh sách đầy đủ.' });
      hub.store.state.executionSlots = [{ jobId: 'queue-running', connectorId: 'queue-a', phase: 'running', claimedAt: now }];
    });
    await ready(`document.querySelector('${card} .is-spinning') && document.querySelectorAll('.jobs-history .job').length === 20`, 'running queue fixture rendered');
    assert.deepEqual(await evaluate(`Object.fromEntries([...document.querySelectorAll('.queue-stat')].map(item=>[item.dataset.phase,Number(item.querySelector('strong').textContent)]))`), { queued: 2, running: 1, cleanup: 0, finished: 26 });
    assert.equal(await evaluate(`document.querySelector('#jobs .job').dataset.jobId`), 'queue-running');
    assert.equal(await evaluate(`document.querySelector('[data-job-id="queue-waiting"] .job-status').textContent`), 'Chờ lượt tuần tự');
    assert.equal(await evaluate(`document.querySelector('[data-job-id="queue-offline"] .job-status').textContent`), 'Chờ mở lại profile');
    assert.equal(await evaluate(`document.querySelectorAll('.job-queued .is-spinning').length`), 0);
    assert.deepEqual(await evaluate(`(()=>{const progress=document.querySelector('${card} progress');return {value:progress.value,max:progress.max,label:progress.getAttribute('aria-valuetext')}})()`), { value: 1, max: 3, label: '1/3 tài khoản đã xử lý, không đồng nghĩa đọc thành công' });
    assert.equal(await evaluate(`getComputedStyle(document.querySelector('${card} .is-spinning')).animationName`), 'queue-spin');
    assert.equal(await evaluate(`document.querySelector('[data-job-id="queue-history-24"] .job-status').classList.contains('badge-amber')`), true);
    assert.equal(await evaluate(`document.querySelector('[data-job-id="queue-history-25"] .job-status').classList.contains('badge-green')`), false);
    await capture('queue-running-desktop.png');
    record('Queue summary counts real states; all active work precedes capped history and only running work spins');

    const readSuccess = '[data-job-id="queue-history-23"]';
    assert.equal(await evaluate(`document.querySelector('${readSuccess} .job-status').textContent`), 'Đã đọc AI/Family');
    assert.equal(await evaluate(`document.querySelector('${readSuccess} .job-status').classList.contains('badge-green')`), true);
    assert.equal(await evaluate(`document.querySelector('${readSuccess} .job-discovery summary').textContent`), 'Lưu ý tìm email: chưa xác nhận đủ danh sách profile');
    assert.equal(await evaluate(`document.querySelector('${readSuccess} .job-message').textContent`), 'Đã đọc Google AI/One và Family cho 3 tài khoản trong lần kiểm tra này.');
    assert.equal(await evaluate(`document.querySelector('${readSuccess} progress').getAttribute('aria-valuetext')`), '3/3 tài khoản đã đọc AI/Family trong lần kiểm tra này');
    await evaluate(`document.querySelector('${readSuccess} .job-discovery summary').click()`);
    assert.equal(await evaluate(`document.querySelector('${readSuccess} .job-discovery').open`), true);
    assert.equal(hub.store.state.jobs.find(job => job.id === 'queue-history-23').status, 'partial');
    record('Historical reads completed without errors show green AI/Family success; email-discovery warnings stay separate and stored results stay unchanged');

    await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] }, page.sessionId);
    assert.equal(await evaluate(`getComputedStyle(document.querySelector('${card} .is-spinning')).animationName`), 'none');
    await cdp.send('Emulation.setEmulatedMedia', { features: [] }, page.sessionId);
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true }, page.sessionId);
    assert.equal(await evaluate('document.documentElement.scrollWidth <= innerWidth'), true);
    await capture('queue-running-mobile.png');
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1500, height: 1100, deviceScaleFactor: 1, mobile: false }, page.sessionId);
    record('Loading honors reduced motion and the queue fits 390px mobile without horizontal page overflow');

    await mutate(() => Object.assign(hub.store.state.jobs.find(job => job.id === 'queue-running'), { completed: 0, total: 0, message: 'Đang phát hiện tài khoản trong profile…' }));
    await ready(`document.querySelector('${card} .job-message')?.textContent.includes('Đang phát hiện') && !document.querySelector('${card} progress')`, 'unknown totals have no fabricated progress bar');
    assert.equal(await evaluate(`document.querySelector('${card} .job-progress-caption').textContent.includes('Không ước lượng')`), true);
    record('Unknown account totals have no progress bar or simulated percentage');

    await mutate(() => Object.assign(hub.store.state.jobs.find(job => job.id === 'queue-running'), { updatedAt: new Date(Date.now() - 100000).toISOString() }));
    await ready(`document.querySelector('${card} .job-status')?.textContent === 'Chưa có cập nhật mới'`, 'stalled report shown honestly');
    assert.equal(await evaluate(`document.querySelectorAll('#jobs .is-spinning').length`), 0);
    await mutate(() => Object.assign(hub.store.state.jobs.find(job => job.id === 'queue-running'), { updatedAt: new Date().toISOString(), message: 'Đang đọc Family: running@example.com' }));
    await ready(`Boolean(document.querySelector('${card} .is-spinning'))`, 'fresh running report restores loading');
    await cdp.send('Network.enable', {}, page.sessionId);
    await cdp.send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }, page.sessionId);
    try {
      await ready(`document.querySelector('${card} .job-status')?.textContent === 'Trạng thái đã lưu'`, 'hub disconnection stops live progress');
      assert.equal(await evaluate(`document.querySelectorAll('#jobs .is-spinning, #scheduler-mark .is-spinning').length`), 0);
      assert.equal(await evaluate(`document.querySelector('#scheduler-toggle').disabled`), true);
    } finally {
      await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }, page.sessionId);
    }
    await ready(`Boolean(document.querySelector('${card} .is-spinning'))`, 'identical state after reconnection restores loading');
    record('Stalled and disconnected hubs stop loading, and reconnecting with unchanged data restores fresh status');

    await mutate(() => {
      Object.assign(hub.store.state.jobs.find(job => job.id === 'queue-running'), { status: 'partial', completed: 3, total: 3, finishedAt: now, message: 'Hoàn tất 3 tài khoản, 1 mục cần xử lý' });
      hub.store.state.executionSlots[0].phase = 'cleanup';
    });
    await ready(`document.querySelector('${card}')?.dataset.phase === 'cleanup'`, 'finished job stays active while cleanup slot is held');
    assert.equal(await evaluate(`document.querySelector('${card} .job-result').textContent`), 'Kết quả: AI/Family có mục cần xử lý');
    assert.equal(await evaluate(`document.querySelector('${card} .job-result').classList.contains('badge-green')`), false);
    assert.equal(await evaluate(`document.querySelector('${card} progress').value`), 3);
    assert.equal(await evaluate(`document.querySelectorAll('${card} .is-spinning, ${card} button').length`), 0);
    await capture('queue-cleanup-desktop.png');
    record('A fully processed but partial job remains amber and active until cleanup confirms the slot is released');

    await mutate(() => {
      Object.assign(hub.store.state.jobs.find(job => job.id === 'queue-running'), { message: 'Hoàn tất 3 tài khoản. Danh sách có thể chưa đầy đủ: Bộ chọn tài khoản: timeout',
        warnings: ['Bộ chọn tài khoản: timeout'], discoveryComplete: false });
    });
    await ready(`document.querySelector('${card} .job-result')?.textContent === 'Kết quả: Đã đọc AI/Family'`, 'cleanup keeps successful reads separate from discovery warnings');
    assert.equal(await evaluate(`document.querySelector('${card}')?.dataset.phase`), 'cleanup');
    assert.equal(await evaluate(`document.querySelector('${card} .job-result').classList.contains('badge-green')`), true);
    assert.equal(await evaluate(`Boolean(document.querySelector('${card} .job-discovery'))`), true);
    await capture('queue-read-success-discovery-note.png');
    record('A cleanup hold does not turn successful AI/Family reads into read errors when only email discovery was incomplete');

    await mutate(() => {
      hub.store.state.jobs = hub.store.state.jobs.filter(job => job.id !== 'queue-running');
      hub.store.state.removedProfiles.push({ id: 'queue-removed', connectorId: 'queue-a', name: 'Queue running', browser: 'Chrome', removedAt: now });
    });
    await ready(`document.querySelector('${card} .job-kind')?.textContent === 'Lượt kiểm tra chưa được trả'`, 'hidden profile cleanup hold still shown');
    assert.equal(await evaluate(`document.querySelector('${card} .job-result') === null`), true);
    record('Removed-profile cleanup holds remain visible without exposing or inventing a hidden result');

    await mutate(() => { hub.store.state.executionSlots = []; hub.store.state.schedulerPaused = true; });
    await ready(`document.querySelector('[data-job-id="queue-waiting"] .job-status')?.textContent === 'Đang tạm dừng cấp lượt'`, 'pause state reflected before connector polling');
    await evaluate(`document.querySelector('[data-job-id="queue-waiting"] button').click()`);
    await waitFor(() => hub.store.state.jobs.find(job => job.id === 'queue-waiting').status === 'interrupted', 'cancel queued job through live API');
    await ready(`!document.querySelector('.jobs-active [data-job-id="queue-waiting"]')`, 'cancelled job leaves the active queue');
    assert.equal(hub.store.state.jobs.find(job => job.id === 'queue-waiting').status, 'interrupted');
    record('Paused queues use current scheduler state and Cancel still calls the existing protected API');
  } finally {
    await cdp.send('Emulation.setEmulatedMedia', { features: [] }, page.sessionId).catch(() => {});
    await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }, page.sessionId).catch(() => {});
    await mutate(() => { hub.store.state = original; });
    await ready(`document.querySelectorAll('#jobs .job').length === 0`, 'original empty queue restored');
    await evaluate(`window.scrollTo({top:0, behavior:'instant'});`);
  }
}
