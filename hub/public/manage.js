import { PRODUCT_LABELS, MILESTONE_LABELS, LABELS, maskEmailAddresses } from './shared/domain.js';
import { applyIcons, setButtonContent } from './shared/icons.js';

const $ = selector => document.querySelector(selector);
const all = selector => [...document.querySelectorAll(selector)];
function element(tag, text, className = '') {
  const node = document.createElement(tag);
  node.textContent = text;
  node.className = className;
  return node;
}
const sources = { google: 'Google', manual: 'Nhập tay ở Family', import: 'Dữ liệu riêng' };
const statuses = Object.fromEntries(['active', 'trial', 'cancelled-renewal', 'expired', 'unknown'].map(key => [key, LABELS.subscriptionStatus[key]]));
const displayStatuses = { ...statuses, none: 'Không còn ghi nhận gói' };
const tones = { active: 'green', trial: 'cyan', 'cancelled-renewal': 'amber', expired: 'red', unknown: 'neutral', none: 'red' };
const timestamp = new Intl.DateTimeFormat('vi-VN', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Ho_Chi_Minh' });
const isoDay = () => new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
const shortDate = day => day.split('-').reverse().join('/');
const pageSize = 25;
const visibilityKey = 'gmail-center.account-emails-hidden';
let hidden = false;
try { hidden = localStorage.getItem(visibilityKey) === 'true'; } catch { /* Local preferences are optional. */ }
let records = [];
let telegram = {};
let csrf = '';
let day = isoDay();
let scope = 'all';
let page = 1;
let renderKey = '';
let requestNumber = 0;
let noticeTimer;
let selected;
let confirmation;
let preview;
let fileVersion = 0;
const fmtOwner = owner => hidden ? maskEmailAddresses(owner) : owner;
const remaining = row => row.date ? (Date.parse(row.date) - Date.parse(day)) / 86400000 : null;
const editable = row => row.source === 'import' && row.editable;
function period(row) {
  const days = remaining(row);
  if (days === null) return 'missing';
  if (days < 0) return 'past';
  return days <= 7 ? 'soon' : 'later';
}
function message(text) {
  clearTimeout(noticeTimer);
  $('#message').textContent = text;
  $('#message').hidden = false;
  noticeTimer = setTimeout(() => { $('#message').hidden = true; }, 4000);
}

async function api(path, data) {
  const post = data !== undefined;
  let response;
  try {
    response = await fetch('/api/' + path, {
      method: post ? 'POST' : 'GET', redirect: 'error', cache: 'no-store',
      headers: post ? { 'Content-Type': 'application/json', 'X-Hub-CSRF': csrf } : {},
      body: post ? JSON.stringify(data) : undefined, signal: AbortSignal.timeout(30000),
    });
  } catch { throw new Error('Không liên lạc được với máy chủ web. Hãy kiểm tra kết nối rồi tải lại danh sách.'); }
  const result = await response.json().catch(() => null);
  if (!result || !response.ok) throw new Error(result?.error || 'Máy chủ chưa trả về kết quả. Hãy tải lại trang.');
  return result;
}

async function refresh() {
  const n = ++requestNumber;
  try {
    const data = await api('manage');
    if (n !== requestNumber) return;
    csrf = data.csrf;
    telegram = data.telegram;
    $('#offline').hidden = true;
    const warning = $('#hub-warning');
    warning.hidden = !['error', 'empty'].includes(data.hubStatus);
    warning.textContent = data.hubStatus === 'error'
      ? 'Không đọc được dữ liệu Family. Danh sách riêng vẫn dùng được. Hãy kiểm tra lại Gmail Center.'
      : 'Chưa có dữ liệu Family. Bạn có thể thêm gói riêng hoặc đồng bộ từ Gmail Center.';
    const nextKey = JSON.stringify([isoDay(), data.records]);
    if (renderKey !== nextKey) {
      renderKey = nextKey;
      day = isoDay();
      records = data.records;
      renderList();
    }
    renderBot();
  } catch (error) {
    if (n !== requestNumber) return;
    $('#offline').textContent = error.message;
    $('#offline').hidden = false;
  }
}

// Keep dialog values and the selected revision stable across background refreshes.
async function run(panel, errorTarget, operation) {
  if (panel.hasAttribute('aria-busy')) return;
  const controls = [...panel.querySelectorAll('button:enabled, select:enabled, input:enabled, textarea:enabled')];
  panel.setAttribute('aria-busy', 'true');
  controls.forEach(control => { control.disabled = true; });
  errorTarget.textContent = '';
  try { await operation(); }
  catch (error) { errorTarget.textContent = hidden ? maskEmailAddresses(error.message) : error.message; }
  finally {
    panel.removeAttribute('aria-busy');
    controls.forEach(control => { control.disabled = false; });
    if (panel === $('#telegram')) renderBot();
    if (panel === $('#import-dialog')) updateCommitButton();
  }
}

function initOptions(selector, values) {
  for (const select of all(selector)) {
    for (const [key, label] of Object.entries(values)) select.add(new Option(label, key));
  }
}
initOptions('#product', PRODUCT_LABELS);
initOptions('#status', statuses);
initOptions('#status-filter', displayStatuses);
initOptions('#kind, #kind-filter', MILESTONE_LABELS);
initOptions('#source-filter', sources);

function rowAction(action, label, row, handler) {
  const button = element('button', label, 'btn btn-sm ' + (action === 'remove' ? 'btn-danger' : 'btn-secondary'));
  button.type = 'button';
  button.dataset.action = action;
  button.disabled = hidden;
  button.setAttribute('aria-label', [label, PRODUCT_LABELS[row.product], fmtOwner(row.owner)].join(' · '));
  button.addEventListener('click', handler);
  return button;
}
function planRow(row) {
  const tr = document.createElement('tr');
  const identity = tr.insertCell();
  identity.append(element('span', fmtOwner(row.owner), 'identity'), element('span', PRODUCT_LABELS[row.product], 'product'),
    element('span', sources[row.source], 'small source ' + row.source));
  const state = tr.insertCell();
  state.append(element('span', displayStatuses[row.status] || statuses.unknown, 'badge badge-' + (tones[row.status] || 'neutral')));
  if (row.stale) {
    state.append(element('span', 'Cần đồng bộ lại', 'small stale'));
    const checked = row.updatedAt ? 'Đã đọc lúc ' + timestamp.format(new Date(row.updatedAt)) : 'Chưa có lần đọc thành công';
    state.append(element('span', checked, 'small'));
  }
  const dates = tr.insertCell();
  const days = remaining(row);
  if (days === null) dates.append(element('span', 'Chưa có ngày', 'muted'));
  else {
    const date = element('time', shortDate(row.date), 'date-main');
    date.dateTime = row.date;
    const timing = days === 0 ? 'Hôm nay' : days > 0 ? 'Còn ' + days + ' ngày' : 'Đã qua ' + -days + ' ngày';
    const caption = element('span', MILESTONE_LABELS[row.kind] + ' · ', 'small');
    caption.append(element('span', timing, days < 0 ? 'elapsed' : days <= 7 ? 'within' : ''));
    dates.append(date, caption);
  }
  const actions = tr.insertCell();
  actions.className = 'actions';
  if (editable(row)) {
    actions.append(rowAction('edit', 'Sửa', row, () => openPlan(row)), rowAction('remove', 'Xóa', row, () => removePlan(row)));
  } else {
    if (row.source === 'google' && !row.date && !['expired', 'none'].includes(row.status)) {
      const own = records.find(item => editable(item) && item.owner === row.owner && item.product === row.product);
      if (!own) {
        const add = rowAction('add-date', 'Thêm ngày', row, () => openPlan(null, row));
        add.title = 'Lưu ngày vào dữ liệu riêng của bạn';
        actions.append(add, document.createElement('br'));
      }
    }
    const link = element('a', 'Xem Family');
    link.href = '/center';
    link.title = 'Cần mở Gmail Center ở cổng 47831';
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    actions.append(link);
  }
  return tr;
}

function renderList() {
  const owners = new Set(records.map(row => row.owner));
  $('#today').textContent = [shortDate(day), 'Giờ Việt Nam', owners.size + ' email'].join(' · ');
  const counts = { all: records.length, soon: 0, past: 0, missing: 0, later: 0 };
  for (const row of records) counts[period(row)]++;
  for (const button of all('[data-scope]')) {
    const key = button.dataset.scope;
    button.setAttribute('aria-pressed', String(scope === key));
    $('#' + (key === 'all' ? 'total' : key)).textContent = counts[key];
  }
  const query = $('#search').value.trim().toLowerCase();
  const source = $('#source-filter').value;
  const status = $('#status-filter').value;
  const kind = $('#kind-filter').value;
  const filtered = records.filter(row => (scope === 'all' || period(row) === scope)
    && (!status || row.status === status) && (!source || source === row.source) && (!kind || row.kind === kind)
    && (!query || [fmtOwner(row.owner), PRODUCT_LABELS[row.product]].join(' ').toLowerCase().includes(query)));
  // Upcoming dates first, then most recently passed dates and missing dates.
  const order = row => row.date ? row.date < day ? 1 : 0 : 2;
  filtered.sort((a, b) => order(a) - order(b) || (a.date || '').localeCompare(b.date || '') * (order(a) === 1 ? -1 : 1)
    || a.owner.localeCompare(b.owner));
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  page = Math.min(pages, Math.max(1, page));
  const start = (page - 1) * pageSize;
  $('#found').textContent = filtered.length + ' / ' + records.length + ' mục';
  $('#sync-note').hidden = !filtered.some(row => row.stale);
  $('#reset-filters').hidden = !(query || source || status || kind || scope !== 'all');
  $('#plan-rows').replaceChildren(...filtered.slice(start, start + pageSize).map(planRow));
  $('#plan-table').hidden = !filtered.length;
  $('#empty').hidden = Boolean(filtered.length);
  $('#empty-label').textContent = records.length ? 'Không tìm thấy gói phù hợp' : 'Chưa có gói theo dõi';
  $('#empty-hint').textContent = records.length ? 'Đổi từ khóa hoặc xóa bộ lọc để xem tất cả.'
    : 'Bấm Thêm gói để ghi nhận một đăng ký hoặc nhập danh sách từ tệp CSV hay JSON.';
  $('#pages').hidden = pages <= 1;
  $('#page-count').textContent = 'Trang ' + page + ' / ' + pages;
  $('#prev').disabled = page <= 1;
  $('#next').disabled = page >= pages;
}

function resetFilters() {
  page = 1;
  scope = 'all';
  for (const field of all('.filters input, .filters select')) field.value = '';
  renderList();
}
for (const button of all('[data-scope]')) button.addEventListener('click', () => {
  resetFilters();
  scope = button.dataset.scope;
  renderList();
});
for (const field of all('.filters input, .filters select')) field.addEventListener(field.tagName === 'SELECT' ? 'change' : 'input', () => {
  page = 1;
  renderList();
});
$('#prev').addEventListener('click', () => { page--; renderList(); $('#register-title').scrollIntoView(); });
$('#next').addEventListener('click', () => { page++; renderList(); $('#register-title').scrollIntoView(); });
$('#reset-filters').addEventListener('click', resetFilters);
$('#reload').addEventListener('click', async () => {
  await refresh();
  if ($('#offline').hidden) message('Đã tải lại danh sách đã lưu.');
});

function setVisibility(value) {
  hidden = value;
  if (hidden) {
    $('#search').value = '';
    for (const dialog of all('dialog[open]')) dialog.close();
  }
  $('#mask-emails').setAttribute('aria-pressed', String(hidden));
  setButtonContent($('#mask-emails'), hidden ? 'Hiện email' : 'Ẩn email', hidden ? 'eye' : 'eye-off');
  $('#mask-note').hidden = !hidden;
  $('#add-plan').disabled = hidden;
  $('#open-import').disabled = hidden;
  renderList();
}
$('#mask-emails').addEventListener('click', () => {
  setVisibility(!hidden);
  try { localStorage.setItem(visibilityKey, String(hidden)); } catch { /* In-memory preference. */ }
});
window.addEventListener('storage', event => {
  if (event.key === visibilityKey) setVisibility(event.newValue === 'true');
});

for (const button of all('[data-close]')) button.addEventListener('click', () => button.closest('dialog').close());
for (const dialog of all('dialog')) dialog.addEventListener('cancel', event => {
  if (dialog.hasAttribute('aria-busy')) event.preventDefault();
});
function confirmAction(title, detail, label, action) {
  $('#confirm-title').textContent = title;
  $('#confirm-detail').textContent = detail;
  $('#confirm-action').textContent = label;
  $('#confirm-error').textContent = '';
  confirmation = action;
  $('#confirm-dialog').showModal();
}
$('#confirm-dialog').addEventListener('close', () => {
  confirmation = null;
  $('#confirm-detail').textContent = '';
});
$('#confirm-action').addEventListener('click', () => run($('#confirm-dialog'), $('#confirm-error'), async () => {
  const text = await confirmation();
  $('#confirm-dialog').close();
  message(text);
  await refresh();
}));
function removePlan(row) {
  if (hidden || !editable(row)) return;
  confirmAction('Xóa mục theo dõi?', PRODUCT_LABELS[row.product] + ' · ' + row.owner +
    '. Gói trên Google và lịch gỡ thành viên vẫn giữ nguyên.', 'Xóa mục', async () => {
    await api('manage/remove', { id: row.id, previousUpdatedAt: row.updatedAt });
    return 'Đã xóa mục trong danh sách riêng.';
  });
}
function updateDate() {
  const hasKind = Boolean($('#kind').value);
  $('#date').required = hasKind;
  $('#date').disabled = !hasKind;
  if (!hasKind) $('#date').value = '';
}
function openPlan(row, google) {
  if (hidden || (row && !editable(row))) return;
  selected = row;
  const initial = row || google;
  $('#plan-title').textContent = row ? 'Sửa gói theo dõi' : google ? 'Thêm ngày theo dõi riêng' : 'Thêm gói';
  $('#owner').value = initial?.owner || '';
  $('#product').value = initial?.product || 'google-ai-pro';
  $('#status').value = initial?.status || 'active';
  $('#kind').value = row ? row.kind || '' : 'expiry';
  $('#date').value = row?.date || '';
  updateDate();
  $('#plan-error').textContent = '';
  $('#plan-dialog').showModal();
  $(google ? '#kind' : '#owner').focus();
}
$('#kind').addEventListener('change', updateDate);
$('#add-plan').addEventListener('click', () => openPlan());
$('#plan-dialog').addEventListener('close', () => { selected = null; $('#plan-form').reset(); });
$('#plan-form').addEventListener('submit', event => {
  event.preventDefault();
  if (hidden) return;
  run($('#plan-dialog'), $('#plan-error'), async () => {
    await api('manage/save', {
      ...(selected ? { id: selected.id, previousUpdatedAt: selected.updatedAt } : {}),
      owner: $('#owner').value.trim(), product: $('#product').value, status: $('#status').value,
      kind: $('#kind').value || null, date: $('#date').value || null,
    });
    $('#plan-dialog').close();
    message('Đã lưu gói vào danh sách riêng.');
    resetFilters();
    await refresh();
  });
});

function updateCommitButton() {
  $('#commit-import').disabled = hidden || !preview || Boolean(preview.errors.length) || !preview.fingerprint
    || !(preview.added + preview.updated);
}
function invalidatePreview() {
  fileVersion++;
  preview = null;
  $('#preview').hidden = true;
  $('#import-error').textContent = '';
  $('#preview-rows').replaceChildren();
  $('#import-errors').replaceChildren();
  updateCommitButton();
}
function importPayload() {
  const content = $('#import-content').value;
  if (!content.trim()) throw new Error('Chọn tệp hoặc dán dữ liệu trước khi xem.');
  return { content, format: $('#import-format').value };
}
$('#open-import').addEventListener('click', () => { if (!hidden) $('#import-dialog').showModal(); });
$('#import-dialog').addEventListener('close', () => {
  invalidatePreview();
  $('#import-content').value = '';
  $('#import-file').value = '';
});
$('#import-content').addEventListener('input', () => {
  $('#import-file').value = '';
  invalidatePreview();
});
$('#import-format').addEventListener('change', () => {
  invalidatePreview();
  $('#import-content').placeholder = $('#import-format').value === 'json' ? '[ … ]' : 'owner,product,status,kind,date';
});
$('#import-file').addEventListener('change', async () => {
  const file = $('#import-file').files[0];
  if (!file) return;
  invalidatePreview();
  const version = fileVersion;
  $('#import-content').value = '';
  try {
    if (!/\.(json|csv)$/i.test(file.name)) throw new Error('Chỉ nhận tệp CSV hoặc JSON.');
    if (file.size > 1024 * 1024) throw new Error('Tệp vượt quá 1 MB. Hãy chia thành nhiều tệp nhỏ hơn.');
    const content = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
    if (version !== fileVersion || hidden) return;
    $('#import-format').value = file.name.toLowerCase().endsWith('.csv') ? 'csv' : 'json';
    $('#import-content').value = content;
  } catch (error) {
    if (version === fileVersion) $('#import-error').textContent = error instanceof TypeError ? 'Hãy lưu tệp dưới dạng UTF-8.' : error.message;
  }
});
$('#preview-import').addEventListener('click', () => run($('#import-dialog'), $('#import-error'), async () => {
  invalidatePreview();
  const version = fileVersion;
  const result = await api('manage/preview', importPayload());
  if (version !== fileVersion || hidden || !$('#import-dialog').open) return;
  preview = result;
  const { rows, errors, added, updated, unchanged } = preview;
  const errorsText = errors.length ? ' · ' + errors.length + ' lỗi cần sửa trước khi nhập' : '';
  $('#import-summary').textContent = added + ' mới · ' + updated + ' cập nhật · ' + unchanged + ' giữ nguyên' + errorsText;
  $('#import-errors').replaceChildren(...errors.map(error => element('li', (error.line ? 'Dòng ' + error.line + ' · ' : '') + error.message)));
  $('#preview-rows').replaceChildren(...rows.map(row => {
    const tr = document.createElement('tr');
    for (const value of [row.owner, PRODUCT_LABELS[row.product], statuses[row.status],
      row.date ? MILESTONE_LABELS[row.kind] + ' · ' + shortDate(row.date) : 'Chưa có ngày']) tr.insertCell().textContent = value;
    return tr;
  }));
  $('#preview-table').hidden = !rows.length;
  $('#preview').hidden = false;
  $('#import-summary').scrollIntoView({ block: 'nearest' });
}));
$('#commit-import').addEventListener('click', () => run($('#import-dialog'), $('#import-error'), async () => {
  if (!preview || hidden || preview.errors.length) return;
  const request = { ...importPayload(), fingerprint: preview.fingerprint };
  const text = 'Đã thêm ' + preview.added + ' và cập nhật ' + preview.updated + ' mục.';
  preview = null;
  await api('manage/import', request);
  $('#import-dialog').close();
  resetFilters();
  await refresh();
  message(text);
}));

function renderBot() {
  if ($('#telegram').hasAttribute('aria-busy')) return;
  const { configured, linked, enabled, username, linkUrl, linkExpiresAt, lastSentAt, error } = telegram;
  $('#bot-form').hidden = configured;
  $('#bot-pair').hidden = !configured || linked;
  $('#bot-linked').hidden = !linked;
  $('.bot-settings').hidden = !configured;
  $('#bot-user').hidden = !username;
  $('#bot-user').textContent = username ? '@' + username : '';
  $('#telegram-state').textContent = !configured ? 'Chưa kết nối' : !linked ? 'Đang chờ bạn bấm Start' : enabled ? 'Đã bật thông báo' : 'Đang tạm dừng';
  $('#telegram-state').className = !configured ? '' : linked && enabled ? 'live' : 'waiting';
  $('#bot-error').textContent = error || '';
  if (configured) $('#telegram-token').value = '';
  const link = $('#telegram-link');
  const valid = !linked && configured && Date.parse(linkExpiresAt) > Date.now()
    && /^https:\/\/t\.me\/[a-zA-Z0-9_]+\?start=[a-zA-Z0-9_-]{16,64}$/.test(linkUrl);
  link.hidden = !valid;
  if (valid) {
    link.href = linkUrl;
    $('#link-hint').textContent = 'Bấm Mở Telegram rồi bấm Start trong cuộc trò chuyện riêng trước ' +
      timestamp.format(new Date(linkExpiresAt)) + '. Không chia sẻ liên kết này.';
  } else {
    link.removeAttribute('href');
    $('#link-hint').textContent = 'Hãy tạo liên kết mới rồi bấm Start để chọn nơi nhận tin.';
  }
  $('#bot-sent').textContent = lastSentAt ? 'Gửi gần nhất lúc ' + timestamp.format(new Date(lastSentAt)) : 'Đã ghép cuộc trò chuyện riêng.';
  $('#telegram-test').disabled = !linked || !enabled;
  setButtonContent($('#telegram-enabled'), enabled ? 'Tạm dừng' : 'Bật lại', enabled ? 'pause' : 'play');
}
function botAction(action, body, text) {
  return run($('#telegram'), $('#bot-request-error'), async () => {
    await api('telegram/' + action, body);
    await refresh();
    message(text);
  });
}
$('#bot-form').addEventListener('submit', event => {
  event.preventDefault();
  const input = $('#telegram-token');
  const token = input.value.trim();
  input.value = '';
  if (!token) { $('#bot-request-error').textContent = 'Hãy nhập token của bot.'; return; }
  botAction('configure', { token }, 'Đã kiểm tra bot. Mở Telegram và bấm Start để ghép.');
});
$('#telegram-test').addEventListener('click', () => botAction('test', {}, 'Đã gửi tin nhắn thử tới Telegram.'));
$('#telegram-enabled').addEventListener('click', () => botAction('enabled', { enabled: !telegram.enabled },
  telegram.enabled ? 'Đã tạm dừng thông báo.' : 'Đã bật lại thông báo.'));
$('#telegram-relink').addEventListener('click', () => {
  if (!telegram.linked) { botAction('relink', {}, 'Đã tạo liên kết riêng mới.'); return; }
  confirmAction('Tạo liên kết mới?', 'Cuộc trò chuyện cũ sẽ ngừng nhận tin ngay. Hãy mở liên kết mới và bấm Start để nhận lại thông báo.',
    'Tạo liên kết mới', async () => {
      await api('telegram/relink', {});
      return 'Đã tạo liên kết riêng mới.';
    });
});
$('#telegram-disconnect').addEventListener('click', () => {
  confirmAction('Ngắt kết nối Telegram?', 'Máy chủ sẽ xóa token đã lưu và ngừng gửi tin. Các gói đăng ký được giữ nguyên.',
    'Ngắt kết nối', async () => {
      await api('telegram/disconnect', {});
      $('#bot-request-error').textContent = '';
      return 'Đã ngắt kết nối Telegram.';
    });
});

applyIcons();
setVisibility(hidden);
async function poll(initial = false) {
  await refresh();
  if (initial && location.hash === '#telegram') $('#telegram').scrollIntoView();
  const pairing = telegram.configured && !telegram.linked;
  setTimeout(poll, pairing ? 2200 : 10000);
}
poll(true);
document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
