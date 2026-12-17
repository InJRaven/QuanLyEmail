import { call, centerOrigin, loadSettings } from './api.js';

const $ = id => document.getElementById(id);
const status = (text, ok = false) => { $('status').textContent = text; $('status').classList.toggle('ok', ok); };

loadSettings().then(s => {
  $('center').value = s.center || '';
  $('key').value = s.key || '';
  $('cf-id').value = s.cfId || '';
  $('cf-secret').value = s.cfSecret || '';
});

$('form').addEventListener('submit', event => {
  event.preventDefault();
  let center;
  try { center = centerOrigin($('center').value); } catch (error) { status(error.message); return; }
  // Request host access inside the click gesture, before any await.
  chrome.permissions.request({ origins: [center + '/*'] }).then(async granted => {
    if (!granted) { status('Chưa cấp quyền truy cập địa chỉ trung tâm.'); return; }
    const settings = { center, key: $('key').value.trim(), cfId: $('cf-id').value.trim(), cfSecret: $('cf-secret').value.trim() };
    await chrome.storage.local.set(settings);
    status('Đang kiểm tra…');
    try {
      const { owners } = await call('/remote/state', { settings });
      status(`Đã kết nối. Thấy ${owners.length} chủ nhóm.`, true);
    } catch (error) { status(error.message); }
  }).catch(error => status(error.message));
});

$('clear').addEventListener('click', async () => {
  const { center } = await loadSettings();
  await chrome.storage.local.clear();
  if (center) await chrome.permissions.remove({ origins: [center + '/*'] }).catch(() => {});
  for (const id of ['center', 'key', 'cf-id', 'cf-secret']) $(id).value = '';
  status('Đã xóa cấu hình và quyền truy cập.', true);
});
