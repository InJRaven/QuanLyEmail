import { normalizeEmail, isVerifiedFamilyRoster, pageKind, LABELS, CONNECTOR_VERSION, FAMILY_MEMBER_DETAIL_LABELS, FAMILY_DETAIL_COUNTS, FAMILY_DETAIL_EVIDENCE_PREFIX, familyEmptySlotSummary, familyRoleHint, filterAccountsByStatus, jobDiscoveryWarning, jobProgress, jobReadStatus, jobStatusLabel, jobWaitReason, maskEmailAddresses, needsAccountSync, queueView, subscriptionChangeLabel, subscriptionOverview, PRODUCT_LABELS, MILESTONE_LABELS, subscriptionMilestone } from './shared/domain.js';
import { applyIcons, icon, setButtonContent } from './shared/icons.js';

const $ = selector => document.querySelector(selector);
const node = (tag, className = '', text = '') => { const value = document.createElement(tag); value.className = className; value.textContent = text; return value; };
const button = (text, fn, style = 'btn btn-secondary btn-sm', iconName) => {
  const value = node('button', style); setButtonContent(value, text, iconName); value.type = 'button';
  value.addEventListener('click', () => {
    try { Promise.resolve(fn()).catch(error => notify(error.message, true)); }
    catch (error) { notify(error.message, true); }
  });
  return value;
};
const time = value => value ? new Date(value).toLocaleString('vi-VN') : 'Chưa kiểm tra';
let state = { connectors: [], inventory: [], accounts: [], jobs: [], removedProfiles: [], removedAccounts: [] };
let csrf = '';
let loading = false;
let hubConnected = false;
let signature = '';
let timer;
let removalTarget = null;
let removingProfile = false;
let accountRemovalTarget = null;
let removingAccount = false;
const accountEmailVisibilityKey = 'gmail-center.account-emails-hidden';
let accountEmailsHidden = false;
try { accountEmailsHidden = localStorage.getItem(accountEmailVisibilityKey) === 'true'; }
catch { /* Storage may be blocked; the toggle still works for this page. */ }
const profileName = id => {
  const profile = state.connectors.find(item => item.id === id);
  const removed = state.removedProfiles?.find(item => item.connectorId === id);
  return profile ? `${profile.browser} · ${profile.name}` : removed ? `${removed.browser} · ${removed.name} (đã xóa khỏi danh sách)` : 'Profile đã ngắt';
};

function notify(text, error = false) {
  $('#toast').textContent = text; $('#toast').hidden = false; $('#toast').classList.toggle('toast-error', error);
  clearTimeout(timer); timer = setTimeout(() => { $('#toast').hidden = true; }, 6500);
}
async function api(path, input) {
  const response = await fetch(`/api/${path}`, input === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Hub-CSRF': csrf }, body: JSON.stringify(input) });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Trung tâm báo lỗi.');
  return data;
}
async function refresh() {
  if (loading) return;
  loading = true;
  try {
    const data = await api('state'); csrf = data.csrf;
    const reconnected = !hubConnected; hubConnected = true;
    $('#connection-error').hidden = true;
    $('#hub-status').classList.remove('is-offline');
    $('#hub-status-text').textContent = 'TRUNG TÂM CỤC BỘ';
    const serialized = JSON.stringify(data);
    if (serialized !== signature || reconnected) { state = data; signature = serialized; render(); }
    else if (planDay !== localMinute(new Date()).slice(0, 10)) renderFamily();
  } catch (error) {
    hubConnected = false;
    $('#connection-error').textContent = `Mất kết nối trung tâm: ${error.message}. Kiểm tra cửa sổ Start-Center.ps1; dữ liệu hiện tại có thể đã cũ.`;
    $('#connection-error').hidden = false;
    $('#hub-status').classList.add('is-offline');
    $('#hub-status-text').textContent = 'MẤT KẾT NỐI';
    renderJobs(); renderScheduler(); renderInvitation();
  } finally { loading = false; }
}
async function queue(input) {
  if (input.launchProfiles && !state.capabilities?.profileLaunch) throw new Error('Trung tâm đang chạy chưa hỗ trợ tự mở profile. Chờ dọn tab xong, khởi động lại Start-Center.ps1 rồi Ctrl+F5. Không cần ghép lại / Reload extension.');
  const result = await api('jobs', input);
  notify(result.launchRequested ? `Đã xếp ${result.launchRequested} profile vào tối đa 2 luồng (thêm ${result.queued} lệnh). Cửa sổ đồng bộ tự mở sẽ đóng khi xong; cửa sổ bạn dùng được giữ. Bộ kết nối cần v${CONNECTOR_VERSION}.`
    : result.queued ? state.capabilities?.immediateCommands ? `Đã gửi tín hiệu nhận ${result.queued} lệnh ngay tới bộ kết nối mới. Nếu đang có lượt kiểm tra/dọn tab thì vẫn chờ lượt; profile cũ hoặc offline chưa thể nhận ngay.`
      : `Đã đưa ${result.queued} lệnh vào hàng đợi. Bộ kết nối nền nhận khoảng mỗi 30 giây khi profile còn hoạt động; chưa liên lạc thì lệnh tiếp tục chờ.` : 'Profile đã có lệnh đang chờ / đang chạy. Xem hàng đợi bên dưới.');
  await refresh();
}
async function pair(profile) {
  const result = await api('pairing', profile ? { inventoryId: profile.id } : {});
  $('#pair-target').textContent = profile ? `${profile.browser} · ${profile.name} · ${profile.folder}` : 'Profile tùy chỉnh / trình duyệt khác. Tên có thể nhập trong extension.';
  $('#pair-code').textContent = result.code;
  $('#pair-expiry').textContent = `Mã dùng một lần, hết hạn lúc ${time(result.expiresAt)}.`;
  $('#pair-dialog').showModal();
}
const statAccountFilters = { profiles: 'managed-profiles', emails: 'all', lost: 'lost', 'needs-review': 'errors', 'family-slots': 'family-slots' };
const statFilterDescriptions = {
  profiles: 'Xem email thuộc các profile đang quản lý; profile chưa phát hiện email không tạo thêm dòng.',
  emails: 'Xem tất cả email đang quản lý, giữ riêng từng phiên email/profile.',
  lost: 'Xem các phiên đã ghi nhận chuyển từ có gói sang không có gói. Không gồm tài khoản miễn phí từ đầu hoặc chưa đọc được gói.',
  'needs-review': 'Xem các phiên chưa xác thực, chưa đọc đủ AI/Family hoặc có lỗi cần xử lý.',
  'family-slots': 'Xem email có gói và quản lý còn slot hoặc chưa có nhóm (5 slot). Không có gói không tính; mỗi email một dòng mới nhất, số slot không phải số email.',
};
function updateStatFilterSelection() {
  const filter = $('#status-filter').value;
  for (const card of document.querySelectorAll('#stats [data-account-filter]')) card.setAttribute('aria-pressed', String(card.dataset.accountFilter === filter));
}
function applyStatAccountFilter(key) {
  $('#search').value = ''; $('#profile-filter').value = ''; $('#status-filter').value = statAccountFilters[key];
  renderAccounts(); selectNavigation('#accounts-section');
  const table = $('.table-scroll'); table.scrollTop = 0;
  $('#accounts-heading').focus({ preventScroll: true });
  $('#accounts-section').scrollIntoView({ block: 'start', behavior: 'instant' });
}
function renderStats() {
  const focusedStat = document.activeElement?.closest('#stats [data-stat]')?.dataset.stat;
  const known = new Set([...state.inventory.map(item => item.id), ...state.connectors.map(item => item.inventoryId || item.id)]).size;
  const online = state.connectors.filter(item => item.online).length;
  const familySlots = familyEmptySlotSummary(state.accounts);
  const stats = [
    ['Profile đang quản lý', known, `${online} online / ${state.connectors.length} đã kết nối`, 'profiles', 'profiles'],
    ['Email đã phát hiện', new Set(state.accounts.map(item => item.email)).size, `${state.accounts.length} phiên tài khoản / profile`, 'mail', 'emails'],
    ['Phiên bị mất gói', filterAccountsByStatus(state.accounts, 'lost').length, 'Đã ghi nhận chuyển từ có gói sang không có gói', 'warning', 'lost'],
    ['Phiên cần xử lý', state.accounts.filter(needsAccountSync).length, 'Chưa đọc đủ AI/Family hoặc cần kiểm tra lại', 'warning', 'needs-review'],
    ['Slot Family trống', familySlots.slots ?? '—', 'Có gói: 6 − người − lời mời; chưa có nhóm: 5. Không có gói: 0.', 'users', 'family-slots'],
  ];
  $('#stats').replaceChildren(...stats.map(([label, count, hint, iconName, key]) => {
    const card = node('button', 'glass-card stat-card'); card.type = 'button';
    card.dataset.stat = key;
    card.dataset.accountFilter = statAccountFilters[key];
    card.setAttribute('aria-controls', 'accounts');
    card.setAttribute('aria-label', `${label}: ${count}. ${statFilterDescriptions[key]}`);
    card.title = statFilterDescriptions[key];
    card.addEventListener('click', () => applyStatAccountFilter(key));
    if (key === 'family-slots') {
      card.classList.add('stat-card-family-slots');
      card.classList.toggle('is-unknown', familySlots.slots === null);
      card.title += ' Chỉ cộng khi đã đọc được tên gói; không có gói tính 0, gói chưa rõ chưa tính. Có gói và chưa tạo nhóm tính 5 slot. Mỗi email một lần theo kết quả gói và Family mới nhất giữa các profile; không dùng gói cũ thay kết quả mới. Nhóm hiện có chưa rõ số lời mời thì chưa tính. Không bảo đảm Google cho phép thiết lập nhóm hoặc gửi thêm lời mời.';
    }
    const heading = node('span', 'stat-heading'); const mark = node('span', 'stat-icon'); mark.append(icon(iconName));
    heading.append(node('span', 'stat-label', label), mark);
    card.append(heading, node('strong', 'stat-value', String(count)), node('span', 'stat-hint', hint));
    if (key === 'family-slots') card.append(node('span', 'stat-note', `${familySlots.managers} email quản lý đã tính; ${familySlots.unconfigured} email chưa có nhóm × 5 slot.${familySlots.unresolved ? ` Chưa tính ${familySlots.unresolved} email thiếu/mâu thuẫn dữ liệu.` : ''} ${familySlots.slots === null ? 'Chưa đủ dữ liệu để tính.' : 'Theo kết quả Family đã lưu.'}`));
    return card;
  }));
  updateStatFilterSelection();
  if (focusedStat) document.querySelector(`#stats [data-stat="${focusedStat}"]`)?.focus({ preventScroll: true });
}

function renderScheduler() {
  const scheduler = state.scheduler;
  const slots = scheduler?.slots || [];
  const starting = scheduler?.profileLaunches || (scheduler?.profileLaunch ? [scheduler.profileLaunch] : []);
  const spinning = hubConnected && slots.some(slot => slot.phase === 'running' && state.connectors.some(item => item.id === slot.connectorId && item.online));
  $('#scheduler-mark').replaceChildren(icon(spinning ? 'sync' : !hubConnected ? 'warning' : scheduler?.paused ? 'pause' : 'queue', spinning ? 'is-spinning' : ''));
  setButtonContent($('#scheduler-toggle'), scheduler?.paused ? 'Tiếp tục cấp lượt' : 'Tạm dừng cấp lượt mới', scheduler?.paused ? 'play' : 'pause');
  $('#scheduler-toggle').disabled = !scheduler || !hubConnected;
  if (!hubConnected) $('#scheduler-state').textContent = 'Không nhận được trạng thái mới từ trung tâm. Thông tin hàng đợi đã lưu có thể đã cũ; không xác nhận tác vụ còn chạy.';
  else if (!scheduler) $('#scheduler-state').textContent = 'Cần khởi động lại trung tâm để nạp bộ điều phối mới.';
  else $('#scheduler-state').textContent = `${scheduler.paused ? 'Đã tạm dừng cấp profile mới. ' : ''}${slots.filter(slot=>slot.phase==='running').length} đang kiểm tra · ${starting.length} đang mở · ${slots.filter(slot=>slot.phase==='cleanup').length} đang dọn/đóng cửa sổ · ${scheduler.queued} chờ. Tối đa 2 luồng; mỗi luồng chỉ được nhận tiếp khi trả lượt an toàn.`;
  $('.scheduler-limit').textContent = `Tối đa ${scheduler?.maxConcurrentChecks || 2} profile song song`;
  let lanes = $('#scheduler-lanes');
  if (!lanes) { lanes = node('section', 'scheduler-lanes'); lanes.id = 'scheduler-lanes'; lanes.setAttribute('aria-label', 'Hai luồng đồng bộ'); $('.scheduler-panel').after(lanes); }
  lanes.hidden = schedulerPanel.hidden;
  lanes.replaceChildren(...[1, 2].map(lane => {
    const active = slots.find(slot => slot.lane === lane || !slot.lane && lane === 1);
    const opening = starting.find(slot => slot.lane === lane || !slot.lane && lane === 1);
    const card = node('article', 'scheduler-lane'); card.dataset.lane = lane;
    card.append(node('strong', '', `Luồng ${lane}`), node('p', '', active ? `${profileName(active.connectorId)} · ${active.phase === 'cleanup' ? 'Dọn tab / đóng cửa sổ đồng bộ' : 'Đang kiểm tra AI/Family'}`
      : opening ? `${profileName(opening.connectorId)} · Đang khởi động / chờ nhận lệnh` : scheduler?.paused ? 'Tạm dừng nhận profile mới' : 'Sẵn sàng'));
    return card;
  }));
}

function confirmRevoke(connector) {
  const dialog = $('#revoke-dialog');
  $('#revoke-target').textContent = `${connector.browser} · ${connector.name}`;
  dialog.returnValue = 'cancel';
  return new Promise(resolve => {
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'confirm'), { once: true });
    dialog.showModal(); $('#revoke-cancel').focus();
  });
}
function profileCard(inventory, connector) {
  const card = node('article', 'profile-card');
  if (inventory) card.dataset.inventoryId = inventory.id;
  if (connector) card.dataset.connectorId = connector.id;
  const online = connector?.online;
  const badge = node('span', `badge ${online ? 'badge-green' : 'offline'}`);
  badge.append(icon(connector ? online ? 'check' : 'clock' : 'link'), document.createTextNode(connector ? online ? 'Đang liên lạc' : 'Đã ghép · chưa liên lạc' : 'Chưa ghép extension'));
  card.append(badge);
  const heading = node('div', 'profile-card-heading'); const mark = node('span', 'profile-card-mark'); mark.append(icon('profiles'));
  heading.append(mark, node('h3', '', connector ? `${connector.browser} · ${connector.name}` : `${inventory.browser} · ${inventory.name}`));
  card.append(heading);
  card.append(node('p', 'profile-time', connector ? `Liên lạc: ${time(connector.lastSeenAt)}` : `Thư mục: ${inventory.folder}`));
  if (connector) card.append(node('p', 'profile-count', `${state.accounts.filter(account => account.connectorId === connector.id).length} tài khoản đang quản lý`));
  if (connector) {
    const health = connector.health;
    const staleHealth = !health || !online || Date.now() - Date.parse(health.checkedAt) > 90000;
    card.append(node('p', `profile-health ${health?.ready && !staleHealth ? 'health-ready' : ''}`,
      !health ? `Chưa có báo cáo quyền Google. Reload extension lên v${CONNECTOR_VERSION}, mở trang kết nối một lần để kiểm tra quyền.`
        : staleHealth ? `Quyền Google (lần báo cáo trước): ${health.ready ? 'đã đủ' : 'chưa đủ'} · dữ liệu đã lưu vẫn được giữ; đây không phải mất ghép nối.`
          : health.ready ? 'Google: đã cấp đủ quyền đọc 4 miền.' : `Google: thiếu quyền ${Object.entries(health.googleAccess).filter(([, value]) => !value).map(([host]) => host).join(', ')}.`));
    if (health && health.version !== CONNECTOR_VERSION) card.append(node('p', 'profile-health', `Bộ kết nối v${health.version}; cần tải lại extension v${CONNECTOR_VERSION}.`));
    const lastJob = [...state.jobs].reverse().find(job => job.connectorId === connector.id && job.status === 'error' && /chưa cấp.*quyền/.test(job.message));
    if (!health && lastJob) card.append(node('p', 'profile-health', 'Lần đồng bộ gần nhất từng bị chặn do thiếu quyền Google. Cần kiểm tra trực tiếp trong tab kết nối.'));
    const help = node('details', 'profile-help'); help.append(node('summary', '', 'Thông tin kết nối & quyền'));
    if (health?.runner === 'service-worker') help.append(node('p', '', health.immediateCommands && state.capabilities?.immediateCommands
      ? 'Bộ nhận lệnh nền có kênh báo lệnh trực tiếp, không cần chờ nhịp nền khi kênh đang kết nối. Alarm 30 giây chỉ là dự phòng; lệnh vẫn phải chờ lượt kiểm tra/dọn tab.'
      : health.activeQueuePolling ? 'Bộ nhận lệnh nền · khi có hàng đợi đang hoạt động, thử nhận lượt khoảng mỗi 1,5 giây trong khoảng chờ giới hạn; lúc nhàn vẫn dùng nhịp nền 30 giây.'
      : 'Bộ nhận lệnh nền · không cần tab kết nối · hỏi nhận lệnh khoảng mỗi 30 giây, có thể chậm khi máy ngủ.'));
    if (!online) card.append(node('p', 'profile-time', 'Chưa liên lạc không có nghĩa mất ghép nối. Mở đúng profile hoặc dùng “Đồng bộ AI/Family tất cả” để chạy tối đa 2 luồng.'));
    if (!online) help.append(node('p', '', 'Đồng bộ tất cả chỉ mở profile khi có luồng trống và dọn cửa sổ tự mở khi xong. Cửa sổ bạn mở sẵn được giữ. Đồng bộ riêng chờ bạn mở đúng profile, không cần ghép mã lại.'));
    if (!online && health?.runner === 'service-worker') help.append(node('p', '', 'Muốn tiếp tục nền khi đóng cửa sổ: cho phép chạy ứng dụng nền trong Cài đặt hệ thống Chrome/Edge; nếu profile bị dừng hẳn, cần mở lại profile.'));
    if (!health || health.runner !== 'service-worker') help.append(node('p', '', `Để không cần giữ tab: Reload extension v${CONNECTOR_VERSION} trong profile này; bản cũ còn phụ thuộc tab. Đóng các tab kết nối cũ sau cập nhật.`));
    if (health && !health.ready) help.append(node('p', '', 'Mở đúng profile → biểu tượng Gmail Center → Kết nối / trạng thái → cấp đủ quyền Google. Sau đó có thể đóng tab cài đặt.'));
    if (help.children.length > 1) card.append(help);
  }
  const actions = node('div', 'button-group');
  if (connector) {
    const sync = button('Đồng bộ AI/Family', () => queue({ connectorId: connector.id, kind: 'sync' }), 'btn btn-primary btn-sm', 'sync');
    sync.title = 'Tìm email rồi kiểm tra gói Google AI và Family; khác với chỉ tìm email.';
    const discover = button('Chỉ tìm email', () => queue({ connectorId: connector.id, kind: 'discover' }), 'btn btn-secondary btn-sm', 'search');
    discover.title = 'Chỉ lấy danh sách email; không kiểm tra gói AI hay Family.';
    actions.append(sync, discover);
    actions.append(button('Ngắt', async () => {
      if (!await confirmRevoke(connector)) return;
      await api('revoke', { id: connector.id }); await refresh();
    }, 'btn btn-danger btn-sm', 'unplug'));
  } else actions.append(button('Tạo mã kết nối', () => pair(inventory), 'btn btn-primary btn-sm', 'link'));
  const remove = button('Xóa khỏi trung tâm', () => openRemoveProfile(inventory, connector), 'btn btn-danger btn-sm', 'trash');
  remove.dataset.action = 'remove-profile';
  remove.setAttribute('aria-label', `Xóa khỏi trung tâm: ${connector ? `${connector.browser} · ${connector.name}` : `${inventory.browser} · ${inventory.name}`}`);
  actions.append(remove);
  card.append(actions); return card;
}
function renderProfiles() {
  const cards = state.inventory.map(profile => profileCard(profile, state.connectors.find(item => item.inventoryId === profile.id)));
  for (const connector of state.connectors) if (!state.inventory.some(profile => profile.id === connector.inventoryId)) cards.push(profileCard(null, connector));
  $('#profiles').replaceChildren(...cards);
  if (!cards.length) $('#profiles').append(node('p', 'profile-empty', state.removedProfiles?.length ? 'Không còn profile trong danh sách quản lý. Mở “Profile đã xóa” để khôi phục hoặc kết nối profile khác.' : 'Không tìm được profile từ cấu hình mặc định. Bấm “Kết nối profile khác” để ghép thủ công.'));
  const selection = $('#profile-filter').value;
  const options = [node('option', '', 'Tất cả profile')]; options[0].value = '';
  for (const connector of state.connectors) { const option = node('option', '', profileName(connector.id)); option.value = connector.id; options.push(option); }
  $('#profile-filter').replaceChildren(...options); $('#profile-filter').value = selection;
  $('#profile-summary').textContent = `${cards.length} profile trong danh sách · ${state.connectors.filter(connector => connector.online).length} đang liên lạc · ${state.connectors.length} đã ghép bộ kết nối.`;
  renderRemovedProfiles();
}

function openRemoveProfile(inventory, connector) {
  removalTarget = connector ? { connectorId: connector.id } : { inventoryId: inventory.id };
  $('#remove-profile-name').textContent = connector ? `${connector.browser} · ${connector.name}` : `${inventory.browser} · ${inventory.name} (${inventory.folder})`;
  const accountCount = connector ? state.accounts.filter(account => account.connectorId === connector.id).length : 0;
  $('#remove-profile-impact').textContent = connector
    ? `Dừng nhận lệnh cho profile này, hủy các lệnh đang chờ / đang chạy và ẩn ${accountCount} bản ghi tài khoản khỏi danh sách chính. Dữ liệu và kết nối được giữ để khôi phục.`
    : 'Profile chưa ghép sẽ được bỏ khỏi danh sách và không xuất hiện lại khi bấm “Quét lại profile”.';
  $('#remove-profile-error').textContent = '';
  $('#remove-profile-dialog').showModal();
  $('#remove-profile-cancel').focus();
}

function renderRemovedProfiles() {
  const profiles = state.removedProfiles || [];
  setButtonContent($('#removed-profiles-open'), `Profile đã xóa (${profiles.length})`, 'archive');
  $('#removed-profiles-open').disabled = profiles.length === 0;
  $('#removed-profiles-list').replaceChildren(...profiles.map(profile => {
    const row = node('article', 'removed-profile-row'); row.dataset.removedId = profile.id;
    const description = node('div');
    description.append(node('strong', '', `${profile.browser} · ${profile.name}`), node('p', 'muted fine-print', `${profile.folder ? `${profile.folder} · ` : ''}Đã xóa lúc ${time(profile.removedAt)} · ${profile.accountCount} bản ghi tài khoản được giữ`));
    const restore = button('Khôi phục', async () => {
      restore.disabled = true;
      try { await api('profiles/restore', { id: profile.id }); await refresh(); notify('Đã khôi phục profile. Các lệnh cũ vẫn dừng; bạn có thể bấm Đồng bộ khi cần.'); }
      finally { restore.disabled = false; }
    }, 'btn btn-secondary btn-sm', 'restore');
    restore.dataset.action = 'restore-profile';
    restore.setAttribute('aria-label', `Khôi phục ${profile.browser} · ${profile.name}`);
    row.append(description, restore); return row;
  }));
  if (!profiles.length) $('#removed-profiles-list').append(node('p', 'muted', 'Không có profile nào trong danh sách đã xóa.'));
}

function openRemoveAccount(account) {
  if (!state.capabilities?.accountRemoval) throw new Error('Cần khởi động lại trung tâm để dùng tính năng xóa tài khoản. Chờ các lệnh và dọn tab kết thúc trước.');
  accountRemovalTarget = account.id;
  $('#remove-account-email').textContent = account.email;
  $('#remove-account-profile').textContent = profileName(account.connectorId);
  $('#remove-account-error').textContent = '';
  $('#remove-account-dialog').showModal();
  $('#remove-account-cancel').focus();
}

function renderRemovedAccounts() {
  const accounts = state.removedAccounts || [];
  setButtonContent($('#removed-accounts-open'), `Tài khoản đã xóa (${accounts.length})`, 'archive');
  $('#removed-accounts-open').disabled = !state.capabilities?.accountRemoval || accounts.length === 0;
  $('#account-removal-unavailable').hidden = Boolean(state.capabilities?.accountRemoval);
  $('#removed-accounts-list').replaceChildren(...accounts.map(account => {
    const row = node('article', 'removed-profile-row'); row.dataset.removedAccountId = account.id;
    const description = node('div');
    description.append(node('strong', '', account.email), node('p', 'muted fine-print', `${profileName(account.connectorId)} · Đã xóa lúc ${time(account.removedAt)}`));
    const restore = button('Khôi phục', async () => {
      restore.disabled = true;
      try { await api('accounts/restore', { id: account.id }); await refresh(); notify('Đã khôi phục tài khoản trong đúng profile. Kết quả cũ được giữ; chưa chạy đồng bộ mới.'); }
      finally { restore.disabled = false; }
    }, 'btn btn-secondary btn-sm', 'restore');
    restore.dataset.action = 'restore-account';
    restore.setAttribute('aria-label', `Khôi phục ${account.email} · ${profileName(account.connectorId)}`);
    row.append(description, restore); return row;
  }));
  if (!accounts.length) $('#removed-accounts-list').append(node('p', 'muted', 'Không có tài khoản đã xóa trong các profile đang hiển thị. Nếu đã xóa cả profile, khôi phục profile trước.'));
}

function accountCell(label, className) {
  const cell = node('td', className); cell.setAttribute('role', 'cell');
  const heading = node('span', 'mobile-cell-heading', label); heading.setAttribute('aria-hidden', 'true');
  cell.append(heading); return cell;
}
function checkedTime(label, value) {
  const row = node('div', 'verification-time');
  const reading = node(value ? 'time' : 'span', value ? '' : 'time-pending', time(value));
  if (value) { reading.dateTime = value; reading.title = time(value); }
  row.append(node('span', 'verification-label', label), reading); return row;
}
function details(account) {
  const content = $('#details'); content.replaceChildren(node('h3', '', account.email), node('p', 'muted', profileName(account.connectorId)));
  for (const kind of ['subscription', 'family']) {
    const data = account[kind];
    content.append(node('h3', 'evidence-title', kind === 'subscription' ? 'Gói AI / One' : 'Family'), node('p', 'muted', `Đọc tự động lúc ${time(data.checkedAt)} · ${data.pageUrl || 'Chưa có trang nguồn'}`));
    if (account.errors[kind]) content.append(node('p', 'form-error', account.errors[kind]));
    if (kind === 'family' && data.status === 'member' && data.role === 'unknown') {
      content.append(node('p', 'notice', `Vai trò Family chưa xác định. ${data.evidence.some(text => text.startsWith('Bộ đọc Family v')) ? 'Các dòng chẩn đoán bên dưới cho biết vì sao chưa đối chiếu được tài khoản.' : `Báo cáo này chưa có chẩn đoán vai trò. Kiểm tra bộ kết nối đã báo v${CONNECTOR_VERSION}, rồi đồng bộ lại để lấy lý do cụ thể; không tự coi người quản lý trong danh sách là tài khoản hiện tại.`}`));
    }
    if (kind === 'subscription') {
      const facts = node('dl', 'detail-facts');
      for (const [label, value] of [['Gói đã đọc', LABELS.plan[data.plan]], ['Trạng thái gia hạn', LABELS.subscriptionStatus[data.status]], ['Nguồn quyền lợi', LABELS.source[data.source]], ['Thông tin ngày trên Google', data.dateLabel || 'Chưa đọc được']]) {
        facts.append(node('dt', '', label), node('dd', '', value));
      }
      content.append(facts);
      if (data.storageTotalGb) content.append(node('p', 'muted', `Tổng hạn mức bộ nhớ được đọc: ${data.storageTotalGb} GB (không phải số GB còn trống).`));
      if (data.noPlanReason === 'free-15gb-layout') content.append(node('p', 'muted', 'Cơ sở không có gói: hạn mức 15 GB + bố cục nâng cấp Google One + không có thẻ gói hiện tại, đã xác nhận đúng email.'));
      const change = account.lastSubscriptionChange;
      if (change && LABELS.plan[change.fromPlan] && LABELS.plan[change.toPlan]) {
        content.append(node('p', 'subscription-change', `${subscriptionChangeLabel(account) || 'Thay đổi gói đã ghi nhận'}: ${LABELS.plan[change.fromPlan]} → ${LABELS.plan[change.toPlan]}. Phát hiện lúc ${time(change.observedAt)}; đây không phải ngày Google hủy / kết thúc gói.`));
      }
    }
    for (const evidence of data.evidence) content.append(node('p', 'evidence-line', evidence));
  }
  $('#details-dialog').showModal();
}

function renderAccountEmailVisibility() {
  const toggle = $('#toggle-account-emails');
  setButtonContent(toggle, accountEmailsHidden ? 'Hiện email' : 'Ẩn email', accountEmailsHidden ? 'eye' : 'eye-off');
  toggle.setAttribute('aria-pressed', String(accountEmailsHidden));
  $('#account-email-visibility-state').textContent = `${accountEmailsHidden ? 'Đang che một phần email trong bảng, giữ đầu/cuối tên và tên miền.' : 'Đang hiện email trong bảng.'} Chỉ che cách hiển thị; Chi tiết, xác nhận xóa, hàng đợi và CSV/JSON vẫn có thể chứa email thật.`;
}

function maskAccountRow(row) {
  if (!accountEmailsHidden) return;
  // Replace rendered text rather than blur it: selecting/copying table text,
  // tooltips and accessibility labels must not reveal the original addresses.
  // Event handlers still close over the untouched account and source profile.
  const textNodes = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
  while (textNodes.nextNode()) textNodes.currentNode.nodeValue = maskEmailAddresses(textNodes.currentNode.nodeValue);
  for (const element of row.querySelectorAll('[title], [aria-label]')) {
    for (const attribute of ['title', 'aria-label']) {
      if (element.hasAttribute(attribute)) element.setAttribute(attribute, maskEmailAddresses(element.getAttribute(attribute)));
    }
  }
  const email = row.querySelector('.email-text');
  email.classList.add('email-masked');
  email.setAttribute('aria-label', `Email đã che một phần: ${email.textContent}`);
}

function accountRow(account) {
  const row = node('tr', 'account-row'); row.setAttribute('role', 'row'); row.dataset.accountId = account.id;
  const source = state.connectors.find(connector => connector.id === account.connectorId);
  const identity = accountCell('Tài khoản / profile', 'account-identity');
  const identityContent = node('div', 'account-identity-content');
  const avatar = node('span', 'account-avatar'); avatar.append(icon('mail'));
  const identityText = node('div', 'account-identity-text');
  const profile = node('span', 'cell-profile', profileName(account.connectorId)); profile.title = profile.textContent;
  const verified = account.session === 'verified' && !account.unavailable;
  const session = node('span', `cell-status ${verified ? 'session-verified' : 'session-pending'}`);
  session.append(icon(verified ? 'check' : 'info'), document.createTextNode(account.unavailable ? 'Không thấy ở lần tìm email gần nhất' : verified ? 'Email đã xác thực' : account.session === 'signed-out' ? 'Đã đăng xuất trên Google' : 'Chưa xác thực phiên'));
  identityText.append(node('strong', 'email-text', account.email), profile, session);
  identityContent.append(avatar, identityText); identity.append(identityContent);
  const sub = accountCell('Google AI / One', 'account-plan');
  const subscription = account.subscription;
  const overview = subscriptionOverview(subscription);
  sub.append(node('span', `badge plan-badge ${overview.planClass}`, overview.planLabel));
  const quota = node('div', 'plan-quota'); quota.append(node('span', 'quota-label', 'Tổng hạn mức'), node('strong', 'quota-value', overview.storageLabel));
  sub.append(quota);
  const family = accountCell('Nhóm Family', 'account-family'); const group = account.family;
  const familyBadge = node('span', `badge family-badge ${group.status === 'member' ? 'badge-green' : 'badge-neutral'}`);
  familyBadge.append(icon('users'), document.createTextNode(group.status === 'member' ? group.count === null ? 'Đang trong nhóm' : `${group.count}/6 người` : LABELS.familyStatus[group.status]));
  family.append(familyBadge);
  if (group.status === 'member') family.append(node('span', 'family-role', `Vai trò: ${group.role === 'manager' ? 'Người quản lý gia đình' : group.role === 'unknown' ? 'Chưa xác định' : LABELS.role[group.role]}`));
  if (group.status === 'member') family.append(node('span', `family-pending ${group.pendingCount === null || group.pendingCount > 0 ? 'has-invitations' : ''}`, group.pendingCount === null ? 'Lời mời chờ: chưa xác định' : `${group.pendingCount} lời mời chờ`));
  const roleHint = familyRoleHint(account, source);
  if (roleHint) family.append(node('p', 'family-role-hint', roleHint));
  if (group.role === 'manager') {
    family.append(button('Xem thành viên', () => {
      $('#family-search').value = '';
      $('#family-manager').value = account.email;
      $('#family-filter').value = 'all';
      renderFamily();
      selectNavigation('#family-section');
    }, 'btn btn-secondary btn-sm family-members', 'users'));
  }
  const result = accountCell('Kết quả đồng bộ', 'account-result');
  result.append(checkedTime('Gói', subscription.checkedAt), checkedTime('Family', group.checkedAt));
  if (!source?.online) result.append(node('p', 'account-sync-hint', 'Profile chưa liên lạc · kết quả đã lưu, không phải kiểm tra mới.'));
  if (!account.subscription.checkedAt && !account.family.checkedAt && !account.lastAttemptAt) result.append(node('p', 'account-sync-hint', 'Mới tìm thấy email, chưa chạy kiểm tra AI/Family. Bấm “Đồng bộ AI/Family”.'));
  const lostLabel = subscriptionChangeLabel(account);
  if (lostLabel) result.append(node('p', 'subscription-change', `${lostLabel}. Phát hiện ${time(account.lastSubscriptionChange.observedAt)}.`));
  for (const [kind, error] of Object.entries(account.errors)) result.append(node('p', 'error-cell', `${kind === 'subscription' ? 'Gói' : kind === 'family' ? 'Family' : kind === 'payments' ? 'Gói chủ nhóm' : kind}: ${error}`));
  const actions = accountCell('Thao tác', 'account-actions'); const buttons = node('div', 'row-actions');
  const sync = button('Đồng bộ', () => queue({ connectorId: account.connectorId, email: account.email, kind: 'sync' }), 'btn btn-secondary btn-sm action-sync', 'sync');
  sync.dataset.action = 'account-sync'; sync.title = 'Đồng bộ Google AI/One và Family cho email này';
  const detail = button('Chi tiết', () => details(account), 'btn btn-secondary btn-sm action-details', 'info'); detail.dataset.action = 'account-details';
  sync.setAttribute('aria-label', `Đồng bộ AI/Family: ${account.email} · ${profileName(account.connectorId)}`);
  detail.setAttribute('aria-label', `Chi tiết: ${account.email} · ${profileName(account.connectorId)}`);
  buttons.append(sync, detail);
  const links = node('div', 'row-links');
  for (const [target, label] of [['gmail', 'Gmail'], ['one', 'Google AI'], ['family', 'Family']]) {
    const open = button(label, () => queue({ connectorId: account.connectorId, email: account.email, kind: 'open', target }), 'btn btn-secondary btn-sm', 'external');
    open.dataset.target = target; open.setAttribute('aria-label', `Mở ${label}: ${account.email} · ${profileName(account.connectorId)}`); links.append(open);
  }
  buttons.append(links);
  const removals = node('div', 'row-removals');
  const removeAccount = button('Xóa tài khoản', () => openRemoveAccount(account), 'btn btn-danger btn-sm', 'trash');
  removeAccount.dataset.action = 'remove-account';
  removeAccount.setAttribute('aria-label', `Xóa tài khoản khỏi trung tâm: ${account.email} · ${profileName(account.connectorId)}`);
  removeAccount.disabled = !state.capabilities?.accountRemoval;
  removeAccount.title = state.capabilities?.accountRemoval ? 'Chỉ bỏ email này trong profile nguồn khỏi danh sách trung tâm; có thể khôi phục.' : 'Khởi động lại trung tâm sau khi các lệnh và dọn tab kết thúc để bật tính năng xóa tài khoản.';
  const removeProfile = button('Xóa profile', () => openRemoveProfile(null, source), 'btn btn-danger btn-sm', 'profiles');
  removeProfile.dataset.action = 'remove-account-profile';
  removeProfile.setAttribute('aria-label', `Xóa toàn bộ profile khỏi trung tâm: ${profileName(account.connectorId)}`);
  removeProfile.disabled = !source;
  removeProfile.title = source ? 'Ẩn toàn bộ tài khoản của profile này và dừng nhận lệnh; không xóa profile Chrome/Edge.' : 'Profile đã ngắt kết nối, không còn trong danh sách quản lý.';
  removals.append(removeAccount, removeProfile); buttons.append(removals);
  actions.append(buttons); row.append(identity, sub, family, result, actions);
  maskAccountRow(row); return row;
}
function renderAccounts() {
  renderAccountEmailVisibility();
  const search = $('#search').value.trim().toLowerCase(); const profile = $('#profile-filter').value; const filter = $('#status-filter').value;
  const accounts = filterAccountsByStatus(state.accounts, filter, state.connectors)
    .filter(account => (!profile || account.connectorId === profile) && `${account.email} ${profileName(account.connectorId)}`.toLowerCase().includes(search))
    .sort((a, b) => a.email.localeCompare(b.email));
  $('#accounts').replaceChildren(...accounts.map(accountRow));
  $('#account-count').textContent = `Hiển thị ${accounts.length}/${state.accounts.length} phiên tài khoản · ${new Set(state.accounts.map(item => item.email)).size} email khác nhau`;
  $('#account-filter-state').hidden = filter === 'all';
  $('#account-filter-state').textContent = filter === 'all' ? '' : `Đang lọc: ${$('#status-filter').selectedOptions[0]?.textContent || filter}.${filter === 'family-slots' ? ' Chỉ email có gói: quản lý còn chỗ hoặc chưa có nhóm (5 slot); không có gói không được tính. Mỗi email hiện một lần theo kết quả mới nhất; số slot là tổng số chỗ, không phải số email. Đổi profile chỉ thu hẹp các dòng mới nhất này.' : ''}`;
  updateStatFilterSelection();
  $('#empty').hidden = accounts.length > 0;
  $('#reset-account-filters').hidden = !search && !profile && filter === 'all';
  $('#account-empty-title').textContent = state.accounts.length ? 'Không tìm thấy tài khoản phù hợp' : 'Chưa có tài khoản được phát hiện';
  $('#account-empty-description').textContent = state.accounts.length ? 'Thử từ khóa khác hoặc xóa bộ lọc để xem lại toàn bộ danh sách. Dữ liệu tài khoản vẫn được giữ nguyên.'
    : 'Kết nối ít nhất một profile, sau đó bấm “Đồng bộ AI/Family”. Không cần nhập danh sách email.';
  renderRemovedAccounts();
}
const familyTime = new Intl.DateTimeFormat('vi-VN', {
  day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Ho_Chi_Minh',
});
const localMinute = date => new Date(date.getTime() + 7 * 3600000).toISOString().slice(0, 16);
const familyDate = iso => iso ? familyTime.format(new Date(iso)) : 'Chưa đặt';
const familyPeriod = period => period.days + ' ngày từ ' + familyDate(period.startsAt);
const familyText = value => accountEmailsHidden ? maskEmailAddresses(value) : value;
const familyStates = {
  active: 'Đang trong nhóm', scheduled: 'Đã hẹn gỡ', queued: 'Chờ gỡ', running: 'Đang xử lý',
  review: 'Cần kiểm tra', ended: 'Đã rời nhóm',
};
let editingMember = null;
let calculatedPeriod = null;
let savingMember = false;

function viewFamilyHistory(email) {
  $('#family-history-member').textContent = familyText(email);
  const periods = state.familyMemberships.filter(item => item.memberEmail === email).reverse();
  $('#family-history-list').replaceChildren(...periods.map(item => {
    const block = node('section', 'family-period');
    block.append(node('h3', 'evidence-title', 'Nhóm của ' + familyText(item.managerEmail)));
    const list = node('ol', 'family-events');
    for (const event of item.history) {
      const entry = node('li');
      entry.append(node('time', 'family-moment', familyDate(event.at)), node('span', '', familyText(event.message)));
      if (event.expiresAt && ['scheduled', 'rescheduled'].includes(event.kind)) {
        if (event.period) entry.append(node('span', 'family-moment', familyPeriod(event.period)));
        entry.append(node('strong', 'family-deadline', 'Hạn gỡ ' + familyDate(event.expiresAt)));
      }
      list.append(entry);
    }
    block.append(list);
    return block;
  }));
  $('#family-history').showModal();
}

function editFamilySchedule(item) {
  if (accountEmailsHidden) {
    notify('Bấm “Hiện email” để kiểm tra đúng thành viên và chủ nhóm trước khi chỉnh lịch.');
    return;
  }
  editingMember = item;
  calculatedPeriod = null;
  $('#family-schedule-form').reset();
  $('#family-duration').open = false;
  $('#family-member-email').textContent = item.memberEmail;
  $('#family-manager-email').textContent = item.managerEmail + ' · ' + profileName(item.connectorId);
  $('#family-current-expiry').textContent = familyDate(item.expiresAt) + (item.period ? ' · ' + familyPeriod(item.period) : '');
  $('#family-schedule-heading').replaceChildren(icon('clock'), item.expiresAt ? 'Thay đổi lịch tự gỡ' : 'Đặt lịch tự gỡ');
  $('#family-schedule-error').textContent = '';
  $('#family-editor').hidden = !item.canSchedule;
  $('#family-save').hidden = !item.canSchedule;
  $('#family-cancel-schedule').hidden = !item.expiresAt;
  $('#family-expiry').disabled = !item.canSchedule;
  $('#family-expiry').value = item.expiresAt ? localMinute(new Date(item.expiresAt)) : '';
  $('#family-expiry').min = localMinute(new Date(Date.now() + 60000));
  $('#family-start').value = localMinute(new Date(Math.max(Date.now(), Date.parse(item.expiresAt) || 0)));
  $('#family-days').value = '30';
  showFamilyDeadline();
  $('#family-schedule').showModal();
}

function showFamilyDeadline() {
  const date = new Date($('#family-expiry').value + '+07:00');
  $('#family-deadline-preview').textContent = Number.isFinite(date.getTime()) ? 'Tự gỡ lúc ' + familyDate(date) + ' (UTC+7)' : '';
}
$('#family-expiry').addEventListener('input', () => {
  calculatedPeriod = null;
  showFamilyDeadline();
});
for (const id of ['family-days', 'family-start']) {
  $('#' + id).addEventListener('input', () => {
    calculatedPeriod = null;
    $('#family-expiry').value = '';
    showFamilyDeadline();
  });
}

$('#family-apply-days').addEventListener('click', () => {
  const start = Date.parse($('#family-start').value + '+07:00');
  const days = $('#family-days').valueAsNumber;
  const end = new Date(start + days * 86400000);
  if (!Number.isInteger(days) || days < 1 || !Number.isFinite(end.getTime()) || end.getUTCFullYear() > 9999) {
    $('#family-schedule-error').textContent = 'Nhập thời điểm bắt đầu và số ngày nguyên dương.';
    return;
  }
  $('#family-schedule-error').textContent = '';
  calculatedPeriod = { startsAt: new Date(start).toISOString(), days };
  $('#family-expiry').value = localMinute(end);
  showFamilyDeadline();
});

async function saveFamilySchedule(expiresAt) {
  if (savingMember || !editingMember) return;
  savingMember = true;
  const controls = $('#family-schedule').querySelectorAll('button');
  for (const control of controls) control.disabled = true;
  try {
    await api('family/schedule', { id: editingMember.id, previousExpiresAt: editingMember.expiresAt,
      expiresAt, period: expiresAt ? calculatedPeriod : null, confirmed: true });
    $('#family-schedule').close();
    notify(expiresAt ? 'Đã hẹn tự gỡ vào ' + familyDate(expiresAt) + ' (giờ Việt Nam).' : 'Đã hủy lịch gỡ.');
    await refresh();
  } catch (error) { $('#family-schedule-error').textContent = error.message; }
  finally {
    savingMember = false;
    for (const control of controls) control.disabled = false;
  }
}
$('#family-close').addEventListener('click', () => $('#family-schedule').close());
$('#family-schedule').addEventListener('cancel', event => { if (savingMember) event.preventDefault(); });
$('#family-schedule').addEventListener('close', () => { editingMember = null; });
$('#family-cancel-schedule').addEventListener('click', () => saveFamilySchedule(null));
$('#family-schedule-form').addEventListener('submit', event => {
  event.preventDefault();
  if (!editingMember?.canSchedule || accountEmailsHidden) return;
  const date = new Date($('#family-expiry').value + '+07:00');
  if (!(date.getTime() > Date.now())) {
    $('#family-schedule-error').textContent = 'Chọn thời điểm trong tương lai hoặc bấm “Tính và điền ngày giờ gỡ”.';
    return;
  }
  saveFamilySchedule(date.toISOString());
});

function familyMemberRow(item) {
  const row = node('tr', 'account-row');
  const person = accountCell('Thành viên', 'account-identity');
  person.append(node('strong', 'email-text', familyText(item.memberEmail)), node('span', 'cell-profile', familyText(item.name)));
  const manager = accountCell('Người quản lý', 'account-plan');
  manager.append(node('strong', 'email-text', familyText(item.managerEmail)), node('span', 'cell-profile', familyText(profileName(item.connectorId))));
  const dates = accountCell('Lần ghi nhận', 'account-family');
  dates.append(node('div', '', 'Đầu tiên ' + familyDate(item.firstSeenAt)),
    node('div', 'family-role', (item.leftAt ? 'Ghi nhận đã rời ' : 'Gần nhất ') + familyDate(item.leftAt || item.lastSeenAt)));
  const status = accountCell('Trạng thái và hạn gỡ', 'account-result');
  const tone = { active: 'badge-green', scheduled: 'badge-violet', review: 'badge-red', ended: 'badge-neutral' };
  const removal = state.jobs.findLast(job => job.kind === 'remove-member' && job.membershipId === item.id);
  const waiting = removal?.verificationAt && removal.status === 'running' && item.jobId === removal.id;
  const checked = removal?.verificationResult && ['review', 'ended'].includes(item.status) && item.message === removal.message;
  const label = waiting || checked ? jobStatusLabel(removal)
    : item.status === 'review' && item.message?.startsWith('Cần xác minh Google.') ? 'Cần xác minh Google'
    : item.endReason === 'removed' ? (item.removedNow ? 'Đã gỡ ngay' : 'Đã gỡ theo lịch') : familyStates[item.status];
  status.append(node('span', 'badge ' + (tone[item.status] || 'badge-amber'), label));
  if (waiting) status.append(node('p', 'family-role-hint', 'Xác minh trong tab Google đang mở trên máy tính. Gmail Center sẽ tự kiểm tra lại danh sách.'));
  if (item.expiresAt && !item.leftAt) status.append(node('div', 'family-deadline', familyDate(item.expiresAt)));
  if (item.status === 'review') status.append(node('p', 'family-role-hint', familyText(item.message)));
  if (!item.canSchedule && !item.leftAt && ['active', 'scheduled'].includes(item.status)) {
    status.append(node('p', 'family-role-hint', 'Đồng bộ lại từ chủ nhóm để xác nhận danh sách và email.'));
  }
  const actions = accountCell('Thao tác', 'account-actions');
  const buttons = node('div', 'row-actions');
  buttons.append(button('Lịch sử', () => viewFamilyHistory(item.memberEmail), 'btn btn-secondary btn-sm', 'archive'));
  if (!item.leftAt && !item.jobId && state.capabilities?.removeNow) {
    const remove = button('Gỡ ngay', () => startRemoval(item), 'btn btn-danger btn-sm');
    remove.dataset.removeNow = item.id;
    remove.disabled = !item.canSchedule || accountEmailsHidden;
    remove.title = accountEmailsHidden ? 'Hiện email trước khi gỡ' : item.canSchedule ? 'Xem lại trước khi gỡ' : 'Đồng bộ lại từ profile chủ nhóm';
    buttons.append(remove);
  }
  if (item.canSchedule || (item.expiresAt && !item.leftAt && item.status !== 'running')) {
    buttons.append(button(item.expiresAt ? 'Xem lịch gỡ' : 'Đặt lịch gỡ', () => editFamilySchedule(item), 'btn btn-secondary btn-sm', 'clock'));
  }
  actions.append(buttons);
  row.append(person, manager, dates, status, actions);
  return row;
}

let planDay = '';
let editingPlan = null;
let savingPlan = false;
const planDialog = $('#plan-date-dialog');
$('#plan-kind').replaceChildren(...Object.entries(MILESTONE_LABELS).map(([kind, label]) => new Option(label, kind)));

function editPlanDate(account, product) {
  if (accountEmailsHidden || savingPlan) return;
  const previous = account.planDates?.[product] || null;
  editingPlan = { id: account.id, product, previous };
  $('#plan-date-owner').textContent = account.email;
  $('#plan-date-product').textContent = PRODUCT_LABELS[product];
  $('#plan-kind').value = previous?.kind || 'expiry';
  $('#plan-date').value = previous?.date || '';
  $('#plan-date-clear').hidden = !previous;
  $('#plan-date-error').textContent = '';
  planDialog.showModal();
}
async function savePlanDate(date) {
  if (savingPlan || !editingPlan || accountEmailsHidden) return;
  savingPlan = true;
  const controls = planDialog.querySelectorAll('button, input, select');
  for (const control of controls) control.disabled = true;
  try {
    await api('family/plan-date', { ...editingPlan, kind: $('#plan-kind').value, date });
    planDialog.close();
    notify(date ? 'Đã lưu ngày theo dõi gói.' : 'Đã xóa ngày nhập tay.');
    await refresh();
  } catch (error) { $('#plan-date-error').textContent = familyText(error.message); }
  finally {
    savingPlan = false;
    for (const control of controls) control.disabled = false;
  }
}
$('#plan-date-form').addEventListener('submit', event => {
  event.preventDefault();
  savePlanDate($('#plan-date').value);
});
$('#plan-date-clear').addEventListener('click', () => savePlanDate(null));
$('#plan-date-close').addEventListener('click', () => planDialog.close());
planDialog.addEventListener('cancel', event => { if (savingPlan) event.preventDefault(); });
planDialog.addEventListener('close', () => {
  editingPlan = null;
  $('#plan-date-owner').textContent = '';
  $('#plan-date-error').textContent = '';
});

function planDateLine({ kind, date }, source) {
  const days = (Date.parse(date) - Date.parse(planDay)) / 86400000;
  const remaining = days > 0 ? `Còn ${days} ngày` : days === 0 ? 'Hôm nay' : `Đã qua ${-days} ngày`;
  const line = node('div', 'owner-plan-date');
  const value = node('time', '', date.split('-').reverse().join('/'));
  value.dateTime = date;
  line.append(node('span', '', MILESTONE_LABELS[kind]), value,
    node('span', days <= 7 ? 'plan-attention' : 'plan-remaining', remaining),
    node('span', source === 'Nhập tay' ? 'plan-manual' : '', source));
  return line;
}

function ownerProduct(account, product) {
  const one = account.subscription?.plan === product ? account.subscription : null;
  const payment = account.payments?.items?.find(item => item.product === product);
  const source = payment?.source === 'subscriptions' ? 'Tài khoản Google' : 'Google Payments';
  const manual = account.planDates?.[product];
  const row = node('div', 'owner-product');
  row.dataset.product = product;
  const info = node('div', 'owner-product-info');
  const gb = payment?.storageTotalGb ?? one?.storageTotalGb;
  const quota = gb ? ' · ' + (gb % 1024 === 0 ? gb / 1024 + ' TB' : gb + ' GB') : '';
  info.append(node('strong', '', PRODUCT_LABELS[product] + quota + (payment?.familyPlan ? ' · Gói gia đình' : '')));
  if (!one && !payment) {
    info.append(node('span', 'plan-attention', 'Chỉ còn ngày nhập tay. Chưa thấy gói trong lần đọc gần nhất.'));
  } else {
    const states = [];
    if (payment) states.push(source + ' · ' + LABELS.subscriptionStatus[payment.status]);
    if (one && (!payment || (one.status !== 'unknown' && one.status !== payment.status))) {
      states.push('Google One · ' + (one.status === 'unknown' ? 'Chưa rõ trạng thái' : LABELS.subscriptionStatus[one.status]));
    }
    if (one?.source === 'family') states.push(LABELS.source.family);
    info.append(node('span', '', states.join(' / ')));
  }
  const dates = node('div', 'owner-product-dates');
  const googleDate = one?.dateLabel && subscriptionMilestone(one.dateLabel);
  const paymentsDate = payment?.milestone;
  if (paymentsDate) dates.append(planDateLine(paymentsDate, source));
  if (googleDate && (paymentsDate?.kind !== googleDate.kind || paymentsDate?.date !== googleDate.date)) {
    dates.append(planDateLine(googleDate, 'Google One'));
    if (paymentsDate?.kind === googleDate.kind) dates.append(node('span', 'plan-attention', 'Hai nguồn ghi ngày khác nhau. Hãy kiểm tra lại.'));
  }
  if (!paymentsDate && !googleDate && !manual) dates.append(node('span', '', 'Chưa đọc được ngày từ Google'));
  if (manual) dates.append(planDateLine(manual, 'Nhập tay'));
  const action = manual ? 'Sửa ngày' : 'Nhập ngày';
  const edit = button(action, () => editPlanDate(account, product), 'btn btn-secondary btn-sm owner-plan-edit', 'clock');
  edit.setAttribute('aria-label', familyText(`${action} · ${PRODUCT_LABELS[product]} · ${account.email}`));
  edit.disabled = accountEmailsHidden || !state.capabilities?.ownerPlans;
  row.append(info, dates, edit);
  return row;
}

const dialog = $('#family-invite-dialog');
const managerSelect = $('#invite-manager');
let draft = null, sending = false, inviteRequested = false, latestAction = '';
const managers = () => state.accounts.filter(a => a.family?.role === 'manager' && a.family.status === 'member');
const slots = family => Number.isInteger(family.count) && Number.isInteger(family.pendingCount) ? 6 - family.count - family.pendingCount : null;
const capacity = family => slots(family) === null ? 'Chưa rõ số chỗ' : slots(family) ? 'Còn ' + slots(family) + ' chỗ' : 'Đã đủ 6/6 chỗ';
function issueFor(account, removing = false) {
  if (!account) return managers().length ? 'Chọn chủ nhóm để kiểm tra chỗ trống.' : 'Hãy đồng bộ tài khoản chủ nhóm trước.';
  const { family, connectorId, email } = account;
  const connector = state.connectors.find(c => c.id === connectorId);
  const health = connector?.health;
  const issues = [];
  if (!removing && !slots(family)) issues.push(capacity(family) + ' (đã tính lời mời chờ).');
  if (!hubConnected || !state.capabilities?.familyInvites) issues.push('Khởi động lại trung tâm 2.8.0.');
  // The center opens a closed profile itself when it can clean up the window afterwards.
  if (!connector?.online && !(connector?.inventoryId && health?.managedBatchWindows && health.executionProtocol === 1)) issues.push('Mở profile chủ nhóm.');
  if (!(removing ? health?.familySchedules : health?.familyInvites) || health.executionProtocol !== 1) issues.push('Tải lại tiện ích 2.8.0 trong profile này.');
  else if (!health.ready) issues.push('Cấp quyền đồng bộ Google cho tiện ích.');
  if (account.session !== 'verified' || account.unavailable || account.errors?.family || !family.checkedAt || family.provenance !== 'page-auto'
    || pageKind(family.pageUrl) !== 'family' || !isVerifiedFamilyRoster(family, email)
    || (!removing && family.roster.members.some(m => m.status === 'pending' && !m.email))) issues.push('Đồng bộ lại để xác minh các email.');
  if (state.scheduler?.paused) issues.push('Tiếp tục cấp lượt trong Hàng đợi.');
  if (state.jobs.some(j => j.connectorId === connectorId && ['running','queued'].includes(j.status))
    || state.scheduler?.slots?.some(s => s.connectorId === connectorId)) issues.push('Chờ profile hoàn tất lượt hiện tại.');
  return issues.join(' ');
}
function checkDraft() {
  const account = managers().find(a => a.id === managerSelect.value);
  let issue = issueFor(account, Boolean(draft?.removal));
  if (draft && (account?.id !== draft.id || account?.email !== draft.email || account?.connectorId !== draft.connectorId
    || account?.family.checkedAt !== draft.checkedAt)) issue = 'Nhóm đã thay đổi. Đóng và kiểm tra lại.';
  if (draft?.removal) {
    const previous = draft.removal;
    const row = state.familyMemberships.find(r => r.id === previous.id);
    if (!row?.canSchedule || row.jobId || row.lastSeenAt !== previous.lastSeenAt || row.expiresAt !== previous.previousExpiresAt
      || row.memberEmail !== previous.memberEmail || row.managerEmail !== previous.managerEmail || row.connectorId !== previous.connectorId) {
      issue = 'Lịch hoặc thành viên đã thay đổi. Đóng và kiểm tra lại.';
    }
  }
  $('#invite-hint').textContent = issue || capacity(account.family) + ' sau khi tính cả lời mời đang chờ.';
  $('#invite-hint').classList.toggle('is-blocked', Boolean(issue));
  $('#invite-review').disabled = Boolean(issue || sending || draft);
  $('#invite-confirm').disabled = Boolean(issue || sending || !draft);
  if (draft) $('#invite-error').textContent = issue;
  return issue ? null : account;
}
function showDraft(account, memberEmail, removal = null) {
  draft = account ? { id: account.id, email: account.email, connectorId: account.connectorId, checkedAt: account.family.checkedAt, memberEmail, removal } : null;
  $('#invite-fields').hidden = $('#invite-review').hidden = Boolean(draft);
  $('#invite-email').disabled = Boolean(draft);
  $('#invite-summary').hidden = $('#invite-confirm').hidden = !draft;
  $('#invite-heading').textContent = removal ? 'Gỡ khỏi nhóm Family ngay?' : draft ? 'Kiểm tra lời mời' : 'Mời thành viên';
  $('#invite-back').textContent = draft && !removal ? 'Chỉnh sửa' : 'Hủy';
  $('#invite-confirm').textContent = removal ? 'Xác nhận gỡ ngay' : 'Xác nhận gửi';
  $('#invite-confirm').classList.toggle('danger', Boolean(removal));
  $('#invite-note').textContent = removal ? 'Thành viên sẽ mất quyền lợi chia sẻ của nhóm. Google có thể gửi email thông báo.'
    + (removal.previousExpiresAt ? ' Bạn đang yêu cầu gỡ trước lịch đã đặt.' : '') : 'Google sẽ gửi lời mời vào nhóm. Người nhận cần tự chấp nhận.';
  $('#invite-error').textContent = '';
  $('#invite-to').textContent = memberEmail || '';
  $('#invite-owner').textContent = account?.email || '';
  $('#invite-profile').textContent = account ? profileName(account.connectorId) : '';
  checkDraft();
}
function startRemoval(item) {
  const account = managers().find(a => a.email === item.managerEmail && a.connectorId === item.connectorId);
  if (!account) return notify('Cần đồng bộ lại chủ nhóm.', true);
  openInvitation(account.id, item);
}
function openInvitation(accountId, item) {
  if (accountEmailsHidden) return notify('Bấm Hiện email để xác nhận đúng người nhận.', true);
  if (sending || dialog.open) return;
  const accounts = managers();
  const matches = accounts.filter(a => a.email === $('#family-manager').value);
  managerSelect.replaceChildren(new Option('Chọn chủ nhóm…',''), ...accounts.map(a => new Option(a.email + ' · ' + capacity(a.family) + ' · ' + profileName(a.connectorId), a.id)));
  managerSelect.value = accountId || (matches.length === 1 ? matches[0].id : accounts.length === 1 ? accounts[0].id : '');
  $('#invite-email').value = '';
  if (item) showDraft(accounts.find(a => a.id === accountId), item.memberEmail, {
    id: item.id, managerEmail: item.managerEmail, memberEmail: item.memberEmail, connectorId: item.connectorId,
    previousExpiresAt: item.expiresAt, lastSeenAt: item.lastSeenAt, confirm: true });
  else showDraft(null);
  dialog.showModal();
  $(item ? '#invite-back' : managerSelect.value ? '#invite-email' : '#invite-manager').focus();
}
$('#family-invite-open').addEventListener('click', () => openInvitation());
managerSelect.addEventListener('change', () => showDraft(null));
$('#invite-close').addEventListener('click', () => { if (!sending) dialog.close(); });
dialog.addEventListener('cancel', event => { if (sending) event.preventDefault(); });
dialog.addEventListener('close', () => {
  draft = null;
  managerSelect.replaceChildren();
  for (const id of ['invite-hint','invite-error','invite-to','invite-owner','invite-profile']) $('#' + id).textContent = '';
  $('#invite-email').value = '';
});
$('#invite-back').addEventListener('click', () => {
  if (sending) return;
  if (!draft || draft.removal) return dialog.close();
  showDraft(null);
  $('#invite-email').focus();
});
$('#family-invite-form').addEventListener('submit', event => {
  event.preventDefault();
  if (draft || sending || accountEmailsHidden) return;
  const account = checkDraft();
  if (!account) return;
  try {
    const raw = $('#invite-email').value.trim().toLowerCase();
    const member = normalizeEmail(raw);
    if (member !== raw || raw.length > 254 || /\*|\.\.|^\.|\.@/.test(raw)) throw new Error('Email người nhận không hợp lệ.');
    if (account.family.roster.members.some(m => m.status !== 'expired' && m.email === member)) throw new Error('Email đã tham gia hoặc đang chờ chấp nhận lời mời.');
    showDraft(account, member);
    $('#invite-back').focus();
  } catch (error) { $('#invite-error').textContent = error.message; }
});
$('#invite-confirm').addEventListener('click', async () => {
  if (!draft || sending || accountEmailsHidden || !dialog.open || !checkDraft()) return;
  const { id, memberEmail, removal } = draft;
  sending = true;
  $('#invite-confirm').disabled = $('#invite-back').disabled = $('#invite-close').disabled = true;
  try {
    const result = await api(removal ? 'family/remove-now' : 'family/invite', removal || { id, memberEmail, confirm: true });
    latestAction = result.jobId;
    dialog.close();
    notify('Đã xếp yêu cầu. Chờ tiện ích xác nhận kết quả từ Google.');
    await refresh();
  } catch (error) {
    dialog.close();
    notify(error.message + ' Kiểm tra hàng đợi trước khi thử lại.', true);
  } finally {
    sending = false;
    $('#invite-back').disabled = $('#invite-close').disabled = false;
  }
});
function renderInvitation() {
  if (dialog.open) {
    if (accountEmailsHidden) dialog.close();
    else checkDraft();
  }
  if (inviteRequested && hubConnected) { inviteRequested = false; openInvitation(); }
  const jobs = state.jobs.filter(job => job.kind === 'invite-member' || job.immediate);
  const job = jobs.find(j => j.id === latestAction) || jobs.at(-1);
  const feedback = $('#invite-feedback');
  feedback.hidden = !job;
  if (!job) return;
  const status = !hubConnected ? 'Mất kết nối, chưa xác nhận trạng thái mới nhất.' :
    ['queued','running'].includes(job.status) ? jobStatusLabel(job) : job.message || jobStatusLabel(job);
  feedback.dataset.result = job.status === 'done' ? 'done' : ['queued','running'].includes(job.status) ? 'pending' : 'review';
  $('#invite-status').textContent = familyText((job.immediate ? 'Gỡ ngay ' : 'Mời ') + job.memberEmail + ' · Nhóm ' + job.email + ' · ' + status);
}
function ownerPlan(account) {
  const { connectorId, email, subscription, payments, errors } = account;
  const connector = state.connectors.find(item => item.id === connectorId);
  const block = node('section', 'owner-plan');
  const heading = node('div', 'owner-plan-heading');
  const identity = node('div');
  const checked = [familyText(profileName(connectorId))];
  if (subscription?.checkedAt) checked.push('Google One ' + familyDate(subscription.checkedAt));
  if (payments?.checkedAt) checked.push('Gói đăng ký ' + familyDate(payments.checkedAt));
  identity.append(node('h3', '', familyText(email)), node('span', '', checked.join(' · ')));
  const actions = node('div', 'button-group');
  const sync = button('Đồng bộ', () => queue({ connectorId, email, kind: 'sync' }), 'btn btn-secondary btn-sm', 'sync');
  sync.disabled = !connector;
  sync.setAttribute('aria-label', 'Đồng bộ gói và Family · ' + familyText(email));
  actions.append(sync);
  const invite = button('Mời', () => openInvitation(account.id), 'btn btn-secondary btn-sm', 'plus');
  invite.dataset.inviteManager = account.id;
  actions.append(invite);
  if (connector?.health?.version === CONNECTOR_VERSION && state.capabilities?.ownerPlans) {
    for (const [target, label] of [['subscriptions', 'Xem gói Google'], ['payments', 'Google Payments']]) {
      const open = button(label, () => queue({ connectorId, email, kind: 'open', target }), 'btn btn-secondary btn-sm', 'external');
      open.dataset.target = target;
      open.setAttribute('aria-label', `${label} · ${familyText(email)}`);
      actions.append(open);
    }
  }
  heading.append(identity, actions);
  block.append(heading);
  const warnings = [];
  if (errors?.family || account.unavailable || account.session === 'signed-out') warnings.push('Cần xác nhận lại chủ nhóm.');
  if (errors?.subscription) warnings.push('Không cập nhật được gói Google One.');
  if (errors?.payments) warnings.push(familyText(errors.payments));
  if (warnings.length) block.append(node('p', 'plan-attention', 'Dữ liệu có thể đã cũ. ' + warnings.join(' ')));
  if (payments?.warning || payments?.incomplete) {
    block.append(node('p', 'plan-attention', familyText(payments.warning || 'Chưa đọc đủ các gói đăng ký.')));
  }
  const products = new Set([subscription?.plan, ...(payments?.items || []).map(item => item.product), ...Object.keys(account.planDates || {})]
    .filter(product => Object.hasOwn(PRODUCT_LABELS, product)));
  for (const product of products) block.append(ownerProduct(account, product));
  if (!products.size) {
    block.append(node('p', '', subscription?.plan === 'none' ? 'Không có gói Google One / AI. Chưa thấy gói khác.' : 'Chưa đọc được gói. Bấm “Đồng bộ” để kiểm tra lại.'));
  }
  return block;
}

function renderOwnerPlans(sources) {
  planDay = localMinute(new Date()).slice(0, 10);
  if (accountEmailsHidden && planDialog.open) planDialog.close();
  $('#family-plan-count').textContent = sources.length ? `${sources.length} chủ nhóm` : '';
  const hints = [];
  if (!sources.length) hints.push('Đồng bộ tài khoản chủ nhóm để xem gói đăng ký.');
  else {
    if (!state.capabilities?.ownerPlans) hints.push('Khởi động lại trung tâm để dùng tính năng theo dõi ngày.');
    else if (sources.some(account => !account.payments && !account.errors?.payments)) hints.push('Bấm “Đồng bộ” ở từng chủ nhóm để cập nhật gói và ngày từ Tài khoản Google.');
    if (accountEmailsHidden) hints.push('Bấm “Hiện email” để nhập hoặc sửa ngày.');
  }
  $('#family-plan-hint').hidden = !hints.length;
  $('#family-plan-hint').textContent = hints.join(' ');
  $('#family-plan-list').replaceChildren(...sources.map(ownerPlan));
  $('#family-plan-list').hidden = !sources.length;
}

function renderFamily() {
  const all = state.familyMemberships || [];
  const latestByManager = new Map();
  for (const account of state.accounts) {
    if (account.family?.role !== 'manager') continue;
    const previous = latestByManager.get(account.email);
    if (!previous || (account.family.checkedAt || '') > (previous.family.checkedAt || '')) {
      latestByManager.set(account.email, account);
    }
  }
  const toggle = $('#toggle-family-emails');
  if (accountEmailsHidden && $('#family-schedule').open && !savingMember) $('#family-schedule').close();
  setButtonContent(toggle, accountEmailsHidden ? 'Hiện email' : 'Ẩn email', accountEmailsHidden ? 'eye' : 'eye-off');
  toggle.setAttribute('aria-pressed', String(accountEmailsHidden));
  const select = $('#family-manager');
  const last = select.value;
  const managers = new Set([...all.map(row => row.managerEmail), ...latestByManager.keys()]);
  const sorted = [...managers].sort();
  if (select.options.length !== sorted.length + 1 || sorted.some((email, index) =>
    select.options[index + 1].value !== email || select.options[index + 1].text !== familyText(email))) {
    select.replaceChildren(new Option('Tất cả nhóm', ''), ...sorted.map(email => new Option(familyText(email), email)));
    if (managers.has(last)) select.value = last;
  }
  const query = $('#family-search').value.trim().toLowerCase();
  const filter = $('#family-filter').value;
  const sources = [...latestByManager.values()].filter(account => !select.value || account.email === select.value);
  // A previous manager still belongs in membership history. A newer result
  // from another profile can rule that email out as a current plan owner.
  const currentManagers = new Set(sources);
  for (const { email, family } of state.accounts) {
    const owner = latestByManager.get(email);
    if (owner && family?.checkedAt && family.checkedAt >= owner.family.checkedAt && family.role !== 'manager') currentManagers.delete(owner);
  }
  renderOwnerPlans([...currentManagers]);
  renderInvitation();
  const needsReload = sources.filter(account => {
    const health = state.connectors.find(connector => connector.id === account.connectorId)?.health;
    return health && (!health.familySchedules || health.version !== CONNECTOR_VERSION);
  });
  const upgrade = $('#family-upgrade');
  upgrade.hidden = Boolean(state.capabilities?.familySchedules) && !needsReload.length;
  upgrade.textContent = !state.capabilities?.familySchedules
    ? 'Khởi động lại trung tâm và tải lại tiện ích trong profile chủ nhóm để đồng bộ danh sách Family.'
    : `Tải lại Gmail Center v${CONNECTOR_VERSION} trong profile của ${needsReload.map(account => familyText(account.email)).join(', ')} rồi đồng bộ lại email chủ nhóm.`;
  const matches = (owner, email, name) => (!select.value || owner === select.value)
    && [email, name, owner].some(value => (value || '').toLowerCase().includes(query));
  const rows = all.filter(item => matches(item.managerEmail, item.memberEmail, item.name)
    && (filter === 'all' || (filter === 'current' && !item.leftAt) || item.status === filter
      || (filter === 'scheduled' && ['queued', 'running'].includes(item.status)))).reverse();
  $('#family-reset').hidden = !query && !select.value && filter === 'all';
  const other = [];
  const unresolvedSources = new Set();
  let unresolvedCount = 0;
  if (filter === 'all' || filter === 'current') for (const source of sources) {
    for (const person of source.family.roster?.members || []) {
      if (person.role === 'manager') continue;
      if (person.status === 'active' && person.email && all.some(item => item.managerEmail === source.email && item.memberEmail === person.email)) continue;
      if (filter === 'current' && person.status !== 'active') continue;
      if (!matches(source.email, person.email, person.name)) continue;
      if (person.status === 'active') {
        unresolvedCount++;
        unresolvedSources.add(source);
      }
      const detailLabel = typeof person.detailStatus === 'string' && Object.hasOwn(FAMILY_MEMBER_DETAIL_LABELS, person.detailStatus)
        ? FAMILY_MEMBER_DETAIL_LABELS[person.detailStatus] : '';
      const status = {
        active: !person.email ? detailLabel || 'Chưa đọc được email' : person.role !== 'member' ? 'Chưa xác nhận vai trò' : 'Chưa xác nhận trong lịch sử',
        pending: 'Đang chờ nhận lời', expired: 'Lời mời hết hạn',
      };
      const entry = node('li');
      entry.append(node('strong', '', familyText(person.name || person.email || 'Thành viên chưa rõ tên')));
      if (person.name && person.email) entry.append(node('div', '', familyText(person.email)));
      entry.append(node('div', 'family-moment', `${status[person.status]} · Nhóm của ${familyText(source.email)}`));
      other.push(entry);
    }
  }
  const emailCount = new Set(rows.map(row => row.memberEmail)).size;
  $('#family-count').textContent = `${rows.length} lần tham gia · ${emailCount} email${unresolvedCount ? ` · ${unresolvedCount} thành viên cần đối chiếu` : ''}`;
  $('#family-list').replaceChildren(...rows.map(familyMemberRow));
  $('#family-table').hidden = !rows.length;
  $('#family-empty').hidden = Boolean(rows.length || other.length);
  const syncHint = 'Vào Tài khoản Google, bấm “Đồng bộ” trên dòng email chủ nhóm để cập nhật danh sách.';
  let emptyHeading = 'Chưa đồng bộ danh sách thành viên';
  let emptyNote = syncHint;
  if (query || !['all', 'current'].includes(filter)) {
    emptyHeading = 'Không có kết quả phù hợp';
    emptyNote = 'Thử tìm email khác hoặc xóa bộ lọc.';
  } else if (sources.length && sources.every(account => account.family.roster?.complete && account.family.count === 1 && !account.errors?.family)) {
    emptyHeading = 'Chưa thấy thành viên khác';
    emptyNote = 'Lần đồng bộ gần nhất chỉ ghi nhận người quản lý trong nhóm.';
  } else if (sources.some(account => account.family.roster)) {
    emptyHeading = 'Chưa ghi nhận email thành viên';
  } else if (sources.some(account => account.family.checkedAt || account.errors?.family)) {
    emptyHeading = 'Chưa đọc được danh sách thành viên';
  }
  $('#family-empty-heading').textContent = emptyHeading;
  $('#family-empty-note').textContent = emptyNote;
  const otherDetails = $('#family-other');
  if (otherDetails.hidden && other.length && !rows.length) otherDetails.open = true;
  otherDetails.hidden = !other.length;
  $('#family-other-summary').textContent = filter === 'current'
    ? `Thành viên cần đối chiếu (${other.length})` : `Lời mời và thành viên cần đối chiếu (${other.length})`;
  const detailsNote = $('#family-other-note');
  detailsNote.hidden = !unresolvedCount;
  detailsNote.replaceChildren(syncHint);
  const labels = Object.values(FAMILY_DETAIL_COUNTS);
  for (const source of unresolvedSources) {
    // Only reuse the fixed diagnostic counts from evidence. Family evidence can also contain page text.
    const report = source.family.evidence?.find(line => typeof line === 'string'
      && line.startsWith(FAMILY_DETAIL_EVIDENCE_PREFIX)
      && line.slice(FAMILY_DETAIL_EVIDENCE_PREFIX.length).split(' · ').every(part => {
        const match = /^(?:[1-9]|1[0-2]) (.+)$/.exec(part);
        return match && labels.includes(match[1]);
      }));
    if (!report) continue;
    const prefix = unresolvedSources.size > 1 ? familyText(source.email) + ' · ' : '';
    detailsNote.append(node('span', 'family-moment', prefix + report));
  }
  $('#family-other-list').replaceChildren(...other);
}
for (const id of ['family-search', 'family-manager', 'family-filter']) {
  $('#' + id).addEventListener(id === 'family-search' ? 'input' : 'change', renderFamily);
}
$('#family-reset').addEventListener('click', () => {
  $('#family-search').value = '';
  $('#family-manager').value = '';
  $('#family-filter').value = 'all';
  renderFamily();
});
$('#toggle-family-emails').addEventListener('click', () => $('#toggle-account-emails').click());

function jobCard({ job, phase, slotOnly = false }) {
  if (accountEmailsHidden && ['invite-member', 'remove-member'].includes(job.kind)) {
    job = { ...job, email: familyText(job.email), memberEmail: familyText(job.memberEmail), message: familyText(job.message || '') };
  }
  const kinds = { sync: 'Đồng bộ AI/Family', discover: 'Chỉ tìm email', open: 'Mở trang', 'remove-member': 'Gỡ khỏi Family · ' + job.memberEmail };
  kinds['invite-member'] = 'Mời vào Family · ' + job.memberEmail;
  const connector = state.connectors.find(item => item.id === job.connectorId);
  const fresh = hubConnected && !slotOnly && phase === 'running' && !job.stalled && connector?.online;
  const reason = jobWaitReason(job, state.scheduler, connector);
  const result = jobReadStatus(job);
  const measured = jobProgress(job);
  const discoveryWarning = jobDiscoveryWarning(job);
  const resultTone = result === 'error' ? 'badge-red' : result === 'partial' ? 'badge-amber' : result === 'done' && job.kind === 'sync' ? 'badge-green' : 'badge-neutral';
  const tone = phase === 'finished' ? resultTone : phase === 'cleanup' || phase === 'running' && !fresh ? 'badge-amber' : phase === 'running' ? 'job-badge-running' : 'badge-neutral';
  const label = phase === 'cleanup' ? 'Chờ dọn tab · chưa trả lượt'
    : phase === 'running' && !fresh ? hubConnected ? 'Chưa có cập nhật mới' : 'Trạng thái đã lưu'
      : phase === 'queued' ? reason === 'offline' ? 'Chờ mở lại profile' : jobStatusLabel({ ...job, waitReason: reason }) : jobStatusLabel(job);
  const iconName = phase === 'running' ? fresh ? 'sync' : 'warning' : phase === 'queued' ? reason === 'paused' ? 'pause' : 'clock'
    : phase === 'cleanup' ? 'clock' : ['partial', 'error'].includes(result) ? 'warning' : result === 'interrupted' ? 'close' : result !== 'done' ? 'info' : job.kind === 'discover' ? 'search' : job.kind === 'open' ? 'external' : 'check';
  const card = node('article', `job job-${phase}`);
  card.dataset.jobId = job.id; card.dataset.phase = phase;
  if (result) card.dataset.result = result;
  const heading = node('div', 'job-header');
  const identity = node('div', 'job-identity');
  const target = job.kind === 'open' ? ` · ${{ one: 'Google AI', family: 'Family', gmail: 'Gmail' }[job.target] || 'Trang Google'}` : '';
  identity.append(node('h3', 'job-title', familyText(profileName(job.connectorId))), node('p', 'job-kind', `${job.lane ? `Luồng ${job.lane} · ` : ''}${slotOnly ? 'Lượt kiểm tra chưa được trả' : kinds[job.kind] || job.kind}${target}${job.email ? ` · ${job.email}` : ''}`));
  const badge = node('span', `badge job-status ${tone}`);
  badge.append(icon(iconName, fresh ? 'is-spinning' : ''), document.createTextNode(label));
  heading.append(identity, badge); card.append(heading);
  if (phase === 'cleanup') {
    if (!slotOnly) {
      const outcome = node('p', `job-result ${resultTone}`); outcome.append(icon(['partial', 'error'].includes(result) ? 'warning' : 'info'), document.createTextNode(`Kết quả: ${jobStatusLabel(job)}`)); card.append(outcome);
    }
    card.append(node('p', 'job-explanation', 'Lệnh đã kết thúc nhưng vẫn giữ lượt tới khi bộ kết nối xác nhận đã đóng tab kiểm tra. Nếu profile đang tắt, mở lại để dọn tab; chưa cấp lượt tiếp theo.'));
  }
  const message = job.kind === 'sync' && result === 'done' && measured && measured.completed === measured.total
    ? `Đã đọc Google AI/One và Family cho ${measured.completed} tài khoản trong lần kiểm tra này.`
    : discoveryWarning ? (job.message || '').split('Danh sách có thể chưa đầy đủ:')[0].trim() : job.message;
  if (message && phase !== 'queued') card.append(node('p', 'job-message', `${phase === 'running' && !fresh ? 'Báo cáo gần nhất: ' : ''}${message}`));
  if (discoveryWarning) {
    const note = node('details', 'job-discovery');
    note.append(node('summary', '', 'Lưu ý tìm email: chưa xác nhận đủ danh sách profile'), node('p', '', discoveryWarning));
    card.append(note);
  }
  if (job.windowCleanup) card.append(node('p', 'job-window-cleanup', ({ 'closed-owned-window': 'Đã đóng cửa sổ đồng bộ tự mở.', 'kept-user-window': 'Giữ cửa sổ có tab người dùng; chỉ dọn phần do công cụ tạo.', 'not-owned': 'Không đóng cửa sổ mở sẵn của người dùng.', 'already-closed': 'Cửa sổ đồng bộ đã được đóng trước đó.' })[job.windowCleanup] || ''));
  if (phase === 'running' && !fresh) card.append(node('p', 'job-explanation', hubConnected
    ? 'Bộ kết nối chưa gửi tiến độ mới hoặc profile chưa liên lạc. Lượt vẫn được giữ để tránh chạy chồng; không xác nhận tác vụ còn chạy.'
    : 'Mất kết nối trung tâm. Đây là báo cáo đã lưu, không phải tiến độ trực tiếp.'));
  if (phase === 'queued') {
    const waits = {
      'starting-profile': 'Đã dành một luồng cho profile này. Chờ bộ kết nối xác thực và nhận lệnh, tối đa 90 giây; chưa xác nhận đã đọc Google. Không mở profile thứ ba khi cả hai luồng còn giữ.',
      offline: 'Profile chưa liên lạc. Mở lại profile để nhận lệnh; không cần ghép mã lại.',
      paused: 'Đang tạm dừng cấp lượt mới. Bấm “Tiếp tục cấp lượt” khi muốn chạy các lệnh chờ.',
      cleanup: 'Lượt trước chưa xác nhận dọn xong tab. Lệnh này chưa được chạy.',
      'other-profile': 'Đang chờ luồng trống. Các luồng còn lại đang kiểm tra hoặc dọn cửa sổ; lệnh này chưa mở trang kiểm tra.',
      upgrade: `Cần Reload extension v${CONNECTOR_VERSION} để nhận lệnh với giao thức dọn tab.`,
    };
    const receiveWait = connector?.health?.immediateCommands && state.capabilities?.immediateCommands
      ? 'Đã báo lệnh trực tiếp tới bộ kết nối; đang chờ profile xác thực và nhận lượt. Nếu vừa mất kết nối, nền sẽ tự nối lại; chưa coi là đã mở trang.'
      : `Bộ kết nối chưa hỗ trợ kênh báo lệnh trực tiếp hoặc trung tâm còn cũ; có thể phải chờ nhịp nền 30 giây. Cập nhật v${CONNECTOR_VERSION} và khởi động lại trung tâm để nhận lệnh nhanh.`;
    card.append(node('p', 'job-wait', waits[reason] || receiveWait));
  }
  if (job.kind === 'discover') card.append(node('p', 'job-explanation', 'Lệnh này không đọc gói AI hoặc Family. Muốn cập nhật hai mục đó, dùng “Đồng bộ AI/Family”.'));
  if (measured) {
    const progress = node('progress'); progress.max = measured.total; progress.value = measured.completed;
    const description = result === 'done' ? `${measured.completed}/${measured.total} tài khoản đã đọc AI/Family trong lần kiểm tra này`
      : `${measured.completed}/${measured.total} tài khoản đã xử lý, không đồng nghĩa đọc thành công`;
    progress.setAttribute('aria-label', description); progress.setAttribute('aria-valuetext', description);
    card.append(progress, node('p', 'job-progress-caption', result === 'done' ? description : `${measured.completed}/${measured.total} tài khoản đã xử lý · xem kết quả từng mục.`));
  } else if (phase === 'running' && job.kind === 'sync') card.append(node('p', 'job-progress-caption', 'Chưa có tổng số tài khoản được báo cáo. Không ước lượng phần trăm tiến trình.'));
  if (slotOnly) card.append(node('p', 'job-time', `Lượt do bộ điều phối ghi nhận${job.createdAt ? ` lúc ${time(job.createdAt)}` : ''}; kết quả lệnh không có trong danh sách hiện tại.`));
  else card.append(node('p', 'job-time', `Tạo ${time(job.createdAt)} · Cập nhật ${time(job.updatedAt || job.createdAt)}${job.finishedAt ? ` · Kết thúc ${time(job.finishedAt)}` : ''}`));
  if (['queued', 'running'].includes(job.status) && !job.authorizedAt) {
    const cancel = button('Hủy lệnh', async () => { cancel.disabled = true; try { await api('cancel', { id: job.id }); await refresh(); } finally { cancel.disabled = !hubConnected; } }, 'btn btn-danger btn-sm', 'close');
    cancel.disabled = !hubConnected;
    cancel.setAttribute('aria-label', `Hủy lệnh ${kinds[job.kind]}: ${familyText(profileName(job.connectorId))}`);
    card.append(cancel);
  }
  return card;
}

function renderJobs() {
  const view = queueView(state.jobs, state.scheduler?.slots);
  const summaries = [['queued', 'Đang chờ', 'clock'], ['running', 'Đang kiểm tra', 'sync'], ['cleanup', 'Chờ dọn tab', 'queue'], ['finished', 'Đã kết thúc', 'archive']];
  $('#queue-summary').replaceChildren(...summaries.map(([phase, label, mark]) => {
    const item = node('div', `queue-stat queue-stat-${phase}`); item.dataset.phase = phase;
    const title = node('span'); title.append(icon(mark), document.createTextNode(label));
    item.append(title, node('strong', '', String(view.counts[phase]))); return item;
  }));
  $('#queue-state').textContent = !hubConnected ? 'Mất kết nối trung tâm · các số liệu dưới đây là trạng thái đã lưu, có thể đã cũ.'
    : !view.active.length && !view.historyCount ? 'Chưa có lệnh. Bấm “Đồng bộ AI/Family” để bắt đầu.'
      : `${view.active.length} lệnh chưa trả lượt / đang chờ. ${state.scheduler?.paused ? 'Đã tạm dừng cấp lượt mới. ' : ''}Lệnh đang hoạt động luôn hiện trước lịch sử; số “đã kết thúc” tính trên dữ liệu trung tâm đang trả về, không đồng nghĩa tất cả thành công.`;
  const groups = [];
  if (view.active.length) {
    const active = node('section', 'job-group jobs-active'); active.setAttribute('aria-label', 'Lệnh đang hoạt động và chờ nhận');
    active.append(node('h3', 'job-group-heading', `Đang hoạt động & chờ nhận (${view.active.length})`), ...view.active.map(jobCard)); groups.push(active);
  }
  if (view.historyCount) {
    const history = node('section', 'job-group jobs-history'); history.setAttribute('aria-label', 'Lịch sử lệnh đã kết thúc');
    history.append(node('h3', 'job-group-heading', `Lịch sử · ${view.history.length}/${view.historyCount} lệnh gần nhất`), ...view.history.map(jobCard)); groups.push(history);
  }
  $('#jobs').replaceChildren(...groups);
  if (!groups.length) $('#jobs').append(node('p', 'job-empty', 'Chưa có lệnh đồng bộ.'));
}
let createdSecret = '';
function renderRemoteKeys() {
  const keys = state.remoteKeys || [];
  const when = value => value ? new Date(value).toLocaleString('vi-VN') : 'chưa dùng';
  $('#remote-keys').replaceChildren(...keys.map(key => {
    const row = node('div', 'remote-key-row');
    row.append(node('strong', '', key.name), node('span', 'remote-key-meta', `Tạo ${when(key.createdAt)} · Dùng gần nhất ${when(key.lastUsedAt)}`));
    const revoke = node('button', 'btn btn-secondary btn-sm', 'Thu hồi');
    revoke.type = 'button';
    revoke.addEventListener('click', async () => {
      if (!confirm(`Thu hồi khóa “${key.name}”? Thiết bị dùng khóa này sẽ mất quyền điều khiển ngay.`)) return;
      try { await api('remote-keys/revoke', { id: key.id }); await refresh(); notify('Đã thu hồi khóa điều khiển.'); }
      catch (error) { notify(error.message, true); }
    });
    row.append(revoke);
    return row;
  }));
  if (!keys.length) $('#remote-keys').append(node('p', 'job-empty', 'Chưa có khóa điều khiển.'));
  const access = state.remoteAccess;
  // Keep what the user is typing; fill only an untouched form.
  if (document.activeElement?.closest('#remote-access-form')) return;
  $('#remote-access-center').value = access?.center || (location.hostname === '127.0.0.1' ? '' : location.origin);
  // The center sends only masked previews; inputs stay empty and empty keeps the saved value.
  $('#remote-access-cf-id').value = $('#remote-access-cf-secret').value = '';
  $('#remote-access-cf-id').placeholder = access?.cfIdPreview ? access.cfIdPreview + ' (đã lưu, để trống để giữ)' : '';
  $('#remote-access-cf-secret').placeholder = access?.cfSecretPreview ? access.cfSecretPreview + ' (đã lưu, để trống để giữ)' : '';
  $('#remote-access-clear').hidden = !access?.cfIdPreview;
  $('#remote-access-state').textContent = !access ? 'Chưa lưu. Khóa tạo ra lúc này chỉ có khóa, phải nhập địa chỉ và token bằng tay.'
    : access.cfIdPreview ? 'Đã lưu địa chỉ và Service Token.' : 'Đã lưu địa chỉ. Chưa có Service Token.';
}
$('#remote-access-clear').addEventListener('click', async () => {
  if (!confirm('Xóa Service Token đã lưu? Mã kết nối tạo sau đó sẽ không kèm token.')) return;
  try { await api('remote-access/save', { center: $('#remote-access-center').value, clearToken: true }); await refresh(); notify('Đã xóa Service Token.'); }
  catch (error) { notify(error.message, true); }
});
$('#remote-access-form').addEventListener('submit', async event => {
  event.preventDefault();
  try {
    await api('remote-access/save', { center: $('#remote-access-center').value, cfId: $('#remote-access-cf-id').value, cfSecret: $('#remote-access-cf-secret').value });
    document.activeElement?.blur();
    await refresh();
    notify('Đã lưu cấu hình điều khiển từ xa.');
  } catch (error) { notify(error.message, true); }
});
function render() { renderStats(); renderProfiles(); renderAccounts(); renderFamily(); renderJobs(); renderScheduler(); renderRemoteKeys(); }
$('#remote-key-form').addEventListener('submit', async event => {
  event.preventDefault();
  try {
    const { key, connection } = await api('remote-keys/create', { name: $('#remote-key-name').value });
    // Keep the real code only in memory for the copy button; the page shows a masked preview.
    createdSecret = connection || key;
    $('#remote-key-value').value = createdSecret.slice(0, 3) + '*'.repeat(12);
    $('#remote-key-hint').textContent = connection ? 'Dán mã kết nối này vào trang Cài đặt của extension điều khiển. Mã chỉ hiện một lần.'
      : 'Chưa lưu cấu hình ở trên, nên đây chỉ là khóa. Extension sẽ cần nhập thêm địa chỉ và Service Token.';
    $('#remote-key-created').hidden = false; $('#remote-key-name').value = '';
    await refresh();
  } catch (error) { notify(error.message, true); }
});
$('#remote-key-copy').addEventListener('click', async () => {
  if (!createdSecret) return notify('Mã chỉ sao chép được ngay sau khi tạo. Tạo khóa mới nếu cần.', true);
  try { await navigator.clipboard.writeText(createdSecret); notify('Đã sao chép mã kết nối.'); }
  catch { notify('Trình duyệt chặn sao chép. Hãy mở dashboard qua https:// hoặc 127.0.0.1 rồi tạo khóa mới.', true); }
});

$('#sync-all').addEventListener('click', () => queue({ kind: 'sync', launchProfiles: true }).catch(error => notify(error.message, true)));
$('#discover-all').addEventListener('click', () => queue({ kind: 'discover' }).catch(error => notify(error.message, true)));
$('#scheduler-toggle').addEventListener('click', async () => {
  try { await api('scheduler', { paused: !state.scheduler?.paused }); await refresh(); }
  catch (error) { notify(error.message, true); }
});
$('#pair-manual').addEventListener('click', () => pair().catch(error => notify(error.message, true)));
$('#rescan').addEventListener('click', async () => { try { await api('rescan', {}); await refresh(); notify('Đã quét lại tên profile từ cấu hình trình duyệt.'); } catch (error) { notify(error.message, true); } });
$('#removed-profiles-open').addEventListener('click', () => $('#removed-profiles-dialog').showModal());
$('#removed-accounts-open').addEventListener('click', () => $('#removed-accounts-dialog').showModal());
$('#toggle-account-emails').addEventListener('click', () => {
  accountEmailsHidden = !accountEmailsHidden;
  try { localStorage.setItem(accountEmailVisibilityKey, String(accountEmailsHidden)); }
  catch { notify('Đã đổi ẩn/hiện email cho trang này. Trình duyệt chặn lưu lựa chọn nên có thể không giữ sau khi tải lại.'); }
  renderAccounts(); renderFamily(); renderJobs();
});
window.addEventListener('storage', event => {
  if (event.storageArea === localStorage && (event.key === accountEmailVisibilityKey || event.key === null)) {
    accountEmailsHidden = event.newValue === 'true'; renderAccounts(); renderFamily(); renderJobs();
  }
});
for (const selector of ['#remove-account-close', '#remove-account-cancel']) $(selector).addEventListener('click', () => {
  if (!removingAccount) $('#remove-account-dialog').close();
});
$('#remove-account-dialog').addEventListener('cancel', event => { if (removingAccount) event.preventDefault(); });
$('#remove-account-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (!accountRemovalTarget || removingAccount) return;
  removingAccount = true;
  for (const selector of ['#remove-account-confirm', '#remove-account-cancel', '#remove-account-close']) $(selector).disabled = true;
  try {
    await api('accounts/remove', { id: accountRemovalTarget, confirmed: true });
    $('#remove-account-dialog').close(); accountRemovalTarget = null;
    await refresh(); notify('Đã xóa tài khoản khỏi danh sách trong profile này. Không thay đổi tài khoản Google; có thể khôi phục tại “Tài khoản đã xóa”.');
  } catch (error) { $('#remove-account-error').textContent = error.message; }
  finally {
    removingAccount = false;
    for (const selector of ['#remove-account-confirm', '#remove-account-cancel', '#remove-account-close']) $(selector).disabled = false;
  }
});
for (const selector of ['#remove-profile-close', '#remove-profile-cancel']) $(selector).addEventListener('click', () => {
  if (!removingProfile) $('#remove-profile-dialog').close();
});
$('#remove-profile-dialog').addEventListener('cancel', event => { if (removingProfile) event.preventDefault(); });
$('#remove-profile-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (!removalTarget || removingProfile) return;
  removingProfile = true;
  for (const selector of ['#remove-profile-confirm', '#remove-profile-cancel', '#remove-profile-close']) $(selector).disabled = true;
  try {
    await api('profiles/remove', { ...removalTarget, confirmed: true });
    $('#remove-profile-dialog').close(); removalTarget = null;
    await refresh(); notify('Đã xóa profile khỏi trung tâm. Thư mục trình duyệt và các phiên Gmail không bị thay đổi.');
  } catch (error) { $('#remove-profile-error').textContent = error.message; }
  finally {
    removingProfile = false;
    for (const selector of ['#remove-profile-confirm', '#remove-profile-cancel', '#remove-profile-close']) $(selector).disabled = false;
  }
});
for (const selector of ['#search', '#profile-filter', '#status-filter']) $(selector).addEventListener(selector === '#search' ? 'input' : 'change', renderAccounts);
$('#reset-account-filters').addEventListener('click', () => {
  $('#search').value = ''; $('#profile-filter').value = ''; $('#status-filter').value = 'all'; renderAccounts(); $('#search').focus();
});

// Hash-addressable pages: only the selected workspace is visible/focusable.
const navigation = [...document.querySelectorAll('.nav-item')];
const compactNavigation = window.matchMedia('(max-width: 900px)');
const workspaceRoutes = { '#overview': 'overview', '#accounts-section': 'accounts', '#family-section': 'family', '#profiles-section': 'profiles', '#jobs-section': 'jobs', '#guide': 'guide' };
$('#profiles-section').dataset.page = 'profiles'; $('#jobs-section').dataset.page = 'jobs'; $('#guide').dataset.page = 'guide';
const schedulerPanel = $('.scheduler-panel');
$('#workspace-title').setAttribute('tabindex', '-1');
function selectNavigation(hash) {
  if (hash === '#family-invite') {
    inviteRequested = true;
    hash = '#family-section';
    history.replaceState(null, '', hash);
  } else if (hash !== '#family-section') inviteRequested = false;
  if (inviteRequested && hubConnected) renderInvitation();
  const route = workspaceRoutes[hash] ? hash : '#overview';
  const page = workspaceRoutes[route];
  document.body.dataset.workspace = page;
  for (const element of document.querySelectorAll('[data-page]')) element.hidden = element.dataset.page !== page;
  schedulerPanel.hidden = !['overview', 'jobs'].includes(page);
  if ($('#scheduler-lanes')) $('#scheduler-lanes').hidden = schedulerPanel.hidden;
  for (const link of navigation) {
    const selected = link.hash === route;
    link.classList.toggle('is-active', selected);
    if (selected) link.setAttribute('aria-current', 'location'); else link.removeAttribute('aria-current');
  }
  $('#workspace-title').textContent = navigation.find(link => link.hash === route)?.textContent || 'Tổng quan';
  for (const element of document.querySelectorAll('[data-page]')) {
    if (element.hidden && element.contains(document.activeElement)) $('#workspace-title').focus({ preventScroll: true });
  }
  document.title = `${$('#workspace-title').textContent} — Gmail Center`;
  if (location.hash !== route) history.pushState(null, '', route);
  window.scrollTo({ top: 0, behavior: 'instant' });
}
function closeSidebar(restoreFocus = false) {
  $('#sidebar').classList.remove('is-open'); $('#sidebar-toggle').setAttribute('aria-expanded', 'false');
  $('#sidebar').inert = compactNavigation.matches;
  $('#sidebar-backdrop').hidden = true; $('.admin-shell').inert = false; document.body.classList.remove('is-sidebar-open');
  if (restoreFocus && compactNavigation.matches) $('#sidebar-toggle').focus();
}
$('#sidebar-toggle').addEventListener('click', () => {
  if ($('#sidebar').classList.contains('is-open')) { closeSidebar(true); return; }
  $('#sidebar').classList.add('is-open'); $('#sidebar').inert = false; $('#sidebar-toggle').setAttribute('aria-expanded', 'true');
  $('#sidebar-backdrop').hidden = false; $('.admin-shell').inert = true; document.body.classList.add('is-sidebar-open');
  $('#sidebar-close').focus();
});
$('#sidebar-close').addEventListener('click', () => closeSidebar(true));
$('#sidebar-backdrop').addEventListener('click', () => closeSidebar(true));
for (const link of document.querySelectorAll('a[href^="#"]')) {
  if (!workspaceRoutes[link.hash]) continue;
  link.addEventListener('click', event => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.button !== 0) return;
    event.preventDefault(); closeSidebar(); selectNavigation(link.hash);
  });
}
document.addEventListener('keydown', event => {
  if (!compactNavigation.matches || !$('#sidebar').classList.contains('is-open')) return;
  if (event.key === 'Escape') { event.preventDefault(); closeSidebar(true); }
  if (event.key === 'Tab') {
    const focusable = [...$('#sidebar').querySelectorAll('a[href], button:not(:disabled)')].filter(element => element.getClientRects().length);
    const first = focusable[0]; const last = focusable.at(-1);
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  }
});
document.querySelector('main').addEventListener('click', () => closeSidebar());
compactNavigation.addEventListener('change', () => closeSidebar());
closeSidebar();
window.addEventListener('hashchange', () => selectNavigation(location.hash || '#overview'));
window.addEventListener('popstate', () => selectNavigation(location.hash || '#overview'));
selectNavigation(location.hash || '#overview');
applyIcons();
renderAccountEmailVisibility();
refresh(); setInterval(refresh, 2000);
