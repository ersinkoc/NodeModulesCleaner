import * as path from 'path';
import { type CommandHandler, type NodeModulesInfo, type ParsedArgs } from '../../types/index';
import { scanner } from '../../core/scanner';
import { colors } from '../colors';
import { spinner } from '../spinner';
import { createSimpleTable } from '../table';
import { fileUtils } from '../../lib/file-utils';

export const scanCommand: CommandHandler = {
  name: 'scan',
  description: 'Scan for node_modules directories',
  options: [
    {
      name: 'depth',
      alias: 'd',
      type: 'number',
      description: 'Maximum directory depth to scan',
      default: 10,
    },
    {
      name: 'hidden',
      type: 'boolean',
      description: 'Include hidden directories',
      default: false,
    },
    {
      name: 'json',
      alias: 'j',
      type: 'boolean',
      description: 'Output results as JSON',
      default: false,
    },
    {
      name: 'sort',
      alias: 's',
      type: 'string',
      description: 'Sort by: size, age (oldest first), name, packages',
      default: 'size',
    },
    {
      name: 'limit',
      alias: 'l',
      type: 'number',
      description: 'Show at most N results',
    },
    {
      name: 'min-size',
      type: 'number',
      description: 'Only node_modules of at least N MB',
    },
    {
      name: 'exclude',
      alias: 'e',
      type: 'string',
      description: 'Comma-separated glob patterns of paths to skip (e.g. "**/vendor/**")',
    },
    {
      name: 'verbose',
      type: 'boolean',
      description: 'List the directories that could not be read',
      default: false,
    },
  ],
  execute: async (args: ParsedArgs) => {
    const targetPath = args.args[0] || process.cwd();
    const absolutePath = path.resolve(targetPath);
    const json = Boolean(args.options.json);
    // With --json, stdout carries only the JSON document; messages go to stderr.
    const log = json
      ? (...a: unknown[]) => console.error(...a)
      : (...a: unknown[]) => console.log(...a);

    log(colors.cyan(`Scanning for node_modules in: ${absolutePath}\n`));

    if (!json) spinner.start('Scanning directories...');

    try {
      const excludePaths =
        typeof args.options.exclude === 'string'
          ? args.options.exclude
              .split(',')
              .map((p: string) => p.trim())
              .filter(Boolean)
          : [];
      const unreadable: string[] = [];
      let results = await scanner.scan(absolutePath, {
        maxDepth: args.options.depth as number | undefined,
        includeHidden: args.options.hidden as boolean | undefined,
        parallel: true,
        onUnreadable: (dirPath) => unreadable.push(dirPath),
        ...(excludePaths.length > 0 ? { excludePaths } : {}),
      });

      if (typeof args.options['min-size'] === 'number') {
        const threshold = args.options['min-size'] * 1024 * 1024;
        results = results.filter((r) => r.size >= threshold);
      }

      if (json) {
        log(`Found ${results.length} node_modules directories`);
      } else {
        spinner.succeed(`Found ${results.length} node_modules directories`);
      }
      // With --json the list goes to stderr (stdout stays the JSON array of results).
      reportUnreadable(unreadable, json || Boolean(args.options.verbose), log);

      if (results.length === 0) {
        if (json) {
          console.log('[]');
        } else {
          log(colors.yellow('\nNo node_modules directories found.'));
        }
        return;
      }

      switch (args.options.sort) {
        case 'age':
          results.sort((a, b) => a.lastModified.getTime() - b.lastModified.getTime());
          break;
        case 'name':
          results.sort((a, b) => (a.projectName || '').localeCompare(b.projectName || ''));
          break;
        case 'packages':
          results.sort((a, b) => b.packageCount - a.packageCount);
          break;
        case 'size':
        default:
          results.sort((a, b) => b.size - a.size);
          break;
      }

      // The summary describes every node_modules found; --limit only shortens the list.
      const totalCount = results.length;
      const totalSize = results.reduce((sum, r) => sum + r.size, 0);
      const totalPackages = results.reduce((sum, r) => sum + r.packageCount, 0);

      if (typeof args.options.limit === 'number' && args.options.limit >= 0) {
        results = results.slice(0, args.options.limit);
      }

      if (json) {
        console.log(JSON.stringify(results, null, 2));
        return;
      }
      displayResults(results);

      console.log('\n' + colors.bold('Summary:'));
      console.log(`  Total node_modules: ${colors.cyan(totalCount.toString())}`);
      console.log(`  Total size: ${colors.yellow(fileUtils.formatBytes(totalSize))}`);
      console.log(`  Total packages: ${colors.green(totalPackages.toString())}`);

      if (totalSize > 1024 * 1024 * 1024) {
        console.log('\n' + colors.warning('Consider running "nmc clean" to free up disk space.'));
      }
    } catch (error) {
      if (!json) spinner.fail('Scan failed');
      console.error(colors.error(`Error: ${String(error)}`));
      process.exitCode = 1;
    }
  },
};

/**
 * Tell the user about directories the scan could not read: node_modules below them
 * were not found. The paths are listed when `list` is set (--verbose, --json).
 */
export function reportUnreadable(
  paths: readonly string[],
  list: boolean,
  log: (...a: unknown[]) => void
): void {
  if (paths.length === 0) return;
  const count = paths.length === 1 ? '1 directory' : `${paths.length} directories`;
  log(
    colors.warning(
      `${count} could not be read and ${paths.length === 1 ? 'was' : 'were'} skipped` +
        (list ? ':' : ' (run "nmc scan --verbose" to list them)')
    )
  );
  if (list) {
    for (const dirPath of paths) log(colors.gray(`  ${dirPath}`));
  }
}

function displayResults(results: NodeModulesInfo[]): void {
  console.log('');

  const tableData = results.slice(0, 20).map((r) => ({
    project: r.projectName || path.basename(r.projectPath),
    size: r.sizeFormatted,
    packages: r.packageCount,
    age: formatAge(r.lastModified),
    path: truncatePath(r.projectPath, 50),
  }));

  const table = createSimpleTable(tableData, [
    { key: 'project', header: 'Project', width: 25 },
    { key: 'size', header: 'Size', width: 10, align: 'right' },
    { key: 'packages', header: 'Packages', width: 10, align: 'right' },
    { key: 'age', header: 'Age', width: 12, align: 'right' },
    { key: 'path', header: 'Path', width: 50 },
  ]);

  console.log(table);

  if (results.length > 20) {
    console.log(colors.gray(`\n... and ${results.length - 20} more`));
  }
}

function formatAge(date: Date): string {
  const days = Math.floor((Date.now() - date.getTime()) / (1000 * 60 * 60 * 24));

  if (days === 0) return 'Today';
  if (days === 1) return '1 day';
  if (days < 7) return `${days} days`;
  if (days < 30) return `${Math.floor(days / 7)} weeks`;
  if (days < 365) return `${Math.floor(days / 30)} months`;

  return `${Math.floor(days / 365)} years`;
}

function truncatePath(filePath: string, maxLength: number): string {
  if (filePath.length <= maxLength) return filePath;

  const parts = filePath.split(path.sep);
  let result = parts[parts.length - 1]!;

  for (let i = parts.length - 2; i >= 0; i--) {
    const newResult = path.join(parts[i]!, result);
    if (newResult.length > maxLength - 3) {
      return '...' + path.sep + result;
    }
    result = newResult;
  }

  return result;
}
