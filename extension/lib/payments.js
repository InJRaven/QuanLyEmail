import { normalizeEmail, PLAN_DATE_EXPRESSION, subscriptionMilestone } from './domain.js';

export function isPaymentsPage(value) {
  try {
    const url = new URL(value);
    return url.origin === 'https://payments.google.com' && !url.username && !url.password
      && /^\/gp\/w\/(?:u\/\d+\/)?home\/subscriptionsandservices\/?$/.test(url.pathname);
  } catch { return false; }
}

// Chrome serializes this function into an isolated world. Recheck the exact
// list URL and the Google account there before looking at subscription rows.
export function inspectPaymentsPage(email, datePattern) {
  const url = new URL(location.href);
  if (url.origin !== 'https://payments.google.com' || url.username || url.password
    || !/^\/gp\/w\/(?:u\/\d+\/)?home\/subscriptionsandservices\/?$/.test(url.pathname)) return { error: 'unavailable' };
  if (document.readyState !== 'complete') return { waiting: true };
  const clean = value => String(value || '').normalize('NFC').replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').replace(/\s+/g, ' ').trim();
  const lines = element => String(element.innerText || '').split(/\r?\n/).map(clean).filter(Boolean);
  const shown = (root, selector) => [...root.querySelectorAll(selector)].filter(element =>
    element.getClientRects().length && !element.closest('[hidden],[aria-hidden="true"],[inert]')
      && getComputedStyle(element).visibility === 'visible' && getComputedStyle(element).opacity !== '0');
  const identities = new Set();
  for (const element of shown(document, '[aria-label^="Tài khoản Google" i],[aria-label^="Google Account" i],[title^="Tài khoản Google" i],[title^="Google Account" i]')) {
    for (const attribute of ['aria-label', 'title']) {
      const label = clean(element.getAttribute(attribute));
      if (!/^(?:Tài khoản Google|Google Account)\s*:/i.test(label)) continue;
      for (const token of label.split(/[\s<>()\[\],;:]+/)) if (token.includes('@')) identities.add(token.toLowerCase());
    }
  }
  if (!identities.size) return { waiting: true, error: 'identity' };
  if (identities.size !== 1 || !identities.has(email) || /[*…]|\.\./.test(email)) return { error: 'identity' };
  if (shown(document, 'input[type="password"],input[autocomplete="one-time-code"]').length) return { error: 'signin' };
  if (shown(document, '[aria-busy="true"],[role="dialog"],[role="alertdialog"],dialog[open]').length) return { waiting: true };
  const roots = shown(document, 'main,[role="main"]');
  if (roots.length !== 1) return { waiting: true };
  const [main] = roots;
  const active = shown(main, '[role="tab"]').filter(tab => {
    const label = clean(tab.getAttribute('aria-label'));
    const selected = tab.getAttribute('aria-selected');
    if (selected === 'false') return false;
    return (selected === 'true' && /^(?:đang hoạt động|active)$/i.test(clean(tab.innerText)))
      || /^(?:đã chọn xem các gói đăng ký đang hoạt động|view active subscriptions[,. ]+selected|selected[,: ]+view active subscriptions)$/i.test(label);
  });
  if (active.length !== 1) return { waiting: true };
  const rows = shown(main, 'li,[role="listitem"]');
  if (!rows.length && !lines(main).some(line => /^(?:no active subscriptions|bạn không có gói đăng ký nào đang hoạt động)[.!]?$/i.test(line))) return { waiting: true };

  // Whitelist names and date fragments. No method text, amounts, ids, or
  // account-detail links leave the page, even when displayed next to a plan.
  const identify = line => {
    const name = line.toLowerCase().replace(/\s*\(google one\)$/, '').replace(/\s*\(\d+(?:[.,]\d+)?\s*(?:gb|tb)\)$/, '').trim();
    if (/^google ai (pro|plus|ultra)$/.test(name)) return name.replaceAll(' ', '-');
    if (/^(?:google one )?ai premium$/.test(name)) return 'google-ai-pro';
    if (name === 'google one' || /^(basic|standard|premium)$/.test(name) && /\(google one\)$/i.test(line)) return 'google-one-other';
    const youtube = name.replace(/\s+\(?(?:family(?: plan)?|individual|student|gia đình|cá nhân|sinh viên)\)?$/, '');
    if (/^youtube (premium(?: lite)?|music premium)$/.test(youtube)) return youtube.replaceAll(' ', '-');
    return '';
  };
  const dateLine = new RegExp('^(?:' + datePattern + ')$', 'i');
  const items = [];
  for (const row of rows) {
    const content = lines(row);
    const keys = new Set(content.map(identify).filter(Boolean));
    if (!keys.size) continue;
    const [product] = keys;
    if (keys.size !== 1 || items.some(item => item.product === product)) return { error: 'ambiguous' };
    const dates = [];
    for (const [i, line] of content.entries()) {
      if (dateLine.test(line)) dates.push(line);
      else if (content[i + 1] && dateLine.test(line + ' ' + content[i + 1])) dates.push(line + ' ' + content[i + 1]);
    }
    items.push({ product, status: 'active', dates });
  }
  return { verified: true, items, incomplete: false };
}

// The two Google lists have different DOMs but the same tab ownership,
// identity, stabilization and calendar-date requirements.
export async function readPlanPage(email, { backgroundPage, closeWorkTab }, page, accepts, collect) {
  let tab;
  try {
    email = normalizeEmail(email);
    const list = new URL(page);
    list.searchParams.set('authuser', email);
    tab = await backgroundPage(list.href);
    let error = 'unavailable';
    let previous;
    for (let attempt = 0; attempt < 22; attempt++) {
      if (attempt) await new Promise(resolve => setTimeout(resolve, 350));
      const current = await chrome.tabs.get(tab.id);
      if (current.pendingUrl || current.status !== 'complete' || !current.url || current.url === 'about:blank') {
        previous = null;
        continue;
      }
      if (current.url?.startsWith('https://accounts.google.com/')) return { error: 'signin' };
      if (!accepts(current.url)) return { error: 'unavailable' };
      const frames = await chrome.scripting.executeScript({
        target: { tabId: tab.id, frameIds: [0] }, func: collect, args: [email, PLAN_DATE_EXPRESSION],
      });
      const frame = frames.find(entry => entry.frameId === 0);
      const result = frame?.result;
      if (!result || !frame.documentId) return { error: 'unavailable' };
      if (result.error && !result.waiting) return { error: result.error };
      if (result.waiting || !result.verified) { error = result.error || 'unavailable'; previous = null; continue; }
      // Cards and labels can arrive in different renders.
      const signature = JSON.stringify([frame.documentId, result]);
      if (previous !== signature) { previous = signature; continue; }
      let incomplete = result.incomplete === true;
      const items = result.items.map(({ product, status, dates, familyPlan, storageTotalGb }) => {
        const event = subscriptionMilestone(dates.join('\n'));
        if (dates.length && !event) incomplete = true;
        if (status === 'unknown' && event) {
          if (event.kind === 'trial') status = 'trial';
          if (['payment', 'renewal'].includes(event.kind)) status = 'active';
        }
        const milestone = event ? { kind: event.kind, date: event.date } : null;
        return { product, status, milestone, ...(typeof familyPlan === 'boolean' ? { familyPlan } : {}), ...(storageTotalGb ? { storageTotalGb } : {}) };
      });
      return { detectedEmail: email, items, incomplete };
    }
    return { error };
  } catch {
    return { error: 'unavailable' };
  } finally { if (tab) await closeWorkTab(tab.id); }
}

export function readOwnerPayments(email, options) {
  return readPlanPage(email, options, 'https://payments.google.com/gp/w/home/subscriptionsandservices', isPaymentsPage, inspectPaymentsPage);
}
