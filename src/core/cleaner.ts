import * as path from 'path';
import * as fs from 'fs/promises';
import { execSync } from 'child_process';
import { type NodeModulesInfo, type CleanOptions } from '../types/index';
import { fileUtils } from '../lib/file-utils';
import { colors } from '../cli/colors';
import { sizeCalculator } from './size-calculator';
import { applyGitignore, deletionBlockedReason, isFilesystemRoot, isHomeDirectory } from './safety';

export interface CleanResult {
  /** Paths that were deleted (or, for a symlinked node_modules, unlinked). */
  cleaned: string[];
  /** Paths that were refused or could not be (fully) deleted. */
  failed: string[];
  /** Bytes freed by the deleted directories. */
  savedSpace: number;
  /** True when nothing failed. */
  success: boolean;
  deletedCount: number;
  totalSizeFreed: number;
  /** One human-readable reason per failed path. */
  errors: string[];
  /** In dry-run mode: the paths that would have been deleted. */
  wouldClean: string[];
}

export class Cleaner {
  /**
   * Deletes node_modules directories.
   *
   * Every target is re-checked right before deletion: it must exist, be named
   * `node_modules`, not be nested inside another node_modules, not be a file-system
   * root, the home directory, the global Node.js module directory or the directory
   * that contains this tool, and (in a git project with a .gitignore) be ignored by
   * git. A node_modules that is a symbolic link is unlinked; its target is never
   * touched. Symbolic links inside a deleted tree are removed, never followed.
   *
   * `options.force` is accepted for backwards compatibility but no longer bypasses
   * these checks; skipping the confirmation prompt is a CLI concern.
   */
  async clean(targets: NodeModulesInfo[] | string[], options?: CleanOptions): Promise<CleanResult> {
    const opts: CleanOptions = {
      dryRun: false,
      backup: false,
      force: false,
      interactive: false,
      ...options,
    };

    const cleaned: string[] = [];
    const failed: string[] = [];
    const errors: string[] = [];
    const wouldClean: string[] = [];
    let savedSpace = 0;
    const seen = new Set<string>();

    for (const target of targets as Array<NodeModulesInfo | string>) {
      const targetPath = path.resolve(typeof target === 'string' ? target : target.path);
      if (seen.has(targetPath)) continue;
      seen.add(targetPath);

      const fail = (reason: string): void => {
        failed.push(targetPath);
        errors.push(`${reason}: ${targetPath}`);
        console.error(colors.error(`Skipped: ${targetPath}`));
        console.error(colors.gray(`  Reason: ${reason}`));
      };

      let deleting = false;
      try {
        const stats = await fileUtils.getLinkStats(targetPath);
        if (!stats) {
          fail('Path not found');
          continue;
        }

        const validation = await this.validateBeforeClean(targetPath);
        if (!validation.valid) {
          fail(validation.reason || 'Refused');
          continue;
        }

        const isLink = stats.isSymbolicLink();
        const size = isLink
          ? 0
          : typeof target === 'string'
            ? await sizeCalculator.calculateDirSize(targetPath)
            : target.size;
        const sizeFormatted = fileUtils.formatBytes(size);

        if (opts.dryRun) {
          wouldClean.push(targetPath);
          console.log(
            colors.yellow(`[DRY RUN] Would ${isLink ? 'unlink' : 'delete'}: ${targetPath}`)
          );
          console.log(colors.gray(`  Size: ${sizeFormatted}`));
          if (typeof target !== 'string') {
            console.log(colors.gray(`  Packages: ${target.packageCount}`));
          }
          continue;
        }

        if (opts.backup && !isLink) {
          await this.backup(targetPath);
        }

        deleting = true;
        if (isLink) {
          // Remove the link itself; never recurse into (or delete) its target.
          await fileUtils.deleteFile(targetPath);
        } else {
          await this.deleteNodeModules(targetPath);
        }

        savedSpace += size;
        cleaned.push(targetPath);
        console.log(colors.success(`${isLink ? 'Unlinked' : 'Deleted'}: ${targetPath}`));
        console.log(colors.gray(`  Freed: ${sizeFormatted}`));
      } catch (caught) {
        const error = caught as NodeJS.ErrnoException | undefined;
        const partial =
          deleting && (await fileUtils.getLinkStats(targetPath)) ? ' (partially deleted)' : '';
        const what = deleting ? `Failed to delete${partial}` : 'Failed before deletion';
        fail(
          `${what}: ${error && error.code ? `${error.code} ${error.path || ''}`.trim() : String(error)}`
        );
      }
    }

    return {
      cleaned,
      failed,
      savedSpace,
      success: failed.length === 0,
      deletedCount: cleaned.length,
      totalSizeFreed: savedSpace,
      errors,
      wouldClean,
    };
  }

  async cleanSingle(nodeModulesPath: string, options?: CleanOptions): Promise<boolean> {
    const result = await this.clean([nodeModulesPath], options);
    return result.failed.length === 0;
  }

  private async deleteNodeModules(nodeModulesPath: string): Promise<void> {
    const blocked = deletionBlockedReason(nodeModulesPath);
    if (blocked) {
      throw new Error(blocked);
    }
    // fs.rm never follows symbolic links inside the tree: links are unlinked.
    await fs.rm(nodeModulesPath, { recursive: true, force: false, maxRetries: 2 });
  }

  async backup(nodeModulesPath: string): Promise<string> {
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const projectPath = path.dirname(nodeModulesPath);
    const projectName = path.basename(projectPath);

    const tmpDir = await fileUtils.getTempDirectory();
    const backupPath = path.join(tmpDir, `${projectName}_node_modules_${timestamp}`);

    const source = await fileUtils.getLinkStats(nodeModulesPath);
    if (!source || !source.isDirectory()) {
      throw new Error(`Cannot back up ${nodeModulesPath}: not a directory`);
    }

    console.log(colors.info(`Creating backup at: ${backupPath}`));

    try {
      await fileUtils.copyDirectory(nodeModulesPath, backupPath);
    } catch (error) {
      // Do not leave a partial backup behind.
      await fs.rm(backupPath, { recursive: true, force: true });
      throw error;
    }

    console.log(colors.success(`Backup created successfully`));

    return backupPath;
  }

  async cleanByAge(
    rootPath: string,
    ageInDays: number,
    options?: CleanOptions
  ): Promise<CleanResult> {
    const { scanner } = await import('./scanner');
    const results = await scanner.scan(rootPath);

    const cutoffDate = new Date();
    cutoffDate.setDate(cutoffDate.getDate() - ageInDays);

    const oldTargets = results.filter((r) => r.lastModified < cutoffDate);

    console.log(
      colors.info(`Found ${oldTargets.length} node_modules older than ${ageInDays} days`)
    );

    return await this.clean(oldTargets, options);
  }

  async cleanBySize(
    rootPath: string,
    sizeThresholdMB: number,
    options?: CleanOptions
  ): Promise<CleanResult> {
    const { scanner } = await import('./scanner');
    const results = await scanner.scan(rootPath);

    const sizeThreshold = sizeThresholdMB * 1024 * 1024;
    const largeTargets = results.filter((r) => r.size >= sizeThreshold);

    console.log(
      colors.info(`Found ${largeTargets.length} node_modules larger than ${sizeThresholdMB}MB`)
    );

    return await this.clean(largeTargets, options);
  }

  async cleanDuplicates(rootPath: string, options?: CleanOptions): Promise<CleanResult> {
    const { scanner } = await import('./scanner');
    const results = await scanner.scan(rootPath);
    const targetsToClean = await this.selectDuplicateTargets(results);

    console.log(colors.info(`Found ${targetsToClean.length} duplicate node_modules to clean`));

    return await this.clean(targetsToClean, options);
  }

  /**
   * For every package installed in more than one scanned project, keeps the most
   * recently modified node_modules and returns the others. Note that this selects
   * whole node_modules directories, not individual packages.
   */
  async selectDuplicateTargets(results: NodeModulesInfo[]): Promise<NodeModulesInfo[]> {
    const { analyzer } = await import('./analyzer');
    const duplicates = await analyzer.analyzeDuplicates(results);
    const selected = new Map<string, NodeModulesInfo>();

    for (const dup of duplicates.packages) {
      if (dup.locations.length > 1) {
        const sortedLocations = results
          .filter((r) => dup.locations.includes(r.projectPath))
          .sort((a, b) => b.lastModified.getTime() - a.lastModified.getTime());

        for (const info of sortedLocations.slice(1)) {
          selected.set(info.path, info);
        }
      }
    }

    return Array.from(selected.values());
  }

  async validateBeforeClean(nodeModulesPath: string): Promise<{
    valid: boolean;
    reason?: string;
  }> {
    const stats = await fileUtils.getLinkStats(nodeModulesPath);
    if (!stats) {
      return { valid: false, reason: 'Path does not exist' };
    }

    if (!stats.isDirectory() && !stats.isSymbolicLink()) {
      return { valid: false, reason: 'Path is not a directory' };
    }

    const basename = path.basename(path.resolve(nodeModulesPath));
    if (basename !== 'node_modules') {
      return { valid: false, reason: 'Directory is not named node_modules' };
    }

    const blocked = deletionBlockedReason(nodeModulesPath);
    if (blocked) {
      return { valid: false, reason: blocked };
    }

    if (await this.mayBeTrackedByGit(path.resolve(nodeModulesPath))) {
      return {
        valid: false,
        reason: 'node_modules is not in .gitignore - may be tracked by git',
      };
    }

    return { valid: true };
  }

  /**
   * In a git work tree (the nearest directory upward with a `.git`, so packages of a
   * monorepo count) that has .gitignore files, true unless they ignore this
   * node_modules: every .gitignore from the repository root down to the project is
   * applied in order (comments, negations and anchored patterns included). A tree
   * without any .gitignore is not checked, as before. GIT_CEILING_DIRECTORIES is honoured.
   */
  private async mayBeTrackedByGit(nodeModulesPath: string): Promise<boolean> {
    const projectPath = path.dirname(nodeModulesPath);
    // Like git, never search up into a directory listed in GIT_CEILING_DIRECTORIES.
    const ceilings = new Set(
      (process.env.GIT_CEILING_DIRECTORIES ?? '')
        .split(path.delimiter)
        .filter(Boolean)
        .map((dir) => path.resolve(dir))
    );
    const chain: string[] = [];
    let gitRoot: string | undefined;
    for (let dir = projectPath; ; dir = path.dirname(dir)) {
      chain.unshift(dir);
      if (await fileUtils.getLinkStats(path.join(dir, '.git'))) {
        gitRoot = dir;
        break;
      }
      if (path.dirname(dir) === dir || ceilings.has(path.dirname(dir))) break;
    }
    if (gitRoot === undefined) return false;

    let sawGitignore = false;
    let ignored: boolean | undefined;
    for (const dir of chain) {
      const gitignorePath = path.join(dir, '.gitignore');
      if (!(await fileUtils.exists(gitignorePath))) continue;
      sawGitignore = true;
      const relative = path.relative(dir, nodeModulesPath).split(path.sep).join('/');
      ignored = applyGitignore(await fileUtils.readFile(gitignorePath), relative, ignored);
    }
    return sawGitignore && ignored !== true;
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- public 1.x signature, kept as published
  async cleanFromInfo(infos: NodeModulesInfo[]): Promise<any> {
    return this.clean(infos);
  }

  async calculateSize(dirPath: string): Promise<number> {
    try {
      return await sizeCalculator.calculateDirSize(dirPath);
    } catch {
      return 0;
    }
  }

  private async countPackages(nodeModulesPath: string): Promise<number> {
    try {
      const entries = await fileUtils.readDirectory(nodeModulesPath);
      return entries.filter((entry) => !entry.startsWith('.')).length;
    } catch {
      return 0;
    }
  }

  async deleteDirectory(dirPath: string): Promise<void> {
    assertNotRootOrHome(dirPath);
    if (!(await fileUtils.exists(dirPath))) {
      throw new Error(`Directory not found: ${dirPath}`);
    }
    await fileUtils.removeDirectory(dirPath, { recursive: true, force: true });
  }

  async cleanPackageLockFiles(
    projectPaths: string[]
  ): Promise<{ cleaned: string[]; failed: string[]; deletedCount?: number; errors?: string[] }> {
    const cleaned: string[] = [];
    const failed: string[] = [];
    const errors: string[] = [];

    for (const projectPath of projectPaths) {
      try {
        const lockFile = path.join(projectPath, 'package-lock.json');
        if (await fileUtils.exists(lockFile)) {
          await fileUtils.deleteFile(lockFile);
          cleaned.push(lockFile);
        }
      } catch (error) {
        failed.push(projectPath);
        errors.push(`Failed to delete lock file in ${projectPath}: ${String(error)}`);
      }
    }

    return { cleaned, failed, deletedCount: cleaned.length, errors };
  }

  async cleanYarnLockFiles(
    projectPaths: string[]
  ): Promise<{ cleaned: string[]; failed: string[]; deletedCount?: number; errors?: string[] }> {
    const cleaned: string[] = [];
    const failed: string[] = [];
    const errors: string[] = [];

    for (const projectPath of projectPaths) {
      try {
        const lockFile = path.join(projectPath, 'yarn.lock');
        if (await fileUtils.exists(lockFile)) {
          await fileUtils.deleteFile(lockFile);
          cleaned.push(lockFile);
        }
      } catch (error) {
        failed.push(projectPath);
        errors.push(`Failed to delete lock file in ${projectPath}: ${String(error)}`);
      }
    }

    return { cleaned, failed, deletedCount: cleaned.length, errors };
  }

  // eslint-disable-next-line @typescript-eslint/require-await -- public async API around a synchronous command
  async cleanNpmCache(): Promise<{ success: boolean; message: string; sizeFreed?: number }> {
    try {
      execSync('npm cache clean --force', { stdio: 'pipe' });
      return { success: true, message: 'NPM cache cleaned successfully', sizeFreed: 0 };
    } catch (error) {
      return {
        success: false,
        message: `Failed to clean NPM cache: ${String(error)}`,
        sizeFreed: 0,
      };
    }
  }

  // eslint-disable-next-line @typescript-eslint/require-await -- public async API around a synchronous command
  async cleanYarnCache(): Promise<{ success: boolean; message: string; sizeFreed?: number }> {
    try {
      execSync('yarn cache clean', { stdio: 'pipe' });
      return { success: true, message: 'Yarn cache cleaned successfully', sizeFreed: 0 };
    } catch (error) {
      return {
        success: false,
        message: `Failed to clean Yarn cache: ${String(error)}`,
        sizeFreed: 0,
      };
    }
  }

  getBackupPath(originalPath: string): string {
    const timestamp = new Date()
      .toISOString()
      .replace(/[-:T]/g, '')
      .replace(/\..+/, '')
      .substring(0, 14);
    const projectName = path.basename(path.dirname(originalPath));
    return path.join(
      fileUtils.getTempDirectorySync(),
      `${projectName}_node_modules.backup.${timestamp}`
    );
  }

  async restore(backupPath: string, targetPath: string): Promise<void> {
    if (!(await fileUtils.exists(backupPath))) {
      throw new Error(`Backup not found: ${backupPath}`);
    }

    assertNotRootOrHome(targetPath);
    // Remove existing if it exists
    if (await fileUtils.exists(targetPath)) {
      await fileUtils.removeDirectory(targetPath, { recursive: true, force: true });
    }

    // Copy backup to target
    await fileUtils.copyDirectory(backupPath, targetPath);
  }
}

function assertNotRootOrHome(dirPath: string): void {
  if (isFilesystemRoot(dirPath) || isHomeDirectory(dirPath)) {
    throw new Error(
      `Refusing to delete ${path.resolve(dirPath)}: file-system root or home directory`
    );
  }
}

export const cleaner = new Cleaner();
