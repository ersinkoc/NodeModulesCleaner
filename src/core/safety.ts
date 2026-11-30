import * as os from 'os';
import * as path from 'path';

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
