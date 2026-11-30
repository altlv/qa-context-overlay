import { test, expect } from '@playwright/test';
import { describeProvenance, tallyProvenance } from '../../src/quality/mutation-provenance.js';

/**
 * How many mutation rules trace to a stated requirement, and how many are one model's judgement.
 *
 * **The gap this measures.** Every mutation in `src/cli/mutate.ts` was authored by the same agent
 * that wrote the tests those mutations score. A set chosen that way cannot find a rule its author
 * never thought of: the rule is absent from the test and from the mutation, and the sweep reports
 * a perfect score. That is close to the inverse of what mutation testing is for, and nothing in
 * the repository said so until this was built.
 *
 * So the honest figure is not the score — it is how much of the set rests on something outside the
 * author's own reading. An id like `AUD-1` or a named defect is traceable to a requirement someone
 * else can check; a model name is not. Both are allowed. Only one of them is evidence.
 *
 * Counted rather than asserted, and printed beside the score, because `CLAUDE.md` rule 1b is that
 * a figure nobody re-counts rots and is then believed.
 */

test.describe('counting where a mutation set came from', () => {
  test('should count a requirement id as traceable to something outside the author', () => {
    const tally = tallyProvenance(['AUD-1', 'LED-3 and a review finding']);
    expect(
      tally.traced,
      'an id is the one source a reader can go and check for themselves, so it must be the figure that counts',
    ).toBe(2);
    expect(tally.authored, 'a traced entry must not also be counted as authored').toBe(0);
  });

  test('should count an author name as authored, not as a source', () => {
    const tally = tallyProvenance(['Claude Opus 5 (predates the provenance rule)']);
    expect(
      tally.authored,
      'a model naming itself is a record of who chose the rule, not evidence that anyone else agreed it matters',
    ).toBe(1);
    expect(tally.traced).toBe(0);
  });

  test('should count a blank source as missing rather than as provenance', () => {
    const tally = tallyProvenance(['', '   ']);
    expect(
      tally.missing,
      'an empty string must not read as a declared source, the same bypass the TDD exemption refuses',
    ).toBe(2);
    expect(tally.authored).toBe(0);
  });

  test('should report the total so no proportion has to be recomputed by hand', () => {
    expect(tallyProvenance(['AUD-1', 'Claude Opus 5', '']).total).toBe(3);
  });

  test('should report an empty set without inventing a denominator', () => {
    expect(tallyProvenance([])).toEqual({ total: 0, traced: 0, authored: 0, missing: 0 });
  });

  test('should not mistake a lowercase word with a hyphen and digits for a requirement id', () => {
    const tally = tallyProvenance(['covid-19 dashboard defect']);
    expect(
      tally.traced,
      'ids in this repository are uppercase by convention, and a loose pattern would inflate the one figure that is supposed to be conservative',
    ).toBe(0);
  });
});

test.describe('the line printed beside a score', () => {
  test('should name all three figures, since a bare percentage hides which is which', () => {
    const line = describeProvenance({ total: 10, traced: 3, authored: 6, missing: 1 });
    expect(
      line,
      'a reader who cannot see the denominator cannot tell a thorough set from a narrow one',
    ).toContain('10 declared rule(s)');
    expect(line).toContain('3 trace to a requirement id');
    expect(line).toContain('6 name only their author');
    expect(line).toContain('1 declare nothing');
  });

  test('should refuse to describe an empty set rather than print a proportion of nothing', () => {
    expect(
      describeProvenance({ total: 0, traced: 0, authored: 0, missing: 0 }),
      'an empty set has no denominator, and inventing one is how a check reports a figure it did not measure',
    ).toContain('no provenance to report');
  });
});
