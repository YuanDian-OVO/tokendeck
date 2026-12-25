const path = require('node:path');
const fs = require('node:fs');
const { packager } = require('@electron/packager');

const root = path.resolve(__dirname, '..');
const pkg = require(path.join(root, 'package.json'));
const out = path.join(root, 'release');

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
    ],
  });

  console.log(`Packaged: ${appPaths.join(', ')}`);
  console.log('Unsigned directory build created. Validate it with:');
  console.log('  $env:TOKENDECK_E2E_EXE="<path to TokenDeck.exe>"; npm run test:e2e');
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
