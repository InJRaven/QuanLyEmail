import test from 'node:test';
import assert from 'node:assert/strict';
import { collectVisiblePage, collectAccountChooser } from '../extension/lib/collector.js';
import { CONNECTOR_VERSION } from '../extension/lib/domain.js';
import { analyzeSnapshot } from '../extension/lib/analyzer.js';

async function familySnapshot({ labels = [{ 'aria-label': 'Tài khoản Google: Nhi Quynh\n(nhi@example.com)' }], rows = ['N\nNhi Quynh\nNgười quản lý gia đình', 'A\nNgọc Ánh\nThành viên'], links = [], plainCards = false, plainInvitations = false, readyState = 'complete', more = '', serialized = false, controls = [], busy = false, indicators = [], baseURI, url = 'https://myaccount.google.com/family/details?authuser=ignored@example.com' } = {}) {
  const previous = { location: globalThis.location, document: globalThis.document, getComputedStyle: globalThis.getComputedStyle };
  const element = (text, attributes = {}) => ({ innerText: text, children: [], parentElement: null, disabled: attributes.disabled === true,
    getAttribute: name => attributes[name] || null, getClientRects: () => attributes.hidden ? [] : [{}], closest: selector => attributes.navigation && selector.includes('nav') ? {} : null,
    contains(child) { for (let value = child; value; value = value.parentElement) if (value === this) return true; return false; } });
  const cards = rows.map((text, index) => {
    const card = element(text, { href: links[index] });
    const lines = text.split('\n');
    const content = element(lines.length > 2 && lines[0].length === 1 ? lines.slice(1).join('\n') : text);
    content.parentElement = card;
    const label = element(lines.at(-1)); label.parentElement = content;
    card.querySelectorAll = () => [label]; card.roleLabel = label;
    return card;
  });
  const roleLabels = cards.map(card => card.roleLabel);
  try {
    globalThis.location = new URL(url);
    globalThis.getComputedStyle = () => ({ visibility: 'visible' });
    globalThis.document = {
      title: 'Gia đình của bạn trên Google', readyState, baseURI,
      querySelectorAll: () => labels.map(attributes => element('', attributes)),
      body: { innerText: `Gia đình của bạn trên Google\n${rows.join('\n')}\n${more}`, querySelectorAll: selector => {
        if (selector.startsWith('a[href*="/family/"')) {
          if (plainCards) return [];
          return cards.filter((card, index) => (!plainInvitations || !/lời mời|invitation|invite expires/i.test(card.innerText))
            && (!links[index]?.startsWith('family/') || selector.includes('a[href^="family/"]')));
        }
        if (selector === 'a, button, [role="button"]') return controls.map(({ text = '', ...attributes }) => element(text, attributes));
        if (selector === '[aria-busy="true"], [role="progressbar"]') {
          return [
            ...(busy ? [element('Loading')] : []),
            ...indicators.map(({ link, ...attributes }) => ({
              ...element('progress', attributes),
              closest: selector => selector === 'a[href]' && link ? element('', { href: link }) : null,
            })),
          ];
        }
        return selector === 'span, p, div' ? roleLabels : [];
      } },
    };
    const collect = serialized ? (0, eval)(`(${collectVisiblePage.toString()})`) : collectVisiblePage;
    return await collect();
  } finally {
    for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete globalThis[key]; else globalThis[key] = value; }
  }
}

test('Family captures the linked Google member detail page and strips its tracking parameters', async () => {
  const path = '/family/member/g/111122223333444455556';
  const suffix = '?utm_source=OGB&utm_medium=app';
  const reading = await familySnapshot({ links: ['', path + suffix], serialized: true });
  assert.equal(reading.familyRows[1].memberUrl, 'https://myaccount.google.com' + path);
  assert.ok(!JSON.stringify(analyzeSnapshot(reading)).includes(path));
  for (const href of [path + '?next=unexpected', path + '#fragment', '/family/member/g/not-an-id',
    'https://example.com' + path, 'https://myaccount.google.com.example.com' + path]) {
    const invalid = await familySnapshot({ links: ['', href], serialized: true });
    assert.equal(invalid.familyRows[1].memberUrl, undefined);
  }
});

test('Family follows origin-relative card hrefs using the base URL declared by Google', async () => {
  const href = 'family/member/g/111122223333444455556';
  const fixture = { links: ['', href], serialized: true, url: 'https://myaccount.google.com/family/details?utm_source=OGB&utm_medium=app' };
  const correct = await familySnapshot({ ...fixture, baseURI: 'https://myaccount.google.com/' });
  assert.equal(correct.familyRows[1].memberUrl, 'https://myaccount.google.com/' + href);
  const wrong = await familySnapshot({ ...fixture, baseURI: 'https://example.com/' });
  assert.equal(wrong.familyRows[1].memberUrl, undefined);
});

test('Family distinguishes the Google One storage meter from actual loading', async () => {
  const storage = { role: 'progressbar', 'aria-valuenow': '0', link: 'https://one.google.com/storage?hl=vi&utm_medium=web' };
  const rows = ['Nhi Quynh\nNgười quản lý gia đình', 'An\none@example.com\nThành viên'];
  const read = extra => familySnapshot({ rows, serialized: true, ...extra });
  const ready = await read({ indicators: [storage] });
  assert.equal(ready.familyUi.loading, false);
  assert.equal(analyzeSnapshot(ready).data.roster.complete, true);
  for (const extra of [{ indicators: [storage], busy: true }, { indicators: [{ ...storage, 'aria-busy': 'true' }] },
    { indicators: [{ ...storage, 'aria-valuenow': '' }] }, { indicators: [{ ...storage, link: 'https://myaccount.google.com/family/details' }] }]) {
    const loading = await read(extra);
    assert.equal(loading.familyUi.loading, true);
    assert.equal(analyzeSnapshot(loading).data.roster.complete, false);
  }
});

test('Family preserves duplicate display names and never promotes masked or partial addresses', async () => {
  const manager = 'N\nNhi Quynh\nNgười quản lý gia đình';
  const member = 'A\nAn\nThành viên';
  const same = await familySnapshot({ rows: [manager, member, member], serialized: true });
  const group = analyzeSnapshot(same).data;
  assert.equal(group.count, 3);
  assert.deepEqual(group.roster.members.map(person => person.email), ['nhi@example.com', '', '']);
  assert.equal(group.roster.complete, false);
  const known = await familySnapshot({ rows: [manager, 'A\nAn\none@example.com\nThành viên', 'A\nAn\ntwo@example.com\nThành viên'] });
  const roster = analyzeSnapshot(known).data.roster;
  assert.equal(roster.complete, true);
  assert.deepEqual(roster.members.map(person => person.email), ['nhi@example.com', 'one@example.com', 'two@example.com']);
  for (const email of ['o***@example.com', 'áone@example.com', 'one@example.com2', 'one@example.com bad@']) {
    const partial = await familySnapshot({ rows: [manager, 'A\nAn\n' + email + '\nThành viên'] });
    assert.equal(analyzeSnapshot(partial).data.roster.members[1].email, '');
    const uncertain = await familySnapshot({ labels: [{ 'aria-label': 'Google Account: Nhi Quynh (' + email + ')' }] });
    assert.equal(uncertain.identity.email, null);
  }
});

test('collector refuses redirected or unsupported pages before reading any DOM', async () => {
  const previous = globalThis.location;
  try {
    for (const href of ['https://mail.google.com/mail/u/0/', 'https://accounts.google.com/signin', 'https://myaccount.google.com/payments-and-subscriptions', 'https://one.google.com.evil.test/', 'http://one.google.com/', 'https://one.google.com:123/']) {
      globalThis.location = { href };
      // Node has no document. Rejection must come from the URL guard, not DOM access.
      await assert.rejects(collectVisiblePage(), /không được hỗ trợ/, href);
    }
  } finally {
    if (previous === undefined) delete globalThis.location; else globalThis.location = previous;
  }
});

test('account chooser collector refuses other origins and challenge pages without reading any DOM', () => {
  const previous = globalThis.location;
  try {
    globalThis.location = { href: 'https://mail.google.com/' };
    assert.equal(collectAccountChooser().state, 'unsupported');
    globalThis.location = { href: 'https://accounts.google.com/v3/signin/challenge/pwd' };
    assert.equal(collectAccountChooser().state, 'signin-required');
    globalThis.location = { href: 'http://accounts.google.com/AccountChooser' };
    assert.equal(collectAccountChooser().state, 'unsupported');
  } finally {
    if (previous === undefined) delete globalThis.location; else globalThis.location = previous;
  }
});

test('account chooser does not read email/password inputs or infer identity from a sign-in form', () => {
  const previousLocation = globalThis.location; const previousDocument = globalThis.document;
  try {
    globalThis.location = { href: 'https://accounts.google.com/v3/signin/identifier' };
    globalThis.document = { querySelectorAll: () => [], querySelector: () => ({}) };
    const result = collectAccountChooser();
    assert.deepEqual(result.accounts, []);
    assert.equal(result.state, 'signin-required');
  } finally {
    if (previousLocation === undefined) delete globalThis.location; else globalThis.location = previousLocation;
    if (previousDocument === undefined) delete globalThis.document; else globalThis.document = previousDocument;
  }
});

test('serialized collector is self-contained and has the same URL guard', async () => {
  const previous = globalThis.location;
  try {
    globalThis.location = { href: 'https://mail.google.com/' };
    // Test-only evaluation mirrors the browser serialization boundary.
    const serialized = (0, eval)(`(${collectVisiblePage.toString()})`);
    await assert.rejects(serialized(), /không được hỗ trợ/);
  } finally {
    if (previous === undefined) delete globalThis.location; else globalThis.location = previous;
  }
});

test('serialized Family collector reads real setup controls, not promotional member wording or capacity as rows', async () => {
  const more = 'Đưa cả gia đình của bạn lên Google\nTối đa 6 người có thể tham gia một Nhóm gia đình\nThành viên gia đình có thể chia sẻ các lợi ích của gói Premium';
  for (const text of ['Thiết lập Nhóm gia đình', 'Thiết lập\nNhóm gia đình', 'Tạo nhóm gia đình', 'Set up family group', 'Create a family group']) {
    const snapshot = await familySnapshot({ rows: [], more, controls: [{ text }], serialized: true });
    assert.equal(snapshot.familyUi.setupAvailable, true, text);
    assert.equal(snapshot.familyUi.groupManagementAvailable, false);
    assert.equal(snapshot.familyUi.loading, false);
    assert.deepEqual(snapshot.familyRows, []);
    assert.equal(analyzeSnapshot(snapshot).data.status, 'none');
    assert.equal(analyzeSnapshot(snapshot).data.count, 0);
  }
  const accessible = await familySnapshot({ rows: [], more, controls: [{ text: 'Icon', 'aria-label': 'Thiết lập Nhóm gia đình' }] });
  assert.equal(accessible.familyUi.setupAvailable, true);
});

test('setup words in body, hidden, disabled or navigation controls do not confirm an actionable Family introduction', async () => {
  const more = 'Đưa cả gia đình của bạn lên Google\nTối đa 6 người có thể tham gia một Nhóm gia đình\nThiết lập Nhóm gia đình';
  for (const controls of [[], [{ text: 'Thiết lập Nhóm gia đình', hidden: true }], [{ text: 'Thiết lập Nhóm gia đình', disabled: true }],
    [{ text: 'Thiết lập Nhóm gia đình', 'aria-disabled': 'true' }], [{ text: 'Thiết lập Nhóm gia đình', navigation: true }], [{ text: 'Tìm hiểu cách Thiết lập Nhóm gia đình' }]]) {
    const snapshot = await familySnapshot({ rows: [], more, controls });
    assert.equal(snapshot.familyUi.setupAvailable, false, JSON.stringify(controls));
    assert.equal(analyzeSnapshot(snapshot).data.status, 'unknown');
  }
  const one = await familySnapshot({ rows: [], more, controls: [{ text: 'Thiết lập Nhóm gia đình' }], url: 'https://one.google.com/' });
  assert.equal(one.familyUi.setupAvailable, false);
});

test('Family introduction cannot conceal busy pages, group-management actions or collected member cards', async () => {
  const more = 'Đưa cả gia đình của bạn lên Google\nTối đa 6 người có thể tham gia một Nhóm gia đình';
  const setup = { text: 'Thiết lập Nhóm gia đình' };
  const loading = await familySnapshot({ rows: [], more, controls: [setup], busy: true });
  assert.equal(loading.familyUi.loading, true);
  assert.equal(analyzeSnapshot(loading).data.status, 'unknown');
  for (const text of ['Rời nhóm gia đình', 'Xóa nhóm gia đình', 'Gửi lời mời (còn 1 lời mời)', 'Leave family group', 'Delete your family group', 'Invite family members']) {
    const snapshot = await familySnapshot({ rows: [], more, controls: [setup, { text }] });
    assert.equal(snapshot.familyUi.groupManagementAvailable, true, text);
    assert.equal(analyzeSnapshot(snapshot).data.status, 'unknown');
  }
  const members = await familySnapshot({ more, controls: [setup] });
  assert.equal(members.familyRows.length, 2);
  assert.equal(analyzeSnapshot(members).data.status, 'unknown');
});

test('serialized Family collector recognizes the reported Bắt đầu control without clicking it or creating a group', async () => {
  const more = 'Bạn có thể tạo một Nhóm gia đình gồm tối đa 6 người và cùng nhau khai thác tối đa lợi ích của Google';
  for (const text of ['Bắt đầu', 'Bắt\nđầu', 'Get started']) {
    const snapshot = await familySnapshot({ rows: [], more, controls: [{ text }], serialized: true });
    assert.equal(snapshot.familyUi.startAvailable, true);
    assert.equal(snapshot.familyUi.setupAvailable, false);
    assert.deepEqual(snapshot.familyRows, []);
    const result = analyzeSnapshot(snapshot);
    assert.equal(result.data.status, 'none');
    assert.equal(result.data.count, 0);
    assert.ok(result.evidence.some(line => line.includes('Bắt đầu')));
  }
});

test('Bắt đầu prose, hidden/disabled/navigation buttons or busy/member pages do not falsely confirm no group', async () => {
  const more = 'Bạn có thể tạo một Nhóm gia đình gồm tối đa 6 người và cùng nhau khai thác tối đa lợi ích của Google\nBắt đầu';
  for (const controls of [[], [{ text: 'Bắt đầu', hidden: true }], [{ text: 'Bắt đầu', disabled: true }],
    [{ text: 'Bắt đầu', navigation: true }], [{ text: 'Bắt đầu', 'aria-disabled': 'true' }], [{ text: 'Bắt đầu dùng thử' }]]) {
    const snapshot = await familySnapshot({ rows: [], more, controls });
    assert.equal(snapshot.familyUi.startAvailable, false);
    assert.equal(analyzeSnapshot(snapshot).data.status, 'unknown');
  }
  const busy = await familySnapshot({ rows: [], more, controls: [{ text: 'Bắt đầu' }], busy: true });
  assert.equal(analyzeSnapshot(busy).data.status, 'unknown');
  const members = await familySnapshot({ more, controls: [{ text: 'Bắt đầu' }] });
  assert.equal(analyzeSnapshot(members).data.status, 'unknown');
});

test('Vietnamese manager card matches the current account despite a text avatar, line breaks or a label without parentheses', async () => {
  for (const label of ['Tài khoản Google: Nhi Quynh\n(nhi@example.com)', 'Tài khoản Google:\nNhi Quynh\nnhi@example.com', 'Google Account: Nhi Quynh (nhi@example.com)']) {
    for (const plainCards of [false, true]) {
      const snapshot = await familySnapshot({ labels: [{ 'aria-label': label, title: label }], plainCards });
      assert.deepEqual(snapshot.identity, { email: 'nhi@example.com', name: 'Nhi Quynh', ambiguous: false });
      assert.equal(snapshot.familyRows.length, 2);
      assert.equal(snapshot.familyRows[0].name, 'Nhi Quynh');
      assert.equal(snapshot.familyCurrentRole, 'manager');
      assert.equal(snapshot.familyManagerIsCurrent, true);
    }
  }
});

test('a matching member card is not promoted to manager just because a different card has the manager label', async () => {
  const snapshot = await familySnapshot({ labels: [{ 'aria-label': 'Tài khoản Google: Ngọc Ánh (anh@example.com)' }] });
  assert.equal(snapshot.familyCurrentRole, 'member');
  assert.equal(snapshot.familyManagerIsCurrent, false);
});

test('prefix names, same folded names and unrelated signed-in accounts cannot match the manager card', async () => {
  for (const name of ['Nhi', 'Nhi Quynh Extra', 'Ngoc Anh', 'Another Account']) {
    const snapshot = await familySnapshot({ labels: [{ 'aria-label': `Tài khoản Google: ${name} (account@example.com)` }] });
    assert.equal(snapshot.familyCurrentRole, 'unknown', name);
    assert.equal(snapshot.familyManagerIsCurrent, false);
  }
});

test('duplicate or conflicting names and ambiguous account emails leave the role unknown', async () => {
  const duplicate = await familySnapshot({ rows: ['Nhi Quynh\nNgười quản lý gia đình', 'Nhi Quynh\nThành viên'] });
  assert.equal(duplicate.familyCurrentRole, 'unknown');
  const names = await familySnapshot({ labels: [{ 'aria-label': 'Tài khoản Google: Nhi Quynh (nhi@example.com)', title: 'Tài khoản Google: Ngọc Ánh (nhi@example.com)' }] });
  assert.equal(names.identity.name, '');
  assert.equal(names.familyCurrentRole, 'unknown');
  const emails = await familySnapshot({ labels: [{ 'aria-label': 'Tài khoản Google: Nhi Quynh (nhi@example.com)' }, { 'aria-label': 'Tài khoản Google: Ngọc Ánh (anh@example.com)' }] });
  assert.equal(emails.identity.ambiguous, true);
  assert.equal(emails.familyCurrentRole, 'unknown');
});

test('an email shown on a role card takes precedence over a display-name match and authuser', async () => {
  const mismatch = await familySnapshot({ rows: ['Nhi Quynh other@example.com Người quản lý gia đình', 'Ngọc Ánh Thành viên'] });
  assert.equal(mismatch.familyCurrentRole, 'unknown');
  const match = await familySnapshot({ rows: ['A different name nhi@example.com Người quản lý gia đình', 'Ngọc Ánh Thành viên'] });
  assert.equal(match.familyCurrentRole, 'manager');
});

test('visible self markers work without a display name but never without a verified account email', async () => {
  const rows = ['Nhi Quynh Người quản lý gia đình', 'Ngọc Ánh (Bạn) Thành viên'];
  const self = await familySnapshot({ labels: [{ 'aria-label': 'Tài khoản Google: (anh@example.com)' }], rows });
  assert.equal(self.familyCurrentRole, 'member');
  const missing = await familySnapshot({ labels: [], rows });
  assert.equal(missing.familyCurrentRole, 'unknown');
});

test('wrapped display names and invisible formatting marks match without dropping name parts or accents', async () => {
  const snapshot = await familySnapshot({ rows: ['N\nNhi\nQuynh\nNgười quản lý gia đình', 'A\nNgọc Ánh\nThành viên'], plainCards: true });
  assert.equal(snapshot.familyRows[0].name, 'Nhi Quynh');
  assert.equal(snapshot.familyCurrentRole, 'manager');
  const formatted = await familySnapshot({ labels: [{ 'aria-label': 'Tài khoản Google: \u200eNhi Quynh\u200f (nhi@example.com)' }], rows: ['Nhi\u200b Quynh\nNgười quản lý gia đình'] });
  assert.equal(formatted.familyCurrentRole, 'manager');
});

test('role diagnostics distinguish missing account names from a mismatch and duplicate matching cards', async () => {
  const missing = await familySnapshot({ labels: [{ 'aria-label': 'Tài khoản Google: (nhi@example.com)' }] });
  assert.equal(missing.familyRoleDiagnostics.reason, 'identity-name-missing');
  assert.equal(missing.familyRoleDiagnostics.managerName, 'Nhi Quynh');
  assert.equal(missing.familyRoleDiagnostics.readerVersion, CONNECTOR_VERSION);
  const mismatch = await familySnapshot({ labels: [{ 'aria-label': 'Tài khoản Google: Not Nhi (nhi@example.com)' }] });
  assert.equal(mismatch.familyRoleDiagnostics.reason, 'name-not-matched');
  const duplicate = await familySnapshot({ rows: ['Nhi Quynh\nNgười quản lý gia đình', 'Nhi Quynh\nThành viên'] });
  assert.equal(duplicate.familyRoleDiagnostics.reason, 'multiple-matching-rows');
});

test('reported Quynh Nhi versus Nhi Quynh matches one manager card with a reordered-name diagnostic', async () => {
  const snapshot = await familySnapshot({ labels: [{ 'aria-label': 'Tài khoản Google: Quynh Nhi (nhi@example.com)' }] });
  assert.equal(snapshot.familyCurrentRole, 'manager');
  assert.equal(snapshot.familyRoleDiagnostics.reason, 'matched-name-order');
  assert.equal(snapshot.identity.name, 'Quynh Nhi');
  assert.equal(snapshot.familyRoleDiagnostics.managerName, 'Nhi Quynh');
});

test('whole given/family-name block rotations also match members without treating every role as manager', async () => {
  for (const [accountName, cardName] of [['Ánh Ngọc', 'Ngọc Ánh'], ['Văn An Nguyễn', 'Nguyễn Văn An'], ['An Nguyễn Văn', 'Nguyễn Văn An']]) {
    const snapshot = await familySnapshot({ labels: [{ 'aria-label': `Tài khoản Google: ${accountName} (a@example.com)` }], rows: ['Nhi Quynh\nNgười quản lý gia đình', `${cardName}\nThành viên`] });
    assert.equal(snapshot.familyCurrentRole, 'member', `${accountName} versus ${cardName}`);
    assert.equal(snapshot.familyRoleDiagnostics.reason, 'matched-name-order');
  }
});

test('reported SUPPORT bullet name-order difference matches the unique manager and preserves the full name and separator', async () => {
  for (const separator of ['•', '·']) for (const plainCards of [false, true]) {
    const accountName = `Hoàng Nam GTA SUPPORT ${separator}`;
    const managerName = `SUPPORT ${separator} Hoàng Nam GTA`;
    const rows = [`${managerName}\nNgười quản lý gia đình`, ...['Trúc Vy Nguyễn Trương', 'kiên đỗ', 'Hieu Minh', 'Đỗ Đăng Đức', 'Hương Nguyễn Thi'].map(name => `${name}\nThành viên`)];
    const snapshot = await familySnapshot({ labels: [{ 'aria-label': `Tài khoản Google: ${accountName} (owner@example.com)` }], rows, plainCards, serialized: true });
    assert.equal(snapshot.identity.name, accountName);
    assert.equal(snapshot.familyRows[0].name, managerName);
    assert.equal(snapshot.familyRowsComplete, true);
    assert.equal(snapshot.familyCurrentRole, 'manager');
    assert.equal(snapshot.familyRoleDiagnostics.reason, 'matched-name-order-with-separator');
    const result = analyzeSnapshot(snapshot);
    assert.equal(result.data.role, 'manager');
    assert.equal(result.data.count, 6);
    assert.equal(result.data.pendingCount, 0);
    assert.ok(result.evidence.some(line => line.includes('giữ nguyên dấu phân cách')));
    assert.ok(result.evidence.some(line => line.includes(accountName) && line.includes(managerName)));
    assert.ok(result.evidence.length <= 6);
  }
});

test('a reordered decorated member name is not promoted to the manager of the same group', async () => {
  const snapshot = await familySnapshot({ labels: [{ 'aria-label': 'Tài khoản Google: Hoàng Nam GTA SUPPORT • (member@example.com)' }],
    rows: ['Someone Else\nNgười quản lý gia đình', 'SUPPORT • Hoàng Nam GTA\nThành viên'] });
  assert.equal(snapshot.familyCurrentRole, 'member');
  assert.equal(analyzeSnapshot(snapshot).data.role, 'member');
});

test('separator-aware name order never discards words, repeats, accents, punctuation or uses arbitrary word sorting', async () => {
  const rows = ['SUPPORT • Hoàng Nam GTA\nNgười quản lý gia đình', 'Another Member\nThành viên'];
  for (const accountName of ['Hoàng Nam GTA', 'Hoàng Nam GTA SUPPORT', 'Hoang Nam GTA SUPPORT •', 'Hoàng Nam GTA SUPPORT ·',
    'Hoàng Nam GTA SUPPORT • Extra', 'Hoàng Nam GTA SUPPORT SUPPORT •', 'Hoàng Nam GTA SUPPORT • •', 'Nam Hoàng GTA SUPPORT •', 'Hoàng Nam GTA SUPPORT -', '• Hoàng Nam GTA SUPPORT']) {
    const snapshot = await familySnapshot({ labels: [{ 'aria-label': `Tài khoản Google: ${accountName} (owner@example.com)` }], rows });
    assert.equal(snapshot.familyCurrentRole, 'unknown', accountName);
    assert.equal(analyzeSnapshot(snapshot).data.role, 'unknown', accountName);
  }
});

test('decorated name rotations require a complete group and unique identity and cannot override a different card email', async () => {
  const label = { 'aria-label': 'Tài khoản Google: Hoàng Nam GTA SUPPORT • (owner@example.com)' };
  const rows = ['SUPPORT • Hoàng Nam GTA\nNgười quản lý gia đình', 'Another Member\nThành viên'];
  for (const changes of [{ readyState: 'loading' }, { more: 'Xem thêm' }, { labels: [] },
    { labels: [label, { 'aria-label': 'Tài khoản Google: Hoàng Nam GTA SUPPORT • (other@example.com)' }] },
    { rows: ['SUPPORT • Hoàng Nam GTA other@example.com\nNgười quản lý gia đình', rows[1]] }]) {
    const snapshot = await familySnapshot({ labels: [label], rows, ...changes });
    assert.equal(snapshot.familyCurrentRole, 'unknown', JSON.stringify(changes));
  }
  const duplicate = await familySnapshot({ labels: [label], rows: [rows[0], 'Hoàng Nam GTA SUPPORT •\nThành viên'] });
  assert.equal(duplicate.familyCurrentRole, 'unknown');
  assert.equal(duplicate.familyRoleDiagnostics.reason, 'multiple-matching-rows');
});

test('rotated-name matches cannot choose between exact/reordered duplicates, or ignore extra/repeated words and accents', async () => {
  const duplicate = await familySnapshot({ labels: [{ 'aria-label': 'Tài khoản Google: Quynh Nhi (nhi@example.com)' }], rows: ['Nhi Quynh\nNgười quản lý gia đình', 'Quynh Nhi\nThành viên'] });
  assert.equal(duplicate.familyCurrentRole, 'unknown');
  assert.equal(duplicate.familyRoleDiagnostics.reason, 'multiple-matching-rows');
  for (const [accountName, cardName] of [['Nhi Quynh Extra', 'Quynh Nhi'], ['Ánh Ngọc', 'Ngoc Anh'], ['Nhi Nhi Quynh', 'Nhi Quynh'], ['Nhi Quynh Nhi', 'Quynh Quynh Nhi'], ['An Văn Nguyễn', 'Nguyễn Văn An']]) {
    const snapshot = await familySnapshot({ labels: [{ 'aria-label': `Tài khoản Google: ${accountName} (a@example.com)` }], rows: [`${cardName}\nNgười quản lý gia đình`] });
    assert.equal(snapshot.familyCurrentRole, 'unknown', `${accountName} versus ${cardName}`);
  }
});

test('reordered names require a complete rendered group and cannot override a mismatching visible card email', async () => {
  const labels = [{ 'aria-label': 'Tài khoản Google: Quynh Nhi (nhi@example.com)' }];
  for (const changes of [{ readyState: 'loading' }, { more: 'Xem thêm' }, { more: 'View more' }, { rows: ['Nhi Quynh other@example.com\nNgười quản lý gia đình'] }]) {
    assert.equal((await familySnapshot({ labels, ...changes })).familyCurrentRole, 'unknown', JSON.stringify(changes));
  }
  const ambiguous = await familySnapshot({ labels: [...labels, { 'aria-label': 'Tài khoản Google: Another name (other@example.com)' }] });
  assert.equal(ambiguous.identity.ambiguous, true);
  assert.equal(ambiguous.familyCurrentRole, 'unknown');
});

test('reported Vietnamese invitation-expiry cards are collected alongside linked active members, without double-counting', async () => {
  const rows = ['Quoc An\nNgười quản lý gia đình', ...['Van ton long', 'Hà Phương Nguyễn', 'KIM Drake', 'Thang'].map(name => `${name}\nThành viên`), 'invited@example.com\nLời mời sẽ hết hạn vào ngày 7 thg 12'];
  const snapshot = await familySnapshot({ labels: [{ 'aria-label': 'Tài khoản Google: An Quoc (owner@example.com)' }], rows, plainInvitations: true });
  assert.equal(snapshot.familyRows.length, 6, 'Mixed links and divs must not drop the invitation or duplicate member cards.');
  assert.equal(snapshot.familyRows.filter(row => row.invitation === 'pending').length, 1);
  assert.equal(snapshot.familyRows.filter(row => row.role !== 'unknown' && !row.invitation).length, 5);
  assert.equal(snapshot.familyRowsComplete, true);
  assert.equal(snapshot.familyCurrentRole, 'manager', 'Name-order matching still works with a pending invitation present.');
});

test('plain, linked and duplicated invitation cards distinguish future expiry from already-expired status', async () => {
  for (const plainCards of [false, true]) for (const label of ['Lời mời sẽ hết hạn vào ngày 7 thg 12', 'Lời mời sắp hết hạn', 'Invitation expires on December 7', 'Invite will expire on December 7', 'Đã mời']) {
    const invitation = `invited@example.com\n${label}`;
    const snapshot = await familySnapshot({ rows: ['Nhi Quynh\nNgười quản lý gia đình', invitation, invitation], plainCards });
    assert.equal(snapshot.familyRows.filter(row => row.invitation === 'pending').length, 1, label);
    assert.equal(snapshot.familyRowsComplete, true);
  }
  for (const label of ['Lời mời đã hết hạn', 'Lời mời hết hạn', 'Invitation expired', 'Invitation has expired']) {
    const snapshot = await familySnapshot({ rows: ['Nhi Quynh\nNgười quản lý gia đình', `invited@example.com\n${label}`], plainInvitations: true });
    assert.equal(snapshot.familyRows.filter(row => row.invitation === 'expired').length, 1, label);
    assert.equal(snapshot.familyRows.filter(row => row.invitation === 'pending').length, 0);
  }
});

test('invitations do not become the current family member and invitation help text is not a card', async () => {
  const invited = await familySnapshot({ labels: [{ 'aria-label': 'Tài khoản Google: Invited User (invited@example.com)' }], rows: ['Nhi Quynh\nNgười quản lý gia đình', 'invited@example.com\nLời mời sẽ hết hạn vào ngày 7 thg 12'], plainInvitations: true });
  assert.equal(invited.familyCurrentRole, 'unknown');
  const help = await familySnapshot({ more: 'Gửi lời mời để thêm thành viên. Bạn có thể quản lý lời mời ở đây.' });
  assert.equal(help.familyRows.length, 2);
  assert.equal(help.familyRows.filter(row => row.invitation).length, 0);
});

test('incomplete or loading invitation lists are never certified as a complete card collection', async () => {
  const rows = ['Nhi Quynh\nNgười quản lý gia đình', 'invited@example.com\nLời mời sẽ hết hạn vào ngày 7 thg 12'];
  for (const changes of [{ readyState: 'loading' }, { more: 'Xem thêm' }, { more: 'View more' }]) {
    assert.equal((await familySnapshot({ rows, plainInvitations: true, ...changes })).familyRowsComplete, false);
  }
});

test('send-invitation remaining-capacity copy is never collected as a pending card or a missing-card marker', async () => {
  for (const more of ['Gửi lời mời (còn 1 lời mời)', 'Gửi lời mời\n(còn 1 lời mời)', 'Send invitation (1 invitation left)', 'Invite family members']) {
    const snapshot = await familySnapshot({ more });
    assert.equal(snapshot.familyRows.length, 2, more);
    assert.equal(snapshot.familyRows.filter(row => row.invitation).length, 0);
    assert.equal(snapshot.familyRowsComplete, true, more);
  }
});
