import { describe, it, expect } from 'vitest';
import * as os from 'os';
import * as path from 'path';
import {
  deletionBlockedReason,
  isFilesystemRoot,
  isHomeDirectory,
  isInsideNodeModules,
  isWithin,
  protectedNodeModules,
} from '../../src/core/safety';

// Pure path checks only: nothing in this file touches the file system.
describe('safety guards', () => {
  it('recognises file-system roots', () => {
    expect(isFilesystemRoot(path.parse(process.cwd()).root)).toBe(true);
    expect(isFilesystemRoot(process.cwd())).toBe(false);
  });

  it('recognises the home directory', () => {
    expect(isHomeDirectory(os.homedir())).toBe(true);
    expect(isHomeDirectory(path.join(os.homedir(), 'projects'))).toBe(false);
  });

  it('isWithin', () => {
    expect(isWithin('/a/b', '/a/b')).toBe(true);
    expect(isWithin('/a/b', '/a/b/c')).toBe(true);
    expect(isWithin('/a/b', '/a/bc')).toBe(false);
    expect(isWithin('/a/b', '/a')).toBe(false);
  });

  it('isInsideNodeModules looks at ancestors only', () => {
    expect(isInsideNodeModules('/p/node_modules')).toBe(false);
    expect(isInsideNodeModules('/p/node_modules/x/node_modules')).toBe(true);
  });

  it('blocks roots, home, non-node_modules, nested and protected directories', () => {
    expect(deletionBlockedReason(path.parse(process.cwd()).root)).toMatch(/root/);
    expect(deletionBlockedReason(os.homedir())).toMatch(/home/);
    expect(deletionBlockedReason('/p/src')).toMatch(/not a node_modules/);
    expect(deletionBlockedReason('/p/node_modules/a/node_modules')).toMatch(/nested/);
    for (const protectedPath of protectedNodeModules()) {
      expect(deletionBlockedReason(protectedPath)).not.toBeNull();
    }
    expect(deletionBlockedReason('/p/node_modules')).toBeNull();
  });

  it('protects the global module directory of the running Node.js', () => {
    const expected = path.resolve(path.dirname(process.execPath), '..', 'lib', 'node_modules');
    expect(protectedNodeModules()).toContain(expected);
  });
});
