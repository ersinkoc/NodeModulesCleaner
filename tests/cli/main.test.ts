import {
  describe,
  it,
  expect,
  beforeEach,
  afterEach,
  vi,
  type Mock,
  type MockInstance,
} from 'vitest';
import * as fs from 'fs/promises';
import * as path from 'path';
import { main, readVersion } from '../../src/cli/index';
import { TEST_FIXTURES_DIR } from '../setup';

import pkg from '../../package.json';

const logged = () => (console.log as Mock).mock.calls.map((c) => c.join(' ')).join('\n');
const errored = () => (console.error as Mock).mock.calls.map((c) => c.join(' ')).join('\n');

async function project(root: string, name: string): Promise<string> {
  const nm = path.join(root, name, 'node_modules');
  await fs.mkdir(path.join(nm, 'dep'), { recursive: true });
  await fs.writeFile(path.join(root, name, 'package.json'), JSON.stringify({ name }));
  await fs.writeFile(
    path.join(nm, 'dep', 'package.json'),
    JSON.stringify({ name: 'dep', version: '2.0.0' })
  );
  await fs.writeFile(path.join(nm, 'dep', 'index.js'), Buffer.alloc(2048));
  return nm;
}

describe('nmc main()', () => {
  let root: string;
  let writeSpy: MockInstance;

  beforeEach(async () => {
    (console.log as Mock).mockClear();
    (console.error as Mock).mockClear();
    root = await fs.mkdtemp(path.join(TEST_FIXTURES_DIR, 'main-'));
    writeSpy = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
  });

  afterEach(() => writeSpy.mockRestore());

  it('--version prints the package.json version', async () => {
    expect(readVersion()).toBe(pkg.version);
    expect(await main(['--version'])).toBe(0);
    expect(logged()).toContain(`v${pkg.version}`);
  });

  it('--help and no arguments print help and exit 0', async () => {
    expect(await main([])).toBe(0);
    expect(await main(['--help'])).toBe(0);
    expect(logged()).toContain('Usage: nmc <command>');
  });

  it("<command> --help prints that command's options", async () => {
    expect(await main(['clean', '--help'])).toBe(0);
    expect(logged()).toContain('Usage: nmc clean');
    expect(logged()).toContain('--dry-run');
  });

  it('scan reports directories it could not read (count; paths with --verbose / --json)', async () => {
    if (typeof process.getuid === 'function' && process.getuid() === 0) return; // root reads everything
    await project(root, 'ok');
    const locked = path.join(root, 'locked');
    await fs.mkdir(path.join(locked, 'app', 'node_modules'), { recursive: true });
    await fs.chmod(locked, 0o000);
    try {
      expect(await main(['scan', root])).toBe(0);
      expect(logged()).toContain('1 directory could not be read and was skipped');
      expect(logged()).not.toContain(locked);
      expect(await main(['scan', root, '--verbose'])).toBe(0);
      expect(logged()).toContain(locked);
      (console.log as Mock).mockClear();
      expect(await main(['scan', root, '--json'])).toBe(0);
      expect(JSON.parse(logged())).toHaveLength(1);
      expect(errored()).toContain(locked);
    } finally {
      await fs.chmod(locked, 0o755);
    }
  });

  it('unknown commands exit 2', async () => {
    expect(await main(['bogus'])).toBe(2);
    expect(errored()).toContain('Unknown command: bogus');
  });

  it('unknown options exit 2 instead of being ignored', async () => {
    const nm = await project(root, 'a');
    expect(await main(['clean', root, '--all', '--force', '--dryrun'])).toBe(2);
    expect(errored()).toContain('Unknown option: --dryrun');
    await expect(fs.access(nm)).resolves.toBeUndefined();
  });

  it('non-numeric values exit 2', async () => {
    expect(await main(['clean', root, '--age', 'old'])).toBe(2);
    expect(errored()).toContain('expects a number');
  });

  it('scan --json writes only JSON to stdout', async () => {
    await project(root, 'a');
    await project(root, 'b');

    expect(await main(['scan', root, '--json', '--limit', '1'])).toBe(0);
    const out = (console.log as Mock).mock.calls;
    expect(out).toHaveLength(1);
    const parsed = JSON.parse(out[0]![0]);
    expect(parsed).toHaveLength(1);
    expect(parsed[0].packageCount).toBe(1);
  });

  it('scan prints a table and summary', async () => {
    await project(root, 'a');
    expect(await main(['scan', root, '--sort', 'name'])).toBe(0);
    expect(logged()).toContain('Total node_modules');
  });

  it('scan --min-size filters small trees', async () => {
    await project(root, 'a');
    expect(await main(['scan', root, '--json', '--min-size', '1'])).toBe(0);
    expect((console.log as Mock).mock.calls[0]![0]).toBe('[]');
  });

  it('analyze --json honours --size-threshold and --min-size', async () => {
    await project(root, 'a');
    expect(await main(['analyze', root, '--json', '--size-threshold', '1'])).toBe(0);
    expect(JSON.parse((console.log as Mock).mock.calls[0]![0]).statistics.totalNodeModules).toBe(0);

    (console.log as Mock).mockClear();
    expect(await main(['analyze', root, '--json', '--min-size', '0'])).toBe(0);
    expect(JSON.parse((console.log as Mock).mock.calls[0]![0]).statistics.totalNodeModules).toBe(1);
  });

  it('analyze prints duplicates and writes a report', async () => {
    await project(root, 'a');
    await project(root, 'b');
    const report = path.join(root, 'report.txt');

    expect(await main(['analyze', root, '--report', report])).toBe(0);
    expect(logged()).toContain('Duplicate Packages');
    await expect(fs.readFile(report, 'utf8')).resolves.toContain('NODE_MODULES ANALYSIS REPORT');
  });

  it('analyze --json --report also writes the report (was: silently skipped)', async () => {
    await project(root, 'a');
    const report = path.join(root, 'report.txt');

    expect(await main(['analyze', root, '--json', '--report', report])).toBe(0);
    await expect(fs.readFile(report, 'utf8')).resolves.toContain('NODE_MODULES ANALYSIS REPORT');
    // stdout is still only the JSON document; the confirmation goes to stderr
    const out = (console.log as Mock).mock.calls;
    expect(out).toHaveLength(1);
    expect(() => JSON.parse(out[0]![0]) as unknown).not.toThrow();
    expect(errored()).toContain(`Report saved to: ${report}`);
  });

  it('scan --limit shortens the list, not the summary (was: limited count with full totals)', async () => {
    await project(root, 'a');
    await project(root, 'b');
    await project(root, 'c');

    expect(await main(['scan', root, '--limit', '1'])).toBe(0);
    expect(logged()).toContain('Total node_modules: 3');
    expect(logged()).toContain('Total packages: 3');
    expect(['a', 'b', 'c'].filter((name) => logged().includes(path.join(root, name)))).toHaveLength(
      1
    );
  });

  it('clean --dry-run via main deletes nothing', async () => {
    const nm = await project(root, 'a');
    expect(await main(['clean', root, '--all', '--dry-run', '--force'])).toBe(0);
    await expect(fs.access(nm)).resolves.toBeUndefined();
    expect(logged()).toContain('Would clean: 1');
  });
});
