import { test, expect } from '@playwright/test';
import { tddVerdict } from '../../src/quality/tdd-gate.js';

/**
 * The gate that makes test-first mechanical instead of remembered.
 *
 * **What it asks, in one sentence:** does each newly added test fail when this batch's source
 * changes are absent? If it passes without them, it states no requirement the code did not already
 * meet, and it is refused.
 *
 * **Why that question and not the commit's shape.** Until 2026-12-01 this gate refused a batch in
 * which an added test passed while source changed, and told the author to land the test in a
 * separate commit first. That was the wrong instrument, and the reasoning behind it was circular:
 * the shape of a commit is chosen *after* the work, so any finished batch — code written first,
 * tests written after — can be sliced into a tests commit and a code commit, and checking out the
 * first will show red every time. A history in that shape is reproducible from work done in
 * exactly the wrong order, so it is evidence about the slicing, not about the work.
 *
 * What *can* be measured is whether the test needs the implementation. That is one run against a
 * tree without the change, and it is what the outcome handed in now reports. It is strictly
 * stronger than the old rule, which refused a genuinely sensitive test for being packaged
 * together, and never once checked whether the test it waved through in two commits could fail.
 *
 * **What it still cannot measure, stated so the gate is not mistaken for the whole rule.** Nothing
 * in the tree records *when* a test was written. Ordering in time is enforceable only where the
 * work happens — as a precondition in a coding role's setup — and verifiable only from a record
 * written while it happened. This gate is about sensitivity. The rest is `PLAN.md`'s.
 *
 * **Why it judges the added tests and not the suite.** "The suite is red" is satisfied by any
 * unrelated breakage, which would let a vacuous new test through on someone else's failure. The
 * question is whether *this* test fails for want of *this* implementation.
 *
 * **Why green is `FAIL` and unrun is `COULD NOT CHECK`.** Different facts, fixed differently: one
 * says the test proves nothing, the other says nobody looked. Collapsing them is how a gate starts
 * reporting a pass it did not measure — the failure `docs/requirements.md` gives `VER-2` and
 * `VER-3` separate words for.
 */

const base = {
  changedPaths: ['src/quality/thing.ts', 'tests/unit/thing.test.ts'],
  addedTestPaths: ['tests/unit/thing.test.ts'],
  outcomeWithoutChange: 'red' as const,
};

test.describe('an added test, measured against a tree without the change', () => {
  test('should pass when the test fails without the change, which is the red bar itself', () => {
    const verdict = tddVerdict(base);
    expect(
      verdict.verdict,
      'failing without the implementation is the whole property: the test states a requirement the code did not already meet',
    ).toBe('PASS');
  });

  test('should refuse a test that passes without the source change it arrived with', () => {
    const verdict = tddVerdict({ ...base, outcomeWithoutChange: 'green' });
    expect(verdict.verdict).toBe('FAIL');
    expect(
      verdict.because,
      'the refusal has to name the change the test failed to exercise, or the author cannot tell which of the two to fix',
    ).toContain('src/quality/thing.ts');
  });

  test('should be COULD NOT CHECK when nothing ran it, never a pass', () => {
    expect(
      tddVerdict({ ...base, outcomeWithoutChange: 'not-run' }).verdict,
      'unmeasured is not verified, and a gate that reports a pass it did not measure is worse than no gate',
    ).toBe('COULD NOT CHECK');
  });

  test('should pass a batch that adds no test at all', () => {
    expect(
      tddVerdict({ ...base, addedTestPaths: [], outcomeWithoutChange: 'not-run' }).verdict,
      'there is no added test to ask about, and whether the suite is green is the suite’s business',
    ).toBe('PASS');
  });
});

test.describe('a test added to code that already works', () => {
  /**
   * A backfill changes no source, so there is nothing in the batch for the test to have been
   * written after. Measured against a tree without the batch's changes — which is the same tree —
   * it passes, and that is the expected answer rather than a finding.
   *
   * Refusing here would forbid closing a coverage gap, and 45 of this repository's 131 source
   * files have no test at all. A gate that makes the remedy impossible is not strictness.
   */
  test('should pass when no source changed with it', () => {
    const verdict = tddVerdict({
      changedPaths: ['tests/unit/thing.test.ts'],
      addedTestPaths: ['tests/unit/thing.test.ts'],
      outcomeWithoutChange: 'green',
    });
    expect(verdict.verdict).toBe('PASS');
    expect(
      verdict.because.toLowerCase(),
      'the verdict must say which case it decided, or a reader cannot tell a backfill from a gate that stopped working',
    ).toContain('no source');
  });
});

test.describe('what the change of instrument allows that the old rule refused', () => {
  /**
   * The behavioural difference, pinned. The old rule refused this batch outright and demanded two
   * commits. The test here is sensitive — it fails without the implementation — so the packaging
   * was never the problem, and requiring a particular packaging proved nothing about the work.
   */
  test('should accept a sensitive test landing in the same batch as its implementation', () => {
    expect(
      tddVerdict({
        changedPaths: ['src/quality/thing.ts', 'tests/unit/thing.test.ts'],
        addedTestPaths: ['tests/unit/thing.test.ts'],
        outcomeWithoutChange: 'red',
      }).verdict,
      'the old rule refused exactly this and asked for a commit split, which any finished work can produce afterwards',
    ).toBe('PASS');
  });
});

test.describe('what cannot be excused', () => {
  /**
   * The declared exemption file was removed on 2026-11-30: its only legitimate job was the
   * backfill case, now decided on its own terms, while its real effect was to make the hard case
   * appealable by editing a file the refusal itself named. A refusal that tells you which file to
   * edit to silence it is a form, not a gate.
   */
  test('should refuse without naming anything the author could edit to make it go away', () => {
    const verdict = tddVerdict({ ...base, outcomeWithoutChange: 'green' });
    expect(verdict.verdict, 'a test that passes without the change must be refused').toBe('FAIL');
    expect(
      verdict.because,
      'naming a file the author can edit to make the refusal go away turns the gate into a form, which is why the exemption list was removed',
    ).not.toContain('tdd-exempt');
  });

  test('should name every added test in the batch, not merely the first', () => {
    const verdict = tddVerdict({
      changedPaths: ['src/quality/thing.ts', 'tests/unit/a.test.ts', 'tests/unit/b.test.ts'],
      addedTestPaths: ['tests/unit/a.test.ts', 'tests/unit/b.test.ts'],
      outcomeWithoutChange: 'green',
    });
    expect(verdict.verdict).toBe('FAIL');
    for (const path of ['tests/unit/a.test.ts', 'tests/unit/b.test.ts']) {
      expect(
        verdict.because,
        `${path} must be named, or a partial fix reads as a clean pass`,
      ).toContain(path);
    }
  });
});

test.describe('what the verdict must not claim', () => {
  /**
   * **The trap this pins shut.** The PASS message used to read "so each states a requirement the
   * code did not already meet" — an inference from *the test failed* to *the test states a
   * requirement*, which this gate cannot make. A test written about the implementation, asserting
   * an internal shape that does not exist yet, fails without it too: it passes this gate while
   * being maximally coupled to the code, the exact thing test-first exists to avoid.
   *
   * That sentence goes into a run record, so the record would have carried a claim nobody
   * measured. Writing it down is not a wording preference; it is the difference between a floor
   * and a goal, and a gate mistaken for a goal changes what people write to satisfy it.
   */
  test('should not claim a sensitive test states a requirement', () => {
    const verdict = tddVerdict({ ...base, outcomeWithoutChange: 'red' });
    expect(verdict.verdict).toBe('PASS');
    expect(
      verdict.because,
      'inferring a stated requirement from a failing test is a claim this gate cannot measure, and it would travel into the run record as if it had',
    ).not.toMatch(/states a requirement the code/);
  });

  test('should say what it did measure, so a reader can weigh it', () => {
    const verdict = tddVerdict({ ...base, outcomeWithoutChange: 'red' });
    expect(
      verdict.because.toLowerCase(),
      'a verdict that does not name its own property is indistinguishable from one that measured something else',
    ).toContain('sensitive');
  });
});
