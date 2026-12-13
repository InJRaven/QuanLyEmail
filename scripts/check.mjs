import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';

const root = fileURLToPath(new URL('../', import.meta.url));
async function walk(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const paths = await Promise.all(entries.map(entry => entry.isDirectory() ? walk(path.join(directory, entry.name)) : [path.join(directory, entry.name)]));
  return paths.flat();
}

const extension = path.join(root, 'extension');
const files = [...await walk(extension), ...await walk(path.join(root, 'hub')), ...await walk(path.join(root, 'scripts')), ...await walk(path.join(root, 'tests'))];
const manifest = JSON.parse(await readFile(path.join(extension, 'manifest.json'), 'utf8'));
const dashboard = await readFile(path.join(root, 'hub', 'public', 'index.html'), 'utf8');
const generatedTheme = await readFile(path.join(extension, 'theme.css'), 'utf8');
const suppliedTheme = await readFile(path.join(root, 'theme-package', 'theme.css'), 'utf8');
const expectedCore = suppliedTheme.replace(/^@import url\([^\n]+\);\s*$/m, '/* Fonts are bundled above for offline use and extension CSP. */');
assert.ok(generatedTheme.endsWith(expectedCore), 'Generated theme must preserve supplied tokens and components.');
assert.ok(!/@import\s|https?:\/\//.test(generatedTheme), 'Theme fonts and styles must load locally.');
for (const match of generatedTheme.matchAll(/url\((fonts\/[^)]+)\)/g)) assert.ok((await stat(path.join(extension, match[1]))).isFile(), `Missing local font: ${match[1]}`);
assert.ok(!/memory-settings|memory-once|resource-memory|\bRAM\b|\bMiB\b|\bGiB\b/.test(dashboard), 'Dashboard must not expose retired RAM controls.');
assert.equal(manifest.manifest_version, 3);
assert.deepEqual(manifest.permissions, ['storage', 'scripting', 'alarms', 'background', 'activeTab']);
assert.deepEqual(manifest.optional_permissions, ['webNavigation']);
assert.ok(Number(manifest.minimum_chrome_version) >= 120);
assert.deepEqual(manifest.host_permissions, ['http://127.0.0.1/*'], 'Only the local hub is required. Google domains must remain optional.');
assert.ok(manifest.optional_host_permissions.includes('https://accounts.google.com/*'));
assert.ok(manifest.optional_host_permissions.includes('https://ogs.google.com/*'), 'Menu iframe access must be requested explicitly, not required persistently.');
assert.ok(!manifest.content_scripts, 'Do not inject into Google pages automatically.');
assert.ok(!manifest.externally_connectable, 'No external websites may message this extension.');
for (const reference of [manifest.background.service_worker, manifest.action.default_popup, manifest.options_page]) {
  assert.ok((await stat(path.join(extension, reference))).isFile(), `Missing manifest reference: ${reference}`);
}
for (const [size, reference] of Object.entries(manifest.icons)) {
  const png = await readFile(path.join(extension, reference));
  assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.equal(png.readUInt32BE(16), Number(size));
  assert.equal(png.readUInt32BE(20), Number(size));
}

for (const file of files) {
  if (!/\.(?:js|mjs|html|css|json|ps1)$/.test(file)) continue;
  const text = await readFile(file, 'utf8');
  assert.ok(!text.includes('\uFFFD'), `${file}: invalid UTF-8 replacement character`);
  if (file.startsWith(extension) || file.startsWith(path.join(root, 'hub'))) {
    assert.ok(!/\b(?:freemem|totalmem|memorySnapshot)\s*\(/.test(text), `${file}: retired RAM monitoring must not be called.`);
  }
  if (/\.(?:js|mjs)$/.test(file)) {
    const result = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
    assert.equal(result.status, 0, `${file}\n${result.stderr}`);
  }
  if (!file.startsWith(extension) && !file.startsWith(path.join(root, 'hub', 'public'))) continue;
  if (/\.js$/.test(file)) {
    assert.ok(!/\.innerHTML\s*=|insertAdjacentHTML\s*\(|\beval\s*\(|new Function\s*\(/.test(text), `${file}: unsafe code / HTML insertion`);
    assert.ok(!/\bdocument\.cookie\b|chrome\.cookies|XMLHttpRequest|sendBeacon|WebSocket/.test(text), `${file}: must not read cookies or use hidden network transports`);
    if (!['sync-engine.js', 'app.js', 'manage.js'].includes(path.basename(file))) assert.ok(!/\bfetch\s*\(/.test(text), `${file}: only sync-engine and dashboard clients may call the local API`);
    for (const match of text.matchAll(/(?:^\s*(?:import|export)\s*(?:[^'";]*?\bfrom\s*)?|\bimport\s*\(\s*)['"]([^'"]+)['"]/gm)) {
      assert.ok(match[1].startsWith('.'), `${file}: remote or third-party import`);
      const resolved = file.startsWith(path.join(root, 'hub', 'public')) && match[1].startsWith('./shared/') ? path.join(extension, 'lib', path.basename(match[1])) : path.resolve(path.dirname(file), match[1]);
      assert.ok((await stat(resolved)).isFile());
    }
  }
  if (/\.html$/.test(file)) {
    assert.ok(!/\son\w+\s*=|javascript:/i.test(text), `${file}: inline event handler`);
    const ids = [...text.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]);
    assert.equal(new Set(ids).size, ids.length, `${file}: duplicate IDs`);
    for (const match of text.matchAll(/(?:src|href)="([^"]+)"/g)) {
      if (match[1].startsWith('#')) continue;
      if (file.startsWith(path.join(root, 'hub', 'public')) && ['/', '/center', '/center/invite', 'api/export.csv', 'api/export.json', '/api/manage/export.json', '/api/manage/export.csv'].includes(match[1])) continue;
      if (/^\/examples\/subscriptions\.(csv|json)$/.test(match[1])) {
        assert.ok((await stat(path.join(root, match[1]))).isFile());
        continue;
      }
      assert.ok(!/^(?:https?:)?\/\//i.test(match[1]), `${file}: remote resource`);
      const resource = file.startsWith(path.join(root, 'hub', 'public')) && ['styles.css', 'theme.css'].includes(match[1]) ? path.join(extension, match[1]) : path.resolve(path.dirname(file), match[1]);
      assert.ok((await stat(resource)).isFile(), `Missing resource ${match[1]}`);
    }
  }
}
console.log(`OK: syntax, manifest, local resources, safe DOM, no remote libraries / cookie access (${files.length} files).`);
