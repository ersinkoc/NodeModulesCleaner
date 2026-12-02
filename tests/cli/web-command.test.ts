import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as net from 'net';
import * as path from 'path';
import { webCommand } from '../../src/cli/commands/web';
import { webServer } from '../../src/web/server';
import * as api from '../../src/index';
import esmDefault from '../../src/index.esm';
import type { OptionValue } from '../../src/types';
import { TEST_FIXTURES_DIR } from '../setup';

const parsed = (options: Record<string, OptionValue>) => ({
  command: 'web',
  args: [],
  options,
  flags: new Set<string>(),
});

describe('nmc web', () => {
  let previousExitCode: typeof process.exitCode;
  let sigintBefore: Array<(...args: any[]) => void>;

  beforeEach(() => {
    previousExitCode = process.exitCode;
    process.exitCode = undefined;
    sigintBefore = process.listeners('SIGINT') as Array<(...args: any[]) => void>;
  });

  afterEach(async () => {
    await webServer.stop();
    for (const listener of process.listeners('SIGINT')) {
      if (!sigintBefore.includes(listener as any))
        process.removeListener('SIGINT', listener as any);
    }
    process.exitCode = previousExitCode;
  });

  it('starts on the requested host without writing into the working directory', async () => {
    const cwd = process.cwd();
    const emptyDir = fs.mkdtempSync(path.join(TEST_FIXTURES_DIR, 'web-cwd-'));
    process.chdir(emptyDir);
    try {
      await webCommand.execute(parsed({ port: 0, host: '127.0.0.1', open: false }));

      const address = webServer.address() as net.AddressInfo;
      expect(address.address).toBe('127.0.0.1');
      expect(process.exitCode).toBeUndefined();
      expect(fs.readdirSync(emptyDir)).toEqual([]);
    } finally {
      process.chdir(cwd);
    }
  });

  it('rejects an invalid port', async () => {
    await webCommand.execute(parsed({ port: 70000, open: false }));
    expect(process.exitCode).toBe(2);
  });

  it('reports a port that is already in use', async () => {
    const blocker = net.createServer();
    await new Promise<void>((resolve) => blocker.listen(0, '127.0.0.1', () => resolve()));
    const port = (blocker.address() as net.AddressInfo).port;
    try {
      await webCommand.execute(parsed({ port, host: '127.0.0.1', open: false }));
      expect(process.exitCode).toBe(1);
    } finally {
      await new Promise((resolve) => blocker.close(resolve));
    }
  });
});

describe('programmatic API (src/index.ts)', () => {
  it('exports the core classes, singletons and guards', () => {
    expect(typeof api.Scanner).toBe('function');
    expect(api.scanner).toBeInstanceOf(api.Scanner);
    expect(api.cleaner).toBeInstanceOf(api.Cleaner);
    expect(api.analyzer).toBeInstanceOf(api.Analyzer);
    expect(api.sizeCalculator).toBeInstanceOf(api.SizeCalculator);
    expect(api.deletionBlockedReason(path.parse(process.cwd()).root)).toMatch(/root/);
    expect(api.isWithin('/a', '/a/b')).toBe(true);
    expect(api.isInsideNodeModules('/a/node_modules/b')).toBe(true);
    expect(api.isFilesystemRoot('/a')).toBe(false);
    expect(api.isHomeDirectory('/definitely/not/home')).toBe(false);
    expect(api.protectedNodeModules().length).toBeGreaterThan(0);
  });

  it('the ESM entry adds a default export holding the same API', () => {
    expect(esmDefault.scanner).toBe(api.scanner);
    expect(Object.keys(esmDefault).sort()).toEqual(Object.keys(api).sort());
  });
});
