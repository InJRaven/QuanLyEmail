import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeSnapshot } from '../extension/lib/analyzer.js';

const subscription = (text, extra = {}) => ({ url: 'https://one.google.com/', text, identity: { email: 'a@gmail.com' }, ...extra });
const family = (text, extra = {}) => ({ url: 'https://myaccount.google.com/family/details', text, identity: { email: 'a@gmail.com' }, ...extra });
const freeAccount = (overrides = {}) => subscription('Bộ nhớ và nhiều lợi ích khác khi sử dụng Google One\nNâng cấp\nBộ nhớ\n0 GB/15 GB\nYouTube Premium Lite có trong gói Google AI Pro\nSử dụng ưu đãi', {
  storageCards: ['Bộ nhớ 0% đã dùng 0 GB/15 GB'],
  subscriptionUi: { upgradeAvailable: true, currentPlanPresent: false, manageMembershipAvailable: false },
  readyState: 'complete', ...overrides,
});
const familyIntroduction = (overrides = {}) => family('Gia đình của bạn trên Google\nĐưa cả gia đình của bạn lên Google\nTối đa 6 người có thể tham gia một Nhóm gia đình và truy cập các tính năng dễ dùng, được thiết kế cho gia đình, trên những sản phẩm của Google mà bạn yêu thích\nThiết lập Nhóm gia đình\nTận hưởng các lợi ích của gói Premium\nThành viên gia đình có thể chia sẻ các lợi ích', {
  familyUi: { setupAvailable: true }, familyRows: [], readyState: 'complete', ...overrides,
});
const familyStart = (overrides = {}) => family('Gia đình của bạn trên Google\nGia đình của bạn trên Google\nBạn có thể tạo một Nhóm gia đình gồm tối đa 6 người và cùng nhau khai thác tối đa lợi ích của Google\nBắt đầu', {
  familyUi: { startAvailable: true }, familyRows: [], readyState: 'complete', ...overrides,
});

test('reads current plan with explicit billing date, not higher tier upgrade offer', () => {
  const result = analyzeSnapshot(subscription('Your plan\nGoogle AI Pro\n5 TB\nNext payment: December 20, 2026\nUpgrade to Google AI Ultra'));
  assert.equal(result.data.plan, 'google-ai-pro');
  assert.equal(result.data.status, 'active');
  assert.equal(result.data.source, 'unknown');
  assert.equal(result.data.dateLabel, 'Next payment: December 20, 2026');
});

test('never mistakes sales-only pricing pages for an active subscription', () => {
  const result = analyzeSnapshot(subscription('Google AI Pro\nStart your free trial\nGoogle AI Ultra\nSubscribe now'));
  assert.equal(result.data.plan, 'unknown');
  assert.equal(result.data.status, 'unknown');
  assert.equal(result.data.dateLabel, '');
});

test('does not infer cancellation from cancel button or personal purchase from family manager', () => {
  const result = analyzeSnapshot(subscription('Your plan\nGoogle AI Pro\nManage membership\nCancel membership\nFamily manager'));
  assert.equal(result.data.plan, 'google-ai-pro');
  assert.equal(result.data.status, 'unknown');
  assert.equal(result.data.source, 'unknown');
});

test('Vietnamese trial dates are kept verbatim, upgrade copy is excluded', () => {
  const result = analyzeSnapshot(subscription('Gói hiện tại\nGoogle AI Pro\n5 TB\nGói dùng thử của bạn kết thúc vào 31/12/2026\nNâng cấp Google AI Ultra'));
  assert.equal(result.data.plan, 'google-ai-pro');
  assert.equal(result.data.status, 'trial');
  assert.match(result.data.dateLabel, /31\/12\/2026/);
});

test('recognizes cancelled renewal without treating access as expired', () => {
  const result = analyzeSnapshot(subscription('Your plan\nGoogle AI Pro\n5 TB\nYour subscription will not renew\nAccess until December 20, 2026'));
  assert.equal(result.data.status, 'cancelled-renewal');
  assert.match(result.data.dateLabel, /Access until/);
});

test('ambiguous current plans remain unknown', () => {
  const result = analyzeSnapshot(subscription('Your plan\nGoogle AI Pro\nGoogle AI Ultra'));
  assert.equal(result.data.plan, 'unknown');
});

test('supports scoped heading sections and historical AI Premium naming', () => {
  const result = analyzeSnapshot(subscription('Overview', { sections: [{ heading: 'Gói của bạn', text: 'Gói của bạn: Google One AI Premium' }] }));
  assert.equal(result.data.plan, 'google-ai-pro');
});

test('family sharing benefits are distinct from personally purchased subscription', () => {
  const result = analyzeSnapshot(subscription('Your plan\nGoogle AI Pro\n5 TB\nYour benefits are shared with you'));
  assert.equal(result.data.source, 'family');
});

test('explicit no-plan statement yields none with an identifiable reason', () => {
  const result = analyzeSnapshot(subscription("You don't have a Google One membership"));
  assert.equal(result.data.plan, 'none');
  assert.equal(result.data.status, 'none');
  assert.equal(result.data.noPlanReason, 'explicit-no-plan');
});

test('reported 15 GB free Google One landing page is no plan, ignoring Pro promotional banners', () => {
  const result = analyzeSnapshot(freeAccount());
  assert.equal(result.detectedEmail, 'a@gmail.com');
  assert.equal(result.data.plan, 'none');
  assert.equal(result.data.status, 'none');
  assert.equal(result.data.storageTotalGb, 15);
  assert.equal(result.data.noPlanReason, 'free-15gb-layout');
  assert.equal(result.data.source, 'unknown');
  assert.equal(result.data.dateLabel, '');
  assert.ok(result.evidence.some(text => text.includes('15 GB')));
  assert.equal(result.warnings.length, 0);
});

test('English quota, localized decimal usage and spacing around slash read the total rather than usage', () => {
  for (const card of ['Storage 1.2 GB of 15 GB', 'Bộ nhớ 428,03 MB / 15 GB', 'Bộ nhớ 16 GB/15 GB']) {
    const result = analyzeSnapshot(freeAccount({ storageCards: [card] }));
    assert.equal(result.data.storageTotalGb, 15);
    assert.equal(result.data.plan, 'none');
  }
  const english = analyzeSnapshot({ ...freeAccount(), text: 'Storage and more benefits with Google One\nUpgrade\nStorage\n0 GB of 15 GB', storageCards: ['Storage 0 GB of 15 GB'] });
  assert.equal(english.data.plan, 'none');
});

test('15 GB usage, free space, promotions or a bare number are not proof of a free quota', () => {
  for (const card of ['Bộ nhớ 15 GB / 5 TB', 'Storage 15 GB used out of 100 GB', 'Storage 15 GB free', 'Storage 15 GB', 'Get 15 GB for free']) {
    const result = analyzeSnapshot(freeAccount({ storageCards: [card] }));
    assert.equal(result.data.plan, 'unknown', card);
    assert.notEqual(result.data.storageTotalGb, 15, card);
  }
  assert.equal(analyzeSnapshot(freeAccount({ storageCards: [] })).data.plan, 'unknown', 'Do not scrape arbitrary body 15 GB as account storage.');
});

test('15 GB alone or upgrade alone cannot conclude that the account lost a plan', () => {
  assert.equal(analyzeSnapshot({ ...freeAccount(), text: 'Bộ nhớ\n0 GB/15 GB\nNâng cấp' }).data.plan, 'unknown');
  assert.equal(analyzeSnapshot(freeAccount({ subscriptionUi: { upgradeAvailable: false } })).data.plan, 'unknown');
});

test('free-layout reading requires verified email, finished page and complete captured content', () => {
  for (const extra of [{ identity: {} }, { identity: { email: 'a@gmail.com', ambiguous: true } }, { readyState: 'loading' }, { readyState: 'interactive' }, { truncated: true }]) {
    assert.equal(analyzeSnapshot(freeAccount(extra)).data.plan, 'unknown');
  }
});

test('current-plan, management, billing or family-sharing signals conflict with free quota instead of erasing paid data', () => {
  const snapshots = [
    freeAccount({ currentPlanCards: ['Gói hiện tại Google AI Pro (5 TB)'] }),
    freeAccount({ subscriptionUi: { upgradeAvailable: true, currentPlanPresent: true } }),
    freeAccount({ subscriptionUi: { upgradeAvailable: true, manageMembershipAvailable: true } }),
    { ...freeAccount(), text: freeAccount().text + '\nNext payment: December 20, 2026' },
    { ...freeAccount(), text: freeAccount().text + '\nYour benefits are shared with you' },
  ];
  for (const snapshot of snapshots) {
    const result = analyzeSnapshot(snapshot);
    assert.equal(result.data.plan, 'unknown');
    assert.ok(result.warnings.some(warning => warning.includes('15 GB')));
  }
});

test('conflicting storage card totals never yield a no-plan conclusion', () => {
  const result = analyzeSnapshot(freeAccount({ storageCards: ['Bộ nhớ 0 GB/15 GB', 'Bộ nhớ gia đình 428 GB/5 TB'] }));
  assert.equal(result.data.storageTotalGb, null);
  assert.equal(result.data.plan, 'unknown');
});

test('clear current paid plan remains paid when 15 GB is only usage or promotional free space', () => {
  const result = analyzeSnapshot(subscription('Gói hiện tại\nGoogle AI Pro (5 TB)\nBộ nhớ\n15 GB/5 TB\n15 GB miễn phí', {
    storageCards: ['Bộ nhớ 15 GB/5 TB'], subscriptionUi: { currentPlanPresent: true }, readyState: 'complete',
  }));
  assert.equal(result.data.plan, 'google-ai-pro');
  assert.equal(result.data.storageTotalGb, 5120);
  assert.equal(result.data.noPlanReason, null);
});

test('does not use email in page URL, member list or arbitrary body as current account identity', () => {
  const result = analyzeSnapshot({ url: 'https://one.google.com/?authuser=a@gmail.com', text: 'Member: b@gmail.com', identity: {} });
  assert.equal(result.detectedEmail, null);
  assert.match(result.warnings[0], /email/);
  assert.equal(result.pageUrl, 'https://one.google.com/');
});

test('conflicting identity is left for explicit review', () => {
  const result = analyzeSnapshot(subscription('Your plan\nGoogle AI Pro', { identity: { email: 'a@gmail.com', ambiguous: true } }));
  assert.equal(result.detectedEmail, null);
});

test('family count requires explicit inclusion of manager, max capacity is not occupied count', () => {
  const result = analyzeSnapshot(family('Your family group\nYou can share with up to 5 other family members\nFamily manager'));
  assert.equal(result.data.status, 'unknown');
  assert.equal(result.data.count, null);
  assert.equal(result.data.role, 'unknown');
});

test('reads explicit family total including manager; pending invitations stay unknown unless confirmed', () => {
  const result = analyzeSnapshot(family('Your family group\nYou are the family manager\nFamily members: 5 (including the manager)\nInvite family members'));
  assert.equal(result.data.count, 5);
  assert.equal(result.data.role, 'manager');
  assert.equal(result.data.pendingCount, null);
});

test('incomplete visible member rows are not assumed to be the full total', () => {
  const result = analyzeSnapshot(family('Your family group\nShow more', { familyRows: [{ text: 'A (You) Family manager' }, { text: 'B Family member' }, { text: 'C Invitation sent Pending' }] }));
  assert.equal(result.data.count, null);
  assert.equal(result.data.pendingCount, null);
  assert.equal(result.data.role, 'manager');
  assert.ok(result.warnings.some(warning => warning.includes('2 dòng thành viên và 1 dòng lời mời')));
});

test('reads Vietnamese current-plan card even if DOM separates Google AI and Pro or flattens the card', () => {
  const result = analyzeSnapshot(subscription('Trang chủ Gói hiện tại Google AI Pro (5 TB) Là thành viên kể từ 22 tháng 10, 2026', { currentPlanCards: ['Gói hiện tại Google AI Pro (5 TB) Là thành viên kể từ 22 tháng 10, 2026'] }));
  assert.equal(result.data.plan, 'google-ai-pro');
  assert.equal(result.data.status, 'unknown');
  const split = analyzeSnapshot(subscription('Gói hiện tại\nGoogle AI\nPro (5 TB)'));
  assert.equal(split.data.plan, 'google-ai-pro');
});

test('reads full six-member Family cards from the reported Vietnamese layout', () => {
  const result = analyzeSnapshot(family('Gia đình của bạn trên Google\nGoogle AI Pro\nGói này đang được chia sẻ với gia đình của bạn', {
    familyRows: [{ text: 'An Ngọc Người quản lý gia đình' }, ...['Một', 'Hai', 'Ba', 'Bốn', 'Năm'].map(name => ({ text: `${name} Thành viên` }))],
    familyManagerIsCurrent: true,
  }));
  assert.equal(result.data.status, 'member'); assert.equal(result.data.count, 6);
  assert.equal(result.data.pendingCount, 0); assert.equal(result.data.role, 'manager');
});

test('Vietnamese family cards identify the current manager or member separately from the group manager', () => {
  const snapshot = family('Gia đình của bạn trên Google\nGoogle AI Pro\nGói này đang được chia sẻ với gia đình của bạn', {
    familyRows: [{ text: 'Nhi Quynh Người quản lý gia đình' }, ...['Ngọc Ánh', 'Nguyễn Thanh Vân', 'Ánh Dương', 'Hoàng Anh', 'Giang Hoàng'].map(name => ({ text: `${name} Thành viên` }))],
  });
  for (const role of ['manager', 'member', 'unknown']) {
    const result = analyzeSnapshot({ ...snapshot, familyCurrentRole: role });
    assert.equal(result.data.role, role);
    assert.equal(result.data.count, 6);
    assert.equal(result.data.pendingCount, 0);
    if (role !== 'unknown') assert.ok(result.evidence.some(text => text.includes('Thẻ Family khớp tài khoản')));
  }
});

test('family role matching requires verified identity and conflicting role signals stay unknown', () => {
  const snapshot = family('Gia đình của bạn trên Google', { familyRows: [{ text: 'Nhi Quynh Người quản lý gia đình' }], familyCurrentRole: 'manager' });
  for (const identity of [{}, { email: 'a@gmail.com', ambiguous: true }]) assert.equal(analyzeSnapshot({ ...snapshot, identity }).data.role, 'unknown');
  const conflict = analyzeSnapshot({ ...snapshot, text: 'Gia đình của bạn trên Google\nBạn là thành viên trong nhóm gia đình' });
  assert.equal(conflict.data.role, 'unknown');
  assert.ok(conflict.warnings.some(text => text.includes('không khớp')));
});

test('unknown family roles retain bounded diagnostic evidence through the six-line persistence limit', () => {
  const snapshot = family('Gia đình của bạn trên Google', {
    familyRows: [{ text: 'Nhi Quynh Người quản lý gia đình' }, ...['Một', 'Hai', 'Ba', 'Bốn', 'Năm'].map(name => ({ text: `${name} Thành viên` }))],
    familyCurrentRole: 'unknown',
    familyRoleDiagnostics: { readerVersion: '2.4.2', reason: 'identity-name-missing', accountName: '', managerName: 'Nhi Quynh' },
  });
  const result = analyzeSnapshot(snapshot);
  assert.equal(result.data.role, 'unknown');
  assert.equal(result.data.count, 6);
  assert.ok(result.evidence.some(text => text.startsWith('Bộ đọc Family v2.4.2:')));
  assert.ok(result.evidence.some(text => text.includes('Tên tài khoản Google: (không đọc được); tên trên thẻ quản lý: Nhi Quynh')));
  assert.ok(result.evidence.length <= 6);
  assert.ok(!Object.hasOwn(result, 'text'));
});

test('reordered account-name matches persist the role and explanation rather than the old name mismatch', () => {
  const result = analyzeSnapshot(family('Gia đình của bạn trên Google', {
    familyRows: [{ text: 'Nhi Quynh Người quản lý gia đình' }, { text: 'Ngọc Ánh Thành viên' }],
    familyCurrentRole: 'manager', familyRoleDiagnostics: { readerVersion: '2.4.3', reason: 'matched-name-order', accountName: 'Quynh Nhi', managerName: 'Nhi Quynh' },
  }));
  assert.equal(result.data.role, 'manager');
  assert.equal(result.data.count, 2);
  assert.ok(result.evidence.some(text => text.includes('đổi thứ tự họ/tên')));
  assert.ok(result.evidence.some(text => text.includes('Tên tài khoản Google: Quynh Nhi; tên trên thẻ quản lý: Nhi Quynh')));
});

test('reported five active members and a Vietnamese future-expiry invitation produce 5/6 members plus one pending invite', () => {
  const rows = ['Quoc An Người quản lý gia đình', ...['Van ton long', 'Hà Phương Nguyễn', 'KIM Drake', 'Thang'].map(name => `${name} Thành viên`), 'invited@example.com Lời mời sẽ hết hạn vào ngày 7 thg 12'];
  const result = analyzeSnapshot(family(`Gia đình của bạn trên Google\n${rows.join('\n')}`, {
    familyRows: rows.map(text => ({ text })), familyRowsComplete: true, readyState: 'complete', familyCurrentRole: 'manager',
    familyRoleDiagnostics: { readerVersion: '2.4.4', reason: 'matched-name-order', accountName: 'An Quoc', managerName: 'Quoc An' },
  }));
  assert.equal(result.data.count, 5);
  assert.equal(result.data.pendingCount, 1);
  assert.equal(result.data.role, 'manager');
  assert.ok(result.evidence.some(text => text.includes('Lời mời sẽ hết hạn')));
  assert.ok(result.evidence.some(text => text.includes('5 người đã tham gia, 1 lời mời chờ')));
  assert.ok(result.evidence.length <= 6);
});

test('invitation dates remain UI evidence, not parsed into expired status or counted as active members', () => {
  for (const text of ['Lời mời sẽ hết hạn vào ngày 7 thg 12', 'Lời mời sắp hết hạn', 'Invitation expires on December 7', 'Invite will expire on December 7', 'Invitation sent Pending', 'Đã mời']) {
    const result = analyzeSnapshot(family('Gia đình của bạn trên Google', { familyRows: [{ text: 'Owner Người quản lý gia đình' }, { text: `a@example.com ${text}` }] }));
    assert.equal(result.data.count, 1, text);
    assert.equal(result.data.pendingCount, 1, text);
  }
  for (const text of ['Lời mời đã hết hạn', 'Lời mời hết hạn', 'Invitation expired', 'Invitation has expired']) {
    const result = analyzeSnapshot(family('Gia đình của bạn trên Google', { familyRows: [{ text: 'Owner Người quản lý gia đình' }, { text: `a@example.com ${text}` }] }));
    assert.equal(result.data.count, 1, text);
    assert.equal(result.data.pendingCount, 0, text);
    assert.ok(result.evidence.some(line => line.includes(text)));
  }
});

test('missing, collapsed, truncated, loading and over-capacity invitation lists cannot become a confirmed zero', () => {
  const rows = ['Owner Người quản lý gia đình', 'Member Thành viên'];
  const base = family(`Gia đình của bạn trên Google\n${rows.join('\n')}`, { familyRows: rows.map(text => ({ text })) });
  for (const changes of [{ familyRowsComplete: false }, { truncated: true }, { readyState: 'loading' }, { readyState: 'interactive' }, { text: base.text + '\nXem thêm' }]) {
    assert.equal(analyzeSnapshot({ ...base, ...changes }).data.pendingCount, null, JSON.stringify(changes));
  }
  const missingInvite = analyzeSnapshot({ ...base, text: base.text + '\ninvited@example.com\nLời mời sẽ hết hạn vào ngày 7 thg 12' });
  assert.equal(missingInvite.data.count, 2);
  assert.equal(missingInvite.data.pendingCount, null);
  assert.ok(missingInvite.warnings.some(text => text.includes('không mặc định 0')));
  const tooMany = analyzeSnapshot(family('Gia đình của bạn trên Google', { familyRows: [...rows.map(text => ({ text })), ...Array.from({ length: 5 }, (_, index) => ({ text: `invited${index}@example.com Lời mời sẽ hết hạn vào ngày 7 thg 12` }))] }));
  assert.equal(tooMany.data.pendingCount, null);
  const unknown = analyzeSnapshot(family('Gia đình của bạn trên Google', { familyRows: [{ text: rows[0] }, { text: 'a@example.com Lời mời chưa rõ trạng thái' }] }));
  assert.equal(unknown.data.pendingCount, null);
});

test('reported five-member family with an invitation-capacity button has zero pending invitations, not unknown or one', () => {
  const rows = ['Điền Hữu Người quản lý gia đình', ...['Tuyết Mơ', 'Pham Nam', 'Hoàng Nguyễn', 'Mychos'].map(name => `${name} Thành viên`)];
  for (const action of ['Gửi lời mời (còn 1 lời mời)', 'Gửi lời mời\n(còn 1 lời mời)', '+ Gửi lời mời (còn 1 lời mời)', 'Send invitation (1 invitation left)', 'Invite family members', 'Gửi lời mời để thêm thành viên']) {
    const result = analyzeSnapshot(family(`Gia đình của bạn trên Google\n${rows.join('\n')}\n${action}`, {
      familyRows: rows.map(text => ({ text })), familyRowsComplete: true, readyState: 'complete', familyCurrentRole: 'manager',
    }));
    assert.equal(result.data.count, 5, action);
    assert.equal(result.data.pendingCount, 0, action);
    assert.equal(result.data.role, 'manager');
    assert.ok(!result.warnings.some(text => text.includes('chưa thu thập đủ thẻ')), action);
    assert.ok(result.evidence.some(text => text.includes('5 người đã tham gia, 0 lời mời chờ')));
  }
});

test('invitation actions never hide real pending or missing invitation cards and cannot prove a collapsed list is complete', () => {
  const rows = ['Owner Người quản lý gia đình', 'Member Thành viên'];
  const action = 'Gửi lời mời (còn 1 lời mời)';
  const invitation = 'a@example.com Lời mời sẽ hết hạn vào ngày 7 thg 12';
  const base = family(`Gia đình của bạn trên Google\n${rows.join('\n')}\n${action}`, { familyRows: rows.map(text => ({ text })), familyRowsComplete: true, readyState: 'complete' });
  const pending = analyzeSnapshot({ ...base, text: `${base.text}\n${invitation}`, familyRows: [...base.familyRows, { text: invitation }] });
  assert.equal(pending.data.count, 2);
  assert.equal(pending.data.pendingCount, 1);
  const missing = analyzeSnapshot({ ...base, text: `${base.text}\n${invitation}` });
  assert.equal(missing.data.pendingCount, null);
  assert.ok(missing.warnings.some(text => text.includes('không mặc định 0')));
  assert.equal(analyzeSnapshot({ ...base, text: `${base.text}\nXem thêm` }).data.pendingCount, null);
  assert.equal(analyzeSnapshot({ ...base, familyRowsComplete: false }).data.pendingCount, null);
  assert.equal(analyzeSnapshot(family(`Gia đình của bạn trên Google\n${action}`)).data.pendingCount, null, 'A send-invitation button alone does not prove a full member list.');
});

test('no group must be explicit, not an upsell button', () => {
  assert.equal(analyzeSnapshot(family('Create a family group')).data.status, 'unknown');
  const result = analyzeSnapshot(family('Bạn chưa tham gia nhóm gia đình'));
  assert.equal(result.data.status, 'none');
  assert.equal(result.data.count, 0);
  for (const extra of [{ familyRows: [{ text: 'An Thành viên' }] }, { readyState: 'loading' }, { truncated: true },
    { familyUi: { loading: true } }, { familyUi: { groupManagementAvailable: true } }, { familyUi: { rowsIncomplete: true } }]) {
    assert.equal(analyzeSnapshot(family('Bạn chưa tham gia nhóm gia đình', extra)).data.status, 'unknown');
  }
});

test('reported signed-in Family introduction with setup control means no group, not six members', () => {
  const result = analyzeSnapshot(familyIntroduction());
  assert.equal(result.detectedEmail, 'a@gmail.com');
  assert.equal(result.data.status, 'none');
  assert.equal(result.data.role, 'unknown');
  assert.equal(result.data.count, 0);
  assert.equal(result.data.pendingCount, 0);
  assert.ok(result.evidence.some(text => text.includes('trang giới thiệu') && text.includes('Thiết lập Nhóm gia đình')));
  assert.ok(result.evidence.some(text => text.includes('sức chứa')));
  assert.deepEqual(result.warnings, []);
  assert.ok(!Object.hasOwn(result, 'text'));
});

test('Family introduction supports English, whitespace and supported Family entry URLs', () => {
  for (const url of ['https://myaccount.google.com/family/details', 'https://myaccount.google.com/u/1/family/details?authuser=wrong@example.com', 'https://families.google.com/families']) {
    for (const text of [familyIntroduction().text.replace(/ /g, '\n'), 'Your family on Google\nBring your family together on Google\nUp to 6 people can join a family group and use family-friendly features\nSet up family group']) {
      const result = analyzeSnapshot(familyIntroduction({ url, text }));
      assert.equal(result.data.status, 'none');
      assert.equal(result.data.count, 0);
      assert.equal(result.detectedEmail, 'a@gmail.com');
    }
  }
});

test('setup text, a generic title, capacity or an upsell alone cannot prove Family absence', () => {
  for (const changes of [
    { familyUi: {} }, { familyUi: { setupAvailable: 'true' } },
    { text: 'Gia đình của bạn trên Google\nThiết lập Nhóm gia đình' },
    { text: 'Đưa cả gia đình của bạn lên Google\nTối đa 6 người có thể tham gia một Nhóm gia đình' },
    { text: 'Gia đình của bạn trên Google\nĐưa cả gia đình của bạn lên Google\nThiết lập Nhóm gia đình' },
    { text: 'Gia đình của bạn trên Google\nTối đa 6 người có thể tham gia một Nhóm gia đình\nThiết lập Nhóm gia đình' },
  ]) {
    const result = analyzeSnapshot(familyIntroduction(changes));
    assert.equal(result.data.status, 'unknown', JSON.stringify(changes));
    assert.equal(result.data.count, null);
    assert.equal(result.data.pendingCount, null);
  }
  const one = analyzeSnapshot(familyIntroduction({ url: 'https://one.google.com/' }));
  assert.equal(one.kind, 'subscription');
  assert.equal(one.data.plan, 'unknown');
});

test('Family introduction needs verified identity and fully loaded, untruncated, non-busy content', () => {
  for (const changes of [{ identity: {} }, { identity: { email: 'invalid' } }, { identity: { email: 'a@gmail.com', ambiguous: true } },
    { readyState: undefined }, { readyState: 'loading' }, { readyState: 'interactive' }, { truncated: true },
    { familyUi: { setupAvailable: true, loading: true } }, { text: familyIntroduction().text + '\nXem thêm' }]) {
    const result = analyzeSnapshot(familyIntroduction(changes));
    assert.equal(result.data.status, 'unknown', JSON.stringify(changes));
    assert.equal(result.data.count, null);
    assert.equal(result.data.pendingCount, null);
  }
});

test('Family introduction conflicts with actual membership, invitation or management signals instead of erasing a group', () => {
  const base = familyIntroduction();
  for (const changes of [
    { familyRows: [{ text: 'Owner Người quản lý gia đình' }] },
    { familyRows: [{ text: 'Other Thành viên' }] },
    { familyRows: [{ text: 'invited@example.com Lời mời sẽ hết hạn vào ngày 7 thg 12' }] },
    { familyRows: [{ text: 'Invitation state not yet read' }] },
    { familyCurrentRole: 'manager' }, { familyCurrentRole: 'member' },
    { familyUi: { setupAvailable: true, groupManagementAvailable: true } },
    { familyUi: { setupAvailable: true, rowsIncomplete: true } },
    ...['Bạn là người quản lý gia đình', 'Bạn là thành viên trong nhóm gia đình', 'Family members: 2 (including the manager)', 'Lời mời sẽ hết hạn vào ngày 7 thg 12'].map(text => ({ text: base.text + '\n' + text })),
  ]) {
    const result = analyzeSnapshot({ ...base, ...changes });
    assert.equal(result.data.status, 'unknown', JSON.stringify(changes));
    assert.equal(result.data.role, 'unknown');
    assert.equal(result.data.count, null);
    assert.equal(result.data.pendingCount, null);
    assert.ok(result.warnings.some(text => text.includes('mâu thuẫn')));
  }
});

test('reported Family page with creation explanation and Bắt đầu is unconfigured, never six joined members', () => {
  for (const text of [familyStart().text, familyStart().text.replace(/ /g, '\n'),
    'Your family on Google\nYou can create a family group of up to 6 people and enjoy Google benefits together\nGet started']) {
    const result = analyzeSnapshot(familyStart({ text }));
    assert.equal(result.data.status, 'none');
    assert.equal(result.data.count, 0);
    assert.equal(result.data.pendingCount, 0);
    assert.equal(result.data.role, 'unknown');
    assert.deepEqual(result.warnings, []);
    assert.ok(result.evidence.some(line => line.includes('Bắt đầu / Get started')));
    assert.ok(result.evidence.some(line => line.includes('sức chứa')));
  }
});

test('Bắt đầu alone, other landing copy, unverified or incomplete Family pages do not prove absence', () => {
  for (const changes of [
    { text: 'Gia đình của bạn trên Google\nBắt đầu' }, { text: 'Bắt đầu' },
    { text: familyStart().text.replaceAll('Gia đình của bạn trên Google', 'Tài khoản Google') },
    { familyUi: {} }, { familyUi: { startAvailable: 'true' } }, { familyUi: { setupAvailable: true } },
    { text: familyIntroduction().text, familyUi: { startAvailable: true } },
    { identity: {} }, { identity: { email: 'a@gmail.com', ambiguous: true } }, { readyState: 'loading' },
    { readyState: 'interactive' }, { truncated: true }, { familyUi: { startAvailable: true, loading: true } },
  ]) {
    const result = analyzeSnapshot(familyStart(changes));
    assert.equal(result.data.status, 'unknown', JSON.stringify(changes));
    assert.equal(result.data.count, null);
    assert.equal(result.data.pendingCount, null);
  }
});

test('Bắt đầu layout cannot overwrite contradictory Family member, invitation or management evidence', () => {
  for (const changes of [
    { familyRows: [{ text: 'Owner Người quản lý gia đình' }] }, { familyCurrentRole: 'manager' },
    { familyUi: { startAvailable: true, groupManagementAvailable: true } },
    { familyUi: { startAvailable: true, rowsIncomplete: true } },
    { text: familyStart().text + '\nBạn là thành viên trong nhóm gia đình' },
    { text: familyStart().text + '\nLời mời sẽ hết hạn vào ngày 7 thg 12' },
  ]) {
    const result = analyzeSnapshot(familyStart(changes));
    assert.equal(result.data.status, 'unknown');
    assert.ok(result.warnings.some(line => line.includes('mâu thuẫn')));
  }
});

test('conflicting family membership and absence never yields definitive status', () => {
  const result = analyzeSnapshot(family('Your family group\nYou are the family manager\nYou are not in a family group'));
  assert.equal(result.data.status, 'unknown');
});

test('generic family page title and creation prompt are not proof of membership', () => {
  const result = analyzeSnapshot(family('Your family\nCreate a family group\nInvite family members'));
  assert.equal(result.data.status, 'unknown');
  assert.equal(result.data.count, null);
});

test('rejects unsupported pages and never returns raw page text', () => {
  assert.throws(() => analyzeSnapshot({ url: 'https://mail.google.com/', text: 'Secret mail body' }));
  const result = analyzeSnapshot(subscription('Unrelated private text'));
  assert.ok(!Object.hasOwn(result, 'text'));
  assert.ok(!JSON.stringify(result).includes('Unrelated private text'));
});
