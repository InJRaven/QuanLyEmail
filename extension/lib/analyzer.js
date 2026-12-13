import { cleanText, normalizeEmail, pageKind, safePageUrl, subscriptionData, subscriptionMilestone, familyData, FAMILY_DETAIL_EVIDENCE_PREFIX, FAMILY_DETAIL_COUNTS } from './domain.js';

const CURRENT_PLAN = /(?:\bcurrent (?:plan|membership|subscription)\b|\byour (?:current )?(?:plan|membership|subscription)\b|gói (?:thành viên |đăng ký |thuê bao )?(?:hiện tại|của bạn))/i;
const OFFER = /(?:upgrade|try (?:google|ai)|get (?:google|ai)|subscribe (?:to|now)|start (?:your |a )?(?:free )?trial|nâng cấp|dùng thử ngay|bắt đầu dùng thử|đăng ký ngay|các gói (?:cao|thấp) hơn|higher plans|lower plans)/i;
const PLAN_NAMES = [
  ['google-ai-ultra', /\bGoogle\s*AI\s*Ultra\b/i],
  ['google-ai-pro', /\bGoogle\s*AI\s*Pro\b|\b(?:Google One )?AI Premium\b/i],
  ['google-ai-plus', /\bGoogle\s*AI\s*Plus\b/i],
];
function invitationState(value) {
  const text = value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase()
    .replace(/[a-z0-9.!#$%&'*+\/=?^_`{|}~-]+@[a-z0-9.-]+\.[a-z]{2,63}/gi, '');
  if (/(?:loi moi (?:da )?het han|(?:invitation|invite) (?:has |already )?expired|expired invitation)/.test(text)
    && !/(?:loi moi (?:se|sap) het han|(?:invitation|invite)(?: will)? expires?\b)/.test(text)) return 'expired';
  return /(?:\bpending\b|\binvited\b|\binvitation sent\b|(?:invitation|invite)(?: will)? expires?\b|da moi|dang cho|cho (?:chap nhan|tham gia)|loi moi (?:se|sap) het han|loi moi (?:dang cho|da gui))/.test(text) ? 'pending' : '';
}

function planNames(text) {
  return PLAN_NAMES.filter(([, expression]) => expression.test(text)).map(([id]) => id);
}

function uniqueValue(values) {
  const unique = [...new Set(values)];
  return unique.length === 1 ? unique[0] : null;
}

function readStorageTotal(cards) {
  const totals = [];
  for (const card of cards) {
    if (!/(?:bộ nhớ|dung lượng|\bstorage\b)/i.test(card)) continue;
    const ratio = /(?:^|[^\d.,])\d+(?:[.,]\d+)?\s*(?:KB|MB|GB|TB)\s*(?:\/|out of\b|of\b|trên|trong tổng số)\s*(\d+(?:[.,]\d+)?)\s*(GB|TB)\b/gi;
    const labelled = /(?:total storage|storage limit|tổng dung lượng|tổng bộ nhớ)\s*:?\s*(\d+(?:[.,]\d+)?)\s*(GB|TB)\b/gi;
    for (const expression of [ratio, labelled]) for (const match of card.matchAll(expression)) {
      const total = Number(match[1].replace(',', '.')) * (match[2].toUpperCase() === 'TB' ? 1024 : 1);
      if (total > 0 && total <= 1000000) totals.push(total);
    }
  }
  return uniqueValue(totals);
}

function readSubscription(snapshot) {
  const data = subscriptionData();
  const evidence = [];
  const warnings = [];
  data.storageTotalGb = readStorageTotal(snapshot.storageCards);
  const lines = snapshot.text.split(/\n+/).map(line => cleanText(line, 350)).filter(Boolean);
  const contexts = [];
  for (const card of snapshot.currentPlanCards) if (!OFFER.test(card)) contexts.push(card);
  for (let index = 0; index < lines.length; index++) {
    if (!CURRENT_PLAN.test(lines[index])) continue;
    const block = lines.slice(index, index + 3).join(' · ');
    // Stop at sales copy rather than guessing which plan is current.
    if (!OFFER.test(block)) contexts.push(block);
  }
  for (const section of snapshot.sections) {
    if (CURRENT_PLAN.test(section.heading) && !OFFER.test(section.text)) contexts.push(section.text);
  }
  // A whole card can be one DOM line. Search only a short span after its current-plan label.
  const flattened = snapshot.text.replace(/\s+/g, ' ');
  const adjacent = flattened.match(/(?:Gói hiện tại|Gói của bạn|Your (?:current )?plan|Current plan)\s*[:\-]?\s*(Google\s*AI\s*(?:Pro|Plus|Ultra)|(?:Google One )?AI Premium)(?:\s*\([^)]{0,30}\))?/i);
  if (adjacent) contexts.push(adjacent[0]);
  const namedPlans = contexts.flatMap(planNames);
  const selected = uniqueValue(namedPlans);
  if (selected) {
    data.plan = selected;
    evidence.push(contexts.find(context => planNames(context).includes(selected)));
  } else if (namedPlans.length) {
    warnings.push('Có nhiều tên gói trong vùng gói hiện tại. Không tự chọn một gói.');
  } else {
    const other = contexts.find(context => /(?:Google One|\b(?:100|200)\s*GB\b|\b[125]\s*TB\b)/i.test(context) && !planNames(context).length);
    if (other) { data.plan = 'google-one-other'; evidence.push(other); }
    else warnings.push('Chưa thấy tên gói nằm cạnh nhãn “Gói hiện tại / Your plan”. Tên gói trong quảng cáo nâng cấp không được dùng làm kết quả.');
  }

  const addEvidence = line => { if (line) evidence.push(line); };
  // Status signals must be account-specific, never the existence of a Cancel/Trial button.
  const cancelled = lines.find(line => /(?:your (?:membership|subscription|plan) (?:will not|won't) renew|(?:auto(?:matic)?[ -]?renewal|renewal) (?:is |has been )?(?:off|cancell?ed)|bạn đã hủy (?:gia hạn|gói)|(?:gói|đăng ký).{0,40}không (?:được |tự động )?gia hạn|đã (?:huỷ|hủy) gia hạn)/i.test(line));
  const expired = lines.find(line => /(?:your (?:membership|subscription|plan) (?:has )?(?:expired|ended)|gói (?:thành viên |đăng ký |thuê bao )?(?:của bạn )?đã hết hạn)/i.test(line));
  const trial = lines.find(line => /(?:(?:your )?(?:free )?trial (?:ends|expires)\b|(?:bản |gói )?dùng thử (?:của bạn )?(?:sẽ )?(?:kết thúc|hết hạn))/i.test(line) && !OFFER.test(line));
  const nextPayment = lines.find(line => /(?:next (?:payment|billing date)|renews on|ngày (?:thanh toán|gia hạn) tiếp theo|(?:thanh toán|gia hạn) (?:tiếp theo )?vào)/i.test(line) && !OFFER.test(line));
  const active = lines.find(line => /(?:your (?:membership|subscription|plan) is active|(?:gói|đăng ký) (?:của bạn )?đang (?:hoạt động|có hiệu lực))/i.test(line));
  const noPlan = lines.find(line => /(?:you (?:do not|don't) have (?:an? )?(?:active )?(?:Google One|Google AI) (?:membership|subscription|plan)|bạn (?:chưa|không) (?:có|đăng ký) gói (?:thành viên )?(?:Google One|Google AI))/i.test(line));
  if (expired) { data.status = 'expired'; addEvidence(expired); }
  else if (cancelled) { data.status = 'cancelled-renewal'; addEvidence(cancelled); }
  else if (trial) { data.status = 'trial'; addEvidence(trial); }
  else if (nextPayment || active) { data.status = 'active'; addEvidence(nextPayment || active); }
  if (noPlan && data.plan === 'unknown' && data.status === 'unknown') {
    data.plan = 'none'; data.status = 'none'; data.noPlanReason = 'explicit-no-plan'; addEvidence(noPlan);
  } else if (noPlan) warnings.push('Trang có cả dấu hiệu có gói và không có gói. Cần kiểm tra lại trước khi lưu.');

  // Keep Google One labels verbatim. Never borrow the date of a different
  // subscription, offer or invitation advertised elsewhere on the page.
  if (!['none', 'unknown'].includes(data.plan)) {
    const start = lines.findIndex(line => CURRENT_PLAN.test(line) || (planNames(line).includes(data.plan) && !OFFER.test(line)));
    const planLines = [];
    for (const line of lines.slice(Math.max(start, 0), Math.max(start, 0) + 12)) {
      if (OFFER.test(line) || /YouTube|lời mời|invitation|ưu đãi/i.test(line) || planNames(line).some(plan => plan !== data.plan)) break;
      planLines.push(line);
    }
    const milestone = subscriptionMilestone(planLines.join('\n'));
    if (milestone) { data.dateLabel = milestone.label; addEvidence(milestone.label); }
  }
  const shared = lines.find(line => /(?:your (?:membership|plan|benefits) (?:is |are )?shared (?:by|with you)|shared (?:by|from) (?:your )?family|(?:gói|quyền lợi).{0,60}được chia sẻ (?:bởi|từ)|bạn đang (?:sử dụng|dùng) gói.{0,40}(?:gia đình|được chia sẻ))/i.test(line) && !OFFER.test(line));
  const personal = lines.find(line => /(?:you(?:'re| are) the (?:Google One )?plan manager|bạn là người quản lý gói)/i.test(line));
  if (data.plan !== 'none') {
    if (shared && !personal) { data.source = 'family'; addEvidence(shared); }
    if (personal && !shared) { data.source = 'personal'; addEvidence(personal); }
  }
  const freeLanding = /(?:bộ nhớ và nhiều lợi ích khác khi sử dụng google one|storage and (?:more|other) benefits with google one|more storage and benefits with google one)/i.test(flattened);
  const freeLayout = data.storageTotalGb === 15 && freeLanding && snapshot.subscriptionUi.upgradeAvailable;
  const currentPlanPresent = snapshot.subscriptionUi.currentPlanPresent || CURRENT_PLAN.test(snapshot.text) || snapshot.currentPlanCards.length > 0;
  const paidSignal = currentPlanPresent || snapshot.subscriptionUi.manageMembershipAvailable || Boolean(trial || nextPayment || active || cancelled || shared || personal);
  if (freeLayout && paidSignal) {
    warnings.push('Trang có cả hạn mức 15 GB và dấu hiệu gói hiện tại / chia sẻ. Chưa kết luận không có gói; giữ kết quả cũ cho tới khi đọc rõ.');
    return { data: subscriptionData({ storageTotalGb: data.storageTotalGb }), evidence, warnings };
  }
  if (freeLayout && !paidSignal && snapshot.identityVerified && snapshot.readyState === 'complete' && !snapshot.truncated) {
    data.plan = 'none'; data.status = 'none'; data.source = 'unknown'; data.dateLabel = '';
    data.noPlanReason = 'free-15gb-layout';
    evidence.push('Google One: tổng hạn mức tài khoản 15 GB; giao diện nâng cấp, không có thẻ Gói hiện tại / Quản lý gói.',
      snapshot.storageCards.find(card => /15\s*GB/i.test(card)));
    warnings.splice(0, warnings.length);
  }
  return { data, evidence, warnings };
}

function rosterMember(row, identityEmail) {
  const status = invitationState(row.text) || 'active';
  const managerLabel = /(?:family manager|người quản lý gia đình)$/i;
  const memberLabel = /(?:family member|\bmember|thành viên)$/i;
  let role = 'unknown';
  if (status === 'active') {
    if (['manager', 'member'].includes(row.role)) role = row.role;
    else if (managerLabel.test(row.text)) role = 'manager';
    else if (memberLabel.test(row.text)) role = 'member';
  }
  const address = /[^\s<>()\[\],;:]+@[^\s<>()\[\],;:]+/g;
  const tokens = row.text.match(address) || [];
  const beforeRole = row.text.replace(managerLabel, '').replace(memberLabel, '');
  const rawName = row.name || (status === 'active' ? beforeRole : '');
  const name = cleanText(rawName.replace(address, '').replace(/\((?:you|bạn)?\)/gi, '').replace(/\s+/g, ' '), 120);
  let email = '';
  // A verified detail page may supply an address when the role card has none.
  // Conflicting, masked, or malformed card text must never become a target.
  if (!row.ambiguous && tokens.length <= 1 && row.text.split('@').length === tokens.length + 1) {
    try {
      const shown = tokens.length ? normalizeEmail(tokens[0]) : '';
      const detail = row.email ? normalizeEmail(row.email) : '';
      const self = row.current && status === 'active' ? identityEmail : '';
      const candidates = new Set([shown, detail, self].filter(Boolean));
      if (candidates.size === 1) email = [...candidates][0];
    } catch { /* Keep the visible card, without assigning an address. */ }
  }
  return { email, name, role, status, detailStatus: row.detailStatus };
}

function readFamily(snapshot) {
  const data = familyData();
  const evidence = [];
  const warnings = [];
  const lines = snapshot.text.split(/\n+/).map(line => cleanText(line, 350)).filter(Boolean);
  const noGroup = lines.find(line => /(?:you(?:'re| are) not (?:in|part of) a family (?:group)?|you (?:do not|don't) (?:have|belong to) a family|bạn (?:chưa|không) (?:có|tham gia|thuộc) (?:một )?nhóm gia đình)/i.test(line));
  const manager = lines.find(line => /(?:you(?:'re| are) the family manager|bạn là người quản lý gia đình)/i.test(line));
  const groupSignal = lines.find(line => /^(?:your family(?: group)?|nhóm gia đình của bạn|gia đình của bạn)\s*[:(]?\s*\d?\s*\)?$/i.test(line));
  const member = lines.find(line => /(?:you(?:'re| are) a (?:family (?:group )?)?member|bạn là thành viên (?:của |trong )?(?:nhóm )?gia đình)/i.test(line));
  // Prefer an explicit total; also support the full card-list layout with one manager.
  const totals = [];
  for (const line of lines) {
    const match = line.match(/(?:family (?:group )?members|thành viên (?:trong nhóm )?gia đình)\s*[:(]?\s*([1-6])(?:\s*\/\s*6)?\s*\)?\s*\(?\s*(?:including (?:you|the (?:family )?manager)|(?:bao )?gồm (?:bạn|người quản lý))/i)
      || line.match(/([1-6])\s*(?:family members|thành viên gia đình)\s*\(?\s*(?:including (?:you|the (?:family )?manager)|(?:bao )?gồm (?:bạn|người quản lý))/i);
    if (match) { totals.push(Number(match[1])); evidence.push(line); }
  }
  const rows = snapshot.familyRows.map(row => row.text).filter(Boolean);
  const flattened = snapshot.text.normalize('NFC').replace(/\s+/g, ' ');
  const titleIsFamily = /(?:gia đình của bạn trên google|your family on google|your family group)/i.test(flattened);
  const introduction = /(?:đưa cả gia đình của bạn lên google|bring your family (?:together on|to) google)/i.test(flattened);
  const introductionCapacity = /(?:tối đa 6 người có thể tham gia (?:một )?nhóm gia đình|up to 6 people can (?:join|be in) a family group)/i.test(flattened);
  const startIntroduction = /(?:bạn có thể tạo một nhóm gia đình gồm tối đa 6 người|you can create a family group (?:of|with) up to 6 people)/i.test(flattened);
  const setupLayout = introduction && introductionCapacity && snapshot.familyUi.setupAvailable;
  const startLayout = startIntroduction && snapshot.familyUi.startAvailable;
  // A setup button or a six-person capacity alone proves nothing. This is the
  // signed-in Family introduction, not a member list or a Google One upsell.
  if (titleIsFamily && (setupLayout || startLayout)) {
    const conflict = rows.length || manager || member || totals.length || snapshot.familyCurrentRole !== 'unknown'
      || snapshot.familyUi.groupManagementAvailable || snapshot.familyUi.rowsIncomplete || invitationState(snapshot.text);
    if (conflict) {
      warnings.push('Trang giới thiệu thiết lập Family đồng thời có dấu hiệu thành viên / lời mời / quản lý nhóm. Thông tin mâu thuẫn, chưa kết luận có hay không có nhóm.');
    } else if (snapshot.identityVerified && snapshot.readyState === 'complete' && !snapshot.truncated && !snapshot.familyUi.loading
      && !/(?:show more|view more|xem thêm|hiển thị thêm|load more)/i.test(snapshot.text)) {
      data.status = 'none'; data.count = 0; data.pendingCount = 0;
      evidence.push(startLayout
        ? 'Google Family: “Bạn có thể tạo một Nhóm gia đình gồm tối đa 6 người”, có nút “Bắt đầu / Get started”, không có thẻ thành viên hoặc lời mời.'
        : 'Google Family: trang giới thiệu đưa cả gia đình lên Google, có nút “Thiết lập Nhóm gia đình / Set up family group”, không có thẻ thành viên hoặc lời mời.',
        'Giới hạn tối đa 6 người trong nội dung giới thiệu là sức chứa, không phải số người đã tham gia.');
    } else {
      warnings.push('Đã thấy trang giới thiệu thiết lập Family nhưng chưa xác nhận email / trang tải xong / nội dung đầy đủ. Chưa kết luận không có nhóm.');
    }
    return { data, evidence, warnings };
  }
  const diagnostics = snapshot.familyRoleDiagnostics;
  const roleReasons = {
    'identity-email-missing': 'chưa xác nhận email tài khoản Google',
    'role-rows-missing': 'chưa tách được thẻ có vai trò',
    'multiple-matching-rows': 'nhiều thẻ khớp tài khoản, không tự chọn',
    'identity-name-ambiguous': 'nút tài khoản có nhiều tên khác nhau',
    'identity-name-missing': 'đã đọc email nhưng chưa đọc được tên từ nút tài khoản Google',
    'name-not-matched': 'tên tài khoản không khớp duy nhất thẻ Family',
    'matched-email': 'thẻ khớp email tài khoản', 'matched-self': 'thẻ có dấu Bạn/You', 'matched-name': 'thẻ khớp tên tài khoản',
    'matched-name-order': 'thẻ khớp duy nhất toàn bộ tên sau khi đổi thứ tự họ/tên',
    'matched-name-order-with-separator': 'thẻ khớp duy nhất toàn bộ tên sau khi đổi thứ tự khối tên, giữ nguyên dấu phân cách',
  };
  if (diagnostics && roleReasons[diagnostics.reason]) {
    evidence.push(`Bộ đọc Family v${diagnostics.readerVersion}: ${roleReasons[diagnostics.reason]}.`);
    evidence.push(`Tên tài khoản Google: ${diagnostics.accountName || '(không đọc được)'}; tên trên thẻ quản lý: ${diagnostics.managerName || '(không đọc được hoặc không duy nhất)'}.`);
  }
  const activeRole = /(?:family manager|family member|\bmember\b|người quản lý gia đình|thành viên)/i;
  const activeRows = rows.filter(row => !invitationState(row) && !/lời mời|invitation|\binvite\b/i.test(row) && activeRole.test(row));
  const pendingRows = rows.filter(row => invitationState(row) === 'pending');
  const expiredRows = rows.filter(row => invitationState(row) === 'expired');
  const managerRow = activeRows.find(row => /(?:family manager|người quản lý gia đình)/i.test(row));
  const selfManager = managerRow && /(?:\(you\)|\(bạn\)|\byou are\b|bạn là)/i.test(managerRow);
  // Lists are evidence, not an authoritative total: collapsed/virtualized rows may be missing.
  if (rows.length) {
    warnings.push(`Nhìn thấy ${activeRows.length} dòng thành viên và ${pendingRows.length} dòng lời mời. Chưa dùng làm tổng vì danh sách có thể chưa hiển thị đủ.`);
  }
  const completeRows = rows.length >= 1 && rows.length <= 12 && managerRow
    && activeRows.filter(row => /(?:family manager|người quản lý gia đình)/i.test(row)).length === 1
    && activeRows.length + pendingRows.length <= 6 && pendingRows.length <= 5
    && activeRows.length + pendingRows.length + expiredRows.length === rows.length
    && !/(?:show more|view more|xem thêm|hiển thị thêm|load more)/i.test(snapshot.text)
    && !snapshot.truncated && snapshot.readyState !== 'loading' && snapshot.readyState !== 'interactive'
    && snapshot.familyRowsComplete !== false;
  // An actual invitation status without a collected card is a missing reading.
  // Generic invitation wording is not: “Gửi lời mời (còn 1 lời mời)” describes
  // an action/remaining capacity, not an invitation already sent to someone.
  // Unknown card states are still rejected by completeRows above.
  const uncollectedInvitation = lines.some(line => invitationState(line) && ![...pendingRows, ...expiredRows].some(row => row.includes(line) || line.includes(row)));
  if (titleIsFamily && completeRows) {
    totals.push(activeRows.length);
    if (!uncollectedInvitation) data.pendingCount = pendingRows.length;
    evidence.push(`Danh sách thẻ Family: ${activeRows.length} người đã tham gia, ${data.pendingCount === null ? 'chưa xác nhận đủ lời mời' : `${pendingRows.length} lời mời chờ`}.`);
    // Keep invitation evidence ahead of member rows so the six-line storage
    // limit cannot discard the very card that explains a pending count.
    evidence.push(...pendingRows, ...expiredRows, ...activeRows);
    warnings.splice(0, warnings.length);
  }
  if (uncollectedInvitation) warnings.push('Có nội dung lời mời nhưng chưa thu thập đủ thẻ tương ứng. Chưa xác định số lời mời chờ, không mặc định 0.');
  if (expiredRows.length) warnings.push(`Google hiển thị ${expiredRows.length} lời mời đã hết hạn; không tính là lời mời đang chờ.`);
  if (manager || member || managerRow || totals.length) {
    data.status = 'member';
    data.role = manager || selfManager ? 'manager' : member ? 'member' : 'unknown';
    data.count = uniqueValue(totals);
    const currentRole = snapshot.identityVerified ? snapshot.familyCurrentRole : 'unknown';
    if (currentRole !== 'unknown') {
      if (data.role !== 'unknown' && data.role !== currentRole) {
        data.role = 'unknown'; warnings.push('Vai trò trên thẻ tài khoản và nội dung trang không khớp. Chưa kết luận vai trò Family.');
      } else {
        data.role = currentRole;
        evidence.unshift(`Thẻ Family khớp tài khoản Google đang kiểm tra: ${currentRole === 'manager' ? 'Người quản lý gia đình' : 'Thành viên'}.`);
      }
    }
    evidence.push(manager || member || groupSignal || managerRow);
    if (!data.count) warnings.push('Chưa đọc được tổng số người có xác nhận bao gồm người quản lý. Hãy xem đầy đủ danh sách rồi điền số người nếu cần.');
  }
  if (noGroup && data.status === 'unknown' && snapshot.identityVerified && !rows.length && !uncollectedInvitation
    && snapshot.familyCurrentRole === 'unknown' && !snapshot.familyUi.groupManagementAvailable && !snapshot.familyUi.loading
    && !snapshot.familyUi.rowsIncomplete && !snapshot.truncated && (!snapshot.readyState || snapshot.readyState === 'complete')
    && !/(?:show more|view more|xem thêm|hiển thị thêm|load more)/i.test(snapshot.text)) {
    data.status = 'none'; data.count = 0; data.pendingCount = 0; evidence.push(noGroup);
  } else if (noGroup) {
    warnings.push('Có thông tin mâu thuẫn về nhóm gia đình. Chưa tự kết luận.');
    return { data: familyData(), evidence: [noGroup], warnings };
  }
  if (data.status === 'unknown') warnings.push('Chưa thấy bằng chứng rõ về nhóm gia đình. Nút “Tạo nhóm” không đủ để kết luận bạn chưa có nhóm.');
  if (data.status === 'member' && snapshot.identityVerified && titleIsFamily && rows.length) {
    const members = snapshot.familyRows.map(row => rosterMember(row, snapshot.identityEmail));
    const complete = Boolean(completeRows && !uncollectedInvitation && !snapshot.familyUi.loading
      && !snapshot.familyUi.rowsIncomplete && snapshot.familyRowsComplete === true && snapshot.readyState === 'complete'
      && data.role !== 'unknown' && members.some(person => person.status === 'active'
        && person.role === data.role && person.email === snapshot.identityEmail));
    data.roster = familyData({ ...data, roster: { members, complete } }).roster;
    if (data.role === 'manager' && members.some(person => person.role === 'manager' && person.email === snapshot.identityEmail)) {
      // Existing hubs preserve evidence even when they cannot yet persist the per-card status.
      const counts = Object.entries(FAMILY_DETAIL_COUNTS).flatMap(([status, label]) => {
        const count = data.roster.members.filter(person => person.detailStatus === status).length;
        return count ? [`${count} ${label}`] : [];
      });
      if (counts.length) evidence.unshift(FAMILY_DETAIL_EVIDENCE_PREFIX + counts.join(' · '));
    }
  }
  return { data, evidence, warnings };
}

export function analyzeSnapshot(raw) {
  if (!raw || typeof raw !== 'object' || !pageKind(raw.url)) throw new Error('Chỉ đọc trang Google One hoặc trang chi tiết Family được hỗ trợ.');
  const kind = pageKind(raw.url);
  const snapshot = {
    text: cleanText(raw.text, 28000),
    sections: Array.isArray(raw.sections) ? raw.sections.slice(0, 30).map(section => ({ heading: cleanText(section.heading, 160), text: cleanText(section.text, 1800) })) : [],
    currentPlanCards: Array.isArray(raw.currentPlanCards) ? raw.currentPlanCards.slice(0, 3).map(text => cleanText(text, 1800)) : [],
    storageCards: Array.isArray(raw.storageCards) ? raw.storageCards.slice(0, 6).map(text => cleanText(text, 800)) : [],
    subscriptionUi: {
      currentPlanPresent: raw.subscriptionUi?.currentPlanPresent === true,
      upgradeAvailable: raw.subscriptionUi?.upgradeAvailable === true,
      manageMembershipAvailable: raw.subscriptionUi?.manageMembershipAvailable === true,
    },
    readyState: raw.readyState,
    truncated: raw.truncated === true,
    familyRows: Array.isArray(raw.familyRows) ? raw.familyRows.slice(0, 12).map(row => ({
      text: cleanText(row.text, 450), name: cleanText(row.name, 220), role: row.role,
      current: row.current === true, ambiguous: row.ambiguous === true, email: row.email, detailStatus: row.detailStatus,
    })) : [],
    familyRowsComplete: typeof raw.familyRowsComplete === 'boolean' ? raw.familyRowsComplete : undefined,
    familyUi: {
      setupAvailable: raw.familyUi?.setupAvailable === true,
      startAvailable: raw.familyUi?.startAvailable === true,
      groupManagementAvailable: raw.familyUi?.groupManagementAvailable === true,
      rowsIncomplete: raw.familyUi?.rowsIncomplete === true || raw.familyRows?.length > 12,
      loading: raw.familyUi?.loading === true,
    },
    familyCurrentRole: ['manager', 'member'].includes(raw.familyCurrentRole) ? raw.familyCurrentRole : raw.familyManagerIsCurrent === true ? 'manager' : 'unknown',
    familyRoleDiagnostics: raw.familyRoleDiagnostics && {
      readerVersion: cleanText(raw.familyRoleDiagnostics.readerVersion, 20), reason: cleanText(raw.familyRoleDiagnostics.reason, 40),
      accountName: cleanText(raw.familyRoleDiagnostics.accountName, 80), managerName: cleanText(raw.familyRoleDiagnostics.managerName, 80),
    },
  };
  let detectedEmail = null;
  if (raw.identity?.email && !raw.identity.ambiguous) {
    try { detectedEmail = normalizeEmail(raw.identity.email); } catch { /* Require manual identity confirmation. */ }
  }
  snapshot.identityVerified = Boolean(detectedEmail);
  snapshot.identityEmail = detectedEmail;
  const result = kind === 'subscription' ? readSubscription(snapshot) : readFamily(snapshot);
  if (!detectedEmail) result.warnings.unshift('Chưa xác nhận được email đang mở từ nút Tài khoản Google. Không tự gán dữ liệu theo URL; cần mở đúng tài khoản rồi thử lại.');
  if (raw.truncated) result.warnings.push('Trang dài, chỉ phân tích phần đầu. Hãy mở trang chi tiết liên quan nếu thông tin còn thiếu.');
  return {
    id: crypto.randomUUID(), kind, detectedEmail, pageUrl: safePageUrl(raw.url),
    capturedAt: new Date().toISOString(),
    data: result.data,
    evidence: [...new Set(result.evidence.filter(Boolean).map(text => cleanText(text, 220)))].slice(0, 6),
    warnings: result.warnings,
  };
}
