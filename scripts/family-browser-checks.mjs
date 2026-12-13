import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { collectVisiblePage } from '../extension/lib/collector.js';
import { analyzeSnapshot } from '../extension/lib/analyzer.js';
import { CONNECTOR_VERSION, familyEmptySlotSummary } from '../extension/lib/domain.js';

// Synthetic DOM only, on the isolated browser's intercepted Family page.
// Never navigate or change a real Google session to diagnose role matching.
export async function verifyFamilyRoles({ page, cdp, record, artifacts }) {
  const rows = [
    ['Nhi Quynh', 'Người quản lý gia đình'], ['Ngọc Ánh', 'Thành viên'],
    ['Nguyễn Thanh Vân', 'Thành viên'], ['Ánh Dương', 'Thành viên'],
    ['Hoàng Anh', 'Thành viên'], ['Giang Hoàng', 'Thành viên'],
  ];
  const escape = text => String(text).replace(/[&<>"']/g, value => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[value]);
  const { frameTree } = await cdp.send('Page.getFrameTree', {}, page.sessionId);
  const snapshots = [];
  const inspect = async ({ label = 'Tài khoản Google: Nhi Quynh\n(nhi@example.com)', title = '', items = rows, tag = 'div', extraHeader = '', splitNames = false, mixedCards = false, more = '', duplicateInvitation = false, invitationAction = '' } = {}) => {
    const html = `<!doctype html><html lang="vi"><head><meta charset="utf-8"><title>Family role fixture</title><style>body{font:16px Arial,sans-serif;background:#f0f4f9;color:#182026;margin:32px auto;max-width:650px}header{text-align:right}h1{font-size:28px}.member-card{display:flex;gap:14px;padding:16px;background:#fff;margin:2px;border-radius:5px}.avatar{display:grid;place-items:center;min-width:36px;height:36px;background:#e5e9ee;border-radius:50%}.role{margin-top:6px;font-size:14px}</style></head><body><header><button aria-label="${escape(label)}" title="${escape(title)}">G</button>${extraHeader}</header><main><h1>Gia đình của bạn trên Google</h1><p>Với Nhóm gia đình, bạn có thể chia sẻ các dịch vụ của Google với những người thân yêu.</p><div>${items.map(([name, role]) => `<${tag} class="member-card"${tag === 'a' ? ' href="/family/member/test"' : ''}><div class="avatar">${escape(name[0])}</div><div><div>${escape(name)}</div><div class="role">${escape(role)}</div></div></${tag}>`).join('')}</div><h3>Google AI Pro</h3><p>Gói này đang được chia sẻ với gia đình của bạn</p></main></body></html>`;
    await cdp.send('Page.setDocumentContent', { frameId: frameTree.frame.id, html }, page.sessionId);
    if (mixedCards) await page.evaluate(`document.querySelectorAll('.member-card').forEach(card=>{if(/lời mời|invitation/i.test(card.textContent)){const plain=document.createElement('div');plain.className='member-card';plain.append(...card.childNodes);card.replaceWith(plain)}})`);
    if (more) await page.evaluate(`(()=>{const note=document.createElement('p');note.textContent=${JSON.stringify(more)};document.querySelector('main').append(note)})()`);
    if (invitationAction) await page.evaluate(`(()=>{const button=document.createElement('button');button.type='button';const mark=document.createElement('span');mark.textContent='+ ';const label=document.createElement('span');label.textContent=${JSON.stringify(invitationAction)};button.append(mark,label);document.querySelector('main').append(button)})()`);
    if (duplicateInvitation) await page.evaluate(`(()=>{const card=[...document.querySelectorAll('.member-card')].find(node=>/lời mời|invitation/i.test(node.textContent));if(card)card.after(card.cloneNode(true))})()`);
    if (splitNames) await page.evaluate(`document.querySelectorAll('.member-card').forEach(card=>{const name=card.querySelector('.role').previousElementSibling;const words=name.textContent.split(' ');name.replaceChildren(...words.map(word=>{const line=document.createElement('div');line.textContent=word;return line}));})`);
    const snapshot = await page.evaluate(`(${collectVisiblePage.toString()})()`);
    const result = analyzeSnapshot(snapshot);
    snapshots.push({ snapshot, result });
    return { snapshot, result };
  };
  for (const label of ['Tài khoản Google: Nhi Quynh\n(nhi@example.com)', 'Tài khoản Google:\nNhi Quynh\nnhi@example.com', 'Google Account: Nhi Quynh (nhi@example.com)']) {
    const { snapshot, result } = await inspect({ label, title: label });
    assert.equal(snapshot.identity.email, 'nhi@example.com');
    assert.equal(snapshot.identity.name, 'Nhi Quynh');
    assert.equal(snapshot.familyRows.length, 6);
    assert.equal(snapshot.familyRows[0].name, 'Nhi Quynh');
    assert.equal(result.data.role, 'manager');
    assert.equal(result.data.count, 6);
    assert.equal(result.data.pendingCount, 0);
    assert.ok(result.evidence.some(line => line.includes('Thẻ Family khớp tài khoản')));
  }
  record('Vietnamese manager cards match the verified current account with text avatars, multiline account labels and labels without parentheses');
  const screenshot = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true }, page.sessionId);
  await writeFile(path.join(artifacts, 'family-manager-role-fixture.png'), Buffer.from(screenshot.data, 'base64'));

  const member = await inspect({ label: 'Tài khoản Google: Ngọc Ánh (anh@example.com)', tag: 'a' });
  assert.equal(member.snapshot.familyCurrentRole, 'member');
  assert.equal(member.result.data.role, 'member');
  assert.equal(member.result.data.count, 6);
  record('Current family members are not misidentified as manager when another person has the manager card');

  const prefix = await inspect({ label: 'Tài khoản Google: Nhi (nhi@example.com)' });
  assert.equal(prefix.result.data.role, 'unknown');
  const duplicate = await inspect({ items: [rows[0], ['Nhi Quynh', 'Thành viên'], ...rows.slice(2)] });
  assert.equal(duplicate.result.data.role, 'unknown');
  const ambiguous = await inspect({ extraHeader: '<button aria-label="Tài khoản Google: Ngọc Ánh (anh@example.com)">Other account</button>' });
  assert.equal(ambiguous.snapshot.identity.ambiguous, true);
  assert.equal(ambiguous.result.data.role, 'unknown');
  const hidden = await inspect({ label: '', extraHeader: '<button aria-hidden="true" aria-label="Tài khoản Google: Nhi Quynh (nhi@example.com)">Hidden account</button>' });
  assert.equal(hidden.snapshot.identity.email, null);
  assert.equal(hidden.result.data.role, 'unknown');
  record('Prefix names, duplicate names, ambiguous account emails and hidden account controls cannot falsely assign family management');
  const wrapped = await inspect({ tag: 'a', splitNames: true });
  assert.equal(wrapped.snapshot.familyRows[0].name, 'Nhi Quynh');
  assert.equal(wrapped.result.data.role, 'manager');
  const formatted = await inspect({ label: 'Tài khoản Google: \u200eNhi Quynh\u200f (nhi@example.com)' });
  assert.equal(formatted.result.data.role, 'manager');
  record('Split name DOM and invisible direction/formatting characters no longer prevent an exact family role match');
  const nameMissing = await inspect({ label: 'Tài khoản Google: (nhi@example.com)' });
  assert.equal(nameMissing.result.data.role, 'unknown');
  assert.ok(nameMissing.result.evidence.some(line => line.includes(`Bộ đọc Family v${CONNECTOR_VERSION}:`)));
  assert.equal(nameMissing.snapshot.familyRoleDiagnostics.reason, 'identity-name-missing');
  const nameMismatch = await inspect({ label: 'Tài khoản Google: Another Name (nhi@example.com)' });
  assert.equal(nameMismatch.result.data.role, 'unknown');
  assert.equal(nameMismatch.snapshot.familyRoleDiagnostics.reason, 'name-not-matched');
  record('Unknown family roles include reader version and precise missing-name/mismatch diagnostics instead of silently returning unknown');

  const reorderedManager = await inspect({ label: 'Tài khoản Google: Quynh Nhi (nhi@example.com)' });
  assert.equal(reorderedManager.snapshot.familyCurrentRole, 'manager');
  assert.equal(reorderedManager.snapshot.familyRoleDiagnostics.reason, 'matched-name-order');
  assert.equal(reorderedManager.result.data.role, 'manager');
  assert.ok(reorderedManager.result.evidence.some(line => line.includes('đổi thứ tự họ/tên')));
  const reorderedMember = await inspect({ label: 'Tài khoản Google: Ánh Ngọc (anh@example.com)' });
  assert.equal(reorderedMember.result.data.role, 'member');
  const orderCollision = await inspect({ label: 'Tài khoản Google: Quynh Nhi (nhi@example.com)', items: [rows[0], ['Quynh Nhi', 'Thành viên'], ...rows.slice(2)] });
  assert.equal(orderCollision.snapshot.familyRoleDiagnostics.reason, 'multiple-matching-rows');
  assert.equal(orderCollision.result.data.role, 'unknown');
  record('Reported Quynh Nhi/Nhi Quynh name-order difference matches the unique role card; reordered members work and name-order collisions stay unknown');

  const decoratedName = 'Hoàng Nam GTA SUPPORT •';
  const decoratedRows = [['SUPPORT • Hoàng Nam GTA', 'Người quản lý gia đình'],
    ...['Trúc Vy Nguyễn Trương', 'kiên đỗ', 'Hieu Minh', 'Đỗ Đăng Đức', 'Hương Nguyễn Thi'].map(name => [name, 'Thành viên'])];
  for (const tag of ['div', 'a']) {
    const decorated = await inspect({ label: `Tài khoản Google: ${decoratedName} (owner@example.com)`, items: decoratedRows, tag });
    assert.equal(decorated.snapshot.identity.name, decoratedName);
    assert.equal(decorated.snapshot.familyRows[0].name, decoratedRows[0][0]);
    assert.equal(decorated.snapshot.familyRoleDiagnostics.reason, 'matched-name-order-with-separator');
    assert.equal(decorated.result.data.role, 'manager');
    assert.equal(decorated.result.data.count, 6);
    assert.equal(decorated.result.data.pendingCount, 0);
    assert.ok(decorated.result.evidence.some(line => line.includes('giữ nguyên dấu phân cách')));
  }
  record('Reported Hoàng Nam GTA SUPPORT • / SUPPORT • Hoàng Nam GTA display-name rotation matches the unique Family manager without discarding punctuation or name parts');
  const decoratedMember = await inspect({ label: `Tài khoản Google: ${decoratedName} (member@example.com)`,
    items: [['Someone Else', 'Người quản lý gia đình'], ['SUPPORT • Hoàng Nam GTA', 'Thành viên']] });
  assert.equal(decoratedMember.result.data.role, 'member');
  const decoratedCollision = await inspect({ label: `Tài khoản Google: ${decoratedName} (owner@example.com)`,
    items: [decoratedRows[0], [decoratedName, 'Thành viên'], ...decoratedRows.slice(2)] });
  assert.equal(decoratedCollision.result.data.role, 'unknown');
  for (const name of ['Hoàng Nam GTA', 'Hoàng Nam GTA SUPPORT', 'Hoang Nam GTA SUPPORT •', 'Hoàng Nam GTA SUPPORT ·']) {
    assert.equal((await inspect({ label: `Tài khoản Google: ${name} (owner@example.com)`, items: decoratedRows })).result.data.role, 'unknown', name);
  }
  record('Decorated names do not promote a member to manager or match missing words, different accents/separators or duplicate matching cards');

  const activeRows = [['Quoc An', 'Người quản lý gia đình'], ...['Van ton long', 'Hà Phương Nguyễn', 'KIM Drake', 'Thang'].map(name => [name, 'Thành viên'])];
  const invitedRow = ['invited@example.com', 'Lời mời sẽ hết hạn vào ngày 7 thg 12'];
  for (const options of [{ tag: 'div' }, { tag: 'a' }, { tag: 'a', mixedCards: true }, { tag: 'a', mixedCards: true, duplicateInvitation: true }]) {
    const { snapshot, result } = await inspect({ label: 'Tài khoản Google: An Quoc (owner@example.com)', items: [...activeRows, invitedRow], ...options });
    assert.equal(snapshot.familyRows.length, 6, JSON.stringify({ options, familyRows: snapshot.familyRows, familyRowsComplete: snapshot.familyRowsComplete }));
    assert.equal(snapshot.familyRowsComplete, true, JSON.stringify({ options, familyRows: snapshot.familyRows, readyState: snapshot.readyState }));
    assert.equal(result.data.count, 5);
    assert.equal(result.data.pendingCount, 1);
    assert.equal(result.data.role, 'manager');
    assert.ok(result.evidence.some(line => line.includes('invited@example.com Lời mời sẽ hết hạn vào ngày 7 thg 12')));
    assert.ok(result.evidence.some(line => line.includes('5 người đã tham gia, 1 lời mời chờ')));
  }
  record('Reported Vietnamese expiry invitation is counted once beside five active members across plain, linked and mixed Family cards');
  await inspect({ label: 'Tài khoản Google: An Quoc (owner@example.com)', items: [...activeRows, invitedRow], tag: 'a', mixedCards: true });
  const inviteScreenshot = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true }, page.sessionId);
  await writeFile(path.join(artifacts, 'family-pending-invitation-fixture.png'), Buffer.from(inviteScreenshot.data, 'base64'));

  const noInvite = await inspect({ label: 'Tài khoản Google: An Quoc (owner@example.com)', items: activeRows });
  assert.equal(noInvite.result.data.pendingCount, 0);
  const expired = await inspect({ label: 'Tài khoản Google: An Quoc (owner@example.com)', items: [...activeRows, ['invited@example.com', 'Lời mời đã hết hạn']], tag: 'a', mixedCards: true });
  assert.equal(expired.result.data.count, 5);
  assert.equal(expired.result.data.pendingCount, 0);
  const english = await inspect({ label: 'Google Account: An Quoc (owner@example.com)', items: [...activeRows, ['invited@example.com', 'Invitation expires on December 7']], tag: 'a', mixedCards: true });
  assert.equal(english.result.data.pendingCount, 1);
  const incomplete = await inspect({ label: 'Tài khoản Google: An Quoc (owner@example.com)', items: [...activeRows, invitedRow], more: 'Xem thêm', tag: 'a', mixedCards: true });
  assert.equal(incomplete.snapshot.familyRowsComplete, false);
  assert.equal(incomplete.result.data.pendingCount, null);
  const uncollected = await inspect({ label: 'Tài khoản Google: An Quoc (owner@example.com)', items: activeRows, more: 'Lời mời sẽ hết hạn vào ngày 7 thg 12' });
  assert.equal(uncollected.snapshot.familyRowsComplete, false);
  assert.equal(uncollected.result.data.pendingCount, null);
  record('No invitations, future-expiry, already-expired, collapsed and uncollected invitation states stay distinct; unknown is never rendered as zero');

  const reportedRows = [['Điền Hữu', 'Người quản lý gia đình'], ...['Tuyết Mơ', 'Pham Nam', 'Hoàng Nguyễn', 'Mychos'].map(name => [name, 'Thành viên'])];
  for (const invitationAction of ['Gửi lời mời (còn 1 lời mời)', 'Gửi lời mời\n(còn 1 lời mời)', 'Send invitation (1 invitation left)']) {
    const { snapshot, result } = await inspect({ label: 'Tài khoản Google: Hữu Điền (owner@example.com)', items: reportedRows, invitationAction });
    assert.equal(snapshot.familyRows.length, 5);
    assert.equal(snapshot.familyRowsComplete, true);
    assert.equal(result.data.count, 5);
    assert.equal(result.data.pendingCount, 0);
    assert.equal(result.data.role, 'manager');
    assert.ok(result.evidence.some(line => line.includes('5 người đã tham gia, 0 lời mời chờ')));
  }
  record('Reported five-member list with Send invitation / one invitation left returns zero pending, not unknown or one');
  await inspect({ label: 'Tài khoản Google: Hữu Điền (owner@example.com)', items: reportedRows, invitationAction: 'Gửi lời mời (còn 1 lời mời)' });
  const capacityShot = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true }, page.sessionId);
  await writeFile(path.join(artifacts, 'family-invitation-capacity-fixture.png'), Buffer.from(capacityShot.data, 'base64'));
  const buttonWithPending = await inspect({ items: [...reportedRows, invitedRow], invitationAction: 'Gửi lời mời (còn 1 lời mời)', tag: 'a', mixedCards: true });
  assert.equal(buttonWithPending.result.data.pendingCount, 1);
  const buttonWithUncollected = await inspect({ items: reportedRows, invitationAction: 'Gửi lời mời (còn 1 lời mời)', more: 'Lời mời sẽ hết hạn vào ngày 7 thg 12' });
  assert.equal(buttonWithUncollected.result.data.pendingCount, null);
  const buttonWithCollapsed = await inspect({ items: reportedRows, invitationAction: 'Gửi lời mời (còn 1 lời mời)', more: 'Xem thêm' });
  assert.equal(buttonWithCollapsed.result.data.pendingCount, null);
  record('Send-invitation controls do not mask real pending, missing or collapsed invitation states');
  await writeFile(path.join(artifacts, 'family-role-fixture-results.json'), JSON.stringify({ syntheticOnly: true, snapshots }, null, 2));
}

export async function verifyFamilyIntroduction({ page, cdp, record, artifacts }) {
  const { frameTree } = await cdp.send('Page.getFrameTree', {}, page.sessionId);
  const snapshots = [];
  const inspect = async (setup = '<button type="button">Thiết lập <span>Nhóm gia đình</span></button>', extra = '', start = false) => {
    const introduction = start ? '<h2>Gia đình của bạn trên Google</h2><p>Bạn có thể tạo một Nhóm gia đình gồm tối đa 6 người và cùng nhau khai thác tối đa lợi ích của Google</p>'
      : '<h2>Đưa cả gia đình của bạn lên Google</h2><p>Tối đa 6 người có thể tham gia một Nhóm gia đình và truy cập các tính năng dễ dùng, được thiết kế cho gia đình, trên những sản phẩm của Google mà bạn yêu thích</p>';
    const html = `<!doctype html><html lang="vi"><head><meta charset="utf-8"><title>Family introduction fixture</title></head><body><header><button aria-label="Tài khoản Google: Test account (intro@example.com)">G</button></header><nav><a href="/family">Gia đình</a></nav><main><h1>Gia đình của bạn trên Google</h1><section>${introduction}${setup}</section><a href="/family/benefits"><h2>Tận hưởng các lợi ích của gói Premium</h2><p>Thành viên gia đình có thể chia sẻ các lợi ích của Google One</p></a><div><h2>Xây dựng thói quen dùng công nghệ số lành mạnh</h2><p>Giúp định hướng cho trẻ em và thanh thiếu niên</p></div>${extra}</main></body></html>`;
    await cdp.send('Page.setDocumentContent', { frameId: frameTree.frame.id, html }, page.sessionId);
    const snapshot = await page.evaluate(`(${collectVisiblePage.toString()})()`);
    const result = analyzeSnapshot(snapshot);
    snapshots.push({ snapshot, result });
    return { snapshot, result };
  };
  for (const setup of ['<button type="button">Thiết lập <span>Nhóm gia đình</span></button>', '<a href="/family/create">Thiết lập Nhóm gia đình</a>',
    '<button type="button"><span aria-hidden="true">family_group</span><span>Thiết lập Nhóm gia đình</span></button>',
    '<div role="button" tabindex="0" aria-label="Thiết lập Nhóm gia đình">Icon</div>']) {
    const { snapshot, result } = await inspect(setup);
    assert.equal(snapshot.identity.email, 'intro@example.com');
    assert.equal(snapshot.familyUi.setupAvailable, true);
    assert.equal(snapshot.familyUi.rowsIncomplete, false);
    assert.deepEqual(snapshot.familyRows, [], 'Premium promotional links must not become member cards.');
    assert.equal(result.data.status, 'none');
    assert.equal(result.data.count, 0);
    assert.equal(result.data.pendingCount, 0);
    assert.equal(result.data.role, 'unknown');
    assert.deepEqual(result.warnings, []);
  }
  record('Reported Family introduction recognizes visible setup buttons/links and accessible controls; Premium marketing and six-person capacity are not members');
  for (const setup of ['Thiết lập Nhóm gia đình', '<button hidden>Thiết lập Nhóm gia đình</button>', '<div style="display:none"><button>Thiết lập Nhóm gia đình</button></div>',
    '<div aria-hidden="true"><button>Thiết lập Nhóm gia đình</button></div>', '<button disabled>Thiết lập Nhóm gia đình</button>',
    '<fieldset disabled><button>Thiết lập Nhóm gia đình</button></fieldset>', '<div aria-disabled="true"><button>Thiết lập Nhóm gia đình</button></div>',
    '<nav><button>Thiết lập Nhóm gia đình</button></nav>']) {
    const { snapshot, result } = await inspect(setup);
    assert.equal(snapshot.familyUi.setupAvailable, false, setup);
    assert.equal(result.data.status, 'unknown');
  }
  record('Family setup prose and hidden, disabled or navigation-only controls cannot confirm absence');
  for (const extra of ['<div aria-busy="true">Loading</div>', '<div role="progressbar">Loading</div>', '<button>Rời nhóm gia đình</button>',
    '<a href="/family/member/owner"><span>Owner</span><div>Người quản lý gia đình</div></a>',
    '<div><span>invited@example.com</span><div>Lời mời sẽ hết hạn vào ngày 7 thg 12</div></div>']) {
    const { result } = await inspect(undefined, extra);
    assert.equal(result.data.status, 'unknown', extra);
    assert.equal(result.data.count, null);
    assert.equal(result.data.pendingCount, null);
  }
  record('Busy or conflicting Family introduction/member/invitation states remain unknown instead of erasing stored group data');
  for (const setup of ['<button type="button">Bắt đầu</button>', '<a href="/family/create"><span aria-hidden="true">family_group</span><span>Bắt đầu</span></a>',
    '<div role="button" tabindex="0" aria-label="Bắt đầu">Icon</div>']) {
    const { snapshot, result } = await inspect(setup, '', true);
    assert.equal(snapshot.familyUi.startAvailable, true);
    assert.equal(result.data.status, 'none'); assert.equal(result.data.count, 0); assert.equal(result.data.pendingCount, 0);
    assert.ok(result.evidence.some(line => line.includes('Bắt đầu')));
    const observedAt = new Date().toISOString();
    const record = { email: snapshot.identity.email, family: { ...result.data, checkedAt: observedAt } };
    assert.equal(familyEmptySlotSummary([{ ...record, subscription: { plan: 'google-ai-pro', checkedAt: observedAt } }]).slots, 5);
    assert.equal(familyEmptySlotSummary([{ ...record, subscription: { plan: 'none', checkedAt: observedAt } }]).slots, 0);
  }
  for (const setup of ['Bắt đầu', '<button hidden>Bắt đầu</button>', '<button disabled>Bắt đầu</button>', '<nav><button>Bắt đầu</button></nav>']) {
    assert.equal((await inspect(setup, '', true)).result.data.status, 'unknown');
  }
  assert.equal((await inspect('<button>Bắt đầu</button>', '<div role="progressbar">Loading</div>', true)).result.data.status, 'unknown');
  assert.equal((await inspect('<button>Bắt đầu</button>', '<a href="/family/member/owner"><div>Owner</div><div>Người quản lý gia đình</div></a>', true)).result.data.status, 'unknown');
  await inspect('<button type="button">Bắt đầu</button>', '', true);
  const startShot = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true }, page.sessionId);
  await writeFile(path.join(artifacts, 'family-get-started-no-group-fixture.png'), Buffer.from(startShot.data, 'base64'));
  record('Reported Bắt đầu Family creation layout is no group: named-plan accounts get five potential slots and no-plan accounts get zero; hidden/busy/conflicting layouts remain unknown');
  await inspect();
  const shot = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true }, page.sessionId);
  await writeFile(path.join(artifacts, 'family-no-group-fixture.png'), Buffer.from(shot.data, 'base64'));
  await writeFile(path.join(artifacts, 'family-introduction-fixture-results.json'), JSON.stringify({ syntheticOnly: true, snapshots }, null, 2));
}