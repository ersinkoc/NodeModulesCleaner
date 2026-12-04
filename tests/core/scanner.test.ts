import { describe, it, expect, beforeEach, vi } from 'vitest';
import { Scanner } from '../../src/core/scanner';
import { createTestProject, TEST_FIXTURES_DIR } from '../setup';
import * as path from 'path';
import * as fs from 'fs/promises';

describe('Scanner', () => {
  let scanner: Scanner;
  let testProjectPath: string;

  beforeEach(async () => {
    scanner = new Scanner();
    testProjectPath = await createTestProject('scanner-test', ['lodash', 'express']);
  });

  describe('scan', () => {
    it('should find node_modules directories', async () => {
      const results = await scanner.scan(TEST_FIXTURES_DIR);

      expect(results).toBeDefined();
      expect(Array.isArray(results)).toBe(true);
      expect(results.length).toBeGreaterThan(0);
    });

    it('should return NodeModulesInfo with correct properties', async () => {
      const results = await scanner.scan(testProjectPath);

      expect(results.length).toBe(1);
      const info = results[0];

      expect(info).toHaveProperty('path');
      expect(info).toHaveProperty('size');
      expect(info).toHaveProperty('sizeFormatted');
      expect(info).toHaveProperty('packageCount');
      expect(info).toHaveProperty('lastModified');
      expect(info).toHaveProperty('packages');
      expect(info).toHaveProperty('projectName');
      expect(info).toHaveProperty('projectPath');
    });

    it('should respect maxDepth option', async () => {
      const shallowResults = await scanner.scan(TEST_FIXTURES_DIR, { maxDepth: 1 });
      const deepResults = await scanner.scan(TEST_FIXTURES_DIR, { maxDepth: 10 });

      expect(deepResults.length).toBeGreaterThanOrEqual(shallowResults.length);
    });

    it('should exclude paths based on excludePaths option', async () => {
      const allResults = await scanner.scan(TEST_FIXTURES_DIR);
      const excludedResults = await scanner.scan(TEST_FIXTURES_DIR, {
        excludePaths: ['**/scanner-test/**'],
      });

      expect(excludedResults.length).toBeLessThan(allResults.length);
    });

    it('should handle includeHidden option', async () => {
      // Create hidden directory
      const hiddenPath = path.join(TEST_FIXTURES_DIR, '.hidden-project');
      await fs.mkdir(hiddenPath, { recursive: true });
      await fs.mkdir(path.join(hiddenPath, 'node_modules'), { recursive: true });

      const withoutHidden = await scanner.scan(TEST_FIXTURES_DIR, { includeHidden: false });
      const withHidden = await scanner.scan(TEST_FIXTURES_DIR, { includeHidden: true });

      expect(withHidden.length).toBeGreaterThanOrEqual(withoutHidden.length);
    });

    it('should handle non-existent path gracefully', async () => {
      const results = await scanner.scan('/non/existent/path');

      expect(results).toEqual([]);
    });

    it('should scan in parallel mode', async () => {
      const results = await scanner.scan(TEST_FIXTURES_DIR, { parallel: true });

      expect(results).toBeDefined();
      expect(Array.isArray(results)).toBe(true);
    });

    it('should scan in sequential mode', async () => {
      const results = await scanner.scan(TEST_FIXTURES_DIR, { parallel: false });

      expect(results).toBeDefined();
      expect(Array.isArray(results)).toBe(true);
    });
  });

  describe('findAllProjects', () => {
    it('should find all projects with package.json', async () => {
      const projects = await scanner.findAllProjects(TEST_FIXTURES_DIR);

      expect(projects).toBeDefined();
      expect(Array.isArray(projects)).toBe(true);
      expect(projects.length).toBeGreaterThan(0);
    });

    it('should respect maxDepth parameter', async () => {
      const shallowProjects = await scanner.findAllProjects(TEST_FIXTURES_DIR, 1);
      const deepProjects = await scanner.findAllProjects(TEST_FIXTURES_DIR, 5);

      expect(deepProjects.length).toBeGreaterThanOrEqual(shallowProjects.length);
    });

    it('should not include node_modules in project list', async () => {
      const projects = await scanner.findAllProjects(TEST_FIXTURES_DIR);

      const hasNodeModules = projects.some((p) => p.includes('node_modules'));
      expect(hasNodeModules).toBe(false);
    });
  });

  describe('getPackages', () => {
    it('should extract package information correctly', async () => {
      const results = await scanner.scan(testProjectPath);
      const packages = results[0]!.packages;

      expect(packages).toBeDefined();
      expect(packages.length).toBeGreaterThan(0);

      const packageNames = packages.map((p) => p.name);
      // At least one package should exist
      expect(packageNames.length).toBeGreaterThan(0);
    });

    it('should handle scoped packages', async () => {
      // Ensure node_modules exists first
      const nodeModulesPath = path.join(testProjectPath, 'node_modules');
      try {
        await fs.access(nodeModulesPath);
      } catch {
        await fs.mkdir(nodeModulesPath, { recursive: true });
      }

      // Create scoped package
      const scopedPath = path.join(nodeModulesPath, '@types');
      await fs.mkdir(scopedPath, { recursive: true });

      const nodePath = path.join(scopedPath, 'node');
      await fs.mkdir(nodePath, { recursive: true });
      await fs.writeFile(
        path.join(nodePath, 'package.json'),
        JSON.stringify({ name: '@types/node', version: '20.0.0' })
      );

      const results = await scanner.scan(testProjectPath);
      const packages = results[0]!.packages;

      const scopedPackage = packages.find((p) => p.name === '@types/node');
      expect(scopedPackage).toBeDefined();
    });

    it('should calculate package size', async () => {
      const results = await scanner.scan(testProjectPath);
      const packages = results[0]!.packages;

      packages.forEach((pkg) => {
        expect(pkg.size).toBeGreaterThan(0);
        expect(pkg.version).toBeDefined();
        expect(pkg.dependencies).toBeDefined();
      });
    });
  });

  describe('getProjectName', () => {
    it('should extract project name from package.json', async () => {
      const results = await scanner.scan(testProjectPath);

      expect(results[0]!.projectName).toBe('test-scanner-test');
    });

    it('should fallback to directory name if no package.json', async () => {
      const noPackagePath = path.join(TEST_FIXTURES_DIR, 'no-package');
      await fs.mkdir(path.join(noPackagePath, 'node_modules'), { recursive: true });

      const results = await scanner.scan(noPackagePath);

      if (results.length > 0) {
        expect(results[0]!.projectName).toBe('no-package');
      }
    });
  });

  it('reports directories it cannot read through onUnreadable', async () => {
    const root = await fs.mkdtemp(path.join(TEST_FIXTURES_DIR, 'unreadable-'));
    await fs.mkdir(path.join(root, 'ok', 'node_modules'), { recursive: true });
    const locked = path.join(root, 'locked');
    await fs.mkdir(path.join(locked, 'app', 'node_modules'), { recursive: true });
    await fs.chmod(locked, 0o000);
    try {
      const unreadable: string[] = [];
      const results = await new Scanner().scan(root, {
        onUnreadable: (dirPath) => unreadable.push(dirPath),
      });
      expect(results).toHaveLength(1);
      // Running as root bypasses the permission bits: then nothing is unreadable.
      const isRoot = typeof process.getuid === 'function' && process.getuid() === 0;
      expect(unreadable).toEqual(isRoot ? [] : [locked]);
    } finally {
      await fs.chmod(locked, 0o755);
    }
  });

  it('logs a promise rejected by an async onUnreadable', async () => {
    const root = await fs.mkdtemp(path.join(TEST_FIXTURES_DIR, 'unreadable-async-'));
    const locked = path.join(root, 'locked');
    await fs.mkdir(path.join(locked, 'app'), { recursive: true });
    await fs.chmod(locked, 0o000);
    const isRoot = typeof process.getuid === 'function' && process.getuid() === 0;
    try {
      const error = new Error('async onUnreadable failed');
      vi.mocked(console.error).mockClear();
      await new Scanner().scan(root, {
        onUnreadable: () => Promise.reject(error) as unknown as void,
      });
      await new Promise((resolve) => setTimeout(resolve, 0));
      if (!isRoot) {
        expect(console.error).toHaveBeenCalledWith('[@oxog/nmc] Error in a callback:', error);
      }
    } finally {
      await fs.chmod(locked, 0o755);
    }
  });

  it('dates a node_modules by its last activity, not only the directory mtime (--age)', async () => {
    const root = await fs.mkdtemp(path.join(TEST_FIXTURES_DIR, 'activity-'));
    const daysAgo = (d: number) => new Date(Date.now() - d * 86400000);
    const ageOf = async () => {
      const [info] = await new Scanner().scan(root);
      return Math.round((Date.now() - info!.lastModified.getTime()) / 86400000);
    };
    const nm = path.join(root, 'app', 'node_modules');
    await fs.mkdir(path.join(nm, 'dep'), { recursive: true });
    for (const file of ['package.json', 'package-lock.json']) {
      await fs.writeFile(path.join(root, 'app', file), '{}');
      await fs.utimes(path.join(root, 'app', file), daysAgo(400), daysAgo(400));
    }
    await fs.utimes(path.join(nm, 'dep'), daysAgo(400), daysAgo(400));
    await fs.utimes(nm, daysAgo(400), daysAgo(400));
    expect(await ageOf()).toBe(400);
    await fs.utimes(path.join(root, 'app', 'package-lock.json'), daysAgo(5), daysAgo(5));
    expect(await ageOf()).toBe(5);
    await fs.utimes(path.join(nm, 'dep'), daysAgo(2), daysAgo(2));
    expect(await ageOf()).toBe(2);
  });
});
