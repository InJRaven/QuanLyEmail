import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { readFile } from 'node:fs/promises';
import { createHub } from './hub/server.mjs';
import { discoverProfiles } from './hub/inventory.mjs';

const directory = fileURLToPath(new URL('./data/', import.meta.url));
const clean = value => String(value).replace(/[\x00-\x1f\x7f-\x9f]/g, ' ');

// This helper can only link records stripped of their old pairing. It never
// grants access itself. The extension must redeem a normal five-minute code.
export async function restoreProfiles(store, profiles, ask, say = console.log) {
  const state = store.state;
  if (!state.schedulerPaused || state.executionSlots.length || state.jobs.some(j => ['running','queued'].includes(j.status))) {
    throw new Error('Chỉ dùng trên bản chuyển máy đang tạm dừng và không có lệnh chờ. Nếu đã thiết lập, dùng Start-Center.cmd.');
  }
  for (const connector of state.connectors.filter(c => !c.secretHash)) {
    const id = connector.id;
    const emails = state.accounts.filter(a => a.connectorId === id).map(a => clean(a.email));
    say('\nProfile cũ · ' + clean(connector.name) + '\nTài khoản đã lưu · ' + emails.join(', '));
    while (!store.state.connectors.find(c => c.id === id)?.secretHash) {
      const choices = profiles.filter(p => !store.state.connectors.some(c => c.id !== id && c.inventoryId === p.id));
      if (!choices.length) {
        say('Chưa thấy profile trống. Tạo profile Chrome hoặc Edge rồi chạy lại 1-Chuyen-May.cmd khi đã tắt Hub.');
        break;
      }
      choices.forEach((p,i) => say((i+1) + '. ' + clean(p.browser) + ' · ' + clean(p.name) + ' (' + clean(p.folder) + ')'));
      const answer = (await ask('Nhập số profile tương ứng trên máy này, hoặc Enter để bỏ qua > ')).trim();
      if (!answer) break;
      const selected = choices[Number(answer)-1];
      if (!selected || !/^\d+$/.test(answer)) continue;
      await store.write(() => {
        const current = store.state.connectors.find(c => c.id === id);
        if (!current || current.secretHash || store.state.connectors.some(c => c.id !== id && c.inventoryId === selected.id)) {
          throw new Error('Profile đã thay đổi. Hãy kiểm tra lại.');
        }
        current.inventoryId = selected.id;
      });
      const { code } = store.createPairing({ inventoryId: selected.id }, profiles);
      say('Mở Gmail Center trong đúng profile vừa chọn. Nhập mã sau trong 5 phút rồi bấm Kết nối.');
      say(code);
      await ask('Khi tiện ích báo đã kết nối, nhấn Enter > ');
      store.pairings.delete(code);
      await store.queue;
      if (store.state.connectors.find(c => c.id === id)?.secretHash) say('Đã ghép và giữ các bản ghi cũ.');
      else say('Chưa nhận được kết nối. Chọn lại để lấy mã mới hoặc nhấn Enter để bỏ qua.');
    }
  }
}

async function main() {
  if (process.env.GMAIL_CENTER_DATA_DIR) throw new Error('Máy đang dùng thư mục dữ liệu tùy chỉnh. Kiểm tra GMAIL_CENTER_DATA_DIR trước khi khôi phục.');
  const saved = JSON.parse(await readFile(resolve(directory, 'hub-state.json'), 'utf8'));
  if (!saved.connectors.some(c => !c.secretHash)) return;
  if (!saved.schedulerPaused || saved.jobs.some(j => ['running','queued'].includes(j.status))) {
    throw new Error('Cần tạm dừng và xử lý các lệnh đang chờ trước khi ghép lại.');
  }
  const profiles = await discoverProfiles();
  const hub = await createHub({directory, inventoryProvider: async () => profiles, profileLauncher: async () => { throw new Error('Đang chuyển máy'); }});
  const ui = createInterface({input: process.stdin, output: process.stdout});
  try {
    console.log('GMAIL CENTER · Chuyển sang máy mới\nCài tiện ích từ thư mục extension trong từng profile Chrome hoặc Edge trước khi ghép.');
    await restoreProfiles(hub.store, profiles, q => ui.question(q));
    console.log('\nMở dashboard. Kiểm tra Hàng đợi rồi bấm Tiếp tục, đồng bộ và đặt lại lịch gỡ nếu cần.');
  } finally { ui.close(); await hub.close(); }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    console.error(error.code === 'EADDRINUSE' ? 'Hãy tắt cửa sổ Gmail Center đang chạy rồi thử lại.' : error.message);
    process.exitCode = 1;
  });
}
