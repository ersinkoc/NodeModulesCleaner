import { describe, it, expect, beforeEach, afterEach, vi, type MockInstance } from 'vitest';
import * as fs from 'fs/promises';
import * as path from 'path';
import { ArgParser } from '../../src/cli/arg-parser';
import { cleanCommand, runClean, type CleanIO } from '../../src/cli/commands/clean';
import { prompt } from '../../src/cli/prompt';
import { TEST_FIXTURES_DIR } from '../setup';

const exists = (p: string) =>
  fs.lstat(p).then(
    () => true,
    () => false
  );

async function project(root: string, name: string, ageDays = 0): Promise<string> {
  const nm = path.join(root, name, 'node_modules');
  await fs.mkdir(path.join(nm, 'dep'), { recursive: true });
  await fs.writeFile(path.join(root, name, 'package.json'), JSON.stringify({ name }));
  await fs.writeFile(
    path.join(nm, 'dep', 'package.json'),
    JSON.stringify({ name: 'dep', version: '1.0.0' })
  );
  if (ageDays > 0) {
    // Untouched for ageDays: package.json, the top-level entries and the directory.
    const t = new Date(Date.now() - ageDays * 86400000);
    for (const p of [path.join(root, name, 'package.json'), path.join(nm, 'dep'), nm])
      await fs.utimes(p, t, t);
  }
  return nm;
}

function parse(argv: string[]) {
  const parser = new ArgParser();
  parser.addCommand('clean', cleanCommand);
  const parsed = parser.parse(['clean', ...argv]);
  expect(parsed.unknownOptions).toEqual([]);
  expect(parsed.errors).toEqual([]);
  return parsed;
}

const io = (interactive: boolean, answer = false): CleanIO & { asked: number } => {
  const state = {
    asked: 0,
    isInteractive: () => interactive,
    confirm: async () => {
      state.asked++;
      return answer;
    },
  };
  return state;
};

// Every root passed to the command is a fresh directory under TEST_FIXTURES_DIR.
describe('nmc clean', () => {
  let root: string;
  let writeSpy: MockInstance;

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(TEST_FIXTURES_DIR, 'clean-cmd-'));
    writeSpy = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
  });

  afterEach(() => {
    writeSpy.mockRestore();
  });

  it('--dry-run (long form) deletes nothing, even with --force', async () => {
    const nm = await project(root, 'a');

    const code = await runClean(parse([root, '--all', '--dry-run', '--force']), io(false));

    expect(code).toBe(0);
    expect(await exists(nm)).toBe(true);
  });

  it('-n (short form) deletes nothing', async () => {
    const nm = await project(root, 'a');

    expect(await runClean(parse([root, '--all', '-n']), io(false))).toBe(0);
    expect(await exists(nm)).toBe(true);
  });

  it('refuses to delete without --force when not attached to a terminal', async () => {
    const nm = await project(root, 'a', 400);
    const terminal = io(false);

    expect(await runClean(parse([root, '--age', '30']), terminal)).toBe(1);
    expect(await runClean(parse([root, '--all']), terminal)).toBe(1);
    expect(await runClean(parse([root, '--interactive']), terminal)).toBe(1);
    expect(terminal.asked).toBe(0);
    expect(await exists(nm)).toBe(true);
  });

  it('asks for confirmation in filter modes and honours "no"', async () => {
    const nm = await project(root, 'a', 400);
    const terminal = io(true, false);

    expect(await runClean(parse([root, '--age', '30']), terminal)).toBe(0);
    expect(terminal.asked).toBe(1);
    expect(await exists(nm)).toBe(true);
  });

  it('deletes after confirmation', async () => {
    const nm = await project(root, 'a');
    const terminal = io(true, true);

    expect(await runClean(parse([root, '--all']), terminal)).toBe(0);
    expect(await exists(nm)).toBe(false);
  });

  it('--force deletes without asking', async () => {
    const nm = await project(root, 'a');
    const terminal = io(false);

    expect(await runClean(parse([root, '--all', '--force']), terminal)).toBe(0);
    expect(terminal.asked).toBe(0);
    expect(await exists(nm)).toBe(false);
  });

  it('combines --age and --size filters', async () => {
    const oldSmall = await project(root, 'old-small', 400);
    const fresh = await project(root, 'fresh');
    const oldBig = await project(root, 'old-big', 400);
    await fs.writeFile(path.join(oldBig, 'blob'), Buffer.alloc(2 * 1024 * 1024));
    const t = new Date(Date.now() - 400 * 86400000);
    await fs.utimes(path.join(oldBig, 'blob'), t, t);
    await fs.utimes(oldBig, t, t);

    expect(
      await runClean(
        parse([root, '--older-than', '30', '--larger-than', '1', '--force']),
        io(false)
      )
    ).toBe(0);

    expect(await exists(oldBig)).toBe(false);
    expect(await exists(oldSmall)).toBe(true);
    expect(await exists(fresh)).toBe(true);
  });

  it('--exclude keeps matching projects', async () => {
    const keep = await project(root, 'keep-me');
    const drop = await project(root, 'drop-me');

    expect(
      await runClean(parse([root, '--all', '--force', '--exclude', '**/keep-me/**']), io(false))
    ).toBe(0);

    expect(await exists(keep)).toBe(true);
    expect(await exists(drop)).toBe(false);
  });

  it('accepts several roots and cleans overlapping roots once', async () => {
    const a = await project(path.join(root, 'one'), 'a');
    const b = await project(path.join(root, 'two'), 'b');

    const code = await runClean(
      parse([path.join(root, 'one'), path.join(root, 'two'), root, '--all', '--force']),
      io(false)
    );

    expect(code).toBe(0);
    expect(await exists(a)).toBe(false);
    expect(await exists(b)).toBe(false);
  });

  it('a node_modules root means that directory', async () => {
    const nm = await project(root, 'a');
    await fs.mkdir(path.join(nm, 'dep', 'node_modules', 'inner'), { recursive: true });

    expect(await runClean(parse([nm, '--all', '--force']), io(false))).toBe(0);
    expect(await exists(nm)).toBe(false);
  });

  it('a root inside node_modules never deletes nested node_modules', async () => {
    const nm = await project(root, 'a');
    const nested = path.join(nm, 'dep', 'node_modules');
    await fs.mkdir(path.join(nested, 'inner'), { recursive: true });

    expect(await runClean(parse([path.join(nm, 'dep'), '--all', '--force']), io(false))).toBe(0);
    expect(await exists(nested)).toBe(true);
  });

  it('refuses a file-system root before scanning', async () => {
    // Non-interactive and no --force: even if the guard regressed nothing could be deleted.
    const code = await runClean(parse([path.parse(root).root, '--all', '--dry-run']), io(false));
    expect(code).toBe(1);
  });

  it('rejects numbers with a unit suffix instead of misreading them (--age 2w is not 2 days)', async () => {
    for (const raw of ['2w', '1G', '30d', '']) {
      const parser = new ArgParser();
      parser.addCommand('clean', cleanCommand);
      expect(parser.parse(['clean', root, '--age', raw]).errors?.length, raw).toBeGreaterThan(0);
    }
    expect(parse([root, '--age', '0.5']).options.age).toBe(0.5);
  });

  it('--interactive cleans the selected project even when two have the same name, size and age', async () => {
    const nmA = await project(path.join(root, 'a'), 'app', 3);
    const nmB = await project(path.join(root, 'b'), 'app', 3);
    let labels: string[] = [];
    const select = vi
      .spyOn(prompt, 'multiSelect')
      .mockImplementationOnce(async (_question, choices) => {
        labels = choices;
        return [choices[1]!];
      });
    try {
      expect(await runClean(parse([root, '--interactive']), io(true, true))).toBe(0);
    } finally {
      select.mockRestore();
    }
    // Exactly one was deleted, and it is the one the second label names.
    const [aLeft, bLeft] = [await exists(nmA), await exists(nmB)];
    expect(labels).toHaveLength(2);
    expect(aLeft !== bLeft).toBe(true);
    expect(labels[1]).toContain(path.dirname(aLeft ? nmB : nmA));
  });

  it('--age keeps a project whose package.json or lockfile changed recently', async () => {
    const nm = await project(root, 'active', 400);
    await fs.writeFile(path.join(root, 'active', 'package-lock.json'), '{}'); // written today
    expect(await runClean(parse([root, '--age', '30', '--force']), io(false))).toBe(0);
    expect(await exists(nm)).toBe(true);
  });

  it('rejects negative ages', async () => {
    expect(await runClean(parse([root, '--age', '-5', '--force']), io(false))).toBe(2);
  });

  it('exits 1 when a deletion fails', async () => {
    const nm = await project(root, 'a');
    const tracked = path.dirname(nm);
    await fs.mkdir(path.join(tracked, '.git'));
    await fs.writeFile(path.join(tracked, '.gitignore'), 'dist\n');

    expect(await runClean(parse([root, '--all', '--force']), io(false))).toBe(1);
    expect(await exists(nm)).toBe(true);
  });

  it('reports when nothing is found or suggested', async () => {
    expect(await runClean(parse([root, '--all']), io(false))).toBe(0);
    await project(root, 'fresh');
    expect(await runClean(parse([root]), io(false))).toBe(0);
  });

  it('cleans duplicates but keeps the newest project', async () => {
    const newest = await project(root, 'newest');
    const older = await project(root, 'older', 50);

    expect(await runClean(parse([root, '--duplicates', '--force']), io(false))).toBe(0);
    expect(await exists(newest)).toBe(true);
    expect(await exists(older)).toBe(false);
  });

  it('execute() sets process.exitCode', async () => {
    const previous = process.exitCode;
    try {
      await cleanCommand.execute(parse([root, '--age', '-1']));
      expect(process.exitCode).toBe(2);
    } finally {
      process.exitCode = previous;
    }
  });
});
