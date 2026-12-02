import * as path from 'path';
import { type CommandHandler, type NodeModulesInfo, type ParsedArgs } from '../../types/index';
import { scanner } from '../../core/scanner';
import { cleaner, type CleanResult } from '../../core/cleaner';
import { deletionBlockedReason, isFilesystemRoot, isHomeDirectory } from '../../core/safety';
import { analyzer } from '../../core/analyzer';
import { colors } from '../colors';
import { spinner } from '../spinner';
import { prompt } from '../prompt';
import { fileUtils } from '../../lib/file-utils';
import { reportUnreadable } from './scan';

export const cleanCommand: CommandHandler = {
  name: 'clean',
  description: 'Clean selected or all node_modules',
  options: [
    {
      name: 'all',
      alias: 'a',
      type: 'boolean',
      description: 'Clean all found node_modules',
      default: false,
    },
    {
      name: 'dry-run',
      alias: 'n',
      type: 'boolean',
      description: 'Show what would be deleted without deleting',
      default: false,
    },
    {
      name: 'backup',
      alias: 'b',
      type: 'boolean',
      description: 'Create backup before deletion',
      default: false,
    },
    {
      name: 'force',
      alias: 'f',
      type: 'boolean',
      description: 'Delete without the confirmation prompt (required when not run in a terminal)',
      default: false,
    },
    {
      name: 'age',
      type: 'number',
      description: 'Only node_modules not modified for more than N days',
    },
    {
      name: 'older-than',
      type: 'number',
      description: 'Same as --age',
    },
    {
      name: 'size',
      type: 'number',
      description: 'Only node_modules of at least N MB',
    },
    {
      name: 'larger-than',
      type: 'number',
      description: 'Same as --size',
    },
    {
      name: 'duplicates',
      type: 'boolean',
      description:
        'Only node_modules of projects that share packages with a more recently modified project (the newest one is kept)',
      default: false,
    },
    {
      name: 'exclude',
      alias: 'e',
      type: 'string',
      description: 'Comma-separated glob patterns of paths to skip (e.g. "**/keep-me/**")',
    },
    {
      name: 'depth',
      alias: 'd',
      type: 'number',
      description: 'Maximum directory depth to scan',
      default: 10,
    },
    {
      name: 'interactive',
      alias: 'i',
      type: 'boolean',
      description: 'Interactive selection mode',
      default: false,
    },
  ],
  execute: async (args: ParsedArgs) => {
    process.exitCode = await runClean(args);
  },
};

/** Exit codes: 0 success (or nothing to do), 1 failure/refusal, 2 invalid usage. */
export async function runClean(args: ParsedArgs, io: CleanIO = defaultIO): Promise<number> {
  const opts = args.options;
  const dryRun = Boolean(opts['dry-run']);
  const force = Boolean(opts.force);
  const age = (opts.age ?? opts['older-than']) as number | undefined;
  const size = (opts.size ?? opts['larger-than']) as number | undefined;

  for (const [name, value] of [
    ['age', age],
    ['size', size],
  ] as const) {
    if (
      value !== undefined &&
      (typeof value !== 'number' || !Number.isFinite(value) || value < 0)
    ) {
      console.error(colors.error(`--${name} must be a non-negative number`));
      return 2;
    }
  }

  const roots = (args.args.length > 0 ? args.args : [process.cwd()]).map((p) => path.resolve(p));
  for (const root of roots) {
    if (isFilesystemRoot(root)) {
      console.error(
        colors.error(
          `Refusing to clean a file-system root (${root}). Pass a project or projects folder instead.`
        )
      );
      return 1;
    }
  }

  console.log(colors.cyan(`Cleaning node_modules in: ${roots.join(', ')}\n`));
  for (const root of roots) {
    if (isHomeDirectory(root)) {
      console.log(
        colors.warning(
          `${root} is your home directory: hidden folders are skipped, review the list below carefully.\n`
        )
      );
    }
  }

  if (dryRun) {
    console.log(colors.yellow('DRY RUN MODE - No files will be deleted\n'));
  }

  const excludePaths = parseList(opts.exclude);

  spinner.start('Scanning for node_modules...');
  const byPath = new Map<string, NodeModulesInfo>();
  const unreadable: string[] = [];
  for (const root of roots) {
    const found = await scanner.scan(root, {
      parallel: true,
      maxDepth: opts.depth as number | undefined,
      onUnreadable: (dirPath) => unreadable.push(dirPath),
      ...(excludePaths.length > 0 ? { excludePaths } : {}),
    });
    for (const info of found) byPath.set(path.resolve(info.path), info);
  }
  const scanResults = Array.from(byPath.values());
  spinner.succeed(`Found ${scanResults.length} node_modules directories`);
  reportUnreadable(unreadable, false, (...a: unknown[]) => console.log(...a));

  // Never offer what the Cleaner would refuse anyway (global/nmc-owned/nested).
  const candidates: NodeModulesInfo[] = [];
  for (const info of scanResults) {
    const blocked = deletionBlockedReason(info.path);
    if (blocked) {
      console.log(colors.gray(`  Skipping ${info.path}: ${blocked}`));
    } else {
      candidates.push(info);
    }
  }

  if (candidates.length === 0) {
    console.log(colors.yellow('\nNo node_modules directories found.'));
    return 0;
  }

  const filtered = age !== undefined || size !== undefined || Boolean(opts.duplicates);
  let targets: NodeModulesInfo[];

  if (filtered) {
    targets = candidates;
    if (age !== undefined) {
      const cutoff = Date.now() - age * 24 * 60 * 60 * 1000;
      targets = targets.filter((t) => t.lastModified.getTime() < cutoff);
      console.log(colors.info(`${targets.length} node_modules older than ${age} days`));
    }
    if (size !== undefined) {
      const threshold = size * 1024 * 1024;
      targets = targets.filter((t) => t.size >= threshold);
      console.log(colors.info(`${targets.length} node_modules of at least ${size} MB`));
    }
    if (opts.duplicates) {
      const duplicates = new Set(
        (await cleaner.selectDuplicateTargets(candidates)).map((t) => t.path)
      );
      targets = targets.filter((t) => duplicates.has(t.path));
      console.log(
        colors.info(`${targets.length} node_modules sharing packages with a newer project`)
      );
    }
    if (opts.interactive && targets.length > 0) {
      if (!io.isInteractive()) return refuseNonInteractive('--interactive');
      targets = await interactiveSelection(targets);
    }
  } else if (opts.interactive) {
    if (!io.isInteractive()) return refuseNonInteractive('--interactive');
    targets = await interactiveSelection(candidates);
  } else if (opts.all) {
    targets = candidates;
  } else {
    const suggestions = analyzer.suggestCleanupTargets(candidates);

    if (suggestions.length === 0) {
      console.log(
        colors.yellow(
          '\nNo cleanup suggestions. Use --all, --age, --size or --interactive to select manually.'
        )
      );
      return 0;
    }

    console.log('\n' + colors.bold('Suggested for cleanup:'));
    for (const suggestion of suggestions) {
      console.log(`  • ${suggestion.projectPath}`);
      console.log(
        colors.gray(
          `    Size: ${suggestion.sizeFormatted}, Last modified: ${formatDate(suggestion.lastModified)}`
        )
      );
    }

    targets = suggestions;
  }

  if (targets.length === 0) {
    console.log(colors.yellow('\nNo targets selected for cleanup.'));
    return 0;
  }

  const totalSize = targets.reduce((sum, t) => sum + t.size, 0);
  console.log('\n' + colors.bold('Summary:'));
  console.log(`  Directories to clean: ${colors.red(targets.length.toString())}`);
  console.log(`  Total space to free: ${colors.green(fileUtils.formatBytes(totalSize))}`);

  if (!force && !dryRun) {
    if (!io.isInteractive()) {
      return refuseNonInteractive('deletion');
    }
    const confirmed = await io.confirm('\nAre you sure you want to proceed?');
    if (!confirmed) {
      console.log(colors.yellow('\nOperation cancelled.'));
      return 0;
    }
  }

  console.log('');
  const result = await cleaner.clean(targets, {
    dryRun,
    backup: Boolean(opts.backup) && !dryRun,
  });

  displayCleanResults(result, dryRun);
  return result.failed.length > 0 ? 1 : 0;
}

export interface CleanIO {
  isInteractive(): boolean;
  confirm(question: string): Promise<boolean>;
}

const defaultIO: CleanIO = {
  isInteractive: () => Boolean(process.stdin.isTTY && process.stdout.isTTY),
  confirm: (question: string) => prompt.confirm(question, false),
};

function refuseNonInteractive(what: string): number {
  console.error(
    colors.error(
      `Refusing ${what}: stdin/stdout is not a terminal, so nothing can be confirmed. ` +
        'Re-run with --dry-run to preview or --force to delete without confirmation.'
    )
  );
  return 1;
}

function parseList(value: unknown): string[] {
  if (typeof value !== 'string') return [];
  return value
    .split(',')
    .map((v) => v.trim())
    .filter(Boolean);
}

async function interactiveSelection(results: NodeModulesInfo[]): Promise<NodeModulesInfo[]> {
  console.log('\n' + colors.bold('Interactive Selection Mode'));
  console.log(colors.gray('Select node_modules to clean:\n'));

  // Each label includes the project path: projects with the same name, size and age
  // must stay distinguishable (for the user, and when mapping the answer back).
  const byChoice = new Map<string, NodeModulesInfo>();
  for (const r of results) {
    const age = Math.floor((Date.now() - r.lastModified.getTime()) / (1000 * 60 * 60 * 24));
    byChoice.set(
      `${r.projectName || path.basename(r.projectPath)} (${r.sizeFormatted}, ${age} days old) ${r.projectPath}`,
      r
    );
  }

  const selected = await prompt.multiSelect(
    'Select directories to clean:',
    Array.from(byChoice.keys())
  );

  return selected.map((choice) => byChoice.get(choice)!);
}

function displayCleanResults(result: CleanResult, dryRun: boolean): void {
  if (dryRun) {
    console.log('\n' + colors.bold('Dry run:'));
    console.log(`  Would clean: ${colors.green(result.wouldClean.length.toString())} directories`);
    if (result.failed.length > 0) {
      console.log(`  Would refuse: ${colors.red(result.failed.length.toString())} directories`);
      for (const reason of result.errors) {
        console.log(colors.red(`  • ${reason}`));
      }
    }
    return;
  }
  console.log('\n' + colors.bold('Clean Results:'));
  console.log(`  Cleaned: ${colors.green(result.cleaned.length.toString())} directories`);
  console.log(`  Failed: ${colors.red(result.failed.length.toString())} directories`);
  console.log(`  Space freed: ${colors.cyan(fileUtils.formatBytes(result.savedSpace))}`);

  if (result.failed.length > 0) {
    console.log('\n' + colors.bold('Failed to clean:'));
    for (const reason of result.errors) {
      console.log(colors.red(`  • ${reason}`));
    }
  }
}

function formatDate(date: Date): string {
  return date.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}
