import { HUB_ORIGIN, SYNC_ORIGINS, PAYMENTS_PERMISSION, hubCall, connectorHealth } from './lib/sync-engine.js';
import { CONNECTOR_VERSION } from './lib/domain.js';
import { applyIcons } from './lib/icons.js';

const $ = selector => document.querySelector(selector);
let credentials = null;
let paused = false;
let backgroundStatus = {};
const status = text => { $('#status').textContent = text; };
const failure = error => { $('#failure').textContent = error?.message || String(error || ''); };

async function refreshHealth() {
  const health = await connectorHealth();
  const missing = Object.entries(health.googleAccess).filter(([, granted]) => !granted).map(([host]) => host);
  $('#version').textContent = `Bộ kết nối v${health.version}. Nếu trung tâm yêu cầu phiên bản mới hơn: Reload extension ở chrome://extensions / edge://extensions rồi mở lại tab này. Không cần ghép lại.`;
  $('#grant').hidden = missing.length === 0;
  $('#permission-status').textContent = missing.length
    ? `Chưa đủ quyền đọc Google: ${missing.join(', ')}. Kết nối với trung tâm không đồng nghĩa đã cấp quyền Google. Bấm “Cấp quyền phát hiện & đồng bộ Google” bên dưới.`
    : 'Đã cấp quyền cả 4 miền Google. Tiến trình nền nhận lệnh từ trung tâm; có thể đóng tab này. “Chỉ tìm email” không đọc gói / Family.';
  $('#grant-payments').hidden = health.paymentsRead;
  $('#revoke-payments').hidden = !health.paymentsRead;
  $('#payments-status').textContent = health.paymentsRead
    ? 'Đã bật đọc gói cho profile này. Bấm Đồng bộ tại Quản lý Family để cập nhật.'
    : 'Đang tắt đối chiếu với Google Payments. Bạn vẫn có thể đồng bộ gói từ Tài khoản Google.';
  return health;
}

function render() {
  $('#pair-form').hidden = Boolean(credentials);
  $('#disconnect').hidden = !credentials;
  $('#pause').hidden = !credentials || paused;
  $('#resume').hidden = !credentials || !paused;
  if (!credentials) status('Mở trang trung tâm, chọn profile và tạo mã kết nối; dán mã vào đây. Chỉ cần ghép một lần cho mỗi profile.');
  else status(paused ? 'Đã tạm dừng nhận lệnh nền. Bấm Tiếp tục để bật lại.' : backgroundStatus.message || 'Đang khởi động kết nối nền. Không cần giữ tab này mở.');
  $('#last-job').textContent = backgroundStatus.lastJobMessage ? `Lệnh gần nhất: ${backgroundStatus.lastJobMessage}` : '';
  failure(backgroundStatus.error || '');
}

async function wakeBackground() {
  const response = await chrome.runtime.sendMessage({ type: 'WAKE_BACKGROUND' });
  if (!response?.ok) throw new Error(response?.error || `Không khởi động được tiến trình nền. Hãy Reload extension v${CONNECTOR_VERSION}.`);
}

$('#open-center').addEventListener('click', () => chrome.tabs.create({ url: HUB_ORIGIN }));
$('#grant').addEventListener('click', async () => {
  try {
    const granted = await chrome.permissions.request({ origins: SYNC_ORIGINS });
    status(granted ? 'Đã cấp quyền Google. Kết nối profile hoặc tiếp tục nhận lệnh.' : 'Chưa cấp quyền. Không thể tự đồng bộ profile này.');
    const health = await refreshHealth();
    if (credentials) await hubCall('/connector/heartbeat', { health }, credentials);
    await wakeBackground();
  } catch (error) { failure(error); }
});
async function setPaymentsRead(enabled) {
  const controls = [$('#grant-payments'), $('#revoke-payments')];
  for (const control of controls) control.disabled = true;
  $('#payments-error').textContent = '';
  try {
    // Request from the button gesture, separately from the four sync hosts.
    if (enabled && !await chrome.permissions.request(PAYMENTS_PERMISSION)) {
      $('#payments-error').textContent = 'Chưa cấp quyền đọc gói Google Payments.';
      return;
    }
    await chrome.storage.local.set({ paymentPlansEnabled: enabled });
    if (!enabled) await chrome.permissions.remove(PAYMENTS_PERMISSION);
    const health = await refreshHealth();
    if (credentials) await hubCall('/connector/heartbeat', { health }, credentials);
    await wakeBackground();
  } catch (error) { $('#payments-error').textContent = error.message; }
  finally { for (const control of controls) control.disabled = false; }
}
$('#grant-payments').addEventListener('click', () => setPaymentsRead(true));
$('#revoke-payments').addEventListener('click', () => setPaymentsRead(false));
$('#pair-form').addEventListener('submit', async event => {
  event.preventDefault();
  event.submitter.disabled = true;
  try {
    const saved = await chrome.storage.local.get('connectorInstanceId');
    const instanceId = saved.connectorInstanceId || crypto.randomUUID();
    await chrome.storage.local.set({ connectorInstanceId: instanceId });
    const browser = /Edg\//.test(navigator.userAgent) ? 'Edge' : /Chrome\//.test(navigator.userAgent) ? 'Chrome' : 'Chromium';
    credentials = await hubCall('/connector/pair', { code: $('#pair-code').value, name: $('#profile-name').value, instanceId, browser });
    await chrome.storage.local.remove(['menuCaptureSeed', 'menuCapturePreview']);
    paused = false;
    await chrome.storage.local.set({ hubConnection: credentials, backgroundPaused: false });
    render(); failure(''); await wakeBackground();
  } catch (error) { failure(error); }
  finally { event.submitter.disabled = false; }
});
$('#resume').addEventListener('click', async () => {
  try { paused = false; await chrome.storage.local.set({ backgroundPaused: false }); render(); await wakeBackground(); } catch (error) { failure(error); }
});
$('#pause').addEventListener('click', async () => {
  try {
    paused = true; await chrome.storage.local.set({ backgroundPaused: true }); render();
    if (backgroundStatus.busy) status('Sẽ dừng nhận lệnh mới sau khi lệnh hiện tại kết thúc. Có thể hủy lệnh ở trung tâm.');
  } catch (error) { failure(error); }
});
$('#check-now').addEventListener('click', () => wakeBackground().catch(failure));
$('#disconnect').addEventListener('click', async () => {
  const latest = await chrome.storage.local.get('backgroundStatus');
  if (latest.backgroundStatus?.busy) { failure(new Error('Hãy hủy lệnh từ trung tâm trước rồi chờ lệnh dừng.')); return; }
  credentials = null;
  await chrome.storage.local.remove(['hubConnection', 'menuCaptureSeed', 'menuCapturePreview']);
  render(); status('Đã ngắt trên profile này. Có thể thu hồi bộ kết nối ở trang trung tâm.');
});
$('#export-legacy').addEventListener('click', async () => {
  const { managerState } = await chrome.storage.local.get('managerState');
  const url = URL.createObjectURL(new Blob([JSON.stringify(managerState, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a'); link.href = url; link.download = 'gmail-center-legacy-v1.json'; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
});

async function initialize() {
  const stored = await chrome.storage.local.get(['hubConnection', 'managerState', 'backgroundPaused', 'backgroundStatus']);
  credentials = stored.hubConnection || null;
  paused = stored.backgroundPaused === true;
  backgroundStatus = stored.backgroundStatus || {};
  $('#export-legacy').hidden = !stored.managerState?.accounts?.length;
  await refreshHealth();
  render(); await wakeBackground();
}
applyIcons();
initialize().catch(failure);
chrome.permissions.onAdded.addListener(() => refreshHealth().catch(failure));
chrome.permissions.onRemoved.addListener(() => refreshHealth().catch(failure));
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (changes.paymentPlansEnabled) refreshHealth().catch(failure);
  if (changes.backgroundStatus) backgroundStatus = changes.backgroundStatus.newValue || {};
  if (changes.hubConnection) credentials = changes.hubConnection.newValue || null;
  if (changes.backgroundPaused) paused = changes.backgroundPaused.newValue === true;
  if (changes.backgroundStatus || changes.hubConnection || changes.backgroundPaused) render();
});
