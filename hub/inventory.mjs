import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';

// Read browser profile names only, never Cookies, Login Data, or session files.
export async function discoverProfiles(localAppData = process.env.LOCALAPPDATA) {
  if (!localAppData) return [];
  const profiles = [];
  for (const [browser, relative] of [
    ['Chrome', 'Google/Chrome/User Data'],
    ['Edge', 'Microsoft/Edge/User Data'],
    ['Brave', 'BraveSoftware/Brave-Browser/User Data'],
    ['Chromium', 'Chromium/User Data'],
    ['Cốc Cốc', 'CocCoc/Browser/User Data'],
  ]) {
    try {
      const directory = path.join(localAppData, relative);
      const metadata = JSON.parse(await readFile(path.join(directory, 'Local State'), 'utf8'));
      for (const [folder, info] of Object.entries(metadata.profile?.info_cache || {})) {
        if (folder !== 'Default' && !/^Profile \d+$/.test(folder)) continue;
        profiles.push({
          id: createHash('sha256').update(`${browser}:${directory}:${folder}`).digest('hex').slice(0, 24),
          browser, folder, name: String(info.name || folder).slice(0, 100),
        });
      }
    } catch { /* Browser is not installed, uses a custom data folder, or metadata is unavailable. */ }
  }
  return profiles;
}