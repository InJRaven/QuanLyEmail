import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';

const TOKEN = /^\d{1,16}:[A-Za-z0-9_-]{20,128}$/;
const USERNAME = /^[A-Za-z0-9_]{3,64}$/;
const LINK_MS = 10 * 60_000;
const DAY = 86_400_000;
const hash = value => createHash('sha256').update(value).digest('hex');
const positiveId = n => Number.isSafeInteger(n) && n > 0;
const validTime = n => Number.isSafeInteger(n) && n >= 0 && Number.isFinite(new Date(n).getTime());
const validBot = data => typeof data?.token === 'string' && TOKEN.test(data.token)
  && typeof data.username === 'string' && USERNAME.test(data.username);
const EMAIL = /^[a-z0-9._%+-]{1,64}@[a-z0-9.-]{1,190}\.[a-z]{2,}$/;
const ACTION_MS = 5 * 60_000;
const HELP = 'Lệnh:\n/status — tình trạng gói và mốc ngày\n/family — chủ nhóm, chỗ trống, thành viên\n/kick email — gỡ thành viên ngay (có nút xác nhận)\n/invite email — mời thành viên (có nút xác nhận)\n\nĐổi cài đặt thông báo trong Gmail Center.';
const kindLabel = kind => kind === 'remove' ? 'Gỡ' : 'Mời';
const newLink = now => ({
  chatId: null, code: randomBytes(24).toString('base64url'), expires: now + LINK_MS,
  reply: null, lastSent: null, sent: {}, tasks: [], pending: null, tracking: [],
});

function familyText(view) {
  if (!view.owners.length) return 'Chưa có chủ nhóm Family nào đã đồng bộ.';
  const text = view.owners.map(o => {
    const slots = o.free === null ? 'chưa rõ chỗ' : `còn ${Math.max(0, o.free)} chỗ`;
    const members = o.members.map(m => '  • ' + m.memberEmail).join('\n') || '  (chưa có thành viên đã xác minh)';
    return `👥 ${o.email}${o.profile ? ' · ' + o.profile : ''} · ${slots}${o.issue ? ' · ' + o.issue : ''}\n${members}`;
  }).join('\n\n');
  return text.length > 3900 ? text.slice(0, 3900) + '\n…' : text;
}

class BotError extends Error {
  constructor(message, delay = 0) { super(message); this.delay = delay; }
}

// The Telegram service owns its own file. Neither the connector state nor the
// import/export layer receives the bot token, chat id or delivery ledger.
export class TelegramService {
  #file;
  #getFeed;
  #fetch;
  #now;
  #config = null;
  #error = '';
  #retryAt = 0;
  #failures = 0;
  #queue = Promise.resolve();
  #running = false;
  #timer;
  #stop = new AbortController();
  #control;
  #trackedAt = 0;

  // control: optional { state(), invite(input), removeNow(input), job(id) } for
  // /family, /kick and /invite. Every action still passes the center's checks.
  constructor({ directory, getFeed, control = null, fetchImpl = globalThis.fetch, now = () => new Date() }) {
    this.#file = path.join(directory, 'telegram-private.json');
    this.#getFeed = getFeed;
    this.#control = control;
    this.#fetch = fetchImpl;
    this.#now = now;
  }

  async initialize() {
    try {
      await mkdir(path.dirname(this.#file), { recursive: true });
      const config = JSON.parse(await readFile(this.#file, 'utf8'));
      if (!validBot(config) || typeof config.enabled !== 'boolean'
        || !Number.isSafeInteger(config.offset) || config.offset < 0
        || !config.sent || typeof config.sent !== 'object' || Array.isArray(config.sent)
        || (config.lastSent !== null && !validTime(config.lastSent))
        || (config.chatId === null ? typeof config.code !== 'string' || !/^[a-zA-Z0-9_-]{32}$/.test(config.code) || !validTime(config.expires)
          : !positiveId(config.chatId) || config.code !== null || config.expires !== null)) throw new Error();
      this.#config = config;
    } catch (error) {
      if (error.code !== 'ENOENT') this.#error = 'Không đọc được cấu hình Telegram. Kiểm tra tệp riêng hoặc kết nối lại bot.';
    }
    return this;
  }

  status() {
    const c = this.#config;
    const canLink = c && !c.chatId && c.expires > +this.#now();
    return {
      configured: Boolean(c), username: c?.username || '', linked: Boolean(c?.chatId),
      linkUrl: canLink ? 'https://t.me/' + c.username + '?start=' + c.code : '',
      linkExpiresAt: c?.expires ? new Date(c.expires).toISOString() : null,
      enabled: Boolean(c?.enabled), lastSentAt: c?.lastSent ? new Date(c.lastSent).toISOString() : null,
      error: this.#error,
    };
  }

  async #save(next) {
    const temp = this.#file + '.' + randomBytes(8).toString('hex') + '.tmp';
    try {
      if (next) {
        await writeFile(temp, JSON.stringify(next), { mode: 0o600, flag: 'wx' });
        await rename(temp, this.#file);
      } else {
        await unlink(this.#file).catch(error => { if (error.code !== 'ENOENT') throw error; });
      }
      this.#config = next;
    } catch {
      await unlink(temp).catch(() => {});
      throw new BotError('Không lưu được cấu hình Telegram. Hãy kiểm tra quyền ghi thư mục dữ liệu.');
    }
  }

  async #request(method, body, token = this.#config.token) {
    // Do not pass network exceptions, response descriptions or URLs to the UI.
    let response, data;
    try {
      response = await this.#fetch('https://api.telegram.org/bot' + token + '/' + method, {
        method: 'POST', redirect: 'error', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
        signal: AbortSignal.any([this.#stop.signal, AbortSignal.timeout(12_000)]),
      });
      data = await response.json();
    } catch {
      throw new BotError('Không kết nối được với Telegram. Kiểm tra kết nối mạng.');
    }
    if (response.ok && data?.ok === true && data.result != null) return data.result;
    switch (data?.error_code || response.status) {
      case 401: case 404: throw new BotError('Telegram không chấp nhận token. Kiểm tra token trong BotFather.', 300_000);
      case 403: throw new BotError('Telegram từ chối gửi tin. Hãy kiểm tra xem bạn có chặn bot không.', 300_000);
      case 409: throw new BotError('Bot đang được dịch vụ khác sử dụng. Hãy dùng bot riêng cho Gmail Center.', 60_000);
      case 429: {
        const seconds = data?.parameters?.retry_after;
        throw new BotError('Telegram đang giới hạn tốc độ. Trung tâm sẽ thử lại sau.', positiveId(seconds) ? seconds * 1000 : 60_000);
      }
      default: throw new BotError('Telegram chưa xử lý được yêu cầu. Hãy thử lại sau.');
    }
  }

  #run(action) {
    const result = this.#queue.then(async () => {
      if (this.#stop.signal.aborted) throw new BotError('Dịch vụ Telegram đã dừng.');
      await action();
      return this.status();
    });
    this.#queue = result.catch(() => {});
    return result;
  }

  #reset() {
    this.#failures = 0;
    this.#retryAt = 0;
    this.#error = '';
  }

  #backoff(error) {
    this.#error = error instanceof BotError ? error.message : 'Không đọc được thông báo. Trung tâm sẽ thử lại sau.';
    this.#failures = Math.min(this.#failures + 1, 7);
    this.#retryAt = +this.#now() + (error?.delay || Math.min(300_000, 2500 * 2 ** this.#failures));
  }

  configure(value) {
    return this.#run(async () => {
      const token = typeof value === 'string' ? value.trim() : '';
      if (!TOKEN.test(token)) throw new BotError('Token không đúng định dạng. Hãy sao chép token từ BotFather.');
      const bot = await this.#request('getMe', {}, token);
      if (!bot.is_bot || !validBot({ token, username: bot.username })) throw new BotError('Không xác nhận được tên bot Telegram.');
      const hook = await this.#request('getWebhookInfo', {}, token);
      if (hook.url !== '') throw new BotError('Bot đã dùng webhook của dịch vụ khác. Hãy tạo bot riêng cho Gmail Center.');
      const old = this.#config;
      const next = old?.token === token && old.chatId
        ? { ...old, username: bot.username }
        : { token, username: bot.username, enabled: true, offset: 0, ...newLink(+this.#now()) };
      await this.#save(next);
      this.#reset();
      this.#schedule();
    });
  }

  relink() {
    return this.#run(async () => {
      if (!this.#config) throw new BotError('Bạn cần lưu token trước.');
      await this.#save({ ...this.#config, enabled: true, ...newLink(+this.#now()) });
      this.#reset();
      this.#schedule();
    });
  }

  setEnabled(enabled) {
    return this.#run(async () => {
      if (!this.#config || typeof enabled !== 'boolean') throw new BotError('Không thể đổi trạng thái bot.');
      await this.#save({ ...this.#config, enabled });
      this.#schedule();
    });
  }

  disconnect() {
    return this.#run(async () => {
      await this.#save(null);
      this.#reset();
      this.#schedule();
    });
  }

  async #send(text, changes = {}, buttons = null) {
    const c = this.#config;
    await this.#request('sendMessage', { chat_id: c.chatId, text, link_preview_options: { is_disabled: true },
      ...(buttons ? { reply_markup: { inline_keyboard: buttons } } : {}) });
    await this.#save({ ...c, ...changes, lastSent: +this.#now() });
  }

  test() {
    return this.#run(async () => {
      if (!this.#config?.chatId) throw new BotError('Mở liên kết ghép Telegram và bấm Bắt đầu trước.');
      if (!this.#config.enabled) throw new BotError('Hãy bật lại bot trước khi gửi thử.');
      if (this.#retryAt > +this.#now() || this.#config.lastSent > +this.#now() - 1000) {
        throw new BotError('Bot đang chờ lượt gửi. Vui lòng thử lại sau.');
      }
      try {
        await this.#send('✅ Gmail Center đã kết nối. Gửi /status để xem tình trạng các gói đăng ký.');
      } catch (error) {
        this.#backoff(error);
        throw new BotError(this.#error);
      }
      this.#reset();
    });
  }

  async #readCommands() {
    const c = this.#config;
    // After a week without updates, Telegram can choose a new random id.
    const offset = +this.#now() - c.updatedAt >= 7 * DAY ? 0 : c.offset;
    const updates = await this.#request('getUpdates', { offset, timeout: 2, limit: 100,
      allowed_updates: this.#control ? ['message', 'callback_query'] : ['message'] });
    if (!Array.isArray(updates)) throw new BotError('Telegram trả về dữ liệu không hợp lệ.');
    const next = { ...c, offset, tasks: [...(c.tasks || [])] };
    for (const { update_id: id, message: m, callback_query: q } of updates) {
      if (!Number.isSafeInteger(id) || id < next.offset) continue;
      next.offset = id + 1;
      next.updatedAt = +this.#now();
      if (q) {
        // Button presses count only from the linked private chat.
        if (this.#control && next.chatId && q.from?.id === next.chatId && q.message?.chat?.id === next.chatId
          && typeof q.data === 'string' && q.data.length <= 64 && next.tasks.length < 5) next.tasks.push({ type: 'callback', id: String(q.id), data: q.data });
        continue;
      }
      if (m?.chat?.type !== 'private' || !positiveId(m.chat.id) || m.from?.id !== m.chat.id || m.from.is_bot
        || m.forward_origin || m.via_bot || typeof m.text !== 'string') continue;
      const command = /^\/(start|status|help|family|kick|invite)(?:@(\w+))?(?:\s+(\S{1,254}))?$/i.exec(m.text.trim());
      if (!command || command[2] && command[2].toLowerCase() !== c.username.toLowerCase()) continue;
      const verb = command[1].toLowerCase();
      const argument = command[3];
      if (!next.chatId) {
        if (verb !== 'start' || !/^[A-Za-z0-9_-]{32}$/.test(argument || '') || next.expires <= +this.#now()
          || !timingSafeEqual(Buffer.from(argument), Buffer.from(next.code))) continue;
        next.chatId = m.chat.id;
        next.code = null;
        next.expires = null;
        next.reply = { type: 'welcome', page: 0 };
      } else if (m.chat.id !== next.chatId) {
        continue;
      } else if (['family', 'kick', 'invite'].includes(verb)) {
        if (next.tasks.length < 5) next.tasks.push({ type: 'command', verb, argument: argument || '' });
      } else if (!argument && !next.reply) {
        // Coalesce repeated commands instead of allowing an unbounded queue.
        next.reply = { type: verb === 'help' ? 'help' : 'status', page: 0 };
      }
    }
    // Persist the binding and offset before confirming updates in another poll.
    if (next.offset !== c.offset || next.reply !== c.reply || next.tasks.length !== (c.tasks || []).length) await this.#save(next);
  }

  // One interactive command or button press per tick. Pending choices live in
  // the private config with a single-use nonce and a 5-minute limit.
  async #interact() {
    const c = this.#config;
    const [task, ...rest] = c.tasks || [];
    if (!task || !c.chatId || (c.lastSent !== null && c.lastSent + 1000 > +this.#now())) return;
    const done = { tasks: rest };
    if (!this.#control) return this.#send('Lệnh điều khiển cần Gmail Center đang chạy cùng web.', done);
    if (task.type === 'callback') {
      await this.#request('answerCallbackQuery', { callback_query_id: task.id }).catch(() => {});
      const [verb, nonce, index] = task.data.split(':');
      const pending = c.pending;
      if (!pending || !nonce || pending.nonce.length !== nonce.length || !timingSafeEqual(Buffer.from(pending.nonce), Buffer.from(nonce))) {
        return this.#send('Nút này không còn hiệu lực. Gửi lại lệnh.', done);
      }
      if (pending.expires <= +this.#now()) return this.#send('Yêu cầu đã hết hạn sau 5 phút. Gửi lại lệnh.', { ...done, pending: null });
      if (verb === 'x') return this.#send('Đã hủy.', { ...done, pending: null });
      if (verb === 'p' && pending.step === 'pick' && pending.options[Number(index)]) {
        return this.#confirm(pending.kind, pending.options[Number(index)], done);
      }
      if (verb !== 'c' || pending.step !== 'confirm') return this.#send('Nút này không còn hiệu lực. Gửi lại lệnh.', done);
      // Consume the nonce before acting, so a failed reply cannot replay the action.
      await this.#save({ ...c, ...done, pending: null });
      let result;
      try {
        result = pending.kind === 'remove' ? await this.#control.removeNow(pending.payload) : await this.#control.invite(pending.payload);
      } catch (error) {
        return this.#send('Không gửi được yêu cầu: ' + (error?.message || 'lỗi không rõ'), { ...done, pending: null });
      }
      const tracking = [...(c.tracking || []), { jobId: result.jobId, kind: pending.kind, member: pending.member, owner: pending.owner }].slice(-5);
      return this.#send(`Đã gửi yêu cầu ${kindLabel(pending.kind).toLowerCase()} ${pending.member}. Bot sẽ báo khi profile chủ nhóm xử lý xong.`,
        { ...done, pending: null, tracking });
    }
    let view;
    try { view = await this.#control.state(); }
    catch { return this.#send('Gmail Center chưa chạy hoặc chưa sẵn sàng. Mở trung tâm trên máy chủ rồi thử lại.', done); }
    if (task.verb === 'family') return this.#send(familyText(view), done);
    const email = task.argument.toLowerCase();
    if (!EMAIL.test(email)) return this.#send(`Cú pháp: /${task.verb} email@example.com`, done);
    if (task.verb === 'kick') {
      const found = view.owners.flatMap(o => o.members.filter(m => m.memberEmail === email).map(m => ({ o, m })));
      if (!found.length) return this.#send('Không thấy email này trong nhóm Family nào đã đồng bộ.', done);
      const ready = found.filter(({ m }) => m.canRemove);
      if (!ready.length) return this.#send('Chưa gỡ được: ' + (found[0].o.issue || 'thành viên đang có yêu cầu khác hoặc cần đồng bộ lại Family.'), done);
      const options = ready.map(({ o, m }) => ({ owner: o.email, member: email, payload: { id: m.id, memberEmail: m.memberEmail, managerEmail: m.managerEmail,
        connectorId: m.connectorId, previousExpiresAt: m.previousExpiresAt, lastSeenAt: m.lastSeenAt, confirm: true } }));
      return options.length === 1 ? this.#confirm('remove', options[0], done) : this.#pick('remove', options, done);
    }
    const owners = view.owners.filter(o => o.canInvite && !o.members.some(m => m.memberEmail === email));
    if (!owners.length) return this.#send('Không có nhóm nào đang mời được (hết chỗ, profile offline hoặc cần đồng bộ lại).', done);
    const options = owners.map(o => ({ owner: o.email, member: email, free: o.free, payload: { id: o.id, memberEmail: email, confirm: true } }));
    return options.length === 1 ? this.#confirm('invite', options[0], done) : this.#pick('invite', options, done);
  }

  #pick(kind, options, done) {
    const nonce = randomBytes(12).toString('base64url');
    const pending = { nonce, kind, step: 'pick', options: options.slice(0, 8), expires: +this.#now() + ACTION_MS };
    const buttons = pending.options.map((option, index) => [{ text: option.owner + (option.free ? ` (còn ${option.free})` : ''), callback_data: `p:${nonce}:${index}` }]);
    return this.#send(`${kindLabel(kind)} ${options[0].member}: chọn nhóm của chủ nhóm nào?`, { ...done, pending }, [...buttons, [{ text: 'Hủy', callback_data: 'x:' + nonce }]]);
  }

  #confirm(kind, option, done) {
    const nonce = randomBytes(12).toString('base64url');
    const pending = { nonce, kind, step: 'confirm', member: option.member, owner: option.owner, payload: option.payload, expires: +this.#now() + ACTION_MS };
    const text = kind === 'remove'
      ? `Gỡ ${option.member} khỏi nhóm của ${option.owner}? Thành viên mất quyền lợi chia sẻ của nhóm.`
      : `Mời ${option.member} vào nhóm của ${option.owner}? Người nhận vẫn phải tự chấp nhận.`;
    return this.#send(text + '\nNút có hiệu lực 5 phút.', { ...done, pending },
      [[{ text: kind === 'remove' ? 'Xác nhận gỡ' : 'Xác nhận mời', callback_data: 'c:' + nonce }, { text: 'Hủy', callback_data: 'x:' + nonce }]]);
  }

  // Report each tracked job once it finishes. Checked at most every 10 seconds.
  async #track() {
    const c = this.#config;
    if (!this.#control || !c.chatId || !c.tracking?.length || this.#trackedAt + 10_000 > +this.#now()
      || (c.lastSent !== null && c.lastSent + 1000 > +this.#now())) return;
    this.#trackedAt = +this.#now();
    for (const item of c.tracking) {
      let job;
      try { job = await this.#control.job(item.jobId); } catch { return; }
      const left = c.tracking.filter(other => other !== item);
      if (!job) return this.#save({ ...c, tracking: left });
      if (!job.finished) continue;
      const success = job.status === 'done';
      return this.#send(`${success ? '✅' : '⚠️'} ${kindLabel(item.kind)} ${item.member} (${item.owner}): ${job.message || job.status}`, { tracking: left });
    }
  }

  async #deliver() {
    const c = this.#config;
    if (!c.chatId || (c.lastSent !== null && c.lastSent + 1000 > +this.#now())) return;
    if (c.reply?.type === 'help') {
      return this.#send(this.#control ? HELP : 'Gửi /status để xem tình trạng gói và các mốc ngày. Đổi cài đặt thông báo trong Gmail Center.', { reply: null });
    }
    const { summary, notifications } = await this.#getFeed(this.#now());
    if (c.reply) {
      const { page, type } = c.reply;
      const welcome = type === 'welcome' ? '✅ Đã kết nối Gmail Center.\n\n' : '';
      const text = summary[page] || 'Chưa có gói nào để theo dõi.';
      const reply = page + 1 < summary.length ? { type: 'status', page: page + 1 } : null;
      return this.#send(welcome + text, { reply });
    }
    const pending = notifications.find(note => !Object.hasOwn(c.sent, hash(note.id)));
    if (!pending) return;
    // Retain active ids even when a status remains unchanged for months.
    const now = +this.#now();
    const active = new Set(notifications.map(note => hash(note.id)));
    const sent = Object.fromEntries(Object.entries(c.sent).filter(([id, at]) => active.has(id) || at > now - 90 * DAY));
    sent[hash(pending.id)] = now;
    await this.#send(pending.text, { sent });
  }

  #canPoll() {
    return this.#config?.enabled && (this.#config.chatId || this.#config.expires > +this.#now());
  }

  tick() {
    return this.#run(async () => {
      if (!this.#canPoll() || this.#retryAt > +this.#now()) return;
      try {
        await this.#readCommands();
        await this.#interact();
        await this.#deliver();
        await this.#track();
        this.#reset();
      } catch (error) {
        if (!this.#stop.signal.aborted) this.#backoff(error);
      }
    });
  }

  #schedule(delay = 0) {
    clearTimeout(this.#timer);
    if (!this.#running || !this.#canPoll()) return;
    this.#timer = setTimeout(() => {
      this.tick().finally(() => this.#schedule(1100)).catch(() => {});
    }, Math.min(300_000, Math.max(delay, this.#retryAt - +this.#now())));
    this.#timer.unref();
  }

  start() {
    if (this.#running || this.#stop.signal.aborted) return;
    this.#running = true;
    this.#schedule();
  }

  async close() {
    this.#running = false;
    clearTimeout(this.#timer);
    this.#stop.abort();
    await this.#queue;
  }
}
