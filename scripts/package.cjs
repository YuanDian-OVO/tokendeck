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

function signWindowsExecutable(exePath, thumbprint, timestampServer) {
  if (!/^[0-9a-f]{40}$/i.test(thumbprint)) {
    throw new Error('TOKENDECK_SIGN_THUMBPRINT must be a 40-character hexadecimal certificate thumbprint.');
  }
  const quote = (value) => `'${String(value).replace(/'/g, "''")}'`;
  const command = [
    "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8",
    "$ErrorActionPreference = 'Stop'",
    `$cert = Get-Item -LiteralPath ${quote(`Cert:\\CurrentUser\\My\\${thumbprint}`)}`,
    "if (-not $cert.HasPrivateKey) { throw 'The signing certificate has no private key.' }",
    `$null = Set-AuthenticodeSignature -FilePath ${quote(exePath)} -Certificate $cert -HashAlgorithm SHA256 -TimestampServer ${quote(timestampServer)}`,
    `$check = Get-AuthenticodeSignature -LiteralPath ${quote(exePath)}`,
    "if ($null -eq $check.SignerCertificate -or $check.SignerCertificate.Thumbprint -ne $cert.Thumbprint) { throw 'Signature verification failed.' }",
    "if ($null -eq $check.TimeStamperCertificate) { throw 'The Authenticode timestamp is missing.' }",
    "[pscustomobject]@{ Status = $check.Status.ToString(); Subject = $check.SignerCertificate.Subject; Thumbprint = $check.SignerCertificate.Thumbprint; Timestamp = $check.TimeStamperCertificate.Subject } | ConvertTo-Json -Compress"
  ].join('\n');
  const encoded = Buffer.from(command, 'utf16le').toString('base64');
  const result = spawnSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
    { encoding: 'utf8', windowsHide: true, timeout: 180000 }
  );
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`Failed to sign ${exePath}: ${(result.stderr || result.stdout || '').trim()}`);
  }
  return JSON.parse((result.stdout || '').trim().split(/\r?\n/).pop());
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
  const thumbprint = (process.env.TOKENDECK_SIGN_THUMBPRINT || '').trim();
  let signature = null;
  if (thumbprint) {
    const timestampServer =
      process.env.TOKENDECK_SIGN_TIMESTAMP_URL || 'http://timestamp.digicert.com';
    signature = signWindowsExecutable(
      path.join(packagedDir, 'TokenDeck.exe'),
      thumbprint,
      timestampServer
    );
  }
  const artifactKind = signature ? 'self-signed' : 'unsigned';
  const zipPath = path.join(out, `TokenDeck-${pkg.version}-win32-x64-${artifactKind}.zip`);
  createZip(packagedDir, zipPath);
  const sha256 = crypto.createHash('sha256').update(fs.readFileSync(zipPath)).digest('hex').toUpperCase();

  console.log(`Packaged: ${appPaths.join(', ')}`);
  console.log(`Archive: ${zipPath} (${fs.statSync(zipPath).size} bytes)`);
  console.log(`SHA-256: ${sha256}`);
  if (signature) {
    console.log(`Authenticode: ${signature.Subject} / ${signature.Thumbprint}`);
    console.log(`Timestamp: ${signature.Timestamp}`);
    console.log(`Validation status: ${signature.Status} (self-signed development certificate, not a public trust anchor)`);
    console.log('Self-signed development build created. Validate it with:');
  } else {
    console.log('Unsigned build created. Validate it with:');
  }
  console.log('  npm run test:e2e:noargs');
  console.log('  $env:TOKENDECK_E2E_EXE="<path to TokenDeck.exe>"; npm run test:e2e');
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
