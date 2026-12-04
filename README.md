# @oxog/nmc - Node Modules Cleaner

![npm](https://img.shields.io/npm/v/@oxog/nmc?style=flat-square) ![npm downloads](https://img.shields.io/npm/dm/@oxog/nmc?style=flat-square) ![Codecov](https://img.shields.io/codecov/c/github/ersinkoc/NodeModulesCleaner?style=flat-square) ![License](https://img.shields.io/badge/license-MIT-blue.svg?style=flat-square) ![Dependencies](https://img.shields.io/badge/dependencies-0-green.svg?style=flat-square) ![Node](https://img.shields.io/badge/node-%3E%3D18-brightgreen.svg?style=flat-square) [![GitHub stars](https://img.shields.io/github/stars/ersinkoc/NodeModulesCleaner?style=flat-square)](https://github.com/ersinkoc/NodeModulesCleaner/stargazers)

**🚀 A zero-dependency, lightning-fast CLI tool for managing node_modules directories**

[Installation](#installation) • [Quick Start](#quick-start) • [Commands](#commands) • [Web UI](#web-interface) • [Contributing](#contributing)


## 🎯 Why NMC?

Ever wondered how much disk space your `node_modules` folders are consuming? NMC helps you:

- 📊 **Visualize** disk usage across all your projects
- 🔍 **Find** duplicate packages and outdated modules
- 🧹 **Clean** unused node_modules with confidence
- 💾 **Save** gigabytes of disk space
- ⚡ **Speed up** your development environment

## ✨ Features

### Core Features
- 🚫 **Zero Dependencies** - Built entirely with Node.js native APIs
- 🌍 **Cross-Platform** - Works seamlessly on Windows, macOS, and Linux
- ⚡ **Lightning Fast** - Parallel scanning with optimized algorithms
- 🛡️ **Safe Operations** - Dry-run mode, confirmation prompts, backup option, path guards (see [Safety](#-safety))
- 🎨 **Beautiful CLI** - Colored output, progress bars, interactive mode
- 🌐 **Web Interface** - Modern browser-based UI for visual management

### Advanced Features
- 📈 **Smart Analysis** - Find duplicates, analyze trends, get insights
- 🔄 **Multiple Strategies** - Clean by age, size, or duplicates
- 📝 **Reports** - JSON output (`--json`) and plain-text reports (`analyze --report <file>`)
- 🎯 **Precise Filtering** - Glob exclusions, size thresholds, age limits
- 🔒 **Security First** - Path validation, gitignore checks, never follows symlinks

## 📦 Installation

```bash
# Global installation (recommended)
npm install -g @oxog/nmc

# Or using yarn
yarn global add @oxog/nmc

# Or run directly with npx
npx @oxog/nmc scan
```

## 🚀 Quick Start

```bash
# Scan current directory for node_modules
nmc scan

# Analyze your projects folder
nmc analyze ~/projects

# Clean with interactive selection
nmc clean ~/projects --interactive

# Launch web interface
nmc web --open
```

## 📖 Commands

### 🔍 `scan [path]`
Find all node_modules directories in the specified path.

```bash
nmc scan ~/projects --depth 5 --sort size
```

**Options:**
- `--depth <n>` - Maximum directory depth (default: 10)
- `--sort <field>` - Sort by: `size`, `age`, `name`, `packages`
- `--limit <n>` - List at most N results (the summary still covers every node_modules found)
- `--min-size <MB>` - Minimum size threshold
- `--exclude <patterns>` - Comma-separated glob patterns to skip, e.g. `"**/vendor/**,**/keep/**"`
- `--hidden` - Also look inside hidden (dot) directories below the scan root
- `--json` - Output as JSON (stdout carries only the JSON document)
- `--verbose` - List the directories that could not be read. Without it, `scan` and `clean` print
  only how many there were; with `--json` the list is written to stderr, so stdout stays the
  JSON array of results. node_modules below an unreadable directory are not found.

**Example Output:**
```
✓ Found 3 node_modules directories

Project                          Size    Packages           Age  Path
─────────────────────────  ──────────  ──────────  ────────────  ─────────────────────
another-project              48.86 KB           1         Today  ~/projects/another-project
my-app                       48.86 KB           1         Today  ~/projects/my-app
old-project                  48.86 KB           1       2 years  ~/projects/old-project

Summary:
  Total node_modules: 3
  Total size: 146.59 KB
  Total packages: 3
```

### 📊 `analyze [path]`
Analyze node_modules for duplicates and statistics.

```bash
nmc analyze ~/projects --find-duplicates
```

**Options:**
- `--find-duplicates` / `--no-duplicates` - Duplicate detection (on by default)
- `--min-size <MB>` (alias `--size-threshold`) - Only include node_modules of at least this size
- `--age-threshold <days>` - Only include node_modules not modified for more than this many days (see `--older-than` below for how the date is determined)
- `--depth <n>`, `--exclude <patterns>` - As for `scan`
- `--json` - Output as JSON
- `--report <file>` - Save a plain-text report (also with `--json`)

**Example Output (abridged):**
```
Statistics:
  Total node_modules: 3
  Total size: 146.59 KB
  Total packages: 3
  Average size: 48.86 KB

Duplicate Packages:
  Total duplicates: 1
  Potential savings: 97.73 KB

Top duplicated packages:
  • react
    Versions: 18.2.0
    Found in 3 projects

Cleanup Suggestions:
  • ~/projects/old-project
    Size: 48.86 KB, Age: 1065 days
```

### 🧹 `clean [paths...]`
Scan one or more paths and clean the node_modules found there. A path may also be a
`node_modules` directory itself.

```bash
nmc clean ./old-project --backup --dry-run
nmc clean ~/projects --older-than 90          # asks before deleting
nmc clean ~/projects --all --force            # no prompt (e.g. in scripts)
```

Without a selection option, `clean` lists suggested candidates (old, large or
temporary-looking projects) and asks for confirmation.

**Options:**
- `--dry-run`, `-n` - Preview what would be deleted; nothing is deleted or backed up
- `--backup` - Copy each node_modules to `<os temp dir>/nmc/` before deleting it
- `--force` - Skip the confirmation prompt (required when stdin/stdout is not a terminal)
- `--all` - Select every node_modules found
- `--interactive` - Pick from a numbered list (needs a terminal)
- `--older-than <days>` (alias `--age`) - Only node_modules not modified for more than N days. A project's
  last modification is the newest of: the node_modules directory, each of its top-level entries, and the
  project's `package.json` and lockfiles (`package-lock.json`, `npm-shrinkwrap.json`, `yarn.lock`,
  `pnpm-lock.yaml`, `bun.lockb`, `bun.lock`). The same date is shown as the age by `nmc scan`.
- `--larger-than <MB>` (alias `--size`) - Only node_modules of at least N MB
- `--duplicates` - Only node_modules of projects that share packages with a more recently modified project (whole directories are deleted; the newest project is kept)
- `--exclude <patterns>` - Comma-separated glob patterns to skip
- `--depth <n>` - Maximum directory depth (default: 10)

Filters can be combined (`--older-than 30 --larger-than 100` selects node_modules that match both).

### 🌐 `web`
Launch web interface for visual management.

```bash
nmc web --port 3001 --open
```

**Options:**
- `--port <n>` - Server port (default: 3001)
- `--host <string>` - Interface to bind to (default: `localhost`; the server only listens there)
- `--open` / `--no-open` - Open the browser automatically (default: on)

Colors are disabled automatically when stdout is not a terminal or `NO_COLOR` is set.

## 🛡️ Safety

`nmc` deletes directories, so every deletion is checked right before it happens:

- Only directories named `node_modules` are deleted. A `node_modules` nested inside
  another `node_modules` is never deleted on its own.
- File-system roots, your home directory, the global module directory of the running
  Node.js and the `node_modules` that contains `nmc` itself are refused. `nmc clean /`
  is refused outright.
- Symbolic links are never followed: a symlinked `node_modules` is unlinked (its target
  is left alone), and links inside a deleted tree are removed, not their targets. The
  scanner does not descend into symlinked directories.
- In a git project with a `.gitignore` that does not mention `node_modules`, the
  directory may be tracked by git and is skipped.
- `--dry-run` deletes nothing. Without `--force`, `clean` asks for confirmation; when
  stdin/stdout is not a terminal it refuses instead of deleting.
- Unknown options (for example a mistyped `--dryrun`) are an error, not ignored.
- A failure (e.g. a permission error) is reported per directory and the rest continue.
- The web interface binds to `localhost` by default, rejects cross-origin and
  non-JSON requests and requests for other host names (DNS rebinding), and only
  deletes `node_modules` directories that one of its own scans returned.

Sizes are apparent sizes (`du --apparent-size`); hard-linked files are counted once and
symbolic links are counted as links.

### Exit codes

| Code | Meaning |
|------|---------|
| 0 | Success (including "nothing to do" and a declined confirmation) |
| 1 | A directory could not be deleted, or deletion was refused |
| 2 | Invalid usage: unknown command or option, invalid value |

## 🎨 Web Interface

The web UI provides:
- 📊 Interactive dashboard with charts
- 🗂️ Project explorer with search
- 📈 Disk usage visualization
- 🔄 Real-time updates
- 🎯 Bulk operations
- 📱 Responsive design

## 📚 Programmatic API

```js
const { scanner, cleaner, analyzer } = require('@oxog/nmc'); // or: import { scanner } from '@oxog/nmc'

const found = await scanner.scan('/path/to/projects', { maxDepth: 5, excludePaths: ['**/keep/**'] });
const report = await analyzer.analyze(found);
const result = await cleaner.clean(found.filter(f => f.size > 100 * 1024 * 1024), { dryRun: true });
console.log(result.wouldClean);
```

`cleaner.clean()` applies the same safety checks as the CLI; it does not prompt. It prints
each directory it deletes (or, with `dryRun`, would delete) with its size to the console.

Errors thrown by your callbacks (`scan()`'s `onUnreadable`, the progress callback of
`sizeCalculator.calculateWithProgress()`) reject the call that ran them; a promise such a
callback returns is not awaited, and its rejection is logged with `console.error`.

## ⚙️ Configuration

There is no configuration file; all settings are command-line options. (Earlier
versions of this README described an `.nmcrc` file that was never read.)

## 🤝 Contributing

We welcome contributions! Please see our [Contributing Guide](CONTRIBUTING.md) for details.

### Development Setup

```bash
# Clone the repository
git clone https://github.com/ersinkoc/NodeModulesCleaner.git
cd NodeModulesCleaner

# Install dependencies
npm install

# Run in development mode
npm run dev

# Run tests
npm test

# Build for production
npm run build
```

### Project Structure

```
NodeModulesCleaner/
├── src/
│   ├── cli/          # CLI components
│   ├── core/         # Core functionality
│   ├── lib/          # Utilities
│   └── types/        # TypeScript types
├── tests/            # Test files
└── web-ui/           # Web interface
```

## 📄 License

MIT © [Ersin Koç](https://github.com/ersinkoc)

## 🔗 Links

- [NPM Package](https://www.npmjs.com/package/@oxog/nmc)
- [GitHub Repository](https://github.com/ersinkoc/NodeModulesCleaner)
- [Issue Tracker](https://github.com/ersinkoc/NodeModulesCleaner/issues)
- [Changelog](CHANGELOG.md)

---


Made with ❤️

[⬆ Back to top](#oxognmc---node-modules-cleaner)
