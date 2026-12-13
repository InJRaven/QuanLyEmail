import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, stat, mkdtemp } from 'node:fs/promises';
import { inflateSync } from 'node:zlib';
import path from 'node:path';
import os from 'node:os';
import { createHub } from '../hub/server.mjs';
import { CONNECTOR_VERSION } from '../extension/lib/domain.js';

const root = new URL('../', import.meta.url);
const read = file => readFile(new URL(file, root), 'utf8');

test('connector health version matches the extension manifest so a reloaded reader can be distinguished from the old one', async () => {
  const manifest = JSON.parse(await read('extension/manifest.json'));
  assert.equal(manifest.version, CONNECTOR_VERSION);
});

test('NanLux generated stylesheet preserves all supplied tokens/components and bundles fonts locally', async () => {
  const original = await read('theme-package/theme.css');
  const theme = await read('extension/theme.css');
  const core = original.replace(/^@import url\([^\n]+\);\s*$/m, '/* Fonts are bundled above for offline use and extension CSP. */');
  assert.ok(theme.endsWith(core));
  assert.ok(!/@import|https?:\/\//.test(theme));
  for (const family of ['Inter', 'Be Vietnam Pro', 'JetBrains Mono']) assert.ok(theme.includes(`font-family: '${family}'`));
  const fonts = [...theme.matchAll(/url\((fonts\/[^)]+)\)/g)].map(match => match[1]);
  assert.ok(fonts.length > 0);
  for (const font of new Set(fonts)) assert.ok((await stat(new URL(`extension/${font}`, root))).size > 0);
  for (const family of ['inter', 'bevietnampro', 'jetbrainsmono']) assert.ok((await read(`extension/fonts/${family}-OFL.txt`)).includes('SIL OPEN FONT LICENSE'));
});

test('all runtime pages use the same theme before app adapters, with no demo-only inline scripts or remote UI resources', async () => {
  for (const file of ['hub/public/index.html', 'extension/connector.html', 'extension/popup.html']) {
    const text = await read(file);
    assert.ok(text.includes('href="theme.css"'));
    assert.ok(text.indexOf('href="theme.css"') < text.indexOf('href="styles.css"'));
    assert.ok(!/<script(?![^>]*\bsrc=)[^>]*>|\son\w+\s*=|javascript:|style="/i.test(text));
    assert.ok(!/(?:href|src)="https?:/i.test(text));
    assert.ok(!/Telegram|Cookie Pools|2FA|Cấp Mã KEY|Gia hạn|Đăng xuất/.test(text));
  }
});

test('dashboard anchors only point to real existing project sections and preserve required operation IDs', async () => {
  const html = await read('hub/public/index.html');
  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]);
  assert.equal(new Set(ids).size, ids.length);
  for (const match of html.matchAll(/href="#([^"]+)"/g)) assert.ok(ids.includes(match[1]), `Missing target #${match[1]}`);
  for (const id of ['sync-all', 'discover-all', 'scheduler-toggle', 'profiles', 'rescan', 'pair-manual', 'removed-profiles-open', 'accounts', 'search', 'profile-filter', 'status-filter', 'jobs', 'pair-dialog', 'details-dialog', 'remove-profile-dialog', 'remove-profile-form', 'remove-profile-confirm', 'removed-profiles-list', 'remove-account-dialog', 'remove-account-form', 'remove-account-confirm', 'removed-accounts-open', 'removed-accounts-list', 'toggle-account-emails', 'account-email-visibility-state']) assert.ok(ids.includes(id));
  assert.ok(html.includes('glass-table'));
  assert.ok(html.includes('aria-label="Điều hướng chính"'));
  assert.ok(html.includes('id="revoke-dialog"') && html.includes('class="modal-dialog"'));
  const script = await read('hub/public/app.js');
  assert.ok(!script.includes('window.confirm('), 'Disconnect must use the same themed modal system.');
  assert.ok(script.includes("$('#sidebar').inert"), 'Closed mobile navigation must not leave offscreen links in the keyboard tab order.');
});

test('sidebar entries address isolated workspace pages with preserved routes, hidden panels and two-lane visibility', async () => {
  const html = await read('hub/public/index.html'); const script = await read('hub/public/app.js'); const css = await read('hub/public/hub.css');
  assert.ok(html.includes('data-page="overview"'));
  assert.ok(html.includes('data-page="accounts"'));
  assert.ok(script.includes('const workspaceRoutes'));
  assert.ok(script.includes('element.hidden = element.dataset.page !== page'));
  assert.ok(script.includes("window.addEventListener('popstate'"));
  assert.ok(script.includes("lanes.id = 'scheduler-lanes'"));
  assert.ok(css.includes('.workspace-layout [hidden]'));
});

test('dashboard redesign groups actions with filters, preserves original operations and exposes accessible mobile navigation', async () => {
  const html = await read('hub/public/index.html');
  const script = await read('hub/public/app.js');
  const css = await read('hub/public/hub.css');
  for (const id of ['sidebar-close', 'sidebar-backdrop', 'workspace-title', 'reset-account-filters', 'account-empty-title', 'account-empty-description', 'profile-summary']) {
    assert.ok(html.includes(`id="${id}"`), id);
  }
  assert.ok(html.indexOf('id="stats"') < html.indexOf('id="scheduler-heading"'));
  assert.ok(html.indexOf('id="accounts-heading"') < html.indexOf('id="sync-all"'));
  assert.ok(html.includes('class="filter-label">Tìm tài khoản'));
  assert.ok(html.includes('class="panel-notes"'));
  assert.ok(script.includes("$('.admin-shell').inert = true"));
  assert.ok(script.includes("event.key === 'Tab'"));
  assert.ok(script.includes("$('#reset-account-filters').addEventListener"));
  assert.ok(css.includes('position: sticky; top: 0; z-index: 2'));
  assert.ok(css.includes('prefers-reduced-motion'));
});

test('statistics filter account rows using native buttons with announced selection and matching manual filter choices', async () => {
  const html = await read('hub/public/index.html');
  const script = await read('hub/public/app.js');
  const css = await read('hub/public/hub.css');
  assert.ok(html.includes('id="accounts-heading" class="heading-icon" tabindex="-1"'));
  assert.ok(html.includes('value="managed-profiles"'));
  assert.ok(html.includes('value="family-slots"'));
  assert.ok(html.includes('id="account-filter-state"'));
  assert.ok(script.includes("node('button', 'glass-card stat-card')"));
  assert.ok(script.includes("card.setAttribute('aria-controls', 'accounts')"));
  assert.ok(script.includes("card.setAttribute('aria-pressed'"));
  assert.ok(css.includes('.stat-card[aria-pressed="true"]'));
});

test('third statistic reports lost-plan sessions with the same filter as its click action, retaining the manual AI filter', async () => {
  const script = await read('hub/public/app.js');
  const html = await read('hub/public/index.html');
  assert.ok(script.includes("lost: 'lost'"));
  assert.ok(script.includes("['Phiên bị mất gói', filterAccountsByStatus(state.accounts, 'lost').length"));
  assert.ok(script.includes('Không gồm tài khoản miễn phí từ đầu hoặc chưa đọc được gói.'));
  assert.ok(!script.includes('Phiên có tên gói AI'));
  assert.ok(!script.includes("ai: 'ai'"));
  assert.ok(html.includes('value="lost"'));
  assert.ok(html.includes('value="ai"'));
});

test('SVG icon component uses currentColor strokes without multicolor palettes or unsafe HTML creation', async () => {
  const text = await read('extension/lib/icons.js');
  assert.ok(text.includes("stroke: 'currentColor'"));
  assert.ok(text.includes("fill: 'none'"));
  assert.ok(!/#[a-f\d]{3,8}\b|rgba?\(|hsla?\(|innerHTML\s*=|\bfetch\s*\(/i.test(text));
});

test('toolbar extension PNG icons are monochrome at every bundled resolution', async () => {
  for (const size of [16, 32, 48, 128]) {
    const png = await readFile(new URL(`extension/icons/icon${size}.png`, root));
    const chunks = []; let offset = 8;
    while (offset < png.length) {
      const length = png.readUInt32BE(offset); const type = png.toString('ascii', offset + 4, offset + 8);
      if (type === 'IDAT') chunks.push(png.subarray(offset + 8, offset + 8 + length));
      offset += length + 12;
    }
    const pixels = inflateSync(Buffer.concat(chunks));
    for (let y = 0; y < size; y++) {
      const row = y * (size * 4 + 1); assert.equal(pixels[row], 0);
      for (let x = 0; x < size; x++) {
        const index = row + 1 + x * 4;
        assert.equal(pixels[index], pixels[index + 1]);
        assert.equal(pixels[index + 1], pixels[index + 2]);
      }
    }
  }
});

test('hub serves only allowlisted local theme/fonts/icons while retaining existing CSP and API boundaries', async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'gmail-center-theme-'));
  const hub = await createHub({ port: 0, directory, inventoryProvider: async () => [] });
  t.after(() => hub.close());
  const stylesheet = await fetch(`${hub.origin}/theme.css`);
  assert.equal(stylesheet.status, 200);
  assert.ok(stylesheet.headers.get('content-type').includes('text/css'));
  assert.ok(stylesheet.headers.get('content-security-policy').includes("script-src 'self'"));
  const css = await stylesheet.text();
  const font = css.match(/url\((fonts\/[^)]+)\)/)[1];
  const fontResponse = await fetch(`${hub.origin}/${font}`);
  assert.equal(fontResponse.status, 200);
  assert.ok(fontResponse.headers.get('content-type').startsWith('font/'));
  assert.ok((await fontResponse.arrayBuffer()).byteLength > 0);
  assert.equal((await fetch(`${hub.origin}/shared/icons.js`)).status, 200);
  const domainModule = await fetch(`${hub.origin}/shared/domain.js`);
  assert.equal(domainModule.status, 200);
  assert.ok(domainModule.headers.get('content-type').includes('text/javascript'));
  assert.ok((await domainModule.text()).includes('export function queueView'));
  assert.equal((await fetch(`${hub.origin}/queue.js`)).status, 404);
  assert.equal((await fetch(`${hub.origin}/fonts/not-a-theme-font.woff2`)).status, 404);
  assert.equal((await fetch(`${hub.origin}/fonts/theme-font-999999.woff2`)).status, 404);
  assert.equal((await fetch(`${hub.origin}/theme-package/demo.html`)).status, 404);
  assert.equal((await fetch(`${hub.origin}/data/hub-state.json`)).status, 404);
});