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
const newLink = now => ({
  chatId: null, code: randomBytes(24).toString('base64url'), expires: now + LINK_MS,
  reply: null, lastSent: null, sent: {},
});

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

  constructor({ directory, getFeed, fetchImpl = globalThis.fetch, now = () => new Date() }) {
    this.#file = path.join(directory, 'telegram-private.json');
    this.#getFeed = getFeed;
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

  async #send(text, changes = {}) {
    const c = this.#config;
    await this.#request('sendMessage', { chat_id: c.chatId, text, link_preview_options: { is_disabled: true } });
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
    const updates = await this.#request('getUpdates', { offset, timeout: 2, limit: 100, allowed_updates: ['message'] });
    if (!Array.isArray(updates)) throw new BotError('Telegram trả về dữ liệu không hợp lệ.');
    const next = { ...c, offset };
    for (const { update_id: id, message: m } of updates) {
      if (!Number.isSafeInteger(id) || id < next.offset) continue;
      next.offset = id + 1;
      next.updatedAt = +this.#now();
      if (m?.chat?.type !== 'private' || !positiveId(m.chat.id) || m.from?.id !== m.chat.id || m.from.is_bot
        || m.forward_origin || m.via_bot || typeof m.text !== 'string') continue;
      const command = /^\/(start|status|help)(?:@(\w+))?(?:\s+([A-Za-z0-9_-]{32}))?$/i.exec(m.text.trim());
      if (!command || command[2] && command[2].toLowerCase() !== c.username.toLowerCase()) continue;
      const verb = command[1].toLowerCase();
      if (!next.chatId) {
        if (verb !== 'start' || !command[3] || next.expires <= +this.#now()
          || !timingSafeEqual(Buffer.from(command[3]), Buffer.from(next.code))) continue;
        next.chatId = m.chat.id;
        next.code = null;
        next.expires = null;
        next.reply = { type: 'welcome', page: 0 };
      } else if (m.chat.id === next.chatId && !command[3] && !next.reply) {
        // Coalesce repeated commands instead of allowing an unbounded queue.
        next.reply = { type: verb === 'help' ? 'help' : 'status', page: 0 };
      }
    }
    // Persist the binding and offset before confirming updates in another poll.
    if (next.offset !== c.offset || next.reply !== c.reply) await this.#save(next);
  }

  async #deliver() {
    const c = this.#config;
    if (!c.chatId || (c.lastSent !== null && c.lastSent + 1000 > +this.#now())) return;
    if (c.reply?.type === 'help') {
      return this.#send('Gửi /status để xem tình trạng gói và các mốc ngày. Đổi cài đặt thông báo trong Gmail Center.', { reply: null });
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
        await this.#deliver();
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
