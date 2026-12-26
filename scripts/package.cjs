const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { packager } = require('@electron/packager');

const root = path.resolve(__dirname, '..');
const pkg = require(path.join(root, 'package.json'));
const out = path.join(root, 'release');

function createZip(sourceDir, destination) {
  fs.rmSync(destination, { force: true });
  const quote = (value) => `'${String(value).replace(/'/g, "''")}'`;
  const command = [
    "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8",
    "$ErrorActionPreference = 'Stop'",
    `Compress-Archive -LiteralPath ${quote(sourceDir)} -DestinationPath ${quote(destination)} -CompressionLevel Optimal -Force`
  ].join('\n');
  const encoded = Buffer.from(command, 'utf16le').toString('base64');
  const result = spawnSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
    { stdio: 'inherit' }
  );
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`Failed to create ${destination} (PowerShell exit code ${result.status}).`);
  }
}

async function main() {
  if (!fs.existsSync(path.join(root, 'dist', 'renderer', 'index.html'))) {
    throw new Error('Run "npm run build" before packaging.');
  }

  const appPaths = await packager({
    dir: root,
    out,
    overwrite: true,
    platform: 'win32',
    arch: 'x64',
    name: 'TokenDeck',
    executableName: 'TokenDeck',
    appVersion: pkg.version,
    electronVersion: '45.8.2',
    asar: true,
    prune: true,
    ignore: [
      /[\\/](?:\.tmp|docs|tests|release|scripts)(?:[\\/]|$)/,
      /[\\/](?:PROJECT|RESEARCH)\.md$/,
      /[\\/](?:README|SECURITY)\.md$/,
    ],
  });

  const packagedDir = appPaths[0];
  const zipPath = path.join(out, `TokenDeck-${pkg.version}-win32-x64-unsigned.zip`);
  createZip(packagedDir, zipPath);
  const sha256 = crypto.createHash('sha256').update(fs.readFileSync(zipPath)).digest('hex').toUpperCase();

  console.log(`Packaged: ${appPaths.join(', ')}`);
  console.log(`Archive: ${zipPath} (${fs.statSync(zipPath).size} bytes)`);
  console.log(`SHA-256: ${sha256}`);
  console.log('Unsigned build created. Validate it with:');
  console.log('  npm run test:e2e:noargs');
  console.log('  $env:TOKENDECK_E2E_EXE="<path to TokenDeck.exe>"; npm run test:e2e');
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
