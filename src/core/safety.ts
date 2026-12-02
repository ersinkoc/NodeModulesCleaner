import * as os from 'os';
import * as path from 'path';
import { glob } from '../lib/glob';

/**
 * Path guards shared by the CLI, the web server and the Cleaner.
 * Everything here is pure path arithmetic: nothing touches the file system.
 */

/** True when `p` is a file-system root (`/`, `C:\`, `\\server\share\`). */
export function isFilesystemRoot(p: string): boolean {
  const resolved = path.resolve(p);
  return path.parse(resolved).root === resolved || path.dirname(resolved) === resolved;
}

/** True when `p` is the current user's home directory. */
export function isHomeDirectory(p: string): boolean {
  const home = os.homedir();
  if (!home) return false;
  return samePath(path.resolve(p), path.resolve(home));
}

/** True when `child` is `parent` itself or lies below it. */
export function isWithin(parent: string, child: string): boolean {
  const rel = path.relative(path.resolve(parent), path.resolve(child));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/** True when some ancestor directory of `p` (not `p` itself) is named node_modules. */
export function isInsideNodeModules(p: string): boolean {
  const parts = path.resolve(p).split(path.sep);
  parts.pop();
  return parts.some(part => part === 'node_modules');
}

/**
 * node_modules directories that must never be deleted by this tool:
 * the global module directory of the running Node.js installation and the
 * node_modules that contains this package itself.
 */
export function protectedNodeModules(): string[] {
  const nodeDir = path.dirname(process.execPath);
  const candidates = [
    path.resolve(nodeDir, '..', 'lib', 'node_modules'), // POSIX global prefix
    path.resolve(nodeDir, 'node_modules'),               // Windows global prefix
  ];

  // <...>/node_modules/@oxog/nmc/dist/core -> <...>/node_modules
  const parts = path.resolve(__dirname).split(path.sep);
  const index = parts.lastIndexOf('node_modules');
  if (index > 0) {
    candidates.push(parts.slice(0, index + 1).join(path.sep) || path.sep);
  }

  return Array.from(new Set(candidates));
}

/** Returns a reason when `target` must not be deleted, otherwise null. */
export function deletionBlockedReason(target: string): string | null {
  const resolved = path.resolve(target);
  if (isFilesystemRoot(resolved)) return 'refusing to delete a file-system root';
  if (isHomeDirectory(resolved)) return 'refusing to delete the home directory';
  if (path.basename(resolved) !== 'node_modules') return 'not a node_modules directory';
  if (isInsideNodeModules(resolved)) {
    return 'nested inside another node_modules directory (delete the outer one instead)';
  }
  for (const protectedPath of protectedNodeModules()) {
    if (samePath(resolved, protectedPath)) {
      return 'protected: global or nmc-owned node_modules';
    }
  }
  return null;
}

function samePath(a: string, b: string): boolean {
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
}

/**
 * Applies the lines of one .gitignore (located in the directory `relativePath` is
 * relative to) to `relativePath` (`/`-separated) and returns the new ignore state:
 * true ignored, false re-included (`!pattern`), `previous` when no line matches.
 * Blank lines and `#` comments are skipped; the last matching line wins. A pattern
 * without a slash matches any path component by name, one with a slash matches
 * from the .gitignore's directory; a matching parent directory ignores everything
 * below it.
 */
export function applyGitignore(content: string, relativePath: string, previous: boolean | undefined): boolean | undefined {
  const parts = relativePath.split('/').filter(Boolean);
  let state = previous;
  for (const rawLine of content.split(/\r?\n/)) {
    let line = rawLine.replace(/(?<!\\)\s+$/, '');
    if (line === '' || line.startsWith('#')) continue;
    const negate = line.startsWith('!');
    if (negate) line = line.slice(1);
    if (line.startsWith('\\#') || line.startsWith('\\!')) line = line.slice(1);
    line = line.replace(/\/+$/, '');
    // A slash anywhere but at the end anchors the pattern to the .gitignore's directory.
    const anchored = line.includes('/');
    if (line.endsWith('/**')) line = line.slice(0, -3); // `dir/**`: everything in dir
    const pattern = line.replace(/^\//, '');
    if (pattern === '') continue;
    for (let i = 1; i <= parts.length; i++) {
      const candidate = anchored ? parts.slice(0, i).join('/') : parts[i - 1]!;
      if (glob.isMatch(candidate, pattern, { dot: true })) {
        state = !negate;
        break;
      }
    }
  }
  return state;
}
