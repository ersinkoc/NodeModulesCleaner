import * as fs from 'fs/promises';
import * as path from 'path';
import { type Dirent } from 'fs';
import { type ProgressCallback } from '../types/index';
import { handleCallbackResult } from '../lib/callback';

export class SizeCalculator {
  private cache = new Map<string, { size: number; timestamp: number }>();
  // Caching is opt-in (setCacheTimeout): a long-lived process such as the web
  // server would otherwise report stale sizes after a reinstall and keep one
  // entry per directory it ever measured.
  private cacheTimeout = 0;

  /** Maximum number of file-system operations in flight per calculation. */
  private concurrency = 32;

  /**
   * Total apparent size of everything below `dirPath`, like `du --apparent-size`:
   * - symbolic links are never followed (a link counts as its own lstat size),
   *   so links pointing outside the tree and link cycles are harmless;
   * - a file with several hard links inside the tree is counted once;
   * - the walk is iterative with bounded concurrency, so very large or very deep
   *   trees neither exhaust file descriptors (EMFILE) nor the call stack;
   * - unreadable entries are skipped and counted in `lastErrorCount`.
   */
  async calculateDirSize(dirPath: string): Promise<number> {
    const cached = this.cache.get(dirPath);
    if (cached && Date.now() - cached.timestamp < this.cacheTimeout) {
      return cached.size;
    }
    if (cached) this.cache.delete(dirPath);

    let rootStats;
    try {
      rootStats = await fs.lstat(dirPath);
    } catch {
      this.lastErrorCount = 1;
      return 0;
    }
    if (!rootStats.isDirectory()) {
      // A symlink (even one pointing at a directory) or a plain file.
      this.lastErrorCount = 0;
      return rootStats.size;
    }

    let totalSize = 0;
    let errors = 0;
    const seenInodes = new Set<string>();
    const pendingDirs: string[] = [dirPath];
    const pendingFiles: string[] = [];
    let active = 0;

    await new Promise<void>((resolve) => {
      const pump = (): void => {
        while (active < this.concurrency && (pendingFiles.length > 0 || pendingDirs.length > 0)) {
          active++;
          const file = pendingFiles.pop();
          const task = file !== undefined ? this.statEntry(file) : this.readDir(pendingDirs.pop()!);
          void task.then((outcome) => {
            if (outcome.kind === 'error') {
              errors++;
            } else if (outcome.kind === 'size') {
              const s = outcome.stats;
              if (s.nlink > 1) {
                const key = `${s.dev}:${s.ino}`;
                if (!seenInodes.has(key)) {
                  seenInodes.add(key);
                  totalSize += s.size;
                }
              } else {
                totalSize += s.size;
              }
            } else {
              for (const entry of outcome.entries) {
                const fullPath = path.join(outcome.dir, entry.name);
                if (entry.isDirectory()) pendingDirs.push(fullPath);
                else pendingFiles.push(fullPath);
              }
            }
            active--;
            if (active === 0 && pendingFiles.length === 0 && pendingDirs.length === 0) {
              resolve();
            } else {
              pump();
            }
          });
        }
      };
      pump();
    });

    this.lastErrorCount = errors;
    if (this.cacheTimeout > 0) {
      this.cache.set(dirPath, { size: totalSize, timestamp: Date.now() });
    }
    return totalSize;
  }

  /** Number of entries that could not be read during the last calculateDirSize call. */
  lastErrorCount = 0;

  private async statEntry(filePath: string): Promise<
    | {
        kind: 'size';
        stats: { size: number; nlink: number; dev: number | bigint; ino: number | bigint };
      }
    | { kind: 'error' }
  > {
    try {
      // bigint inode numbers: on Windows they can exceed Number.MAX_SAFE_INTEGER.
      const s = await fs.lstat(filePath, { bigint: true });
      return {
        kind: 'size',
        stats: { size: Number(s.size), nlink: Number(s.nlink), dev: s.dev, ino: s.ino },
      };
    } catch {
      return { kind: 'error' };
    }
  }

  private async readDir(
    dir: string
  ): Promise<{ kind: 'dir'; dir: string; entries: Dirent[] } | { kind: 'error' }> {
    try {
      return { kind: 'dir', dir, entries: await fs.readdir(dir, { withFileTypes: true }) };
    } catch {
      return { kind: 'error' };
    }
  }

  setConcurrency(limit: number): void {
    this.concurrency = Math.max(1, Math.floor(limit));
  }

  async calculateWithProgress(dirPath: string, callback: ProgressCallback): Promise<number> {
    let processedFiles = 0;
    let totalFiles = 0;

    const countFiles = async (dir: string): Promise<number> => {
      let count = 0;
      try {
        const entries = await fs.readdir(dir, { withFileTypes: true });
        for (const entry of entries) {
          if (entry.isDirectory()) {
            count += await countFiles(path.join(dir, entry.name));
          } else {
            count++;
          }
        }
      } catch {
        /* unreadable: skip */
      }
      return count;
    };

    totalFiles = await countFiles(dirPath);

    // Only unreadable entries are skipped: an error thrown by the callback
    // rejects the call.
    const processDirectory = async (dir: string): Promise<number> => {
      let size = 0;

      let entries: Dirent[];
      try {
        entries = await fs.readdir(dir, { withFileTypes: true });
      } catch {
        return size; /* unreadable: skip */
      }

      for (const entry of entries) {
        const fullPath = path.join(dir, entry.name);

        if (entry.isDirectory()) {
          size += await processDirectory(fullPath);
        } else if (entry.isFile()) {
          let fileSize: number;
          try {
            fileSize = (await fs.stat(fullPath)).size;
          } catch {
            continue; /* unreadable: skip */
          }
          size += fileSize;
          processedFiles++;
          handleCallbackResult(callback(processedFiles, totalFiles, `Processing: ${entry.name}`));
        }
      }

      return size;
    };

    const totalSize = await processDirectory(dirPath);
    handleCallbackResult(callback(totalFiles, totalFiles, 'Complete'));

    return totalSize;
  }

  async calculateMultiple(dirPaths: string[]): Promise<Map<string, number>> {
    const results = new Map<string, number>();

    const promises = dirPaths.map(async (dirPath) => {
      const size = await this.calculateDirSize(dirPath);
      return { path: dirPath, size };
    });

    const sizes = await Promise.all(promises);

    for (const { path: dirPath, size } of sizes) {
      results.set(dirPath, size);
    }

    return results;
  }

  clearCache(): void {
    this.cache.clear();
  }

  setCacheTimeout(ms: number): void {
    this.cacheTimeout = ms;
  }

  async getSize(pathStr: string): Promise<number> {
    try {
      const stats = await fs.stat(pathStr);
      if (stats.isFile()) {
        return stats.size;
      } else if (stats.isDirectory()) {
        return await this.calculateDirSize(pathStr);
      }
      return 0;
    } catch {
      return 0;
    }
  }

  formatSize(bytes: number): string {
    if (bytes === 0) return '0 B';
    if (bytes < 1024) return `${bytes} B`;

    const k = 1024;
    const sizes = ['KB', 'MB', 'GB', 'TB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k)) - 1;

    if (i < 0) return `${bytes} B`;

    return `${(bytes / Math.pow(k, i + 1)).toFixed(2)} ${sizes[i]}`;
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- public 1.x signature, kept as published
  async getSizeDetails(dirPath: string, _filter?: string | { exclude?: string[] }): Promise<any> {
    const stats = await this.getDirectoryStats(dirPath);
    return {
      path: dirPath,
      totalSize: stats.totalSize,
      fileCount: stats.fileCount,
      directoryCount: stats.directoryCount,
      formattedSize: this.formatSize(stats.totalSize),
    };
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- public 1.x signature, kept as published
  async compareDirectories(dir1: string, dir2: string): Promise<any> {
    const size1 = await this.calculateDirSize(dir1);
    const size2 = await this.calculateDirSize(dir2);
    return {
      dir1: { path: dir1, size: size1 },
      dir2: { path: dir2, size: size2 },
      difference: size1 - size2,
    };
  }

  async calculatePackageSize(packagePath: string): Promise<number> {
    return await this.calculateDirSize(packagePath);
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- public 1.x signature, kept as published
  async getDiskUsage(dirPath: string): Promise<any> {
    const size = await this.calculateDirSize(dirPath);
    const total = 1000000000; // Mock 1GB for testing
    const available = total - size;
    const percentage = (size / total) * 100;

    return {
      used: size,
      formattedUsed: this.formatSize(size),
      available,
      total,
      percentage: percentage.toFixed(2),
    };
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- public 1.x signature, kept as published
  async analyzeGrowth(dirPath: string): Promise<any> {
    const currentSize = await this.calculateDirSize(dirPath);
    const stats = await this.getDirectoryStats(dirPath);
    const lastModified = new Date();

    return {
      currentSize,
      formattedSize: this.formatSize(currentSize),
      lastModified,
      fileCount: stats.fileCount,
    };
  }

  async getDirectoryStats(dirPath: string): Promise<{
    totalSize: number;
    fileCount: number;
    directoryCount: number;
    largestFile: { path: string; size: number } | null;
    averageFileSize: number;
  }> {
    let totalSize = 0;
    let fileCount = 0;
    let directoryCount = 0;
    let largestFile: { path: string; size: number } | null = null;

    const processDirectory = async (dir: string): Promise<void> => {
      try {
        const entries = await fs.readdir(dir, { withFileTypes: true });

        for (const entry of entries) {
          const fullPath = path.join(dir, entry.name);

          if (entry.isDirectory()) {
            directoryCount++;
            await processDirectory(fullPath);
          } else if (entry.isFile()) {
            try {
              const stats = await fs.stat(fullPath);
              totalSize += stats.size;
              fileCount++;

              if (!largestFile || stats.size > largestFile.size) {
                largestFile = { path: fullPath, size: stats.size };
              }
            } catch {
              /* unreadable: skip */
            }
          }
        }
      } catch {
        /* unreadable: skip */
      }
    };

    await processDirectory(dirPath);

    return {
      totalSize,
      fileCount,
      directoryCount,
      largestFile,
      averageFileSize: fileCount > 0 ? totalSize / fileCount : 0,
    };
  }
}

export const sizeCalculator = new SizeCalculator();
