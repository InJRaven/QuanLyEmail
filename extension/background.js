import { BackgroundRunner, ImmediateCommandListener, POLL_ALARM } from './lib/background-runner.js';
import { MenuCaptureRunner } from './lib/menu-capture-runner.js';

const runner = new BackgroundRunner();
const commands = new ImmediateCommandListener({ runner });
const menuCapture = new MenuCaptureRunner();

async function openConnector() {
  const url = chrome.runtime.getURL('connector.html');
  const [existing] = await chrome.tabs.query({ url });
  if (existing) await chrome.tabs.update(existing.id, { active: true });
  else await chrome.tabs.create({ url });
}

async function initialize() {
  await chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
  await chrome.storage.session.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
  await runner.tick();
  await commands.refresh();
}
// Register listeners synchronously so alarms can wake a suspended MV3 worker.
chrome.runtime.onInstalled.addListener(() => initialize().catch(console.error));
chrome.runtime.onStartup.addListener(() => initialize().catch(console.error));
chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name === POLL_ALARM) runner.tick().then(() => commands.refresh()).catch(console.error);
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && (changes.hubConnection || changes.backgroundPaused)) {
    commands.refresh().catch(console.error);
    runner.tick().catch(console.error);
  }
});
chrome.permissions.onAdded.addListener(() => runner.tick().catch(console.error));
chrome.permissions.onRemoved.addListener(() => runner.tick().catch(console.error));
// Opening a profile window is a useful wake signal even when its service worker
// was already alive in background mode. No Google scan runs without a hub job.
chrome.windows.onCreated.addListener(() => runner.tick().catch(console.error));
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id || !sender.url?.startsWith(chrome.runtime.getURL(''))) return false;
  if (message.type === 'OPEN_CONNECTOR' || message.type === 'OPEN_DASHBOARD') {
    openConnector().then(() => respond({ ok: true }), error => respond({ ok: false, error: error.message }));
    return true;
  }
  if (message.type === 'WAKE_BACKGROUND') {
    runner.tick().catch(console.error);
    respond({ ok: true }); return false;
  }
  if (message.type === 'CAPTURE_ACCOUNT_MENU') {
    menuCapture.start(message.tabId).then(result => respond({ ok: true, ...result }), error => respond({ ok: false, error: error.message }));
    return true;
  }
  if (message.type === 'CANCEL_ACCOUNT_MENU') {
    menuCapture.cancel().then(() => respond({ ok: true }), error => respond({ ok: false, error: error.message }));
    return true;
  }
  return false;
});
// Check that the alarm still exists whenever Chrome restarts the worker.
initialize().catch(console.error);