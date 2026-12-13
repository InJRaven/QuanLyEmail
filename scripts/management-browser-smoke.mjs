import assert from 'node:assert/strict';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { existsSync } from 'node:fs';
import { mkdtemp, mkdir, readFile, writeFile, rm, readdir } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { CDP, waitFor } from './cdp.mjs';
import { createWebServer } from '../hub/web-server.mjs';
import { createHub } from '../hub/server.mjs';
import { analyzeSnapshot } from '../extension/lib/analyzer.js';
import { readyHealth } from '../tests/support.js';
import { inviteScreen } from '../extension/lib/family-invite.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const cache = path.join(process.env.LOCALAPPDATA || '', 'ms-playwright');
const chromium = (await readdir(cache).catch(() => [])).filter(x => /^chromium-\d+$/.test(x))
  .sort((a, b) => b.localeCompare(a, 'en', { numeric: true })).map(dir => path.join(cache, dir, 'chrome-win64', 'chrome.exe'));
const exe = [process.env.BROWSER_PATH, ...chromium, 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/chromium', '/usr/bin/google-chrome']
  .find(name => name && existsSync(name));
assert.ok(exe, 'Set BROWSER_PATH to an installed Chromium browser.');
const directory = await mkdtemp(path.join(tmpdir(), 'gmail-plans-'));
const profile = path.join(directory, 'browser');
const now = new Date();
const date = n => new Date(+now + 7 * 3600000 + n * 86400000).toISOString().slice(0, 10);
const checkedAt = now.toISOString();
const sample = JSON.stringify({ version: 2, accounts: [{
  email: 'team@example.com', family: { status: 'member', role: 'manager', checkedAt },
  subscription: { plan: 'google-ai-pro', status: 'active', dateLabel: 'Gia hạn ' + date(3), checkedAt },
  payments: { checkedAt, items: [{ product: 'youtube-premium', status: 'active', milestone: null }] },
}] });
const token = '123456:' + 'a'.repeat(35);
const commands = [], sent = [];
async function fake(url, options) {
  const method = url.split('/').at(-1);
  const body = JSON.parse(options.body);
  const result = {
    getMe: () => ({ is_bot: true, username: 'ExampleTestBot' }),
    getWebhookInfo: () => ({ url: '' }),
    getUpdates: () => commands.filter(e => e.update_id >= body.offset),
    sendMessage: () => ({ message_id: sent.push(body) }),
  }[method]();
  return { ok: true, json: async () => ({ ok: true, result }) };
}

let web, browser, cdp, hub;
try {
  await writeFile(path.join(directory, 'hub-state.json'), sample);
  hub = await createHub({ directory: path.join(directory, 'mock-center'), port: 0,
    inventoryProvider: async () => [], profileLauncher: async () => { throw new Error('Unexpected profile launch'); } });
  web = await createWebServer({ directory, port: 0, runBot: false, fetchImpl: fake, now: () => new Date(+now),
    centerPort: hub.server.address().port });
  browser = spawn(exe, ['--headless=new', '--no-first-run', '--no-default-browser-check', '--disable-sync',
    '--disable-extensions', '--disable-background-networking', '--disable-gpu', '--remote-debugging-port=0',
    '--remote-debugging-address=127.0.0.1', '--user-data-dir=' + profile, 'about:blank'], { windowsHide: true, stdio: 'ignore' });
  const [port, ws] = await waitFor(async () => {
    const rows = (await readFile(path.join(profile, 'DevToolsActivePort'), 'utf8')).trim().split(/\r?\n/);
    return rows[1] && rows;
  }, 'start test browser', 20000);
  cdp = await CDP.connect('ws://127.0.0.1:' + port + ws);
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const session = await cdp.attach(targetId);
  const send = (method, args = {}) => cdp.send(method, args, session);
  const run = code => cdp.evaluate(session, code);
  const until = expr => waitFor(() => run(expr), expr, 6000);
  const click = selector => run('document.querySelector(' + JSON.stringify(selector) + ').click()');
  const fill = (selector, value) => run('((e) => {e.value=' + JSON.stringify(value)
    + '; e.dispatchEvent(new Event(e.tagName==="SELECT"?"change":"input", {bubbles:true}))})(document.querySelector(' + JSON.stringify(selector) + '))');
  const size = (width, height = 960) => send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  const shot = async file => {
    await run('document.fonts.ready.then(()=>true)');
    await run('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))');
    const result = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: file === 'plans-web.png' });
    await writeFile(path.join(root, 'artifacts', file), Buffer.from(result.data, 'base64'));
  };
  const errors = [];
  cdp.on('Runtime.exceptionThrown', ({ exceptionDetails: ex }) => errors.push(ex.exception?.description || ex.text));
  await send('Page.enable');
  await send('Runtime.enable');
  await size(1440);
  await send('Page.navigate', { url: web.origin + '/manage.html' });
  await until("document.querySelector('#total').textContent==='2'");
  assert.equal(await run("document.querySelectorAll('[data-action=edit]').length"), 0);
  await click('#mask-emails');
  assert.ok(await run("!document.querySelector('#plan-rows').innerText.includes('team@example.com') && document.querySelector('#open-import').disabled"));
  await click('#mask-emails');
  await fill('#search', 'YouTube');
  assert.equal(await run("document.querySelectorAll('#plan-rows tr').length"), 1);
  await click('#reset-filters');
  await click('[data-action=add-date]');
  assert.equal(await run("document.querySelector('#owner').value"), 'team@example.com');
  assert.equal(await run("document.querySelector('#product').value"), 'youtube-premium');
  await click('#plan-dialog [data-close]');
  await until("!document.querySelector('#plan-dialog').open");
  await run('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))');
  await click('#add-plan');
  await fill('#owner', 'sample@example.org');
  await fill('#date', date(10));
  await click('#save-plan');
  await until("document.querySelector('#total').textContent==='3'");
  await click('[data-action=edit]');
  await fill('#status', 'trial');
  await click('#save-plan');
  await until("document.querySelector('#plan-rows').innerText.includes('Đang dùng thử')");
  await click('[data-action=remove]');
  await click('#confirm-action');
  await until("document.querySelector('#total').textContent==='2'");
  await click('#open-import');
  const csv = 'owner,product,status,kind,date\nowner@example.com,google-one-other,cancelled-renewal,expiry,';
  await fill('#import-content', csv + '2027-02-29');
  await click('#preview-import');
  await until("document.querySelector('#import-errors li') && document.querySelector('#commit-import').disabled");
  await fill('#import-content', csv + date(1) + '\nadmin@example.org,youtube-music-premium,unknown,,');
  await click('#preview-import');
  await until("!document.querySelector('#commit-import').disabled");
  await click('#commit-import');
  await until("document.querySelector('#total').textContent==='4'");
  await run("window.scrollTo(0,0);document.querySelector('#message').hidden=true");
  await mkdir(path.join(root, 'artifacts'), { recursive: true });
  await shot('plans-web.png');
  for (const width of [1280, 1024, 768, 390, 320]) {
    await size(width);
    assert.ok(await run('document.documentElement.scrollWidth <= innerWidth'), 'overflow at ' + width);
    if (width === 390) {
      await run("document.querySelector('#telegram').scrollIntoView()");
      assert.ok(await run("((r)=>document.elementFromPoint(r.left+10,r.top+10)?.id==='telegram-token')(document.querySelector('#telegram-token').getBoundingClientRect())"));
      await run('window.scrollTo(0,0)');
      await size(width, await run('document.documentElement.scrollHeight'));
      await shot('plans-mobile.png');
    }
  }
  await size(1440);
  await fill('#telegram-token', token);
  await click('#telegram-configure');
  await until("!document.querySelector('#telegram-link').hidden");
  assert.equal(await run("document.querySelector('#telegram-token').value"), '');
  const code = new URL(await run("document.querySelector('#telegram-link').href")).searchParams.get('start');
  assert.match(code, /^[a-zA-Z0-9_-]{32}$/);
  commands.push({ update_id: 1, message: { chat: { type: 'private', id: 123 }, from: { id: 123, is_bot: false }, text: '/start ' + code } });
  await web.management.tick();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].chat_id, 123);
  assert.match(sent[0].text, /Google AI Pro/);
  assert.doesNotMatch(sent[0].text, /team@example\.com|owner@example\.com/);
  await click('#reload');
  await until("!document.querySelector('#telegram-test').disabled");
  now.setTime(+now + 1100);
  await click('#telegram-test');
  await waitFor(() => sent.length === 2, 'send test message');
  await until("!document.querySelector('#telegram').hasAttribute('aria-busy')");
  await click('#telegram-enabled');
  await until("document.querySelector('#telegram-state').textContent.includes('tạm dừng')");
  await click('#telegram-disconnect');
  await click('#confirm-action');
  await until("!document.querySelector('#bot-form').hidden");
  assert.equal(await readFile(path.join(directory, 'hub-state.json'), 'utf8'), sample);
  const store = hub.store;
  const { id, secret } = await store.pair({ code: store.createPairing({ name: 'Test' }).code, instanceId: crypto.randomUUID() });
  const health = { ...readyHealth(), familySchedules: true, familyInvites: true };
  const email = 'team@example.com';
  const familyRows = [
    { text: 'Anh Người quản lý gia đình', current: true, role: 'manager' },
    { text: 'An current@example.com Thành viên', role: 'member' },
  ];
  const family = analyzeSnapshot({ url: 'https://myaccount.google.com/family/details', readyState: 'complete',
    identity: { email }, text: 'Gia đình của bạn trên Google\n' + familyRows.map(row => row.text).join('\n'),
    familyRows, familyCurrentRole: 'manager', familyRowsComplete: true });
  await store.enqueue({ connectorId: id });
  const { job } = await store.poll(id, secret, { health });
  await store.report(id, secret, { jobId: job.id, discovered: [{ email }], result: { email, family }, status: 'done' });
  await store.releaseExecution(id, secret, { jobId: job.id, cleaned: true });
  const link = await run("document.querySelector('.invite-link').href");
  assert.equal(link, web.origin + '/center/invite');
  await send('Page.navigate', { url: link });
  await until("document.querySelector('#family-invite-dialog')?.open");
  const invites = () => store.state.jobs.filter(item => item.kind === 'invite-member');
  await fill('#invite-manager', store.state.accounts[0].id);
  await fill('#invite-email', 'guest@example.org');
  await click('#invite-review');
  await until("document.querySelector('#invite-confirm').getClientRects().length");
  assert.equal(invites().length, 0);
  await click('#invite-back');
  await fill('#invite-email', 'guest2@example.org');
  await click('#invite-review');
  await until("document.querySelector('#invite-confirm').getClientRects().length");
  assert.equal(invites().length, 0);
  await shot('family-invite.png');
  await size(360);
  assert.ok(await run("document.querySelector('#family-invite-dialog').getBoundingClientRect().right <= innerWidth"));
  await click('#invite-confirm');
  await waitFor(() => invites().length, 'queue confirmed invitation');
  assert.equal(invites().length, 1);
  assert.equal(invites()[0].memberEmail, 'guest2@example.org');
  assert.equal(invites()[0].connectorId, id);
  assert.equal((await store.poll(id, secret, { health })).job?.kind, 'invite-member');
  console.log('OK: plans dashboard → invite form → corrected recipient → confirmation → mock connector.');
  await store.report(id, secret, { jobId: invites()[0].id, status: 'partial', message: 'Kiểm tra giả lập.' });
  await store.releaseExecution(id, secret, { jobId: invites()[0].id, cleaned: true });
  await send('Page.reload', { ignoreCache: true });
  await until("document.querySelector('[data-remove-now]')?.disabled===false");
  await click('[data-remove-now]');
  await until("document.querySelector('#invite-confirm').textContent.includes('gỡ ngay')");
  assert.equal(await run("document.querySelector('#invite-to').textContent"), 'current@example.com');
  await shot('family-remove-now.png');
  await click('#invite-back');
  await until("!document.querySelector('#family-invite-dialog').open");
  assert.ok(!store.state.jobs.some(j => j.immediate));
  await run('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))');
  await click('[data-remove-now]');
  await click('#invite-confirm');
  await waitFor(() => store.state.jobs.some(j => j.immediate), 'queue immediate removal');
  assert.equal((await store.poll(id, secret, { health })).job?.memberEmail, 'current@example.com');
  console.log('OK: cancel then confirm removal at 360px with synthetic data only.');
  // Exercise the serialized reader on a blank, offline document. A synthetic
  // location object keeps the fixture isolated from Google and any real user.
  const blank = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const fixtureSession = await cdp.attach(blank.targetId);
  const fixture = (inspect, location) => {
    const owner = 'owner@example.org', guest = 'guest@example.org';
    let sends = 0;
    const add = (parent, tag, name, attrs = {}) => {
      const el = document.createElement(tag);
      el.textContent = name;
      for (const [key, val] of Object.entries(attrs)) el.setAttribute(key, val);
      parent.append(el);
      return el;
    };
    const account = add(document.body, 'button', 'Profile', { 'aria-label': 'Google Account: ' + owner });
    const main = add(document.body, 'main', 'Family manager');
    const start = add(main, 'button', 'Invite family members');
    start.onclick = () => { main.replaceChildren(); add(main, 'h1', 'Invite family members'); };
    const step = action => inspect(owner, guest, action);
    location.pathname = '/family/invite';
    if (!step('open')?.blocked) throw new Error('Opening invite on form must fail');
    location.pathname = '/family/details';
    if (!step('open')?.ok) throw new Error('Cannot open');
    const input = add(main, 'input', '', { type: 'email' });
    step('fill');
    if (input.value !== guest) throw new Error('Wrong input');
    const option = add(main, 'div', guest, { role: 'option', 'data-email': 'other@example.org' });
    if (!step('select')?.blocked) throw new Error('Conflicting contact matched');
    option.dataset.email = guest;
    option.onclick = () => { input.value = ''; option.remove(); };
    if (!step('select')?.ok) throw new Error('Cannot select');
    const sendButton = add(main, 'button', 'Send');
    sendButton.onclick = () => sends++;
    const selected = add(main, 'div', guest, { 'data-recipient': guest });
    if (!step('check')?.ok || sends) throw new Error('Preflight failed');
    const extra = add(main, 'div', 'Hidden address', { 'data-chip': '2' });
    step('send');
    extra.remove();
    account.setAttribute('aria-label', 'Google Account: other@example.org');
    step('send');
    account.setAttribute('aria-label', 'Google Account: ' + owner);
    selected.dataset.email = 'another@example.org';
    step('send');
    if (sends) throw new Error('Unexpected send');
    selected.dataset.email = guest;
    step('send');
    return sends;
  };
  const mock = "({origin:'https://myaccount.google.com', pathname:'/family/details'})";
  assert.equal(await cdp.evaluate(fixtureSession, '(location => (' + fixture + ')(' + inviteScreen + ',location))(' + mock + ')'), 1);
  console.log('OK: synthetic invite page, wrong address, additional recipients and identity changes blocked.');
  assert.deepEqual(errors, []);
  console.log('OK: isolated browser, Family read-only, CRUD, CSV, masking, 320–1440px, mock Telegram pairing, test, pause and disconnect.');
} finally {
  if (cdp) {
    await cdp.send('Browser.close').catch(() => {});
    cdp.close();
  }
  if (browser && browser.exitCode === null) {
    await waitFor(() => browser.exitCode !== null, 'close browser', 2500).catch(() => browser.kill());
  }
  await web?.close();
  await hub?.close();
  await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
