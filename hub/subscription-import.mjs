import { LABELS, PRODUCT_LABELS, MILESTONE_LABELS, normalizeEmail, validPlanDate } from '../extension/lib/domain.js';

const fields = ['owner', 'product', 'status', 'kind', 'date'];
const aliases = new Map([
  ...fields.map(key => [key, key]), ['email', 'owner'], ['chủ nhóm', 'owner'], ['email chủ nhóm', 'owner'],
  ['gói', 'product'], ['tên gói', 'product'], ['trạng thái', 'status'], ['loại ngày', 'kind'], ['mốc', 'kind'], ['ngày', 'date'],
]);
const statuses = Object.fromEntries(Object.entries(LABELS.subscriptionStatus).filter(([key]) => key !== 'none'));
const maxRows = 1000;
const clean = value => typeof value === 'string' ? value.normalize('NFC').trim().toLowerCase() : '';
const fail = message => { throw new Error(message); };

function code(value, labels, error) {
  const name = clean(value);
  const key = Object.keys(labels).find(key => name === key || name === clean(labels[key]));
  if (!key) fail(error);
  return key;
}

export function subscriptionFields(row) {
  if (!row || typeof row !== 'object' || Array.isArray(row)) fail('Cần một bản ghi gói đăng ký.');
  const address = clean(row.owner);
  if (!address || address.length > 254 || /^[=+@-]|[\x00-\x1f\x7f]|\.\.|^\.|\.@/.test(address)) fail('Email chủ nhóm không hợp lệ.');
  const owner = normalizeEmail(address);
  const product = code(row.product, PRODUCT_LABELS, 'Gói chưa được hỗ trợ.');
  const status = code(row.status, statuses, 'Trạng thái gói không hợp lệ.');
  const blank = value => value == null || (typeof value === 'string' && !value.trim());
  if (blank(row.kind) && blank(row.date)) return { owner, product, status, kind: null, date: null };
  const kind = code(row.kind, MILESTONE_LABELS, 'Chọn loại ngày tương ứng hoặc để trống cả loại ngày và ngày.');
  const date = clean(row.date).replace(/^(\d{2})\/(\d{2})\/(\d{4})$/, '$3-$2-$1');
  if (!validPlanDate(date)) fail('Ngày phải hợp lệ trong khoảng 2000–2099, theo dạng YYYY-MM-DD hoặc DD/MM/YYYY.');
  return { owner, product, status, kind, date };
}

export const subscriptionKey = row => row.owner + ':' + row.product;

// Use a strict column whitelist. A pasted account backup, credentials or
// unrelated fields must never be echoed in a preview or saved as notes.
function headers(names) {
  const columns = names.map(name => aliases.get(clean(name)));
  if (columns.includes(undefined)) fail('Tệp có cột ngoài mẫu. Chỉ dùng owner, product, status, kind và date.');
  if (new Set(columns).size !== columns.length) fail('Tệp có tên cột trùng nhau.');
  if (!fields.every(key => columns.includes(key))) fail('Thiếu cột. Mẫu cần đủ owner, product, status, kind và date.');
  return columns;
}

export function isRecordMetadata({ id, updatedAt }) {
  return typeof id === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id)
    && typeof updatedAt === 'string' && Number.isFinite(Date.parse(updatedAt)) && new Date(updatedAt).toISOString() === updatedAt;
}

function jsonRow(entry) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) fail('Cần một đối tượng JSON cho mỗi gói.');
  // A round trip may include local metadata. Never import it as a target
  // identity or revision, even when the file comes from another installation.
  const { id, updatedAt, ...data } = entry;
  if ((id !== undefined || updatedAt !== undefined) && !isRecordMetadata(entry)) fail('Thông tin bản ghi đi kèm không hợp lệ.');
  const names = Object.keys(data);
  const columns = headers(names);
  return Object.fromEntries(columns.map((field, i) => [field, data[names[i]]]));
}

function parseJson(content, add) {
  let input;
  try { input = JSON.parse(content); } catch { fail('JSON không hợp lệ. Hãy kiểm tra dấu ngoặc và dấu phẩy.'); }
  const rows = Array.isArray(input) ? input
    : input && typeof input === 'object' && Object.keys(input).every(key => key === 'records' || (key === 'version' && input.version === 1))
      ? input.records : null;
  if (!Array.isArray(rows)) fail('JSON cần là danh sách gói hoặc đối tượng có trường records chứa danh sách gói.');
  if (rows.length > maxRows) fail('Mỗi lần nhập tối đa 1.000 gói.');
  rows.forEach((entry, i) => add(i + 1, () => jsonRow(entry)));
}

// Quoted CSV can span physical lines. Report the start line of each record,
// and avoid silently shifting fields when an enclosure is malformed.
function parseCsv(content, add) {
  const text = content.replace(/\r\n?/g, '\n');
  const separator = text.split('\n', 1)[0].includes(';') ? ';' : ',';
  let line = 1, start = 1, rows = 0;
  let columns, values = [], cell = '', quoted = false, closed = false;
  function invalid(message) { throw Object.assign(new Error(message), { line: start }); }
  for (let i = 0; i <= text.length; i++) {
    const ch = i === text.length ? '\n' : text[i];
    if (quoted) {
      if (ch !== '"') { cell += ch; if (ch === '\n') line++; }
      else if (text[i + 1] === '"') { cell += '"'; i++; }
      else { quoted = false; closed = true; }
    } else if (ch === separator || ch === '\n') {
      values.push(cell);
      if (values.length > fields.length) invalid('Dòng CSV có quá nhiều cột.');
      cell = ''; closed = false;
      if (ch !== '\n') continue;
      if (values.length > 1 || values[0].trim()) {
        if (!columns) columns = headers(values);
        else {
          if (++rows > maxRows) invalid('Mỗi lần nhập tối đa 1.000 gói.');
          add(start, () => {
            if (values.length !== columns.length) fail('Số cột của dòng không khớp với tiêu đề CSV.');
            return Object.fromEntries(columns.map((key, index) => [key, values[index]]));
          });
        }
      }
      values = []; start = ++line;
    } else if (ch === '"' && !cell && !closed) quoted = true;
    else if (ch === '"' || closed) invalid('Dấu ngoặc kép trong CSV không hợp lệ.');
    else cell += ch;
  }
  if (quoted) invalid('Thiếu dấu ngoặc kép đóng trong CSV.');
}

export function parseSubscriptionImport({ format, content } = {}) {
  const rows = [], errors = [], seen = new Map();
  const add = (line, getRow) => {
    try {
      const row = subscriptionFields(getRow());
      const key = subscriptionKey(row);
      if (seen.has(key)) fail('Email và gói trùng với dòng ' + seen.get(key) + '.');
      seen.set(key, line);
      rows.push(row);
    } catch (error) { errors.push({ line, message: error.message }); }
  };
  try {
    if (typeof content !== 'string' || Buffer.byteLength(content, 'utf8') > 1024 * 1024) fail('Cần nội dung văn bản tối đa 1 MB.');
    const text = content.replace(/^\uFEFF/, '');
    if (format === 'csv') parseCsv(text, add);
    else if (format === 'json') parseJson(text, add);
    else fail('Chỉ hỗ trợ tệp CSV và JSON.');
    if (!rows.length && !errors.length) fail('Tệp không có dòng dữ liệu nào.');
  } catch (error) { errors.push({ line: error.line || 1, message: error.message }); }
  return { rows, errors };
}

export function exportSubscriptionsCsv(records) {
  // Revalidate all untrusted strings, including the formula prefix of emails.
  const rows = records.map(entry => {
    const data = subscriptionFields(entry);
    return fields.map(key => '"' + (data[key] || '').replaceAll('"', '""') + '"').join(',');
  });
  return '\uFEFF' + [fields.join(','), ...rows].join('\r\n');
}
