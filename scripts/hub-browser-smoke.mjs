import assert from 'node:assert/strict';
import { access, cp, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHub } from '../hub/server.mjs';
import { collectVisiblePage } from '../extension/lib/collector.js';
import { analyzeSnapshot } from '../extension/lib/analyzer.js';
import { CONNECTOR_VERSION } from '../extension/lib/domain.js';
import { CDP, waitFor, delay } from './cdp.mjs';
import { verifyQueueUI } from './queue-browser-checks.mjs';
import { verifyFamilyRoles, verifyFamilyIntroduction } from './family-browser-checks.mjs';
import { verifyAccountTable } from './account-browser-checks.mjs';
import { verifyAccountRemoval } from './account-removal-browser-checks.mjs';
import { verifyEmailVisibility } from './email-visibility-browser-checks.mjs';
import { verifyFamilySlots } from './family-slots-browser-checks.mjs';
import { verifyDashboardLayout } from './layout-browser-checks.mjs';
import { verifyStatFilters } from './stat-filters-browser-checks.mjs';
import { verifyDiscoveryLayouts } from './discovery-browser-checks.mjs';
import { verifyOpenMenuCapture } from './menu-browser-checks.mjs';
import { verifyProfileLaunching } from './profile-launch-browser-checks.mjs';
import { verifyImmediateShortcuts, verifyWindowlessShortcuts } from './shortcut-browser-checks.mjs';
import { verifyWorkspacePages } from './workspace-browser-checks.mjs';
import { verifyBatchWindowLifecycle } from './batch-window-browser-checks.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const artifacts = path.join(root, 'artifacts');
await mkdir(artifacts, { recursive: true }); await mkdir(path.join(root, '.tmp'), { recursive: true });
const working = await mkdtemp(path.join(root, '.tmp', 'hub-browser-'));
const testExtension = path.join(working, 'connector');
await cp(path.join(root, 'extension'), testExtension, { recursive: true });
const testManifest = JSON.parse(await readFile(path.join(testExtension, 'manifest.json'), 'utf8'));
// Test-only pregrant: a real installation requests Google permissions once via the UI.
testManifest.host_permissions.push(...testManifest.optional_host_permissions); delete testManifest.optional_host_permissions;
// Test-only pregrant for the explicit menu-capture action. Production obtains
// top-frame access via activeTab and asks optional menu/frame permissions.
testManifest.host_permissions.push('https://www.google.com/*');
testManifest.permissions.push(...testManifest.optional_permissions); delete testManifest.optional_permissions;
await writeFile(path.join(testExtension, 'manifest.json'), JSON.stringify(testManifest));
let executable;
for (const candidate of [process.env.BROWSER_PATH, 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'].filter(Boolean)) {
  try { await access(candidate); executable = candidate; break; } catch { /* Try installed browser. */ }
}
if (!executable) throw new Error('No Chromium browser available for isolated tests.');

const running = [];
const results = [];
const errors = [];
const fixtureHtml = process.argv.includes('--fixture-html');
const trace = [];
const maximumLoads = { runningJobs: 0, executionSlots: 0, workPages: 0 };
let hub;
let central;
let lastPage;
let monitor;
const record = text => { results.push(text); console.log(`PASS: ${text}`); };
const fixture = (email, name, count = 6, familyAccountName = name, pendingInvitation = false) => ({
  one: `<!doctype html><html lang="vi"><head><title>Google One test</title></head><body><header><button aria-label="Tài khoản Google: ${name} (${email})">G</button></header><nav>Trang chủ Bộ nhớ</nav><div role="main"><p>Chào, ${name}</p><div><div>Gói hiện tại</div><h2>Google AI <b>Pro</b> (5 TB)</h2><p>Là thành viên kể từ 22 tháng 10, 2026</p><a href="#benefits">Xem các lợi ích</a></div><div><h2>Nâng cấp</h2>Google AI Ultra</div></div></body></html>`,
  family: `<!doctype html><html lang="vi"><head><title>Gia đình test</title></head><body><header><button aria-label="Tài khoản Google: ${familyAccountName} (${email})">G</button></header><nav>Gói Google AI Pro</nav><div role="main"><h1>Gia đình của bạn trên Google</h1><p>Với Nhóm gia đình, bạn có thể chia sẻ các dịch vụ</p><div>${Array.from({ length: count }, (_, index) => `<div class="member-card"><strong>${index ? `Thành viên ${index}` : name}</strong><div>${index ? 'Thành viên' : 'Người quản lý gia đình'}</div></div>`).join('')}${pendingInvitation ? '<div class="invitation-card"><strong>invited@example.com</strong><div>Lời mời sẽ hết hạn vào ngày 7 thg 12</div></div>' : ''}</div>${count < 6 ? `<button type="button"><span>Gửi lời mời</span> <span>(còn ${6 - count} lời mời)</span></button>` : ''}<h2>Google AI Pro</h2><p>Gói này đang được chia sẻ với gia đình của bạn</p></div></body></html>`,
  noFamily: `<!doctype html><html lang="vi"><head><title>Family introduction test</title></head><body><header><button aria-label="Tài khoản Google: ${name} (${email})">G</button></header><main><h1>Gia đình của bạn trên Google</h1><h2>Gia đình của bạn trên Google</h2><p>Bạn có thể tạo một Nhóm gia đình gồm tối đa 6 người và cùng nhau khai thác tối đa lợi ích của Google</p><button type="button">Bắt đầu</button></main></body></html>`,
  freeOne: `<!doctype html><html lang="vi"><head><title>Google One miễn phí test</title></head><body><header><button aria-label="Tài khoản Google: ${name} (${email})">G</button></header><nav><button>Nâng cấp</button><a href="/">Trang chủ</a><a href="/storage">Bộ nhớ</a><a href="/benefits">Lợi ích</a><a href="/ai">Google AI</a></nav><main><h1>Bộ nhớ và nhiều lợi ích khác khi sử dụng Google One</h1><p>Sao lưu điện thoại, quản lý bộ nhớ tài khoản và tìm hiểu thêm về các lợi ích dành cho thành viên</p><button>Tìm hiểu thêm</button><div><div class="storage-card"><div>Bộ nhớ</div><div>0%</div><div>đã dùng</div><div>0 GB/15 GB</div></div><div><h2>Sao lưu</h2>Tính năng sao lưu đang tắt</div></div><article><h2>YouTube Premium Lite có trong gói Google AI Pro</h2><p>Tận hưởng YouTube ít quảng cáo hơn mà không mất thêm phí khi mua gói Google AI Pro.</p><button>Sử dụng ưu đãi</button></article></main></body></html>`,
});

async function browser(profileName, emails, options = {}) {
  const profile = path.join(working, profileName);
  const loadedExtension = options.extension || testExtension;
  const child = spawn(executable, ['--headless=new', '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--disable-background-networking', '--disable-sync', '--disable-component-update', '--remote-debugging-port=0', '--remote-debugging-address=127.0.0.1', `--user-data-dir=${profile}`, `--disable-extensions-except=${loadedExtension}`, `--load-extension=${loadedExtension}`, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  const item = { child, log: '' }; running.push(item);
  child.stderr.on('data', data => { item.log = (item.log + data).slice(-8000); });
  const port = await waitFor(async () => (await readFile(path.join(profile, 'DevToolsActivePort'), 'utf8')).trim().split(/\r?\n/), 'browser start', 20000);
  const cdp = await CDP.connect(`ws://127.0.0.1:${port[0]}${port[1]}`); item.cdp = cdp;
  const sessions = new Set(); const paused = new Set();
  await cdp.send('Target.setDiscoverTargets', { discover: true });
  const wire = async (sessionId, isNew = false) => {
    if (sessions.has(sessionId)) return;
    sessions.add(sessionId);
    try {
      await cdp.send('Runtime.enable', {}, sessionId);
      const patterns = [{ urlPattern: 'https://*', requestStage: 'Request' }];
      if (fixtureHtml) patterns.push({ urlPattern: hub.origin + '/', resourceType: 'Document', requestStage: 'Request' });
      await cdp.send('Fetch.enable', { patterns }, sessionId);
    } finally { if (isNew) await cdp.send('Runtime.runIfWaitingForDebugger', {}, sessionId).catch(() => {}); }
  };
  cdp.on('Target.attachedToTarget', params => {
    trace.push({ event: 'attached', profileName, type: params.targetInfo.type, url: params.targetInfo.url, paused: params.waitingForDebugger });
    if (params.targetInfo.type === 'page') wire(params.sessionId, params.waitingForDebugger).catch(error => errors.push(error.message));
    else cdp.send('Runtime.runIfWaitingForDebugger', {}, params.sessionId).catch(() => {});
  });
  cdp.on('Fetch.requestPaused', (params, sessionId) => {
    trace.push({ event: 'request', profileName, url: params.request.url, resourceType: params.resourceType });
    const key = `${sessionId}:${params.requestId}`; if (paused.has(key)) return; paused.add(key);
    const url = new URL(params.request.url);
    // Optional isolated fixture for machines where other software injects scripts
    // into HTML. Keep the real test hub's headers and all local-resource checks.
    if (fixtureHtml && url.href === hub.origin + '/') {
      (async () => {
        const response = await fetch(hub.origin, { redirect: 'error' });
        const bytes = Buffer.from(await response.arrayBuffer());
        assert.equal(response.status, 200);
        assert.deepEqual(bytes, await readFile(path.join(root, 'hub/public/index.html')));
        const responseHeaders = Array.from(response.headers, ([name, value]) => ({ name, value }))
          .filter(header => !['transfer-encoding', 'connection', 'keep-alive'].includes(header.name));
        await cdp.send('Fetch.fulfillRequest', { requestId: params.requestId, responseCode: 200,
          responseHeaders, body: bytes.toString('base64') }, sessionId);
      })().catch(error => errors.push(error.message));
      return;
    }
    let html;
    if (url.hostname === 'accounts.google.com' && options.chooserRedirect) {
      cdp.send('Fetch.fulfillRequest', { requestId: params.requestId, responseCode: 302,
        responseHeaders: [{ name: 'Location', value: 'https://one.google.com/' }], body: '' }, sessionId).catch(error => {
        if (!/Session with given id not found|Invalid InterceptionId/.test(error.message)) errors.push(error.message);
      }); return;
    }
    if (url.hostname === 'www.google.com') {
      if (url.searchParams.get('fixture') === 'inline-menu') html = `<!doctype html><html><head><title>Google inline menu fixture</title></head><body><button id="open-menu" aria-label="Google Account: Menu account 0 (menu0@example.com)" aria-controls="account-panel" onclick="document.querySelector('#account-panel').hidden=false;this.setAttribute('aria-expanded','true')">G</button><main><div>must-not-import@example.com</div><div role="dialog" aria-label="Compose message"><div>inbox-recipient@example.com</div></div></main><section id="account-panel" role="dialog" aria-label="Google accounts" hidden>${Array.from({ length: 9 }, (_, index) => `<div><strong>Menu account ${index}</strong><div>menu${index}@example.com</div></div>`).join('')}<button>Manage your Google Account</button><button>Add another account</button></section></body></html>`;
      else if (url.searchParams.get('fixture') === 'unknown-menu') html = '<!doctype html><html><head><title>Google unrecognized menu fixture</title></head><body><iframe title="Google accounts" src="https://ogs.google.com/u/0/unrecognized-menu?private-token=do-not-store"></iframe><iframe src="about:blank"></iframe><main><div>must-not-import@example.com</div></main></body></html>';
      else if (url.searchParams.get('fixture') === 'navigated-menu') html = `<!doctype html><html><head><title>Google navigated menu fixture</title></head><body><button id="open-menu" aria-label="Google Account: Test account" onclick="document.querySelector('#menu-shell').hidden=false">G</button><p>Unrelated page email: must-not-import@example.com</p><iframe hidden src="https://ogs.google.com/u/0/widget/app?private-token=do-not-store"></iframe><iframe hidden src="https://accounts.google.com/RotateCookiesPage?private-token=do-not-store"></iframe><section id="menu-shell" hidden><iframe id="dynamic-menu" src="about:blank" style="width:400px;height:700px;border:0"></iframe></section><script>document.querySelector('#dynamic-menu').contentWindow.location.replace('https://ogs.google.com/u/0/widget/account?private-token=do-not-store');</script></body></html>`;
      else html = '<!doctype html><html><head><title>Google menu fixture</title></head><body><button id="open-menu" onclick="document.querySelector(\'iframe\').hidden=false">Open Google account menu</button><p id="inbox-guard">Unrelated page email: must-not-import@example.com</p><iframe hidden title="Google accounts" src="https://ogs.google.com/u/0/widget/account?fixture=menu&amp;private-token=do-not-store"></iframe></body></html>';
    }
    else if (url.hostname === 'ogs.google.com') html = `<!doctype html><html><head><title>Open account widget</title></head><body>${Array.from({ length: 9 }, (_, index) => `<div class="account-card"><strong>Menu account ${index}</strong><div>menu${index}@example.com</div>${index === 8 ? '<span>Đã đăng xuất</span>' : ''}</div>`).join('')}</body></html>`;
    else if (url.hostname === 'accounts.google.com') {
      const cards = (plain, list = emails) => list.map((email, index) => plain ? `<div class="account-card"><span>Account ${index}</span><div>${email}</div></div>` : `<div role="link" data-identifier="${email}">${email}</div>`).join('');
      if (options.chooserMenuFallback && url.pathname === '/AccountChooser') html = '<!doctype html><html><head><title>Account chooser wrapper</title></head><body><p>Google accounts</p></body></html>';
      else if (options.chooserIframe && url.pathname === '/AccountChooser') html = '<!doctype html><html><head><title>Account chooser frame</title></head><body><iframe src="https://accounts.google.com/SignOutOptions?fixture-frame=1" title="Google accounts"></iframe></body></html>';
      else html = `<!doctype html><html><head><title>Choose an account</title></head><body>${cards(options.chooserIframe || options.chooserMenuFallback || options.plainChooser)}</body></html>`;
    }
    else {
      const email = url.searchParams.get('authuser') || emails[0];
      const familyDecoration = options.decoratedFamilyName && url.hostname === 'myaccount.google.com';
      const layout = fixture(email, familyDecoration ? 'SUPPORT • Hoàng Nam GTA' : profileName, options.pendingInvitation ? 5 : emails.indexOf(email) === 1 ? 5 : 6,
        familyDecoration ? 'Hoàng Nam GTA SUPPORT •' : options.reversedFamilyName ? profileName.split(' ').reverse().join(' ') : profileName, options.pendingInvitation);
      if (url.hostname === 'myaccount.google.com' && url.pathname === '/subscriptions') {
        html = `<!doctype html><html lang="vi"><head><meta charset="utf-8"><title>Gói thuê bao</title></head><body>
          <button aria-label="Tài khoản Google: Test (${email}), Gói thành viên của Google">G</button>
          <main><div>Do Google quản lý</div><a href="#payments">Trung tâm thanh toán Google</a>
          <div><a href="#one"><div>Google One</div><div>Google AI Pro (5 TB)</div><div>Gia hạn vào: 18 thg 6, 2028</div></a></div>
          <div><a href="#yt"><div>YouTube Premium</div><div>Đăng ký gia đình</div><div>Gia hạn vào 21 thg 2, 2028</div></a></div>
          <div>Được liên kết với Tài khoản Google của bạn</div><div>Không hoạt động</div>
          <div>Google One</div><div>Google AI Pro (5 TB)</div><div>Đã hết hạn vào 12 thg 1, 2025</div>
          <a href="#old">YouTube Premium</a></main></body></html>`;
      } else html = url.hostname === 'one.google.com' ? options.freeEmails?.includes(email) ? layout.freeOne : layout.one : url.hostname === 'myaccount.google.com' ? options.noFamilyEmails?.includes(email) ? layout.noFamily : layout.family : '<!doctype html><html><body>Unsupported fixture</body></html>';
    }
    cdp.send('Fetch.fulfillRequest', { requestId: params.requestId, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: 'text/html; charset=utf-8' }], body: Buffer.from(html).toString('base64') }, sessionId).catch(error => {
      // A finished collection tab can close before its favicon request is fulfilled.
      if (!/Session with given id not found|Target closed|Invalid InterceptionId/.test(error.message)) errors.push(error.message);
    });
  });
  cdp.on('Runtime.exceptionThrown', params => errors.push(params.exceptionDetails.exception?.description || params.exceptionDetails.text));
  await cdp.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true, filter: [{ type: 'page' }] });
  const expected = testManifest.name;
  const found = await waitFor(async () => {
    const { targetInfos } = await cdp.send('Target.getTargets');
    for (const target of targetInfos.filter(target => target.type === 'service_worker' && target.url.endsWith('/background.js'))) {
      const sessionId = await cdp.attach(target.targetId);
      try { if (await cdp.evaluate(sessionId, 'chrome.runtime.getManifest().name') === expected) return { target, sessionId }; }
      catch { /* Not app worker. */ }
      await cdp.send('Target.detachFromTarget', { sessionId });
    }
    return null;
  }, 'connector worker', 15000);
  const extensionUrl = `chrome-extension://${new URL(found.target.url).hostname}/`;
  const open = async url => {
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
    await delay(200);
    const sessionId = await cdp.attach(targetId); await cdp.send('Runtime.enable', {}, sessionId); await cdp.send('Page.enable', {}, sessionId);
    await cdp.send('Page.navigate', { url }, sessionId);
    return { sessionId, targetId, evaluate: expression => cdp.evaluate(sessionId, expression) };
  };
  return { ...item, cdp, open, extensionUrl, workerSession: found.sessionId, workerTargetId: found.target.targetId };
}

async function verifyOwnerPlanUi(first) {
  await central.evaluate(`document.querySelector('.nav-item[href="#family-section"]').click()`);
  await waitFor(() => central.evaluate(`document.querySelectorAll('.owner-plan').length === 2 && document.querySelectorAll('.owner-product').length === 4`), 'distinct owner plans');
  assert.ok(await central.evaluate("document.querySelector('.owner-product[data-product=google-ai-pro]').textContent.includes('5 TB')"));
  assert.equal(await central.evaluate(`document.querySelectorAll('.owner-product[data-product="youtube-premium"] time[datetime="2028-02-21"]').length`), 2);
  await central.evaluate(`document.querySelector('#family-manager').value='work@gmail.com';document.querySelector('#family-manager').dispatchEvent(new Event('change'))`);
  assert.equal(await central.evaluate(`document.querySelectorAll('.owner-plan').length`), 1);
  const openOwnerDate = `document.querySelector('.owner-product[data-product="youtube-premium"] .owner-plan-edit').click()`;
  await central.evaluate(openOwnerDate);
  await central.evaluate(`document.querySelector('#plan-date').value='2028-02-26';document.querySelector('#plan-date-save').click()`);
  await waitFor(() => central.evaluate(`document.querySelector('.owner-product[data-product="youtube-premium"] .plan-manual')?.textContent === 'Nhập tay'`), 'manual tracking date saved');
  assert.equal(await central.evaluate(`document.querySelectorAll('.owner-product[data-product="youtube-premium"] time').length`), 2);
  const ownerShot = await first.cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true }, central.sessionId);
  await writeFile(path.join(artifacts, 'owner-plans.png'), Buffer.from(ownerShot.data, 'base64'));
  await central.evaluate(openOwnerDate);
  await central.evaluate(`document.querySelector('#plan-date-clear').click()`);
  await waitFor(() => central.evaluate(`!document.querySelector('.owner-product .plan-manual')`), 'manual date cleared');
  await central.evaluate(`document.querySelector('#toggle-family-emails').click()`);
  assert.equal(await central.evaluate(`document.querySelector('#family-plans').textContent.includes('work@gmail.com')`), false);
  await central.evaluate(`document.querySelector('#toggle-family-emails').click(); document.querySelector('#family-reset').click()`);
  record('Verified per-owner Google AI and YouTube renewals, ignored inactive cards, filtered, masked, added and cleared a separate date');
  await first.cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true }, central.sessionId);
  assert.ok(await central.evaluate("document.querySelector('#family-plan-list').scrollWidth <= document.querySelector('#family-plan-list').clientWidth + 1"));
  const mobileShot = await first.cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true }, central.sessionId);
  await writeFile(path.join(artifacts, 'owner-plans-mobile.png'), Buffer.from(mobileShot.data, 'base64'));
  await first.cdp.send('Emulation.setDeviceMetricsOverride', { width: 1500, height: 1100, deviceScaleFactor: 1, mobile: false }, central.sessionId);
}

async function runBrowserChecks() {
  const focused = process.argv.includes('--owner-plans');
  hub = await createHub({ port: 0, directory: path.join(working, 'data'), profileLauncher: async () => { throw new Error('Only disposable test profile launches are allowed.'); }, inventoryProvider: async () => [
    { id: 'profile-a', browser: 'Chrome', folder: 'Default', name: 'Work' },
    { id: 'profile-b', browser: 'Edge', folder: 'Profile 2', name: 'Home' },
    { id: 'profile-offline', browser: 'Chrome', folder: 'Profile 3', name: 'Not connected' },
  ] });
  let sampling = false;
  monitor = setInterval(async () => {
    if (sampling) return; sampling = true;
    try {
      maximumLoads.runningJobs = Math.max(maximumLoads.runningJobs, hub.store.state.jobs.filter(job => job.status === 'running').length);
      maximumLoads.executionSlots = Math.max(maximumLoads.executionSlots, hub.store.state.executionSlots.length);
      let pages = 0;
      for (const item of running) if (item.cdp) {
        try {
          pages += (await item.cdp.send('Target.getTargets')).targetInfos.filter(target => target.type === 'page' && /^https:\/\/(?:one|myaccount|accounts)\.google\.com/.test(target.url)).length;
        } catch { /* A test browser has exited. */ }
      }
      maximumLoads.workPages = Math.max(maximumLoads.workPages, pages);
    } finally { sampling = false; }
  }, 100);
  // Test-only loopback port keeps a user's running center completely untouched.
  const engineFile = path.join(testExtension, 'lib', 'sync-engine.js');
  await writeFile(engineFile, (await readFile(engineFile, 'utf8')).replace('http://127.0.0.1:47831', hub.origin));
  testManifest.content_security_policy.extension_pages = testManifest.content_security_policy.extension_pages.replace('http://127.0.0.1:47831', hub.origin);
  await writeFile(path.join(testExtension, 'manifest.json'), JSON.stringify(testManifest));
  const firstOptions = { chooserIframe: true, decoratedFamilyName: true };
  const first = await browser('Chrome Work', ['shared@gmail.com', 'work@gmail.com'], firstOptions);
  const second = await browser('Edge Home', ['shared@gmail.com'], { chooserRedirect: true, reversedFamilyName: true, pendingInvitation: true });
  if (!focused) {
    const diagnosticFamily = await first.open('https://myaccount.google.com/family/details?authuser=shared%40gmail.com');
    await waitFor(() => diagnosticFamily.evaluate('document.title === "Gia đình test"'), 'family fixture ready');
    const diagnosticSnapshot = await diagnosticFamily.evaluate(`(${collectVisiblePage.toString()})()`);
    await writeFile(path.join(artifacts, 'family-fixture-snapshot.json'), JSON.stringify({ snapshot: diagnosticSnapshot, analysis: analyzeSnapshot(diagnosticSnapshot) }, null, 2));
    assert.equal(analyzeSnapshot(diagnosticSnapshot).data.count, 6);
    await verifyFamilyRoles({ page: diagnosticFamily, cdp: first.cdp, artifacts, record });
    await verifyFamilyIntroduction({ page: diagnosticFamily, cdp: first.cdp, artifacts, record });
    await first.cdp.send('Target.closeTarget', { targetId: diagnosticFamily.targetId });
    const discoveryPage = await first.open('https://accounts.google.com/SignOutOptions');
    await waitFor(() => discoveryPage.evaluate(`document.title === 'Choose an account'`), 'account discovery fixture ready');
    await verifyDiscoveryLayouts({ page: discoveryPage, cdp: first.cdp, artifacts, record });
    await first.cdp.send('Target.closeTarget', { targetId: discoveryPage.targetId });
    assert.equal((await fetch(`${hub.origin}/queue.js`)).status, 404, 'Reproduce the missing route on an already-running older server.');
  }
  central = await first.open(hub.origin); lastPage = central;
  await waitFor(() => central.evaluate(`document.querySelectorAll('.profile-card').length === 3`), 'central profile inventory');
  record('One local central page lists browser profiles including a visibly unconnected profile');
  await first.cdp.send('Emulation.setDeviceMetricsOverride', { width: 1500, height: 1100, deviceScaleFactor: 1, mobile: false }, central.sessionId);
  await central.evaluate('document.fonts.ready');
  if (!focused) {
    const appearance = await central.evaluate(`({background:getComputedStyle(document.body).backgroundColor, primary:getComputedStyle(document.documentElement).getPropertyValue('--primary-red').trim(), font:getComputedStyle(document.body).fontFamily, sidebar:getComputedStyle(document.querySelector('#sidebar')).position, statCards:document.querySelectorAll('#stats .glass-card').length, icons:document.querySelectorAll('.ui-icon').length, invalidIcons:[...document.querySelectorAll('svg')].filter(svg => svg.getAttribute('stroke')!=='currentColor' || svg.getAttribute('fill')!=='none').length, outside:[...document.querySelectorAll('link[href],script[src]')].some(node => /^https?:/.test(node.getAttribute('href')||node.getAttribute('src'))), fontsLoaded:document.fonts.check('600 14px Inter') && document.fonts.check('600 14px "JetBrains Mono"')})`);
    assert.equal(appearance.background, 'rgb(6, 4, 5)');
    assert.equal(appearance.primary, '#E50914');
    assert.ok(appearance.font.includes('Inter'));
    assert.equal(appearance.sidebar, 'fixed');
    assert.equal(appearance.statCards, 5);
    assert.ok(appearance.icons >= 20);
    assert.equal(appearance.invalidIcons, 0);
    assert.equal(appearance.outside, false);
    assert.equal(appearance.fontsLoaded, true);
    const localRequests = await central.evaluate(`performance.getEntriesByType('resource').map(entry=>entry.name)`);
    assert.ok(localRequests.some(url => url.includes('/fonts/')));
    assert.ok(localRequests.every(url => url.startsWith(hub.origin)), JSON.stringify(localRequests));
    assert.ok(!localRequests.some(url => new URL(url).pathname === '/queue.js'), 'Startup must not depend on a newly-added static route.');
    record('Dashboard initializes icons, stats, profiles and queue even when /queue.js is unavailable on an older running hub');
    record('NanLux theme tokens, locally served fonts, monochrome currentColor SVGs and desktop sidebar apply without remote resources');
    assert.equal(await central.evaluate(`document.querySelectorAll('[id*="memory"], [data-action="allow-low-memory"]').length`), 0);
    assert.equal(await central.evaluate(`/RAM|MiB|GiB/.test(document.body.innerText)`), false);
    assert.equal(Object.hasOwn(hub.store.publicState(), 'resources'), false);
    record('Center has no RAM panels, thresholds, one-time approval dialogs or resource measurements');
    await verifyWorkspacePages({ page: central, cdp: first.cdp, artifacts, record });
    await verifyQueueUI({ hub, page: central, cdp: first.cdp, artifacts, record });
    await verifyProfileLaunching({ hub, page: central, cdp: first.cdp, artifacts, record });
    await verifyAccountTable({ hub, page: central, cdp: first.cdp, artifacts, record });
    await verifyAccountRemoval({ hub, page: central, cdp: first.cdp, artifacts, record });
    await verifyEmailVisibility({ hub, page: central, cdp: first.cdp, artifacts, record });
    await verifyFamilySlots({ hub, page: central, cdp: first.cdp, artifacts, record });
    await verifyDashboardLayout({ hub, page: central, cdp: first.cdp, artifacts, record });
    await verifyStatFilters({ hub, page: central, cdp: first.cdp, artifacts, record });
  }
  await central.evaluate(`document.querySelector('.nav-item[href="#accounts-section"]').click()`);
  for (const [index, participant] of [first, second].entries()) {
    const connector = await participant.open(`${participant.extensionUrl}connector.html`);
    const { code } = hub.store.createPairing({ inventoryId: index ? 'profile-b' : 'profile-a' }, [
      { id: 'profile-a', browser: 'Chrome', folder: 'Default', name: 'Work' }, { id: 'profile-b', browser: 'Edge', folder: 'Profile 2', name: 'Home' },
    ]);
    await waitFor(() => connector.evaluate(`document.querySelector('#status').textContent.includes('Mở trang trung tâm')`), 'connector initialized');
    assert.equal(await connector.evaluate(`getComputedStyle(document.body).backgroundColor`), 'rgb(6, 4, 5)');
    assert.equal(await connector.evaluate(`document.querySelectorAll('svg:not([stroke="currentColor"])').length`), 0);
    if (index === 0) {
      await connector.evaluate('document.fonts.ready');
      const shot = await participant.cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true }, connector.sessionId);
      await writeFile(path.join(artifacts, 'theme-connector-desktop.png'), Buffer.from(shot.data, 'base64'));
      const popupPage = await participant.open(`${participant.extensionUrl}popup.html`);
      await waitFor(() => popupPage.evaluate(`document.querySelectorAll('.ui-icon').length >= 3`), 'themed popup icons loaded');
      await popupPage.evaluate('document.fonts.ready');
      assert.equal(await popupPage.evaluate(`getComputedStyle(document.querySelector('#center')).borderRadius`), '8px');
      const popupHeight = await popupPage.evaluate('document.body.scrollHeight');
      const popupShot = await participant.cdp.send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: 370, height: popupHeight, scale: 1 } }, popupPage.sessionId);
      await writeFile(path.join(artifacts, 'theme-popup.png'), Buffer.from(popupShot.data, 'base64'));
      await participant.cdp.send('Target.closeTarget', { targetId: popupPage.targetId });
    }
    await connector.evaluate(`document.querySelector('#pair-code').value = ${JSON.stringify(code)}; document.querySelector('#pair-form').requestSubmit(document.querySelector('#pair-form button[type=submit]'));`);
    await waitFor(() => connector.evaluate(`document.querySelector('#status').textContent.includes('Đã kết nối:')`), 'real profile pairing');
    participant.connectorPage = connector;
  }
  assert.equal(hub.store.state.connectors.length, 2);
  record('Two isolated browser profiles pair once using one-time codes and distinct credentials');
  record('Connector and extension popup use the same local dark theme and monochrome icon components');
  if (!focused) {
    await verifyBatchWindowLifecycle({ participant: first, hub, record });
    await verifyOpenMenuCapture({ participant: first, hub, record });
  }
  // Neither connector UI stays open: all following work must be performed by
  // the service workers, awakened by real alarms (not a test-only UI timer).
  for (const participant of [first, second]) await participant.cdp.send('Target.closeTarget', { targetId: participant.connectorPage.targetId });
  await central.evaluate(`document.querySelector('#sync-all').click()`);
  await central.evaluate(`document.querySelector('.nav-item[href="#jobs-section"]').click()`);
  await waitFor(() => hub.store.state.jobs.length === 2 && hub.store.state.executionSlots.length === 0 && hub.store.state.jobs.every(job => ['done', 'partial', 'error'].includes(job.status)), 'central serial sync completes through two real connectors', 120000);
  assert.ok(hub.store.state.jobs.every(job => ['done', 'partial'].includes(job.status)), JSON.stringify(hub.store.state.jobs));
  assert.equal(hub.store.state.jobs.filter(job => job.status === 'partial').length, 1);
  assert.ok(hub.store.state.connectors.every(connector => connector.health.ready));
  assert.equal(hub.store.state.accounts.length, 3);
  assert.equal(hub.store.state.accounts.filter(item => item.email === 'shared@gmail.com').length, 2);
  for (const account of hub.store.state.accounts) {
    const hasInvitation = hub.store.state.connectors.find(connector => connector.id === account.connectorId)?.inventoryId === 'profile-b';
    assert.equal(account.subscription.plan, 'google-ai-pro', JSON.stringify(account));
    assert.equal(account.family.count, hasInvitation || account.email === 'work@gmail.com' ? 5 : 6, JSON.stringify(account));
    assert.equal(account.family.pendingCount, hasInvitation ? 1 : 0);
    assert.equal(account.family.role, 'manager');
    assert.deepEqual(account.payments?.items?.map(item => [item.product, item.familyPlan, item.milestone]), [
      ['google-ai-pro', false, { kind: 'renewal', date: '2028-06-18' }],
      ['youtube-premium', true, { kind: 'renewal', date: '2028-02-21' }],
    ]);
    assert.ok(account.family.evidence.some(line => line.startsWith(`Bộ đọc Family v${CONNECTOR_VERSION}:`)), 'Reader diagnostics survive result reporting and storage.');
    assert.equal(Object.keys(account.errors).length, 0);
  }
  const reversedAccount = hub.store.state.accounts.find(account => hub.store.state.connectors.find(connector => connector.id === account.connectorId)?.inventoryId === 'profile-b');
  assert.ok(reversedAccount.family.evidence.some(line => line.includes('đổi thứ tự họ/tên')), 'Real extension reporting preserves the name-order matching explanation.');
  assert.ok(reversedAccount.family.evidence.some(line => line.includes('Lời mời sẽ hết hạn')), 'Invitation evidence survives connector reporting and the six-line storage limit.');
  record('Background extension sync recognizes a reversed account/Family display name and stores the manager role with its evidence');
  const decoratedAccounts = hub.store.state.accounts.filter(account => hub.store.state.connectors.find(connector => connector.id === account.connectorId)?.inventoryId === 'profile-a');
  assert.ok(decoratedAccounts.length > 0);
  for (const account of decoratedAccounts) {
    assert.equal(account.family.role, 'manager');
    assert.ok(account.family.evidence.some(line => line.includes('giữ nguyên dấu phân cách')));
    assert.ok(account.family.evidence.some(line => line.includes('Hoàng Nam GTA SUPPORT •') && line.includes('SUPPORT • Hoàng Nam GTA')));
    await waitFor(() => central.evaluate(`document.querySelector('[data-account-id="${account.id}"] .family-role')?.textContent==='Vai trò: Người quản lý gia đình'`), 'decorated Family manager reaches the central account row');
    assert.equal(await central.evaluate(`Boolean(document.querySelector('[data-account-id="${account.id}"] .family-role-hint'))`), false);
  }
  record('The exact reported bullet-name rotation survives background reading, report API and storage; the central row shows manager with no unmatched-role warning');
  record('One central Sync all discovers accounts and reads Google AI / six-member Family layouts without manual review');
  record('Closing both connector tabs does not stop work: real background alarms receive and finish queued sync jobs');
  record('One background connector discovers both accounts from an accounts.google.com iframe and verifies AI/Family separately for each email');
  record('Single-account chooser redirect is handled without timing out; list completeness is marked partial');
  record('Same email in two profiles remains isolated, and temporary collection tabs close after sync');
  assert.ok(maximumLoads.runningJobs <= 2);
  assert.ok(maximumLoads.executionSlots <= 2);
  assert.ok(maximumLoads.workPages <= 2, JSON.stringify(maximumLoads));
  record('Global batch queue allows two profiles in parallel and never exceeds two running jobs, lanes or Google work pages');
  const { targetInfos } = await first.cdp.send('Target.getTargets');
  assert.ok(!targetInfos.some(item => item.type === 'page' && /^https:\/\/(one|myaccount|accounts)\.google\.com/.test(item.url)));
  await waitFor(() => central.evaluate(`document.querySelectorAll('#accounts tr').length === 3`), 'central results rendered');
  await waitFor(() => central.evaluate(`document.querySelector('#accounts .family-pending.has-invitations')?.textContent === '1 lời mời chờ'`), 'updated pending invitation count rendered');
  assert.equal(await central.evaluate(`document.querySelectorAll('#accounts .family-pending.has-invitations').length`), 1);
  assert.equal(await central.evaluate(`document.querySelector('#accounts .family-pending.has-invitations').textContent`), '1 lời mời chờ');
  record('A real background connector reports five joined members and one pending expiry invitation; the hub displays 1 rather than 0');
  const noPendingAccount = hub.store.state.accounts.find(account => account.email === 'work@gmail.com');
  assert.equal(noPendingAccount.family.count, 5);
  assert.equal(noPendingAccount.family.pendingCount, 0);
  assert.ok(noPendingAccount.family.evidence.some(line => line.includes('5 người đã tham gia, 0 lời mời chờ')));
  await waitFor(() => central.evaluate(`Boolean(document.querySelector('[data-account-id="${noPendingAccount.id}"] .family-pending'))`), 'no-pending account row has refreshed after discovery preview restoration');
  assert.equal(await central.evaluate(`document.querySelector('[data-account-id="${noPendingAccount.id}"] .family-pending').textContent`), '0 lời mời chờ');
  record('Background sync and hub preserve five joined members / zero pending when Google only shows a send-invitation capacity button');
  await waitFor(() => central.evaluate(`document.querySelectorAll('.jobs-history .job').length === 2 && !document.querySelector('.jobs-active')`), 'final progress rendered');
  assert.equal(await central.evaluate(`document.querySelectorAll('.jobs-history .job-status.badge-green').length`), 2);
  assert.equal(await central.evaluate(`document.querySelectorAll('.jobs-history .job-discovery').length`), 1);
  record('Real background sync reads succeed in both profiles; only the redirected chooser gets a separate email-discovery note');
  await verifyOwnerPlanUi(first);
  if (focused) { assert.deepEqual(errors, []); return; }
  await central.evaluate(`document.querySelector('.nav-item[href="#accounts-section"]').click()`);
  await central.evaluate(`document.querySelector('#search').value = 'work@gmail.com'; document.querySelector('#search').dispatchEvent(new Event('input'));`);
  assert.equal(await central.evaluate(`document.querySelectorAll('#accounts tr').length`), 1);
  await central.evaluate(`document.querySelector('#search').value = ''; document.querySelector('#search').dispatchEvent(new Event('input'));`);
  record('Central filtering and per-profile progress show combined results from both profiles');
  await central.evaluate(`document.querySelector('#accounts [data-action="account-details"]').click()`);
  assert.equal(await central.evaluate(`document.querySelector('#details-dialog').open`), true);
  assert.equal(await central.evaluate(`getComputedStyle(document.querySelector('#details-dialog')).borderTopColor`), 'rgb(229, 9, 20)');
  assert.equal(await central.evaluate(`getComputedStyle(document.querySelector('#details-dialog')).borderTopWidth`), '2px');
  await delay(300);
  const detailShot = await first.cdp.send('Page.captureScreenshot', { format: 'png' }, central.sessionId);
  await writeFile(path.join(artifacts, 'theme-details-modal.png'), Buffer.from(detailShot.data, 'base64'));
  await central.evaluate(`document.querySelector('#details-dialog button[value="close"]').click()`);
  await first.cdp.send('Emulation.setDeviceMetricsOverride', { width: 1500, height: 1100, deviceScaleFactor: 1, mobile: false }, central.sessionId);
  const desktop = await first.cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true }, central.sessionId);
  await writeFile(path.join(artifacts, 'center-desktop.png'), Buffer.from(desktop.data, 'base64'));
  await first.cdp.send('Emulation.setDeviceMetricsOverride', { width: 1366, height: 1000, deviceScaleFactor: 1, mobile: false }, central.sessionId);
  await delay(300);
  assert.equal(await central.evaluate('document.documentElement.scrollWidth <= innerWidth'), true);
  const desktopSmall = await first.cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true }, central.sessionId);
  await writeFile(path.join(artifacts, 'theme-desktop-1366.png'), Buffer.from(desktopSmall.data, 'base64'));
  await first.cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true }, central.sessionId);
  await delay(200);
  assert.equal(await central.evaluate('document.documentElement.scrollWidth <= innerWidth'), true);
  const height = await central.evaluate('document.documentElement.scrollHeight');
  const mobile = await first.cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width: 390, height, scale: 1 } }, central.sessionId);
  await writeFile(path.join(artifacts, 'center-mobile.png'), Buffer.from(mobile.data, 'base64'));
  await central.evaluate(`document.querySelector('#sidebar-toggle').click()`);
  assert.equal(await central.evaluate(`document.querySelector('#sidebar-toggle').getAttribute('aria-expanded')`), 'true');
  await central.evaluate(`document.querySelector('.nav-item[href="#profiles-section"]').click()`);
  assert.equal(await central.evaluate(`document.querySelector('#sidebar-toggle').getAttribute('aria-expanded')`), 'false');
  assert.equal(await central.evaluate(`document.querySelector('.nav-item[href="#profiles-section"]').getAttribute('aria-current')`), 'location');
  record('Central page loads at desktop and 390px mobile widths');
  record('Themed details modal, 1366px desktop table and keyboard-labeled mobile sidebar keep their interactions');

  await first.cdp.send('Emulation.setDeviceMetricsOverride', { width: 1500, height: 1100, deviceScaleFactor: 1, mobile: false }, central.sessionId);
  const unpairedSelector = '[data-inventory-id="profile-offline"] [data-action="remove-profile"]';
  await central.evaluate(`document.querySelector('.nav-item[href="#profiles-section"]').click()`);
  const connectedBeforeCancel = hub.store.state.connectors.length;
  await central.evaluate(`document.querySelector('[data-inventory-id="profile-a"] .btn-danger').click()`);
  assert.equal(await central.evaluate(`document.querySelector('#revoke-dialog').open`), true);
  assert.equal(await central.evaluate(`getComputedStyle(document.querySelector('#revoke-dialog')).borderTopColor`), 'rgb(229, 9, 20)');
  await central.evaluate(`document.querySelector('#revoke-cancel').click()`);
  assert.equal(hub.store.state.connectors.length, connectedBeforeCancel);
  record('Disconnect confirmation is a themed native dialog; cancelling never revokes profile credentials');
  await central.evaluate(`document.querySelector(${JSON.stringify(unpairedSelector)}).click()`);
  assert.equal(await central.evaluate(`document.querySelector('#remove-profile-dialog').open`), true);
  assert.equal(await central.evaluate(`document.querySelector('#remove-profile-dialog').textContent.includes('Không xóa thư mục profile')`), true);
  await central.evaluate(`document.querySelector('#remove-profile-cancel').click()`);
  assert.equal(hub.store.state.removedProfiles.length, 0);
  record('Remove confirmation clearly limits scope to the center, and Cancel leaves profile intact');

  await central.evaluate(`document.querySelector(${JSON.stringify(unpairedSelector)}).click(); document.querySelector('#remove-profile-confirm').click()`);
  await waitFor(() => central.evaluate(`!document.querySelector('[data-inventory-id="profile-offline"]') && document.querySelector('#removed-profiles-open').textContent.includes('(1)')`), 'unpaired profile removed from UI');
  await central.evaluate(`document.querySelector('#rescan').click()`);
  await delay(400);
  assert.equal(await central.evaluate(`document.querySelectorAll('#profiles .profile-card').length`), 2);
  await first.cdp.send('Page.reload', {}, central.sessionId);
  await waitFor(() => central.evaluate(`document.querySelectorAll('#profiles .profile-card').length === 2 && document.querySelector('#removed-profiles-open').textContent.includes('(1)')`), 'deleted profile stays removed on reload');
  await central.evaluate(`document.querySelector('#removed-profiles-open').click(); document.querySelector('#removed-profiles-list [data-action="restore-profile"]').click()`);
  await waitFor(() => central.evaluate(`Boolean(document.querySelector('[data-inventory-id="profile-offline"]'))`), 'unpaired profile restored');
  await central.evaluate(`document.querySelector('#removed-profiles-dialog button[value="close"]').click()`);
  record('Unpaired profile can be removed, stays hidden after rescan/reload, and is restorable');

  const connectedSelector = '[data-inventory-id="profile-a"] [data-action="remove-profile"]';
  await central.evaluate(`document.querySelector(${JSON.stringify(connectedSelector)}).click(); document.querySelector('#remove-profile-confirm').click()`);
  await waitFor(() => central.evaluate(`document.querySelectorAll('#accounts tr').length === 1 && !document.querySelector('[data-inventory-id="profile-a"]')`), 'connected profile and its data hidden');
  assert.equal(hub.store.state.accounts.length, 3, 'Stored data must be retained for recovery.');
  assert.equal(hub.store.publicState().accounts[0].email, 'shared@gmail.com', 'Other profile with same email stays visible.');
  const removedConnector = hub.store.state.connectors.find(connector => connector.inventoryId === 'profile-a');
  const { sessionId: suspendedWorkerSession } = await first.cdp.send('Target.attachToTarget', { targetId: (await first.cdp.send('Target.getTargets')).targetInfos.find(target => target.url === `${first.extensionUrl}background.js`).targetId, flatten: true });
  await waitFor(() => first.cdp.evaluate(suspendedWorkerSession, `chrome.storage.local.get('backgroundStatus').then(data => data.backgroundStatus?.state === 'suspended')`), 'background worker receives suspended status', 45000);
  assert.equal(hub.store.publicState().connectors.some(connector => connector.id === removedConnector.id), false);
  await central.evaluate(`document.querySelector('#removed-profiles-open').click()`);
  await delay(300);
  const archiveScreenshot = await first.cdp.send('Page.captureScreenshot', { format: 'png' }, central.sessionId);
  await writeFile(path.join(artifacts, 'center-removed-profiles.png'), Buffer.from(archiveScreenshot.data, 'base64'));
  await central.evaluate(`document.querySelector('#removed-profiles-list [data-action="restore-profile"]').click()`);
  await waitFor(() => central.evaluate(`document.querySelectorAll('#accounts tr').length === 3`), 'connected profile data restored');
  await central.evaluate(`document.querySelector('#removed-profiles-dialog button[value="close"]').click()`);
  assert.equal(hub.store.state.jobs.length, 2, 'Restore must not queue old or new work.');
  record('Removing a connected profile hides only its records and suspends sync; restore brings back data without launching jobs');

  // Kill the actual worker, not the browser. An alarm must start a fresh worker
  // and claim a new command without the connector page ever being reopened.
  await second.cdp.send('Target.detachFromTarget', { sessionId: second.workerSession }).catch(() => {});
  const workerControl = await second.open('about:blank');
  await second.cdp.send('ServiceWorker.enable', {}, workerControl.sessionId);
  await second.cdp.send('ServiceWorker.stopAllWorkers', {}, workerControl.sessionId);
  await waitFor(async () => !(await second.cdp.send('Target.getTargets')).targetInfos.some(target => target.targetId === second.workerTargetId), 'old service worker target is stopped');
  const restartedConnector = hub.store.state.connectors.find(connector => connector.inventoryId === 'profile-b');
  const countBeforeRestart = hub.store.state.jobs.length;
  await hub.store.enqueue({ connectorId: restartedConnector.id, email: 'shared@gmail.com', kind: 'sync' });
  await waitFor(() => hub.store.state.jobs.length === countBeforeRestart + 1 && hub.store.state.jobs.at(-1).status === 'done' && hub.store.state.executionSlots.length === 0, 'alarm restarts stopped service worker and syncs without UI', 65000);
  const secondTargets = (await second.cdp.send('Target.getTargets')).targetInfos;
  assert.equal(secondTargets.some(target => target.url === `${second.extensionUrl}connector.html`), false);
  record('A stopped service worker is restarted by the browser alarm and processes a new command with no connector tab');

  const deniedExtension = path.join(working, 'connector-missing-permission');
  await cp(testExtension, deniedExtension, { recursive: true });
  const deniedManifest = structuredClone(testManifest);
  deniedManifest.host_permissions = deniedManifest.host_permissions.filter(origin => !origin.includes('accounts.google.com'));
  deniedManifest.optional_host_permissions = ['https://accounts.google.com/*'];
  await writeFile(path.join(deniedExtension, 'manifest.json'), JSON.stringify(deniedManifest));
  const missing = await browser('Missing Google permission', ['missing@gmail.com'], { extension: deniedExtension });
  const deniedPage = await missing.open(`${missing.extensionUrl}connector.html`);
  const { code } = hub.store.createPairing({ name: 'Missing accounts.google.com permission' });
  await waitFor(() => deniedPage.evaluate(`document.querySelector('#status').textContent.includes('Mở trang trung tâm')`), 'missing-permission connector initialized');
  await deniedPage.evaluate(`document.querySelector('#pair-code').value = ${JSON.stringify(code)}; document.querySelector('#pair-form').requestSubmit(document.querySelector('#pair-form button[type=submit]'));`);
  await waitFor(() => hub.store.state.connectors.some(connector => connector.health?.ready === false), 'missing permission reported');
  const deniedConnector = hub.store.state.connectors.find(connector => connector.health?.ready === false);
  await hub.store.enqueue({ connectorId: deniedConnector.id });
  await waitFor(() => hub.store.state.jobs.some(job => job.connectorId === deniedConnector.id && job.status === 'error') && hub.store.state.executionSlots.length === 0, 'missing permission blocks actual sync and releases slot', 45000);
  await waitFor(() => central.evaluate(`document.querySelector('[data-connector-id="${deniedConnector.id}"]')?.textContent.includes('Google: thiếu quyền accounts.google.com')`), 'hub clearly displays missing permission');
  assert.equal(await deniedPage.evaluate(`document.querySelector('#grant').hidden`), false);
  assert.equal(hub.store.state.accounts.some(account => account.connectorId === deniedConnector.id), false);
  record('Profile can be online yet lack a Google domain permission; connector and hub show the missing domain and sync fails honestly');

  firstOptions.chooserIframe = false;
  const chooserPage = await first.open('https://accounts.google.com/AccountChooser');
  await waitFor(() => chooserPage.evaluate(`document.querySelectorAll('[data-identifier]').length === 2`), 'chooser fixture');
  await chooserPage.evaluate(`document.querySelectorAll('[data-identifier]').forEach(node => node.removeAttribute('data-identifier'));`);
  const { collectAccountChooser } = await import('../extension/lib/collector.js');
  const chooserResult = await chooserPage.evaluate(`(${collectAccountChooser.toString()})()`);
  assert.equal(chooserResult.accounts.length, 2, 'Visible chooser link rows work without data-identifier attributes.');
  await first.cdp.send('Target.closeTarget', { targetId: chooserPage.targetId });
  record('Account chooser supports visible row email layouts without data-identifier; no form fields are read');
  firstOptions.chooserMenuFallback = true;
  const menuConnector = hub.store.state.connectors.find(connector => connector.inventoryId === 'profile-a');
  await hub.store.enqueue({ connectorId: menuConnector.id, kind: 'discover' });
  const menuJobId = hub.store.state.jobs.at(-1).id;
  await waitFor(() => hub.store.state.jobs.find(job => job.id === menuJobId).status === 'done' && hub.store.state.executionSlots.length === 0, 'empty account chooser recovered through public account menu', 65000);
  assert.equal(hub.store.state.jobs.find(job => job.id === menuJobId).discoveryComplete, true);
  assert.equal(hub.store.state.jobs.find(job => job.id === menuJobId).total, 2);
  firstOptions.chooserMenuFallback = false;
  record('When the chooser has no readable rows, the public account menu fallback discovers both emails without clicks, cookie access or re-pairing');
  await central.evaluate(`document.querySelector('.nav-item[href="#jobs-section"]').click()`);
  await central.evaluate(`document.querySelector('#scheduler-toggle').click()`);
  await waitFor(() => hub.store.state.schedulerPaused, 'pause serial scheduling through UI');
  await hub.store.enqueue({ connectorId: restartedConnector.id, email: 'shared@gmail.com', kind: 'sync' });
  const pausedJobId = hub.store.state.jobs.at(-1).id;
  await waitFor(() => hub.store.state.jobs.find(job => job.id === pausedJobId).waitReason === 'paused', 'manual pause still prevents new serial work', 45000);
  await waitFor(() => central.evaluate(`document.querySelector('#scheduler-toggle').textContent.includes('Tiếp tục')`), 'resume control rendered');
  await central.evaluate(`document.querySelector('#scheduler-toggle').click()`);
  await waitFor(() => !hub.store.state.schedulerPaused, 'manual pause resumed');
  await waitFor(() => hub.store.state.jobs.find(job => job.id === pausedJobId).status === 'done' && hub.store.state.executionSlots.length === 0, 'single-profile command executes without any RAM approval', 65000);
  assert.equal(await central.evaluate(`/RAM|MiB|GiB/.test(document.body.innerText)`), false);
  record('Manual pause/resume still works; a single-profile command runs without RAM checks or confirmation prompts');
  await central.evaluate(`document.querySelector('.nav-item[href="#accounts-section"]').click()`);

  const firstConnector = hub.store.state.connectors.find(connector => connector.inventoryId === 'profile-a');
  firstOptions.noFamilyEmails = ['shared@gmail.com'];
  await hub.store.enqueue({ connectorId: firstConnector.id, email: 'shared@gmail.com', kind: 'sync' });
  const noFamilyJobId = hub.store.state.jobs.at(-1).id;
  await waitFor(() => hub.store.state.jobs.find(job => job.id === noFamilyJobId).status === 'done' && hub.store.state.executionSlots.length === 0, 'background sync confirms Family introduction without a group', 65000);
  const noFamilyAccount = hub.store.state.accounts.find(account => account.connectorId === firstConnector.id && account.email === 'shared@gmail.com');
  assert.equal(noFamilyAccount.family.status, 'none');
  assert.equal(noFamilyAccount.family.role, 'unknown');
  assert.equal(noFamilyAccount.family.count, 0);
  assert.equal(noFamilyAccount.family.pendingCount, 0);
  assert.ok(noFamilyAccount.family.checkedAt);
  assert.ok(noFamilyAccount.family.evidence.some(line => line.includes('Bắt đầu')));
  assert.equal(noFamilyAccount.subscription.plan, 'google-ai-pro', 'No Family is not proof of losing the independent AI plan.');
  assert.deepEqual(noFamilyAccount.errors, {});
  const otherProfileFamily = hub.store.state.accounts.find(account => account.connectorId === restartedConnector.id && account.email === 'shared@gmail.com').family;
  assert.equal(otherProfileFamily.status, 'member');
  assert.equal(otherProfileFamily.count, 5);
  await waitFor(() => central.evaluate(`document.querySelector('[data-account-id="${noFamilyAccount.id}"] .family-badge')?.textContent === 'Không có nhóm'`), 'no-group state reaches central account row');
  assert.equal(await central.evaluate(`Boolean(document.querySelector('[data-account-id="${noFamilyAccount.id}"] .family-role, [data-account-id="${noFamilyAccount.id}"] .error-cell'))`), false);
  await central.evaluate(`document.querySelector('[data-account-id="${noFamilyAccount.id}"] [data-action="account-details"]').click()`);
  assert.equal(await central.evaluate(`document.querySelector('#details-dialog').textContent.includes('Bắt đầu')`), true);
  await central.evaluate(`document.querySelector('#details-dialog button[value="close"]').click()`);
  record('Real background connector stores and displays Không có nhóm with introduction evidence, no Family error and preserved AI plus other-profile results');

  await waitFor(() => central.evaluate(`document.querySelector('#stats [data-stat="family-slots"] .stat-value')?.textContent==='6'`), 'background no-group result adds five slots beside one available managed slot');
  assert.ok((await central.evaluate(`document.querySelector('#stats [data-stat="family-slots"] .stat-note').textContent`)).includes('1 email chưa có nhóm × 5 slot.'));
  await central.evaluate(`document.querySelector('#stats [data-stat="family-slots"]').click()`);
  assert.equal(await central.evaluate(`document.querySelectorAll('#accounts tr').length`), 2);
  assert.equal(await central.evaluate(`document.querySelector('[data-account-id="${noFamilyAccount.id}"] .family-badge').textContent`), 'Không có nhóm');
  await central.evaluate(`document.querySelector('#reset-account-filters').click()`);
  record('The freshly synchronized no-group account adds five Family slots and appears under the slot-card filter without changing its role or stored member count');

  const priorFamily = structuredClone(hub.store.state.accounts.find(account => account.connectorId === firstConnector.id && account.email === 'work@gmail.com').family);
  firstOptions.freeEmails = ['work@gmail.com'];
  const freePage = await first.open('https://one.google.com/?authuser=work%40gmail.com');
  await waitFor(() => freePage.evaluate(`document.title === 'Google One miễn phí test'`), 'free 15 GB fixture loaded');
  const freeSnapshot = await freePage.evaluate(`(${collectVisiblePage.toString()})()`);
  assert.equal(freeSnapshot.identity.email, 'work@gmail.com');
  assert.equal(freeSnapshot.subscriptionUi.upgradeAvailable, true);
  assert.equal(freeSnapshot.subscriptionUi.manageMembershipAvailable, false);
  assert.equal(freeSnapshot.subscriptionUi.currentPlanPresent, false);
  assert.ok(freeSnapshot.storageCards.some(card => card.includes('0 GB/15 GB')));
  assert.equal(analyzeSnapshot(freeSnapshot).data.plan, 'none');
  await first.cdp.send('Target.closeTarget', { targetId: freePage.targetId });
  record('Collector reads the reported Vietnamese free 15 GB layout as no plan despite Google AI Pro promotional banners');

  await hub.store.enqueue({ connectorId: firstConnector.id, email: 'work@gmail.com', kind: 'sync' });
  const lossJobId = hub.store.state.jobs.at(-1).id;
  await waitFor(() => hub.store.state.jobs.find(job => job.id === lossJobId).status === 'done' && hub.store.state.executionSlots.length === 0, 'real background sync confirms free state and records former plan', 65000);
  const lostAccount = hub.store.state.accounts.find(account => account.connectorId === firstConnector.id && account.email === 'work@gmail.com');
  assert.equal(lostAccount.subscription.plan, 'none');
  assert.equal(lostAccount.subscription.storageTotalGb, 15);
  assert.equal(lostAccount.subscription.noPlanReason, 'free-15gb-layout');
  assert.equal(lostAccount.lastSubscriptionChange.fromPlan, 'google-ai-pro');
  assert.equal(lostAccount.lastSubscriptionChange.toPlan, 'none');
  assert.equal(lostAccount.family.count, priorFamily.count);
  await waitFor(() => central.evaluate(`document.querySelector('#stats [data-stat="family-slots"] .stat-value')?.textContent==='5'`), 'lost-plan manager no longer contributes its previous open slot');
  await waitFor(() => central.evaluate(`document.querySelector('#accounts').textContent.includes('Mất gói đã ghi nhận')`), 'hub displays plan loss observation');
  await central.evaluate(`document.querySelector('#status-filter').value='lost'; document.querySelector('#status-filter').dispatchEvent(new Event('change'));`);
  assert.equal(await central.evaluate(`document.querySelectorAll('#accounts tr').length`), 1);
  assert.equal(await central.evaluate(`document.querySelector('#accounts .plan-quota').textContent`), 'Tổng hạn mức15 GB');
  await central.evaluate(`document.querySelector('#status-filter').value='none'; document.querySelector('#status-filter').dispatchEvent(new Event('change'));`);
  assert.equal(await central.evaluate(`document.querySelectorAll('#accounts tr').length`), 1);
  await central.evaluate(`document.querySelector('#status-filter').value='all'; document.querySelector('#status-filter').dispatchEvent(new Event('change'));`);
  await waitFor(() => central.evaluate(`!document.querySelector('#scheduler-state').textContent.includes('Đang kiểm tra:')`), 'finished plan-loss progress rendered');
  await central.evaluate(`document.activeElement?.blur(); window.scrollTo({top:0, behavior:'instant'});`);
  await delay(500);
  const lossShot = await first.cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true }, central.sessionId);
  await writeFile(path.join(artifacts, 'center-plan-loss.png'), Buffer.from(lossShot.data, 'base64'));
  record('Pro-to-free transition replaces stale paid data, keeps Family, and is visible under no-plan / recorded-loss filters');
  // Stored-account batch: both existing profile emails must be checked directly,
  // without a chooser round trip, including the newly free account.
  const beforeFastJobCount = hub.store.state.jobs.length;
  const beforeFastBatch = trace.length;
  await central.evaluate(`document.querySelector('#sync-all').click()`);
  await waitFor(() => hub.store.state.jobs.length > beforeFastJobCount, 'fast Sync all queued');
  const fastBatchIds = hub.store.state.jobs.slice(beforeFastJobCount).map(job => job.id);
  await waitFor(() => fastBatchIds.length > 0 && fastBatchIds.every(id => ['done', 'partial', 'error'].includes(hub.store.state.jobs.find(job => job.id === id)?.status))
    && hub.store.state.executionSlots.length === 0, 'fast batch completes saved accounts', 90000);
  const fastRequests = trace.slice(beforeFastBatch).filter(event => event.event === 'request' && event.resourceType === 'Document');
  assert.ok(!fastRequests.some(event => /^https:\/\/accounts\.google\.com\/(?:AccountChooser|SignOutOptions)/.test(event.url)), 'Fast batch must not revisit chooser/menu endpoints.');
  for (const job of hub.store.state.jobs.filter(job => fastBatchIds.includes(job.id) && [firstConnector.id, restartedConnector.id].includes(job.connectorId))) {
    assert.equal(job.status, 'partial');
    assert.equal(job.fastSync, true); assert.equal(job.discoveryComplete, false);
    assert.ok(job.warnings.some(warning => warning.includes('Đồng bộ nhanh')));
  }
  record('A real Sync all batch checks every saved email/profile directly without account-chooser requests, while retaining discovery-coverage warnings and serial cleanup');
  await verifyWindowlessShortcuts({ participant: first, hub, page: central, account: lostAccount, record });
  await verifyImmediateShortcuts({ participant: first, hub, page: central, account: lostAccount, record });
  const cachedBeforeClose = structuredClone(hub.store.state.accounts.filter(account => account.connectorId === restartedConnector.id));
  await second.cdp.send('Browser.close').catch(() => {});
  second.cdp.close();
  await hub.store.enqueue({ connectorId: restartedConnector.id, email: 'shared@gmail.com', kind: 'sync' });
  assert.equal(hub.store.state.jobs.at(-1).status, 'queued');
  assert.deepEqual(hub.store.state.accounts.filter(account => account.connectorId === restartedConnector.id), cachedBeforeClose);
  record('Fully exiting a test browser preserves pairing and cached account data; new commands remain queued, not falsely completed');
  assert.deepEqual(errors, []);
  record('No uncaught JavaScript exceptions in the hub or either connector');
  await writeFile(path.join(artifacts, 'center-browser-results.json'), JSON.stringify({ passed: results, errors, maximumLoads, fixtureOnly: true, profileCount: 3, timestamp: new Date().toISOString() }, null, 2));
  console.log(`Finished: ${results.length} browser checks. Synthetic pages only; no real sessions accessed.`);
}

try {
  await runBrowserChecks();
} catch (error) {
  console.error(error);
  let diagnostics = '';
  try { if (lastPage) diagnostics = JSON.stringify(await lastPage.evaluate('({title:document.title,body:document.body.innerText})')); } catch { /* Disconnected browser. */ }
  await writeFile(path.join(artifacts, 'center-browser-error.log'), `${error.stack}\n${diagnostics}\n${JSON.stringify(hub?.store?.state.jobs)}\n${errors.join('\n')}\n${JSON.stringify(trace, null, 2)}\n${running.map(item => item.log).join('\n')}`);
  process.exitCode = 1;
} finally {
  clearInterval(monitor);
  for (const item of running) {
    if (item.cdp) { try { await item.cdp.send('Browser.close'); } catch { /* Closing. */ } item.cdp.close(); }
    if (item.child.exitCode === null) item.child.kill();
  }
  if (hub) await hub.close();
}
