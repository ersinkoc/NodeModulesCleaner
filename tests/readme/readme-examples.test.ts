/**
 * README example, verbatim. The "Programmatic API" block is reproduced below between
 * `README` markers and run against a fixture tree in this test file's private temporary
 * directory (tests/setup.ts; removed after the file). Nothing outside it is touched:
 *
 * - `require('@oxog/nmc')` is a local function that returns the package source;
 * - `scanner.scan('/path/to/projects', ...)` is redirected to the fixture root (any other
 *   path fails the test);
 * - the clean is a dry run, and the test checks that every node_modules still exists.
 *
 * The 120 MB file that puts one project above the example's 100 MB filter is sparse
 * (`truncate`), so it takes no disk space; sizes are apparent sizes.
 *
 * The drift guard at the bottom fails when the README changes without this file, and
 * checks that every name the block imports is exported by the package.
 */
import * as fs from 'fs/promises';
import { readFileSync } from 'fs';
import * as path from 'path';
import { describe, expect, it, vi } from 'vitest';
import * as nmc from '../../src/index';
import { TEST_FIXTURES_DIR } from '../setup';

const exists = (p: string) =>
  fs.lstat(p).then(
    () => true,
    () => false
  );

// eslint-disable-next-line no-control-regex -- ANSI color codes
const stripAnsi = (text: string) => text.replace(/\x1b\[[0-9;]*m/g, '');

/** A project with a package.json and node_modules/<name>/package.json per package. */
async function project(dir: string, packages: Record<string, string>, bytes = 100) {
  await fs.mkdir(path.join(dir, 'node_modules'), { recursive: true });
  await fs.writeFile(path.join(dir, 'package.json'), JSON.stringify({ name: path.basename(dir) }));
  for (const [name, version] of Object.entries(packages)) {
    const pkg = path.join(dir, 'node_modules', name);
    await fs.mkdir(pkg, { recursive: true });
    await fs.writeFile(path.join(pkg, 'package.json'), JSON.stringify({ name, version }));
    await fs.writeFile(path.join(pkg, 'index.js'), 'x'.repeat(bytes));
  }
  return path.join(dir, 'node_modules');
}

describe('README examples', () => {
  it('Programmatic API (dry run on a fixture tree)', async () => {
    const root = await fs.mkdtemp(path.join(TEST_FIXTURES_DIR, 'readme-'));
    const big = await project(path.join(root, 'big-app'), { react: '18.2.0' });
    await fs.truncate(path.join(big, 'react', 'index.js'), 120 * 1024 * 1024);
    const small = await project(path.join(root, 'small-app'), { react: '18.2.0' });
    const kept = await project(path.join(root, 'keep', 'kept-app'), { react: '18.2.0' });
    const deep = await project(path.join(root, 'a', 'b', 'c', 'd', 'e', 'f', 'deep-app'), {});

    const realScan = nmc.scanner.scan.bind(nmc.scanner);
    const scan = vi
      .spyOn(nmc.scanner, 'scan')
      .mockImplementation((rootPath, options) => {
        expect(rootPath).toBe('/path/to/projects');
        return realScan(root, options);
      });
    const require = (id: string) => {
      expect(id).toBe('@oxog/nmc');
      return nmc;
    };
    const log = vi.mocked(console.log);
    log.mockClear();
    try {
      // README:begin
      const { scanner, cleaner, analyzer } = require('@oxog/nmc'); // or: import { scanner } from '@oxog/nmc'

      const found = await scanner.scan('/path/to/projects', { maxDepth: 5, excludePaths: ['**/keep/**'] });
      const report = await analyzer.analyze(found);
      const result = await cleaner.clean(found.filter(f => f.size > 100 * 1024 * 1024), { dryRun: true });
      console.log(result.wouldClean);
      // README:end

      expect(scan).toHaveBeenCalledTimes(1);
      // `keep/` is excluded and deep-app is below maxDepth 5
      expect(found.map((f) => f.path).sort()).toEqual([big, small].sort());
      expect(report.statistics.totalNodeModules).toBe(2);
      expect(report.duplicates?.totalDuplicates).toBe(1);
      expect(result.wouldClean).toEqual([big]);
      expect(result.cleaned).toEqual([]);
      // clean() prints what it would delete; the example then logs `wouldClean`
      expect(log.mock.calls.map(([line]) => (Array.isArray(line) ? line : stripAnsi(String(line))))).toEqual([
        `[DRY RUN] Would delete: ${big}`,
        '  Size: 120 MB',
        '  Packages: 1',
        [big],
      ]);
      for (const dir of [big, small, kept, deep]) expect(await exists(dir)).toBe(true);
    } finally {
      scan.mockRestore();
      await fs.rm(root, { recursive: true, force: true });
    }
  });
});

describe('README drift guard', () => {
  const readme = readFileSync(path.resolve(__dirname, '../../README.md'), 'utf8');
  const blocks = [...readme.matchAll(/```(?:typescript|ts|tsx|js|javascript)\n([\s\S]*?)```/g)].map(
    (m) => m[1]!
  );
  const normalize = (text: string) => text.replace(/\s+/g, ' ').trim();

  it('every README example is reproduced verbatim in this file', () => {
    const source = readFileSync(path.resolve(__dirname, 'readme-examples.test.ts'), 'utf8');
    const reproduced = [...source.matchAll(/\/\/ README:begin\n([\s\S]*?)\/\/ README:end/g)].map(
      (m) => normalize(m[1]!)
    );
    // Programmatic API
    expect(blocks).toHaveLength(1);
    expect(blocks.map(normalize)).toEqual(reproduced);
  });

  it('every name the README block imports is exported by the package', () => {
    const block = blocks[0]!;
    const required = /^const \{([^}]*)\} = require\('@oxog\/nmc'\);/m.exec(block)![1]!;
    const imported = /import \{([^}]*)\} from '@oxog\/nmc'/.exec(block)![1]!;
    const names = `${required},${imported}`.split(',').map((name) => name.trim());
    expect(names).toEqual(['scanner', 'cleaner', 'analyzer', 'scanner']);
    const entry: Record<string, unknown> = nmc;
    for (const name of names) expect(typeof entry[name], name).toBe('object');
  });
});
