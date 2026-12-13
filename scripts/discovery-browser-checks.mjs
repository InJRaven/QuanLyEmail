import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { collectAccountChooser } from '../extension/lib/collector.js';

// Synthetic public chooser/menu DOM, never a real Gmail page or session.
export async function verifyDiscoveryLayouts({ page, cdp, artifacts, record }) {
  const emails = ['primary@example.com', 'second@example.com', 'third@example.com', 'fourth@work.example', 'fifth@example.com', 'sixth@example.com', 'seventh@example.com', 'eighth@example.com', 'ninth@example.com'];
  const { frameTree } = await cdp.send('Page.getFrameTree', {}, page.sessionId);
  const frameId = frameTree.frame.id;
  const snapshots = [];
  const inspect = async (html, expected) => {
    await cdp.send('Page.setDocumentContent', { frameId, html: `<!doctype html><html><head><meta charset="utf-8"><title>Account menu fixture</title></head><body>${html}</body></html>` }, page.sessionId);
    const result = await page.evaluate(`(${collectAccountChooser.toString()})()`);
    snapshots.push(result);
    if (expected) assert.deepEqual(result.accounts.map(account => account.email), expected);
    return result;
  };
  for (const tag of ['button', 'div', 'option']) {
    const html = `<section aria-label="Google accounts">${emails.map((email, index) => tag === 'option'
      ? `<div role="option"><span>Account ${index}</span><div>${email}</div></div>`
      : `<${tag}><span>Account ${index}</span><div>${email}</div></${tag}>`).join('')}</section>`;
    const result = await inspect(html, emails);
    assert.equal(result.complete, true);
  }
  record('Modern button, option and plain account cards expose all nine visible secondary accounts without data-email attributes');

  const signedOut = await inspect(`<div><span>Primary</span><div>${emails[0]}</div></div><div><span>Other</span><div>${emails[1]}</div><span>Đã đăng xuất</span></div><div><div>${emails[1]}</div></div>`, emails.slice(0, 2));
  assert.equal(signedOut.accounts[1].signedOut, true);
  const guarded = await inspect(`<div><span>Real account</span><div>${emails[0]}</div></div><div hidden><div>hidden@example.com</div></div><div aria-hidden="true"><div>hidden2@example.com</div></div><form><input type="email" value="input@example.com"><div>form@example.com</div></form><p>For support contact help@example.com</p>`, [emails[0]]);
  assert.equal(guarded.complete, true);
  record('Account discovery ignores hidden/form/help addresses and preserves signed-out account markers without reading input values');

  const collapsed = await inspect(`<button><div>${emails[0]}</div></button><div>Xem thêm</div>`, [emails[0]]);
  assert.equal(collapsed.complete, false);
  const ambiguous = await inspect(`<button data-email="wrong@example.com"><div>${emails[0]}</div></button>`);
  assert.equal(ambiguous.accounts.length, 0);
  assert.equal(ambiguous.complete, false);
  record('Collapsed or contradictory chooser rows are never claimed as a fully discovered account list');
  await writeFile(path.join(artifacts, 'account-discovery-layout-results.json'), JSON.stringify({ syntheticOnly: true, snapshots }, null, 2));
}