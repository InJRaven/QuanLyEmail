import { randomUUID } from 'node:crypto';
import { cleanText, familyData, isVerifiedFamilyRoster, normalizeEmail, pageKind } from '../extension/lib/domain.js';

function record(row, kind, message, at = new Date().toISOString()) {
  row.history.push({ at, kind, message, expiresAt: row.expiresAt, period: row.period ?? null });
  row.message = message;
}

function endMembership(row, at, removed, message) {
  row.leftAt = at;
  row.endReason = removed ? 'removed' : 'absent';
  row.status = 'ended';
  row.jobId = null;
  record(row, row.endReason, message, at);
}

// A membership is a period in one manager's group. Rejoining always creates a
// new id, so an old deadline can never be inherited by a later visit.
export function observeFamily(state, account, removedId = null) {
  const { family, email: managerEmail, connectorId } = account;
  const at = family.checkedAt;
  if (!at || family.provenance !== 'page-auto' || pageKind(family.pageUrl) !== 'family') return;
  const complete = isVerifiedFamilyRoster(family, managerEmail);
  const rows = state.familyMemberships;
  const members = family.roster?.members || [];
  const managers = members.filter(person => person.status === 'active' && person.role === 'manager');
  const managerMatches = family.role === 'manager' && managers.length === 1 && managers[0].email === managerEmail;
  if (!managerMatches && family.status !== 'none') return;
  const present = new Set();
  for (const member of members) {
    if (member.status !== 'active' || member.role !== 'member' || !member.email || member.email === managerEmail) continue;
    if (members.filter(person => person.email === member.email && person.status !== 'expired').length !== 1) continue;
    present.add(member.email);
    let row = rows.find(item => !item.leftAt && item.managerEmail === managerEmail && item.memberEmail === member.email);
    if (!row) {
      row = { id: randomUUID(), connectorId, managerEmail, memberEmail: member.email, name: member.name,
        firstSeenAt: at, lastSeenAt: at, leftAt: null, endReason: '', expiresAt: null, jobId: null, status: 'active', history: [] };
      rows.push(row);
      record(row, 'observed', 'Lần đầu thấy email trong nhóm này.', at);
    }
    if (member.name) row.name = member.name;
    row.lastSeenAt = at;
    // Keep an existing schedule tied to the profile chosen when it was saved.
    if (complete && !row.jobId && row.status !== 'scheduled') row.connectorId = connectorId;
  }
  if (!complete && family.status !== 'none') return;
  for (const row of rows) {
    if (row.leftAt) continue;
    if (row.managerEmail === managerEmail && !present.has(row.memberEmail)) {
      const removed = row.id === removedId;
      if (removed && state.jobs.some(job => job.id === row.jobId && job.immediate)) row.removedNow = true;
      endMembership(row, at, removed, removed ? (row.removedNow ? 'Đã gỡ ngay và kiểm tra lại danh sách.' : 'Đã gỡ theo lịch và kiểm tra lại danh sách.') : 'Lần kiểm tra này xác nhận email đã ở ngoài nhóm.');
    } else if (row.managerEmail !== managerEmail && present.has(row.memberEmail)) {
      endMembership(row, at, false, 'Đã xác nhận email trong nhóm của người quản lý khác.');
    }
  }
}

function sourceFor(state, row) {
  return state.accounts.find(account => account.connectorId === row.connectorId && account.email === row.managerEmail);
}

function eligible(state, row) {
  const owner = sourceFor(state, row);
  const connector = state.connectors.find(item => item.id === row.connectorId);
  return Boolean(!row.leftAt && owner && !owner.removedAt && owner.session === 'verified' && !owner.errors?.family
    && owner.family?.provenance === 'page-auto' && pageKind(owner.family.pageUrl) === 'family'
    && owner.presentInLastDiscovery !== false && connector?.health?.familySchedules && connector.health.ready
    && !state.removedProfiles.some(profile => profile.connectorId === row.connectorId)
    && isVerifiedFamilyRoster(owner.family, owner.email)
    && owner.family.roster.members.some(person => person.email === row.memberEmail && person.role === 'member' && person.status === 'active'));
}

export function publicMemberships(state, removedConnectors) {
  return state.familyMemberships
    .filter(row => !removedConnectors.has(row.connectorId) && !sourceFor(state, row)?.removedAt)
    .map(row => ({ ...row, canSchedule: eligible(state, row) && row.status !== 'running' }));
}

export function setSchedule(store, input) {
  const row = store.state.familyMemberships.find(item => item.id === input.id);
  if (!row || row.leftAt) throw new Error('Thành viên đã rời nhóm hoặc không còn trong danh sách.');
  if (input.confirmed !== true) throw new Error('Cần xác nhận thay đổi lịch gỡ.');
  if (input.previousExpiresAt !== row.expiresAt) throw new Error('Lịch đã thay đổi. Mở lại thành viên để xem lịch mới.');
  if (row.status === 'running') throw new Error('Đang xử lý lệnh gỡ. Kiểm tra hàng đợi trước khi thay đổi.');
  const { expiresAt } = input;
  let period = null;
  if (expiresAt !== null) {
    if (!eligible(store.state, row)) throw new Error('Cần đồng bộ lại từ profile quản lý với danh sách và email đầy đủ.');
    if (typeof expiresAt !== 'string' || !Number.isFinite(Date.parse(expiresAt))
      || new Date(expiresAt).toISOString() !== expiresAt || Date.parse(expiresAt) <= Date.now()) {
      throw new Error('Chọn ngày giờ gỡ trong tương lai.');
    }
    if (input.period != null) {
      const { startsAt, days } = input.period;
      if (typeof startsAt !== 'string' || !Number.isFinite(Date.parse(startsAt)) || new Date(startsAt).toISOString() !== startsAt
        || !Number.isSafeInteger(days) || days < 1 || Date.parse(startsAt) + days * 86400000 !== Date.parse(expiresAt)) {
        throw new Error('Thời điểm bắt đầu và số ngày không khớp hạn gỡ. Hãy tính lại hạn.');
      }
      period = { startsAt, days };
    }
  }
  if (row.expiresAt === expiresAt) return { id: row.id, expiresAt };
  const job = store.state.jobs.find(item => item.id === row.jobId && item.status === 'queued');
  if (job) {
    job.status = 'interrupted';
    job.updatedAt = job.finishedAt = new Date().toISOString();
    job.message = 'Lịch gỡ đã đổi hoặc đã hủy.';
    store.cancelLaunchReservation(job.id);
  }
  const previous = row.expiresAt;
  row.jobId = null;
  row.expiresAt = expiresAt;
  row.period = period;
  row.status = expiresAt ? 'scheduled' : 'active';
  if (!expiresAt) record(row, 'cancelled', 'Đã hủy lịch tự gỡ.');
  else if (previous) record(row, 'rescheduled', 'Đã thay đổi ngày giờ tự gỡ.');
  else record(row, 'scheduled', 'Đã đặt lịch tự gỡ khỏi Family.');
  return { id: row.id, expiresAt };
}

function review(row, message) {
  row.jobId = null;
  row.status = 'review';
  record(row, 'review', message);
}

export function suspendSchedules(state, connectorId, managerEmail) {
  for (const row of state.familyMemberships) {
    if (row.connectorId !== connectorId || (managerEmail && row.managerEmail !== managerEmail)) continue;
    if (['scheduled', 'queued', 'running'].includes(row.status)) review(row, 'Kết nối của chủ nhóm đã thay đổi. Cần đồng bộ và đặt lại lịch.');
  }
}

export function dueMemberships(state, now) {
  if (state.schedulerPaused) return [];
  const busy = new Set(state.jobs.filter(job => job.status === 'queued' || job.status === 'running').map(job => job.connectorId));
  const due = [];
  for (const row of state.familyMemberships) {
    if (row.status !== 'scheduled' || row.leftAt || busy.has(row.connectorId) || !(Date.parse(row.expiresAt) <= now)) continue;
    busy.add(row.connectorId);
    due.push(row);
  }
  return due;
}

// Requests that start a closed profile get extra time for the browser to open.
export const LAUNCH_REQUEST_MS = 8 * 60_000;
// The center can open a closed profile only when it knows which browser
// profile it is and the connector can clean up the window it opened.
export function canLaunch(connector) {
  return Boolean(connector?.inventoryId && connector.health?.managedBatchWindows && connector.health?.executionProtocol === 1);
}

export function removeNow(store, input, onlineMs) {
  const state = store.state;
  const row = state.familyMemberships.find(item => item.id === input.id);
  if (!row || input.confirm !== true || input.memberEmail !== row.memberEmail || input.managerEmail !== row.managerEmail
    || input.connectorId !== row.connectorId || input.previousExpiresAt !== row.expiresAt || input.lastSeenAt !== row.lastSeenAt
    || row.jobId || !eligible(state, row) || state.schedulerPaused) throw new Error('Không thể xác nhận thành viên. Đồng bộ lại và kiểm tra lịch trước khi gỡ.');
  const connector = state.connectors.find(c => c.id === row.connectorId);
  // A closed profile is opened by the center, like a due scheduled removal.
  const launch = !(Date.now() - Date.parse(connector.lastSeenAt) < onlineMs);
  if ((launch && !canLaunch(connector)) || connector.health.executionProtocol !== 1
    || state.executionSlots.some(slot => slot.connectorId === row.connectorId)
    || state.jobs.some(j => ['queued','running'].includes(j.status) && (j.connectorId === row.connectorId || j.email === row.managerEmail))) {
    throw new Error('Mở profile chủ nhóm và chờ hoàn tất các lệnh đang chạy.');
  }
  const now = Date.now();
  const at = new Date(now).toISOString();
  if (state.jobs.some(j => j.membershipId === row.id && j.authorizedAt && !(row.lastSeenAt > (j.finishedAt || j.authorizedAt)))) {
    throw new Error('Cần đồng bộ lại để xác minh kết quả yêu cầu trước.');
  }
  const job = { id: randomUUID(), kind: 'remove-member', immediate: true, previousStatus: row.status, status: 'queued', connectorId: row.connectorId,
    membershipId: row.id, memberEmail: row.memberEmail, email: row.managerEmail, expiresAt: at, requestUntil: new Date(now + (launch ? LAUNCH_REQUEST_MS : 300000)).toISOString(),
    createdAt: at, updatedAt: at, completed: 0, total: 0, batchSync: launch,
    message: launch ? 'Đã yêu cầu gỡ ngay. Đang mở profile chủ nhóm trên máy chủ để đối chiếu thành viên.' : 'Đã yêu cầu gỡ ngay. Chờ đối chiếu lại thành viên trên Google.' };
  state.jobs.push(job);
  row.status = 'queued';
  row.jobId = job.id;
  record(row, 'remove-now', job.message, at);
  if (launch) store.launchRequests.add(job.id);
  return { jobId: job.id };
}

export function queueRemovals(store, now) {
  const notify = [];
  for (const row of dueMemberships(store.state, now)) {
    if (!eligible(store.state, row)) {
      review(row, 'Đến hạn nhưng dữ liệu chủ nhóm, quyền hoặc danh sách chưa đủ. Kiểm tra lại trước khi đặt lịch mới.');
      continue;
    }
    const at = new Date(now).toISOString();
    const connector = store.state.connectors.find(item => item.id === row.connectorId);
    const launch = Boolean(connector.inventoryId && connector.health.managedBatchWindows);
    const job = { id: randomUUID(), kind: 'remove-member', status: 'queued', connectorId: row.connectorId,
      membershipId: row.id, memberEmail: row.memberEmail, email: row.managerEmail, expiresAt: row.expiresAt,
      createdAt: at, updatedAt: at, completed: 0, total: 0, batchSync: launch,
      message: 'Đã đến hạn, chờ đối chiếu lại thành viên trên Google.' };
    store.state.jobs.push(job);
    row.status = 'queued';
    row.jobId = job.id;
    record(row, 'queued', job.message, at);
    if (launch) store.launchRequests.add(job.id);
    notify.push(row.connectorId);
  }
  return notify;
}

// Reconcile failures from cancellation, launch errors, stale runners and hub
// restarts. Never retry a removal once a worker may have clicked confirmation.
export function reconcileRemovals(store) {
  const byJob = new Map(store.state.familyMemberships.filter(row => row.jobId).map(row => [row.jobId, row]));
  for (const job of store.state.jobs) {
    if (job.kind !== 'remove-member') continue;
    const row = byJob.get(job.id);
    if (!row) {
      if (job.status === 'queued' || job.status === 'running') {
        job.status = 'interrupted';
        job.finishedAt = job.updatedAt = new Date().toISOString();
        job.message = 'Lịch cũ không còn áp dụng cho thành viên này.';
        store.cancelLaunchReservation(job.id);
        const slot = store.state.executionSlots.find(item => item.jobId === job.id);
        if (slot) slot.phase = 'cleanup';
      }
    } else if (job.status === 'running') row.status = 'running';
    else if (job.status !== 'queued') {
      if (job.immediate && !job.authorizedAt && !job.verificationAt && job.status === 'interrupted' && eligible(store.state, row)
        && ((job.previousStatus === 'scheduled' && Date.parse(row.expiresAt) > Date.now()) || (job.previousStatus === 'active' && !row.expiresAt))) {
        row.jobId = null;
        row.status = job.previousStatus;
        record(row, 'cancelled', 'Đã dừng yêu cầu gỡ ngay.' + (row.expiresAt ? ' Giữ lịch gỡ đã đặt.' : ''));
      } else review(row, job.message || 'Lệnh bị gián đoạn. Cần kiểm tra lại nhóm.');
    }
    if (job.verificationAt && job.status === 'interrupted') job.verificationResult = 'unknown';
  }
}

export function authorizeRemoval(state, id, input) {
  const job = state.jobs.find(item => item.id === input.jobId && item.kind === 'remove-member' && item.connectorId === id);
  const row = state.familyMemberships.find(item => item.id === input.membershipId && item.jobId === input.jobId);
  if (!job || !row || job.status !== 'running' || row.status !== 'running' || job.authorizedAt || job.verificationAt || state.schedulerPaused
    || !['preflight', 'confirm'].includes(input.phase) || (input.phase === 'confirm') !== Boolean(job.preflightAt)
    || !state.executionSlots.some(slot => slot.jobId === job.id && slot.connectorId === id && slot.phase === 'running')
    || row.connectorId !== id || job.membershipId !== row.id || input.email !== row.managerEmail || job.email !== row.managerEmail
    || input.memberEmail !== row.memberEmail || job.memberEmail !== row.memberEmail || input.expiresAt !== job.expiresAt
    || (job.immediate ? !(Date.parse(job.requestUntil) > Date.now()) : job.expiresAt !== row.expiresAt || !(Date.parse(row.expiresAt) <= Date.now()))
    || !eligible(state, row)) {
    throw new Error('Lệnh gỡ không còn hợp lệ hoặc đã được xác nhận.');
  }
  if (input.phase === 'preflight') job.preflightAt = new Date().toISOString();
  else job.authorizedAt = new Date().toISOString();
  return { authorized: true };
}

function readRemovalFamily(family, managerEmail, at) {
  if (!family?.data || family.error || pageKind(family.pageUrl) !== 'family') return null;
  try {
    if (normalizeEmail(family.detectedEmail) !== managerEmail) return null;
    const data = familyData({ ...family.data, checkedAt: at, provenance: 'page-auto', pageUrl: family.pageUrl, evidence: family.evidence });
    if (data.status === 'none') return family.data.roster?.members?.length ? null : data;
    return isVerifiedFamilyRoster(data, managerEmail) ? data : null;
  } catch {
    // A malformed reading cannot prove absence or overwrite a known roster.
    return null;
  }
}

export function finishRemoval(state, job, input) {
  const row = state.familyMemberships.find(item => item.id === job.membershipId && item.jobId === job.id);
  const slot = state.executionSlots.find(item => item.jobId === job.id && item.connectorId === job.connectorId);
  if (!row || row.status !== 'running' || row.leftAt || slot?.phase !== 'running' || row.connectorId !== job.connectorId
    || row.managerEmail !== job.email || row.memberEmail !== job.memberEmail) throw new Error('Lịch gỡ đã thay đổi.');
  const { outcome, family } = input.removal || {};
  const at = new Date().toISOString();
  if (input.status === 'running' && input.verificationRequired === true) {
    job.updatedAt = at;
    job.message = 'Chờ xác minh Google…';
    if (!job.verificationAt) {
      job.verificationAt = at;
      record(row, 'verification', job.message, at);
    }
    return { accepted: true };
  }
  // After a challenge the only permitted operation is a read-only roster check.
  const checking = Boolean(job.verificationAt);
  const removed = !checking && outcome === 'removed' && Boolean(job.authorizedAt);
  const alreadyAbsent = outcome === 'absent' && !job.authorizedAt;
  const canRead = checking ? outcome === 'verified-check' && input.status === 'partial' : input.status === 'done' && (removed || alreadyAbsent);
  const owner = sourceFor(state, row);
  const data = canRead && owner?.session === 'verified' && !owner.removedAt && owner.presentInLastDiscovery !== false
    ? readRemovalFamily(family, row.managerEmail, at) : null;
  const target = data?.roster?.members.find(person => person.email === row.memberEmail && person.status !== 'expired');
  const verified = Boolean(data && !target);
  const present = checking && target?.status === 'active' && target.role === 'member';
  if (checking) job.verificationResult = verified ? 'absent' : present ? 'present' : 'unknown';
  if (verified || present) {
    owner.family = data;
    delete owner.errors.family;
    observeFamily(state, owner, removed ? row.id : null);
  }
  if (!verified) {
    const message = present ? 'Thành viên vẫn trong nhóm sau khi xác minh. Hệ thống không tự gỡ lại.'
      : checking && family ? 'Chưa đối chiếu được danh sách Family với đúng chủ nhóm. Hãy đồng bộ lại để kiểm tra.'
      : outcome === 'review' || input.status === 'error' || checking ? cleanText(input.message, 350) : '';
    review(row, message || 'Chưa xác minh được kết quả gỡ. Kiểm tra lại Family trước khi đặt lịch mới.');
  }
  job.status = verified ? 'done' : 'partial';
  job.message = row.message;
  job.removalOutcome = verified ? row.endReason : 'review';
  job.updatedAt = job.finishedAt = at;
  slot.phase = 'cleanup';
  return { accepted: true };
}
