import { cleanupWorkTabs, connectorHealth, finishBatchWindow, hubCall, prepareBatchWindow, runJob, waitForCommandSignal } from './sync-engine.js';

export const POLL_ALARM = 'gmail-center-poll';
export const POLL_MINUTES = 0.5;

// One pending authenticated HTTP wait per active paired profile. A signal only
// wakes the existing serialized runner: no job payload or authority comes here.
export class ImmediateCommandListener {
  constructor({ runner, api = globalThis.chrome, waitFor = waitForCommandSignal } = {}) {
    this.runner = runner; this.api = api; this.waitFor = waitFor;
    this.controller = null; this.credentials = null; this.inFlight = null;
  }

  stop() {
    this.controller?.abort();
    this.controller = null; this.credentials = null; this.inFlight = null;
  }

  async refresh() {
    const { hubConnection, backgroundPaused, backgroundStatus } = await this.api.storage.local.get(['hubConnection', 'backgroundPaused', 'backgroundStatus']);
    if (!hubConnection?.id || !hubConnection?.secret || backgroundPaused || backgroundStatus?.state === 'suspended') { this.stop(); return; }
    if (this.inFlight && this.credentials?.id === hubConnection.id && this.credentials?.secret === hubConnection.secret) return;
    this.stop();
    const controller = new AbortController();
    this.controller = controller; this.credentials = hubConnection;
    this.inFlight = this.listen(hubConnection, controller).finally(() => {
      if (this.controller === controller) { this.controller = null; this.credentials = null; this.inFlight = null; }
    });
  }

  async listen(credentials, controller) {
    let revision;
    try {
      while (!controller.signal.aborted) {
        const result = await this.waitFor(credentials, revision, controller.signal);
        if (controller.signal.aborted) return;
        revision = result.revision;
        // Recheck local pause/pairing on every bounded wait, including idle
        // timeouts. This also lets Chrome observe normal extension API activity
        // instead of depending on an indefinitely pending fetch to keep alive.
        const current = await this.api.storage.local.get(['hubConnection', 'backgroundPaused']);
        if (current.backgroundPaused || current.hubConnection?.id !== credentials.id || current.hubConnection?.secret !== credentials.secret) return;
        if (!result.changed) continue;
        const joinedExistingPoll = Boolean(this.runner.inFlight);
        await this.runner.tick();
        // A command can arrive after an already-running poll received an idle
        // response but before its cleanup finished. Coalesce that poll first,
        // then make one fresh poll so consuming the signal cannot lose the wake.
        if (joinedExistingPoll && !controller.signal.aborted) await this.runner.tick();
        const { backgroundStatus } = await this.api.storage.local.get('backgroundStatus');
        if (backgroundStatus?.state === 'suspended') return;
      }
    } catch {
      // Do not spin on a stopped/old hub, denied token or network error. The
      // existing 30-second alarm refreshes this channel when available again.
    }
  }
}

export class BackgroundRunner {
  constructor({ api = globalThis.chrome, call = hubCall, health = connectorHealth, execute = runJob, cleanup = cleanupWorkTabs,
    wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds)), now = Date.now,
    prepareWindow = prepareBatchWindow, closeWindow = finishBatchWindow } = {}) {
    this.api = api;
    this.call = call;
    this.health = health;
    this.execute = execute;
    this.cleanup = cleanup;
    this.inFlight = null;
    this.wait = wait;
    this.now = now;
    this.prepareWindow = prepareWindow; this.closeWindow = closeWindow;
  }

  async setStatus(data) {
    const { backgroundStatus = {} } = await this.api.storage.local.get('backgroundStatus');
    await this.api.storage.local.set({ backgroundStatus: { ...backgroundStatus, ...data, updatedAt: new Date().toISOString() } });
  }

  async schedule() {
    const alarm = await this.api.alarms.get(POLL_ALARM);
    if (!alarm || alarm.periodInMinutes !== POLL_MINUTES) {
      await this.api.alarms.create(POLL_ALARM, { periodInMinutes: POLL_MINUTES });
    }
  }

  tick() {
    if (this.inFlight) return this.inFlight;
    this.inFlight = this.poll().finally(() => { this.inFlight = null; });
    return this.inFlight;
  }

  async cleanAndRelease(jobId, credentials, launchToken, expected = false) {
    if (await this.cleanup() === false) throw new Error('Chưa dọn xong tab kiểm tra; chưa trả lượt để tránh mở chồng profile. Mở lại profile để dọn rồi thử lại.');
    const windowCleanup = await this.closeWindow(jobId, launchToken, expected);
    await this.call('/connector/release', { jobId, cleaned: true, windowCleanup }, credentials);
    await this.api.storage.local.remove('pendingBackgroundJob');
  }

  async poll() {
    await this.schedule();
    const { hubConnection, backgroundPaused = false, pendingBackgroundJob } = await this.api.storage.local.get(['hubConnection', 'backgroundPaused', 'pendingBackgroundJob']);
    if (!hubConnection) {
      await this.setStatus({ state: 'unpaired', busy: false, message: 'Chưa ghép với trung tâm.' }); return;
    }
    if (backgroundPaused) {
      await this.setStatus({ state: 'paused', busy: false, message: 'Đã tạm dừng nhận lệnh nền. Dữ liệu ở trung tâm vẫn được giữ.' }); return;
    }
    try {
      // During an explicitly queued batch, retry locally for at most 60 seconds
      // instead of losing up to a full 30-second alarm interval at each handoff.
      // Idle/paused/disconnected profiles keep the normal alarm, not a busy loop.
      const retryUntil = this.now() + 60000;
      let response; let waitingCleaned = false;
      while (true) {
        response = await this.call('/connector/poll', { health: await this.health() }, hubConnection);
        const retry = response.retryAfterMs;
        if (response.job || response.suspended || response.cleanupJobId || !response.waiting
          || !Number.isInteger(retry) || retry < 1000 || retry > 5000 || this.now() >= retryUntil) break;
        if (!waitingCleaned) {
          if (pendingBackgroundJob) await this.cleanAndRelease(pendingBackgroundJob.id, hubConnection);
          else if (await this.cleanup() === false) throw new Error('Tab kiểm tra cũ chưa đóng; chưa nhận thêm lệnh.');
          waitingCleaned = true;
        }
        await this.setStatus({ state: 'online', busy: false, error: '', message: response.waiting });
        await this.wait(Math.min(retry, retryUntil - this.now()));
        const latest = await this.api.storage.local.get(['hubConnection', 'backgroundPaused']);
        if (latest.hubConnection?.id !== hubConnection.id || latest.hubConnection?.secret !== hubConnection.secret) return;
        if (latest.backgroundPaused) {
          await this.setStatus({ state: 'paused', busy: false, message: 'Đã tạm dừng nhận lệnh nền. Dữ liệu ở trung tâm vẫn được giữ.' }); return;
        }
      }
      const { job, suspended, cleanupJobId, cleanupLaunchToken, cleanupWindowExpected, waiting } = response;
      if (cleanupJobId) {
        await this.cleanAndRelease(cleanupJobId, hubConnection, cleanupLaunchToken, cleanupWindowExpected);
        await this.setStatus({ state: suspended ? 'suspended' : 'online', busy: false, error: '',
          message: 'Đã đóng tab kiểm tra và trả lượt về trung tâm. Profile khác có thể bắt đầu ở nhịp nhận lệnh tiếp theo.' }); return;
      }
      if (suspended) {
        await this.cleanup();
        await this.setStatus({ state: 'suspended', busy: false, message: 'Profile này đã được xóa khỏi danh sách trung tâm; khôi phục ở trung tâm để nhận lệnh trở lại.' }); return;
      }
      if (!job) {
        if (pendingBackgroundJob) await this.cleanAndRelease(pendingBackgroundJob.id, hubConnection);
        else await this.cleanup();
        await this.setStatus({ state: 'online', busy: false, error: '', message: waiting || `Đã kết nối: ${hubConnection.browser} · ${hubConnection.name}. Nhận lệnh nền khoảng mỗi 30 giây; có thể đóng tab này.` });
        return;
      }
      // Do not silently re-run an already claimed job after a worker/browser
      // restart, especially a command that opens a user's browser page.
      if (pendingBackgroundJob?.id === job.id || job.claimed === false) {
        await this.call('/connector/report', { jobId: job.id, status: 'error',
          message: 'Tiến trình nền / trình duyệt đã dừng giữa lệnh. Dữ liệu đã lưu được giữ; bấm Đồng bộ lại, không tự chạy trùng lệnh cũ.' }, hubConnection);
        await this.cleanAndRelease(job.id, hubConnection, job.launchToken, job.launchWindowExpected);
        await this.setStatus({ state: 'online', busy: false, message: 'Đã kết nối lại. Lệnh bị gián đoạn đã dừng an toàn; có thể bấm Đồng bộ lại.' });
        return;
      }
      if (await this.cleanup() === false) throw new Error('Tab kiểm tra cũ chưa đóng; không mở thêm tab mới.');
      await this.prepareWindow(job);
      await this.api.storage.local.set({ pendingBackgroundJob: { id: job.id, startedAt: new Date().toISOString() } });
      await this.setStatus({ state: 'running', busy: true, error: '', message: 'Đang thực hiện lệnh trong tiến trình nền…' });
      let updates = Promise.resolve();
      let lastMessage = 'Đã xử lý lệnh trong nền.';
      const heartbeat = setInterval(() => {
        this.health().then(health => this.call('/connector/heartbeat', { health }, hubConnection)).catch(() => {});
      }, 10000);
      try {
        await this.execute(job, hubConnection, message => {
          lastMessage = message;
          updates = updates.then(() => this.setStatus({ state: 'running', busy: true, message, lastJobMessage: message })).catch(() => {});
        });
        await updates;
      } finally {
        clearInterval(heartbeat);
      }
      await this.cleanAndRelease(job.id, hubConnection, job.launchToken, job.launchWindowExpected);
      await this.setStatus({ state: 'online', busy: false, message: lastMessage, lastJobMessage: lastMessage });
    } catch (error) {
      await this.setStatus({ state: 'unreachable', busy: false, error: error.message,
        message: 'Chưa liên lạc được trung tâm. Sẽ tự thử lại khi trình duyệt đánh thức extension; không cần giữ tab này mở.' });
    }
  }
}