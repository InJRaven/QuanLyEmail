const $=id=>document.getElementById(id);
const main=document.querySelector('main'), dialog=document.querySelector('dialog');
let data, draft, busy=false, loading=false;
const owner=()=>data?.owners.find(o=>o.id===$('owner').value);
const message=text=>{$('status').textContent=text;};
const code=location.hash.slice(1);
if(code) history.replaceState(null,'','/');
async function request(url,body) {
  const r=await fetch(url,body?{method:'POST',headers:{'Content-Type':'application/json','X-Phone-CSRF':data?.csrf||''},body:JSON.stringify(body)}:{});
  const result=await r.json();
  if(!r.ok) throw Error(result.error||'Không kết nối được.');
  return result;
}
function item(text,detail='') {
  const el=document.createElement('div');
  el.className='row';
  const name=document.createElement('span');
  name.textContent=text;
  if(detail){
    const tag=document.createElement('small');tag.textContent=detail;name.append(tag);
  }
  el.append(name);return el;
}
function render() {
  const o=owner();
  $('info').textContent=!o?'Chưa có chủ nhóm. Đồng bộ lại Family trên PC.':
    [o.issue,o.free===null?'Chưa rõ số chỗ':o.free===0?'Đã đủ 6/6 người và lời mời':'Còn '+o.free+' chỗ',
      !o.invite&&!o.issue&&o.free>0?'Cần tải lại tiện ích 2.8.0':''].filter(Boolean).join(' · ');
  $('invite').disabled=!o?.invite;
  $('members').replaceChildren();
  for(const m of o?.members||[]){
    const row=item(m.memberEmail,m.previousExpiresAt?'Lịch gỡ '+new Date(m.previousExpiresAt).toLocaleString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh'}):'');
    const btn=document.createElement('button');
    btn.textContent='Gỡ ngay';btn.disabled=!m.canRemove;btn.onclick=()=>review(m);
    row.append(btn);$('members').append(row);
  }
  if(!o?.members.length)$('members').textContent='Chưa có thành viên xác minh trên profile này.';
  $('jobs').replaceChildren(...data.jobs.map(j=>item((j.remove?'Gỡ · ':'Mời · ')+j.member,j.owner+' · '+j.message)));
  if(!data.jobs.length)$('jobs').textContent='Chưa có yêu cầu.';
}
async function refresh() {
  if(loading||busy||dialog.open)return;
  loading=true;
  try {
    const next=await request('/state');
    if(dialog.open||busy)return;
    const prev=$('owner').value;
    data=next;
    $('owner').replaceChildren(...data.owners.map(o=>new Option(o.email+' · '+o.profile,o.id)));
    if(prev&&data.owners.some(o=>o.id===prev))$('owner').value=prev;
    else if(prev)$('owner').value='';
    main.hidden=$('logout').hidden=false;
    message('Đã kết nối · '+new Date().toLocaleTimeString('vi-VN'));
    render();
  }catch(e){main.hidden=true;message(e.message);}
  finally{loading=false;}
}
function review(m) {
  const o=owner();
  if(!o||busy||main.hidden)return;
  const email=m?.memberEmail||$('email').value.trim().toLowerCase();
  if(!m&&(!email||!$('email').reportValidity()||email.length>254))return message('Kiểm tra lại email người nhận.');
  if(!m&&(email===o.email||o.members.some(row=>row.memberEmail===email)))return message('Email này đã có trong nhóm.');
  draft={url:m?'/remove-now':'/invite',body:m?{...m,confirm:true}:{id:o.id,memberEmail:email,confirm:true}};
  $('title').textContent=m?'Gỡ ngay khỏi Family?':'Gửi lời mời?';
  $('detail').textContent=email+' · Nhóm của '+o.email+' · '+o.profile+'. '+(m?'Thành viên sẽ mất quyền lợi được nhóm chia sẻ.':'Người nhận sẽ được mời vào nhóm này.');
  $('send').textContent=m?'Xác nhận gỡ ngay':'Xác nhận gửi';
  dialog.showModal();
}
$('owner').onchange=()=>{$('email').value='';render();};
$('email').required=true;
$('invite').onclick=()=>review();
$('refresh').onclick=refresh;
$('back').onclick=()=>dialog.close();
dialog.oncancel=e=>{if(busy)e.preventDefault();};
$('send').onclick=async()=>{
  if(!draft||busy||!dialog.open)return;
  busy=$('send').disabled=$('back').disabled=true;
  try {
    await request(draft.url,draft.body);
    $('email').value='';
    message('Đã xếp lệnh. Theo dõi kết quả ở cuối trang.');
  }catch(e){alert(e.message+' Kiểm tra kết quả trước khi thử lại.');}
  finally{draft=null;busy=$('send').disabled=$('back').disabled=false;dialog.close();}
};
$('logout').onclick=async()=>{await request('/logout',{});location.reload();};
(async()=>{
  if(code){try{await request('/pair',{code});}catch(e){message(e.message);return;}}
  await refresh();
  setInterval(()=>{if(!document.hidden&&data)refresh();},6000);
})();
