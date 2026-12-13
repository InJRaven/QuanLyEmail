import { LABELS } from './domain.js';

export function element(tag, className = '', text = '') {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== '') node.textContent = text;
  return node;
}

export function button(text, onClick, className = 'btn btn-secondary btn-sm') {
  const node = element('button', className, text);
  node.type = 'button';
  node.addEventListener('click', onClick);
  return node;
}

export async function request(type, data = {}) {
  const result = await chrome.runtime.sendMessage({ type, ...data });
  if (!result?.ok) throw new Error(result?.error || 'Không kết nối được extension. Hãy tải lại trang.');
  return result;
}

export function formatTime(value) {
  return value ? new Intl.DateTimeFormat('vi-VN', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(value)) : 'Chưa kiểm tra';
}

let fieldIndex = 0;
export function field(labelText, control, hint = '') {
  const wrapper = element('div', 'field');
  const label = element('label', '', labelText);
  control.id ||= `field-${++fieldIndex}`;
  label.htmlFor = control.id;
  wrapper.append(label, control);
  if (hint) wrapper.append(element('small', 'muted', hint));
  return wrapper;
}

function selectControl(group, value) {
  const control = element('select', 'admin-select');
  for (const [key, label] of Object.entries(LABELS[group])) {
    const option = element('option', '', label);
    option.value = key;
    control.append(option);
  }
  control.value = value || 'unknown';
  return control;
}

export function dataFields(kind, data) {
  const container = element('fieldset', 'data-fields');
  container.append(element('legend', '', kind === 'subscription' ? 'Thông tin gói Google AI' : 'Thông tin Family'));
  const grid = element('div', 'form-grid');
  const controls = {};
  const addSelect = (key, group, label) => {
    const control = selectControl(group, data[key]);
    controls[key] = control;
    control.name = key;
    grid.append(field(label, control));
  };
  if (kind === 'subscription') {
    addSelect('plan', 'plan', 'Gói / quyền lợi');
    addSelect('status', 'subscriptionStatus', 'Trạng thái gói');
    addSelect('source', 'source', 'Nguồn quyền lợi');
    const date = element('input', 'admin-input');
    date.type = 'text'; date.maxLength = 180; date.name = 'dateLabel';
    date.placeholder = 'Ví dụ: Thanh toán tiếp theo vào 25/12/2026';
    date.value = data.dateLabel || '';
    controls.dateLabel = date;
    grid.append(field('Ngày + ý nghĩa (giữ như Google hiển thị)', date, 'Không tự suy ra ngày hết hạn từ ngày thanh toán.'));
  } else {
    addSelect('status', 'familyStatus', 'Tình trạng nhóm');
    addSelect('role', 'role', 'Vai trò của tài khoản này');
    for (const [key, label, max] of [['count', 'Số người đã tham gia (gồm người quản lý)', 6], ['pendingCount', 'Số lời mời đang chờ (tách riêng)', 5]]) {
      const control = element('input', 'admin-input');
      control.type = 'number'; control.min = '0'; control.max = String(max); control.step = '1';
      control.name = key; control.value = data[key] ?? ''; control.placeholder = 'Chưa xác định';
      controls[key] = control;
      grid.append(field(label, control, 'Để trống nếu chưa xác định; không đồng nghĩa với 0.'));
    }
  }
  container.append(grid);
  return {
    container,
    read: () => Object.fromEntries(Object.entries(controls).map(([key, control]) => [key, control.value])),
  };
}

export function checkLabel(text, checked = false) {
  const label = element('label', 'check-label');
  const input = element('input');
  input.type = 'checkbox'; input.checked = checked;
  label.append(input, element('span', '', text));
  return { label, input };
}