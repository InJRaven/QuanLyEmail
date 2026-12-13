import { createRequire } from 'node:module';
import { readFile, writeFile } from 'node:fs/promises';
import { randomBytes, timingSafeEqual, createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { connect } from 'node:net';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const dir = path.join(process.env.LOCALAPPDATA, 'GmailCenterMobile');
const load = createRequire(path.join(dir, 'package.json'));
const {Server, utils} = load('ssh2');
const QR = load('qrcode');
const local = '127.0.0.1';
const token = () => randomBytes(32).toString('base64url');
const same = (a,b) => typeof a === 'string' && !!b && Buffer.byteLength(a) === Buffer.byteLength(b) && timingSafeEqual(Buffer.from(a),Buffer.from(b));
const listen = (server,port,ip) => new Promise((resolve,reject) => {
  server.once('error',reject);
  server.listen(port,ip,()=>{ server.removeListener('error',reject); resolve(); });
});
async function keyFile() {
  const file = path.join(dir,'host_ed25519');
  try { return await readFile(file,'utf8'); }
  catch (e) { if (e.code !== 'ENOENT') throw e; }
  const key = utils.generateKeyPairSync('ed25519').private;
  await writeFile(file,key,{mode:0o600,flag:'wx'});
  return key;
}

async function tailnet() {
  const exe = path.join(process.env.ProgramFiles,'Tailscale','tailscale.exe');
  const {stdout} = await promisify(execFile)(exe,['status','--json'],{windowsHide:true,timeout:5000,maxBuffer:4194304});
  const status = JSON.parse(stdout);
  const ip = status.Self?.TailscaleIPs?.find(x=>/^100\.\d+\.\d+\.\d+$/.test(x));
  if (!ip || status.BackendState !== 'Running' || !status.Self.UserID) throw new Error('Hãy bật Tailscale trên máy này.');
  const peers = new Map([[ip, status.Self.ID]]);
  for (const peer of Object.values(status.Peer || {})) {
    if (peer.UserID !== status.Self.UserID || !peer.ID || peer.Expired) continue;
    for (const address of peer.TailscaleIPs || []) peers.set(address,peer.ID);
  }
  return {ip,peers};
}

async function body(req) {
  let data='';
  req.setEncoding('utf8');
  for await (const part of req) {
    if (data.length + part.length > 4096) throw new Error('Body limit');
    data += part;
  }
  return JSON.parse(data);
}

function page(res,content,script='') {
  const nonce = token();
  res.setHeader('Content-Type','text/html; charset=utf-8');
  res.setHeader('Content-Security-Policy',"default-src 'none'; connect-src 'self'; img-src data:; style-src 'unsafe-inline'; script-src 'nonce-"+nonce+"'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
  res.end('<!doctype html><html lang="vi"><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Gmail Center · Family</title><style>'+
    'body{margin:0 auto;padding:24px 16px 60px;max-width:550px;background:#100d11;color:#f6f3f4;font:16px/1.5 system-ui;overflow-wrap:anywhere}header{font-weight:750;color:#ff5964;letter-spacing:1px}h1{font-size:25px;margin:16px 0}h2{font-size:18px}section,details,dialog{background:#201b22;border:1px solid #423943;border-radius:18px;padding:16px;margin:12px 0;color:inherit}dialog{width:min(84vw,460px);margin:auto}dialog::backdrop{background:#000b}button,input,select{font:inherit;background:#322b36;color:white;border:1px solid #514754;border-radius:10px;padding:12px;max-width:100%;box-sizing:border-box;margin:6px 0}input,select{width:100%}button{cursor:pointer;font-weight:600}button:disabled{opacity:.5}.primary{background:#bf1429;border-color:#cf3142}p,small{color:#cfc3d0}small{display:block}img{width:min(100%,310px);display:block;margin:auto;border-radius:12px}code{color:#7fd4ff}.row{display:flex;align-items:center;justify-content:space-between;gap:10px;border-top:1px solid #433943;padding:10px 0}.row button{flex:none;color:#ff9099}#status{color:#f4c27c}</style><header>GMAIL CENTER · FAMILY</header>'+
    content+(script ? '<script nonce="'+nonce+'">'+script+'</script>':'')+'</html>');
}

export async function start({network=tailnet,hubPort=47831,sshPort=2222,adminPort=47834,phonePort=47833}={}) {
  const {ip}=await network();
  const hub='http://'+local+':'+hubPort;
  const phone='http://'+ip+':'+phonePort;
  const pc='http://'+local+':'+adminPort;
  const key=await keyFile();
  const fingerprint=createHash('sha256').update(utils.parseKey(key).getPublicSSH()).digest('base64').replace(/=+$/,'');
  let peers=new Map(), validUntil=0, pending;
  async function peer(address) {
    if (Date.now() >= validUntil) {
      pending ||= network().then(result=>{
        peers = result.ip===ip ? result.peers : new Map();
        validUntil=Date.now()+10000;
      }).finally(()=>{pending=null;});
      await pending;
    }
    return peers.get(address);
  }
  let password=token(), session, pairing, hubCookie;
  const clients = new Set();
  const ssh = new Server({hostKeys:[key],ident:'GmailCenter',keepaliveInterval:30000},(client,info)=>{
    clients.add(client);
    const timer=setTimeout(()=>client.end(),20000);
    client.on('error',()=>{}).on('close',()=>{clearTimeout(timer);clients.delete(client);});
    client.on('authentication',async ctx=>{
      if (ctx.method!=='password' || ctx.username!=='family' || !same(ctx.password,password)) return ctx.reject(['password']);
      try {
        if (await peer(info.ip) && same(ctx.password,password)) return ctx.accept();
      } catch {}
      ctx.reject();
    });
    client.on('ready',()=>{
      clearTimeout(timer);
      client.on('session',(_,deny)=>deny());
      client.on('request',(_,deny)=>deny?.());
      client.on('tcpip',(accept,deny,dest)=>{
        if (dest.destIP!==local || ![hubPort,47832].includes(dest.destPort)) return deny();
        const socket=connect(dest.destPort,local);
        let channel;
        socket.on('error',()=>channel ? channel.destroy() : deny());
        socket.once('connect',()=>{
          channel=accept();
          if (!channel) return socket.destroy();
          channel.on('error',()=>socket.destroy()).on('close',()=>socket.destroy());
          socket.pipe(channel).pipe(socket);
        });
      });
    });
  });
  const ui = await readFile(new URL('./phone.js',import.meta.url),'utf8');
  function server(origin,handler) {
    return createServer({requestTimeout:10000,headersTimeout:8000},async(req,res)=>{
      res.setHeader('Cache-Control','no-store');
      res.setHeader('Referrer-Policy','no-referrer');
      res.setHeader('X-Frame-Options','DENY');
      res.setHeader('X-Content-Type-Options','nosniff');
      res.setHeader('Cross-Origin-Resource-Policy','same-origin');
      res.setHeader('Content-Type','application/json; charset=utf-8');
      const fail=(code,msg)=>{res.statusCode=code;res.end(JSON.stringify({error:msg}));};
      if ('http://'+req.headers.host!==origin || (req.headers.origin && req.headers.origin!==origin)
        || (req.method!=='GET' && (req.method!=='POST' || req.headers.origin!==origin || req.headers['content-type']!=='application/json'))) return fail(403,'Sai nguồn.');
      try { await handler(req,res,fail); }
      catch { if(!res.headersSent) fail(503,'Chưa kết nối được trung tâm. Mở Start-Center.cmd trên PC.'); }
    });
  }
  const admin=server(pc,async(req,res,fail)=>{
    if (req.url==='/health' && req.method==='GET') return res.end(JSON.stringify({service:'family-mobile',ip,paired:Boolean(session && session.until>Date.now())}));
    if (req.method==='POST' && req.url==='/revoke') {
      password=token(); session=null; pairing=null;
      for(const client of clients) client.end();
      return res.end('{}');
    }
    if (req.url!=='/' || req.method!=='GET') return fail(404,'');
    if (session?.until<=Date.now()) session=null;
    if (!session && (!pairing || pairing.until<=Date.now())) pairing={code:token(),until:Date.now()+300000};
    const picture=session?'':await QR.toDataURL(phone+'/#'+pairing.code,{margin:4,width:400,errorCorrectionLevel:'M'});
    page(res,'<h1>Kết nối iPhone</h1><section>'+(session?'<h2>Đã ghép thiết bị</h2><p>Hãy mở lại địa chỉ bên dưới bằng cùng trình duyệt trên iPhone.</p>':
      '<p>1. Bật Tailscale trên iPhone với cùng tài khoản PC.</p><p>2. Dùng Camera quét mã và mở bằng Safari. Mã dùng một lần, còn <b id="time"></b>.</p><img alt="Mã ghép riêng" src="'+picture+'"><p>Không chia sẻ ảnh mã này.</p>')+
      '<code>'+phone+'/</code><p>Để thao tác với Family, chạy Start-Center.cmd trên PC và mở profile của chủ nhóm.</p></section>'+
      '<button id="revoke">Ngắt kết nối và đổi mã</button><details><summary>SSH tùy chọn cho ứng dụng chuyển tiếp cổng</summary><p>Máy chủ '+ip+' · Cổng '+sshPort+' · Tên family</p><p>Mật khẩu riêng cho phiên này</p><code>'+password+'</code><p>Khóa máy chủ SHA256:'+fingerprint+'</p><p>Chỉ chuyển tiếp đến 127.0.0.1 cổng 47831 hoặc 47832. Không có terminal.</p></details>',
      'const el=document.querySelector("#time");const end='+(pairing?.until||0)+';if(el){function tick(){el.textContent=Math.max(0,Math.ceil((end-Date.now())/1000))+" giây";if(Date.now()>end)location.reload()}tick();setInterval(tick,1000);setInterval(async()=>{if((await(await fetch("/health")).json()).paired)location.reload()},3000)}document.querySelector("#revoke").onclick=async()=>{if(confirm("Ngắt toàn bộ phiên điện thoại và SSH?")){await fetch("/revoke",{method:"POST",headers:{"Content-Type":"application/json"},body:"{}"});location.reload()}}');
  });
  async function upstream(route,options={}) {
    return fetch(hub+route,{...options,signal:AbortSignal.timeout(7000),redirect:'error'});
  }
  async function state() {
    if (!hubCookie) {
      const root=await upstream('/');
      hubCookie=root.headers.get('set-cookie')?.split(';')[0];
      await root.body?.cancel();
      if (!/^hubSession=[a-f0-9]{64}$/.test(hubCookie)) {hubCookie=null;throw Error();}
    }
    const result=await upstream('/api/state',{headers:{cookie:hubCookie}});
    if(!result.ok){hubCookie=null;throw Error();}
    return result.json();
  }
  const web=server(phone,async(req,res,fail)=>{
    const address=req.socket.remoteAddress;
    const device=await peer(address);
    if(!device) return fail(403,'Cần dùng cùng tài khoản Tailscale với PC.');
    if(req.url==='/' && req.method==='GET') {
      return page(res,'<h1>Quản lý Family</h1><p id="status" role="status">Đang kết nối…</p><main hidden><section><label>Chủ nhóm và profile<select id="owner"></select></label><p id="info"></p><label>Email người nhận<input type="email" id="email" autocapitalize="none" autocomplete="off" spellcheck="false" placeholder="member@example.com"></label><button class="primary" id="invite">Mời thành viên</button></section><section><h2>Thành viên trong nhóm</h2><div id="members"></div></section><section><h2>Yêu cầu gần nhất</h2><div id="jobs"></div></section></main><button id="refresh">Tải lại</button> <button id="logout" hidden>Đăng xuất</button><dialog><h2 id="title"></h2><p id="detail"></p><button id="back">Hủy</button> <button id="send" class="primary">Xác nhận</button></dialog>',ui);
    }
    if(req.method==='POST' && req.url==='/pair') {
      const {code}=await body(req);
      if(!pairing || pairing.until<=Date.now() || !same(code,pairing.code)) return fail(403,'Mã ghép hết hạn. Mở lại trang QR trên PC.');
      pairing=null;
      session={id:token(),csrf:token(),address,device,until:Date.now()+7*86400000};
      res.setHeader('Set-Cookie','familyPhone='+session.id+'; HttpOnly; SameSite=Strict; Path=/; Max-Age=604800');
      return res.end('{}');
    }
    const current=session;
    if(!current || current.until<=Date.now() || current.address!==address || current.device!==device
      || !same(req.headers.cookie?.match(/(?:^|;\s*)familyPhone=([^;]+)/)?.[1],current.id)) return fail(401,'Quét mã ghép từ PC để đăng nhập.');
    if(req.method==='GET' && req.url==='/state') {
      const s=await state();
      if(current!==session) return fail(401,'Phiên đã đóng.');
      const owners=s.accounts.filter(a=>a.family?.role==='manager').map(a=>{
        const c=s.connectors.find(c=>c.id===a.connectorId);
        const {count,pendingCount}=a.family;
        const free=Number.isInteger(count)&&Number.isInteger(pendingCount)?6-count-pendingCount:null;
        const issue=!c?.online?'Cần mở profile trên PC':!c.health?.ready?'Cần cấp quyền Google':s.scheduler.paused?'Đang tạm dừng':!a.family.roster?.complete||a.errors?.family?'Cần đồng bộ lại Family':'';
        return {id:a.id,email:a.email,profile:c?.name,free,issue,invite:Boolean(c?.health?.familyInvites && free>0 && !issue),
          members:s.familyMemberships.filter(m=>!m.leftAt && m.managerEmail===a.email && m.connectorId===a.connectorId)
          .map(m=>({id:m.id,memberEmail:m.memberEmail,managerEmail:m.managerEmail,connectorId:m.connectorId,lastSeenAt:m.lastSeenAt,
            previousExpiresAt:m.expiresAt,canRemove:!!(m.canSchedule&&!m.jobId&&!issue&&s.capabilities.removeNow)}))};
      });
      const waiting=j=>Boolean(j.verificationAt && j.status==='running');
      const jobs=s.jobs.filter(j=>j.immediate||j.kind==='invite-member'||j.verificationAt).reverse()
        .sort((a,b)=>Number(waiting(b))-Number(waiting(a)) || (b.updatedAt||'').localeCompare(a.updatedAt||''))
        .slice(0,6).map(j=>({member:j.memberEmail,owner:j.email,remove:j.kind==='remove-member',
          message:waiting(j)?'Xác minh trong tab Google đang mở trên máy tính. Gmail Center sẽ tự kiểm tra lại danh sách.':j.message}));
      return res.end(JSON.stringify({owners,jobs,csrf:current.csrf}));
    }
    if(req.method!=='POST' || !same(req.headers['x-phone-csrf'],current.csrf)) return fail(403,'Phiên không hợp lệ.');
    if(req.url==='/logout'){session=null;return res.end('{}');}
    if(!['/invite','/remove-now'].includes(req.url)) return fail(404,'Không hỗ trợ.');
    const input=await body(req);
    if(input.confirm!==true) return fail(400,'Cần xác nhận.');
    const s=await state();
    if(current!==session || current.until<=Date.now()) return fail(401,'Phiên đã đóng.');
    const result=await upstream('/api/family'+req.url,{method:'POST',headers:{cookie:hubCookie,origin:hub,'content-type':'application/json','x-hub-csrf':s.csrf},body:JSON.stringify(input)});
    const output=await result.json();
    if(!result.ok) return fail(result.status,output.error||'Không thực hiện được yêu cầu.');
    res.end(JSON.stringify({jobId:output.jobId}));
  });
  await listen(admin,adminPort,local);
  await listen(ssh,sshPort,ip);
  await listen(web,phonePort,ip);
  return {pc,phone,sshPort,close(){for(const c of clients)c.end();for(const server of [web,ssh,admin])server.close();}};
}
if (process.argv[1] && path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  start().then(service=>console.log('Gmail Center Mobile · QR trên PC '+service.pc)).catch(e=>{console.error(e.code||e.message);process.exit(1);});
}
