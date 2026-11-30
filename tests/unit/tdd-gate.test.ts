import { test, expect } from '@playwright/test';
import { parseExemptions, tddVerdict } from '../../src/quality/tdd-gate.js';

/**
 * The gate that makes test-first mechanical instead of remembered.
 *
 * **The rule it enforces, in one sentence:** a newly added test that *passes* on the tree it
 * arrives with states no requirement the code did not already meet, so it is refused. Observing
 * the red bar stops being a discipline I might skip and becomes the condition of committing.
 *
 * Why a gate at all rather than a convention: this repository's own `HANDOFF.md` says advice with
 * no gate gets skipped, and the session that adopted test-first quoted the `n=1` rule and broke it
 * in the next message. The honest conclusion was that nothing crosses sessions except files that
 * load every time and checks that fail. This is the check.
 *
 * **Why it judges the added tests and not the suite.** "The suite is red" is satisfied by any
 * unrelated breakage, which would let a passing new test through on someone else's failure. The
 * question is whether *this* test fails for want of *this* implementation, so the outcome handed in
 * belongs to the added files alone.
 *
 * **Why the green case is `FAIL` and the unrun case is `COULD NOT CHECK`.** They are different
 * facts and a person fixes them differently: one says the test proves nothing, the other says
 * nobody looked. Collapsing them into one word is how a gate starts reporting a pass it did not
 * measure — the failure `docs/requirements.md` gives `VER-2` and `VER-3` their own words for.
 */

const base = {
  changedPaths: ['src/quality/thing.ts', 'tests/unit/thing.test.ts'],
  addedTestPaths: ['tests/unit/thing.test.ts'],
  addedTestsOutcome: 'red' as const,
  exemptions: [],
};

test.describe('a newly added test', () => {
  test('should be refused when it passes on the tree it arrives with', () => {
    const verdict = tddVerdict({ ...base, addedTestsOutcome: 'green' });
    expect(
      verdict.verdict,
      'a test that passes before its implementation exists asserts something already true, so it is not a safety net for work about to be done',
    ).toBe('FAIL');
    expect(verdict.because).toContain('tests/unit/thing.test.ts');
  });

  test('should be accepted when it fails, which is the red bar observed', () => {
    expect(tddVerdict(base).verdict).toBe('PASS');
  });

  test('should be COULD NOT CHECK when nothing ran it, never a pass', () => {
    const verdict = tddVerdict({ ...base, addedTestsOutcome: 'not-run' });
    expect(
      verdict.verdict,
      'an unrun test is unmeasured, and unmeasured must not read as verified',
    ).toBe('COULD NOT CHECK');
  });
});

test.describe('what the gate does not govern', () => {
  test('should pass a commit that adds no test, since it has nothing to judge', () => {
    const verdict = tddVerdict({
      changedPaths: ['src/quality/thing.ts'],
      addedTestPaths: [],
      addedTestsOutcome: 'not-run',
      exemptions: [],
    });
    expect(
      verdict.verdict,
      'the implementation half of a two-commit sequence adds no test; green is the suite’s business, not this gate’s',
    ).toBe('PASS');
  });

  test('should pass a commit that touches no source and no test', () => {
    expect(
      tddVerdict({
        changedPaths: ['docs/mutation-practices.md'],
        addedTestPaths: [],
        addedTestsOutcome: 'not-run',
        exemptions: [],
      }).verdict,
    ).toBe('PASS');
  });
});

test.describe('exemptions, which exist for tests backfilled onto old code', () => {
  /**
   * **Path-scoped and tracked, not an environment variable.** The first design read
   * `TDD_RED_EXEMPT` from the environment and could not work: the pre-commit hook runs
   * `npm run precommit` in a process of its own, so a variable set beside the commit never
   * reaches the check. An exemption that works only when the gate is invoked by hand is an
   * exemption that works exactly when nobody is being gated.
   *
   * A tracked file fixes more than the plumbing. Each exempt path is named with its reason, the
   * pair appears in the diff where a reviewer sees it, and a test file added later is still
   * judged — a blanket flag would have waved through everything in the batch that carried it.
   */
  test('should exempt a listed path, carrying its reason into the verdict', () => {
    const verdict = tddVerdict({
      ...base,
      addedTestsOutcome: 'green',
      exemptions: [
        { path: 'tests/unit/thing.test.ts', reason: 'backfills coverage for older code' },
      ],
    });
    expect(verdict.verdict).toBe('PASS');
    expect(
      verdict.because,
      'an exemption nobody can read afterwards is indistinguishable from the gate not running',
    ).toContain('backfills coverage for older code');
  });

  test('should still judge an added test that no exemption lists', () => {
    const verdict = tddVerdict({
      changedPaths: ['src/quality/thing.ts', 'tests/unit/a.test.ts', 'tests/unit/b.test.ts'],
      addedTestPaths: ['tests/unit/a.test.ts', 'tests/unit/b.test.ts'],
      addedTestsOutcome: 'green',
      exemptions: [{ path: 'tests/unit/a.test.ts', reason: 'predates the rule' }],
    });
    expect(
      verdict.verdict,
      'exempting one file must not wave through the rest of the batch, which is what a single blanket flag did',
    ).toBe('FAIL');
    expect(verdict.because).toContain('tests/unit/b.test.ts');
    expect(verdict.because).not.toContain('tests/unit/a.test.ts');
  });

  test('should not treat a blank reason as an exemption', () => {
    expect(
      tddVerdict({
        ...base,
        addedTestsOutcome: 'green',
        exemptions: [{ path: 'tests/unit/thing.test.ts', reason: '   ' }],
      }).verdict,
      'a listed path with nothing said about it is a silent opt-out, the shape AUD-1 closed once already',
    ).toBe('FAIL');
  });

  test('should ignore an exemption for a path this batch does not add', () => {
    expect(
      tddVerdict({
        ...base,
        addedTestsOutcome: 'green',
        exemptions: [{ path: 'tests/unit/elsewhere.test.ts', reason: 'predates the rule' }],
      }).verdict,
      'a stale entry must not exempt whatever happens to be added next',
    ).toBe('FAIL');
  });
});

test.describe('which fix the refusal names', () => {
  /**
   * Both are a green new test; the person does something different about each. The precedent is
   * `src/quality/mutation-scope.ts`, which prints the covered *and* uncovered counts for the same
   * reason — a reader who cannot tell which case they are in cannot act on the refusal.
   */
  test('should point at splitting the commit when source arrived with the test', () => {
    const verdict = tddVerdict({ ...base, addedTestsOutcome: 'green' });
    expect(verdict.because).toContain('src/quality/thing.ts');
    expect(
      verdict.because.toLowerCase(),
      'test and implementation in one commit is the shape this rule exists to split, so say so',
    ).toContain('separate commit');
  });

  test('should point at the exemption when no source arrived with it', () => {
    const verdict = tddVerdict({
      changedPaths: ['tests/unit/thing.test.ts'],
      addedTestPaths: ['tests/unit/thing.test.ts'],
      addedTestsOutcome: 'green',
      exemptions: [],
    });
    expect(verdict.verdict).toBe('FAIL');
    expect(
      verdict.because,
      'a test added onto code that already works is a backfill, and the fix is to declare it rather than to split anything',
    ).toContain('.ai/state/tdd-exempt.json');
  });
});

test.describe('reading the exemption file', () => {
  /**
   * Fail-closed in both failure modes: an absent or malformed file yields **no** exemptions, which
   * is the strict direction. Someone whose intended exemption was mistyped sees the refusal and
   * goes looking; the opposite default would wave work through on a syntax error.
   */
  test('should read a path and reason pair', () => {
    expect(
      parseExemptions('[{"path":"tests/unit/a.test.ts","reason":"predates the rule"}]'),
    ).toEqual([{ path: 'tests/unit/a.test.ts', reason: 'predates the rule' }]);
  });

  test('should yield nothing when there is no file', () => {
    expect(parseExemptions(null)).toEqual([]);
  });

  test('should yield nothing rather than throw on text that is not the expected shape', () => {
    expect(parseExemptions('{ not json'), 'a broken file must not stop the gate running').toEqual(
      [],
    );
    expect(
      parseExemptions('[{"path":"a"}]'),
      'an entry with no reason is not an exemption',
    ).toEqual([]);
    expect(parseExemptions('"a string"')).toEqual([]);
  });
});
