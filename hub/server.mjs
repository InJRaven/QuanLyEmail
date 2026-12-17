import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { HubStore } from './store.mjs';
import { discoverProfiles } from './inventory.mjs';
import { ProfileLaunchRunner, launchBrowserProfile } from './profile-launcher.mjs';
import { CommandSignals } from './command-signals.mjs';
import { startWeb, managementUrl } from './web-server.mjs';
import { exportCsv } from '../extension/lib/domain.js';
import { remoteView, remoteJob } from './remote-view.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const extensionOrigin = /^chrome-extension:\/\/[a-p]{32}$/;
const sameSecret = (left, right) => {
  const a = Buffer.from(String(left || '')); const b = Buffer.from(String(right || ''));
  return a.length === b.length && timingSafeEqual(a, b);
};

async function bodyJson(request) {
  const chunks = []; let length = 0;
  for await (const chunk of request) {
    length += chunk.length;
    if (length > 1024 * 1024) throw Object.assign(new Error('Yêu cầu vượt 1 MB.'), { status: 413 });
    chunks.push(chunk);
  }
  if (!String(request.headers['content-type']).startsWith('application/json')) throw Object.assign(new Error('Chỉ nhận JSON.'), { status: 415 });
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new Error('JSON không hợp lệ.'); }
}

export async function createHub({ port = 47831, directory = path.join(root, 'data'), inventoryProvider = discoverProfiles,
  profileLauncher = launchBrowserProfile, launchInterval = 1000, commandWaitTimeout = 20000 } = {}) {
  const store = new HubStore(directory);
  let inventory = await inventoryProvider();
  const browserSession = randomBytes(32).toString('hex');
  const csrf = randomBytes(32).toString('hex');
  const attempts = new Map();
  let origin;
  let ready = false;
  let launcher;
  const commandSignals = new CommandSignals({ timeout: commandWaitTimeout });
  const signalQueued = () => commandSignals.notify(store.state.jobs.filter(job => job.status === 'queued').map(job => job.connectorId));
  const advanceLaunch = () => launcher?.tick().catch(error => console.error(`Điều phối mở profile: ${error.message}`));
  const server = http.createServer(async (request, response) => {
    const json = (status, object) => { response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }); response.end(JSON.stringify(object)); };
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('X-Frame-Options', 'DENY');
    response.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    response.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
    try {
      if (!ready) return json(503, { error: 'Trung tâm đang khởi động.' });
      if (request.headers.host !== new URL(origin).host) return json(403, { error: 'Host không hợp lệ. Chỉ truy cập bằng địa chỉ 127.0.0.1 của trung tâm.' });
      const url = new URL(request.url, origin);
      if (url.origin !== origin) return json(403, { error: 'Địa chỉ không hợp lệ.' });
      if (request.method === 'GET' && url.pathname === '/manage.html') {
        response.writeHead(302, { Location: managementUrl }); response.end(); return;
      }
      if (request.method === 'GET' && /^\/batch-window\/[a-f0-9]{48}$/.test(url.pathname)) {
        response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        response.end('<!doctype html><html lang="vi"><meta charset="utf-8"><title>Gmail Center — Cửa sổ đồng bộ tự mở</title><body><h1>Đang đồng bộ profile</h1><p>Cửa sổ này do Gmail Center mở và sẽ đóng khi kiểm tra xong. Nếu bạn thêm tab hoặc sử dụng cửa sổ này, công cụ sẽ giữ lại các tab của bạn.</p></body></html>'); return;
      }
      const fromExtension = extensionOrigin.test(String(request.headers.origin || ''));
      const connectorRoute = url.pathname.startsWith('/connector/');
      const remoteRoute = url.pathname.startsWith('/remote/');
      if ((connectorRoute || remoteRoute) && fromExtension) {
        response.setHeader('Access-Control-Allow-Origin', request.headers.origin);
        response.setHeader('Vary', 'Origin');
        response.setHeader('Access-Control-Allow-Methods', remoteRoute ? 'GET, POST, OPTIONS' : 'POST, OPTIONS');
        response.setHeader('Access-Control-Allow-Headers', remoteRoute ? 'Content-Type, Authorization, CF-Access-Client-Id, CF-Access-Client-Secret'
          : 'Content-Type, Authorization, X-Connector-Id, X-Connector-Request');
        response.setHeader('Access-Control-Allow-Private-Network', 'true');
      }
      if (request.method === 'OPTIONS') {
        if (!(connectorRoute || remoteRoute) || !fromExtension) return json(403, { error: 'Nguồn không được phép.' });
        response.writeHead(204); response.end(); return;
      }

      if (remoteRoute) {
        // Remote controller: a revocable bearer key; web pages cannot call it.
        if (request.headers.origin && !fromExtension) return json(403, { error: 'Chỉ extension điều khiển hoặc ứng dụng có khóa mới được gọi.' });
        const key = 'remote:' + request.socket.remoteAddress;
        const recent = (attempts.get(key) || []).filter(time => Date.now() - time < 60000);
        if (recent.length >= 12) return json(429, { error: 'Sai khóa quá nhiều lần. Đợi một phút rồi thử lại.' });
        try { store.remoteKey(String(request.headers.authorization || '').replace(/^Bearer /, '')); }
        catch (error) { attempts.set(key, [...recent, Date.now()]); throw error; }
        if (request.method === 'GET' && url.pathname === '/remote/state') return json(200, remoteView(store.publicState(inventory)));
        if (request.method === 'GET' && url.pathname === '/remote/job') {
          const job = store.state.jobs.find(item => item.id === url.searchParams.get('id'));
          return job ? json(200, remoteJob(job)) : json(404, { error: 'Không tìm thấy yêu cầu.' });
        }
        if (request.method !== 'POST') return json(404, { error: 'Không có endpoint này.' });
        const input = await bodyJson(request);
        if (!input || input.confirm !== true) throw new Error('Cần xác nhận thao tác.');
        if (url.pathname === '/remote/invite') { const result = await store.inviteMember(input); signalQueued(); return json(200, result); }
        if (url.pathname === '/remote/remove-now') { const result = await store.removeNow(input); signalQueued(); return json(200, result); }
        return json(404, { error: 'Không có endpoint này.' });
      }

      if (connectorRoute) {
        if (request.method !== 'POST' || request.headers['x-connector-request'] !== '1') return json(403, { error: 'Thiếu định danh yêu cầu bộ kết nối.' });
        if (request.headers.origin && !fromExtension) return json(403, { error: 'Chỉ extension mới được kết nối.' });
        const input = await bodyJson(request);
        if (url.pathname === '/connector/pair') {
          const key = request.socket.remoteAddress;
          const recent = (attempts.get(key) || []).filter(time => Date.now() - time < 60000);
          if (recent.length >= 12) return json(429, { error: 'Quá nhiều lần nhập mã. Đợi một phút rồi thử lại.' });
          attempts.set(key, [...recent, Date.now()]);
          const result = await store.pair(input);
          commandSignals.notify([result.id]);
          return json(200, result);
        }
        const id = request.headers['x-connector-id'];
        const secret = String(request.headers.authorization || '').replace(/^Bearer /, '');
        if (url.pathname === '/connector/wait') {
          store.connector(id, secret);
          if (input.revision !== undefined && (!Number.isSafeInteger(input.revision) || input.revision < 0)) throw new Error('Phiên tín hiệu lệnh không hợp lệ.');
          const controller = new AbortController();
          const disconnect = () => controller.abort();
          response.once('close', disconnect);
          try {
            const signal = await commandSignals.wait(id, input.revision, controller.signal);
            if (response.destroyed) return;
            // Revocation during an open wait must not authorize even a signal.
            store.connector(id, secret);
            return json(200, signal);
          } finally { response.removeListener('close', disconnect); }
        }
        if (url.pathname === '/connector/heartbeat') return json(200, await store.heartbeat(id, secret, input));
        if (url.pathname === '/connector/poll') return json(200, await store.poll(id, secret, input));
        if (url.pathname === '/connector/authorize-removal') return json(200, await store.authorizeRemoval(id, secret, input));
        if (url.pathname === '/connector/authorize-invite') return json(200, await store.authorizeInvite(id, secret, input));
        if (url.pathname === '/connector/report') return json(200, await store.report(id, secret, input));
        if (url.pathname === '/connector/release') {
          const result = await store.releaseExecution(id, secret, input);
          json(200, result); signalQueued(); advanceLaunch(); return;
        }
        return json(404, { error: 'Không có endpoint này.' });
      }

      if (url.pathname.startsWith('/api/')) {
        const cookie = request.headers.cookie?.split(';').map(part => part.trim()).find(part => part.startsWith('hubSession='))?.slice(11);
        if (!sameSecret(cookie, browserSession) || (request.headers.origin && request.headers.origin !== origin) || request.headers['sec-fetch-site'] === 'cross-site') return json(403, { error: 'Phiên trang trung tâm không hợp lệ. Hãy tải lại trang.' });
        if (request.method === 'GET' && url.pathname === '/api/state') return json(200, { ...store.publicState(inventory), csrf });
        if (request.method === 'GET' && url.pathname === '/api/export.json') {
          response.setHeader('Content-Disposition', 'attachment; filename="gmail-center-backup.json"');
          return json(200, { ...store.publicState(inventory), exportedAt: new Date().toISOString() });
        }
        if (request.method === 'GET' && url.pathname === '/api/export.csv') {
          const accounts = store.publicState(inventory).accounts.map(account => ({ ...account,
            label: store.state.connectors.find(item => item.id === account.connectorId)?.name || 'Profile đã ngắt',
            notes: Object.values(account.errors).join(' · '),
          }));
          response.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="gmail-center.csv"' });
          response.end(exportCsv(accounts)); return;
        }
        if (request.method !== 'POST' || request.headers.origin !== origin || !sameSecret(request.headers['x-hub-csrf'], csrf)) return json(403, { error: 'Yêu cầu thiếu xác nhận nguồn / CSRF.' });
        const input = await bodyJson(request);
        if (url.pathname === '/api/pairing') return json(200, store.createPairing(input, inventory));
        if (url.pathname === '/api/remote-keys/create') return json(200, await store.createRemoteKey(input));
        if (url.pathname === '/api/remote-keys/revoke') return json(200, await store.revokeRemoteKey(input.id));
      if (url.pathname === '/api/remote-access/save') return json(200, await store.saveRemoteAccess(input));
        if (url.pathname === '/api/family/plan-date') return json(200, await store.setOwnerPlanDate(input));
        if (url.pathname === '/api/family/invite') {
          const result = await store.inviteMember(input);
          signalQueued();
          return json(200, result);
        }
        if (url.pathname === '/api/family/remove-now') {
          const result = await store.removeNow(input);
          signalQueued();
          return json(200, result);
        }
        if (url.pathname === '/api/family/schedule') {
          const result = await store.setFamilySchedule(input);
          signalQueued();
          return json(200, result);
        }
        if (url.pathname === '/api/jobs') {
          const result = await store.enqueue(input);
          json(200, result); signalQueued(); advanceLaunch(); return;
        }
        if (url.pathname === '/api/rescan') { inventory = await inventoryProvider(); return json(200, { inventory: store.publicState(inventory).inventory }); }
        if (url.pathname === '/api/revoke') { const result = await store.revoke(input.id); commandSignals.notify([input.id]); signalQueued(); return json(200, result); }
        if (url.pathname === '/api/profiles/remove') {
          const result = await store.removeProfile(input, inventory);
          commandSignals.notify(store.state.connectors.map(connector => connector.id)); return json(200, result);
        }
        if (url.pathname === '/api/profiles/restore') return json(200, await store.restoreProfile(input.id));
        if (url.pathname === '/api/accounts/remove') return json(200, await store.removeAccount(input));
        if (url.pathname === '/api/accounts/restore') return json(200, await store.restoreAccount(input.id));
        if (url.pathname === '/api/cancel') { const result = await store.cancelJob(input.id); json(200, result); signalQueued(); advanceLaunch(); return; }
        if (url.pathname === '/api/scheduler') { const result = await store.pauseScheduler(input.paused); json(200, result); signalQueued(); advanceLaunch(); return; }
        return json(404, { error: 'Không có thao tác này.' });
      }

      const assets = {
        '/': ['hub/public/index.html', 'text/html'],
        '/app.js': ['hub/public/app.js', 'text/javascript'],
        '/theme.css': ['extension/theme.css', 'text/css'],
        '/styles.css': ['extension/styles.css', 'text/css'],
        '/hub.css': ['hub/public/hub.css', 'text/css'],
        '/shared/domain.js': ['extension/lib/domain.js', 'text/javascript'],
        '/shared/icons.js': ['extension/lib/icons.js', 'text/javascript'],
      };
      const font = url.pathname.match(/^\/fonts\/(theme-font-\d+\.(woff2|ttf))$/);
      if (font) assets[url.pathname] = [`extension/fonts/${font[1]}`, font[2] === 'woff2' ? 'font/woff2' : 'font/ttf'];
      if (request.method !== 'GET' || !assets[url.pathname]) { response.writeHead(404); response.end('Not found'); return; }
      const [relative, mime] = assets[url.pathname];
      let content;
      try { content = await readFile(path.join(root, relative)); }
      catch (error) { if (error.code !== 'ENOENT') throw error; response.writeHead(404); response.end('Not found'); return; }
      if (url.pathname === '/') response.setHeader('Set-Cookie', `hubSession=${browserSession}; HttpOnly; SameSite=Strict; Path=/`);
      response.writeHead(200, { 'Content-Type': mime.startsWith('font/') ? mime : `${mime}; charset=utf-8` }); response.end(content);
    } catch (error) { json(error.status || 400, { error: error.message || 'Không thực hiện được yêu cầu.' }); }
  });
  server.requestTimeout = 15000;
  server.headersTimeout = 10000;
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
  origin = `http://127.0.0.1:${server.address().port}`;
  try { await store.initialize(); ready = true; }
  catch (error) { await new Promise(resolve => server.close(resolve)); throw error; }
  launcher = new ProfileLaunchRunner({ store, inventory: () => inventory, launch: profileLauncher, origin });
  const launchTimer = setInterval(advanceLaunch, launchInterval); launchTimer.unref();
  let pendingSchedules;
  function tickSchedules() {
    if (pendingSchedules || !ready) return;
    pendingSchedules = store.queueDueRemovals().then(ids => {
      if (ready && ids.length) {
        commandSignals.notify(ids);
        advanceLaunch();
      }
    }).catch(error => console.error('Lịch Family:', error.message)).finally(() => { pendingSchedules = null; });
  }
  const scheduleTimer = setInterval(tickSchedules, 1000);
  scheduleTimer.unref();
  tickSchedules();
  return { server, store, origin, launcher, commandSignals, close: async () => {
    ready = false;
    commandSignals.close();
    clearInterval(launchTimer); launcher.stop();
    clearInterval(scheduleTimer);
    await pendingSchedules;
    await launcher.inFlight;
    await new Promise(resolve => { server.close(resolve); server.closeIdleConnections(); });
  } };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const hub = await createHub({ directory: process.env.GMAIL_CENTER_DATA_DIR || path.join(root, 'data') });
    let web;
    try {
      web = await startWeb();
      console.log('Quản lý gói và thông báo tại ' + managementUrl);
    } catch (error) {
      console.error('Chưa khởi động được web quản lý gói. ' + error.message);
    }
    console.log(`\nGMAIL CENTER — ${hub.origin}\nGiữ cửa sổ này mở. Nhấn Ctrl+C để dừng.\nDữ liệu: ${hub.store.directory}\n`);
    if (process.argv.includes('--open') && process.platform === 'win32') spawn('explorer.exe', [hub.origin], { detached: true, stdio: 'ignore' }).unref();
    for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => Promise.all([hub.close(), web?.close()]).then(() => process.exit(0)));
  } catch (error) {
    console.error(error.code === 'EADDRINUSE' ? 'Trung tâm đã chạy hoặc cổng 47831 đang bận. Mở http://127.0.0.1:47831 nếu trung tâm đã chạy.' : error.message);
    process.exitCode = 1;
  }
}
