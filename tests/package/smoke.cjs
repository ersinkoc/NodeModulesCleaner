// Runs against the installed archive (see scripts/check-package.mjs).
// Every deletion targets a fixture inside a fresh mkdtemp directory.
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const nmc = require('@oxog/nmc');
const manifest = require('@oxog/nmc/package.json');
const pkgDir = path.dirname(require.resolve('@oxog/nmc/package.json'));
const bin = path.join(pkgDir, manifest.bin.nmc);

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nmc-smoke-'));
  const nm = path.join(root, 'app', 'node_modules');
  fs.mkdirSync(path.join(nm, 'dep'), { recursive: true });
  fs.writeFileSync(path.join(root, 'app', 'package.json'), '{"name":"app"}');
  fs.writeFileSync(path.join(nm, 'dep', 'package.json'), '{"name":"dep","version":"1.0.0"}');
  return { root, nm };
}

const cli = (args) =>
  spawnSync(process.execPath, [bin, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });

(async () => {
  // The web UI script ships with the package.
  assert.ok(
    fs.existsSync(path.join(pkgDir, 'web-ui', 'public', 'app.js')),
    'web-ui/public/app.js missing'
  );

  // bin --help / --version
  const help = cli(['--help']);
  assert.equal(help.status, 0);
  assert.match(help.stdout, /Usage: nmc <command>/);
  const version = cli(['--version']);
  assert.equal(version.status, 0);
  assert.equal(version.stdout.trim(), `NodeModulesCleaner v${manifest.version}`);
  assert.equal(cli(['bogus']).status, 2);

  const { root, nm } = fixture();
  try {
    // Library API
    const results = await nmc.scanner.scan(root);
    assert.equal(results.length, 1);
    assert.equal(results[0].path, nm);
    const dry = await nmc.cleaner.clean([nm], { dryRun: true });
    assert.deepEqual(dry.wouldClean, [nm]);
    assert.ok(fs.existsSync(nm));

    // CLI: --dry-run never deletes; without a terminal and without --force nothing is deleted.
    assert.equal(cli(['clean', root, '--all', '--dry-run', '--force']).status, 0);
    assert.ok(fs.existsSync(nm), 'dry run deleted node_modules');
    assert.equal(cli(['clean', root, '--all']).status, 1);
    assert.ok(fs.existsSync(nm), 'deleted without confirmation');
    assert.equal(cli(['clean', root, '--all', '--force', '--dryrun']).status, 2);
    assert.ok(fs.existsSync(nm), 'typo flag was ignored');

    // scan --json is pure JSON on stdout
    const scan = cli(['scan', root, '--json']);
    assert.equal(scan.status, 0);
    assert.equal(JSON.parse(scan.stdout)[0].path, nm);

    // Real deletion with --force
    assert.equal(cli(['clean', root, '--all', '--force']).status, 0);
    assert.ok(!fs.existsSync(nm));
    assert.ok(fs.existsSync(path.join(root, 'app', 'package.json')));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
  console.log('smoke.cjs ok');
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
