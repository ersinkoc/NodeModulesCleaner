import * as path from 'path';
import { readdir } from 'fs/promises';
import { type Dirent } from 'fs';
import { type NodeModulesInfo, type ScanOptions, type PackageInfo } from '../types/index';
import { fileUtils } from '../lib/file-utils';
import { sizeCalculator } from './size-calculator';
import { glob } from '../lib/glob';
import { handleCallbackResult } from '../lib/callback';

/** The package.json fields the scanner reads. */
interface PackageJsonFields {
  name?: string;
  version?: string;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

/** Project files whose changes mean the project (and its node_modules) is in use. */
const PROJECT_ACTIVITY_FILES = [
  'package.json',
  'package-lock.json',
  'npm-shrinkwrap.json',
  'yarn.lock',
  'pnpm-lock.yaml',
  'bun.lockb',
  'bun.lock',
];

/**
 * When a node_modules was last in use: the newest modification time of the directory
 * itself, its top-level entries (packages, `.bin`, `.package-lock.json`, ...) and the
 * project's package.json and lockfiles. The directory's own mtime only changes when
 * entries are added or removed, so on its own it makes active projects look old.
 */
export async function lastActivity(nodeModulesPath: string, directoryMtime: Date): Promise<Date> {
  let newest = directoryMtime.getTime();
  const consider = async (filePath: string): Promise<void> => {
    const stats = await fileUtils.getLinkStats(filePath);
    if (stats && stats.mtimeMs > newest) newest = stats.mtimeMs;
  };
  const entries = await readdir(nodeModulesPath).catch((): string[] => []);
  await Promise.all(entries.map((entry) => consider(path.join(nodeModulesPath, entry))));
  const projectPath = path.dirname(nodeModulesPath);
  await Promise.all(PROJECT_ACTIVITY_FILES.map((file) => consider(path.join(projectPath, file))));
  return new Date(newest);
}

export class Scanner {
  async scan(rootPath: string, options?: ScanOptions): Promise<NodeModulesInfo[]> {
    const opts: ScanOptions = {
      maxDepth: 10,
      excludePaths: ['**/node_modules/node_modules/**'],
      includeHidden: false,
      parallel: true,
      showProgress: false,
      ...options,
    };

    const root = path.resolve(rootPath);
    let nodeModulesPaths: string[];

    // `nmc scan path/to/node_modules` means that directory itself.
    const rootStats = await fileUtils.getLinkStats(root);
    if (path.basename(root) === 'node_modules' && rootStats && rootStats.isDirectory()) {
      nodeModulesPaths = [root];
    } else {
      nodeModulesPaths = await this.findNodeModules(root, opts);
    }

    if (opts.parallel) {
      return await this.scanParallel(nodeModulesPaths);
    } else {
      return await this.scanSequential(nodeModulesPaths);
    }
  }

  private async findNodeModules(rootPath: string, options: ScanOptions): Promise<string[]> {
    const results: string[] = [];
    const visited = new Set<string>();
    const maxDepth = options.maxDepth ?? 10;

    const shouldExclude = (dirPath: string): boolean => {
      // Hidden-ness and patterns are judged on the part below the scan root, so a
      // root that itself lives under a dot-directory (~/.config/x) still works.
      const relative = path.relative(rootPath, dirPath);
      if (!options.includeHidden) {
        const parts = relative.split(path.sep);
        if (parts.some((part) => part.startsWith('.') && part !== '.' && part !== '..')) {
          return true;
        }
      }

      if (options.excludePaths) {
        const relativePosix = relative.split(path.sep).join('/');
        for (const pattern of options.excludePaths) {
          if (glob.isMatch(dirPath, pattern) || glob.isMatch(relativePosix, pattern)) {
            return true;
          }
        }
      }

      return false;
    };

    const walk = async (currentPath: string, depth: number = 0): Promise<void> => {
      if (depth > maxDepth) return;

      const normalizedPath = path.normalize(currentPath);
      if (visited.has(normalizedPath)) return;
      visited.add(normalizedPath);

      // Dirent types come from readdir without following links: symbolic links
      // (including a symlinked node_modules) are never descended into or reported.
      let entries: Dirent[];
      try {
        entries = await readdir(currentPath, { withFileTypes: true });
      } catch (caught) {
        const error = caught as NodeJS.ErrnoException;
        // A path removed while scanning (or a file given as the root) is not unreadable.
        if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR')
          handleCallbackResult(options.onUnreadable?.(currentPath, error));
        return;
      }

      for (const entry of entries) {
        if (!entry.isDirectory()) continue;

        const fullPath = path.join(currentPath, entry.name);

        if (shouldExclude(fullPath)) continue;

        if (entry.name === 'node_modules') {
          // Do not descend: nested node_modules are part of this one.
          results.push(fullPath);
          continue;
        }

        await walk(fullPath, depth + 1);
      }
    };

    await walk(rootPath);
    return results;
  }

  private async scanParallel(paths: string[]): Promise<NodeModulesInfo[]> {
    // Bounded: each node_modules walk already runs several operations in parallel.
    const limit = 4;
    const results: Array<NodeModulesInfo | null> = new Array<NodeModulesInfo | null>(
      paths.length
    ).fill(null);
    let next = 0;
    const worker = async (): Promise<void> => {
      while (next < paths.length) {
        const index = next++;
        results[index] = await this.scanSingleNodeModules(paths[index]!);
      }
    };
    await Promise.all(Array.from({ length: Math.min(limit, paths.length) }, worker));
    return results.filter((r): r is NodeModulesInfo => r !== null);
  }

  private async scanSequential(paths: string[]): Promise<NodeModulesInfo[]> {
    const results: NodeModulesInfo[] = [];

    for (const p of paths) {
      const info = await this.scanSingleNodeModules(p);
      if (info) {
        results.push(info);
      }
    }

    return results;
  }

  private async scanSingleNodeModules(nodeModulesPath: string): Promise<NodeModulesInfo | null> {
    try {
      const stats = await fileUtils.getStats(nodeModulesPath);
      if (!stats) return null;

      const size = await sizeCalculator.calculateDirSize(nodeModulesPath);
      const packages = await this.getPackages(nodeModulesPath);
      const projectPath = path.dirname(nodeModulesPath);
      const projectName = await this.getProjectName(projectPath);

      return {
        path: nodeModulesPath,
        size,
        sizeFormatted: fileUtils.formatBytes(size),
        packageCount: packages.length,
        lastModified: await lastActivity(nodeModulesPath, stats.mtime),
        packages,
        projectName,
        projectPath,
      };
    } catch (error) {
      console.error(`Error scanning ${nodeModulesPath}:`, error);
      return null;
    }
  }

  private async getPackages(nodeModulesPath: string): Promise<PackageInfo[]> {
    const packages: PackageInfo[] = [];

    try {
      const entries = await fileUtils.readDirectoryWithTypes(nodeModulesPath);

      for (const entry of entries) {
        // Symlinked packages (pnpm, workspaces) are listed too; only reading follows them.
        if (!(entry.isDirectory() || entry.isSymbolicLink()) || entry.name.startsWith('.'))
          continue;

        const packagePath = path.join(nodeModulesPath, entry.name);

        if (entry.name.startsWith('@')) {
          const scopedEntries = await fileUtils.readDirectoryWithTypes(packagePath);
          for (const scopedEntry of scopedEntries) {
            if (scopedEntry.isDirectory() || scopedEntry.isSymbolicLink()) {
              const scopedPackagePath = path.join(packagePath, scopedEntry.name);
              const info = await this.getPackageInfo(
                scopedPackagePath,
                `${entry.name}/${scopedEntry.name}`
              );
              if (info) packages.push(info);
            }
          }
        } else {
          const info = await this.getPackageInfo(packagePath, entry.name);
          if (info) packages.push(info);
        }
      }
    } catch (error) {
      console.error(`Error reading packages from ${nodeModulesPath}:`, error);
    }

    return packages;
  }

  private async getPackageInfo(
    packagePath: string,
    packageName: string
  ): Promise<PackageInfo | null> {
    try {
      const packageJsonPath = path.join(packagePath, 'package.json');

      if (!(await fileUtils.exists(packageJsonPath))) {
        return null;
      }

      const packageJson = await fileUtils.readJson<PackageJsonFields>(packageJsonPath);
      const size = await sizeCalculator.calculateDirSize(packagePath);

      return {
        name: packageName,
        version: packageJson.version || 'unknown',
        size,
        dependencies:
          Object.keys(packageJson.dependencies || {}).length +
          Object.keys(packageJson.devDependencies || {}).length,
        path: packagePath,
      };
    } catch {
      return null;
    }
  }

  private async getProjectName(projectPath: string): Promise<string | undefined> {
    try {
      const packageJsonPath = path.join(projectPath, 'package.json');

      if (await fileUtils.exists(packageJsonPath)) {
        const packageJson = await fileUtils.readJson<PackageJsonFields>(packageJsonPath);
        return packageJson.name;
      }
    } catch {
      /* unreadable: skip */
    }

    return path.basename(projectPath);
  }

  async findAllProjects(rootPath: string, maxDepth: number = 5): Promise<string[]> {
    const projects: string[] = [];
    const visited = new Set<string>();

    const walk = async (currentPath: string, depth: number = 0): Promise<void> => {
      if (depth > maxDepth) return;

      const normalizedPath = path.normalize(currentPath);
      if (visited.has(normalizedPath)) return;
      visited.add(normalizedPath);

      const packageJsonPath = path.join(currentPath, 'package.json');
      if (await fileUtils.exists(packageJsonPath)) {
        projects.push(currentPath);
      }

      try {
        const entries = await fileUtils.readDirectoryWithTypes(currentPath);

        for (const entry of entries) {
          if (!entry.isDirectory()) continue;
          if (entry.name === 'node_modules') continue;
          if (entry.name.startsWith('.')) continue;

          const fullPath = path.join(currentPath, entry.name);
          await walk(fullPath, depth + 1);
        }
      } catch {
        /* unreadable: skip */
      }
    };

    await walk(rootPath);
    return projects;
  }
}

export const scanner = new Scanner();
