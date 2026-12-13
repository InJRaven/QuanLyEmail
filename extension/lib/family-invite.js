import { accountUrl, isVerifiedFamilyRoster, normalizeEmail, pageKind } from './domain.js';

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const review = message => ({ outcome: 'review', message });
const verified = (reading, owner) => reading?.detectedEmail === owner && pageKind(reading.pageUrl) === 'family'
  && isVerifiedFamilyRoster(reading.data, owner);

export async function inviteFamilyMember(job, { authorize, backgroundPage, closeWorkTab, inspectAccount, screen = inspect, wait = pause }) {
  const manager = normalizeEmail(job.email), member = normalizeEmail(job.memberEmail);
  if (job.kind !== 'invite-member' || job.claimed !== true || manager === member || !job.id
    || manager !== job.email || member !== job.memberEmail || /\*|\.\.|^\.|\.@/.test(member)) return review('Lệnh mời hoặc địa chỉ không hợp lệ.');
  const before = await inspectAccount(manager, 'family');
  if (!verified(before, manager)) return review('Không xác nhận được chủ nhóm và danh sách đầy đủ. Hãy đồng bộ lại Family.');
  const { count, pendingCount, roster } = before.data;
  if (count + pendingCount >= 6) return review('Nhóm không còn chỗ trống.');
  if (roster.members.some(row => row.status !== 'expired' && (!row.email || row.email === member))) return review('Địa chỉ đã có trong nhóm, đang chờ mời hoặc còn lời mời chưa rõ email.');
  let tab, attempted = false;
  try {
    tab = await backgroundPage(accountUrl(manager, 'family'));
    const step = (action, documentId) => screen(tab.id, manager, member, action, documentId);
    await step('open');
    const form = await step('fill');
    await step('select', form.documentId);
    const check = await step('check', form.documentId);
    if (!check.documentId || check.recipient !== member) return review('Chưa xác nhận được đúng một người nhận.');
    if (!await authorize()) return review('Yêu cầu đã hết hiệu lực hoặc bộ kết nối đang tạm dừng.');
    attempted = true;
    await step('send', check.documentId);
    await wait(1500);
  } catch {
    return review(attempted ? 'Chưa xác nhận kết quả. Kiểm tra lời mời trên Google trước khi thử lại.' : 'Không xác minh được giao diện mời, tài khoản hoặc người nhận. Chưa gửi lời mời.');
  } finally { if (tab) await closeWorkTab(tab.id); }
  const family = await inspectAccount(manager, 'family');
  if (!verified(family, manager) || !family.data.roster.members.some(x => x.email === member && ['pending', 'active'].includes(x.status))) {
    return review('Đã bấm gửi nhưng chưa xác minh được kết quả. Kiểm tra Family trước khi mời lại.');
  }
  return { outcome: 'sent', message: 'Đã xác nhận người nhận trong danh sách Family.', family };
}

async function inspect(tabId, owner, member, step, documentId) {
  for (let i = 0; i < (step === 'send' ? 1 : 18); i++) {
    if (i) await pause(350);
    const tab = await chrome.tabs.get(tabId);
    if (tab.status !== 'complete' || tab.pendingUrl || !tab.url || tab.url === 'about:blank') continue;
    if (pageKind(tab.url) !== 'family') throw new Error('Sai trang Family.');
    const target = documentId ? { tabId, documentIds: [documentId] } : { tabId, frameIds: [0] };
    const frames = await chrome.scripting.executeScript({ target, func: inviteScreen, args: [owner, member, step] });
    const frame = frames.find(item => item.frameId === 0);
    if (!frame?.documentId || (documentId && frame.documentId !== documentId) || frame.result?.blocked) break;
    if (frame.result?.ok) return { ...frame.result, documentId: frame.documentId };
  }
  throw new Error('Chưa xác minh được bước mời.');
}

// Self-contained for chrome.scripting. Never rely on an authuser URL hint.
export function inviteScreen(owner, member, step) {
  const block = { blocked: true }, ok = { ok: true };
  const family = location.origin === 'https://myaccount.google.com' && /^\/(?:u\/\d+\/)?family\/(?:details|invite|invite-members?)\/?$/.test(location.pathname)
    || location.origin === 'https://families.google.com' && /^\/families(?:\/(?:home|invite|invite-members?))?\/?$/.test(location.pathname);
  if (!family || owner === member || !member) return block;
  if (document.readyState !== 'complete') return null;
  const visible = el => el.getClientRects().length && !el.closest('[hidden],[inert],[aria-hidden="true"]') && getComputedStyle(el).visibility === 'visible' && getComputedStyle(el).opacity !== '0';
  const list = (root, selector) => [...root.querySelectorAll(selector)].filter(visible);
  const text = el => (el.innerText || el.getAttribute('aria-label') || '').normalize('NFC').replace(/\s+/g, ' ').trim();
  const emails = str => str.toLowerCase().split(/[\s<>()\[\],;:]+/).filter(x => x.includes('@'));
  const identities = list(document, '[aria-label^="Google Account:"],[aria-label^="Tài khoản Google:"],[title^="Google Account:"],[title^="Tài khoản Google:"]').flatMap(el => emails([el.getAttribute('aria-label'), el.getAttribute('title')].join(' ')));
  if (!identities.length) return null;
  if (identities.some(id => id !== owner) || list(document, 'input[type=password],input[autocomplete="one-time-code"],[role=alertdialog]').length) return block;
  const dialogs = list(document, 'dialog[open],[role=dialog]');
  const roots = dialogs.length ? dialogs : list(document, 'main,[role=main]');
  if (roots.length !== 1 || list(roots[0], '[aria-busy=true]').length) return null;
  const root = roots[0];
  const markers = '[aria-selected=true],[aria-checked=true],[data-recipient],[data-chip],input[type=checkbox]:checked';
  const fields = 'input:not([type]),input[type=text],input[type=email],input[type=search]';
  const matchesAddress = chip => {
    const nodes = [chip, ...chip.querySelectorAll('[data-email],[data-recipient],[aria-label],[title]')];
    const addresses = nodes.flatMap(el => emails([el.getAttribute('data-email'),el.getAttribute('data-recipient'),
      el.getAttribute('aria-label'), el.getAttribute('title'),text(el)].join(' ')));
    return addresses.length && addresses.every(id => id === member);
  };
  const controls = list(root, 'button,a[href],[role=button]').filter(el => !el.disabled && el.getAttribute('aria-disabled') !== 'true');
  if (step === 'open') {
    if (!/^\/(?:(?:u\/\d+\/)?family\/details|families(?:\/home)?)\/?$/.test(location.pathname)
      || dialogs.length || list(root, fields + ',' + markers + ',[role=option]').length
      || !/(?:người quản lý gia đình|family manager)/i.test(text(root))) return block;
    const open = controls.filter(el => /^(?:gửi lời mời|mời thành viên(?: gia đình)?|invite family members?|send invitations?)(?:\s*\(?\s*(?:còn [1-5] lời mời|[1-5] invitations? (?:left|remaining))\s*\)?)?$/i.test(text(el)));
    if (open.length !== 1) return null;
    if (open[0].form && open[0].type === 'submit') return block;
    if (open[0].href && !/^https:\/\/(?:myaccount|families)\.google\.com\/(?:u\/\d+\/)?(?:family|families)\/invite/.test(open[0].href)) return block;
    open[0].click(); return ok;
  }
  if (!/(?:lời mời|mời thành viên|mời người|invite|invitation)/i.test(text(root))) return null;
  const inputs = list(root, fields);
  if (inputs.length > 1) return block;
  const input = inputs[0];
  if (step === 'fill') {
    if (!input || input.readOnly || input.disabled) return null;
    if (input.value || list(root, markers).length) return block;
    input.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, member);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return ok;
  }
  const options = list(document, '[role=option],[role=listbox] [role=button],[role=listbox] li');
  if (step === 'select') {
    if (!input || input.value.toLowerCase() !== member) return block;
    const matches = options.filter(el => emails(text(el)).join() === member && el.getAttribute('aria-disabled') !== 'true');
    if (matches.length !== 1) return null;
    if (!matchesAddress(matches[0]) || matches[0].disabled || matches[0].closest('a[href],button[type=submit]')) return block;
    matches[0].click(); return ok;
  }
  if (!['check','send'].includes(step)) return block;
  if (input?.value || options.length || list(document,'[role=listbox]').length) return null;
  const selected = list(root, markers);
  if (!selected.length) return null;
  if (selected.length !== 1 || !matchesAddress(selected[0])
    || list(root, '[data-email]').some(el => !selected[0].contains(el))) return block;
  const recipient = emails(text(root));
  if (recipient.length !== 1 || recipient[0] !== member) return null;
  const send = controls.filter(el => el.tagName !== 'A' && /^(?:gửi|send|gửi lời mời|send invitation)$/i.test(text(el)));
  if (send.length !== 1) return null;
  if (step === 'send') send[0].click();
  return { ok: true, recipient: member };
}
