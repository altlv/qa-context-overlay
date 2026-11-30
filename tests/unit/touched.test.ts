import { test, expect } from '@playwright/test';
import { testsFor } from '../../src/quality/touched.js';

/**
 * Which tests speak for a change — and which part of the change nothing speaks for.
 *
 * **The failure this is written against.** Twice in one session a suite was read as green when it
 * was red, because its output was piped to `tail` and the exit code reported belonged to the pipe.
 * The lesson is not "be careful": it is that a verification whose result can only be read from an
 * exit code will eventually be misread. So the set this builds is reported in words, including the
 * part it cannot cover.
 *
 * **Why `unspoken` exists.** A set of tests selected by what imports the change is only as honest
 * as its coverage. A changed file that no test imports produces an empty selection, and an empty
 * selection passes — the exact false pass `mutation-scope.ts` was built for, one layer along. The
 * files nothing points at are therefore returned alongside, to be printed rather than inferred.
 */

const files = [
  { path: 'src/a.ts', testedBy: ['tests/unit/a.test.ts'] },
  { path: 'src/b.ts', testedBy: ['tests/unit/a.test.ts', 'tests/unit/b.test.ts'] },
  { path: 'src/c.ts', testedBy: [] },
  { path: 'src/d.ts', testedBy: ['tests/unit/d.test.ts'] },
];

test.describe('choosing the tests that speak for a change', () => {
  test('should select the tests that import a file in scope', () => {
    expect(testsFor(files, ['src/a.ts']).tests).toEqual(['tests/unit/a.test.ts']);
  });

  test('should leave out tests that import nothing in scope', () => {
    expect(
      testsFor(files, ['src/a.ts']).tests,
      'a set wider than the change is the full suite with extra steps',
    ).not.toContain('tests/unit/d.test.ts');
  });

  test('should name a test once even when it imports two files in scope', () => {
    expect(
      testsFor(files, ['src/a.ts', 'src/b.ts']).tests,
      'a duplicate path would run the file twice and double the slowest part of the loop',
    ).toEqual(['tests/unit/a.test.ts', 'tests/unit/b.test.ts']);
  });

  test('should report a changed file that no test imports, rather than pass over it', () => {
    const set = testsFor(files, ['src/c.ts']);
    expect(set.tests, 'nothing points at it, so there is nothing to run').toEqual([]);
    expect(
      set.unspoken,
      'an empty selection passes, so the file nothing covers must be printed or the pass is false',
    ).toEqual(['src/c.ts']);
  });

  test('should not call a file unspoken when a test does import it', () => {
    expect(testsFor(files, ['src/a.ts']).unspoken).toEqual([]);
  });

  test('should report a file the map has never heard of as unspoken', () => {
    expect(
      testsFor(files, ['src/brand-new.ts']).unspoken,
      'a file added this minute is in no map, and silently dropping it is how a new module ships uncovered',
    ).toEqual(['src/brand-new.ts']);
  });

  test('should claim nothing from an empty scope', () => {
    expect(testsFor(files, [])).toEqual({ tests: [], unspoken: [], weak: [] });
  });
});

test.describe('a CLI is tested by being spawned, not by being imported', () => {
  /**
   * The first version of this reported `src/cli/mutate.ts` as covered by nothing, while
   * `tests/integration/cli.int.test.ts` exercises it by spawning it as a process. Import edges
   * cannot see that, and the map already keeps the weaker signal separately — so calling such a
   * file unspoken invites somebody to write a redundant test for code that is already covered.
   *
   * Weak is not the same as covered and is not the same as nothing. It gets its own word.
   */
  const withMentions = [
    { path: 'src/cli/thing.ts', testedBy: [], mentionedBy: ['tests/integration/cli.int.test.ts'] },
    { path: 'src/quality/orphan.ts', testedBy: [], mentionedBy: [] },
  ];

  test('should report a spawned CLI as weakly covered rather than unspoken', () => {
    const set = testsFor(withMentions, ['src/cli/thing.ts']);
    expect(
      set.unspoken,
      'a file a spec names is not uncovered, and saying so sends someone to duplicate a test that exists',
    ).toEqual([]);
    expect(
      set.weak,
      'but naming is weaker evidence than importing, so it is said separately',
    ).toEqual(['src/cli/thing.ts']);
  });

  test('should still report a file nothing points at in any way', () => {
    const set = testsFor(withMentions, ['src/quality/orphan.ts']);
    expect(
      set.unspoken,
      'nothing imports it and nothing names it, so this set genuinely cannot speak for it',
    ).toEqual(['src/quality/orphan.ts']);
    expect(set.weak, 'and it must not be softened into weakly covered').toEqual([]);
  });

  test('should not run a mentioning spec, since naming is not a dependency', () => {
    expect(
      testsFor(withMentions, ['src/cli/thing.ts']).tests,
      'selecting every spec that merely names a file would drag in most of the suite',
    ).toEqual([]);
  });
});
