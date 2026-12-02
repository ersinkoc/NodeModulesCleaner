import { describe, it, expect, beforeEach, afterEach, vi, type Mock } from 'vitest';
import { Prompt } from '../../src/cli/prompt';
import * as readline from 'readline';

vi.mock('readline');

// The original suite in this file described a different prompt API (comma lists,
// '*', password masking) and had been disabled with describe.skip. These tests
// cover the behaviour the CLI relies on: confirm() for deletions and
// multiSelect() for `nmc clean --interactive`.
describe('prompt', () => {
  let prompt: Prompt;
  let answers: string[];
  let questions: string[];
  let closed: number;

  beforeEach(() => {
    prompt = new Prompt();
    answers = [];
    questions = [];
    closed = 0;
    (readline.createInterface as Mock).mockImplementation(() => ({
      question: (q: string, cb: (a: string) => void) => {
        questions.push(q);
        cb(answers.shift() ?? '');
      },
      close: () => {
        closed++;
      },
    }));
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  describe('ask/text', () => {
    it('returns the trimmed answer and closes the interface', async () => {
      answers.push('  hello  ');
      await expect(prompt.text('Name?')).resolves.toBe('hello');
      expect(questions[0]).toContain('Name?');
      expect(closed).toBe(1);
    });
  });

  describe('confirm', () => {
    it.each([
      ['y', true],
      ['yes', true],
      ['YES', true],
      ['n', false],
      ['no', false],
      ['maybe', false],
    ])('answer %p -> %p', async (answer, expected) => {
      answers.push(answer);
      await expect(prompt.confirm('Delete?')).resolves.toBe(expected);
    });

    it('defaults to "no" on an empty answer', async () => {
      answers.push('');
      await expect(prompt.confirm('Delete?')).resolves.toBe(false);
      expect(questions[0]).toContain('(y/N)');
    });

    it('uses an explicit default', async () => {
      answers.push('');
      await expect(prompt.confirm('Keep?', true)).resolves.toBe(true);
      expect(questions[0]).toContain('(Y/n)');
    });
  });

  describe('select', () => {
    it('returns the chosen option', async () => {
      answers.push('2');
      await expect(prompt.select('Pick', ['a', 'b', 'c'])).resolves.toBe('b');
    });

    it('asks again after an invalid answer', async () => {
      answers.push('9', 'x', '1');
      await expect(prompt.select('Pick', ['a', 'b'])).resolves.toBe('a');
      expect(questions).toHaveLength(3);
    });

    it('rejects an empty choice list', async () => {
      await expect(prompt.select('Pick', [])).rejects.toThrow('No choices provided');
    });
  });

  describe('multiSelect', () => {
    it('accepts space-separated numbers and ranges', async () => {
      answers.push('1 3-4');
      await expect(prompt.multiSelect('Pick', ['a', 'b', 'c', 'd', 'e'])).resolves.toEqual([
        'a',
        'c',
        'd',
      ]);
    });

    it('ignores out-of-range and duplicate entries', async () => {
      answers.push('0 2 2 7 1-9');
      await expect(prompt.multiSelect('Pick', ['a', 'b', 'c'])).resolves.toEqual(['b', 'a', 'c']);
    });

    it('returns nothing for an empty answer', async () => {
      answers.push('');
      await expect(prompt.multiSelect('Pick', ['a'])).resolves.toEqual([]);
    });

    it('rejects an empty choice list', async () => {
      await expect(prompt.multiSelect('Pick', [])).rejects.toThrow('No choices provided');
    });
  });
});
