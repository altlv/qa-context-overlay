import { test, expect } from '@playwright/test';
import { describeScope, type MutationScopeInput } from '../../src/quality/mutation-scope.js';

/**
 * Does `mutate --changed` admit when it checked nothing?
 *
 * The defect these are written against exited 0 on an empty intersection, so the first thing each
 * case asserts is the decision, not the wording. Every case also pins the *other* answer: a test
 * that only checked the could-not-check path would pass against an implementation that refused
 * every input, which is the neighbouring claim this repo keeps catching. Verified by poisoning the
 * module four ways — body throwing, body emptied, always could-not-check, and the original defect
 * restored — and all four turn this file red.
 */
const base: MutationScopeInput = {
  selectedCount: 10,
  totalCount: 160,
  touchedFiles: ['src/file1.ts', 'src/file2.ts'],
  neighbourFiles: [],
  coveredFiles: ['src/file1.ts', 'src/file2.ts'],
};

test.describe('describeScope', () => {
  test('refuses to pass when no mutation covers any changed file', () => {
    const result = describeScope({ ...base, selectedCount: 0, coveredFiles: [] });

    expect(
      result.decision,
      'an empty intersection measured nothing, so it cannot be a pass',
    ).toEqual({ kind: 'could-not-check', reason: 'no-mutation-covers-the-changes', exitCode: 2 });
    expect(result.message, 'says so in words, not only in the exit code').toContain('NOT a pass');
    expect(result.message, 'names the files it could not check').toContain('- src/file2.ts');
  });

  test('distinguishes a clean tree from an uncovered change', () => {
    const result = describeScope({
      selectedCount: 0,
      totalCount: 160,
      touchedFiles: [],
      neighbourFiles: [],
      coveredFiles: [],
    });

    expect(result.decision, 'still not a pass, but a different thing to fix').toEqual({
      kind: 'could-not-check',
      reason: 'nothing-has-changed',
      exitCode: 2,
    });
    expect(result.message, 'the reason a person can act on').toContain(
      'Nothing changed in the scope given',
    );
  });

  test('proceeds when every changed file is covered, and claims nothing more', () => {
    const result = describeScope(base);

    expect(result.decision, 'mutations were selected, so the run goes ahead').toEqual({
      kind: 'proceed',
    });
    expect(result.message).toContain('10 of 160 mutation(s)');
    expect(result.message, 'both counts, each named for what it is').toContain(
      'covering 2 of the 2 file(s) that changed',
    );
    expect(result.message, 'nothing is uncovered, so no gap is reported').not.toContain(
      'No mutation covers the other',
    );
  });

  test('reports the covered count and the touched count as different numbers', () => {
    /**
     * The second defect in the same four lines. The old line printed the intersection's size
     * labelled "touched file(s)", so one covered file out of three touched read as "across 1
     * touched file(s)" — the number a reader wanted was absent and the one shown was mislabelled.
     * This asserts both numbers appear with their own names, which is the assertion the first
     * version of this test file got wrong: it pinned `across 1 touched file(s)` and called it
     * "should report covered file count", locking the bug in behind a passing test.
     */
    const result = describeScope({
      ...base,
      selectedCount: 5,
      touchedFiles: ['src/file1.ts', 'src/file2.ts', 'src/file3.ts'],
      coveredFiles: ['src/file1.ts'],
    });

    expect(result.decision).toEqual({ kind: 'proceed' });
    expect(result.message, 'covered and touched are both stated, and are not the same').toContain(
      'covering 1 of the 3 file(s) that changed',
    );
    expect(result.message, 'the mislabelled phrasing is gone').not.toContain('across 1 touched');
    expect(result.message, 'the uncovered remainder is counted').toContain(
      'No mutation covers the other 2 of them',
    );
    expect(result.message, 'and named, so the gap is actionable').toContain('- src/file2.ts');
    expect(result.message).toContain('- src/file3.ts');
  });
});

test.describe('one hop out — the callers and callees a change reaches', () => {
  /**
   * **Why the scope widened.** "Touched" meant the files the working tree reports as changed, and
   * that is not what a change touches. The logic around a changed unit — what hands it input and
   * what consumes its output — can break while the unit's own file still passes, so the gate was
   * narrower than the rule it was standing in for. `repomap.ts` already computed the one hop and
   * nothing joined the two.
   *
   * **Why the two groups must stay labelled apart.** This module exists because a count was once
   * printed under the label of a different input. Folding neighbours into "files that changed"
   * would be that same defect: a reader checking whether their change is covered would be shown a
   * number that cannot tell them. One hop also only widens what gets *checked* — it never makes a
   * neighbour's mutation into evidence about the change itself.
   */
  test('should name the neighbours under their own label, never as files that changed', () => {
    const result = describeScope({
      selectedCount: 3,
      totalCount: 191,
      touchedFiles: ['src/a.ts'],
      neighbourFiles: ['src/b.ts', 'src/c.ts'],
      coveredFiles: ['src/a.ts', 'src/b.ts'],
    });

    expect(result.decision).toEqual({ kind: 'proceed' });
    expect(
      result.message,
      'the changed count must be of changed files alone, or widening the scope quietly inflates it',
    ).toContain('1 of the 1 file(s) that changed');
    expect(
      result.message,
      'a reader must be able to tell which files were pulled in by the hop rather than edited',
    ).toContain('that call them or that they call');
  });

  test('should not let a covered neighbour hide an unchecked change', () => {
    const result = describeScope({
      selectedCount: 2,
      totalCount: 191,
      touchedFiles: ['src/a.ts'],
      neighbourFiles: ['src/b.ts'],
      coveredFiles: ['src/b.ts'],
    });

    expect(result.decision, 'something was measured, so this is not could-not-check').toEqual({
      kind: 'proceed',
    });
    expect(
      result.message,
      'nothing declares a rule for the file that actually changed, and that must be said out loud',
    ).toContain('0 of the 1 file(s) that changed');
    expect(result.message, 'and the file must be named, or the gap is not actionable').toContain(
      '- src/a.ts',
    );
  });

  test('should name both groups when nothing was selected at all', () => {
    const result = describeScope({
      selectedCount: 0,
      totalCount: 191,
      touchedFiles: ['src/a.ts'],
      neighbourFiles: ['src/b.ts'],
      coveredFiles: [],
    });

    expect(result.decision).toEqual({
      kind: 'could-not-check',
      reason: 'no-mutation-covers-the-changes',
      exitCode: 2,
    });
    expect(
      result.message,
      'the hop was searched too, so a reader knows the gap is wider than their own edit',
    ).toContain('src/b.ts');
  });
});

test.describe('naming the scope it actually measured', () => {
  /**
   * **Found by using `--since` for the first time, on 2026-12-05.** The header was the literal
   * string `Scoped to --changed`, and the file list read `file(s) that changed`. Run as
   * `mutate --since c3d0f83` over four pushed commits it therefore reported a scope nobody had
   * asked for: the flag named was not the flag given, and the files had changed in a commit range
   * rather than by whoever was reading the output.
   *
   * That is the exact failure this module exists to prevent — it was written because a scoped
   * summary said "across the files you changed" while covering neighbours too. A report that
   * misnames its own scope is worse than a missing one, because the number beside it looks
   * answerable.
   */
  test('should name the scope it was given rather than a fixed flag', () => {
    const { message } = describeScope({
      scope: '--since c3d0f83',
      selectedCount: 3,
      totalCount: 10,
      touchedFiles: ['src/a.ts'],
      neighbourFiles: [],
      coveredFiles: ['src/a.ts'],
    });
    expect(
      message,
      'the header must say which scope produced the number, or the number is unattributable',
    ).toContain('--since c3d0f83');
  });

  test('should still name --changed when that is the scope', () => {
    const { message } = describeScope({
      scope: '--changed',
      selectedCount: 1,
      totalCount: 10,
      touchedFiles: ['src/a.ts'],
      neighbourFiles: [],
      coveredFiles: ['src/a.ts'],
    });
    expect(message).toContain('--changed');
  });

  test('should not claim the reader changed files that a range changed', () => {
    const { message } = describeScope({
      scope: '--since origin/main',
      selectedCount: 1,
      totalCount: 10,
      touchedFiles: ['src/a.ts'],
      neighbourFiles: [],
      coveredFiles: ['src/a.ts'],
    });
    expect(
      message,
      'a range changed those files; the person reading the output may have changed nothing',
    ).not.toContain('you changed');
  });
});

test.describe('the messages that tell you what to run instead', () => {
  /**
   * **Both were stale, and the second had been wrong since 2026-11-30.** Observed by running
   * `mutate --since HEAD` on a clean tree on 2026-12-05:
   *
   *  - "The working tree reports no changed files, so `--changed` selected nothing" — the working
   *    tree is not what a range consults, and `--changed` was not the flag given.
   *  - "run `npm run mutate` without `--changed` to score the whole set" — since the default
   *    inverted, running it *without* a flag is the scoped run. The full sweep is `--all`. So the
   *    advice sent a reader back to the same narrow scope they were trying to widen.
   *
   * A gate that tells you the wrong remedy is worse than one that stays quiet: the reader follows
   * it, gets the same answer, and concludes the tool is broken rather than the advice.
   */
  test('should name the scope that found nothing, not a flag it was not given', () => {
    const { message } = describeScope({
      scope: '--since origin/main',
      selectedCount: 0,
      totalCount: 10,
      touchedFiles: [],
      neighbourFiles: [],
      coveredFiles: [],
    });
    expect(message, 'the message must name the scope that came up empty').toContain(
      '--since origin/main',
    );
  });

  test('should point at the flag that actually sweeps everything', () => {
    const { message } = describeScope({
      scope: '--changed',
      selectedCount: 0,
      totalCount: 10,
      touchedFiles: ['src/unregistered.ts'],
      neighbourFiles: [],
      coveredFiles: [],
    });
    expect(
      message,
      'the full sweep is `--all`; telling a reader to run it "without --changed" sends them back to the scoped run, since the default inverted',
    ).toContain('--all');
    expect(message).not.toContain('without --changed');
  });
});
