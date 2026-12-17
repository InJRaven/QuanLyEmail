// Calls only the /remote/* API of the configured Gmail Center with a revocable key.
const KEYS = ['center', 'key', 'cfId', 'cfSecret'];

export async function loadSettings() {
  return chrome.storage.local.get(KEYS);
}

export function centerOrigin(value) {
  let url;
  try { url = new URL(String(value || '').trim()); } catch { throw new Error('Địa chỉ trung tâm không hợp lệ.'); }
  const local = url.protocol === 'http:' && url.hostname === '127.0.0.1';
  if (!(url.protocol === 'https:' || local) || url.username || url.password) throw new Error('Dùng địa chỉ https:// hoặc http://127.0.0.1:47831.');
  return url.origin;
}

export async function call(path, { method = 'GET', body, settings } = {}) {
  const s = settings || await loadSettings();
  if (!s.center || !s.key) throw new Error('Chưa cấu hình. Mở trang Cài đặt của extension.');
  const headers = { Authorization: 'Bearer ' + s.key };
  if (s.cfId && s.cfSecret) Object.assign(headers, { 'CF-Access-Client-Id': s.cfId, 'CF-Access-Client-Secret': s.cfSecret });
  if (body) headers['Content-Type'] = 'application/json';
  let response;
  try {
    response = await fetch(s.center + path, { method, headers, body: body && JSON.stringify(body), credentials: 'omit', redirect: 'error',
      signal: AbortSignal.timeout(15000) });
  } catch { throw new Error('Không liên lạc được trung tâm. Kiểm tra địa chỉ, mạng và Cloudflare Access.'); }
  let data = {};
  try { data = await response.json(); } catch { /* Cloudflare login page or proxy error. */ }
  if (response.status === 401) throw new Error(data.error || 'Khóa điều khiển sai hoặc đã bị thu hồi.');
  if (!response.ok) throw new Error(data.error || `Trung tâm báo lỗi ${response.status}. Nếu dùng Cloudflare Access, kiểm tra Service Token.`);
  return data;
}
