'use strict';

/**
 * Launch Electron with the bundled binary. Some IDE terminals export
 * ELECTRON_RUN_AS_NODE=1; that turns Electron into plain Node and prevents a
 * window from ever appearing. Remove it for the child process so `npm start`
 * and the DPAPI self-test behave the same in every terminal.
 */
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const electronPath = require('electron');

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;

const args = process.argv.slice(2);
if (!args.some((arg) => arg === '--user-data-dir' || arg.startsWith('--user-data-dir='))) {
  // Keep development profiles inside the workspace. This is also a practical
  // fallback on locked-down machines where Electron's default userData path
  // is not writable and Chromium exits before app.whenReady().
  const profileDir = path.join(__dirname, '..', '.tmp', 'electron-profile');
  fs.mkdirSync(profileDir, { recursive: true });
  args.unshift(`--user-data-dir=${profileDir}`);
}
const result = spawnSync(electronPath, args, {
  cwd: process.cwd(),
  env,
  stdio: 'inherit'
});

if (result.error) {
  console.error(`无法启动 Electron：${result.error.message}`);
  process.exit(1);
}
process.exit(result.status === null ? 1 : result.status);
