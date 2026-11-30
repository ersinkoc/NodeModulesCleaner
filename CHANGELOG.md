# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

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

[Unreleased]: https://github.com/ersinkoc/NodeModulesCleaner/compare/v1.0.1...HEAD
[1.0.1]: https://github.com/ersinkoc/NodeModulesCleaner/releases/tag/v1.0.1
[1.0.0]: https://github.com/ersinkoc/NodeModulesCleaner/releases/tag/v1.0.0
[0.9.0]: https://github.com/ersinkoc/NodeModulesCleaner/releases/tag/v0.9.0
[0.5.0]: https://github.com/ersinkoc/NodeModulesCleaner/releases/tag/v0.5.0