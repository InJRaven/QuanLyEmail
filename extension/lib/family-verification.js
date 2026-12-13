import { isVerifiedFamilyRoster, pageKind } from './domain.js';

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const isLogin = value => value?.startsWith('https://accounts.google.com/');

export async function keepVerificationTab(tabId) {
  const { workTabs = [] } = await chrome.storage.session.get('workTabs');
  await chrome.storage.session.set({ workTabs: workTabs.filter(id => id !== tabId) });
  try {
    const tab = await chrome.tabs.get(tabId);
    if (!isLogin(tab.url) && pageKind(tab.url) !== 'family') return;
    await chrome.tabs.update(tabId, { active: true });
    if ((await chrome.windows.get(tab.windowId)).state === 'minimized') {
      await chrome.windows.update(tab.windowId, { state: 'normal' });
    }
  } catch { /* The user can close or move the tab at any time. */ }
}

// Never inject into the Google sign-in page or read any form values.
export async function verificationState(tabId) {
  let tab;
  try { tab = await chrome.tabs.get(tabId); } catch { return 'closed'; }
  if ([tab.url, tab.pendingUrl].some(isLogin)) return 'challenge';
  if (tab.status !== 'complete' || tab.pendingUrl) return 'loading';
  if (pageKind(tab.url) !== 'family') return 'away';
  try {
    const [frame] = await chrome.scripting.executeScript({
      target: { tabId, frameIds: [0] },
      func: () => location.origin === 'https://accounts.google.com' ||
        [...document.querySelectorAll('input[type="password"],input[autocomplete="one-time-code"]')]
          .some(input => input.getClientRects().length > 0),
    });
    return frame?.result === false ? 'ready' : frame?.result ? 'challenge' : 'loading';
  } catch { return 'loading'; }
}

export async function waitForVerification({ tabId, manager, report, inspectAccount, connected,
  state = verificationState, now = Date.now, sleep = delay }) {
  const finish = (family = null) => ({ outcome: 'verified-check', family,
    message: family ? 'Đã đọc lại Family. Xem kết quả trong Quản lý Family.'
      : 'Chưa xác nhận được kết quả. Hãy kiểm tra Family trực tiếp. Hệ thống không tự gỡ lại.' });
  const deadline = now() + 600000;
  let heartbeat = 0;
  let stable = 0;
  let nextRead = 0;
  while (now() < deadline) {
    if (!await connected()) return finish();
    if (now() >= heartbeat) {
      const ack = await report({ status: 'running', verificationRequired: true,
        message: 'Chờ bạn xác minh trong tab Google trên PC. Sau đó sẽ tự kiểm tra Family.' });
      if (!ack?.accepted) return finish();
      heartbeat = now() + 20000;
    }
    await sleep(2500);
    const status = await state(tabId);
    stable = ['ready', 'away'].includes(status) ? stable + 1 : 0;
    if (status !== 'closed' && (stable < 2 || now() < nextRead)) continue;
    if (!await connected() || now() >= deadline) return finish();
    const reading = await inspectAccount(manager, 'family');
    if (!reading?.error && reading?.detectedEmail === manager &&
      (reading.data?.status === 'none' || isVerifiedFamilyRoster(reading.data, manager))) return finish(reading);
    if (status === 'closed' || !reading?.verificationRequired) return finish();
    nextRead = now() + 30000;
  }
  return finish();
}
