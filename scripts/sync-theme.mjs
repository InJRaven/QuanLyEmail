import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const destination = path.join(root, 'extension');
const fontsDirectory = path.join(destination, 'fonts');
await mkdir(fontsDirectory, { recursive: true });
const stylesheetUrl = 'https://fonts.googleapis.com/css2?family=Be+Vietnam+Pro:wght@400;500;600;700;800&family=Inter:wght@400;500;600;700;800;900&family=JetBrains+Mono:wght@500;600;700;800&display=swap';
const headers = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36' };
async function download(url) {
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw new Error(`${response.status}: ${url}`);
  return response;
}
let faces = await (await download(stylesheetUrl)).text();
const sources = [...new Set([...faces.matchAll(/url\((https:\/\/fonts\.gstatic\.com\/[^)]+)\)/g)].map(match => match[1]))];
await Promise.all(sources.map(async (url, index) => {
  const extension = new URL(url).pathname.split('.').at(-1);
  const name = `theme-font-${String(index + 1).padStart(2, '0')}.${extension}`;
  await writeFile(path.join(fontsDirectory, name), Buffer.from(await (await download(url)).arrayBuffer()));
  faces = faces.split(url).join(`fonts/${name}`);
}));
await Promise.all(['inter', 'bevietnampro', 'jetbrainsmono'].map(async family => {
  const license = await (await download(`https://raw.githubusercontent.com/google/fonts/main/ofl/${family}/OFL.txt`)).text();
  await writeFile(path.join(fontsDirectory, `${family}-OFL.txt`), license);
}));
const theme = await readFile(path.join(root, 'theme-package', 'theme.css'), 'utf8');
const core = theme.replace(/^@import url\([^\n]+\);\s*$/m, '/* Fonts are bundled above for offline use and extension CSP. */');
if (/@import|https?:\/\//.test(core)) throw new Error('Unexpected remote resource in the supplied theme.');
await writeFile(path.join(destination, 'theme.css'), `/* Generated from theme-package/theme.css by scripts/sync-theme.mjs. Do not edit tokens here. */\n${faces}\n/* BEGIN SUPPLIED DESIGN SYSTEM */\n${core}`);
console.log(`Bundled NanLux design system and ${sources.length} local font files; original theme-package is unchanged.`);