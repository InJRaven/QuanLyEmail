import { normalizeEmail } from './domain.js';
import { isPaymentsPage, readOwnerPayments, readPlanPage } from './payments.js';

function isSubscriptionsPage(value) {
  try {
    const url = new URL(value);
    return url.origin === 'https://myaccount.google.com' && !url.username && !url.password
      && /^\/(?:u\/\d+\/)?subscriptions\/?$/.test(url.pathname);
  } catch { return false; }
}

export const isOwnerPlansPage = value => isSubscriptionsPage(value) || isPaymentsPage(value);

// Runs in an isolated world. Do not follow the links: they may lead to a
// billing portal, contain identifiers, or point to a different account.
export function collectOwnerPlans(expectedEmail, datePattern) {
  const url = new URL(location.href);
  if (url.origin !== 'https://myaccount.google.com' || url.username || url.password
    || !/^\/(?:u\/\d+\/)?subscriptions\/?$/.test(url.pathname)) return { error: 'unavailable' };
  if (document.readyState !== 'complete') return { waiting: true };
  const clean = text => String(text || '').normalize('NFC').replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, '').replace(/\s+/g, ' ').trim();
  const visible = element => element.getClientRects().length && getComputedStyle(element).visibility === 'visible'
    && getComputedStyle(element).opacity !== '0' && !element.closest('[aria-hidden="true"],[hidden],[inert]');
  const shown = (root, selector) => [...root.querySelectorAll(selector)].filter(visible);
  const identities = new Set();
  for (const element of shown(document, '[aria-label^="Google Account" i],[aria-label^="Tài khoản Google" i],[title^="Google Account" i],[title^="Tài khoản Google" i]')) {
    for (const attr of ['aria-label', 'title']) {
      const title = clean(element.getAttribute(attr));
      if (!/^(?:Google Account|Tài khoản Google)\s*:/i.test(title)) continue;
      for (const token of title.split(/[\s<>()\[\],;:]+/)) if (token.includes('@')) identities.add(token.toLowerCase());
    }
  }
  if (!identities.size) return { waiting: true, error: 'identity' };
  if (identities.size !== 1 || !identities.has(expectedEmail) || /[*…]|\.\./.test(expectedEmail)) return { error: 'identity' };
  if (shown(document, 'input[type="password"],input[autocomplete="one-time-code"]').length) return { error: 'signin' };
  const roots = shown(document, 'main,[role="main"]');
  if (roots.length !== 1 || shown(document, '[aria-busy="true"],[role="dialog"],dialog[open]').length) return { waiting: true };
  const [main] = roots;
  // An old plan can have the same title as the current one. Only read
  // individual service links under Managed by Google, before Inactive.
  const markers = shown(main, 'h1,h2,h3,h4,div,span,p,[role="heading"]');
  const managed = markers.find(el => /^(?:do google quản lý|managed by google)$/i.test(clean(el.innerText)));
  const boundary = markers.find(el => /^(?:không hoạt động|inactive|được liên kết với tài khoản google của bạn|linked to your google account)$/i.test(clean(el.innerText)));
  if (!managed) return { waiting: true };
  const before = (first, second) => Boolean(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING);
  const candidates = new Map();
  const duplicates = new Set();
  const dateRx = new RegExp(datePattern, 'ig');
  for (const card of shown(main, 'a[href],[role="link"]')) {
    if (!before(managed, card) || (boundary && !before(card, boundary))) continue;
    const visibleText = clean(card.innerText);
    const label = clean(card.getAttribute('aria-label'));
    const text = label && label.replace(/\s+/g, '') === visibleText.replace(/\s+/g, '') ? label : visibleText || label;
    if (!text || text.length > 500 || /đã hết hạn|\bexpired\b|đã kết thúc|lời mời|invitation|khuyến mãi|\boffer\b|nâng cấp|\bupgrade\b/i.test(text)) continue;
    const productName = text.match(/^(?:Google One\s+)?(Google AI (?:Pro|Plus|Ultra)|AI Premium|YouTube (?:Music Premium|Premium Lite|Premium))\b/i);
    const name = productName?.[1].toLowerCase();
    const product = name === 'ai premium' ? 'google-ai-pro' : name ? name.replaceAll(' ', '-')
      : /^Google One\b(?!\s+Google AI)/i.test(text) ? 'google-one-other' : null;
    if (!product) continue;
    if (candidates.has(product)) duplicates.add(product);
    const familyPlan = /(?:đăng ký|gói|thuê bao) gia đình|\bfamily (?:plan|membership|subscription)\b/i.test(text);
    const status = /(?:đã (?:hủy|huỷ)|không (?:tự động )?gia hạn|\bcancell?ed\b|won't renew|will not renew)/i.test(text)
      ? 'cancelled-renewal' : /đang hoạt động|\bactive\b/i.test(text) ? 'active' : 'unknown';
    const dates = [...text.matchAll(dateRx)].filter(match => !/đã\s*$/i.test(text.slice(0, match.index))).map(match => match[0])
      .filter(label => status !== 'cancelled-renewal' || !/gia hạn|renew/i.test(label)).slice(0, 4);
    const quota = product.startsWith('google-') && text.match(/\((\d{1,4})\s*(GB|TB)\)/i);
    const storageTotalGb = quota && Number(quota[1]) * (quota[2].toUpperCase() === 'TB' ? 1024 : 1);
    candidates.set(product, { product, familyPlan, status, dates, ...(storageTotalGb && storageTotalGb <= 1000000 ? { storageTotalGb } : {}) });
  }
  for (const key of duplicates) candidates.delete(key);
  if (!candidates.size && duplicates.size) return { error: 'ambiguous' };
  if (!candidates.size && !boundary && !/không có gói thuê bao|no (?:active )?subscriptions/i.test(main.innerText)) return { waiting: true };
  return { verified: true, items: [...candidates.values()], incomplete: duplicates.size > 0 };
}

async function readSubscriptions(email, options) {
  const result = await readPlanPage(email, options, 'https://myaccount.google.com/subscriptions', isSubscriptionsPage, collectOwnerPlans);
  if (result.error) return result;
  return { ...result, items: result.items.map(item => ({ ...item, source: 'subscriptions' })) };
}

export async function readOwnerPlans(email, options) {
  email = normalizeEmail(email);
  const primary = await readSubscriptions(email, options);
  if (!options.paymentsRead) return primary;
  const extra = await readOwnerPayments(email, options);
  if (extra.error) return primary.error ? primary : { ...primary, incomplete: true, warning: 'payments' };
  const items = [...(primary.items || [])];
  for (const item of extra.items) {
    const existing = items.find(current => current.product === item.product);
    if (!existing) items.push({ ...item, source: 'payments' });
    else if (existing.status === 'unknown' || existing.status === item.status) {
      if (!existing.milestone && item.milestone) {
        existing.milestone = item.milestone;
        existing.source = 'payments';
      }
      existing.status = item.status;
    }
  }
  return { detectedEmail: email, items, incomplete: Boolean(primary.error || primary.incomplete || extra.incomplete),
    warning: primary.error ? 'subscriptions' : undefined };
}
