import http from 'node:http';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { createManagement } from './management.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const webPort = 47832;
export const managementUrl = 'http://127.0.0.1:' + webPort + '/manage.html';
const assets = new Map([
  ['/', ['hub/public/manage.html', 'text/html']],
  ['/manage.html', ['hub/public/manage.html', 'text/html']],
  ['/manage.js', ['hub/public/manage.js', 'text/javascript']],
  ['/manage.css', ['hub/public/manage.css', 'text/css']],
  ['/theme.css', ['extension/theme.css', 'text/css']],
  ['/styles.css', ['extension/styles.css', 'text/css']],
  ['/shared/domain.js', ['extension/lib/domain.js', 'text/javascript']],
  ['/shared/icons.js', ['extension/lib/icons.js', 'text/javascript']],
  ['/examples/subscriptions.json', ['examples/subscriptions.json', 'application/json']],
  ['/examples/subscriptions.csv', ['examples/subscriptions.csv', 'text/csv']],
]);

function equal(value, expected) {
  const bytes = Buffer.from(String(value || ''));
  return bytes.length === expected.length && timingSafeEqual(bytes, Buffer.from(expected));
}

async function readInput(request, limit) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers['content-type'] || '')) {
    throw Object.assign(new Error('Chỉ nhận JSON.'), { status: 415 });
  }
  let length = 0;
  const buffers = [];
  for await (const buffer of request) {
    length += buffer.length;
    if (length > limit) throw Object.assign(new Error('Dữ liệu quá lớn.'), { status: 413 });
    buffers.push(buffer);
  }
  try { return JSON.parse(Buffer.concat(buffers).toString('utf8')); }
  catch { throw new Error('Dữ liệu JSON không hợp lệ.'); }
}

export async function createWebServer({ port = webPort, directory = path.join(root, 'data'), centerPort = 47831, ...options } = {}) {
  if (!Number.isInteger(centerPort) || centerPort < 1 || centerPort > 65535) throw new Error('Cổng trung tâm không hợp lệ.');
  const center = 'http://127.0.0.1:' + centerPort + '/';
  const session = randomBytes(32).toString('hex');
  const csrf = randomBytes(32).toString('hex');
  let management, origin, host;
  const server = http.createServer(async (request, response) => {
    function send(status, body, type = 'application/json') {
      response.writeHead(status, { 'Content-Type': type.startsWith('font/') ? type : type + '; charset=utf-8' });
      response.end(Buffer.isBuffer(body) || typeof body === 'string' ? body : JSON.stringify(body));
    }
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('X-Frame-Options', 'DENY');
    response.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    response.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
    try {
      if (!management) return send(503, { error: 'Đang khởi động.' });
      if (request.headers.host !== host) return send(403, { error: 'Host không hợp lệ.' });
      const url = new URL(request.url, origin);
      if (url.origin !== origin) return send(403, { error: 'Nguồn không hợp lệ.' });
      const route = url.pathname;
      if (route.startsWith('/api/')) {
        const cookie = request.headers.cookie?.split(';').map(value => value.trim())
          .find(value => value.startsWith('planSession='))?.slice('planSession='.length);
        if (!equal(cookie, session) || (request.headers.origin && request.headers.origin !== origin)
          || ['cross-site', 'same-site'].includes(request.headers['sec-fetch-site'])) {
          return send(403, { error: 'Phiên quản lý không hợp lệ. Hãy tải lại trang.' });
        }
        if (request.method === 'GET') {
          if (route === '/api/manage') return send(200, { ...await management.state(), csrf });
          if (route === '/api/manage/export.json' || route === '/api/manage/export.csv') {
            const csv = route.endsWith('.csv');
            response.setHeader('Content-Disposition', 'attachment; filename="subscriptions.' + (csv ? 'csv' : 'json') + '"');
            return csv ? send(200, management.exportCsv(), 'text/csv') : send(200, management.exportJson());
          }
          return send(404, { error: 'Không tìm thấy dữ liệu.' });
        }
        if (request.method !== 'POST' || request.headers.origin !== origin || !equal(request.headers['x-hub-csrf'], csrf)) {
          return send(403, { error: 'Thiếu xác nhận nguồn hoặc mã CSRF. Hãy tải lại trang.' });
        }
        // A 1 MB file may grow when quotes or line breaks are JSON escaped.
        const isImport = ['/api/manage/import', '/api/manage/preview'].includes(route);
        const input = await readInput(request, isImport ? 3 * 1024 * 1024 : 8192);
        return send(200, await management.action(route, input));
      }
      if (request.method !== 'GET') return send(405, { error: 'Phương thức không được hỗ trợ.' });
      if (route === '/center' || route === '/center/invite') {
        if (route === '/center/invite') {
          // Only navigate. The management server cannot enqueue jobs on behalf of the user.
          const ready = await fetch(center, { redirect: 'error', signal: AbortSignal.timeout(2000) })
            .then(async res => res.ok && (await res.text()).includes('id="family-invite-dialog"')).catch(() => false);
          if (!ready) return send(503, [
            '<!doctype html><html lang="vi"><meta charset="utf-8"><meta name="viewport" content="width=device-width">',
            '<title>Mời thành viên</title><link rel="stylesheet" href="/theme.css"><link rel="stylesheet" href="/manage.css">',
            '<main class="wrap"><section class="glass-card intro"><h1>Cần mở Gmail Center 2.8.0</h1>',
            '<p>Để mời thành viên, hãy chạy <strong>Start-Center.cmd</strong> trong thư mục bản đầy đủ. Nếu bản cũ còn chạy, hãy dừng bản đó trước.</p>',
            '<p>Trung tâm cũng sẽ tiếp tục các lịch gỡ thành viên đã đặt.</p>',
            '<p>Tải lại tiện ích trong profile chủ nhóm rồi <a href="/center/invite">thử lại</a>.</p></section></main></html>',
          ].join(''), 'text/html');
        }
        response.writeHead(302, { Location: center + (route === '/center/invite' ? '#family-invite' : '#family-section') });
        response.end(); return;
      }
      if (route === '/health') return send(200, { service: 'gmail-center-plans', version: 1 });
      const font = /^\/fonts\/(theme-font-\d+\.(woff2|ttf))$/.exec(route);
      const asset = font ? ['extension/fonts/' + font[1], 'font/' + font[2]] : assets.get(route);
      if (!asset) return send(404, { error: 'Không tìm thấy trang.' });
      const content = await readFile(path.join(root, asset[0]));
      if (asset[1] === 'text/html') response.setHeader('Set-Cookie', 'planSession=' + session + '; HttpOnly; SameSite=Strict; Path=/api/');
      return send(200, content, asset[1]);
    } catch (error) {
      // OS errors can carry paths. Do not reflect raw input, tokens or URLs.
      const message = error.code || error instanceof TypeError || error instanceof SyntaxError
        ? 'Không thể xử lý dữ liệu. Kiểm tra định dạng và thử lại.' : error.message;
      return send(error.status || 400, { error: message });
    }
  });
  server.requestTimeout = 20000;
  server.headersTimeout = 10000;
  // Acquire the local port before starting a polling loop or opening files.
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
  host = '127.0.0.1:' + server.address().port;
  origin = 'http://' + host;
  try { management = await createManagement({ centerPort, ...options, directory }); }
  catch (error) { await new Promise(resolve => server.close(resolve)); throw error; }
  return {
    server, origin, management,
    async close() {
      const closing = new Promise(resolve => server.close(resolve));
      await management.close();
      await closing;
    },
  };
}

export async function startWeb() {
  try {
    return await createWebServer({
      directory: process.env.GMAIL_CENTER_DATA_DIR || path.join(root, 'data'),
      importDirectory: process.env.GMAIL_CENTER_IMPORT_DIR || undefined,
      privateDirectory: process.env.GMAIL_CENTER_PRIVATE_DIR || undefined,
    });
  } catch (error) {
    if (error.code !== 'EADDRINUSE') throw error;
    const info = await fetch(new URL('/health', managementUrl), { redirect: 'error', signal: AbortSignal.timeout(1500) })
      .then(response => response.json()).catch(() => null);
    if (info?.service !== 'gmail-center-plans') throw new Error('Cổng 47832 đang được ứng dụng khác sử dụng.');
    return null;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const web = await startWeb();
    console.log((web ? 'Đã chạy web quản lý gói tại ' : 'Web quản lý gói đang chạy tại ') + managementUrl);
    if (process.argv.includes('--open') && process.platform === 'win32') spawn('explorer.exe', [managementUrl], { detached: true, stdio: 'ignore' }).unref();
    if (web) for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => web.close().then(() => process.exit(0)));
  } catch (error) {
    console.error(error.code ? 'Không thể khởi động web quản lý gói. Kiểm tra thư mục dữ liệu.' : error.message);
    process.exitCode = 1;
  }
}
