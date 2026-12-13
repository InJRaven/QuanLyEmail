import { collectAccountChooser, inspectAccountMenuHost } from './collector.js';
import { CONNECTOR_VERSION, normalizeEmail } from './domain.js';

export const MENU_PERMISSIONS = { permissions: ['webNavigation'], origins: ['https://ogs.google.com/*'] };
export const MENU_SEED_MS = 30 * 60000;
const hosts = ['google.com', 'www.google.com', 'google.com.vn', 'www.google.com.vn', 'mail.google.com', 'one.google.com', 'myaccount.google.com', 'families.google.com', 'accounts.google.com'];

export function isMenuHost(raw) {
  try { const url = new URL(raw); return url.protocol === 'https:' && !url.port && !url.username && !url.password && hosts.includes(url.hostname); } catch { return false; }
}

// A tab can exist without exposing its URL (for example, without an activeTab
// grant). Do not mistake that for a known non-Google page, use pendingUrl, or
// silently pick another tab. Persist only host/protocol, never title/path/query.
export function menuCaptureTarget(tab) {
  const tabCheck = { state: 'tab-unavailable', protocol: null, host: null };
  if (!Number.isInteger(tab?.id) || tab.id < 0) return { ok: false, tabCheck,
    message: 'Không tìm thấy tab đang chọn. Mở trang Google trong profile này, rồi bấm biểu tượng Gmail Center trên thanh công cụ của chính tab đó.' };
  if (typeof tab.url !== 'string' || !tab.url.trim()) return { ok: false, tabCheck: { ...tabCheck, state: 'url-unavailable' },
    message: 'Chrome chưa cung cấp URL của tab đang chọn; chưa thể biết đó có phải trang Google. Đóng popup, mở trang Google rồi bấm lại biểu tượng Gmail Center trên thanh công cụ. Không mở popup.html như một tab riêng; quyền đọc khung menu không thay thế quyền truy cập tab.' };
  let url;
  try { url = new URL(tab.url); } catch { /* An invalid URL is not a supported capture target. */ }
  tabCheck.state = 'unsupported-tab';
  if (url) {
    tabCheck.protocol = ['https:', 'http:', 'chrome:', 'edge:', 'about:', 'chrome-extension:', 'file:', 'data:', 'blob:'].includes(url.protocol) ? url.protocol : 'other:';
    if (['https:', 'http:'].includes(url.protocol)) tabCheck.host = url.hostname;
  }
  if (!isMenuHost(tab.url)) {
    const context = ['127.0.0.1', 'localhost', '[::1]'].includes(tabCheck.host) ? 'Tab đang chọn là trang trên máy, không phải trang Google.'
      : tabCheck.protocol === 'chrome-extension:' ? 'Tab đang chọn là trang tiện ích, không phải trang Google.'
        : 'Tab đang chọn không phải trang Google được hỗ trợ.';
    return { ok: false, tabCheck, message: `${context} Bấm “Mở trang Google để đọc menu”, rồi bấm biểu tượng Gmail Center trên thanh công cụ của chính tab đó.` };
  }
  tabCheck.state = 'supported';
  return { ok: true, tabCheck, message: `Tab đang chọn: ${tabCheck.host}. Chỉ đọc menu sau khi bạn bấm “Bắt đầu chờ menu”.` };
}

export function menuFramePath(raw) {
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' || url.port || url.username || url.password) return '';
    return url.hostname === 'ogs.google.com' && /^\/(?:u\/\d+\/)?widget\/account\/?$/.test(url.pathname)
      || url.hostname === 'accounts.google.com' && /^\/(?:SignOutOptions|AccountChooser)(?:\/|$)/i.test(url.pathname) ? `${url.origin}${url.pathname}` : '';
  } catch { return ''; }
}

export function safeFrameLocation(raw) {
  try {
    const url = new URL(raw);
    if (['about:', 'data:', 'blob:'].includes(url.protocol)) return { origin: url.protocol, path: ['blank', 'srcdoc'].includes(url.pathname) ? url.pathname : ':opaque' };
    if (!['https:', 'http:'].includes(url.protocol)) return { origin: url.protocol, path: '/…' };
    const google = /^(?:ogs|accounts|www|mail|one|myaccount|families)\.google\.com$/.test(url.hostname);
    const path = google ? url.pathname.replace(/[a-z0-9.!#$%&'*+\/=?^_`{|}~-]+@[a-z0-9.-]+\.[a-z]{2,63}/gi, ':email').replace(/[a-z0-9_-]{24,}/gi, ':id').slice(0, 160) : '/…';
    return { origin: url.origin, path };
  } catch { return { origin: 'invalid:', path: '' }; }
}

function diagnosticMessage(value) {
  if (typeof value !== 'string') return '';
  // Chrome injection errors may contain the full tab URL. Keep the reason,
  // but never copy its query/fragment, path IDs or credentials to diagnostics.
  return value.replace(/(?:https?|blob|data|chrome-extension):[^\s<>"']+/gi, raw => {
    try {
      const url = new URL(raw);
      return ['https:', 'http:'].includes(url.protocol) ? `${url.origin}/…` : `${url.protocol}…`;
    } catch { return '[địa chỉ đã ẩn]'; }
  }).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').slice(0, 1600);
}

// Diagnostic export must describe the current status, not silently borrow a
// stale preview's host/frames after a startup error. This also works on saved
// v2.4.9 failures: their message already exists in local storage.
export function menuCaptureDiagnostics(status, preview, readerVersion) {
  const state = typeof status?.state === 'string' ? status.state : 'idle';
  const previewStatus = state === 'preview';
  const message = diagnosticMessage(status?.message || (previewStatus ? preview?.message : ''));
  const frames = Array.isArray(status?.diagnostics) ? status.diagnostics
    : previewStatus && Array.isArray(preview?.diagnostics) ? preview.diagnostics : [];
  return {
    schemaVersion: 2,
    state,
    attempts: Number.isInteger(status?.attempts) && status.attempts >= 0 ? status.attempts : 0,
    attemptMeaning: 'Số lần đọc đã hoàn thành; lỗi trong lần đọc đầu tiên vẫn có thể là 0.',
    message: message || (state === 'error' ? 'Bản ghi lỗi không có thông báo; chưa đủ dữ liệu để kết luận nguyên nhân.' : ''),
    error: state === 'error' ? message || 'Thông báo lỗi chưa được lưu.' : null,
    stage: typeof status?.stage === 'string' ? status.stage : 'not-recorded',
    reader: readerVersion,
    source: status?.source || (previewStatus ? preview?.source : undefined) || null,
    host: status?.sourceHost || (previewStatus ? preview?.sourceHost : undefined) || null,
    tabCheck: status?.tabCheck ? { state: status.tabCheck.state, protocol: status.tabCheck.protocol, host: status.tabCheck.host } : null,
    frames,
    previousPreview: preview && !previewStatus ? {
      ignored: true, reason: 'Bản xem trước cũ không phải kết quả của trạng thái hiện tại.',
    } : null,
  };
}

export async function captureAccountMenu(tabId, api = globalThis.chrome) {
  const tab = await api.tabs.get(tabId);
  if (!isMenuHost(tab.url)) throw new Error('Chỉ đọc menu trên trang Google được hỗ trợ. Không đọc trang web khác.');
  if (!await api.permissions.contains(MENU_PERMISSIONS)) throw new Error('Chưa cấp quyền đọc khung menu Google. Bấm lại từ popup để cấp quyền.');
  const inspected = await api.scripting.executeScript({ target: { tabId, frameIds: [0] }, func: inspectAccountMenuHost });
  const host = inspected.find(frame => frame.frameId === 0)?.result;
  if (host?.state !== 'menu-host') throw new Error('Tab đã chuyển trang hoặc không thể kiểm tra menu Google.');
  const visible = new Set(host.frames.filter(frame => frame.visible && menuFramePath(`${frame.origin}${frame.path}`)).map(frame => `${frame.origin}${frame.path}`));
  const tree = await api.webNavigation.getAllFrames({ tabId }) || [];
  // Navigation reports the current document URL, unlike iframe.src, which can
  // remain about:blank. Known menu documents may check their own visibility;
  // never broaden this to app widgets, cookie helpers or arbitrary frames.
  const targets = tree.filter(frame => menuFramePath(frame.url)).slice(0, 12);
  const accounts = new Map();
  const diagnostics = [{ state: 'inventory', domFrames: host.frameTotal ?? host.frames.length, treeFrames: tree.length, supportedVisibleFrames: visible.size,
    accountControls: host.accountControls, expandedAccountControls: host.expandedAccountControls }];
  diagnostics.push(...host.frames.slice(0, 32).map(frame => ({ path: `${frame.origin}${frame.path}`,
    state: menuFramePath(`${frame.origin}${frame.path}`) ? frame.visible ? 'visible-menu-frame' : 'hidden-menu-frame' : 'unrecognized-frame-not-read',
    visible: frame.visible, visibilityReason: frame.visibilityReason, kind: frame.kind, accountLabel: frame.accountLabel, count: 0 })));
  diagnostics.push(...tree.slice(0, 32).map(frame => ({ ...safeFrameLocation(frame.url), frameId: frame.frameId, parentFrameId: frame.parentFrameId,
    state: menuFramePath(frame.url) ? targets.includes(frame) ? 'menu-frame-visibility-pending' : 'menu-frame-limit-not-read' : 'unrecognized-frame-not-read' })));
  // The collector has a separate, restricted inline mode. On a host page it
  // can only read a visible Google account menu anchored/labeled as such,
  // never arbitrary Google search result or Gmail content.
  try {
    const topResults = await api.scripting.executeScript({ target: { tabId, frameIds: [0] }, func: collectAccountChooser, args: [{ inline: true }] });
    const inline = topResults.find(frame => frame.frameId === 0)?.result;
    diagnostics.push({ state: inline?.state || 'inline-no-result', source: 'top-frame-menu', containers: inline?.containers || 0, count: inline?.accounts?.length || 0 });
    for (const candidate of inline?.source === 'inline-menu' ? inline.accounts || [] : []) {
      try {
        const email = normalizeEmail(candidate.email);
        accounts.set(email, { email, signedOut: candidate.signedOut === true || accounts.get(email)?.signedOut === true });
      } catch { /* Never infer an identity from a malformed row. */ }
    }
  } catch { diagnostics.push({ state: 'inline-access-failed', source: 'top-frame-menu', count: 0 }); }
  // Check the bounded set in parallel: several hidden widgets must not turn
  // their individual visibility deadlines into a failed six-second poll.
  const readings = await Promise.all(targets.map(async frame => {
    try {
      const results = await api.scripting.executeScript({ target: { tabId, ...(frame.documentId ? { documentIds: [frame.documentId] } : { frameIds: [frame.frameId] }) },
        func: collectAccountChooser, args: [{ visibleFrame: true }] });
      return { frame, result: results.find(value => value.frameId === frame.frameId)?.result };
    } catch { return { frame, failed: true }; }
  }));
  for (const { frame, result, failed } of readings) {
    const route = menuFramePath(frame.url);
    if (failed) { diagnostics.push({ path: route, frameId: frame.frameId, state: 'frame-access-failed', count: 0 }); continue; }
    const confirmed = result?.visibility?.visible === true;
    diagnostics.push({ path: route, frameId: frame.frameId, state: result?.state || 'no-result', count: confirmed ? result?.accounts?.length || 0 : 0,
      visible: confirmed, visibilityReason: result?.visibility?.reason || 'not-confirmed' });
    for (const candidate of confirmed ? result.accounts || [] : []) {
      try {
        const email = normalizeEmail(candidate.email);
        accounts.set(email, { email, signedOut: candidate.signedOut === true || accounts.get(email)?.signedOut === true });
      } catch { /* Invalid or ambiguous row is not an account. */ }
    }
  }
  const emptyReason = diagnostics.some(item => item.state === 'frame-access-failed') ? 'Có khung không truy cập được; xem frame-access-failed trong chẩn đoán.'
    : diagnostics.some(item => item.state === 'menu-frame-hidden') ? 'Khung tài khoản chưa được xác nhận hiển thị; mở avatar Google trên trang và giữ menu mở. Không đọc nội dung khung bị ẩn.'
      : diagnostics.some(item => item.state === 'menu-frame-visibility-unavailable') ? 'Trình duyệt chưa xác nhận được hiển thị của khung; không đọc email khi chưa có bằng chứng.' : '';
  return { readerVersion: CONNECTOR_VERSION, capturedAt: new Date().toISOString(), source: 'open-menu', sourceHost: host.host,
    accounts: [...accounts.values()].slice(0, 100), complete: false, diagnostics,
    message: accounts.size ? `Đọc được ${Math.min(accounts.size, 100)} email từ menu đang mở. Kiểm tra danh sách rồi xác nhận; chưa coi đây là mọi tài khoản trong profile.`
      : `Chưa đọc được email: ${targets.length ? 'đã thấy khung menu được hỗ trợ nhưng không đọc được dòng tài khoản.'
        : host.frames.some(frame => frame.visible) ? 'có iframe trên trang nhưng chưa nhận diện được khung menu; không tự đọc khung lạ.'
          : 'chưa thấy menu tài khoản được hỗ trợ, kể cả menu nằm trực tiếp trong trang.'}${emptyReason ? ` ${emptyReason}` : ''} Chẩn đoán đã ghi cả khung bị bỏ qua; không tự cấp lại quyền hoặc tăng thời gian chờ.` };
}

export function menuSeed(preview, connectorId, now = Date.now()) {
  if (!connectorId || preview?.source !== 'open-menu' || !hosts.includes(preview.sourceHost) || !Array.isArray(preview.accounts)
    || !Number.isFinite(Date.parse(preview.capturedAt)) || now - Date.parse(preview.capturedAt) > 10 * 60000 || Date.parse(preview.capturedAt) > now) throw new Error('Danh sách xem trước không hợp lệ / quá 10 phút. Hãy đọc menu lại.');
  const accounts = new Map();
  for (const value of preview.accounts.slice(0, 100)) {
    const email = normalizeEmail(value.email);
    accounts.set(email, { email, signedOut: value.signedOut === true || accounts.get(email)?.signedOut === true });
  }
  if (!accounts.size) throw new Error('Chưa có email để xác nhận.');
  return { source: 'open-menu', connectorId, capturedAt: preview.capturedAt, expiresAt: new Date(now + MENU_SEED_MS).toISOString(), accounts: [...accounts.values()] };
}

export function validMenuSeed(seed, connectorId, now = Date.now()) {
  if (!connectorId || seed?.source !== 'open-menu' || seed.connectorId !== connectorId || !Array.isArray(seed.accounts)
    || !Number.isFinite(Date.parse(seed.capturedAt)) || Date.parse(seed.capturedAt) > now || now - Date.parse(seed.capturedAt) > MENU_SEED_MS + 10 * 60000
    || !Number.isFinite(Date.parse(seed.expiresAt)) || Date.parse(seed.expiresAt) <= now || Date.parse(seed.expiresAt) > now + MENU_SEED_MS) return null;
  try {
    const accounts = seed.accounts.slice(0, 100).map(value => ({ email: normalizeEmail(value.email), signedOut: value.signedOut === true }));
    return accounts.length ? { ...seed, accounts } : null;
  } catch { return null; }
}