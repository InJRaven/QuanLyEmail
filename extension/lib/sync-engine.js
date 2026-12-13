import { accountUrl, normalizeEmail, pageKind } from './domain.js';
import { analyzeSnapshot } from './analyzer.js';
import { collectVisiblePage, collectAccountChooser } from './collector.js';
import { validMenuSeed } from './menu-capture.js';
import { enrichMemberEmails, removeDueMember } from './family-removal.js';
import { keepVerificationTab, verificationState, waitForVerification } from './family-verification.js';
import { inviteFamilyMember } from './family-invite.js';
import { isOwnerPlansPage, readOwnerPlans } from './owner-plans.js';

export const HUB_ORIGIN = 'http://127.0.0.1:47831';
export const SYNC_ORIGINS = ['https://one.google.com/*', 'https://myaccount.google.com/*', 'https://families.google.com/*', 'https://accounts.google.com/*'];
export const PAYMENTS_PERMISSION = { origins: ['https://payments.google.com/*'] };
const pause = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

async function canReadPayments() {
  // A broad browser site permission alone does not opt a profile in.
  try {
    const settings = await chrome.storage?.local?.get('paymentPlansEnabled');
    return settings?.paymentPlansEnabled === true && await chrome.permissions.contains(PAYMENTS_PERMISSION);
  } catch { return false; }
}

export async function connectorHealth() {
  const entries = await Promise.all(SYNC_ORIGINS.map(async origin => [new URL(origin.replace('*', '')).hostname, await chrome.permissions.contains({ origins: [origin] })]));
  return { version: chrome.runtime.getManifest().version, googleAccess: Object.fromEntries(entries), runner: 'service-worker', pollIntervalSeconds: 30, executionProtocol: 1,
    knownAccountSync: true, activeQueuePolling: true, immediateCommands: true, managedBatchWindows: true, familySchedules: true,
    familyInvites: true, paymentsRead: await canReadPayments() };
}

export async function hubCall(pathname, input = {}, credentials = null, { timeout = 12000, signal } = {}) {
  if (!['/connector/pair', '/connector/poll', '/connector/heartbeat', '/connector/report', '/connector/release', '/connector/wait', '/connector/authorize-removal', '/connector/authorize-invite'].includes(pathname)) throw new Error('Đường dẫn trung tâm không được phép.');
  const headers = { 'Content-Type': 'application/json', 'X-Connector-Request': '1' };
  if (credentials) { headers.Authorization = `Bearer ${credentials.secret}`; headers['X-Connector-Id'] = credentials.id; }
  let response;
  try {
    response = await fetch(`${HUB_ORIGIN}${pathname}`, { method: 'POST', headers, body: JSON.stringify(input), credentials: 'omit', redirect: 'error',
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeout)]) : AbortSignal.timeout(timeout) });
  } catch { throw new Error('Không liên lạc được trung tâm. Chạy Start-Center.ps1 và giữ cửa sổ trung tâm mở.'); }
  const result = await response.json();
  if (!response.ok) throw Object.assign(new Error(result.error || `Trung tâm báo lỗi ${response.status}.`), { status: response.status });
  return result;
}

export async function waitForCommandSignal(credentials, revision, signal) {
  const result = await hubCall('/connector/wait', revision === undefined ? {} : { revision }, credentials, { timeout: 25000, signal });
  if (!Number.isSafeInteger(result.revision) || result.revision < 0 || typeof result.changed !== 'boolean') throw new Error('Tín hiệu lệnh không hợp lệ.');
  return result;
}

async function inject(tabId, func) {
  const results = await chrome.scripting.executeScript({ target: { tabId }, func });
  return results.find(item => item.frameId === 0)?.result;
}

async function readAccountChooser(tabId) {
  let frames;
  try { frames = await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, func: collectAccountChooser }); }
  catch {
    const snapshot = await inject(tabId, collectAccountChooser);
    return snapshot?.accounts?.length ? { ...snapshot, complete: false, warning: 'Chỉ đọc được khung chính; chưa xác nhận đủ tài khoản trong các iframe.' } : snapshot;
  }
  const snapshots = frames.map(frame => frame.result).filter(Boolean);
  const diagnostics = frames.slice(0, 8).map(frame => `${frame.frameId}:${frame.result?.state || 'no-result'}:${frame.result?.accounts?.length || 0}`).join(', ');
  const lists = snapshots.filter(snapshot => snapshot.state === 'chooser' && snapshot.accounts?.length);
  if (!lists.length) return { ...(snapshots.find(snapshot => snapshot.state === 'signin-required') || snapshots.find(snapshot => snapshot.state === 'empty') || snapshots[0]), diagnostics };
  const accounts = new Map();
  for (const snapshot of lists) for (const account of snapshot.accounts) {
    try {
      const email = normalizeEmail(account.email);
      accounts.set(email, { email, signedOut: account.signedOut === true || accounts.get(email)?.signedOut === true });
    } catch { /* Invalid UI row is not an account. */ }
  }
  return { accounts: [...accounts.values()].slice(0, 100), state: 'chooser', complete: accounts.size <= 100 && lists.every(snapshot => snapshot.complete === true)
      && !snapshots.some(snapshot => snapshot.state === 'empty' || snapshot.state === 'signin-required' || snapshot.incomplete === true),
    readyState: snapshots.some(snapshot => snapshot.state !== 'unsupported' && snapshot.readyState === 'loading') ? 'loading' : 'complete',
    source: lists.map(snapshot => snapshot.source || 'account-chooser').join(' + '), frames: lists.length, diagnostics };
}

const missingWindow = error => /(?:no (?:current|browser) window|no window with id|window (?:not found|does not exist)|invalid window id)/i.test(error?.message || '');

export async function prepareBatchWindow(job, { create = true } = {}) {
  if (!job?.batchSync || !/^[a-f0-9]{48}$/.test(job.launchToken || '') || !globalThis.chrome?.storage?.session) return;
  const { batchWindow: existing } = await chrome.storage.session.get('batchWindow');
  if (existing?.jobId === job.id && existing.token === job.launchToken) return;
  const markerUrl = `${HUB_ORIGIN}/batch-window/${job.launchToken}`;
  let markers = [];
  for (let attempt = 0; attempt < (job.launchWindowExpected ? 12 : 1); attempt++) {
    markers = (await chrome.tabs.query({ url: markerUrl })).filter(tab => tab.url === markerUrl && Number.isInteger(tab.windowId));
    if (markers.length || !job.launchWindowExpected) break;
    await pause(250);
  }
  if (markers.length === 1) {
    await chrome.storage.session.set({ batchWindow: { jobId: job.id, token: job.launchToken, markerId: markers[0].id, windowId: markers[0].windowId } }); return;
  }
  if (!markers.length && job.launchWindowExpected) throw new Error('Đang chờ cửa sổ đồng bộ được trung tâm mở; không tạo chồng cửa sổ khác.');
  if (markers.length || !create || !chrome.windows?.getAll) return;
  const windows = await chrome.windows.getAll({ windowTypes: ['normal'] });
  if (windows.length) return; // A user's already open profile is never owned.
  const window = await chrome.windows.create({ url: markerUrl, focused: false, type: 'normal', state: 'minimized' });
  const marker = window.tabs?.[0];
  if (!Number.isInteger(marker?.id)) throw new Error('Chưa xác nhận được cửa sổ đồng bộ đã tạo.');
  await chrome.storage.session.set({ batchWindow: { jobId: job.id, token: job.launchToken, markerId: marker.id, windowId: window.id } });
}

export async function finishBatchWindow(jobId, token, expected = false) {
  if (!globalThis.chrome?.storage?.session) return 'not-owned';
  const receipts = chrome.storage.local || chrome.storage.session;
  const { batchWindowReceipt } = await receipts.get('batchWindowReceipt');
  if (batchWindowReceipt?.jobId === jobId && (!token || batchWindowReceipt.token === token)) return batchWindowReceipt.outcome;
  if (token) await prepareBatchWindow({ id: jobId, batchSync: true, launchToken: token, launchWindowExpected: expected }, { create: false });
  const { batchWindow } = await chrome.storage.session.get('batchWindow');
  if (!batchWindow || batchWindow.jobId !== jobId) {
    if (expected) throw new Error('Chưa xác nhận được cửa sổ đồng bộ tự mở. Giữ luồng chờ bộ kết nối dọn đúng cửa sổ, không tự đóng cửa sổ khác.');
    return 'not-owned';
  }
  const markerUrl = `${HUB_ORIGIN}/batch-window/${batchWindow.token}`;
  const complete = async outcome => {
    // Preserve a receipt across a failed release request or a browser restart:
    // do not require a window already closed successfully to reappear.
    await receipts.set({ batchWindowReceipt: { jobId, token: batchWindow.token, outcome } });
    await chrome.storage.session.remove('batchWindow');
    return outcome;
  };
  let marker;
  try { marker = await chrome.tabs.get(batchWindow.markerId); } catch { return complete('already-closed'); }
  if (marker.url !== markerUrl || marker.windowId !== batchWindow.windowId || marker.pendingUrl && marker.pendingUrl !== markerUrl) {
    return complete('kept-user-window');
  }
  const tabs = await chrome.tabs.query({ windowId: batchWindow.windowId });
  const unexpected = tabs.some(tab => tab.id !== batchWindow.markerId);
  // Remove only the exact marker tab. If a user concurrently adds/moves a tab,
  // tabs.remove cannot close that tab like windows.remove would. Never kill a
  // Chrome process; closing the last owned tab closes only its empty window.
  await chrome.tabs.remove(batchWindow.markerId);
  return complete(unexpected ? 'kept-user-window' : 'closed-owned-window');
}

export async function openAccountPage(url) {
  try { return await chrome.tabs.create({ url, active: true }); }
  catch (error) {
    if (!missingWindow(error) || !chrome.windows?.create) throw error;
    // A toolbar shortcut is an explicit request for a visible page, not a work
    // tab. Keep the new window open and never add it to cleanupWorkTabs().
    try {
      const window = await chrome.windows.create({ url, focused: true, type: 'normal' });
      if (!Number.isInteger(window?.id)) throw new Error('Trình duyệt chưa xác nhận cửa sổ mới.');
      return window;
    } catch (failure) {
      throw new Error(`Không tạo được cửa sổ mở trang trong profile này: ${failure.message}. Mở đúng profile rồi thử lại; không cần ghép lại.`);
    }
  }
}

async function backgroundPage(url) {
  // Navigate only after the tab exists. Avoid initial about:blank / pendingUrl races.
  let tab;
  const { batchWindow } = chrome.storage?.session ? await chrome.storage.session.get('batchWindow') : {};
  let windowId;
  if (batchWindow) {
    try {
      const marker = await chrome.tabs.get(batchWindow.markerId);
      if (marker.windowId === batchWindow.windowId && marker.url === `${HUB_ORIGIN}/batch-window/${batchWindow.token}`) windowId = marker.windowId;
    } catch { /* Owned window was closed; normal fallback remains available. */ }
  }
  try { tab = await chrome.tabs.create({ url: 'about:blank', active: false, ...(windowId !== undefined ? { windowId } : {}) }); }
  catch (error) {
    // No browser window may remain after the user closes this profile. A read
    // command still needs a renderable page; create a minimized window only
    // for that explicit command, never merely to keep the extension alive.
    if (!missingWindow(error) || !chrome.windows?.create) throw error;
    const window = await chrome.windows.create({ url: 'about:blank', focused: false, state: 'minimized', type: 'normal' });
    tab = window.tabs?.[0];
    if (!Number.isInteger(tab?.id)) throw new Error('Không tạo được trang kiểm tra trong profile. Hãy mở lại profile rồi thử lại.');
  }
  if (chrome.storage?.session) {
    const { workTabs = [] } = await chrome.storage.session.get('workTabs');
    await chrome.storage.session.set({ workTabs: [...new Set([...workTabs, tab.id])] });
  }
  await pause(180);
  try { await chrome.tabs.update(tab.id, { url }); return tab; }
  catch (error) { await closeWorkTab(tab.id); throw error; }
}

async function closeWorkTab(tabId) {
  let closed = false;
  try { await chrome.tabs.remove(tabId); closed = true; } catch {
    try { await chrome.tabs.get(tabId); } catch { closed = true; }
  }
  if (chrome.storage?.session) {
    const { workTabs = [] } = await chrome.storage.session.get('workTabs');
    await chrome.storage.session.set({ workTabs: closed ? workTabs.filter(id => id !== tabId) : workTabs });
  }
  if (!closed) throw new Error('Chưa đóng được tab kiểm tra. Giữ lượt hiện tại, không mở thêm khi tab trước chưa đóng.');
}

export async function cleanupWorkTabs() {
  if (!chrome.storage?.session) return true;
  const { workTabs = [] } = await chrome.storage.session.get('workTabs');
  const remaining = [];
  for (const tabId of workTabs) {
    try {
      const tab = await chrome.tabs.get(tabId);
      // Only tabs opened by us, still at a supported work page, may be closed.
      if (tab.url === 'about:blank' || pageKind(tab.url) || isOwnerPlansPage(tab.url) || tab.url?.startsWith('https://accounts.google.com/')) {
        try { await chrome.tabs.remove(tabId); } catch { remaining.push(tabId); }
      }
    } catch { /* Tab already closed. */ }
  }
  if (remaining.length) await chrome.storage.session.set({ workTabs: remaining });
  else await chrome.storage.session.remove('workTabs');
  return remaining.length === 0;
}

export async function waitForPage(tabId, reader, predicate, { timeout = 20000, interval = 700 } = {}) {
  const started = Date.now();
  let last;
  let lastCode = 'PAGE_LOADING';
  let chooserSignature = ''; let chooserStableAt = null;
  while (Date.now() - started < timeout) {
    const tab = await chrome.tabs.get(tabId);
    const currentUrl = tab.url || '';
    if (reader === collectAccountChooser && pageKind(currentUrl)) {
      // A single-account chooser can redirect immediately. This proves one
      // identity only, not that every account in the profile has been listed.
      try {
        const snapshot = await inject(tabId, collectVisiblePage);
        if (snapshot?.identity?.email && !snapshot.identity.ambiguous) return {
          accounts: [{ email: normalizeEmail(snapshot.identity.email), signedOut: false }], complete: false, source: 'redirect',
          warning: 'Google chuyển bộ chọn sang trang tài khoản; mới xác nhận được một email, chưa biết danh sách đã đủ hay chưa.',
        };
        lastCode = 'IDENTITY_MISSING';
      } catch (error) {
        if (/Cannot access|permission/i.test(error.message)) throw error;
        lastCode = 'PAGE_NOT_READY';
      }
    } else if (currentUrl.startsWith('https://accounts.google.com/') && reader === collectVisiblePage) {
      throw Object.assign(new Error('Google yêu cầu chọn tài khoản / đăng nhập / xác minh. Mở Google AI hoặc Family trong đúng profile để xử lý rồi đồng bộ lại.'), { verificationRequired: true });
    } else if (currentUrl.startsWith('https://') && (pageKind(currentUrl) || currentUrl.startsWith('https://accounts.google.com/'))) {
      try {
        last = reader === collectAccountChooser ? await readAccountChooser(tabId) : await inject(tabId, reader);
        if (last?.state === 'signin-required') throw Object.assign(new Error('Google yêu cầu đăng nhập / xác minh; không đọc hoặc điền biểu mẫu đăng nhập.'), { verificationRequired: true });
        if (last?.state === 'unsupported') throw new Error('Google chuyển sang trang không phải bộ chọn tài khoản được hỗ trợ.');
        if (predicate(last)) {
          if (reader !== collectAccountChooser) return last;
          const signature = JSON.stringify([last.accounts?.map(account => [account.email, account.signedOut]).sort(), last.complete]);
          if (last.readyState === 'loading' || signature !== chooserSignature || chooserStableAt === null) {
            chooserSignature = signature; chooserStableAt = last.readyState === 'loading' ? null : Date.now();
          } else if (Date.now() - chooserStableAt >= 1400) return last;
        } else { chooserSignature = ''; chooserStableAt = null; }
        lastCode = reader === collectAccountChooser ? 'CHOOSER_EMPTY' : last?.identity?.email ? 'DATA_OR_ACCOUNT_MISMATCH' : 'IDENTITY_MISSING';
      } catch (error) {
        if (/Cannot access|permission|không được hỗ trợ|Google yêu cầu|không phải bộ chọn/.test(error.message)) throw error;
        lastCode = 'PAGE_NOT_READY';
      }
    }
    await pause(interval);
  }
  if (reader === collectAccountChooser) {
    if (last?.accounts?.length) return { ...last, complete: false, warning: 'Danh sách email đã xuất hiện nhưng chưa ổn định / chưa xác nhận đầy đủ trước khi hết thời gian chờ.' };
    throw new Error(`Không thấy dòng tài khoản trong bộ chọn Google sau thời gian chờ; chưa xác nhận được danh sách đầy đủ (${last?.state || lastCode}${last?.diagnostics ? `; khung ${last.diagnostics}` : ''}).`);
  }
  throw new Error(last?.identity?.email ? `Trang trả về ${last.identity.email} nhưng tên gói / Family chưa rõ hoặc không khớp email cần kiểm tra.` : `Chưa xác nhận được email trên trang Google (${lastCode}). Không gán dữ liệu theo authuser.`);
}

export async function discoverAccounts({ chooserTimeout = 10000, connectorId = '' } = {}) {
  // Only the user-confirmed menu snapshot in this profile/connection is used.
  // It never marks the full profile list complete and never verifies sessions.
  if (connectorId && chrome.storage?.local) {
    const { menuCaptureSeed } = await chrome.storage.local.get('menuCaptureSeed');
    const seed = validMenuSeed(menuCaptureSeed, connectorId);
    if (seed) return { accounts: seed.accounts, complete: false,
      warnings: [`Nguồn menu đang mở: dùng ${seed.accounts.length} email bạn đã xem và xác nhận lúc ${new Date(seed.capturedAt).toLocaleString('vi-VN')}. Chưa xác nhận đủ toàn profile; AI/Family đối chiếu từng email.`] };
  }
  const candidates = new Map();
  const warnings = [];
  let complete = false;
  // Existing entry pages can yield the current identity, not mailbox contents.
  for (const tab of await chrome.tabs.query({ url: SYNC_ORIGINS.slice(0, 3) })) {
    if (!pageKind(tab.url)) continue;
    try {
      const snapshot = await inject(tab.id, collectVisiblePage);
      if (snapshot?.identity?.email && !snapshot.identity.ambiguous) candidates.set(normalizeEmail(snapshot.identity.email), { email: normalizeEmail(snapshot.identity.email), signedOut: false });
    } catch { /* A page is still loading or access was withheld. */ }
  }
  const attempts = [
    ['Bộ chọn tài khoản', 'https://accounts.google.com/AccountChooser?continue=https%3A%2F%2Fone.google.com%2F&service=og'],
    ['Menu tài khoản', 'https://accounts.google.com/SignOutOptions?hl=vi&continue=https%3A%2F%2Fone.google.com%2F'],
  ];
  for (const [label, url] of attempts) {
    const chooser = await backgroundPage(url);
    try {
      const snapshot = await waitForPage(chooser.id, collectAccountChooser, result => result?.accounts?.length > 0, { timeout: chooserTimeout });
      for (const candidate of snapshot.accounts) {
        try { const email = normalizeEmail(candidate.email); candidates.set(email, { email, signedOut: candidate.signedOut === true || candidates.get(email)?.signedOut === true }); } catch { /* Ignore invalid rows. */ }
      }
      const listed = new Set(snapshot.accounts.map(account => account.email.toLowerCase()));
      complete = snapshot.complete === true && snapshot.accounts.length <= 100 && [...candidates.keys()].every(email => listed.has(email));
      if (complete) { warnings.splice(0); break; }
      warnings.push(`${label}: ${snapshot.warning || `Đọc được ${snapshot.accounts.length} email nhưng chưa xác nhận danh sách đầy đủ (${snapshot.source || 'giao diện Google'}).`}`);
    } catch (error) { warnings.push(`${label}: ${error.message}`); }
    finally { await closeWorkTab(chooser.id); }
  }
  // Also check the default Google One identity if chooser is unavailable.
  if (!candidates.size) {
    const tab = await backgroundPage('https://one.google.com/');
    try {
      const snapshot = await waitForPage(tab.id, collectVisiblePage, result => Boolean(result?.identity?.email && !result.identity.ambiguous));
      const email = normalizeEmail(snapshot.identity.email); candidates.set(email, { email, signedOut: false });
    } catch (error) { warnings.push(error.message); }
    finally { await closeWorkTab(tab.id); }
  }
  if (!complete && !warnings.length) warnings.push('Bộ chọn chưa xác nhận danh sách đầy đủ (có thể còn mục chưa hiển thị hoặc vượt 100 tài khoản).');
  return { accounts: [...candidates.values()].slice(0, 100), warnings, complete };
}

export async function inspectAccount(email, kind, { roleWait = 2500, onFamilySnapshot, onVerification } = {}) {
  email = normalizeEmail(email);
  const tab = await backgroundPage(accountUrl(email, kind));
  let retained = false;
  let absentSince = null;
  let absentSignature = '';
  let familySeenAt = null;
  try {
    const snapshot = await waitForPage(tab.id, collectVisiblePage, result => {
      if (!result?.identity?.email || result.identity.email.toLowerCase() !== email || result.identity.ambiguous) {
        absentSince = null; absentSignature = ''; familySeenAt = null; return false;
      }
      const analyzed = analyzeSnapshot(result);
      if (kind === 'subscription' && analyzed.data.plan === 'none') {
        if (result.readyState !== 'complete') { absentSince = null; return false; }
        const signature = JSON.stringify([analyzed.detectedEmail, analyzed.data.plan, analyzed.data.storageTotalGb, analyzed.data.noPlanReason]);
        if (signature !== absentSignature || absentSince === null) { absentSince = Date.now(); absentSignature = signature; return false; }
        return Date.now() - absentSince >= 1500;
      }
      if (kind === 'family') {
        if (analyzed.data.status === 'unknown') { familySeenAt = null; absentSince = null; absentSignature = ''; return false; }
        if (analyzed.data.status === 'none') {
          familySeenAt = null;
          if (result.readyState !== 'complete' || result.truncated) { absentSince = null; absentSignature = ''; return false; }
          // The introduction can render before the real group. Require a
          // repeated, stable absence reading for the same verified account.
          const signature = JSON.stringify([analyzed.detectedEmail, analyzed.pageUrl, analyzed.data, analyzed.evidence]);
          if (signature !== absentSignature || absentSince === null) { absentSince = Date.now(); absentSignature = signature; return false; }
          return Date.now() - absentSince >= 1500;
        }
        const complete = analyzed.data.role !== 'unknown' && analyzed.data.pendingCount !== null;
        // New collectors confirm the fully rendered card list; wait for a
        // stable repeated observation so a late invitation card is not missed.
        if (complete && result.familyRowsComplete !== undefined) {
          if (result.familyRowsComplete !== true) { familySeenAt = null; return false; }
          const signature = JSON.stringify([analyzed.data, result.familyRows]);
          if (signature !== absentSignature || absentSince === null) { absentSince = Date.now(); absentSignature = signature; return false; }
          return Date.now() - absentSince >= 1500;
        }
        if (complete) return true;
        absentSince = null; absentSignature = '';
        familySeenAt ??= Date.now();
        // Family rows/name/invitations can render separately. Retry briefly,
        // then keep readable group data with the unresolved values unknown.
        return Date.now() - familySeenAt >= roleWait;
      }
      absentSince = null;
      return analyzed.data.plan !== 'unknown';
    });
    let reading = snapshot;
    if (kind === 'family') {
      if (analyzeSnapshot(snapshot).data.role === 'manager') {
        reading = await enrichMemberEmails(snapshot, email, { backgroundPage, closeWorkTab, onVerification });
      }
      onFamilySnapshot?.(reading);
    }
    const result = analyzeSnapshot(reading);
    return { detectedEmail: result.detectedEmail, data: result.data, evidence: result.evidence, pageUrl: result.pageUrl, warnings: result.warnings };
  } catch (error) {
    if (kind === 'family' && onVerification && !error.handedOff &&
        (error.verificationRequired || await verificationState(tab.id) === 'challenge')) {
      await onVerification(tab.id);
      retained = true;
    }
    return { error: error.message, ...(retained || error.verificationRequired ? { verificationRequired: true } : {}) };
  } finally { if (!retained) await closeWorkTab(tab.id); }
}

export async function runJob(job, credentials, update = () => {}) {
  const report = async data => { update(data.message || 'Đang đồng bộ…'); return hubCall('/connector/report', { jobId: job.id, ...data }, credentials); };
  try {
    if (job.kind === 'open') {
      const email = normalizeEmail(job.email);
      const url = job.target === 'gmail' ? `https://mail.google.com/mail/?authuser=${encodeURIComponent(email)}`
        : job.target === 'payments' ? `https://payments.google.com/gp/w/home/subscriptionsandservices?authuser=${encodeURIComponent(email)}`
        : job.target === 'subscriptions' ? `https://myaccount.google.com/subscriptions?authuser=${encodeURIComponent(email)}`
        : accountUrl(email, job.target === 'family' ? 'family' : 'subscription');
      await openAccountPage(url);
      await report({ status: 'done', message: 'Đã mở trang trong đúng profile. Kiểm tra email trên Google nếu dịch vụ bỏ qua gợi ý tài khoản.' }); return;
    }
    if (!await chrome.permissions.contains({ origins: SYNC_ORIGINS })) throw new Error('Profile chưa cấp đủ quyền đồng bộ Google. Mở tab bộ kết nối và bấm Cấp quyền Google.');
    if (job.kind === 'invite-member') {
      update('Đang đối chiếu chủ nhóm, thành viên và lời mời đang chờ…');
      const authorize = async () => {
        const { hubConnection, backgroundPaused } = await chrome.storage.local.get(['hubConnection', 'backgroundPaused']);
        if (backgroundPaused || hubConnection?.id !== credentials.id || hubConnection?.secret !== credentials.secret) return false;
        const result = await hubCall('/connector/authorize-invite', {
          jobId: job.id, email: job.email, memberEmail: job.memberEmail,
        }, credentials);
        return result.authorized === true;
      };
      const invitation = await inviteFamilyMember(job, { authorize, backgroundPage, closeWorkTab, inspectAccount });
      await report({ invitation, message: invitation.message, status: invitation.outcome === 'sent' ? 'done' : 'partial' });
      return;
    }
    if (job.kind === 'remove-member') {
      update('Đang đối chiếu chủ nhóm và email thành viên đến hạn…');
      const connected = async () => {
        const { hubConnection, backgroundPaused } = await chrome.storage.local.get(['hubConnection', 'backgroundPaused']);
        return !backgroundPaused && hubConnection?.id === credentials.id && hubConnection?.secret === credentials.secret;
      };
      const authorize = async phase => {
        if (!await connected()) return false;
        const result = await hubCall('/connector/authorize-removal', {
          jobId: job.id, membershipId: job.membershipId, email: job.email, memberEmail: job.memberEmail, expiresAt: job.expiresAt, phase,
        }, credentials);
        return result.authorized === true;
      };
      let heldTab;
      const onVerification = async id => {
        await keepVerificationTab(id);
        heldTab = id;
      };
      let removal = await removeDueMember(job, {
        authorize, backgroundPage, closeWorkTab, onVerification,
        checkChallenge: async id => {
          // The confirm click can start a delayed cross-origin navigation.
          for (let attempt = 0; attempt < 5; attempt++) {
            const state = await verificationState(id);
            if (state === 'challenge') return true;
            if (state === 'closed') return false;
            if (attempt < 4) await pause(500);
          }
          return false;
        },
        inspectAccount: (email, kind, options) => inspectAccount(email, kind, { ...options, onVerification }),
      });
      if (heldTab != null) {
        removal = await waitForVerification({ tabId: heldTab, manager: normalizeEmail(job.email),
          report, inspectAccount, connected });
      }
      await report({ removal, message: removal.message,
        status: ['review', 'verified-check'].includes(removal.outcome) ? 'partial' : 'done' });
      return;
    }
    if (!['discover', 'sync'].includes(job.kind)) throw new Error('Lệnh không được hỗ trợ.');
    let knownAccounts = [];
    if (job.kind === 'sync' && !job.email && job.fastSync === true && Array.isArray(job.knownAccounts) && job.knownAccounts.length <= 100) {
      try { knownAccounts = [...new Set(job.knownAccounts.map(candidate => normalizeEmail(candidate.email)))].map(email => ({ email, signedOut: false })); }
      catch { /* An invalid hint falls back to fresh discovery, never partial truncation. */ }
    }
    // Stored addresses are candidates only. inspectAccount still proves the
    // identity on each AI/Family page; old signed-out/session flags are not proof.
    await report({ message: knownAccounts.length ? `Đồng bộ nhanh: đang kiểm tra ${knownAccounts.length} email đã lưu trong profile…` : 'Đang phát hiện tài khoản trong profile…' });
    const discovered = job.email ? { accounts: [{ email: normalizeEmail(job.email), signedOut: false }], warnings: [] }
      : knownAccounts.length ? { accounts: knownAccounts, complete: false,
        warnings: [`Đồng bộ nhanh ${knownAccounts.length} email đã lưu trong profile; chưa tìm email mới hoặc xác nhận đủ danh sách. Dùng “Chỉ tìm email” khi cần cập nhật danh sách.`] }
        : await discoverAccounts({ connectorId: credentials.id });
    await report({ discovered: discovered.accounts, discoveryComplete: discovered.complete === true, discoveryWarnings: discovered.warnings, total: discovered.accounts.length, completed: 0,
      message: `Phát hiện ${discovered.accounts.length} tài khoản. ${discovered.warnings.join(' ')}` });
    if (!discovered.accounts.length) throw new Error('Không tìm thấy tài khoản từ bộ chọn Google. Kiểm tra phiên đăng nhập hoặc mở Google One trong profile rồi thử lại.');
    if (job.kind === 'discover') {
      await report({ status: discovered.warnings.length || !discovered.complete ? 'partial' : 'done', completed: discovered.accounts.length,
        message: `Chỉ tìm được ${discovered.accounts.length} email; chưa chạy kiểm tra AI/Family. Bấm “Đồng bộ AI/Family” để đọc dữ liệu. ${discovered.warnings.join(' ')}` }); return;
    }
    let completed = 0; let failed = 0;
    for (const candidate of discovered.accounts) {
      const result = { email: candidate.email };
      for (const kind of ['subscription', 'family']) {
        await report({ message: `Đang đọc ${kind === 'subscription' ? 'Google AI' : 'Family'}: ${candidate.email}`, completed, total: discovered.accounts.length });
        result[kind] = candidate.signedOut ? { error: 'Tài khoản được Google ghi nhớ nhưng đã đăng xuất. Cần đăng nhập lại trong profile này.' } : await inspectAccount(candidate.email, kind);
        if (result[kind].error) failed++;
        await report({ result: { email: result.email, [kind]: result[kind] }, completed, total: discovered.accounts.length });
        await pause(300);
      }
      // Only the Family result from this sync can establish management.
      // An unavailable optional read must not change AI / Family success.
      if (result.family?.data?.status === 'member' && result.family.data.role === 'manager'
        && result.family.detectedEmail === normalizeEmail(result.email)) {
        await report({ message: 'Đang kiểm tra gói đăng ký của chủ nhóm…', completed, total: discovered.accounts.length });
        const reading = await readOwnerPlans(result.family.detectedEmail, { backgroundPage, closeWorkTab, paymentsRead: await canReadPayments() });
        const payments = reading.error || reading.detectedEmail === result.family.detectedEmail ? reading : { error: 'identity' };
        await report({ result: { email: result.email, payments }, completed, total: discovered.accounts.length });
      }
      completed++;
      await report({ completed, total: discovered.accounts.length, message: `Đã xử lý ${completed}/${discovered.accounts.length} tài khoản.` });
    }
    await report({ status: failed || discovered.warnings.length ? 'partial' : 'done', completed, total: discovered.accounts.length,
      message: `Hoàn tất ${completed} tài khoản${failed ? `, ${failed} mục cần xử lý (xem lỗi từng tài khoản)` : ''}.${discovered.warnings.length ? ' Danh sách có thể chưa đầy đủ: ' + discovered.warnings.join(' ') : ''}` });
  } catch (error) {
    update(error.message);
    await report({ status: 'error', message: error.message }).catch(() => {});
  }
}
