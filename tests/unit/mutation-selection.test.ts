import { test, expect } from '@playwright/test';
import {
  anchorFaults,
  mutationsToRun,
  parseShard,
  parseSince,
  sweepScope,
} from '../../src/quality/mutation-selection.js';

/**
 * Which mutations a run should attempt, and how a sweep splits across processes.
 *
 * **Measured first, on 2026-11-30.** A bare Playwright boot is **1.85s**; a caught mutation costs
 * **3.3s** because `--max-failures=1` stops the suite at the first failure. So roughly 191 × 1.85s
 * — about six minutes — is fixed process startup that no amount of narrowing *within* a run can
 * remove. `mutate.ts` already records that scoping each mutation to the project that can kill it
 * was worth **4%** (3297ms against 3154ms) for exactly this reason.
 *
 * That leaves two honest levers, and these are them: run fewer mutations when little changed, and
 * overlap the boots across processes.
 *
 * **The correctness gap this closes.** `--changed` selected mutations whose *file* the tree had
 * touched. A mutation's outcome can also change when the **test** that catches it changes — weaken
 * an assertion and a rule silently stops being covered, while the scoped gate reports nothing
 * because no source file moved. That is the one case where a scoped sweep was not merely narrow
 * but wrong.
 */

test.describe('splitting a sweep across processes', () => {
  const ten = Array.from({ length: 10 }, (_, index) => index);

  test('should divide the set so every mutation lands in exactly one shard', () => {
    const shards = [1, 2, 3].map((k) => parseShard(`${k}/3`));
    const taken = shards.flatMap((shard) =>
      'take' in shard ? ten.filter((_, index) => shard.take(index)) : [],
    );
    expect(
      [...taken].sort((a, b) => a - b),
      'a mutation in no shard is unchecked while the run reports a score, which is the false pass this tool exists to catch',
    ).toEqual(ten);
    expect(new Set(taken).size, 'and none may be scored twice').toBe(ten.length);
  });

  test('should keep the shards within one of each other in size', () => {
    const sizes = [1, 2, 3].map((k) => {
      const shard = parseShard(`${k}/3`);
      return 'take' in shard ? ten.filter((_, index) => shard.take(index)).length : -1;
    });
    expect(
      Math.max(...sizes) - Math.min(...sizes),
      'a lopsided split means the slowest shard sets the wall clock and the parallelism is wasted',
    ).toBeLessThanOrEqual(1);
  });

  test('should take everything when there is no shard argument', () => {
    const shard = parseShard(null);
    expect('take' in shard && ten.every((_, index) => shard.take(index))).toBe(true);
  });

  test('should refuse a shard index past the count rather than silently run nothing', () => {
    const shard = parseShard('4/3');
    expect(
      'error' in shard,
      'running nothing and reporting success is how a sweep claims a score it never measured',
    ).toBe(true);
  });

  test('should refuse text that is not a k/n pair', () => {
    for (const bad of ['', 'half', '1', '0/3', '1/0', '-1/3', '1/2/3']) {
      expect('error' in parseShard(bad), `${bad} must be refused, not guessed at`).toBe(true);
    }
  });
});

test.describe('which mutations a change makes worth re-running', () => {
  const mutations = [
    { file: 'src/qe/gate.ts' },
    { file: 'src/quality/tdd-gate.ts' },
    { file: 'src/tools/aria.ts' },
  ];
  const covering = new Map<string, readonly string[]>([
    ['src/qe/gate.ts', ['tests/unit/gate.test.ts']],
    ['src/quality/tdd-gate.ts', ['tests/unit/tdd-gate.test.ts']],
    ['src/tools/aria.ts', ['tests/harness/scanner.ui.spec.ts']],
  ]);

  test('should select a mutation whose own file is in scope', () => {
    expect(mutationsToRun(mutations, ['src/qe/gate.ts'], [], covering)).toEqual([0]);
  });

  test('should select a mutation whose covering test changed, though its source did not', () => {
    expect(
      mutationsToRun(mutations, [], ['tests/unit/tdd-gate.test.ts'], covering),
      'weakening an assertion stops a rule being covered while no source file moves, and the old scope saw nothing',
    ).toEqual([1]);
  });

  test('should leave out a mutation whose file and tests are both untouched', () => {
    expect(
      mutationsToRun(mutations, ['src/qe/gate.ts'], [], covering),
      'the point of a scoped run is that it is cheap enough to actually run',
    ).not.toContain(2);
  });

  test('should name a mutation once when both its file and its test changed', () => {
    expect(
      mutationsToRun(mutations, ['src/qe/gate.ts'], ['tests/unit/gate.test.ts'], covering),
      'a duplicate would be mutated and scored twice, inflating both halves of the fraction',
    ).toEqual([0]);
  });

  test('should select nothing when nothing changed, rather than everything', () => {
    expect(mutationsToRun(mutations, [], [], covering)).toEqual([]);
  });
});

test.describe('how much of the set a run attempts by default', () => {
  /**
   * **The default is the narrow run, and the full sweep is the thing you ask for.**
   *
   * Measured 2026-11-30: of the 191 mutations, 39 target files changed that day and 152 target
   * files last changed between 9 September and 10 October — seven to eleven weeks untouched, with
   * no November activity at all. So four fifths of every full sweep re-proved that frozen tooling
   * was still covered, at 13.5s a mutation. That is cost with no information in it, and it was the
   * default because `--changed` had to be typed.
   */
  test('should attempt only the touched reach when nothing is asked for', () => {
    expect(
      sweepScope([]),
      'the full sweep was the default and cost 35-45 minutes to re-prove frozen code, so it stopped being run at all',
    ).toEqual({ kind: 'changed' });
  });

  test('should sweep everything when --all is given', () => {
    expect(sweepScope(['--all'])).toEqual({ kind: 'all' });
  });

  test('should still accept --changed, which is now what it already does', () => {
    expect(
      sweepScope(['--changed']),
      'the flag is in the README, in CLAUDE.md and in this repo own history, so removing it would break instructions already written down',
    ).toEqual({ kind: 'changed' });
  });

  test('should refuse --all and --changed together rather than picking one', () => {
    const scope = sweepScope(['--all', '--changed']);
    expect(
      'error' in scope,
      'guessing which the caller meant is how a run reports a score for a scope nobody chose',
    ).toBe(true);
  });
});

test.describe('scoping a sweep to a commit range', () => {
  /**
   * **Item 129, and the reason it kept recurring.** `CLAUDE.md` says to run `npm test` and
   * `npm run mutate` before a push. The first was always green; the second was **vacuous**, because
   * the default scope reads the *working tree* — which is clean the moment you commit. The scope
   * that matters before a push is what the unpushed commits changed, and the tool could not say
   * it. On 2026-12-01 that meant the mutation half of the pre-push rule did not run at all, and I
   * counted the covering set by hand in a scratch script afterwards. It has cost something three
   * times since.
   *
   * `--since` with no ref means the upstream branch, because "what am I about to push" is the
   * question being asked nine times out of ten.
   */
  test('should be absent when nothing asks for a range', () => {
    expect(parseSince([])).toEqual({ absent: true });
  });

  test('should take an explicit ref', () => {
    expect(parseSince(['--since', 'origin/main'])).toEqual({ ref: 'origin/main' });
  });

  test('should default to the upstream when no ref follows', () => {
    expect(
      parseSince(['--since']),
      'before a push the range is almost always "what the upstream does not have", so typing it should be optional',
    ).toEqual({ ref: 'upstream' });
  });

  test('should not swallow the next flag as a ref', () => {
    expect(
      parseSince(['--since', '--shard', '1/4']),
      'reading `--shard` as a commit-ish would make git refuse with a confusing message, or worse resolve something unintended',
    ).toEqual({ ref: 'upstream' });
  });

  test('should refuse a range and a full sweep together rather than picking one', () => {
    const scope = parseSince(['--all', '--since', 'origin/main']);
    expect(
      'error' in scope,
      'guessing which the caller meant is how a run reports a score for a scope nobody chose — the same reasoning as --all with --changed',
    ).toBe(true);
  });
});

test.describe('whether every mutation still points somewhere', () => {
  /**
   * **Why this is a function rather than a line in the sweep.** The anchor check lives inside
   * `mutate` *after* a 65-second baseline, so a stale anchor is found partway into a run that
   * rewrites source files in place — which on a tree with uncommitted work is the hazard that
   * already bit once. Renaming a field broke an anchor twice this week, and both times it was a
   * hand-written script that caught it rather than the tool.
   */
  const read = (contents: Record<string, string>) => (file: string) => contents[file] ?? null;

  test('should name an anchor that matches nothing', () => {
    const faults = anchorFaults(
      [{ file: 'a.ts', find: 'gone', breaks: 'a rule' }],
      read({ 'a.ts': 'something else' }),
    );
    expect(
      faults.join(' '),
      'a mutation whose anchor matches nothing is a rule silently unchecked, and the score still reports a full denominator',
    ).toContain('a rule');
  });

  test('should name an anchor that matches more than once', () => {
    const faults = anchorFaults(
      [{ file: 'a.ts', find: 'twice', breaks: 'an ambiguous rule' }],
      read({ 'a.ts': 'twice and twice' }),
    );
    expect(
      faults.join(' '),
      'String.replace takes the first match, so the mutation applies somewhere — just not necessarily where the rule lives',
    ).toContain('an ambiguous rule');
  });

  test('should name a file that is not there at all', () => {
    expect(
      anchorFaults([{ file: 'gone.ts', find: 'x', breaks: 'a moved rule' }], read({})).join(' '),
    ).toContain('a moved rule');
  });

  test('should report nothing when every anchor resolves exactly once', () => {
    expect(
      anchorFaults(
        [
          { file: 'a.ts', find: 'once', breaks: 'one' },
          { file: 'b.ts', find: 'also', breaks: 'two' },
        ],
        read({ 'a.ts': 'once only', 'b.ts': 'also only' }),
      ),
    ).toEqual([]);
  });
});
