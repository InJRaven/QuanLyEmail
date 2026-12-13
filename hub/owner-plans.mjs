import { PRODUCT_LABELS, MILESTONE_LABELS, normalizeEmail, validPlanDate } from '../extension/lib/domain.js';

const readErrors = {
  identity: 'Không xác nhận được đúng email trên trang gói đăng ký.',
  signin: 'Google yêu cầu đăng nhập hoặc xác minh trước khi xem gói.',
  unavailable: 'Chưa đọc được trang gói đăng ký. Hãy mở “Xem gói Google” để kiểm tra.',
  ambiguous: 'Có nhiều gói trùng tên. Hãy mở “Xem gói Google” để đối chiếu.',
};
const warnings = {
  payments: 'Chưa đối chiếu được với Google Payments. Đang hiển thị thông tin từ Tài khoản Google.',
  subscriptions: 'Chưa đọc được ngày từ Tài khoản Google. Đang hiển thị danh sách từ Google Payments.',
};

function checkedDate({ kind, date } = {}) {
  if (typeof kind !== 'string' || !Object.hasOwn(MILESTONE_LABELS, kind) || !validPlanDate(date)) {
    throw new Error('Chọn loại ngày và ngày hợp lệ trong khoảng 2000–2099.');
  }
  return { kind, date };
}

function checkProduct(product) {
  if (typeof product !== 'string' || !Object.hasOwn(PRODUCT_LABELS, product)) throw new Error('Gói đăng ký không được hỗ trợ.');
}

// Only fixed product and status codes, civil dates and local messages are
// stored. Do not copy page text, account URLs, identifiers or payment methods.
export function observeOwnerPlans(account, reading, checkedAt) {
  if (reading.error) {
    account.errors.payments = Object.hasOwn(readErrors, reading.error) ? readErrors[reading.error] : readErrors.unavailable;
    return;
  }
  if (normalizeEmail(reading.detectedEmail) !== account.email) throw new Error('Email trên trang gói đăng ký không khớp.');
  if (!Array.isArray(reading.items) || reading.items.length > Object.keys(PRODUCT_LABELS).length) throw new Error('Danh sách gói đăng ký không hợp lệ.');
  const seen = new Set();
  const items = reading.items.map(({ product, status, source, familyPlan, milestone, storageTotalGb }) => {
    checkProduct(product);
    if (seen.has(product) || !['active', 'trial', 'cancelled-renewal', 'expired', 'unknown'].includes(status)
      || !['subscriptions', 'payments'].includes(source)) throw new Error('Dữ liệu gói bị trùng hoặc không hợp lệ.');
    seen.add(product);
    const quota = product.startsWith('google-') && Number.isInteger(storageTotalGb) && storageTotalGb > 0 && storageTotalGb <= 1000000;
    return { product, status, source, familyPlan: familyPlan === true, ...(quota ? { storageTotalGb } : {}),
      milestone: milestone == null ? null : checkedDate(milestone) };
  });
  const warning = Object.hasOwn(warnings, reading.warning) ? warnings[reading.warning] : '';
  account.payments = { checkedAt, items, incomplete: reading.incomplete === true || Boolean(warning), warning };
  delete account.errors.payments;
}

// These notes belong to the owner email across profiles. They never enter
// familyMemberships, the scheduler, or the commands sent to a connector.
export function setPlanDate(store, { id, product, previous, kind, date } = {}) {
  checkProduct(product);
  const account = store.state.accounts.find(record => record.id === id && !record.removedAt);
  if (!account || store.isProfileRemoved('', account.connectorId) || account.family?.role !== 'manager'
    || store.state.accounts.some(other => other.email === account.email && !other.removedAt && !store.isProfileRemoved('', other.connectorId)
      && other.family?.checkedAt && other.family.checkedAt >= account.family.checkedAt && other.family.role !== 'manager')) {
    throw new Error('Hãy đồng bộ lại tài khoản chủ nhóm trước khi sửa ngày.');
  }
  const { email } = account;
  const notes = store.state.ownerPlanDates?.[email] || {};
  const current = notes[product];
  if (current ? previous?.date !== current.date || previous?.kind !== current.kind : previous !== null) {
    throw new Error('Ngày theo dõi đã thay đổi. Hãy đóng và mở lại để kiểm tra.');
  }
  if (!current && account.subscription?.plan !== product && !account.payments?.items?.some(item => item.product === product)) {
    throw new Error('Không tìm thấy gói này của chủ nhóm. Hãy tải lại danh sách.');
  }
  if (date === null) delete notes[product];
  else notes[product] = checkedDate({ kind, date });
  store.state.ownerPlanDates ||= {};
  if (Object.keys(notes).length) store.state.ownerPlanDates[email] = notes;
  else delete store.state.ownerPlanDates[email];
  return { saved: date !== null };
}
