#!/usr/bin/env node
// The `nmc` executable (package.json "bin" → dist/cli/index.js).
import { colors } from './colors';
import { main } from './index';

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (error: Error) => {
    console.error(colors.error(`Fatal error: ${error.message}`));
    process.exitCode = 1;
  }
);
