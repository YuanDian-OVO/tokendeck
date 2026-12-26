'use strict';

/**
 * Packaged no-argument launch smoke test.
 *
 * The release zip is extracted outside this workspace (files inside a
 * workspace-write directory can inherit a Low integrity label on Windows).
 * TokenDeck is then started with NO command-line arguments. A fresh data
 * directory is supplied through TOKENDECK_DATA_DIR so a real user's
 * %APPDATA%\TokenDeck is never touched. We verify the main-process command
 * line, the window, and that startup created the expected data files.
 */
const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const pkg = require(path.join(root, 'package.json'));
const zipPath = path.join(root, 'release', `TokenDeck-${pkg.version}-win32-x64-self-signed.zip`);

function powerShell(command) {
  const encoded = Buffer.from(
    `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8\n$ErrorActionPreference = 'Stop'\n${command}`,
    'utf16le'
  ).toString('base64');
  const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 30000
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`PowerShell failed (${result.status}): ${(result.stderr || result.stdout || '').trim()}`);
  }
  return (result.stdout || '').trim();
}

function processInfo(pid) {
  const raw = powerShell(`
$p = Get-Process -Id ${pid} -ErrorAction SilentlyContinue
if ($null -eq $p) { 'null' } else {
  $c = Get-CimInstance Win32_Process -Filter "ProcessId = ${pid}"
  [pscustomobject]@{ Id = $p.Id; Title = $p.MainWindowTitle; Responding = $p.Responding; CommandLine = $c.CommandLine } | ConvertTo-Json -Compress
}`);
  return raw === 'null' ? null : JSON.parse(raw);
}

async function poll(condition, timeoutMs, label) {
  const deadline = Date.now() + timeoutMs;
  let last;
  while (Date.now() < deadline) {
    last = await condition();
    if (last) return last;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Timed out after ${timeoutMs} ms waiting for ${label}.`);
}

function findExe(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const found = findExe(full);
      if (found) return found;
    } else if (entry.name === 'TokenDeck.exe') {
      return full;
    }
  }
  return null;
}

async function main() {
  assert.equal(process.platform, 'win32', 'this smoke test targets Windows release builds');
  assert.ok(fs.existsSync(zipPath), `Missing ${zipPath}. Run "npm run package" first.`);

  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'tokendeck-noargs-'));
  const extractDir = path.join(tempRoot, 'extracted');
  fs.mkdirSync(extractDir, { recursive: true });
  const profileDir = path.join(tempRoot, 'profile');
  fs.mkdirSync(profileDir, { recursive: true });

  let child = null;
  let success = false;
  try {
    const quote = (value) => `'${String(value).replace(/'/g, "''")}'`;
    powerShell(`Expand-Archive -LiteralPath ${quote(zipPath)} -DestinationPath ${quote(extractDir)} -Force`);

    const exe = findExe(extractDir);
    assert.ok(exe, 'release zip should contain TokenDeck.exe');
    assert.ok(
      !path.resolve(exe).toLowerCase().startsWith(root.toLowerCase() + path.sep),
      'the extracted executable must be outside the workspace (no inherited Low integrity label)'
    );

    const childEnv = { ...process.env };
    delete childEnv.ELECTRON_RUN_AS_NODE;
    childEnv.TOKENDECK_DATA_DIR = profileDir;

    // No args at all: this is the product a user gets after extracting the zip.
    child = spawn(exe, [], {
      cwd: path.dirname(exe),
      env: childEnv,
      detached: true,
      stdio: 'ignore',
      windowsHide: false
    });
    child.unref();
    const pid = child.pid;
    assert.ok(pid, 'the packaged app should have spawned');

    const info = await poll(async () => {
      const current = processInfo(pid);
      return current && current.Title && current.Title.includes('TokenDeck') ? current : null;
    }, 45000, 'the TokenDeck main window');

    assert.equal(info.Responding, true, 'the main window should be responding');

    const commandLine = String(info.CommandLine || '').trim();
    const commandExe = commandLine.replace(/^"(.*)"$/, '$1');
    assert.equal(
      path.resolve(commandExe).toLowerCase(),
      path.resolve(exe).toLowerCase(),
      `the main process command line must contain only the exe path (got: ${commandLine})`
    );

    await poll(
      () => fs.existsSync(path.join(profileDir, 'vault.json')) && fs.existsSync(path.join(profileDir, 'usage.json')),
      10000,
      'vault.json and usage.json in the isolated data directory'
    );
    const vault = JSON.parse(fs.readFileSync(path.join(profileDir, 'vault.json'), 'utf8'));
    assert.equal(vault.version, 1);
    assert.equal(Array.isArray(vault.keys) && vault.keys.length, 0);

    success = true;
    console.log(
      `TokenDeck packaged no-args launch PASSED: extracted outside workspace -> no CLI arguments -> window "${info.Title}" -> isolated userData initialized (vault.json, usage.json).`
    );
  } finally {
    if (child && child.pid) {
      spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
      const deadline = Date.now() + 8000;
      while (Date.now() < deadline) {
        if (!processInfo(child.pid)) break;
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
    }
    if (success) {
      try {
        fs.rmSync(tempRoot, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 });
      } catch (error) {
        console.warn(`Warning: could not remove temporary test directory ${tempRoot}: ${error.message}`);
      }
    } else {
      console.error(`No-args launch failed; temporary files kept at ${tempRoot}`);
    }
  }
}

main().catch((error) => {
  console.error(error && error.stack ? error.stack : error);
  process.exitCode = 1;
});
