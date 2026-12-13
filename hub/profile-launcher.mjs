import { access } from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { discoverProfiles } from './inventory.mjs';

const browsers = {
  Chrome: { data: 'Google/Chrome/User Data', executable: 'Google/Chrome/Application/chrome.exe' },
  Edge: { data: 'Microsoft/Edge/User Data', executable: 'Microsoft/Edge/Application/msedge.exe' },
  Brave: { data: 'BraveSoftware/Brave-Browser/User Data', executable: 'BraveSoftware/Brave-Browser/Application/brave.exe' },
  Chromium: { data: 'Chromium/User Data', executable: 'Chromium/Application/chrome.exe' },
  'Cốc Cốc': { data: 'CocCoc/Browser/User Data', executable: 'CocCoc/Browser/Application/browser.exe' },
};

// Launch only a profile rediscovered from the browser's configured names. Never
// accept an executable, data directory, command line or URL from an HTTP input.
export async function launchBrowserProfile(profile, { platform = process.platform, env = process.env,
  inventory = discoverProfiles, exists = access, start = spawn, shouldLaunch = () => true, markerUrl } = {}) {
  if (markerUrl) {
    const marker = new URL(markerUrl);
    if (marker.protocol !== 'http:' || marker.hostname !== '127.0.0.1' || !/^\/batch-window\/[a-f0-9]{48}$/.test(marker.pathname)
      || marker.search || marker.hash || marker.username || marker.password) throw new Error('Địa chỉ cửa sổ đồng bộ không hợp lệ.');
  }
  if (platform !== 'win32') throw new Error('Tự mở profile hiện chỉ hỗ trợ Windows. Mở profile thủ công rồi đồng bộ lại.');
  const browser = Object.hasOwn(browsers, profile?.browser) ? browsers[profile.browser] : null;
  if (!browser || !/^(?:Default|Profile \d+)$/.test(profile?.folder || '') || !env.LOCALAPPDATA) {
    throw new Error('Không có cấu hình trình duyệt / thư mục profile được hỗ trợ. Quét lại profile hoặc mở thủ công.');
  }
  const known = (await inventory(env.LOCALAPPDATA)).some(item => item.id === profile.id && item.browser === profile.browser && item.folder === profile.folder);
  if (!known) throw new Error('Profile không còn trong cấu hình trình duyệt. Quét lại danh sách hoặc mở đúng profile thủ công.');
  const directory = path.join(env.LOCALAPPDATA, browser.data);
  try { await exists(path.join(directory, profile.folder)); }
  catch { throw new Error('Không tìm thấy thư mục profile đã cấu hình. Không tạo profile mới; hãy mở profile thủ công.'); }
  let executable;
  for (const base of [...new Set([env.ProgramW6432, env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA].filter(Boolean))]) {
    const candidate = path.join(base, browser.executable);
    try { await exists(candidate); executable = candidate; break; } catch { /* Try only known installation locations. */ }
  }
  if (!executable) throw new Error(`Không tìm thấy chương trình ${profile.browser} ở vị trí cài đặt chuẩn. Mở đúng profile thủ công rồi đồng bộ lại.`);
  if (!shouldLaunch()) return { opened: false };
  await new Promise((resolve, reject) => {
    const child = start(executable, [`--user-data-dir=${directory}`, `--profile-directory=${profile.folder}`, '--new-window', markerUrl || 'about:blank'],
      { shell: false, detached: true, stdio: 'ignore' });
    child.once('error', () => reject(new Error(`Windows không mở được ${profile.browser}. Kiểm tra cài đặt trình duyệt hoặc mở profile thủ công.`)));
    child.once('spawn', () => { child.unref(); resolve(); });
  });
  // Process creation is not proof that the correct connector authenticated.
  return { opened: true };
}

export class ProfileLaunchRunner {
  constructor({ store, inventory, launch = launchBrowserProfile, timeout = 90000, now = Date.now, origin = 'http://127.0.0.1:47831' }) {
    this.store = store; this.inventory = inventory; this.launch = launch; this.timeout = timeout; this.now = now;
    this.inFlight = null; this.closed = false;
    this.origin = origin;
  }

  tick() {
    if (this.closed) return Promise.resolve();
    if (this.inFlight) return this.inFlight;
    this.inFlight = this.advance().finally(() => { this.inFlight = null; });
    return this.inFlight;
  }

  async advance() {
    // Fill at most two reservations; the store counts both running and cleanup
    // lanes as occupied. OS launches are serialized, Google checks may overlap.
    for (let index = 0; index < 2; index++) await this.launchNext();
  }

  async launchNext() {
    const target = await this.store.prepareProfileLaunch({ now: this.now(), timeout: this.timeout });
    if (!target || !target.needsLaunch) return;
    const shouldLaunch = () => {
      if (this.closed) return false;
      const job = this.store.state.jobs.find(job => job.id === target.jobId && job.launchToken === target.launchToken);
      // A worker may claim while Windows executable/inventory validation is in
      // progress. Its reserved lane still owns this one launch and is waiting
      // for the marker; do not skip it merely because status became running.
      if (job?.status === 'running' && job.launchWindowExpected) return true;
      return !this.store.state.schedulerPaused && job?.status === 'queued'
        && this.store.profileLaunches.some(item => item.jobId === target.jobId);
    };
    if (!shouldLaunch()) { await this.store.deferProfileLaunch(target.jobId); return; }
    try {
      const profile = this.inventory().find(item => item.id === target.inventoryId && item.browser === target.browser);
      if (!profile) throw new Error('Không xác định được profile trong cấu hình mặc định. Quét lại profile hoặc mở đúng profile đã ghép thủ công.');
      const result = await this.launch(profile, { shouldLaunch, markerUrl: `${this.origin}/batch-window/${target.launchToken}` });
      if (result?.opened === false) await this.store.deferProfileLaunch(target.jobId);
    } catch (error) {
      await this.store.failProfileLaunch(target.jobId, error.message);
    }
  }

  stop() { this.closed = true; }
}