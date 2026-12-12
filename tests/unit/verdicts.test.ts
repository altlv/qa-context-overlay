import { test, expect } from '@playwright/test';
import {
  aggregate,
  asVerdict,
  exitCodeFor,
  isVerdict,
  PRECEDENCE,
  reasonOf,
  VERDICTS,
  verdictOf,
  type CheckOutcome,
  type Member,
  type Verdict,
} from '../../src/qe/verdicts.js';

/**
 * `VER-1`–`VER-4` in `docs/requirements.md`.
 *
 * `VER-1` asks for two things and the second is the one usually skipped: the type admits no other
 * value, **and every value is reachable**. A set with an unreachable member is a set that lies
 * about what the code can say, so each of the five is driven from a real outcome here rather than
 * written as a literal.
 *
 * `VER-2` is asserted structurally where it can be — `PASS` has exactly one source — and by test
 * where it cannot. `VER-3`'s aggregation rule and `VER-4`'s weakest-member rule are tested in the
 * direction they fail: towards a green summary over something that did not run.
 */

const member = (name: string, verdict: Verdict): Member => ({ name, verdict });

test.describe('VER-1: the set is closed and every member is reachable', () => {
  test('the set is exactly the five the register names', () => {
    expect(VERDICTS, 'a sixth word is the silent third state wearing a name').toEqual([
      'PASS',
      'FAIL',
      'NOT RUN',
      'COULD NOT CHECK',
      'NEEDS JUDGEMENT',
    ]);
  });

  test('each of the five is reachable from a real outcome', () => {
    // Not written as literals: a set whose members no code path produces is a set that lies about
    // what a check can say. Each comes out of `verdictOf`, which is the only producer.
    const reached = new Set<Verdict>([
      verdictOf({ ran: 'completed', passed: true }),
      verdictOf({ ran: 'completed', passed: false }),
      verdictOf({ ran: 'not-started', because: 'no suite' }),
      verdictOf({ ran: 'incomplete', because: 'the artefact is gone' }),
      verdictOf({ ran: 'needs-judgement', because: 'is this risk real' }),
    ]);
    expect([...reached].sort()).toEqual([...VERDICTS].sort());
  });

  test('anything outside the set is refused rather than defaulted', () => {
    expect(isVerdict('GREEN')).toBe(false);
    expect(isVerdict('pass')).toBe(false);
    expect(
      asVerdict('CONDITIONAL'),
      'a parser that falls back is how an unrecognised verdict becomes a known one',
    ).toBe(null);
    expect(asVerdict(undefined)).toBe(null);
    expect(asVerdict('NOT RUN')).toBe('NOT RUN');
  });
});

test.describe('VER-2: no type represents a verdict the code has not earned', () => {
  test('PASS has exactly one source, and it declares completion', () => {
    const sources: CheckOutcome[] = [
      { ran: 'completed', passed: true },
      { ran: 'completed', passed: false },
      { ran: 'not-started', because: 'x' },
      { ran: 'incomplete', because: 'x' },
      { ran: 'needs-judgement', because: 'x' },
    ];
    const passing = sources.filter((outcome) => verdictOf(outcome) === 'PASS');
    expect(
      passing,
      'a check that did not finish must have no route to a pass, for code nobody has written yet',
    ).toEqual([{ ran: 'completed', passed: true }]);
  });

  test('a completed check cannot report COULD NOT CHECK', () => {
    expect(
      verdictOf({ ran: 'completed', passed: false }),
      'a check that finished and found a problem must not hide behind an unknown',
    ).not.toBe('COULD NOT CHECK');
    expect(verdictOf({ ran: 'completed', passed: true })).not.toBe('COULD NOT CHECK');
  });

  test('every unknown carries its reason, and a completed check carries none', () => {
    // A reason-free unknown is indistinguishable from a forgotten one.
    expect(
      reasonOf({ ran: 'not-started', because: 'vitest is not installed' }),
      'a reason-free unknown is indistinguishable from a forgotten one',
    ).toBe('vitest is not installed');
    expect(reasonOf({ ran: 'incomplete', because: 'gate.json is gone' })).toBe('gate.json is gone');
    expect(reasonOf({ ran: 'completed', passed: true })).toBe(null);
  });
});

test.describe('VER-3: NOT RUN never aggregates into PASS', () => {
  test('one NOT RUN among passing members decides the aggregate', () => {
    const result = aggregate([
      member('assert-quality', 'PASS'),
      member('mutation strength', 'NOT RUN'),
      member('report', 'PASS'),
    ]);
    expect(
      result.verdict,
      'this is the failure the register says has cost most: a suite that could not start reporting like one that ran',
    ).toBe('NOT RUN');
    expect(result.weakest?.name).toBe('mutation strength');
  });

  test('an empty aggregate is NOT RUN, not PASS', () => {
    const result = aggregate([]);
    expect(
      result.verdict,
      'a vacuous green is how a gate comes to be trusted for something it never ran',
    ).toBe('NOT RUN');
    expect(result.because).toContain('nothing was checked');
    expect(result.weakest).toBe(null);
  });

  test('NOT RUN ranks above COULD NOT CHECK, because nothing ran at all', () => {
    const result = aggregate([member('a', 'COULD NOT CHECK'), member('b', 'NOT RUN')]);
    expect(
      result.verdict,
      'of the two unknowns, nothing-executed is the larger hole and the one that has cost most here',
    ).toBe('NOT RUN');
    expect(PRECEDENCE.indexOf('NOT RUN')).toBeLessThan(PRECEDENCE.indexOf('COULD NOT CHECK'));
  });

  test('NEEDS JUDGEMENT does not aggregate into PASS either', () => {
    expect(aggregate([member('a', 'PASS'), member('b', 'NEEDS JUDGEMENT')]).verdict).toBe(
      'NEEDS JUDGEMENT',
    );
  });
});

test.describe('VER-4: an aggregate names its weakest member', () => {
  test('a known red wins over every unknown and is named', () => {
    const result = aggregate([
      member('design', 'PASS'),
      member('mutation strength', 'NOT RUN'),
      member('changed specs pass', 'FAIL'),
      member('report', 'COULD NOT CHECK'),
    ]);
    expect(
      result.verdict,
      'hiding a red behind an unknown is non-negotiable 4 performed by the reporting layer',
    ).toBe('FAIL');
    expect(result.weakest?.name).toBe('changed specs pass');
    expect(result.because).toContain('changed specs pass');
  });

  test('the output says how many other members did not pass', () => {
    const result = aggregate([member('a', 'FAIL'), member('b', 'NOT RUN'), member('c', 'PASS')]);
    expect(result.because).toContain('1 other member');
    expect(result.notPassing.map((each) => each.name)).toEqual(['a', 'b']);
  });

  test('an all-passing aggregate names no weakest member and says how many passed', () => {
    const result = aggregate([member('a', 'PASS'), member('b', 'PASS')]);
    expect(
      result.verdict,
      'a pass must still be reachable, or the rule is a refusal rather than a check',
    ).toBe('PASS');
    expect(result.weakest).toBe(null);
    expect(result.notPassing).toEqual([]);
    expect(result.because).toContain('2 member(s)');
  });

  test('a single non-passing member is named without an "other members" clause', () => {
    const result = aggregate([member('only', 'COULD NOT CHECK')]);
    expect(result.because).toBe('COULD NOT CHECK — only');
  });
});

test.describe('the exit convention lives in one place', () => {
  test('0 PASS, 1 FAIL, 2 for everything undecided', () => {
    expect(exitCodeFor('PASS')).toBe(0);
    expect(exitCodeFor('FAIL')).toBe(1);
    for (const verdict of ['NOT RUN', 'COULD NOT CHECK', 'NEEDS JUDGEMENT'] as const) {
      expect(exitCodeFor(verdict), `${verdict} must not read as a pass or a red`).toBe(2);
    }
  });

  test('an exit code cannot be turned back into a verdict, which is why aggregate exists', () => {
    /**
     * The defect this module was built around. `inject-check` combined two verdicts with
     * `Math.max` over their codes and rebuilt a word from the number, so `NOT RUN` and
     * `NEEDS JUDGEMENT` both printed as `COULD NOT CHECK` — two distinct unknowns collapsed by a
     * round trip through an integer that cannot tell them apart.
     */
    const undecided = (['NOT RUN', 'COULD NOT CHECK', 'NEEDS JUDGEMENT'] as const).map(exitCodeFor);
    expect(
      new Set(undecided).size,
      'all three share one code, so the code is not the verdict',
    ).toBe(1);
    expect(
      aggregate([member('figures', 'NOT RUN'), member('context', 'COULD NOT CHECK')]).verdict,
      'aggregating the verdicts keeps the distinction the codes lose',
    ).toBe('NOT RUN');
  });
});

test.describe('the trust boundary: a verdict read back off disk', () => {
  /**
   * Verdicts come back from `record.jsonl`, `gate.json` and archived ledgers as strings a
   * `JSON.parse` produced and a cast called `Verdict`. The type cannot help there, and without a
   * guard `PRECEDENCE.indexOf` returns `-1`, which sorts ahead of `FAIL` — so an unrecognised
   * string would leave `aggregate` as the aggregate's own verdict, the one thing `VER-1` forbids.
   */
  const fromDisk = (value: string): Member => ({
    name: 'an archived step',
    verdict: value as Verdict,
  });

  test('an unrecognised verdict cannot leave the aggregate', () => {
    const result = aggregate([member('a', 'PASS'), fromDisk('GREEN')]);
    expect(VERDICTS, 'the aggregate must report one of the five whatever it was handed').toContain(
      result.verdict,
    );
    expect(result.verdict).toBe('COULD NOT CHECK');
  });

  test('it degrades to undecided rather than to a red', () => {
    // A false finding sends someone hunting what did not happen; nobody measured anything here.
    expect(
      aggregate([fromDisk('whatever')]).verdict,
      'a false finding sends someone hunting what did not happen; nobody measured anything here',
    ).not.toBe('FAIL');
  });

  test('the member keeps its name and the value is quoted, so the fix is findable', () => {
    const result = aggregate([fromDisk('GREEN')]);
    expect(
      result.weakest?.name,
      'a degradation that loses which member caused it is a mystery rather than a finding',
    ).toContain('an archived step');
    expect(result.weakest?.name).toContain('"GREEN"');
  });

  test('an all-passing aggregate still counts every member it was handed', () => {
    expect(aggregate([member('a', 'PASS'), member('b', 'PASS')]).because).toContain('2 member(s)');
  });
});
