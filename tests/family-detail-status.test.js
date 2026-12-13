import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeSnapshot } from '../extension/lib/analyzer.js';
import { FAMILY_DETAIL_EVIDENCE_PREFIX, FAMILY_MEMBER_DETAIL_LABELS, familyData, isVerifiedFamilyRoster } from '../extension/lib/domain.js';

const managerEmail = 'owner@example.com';

function sample(member = {}) {
  return {
    url: 'https://myaccount.google.com/family/details',
    text: 'Gia đình của bạn trên Google',
    identity: { email: managerEmail },
    readyState: 'complete',
    familyRowsComplete: true,
    familyCurrentRole: 'manager',
    familyRows: [
      { text: 'Nguyễn An (Bạn) Người quản lý gia đình', current: true },
      { text: 'Trần Bình Thành viên', ...member },
    ],
  };
}

test('diagnoses distinct detail-reading stages without storing member links or changing roster eligibility', () => {
  for (const detailStatus of Object.keys(FAMILY_MEMBER_DETAIL_LABELS)) {
    const email = detailStatus === 'read' ? 'member@example.com' : '';
    const snapshot = sample({ detailStatus, email, memberUrl: 'https://myaccount.google.com/family/member/g/123456' });
    const result = familyData(JSON.parse(JSON.stringify(analyzeSnapshot(snapshot).data)));
    const member = result.roster.members[1];
    assert.equal(member.detailStatus, detailStatus);
    assert.equal(member.email, email);
    assert.equal(isVerifiedFamilyRoster(result, managerEmail), Boolean(email));
    assert.doesNotMatch(JSON.stringify(result.roster), /123456|https/);
  }
});

test('omits absent, unsanitized or contradictory detail-reading status from stored cards', () => {
  for (const member of [
    {},
    { detailStatus: 'constructor' },
    { detailStatus: 'https://myaccount.google.com/family/member/g/123456' },
    { detailStatus: 'read' },
    { detailStatus: { value: 'open-failed' } },
    { detailStatus: 'open-failed', email: 'member@example.com' },
  ]) {
    const result = analyzeSnapshot(sample(member)).data;
    assert.equal(Object.hasOwn(result.roster.members[1], 'detailStatus'), false);
  }
});

test('puts count-only detail diagnostics ahead of the evidence limit for older hubs', () => {
  const snapshot = sample({ detailStatus: 'no-link' });
  for (const detailStatus of ['no-link', 'open-failed', 'email-unreadable', 'read']) {
    const email = detailStatus === 'read' ? 'member@example.com' : '';
    snapshot.familyRows.push({
      text: 'Lê Minh Thành viên', detailStatus, email,
      memberUrl: 'https://myaccount.google.com/family/member/g/123456',
    });
  }
  const reading = analyzeSnapshot(snapshot);
  const compatibleReport = familyData({ ...reading.data, evidence: reading.evidence });
  assert.equal(compatibleReport.evidence[0],
    'Trang chi tiết Family: 1 đã đọc email · 2 thiếu liên kết · 1 mở thất bại · 1 chưa xác định email');
  assert.doesNotMatch(compatibleReport.evidence[0], /Lê|@|https|123456/);
  assert.equal(compatibleReport.evidence.length, 6);
  const wrongAccount = { ...snapshot, identity: { email: 'other@example.com', ambiguous: true } };
  for (const candidate of [sample(), wrongAccount]) {
    assert.ok(analyzeSnapshot(candidate).evidence.every(line => !line.startsWith(FAMILY_DETAIL_EVIDENCE_PREFIX)));
  }
});
