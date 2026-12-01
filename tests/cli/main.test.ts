import * as fs from 'fs/promises';
import * as path from 'path';
import { main, readVersion } from '../../src/cli/index';
import { TEST_FIXTURES_DIR } from '../setup';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const pkg = require('../../package.json');

const logged = () => (console.log as jest.Mock).mock.calls.map(c => c.join(' ')).join('\n');
const errored = () => (console.error as jest.Mock).mock.calls.map(c => c.join(' ')).join('\n');

async function project(root: string, name: string): Promise<string> {
  const nm = path.join(root, name, 'node_modules');
  await fs.mkdir(path.join(nm, 'dep'), { recursive: true });
  await fs.writeFile(path.join(root, name, 'package.json'), JSON.stringify({ name }));
  await fs.writeFile(path.join(nm, 'dep', 'package.json'), JSON.stringify({ name: 'dep', version: '2.0.0' }));
  await fs.writeFile(path.join(nm, 'dep', 'index.js'), Buffer.alloc(2048));
  return nm;
}

describe('nmc main()', () => {
  let root: string;
  let writeSpy: jest.SpyInstance;

  beforeEach(async () => {
    (console.log as jest.Mock).mockClear();
    (console.error as jest.Mock).mockClear();
    root = await fs.mkdtemp(path.join(TEST_FIXTURES_DIR, 'main-'));
    writeSpy = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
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

  it('<command> --help prints that command\'s options', async () => {
    expect(await main(['clean', '--help'])).toBe(0);
    expect(logged()).toContain('Usage: nmc clean');
    expect(logged()).toContain('--dry-run');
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
    const out = (console.log as jest.Mock).mock.calls;
    expect(out).toHaveLength(1);
    const parsed = JSON.parse(out[0][0]);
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
    expect((console.log as jest.Mock).mock.calls[0][0]).toBe('[]');
  });

  it('analyze --json honours --size-threshold and --min-size', async () => {
    await project(root, 'a');
    expect(await main(['analyze', root, '--json', '--size-threshold', '1'])).toBe(0);
    expect(JSON.parse((console.log as jest.Mock).mock.calls[0][0]).statistics.totalNodeModules).toBe(0);

    (console.log as jest.Mock).mockClear();
    expect(await main(['analyze', root, '--json', '--min-size', '0'])).toBe(0);
    expect(JSON.parse((console.log as jest.Mock).mock.calls[0][0]).statistics.totalNodeModules).toBe(1);
  });

  it('analyze prints duplicates and writes a report', async () => {
    await project(root, 'a');
    await project(root, 'b');
    const report = path.join(root, 'report.txt');

    expect(await main(['analyze', root, '--report', report])).toBe(0);
    expect(logged()).toContain('Duplicate Packages');
    await expect(fs.readFile(report, 'utf8')).resolves.toContain('NODE_MODULES ANALYSIS REPORT');
  });

  it('clean --dry-run via main deletes nothing', async () => {
    const nm = await project(root, 'a');
    expect(await main(['clean', root, '--all', '--dry-run', '--force'])).toBe(0);
    await expect(fs.access(nm)).resolves.toBeUndefined();
    expect(logged()).toContain('Would clean: 1');
  });
});
