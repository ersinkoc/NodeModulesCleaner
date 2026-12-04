import { describe, it, expect, beforeEach, vi } from 'vitest';
import * as fs from 'fs/promises';
import * as fsSync from 'fs';
import * as path from 'path';
import { SizeCalculator } from '../../src/core/size-calculator';
import { Scanner } from '../../src/core/scanner';
import type { NodeModulesInfo } from '../../src/types';
import { TEST_FIXTURES_DIR } from '../setup';

// A plain copy of fs/promises, so one test can spy on lstat (the ESM namespace of a
// builtin cannot be spied on).
vi.mock('fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof fs>();
  return { ...actual, default: actual };
});

async function project(
  root: string,
  name: string,
  files: Record<string, number> = { 'dep/index.js': 100 }
): Promise<string> {
  const dir = path.join(root, name);
  await fs.mkdir(path.join(dir, 'node_modules'), { recursive: true });
  await fs.writeFile(path.join(dir, 'package.json'), JSON.stringify({ name }));
  for (const [rel, size] of Object.entries(files)) {
    const file = path.join(dir, 'node_modules', rel);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, Buffer.alloc(size));
  }
  return dir;
}

describe('SizeCalculator correctness', () => {
  let base: string;
  let calc: SizeCalculator;

  beforeEach(async () => {
    base = await fs.mkdtemp(path.join(TEST_FIXTURES_DIR, 'size-'));
    calc = new SizeCalculator();
  });

  it('counts a hard-linked file once', async () => {
    const dir = path.join(base, 'hl');
    await fs.mkdir(dir);
    await fs.writeFile(path.join(dir, 'a'), Buffer.alloc(10000));
    await fs.link(path.join(dir, 'a'), path.join(dir, 'b'));
    await fs.link(path.join(dir, 'a'), path.join(dir, 'c'));

    expect(await calc.calculateDirSize(dir)).toBe(10000);
  });

  it('does not follow symlinks (no double counting, no escaping the tree)', async () => {
    const outside = path.join(base, 'outside');
    await fs.mkdir(outside);
    await fs.writeFile(path.join(outside, 'big'), Buffer.alloc(50000));
    const dir = path.join(base, 'tree');
    await fs.mkdir(dir);
    await fs.writeFile(path.join(dir, 'small'), Buffer.alloc(100));
    await fs.symlink(outside, path.join(dir, 'link-out'), 'dir');
    await fs.symlink(dir, path.join(dir, 'link-self'), 'dir');

    const linkSizes =
      (await fs.lstat(path.join(dir, 'link-out'))).size +
      (await fs.lstat(path.join(dir, 'link-self'))).size;
    expect(await calc.calculateDirSize(dir)).toBe(100 + linkSizes);
  });

  it('measures a symlinked root as the link, not its target', async () => {
    const target = path.join(base, 'target');
    await fs.mkdir(target);
    await fs.writeFile(path.join(target, 'f'), Buffer.alloc(4096));
    const link = path.join(base, 'link');
    await fs.symlink(target, link, 'dir');

    expect(await calc.calculateDirSize(link)).toBe((await fs.lstat(link)).size);
  });

  it('handles very deep trees without stack overflow', async () => {
    let dir = path.join(base, 'deep');
    const root = dir;
    // Build iteratively with short names: 300 levels.
    for (let i = 0; i < 300; i++) dir = path.join(dir, 'd');
    fsSync.mkdirSync(dir, { recursive: true });
    fsSync.writeFileSync(path.join(dir, 'leaf'), Buffer.alloc(7));

    expect(await calc.calculateDirSize(root)).toBe(7);
  });

  it('keeps the number of concurrent fs operations bounded on wide trees', async () => {
    const wide = path.join(base, 'wide');
    for (let d = 0; d < 20; d++) {
      fsSync.mkdirSync(path.join(wide, `d${d}`), { recursive: true });
      for (let f = 0; f < 100; f++) fsSync.writeFileSync(path.join(wide, `d${d}`, `f${f}`), 'x');
    }
    const fsp = fs;
    const realLstat = fsp.lstat.bind(fsp);
    let inFlight = 0;
    let peak = 0;
    const spy = vi.spyOn(fsp, 'lstat').mockImplementation((async (
      ...args: Parameters<typeof fs.lstat>
    ) => {
      inFlight++;
      peak = Math.max(peak, inFlight);
      try {
        await new Promise((r) => setImmediate(r));
        return await (realLstat as any)(...args);
      } finally {
        inFlight--;
      }
    }) as any);
    try {
      calc.setConcurrency(8);
      expect(await calc.calculateDirSize(wide)).toBe(2000);
      expect(peak).toBeLessThanOrEqual(8);
      expect(peak).toBeGreaterThan(1);
    } finally {
      spy.mockRestore();
    }
  });

  it('skips unreadable entries and counts them', async () => {
    const dir = path.join(base, 'perm');
    await fs.mkdir(path.join(dir, 'locked'), { recursive: true });
    await fs.writeFile(path.join(dir, 'ok'), Buffer.alloc(10));
    await fs.writeFile(path.join(dir, 'locked', 'hidden'), Buffer.alloc(10));
    await fs.chmod(path.join(dir, 'locked'), 0o000);
    try {
      const size = await calc.calculateDirSize(dir);
      if (typeof process.getuid === 'function' && process.getuid() === 0) {
        expect(size).toBe(20);
      } else {
        expect(size).toBe(10);
        expect(calc.lastErrorCount).toBe(1);
      }
    } finally {
      await fs.chmod(path.join(dir, 'locked'), 0o755);
    }
  });

  it('does not serve stale sizes unless caching is enabled', async () => {
    const dir = path.join(base, 'cache');
    await fs.mkdir(dir);
    await fs.writeFile(path.join(dir, 'a'), Buffer.alloc(10));
    expect(await calc.calculateDirSize(dir)).toBe(10);
    await fs.writeFile(path.join(dir, 'b'), Buffer.alloc(10));
    expect(await calc.calculateDirSize(dir)).toBe(20);

    calc.setCacheTimeout(60000);
    expect(await calc.calculateDirSize(dir)).toBe(20);
    await fs.writeFile(path.join(dir, 'c'), Buffer.alloc(10));
    expect(await calc.calculateDirSize(dir)).toBe(20);
    calc.clearCache();
    expect(await calc.calculateDirSize(dir)).toBe(30);
  });

  it('returns 0 for a missing path', async () => {
    expect(await calc.calculateDirSize(path.join(base, 'missing'))).toBe(0);
  });
});

describe('Scanner correctness', () => {
  let base: string;
  let scanner: Scanner;

  beforeEach(async () => {
    base = await fs.mkdtemp(path.join(TEST_FIXTURES_DIR, 'scan-'));
    scanner = new Scanner();
  });

  it('works when the scan root itself is below a hidden directory', async () => {
    const root = path.join(base, '.work');
    await project(root, 'app');

    const results = await scanner.scan(root);

    expect(results.map((r) => r.path)).toEqual([path.join(root, 'app', 'node_modules')]);
  });

  it('still skips hidden directories below the root unless includeHidden', async () => {
    await project(base, '.cache-proj');
    await project(base, 'visible');

    expect((await scanner.scan(base)).map((r) => r.projectPath)).toEqual([
      path.join(base, 'visible'),
    ]);
    expect((await scanner.scan(base, { includeHidden: true })).length).toBe(2);
  });

  it('does not report or descend into nested node_modules', async () => {
    await project(base, 'app', { 'dep/node_modules/inner/index.js': 10, 'dep/index.js': 5 });

    const results = await scanner.scan(base);

    expect(results).toHaveLength(1);
    expect(results[0]!.size).toBe(15);
  });

  it('treats a node_modules root as the single target', async () => {
    const dir = await project(base, 'app', { 'dep/node_modules/inner/index.js': 10 });

    const results = await scanner.scan(path.join(dir, 'node_modules'));

    expect(results.map((r) => r.path)).toEqual([path.join(dir, 'node_modules')]);
  });

  it('never follows symlinks out of the root', async () => {
    const outside = path.join(base, 'outside');
    await project(outside, 'foreign');
    const root = path.join(base, 'root');
    await project(root, 'mine');
    await fs.symlink(outside, path.join(root, 'link-to-outside'), 'dir');
    // A node_modules that is a symlink is not reported either.
    await fs.mkdir(path.join(root, 'linked-proj'));
    await fs.symlink(
      path.join(outside, 'foreign', 'node_modules'),
      path.join(root, 'linked-proj', 'node_modules'),
      'dir'
    );

    const results = await scanner.scan(root);

    expect(results.map((r) => r.path)).toEqual([path.join(root, 'mine', 'node_modules')]);
  });

  it('applies exclude patterns relative to the root and absolute', async () => {
    await project(base, 'keep-me');
    await project(path.join(base, 'vendor'), 'third');
    await project(base, 'other');

    const results = await scanner.scan(base, { excludePaths: ['keep-me', '**/vendor/**'] });

    expect(results.map((r) => path.basename(r.projectPath))).toEqual(['other']);
  });

  it('honours maxDepth (0 is not replaced by the default)', async () => {
    await project(base, 'top');
    await project(path.join(base, 'a', 'b'), 'deep');

    expect(await scanner.scan(base, { maxDepth: 0 })).toEqual([]);
    expect(
      (await scanner.scan(base, { maxDepth: 1 })).map((r) => path.basename(r.projectPath))
    ).toEqual(['top']);
    expect((await scanner.scan(base, { maxDepth: 3 })).length).toBe(2);
  });

  it('lists symlinked packages (pnpm layout) without counting their target twice', async () => {
    const dir = path.join(base, 'pnpm-proj');
    const store = path.join(dir, 'node_modules', '.pnpm', 'dep@1.0.0', 'node_modules', 'dep');
    await fs.mkdir(store, { recursive: true });
    await fs.writeFile(
      path.join(store, 'package.json'),
      JSON.stringify({ name: 'dep', version: '1.0.0' })
    );
    await fs.writeFile(path.join(store, 'index.js'), Buffer.alloc(1000));
    await fs.symlink(store, path.join(dir, 'node_modules', 'dep'), 'dir');

    const [info] = (await scanner.scan(base)) as [NodeModulesInfo];

    expect(info.packages.map((p) => p.name)).toEqual(['dep']);
    const pkgJsonSize = (await fs.stat(path.join(store, 'package.json'))).size;
    const linkSize = (await fs.lstat(path.join(dir, 'node_modules', 'dep'))).size;
    expect(info.size).toBe(1000 + pkgJsonSize + linkSize);
  });
});

describe('SizeCalculator helpers', () => {
  let base: string;
  const calc = new SizeCalculator();

  beforeEach(async () => {
    base = await fs.mkdtemp(path.join(TEST_FIXTURES_DIR, 'helpers-'));
    await fs.mkdir(path.join(base, 'a', 'b'), { recursive: true });
    await fs.writeFile(path.join(base, 'a', 'one'), Buffer.alloc(10));
    await fs.writeFile(path.join(base, 'a', 'b', 'two'), Buffer.alloc(30));
  });

  it('calculateWithProgress reports every file and the total', async () => {
    const calls: Array<[number, number]> = [];
    const size = await calc.calculateWithProgress(base, (current, total) =>
      calls.push([current, total])
    );

    expect(size).toBe(40);
    expect(calls[calls.length - 1]).toEqual([2, 2]);
  });

  it('calculateWithProgress rejects with an error thrown by the callback', async () => {
    const error = new Error('progress callback failed');
    let calls = 0;
    await expect(
      calc.calculateWithProgress(base, () => {
        calls++;
        throw error;
      })
    ).rejects.toBe(error);
    expect(calls).toBe(1);
  });

  it('calculateWithProgress logs a promise rejected by an async callback', async () => {
    const error = new Error('async progress callback failed');
    vi.mocked(console.error).mockClear();
    await calc.calculateWithProgress(base, () => Promise.reject(error) as unknown as void);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(console.error).toHaveBeenCalledWith('[@oxog/nmc] Error in a callback:', error);
  });

  it('calculateMultiple, compareDirectories and getDirectoryStats', async () => {
    const sizes = await calc.calculateMultiple([path.join(base, 'a'), path.join(base, 'a', 'b')]);
    expect(sizes.get(path.join(base, 'a'))).toBe(40);
    expect(sizes.get(path.join(base, 'a', 'b'))).toBe(30);

    const diff = await calc.compareDirectories(path.join(base, 'a'), path.join(base, 'a', 'b'));
    expect(diff.difference).toBe(10);

    const stats = await calc.getDirectoryStats(base);
    expect(stats).toMatchObject({
      totalSize: 40,
      fileCount: 2,
      directoryCount: 2,
      averageFileSize: 20,
    });
    expect(stats.largestFile!.size).toBe(30);
  });

  it('formatSize', () => {
    expect(calc.formatSize(0)).toBe('0 B');
    expect(calc.formatSize(512)).toBe('512 B');
    expect(calc.formatSize(2048)).toBe('2.00 KB');
    expect(calc.formatSize(5 * 1024 * 1024)).toBe('5.00 MB');
  });
});
