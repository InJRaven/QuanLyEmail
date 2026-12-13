// This function is serialized by chrome.scripting. Keep every helper inside it.
// Read visible DOM only. Never click, inspect cookies, or use private Google APIs.
export async function collectVisiblePage() {
  // Check again inside the injected function: the tab may navigate after tabs.get.
  const url = new URL(location.href);
  const isSubscription = url.hostname === 'one.google.com';
  const isFamily = url.hostname === 'myaccount.google.com' && /^\/(?:u\/\d+\/)?family(?:\/|$)/.test(url.pathname)
    || url.hostname === 'families.google.com' && /^\/families(?:\/|$)/.test(url.pathname);
  if (url.protocol !== 'https:' || url.port || url.username || url.password || (!isSubscription && !isFamily)) {
    throw new Error('Trang đã chuyển hướng hoặc không được hỗ trợ. Không đọc nội dung trang này.');
  }
  const visible = element => Boolean(element && element.getClientRects().length && getComputedStyle(element).visibility !== 'hidden' && !element.closest('[aria-hidden="true"]'));
  const compact = text => String(text || '').replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, '').replace(/\s+/g, ' ').trim();
  const nameKey = text => compact(text).normalize('NFC').toLowerCase();
  const rotatedName = (left, right) => {
    const words = nameKey(left).split(' '); const target = nameKey(right);
    const separator = word => /^[•·]$/.test(word);
    if (words.length < 2 || words.length > 8 || words.length !== target.split(' ').length
      || !words.every(word => /^[\p{L}\p{M}'’-]+$/u.test(word) || separator(word))
      || words.filter(separator).length > 1 || words.filter(word => !separator(word)).length < 2) return false;
    // Google Account and Family can put given/family name blocks in opposite
    // order. Permit complete block rotations only: no fuzzy/partial matching,
    // removed accents, arbitrary word sorting, or discarded repeated words.
    // A single standalone bullet/middle dot is part of a display-name block,
    // not a reason to drop SUPPORT or reject the otherwise exact rotation.
    // Preserve that exact separator in the full rotated comparison as well.
    return words.some((_, index) => index > 0 && !separator(words[index]) && [...words.slice(index), ...words.slice(0, index)].join(' ') === target);
  };
  const emailPattern = /[a-z0-9.!#$%&'*+\/=?^_`{|}~-]+@[a-z0-9.-]+\.[a-z]{2,63}/gi;
  const root = document.body;
  const identityEmails = new Set();
  let invalidFamilyIdentity = false;
  const identityNames = new Map();
  const accountControls = document.querySelectorAll('header [aria-label], header [title], [role="banner"] [aria-label], [role="banner"] [title], a[href*="accounts.google.com/SignOutOptions"], a[href*="accounts.google.com/AccountChooser"], a[href*="accounts.google.com/SignOut"], [aria-label^="Google Account:"], [aria-label^="Tài khoản Google:"]');
  for (const element of accountControls) {
    if (!visible(element)) continue;
    for (const attribute of ['aria-label', 'title']) {
      const label = element.getAttribute(attribute) || '';
      const account = label.match(/(?:google account|tài khoản google)\s*:\s*([\s\S]*)/i);
      if (!account) continue;
      const emails = [...new Set((account[1].match(emailPattern) || []).map(email => email.toLowerCase()))];
      if (isFamily && account[1].split(/[\s<>()\[\],;:]+/).some(token => token.includes('@')
        && (!emails.includes(token.toLowerCase()) || /[*…]|\.\./.test(token)))) invalidFamilyIdentity = true;
      for (const email of emails) identityEmails.add(email);
      if (emails.length !== 1) continue;
      const beforeEmail = account[1].slice(0, account[1].toLowerCase().indexOf(emails[0]));
      const name = compact(beforeEmail.replace(/[\s(<\[]+$/, ''));
      if (name && !/@/.test(name)) identityNames.set(nameKey(name), name);
    }
  }
  const identityEmail = identityEmails.size === 1 && !invalidFamilyIdentity ? [...identityEmails][0] : null;
  const identityName = identityEmail && identityNames.size === 1 ? [...identityNames.values()][0] : '';

  const sections = [];
  const currentPlanCards = [];
  const storageCards = [];
  let currentPlanPresent = false;
  const fold = value => compact(value).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase();
  for (const label of root.querySelectorAll('h1, h2, h3, p, span, div')) {
    if (!visible(label)) continue;
    const labelText = fold(label.innerText);
    if (isSubscription && /^(?:bo nho|dung luong luu tru|bo nho tai khoan|storage|account storage)$/.test(labelText)
      && !label.closest('header, nav, [role="navigation"]')) {
      let storageCard = label.parentElement;
      for (let level = 0; storageCard && level < 5; level++, storageCard = storageCard.parentElement) {
        const text = compact(storageCard.innerText);
        if (text.length > 800) break;
        if (/\d[\d.,]*\s*(?:KB|MB|GB|TB)\s*(?:\/|of\b|out of\b|trên\b|trong tổng số)/i.test(text)
          || /(?:total storage|storage limit|tổng dung lượng|tổng bộ nhớ)\s*:?\s*\d/i.test(text)) {
          storageCards.push(text); break;
        }
      }
    }
    if (!/^(?:goi (?:hien tai|cua ban)|your (?:current )?plan|current (?:plan|membership))$/.test(labelText)) continue;
    currentPlanPresent = true;
    let card = label.parentElement;
    for (let level = 0; card && level < 5; level++, card = card.parentElement) {
      const text = compact(card.innerText);
      if (text.length > 1800) break;
      if (/Google\s*AI\s*(?:Pro|Plus|Ultra)|AI\s*Premium/i.test(text)) {
        currentPlanCards.push(text); break;
      }
    }
  }
  for (const heading of root.querySelectorAll('h1, h2, h3, [role="heading"]')) {
    if (!visible(heading)) continue;
    let container = heading.parentElement;
    if (container && compact(container.innerText).length < 80 && container.parentElement && compact(container.parentElement.innerText).length <= 1200) {
      container = container.parentElement;
    }
    const text = compact(container?.innerText);
    if (text && text.length <= 1800) sections.push({ heading: compact(heading.innerText).slice(0, 160), text });
    if (sections.length >= 30) break;
  }

  const familyRows = [];
  const familyRowElements = [];
  let familyCollectionIncomplete = false;
  const roleOf = value => /^(?:family manager|nguoi quan ly gia dinh)$/.test(fold(value)) ? 'manager'
    : /^(?:family member|member|thanh vien)$/.test(fold(value)) ? 'member' : 'unknown';
  const invitationState = value => {
    const text = fold(value).replace(emailPattern, '');
    if (/(?:loi moi (?:da )?het han|(?:invitation|invite) (?:has |already )?expired|expired invitation)/.test(text)
      && !/(?:loi moi (?:se|sap) het han|(?:invitation|invite)(?: will)? expires?\b)/.test(text)) return 'expired';
    return /(?:\bpending\b|\binvited\b|\binvitation sent\b|(?:invitation|invite)(?: will)? expires?\b|da moi|dang cho|cho (?:chap nhan|tham gia)|loi moi (?:se|sap) het han|loi moi (?:dang cho|da gui))/.test(text) ? 'pending' : '';
  };
  const invitationLabel = value => !(String(value || '').match(emailPattern) || []).length
    && /^(?:loi moi|invitation|invite |pending\b|invited\b|da moi|dang cho|cho (?:chap nhan|tham gia))/.test(fold(value)) && Boolean(invitationState(value));
  const statusLabel = element => visible(element) && (roleOf(element.innerText) !== 'unknown' || invitationLabel(element.innerText))
    && ![...element.children].some(child => visible(child) && fold(child.innerText) === fold(element.innerText));
  const contains = (parent, child) => parent === child || Boolean(parent.contains?.(child));
  const memberLink = card => {
    const links = new Set();
    for (const anchor of [card, ...(card.querySelectorAll?.('a[href]') || [])]) {
      const href = anchor.getAttribute('href');
      if (!href || !visible(anchor)) continue;
      let target;
      // Google uses a <base> element with relative member hrefs such as
      // "family/member/g/…". Match the destination Chromium would open.
      try { target = new URL(href, anchor.baseURI || document.baseURI || location.href); } catch { continue; }
      if (target.username || target.password || target.hash || [...target.searchParams.keys()].some(key => !['authuser', 'hl', 'utm_source', 'utm_medium'].includes(key))) continue;
      const linkedAccount = target.origin === 'https://myaccount.google.com' && /^\/(?:u\/\d+\/)?family\/member\/(?:g\/\d+|[a-z0-9_-]+)\/?$/i.test(target.pathname);
      const linkedFamily = target.origin === 'https://families.google.com' && /^\/families\/member\/[a-z0-9_-]+\/?$/i.test(target.pathname);
      if (linkedAccount || linkedFamily) {
        target.searchParams.delete('utm_source');
        target.searchParams.delete('utm_medium');
        links.add(target.href);
      }
    }
    return links.size === 1 ? [...links][0] : '';
  };
  const addFamilyRow = element => {
    const text = compact(element.innerText);
    if (!text || text.length > 450) return false;
    // Two distinct people may have the same display name and role. Only
    // suppress nested copies of the same card, not matching text on siblings.
    if (familyRowElements.some(parent => contains(parent, element))) return true;
    if (familyRows.length >= 12) { familyCollectionIncomplete = true; return false; }
    const labels = [...element.querySelectorAll?.('span, p, div') || []].filter(statusLabel);
    if (labels.length > 1 || familyRowElements.some(child => contains(element, child))) return false;
    // Prefer the name/role container inside a card, excluding a text avatar.
    // Read all name lines, not just the last word before the role.
    let content = element;
    for (const label of labels) {
      let parent = label.parentElement;
      while (parent && parent !== element.parentElement) {
        const candidate = compact(parent.innerText);
        if (candidate !== compact(label.innerText) && candidate.endsWith(compact(label.innerText))) { content = parent; break; }
        if (parent === element) break;
        parent = parent.parentElement;
      }
      break;
    }
    const lines = String(content.innerText || '').split(/\r?\n/).map(compact).filter(Boolean);
    const roleIndex = lines.findIndex(line => roleOf(line) !== 'unknown');
    const suffix = text.match(/\s+(family manager|family member|member|người quản lý gia đình|thành viên)\s*$/i);
    const role = roleIndex !== -1 ? roleOf(lines[roleIndex]) : suffix ? roleOf(suffix[1]) : 'unknown';
    // Join the full name even when its words are rendered on separate lines;
    // require an exact name comparison later, never a prefix match.
    const contentText = compact(content.innerText);
    const contentSuffix = contentText.match(/\s+(family manager|family member|member|người quản lý gia đình|thành viên)\s*$/i);
    const beforeRole = roleIndex > 0 ? lines.slice(0, roleIndex).join(' ') : contentSuffix ? contentText.slice(0, contentSuffix.index) : '';
    const name = compact(beforeRole.replace(/\((?:you|bạn)\)/gi, ''));
    const invitation = invitationState(text);
    // One invitation may be exposed by both a link and a plain div card.
    const emails = (text.match(emailPattern) || []).map(email => email.toLowerCase());
    if (invitation && emails.length === 1 && familyRows.some(row => row.invitation === invitation && (row.text.match(emailPattern) || []).some(email => email.toLowerCase() === emails[0]))) return true;
    const row = { text, name, role, invitation };
    if (text.includes('@') && (emails.length !== 1 || text.split('@').length !== 2 || /[*…]|\.{3}/.test(text))) row.ambiguous = true;
    // This link is only used by the worker during the read. It must never
    // become a persisted identifier or a substitute for the displayed email.
    if (role === 'member' && !invitation && !row.ambiguous) {
      const memberUrl = memberLink(element);
      if (memberUrl) row.memberUrl = memberUrl;
    }
    familyRows.push(row); familyRowElements.push(element);
    return true;
  };
  if (/^(?:myaccount|families)\.google\.com$/.test(location.hostname)) {
    const rowElements = root.querySelectorAll('a[href*="/family/"], a[href*="/families/"], a[href^="family/"], a[href^="families/"], [role="listitem"], [role="link"], li');
    for (const element of rowElements) {
      if (!visible(element) || element.closest('header, nav, [role="navigation"]')) continue;
      const text = compact(element.innerText);
      if (!text || text.length > 450) continue;
      // Marketing links can mention “Thành viên gia đình có thể chia sẻ…”.
      // Require a role label/suffix or self marker, not that prose substring.
      const hasRole = /(?:family manager|family member|\bmember|người quản lý gia đình|thành viên)\s*$/i.test(text)
        || /\((?:you|bạn)\)/i.test(text) || [...element.querySelectorAll('span, p, div')].some(statusLabel);
      if (!hasRole && !invitationState(text) && !/(?:^|\/)famil(?:y|ies)\/member\//.test(element.getAttribute('href') || '')) continue;
      addFamilyRow(element);
    }
  }
  // Scan plain cards even when linked member rows already exist: invitations
  // can be a different DOM type from the active family-member cards.
  if (isFamily) {
    for (const label of root.querySelectorAll('span, p, div')) {
      if (!statusLabel(label) || label.closest('header, nav, [role="navigation"]')) continue;
      if (familyRowElements.some(parent => contains(parent, label))) continue;
      let card = label.parentElement;
      let collected = false;
      for (let level = 0; card && card !== root && level < 5; level++, card = card.parentElement) {
        const text = compact(card.innerText);
        if (text.length > 300) break;
        if (text !== compact(label.innerText) && text.length > compact(label.innerText).length + 2) {
          if (addFamilyRow(card)) { collected = true; break; }
        }
      }
      if (!collected) familyCollectionIncomplete = true;
    }
  }

  const roleRows = familyRows.filter(row => row.role !== 'unknown' && !row.invitation);
  const familyRowsComplete = !familyCollectionIncomplete && document.readyState === 'complete'
    && familyRows.length > 0 && familyRows.length <= 12
    && familyRows.every(row => row.role !== 'unknown' || row.invitation)
    && roleRows.length + familyRows.filter(row => row.invitation === 'pending').length <= 6
    && roleRows.filter(row => row.role === 'manager').length === 1
    && !/(?:show more|view more|xem thêm|hiển thị thêm|load more)/i.test(root?.innerText || '')
    && String(root?.innerText || '').length <= 28000;
  const canMatchNameOrder = familyRowsComplete;
  const currentRows = identityEmail ? familyRows.filter(row => {
    if (row.role === 'unknown' || row.invitation) return false;
    const emails = [...new Set((row.text.match(emailPattern) || []).map(email => email.toLowerCase()))];
    if (emails.length) return emails.length === 1 && emails[0] === identityEmail;
    return /\((?:you|bạn)\)/i.test(row.text) || Boolean(identityName && (nameKey(row.name) === nameKey(identityName)
      || canMatchNameOrder && rotatedName(row.name, identityName)));
  }) : [];
  const familyCurrentRole = currentRows.length === 1 ? currentRows[0].role : 'unknown';
  const managerRows = familyRows.filter(row => row.role === 'manager');
  const currentRow = currentRows.length === 1 ? currentRows[0] : null;
  if (currentRow) currentRow.current = true;
  const roleReason = !identityEmail ? 'identity-email-missing' : !familyRows.some(row => row.role !== 'unknown') ? 'role-rows-missing'
    : currentRows.length > 1 ? 'multiple-matching-rows' : currentRow ? (currentRow.text.match(emailPattern) || []).length ? 'matched-email'
      : /\((?:you|bạn)\)/i.test(currentRow.text) ? 'matched-self' : nameKey(currentRow.name) === nameKey(identityName) ? 'matched-name'
        : /[•·]/.test(currentRow.name) ? 'matched-name-order-with-separator' : 'matched-name-order'
      : identityNames.size > 1 ? 'identity-name-ambiguous' : !identityName ? 'identity-name-missing' : 'name-not-matched';

  // innerText omits display:none content, unlike textContent.
  const text = String(root?.innerText || '').slice(0, 28000);
  const controls = [...root.querySelectorAll('a, button, [role="button"]')].filter(visible);
  const familyControls = isFamily ? controls.filter(control => !control.closest('header, nav, [role="navigation"], [aria-disabled="true"], [inert]')
    && !control.disabled && !control.matches?.(':disabled') && control.getAttribute('aria-disabled') !== 'true') : [];
  // Material-icon text can precede a separate label span. Match a complete
  // visible label, never arbitrary body text or a substring of sales copy.
  const controlMatches = (control, expression) => [control, ...control.querySelectorAll?.('span') || []].some(element => visible(element)
    && [element.innerText, element.getAttribute('aria-label')].some(label => expression.test(fold(label))));
  const storageMeter = element => {
    if (element.getAttribute('role') !== 'progressbar' || element.getAttribute('aria-busy') === 'true') return false;
    const link = element.closest('a[href]');
    const now = element.getAttribute('aria-valuenow');
    if (!link || !now?.trim() || !Number.isFinite(Number(now))) return false;
    try {
      const destination = new URL(link.getAttribute('href'), link.baseURI || document.baseURI || location.href);
      return destination.origin === 'https://one.google.com' && /^\/storage\/?$/.test(destination.pathname);
    } catch { return false; }
  };
  return {
    url: location.href,
    title: document.title.slice(0, 180),
    text,
    sections,
    currentPlanCards: [...new Set(currentPlanCards)].slice(0, 3),
    storageCards: [...new Set(storageCards)].slice(0, 6),
    subscriptionUi: {
      currentPlanPresent,
      upgradeAvailable: controls.some(control => /^(?:nang cap|nang cap ngay|upgrade|upgrade now)$/.test(fold(control.innerText || control.getAttribute('aria-label')))),
      manageMembershipAvailable: controls.some(control => /(?:quan ly (?:tu cach thanh vien|goi thanh vien|goi dang ky)|manage (?:membership|subscription|plan))/i.test(fold(control.innerText || control.getAttribute('aria-label')))),
    },
    readyState: document.readyState,
    familyRows,
    familyRowsComplete,
    familyUi: {
      setupAvailable: familyControls.some(control => controlMatches(control, /^(?:thiet lap nhom gia dinh|tao nhom gia dinh|set up (?:a |your )?family group|create (?:a |your )?family group)$/)),
      startAvailable: familyControls.some(control => controlMatches(control, /^(?:bat dau|get started)$/)),
      groupManagementAvailable: familyControls.some(control => controlMatches(control, /^(?:(?:roi|roi khoi|xoa|quan ly) nhom gia dinh|gui loi moi(?:\s*\(.*\))?|(?:leave|delete|manage) (?:the |your )?family group|invite family members|send invitation(?:\s*\(.*\))?)$/)),
      rowsIncomplete: familyCollectionIncomplete,
      loading: isFamily && (root.getAttribute?.('aria-busy') === 'true'
        || [...root.querySelectorAll('[aria-busy="true"], [role="progressbar"]')].some(element => visible(element) && !storageMeter(element))),
    },
    familyCurrentRole,
    familyRoleDiagnostics: { readerVersion: '2.6.0', reason: roleReason, accountName: identityName.slice(0, 80), managerName: managerRows.length === 1 ? managerRows[0].name.slice(0, 80) : '' },
    familyManagerIsCurrent: familyCurrentRole === 'manager',
    identity: { email: identityEmail, name: identityName, ambiguous: identityEmails.size > 1 || invalidFamilyIdentity },
    capturedAt: new Date().toISOString(),
    truncated: String(root?.innerText || '').length > 28000,
  };
}

// Serialized into permitted frames of the public account chooser/menu only.
// Never click, read form values, cookies, scripts or private ListAccounts APIs.
export function collectAccountChooser({ inline = false, visibleFrame = false } = {}) {
  const url = new URL(location.href);
  const widget = url.hostname === 'ogs.google.com' && /^\/(?:u\/\d+\/)?widget\/account\/?$/.test(url.pathname);
  const inlineHosts = ['google.com', 'www.google.com', 'google.com.vn', 'www.google.com.vn', 'mail.google.com', 'one.google.com', 'myaccount.google.com', 'families.google.com'];
  const inlinePage = inline === true && inlineHosts.includes(url.hostname);
  if (url.protocol !== 'https:' || (!['accounts.google.com', 'ogs.google.com'].includes(url.hostname) && !inlinePage) || url.port || url.username || url.password) return { accounts: [], state: 'unsupported' };
  const chooserPath = /^\/(?:v\d+\/signin\/(?:accountchooser|identifier)|AccountChooser|accountchooser|signin\/chooser|ServiceLogin|SignOutOptions)(?:\/|$)/i.test(url.pathname);
  if (!inlinePage && !widget && (url.hostname !== 'accounts.google.com' || !chooserPath)) return { accounts: [], state: /signin|challenge/i.test(url.pathname) ? 'signin-required' : 'unsupported' };
  if (visibleFrame) {
    // iframe.src can remain about:blank after script-driven navigation. Probe
    // only an exact allowed menu document, not arbitrary/opaque/app frames.
    // IntersectionObserver's implicit root clips across embedding frames;
    // trackVisibility additionally rejects opacity/occlusion. No body/rows
    // may be inspected until the browser positively confirms visibility.
    if (!widget && !(url.hostname === 'accounts.google.com' && /^\/(?:SignOutOptions|AccountChooser)(?:\/|$)/i.test(url.pathname))) return { accounts: [], state: 'unsupported' };
    const observe = () => new Promise(resolve => {
      let observer; let timer; let settled = false; let last;
      const finish = visibility => { if (settled) return; settled = true; clearTimeout(timer); observer?.disconnect(); resolve(visibility); };
      if (document.visibilityState !== 'visible') return finish({ visible: false, reason: 'tab-hidden' });
      if (!document.documentElement || typeof IntersectionObserver !== 'function' || typeof IntersectionObserverEntry === 'undefined'
        || !('isVisible' in IntersectionObserverEntry.prototype)) return finish({ visible: false, reason: 'visibility-api-unavailable' });
      try {
        observer = new IntersectionObserver(entries => {
          const entry = entries.find(value => value.target === document.documentElement);
          if (!entry) return;
          const intersecting = entry.isIntersecting && entry.intersectionRect.width > 0 && entry.intersectionRect.height > 0;
          const visible = Boolean(intersecting && entry.isVisible === true && document.visibilityState === 'visible');
          last = { visible, reason: visible ? 'visible' : !intersecting ? 'outside-viewport' : 'hidden-or-occluded' };
          // Allow compositor visibility to catch up after the menu animates in.
          // A negative initial entry is not permission to read any rows.
          if (visible) finish(last);
        }, { root: null, threshold: 0, trackVisibility: true, delay: 100 });
        if (observer.trackVisibility !== true) return finish({ visible: false, reason: 'visibility-api-unavailable' });
        timer = setTimeout(() => finish(last || { visible: false, reason: 'visibility-timeout' }), 600);
        observer.observe(document.documentElement);
      } catch { finish({ visible: false, reason: 'visibility-check-failed' }); }
    });
    return observe().then(visibility => {
      if (!visibility.visible) return { accounts: [], state: ['visibility-api-unavailable', 'visibility-timeout', 'visibility-check-failed'].includes(visibility.reason) ? 'menu-frame-visibility-unavailable' : 'menu-frame-hidden', visibility };
      if (location.href !== url.href || document.visibilityState !== 'visible') return { accounts: [], state: 'menu-frame-changed', visibility: { visible: false, reason: 'document-changed' } };
      return { ...collectAccountChooser(), visibility };
    });
  }
  const accounts = new Map(); let rejectedRows = 0;
  const visible = node => Boolean(node?.getClientRects().length && getComputedStyle(node).visibility !== 'hidden' && !node.closest('[aria-hidden="true"]'));
  const compact = text => String(text || '').replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, '').replace(/\s+/g, ' ').trim();
  const emailPattern = /[a-z0-9.!#$%&'*+\/=?^_`{|}~-]+@[a-z0-9.-]+\.[a-z]{2,63}/gi;
  const rowSelector = '[data-identifier], [data-email], [role="link"], [role="button"], [role="listitem"], [role="option"], li, button, a[href*="authuser="]';
  const forbidden = node => Boolean(node.closest('input, textarea, select, form, script, style, [contenteditable="true"]'));
  const scopes = [];
  if (inlinePage) {
    // Inline account menus must be anchored to the Google account control or
    // an explicitly labelled dialog/menu. Never inspect arbitrary body text,
    // search results or inbox nodes to discover addresses.
    const accountLabel = /^(?:google accounts?|tài khoản google|account menu|menu tài khoản)(?:\s*[:(]|\s*$)/i;
    const actions = scope => [...scope.querySelectorAll('a, button, [role="button"]')].filter(visible).filter(control => {
      const label = compact(control.getAttribute('aria-label') || control.innerText);
      if (/^(?:manage your google account|quản lý tài khoản google(?: của bạn)?|add another account|thêm tài khoản khác|sign out(?: of all accounts)?|đăng xuất(?: khỏi tất cả tài khoản)?)$/i.test(label)) return true;
      try {
        const link = new URL(control.getAttribute('href'), location.href);
        return link.protocol === 'https:' && !link.port && !link.username && !link.password
          && (link.hostname === 'accounts.google.com' && /^\/(?:Logout|SignOut|SignOutOptions|AddSession|AccountChooser)(?:\/|$)/i.test(link.pathname)
            || link.hostname === 'myaccount.google.com' && /^\/(?:u\/\d+\/)?$/.test(link.pathname));
      } catch { return false; }
    }).length;
    const addScope = (scope, anchored = false) => {
      if (!scope || scope === document.body || scope === document.documentElement || !visible(scope) || forbidden(scope)) return;
      const label = scope.getAttribute('aria-label') || '';
      if (!accountLabel.test(label) && actions(scope) < (anchored ? 1 : 2)) return;
      if (!scopes.includes(scope)) scopes.push(scope);
    };
    for (const control of document.querySelectorAll('[aria-label^="Google Account:"], [aria-label^="Tài khoản Google:"], a[href*="accounts.google.com/SignOutOptions"]')) {
      if (!visible(control)) continue;
      for (const id of `${control.getAttribute('aria-controls') || ''} ${control.getAttribute('aria-owns') || ''}`.split(/\s+/).filter(Boolean)) addScope(document.getElementById(id), true);
    }
    for (const scope of document.querySelectorAll('[role="dialog"], [role="menu"], [role="listbox"]')) addScope(scope);
    if (!scopes.length) return { accounts: [], state: 'inline-menu-not-found', source: 'inline-menu', complete: false, containers: 0 };
  } else scopes.push(document);
  let scopeIncomplete = false;
  for (const scope of scopes) {
    const scopeText = scope === document ? document.body?.innerText : scope.innerText;
    if (inlinePage && String(scopeText || '').length > 18000) { scopeIncomplete = true; continue; }
    const addRow = node => {
      if (!visible(node) || forbidden(node)) return;
      const text = compact(node.innerText);
      if (!text || text.length > 500) return;
      const attribute = compact(node.getAttribute('data-identifier') || node.getAttribute('data-email'));
      const emails = [...new Set((text.match(emailPattern) || []).map(email => email.toLowerCase()))];
      const candidates = attribute ? [attribute.toLowerCase()] : emails;
      if (candidates.length !== 1 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(candidates[0]) || emails.some(email => email !== candidates[0])) { if (candidates.length) rejectedRows++; return; }
      const email = candidates[0];
      const signedOut = /signed out|đã đăng xuất|da dang xuat/i.test(text);
      accounts.set(email, { email, signedOut: signedOut || accounts.get(email)?.signedOut === true });
    };
    for (const node of scope.querySelectorAll(rowSelector)) {
      if (!visible(node)) continue;
      addRow(node);
    }
    // Modern account menus use plain div/span cards. Start at a bounded visible
    // email label on these exact UI pages, then use only a single-account parent.
    for (const label of scope.querySelectorAll('div, span, p')) {
      if (!visible(label) || forbidden(label)) continue;
      const text = compact(label.innerText);
      const displayedEmails = text.match(emailPattern) || [];
      if (!text || displayedEmails.length !== 1 || text.toLowerCase() !== displayedEmails[0].toLowerCase()) continue;
      if ([...label.children].some(child => visible(child) && (compact(child.innerText).match(emailPattern) || []).length)) continue;
      const structured = label.closest(rowSelector);
      if (structured && visible(structured) && compact(structured.innerText).length <= 500) continue;
      let row = label;
      for (let level = 0; row.parentElement && row !== scope && row.parentElement !== document.body && level < 3; level++) {
        const parent = row.parentElement; const parentText = compact(parent.innerText);
        if (!visible(parent) || forbidden(parent) || parentText.length > 500 || [...new Set((parentText.match(emailPattern) || []).map(email => email.toLowerCase()))].length !== 1) break;
        row = parent;
      }
      addRow(row);
    }
    scopeIncomplete ||= /show more|view more|xem thêm|hiển thị thêm|load more/i.test(scopeText || '') || Boolean(scope.querySelector('[aria-busy="true"]'));
  }
  if (inlinePage) return { accounts: [...accounts.values()].slice(0, 100), state: accounts.size ? 'chooser' : 'inline-menu-empty', source: 'inline-menu',
    complete: false, containers: scopes.length, incomplete: scopeIncomplete || rejectedRows > 0 || accounts.size > 100, readyState: document.readyState };
  if (!accounts.size && document.querySelector('input[type="password"], input[type="email"], input[name="identifier"]')) return { accounts: [], state: 'signin-required' };
  const incomplete = /show more|view more|xem thêm|hiển thị thêm|load more/i.test(document.body.innerText)
    || Boolean(document.querySelector('[aria-busy="true"]')) || rejectedRows > 0 || accounts.size > 100;
  return { accounts: [...accounts.values()].slice(0, 100), state: accounts.size ? 'chooser' : document.querySelector('iframe') ? 'frame-container' : 'empty', complete: accounts.size > 0 && !incomplete, incomplete,
    readyState: document.readyState, source: widget ? 'account-widget' : /^\/SignOutOptions/i.test(url.pathname) ? 'account-menu' : 'account-chooser', rejectedRows };
}

// Inventory every iframe's metadata, not only known account-widget routes.
// Unknown frames stay diagnostic-only; never return queries, fragments,
// arbitrary path IDs, inbox/body text, inputs or page scripts.
export function inspectAccountMenuHost() {
  const url = new URL(location.href);
  const hosts = ['google.com', 'www.google.com', 'google.com.vn', 'www.google.com.vn', 'mail.google.com', 'one.google.com', 'myaccount.google.com', 'families.google.com', 'accounts.google.com'];
  if (url.protocol !== 'https:' || url.port || url.username || url.password || !hosts.includes(url.hostname)) return { state: 'unsupported', frames: [] };
  const frames = [];
  const elements = [...document.querySelectorAll('iframe')];
  for (const element of elements.slice(0, 32)) {
    try {
      const raw = element.getAttribute('src');
      const source = new URL(raw || 'about:blank', location.href);
      const supported = source.protocol === 'https:' && !source.port && !source.username && !source.password
        && (source.hostname === 'ogs.google.com' && /^\/(?:u\/\d+\/)?widget\/account\/?$/.test(source.pathname)
          || source.hostname === 'accounts.google.com' && /^\/SignOutOptions(?:\/|$)/i.test(source.pathname));
      const google = /^(?:ogs|accounts|www|mail|one|myaccount|families)\.google\.com$/.test(source.hostname);
      const path = google ? source.pathname.replace(/[a-z0-9.!#$%&'*+\/=?^_`{|}~-]+@[a-z0-9.-]+\.[a-z]{2,63}/gi, ':email').replace(/[a-z0-9_-]{24,}/gi, ':id').slice(0, 160) : source.protocol === 'about:' ? source.pathname : '/…';
      const layout = Boolean(element.getClientRects().length);
      const cssHidden = ['hidden', 'collapse'].includes(getComputedStyle(element).visibility);
      const ariaHidden = Boolean(element.closest('[aria-hidden="true"]'));
      frames.push({ origin: source.protocol === 'https:' || source.protocol === 'http:' ? source.origin : source.protocol, path, supported,
        kind: element.getAttribute('srcdoc') !== null ? 'srcdoc' : source.protocol === 'about:' ? 'opaque' : 'network',
        accountLabel: /account|tài khoản/i.test(`${element.getAttribute('title') || ''} ${element.getAttribute('aria-label') || ''}`),
        visible: layout && !cssHidden && !ariaHidden,
        visibilityReason: !layout ? 'no-layout' : cssHidden ? 'css-hidden' : ariaHidden ? 'aria-hidden' : 'dom-visible' });
    } catch { /* Ignore unrelated/invalid iframe sources, never return tokens. */ }
  }
  const controls = [...document.querySelectorAll('[aria-label^="Google Account:"], [aria-label^="Tài khoản Google:"]')].filter(element => element.getClientRects().length && getComputedStyle(element).visibility !== 'hidden');
  return { state: 'menu-host', host: url.hostname, frameTotal: elements.length, frames, accountControls: controls.length,
    expandedAccountControls: controls.filter(element => element.getAttribute('aria-expanded') === 'true').length };
}
