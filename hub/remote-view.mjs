import { canLaunch } from './family.mjs';

// Shared view for remote controllers (extension, Telegram). Same rules as the
// phone page in mobile/bridge.mjs: an action is offered only when the center
// would accept it, and the center still re-validates every request.
const FINISHED = ['done', 'partial', 'error', 'interrupted', 'cancelled'];
const waiting = job => Boolean(job.verificationAt && job.status === 'running');

export function remoteJob(job) {
  return {
    id: job.id, kind: job.kind === 'remove-member' ? 'remove' : job.kind === 'invite-member' ? 'invite' : job.kind || 'sync',
    member: job.memberEmail || '', owner: job.email || '', status: job.status, finished: FINISHED.includes(job.status),
    outcome: job.kind === 'invite-member' ? job.invitationOutcome || null : job.removalOutcome || null,
    message: waiting(job) ? 'Xác minh trong tab Google đang mở trên máy tính. Gmail Center sẽ tự kiểm tra lại danh sách.' : job.message || '',
    updatedAt: job.updatedAt || null,
  };
}

export function remoteView(s) {
  const owners = s.accounts.filter(a => a.family?.role === 'manager').map(a => {
    const c = s.connectors.find(c => c.id === a.connectorId);
    const { count, pendingCount } = a.family;
    const free = Number.isInteger(count) && Number.isInteger(pendingCount) ? 6 - count - pendingCount : null;
    // A closed profile is fine when the center can open it (same rule as canLaunch in family.mjs).
    const reachable = Boolean(c?.online || canLaunch(c));
    const issue = !reachable ? 'Cần mở profile trên PC' : !c.health?.ready ? 'Cần cấp quyền Google'
      : s.scheduler.paused ? 'Đang tạm dừng' : !a.family.roster?.complete || a.errors?.family ? 'Cần đồng bộ lại Family' : '';
    return {
      id: a.id, email: a.email, profile: c?.name || '', free, issue, online: Boolean(c?.online),
      // Offer the action unless it surely fails; the center's own checks
      // (queueInvite) then reply with the exact reason when it cannot invite.
      canInvite: Boolean(reachable && c.health?.familyInvites && !s.scheduler.paused && free !== 0 && !(free < 0)),
      members: s.familyMemberships.filter(m => !m.leftAt && m.managerEmail === a.email && m.connectorId === a.connectorId)
        .map(m => ({ id: m.id, memberEmail: m.memberEmail, managerEmail: m.managerEmail, connectorId: m.connectorId, lastSeenAt: m.lastSeenAt,
          previousExpiresAt: m.expiresAt, canRemove: Boolean(m.canSchedule && !m.jobId && !issue && s.capabilities.removeNow) })),
    };
  });
  const jobs = s.jobs.filter(j => j.immediate || j.kind === 'invite-member' || j.verificationAt).reverse()
    .sort((a, b) => Number(waiting(b)) - Number(waiting(a)) || (b.updatedAt || '').localeCompare(a.updatedAt || ''))
    .slice(0, 6).map(remoteJob);
  return { owners, jobs };
}

// Input for store.removeNow from a member row of remoteView().
export function removeInput(member) {
  const { id, memberEmail, managerEmail, connectorId, previousExpiresAt, lastSeenAt } = member;
  return { id, memberEmail, managerEmail, connectorId, previousExpiresAt, lastSeenAt, confirm: true };
}
