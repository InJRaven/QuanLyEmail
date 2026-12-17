import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { TelegramService } from '../hub/telegram.mjs';

const token = '123456:' + 'a'.repeat(35);
const otherToken = '234567:' + 'b'.repeat(35);
const code = status => new URL(status.linkUrl).searchParams.get('start');
const message = (update_id, text, id = 987654321, type = 'private') => ({
  update_id, message: { chat: { type, id }, from: { id, is_bot: false }, text },
});
const apiError = (error_code, retry_after) => ({
  ok: false, status: error_code, json: async () => ({ ok: false, description: token, error_code, parameters: { retry_after } }),
});

async function fixture(t, extra = {}) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'gmail-center-telegram-'));
  const x = {
    time: Date.UTC(2027, 10, 5), calls: [], updates: [], messages: [], errors: {},
    feed: { summary: ['Tổng hợp'], notifications: [] }, feedCalls: 0, file: path.join(directory, 'telegram-private.json'),
  };
  const options = {
    directory, now: () => new Date(x.time),
    getFeed: async now => { assert.equal(+now, x.time); x.feedCalls++; return x.feed; },
    ...extra,
    fetchImpl: async (url, options) => {
      const endpoint = new URL(url);
      const method = endpoint.pathname.split('/').at(-1);
      const input = JSON.parse(options.body);
      x.calls.push({ method, input, when: x.time });
      assert.equal(endpoint.origin, 'https://api.telegram.org');
      assert.ok([token, otherToken].some(value => endpoint.pathname === '/bot' + value + '/' + method));
      assert.equal(options.method, 'POST');
      assert.equal(options.redirect, 'error');
      if (x.errors[method]) return x.errors[method](options);
      let result;
      if (method === 'getMe') result = { username: 'Demo_Bot', is_bot: true };
      else if (method === 'getWebhookInfo') result = { url: x.webhook || '' };
      else if (method === 'getUpdates') result = x.updates.filter(update => update.update_id >= input.offset);
      else if (method === 'sendMessage') { x.messages.push(input); result = { message_id: x.messages.length }; }
      else if (method === 'answerCallbackQuery') result = true;
      else throw new Error('Unexpected method');
      return { ok: true, json: async () => ({ ok: true, result }) };
    },
  };
  x.load = async () => {
    x.service = new TelegramService(options);
    await x.service.initialize();
  };
  x.link = async () => {
    const status = await x.service.configure(token);
    x.updates = [message(1, '/start ' + code(status))];
    await x.service.tick();
    assert.equal(x.service.status().linked, true);
  };
  x.tick = ms => { x.time += ms; return x.service.tick(); };
  await x.load();
  t.after(() => x.service.close());
  return x;
}

test('Telegram only starts after configuration and errors never expose tokens or replace a working bot', async t => {
  const x = await fixture(t);
  await x.service.tick();
  await assert.rejects(x.service.configure('12345:bad/secret?url'), /định dạng/);
  assert.equal(x.calls.length, 0);
  const setup = await x.service.configure(token);
  assert.match(setup.linkUrl, /^https:\/\/t\.me\/Demo_Bot\?start=[A-Za-z0-9_-]{32}$/);
  assert.equal(Date.parse(setup.linkExpiresAt), x.time + 600000);
  assert.deepEqual(x.calls.map(c => c.method), ['getMe', 'getWebhookInfo']);
  assert.equal(JSON.stringify(x.service), '{}');
  assert.ok(!JSON.stringify(setup).includes(token));
  if (process.platform !== 'win32') assert.equal((await stat(x.file)).mode & 0o777, 0o600);
  x.webhook = 'https://another-service.example.org/' + token;
  await assert.rejects(x.service.configure(otherToken), /webhook/);
  x.errors.getMe = () => apiError(401);
  await assert.rejects(x.service.configure(otherToken), error => /BotFather/.test(error.message) && !error.message.includes(token));
  x.errors.getMe = () => { throw new Error('https://api.telegram.org/bot' + otherToken); };
  await assert.rejects(x.service.configure(otherToken), error => !String(error).includes(otherToken));
  assert.deepEqual(x.service.status(), setup);
  assert.ok(!x.calls.some(c => c.method === 'deleteWebhook'));
  assert.equal(x.feedCalls, 0);
});

test('Telegram uses only an unexpired one-time private start link and accepts commands from its bound sender', async t => {
  const x = await fixture(t);
  const first = await x.service.configure(token);
  const start = '/start ' + code(first);
  const impersonation = message(4, start);
  impersonation.message.from.id++;
  x.updates = [message(1, '/start'), message(2, start, 123, 'group'), message(3, '/start ' + 'a'.repeat(32)), impersonation,
    { ...message(5, start), message: { ...message(5, start).message, forward_origin: {} } }];
  assert.equal((await x.service.tick()).linked, false);
  x.updates.push(message(6, start));
  assert.equal((await x.tick(600000)).linkUrl, '');
  assert.equal(x.messages.length, 0);
  const refreshed = await x.service.relink();
  assert.notEqual(refreshed.linkUrl, first.linkUrl);
  const payload = '/start ' + code(refreshed);
  x.updates.push(message(7, payload), message(8, payload, 111));
  const linked = await x.tick(1000);
  assert.equal(linked.linked, true);
  assert.equal(linked.linkUrl, '');
  assert.equal(linked.linkExpiresAt, null);
  assert.equal(x.messages.length, 1);
  assert.match(x.messages[0].text, /Tổng hợp/);
  assert.ok(!(await readFile(x.file, 'utf8')).includes(code(refreshed)));
  assert.ok(!JSON.stringify(linked).includes('987654321'));
  x.updates.push(message(9, '/status', 111), message(10, payload, 111), message(11, '/status@different_bot'));
  await x.tick(1200);
  assert.equal(x.messages.length, 1);
  x.feed.summary = ['Một', 'Hai'];
  x.updates.push(message(12, '/status@Demo_Bot'));
  await x.tick(1200);
  await x.tick(1200);
  assert.deepEqual(x.messages.slice(1).map(m => m.text), ['Một', 'Hai']);
  x.updates.push(message(13, '/help'));
  await x.tick(1200);
  assert.match(x.messages[3].text, /\/status/);
  assert.ok(x.messages.every(m => m.chat_id === 987654321));
  assert.equal((await x.service.relink()).linked, false);
  await assert.rejects(x.service.test(), /liên kết/);
  x.updates.push(message(14, '/status'), message(15, payload));
  await x.tick(1200);
  assert.equal(x.service.status().linked, false);
});

test('Telegram backoff, pacing, pause, restart and deduplication retain delivery ids but no raw plan details', async t => {
  const x = await fixture(t);
  await x.link();
  x.feed.notifications = [{ id: 'sensitive@demo.org', text: 'RAWDATA' }, { id: 'new-state', text: 'Cập nhật' }];
  await x.tick(500);
  assert.equal(x.messages.length, 1);
  x.errors.sendMessage = () => apiError(429, 20);
  const limited = await x.tick(600);
  assert.match(limited.error, /giới hạn/);
  assert.ok(!limited.error.includes(token));
  const count = x.calls.length;
  delete x.errors.sendMessage;
  await x.tick(19999);
  assert.equal(x.calls.length, count);
  x.time++;
  await Promise.all([x.service.tick(), x.service.tick()]);
  assert.equal(x.service.status().error, '');
  assert.equal(x.messages.length, 2);
  assert.equal(x.messages[1].text, 'RAWDATA');
  assert.doesNotMatch(await readFile(x.file, 'utf8'), /sensitive|RAWDATA/);
  await x.service.setEnabled(false);
  const calls = x.calls.length;
  await x.tick(5000);
  await assert.rejects(x.service.test(), /bật lại/);
  assert.equal(x.calls.length, calls);
  await x.service.close();
  await x.load();
  assert.equal(x.service.status().enabled, false);
  assert.equal(x.service.status().linked, true);
  await x.service.setEnabled(true);
  await x.service.tick();
  assert.equal(x.messages[2].text, 'Cập nhật');
  assert.equal(x.calls.filter(c => c.method === 'getUpdates').at(-1).input.offset, 2);
  await x.tick(1100);
  assert.equal(x.messages.length, 3);
  await x.service.test();
  assert.match(x.messages[3].text, /Gmail Center/);
  assert.equal((await x.service.configure(token)).linked, true);
  assert.equal((await x.service.configure(otherToken)).linked, false);
  assert.equal((await x.service.disconnect()).configured, false);
  await assert.rejects(readFile(x.file), { code: 'ENOENT' });
  await x.service.close();
  await x.load();
  assert.equal(x.service.status().configured, false);
});

test('Telegram long poll is aborted on shutdown without sending a real request or leaking a secret', async t => {
  const x = await fixture(t);
  await x.service.configure(token);
  let started;
  const poll = new Promise(resolve => { started = resolve; });
  x.errors.getUpdates = ({ signal }) => new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => reject(new Error(token)), { once: true });
    started();
  });
  x.service.start();
  const timer = setTimeout(() => {}, 2000);
  try {
    await poll;
    await x.service.close();
  } finally { clearTimeout(timer); }
  assert.equal(x.messages.length, 0);
  assert.ok(!JSON.stringify(x.service.status()).includes(token));
});

test('a rate-limited test message also prevents immediate automatic sends', async t => {
  const x = await fixture(t);
  await x.link();
  x.time += 1500;
  x.errors.sendMessage = () => apiError(429, 8);
  await assert.rejects(x.service.test(), /giới hạn/);
  delete x.errors.sendMessage;
  x.feed.notifications = [{ id: 'test-id', text: 'Đến hạn' }];
  await x.tick(7999);
  assert.equal(x.messages.length, 1);
  await x.tick(1);
  assert.equal(x.messages.at(-1).text, 'Đến hạn');
  assert.equal(x.service.status().error, '');
});

test('invalid Telegram file leaves the main service available and fails closed', async t => {
  const x = await fixture(t);
  await x.service.close();
  await writeFile(x.file, JSON.stringify({ token, username: 'Broken_Bot', chatId: -56 }));
  await x.load();
  await x.service.tick();
  assert.equal(x.service.status().configured, false);
  assert.match(x.service.status().error, /cấu hình/);
  assert.equal(x.calls.length, 0);
});

function controlMock() {
  const member = { id: 'm1', memberEmail: 'kid@example.com', managerEmail: 'owner@example.com', connectorId: 'c1',
    previousExpiresAt: null, lastSeenAt: '2027-11-01T00:00:00.000Z', canRemove: true };
  const c = {
    removed: [], invited: [], jobs: new Map(),
    view: { owners: [
      { id: 'a1', email: 'owner@example.com', profile: 'Work', free: 2, issue: '', canInvite: true, members: [member] },
      { id: 'a2', email: 'second@example.com', profile: 'Home', free: 1, issue: '', canInvite: true, members: [] },
    ], jobs: [] },
  };
  Object.assign(c, {
    state: async () => c.view,
    removeNow: async input => { c.removed.push(input); c.jobs.set('j1', { finished: false, status: 'running', message: 'Đang chạy' }); return { jobId: 'j1' }; },
    invite: async input => { c.invited.push(input); c.jobs.set('j2', { finished: false, status: 'running' }); return { jobId: 'j2' }; },
    job: async id => c.jobs.get(id) || null,
  });
  return c;
}
const press = (update_id, data, id = 987654321) => ({ update_id, callback_query: { id: 'q' + update_id, from: { id }, message: { chat: { id } }, data } });
const buttons = message => message.reply_markup.inline_keyboard.flat().map(button => button.callback_data);

test('Telegram /kick asks for confirmation, sends the exact membership once and reports the finished job', async t => {
  const control = controlMock();
  const x = await fixture(t, { control });
  await x.link();
  x.updates.push(message(20, '/kick KID@example.com'));
  await x.tick(1200);
  const prompt = x.messages.at(-1);
  assert.match(prompt.text, /Gỡ kid@example\.com khỏi nhóm của owner@example\.com/);
  const [confirm, cancel] = buttons(prompt);
  assert.match(confirm, /^c:/);
  // A stranger pressing the button is ignored; a forged nonce is rejected.
  x.updates.push(press(21, confirm, 111), press(22, 'c:forged-nonce-value'));
  await x.tick(1200);
  assert.match(x.messages.at(-1).text, /không còn hiệu lực/);
  assert.equal(control.removed.length, 0);
  x.updates.push(press(23, confirm));
  await x.tick(1200);
  assert.deepEqual(control.removed, [{ id: 'm1', memberEmail: 'kid@example.com', managerEmail: 'owner@example.com', connectorId: 'c1',
    previousExpiresAt: null, lastSeenAt: '2027-11-01T00:00:00.000Z', confirm: true }]);
  assert.ok(x.calls.some(call => call.method === 'answerCallbackQuery'));
  x.updates.push(press(24, confirm), press(25, cancel));
  await x.tick(1200);
  await x.tick(1200);
  assert.equal(control.removed.length, 1);
  control.jobs.set('j1', { finished: true, status: 'done', message: 'Đã xác minh thành viên đã rời nhóm.' });
  await x.tick(11000);
  assert.match(x.messages.at(-1).text, /✅ Gỡ kid@example\.com \(owner@example\.com\): Đã xác minh/);
  await x.tick(11000);
  assert.equal(x.messages.filter(m => m.text.startsWith('✅ Gỡ')).length, 1);
});

test('Telegram /invite lets the bound user pick a group; expired buttons and bad input do nothing', async t => {
  const control = controlMock();
  const x = await fixture(t, { control });
  await x.link();
  x.updates.push(message(30, '/invite not-an-email'), message(31, '/invite new@example.org'));
  await x.tick(1200);
  assert.match(x.messages.at(-1).text, /Cú pháp/);
  await x.tick(1200);
  const pick = x.messages.at(-1);
  assert.match(pick.text, /chọn nhóm/);
  const choices = buttons(pick);
  assert.equal(choices.length, 3);
  x.updates.push(press(32, choices[1]));
  await x.tick(1200);
  const [confirm] = buttons(x.messages.at(-1));
  assert.match(x.messages.at(-1).text, /Mời new@example\.org vào nhóm của second@example\.com/);
  x.updates.push(press(33, confirm));
  await x.tick(5 * 60_000 + 1000);
  assert.match(x.messages.at(-1).text, /hết hạn/);
  assert.equal(control.invited.length, 0);
  x.updates.push(message(34, '/invite new@example.org'));
  await x.tick(1200);
  x.updates.push(press(35, buttons(x.messages.at(-1))[0]));
  await x.tick(1200);
  x.updates.push(press(36, buttons(x.messages.at(-1))[0]));
  await x.tick(1200);
  assert.deepEqual(control.invited, [{ id: 'a1', memberEmail: 'new@example.org', confirm: true }]);
  x.updates.push(message(37, '/family'));
  await x.tick(1200);
  assert.match(x.messages.at(-1).text, /owner@example\.com · Work · còn 2 chỗ\n  • kid@example\.com/);
});
