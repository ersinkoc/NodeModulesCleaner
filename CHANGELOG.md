# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Fixed
- `sizeCalculator.calculateWithProgress()` silently dropped an error thrown by the progress
  callback (it was caught as if the file were unreadable) and kept going. The call now rejects
  with that error; unreadable files and directories are still skipped.
- A promise returned by an async `onUnreadable` (`scan()`) or progress callback was never
  given a rejection handler, so a rejection became an unhandled rejection. It is now logged
  with `console.error` (`[@oxog/nmc]` prefix).

## [1.3.2] - 2026-12-04

### Fixed
- `nmc analyze --json --report <file>` printed the JSON and returned without writing the report,
  with no error. The report is now written with `--json` too; its confirmation goes to stderr,
  so stdout stays the JSON document.
- `nmc scan --limit N`: the summary's "Total node_modules" counted only the N listed rows while
  "Total size" and "Total packages" covered every node_modules found (e.g. "Total node_modules: 1"
  next to the size of all three). The summary now describes everything found; `--limit` only
  shortens the list (and the `--json` array).
- `analyzer.analyze(results, { findDuplicates: undefined })` returned no duplicate report: an
  option passed as `undefined` replaced its default (`findDuplicates: true`). Options passed as
  `undefined` now keep their defaults.

## [1.3.1] - 2026-12-02

### Documentation
- The README's Programmatic API example is now run by the test suite (`tests/readme`, against a
  temporary fixture tree, as a dry run). The README now says that `cleaner.clean()` prints each
  directory it deletes (or would delete) to the console.

## [1.3.0] - 2026-12-02

### Fixed
- Directories the scan cannot read (permission denied, ...) were skipped silently, so the
  node_modules below them were missed without notice. `nmc scan` and `nmc clean` now print how
  many there were; `nmc scan --verbose` (new) lists them, and with `--json` the list goes to
  stderr (stdout stays the JSON array). Library users get them through the new
  `ScanOptions.onUnreadable(dirPath, error)` callback.
- The "node_modules may be tracked by git" guard accepted any `.gitignore` that contained the
  text `node_modules`, including `# node_modules` comments and `!node_modules` negations, and
  only looked for `.git` in the project directory itself, so packages of a monorepo were never
  checked. It now finds the nearest `.git` upward (honouring `GIT_CEILING_DIRECTORIES`) and
  applies every `.gitignore` from the repository root down to the project like git does
  (comments, negations, anchored patterns, ignored parent directories). A repository without
  any `.gitignore` is still not checked.
- `--age` / `--older-than` (and the age shown by `nmc scan`) used only the node_modules
  directory's own modification time, which changes only when entries are added or removed, so
  projects in active use could be cleaned. The age is now measured from the newest of: the
  directory, its top-level entries, and the project's `package.json` and lockfiles
  (`package-lock.json`, `npm-shrinkwrap.json`, `yarn.lock`, `pnpm-lock.yaml`, `bun.lockb`,
  `bun.lock`). `NodeModulesInfo.lastModified` carries this date.

## [1.2.1] - 2026-12-02

### Fixed
- `nmc clean --interactive` could delete a node_modules you did not select. Two projects
  with the same name, size and age (two clones of one repo, say) got the same label in
  the list, and every selected label was mapped back to the first project with that
  label. Each entry now also shows its project path, and the selection is mapped back
  exactly.
- Number options are parsed strictly. `--age 2w` was read as 2 days and `--size 1G` as
  1 MB (only the leading number counted), so `nmc clean --age 2w --force` deleted
  node_modules that were only a few days old. Values with a unit suffix or other text
  are now rejected with exit code 2.

## [1.2.0] - 2026-12-02

### Changed
- The package is now `"type": "module"` and built with tsup. The library ships as
  `dist/index.js` (ESM, with `dist/index.d.ts`) and `dist/index.cjs` (CommonJS, with
  `dist/index.d.cts`); `main` is `./dist/index.cjs`, `module` `./dist/index.js`,
  `types` `./dist/index.d.cts`. `require('@oxog/nmc')` exposes the same named exports
  as before. `import` now loads a native ESM build with the same named exports and a
  default export holding the same API (in 1.x an ESM default import received the
  CommonJS `module.exports`), so `import nmc from '@oxog/nmc'` keeps working. ESM and
  CommonJS consumers now get separate module instances (separate `scanner`/`cleaner`
  singletons) if one process loads both.
- The `nmc` executable keeps its path (`dist/cli/index.js`) and is now a single ESM
  file. The per-module files under `dist/` (`dist/core/*.js`, `dist/cli/*.js`, …) are
  no longer shipped; they were never reachable through the `exports` map.
- Node.js 18 or newer is required (`engines` was `>=16.0.0`; Node 16 is end-of-life
  and no longer tested).
- `"sideEffects": false` is declared.
- The build runs on `prepack` instead of `prepare`, so installing the package from a
  git URL no longer builds it.

### Internal
- Tests run on vitest 4 instead of jest (every test kept, coverage thresholds
  unchanged); lint is ESLint 10 with typescript-eslint recommended-type-checked and the
  sources are type-checked with `strict` and `noUncheckedIndexedAccess`; tooling follows
  the shared @oxog standard (managed CI, Trusted Publishing release workflow,
  packed-archive checks with publint and Are The Types Wrong).
- Internal web/CLI types (`ParsedArgs` options, route request/response, table rows)
  are typed instead of `any`; emitted code is unchanged apart from catch-variable
  renames, `String(error)` in messages and an explicit `void` on an internal promise.
- Tests mock `os.tmpdir()` for the whole run (fixtures live in a private temp
  directory) and never run the real `npm`/`yarn cache clean`.
- The scripts in `scripts/` are CommonJS and were renamed to `.cjs`.
- Tooling: adopted oxog-standard.

## [1.1.0] - 2026-11-30

This release includes the unreleased fixes committed after 1.0.1 (for example: the
published 1.0.1 ran every command twice and `--version` printed `v1.0.0`).

### Fixed
- **`nmc clean --dry-run` deleted directories.** The long option was stored as
  `dryRun` but read as `dry-run`, so `--dry-run` was ignored (`-n` worked). With
  `--force` it deleted without asking. Options are now available under both names.
- `nmc clean --age/--size/--duplicates` deleted without the confirmation prompt; they
  now ask like every other mode.
- Without a terminal (piped/cron/CI) `nmc clean` hung or exited 0 silently; it now
  refuses to delete unless `--force` is given and exits with code 1.
- Unknown options (e.g. a mistyped `--dryrun`) were silently ignored; they are now
  an error (exit code 2). Missing or non-numeric option values are errors too.
- Failed deletions (e.g. permission errors) exited with code 0; they now exit 1 and
  list the reason per directory while the remaining directories are still processed.
- The web interface API deleted arbitrary directories: `POST /api/clean` accepted any
  path and `force` skipped the `node_modules` name check; it also accepted
  cross-site form posts (a plain string target was split into characters), listened
  on all network interfaces regardless of `--host`, sent `Access-Control-Allow-Origin: *`
  on the event stream, and crashed on a malformed JSON body. It now binds to `--host`
  (default `localhost`), rejects foreign `Host`/`Origin` headers and non-JSON posts,
  only cleans `node_modules` returned by its own scans, and answers bad JSON with 400.
- `nmc web` wrote `web-ui/public/{index.html,style.css,app.js}` into the current
  directory, and the shipped web UI had no script (`app.js` was missing), so it did
  nothing. The UI script now ships with the package; nothing is written to the cwd.
- Scanning a root located under a hidden directory (e.g. `~/.config/x`) found nothing.
- Sizes counted hard-linked files once per link (pnpm stores) and a symlinked root
  was measured through the link; sizes were cached for 60 s (stale after reinstall).
- `scan --json` / `analyze --json` mixed progress text into stdout.
- `analyze --size-threshold`/`--age-threshold` were ignored (same option-name bug).
- `scan -h` / `web -h` showed help instead of their `--hidden`/`--host` option; those
  options no longer have the conflicting `-h` alias.
- `**/x` glob patterns did not match `x` at the top level; escaped braces were expanded.
- The npm package declared `main: dist/index.js`, which did not exist.

### Added
- Deletion guards: only directories named `node_modules`, never one nested inside
  another `node_modules`, never a file-system root, the home directory, the global
  Node.js module directory or the `node_modules` that contains nmc. A symlinked
  `node_modules` is unlinked, never followed. `nmc clean /` is refused.
- The gitignore check (skip a `node_modules` git may track) is now actually applied.
- `clean`: several paths, combinable filters, `--older-than`/`--larger-than` (aliases
  of `--age`/`--size`), `--exclude`, `--depth`; a `node_modules` path can be passed
  directly. `scan`: `--limit`, `--min-size`, `--exclude`. `analyze`: `--min-size`,
  `--find-duplicates`, `--exclude`. `web`: `--no-open`.
- Programmatic API (`require('@oxog/nmc')` / `import`), with TypeScript types.
- Exit codes: 0 success, 1 failure/refusal, 2 invalid usage.

### Changed
- `CleanOptions.force` no longer bypasses the `node_modules` name check; `--force`
  only skips the confirmation prompt. `Cleaner.clean()` now returns `wouldClean`.
- Size calculation walks the tree iteratively with bounded concurrency.
- Backups go to `os.tmpdir()/nmc` instead of a hard-coded `/tmp/nmc`.
- The package ships only `dist/`, `web-ui/public/`, README, CHANGELOG and LICENSE
  (1.0.1 also shipped `coverage/`, `test-fixtures/` and `jest.config.js`).
- The README no longer documents the `.nmcrc` configuration file (it was never read)
  or CSV/HTML exports (never implemented).

## [1.0.1] - 2025-08-18

### Fixed
- **Module Import Resolution**: Fixed dynamic import issues with `.js` extensions causing module resolution failures
- **File Watcher Resource Leak**: Improved `watchDirectory` function with proper error handling and type safety
- **Cache Cleaning Race Conditions**: Fixed timing issues in NPM/Yarn cache cleaning operations by using static imports
- **TypeScript Type Safety**: Enhanced type annotations and fixed FSWatcher return type

### Added
- Comprehensive test coverage for file watching functionality
- ESLint configuration for better code quality and consistency
- Proper error handling in file watcher operations

### Changed
- Improved import consistency across the codebase
- Enhanced error messages for file operations
- Better module resolution reliability

## [1.0.0] - 2025-08-17

### Added
- Initial release of NodeModulesCleaner (NMC)
- Core scanning functionality for node_modules directories
- Size calculation with human-readable formatting
- Command-line interface with multiple commands
- Support for various cleaning options
- Package dependency analysis
- Duplicate detection across projects
- Configurable exclude patterns
- JSON output format for automation
- Comprehensive test suite with 100% coverage

### Features
- **Scanner**: Recursively find all node_modules directories
- **Analyzer**: Analyze disk usage and find duplicates
- **Cleaner**: Safe deletion with multiple strategies
- **Reporter**: Generate detailed reports in multiple formats

### Security
- Safe deletion with validation checks
- Protection against accidental deletions
- .gitignore verification before cleaning

## [0.9.0] - 2025-08-16 (Beta)

### Added
- Beta release for testing
- Basic scanning and cleaning functionality
- Command-line argument parsing
- Size calculation utilities

### Changed
- Improved error handling
- Enhanced performance for large directories

### Fixed
- File permission issues on Windows
- Symbolic link handling
- Path resolution on different platforms

## [0.5.0] - 2025-08-15 (Alpha)

### Added
- Alpha release for internal testing
- Basic node_modules detection
- Simple deletion functionality

### Known Issues
- Limited error handling
- No backup functionality
- Performance issues with large projects

---

## Version History

- **1.0.1** - Bug fixes and stability improvements
- **1.0.0** - Production release
- **0.9.0** - Beta release
- **0.5.0** - Alpha release

[Unreleased]: https://github.com/ersinkoc/NodeModulesCleaner/compare/v1.3.2...HEAD
[1.3.2]: https://github.com/ersinkoc/NodeModulesCleaner/compare/v1.3.1...v1.3.2
[1.3.1]: https://github.com/ersinkoc/NodeModulesCleaner/compare/v1.3.0...v1.3.1
[1.3.0]: https://github.com/ersinkoc/NodeModulesCleaner/compare/v1.2.1...v1.3.0
[1.2.1]: https://github.com/ersinkoc/NodeModulesCleaner/compare/v1.2.0...v1.2.1
[1.2.0]: https://github.com/ersinkoc/NodeModulesCleaner/compare/v1.1.0...v1.2.0
[1.0.1]: https://github.com/ersinkoc/NodeModulesCleaner/releases/tag/v1.0.1
[1.0.0]: https://github.com/ersinkoc/NodeModulesCleaner/releases/tag/v1.0.0
[0.9.0]: https://github.com/ersinkoc/NodeModulesCleaner/releases/tag/v0.9.0
[0.5.0]: https://github.com/ersinkoc/NodeModulesCleaner/releases/tag/v0.5.0