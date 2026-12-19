// Is Google Chrome installed on this computer? The setup checklist's "Chrome for agents" item reads it from
// GET /api/setup (`chrome`, server/routes/system.ts). Chrome on purpose: the item is about the person's own Chrome
// (tabs and sign-ins), so Chromium and Playwright's browser do not count (findChrome in browser.ts counts them for the
// server browser, which is another question). Linux: the packages' paths (deb, rpm) and the PATH; a snap or flatpak
// install is not found. Everything else keeps the macOS check it always had.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const LINUX_BINS = ['/usr/bin/google-chrome-stable', '/usr/bin/google-chrome', '/opt/google/chrome/chrome'];
const LINUX_NAMES = ['google-chrome-stable', 'google-chrome'];

export type ChromeLookup = {
  platform?: NodeJS.Platform;
  home?: string;
  /** The PATH to search on Linux (default: this process's). */
  pathEnv?: string;
  exists?: (file: string) => boolean;
};

export function chromeInstalled(o: ChromeLookup = {}): boolean {
  const exists = o.exists ?? fs.existsSync;
  if ((o.platform ?? process.platform) === 'linux') {
    if (LINUX_BINS.some((p) => exists(p))) return true;
    const dirs = (o.pathEnv ?? process.env.PATH ?? '').split(path.delimiter).filter(Boolean);
    return dirs.some((dir) => LINUX_NAMES.some((name) => exists(path.join(dir, name))));
  }
  const home = o.home ?? os.homedir();
  return exists('/Applications/Google Chrome.app') || exists(path.join(home, 'Applications/Google Chrome.app'));
}
