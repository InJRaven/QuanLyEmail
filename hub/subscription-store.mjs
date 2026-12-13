import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { isRecordMetadata, parseSubscriptionImport, subscriptionFields, subscriptionKey } from './subscription-import.mjs';

export { exportSubscriptionsCsv } from './subscription-import.mjs';

const conflict = message => Object.assign(new Error(message), { status: 409 });
const sameValues = (a, b) => a.status === b.status && a.date === b.date && a.kind === b.kind;

function record(data, previous) {
  // Edits can occur in the same millisecond or after a local clock change.
  const next = previous ? Math.max(Date.now(), Date.parse(previous.updatedAt) + 1) : Date.now();
  return { id: previous?.id || randomUUID(), ...data, updatedAt: new Date(next).toISOString() };
}

function checkRevision(records, id, previousUpdatedAt) {
  const row = records.find(item => item.id === id);
  if (!row || row.updatedAt !== previousUpdatedAt) throw conflict('Gói đã thay đổi hoặc đã bị xóa. Hãy tải lại danh sách.');
  return row;
}

function loadRecords(text) {
  const data = JSON.parse(text);
  if (data?.version !== 1 || !Array.isArray(data.records) || Object.keys(data).length !== 2) throw new Error();
  const keys = new Set(), ids = new Set();
  for (const item of data.records) {
    const canonical = subscriptionFields(item);
    const key = subscriptionKey(canonical);
    if (keys.has(key) || ids.has(item.id) || !isRecordMetadata(item) || Object.keys(item).length !== 7
      || Object.keys(canonical).some(field => canonical[field] !== item[field])) throw new Error();
    keys.add(key); ids.add(item.id);
  }
  return data.records;
}

// This is an independent dataset. Synced Google accounts, credentials and
// member schedules are neither consumed nor written by this repository.
export class SubscriptionStore {
  #records;
  #queue = Promise.resolve();

  constructor(directory) {
    this.file = path.join(directory, 'subscriptions.json');
  }

  async initialize() {
    await mkdir(path.dirname(this.file), { recursive: true });
    try { this.#records = loadRecords(await readFile(this.file, 'utf8')); }
    catch (error) {
      if (error.code !== 'ENOENT') throw new Error('Không đọc được subscriptions.json. Giữ nguyên tệp để kiểm tra.');
      this.#records = [];
    }
    return this;
  }

  list() { return this.#records.map(item => ({ ...item })); }

  #write(operation) {
    const task = this.#queue.then(async () => {
      const { records, result } = operation(this.#records);
      if (records === this.#records) return result;
      const temp = this.file + '.' + randomUUID() + '.tmp';
      try {
        await writeFile(temp, JSON.stringify({ version: 1, records }, null, 2), { flag: 'wx', mode: 0o600 });
        await rename(temp, this.file);
      } catch {
        await unlink(temp).catch(() => {});
        throw new Error('Không lưu được subscriptions.json. Dữ liệu trước đó vẫn được giữ nguyên.');
      }
      this.#records = records;
      return result;
    });
    this.#queue = task.catch(() => {});
    return task;
  }

  async save(input = {}) {
    const { id, previousUpdatedAt, ...fields } = input;
    if (Object.keys(fields).some(key => !['owner', 'product', 'status', 'kind', 'date'].includes(key))) {
      throw new Error('Bản ghi có trường ngoài mẫu gói đăng ký.');
    }
    const data = subscriptionFields(fields);
    return this.#write(records => {
      const previous = id != null ? checkRevision(records, id, previousUpdatedAt) : null;
      const key = subscriptionKey(data);
      if (records.some(item => item !== previous && subscriptionKey(item) === key)) {
        throw conflict('Email này đã có gói đó. Hãy sửa bản ghi hiện có.');
      }
      if (previous && subscriptionKey(previous) === key && sameValues(previous, data)) return { records, result: { ...previous } };
      const next = record(data, previous);
      return { records: previous ? records.map(item => item === previous ? next : item) : [...records, next], result: { ...next } };
    });
  }

  async remove({ id, previousUpdatedAt } = {}) {
    return this.#write(records => {
      const previous = checkRevision(records, id, previousUpdatedAt);
      return { records: records.filter(item => item !== previous), result: { removed: true, id } };
    });
  }

  preview({ format, content } = {}) {
    const { rows, errors } = parseSubscriptionImport({ format, content });
    const current = new Map(this.#records.map(row => [subscriptionKey(row), row]));
    let added = 0, updated = 0, unchanged = 0;
    for (const row of rows) {
      const previous = current.get(subscriptionKey(row));
      if (!previous) added++;
      else if (sameValues(previous, row)) unchanged++;
      else updated++;
    }
    const fingerprint = errors.length ? '' : createHash('sha256')
      .update(JSON.stringify([format, content, this.#records])).digest('hex');
    return { rows, errors, fingerprint, added, updated, unchanged };
  }

  async commit({ format, content, fingerprint } = {}) {
    return this.#write(records => {
      // Recompute while holding the writer queue. Concurrent edits or even
      // a different file with identical row counts require a new preview.
      const preview = this.preview({ format, content });
      if (preview.errors.length) throw new Error('Tệp còn lỗi. Hãy sửa tệp và xem trước lại.');
      if (fingerprint !== preview.fingerprint) throw conflict('Tệp hoặc dữ liệu đã thay đổi. Hãy xem trước lại.');
      const { added, updated, unchanged } = preview;
      const result = { added, updated, unchanged };
      if (!added && !updated) return { records, result };
      const byKey = new Map(records.map(item => [subscriptionKey(item), item]));
      for (const data of preview.rows) {
        const key = subscriptionKey(data);
        const previous = byKey.get(key);
        if (!previous || !sameValues(previous, data)) byKey.set(key, record(data, previous));
      }
      return { records: [...byKey.values()], result };
    });
  }
}
