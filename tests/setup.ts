import { beforeAll, afterAll, vi } from 'vitest';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';

// One private fixtures directory per test file (vitest runs this setup file once per
// test file), so parallel workers never delete each other's fixtures. Code under test
// that uses os.tmpdir() (backups, temp files) writes inside the fixtures too: the os
// module itself is replaced, since the ESM namespace of a builtin cannot be spied on.
const fixtures = vi.hoisted(() => ({ dir: '' }));
vi.mock('os', async (importOriginal) => {
  const actual = await importOriginal<typeof os>();
  const { mkdtempSync } = await import('fs');
  const { join } = await import('path');
  fixtures.dir ||= mkdtempSync(join(actual.tmpdir(), 'nmc-test-'));
  const tmpdir = (): string => fixtures.dir;
  return { ...actual, tmpdir, default: { ...actual, tmpdir } };
});

// Mock console methods during tests
global.console = {
  ...console,
  log: vi.fn(),
  error: vi.fn(),
  warn: vi.fn(),
  info: vi.fn(),
  debug: vi.fn()
};

export const TEST_FIXTURES_DIR = os.tmpdir();
// Fixtures must not be judged by a git repository that happens to contain the real
// temp directory (the Cleaner looks for the nearest .git upward, like git).
process.env.GIT_CEILING_DIRECTORIES = path.dirname(TEST_FIXTURES_DIR);
// afterAll deletes this directory: never let it be the real temp directory.
if (!path.basename(TEST_FIXTURES_DIR).startsWith('nmc-test-')) {
  throw new Error(`os.tmpdir() is not mocked (${TEST_FIXTURES_DIR}); refusing to run tests`);
}

beforeAll(async () => {
  await fs.mkdir(TEST_FIXTURES_DIR, { recursive: true });
});

afterAll(async () => {
  // Clean up test fixtures (restore permissions first so read-only fixtures go too)
  try {
    await restoreWritable(TEST_FIXTURES_DIR);
    await fs.rm(TEST_FIXTURES_DIR, { recursive: true, force: true });
  } catch (error) {
    // Ignore cleanup errors
  }
});

// Helper to create test project structure
export async function createTestProject(name: string, packages: string[] = []): Promise<string> {
  const projectPath = path.join(TEST_FIXTURES_DIR, name);
  await fs.mkdir(projectPath, { recursive: true });
  
  // Create package.json
  const packageJson = {
    name: `test-${name}`,
    version: '1.0.0',
    dependencies: packages.reduce((deps, pkg) => {
      deps[pkg] = '^1.0.0';
      return deps;
    }, {} as Record<string, string>)
  };
  
  await fs.writeFile(
    path.join(projectPath, 'package.json'),
    JSON.stringify(packageJson, null, 2)
  );
  
  // Create node_modules
  const nodeModulesPath = path.join(projectPath, 'node_modules');
  await fs.mkdir(nodeModulesPath, { recursive: true });
  
  // Create mock packages
  for (const pkg of packages) {
    const pkgPath = path.join(nodeModulesPath, pkg);
    await fs.mkdir(pkgPath, { recursive: true });
    
    try {
      await fs.writeFile(
        path.join(pkgPath, 'package.json'),
        JSON.stringify({ name: pkg, version: '1.0.0' }, null, 2)
      );
      
      await fs.writeFile(
        path.join(pkgPath, 'index.js'),
        `module.exports = { name: '${pkg}' };`
      );
    } catch (error: any) {
      // Ignore write errors in test environment
      if (error.code !== 'EPERM') {
        throw error;
      }
    }
  }
  
  return projectPath;
}

// Helper to get size of directory (mock)
export async function getDirectorySize(dirPath: string): Promise<number> {
  let totalSize = 0;
  
  async function calculateSize(currentPath: string): Promise<void> {
    const entries = await fs.readdir(currentPath, { withFileTypes: true });
    
    for (const entry of entries) {
      const fullPath = path.join(currentPath, entry.name);
      
      if (entry.isDirectory()) {
        await calculateSize(fullPath);
      } else if (entry.isFile()) {
        const stats = await fs.stat(fullPath);
        totalSize += stats.size;
      }
    }
  }
  
  await calculateSize(dirPath);
  return totalSize;
}

async function restoreWritable(dir: string): Promise<void> {
  try {
    await fs.chmod(dir, 0o755);
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) await restoreWritable(path.join(dir, entry.name));
    }
  } catch {
    // best effort
  }
}
