import { captureAccountMenu, isMenuHost, MENU_PERMISSIONS } from './menu-capture.js';

async function timed(promise, milliseconds) {
  let timer;
  try { return await Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Chrome chưa trả kết quả đọc khung menu. Đọc lại sau khi trang Google tải xong.')), milliseconds); })]); }
  finally { clearTimeout(timer); }
}

// The worker owns the wait, not the popup. Closing a permission dialog/popup
// must not silently drop an acknowledged capture. No alarm starts captures.
export class MenuCaptureRunner {
  constructor({ api = globalThis.chrome, capture = captureAccountMenu, now = Date.now,
    delay = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds)), duration = 30000, interval = 1000, stableFor = 2000 } = {}) {
    Object.assign(this, { api, capture, now, delay, duration, interval, stableFor });
    this.session = null;
    this.inFlight = null;
  }

  async start(tabId) {
    if (this.session) throw new Error('Đang chờ đọc menu trước đó. Hủy lượt trước hoặc đợi kết quả.');
    const session = { cancelled: false, deadline: this.now() + this.duration };
    this.session = session;
    try {
      const tab = Number.isInteger(tabId) ? await this.api.tabs.get(tabId) : null;
      if (!tab || !isMenuHost(tab.url)) throw new Error('Mở tab Google trước, rồi bấm biểu tượng Gmail Center trên chính tab đó.');
      session.sourceHost = new URL(tab.url).hostname;
      if (!await this.api.permissions.contains(MENU_PERMISSIONS)) throw new Error('Chưa cấp quyền đọc menu. Bấm “Cấp quyền đọc menu”, mở lại popup rồi bấm “Bắt đầu chờ menu”.');
      await this.api.storage.local.remove('menuCapturePreview');
      await this.api.storage.local.set({ menuCaptureStatus: { state: 'waiting', stage: 'waiting-menu', source: 'open-menu', sourceHost: session.sourceHost, deadline: session.deadline, attempts: 0,
        message: 'Đã bắt đầu chờ menu trong 30 giây. Đóng popup, mở avatar tài khoản Google trên trang và giữ menu mở. Mở lại Gmail Center để xem kết quả.' } });
      this.inFlight = this.run(tabId, session).finally(() => { if (this.session === session) this.session = null; this.inFlight = null; });
      // Errors are persisted by run; never leave an unhandled rejection after
      // the acknowledgement has been returned to a popup that may be closed.
      this.inFlight.catch(console.error);
      return { deadline: session.deadline };
    } catch (error) { if (this.session === session) this.session = null; throw error; }
  }

  async cancel() {
    if (this.session) this.session.cancelled = true;
  }

  async run(tabId, session) {
    let last; let signature = ''; let stableAt = null; let attempts = 0;
    const observations = new Map();
    const metadata = () => ({ source: 'open-menu', sourceHost: last?.sourceHost || session.sourceHost });
    try {
      while (!session.cancelled && this.now() < session.deadline) {
        last = await timed(this.capture(tabId, this.api), 6000); attempts++;
        // Keep transient frame evidence across the whole wait; closing a menu
        // immediately before the final poll must not erase earlier diagnostics.
        for (const entry of last.diagnostics || []) {
          const key = JSON.stringify([entry.state, entry.path, entry.origin, entry.frameId, entry.source, entry.visible, entry.visibilityReason,
            entry.domFrames, entry.treeFrames, entry.supportedVisibleFrames, entry.accountControls, entry.expandedAccountControls]);
          if (observations.has(key) || observations.size < 100) observations.set(key, entry);
        }
        last = { ...last, diagnostics: [...observations.values()] };
        if (session.cancelled) break;
        if (last.accounts.length) {
          const next = JSON.stringify(last.accounts.map(account => [account.email, account.signedOut]).sort());
          if (next !== signature) { signature = next; stableAt = this.now(); }
          await this.api.storage.local.set({ menuCaptureStatus: { state: 'reading', stage: 'stabilizing-menu', ...metadata(), deadline: session.deadline, attempts,
            message: `Đã thấy ${last.accounts.length} email, đang đọc lặp để chờ danh sách ổn định. Giữ menu Google mở.`, diagnostics: last.diagnostics } });
          if (this.now() - stableAt >= this.stableFor) {
            await this.api.storage.local.set({ menuCapturePreview: last, menuCaptureStatus: { state: 'preview', stage: 'capture-complete', ...metadata(), message: last.message, attempts } });
            return;
          }
        } else {
          signature = ''; stableAt = null;
          const remaining = Math.max(0, Math.ceil((session.deadline - this.now()) / 1000));
          await this.api.storage.local.set({ menuCaptureStatus: { state: 'waiting', stage: 'waiting-menu', ...metadata(), deadline: session.deadline, attempts,
            message: `Đang chờ menu · còn ${remaining} giây. Đóng popup và mở avatar tài khoản Google trên trang. ${last.message}`, diagnostics: last.diagnostics } });
        }
        await this.delay(this.interval);
      }
      if (session.cancelled) {
        await this.api.storage.local.set({ menuCaptureStatus: { state: 'cancelled', stage: 'capture-cancelled', ...metadata(), attempts, message: 'Đã hủy lượt đọc menu. Chưa gửi hoặc xác nhận danh sách email nào.' } });
      } else {
        await this.api.storage.local.set({ ...(last ? { menuCapturePreview: last } : {}), menuCaptureStatus: { state: last?.accounts.length ? 'preview' : 'empty', stage: 'capture-deadline', ...metadata(), attempts,
          message: last?.accounts.length ? `${last.message} Đã hết thời gian chờ; kiểm tra kỹ danh sách trước khi xác nhận.`
            : `Đã thử ${attempts} lần trong 30 giây nhưng chưa đọc được email. ${last?.message || ''} Mở “Chẩn đoán nguồn đọc” để xem kết quả từng khung.`, diagnostics: last?.diagnostics || [] } });
      }
    } catch (error) {
      await this.api.storage.local.set({ menuCaptureStatus: { state: 'error', stage: 'capture-menu', ...metadata(), attempts,
        message: `Lỗi đọc menu: ${error.message}`, diagnostics: last?.diagnostics || [] } });
    }
  }
}