import { call, centerOrigin, loadSettings } from './api.js';

const $ = id => document.getElementById(id);
const status = (text, ok = false) => { $('status').textContent = text; $('status').classList.toggle('ok', ok); };

// A gcc1_ connection code from the dashboard carries every value at once.
function parseCode(text) {
  let value;
  try { value = JSON.parse(atob(text.slice(5).replace(/-/g, '+').replace(/_/g, '/'))); } catch { throw new Error('Mã kết nối không hợp lệ. Sao chép lại nguyên mã từ dashboard.'); }
  if (typeof value?.center !== 'string' || typeof value.key !== 'string' || !value.key.startsWith('gcr_')) throw new Error('Mã kết nối thiếu địa chỉ hoặc khóa.');
  return { center: value.center, key: value.key, cfId: String(value.cfId || ''), cfSecret: String(value.cfSecret || '') };
}

// Saved secrets are never put back into the page: inputs stay empty and show
// only a masked preview. An empty manual field keeps the saved value.
const masked = value => value ? value.slice(0, 3) + '*'.repeat(12) : '';
function showSaved(s) {
  $('center').value = s.center || '';
  for (const [id, value] of [['key', s.key], ['cf-id', s.cfId], ['cf-secret', s.cfSecret]]) {
    $(id).value = '';
    $(id).placeholder = value ? masked(value) + ' (đã lưu)' : '';
  }
}
let saved = {};
loadSettings().then(s => {
  saved = s;
  showSaved(s);
  if (s.center) status('Đã cấu hình cho ' + s.center + '. Dán mã mới nếu muốn đổi.', true);
});

$('form').addEventListener('submit', event => {
  event.preventDefault();
  let settings;
  try {
    const code = $('code').value.trim();
    const typed = id => $(id).value.trim();
    const raw = code ? (code.startsWith('gcc1_') ? parseCode(code) : (() => { throw new Error('Mã kết nối phải bắt đầu bằng gcc1_.'); })())
      : { center: $('center').value, key: typed('key') || saved.key || '', cfId: typed('cf-id') || saved.cfId || '', cfSecret: typed('cf-secret') || saved.cfSecret || '' };
    if (!raw.key) throw new Error('Dán mã kết nối, hoặc mở “Nhập tay” để điền khóa.');
    settings = { ...raw, center: centerOrigin(raw.center) };
  } catch (error) { status(error.message); return; }
  // Request host access inside the click gesture, before any await.
  chrome.permissions.request({ origins: [settings.center + '/*'] }).then(async granted => {
    if (!granted) { status('Chưa cấp quyền truy cập địa chỉ trung tâm.'); return; }
    await chrome.storage.local.set(settings);
    saved = settings;
    await chrome.storage.session.clear();
    $('code').value = '';
    showSaved(settings);
    status('Đang kiểm tra…');
    try {
      const { owners } = await call('/remote/state', { settings });
      status(`Đã kết nối ${settings.center}. Thấy ${owners.length} chủ nhóm.`, true);
    } catch (error) { status(error.message); }
  }).catch(error => status(error.message));
});

$('clear').addEventListener('click', async () => {
  const { center } = await loadSettings();
  await chrome.storage.local.clear();
  await chrome.storage.session.clear();
  saved = {};
  if (center) await chrome.permissions.remove({ origins: [center + '/*'] }).catch(() => {});
  $('code').value = '';
  showSaved({});
  status('Đã xóa cấu hình và quyền truy cập.', true);
});
