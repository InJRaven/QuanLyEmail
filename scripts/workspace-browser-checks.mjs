import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { delay, waitFor } from './cdp.mjs';

export async function verifyWorkspacePages({ page, cdp, artifacts, record }) {
  const routes = [['#overview', 'overview', 'Tổng quan'], ['#accounts-section', 'accounts', 'Tài khoản Google'],
    ['#family-section', 'family', 'Quản lý Family'],
    ['#profiles-section', 'profiles', 'Trình duyệt & profile'], ['#jobs-section', 'jobs', 'Hàng đợi đồng bộ'], ['#guide', 'guide', 'Kết nối & sử dụng']];
  const evaluate = expression => page.evaluate(expression);
  for (const width of [1920, 1366, 900, 390, 320]) {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width, height: width < 600 ? 844 : 1100, deviceScaleFactor: 1, mobile: width < 600 }, page.sessionId);
    for (const [hash, workspace, title] of routes) {
      await evaluate(`document.querySelector('.nav-item[href="${hash}"]').click()`);
      assert.equal(await evaluate('document.body.dataset.workspace'), workspace);
      assert.equal(await evaluate('location.hash'), hash);
      assert.equal(await evaluate('document.querySelector("#workspace-title").textContent'), title);
      assert.equal(await evaluate(`Array.from(document.querySelectorAll('[data-page]')).some(node=>node.dataset.page!==${JSON.stringify(workspace)}&&node.getClientRects().length)`), false);
      assert.equal(await evaluate('document.documentElement.scrollWidth<=innerWidth'), true, `${width}px ${hash} overflow`);
      assert.equal(await evaluate(`document.querySelectorAll('.nav-item[aria-current="location"]').length`), 1);
      if ([1366, 390].includes(width)) {
        await evaluate('document.activeElement?.blur();window.scrollTo({top:0,behavior:"instant"})');
        await delay(150);
        const image = await cdp.send('Page.captureScreenshot', { format: 'png' }, page.sessionId);
        await writeFile(path.join(artifacts, `workspace-${workspace}-${width}.png`), Buffer.from(image.data, 'base64'));
      }
    }
  }
  await evaluate(`document.querySelector('.nav-item[href="#overview"]').click();document.querySelector('.nav-item[href="#accounts-section"]').click();history.back()`);
  await waitFor(() => evaluate(`document.body.dataset.workspace==='overview'`), 'Back restores separate workspace');
  await cdp.send('Page.reload', {}, page.sessionId);
  await waitFor(() => evaluate(`document.body.dataset.workspace==='overview'&&document.querySelectorAll('#stats [data-stat]').length===5`), 'direct hash page reload');
  await evaluate(`document.querySelector('.nav-item[href="#accounts-section"]').click()`);
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1500, height: 1100, deviceScaleFactor: 1, mobile: false }, page.sessionId);
  record('Sidebar routes are independent visible/focusable pages with correct URL, title, Back/reload and responsive layouts at 1920–320px; inactive pages never create a long scrolling dashboard');
}
