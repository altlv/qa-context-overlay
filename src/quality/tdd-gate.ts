/**
 * Does each newly added test fail when this batch's source changes are absent?
 *
 * **The rule, and the gap between it and what is measured here.** A test exists to state the
 * requirement the code must meet. That is the point of writing it first, and "written first" is
 * only a proxy for it. This gate measures a weaker fact still: that an added test *fails without
 * the batch's source changes*. A test passing without them states nothing the code did not already
 * do, so it is refused — but failing without them does not make a test a statement of a
 * requirement.
 *
 * **The trap, written down because it is a real property of this check.** A test written *about*
 * the implementation — asserting an internal shape that does not exist yet — fails without that
 * implementation too. It passes this gate while being maximally coupled to the code, which is the
 * exact thing test-first exists to avoid. So a PASS here means "this test is sensitive to this
 * change", never "this test states what the code is required to do". Read as the goal rather than
 * as a floor, this check rewards implementation-shaped tests.
 *
 * What would reach the real property is a test citing a requirement that exists independently of
 * the code. `src/quality/red-bar.ts` reports that citation beside every probe, as information:
 * 17 of 68 defined ids are named by any test and 21 of 217 mutations trace to one (2026-12-05), so
 * enforcing it today would still refuse most of the suite. Closing that is `PLAN.md`'s, not this
 * file's.
 *
 * **Why this question replaced the commit's shape, on 2026-12-01.** The first version of this gate
 * ran the added tests on the tree as it arrived and refused them for passing while source changed,
 * directing the author to land the test in a separate commit first. The reasoning was circular. A
 * commit's shape is chosen *after* the work: any finished batch, however it was actually written,
 * can be sliced into a tests commit and a code commit, and checking out the first will show red
 * every time. Such a history is reproducible from work done in exactly the wrong order, so it is
 * evidence about the slicing and not about the work. Worse, the shape it demanded was never
 * checked for the property it was standing in for — two commits satisfied the gate whether or not
 * the test could fail at all.
 *
 * Measuring sensitivity directly is cheap. A worktree at `HEAD` carrying only the added test files
 * answered it in **3.2s** when it was probed on 2026-11-30 — 594ms of setup and a 2.6s run — at
 * the granularity of a single test case, which the file-level rule could never reach.
 *
 * **What this gate does not and cannot measure.** Nothing in the tree records *when* a test was
 * written, so ordering in time is not decidable here at any cost. It binds where the work happens,
 * as a precondition in a coding role's setup, and is verifiable only from a record written while
 * it happened. This file is about sensitivity. Treat a PASS as "this test needs this change", not
 * as "this test came first".
 *
 * **There is no opt-out, and this records what was removed so it is not rebuilt.** A tracked
 * `.ai/state/tdd-exempt.json` listed paths with reasons, and a listed path passed. Its only
 * legitimate job was the backfill case — a test added to code that already works — which is now
 * decided on its own terms: such a batch changes no source, so there is nothing in it the test
 * could have been written after. What the list also did, having no way to tell the two apart, was
 * excuse the case this gate exists for. A refusal that names the file you edit to silence it is a
 * form, not a gate.
 */

/** What happened when the added tests ran against a tree without this batch's source changes. */
export type SensitivityOutcome = 'red' | 'green' | 'not-run';

export interface TddGateInput {
  /** Every path the batch touches, repo-relative with forward slashes. */
  changedPaths: readonly string[];
  /** The test files this batch adds that did not exist at HEAD. */
  addedTestPaths: readonly string[];
  /**
   * The outcome of running those files alone, with the batch's source changes absent. `red` is the
   * property this gate is for; `green` means they pass without the change.
   */
  outcomeWithoutChange: SensitivityOutcome;
}

/**
 * `FAIL` and `COULD NOT CHECK` are kept apart deliberately — one says the test proves nothing, the
 * other says nobody looked, and a person fixes them differently. `docs/requirements.md` gives them
 * separate words for exactly this reason.
 */
export type TddVerdict =
  | { verdict: 'PASS'; because: string }
  | { verdict: 'FAIL'; because: string }
  | { verdict: 'COULD NOT CHECK'; because: string };

export function tddVerdict(input: TddGateInput): TddVerdict {
  const added = input.addedTestPaths;
  if (added.length === 0) {
    return {
      verdict: 'PASS',
      because:
        'this batch adds no test file, so there is no red bar for this gate to ask about. ' +
        'Whether the suite is green is the suite’s business',
    };
  }

  if (input.outcomeWithoutChange === 'red') {
    return {
      verdict: 'PASS',
      because: `${added.join(', ')} failed without this batch's source changes, so each is sensitive to them. That is NOT evidence that any of them states a required behaviour — a test written about the implementation fails without it too`,
    };
  }

  if (input.outcomeWithoutChange === 'not-run') {
    return {
      verdict: 'COULD NOT CHECK',
      because:
        `nothing ran ${added.join(', ')} against a tree without the change, so whether they can ` +
        'fail is unmeasured. Unmeasured is not verified',
    };
  }

  // Green without the change. Whether that is a finding depends on whether there was a change.
  const source = input.changedPaths.filter((path) => path.startsWith('src/'));
  if (source.length === 0) {
    return {
      verdict: 'PASS',
      because:
        `${added.join(', ')} passes, and no source changed with it. There is nothing in this ` +
        'batch the test could have been written after, so this is a test added onto code that ' +
        'already works — which is how a coverage gap gets closed',
    };
  }

  return {
    verdict: 'FAIL',
    because:
      `${added.join(', ')} passes without ${source.join(', ')}, so it does not exercise what ` +
      'this batch changed. Assert the behaviour the change introduces, and check the test fails ' +
      'when the change is absent',
  };
}
