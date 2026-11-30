#!/usr/bin/env node

import * as fs from 'fs';
import * as path from 'path';
import { argParser } from './arg-parser';
import { colors } from './colors';
import { scanCommand } from './commands/scan';
import { analyzeCommand } from './commands/analyze';
import { cleanCommand } from './commands/clean';
import { webCommand } from './commands/web';

/** Exit codes: 0 success, 1 operation failed, 2 invalid usage. */
export const EXIT_USAGE = 2;

export function readVersion(): string {
  const packageJsonPath = path.join(__dirname, '..', '..', 'package.json');
  return JSON.parse(fs.readFileSync(packageJsonPath, 'utf-8')).version;
}

export function setupParser(): void {
  argParser.addGlobalOption({
    name: 'help',
    alias: 'h',
    type: 'boolean',
    description: 'Show help information'
  });

  argParser.addGlobalOption({
    name: 'version',
    alias: 'v',
    type: 'boolean',
    description: 'Show version information'
  });

  argParser.addCommand('scan', scanCommand);
  argParser.addCommand('analyze', analyzeCommand);
  argParser.addCommand('clean', cleanCommand);
  argParser.addCommand('web', webCommand);
}

export async function main(args: string[]): Promise<number> {
  setupParser();

  const wantsHelp = args.includes('--help') || args.includes('-h');

  if (args.length === 0 || (wantsHelp && !argParser.getCommand(args[0]))) {
    argParser.showHelp();
    return 0;
  }

  if (wantsHelp) {
    argParser.showHelp(args[0]);
    return 0;
  }

  if (args.includes('--version') || args.includes('-v')) {
    console.log(`NodeModulesCleaner v${readVersion()}`);
    return 0;
  }

  const parsed = argParser.parse(args);
  const command = argParser.getCommand(parsed.command);

  if (!command) {
    console.error(colors.error(`Unknown command: ${args[0]}\n`));
    argParser.showHelp();
    return EXIT_USAGE;
  }

  const problems = [
    ...(parsed.unknownOptions || []).map(option => `Unknown option: ${option}`),
    ...(parsed.errors || [])
  ];
  if (problems.length > 0) {
    for (const problem of problems) {
      console.error(colors.error(problem));
    }
    console.error(colors.gray(`Run "nmc ${parsed.command} --help" for the list of options.`));
    return EXIT_USAGE;
  }

  // Commands report their status through process.exitCode; collect it here so
  // the caller decides (and nothing leaks when main() is called from tests).
  const previousExitCode = process.exitCode;
  process.exitCode = undefined;
  try {
    await command.execute(parsed);
    const code = process.exitCode;
    return typeof code === 'number' ? code : 0;
  } catch (error: any) {
    console.error(colors.error(`Command failed: ${error.message}`));
    if (error.stack && process.env.DEBUG) {
      console.error(colors.gray(error.stack));
    }
    return 1;
  } finally {
    process.exitCode = previousExitCode;
  }
}

if (require.main === module) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (error) => {
      console.error(colors.error(`Fatal error: ${error.message}`));
      process.exitCode = 1;
    }
  );
}
