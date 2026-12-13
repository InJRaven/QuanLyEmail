import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { LABELS, PRODUCT_LABELS, MILESTONE_LABELS, maskEmailAddresses } from '../extension/lib/domain.js';

const DAY = 86400000;
const digest = text => createHash('sha256').update(text).digest('hex');
const shortDate = date => date.split('-').reverse().join('/');
const sources = { google: 'Google', manual: 'Nhập tay Family', import: 'Sổ quản lý' };
const statusText = row => row.source === 'manual' ? 'Theo dõi riêng'
  : row.status === 'none' ? 'Không còn ghi nhận gói' : LABELS.subscriptionStatus[row.status];
const hasReminder = row => row.date && row.status !== 'expired' && row.status !== 'none';
const vietnamTime = now => new Date(+now + 7 * 3600000);
const dayDiff = (day, date) => date ? (Date.parse(date) - Date.parse(day)) / DAY : Infinity;
const distance = n => n > 0 ? 'còn ' + n + ' ngày' : n === 0 ? 'hôm nay' : 'đã qua ' + (-n) + ' ngày';

function describe(row, day) {
  const deadline = row.date
    ? MILESTONE_LABELS[row.kind] + ' ' + shortDate(row.date) + ' · ' + distance(dayDiff(day, row.date))
    : 'Chưa có ngày';
  return PRODUCT_LABELS[row.product] + ' · ' + maskEmailAddresses(row.owner) + '\n'
    + statusText(row) + ' · ' + sources[row.source] + (row.stale ? ' · Cần đồng bộ lại' : '') + '\n' + deadline;
}

function summaryPages(rows, day, hubStatus) {
  const due = rows.filter(row => hasReminder(row) && dayDiff(day, row.date) >= 0 && dayDiff(day, row.date) <= 7).length;
  let page = 'Gmail Center · ' + shortDate(day) + ' (VN)\n' + rows.length + ' mục · ' + due + ' đến mốc trong 7 ngày';
  if (hubStatus === 'error') page += '\nChưa đọc được dữ liệu Family. Kiểm tra lại trung tâm.';
  if (!rows.length) return [page + '\nChưa có gói để theo dõi.'];
  const pages = [];
  for (const row of rows) {
    const line = describe(row, day);
    if (page.length + line.length > 3350) {
      pages.push(page);
      page = 'Gmail Center · tiếp theo';
    }
    page += '\n\n' + line;
  }
  pages.push(page);
  return pages;
}

// A late startup catches up at the nearest threshold, never at all missed
// thresholds. An elapsed renewal/payment does not establish loss of access.
export function reminderBucket(days) {
  if (days > 7) return null;
  if (days < 0) return 'past';
  return days > 3 ? 7 : days > 1 ? 3 : days;
}

// Keep only anonymous fingerprints and an event id. Repeated reads with a
// different checkedAt must not generate fresh change notifications.
export class SubscriptionAlerts {
  constructor(directory) {
    this.file = path.join(directory, 'subscription-events.json');
    this.previous = null;
  }

  async initialize() {
    await mkdir(path.dirname(this.file), { recursive: true });
    try {
      const data = JSON.parse(await readFile(this.file, 'utf8'));
      if (data?.version !== 1 || !data.entries || typeof data.entries !== 'object' || Array.isArray(data.entries)) throw new Error();
      this.previous = data.entries;
    } catch (error) {
      if (error.code !== 'ENOENT') throw new Error('Không đọc được lịch sử nhắc gói trong subscription-events.json.');
    }
    return this;
  }

  async save(entries) {
    const tmp = this.file + '.' + randomUUID() + '.tmp';
    try {
      await writeFile(tmp, JSON.stringify({ version: 1, entries }), { mode: 0o600, flag: 'wx' });
      await rename(tmp, this.file);
      this.previous = entries;
    } catch {
      await unlink(tmp).catch(() => {});
      throw new Error('Không lưu được lịch sử nhắc gói.');
    }
  }

  async feed({ records, hubStatus }, now = new Date()) {
    const local = vietnamTime(now);
    const day = local.toISOString().slice(0, 10);
    const rows = [...records].sort((a, b) => {
      const priority = row => {
        const diff = dayDiff(day, row.date);
        return diff < 0 ? 8 - diff : diff > 7 ? 100000 + diff : diff;
      };
      return priority(a) - priority(b) || a.id.localeCompare(b.id);
    });
    const entries = {};
    const notifications = [];
    const reminders = new Map();
    for (const row of rows) {
      const key = digest(row.id);
      const old = this.previous?.[key];
      const value = digest([row.owner, row.product, row.status, row.kind, row.date].join('|'));
      const change = old && old.value !== value;
      const entry = change ? { value, event: randomUUID(), changed: +now } : old || { value };
      entries[key] = entry;
      if (entry.event && +now - entry.changed < DAY) {
        notifications.push({ id: entry.event, text: '🔔 Gói đã thay đổi\n' + describe(row, day) });
      }
      if (local.getUTCHours() < 8 || !hasReminder(row)) continue;
      const bucket = reminderBucket(dayDiff(day, row.date));
      if (bucket === null) continue;
      // Same owner/date imported from a second source only needs one reminder.
      const id = digest([row.owner, row.product, row.kind, row.date, bucket].join('|'));
      if (reminders.has(id) && !reminders.get(id).stale) continue;
      const title = bucket === 'past' ? '📌 Mốc đã qua · hãy kiểm tra lại' : '⏰ Nhắc lịch gói đăng ký';
      reminders.set(id, { id, text: title + '\n' + describe(row, day), stale: row.stale });
    }
    // Do not forget known owner records during a failed read of the hub file.
    if (hubStatus !== 'connected') {
      for (const [key, old] of Object.entries(this.previous || {})) if (old.family) entries[key] ??= old;
    }
    for (const row of rows) if (row.source !== 'import') entries[digest(row.id)].family = true;
    if (JSON.stringify(entries) !== JSON.stringify(this.previous)) await this.save(entries);
    return { notifications: [...notifications, ...reminders.values()], summary: summaryPages(rows, day, hubStatus) };
  }
}
