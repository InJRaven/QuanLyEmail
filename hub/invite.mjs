import { randomUUID } from 'node:crypto';
import { normalizeEmail, cleanText, familyData, pageKind, isVerifiedFamilyRoster } from '../extension/lib/domain.js';
import { observeFamily, canLaunch, LAUNCH_REQUEST_MS } from './family.mjs';

const live = job => ['queued', 'running'].includes(job.status);
export function expireRequests(state, restart = false, now = Date.now()) {
  for (const job of state.jobs) {
    if (!job.requestUntil || job.status !== 'queued' || (!restart && Date.parse(job.requestUntil) > now)) continue;
    job.status = 'interrupted';
    job.finishedAt = job.updatedAt = new Date(now).toISOString();
    job.message = 'Yêu cầu hết hiệu lực. Vui lòng kiểm tra và xác nhận lại.';
  }
}

export function supportsInvites(health) {
  const [major, minor] = String(health?.version).split('.').map(Number);
  return health?.familyInvites && health.ready && health.executionProtocol === 1 && (major > 2 || major === 2 && minor >= 8);
}

function validate(store, id, memberEmail, current) {
  const state = store.state;
  if (state.schedulerPaused) throw new Error('Trung tâm đang tạm dừng cấp lượt.');
  const owner = state.accounts.find(a => a.id === id);
  const connector = state.connectors.find(c => c.id === owner?.connectorId);
  if (!owner || owner.removedAt || !connector || store.isProfileRemoved(connector.inventoryId, connector.id)) throw new Error('Chủ nhóm hoặc profile không khả dụng.');
  if (!supportsInvites(connector.health)) throw new Error('Cần tải lại tiện ích v2.8.0 trở lên và cấp quyền Google.');
  const { family, email } = owner;
  if (owner.session !== 'verified' || owner.presentInLastDiscovery === false || owner.errors?.family || !family?.checkedAt
    || family.provenance !== 'page-auto' || pageKind(family.pageUrl) !== 'family' || !isVerifiedFamilyRoster(family, email)
    || family.roster.members.some(m => m.status === 'pending' && !m.email)) throw new Error('Cần đồng bộ lại bằng chủ nhóm với đủ email và lời mời chờ.');
  if (family.count + family.pendingCount >= 6) throw new Error('Nhóm đã hết chỗ, tính cả lời mời chờ.');
  if (memberEmail === email || family.roster.members.some(m => m.email === memberEmail && m.status !== 'expired')) throw new Error('Email đã ở trong nhóm hoặc có lời mời chờ.');
  if (state.jobs.some(j => j !== current && j.kind === 'invite-member' && j.email === email && (live(j)
    || (j.memberEmail === memberEmail && j.authorizedAt && !(family.checkedAt > (j.finishedAt || j.authorizedAt)))))) {
    throw new Error('Đã có yêu cầu mời. Đồng bộ lại Family trước khi thử lại.');
  }
  return { owner, connector };
}

export function queueInvite(store, input, onlineMs) {
  if (input?.confirm !== true || !input.id) throw new Error('Cần chọn chủ nhóm và xác nhận gửi lời mời.');
  const raw = typeof input.memberEmail === 'string' ? input.memberEmail.trim().toLowerCase() : '';
  const memberEmail = normalizeEmail(raw);
  if (raw.length > 254 || raw !== memberEmail || /\*|\.\.|^\.|\.@/.test(raw)) throw new Error('Email người nhận không hợp lệ.');
  expireRequests(store.state);
  const { owner, connector } = validate(store, input.id, memberEmail);
  // A closed profile is opened by the center, like a due scheduled removal.
  const launch = !(Date.now() - Date.parse(connector.lastSeenAt) < onlineMs);
  if (launch && !canLaunch(connector)) throw new Error('Hãy mở profile của chủ nhóm trước khi mời.');
  if (store.state.jobs.some(j => live(j) && j.connectorId === connector.id) || store.state.executionSlots.some(s => s.connectorId === connector.id)) throw new Error('Profile đang bận. Chờ xử lý xong rồi thử lại.');
  const at = new Date().toISOString();
  const job = { id: randomUUID(), kind: 'invite-member', status: 'queued', accountId: owner.id, connectorId: connector.id,
    email: owner.email, memberEmail, createdAt: at, updatedAt: at, requestUntil: new Date(Date.now() + (launch ? LAUNCH_REQUEST_MS : 300000)).toISOString(),
    completed: 0, total: 1, batchSync: launch,
    message: launch ? 'Đang mở profile chủ nhóm trên máy chủ để kiểm tra nhóm trước khi mời.' : 'Chờ profile kiểm tra lại nhóm trước khi mời.' };
  store.state.jobs.push(job);
  if (launch) store.launchRequests.add(job.id);
  return { jobId: job.id };
}

export function authorizeInvite(store, id, input) {
  const state = store.state;
  const job = state.jobs.find(j => j.kind === 'invite-member' && j.id === input.jobId && j.connectorId === id);
  if (!job || job.status !== 'running' || job.authorizedAt || !(Date.parse(job.requestUntil) > Date.now())
    || job.email !== input.email || job.memberEmail !== input.memberEmail
    || !state.executionSlots.some(s => s.jobId === job.id && s.connectorId === id && s.phase === 'running')) throw new Error('Lệnh mời đã hết hiệu lực hoặc đã được xác nhận.');
  const { owner } = validate(store, job.accountId, job.memberEmail, job);
  if (owner.email !== job.email || owner.connectorId !== id) throw new Error('Chủ nhóm đã thay đổi.');
  job.authorizedAt = job.updatedAt = new Date().toISOString();
  job.message = 'Đã cấp quyền gửi một lần. Đang kiểm tra kết quả trên Google.';
  return { authorized: true };
}

export function finishInvite(state, job, input) {
  const { family, outcome } = input.invitation || {};
  const at = new Date().toISOString();
  const owner = state.accounts.find(a => a.id === job.accountId && a.email === job.email && a.connectorId === job.connectorId && !a.removedAt);
  let verified = false;
  if (owner && job.authorizedAt && input.status === 'done' && outcome === 'sent' && family?.data && !family.error
    && pageKind(family.pageUrl) === 'family' && family.detectedEmail === job.email) {
    let data;
    try { data = familyData({ ...family.data, checkedAt: at, provenance: 'page-auto', pageUrl: family.pageUrl, evidence: family.evidence }); }
    catch { /* Invalid evidence leaves the invite in review. */ }
    if (data && isVerifiedFamilyRoster(data, job.email) && data.roster.members.some(m => m.email === job.memberEmail && ['active', 'pending'].includes(m.status))) {
      owner.family = data;
      observeFamily(state, owner);
      verified = true;
    }
  }
  job.invitationOutcome = verified ? 'sent' : 'review';
  job.status = verified ? 'done' : 'partial';
  job.completed = verified ? 1 : 0;
  job.message = verified ? 'Đã xác minh lời mời hoặc thành viên trên Google.' : job.authorizedAt
    ? 'Chưa xác minh được kết quả. Hãy đồng bộ lại trước khi mời lại.' : cleanText(input.message, 350) || 'Cần kiểm tra Family.';
  job.finishedAt = job.updatedAt = at;
  const slot = state.executionSlots.find(s => s.jobId === job.id);
  if (slot) slot.phase = 'cleanup';
  return { accepted: true };
}
