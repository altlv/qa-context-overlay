/**
 * Test-first, enforced rather than remembered.
 *
 * **The rule:** a newly added test that passes on the tree it arrives with is refused. If the test
 * passes before the implementation exists, it asserts something already true, and it was never a
 * safety net for the work about to be done. Refusing it forces the order — the test, seen failing,
 * then the code — without anyone having to recall the discipline at the right moment.
 *
 * **Why mechanical.** A check at commit time cannot verify a claim about the past: by then the
 * implementation exists and everything is green, so "red was observed earlier" is unfalsifiable.
 * Splitting the work in two turns the temporal claim into a present-tense one the gate *can*
 * measure — is this new test, on this tree, failing? — and leaves the evidence in the history.
 *
 * **Why the added tests and not the suite.** "The suite is red" is satisfied by any unrelated
 * breakage, which would let a passing new test through on someone else's failure. The outcome
 * handed in belongs to the added files alone.
 *
 * **The loophole, named.** A new test file that cannot even load also exits non-zero and so reads
 * as red. That is the normal state of a test whose module does not exist yet, which is why
 * non-zero is the right signal here — and the sequence closes the abuse, because a file that is
 * merely broken cannot be made green by the implementation that must follow.
 *
 * **The hole, stated rather than discovered later.** This judges newly added test *files*. A test
 * added to a file that already exists is invisible to it, and that is where most new tests go — so
 * the gate covers new modules well and new cases inside old modules not at all. Closing it means
 * diffing test titles against HEAD and running the new titles alone, which is real work and is not
 * done. Until it is, the rule is enforced on new files and remains a discipline everywhere else;
 * `.ai/state/PLAN.md` carries it as an open piece.
 *
 * Its own test was written and seen failing before this file existed, which is the rule's first use.
 */

/** One declared reason that a specific added test may pass. */
export interface TddExemption {
  path: string;
  reason: string;
}

export type AddedTestsOutcome = 'red' | 'green' | 'not-run';

export interface TddGateInput {
  /** Every path the batch touches, repo-relative with forward slashes. */
  changedPaths: readonly string[];
  /** The test files this batch adds that did not exist at HEAD. */
  addedTestPaths: readonly string[];
  /** What happened when those files alone were run. */
  addedTestsOutcome: AddedTestsOutcome;
  /** Declared exemptions, read from the tracked file. */
  exemptions: readonly TddExemption[];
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

/**
 * Where exemptions are declared.
 *
 * **Tracked, not an environment variable.** The first design read `TDD_RED_EXEMPT` from the
 * environment and could not work: the pre-commit hook runs `npm run precommit` in a process of its
 * own, so a variable set beside the commit never reaches the check — an exemption that works only
 * when the gate is invoked by hand works exactly when nobody is being gated. A tracked file also
 * puts each path and its reason in the diff, where a reviewer sees them, and keeps the exemption
 * scoped to the one file rather than to everything in the batch that carried a flag.
 */
export const EXEMPTION_FILE = '.ai/state/tdd-exempt.json';

/**
 * Fail-closed in both failure modes. An absent or malformed file yields no exemptions, which is
 * the strict direction: someone whose entry is mistyped meets the refusal and goes looking, where
 * the opposite default would wave work through on a syntax error.
 */
export function parseExemptions(text: string | null): TddExemption[] {
  if (text === null) return [];

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];

  return parsed.filter((entry): entry is TddExemption => {
    if (typeof entry !== 'object' || entry === null) return false;
    const { path, reason } = entry as Record<string, unknown>;
    return typeof path === 'string' && typeof reason === 'string' && reason.trim() !== '';
  });
}

export function tddVerdict(input: TddGateInput): TddVerdict {
  if (input.addedTestPaths.length === 0) {
    return {
      verdict: 'PASS',
      because:
        'this batch adds no test file, so there is no red bar for this gate to ask about. ' +
        'Whether the suite is green is the suite’s business',
    };
  }

  const excused = new Map(
    input.exemptions
      .filter((exemption) => exemption.reason.trim() !== '')
      .map((exemption) => [exemption.path, exemption.reason.trim()]),
  );
  const judged = input.addedTestPaths.filter((path) => !excused.has(path));

  if (judged.length === 0) {
    const reasons = input.addedTestPaths
      .map((path) => `${path} — ${excused.get(path) ?? ''}`)
      .join('; ');
    return {
      verdict: 'PASS',
      because: `every added test is exempt, and the reasons are recorded rather than silent: ${reasons}`,
    };
  }

  if (input.addedTestsOutcome === 'red') {
    return {
      verdict: 'PASS',
      because: `${judged.join(', ')} failed on this tree, which is the red bar observed`,
    };
  }

  if (input.addedTestsOutcome === 'not-run') {
    return {
      verdict: 'COULD NOT CHECK',
      because:
        `nothing ran ${judged.join(', ')}, so whether they fail is unmeasured. ` +
        'Unmeasured is not verified',
    };
  }

  // Green, and the fix depends on what else arrived with it.
  const source = input.changedPaths.filter((path) => path.startsWith('src/'));
  if (source.length > 0) {
    return {
      verdict: 'FAIL',
      because:
        `${judged.join(', ')} passes on this tree, which also changes ${source.join(', ')}. ` +
        'A test that passes before its implementation lands asserts something already true. ' +
        'Land the test on its own first, with it failing, then the implementation in a ' +
        'separate commit',
    };
  }

  return {
    verdict: 'FAIL',
    because:
      `${judged.join(', ')} passes on this tree and no source changed with it, so this is a test ` +
      `added onto code that already works. That is allowed, and it must be declared: add the ` +
      `path and the reason to ${EXEMPTION_FILE}, where a reviewer sees both`,
  };
}
