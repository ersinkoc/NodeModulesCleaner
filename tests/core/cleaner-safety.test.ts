import { describe, it, expect, beforeEach, vi } from 'vitest';
import * as fs from 'fs/promises';
import * as fsSync from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Cleaner } from '../../src/core/cleaner';
import { createTestProject, TEST_FIXTURES_DIR } from '../setup';

const exists = (p: string) =>
  fs.lstat(p).then(
    () => true,
    () => false
  );
const isRoot = typeof process.getuid === 'function' && process.getuid() === 0;

// Every path in this file lives under TEST_FIXTURES_DIR (a fresh mkdtemp per file).
describe('Cleaner deletion safety', () => {
  let cleaner: Cleaner;
  let base: string;

  beforeEach(async () => {
    cleaner = new Cleaner();
    base = await fs.mkdtemp(path.join(TEST_FIXTURES_DIR, 'safety-'));
  });

  it('dry run deletes nothing and reports what it would delete', async () => {
    const project = await createTestProject(
      path.relative(TEST_FIXTURES_DIR, path.join(base, 'dry')),
      ['a', 'b']
    );
    const target = path.join(project, 'node_modules');
    const before = fsSync.readdirSync(target);

    const result = await cleaner.clean([target], { dryRun: true, backup: true });

    expect(result.wouldClean).toEqual([target]);
    expect(result.cleaned).toEqual([]);
    expect(fsSync.readdirSync(target)).toEqual(before);
  });

  it('does not follow a symlink inside node_modules that points outside', async () => {
    const outside = path.join(base, 'outside');
    await fs.mkdir(outside, { recursive: true });
    await fs.writeFile(path.join(outside, 'keep.txt'), 'precious');
    const target = path.join(base, 'proj', 'node_modules');
    await fs.mkdir(target, { recursive: true });
    await fs.symlink(outside, path.join(target, 'linked'), 'dir');

    const result = await cleaner.clean([target]);

    expect(result.cleaned).toEqual([target]);
    expect(await exists(target)).toBe(false);
    await expect(fs.readFile(path.join(outside, 'keep.txt'), 'utf8')).resolves.toBe('precious');
  });

  it('unlinks a node_modules that is itself a symlink and leaves its target alone', async () => {
    const realStore = path.join(base, 'store');
    await fs.mkdir(path.join(realStore, 'pkg'), { recursive: true });
    await fs.writeFile(path.join(realStore, 'pkg', 'index.js'), 'x'.repeat(5000));
    const project = path.join(base, 'linked-proj');
    await fs.mkdir(project, { recursive: true });
    const link = path.join(project, 'node_modules');
    await fs.symlink(realStore, link, 'dir');

    const result = await cleaner.clean([link]);

    expect(result.cleaned).toEqual([link]);
    expect(result.savedSpace).toBe(0); // unlinking frees nothing
    expect(await exists(link)).toBe(false);
    await expect(
      fs.readFile(path.join(realStore, 'pkg', 'index.js'), 'utf8')
    ).resolves.toHaveLength(5000);
  });

  it('refuses directories not named node_modules, even with force', async () => {
    const dir = path.join(base, 'src');
    await fs.mkdir(dir, { recursive: true });

    const result = await cleaner.clean([dir], { force: true });

    expect(result.failed).toEqual([dir]);
    expect(await exists(dir)).toBe(true);
  });

  it('refuses a node_modules nested inside another node_modules', async () => {
    const nested = path.join(base, 'p', 'node_modules', 'dep', 'node_modules');
    await fs.mkdir(nested, { recursive: true });

    const result = await cleaner.clean([nested]);

    expect(result.failed).toEqual([nested]);
    expect(result.errors[0]).toMatch(/nested/);
    expect(await exists(nested)).toBe(true);
  });

  it('refuses a plain file named node_modules', async () => {
    const file = path.join(base, 'f', 'node_modules');
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, 'not a dir');

    const result = await cleaner.clean([file]);

    expect(result.failed).toEqual([file]);
    expect(await exists(file)).toBe(true);
  });

  it('refuses a node_modules that git may track (not in .gitignore)', async () => {
    const project = path.join(base, 'tracked');
    await fs.mkdir(path.join(project, '.git'), { recursive: true });
    await fs.writeFile(path.join(project, '.gitignore'), 'dist\n');
    await fs.mkdir(path.join(project, 'node_modules'), { recursive: true });

    const result = await cleaner.clean([path.join(project, 'node_modules')]);

    expect(result.errors[0]).toMatch(/gitignore/);
    expect(await exists(path.join(project, 'node_modules'))).toBe(true);
  });

  it('applies .gitignore files like git: comments and negations, and the nearest .git upward', async () => {
    const repo = async (
      name: string,
      files: Record<string, string | null>,
      nm: string
    ): Promise<string> => {
      const root = path.join(base, name);
      for (const [rel, content] of Object.entries(files)) {
        if (content === null) await fs.mkdir(path.join(root, rel), { recursive: true });
        else {
          await fs.mkdir(path.dirname(path.join(root, rel)), { recursive: true });
          await fs.writeFile(path.join(root, rel), content);
        }
      }
      await fs.mkdir(path.join(root, nm), { recursive: true });
      return path.join(root, nm);
    };
    const valid = async (target: string) => (await cleaner.validateBeforeClean(target)).valid;

    expect(
      await valid(
        await repo('commented', { '.git': null, '.gitignore': '# node_modules\n' }, 'node_modules')
      )
    ).toBe(false);
    expect(
      await valid(
        await repo(
          'negated',
          { '.git': null, '.gitignore': 'node_modules\n!node_modules\n' },
          'node_modules'
        )
      )
    ).toBe(false);
    // Monorepo: .git (and .gitignore) at the repository root, node_modules in a package.
    expect(
      await valid(
        await repo(
          'mono-tracked',
          { '.git': null, '.gitignore': 'dist\n' },
          'packages/a/node_modules'
        )
      )
    ).toBe(false);
    expect(
      await valid(
        await repo(
          'mono-anchored',
          { '.git': null, '.gitignore': '/node_modules\n' },
          'packages/a/node_modules'
        )
      )
    ).toBe(false);
    expect(
      await valid(
        await repo(
          'mono-ignored',
          { '.git': null, '.gitignore': 'node_modules/\n' },
          'packages/a/node_modules'
        )
      )
    ).toBe(true);
    expect(
      await valid(
        await repo(
          'mono-package',
          { '.git': null, 'packages/a/.gitignore': 'node_modules\n' },
          'packages/a/node_modules'
        )
      )
    ).toBe(true);
  });

  it('deduplicates repeated targets', async () => {
    const project = await createTestProject(
      path.relative(TEST_FIXTURES_DIR, path.join(base, 'dup')),
      ['a']
    );
    const target = path.join(project, 'node_modules');

    const result = await cleaner.clean([
      target,
      target + path.sep,
      path.join(project, '.', 'node_modules'),
    ]);

    expect(result.cleaned).toEqual([target]);
    expect(result.failed).toEqual([]);
  });

  (isRoot ? it.skip : it)('continues after a permission error and reports it', async () => {
    const bad = path.join(base, 'bad', 'node_modules');
    await fs.mkdir(path.join(bad, 'locked', 'sub'), { recursive: true });
    await fs.writeFile(path.join(bad, 'locked', 'sub', 'f'), 'x');
    await fs.chmod(path.join(bad, 'locked', 'sub'), 0o555);
    const good = path.join(base, 'good', 'node_modules');
    await fs.mkdir(good, { recursive: true });

    try {
      const result = await cleaner.clean([bad, good]);

      expect(result.success).toBe(false);
      expect(result.failed).toEqual([bad]);
      expect(result.errors[0]).toMatch(/partially deleted|EACCES|EPERM/);
      expect(result.cleaned).toEqual([good]);
      expect(await exists(good)).toBe(false);
    } finally {
      await fs.chmod(path.join(bad, 'locked', 'sub'), 0o755);
    }
  });

  it('does not delete when the backup fails', async () => {
    const project = await createTestProject(
      path.relative(TEST_FIXTURES_DIR, path.join(base, 'bk')),
      ['a']
    );
    const target = path.join(project, 'node_modules');
    const spy = vi.spyOn(cleaner, 'backup').mockRejectedValue(new Error('disk full'));

    const result = await cleaner.clean([target], { backup: true });

    expect(spy).toHaveBeenCalled();
    expect(result.failed).toEqual([target]);
    expect(result.errors[0]).toMatch(/Failed before deletion/);
    expect(await exists(target)).toBe(true);
  });

  it('deleteDirectory and restore refuse the home directory', async () => {
    // homedir is redirected to a fixture, so a regression could only hit the fixture.
    const fakeHome = path.join(base, 'home');
    await fs.mkdir(fakeHome, { recursive: true });
    const spy = vi.spyOn(os, 'homedir').mockReturnValue(fakeHome);
    try {
      await expect(cleaner.deleteDirectory(fakeHome)).rejects.toThrow(/home directory/);
      await expect(cleaner.restore(path.join(base, 'nothing'), fakeHome)).rejects.toThrow();
      expect(await exists(fakeHome)).toBe(true);
    } finally {
      spy.mockRestore();
    }
  });

  it('selectDuplicateTargets keeps the newest project', async () => {
    const mk = (name: string, days: number) => ({
      path: `/x/${name}/node_modules`,
      size: 1,
      sizeFormatted: '1 B',
      packageCount: 1,
      lastModified: new Date(Date.now() - days * 86400000),
      packages: [
        {
          name: 'react',
          version: '18.0.0',
          size: 1,
          dependencies: 0,
          path: `/x/${name}/node_modules/react`,
        },
      ],
      projectPath: `/x/${name}`,
    });

    const selected = await cleaner.selectDuplicateTargets([
      mk('new', 1),
      mk('old', 10),
      mk('older', 20),
    ]);

    expect(selected.map((s) => s.projectPath).sort()).toEqual(['/x/old', '/x/older']);
  });
});
