import { spawn } from 'node:child_process';
import { openSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const origin = 'http://127.0.0.1:47831';
const check = async () => {
  const response = await fetch(origin, { signal: AbortSignal.timeout(2000) });
  const html = await response.text();
  if (response.status !== 200 || !html.includes('Gmail Center')) throw new Error('Cổng đang được ứng dụng khác sử dụng.');
  const cookie = response.headers.get('set-cookie').split(';')[0];
  const state = await (await fetch(`${origin}/api/state`, { headers: { Cookie: cookie } })).json();
  return { http: 200, inventoryProfiles: state.inventory.length, connectedProfiles: state.connectors.length, accountRecords: state.accounts.length };
};

if (process.argv.includes('--start')) {
  let already = false;
  try { await check(); already = true; } catch { /* A server is not running yet. */ }
  if (!already) {
    await mkdir(path.join(root, 'artifacts'), { recursive: true });
    const output = openSync(path.join(root, 'artifacts', 'hub-live.log'), 'a');
    const error = openSync(path.join(root, 'artifacts', 'hub-live-error.log'), 'a');
    const child = spawn(process.execPath, [path.join(root, 'hub', 'server.mjs'), '--open'], { cwd: root, detached: true, stdio: ['ignore', output, error] });
    child.unref();
    console.log(`Started detached local hub: PID ${child.pid}`);
  }
}
let lastError;
for (let attempt = 0; attempt < 15; attempt++) {
  try { console.log(JSON.stringify(await check())); process.exit(0); }
  catch (error) { lastError = error; await new Promise(resolve => setTimeout(resolve, 500)); }
}
console.error(`Không xác minh được trung tâm đang chạy: ${lastError.message}. Có thể chạy thủ công bằng Start-Center.ps1.`);
process.exitCode = 1;