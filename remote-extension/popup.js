import { call } from './api.js';

const $ = id => document.getElementById(id);
let data, draft, busy = false, watching = null;
const owner = () => data?.owners.find(o => o.id === $('owner').value);
const status = (text, ok = false) => { $('status').textContent = text; $('status').classList.toggle('ok', ok); };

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
  const o = owner();
  $('info').textContent = !o ? 'Chưa có chủ nhóm. Đồng bộ lại Family trên trung tâm.'
    : [o.profile, o.issue, o.free === null ? 'Chưa rõ số chỗ' : o.free <= 0 ? 'Đã đủ 6/6 người và lời mời' : 'Còn ' + o.free + ' chỗ'].filter(Boolean).join(' · ');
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
  $('jobs').replaceChildren(...data.jobs.map(j => row((j.kind === 'remove' ? 'Gỡ · ' : 'Mời · ') + j.member, j.owner + ' · ' + j.message)));
  if (!data.jobs.length) $('jobs').textContent = 'Chưa có yêu cầu.';
}

async function load() {
  try {
    const selected = $('owner').value;
    data = await call('/remote/state');
    $('owner').replaceChildren(...data.owners.map(o => {
      const option = document.createElement('option');
      option.value = o.id; option.textContent = o.email + (o.profile ? ' · ' + o.profile : '');
      return option;
    }));
    if (data.owners.some(o => o.id === selected)) $('owner').value = selected;
    $('main').hidden = false;
    status('Đã kết nối trung tâm.', true);
    render();
  } catch (error) { status(error.message); }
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

async function watch(jobId) {
  watching = jobId;
  while (watching === jobId) {
    await new Promise(resolve => setTimeout(resolve, 3000));
    try {
      const job = await call('/remote/job?id=' + encodeURIComponent(jobId));
      status(job.message || job.status, job.finished && job.status === 'done');
      if (job.finished) { watching = null; await load(); }
    } catch { /* Keep the last status; the popup may be closing. */ }
  }
}

$('send').addEventListener('click', async () => {
  if (!draft || busy) return;
  busy = true; $('confirm').close(); render();
  try {
    const body = draft.kind === 'remove'
      ? { id: draft.member.id, memberEmail: draft.member.memberEmail, managerEmail: draft.member.managerEmail, connectorId: draft.member.connectorId,
        previousExpiresAt: draft.member.previousExpiresAt, lastSeenAt: draft.member.lastSeenAt, confirm: true }
      : { id: draft.owner.id, memberEmail: draft.email, confirm: true };
    const { jobId } = await call(draft.kind === 'remove' ? '/remote/remove-now' : '/remote/invite', { method: 'POST', body });
    status('Đã gửi yêu cầu. Đang chờ profile trên máy chủ thực hiện…', true);
    if (draft.kind === 'invite') $('email').value = '';
    await load();
    watch(jobId);
  } catch (error) { status(error.message); }
  finally { busy = false; draft = null; if (data) render(); }
});
$('back').addEventListener('click', () => { draft = null; $('confirm').close(); });
$('invite').addEventListener('click', () => {
  const o = owner();
  const email = $('email').value.trim().toLowerCase();
  if (!o || !$('email').checkValidity() || !email) { status('Nhập email người nhận hợp lệ.'); return; }
  review({ kind: 'invite', email, owner: o });
});
$('owner').addEventListener('change', render);
$('refresh').addEventListener('click', load);
$('settings').addEventListener('click', () => chrome.runtime.openOptionsPage());
load();
