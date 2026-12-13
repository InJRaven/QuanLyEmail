import {spawn} from 'node:child_process';
const url='http://127.0.0.1:47834/';
const health=await fetch(url+'health',{redirect:'error',signal:AbortSignal.timeout(1800)}).then(r=>r.json()).catch(()=>null);
if(health?.service!=='family-mobile'){
  const {start}=await import('./bridge.mjs');
  await start();
  console.log('Giữ cửa sổ này mở khi dùng iPhone. Nhấn Ctrl+C để ngắt kết nối.');
}
spawn('explorer.exe',[url],{stdio:'ignore',detached:true}).unref();
