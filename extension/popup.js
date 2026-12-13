import { HUB_ORIGIN } from './lib/sync-engine.js';
import { applyIcons, setButtonContent } from './lib/icons.js';
import { MENU_PERMISSIONS, menuCaptureDiagnostics, menuCaptureTarget, menuSeed, validMenuSeed } from './lib/menu-capture.js';
applyIcons();
const $ = selector => document.querySelector(selector);
let startingCapture = false;
let grantingPermission = false;
let renderId = 0;
async function withTimeout(promise, milliseconds, message) {
  let timer;
  try { return await Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(message)), milliseconds); })]); }
  finally { clearTimeout(timer); }
}
function showError(message) {
  $('#error').textContent = message;
  $('#capture-status').textContent = message;
  $('#error').scrollIntoView({ block: 'nearest' });
}
$('#popup-version').textContent = `BỘ KẾT NỐI NỀN · v${chrome.runtime.getManifest().version}`;
document.querySelector('#center').addEventListener('click', () => chrome.tabs.create({ url: HUB_ORIGIN }).then(() => window.close()));
document.querySelector('#connector').addEventListener('click', async () => {
  try {
    const response = await chrome.runtime.sendMessage({ type: 'OPEN_CONNECTOR' });
    if (!response?.ok) throw new Error(response?.error || 'Không mở được bộ kết nối.');
    window.close();
  } catch (error) { document.querySelector('#error').textContent = error.message; }
});

async function renderCapture() {
  const currentRender = ++renderId;
  const { menuCaptureStatus, menuCapturePreview, menuCaptureSeed, hubConnection } = await chrome.storage.local.get(['menuCaptureStatus', 'menuCapturePreview', 'menuCaptureSeed', 'hubConnection']);
  const permission = await chrome.permissions.contains(MENU_PERMISSIONS);
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (currentRender !== renderId) return;
  const target = menuCaptureTarget(tab);
  const activeState = ['waiting', 'reading'].includes(menuCaptureStatus?.state);
  const waiting = activeState && menuCaptureStatus.deadline > Date.now();
  const remaining = waiting ? Math.max(0, Math.ceil((menuCaptureStatus.deadline - Date.now()) / 1000)) : 0;
  $('#capture-target-state').textContent = waiting ? 'Lượt đọc đang dùng tab Google đã chọn khi bắt đầu; không đổi sang tab khác.' : target.message;
  $('#capture-open-google').hidden = target.ok || waiting;
  $('#capture-permission-state').textContent = permission ? 'Đã cấp quyền menu. Có thể bấm “Bắt đầu chờ menu”.' : 'Chưa cấp quyền menu. Cấp quyền trước, sau đó bấm bắt đầu đọc.';
  $('#capture-permission').hidden = permission;
  $('#capture-permission').disabled = grantingPermission;
  $('#capture-menu').disabled = !permission || waiting || startingCapture || grantingPermission;
  setButtonContent($('#capture-menu'), waiting ? `Đang chờ / đọc menu · ${remaining}s` : startingCapture ? 'Đang khởi động lượt đọc…' : 'Bắt đầu chờ menu (30 giây)', 'users');
  $('#capture-cancel').hidden = !waiting;
  if (!startingCapture && !grantingPermission) $('#capture-status').textContent = activeState && !waiting
    ? 'Lượt đọc menu đã hết thời gian / nền bị dừng. Bấm bắt đầu lại; nếu lỗi hãy xem chẩn đoán bên dưới.'
    : menuCaptureStatus?.message || 'Chưa có lượt đọc. Sau khi bấm bắt đầu, trạng thái phải đổi thành “Đã bắt đầu chờ menu”.';
  const currentPreview = menuCaptureStatus?.state === 'preview' ? menuCapturePreview : null;
  $('#capture-accounts').replaceChildren(...(currentPreview?.accounts || []).map(account => {
    const row = document.createElement('li'); row.textContent = `${account.email}${account.signedOut ? ' · đã đăng xuất' : ''}`; return row;
  }));
  $('#capture-confirm').hidden = !currentPreview?.accounts?.length;
  $('#capture-confirm').disabled = !hubConnection;
  const seed = validMenuSeed(menuCaptureSeed, hubConnection?.id);
  $('#capture-clear').hidden = !menuCaptureSeed;
  $('#capture-seed-state').textContent = seed ? `Đã xác nhận ${seed.accounts.length} email, dùng trong profile này đến ${new Date(seed.expiresAt).toLocaleTimeString('vi-VN')}. Bấm “Chỉ tìm email” trên thẻ profile ở trung tâm, sau đó đồng bộ AI/Family. Chưa xác nhận đủ mọi email.`
    : menuCaptureSeed ? 'Danh sách đã hết hạn hoặc thuộc kết nối khác. Đọc menu lại.' : !hubConnection ? 'Cần kết nối profile với trung tâm trước khi dùng danh sách.' : '';
  $('#capture-diagnostics').hidden = !menuCapturePreview && !menuCaptureStatus;
  $('#capture-diagnostic-text').textContent = JSON.stringify(menuCaptureDiagnostics(menuCaptureStatus, menuCapturePreview, chrome.runtime.getManifest().version), null, 2);
  if (menuCaptureStatus?.state === 'error') $('#error').textContent = menuCaptureStatus.message;
}
$('#capture-open-google').addEventListener('click', async () => {
  try {
    // Opening a page alone does not grant activeTab or start a capture. The
    // user must invoke the toolbar action again on the new Google tab.
    await chrome.tabs.create({ url: 'https://www.google.com/', active: true });
    window.close();
  } catch (error) { showError(error.message); }
});
$('#capture-permission').addEventListener('click', async () => {
  if (grantingPermission) return;
  grantingPermission = true;
  $('#capture-permission').disabled = true;
  $('#capture-status').textContent = 'Đang chờ Chrome xác nhận quyền. Nếu popup đóng, mở lại Gmail Center sau khi cấp quyền; việc đọc chưa tự bắt đầu.';
  try {
    const granted = await chrome.permissions.request(MENU_PERMISSIONS);
    if (!granted) throw new Error('Bạn chưa cấp quyền đọc khung menu. Luồng đồng bộ hiện có vẫn giữ nguyên.');
    await chrome.storage.local.set({ menuCaptureStatus: { state: 'ready', message: 'Đã cấp quyền. Bấm “Bắt đầu chờ menu” để tạo lượt đọc; chưa có email nào được lấy.' } });
    $('#error').textContent = '';
  } catch (error) {
    showError(error.message);
    await chrome.storage.local.set({ menuCaptureStatus: { state: 'error', stage: 'popup-permission-request', attempts: 0, message: error.message } }).catch(() => {});
  }
  finally { grantingPermission = false; renderCapture().catch(error => showError(error.message)); }
});
$('#capture-menu').addEventListener('click', async () => {
  if (startingCapture) return;
  startingCapture = true;
  $('#capture-menu').disabled = true;
  setButtonContent($('#capture-menu'), 'Đang khởi động lượt đọc…', 'users');
  $('#capture-status').textContent = 'Đang kiểm tra tab Google và yêu cầu nền bắt đầu. Chỉ đóng popup sau khi thấy “Đã bắt đầu chờ menu”.';
  $('#error').textContent = '';
  let stage = 'popup-query-tab'; let tabCheck = null;
  try {
    // This click does not request permissions: permission prompts may close
    // the popup and previously discarded the rest of this handler silently.
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    stage = 'popup-validate-tab';
    const target = menuCaptureTarget(tab); tabCheck = target.tabCheck;
    if (!target.ok) throw new Error(target.message);
    stage = 'popup-check-menu-permission';
    if (!await chrome.permissions.contains(MENU_PERMISSIONS)) throw new Error('Chưa cấp quyền menu. Bấm nút “Cấp quyền đọc menu” rồi mở lại popup trước khi bắt đầu.');
    stage = 'popup-start-worker';
    const result = await withTimeout(chrome.runtime.sendMessage({ type: 'CAPTURE_ACCOUNT_MENU', tabId: tab.id }), 7000,
      'Tiến trình nền chưa xác nhận bắt đầu sau 7 giây. Mở “Kết nối / trạng thái profile này” kiểm tra lỗi hoặc Reload tiện ích rồi thử lại.');
    if (!result?.ok) throw new Error(result?.error || 'Không bắt đầu được đọc menu.');
    $('#error').textContent = '';
  } catch (error) {
    showError(error.message);
    await chrome.storage.local.set({ menuCaptureStatus: { state: 'error', stage, tabCheck, attempts: 0, message: error.message } }).catch(() => {});
  } finally { startingCapture = false; renderCapture().catch(error => showError(error.message)); }
});
$('#capture-cancel').addEventListener('click', async () => {
  try {
    const result = await withTimeout(chrome.runtime.sendMessage({ type: 'CANCEL_ACCOUNT_MENU' }), 4000, 'Nền chưa trả lời yêu cầu hủy.');
    if (!result?.ok) throw new Error(result?.error || 'Chưa hủy được lượt đọc.');
    $('#capture-status').textContent = 'Đã yêu cầu hủy; đợi lượt đọc hiện tại trả kết quả.';
  } catch (error) { showError(error.message); }
});
$('#capture-confirm').addEventListener('click', async () => {
  try {
    const { menuCapturePreview, hubConnection } = await chrome.storage.local.get(['menuCapturePreview', 'hubConnection']);
    const seed = menuSeed(menuCapturePreview, hubConnection?.id);
    await chrome.storage.local.set({ menuCaptureSeed: seed });
    await chrome.storage.local.remove('menuCapturePreview');
    await chrome.storage.local.set({ menuCaptureStatus: { state: 'confirmed', message: `Đã lưu ${seed.accounts.length} email từ menu bạn xác nhận. Chạy Chỉ tìm email trên thẻ profile để gửi danh sách về trung tâm.` } });
    $('#error').textContent = ''; await renderCapture();
  } catch (error) { showError(error.message); }
});
$('#capture-clear').addEventListener('click', async () => {
  try { await chrome.storage.local.remove('menuCaptureSeed'); await chrome.storage.local.set({ menuCaptureStatus: { state: 'cleared', message: 'Đã bỏ danh sách menu. Lệnh mới dùng lại phát hiện tự động.' } }); await renderCapture(); }
  catch (error) { showError(error.message); }
});
$('#capture-copy-diagnostics').addEventListener('click', async () => {
  try {
    // Export directly from storage at click time, including errors saved by an
    // older worker; don't require another failed capture or a worker reload.
    const { menuCaptureStatus, menuCapturePreview } = await chrome.storage.local.get(['menuCaptureStatus', 'menuCapturePreview']);
    const value = JSON.stringify(menuCaptureDiagnostics(menuCaptureStatus, menuCapturePreview, chrome.runtime.getManifest().version), null, 2);
    $('#capture-diagnostic-text').textContent = value;
    await navigator.clipboard.writeText(value);
    $('#capture-copy-status').textContent = 'Đã sao chép. Chẩn đoán không kèm query/token hoặc nội dung hộp thư.';
  } catch {
    const range = document.createRange(); range.selectNodeContents($('#capture-diagnostic-text'));
    const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range);
    $('#capture-copy-status').textContent = 'Chrome không cho sao chép tự động. Đã chọn chẩn đoán; nhấn Ctrl+C.';
  }
});
chrome.storage.onChanged.addListener((changes, area) => { if (area === 'local' && Object.keys(changes).some(key => key.startsWith('menuCapture'))) renderCapture().catch(error => showError(error.message)); });
chrome.permissions.onAdded.addListener(() => renderCapture().catch(error => showError(error.message)));
chrome.permissions.onRemoved.addListener(() => renderCapture().catch(error => showError(error.message)));
renderCapture().catch(error => showError(error.message));
const captureRefresh = setInterval(() => renderCapture().catch(error => showError(error.message)), 1000);
window.addEventListener('unload', () => clearInterval(captureRefresh));