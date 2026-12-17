import { call } from './api.js';

// Side panel controller. The last view and the jobs being watched live in
// chrome.storage.session (memory only), so reopening the panel shows data at
// once and keeps following a request; the center is re-read every 10 seconds.
const REFRESH_MS = 10_000;
const $ = id => document.getElementById(id);
let data = null, draft = null, busy = false, loading = false;
const owner = () => data?.owners.find(o => o.id === $('owner').value);
const status = (text, ok = false) => { $('status').textContent = text; $('status').classList.toggle('ok', ok); };
const session = chrome.storage.session;

function row(text, detail = '') {
  const el = document.createElement('div');
  el.className = 'row';
  const name = document.createElement('span');
  name.textContent = text;
  if (detail) { const tag = document.createElement('small'); tag.textContent = detail; name.append(tag); }
  el.append(name);
  return el;
}

function render() {
  if (!data) return;
  const selected = $('owner').value;
  $('owner').replaceChildren(...data.owners.map(o => {
    const option = document.createElement('option');
    option.value = o.id; option.textContent = o.email + (o.profile ? ' · ' + o.profile : '');
    return option;
  }));
  if (data.owners.some(o => o.id === selected)) $('owner').value = selected;
  const o = owner();
  $('main').hidden = false;
  $('info').textContent = !o ? 'Chưa có chủ nhóm. Đồng bộ lại Family trên trung tâm.'
    : [o.profile, o.online ? '' : 'Profile đang tắt, trung tâm sẽ tự mở khi gửi lệnh', o.free === null ? 'Chưa rõ số chỗ' : o.free <= 0 ? 'Đã đủ 6/6 người và lời mời' : 'Còn ' + o.free + ' chỗ'].filter(Boolean).join(' · ');
  $('issue').textContent = o?.issue ? '⚠ ' + o.issue : '';
  $('invite').disabled = busy || !o?.canInvite;
  $('members').replaceChildren();
  for (const m of o?.members || []) {
    const line = row(m.memberEmail, m.previousExpiresAt ? 'Lịch gỡ ' + new Date(m.previousExpiresAt).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' }) : '');
    const button = document.createElement('button');
    button.textContent = 'Gỡ ngay';
    button.disabled = busy || !m.canRemove;
    button.addEventListener('click', () => review({ kind: 'remove', member: m, owner: o }));
    line.append(button);
    $('members').append(line);
  }
  if (!o?.members.length) $('members').textContent = 'Chưa có thành viên đã xác minh trong nhóm này.';
  $('jobs').replaceChildren(...data.jobs.map(j => row((j.kind === 'remove' ? 'Gỡ · ' : j.kind === 'invite' ? 'Mời · ' : '') + j.member, j.owner + ' · ' + j.message)));
  if (!data.jobs.length) $('jobs').textContent = 'Chưa có yêu cầu.';
}

async function load() {
  if (loading) return;
  loading = true;
  try {
    data = await call('/remote/state');
    await session.set({ view: data, viewAt: Date.now() });
    if (!busy) status('Đã kết nối trung tâm · cập nhật ' + new Date().toLocaleTimeString('vi-VN'), true);
    render();
    await follow();
  } catch (error) { status(error.message); }
  finally { loading = false; }
}

// Report watched jobs once they finish, even after the panel was closed and reopened.
async function follow() {
  const { watching = [] } = await session.get('watching');
  if (!watching.length) return;
  const left = [];
  for (const id of watching) {
    try {
      const job = await call('/remote/job?id=' + encodeURIComponent(id));
      if (job.finished) status((job.status === 'done' ? '✅ ' : '⚠ ') + (job.message || job.status), job.status === 'done');
      else { left.push(id); if (job.message) status('Đang xử lý: ' + job.message, true); }
    } catch { left.push(id); }
  }
  await session.set({ watching: left });
}

function review(next) {
  draft = next;
  const remove = next.kind === 'remove';
  $('title').textContent = remove ? 'Gỡ thành viên ngay?' : 'Gửi lời mời?';
  $('detail').textContent = remove
    ? `Gỡ ${next.member.memberEmail} khỏi nhóm của ${next.owner.email}. Thành viên mất quyền lợi chia sẻ của nhóm.`
    : `Mời ${next.email} vào nhóm của ${next.owner.email}. Người nhận vẫn phải tự chấp nhận.`;
  $('confirm').showModal();
}

$('send').addEventListener('click', async () => {
  if (!draft || busy) return;
  busy = true; $('confirm').close(); render();
  const current = draft;
  try {
    const body = current.kind === 'remove'
      ? { id: current.member.id, memberEmail: current.member.memberEmail, managerEmail: current.member.managerEmail, connectorId: current.member.connectorId,
        previousExpiresAt: current.member.previousExpiresAt, lastSeenAt: current.member.lastSeenAt, confirm: true }
      : { id: current.owner.id, memberEmail: current.email, confirm: true };
    const { jobId } = await call(current.kind === 'remove' ? '/remote/remove-now' : '/remote/invite', { method: 'POST', body });
    const { watching = [] } = await session.get('watching');
    await session.set({ watching: [...watching, jobId].slice(-5) });
    status('Đã gửi yêu cầu. Đang chờ profile trên máy chủ thực hiện…', true);
    if (current.kind === 'invite') $('email').value = '';
  } catch (error) { status('Không gửi được: ' + error.message); }
  finally { busy = false; draft = null; await load(); }
});
$('back').addEventListener('click', () => { draft = null; $('confirm').close(); });
$('invite').addEventListener('click', () => {
  const o = owner();
  const email = $('email').value.trim().toLowerCase();
  if (!o || !$('email').checkValidity() || !email) { status('Nhập email người nhận hợp lệ.'); return; }
  review({ kind: 'invite', email, owner: o });
});
$('owner').addEventListener('change', async () => { render(); await session.set({ owner: $('owner').value }); });
$('refresh').addEventListener('click', load);
$('settings').addEventListener('click', () => chrome.runtime.openOptionsPage());

// Show the cached view immediately, then refresh and keep refreshing while visible.
session.get(['view', 'viewAt', 'owner']).then(cached => {
  if (cached.view) {
    data = cached.view;
    render();
    if (cached.owner && data.owners.some(o => o.id === cached.owner)) { $('owner').value = cached.owner; render(); }
    status('Dữ liệu lúc ' + new Date(cached.viewAt).toLocaleTimeString('vi-VN') + ' · đang cập nhật…');
  }
  load();
});
setInterval(() => { if (document.visibilityState === 'visible' && !busy) load(); }, REFRESH_MS);
