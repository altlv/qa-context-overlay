import { test, expect } from '@playwright/test';
import {
  acceptDispute,
  CHECKS,
  checkFor,
  height,
  isMechanical,
  l2Condemns,
  l2Verdict,
  MECHANICAL,
  overturns,
  registryNameFor,
  reportLadder,
  unjustified,
  unregistered,
  type CheckEntry,
  type Dispute,
} from '../../src/qe/ladder.js';
import type { Claim, Layer } from '../../src/qe/claims.js';
import type { Verdict } from '../../src/qe/verdicts.js';

/**
 * `LAD-1`–`LAD-5` in `docs/requirements.md`.
 *
 * Two of these are types and are asserted as such: `CheckEntry` cannot express an `L2` check
 * without a justification (`LAD-2`), and `L2Result` cannot express a `FAIL` (`LAD-4`). A test can
 * only confirm the type is the shape claimed — the guarantee itself is the compiler's, and it
 * holds for code nobody has written yet, which no test does.
 *
 * `LAD-3` and `LAD-5` are logic, and both are tested towards the failure that matters: a script's
 * red quietly becoming a model's green, and a dispute turning into an override.
 *
 * **Nothing here tests the sixth rule, and it is named nowhere in this file for that reason.** An
 * escalation rate needs an L2 verifier to have escalated something, and no verifier exists. A
 * citation would have made `npm run requirements` count it as a claim to check, which is the one
 * thing that report must not be fed.
 */

const author = {
  runId: 'test-planner-2026-12-14T00-00-00-000Z',
  role: 'test-planner',
  modelId: 'claude-opus-5',
  contextManifestHash: 'f'.repeat(64),
};

const claim = (over: Partial<Claim> = {}): Claim => ({
  id: 'c1',
  text: 'the changed specs pass',
  type: 'passed',
  evidence: [
    { kind: 'command', command: 'npx playwright test' },
    { kind: 'exit-code', code: 1 },
  ],
  layer: 'L0',
  verdict: 'FAIL',
  author,
  ...over,
});

const judged = (layer: Layer, verdict: Verdict, over: Partial<Claim> = {}): Claim =>
  claim({
    type: 'judged',
    layer,
    verdict,
    evidence: [{ kind: 'artefact', path: 'artifacts/run/report.md', sha256: 'a'.repeat(64) }],
    ...(layer === 'L0' || layer === 'L1'
      ? {}
      : { whyNotMechanical: 'reading a report needs a reader' }),
    ...over,
  });

test.describe('LAD-1 and LAD-2: the registry', () => {
  test('every registered check names what it settles', () => {
    for (const entry of CHECKS) {
      expect(entry.settles.trim(), `${entry.name} settles nothing`).not.toBe('');
      expect(entry.name.trim()).not.toBe('');
    }
  });

  test('no entry is registered above L1 without saying why', () => {
    expect(
      unjustified(),
      'spend drifts upward one reasonable-looking call at a time, and never arrives as a decision',
    ).toEqual([]);
  });

  test('the check can see an unjustified entry read back off disk', () => {
    // The type forbids this; a registry read from JSON is a cast, not a guarantee — the same
    // trust boundary `aggregate` guards in verdicts.ts.
    const fromDisk = [
      { name: 'a model check', layer: 'L2', settles: 'something' },
    ] as unknown as CheckEntry[];
    expect(
      unjustified(fromDisk),
      'a registry read from JSON is a cast, not a guarantee',
    ).toHaveLength(1);
    expect(unjustified(fromDisk)[0]).toContain('why no mechanical answer exists');
  });

  test('every check in the registry is mechanical today, which is a fact and not a pass', () => {
    /**
     * Worth asserting so it stops being true loudly rather than quietly: nothing here routes a
     * question to a model and calls the answer a verdict, so `LAD-2`'s requirement is unexercised
     * by real data and the first `L2` entry is what will test it.
     */
    const above = CHECKS.filter((entry) => !isMechanical(entry.layer));
    expect(
      above,
      'if this fails, an L2+ check now exists and escalation-rate reporting becomes due',
    ).toEqual([]);
  });

  test('a check can be found by name, and an unknown one is undefined rather than guessed', () => {
    expect(
      checkFor('red-bar')?.layer,
      'a check whose layer is wrong routes a question to the wrong rung',
    ).toBe('L1');
    expect(checkFor('not-a-check')).toBeUndefined();
  });

  test('mechanical means L0 and L1, and height orders the layers', () => {
    expect(MECHANICAL).toEqual(['L0', 'L1']);
    expect(isMechanical('L2')).toBe(false);
    expect(height('L0')).toBeLessThan(height('L4'));
  });
});

test.describe('LAD-4: an L2 verifier may not condemn', () => {
  test('a condemnation is an escalation to L3, never a FAIL', () => {
    const result = l2Condemns('this report names no oracle');
    expect(
      result.verdict,
      'a false finding is worse than a false pass: it sends someone hunting what did not happen',
    ).toBe('NEEDS JUDGEMENT');
    expect(result.verdict).not.toBe('FAIL');
    if (result.verdict !== 'NEEDS JUDGEMENT') return;
    expect(result.escalatesTo).toBe('L3');
    expect(result.because).toContain('oracle');
  });

  test('the three things L2 may return are the only three', () => {
    // The type is the guarantee; this records what the type is, so a widening is a visible change.
    expect(
      l2Verdict({ verdict: 'PASS' }),
      'the type is the guarantee; this records what it is, so a widening is a visible change',
    ).toBe('PASS');
    expect(l2Verdict({ verdict: 'COULD NOT CHECK', because: 'no report' })).toBe('COULD NOT CHECK');
    expect(l2Verdict(l2Condemns('x'))).toBe('NEEDS JUDGEMENT');
  });
});

test.describe('LAD-3: no layer overturns a mechanical finding', () => {
  test('a higher PASS over a mechanical FAIL on the same claim is reported, naming both', () => {
    const faults = overturns([claim({ layer: 'L0', verdict: 'FAIL' }), judged('L3', 'PASS')]);
    expect(
      faults,
      "a script's red returned green by a model is non-negotiable 4 with extra steps",
    ).toHaveLength(1);
    expect(faults[0]!.because).toContain('L3 returned PASS');
    expect(faults[0]!.because).toContain('L0 returned FAIL');
    // The remedy belongs in the message, or the rule reads as an obstacle.
    expect(faults[0]!.because).toContain('Dispute the check');
  });

  test('two layers disagreeing about different claims is the system working', () => {
    const faults = overturns([
      claim({ id: 'c1', layer: 'L0', verdict: 'FAIL' }),
      judged('L3', 'PASS', { id: 'c2' }),
    ]);
    expect(faults).toEqual([]);
  });

  test('a lower layer passing where a higher one failed is not an overturn', () => {
    // The rule has a direction. Only a mechanical red is protected.
    expect(overturns([claim({ layer: 'L0', verdict: 'PASS' }), judged('L3', 'FAIL')])).toEqual([]);
  });

  test('an L3 judgement is not protected from L4, because a person may overrule an opinion', () => {
    const faults = overturns([judged('L3', 'FAIL'), judged('L4', 'PASS')]);
    expect(
      faults,
      'what nothing may overturn is a script red; L4 holds intent and consequential trade-offs',
    ).toEqual([]);
  });

  test('a peer layer does not overturn, since neither is above the other', () => {
    expect(
      overturns([claim({ layer: 'L0', verdict: 'FAIL' }), claim({ layer: 'L0', verdict: 'PASS' })]),
    ).toEqual([]);
  });

  test('an L1 experiment red is protected from L2 and above', () => {
    const faults = overturns([claim({ layer: 'L1', verdict: 'FAIL' }), judged('L2', 'PASS')]);
    expect(
      faults,
      'a mutation or poison run is as mechanical as a script, and its red is as protected',
    ).toHaveLength(1);
    expect(faults[0]!.lower.layer).toBe('L1');
  });
});

test.describe('LAD-5: disputing the instrument, not its answer', () => {
  const dispute = (over: Partial<Dispute> = {}): Dispute => ({
    claimId: 'c1',
    who: 'guna',
    layer: 'L4',
    suspectedFault:
      'the poison-validity classifier reports INVALID on a poison that is red for the right reason',
    raisedAt: '2026-12-14T09:00:00.000Z',
    ...over,
  });

  test('an accepted dispute leaves the verdict exactly where it was', () => {
    const red = claim({ verdict: 'FAIL' });
    const outcome = acceptDispute(dispute(), red);
    expect(outcome.accepted).toBe(true);
    if (!outcome.accepted) return;
    expect(
      outcome.verdictStands,
      'a dispute is a defect report against the instrument, not an override of its answer',
    ).toBe('FAIL');
    expect(outcome.because).toContain('stands until the check is changed');
  });

  test('only L4 may dispute', () => {
    for (const layer of ['L0', 'L1', 'L2', 'L3'] as const) {
      const outcome = acceptDispute(dispute({ layer }), claim());
      expect(outcome.accepted, `${layer} must not be able to dispute`).toBe(false);
      expect(outcome.because).toContain('only be raised at L4');
    }
  });

  test('a dispute with no named fault is refused, because that is a disagreement with the answer', () => {
    const outcome = acceptDispute(dispute({ suspectedFault: '   ' }), claim());
    expect(
      outcome.accepted,
      'without a named fault it is a disagreement with the answer, which is what LAD-3 refuses',
    ).toBe(false);
    expect(outcome.because).toContain('suspected fault in the check');
  });

  test('a dispute with no author is refused as an anonymous override', () => {
    expect(
      acceptDispute(dispute({ who: '' }), claim()).accepted,
      'a dispute with no author is an anonymous override',
    ).toBe(false);
  });

  test('a dispute naming another claim is refused rather than applied to this one', () => {
    const outcome = acceptDispute(dispute({ claimId: 'c9' }), claim({ id: 'c1' }));
    expect(
      outcome.accepted,
      'a dispute applied to the wrong claim silences a finding nobody disputed',
    ).toBe(false);
    expect(outcome.because).toContain('c9');
  });
});

test.describe('the trace a run leaves without being asked', () => {
  test('an overturn attempt is reported from the claims a run already wrote', () => {
    const report = reportLadder([claim({ layer: 'L0', verdict: 'FAIL' }), judged('L3', 'PASS')]);
    expect(
      report.faults,
      'LAD-5 asks for a trace nobody has to remember to write; this is it',
    ).toHaveLength(1);
    expect(report.lines.join('\n')).toContain('LAD-3');
  });

  test('a clean set still says what was checked, rather than printing nothing', () => {
    // Silence and "nothing was wrong" must not look the same — the same reason flake-rate prints
    // its run count before any figure.
    const report = reportLadder([claim({ verdict: 'PASS' })]);
    expect(
      report.faults,
      'silence and "nothing was wrong" must not look the same — flake-rate prints its count for the same reason',
    ).toEqual([]);
    expect(report.lines.join('\n')).toContain('1 claim(s)');
    expect(report.lines.join('\n')).toContain('registered check(s)');
  });
});

test.describe('LAD-1: every gate step declares its layer', () => {
  /**
   * The half that matters. `npm run mutate` is run by a person who can see what it is; a gate step
   * is run by the harness on a role's behalf, and its verdict decides whether the run passed. A
   * step nobody registered emitted that verdict at no stated layer.
   */
  const STEPS = [
    'assert-quality',
    'assertion floor',
    'changed specs pass',
    'fault check',
    'known defects are named, not switched off',
    'report',
    'test-first',
    'tests notice the process failing',
    'changed test passes: apps/x/tests/add.test.js',
    'changed tests pass together (3 files)',
    'design apps/todo-fixture/designs/listing-and-submit.md',
    'mutation strength against apps/x/mutations/baseline.ts',
  ];

  test('every name the gate can give a step resolves to a registered check', () => {
    expect(
      unregistered(STEPS),
      'a step that ran at no declared layer is the state the whole ladder exists to end',
    ).toEqual([]);
  });

  test('a step carrying a path or a count resolves to its stem', () => {
    expect(
      registryNameFor('design apps/x/designs/y.md'),
      'one check names many arguments; the join is from its stem',
    ).toBe('design');
    expect(registryNameFor('changed test passes: a/b.test.js')).toBe('changed test passes');
    expect(registryNameFor('changed tests pass together (3 files)')).toBe(
      'changed tests pass together',
    );
  });

  test('an unregistered step is named, with the file to add it to', () => {
    const missing = unregistered(['something nobody declared']);
    expect(missing).toHaveLength(1);
    expect(missing[0], 'a refusal without a remedy is an obstacle').toContain('src/qe/ladder.ts');
  });

  test('a step is not matched by a prefix that merely starts the same way', () => {
    // `report` must not swallow `reportage`: the stem match requires a separator.
    expect(
      registryNameFor('reportage of something'),
      '`report` must not swallow `reportage`: the stem match requires a separator',
    ).toBeUndefined();
  });

  test('the report names an undeclared step beside the other two rules', () => {
    const report = reportLadder([claim({ verdict: 'PASS' })], ['a step nobody declared']);
    expect(
      report.lines.join('\n'),
      'all three rules report in one place, or a reader checks only the one they remember',
    ).toContain('LAD-1');
  });
});
