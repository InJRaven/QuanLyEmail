import { isVerifiedFamilyRoster, normalizeEmail } from './domain.js';

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

// Member links come only from cards observed in the selected manager's group.
// Keep their paths transient, never persist Google ids or trust URL hints as identity.
function memberPage(value, managerEmail) {
  try {
    const url = new URL(value);
    const allowed = url.origin === 'https://myaccount.google.com' && /^\/(?:u\/\d+\/)?family\/member\/(?:g\/\d+|[a-z0-9_-]+)\/?$/i.test(url.pathname)
      || url.origin === 'https://families.google.com' && /^\/families\/member\/[a-z0-9_-]+\/?$/i.test(url.pathname);
    if (!allowed || url.username || url.password || url.hash || [...url.searchParams.keys()].some(key => !['hl', 'authuser', 'utm_source', 'utm_medium'].includes(key))) return null;
    url.searchParams.delete('utm_source');
    url.searchParams.delete('utm_medium');
    url.searchParams.set('authuser', managerEmail);
    return url.href;
  } catch { return null; }
}

function memberPageKey(value) {
  const { origin, pathname } = new URL(value);
  return origin + pathname.replace(/^\/u\/\d+(?=\/family\/member\/)/, '').replace(/\/$/, '');
}

// Serialized by chrome.scripting: all DOM checks must stay inside this function.
export function inspectMemberScreen(expectedUrl, manager, target, step, observedName = '') {
  if (!['read', 'select', 'open', 'check', 'confirm'].includes(step) || !manager || (step !== 'read' && !target)) return { blocked: true };
  const expected = new URL(expectedUrl);
  const memberPath = value => value.replace(/^\/u\/\d+(?=\/family\/member\/)/, '').replace(/\/$/, '');
  const path = memberPath(expected.pathname);
  if (location.origin !== expected.origin || memberPath(location.pathname) !== path) return { waiting: true };
  if (document.readyState !== 'complete') return { waiting: true };
  const visible = element => element.getClientRects().length && !element.closest('[hidden], [aria-hidden="true"], [inert]')
    && getComputedStyle(element).visibility === 'visible' && getComputedStyle(element).opacity !== '0';
  const normalize = value => value.normalize('NFC').replace(/\s+/g, ' ').trim();
  const text = element => normalize(String(element.innerText || ''));
  // Google can omit the avatar in this layout. Only the read step can use a
  // unique link from a verified manager roster and the matching visible card.
  const readLinkedCard = step === 'read' && Boolean(normalize(observedName)) && expected.origin === 'https://myaccount.google.com'
    && /^\/family\/member\/g\/\d+$/.test(path);
  // Never take a matching substring from a masked, malformed or second address.
  const addresses = value => {
    const tokens = value.split(/[\s<>()\[\],;:]+/).filter(token => token.includes('@'));
    if (tokens.some(token => !/^[a-z0-9.!#$%&'+\/=?^_{|}~-]+@[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z]{2,63}$/i.test(token)
      || token.includes('..'))) return null;
    return [...new Set(tokens.map(email => email.toLowerCase()))];
  };
  const identities = new Set();
  for (const control of document.querySelectorAll('header [aria-label], header [title], [role="banner"] [aria-label], [role="banner"] [title], [aria-label^="Google Account:"], [aria-label^="Tài khoản Google:"]')) {
    if (!visible(control)) continue;
    for (const key of ['aria-label', 'title']) {
      const label = control.getAttribute(key) || '';
      if (/^(?:google account|tài khoản google)\s*:/i.test(label.trim())) {
        const found = addresses(label);
        if (!found) return { blocked: true, reason: 'identity-mismatch' };
        for (const email of found) identities.add(email);
      }
    }
  }
  if (identities.size && (identities.size !== 1 || !identities.has(manager))) return { blocked: true, reason: 'identity-mismatch' };
  if (!identities.size && !readLinkedCard) return { waiting: true, reason: 'identity-mismatch' };
  const dialogs = [...document.querySelectorAll('dialog[open], [role="dialog"], [role="alertdialog"]')].filter(visible);
  const confirming = step === 'check' || step === 'confirm';
  const sections = confirming ? dialogs : [...document.querySelectorAll('main, [role="main"]')].filter(visible);
  if (!sections.length && readLinkedCard && document.body && visible(document.body)) sections.push(document.body);
  if (sections.length !== 1 || (!confirming && dialogs.length)) return { waiting: true };
  const section = sections[0];
  const content = text(section);
  if (section.querySelector('input[type="password"],input[autocomplete="one-time-code"]')) return { blocked: true, reason: 'verification-required' };
  if (section.querySelector('[aria-busy="true"]')) return { blocked: true };
  const emails = addresses(content);
  if (!emails) return { blocked: true };
  if (!emails.length) return { waiting: true };
  if (emails.length !== 1 || emails[0] === manager || (target && emails[0] !== target)
    || /[*…]|\.\.\.|[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/.test(content)) return { blocked: true };
  if (step === 'read') {
    if (!readLinkedCard) return { email: emails[0] };
    const heading = /^(?:chi tiết về thành viên gia đình|family member details|details about (?:the |your )?family member)$/i;
    const hasHeading = [...document.querySelectorAll('h1, h2, [role="heading"]')].some(element => visible(element) && heading.test(text(element)));
    const lines = String(section.innerText || '').split(/\r?\n/).map(normalize).filter(Boolean);
    const name = normalize(observedName).toLowerCase();
    const matchingCards = lines.filter((line, index) => line.toLowerCase() === emails[0]
      && lines[index - 1]?.toLowerCase() === name && /^(?:thành viên|family member|member)$/i.test(lines[index + 1] || ''));
    return hasHeading && matchingCards.length === 1 ? { email: emails[0] } : { waiting: true };
  }
  if (/(?:supervi[sz]|family link|child account|giám sát|tài khoản của trẻ|xoá nhóm|xóa nhóm|delete (?:the )?family|delete (?:the )?account)/i.test(content)) return { blocked: true };
  const remove = /^(?:remove member|remove from family group|x[oó][aá] thành viên|x[oó][aá] khỏi nhóm gia đình)$/i;
  if (confirming && !/(?:remove (?:member|.*?from (?:the |your )?family)|x[oó][aá] (?:thành viên|.*?khỏi nhóm gia đình))/i.test(content)) return { blocked: true };
  const actions = [...section.querySelectorAll('button, [role="button"]')].filter(element => {
    if (!visible(element) || element.disabled || element.getAttribute('aria-disabled') === 'true') return false;
    const label = text(element);
    return remove.test(label) || (confirming && /^(?:remove|xóa|xoá)$/i.test(label));
  });
  if (actions.length !== 1) return { waiting: true };
  if (step === 'open' || step === 'confirm') actions[0].click();
  return { email: emails[0], matched: true };
}

async function screen(tabId, url, manager, target, step, documentId, observedName = '') {
  const attempts = step === 'confirm' || step === 'open' ? 1 : 18;
  const expectedKey = memberPageKey(url);
  let detailStatus = 'navigation-mismatch';
  for (let attempt = 0; attempt < attempts; attempt++) {
    const tab = await chrome.tabs.get(tabId);
    if ([tab.url, tab.pendingUrl].some(value => value?.startsWith('https://accounts.google.com/'))) {
      throw Object.assign(new Error('Cần xác minh Google.'), { verificationRequired: true });
    }
    const actual = memberPage(tab.url, manager);
    if (tab.status === 'complete' && !tab.pendingUrl && actual && memberPageKey(actual) === expectedKey) {
      detailStatus = 'email-unreadable';
      const results = await chrome.scripting.executeScript({
        target: documentId ? { tabId, documentIds: [documentId] } : { tabId, frameIds: [0] },
        func: inspectMemberScreen, args: observedName ? [url, manager, target, step, observedName] : [url, manager, target, step],
      });
      const frame = results.find(item => item.frameId === 0);
      if (frame?.result?.reason === 'verification-required') {
        throw Object.assign(new Error('Cần xác minh Google.'), { verificationRequired: true });
      }
      if (frame?.result?.reason === 'identity-mismatch') detailStatus = 'identity-mismatch';
      if (!frame?.documentId || !frame.result || frame.result.blocked) break;
      if (!frame.result.waiting) return { ...frame.result, documentId: frame.documentId };
    }
    if (attempt + 1 < attempts) await delay(350);
  }
  throw Object.assign(new Error('Không xác minh được email, quyền quản lý hoặc nút gỡ trên trang chi tiết Google.'), { detailStatus });
}

export async function enrichMemberEmails(snapshot, managerEmail, { backgroundPage, closeWorkTab, onVerification }) {
  const verified = snapshot?.familyCurrentRole === 'manager' && !snapshot.identity?.ambiguous
    && snapshot.identity?.email?.toLowerCase() === managerEmail && snapshot.familyRowsComplete;
  const candidates = (snapshot?.familyRows || []).map(row => {
    const url = memberPage(row.memberUrl, managerEmail);
    return { row, url, key: url ? memberPageKey(url) : null };
  });
  for (const { row, url, key } of candidates) {
    if (row.role !== 'member' || row.invitation || row.email || row.text.includes('@')) continue;
    if (!verified) { row.detailStatus = 'not-verified'; continue; }
    if (row.ambiguous) { row.detailStatus = 'email-unreadable'; continue; }
    if (!url) { row.detailStatus = 'no-link'; continue; }
    if (candidates.filter(candidate => candidate.key === key).length !== 1) {
      row.detailStatus = 'ambiguous-link';
      continue;
    }
    let tab;
    try {
      tab = await backgroundPage(url);
      const detail = await screen(tab.id, url, managerEmail, '', 'read', undefined, row.name);
      row.email = normalizeEmail(detail.email);
      row.detailStatus = 'read';
    } catch (error) {
      if (tab && onVerification && error.verificationRequired) {
        await onVerification(tab.id);
        tab = null;
        throw Object.assign(error, { handedOff: true });
      }
      // The name can still be displayed. An unresolved address is never schedulable.
      row.ambiguous = true;
      row.detailStatus = tab ? error.detailStatus || 'email-unreadable' : 'open-failed';
    } finally { if (tab) await closeWorkTab(tab.id); }
  }
  return snapshot;
}

function confirmedAbsent(result, manager, member) {
  return result?.detectedEmail === manager && (result.data?.status === 'none'
    || (isVerifiedFamilyRoster(result.data, manager)
      && !result.data.roster.members.some(row => row.email === member && row.status !== 'expired')));
}

export async function removeDueMember(job, { authorize, backgroundPage, closeWorkTab, inspectAccount, inspectScreen = screen, onVerification, checkChallenge }) {
  const review = message => ({ outcome: 'review', message });
  const manager = normalizeEmail(job.email);
  const member = normalizeEmail(job.memberEmail);
  if (manager === member || job.kind !== 'remove-member' || !job.claimed || !job.membershipId
    || !(Date.parse(job.expiresAt) <= Date.now())) return review('Lịch hoặc danh tính thành viên không hợp lệ.');
  let snapshot;
  const before = await inspectAccount(manager, 'family', { onFamilySnapshot: reading => { snapshot = reading; } });
  if (confirmedAbsent(before, manager, member)) {
    return { outcome: 'absent', family: before, message: 'Thành viên đã ở ngoài nhóm trước khi gỡ.' };
  }
  const verification = () => review('Cần xác minh Google. Mở Family trong profile chủ nhóm trên PC, xác minh trực tiếp với Google rồi đồng bộ lại trước khi gỡ tiếp.');
  if (before?.verificationRequired) return verification();
  if (before?.detectedEmail !== manager || !isVerifiedFamilyRoster(before.data, manager)
    || snapshot?.familyCurrentRole !== 'manager' || !snapshot.familyRowsComplete) {
    return review('Chưa xác nhận được chủ nhóm và danh sách đầy đủ. Hãy đồng bộ lại Family.');
  }
  const people = before.data.roster.members;
  const index = people.findIndex(person => person.email === member && person.status === 'active' && person.role === 'member');
  const card = snapshot.familyRows[index];
  if (index < 0 || people.length !== snapshot.familyRows.length || !card || card.ambiguous || card.invitation || card.role !== 'member'
    || /(?:supervi[sz]|family link|giám sát|tài khoản của trẻ)/i.test(card.text)) return review('Cần kiểm tra thẻ thành viên trực tiếp.');
  const url = memberPage(card.memberUrl, manager);
  if (!url || snapshot.familyRows.some((row, rowIndex) => {
    if (rowIndex === index) return false;
    const otherUrl = memberPage(row.memberUrl, manager);
    return otherUrl && memberPageKey(otherUrl) === memberPageKey(url);
  })) {
    return review('Không có liên kết chi tiết duy nhất cho email cần gỡ.');
  }
  const tab = await backgroundPage(url);
  let retained = false;
  const handoff = async () => {
    if (onVerification) {
      await onVerification(tab.id);
      retained = true;
    }
    return verification();
  };
  try {
    const selection = await inspectScreen(tab.id, url, manager, member, 'select');
    if (!selection.matched || selection.email !== member || !selection.documentId) return review('Chưa đối chiếu được trang thành viên.');
    if (!await authorize('preflight')) return review('Lịch đã thay đổi hoặc bộ kết nối đã tạm dừng.');
    await inspectScreen(tab.id, url, manager, member, 'open', selection.documentId);
    const confirmation = await inspectScreen(tab.id, url, manager, member, 'check', selection.documentId);
    if (!confirmation.matched || confirmation.email !== member) return review('Google chưa xác nhận đúng địa chỉ cần gỡ.');
    if (!await authorize('confirm')) return review('Lịch đã thay đổi hoặc bộ kết nối đã tạm dừng.');
    const result = await inspectScreen(tab.id, url, manager, member, 'confirm', selection.documentId);
    if (!result.matched) return review('Chưa xác nhận được kết quả thao tác.');
    await delay(1200);
    if (await checkChallenge?.(tab.id)) return await handoff();
  } catch (error) {
    if (error.verificationRequired || await checkChallenge?.(tab.id)) return await handoff();
    throw error;
  } finally { if (!retained) await closeWorkTab(tab.id); }
  const after = await inspectAccount(manager, 'family');
  if (after?.verificationRequired) return verification();
  if (!confirmedAbsent(after, manager, member)) return review('Đã gửi yêu cầu gỡ nhưng chưa xác minh được kết quả. Kiểm tra Family.');
  return { outcome: 'removed', family: after, message: 'Đã gỡ thành viên và kiểm tra lại danh sách Family.' };
}
