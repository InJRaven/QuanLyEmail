export const VERSION = 1;
export const CONNECTOR_VERSION = '2.8.1';
export const FAMILY_MEMBER_DETAIL_LABELS = Object.freeze({
  'no-link': 'Chưa tìm được liên kết chi tiết trên thẻ thành viên',
  'ambiguous-link': 'Chưa xác định được liên kết chi tiết riêng cho thành viên',
  'open-failed': 'Không mở được trang chi tiết',
  'navigation-mismatch': 'Google chưa mở đúng trang chi tiết thành viên',
  'identity-mismatch': 'Trang chi tiết không khớp tài khoản cần đối chiếu',
  'email-unreadable': 'Đã mở trang chi tiết nhưng chưa xác nhận được email',
  read: 'Đã đọc email từ trang chi tiết',
  'not-verified': 'Chưa xác minh được danh sách của chủ nhóm',
});
export const FAMILY_DETAIL_EVIDENCE_PREFIX = 'Trang chi tiết Family: ';
export const FAMILY_DETAIL_COUNTS = Object.freeze({
  read: 'đã đọc email',
  'no-link': 'thiếu liên kết',
  'ambiguous-link': 'liên kết chưa rõ',
  'open-failed': 'mở thất bại',
  'navigation-mismatch': 'mở sai trang',
  'identity-mismatch': 'sai tài khoản',
  'email-unreadable': 'chưa xác định email',
  'not-verified': 'nhóm chưa xác minh',
});

export function jobResultStatus(job) {
  if (job.status === 'done' && (job.warnings?.length || /mục cần xử lý|chưa đầy đủ|Bộ chọn tài khoản:/.test(job.message || ''))) return 'partial';
  return job.status;
}

export function jobReadStatus(job) {
  const status = jobResultStatus(job);
  if (job.kind !== 'sync' || !['done', 'partial'].includes(status)) return status;
  // Existing connectors already report the read outcome in this final summary.
  // Interpret only that prefix, never warnings or today's cached account data.
  // Unknown/older partial records stay partial; processed counts alone do not
  // prove a successful read. The stored job status is deliberately unchanged.
  const summary = /^Hoàn tất (\d+) tài khoản(?:, (\d+) mục cần xử lý(?: \(xem lỗi từng tài khoản\))?)?(?:\.|$)/.exec(job.message || '');
  const progress = jobProgress(job);
  if (!summary || !progress || progress.completed !== progress.total || progress.completed !== Number(summary[1])) return status;
  return Number(summary[2] || 0) > 0 ? 'partial' : 'done';
}

export function jobDiscoveryWarning(job) {
  if (job.kind !== 'sync' || !['done', 'partial'].includes(job.status)) return '';
  const warnings = Array.isArray(job.warnings) ? job.warnings.filter(value => typeof value === 'string' && value.trim()).join(' ') : '';
  const detail = (job.message || '').split('Danh sách có thể chưa đầy đủ:')[1]?.trim();
  if (warnings || detail) return warnings || detail;
  if (!job.email && job.discoveryComplete === false) return 'Bộ chọn Google chưa xác nhận danh sách email đầy đủ.';
  return /Bộ chọn tài khoản:/.test(job.message || '') ? job.message : '';
}

export function jobStatusLabel(job) {
  if (job.kind === 'invite-member') {
    if (job.status === 'running') return 'Đang kiểm tra và mời vào Family';
    if (job.status === 'done') return 'Đã gửi lời mời Family';
    if (job.status === 'partial') return 'Cần kiểm tra lời mời trên Google';
  }
  if (job.kind === 'remove-member') {
    if (job.status === 'running' && job.verificationAt) return 'Chờ xác minh Google';
    if (job.verificationResult === 'absent') return 'Đã xác nhận thành viên ở ngoài nhóm';
    if (job.verificationResult === 'present') return 'Thành viên vẫn trong nhóm';
    if (job.verificationResult === 'unknown') return 'Chưa xác nhận được kết quả gỡ';
    if (job.status === 'running') return 'Đang đối chiếu và gỡ thành viên';
    if (job.status === 'done') return job.removalOutcome === 'removed' ? (job.immediate ? 'Đã gỡ ngay' : 'Đã gỡ theo lịch') : 'Thành viên đã ở ngoài nhóm';
    if (job.status === 'partial') return 'Cần kiểm tra Family';
  }
  if (job.status === 'queued') return ({ 'starting-profile': 'Đang mở / chờ profile', 'other-profile': 'Chờ lượt tuần tự', cleanup: 'Chờ dọn tab lượt trước', paused: 'Đang tạm dừng cấp lượt', upgrade: 'Chờ cập nhật extension' })[job.waitReason] || 'Chờ profile nhận lệnh';
  if (job.status === 'running') return job.kind === 'discover' ? 'Đang tìm email' : job.kind === 'open' ? 'Đang mở trang' : 'Đang kiểm tra AI/Family';
  if (job.status === 'error') return 'Không hoàn tất · cần xử lý';
  if (job.status === 'interrupted') return 'Đã dừng';
  const result = jobReadStatus(job);
  if (!['done', 'partial'].includes(result)) return 'Chưa xác định trạng thái';
  if (job.kind === 'discover') return result === 'partial'
    ? 'Chỉ tìm email · danh sách chưa đầy đủ' : 'Đã tìm email · chưa đọc AI/Family';
  if (result === 'partial') {
    if (job.kind === 'open') return 'Mở trang chưa hoàn tất';
    const summary = (job.message || '').split('Danh sách có thể chưa đầy đủ:')[0];
    return /[1-9]\d* mục cần xử lý/.test(summary) ? 'AI/Family có mục cần xử lý' : 'AI/Family cần kiểm tra lại';
  }
  return job.kind === 'open' ? 'Đã mở trang' : 'Đã đọc AI/Family';
}

// Keep queue presentation in this already-served module. A running hub reads
// updated assets from disk, but new asset routes require a server restart.
export function jobPhase(job, slots = []) {
  if (slots.some(slot => slot.jobId === job.id && slot.phase === 'cleanup')) return 'cleanup';
  return ['queued', 'running'].includes(job.status) ? job.status : 'finished';
}

export function queueView(jobs = [], slots = []) {
  const counts = { queued: 0, running: 0, cleanup: 0, finished: 0 };
  const active = []; const history = [];
  for (const job of jobs) {
    const phase = jobPhase(job, slots);
    counts[phase]++;
    (phase === 'finished' ? history : active).push({ job, phase });
  }
  // A removed profile hides its jobs, but its cleanup hold still blocks the
  // scheduler. Show that hold without inventing or exposing a hidden result.
  for (const slot of slots) if (!jobs.some(job => job.id === slot.jobId)) {
    const phase = slot.phase === 'cleanup' ? 'cleanup' : 'running';
    counts[phase]++;
    active.push({ job: { id: slot.jobId, connectorId: slot.connectorId, createdAt: slot.claimedAt }, phase, slotOnly: true });
  }
  const priority = { running: 0, cleanup: 1, queued: 2 };
  active.sort((a, b) => priority[a.phase] - priority[b.phase]);
  history.reverse();
  return { counts, active, history: history.slice(0, 20), historyCount: history.length };
}

export function jobProgress(job) {
  if (job.kind !== 'sync' || job.status === 'queued' || !Number.isInteger(job.total) || job.total <= 0
    || !Number.isInteger(job.completed) || job.completed < 0 || job.completed > job.total) return null;
  return { completed: job.completed, total: job.total };
}

export function jobWaitReason(job, scheduler, connector) {
  const launches = scheduler?.profileLaunches;
  if (launches?.some(item => item.jobId === job.id)) return scheduler.paused ? 'paused' : 'starting-profile';
  if (launches?.length >= (scheduler?.maxConcurrentChecks || 1)) return 'other-profile';
  if (!launches && scheduler?.profileLaunch && scheduler.profileLaunch.jobId === job.id) return scheduler.paused ? 'paused' : 'starting-profile';
  if (!launches && scheduler?.profileLaunch) return 'other-profile';
  if (connector && !connector.online) return 'offline';
  if (connector?.health && connector.health.executionProtocol !== 1) return 'upgrade';
  if (job.batchSync && connector?.health && !connector.health.managedBatchWindows) return 'upgrade';
  // waitReason on a queued job is its last poll, and may be stale after resume
  // or after another profile releases a slot. Prefer the current scheduler.
  if (!scheduler) return job.waitReason || '';
  const limit = job.batchSync ? scheduler.maxConcurrentChecks || 1 : 1;
  if (scheduler.slots.length + (launches?.length || 0) >= limit) return scheduler.slots.some(slot => slot.phase === 'cleanup') ? 'cleanup' : 'other-profile';
  return scheduler.paused ? 'paused' : '';
}

export function needsAccountSync(account) {
  return account.session !== 'verified' || account.unavailable || Object.keys(account.errors || {}).length > 0
    || !account.subscription?.checkedAt || !account.family?.checkedAt;
}
export const MAX_ACCOUNTS = 1000;
export const MAX_BACKUP_BYTES = 20 * 1024 * 1024;
export const OPTIONAL_ORIGINS = [
  'https://one.google.com/*',
  'https://myaccount.google.com/*',
  'https://families.google.com/*',
];

export const LABELS = Object.freeze({
  plan: {
    unknown: 'Chưa xác định',
    none: 'Không có gói Google One / AI',
    'google-ai-plus': 'Google AI Plus',
    'google-ai-pro': 'Google AI Pro',
    'google-ai-ultra': 'Google AI Ultra',
    'google-one-other': 'Google One (gói khác)',
  },
  subscriptionStatus: {
    unknown: 'Chưa xác định',
    active: 'Đang hoạt động',
    trial: 'Đang dùng thử',
    'cancelled-renewal': 'Đã hủy gia hạn',
    expired: 'Đã hết hạn',
    none: 'Không có gói',
  },
  source: { unknown: 'Chưa xác định', personal: 'Tự đăng ký', family: 'Được chia sẻ qua Family' },
  familyStatus: { unknown: 'Chưa xác định', member: 'Đang trong nhóm', none: 'Không có nhóm' },
  role: { unknown: 'Chưa xác định', manager: 'Người quản lý', member: 'Thành viên' },
});

export const PRODUCT_LABELS = Object.freeze({
  'google-ai-plus': LABELS.plan['google-ai-plus'],
  'google-ai-pro': LABELS.plan['google-ai-pro'],
  'google-ai-ultra': LABELS.plan['google-ai-ultra'],
  'google-one-other': 'Google One',
  'youtube-premium': 'YouTube Premium',
  'youtube-premium-lite': 'YouTube Premium Lite',
  'youtube-music-premium': 'YouTube Music Premium',
});
export const MILESTONE_LABELS = Object.freeze({
  expiry: 'Hết hạn', renewal: 'Gia hạn', payment: 'Thanh toán tiếp theo', trial: 'Kết thúc dùng thử',
});

// Only allow a calendar date directly following a known label. These patterns
// are also passed as strings to the isolated, read-only subscriptions script.
export const PLAN_DATE_PATTERNS = Object.freeze({
  trial: /(?:(?:your )?(?:free )?trial (?:ends|expires)(?: on)?|(?:bản |gói |thời gian )?dùng thử (?:miễn phí )?(?:của bạn )?(?:sẽ )?(?:kết thúc|hết hạn))/.source,
  expiry: /(?:\b(?:expires?|expired|ends|ended|valid until|access (?:ends|until)|benefits (?:end|until))(?: on)?|\b(?:expiration|expiry|end) date|(?:ngày |đã |sẽ )?hết hạn|ngày kết thúc|quyền lợi (?:kết thúc|đến)|có hiệu lực đến|kết thúc vào)/.source,
  renewal: /(?:\brenews(?: automatically)?(?: on)?|\b(?:next )?renewal date|\bnext renewal|(?:ngày )?(?:tự động )?gia hạn(?: (?:tiếp theo|lần tới))?)/.source,
  payment: /(?:\bnext (?:payment|billing|charge)(?: date)?(?: (?:is )?on)?|\byou(?:'ll| will) be (?:billed|charged) on|(?:ngày |lần |khoản )?(?:thanh toán|tính phí)(?: (?:tiếp theo|lần tới|kế tiếp)| vào))/.source,
});
const monthName = /(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?/.source;
const dateToken = String.raw`(?:20\d\d-\d{2}-\d{2}|\d{1,2}[/.-]\d{1,2}[/.-]20\d\d|\d{1,2}\s+th(?:g|áng)\s+\d{1,2}(?:,\s*|\s+(?:năm\s+)?)20\d\d|(?:${monthName}\s+\d{1,2}|\d{1,2}\s+${monthName}),?\s+20\d\d)`;
const labelledDate = new RegExp('(' + Object.values(PLAN_DATE_PATTERNS).join('|') +
  String.raw`)(?:\s*[:–-]?\s*(?:vào\b\s*)?(?:ngày\s+)?[:]?\s*)(${dateToken})(?![\d/])`, 'gi');
export const PLAN_DATE_EXPRESSION = labelledDate.source;

export function validPlanDate(value) {
  if (typeof value !== 'string' || !/^20\d\d-\d\d-\d\d$/.test(value)) return false;
  const day = new Date(value + 'T00:00:00Z');
  return Number.isFinite(day.getTime()) && day.toISOString().slice(0, 10) === value;
}

function planDate(text, vietnamese) {
  if (validPlanDate(text)) return text;
  const numbers = text.match(/\d+/g)?.map(Number) || [];
  let [day, month, year] = numbers;
  if (numbers.length === 2) {
    year = numbers[1];
    const name = text.match(/[a-z]{3}/i)?.[0].toLowerCase();
    month = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ').indexOf(name) + 1;
  } else if (!vietnamese && !/th(?:g|áng)/i.test(text)) {
    // Do not guess the locale of English numeric dates like 04/08/2027.
    if (day <= 12 && month <= 12 && day !== month) return null;
    if (month > 12) [month, day] = [day, month];
  }
  const iso = [year, month, day].map(value => String(value).padStart(2, '0')).join('-');
  return validPlanDate(iso) ? iso : null;
}

export function subscriptionMilestone(text) {
  const candidates = new Map();
  const lines = cleanText(text, 28000).normalize('NFC').split(/\n+/).map(line => line.trim()).filter(Boolean);
  for (const [index, line] of lines.entries()) {
    if (/ưu đãi|khuyến mãi|lời mời|dùng thử ngay|nâng cấp|offer|invitation|promotion|upgrade|credit card|thẻ thanh toán|visa|mastercard|giao dịch|transaction|thanh toán mới nhất|đã (?:thanh toán|gia hạn|tính phí)|last payment|was (?:billed|charged)/i.test(line)) continue;
    const next = lines[index + 1];
    const joined = next && /^\d|^[a-z]{3,9}\.?\s+\d/i.test(next) ? line + ' ' + next : line;
    for (const match of joined.matchAll(labelledDate)) {
      if (match.index >= line.length) continue;
      if (/(?:không|đã hủy|đã huỷ)\s*$/i.test(line.slice(0, match.index)) && /gia hạn/i.test(match[1])) continue;
      const kind = Object.keys(PLAN_DATE_PATTERNS).find(key => new RegExp('^(?:' + PLAN_DATE_PATTERNS[key] + ')$', 'i').test(match[1]));
      const date = planDate(match[2], /hạn|kết thúc|quyền lợi|hiệu lực|thanh toán|tính phí/i.test(match[1]));
      if (!date || !kind) continue;
      const previous = candidates.get(kind);
      if (!previous) candidates.set(kind, { kind, date, label: match[0] });
      else if (previous.date !== date) previous.conflict = true;
    }
  }
  for (const kind of ['trial', 'expiry', 'renewal', 'payment']) {
    const result = candidates.get(kind);
    if (result) return result.conflict ? null : result;
  }
  return null;
}

// Main-table overview only. Billing/source metadata stays in the stored record
// and details; a plan name alone never proves payment or renewal status.
export function subscriptionOverview(subscription = {}) {
  const plan = Object.hasOwn(LABELS.plan, subscription.plan) ? subscription.plan : 'unknown';
  const total = subscription.storageTotalGb;
  return {
    planLabel: plan === 'none' ? 'Không có gói' : plan === 'unknown' ? 'Chưa đọc được gói' : LABELS.plan[plan],
    planClass: plan === 'none' ? 'badge-red' : plan.startsWith('google-ai-') ? 'badge-violet' : 'badge-neutral',
    storageLabel: typeof total === 'number' && Number.isFinite(total) && total > 0 ? `${total} GB` : 'Chưa đọc được',
  };
}

// Joined people and pending invitations each occupy a slot in an existing
// managed group. A confirmed unconfigured account contributes five potential
// slots, reserving one place for itself without inventing a group/manager role.
// Use the newest Family observation per email across profiles for both cases.
// Gate on the newest independently dated plan observation as well, so a newer
// no-plan result cannot be bypassed by choosing a profile with stale paid data.
function latestFamilySlotEntries(accounts = []) {
  const observations = new Map();
  const subscriptions = new Map();
  for (const account of accounts) {
    if (!account || account.removedAt) continue;
    let email;
    try { email = normalizeEmail(account.email); } catch { continue; }
    const subscription = account.subscription || {};
    const subscriptionDate = typeof subscription.checkedAt === 'string' ? Date.parse(subscription.checkedAt) : NaN;
    const subscriptionCheckedAt = Number.isFinite(subscriptionDate) ? subscriptionDate : -Infinity;
    const previousSubscription = subscriptions.get(email);
    if (!previousSubscription || subscriptionCheckedAt > previousSubscription.checkedAt) subscriptions.set(email, { checkedAt: subscriptionCheckedAt, records: [subscription] });
    else if (subscriptionCheckedAt === previousSubscription.checkedAt) previousSubscription.records.push(subscription);
    const family = account.family || {};
    const parsed = typeof family.checkedAt === 'string' ? Date.parse(family.checkedAt) : NaN;
    const checkedAt = Number.isFinite(parsed) ? parsed : -Infinity;
    const previous = observations.get(email);
    if (!previous || checkedAt > previous.checkedAt) observations.set(email, { checkedAt, records: [account] });
    else if (checkedAt === previous.checkedAt) previous.records.push(account);
  }
  return [...observations.entries()].map(([email, { checkedAt, records }]) => {
    const latestSubscription = subscriptions.get(email);
    const plans = latestSubscription.records;
    const plan = plans[0].plan;
    if (latestSubscription.checkedAt !== -Infinity && plans.every(subscription => subscription.plan === 'none')) return { slots: 0, manager: false };
    if (latestSubscription.checkedAt === -Infinity || !Object.hasOwn(LABELS.plan, plan) || ['none', 'unknown'].includes(plan)
      || !plans.every(subscription => subscription.plan === plan && subscription.status !== 'none')) return { slots: null, manager: false };
    const families = records.map(account => account.family || {});
    if (checkedAt === -Infinity) return { slots: null, manager: false };
    const unconfigured = families.every(family => family.status === 'none' && (family.role == null || family.role === 'unknown')
      && (family.count == null || family.count === 0) && (family.pendingCount == null || family.pendingCount === 0));
    if (families.every(family => family.status === 'member' && family.role === 'member')) return { slots: 0, manager: false };
    const count = families[0].count;
    const pendingCount = families[0].pendingCount;
    const manager = Number.isInteger(count) && count >= 1 && count <= 6
      && Number.isInteger(pendingCount) && pendingCount >= 0 && pendingCount <= 5 && count + pendingCount <= 6
      && families.every(family => family.status === 'member' && family.role === 'manager' && family.count === count && family.pendingCount === pendingCount);
    if (!unconfigured && !manager) {
      // Tied timestamps with conflicting role/member/invitation counts are not
      // permission to pick the most generous capacity. Unknown is never 0.
      return { slots: null, manager: false };
    }
    // Tied, agreeing observations have the same capacity. Keep one stable source
    // row so the slot filter cannot duplicate an email or show its stale profile.
    const eligibleSources = records.filter(record => record.subscription?.plan === plan && record.subscription.status !== 'none'
      && typeof record.subscription.checkedAt === 'string' && Number.isFinite(Date.parse(record.subscription.checkedAt)));
    if (!eligibleSources.length) return { slots: null, manager: false };
    const account = [...eligibleSources].sort((left, right) => String(left.id || left.connectorId || '').localeCompare(String(right.id || right.connectorId || '')))[0];
    return { slots: unconfigured ? 5 : 6 - count - pendingCount, manager, unconfigured, account };
  });
}

export function familyEmptySlotSummary(accounts = []) {
  const entries = latestFamilySlotEntries(accounts);
  const unresolved = entries.filter(entry => entry.slots === null).length;
  return {
    slots: entries.length && unresolved < entries.length ? entries.reduce((total, entry) => total + (entry.slots ?? 0), 0) : null,
    managers: entries.filter(entry => entry.manager).length,
    unconfigured: entries.filter(entry => entry.unconfigured).length,
    unresolved,
  };
}

export function filterAccountsByStatus(accounts = [], filter = 'all', connectors = []) {
  const managed = accounts.filter(account => !account.removedAt);
  if (filter === 'family-slots') return latestFamilySlotEntries(managed).filter(entry => entry.slots > 0).map(entry => entry.account);
  const connectorIds = new Set(connectors.map(connector => connector.id));
  return managed.filter(account => filter === 'all'
    || filter === 'managed-profiles' && connectorIds.has(account.connectorId)
    || filter === 'ai' && account.subscription?.plan?.startsWith('google-ai-')
    || filter === 'none' && account.subscription?.plan === 'none'
    || filter === 'lost' && Boolean(subscriptionChangeLabel(account))
    || filter === 'family' && account.family?.status === 'member'
    || filter === 'errors' && needsAccountSync(account));
}

// Presentation only: never use this value as an account identifier or API input.
// Preserve the domain and recognizable local-part edges, including addresses
// embedded in table errors/profile labels. Short names must still lose content.
export function maskEmailAddresses(value) {
  return typeof value === 'string' ? value.replace(/[a-z0-9.!#$%&'*+\/=?^_`{|}~-]+@[a-z0-9.-]+\.[a-z]{2,63}/gi, email => {
    const [local, domain] = email.split('@');
    const prefix = local.length >= 10 ? 5 : local.length >= 5 ? 2 : local.length >= 3 ? 1 : 0;
    const suffix = local.length >= 10 ? 4 : prefix;
    return `${local.slice(0, prefix)}***${suffix ? local.slice(-suffix) : ''}@${domain}`;
  }) : '';
}

export function familyRoleHint(account, connector) {
  if (account.family?.status !== 'member' || account.family.role !== 'unknown') return '';
  const version = connector?.health?.version;
  if (version && version !== CONNECTOR_VERSION) return `Bộ kết nối v${version} · cần tải lại v${CONNECTOR_VERSION} rồi đồng bộ.`;
  const evidence = account.family.evidence || [];
  if (!evidence.some(text => text.startsWith(`Bộ đọc Family v${CONNECTOR_VERSION}:`))) return 'Kết quả vai trò từ lần đọc cũ · cần đồng bộ lại.';
  return 'Chưa đối chiếu được tài khoản với thẻ Family · xem Chi tiết.';
}

export function cleanText(value, limit = 500) {
  return typeof value === 'string' ? value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim().slice(0, limit) : '';
}

export function normalizeEmail(value) {
  const email = cleanText(value, 255).toLowerCase();
  if (!/^[a-z0-9.!#$%&'*+\/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z]{2,63}$/i.test(email)) {
    throw new Error('Địa chỉ email không hợp lệ.');
  }
  // Do not merge Gmail aliases: the displayed address must be explicitly verified.
  return email;
}

function enumValue(value, group, fallback = 'unknown') {
  if (value === undefined || value === null || value === '') return fallback;
  if (!Object.hasOwn(LABELS[group], value)) throw new Error(`Giá trị ${group} không hợp lệ.`);
  return value;
}

function timestamp(value) {
  if (!value) return null;
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) throw new Error('Thời gian không hợp lệ.');
  return new Date(value).toISOString();
}

export function pageKind(rawUrl) {
  try {
    const url = new URL(rawUrl);
    if (url.protocol !== 'https:' || url.port || url.username || url.password) return null;
    if (url.hostname === 'one.google.com') return 'subscription';
    if (url.hostname === 'families.google.com' && /^\/families(?:\/|$)/.test(url.pathname)) return 'family';
    if (url.hostname === 'myaccount.google.com' && /^\/(?:u\/\d+\/)?family(?:\/|$)/.test(url.pathname)) return 'family';
  } catch { /* Unsupported or restricted browser page. */ }
  return null;
}

export function safePageUrl(rawUrl) {
  if (!pageKind(rawUrl)) return '';
  const url = new URL(rawUrl);
  // Retain the entry page only, never account IDs, query parameters, or tokens.
  return url.hostname === 'one.google.com' ? 'https://one.google.com/'
    : url.hostname === 'myaccount.google.com' ? 'https://myaccount.google.com/family/details'
      : 'https://families.google.com/families';
}

export function accountUrl(email, kind) {
  const url = new URL(kind === 'family' ? 'https://myaccount.google.com/family/details' : 'https://one.google.com/');
  url.searchParams.set('authuser', normalizeEmail(email));
  return url.href;
}

function metadata(input = {}) {
  const provenance = ['manual', 'page-reviewed', 'page-auto'].includes(input.provenance) ? input.provenance : null;
  return {
    checkedAt: timestamp(input.checkedAt),
    provenance,
    pageUrl: safePageUrl(input.pageUrl),
    evidence: Array.isArray(input.evidence) ? input.evidence.slice(0, 6).map(text => cleanText(text, 220)).filter(Boolean) : [],
  };
}

export function subscriptionData(input = {}) {
  const plan = enumValue(input.plan, 'plan');
  const status = enumValue(input.status, 'subscriptionStatus');
  const source = enumValue(input.source, 'source');
  if (plan === 'none' && !['none', 'unknown'].includes(status)) throw new Error('Không có gói không thể đi cùng trạng thái đang hoạt động / dùng thử.');
  if (status === 'none' && !['none', 'unknown'].includes(plan)) throw new Error('Gói đã chọn không thể đi cùng trạng thái “Không có gói”.');
  if ((plan === 'none' || status === 'none') && source !== 'unknown') throw new Error('Tài khoản không có gói phải để nguồn quyền lợi là Chưa xác định.');
  const storageTotalGb = input.storageTotalGb ?? null;
  if (storageTotalGb !== null && (typeof storageTotalGb !== 'number' || !Number.isFinite(storageTotalGb) || storageTotalGb <= 0 || storageTotalGb > 1000000)) {
    throw new Error('Tổng dung lượng phải là số GB dương hợp lệ hoặc chưa xác định.');
  }
  const noPlanReason = input.noPlanReason || null;
  if (noPlanReason !== null && !['free-15gb-layout', 'explicit-no-plan'].includes(noPlanReason)) throw new Error('Cơ sở nhận diện không có gói không hợp lệ.');
  if (noPlanReason && (plan !== 'none' || status !== 'none')) throw new Error('Cơ sở không có gói chỉ dùng cho trạng thái không có gói.');
  if (noPlanReason === 'free-15gb-layout' && storageTotalGb !== 15) throw new Error('Bố cục miễn phí 15 GB cần tổng hạn mức đúng 15 GB.');
  return { plan, status, source, dateLabel: cleanText(input.dateLabel, 180), storageTotalGb, noPlanReason, ...metadata(input) };
}

export function subscriptionChange(previous, current, observedAt) {
  if (!previous || previous.plan === 'unknown' || current.plan === 'unknown' || previous.plan === current.plan) return null;
  return { fromPlan: previous.plan, toPlan: current.plan, observedAt, previousCheckedAt: previous.checkedAt || null };
}

export function subscriptionChangeLabel(account) {
  const change = account.lastSubscriptionChange;
  if (!change || change.toPlan !== 'none' || change.fromPlan === 'none' || !LABELS.plan[change.fromPlan] || account.subscription.plan !== 'none') return '';
  return `Mất gói đã ghi nhận · trước đó ${LABELS.plan[change.fromPlan]}`;
}

function countValue(value, min, max, label) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value !== 'number' && (typeof value !== 'string' || !/^\d+$/.test(value))) throw new Error(`${label} phải là số nguyên hoặc để trống.`);
  const number = typeof value === 'number' ? value : Number(value);
  if (!Number.isInteger(number) || number < min || number > max) throw new Error(`${label} phải là số nguyên từ ${min} đến ${max}.`);
  return number;
}

function completeFamilyRoster(family) {
  const members = family.roster?.members;
  if (!Array.isArray(members) || members.length > 12 || family.status !== 'member') return false;
  if (members.some(person => !['active', 'pending', 'expired'].includes(person?.status))) return false;
  const active = members.filter(person => person?.status === 'active');
  const pending = members.filter(person => person?.status === 'pending');
  if (active.length !== family.count || pending.length !== family.pendingCount || active.length + pending.length > 6) return false;
  if (active.filter(person => person.role === 'manager').length !== 1) return false;
  if (active.some(person => !person.email || !['manager', 'member'].includes(person.role))) return false;
  const emails = [...active, ...pending].map(person => person.email).filter(Boolean);
  try {
    if (emails.some(email => normalizeEmail(email) !== email || /\*|\.{3}/.test(email))) return false;
  } catch { return false; }
  return new Set(emails).size === emails.length;
}

// The hub and worker must both match the manager to the signed-in account.
// A display name, a missing address or an incomplete page cannot prove absence.
export function isVerifiedFamilyRoster(family, managerEmail) {
  if (!managerEmail || family?.role !== 'manager' || family.roster?.complete !== true || !completeFamilyRoster(family)) return false;
  return family.roster.members.some(person => person.status === 'active' && person.role === 'manager' && person.email === managerEmail);
}

export function familyData(input = {}) {
  const status = enumValue(input.status, 'familyStatus');
  const role = enumValue(input.role, 'role');
  const count = countValue(input.count, 0, 6, 'Số người trong Family');
  const pendingCount = countValue(input.pendingCount, 0, 5, 'Số lời mời chờ');
  if (status === 'none' && (role !== 'unknown' || (count !== null && count !== 0) || (pendingCount !== null && pendingCount !== 0))) {
    throw new Error('Không có nhóm: vai trò phải chưa xác định, số người và lời mời phải bằng 0 hoặc để trống.');
  }
  if (status === 'member' && count === 0) throw new Error('Nhóm đang tham gia phải có ít nhất 1 người, gồm người quản lý.');
  if (status === 'unknown' && (role !== 'unknown' || count !== null || pendingCount !== null)) {
    throw new Error('Hãy chọn “Đang trong nhóm” trước khi điền vai trò hoặc số người.');
  }
  if (count !== null && pendingCount !== null && count + pendingCount > 6) throw new Error('Tổng người đã tham gia và lời mời chờ không được vượt quá 6.');
  const family = { status, role, count, pendingCount, ...metadata(input) };
  if (status === 'member' && input.roster) {
    const rows = input.roster.members;
    if (!Array.isArray(rows) || rows.length > 12) throw new Error('Danh sách thành viên Family không hợp lệ.');
    const members = rows.map(row => {
      if (!['active', 'pending', 'expired'].includes(row?.status)) throw new Error('Trạng thái thành viên Family không hợp lệ.');
      const name = cleanText(row.name, 120);
      const email = row.email && !/\*|\.{3}/.test(row.email) ? normalizeEmail(row.email) : '';
      const role = row.status === 'active' ? enumValue(row.role, 'role') : 'unknown';
      const member = { email, name, role, status: row.status };
      const { detailStatus } = row;
      if (role === 'member' && typeof detailStatus === 'string' && Object.hasOwn(FAMILY_MEMBER_DETAIL_LABELS, detailStatus)
        && (detailStatus === 'read' ? Boolean(email) : !email)) member.detailStatus = detailStatus;
      return member;
    });
    family.roster = { members, complete: false };
    family.roster.complete = input.roster.complete === true && completeFamilyRoster(family);
  }
  return family;
}

export function createAccount(email, now = new Date().toISOString()) {
  return {
    id: crypto.randomUUID(), email: normalizeEmail(email), label: '', notes: '',
    createdAt: now, updatedAt: now,
    subscription: subscriptionData(), family: familyData(),
  };
}

export function emptyState() {
  return { version: VERSION, accounts: [] };
}

function sanitizeAccount(input, now) {
  if (!input || typeof input !== 'object') throw new Error('Dữ liệu tài khoản không hợp lệ.');
  if (!input.subscription || typeof input.subscription !== 'object' || Array.isArray(input.subscription)
    || !input.family || typeof input.family !== 'object' || Array.isArray(input.family)) throw new Error('Bản sao lưu thiếu dữ liệu gói hoặc Family.');
  const account = createAccount(input.email, now);
  if (typeof input.id === 'string' && /^[a-f\d-]{36}$/i.test(input.id)) account.id = input.id;
  return {
    ...account, label: cleanText(input.label, 80), notes: cleanText(input.notes, 1500),
    createdAt: timestamp(input.createdAt) || now, updatedAt: timestamp(input.updatedAt) || now,
    subscription: subscriptionData(input.subscription), family: familyData(input.family),
  };
}

export function parseBackup(input, now = new Date().toISOString()) {
  if (!input || input.version !== VERSION || !Array.isArray(input.accounts)) throw new Error('Bản sao lưu không đúng định dạng phiên bản 1.');
  if (input.accounts.length > MAX_ACCOUNTS) throw new Error(`Chỉ hỗ trợ tối đa ${MAX_ACCOUNTS} tài khoản.`);
  const accounts = input.accounts.map(account => sanitizeAccount(account, now));
  if (new Set(accounts.map(account => account.email)).size !== accounts.length) throw new Error('Bản sao lưu có email trùng lặp.');
  if (new Set(accounts.map(account => account.id)).size !== accounts.length) throw new Error('Bản sao lưu có mã tài khoản trùng lặp.');
  return { version: VERSION, accounts };
}

export function applyMutation(state, command, now = new Date().toISOString()) {
  const next = structuredClone(state);
  let summary = '';
  if (command.type === 'ADD_EMAILS') {
    const tokens = cleanText(command.text, 100000).split(/[\s,;]+/).filter(Boolean);
    if (!tokens.length) throw new Error('Hãy nhập ít nhất một email.');
    let added = 0;
    let duplicate = 0;
    const invalid = [];
    for (const token of tokens) {
      let email;
      try { email = normalizeEmail(token); } catch { invalid.push(cleanText(token, 60)); continue; }
      if (next.accounts.some(account => account.email === email)) { duplicate++; continue; }
      if (next.accounts.length >= MAX_ACCOUNTS) throw new Error(`Chỉ hỗ trợ tối đa ${MAX_ACCOUNTS} tài khoản. Chưa lưu thay đổi.`);
      next.accounts.push(createAccount(email, now));
      added++;
    }
    summary = `Đã thêm ${added} tài khoản; bỏ qua ${duplicate} email trùng${invalid.length ? ` và ${invalid.length} email không hợp lệ: ${invalid.slice(0, 3).join(', ')}` : ''}.`;
    if (!added && !duplicate) throw new Error(summary);
  } else if (command.type === 'IMPORT_BACKUP') {
    const incoming = parseBackup(command.backup, now);
    let added = 0;
    for (const account of incoming.accounts) {
      if (next.accounts.some(existing => existing.email === account.email)) continue;
      if (next.accounts.length >= MAX_ACCOUNTS) throw new Error(`Vượt quá ${MAX_ACCOUNTS} tài khoản. Chưa lưu thay đổi.`);
      // Never trust imported IDs for records merged into this installation.
      account.id = crypto.randomUUID();
      next.accounts.push(account);
      added++;
    }
    summary = `Đã khôi phục ${added} tài khoản mới; giữ nguyên ${incoming.accounts.length - added} email đã tồn tại.`;
  } else {
    const index = next.accounts.findIndex(account => account.id === command.id);
    if (index === -1) throw new Error('Không tìm thấy tài khoản. Hãy tải lại bảng quản lý.');
    const account = next.accounts[index];
    if (command.type === 'DELETE_ACCOUNT') {
      next.accounts.splice(index, 1);
      summary = 'Đã xóa tài khoản khỏi phần mềm. Không đăng xuất hay thay đổi tài khoản Google.';
    } else if (command.type === 'EDIT_ACCOUNT') {
      account.label = cleanText(command.label, 80);
      account.notes = cleanText(command.notes, 1500);
      // Only sections explicitly confirmed by the user get a new checkedAt.
      if (command.subscription) account.subscription = subscriptionData({ ...command.subscription, checkedAt: now, provenance: 'manual', evidence: [], pageUrl: '' });
      if (command.family) account.family = familyData({ ...command.family, checkedAt: now, provenance: 'manual', evidence: [], pageUrl: '' });
      account.updatedAt = now;
      summary = 'Đã lưu thông tin tài khoản.';
    } else if (command.type === 'SAVE_REVIEW') {
      if (command.confirmed !== true) throw new Error('Bạn cần xác nhận đúng tài khoản trước khi lưu.');
      if (!['subscription', 'family'].includes(command.kind)) throw new Error('Loại kết quả không hợp lệ.');
      account[command.kind] = (command.kind === 'subscription' ? subscriptionData : familyData)({
        ...command.data, checkedAt: now, provenance: 'page-reviewed', pageUrl: command.pageUrl, evidence: command.evidence,
      });
      account.updatedAt = now;
      summary = 'Đã lưu kết quả bạn vừa duyệt.';
    } else throw new Error('Thao tác không được hỗ trợ.');
  }
  return { state: next, summary };
}

function csvCell(value) {
  let text = String(value ?? '');
  // Protect spreadsheet imports, including formula characters after whitespace.
  if (/^[\s]*[=+@-]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

export function exportCsv(accounts) {
  const rows = [['Email', 'Nhãn', 'Gói', 'Trạng thái gói', 'Nguồn quyền lợi', 'Ngày hiển thị', 'Kiểm tra gói lúc', 'Family', 'Vai trò', 'Số người (gồm quản lý)', 'Lời mời chờ', 'Kiểm tra Family lúc', 'Ghi chú', 'Tổng dung lượng (GB)', 'Thay đổi gói đã ghi nhận', 'Phát hiện thay đổi lúc']];
  for (const account of accounts) {
    rows.push([account.email, account.label, LABELS.plan[account.subscription.plan], LABELS.subscriptionStatus[account.subscription.status], LABELS.source[account.subscription.source], account.subscription.dateLabel, account.subscription.checkedAt, LABELS.familyStatus[account.family.status], LABELS.role[account.family.role], account.family.count, account.family.pendingCount, account.family.checkedAt, account.notes, account.subscription.storageTotalGb, subscriptionChangeLabel(account), account.lastSubscriptionChange?.observedAt]);
  }
  return '\uFEFF' + rows.map(row => row.map(csvCell).join(',')).join('\r\n');
}
