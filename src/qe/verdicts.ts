/**
 * `VER-1`–`VER-4`: the five verdict words, the only shapes that can produce them, and how a set
 * of them aggregates. Step 3 of `docs/accountable-loop.md`.
 *
 * **The failure this is a list of.** Every check in this repository that has been wrong was wrong
 * by folding an unknown into a known. A spawn failure folded into a status code reported eleven
 * tests as assertion failures when nothing had run. `scan-drift` routed every could-not-compare
 * to exit 1 and sent someone hunting a change nobody had measured. The mutation and process-fault
 * steps appeared to have run against `coursera-rag` while `vitest` was never installed. In each
 * case a type was able to say something the code had not earned.
 *
 * **`VER-2` is structural here, not a convention.** A verdict is not constructed directly: it is
 * read off a `CheckOutcome`, whose variants make the two impossible states impossible. `PASS` is
 * reachable only from `{ ran: 'completed' }`, so a check that did not finish cannot report one;
 * `COULD NOT CHECK` is reachable only from `{ ran: 'incomplete' }`, so a check that *did* finish
 * cannot hide behind an unknown. That is a stronger guarantee than a test, because it holds for
 * code nobody has written yet.
 *
 * **What this does NOT cover, so `VER-1` is not read as wider than it is.** `src/qe/verdict.ts`
 * and the report schema in `src/qe/report.ts` carry `CONDITIONAL` and `INFO`, which are not in the
 * five. They answer a different question — *may this ship*, and *how should a reader weigh this
 * finding* — rather than *did this check pass*. A release recommendation that could only say PASS
 * or FAIL would force a QA engineer to block a release over an accepted risk or stay silent about
 * it, which is the reason `CONDITIONAL` exists and why collapsing the two vocabularies would be a
 * loss rather than a tidy-up. `VER-1` governs check verdicts. Nothing here touches those files.
 */

/** `VER-1`. The set, in no significant order — precedence is declared separately below. */
export const VERDICTS = ['PASS', 'FAIL', 'NOT RUN', 'COULD NOT CHECK', 'NEEDS JUDGEMENT'] as const;

export type Verdict = (typeof VERDICTS)[number];

export function isVerdict(value: unknown): value is Verdict {
  return typeof value === 'string' && (VERDICTS as readonly string[]).includes(value);
}

/**
 * Parses a verdict out of text, refusing anything else.
 *
 * Refuses rather than defaulting. A parser that falls back to a value is how an unrecognised
 * verdict becomes a known one — the same fold this module exists to prevent, arriving through the
 * door marked "be liberal in what you accept".
 */
export function asVerdict(value: unknown): Verdict | null {
  return isVerdict(value) ? value : null;
}

/**
 * `VER-2`: the only ways a check can end, and therefore the only ways a verdict is produced.
 *
 * `because` is required on every variant that is not a completed run, because each of those is a
 * claim about why there is no answer, and a reason-free unknown is indistinguishable from a
 * forgotten one.
 */
export type CheckOutcome =
  /** The check ran to completion and knows the answer. The only source of `PASS`. */
  | { ran: 'completed'; passed: boolean }
  /** It never started — no suite, no binary, no artefact to read. `VER-3`'s subject. */
  | { ran: 'not-started'; because: string }
  /** It started and could not conclude: evidence missing, unreadable, or changed underneath. */
  | { ran: 'incomplete'; because: string }
  /** It reached a question no mechanical check settles, and a person or a higher layer must. */
  | { ran: 'needs-judgement'; because: string };

export function verdictOf(outcome: CheckOutcome): Verdict {
  switch (outcome.ran) {
    case 'completed':
      return outcome.passed ? 'PASS' : 'FAIL';
    case 'not-started':
      return 'NOT RUN';
    case 'incomplete':
      return 'COULD NOT CHECK';
    case 'needs-judgement':
      return 'NEEDS JUDGEMENT';
  }
}

/** The reason a check gives for having no answer, or `null` from a completed one. */
export function reasonOf(outcome: CheckOutcome): string | null {
  return outcome.ran === 'completed' ? null : outcome.because;
}

/**
 * Precedence for an aggregate, most alarming first. `VER-4` says an aggregate names its weakest
 * member; this is what weakest means, and each position is an argument rather than a taste.
 *
 * - **`FAIL` first.** A known red is the one thing a reader must not have to dig for, and hiding
 *   it behind an unknown is `CLAUDE.md` non-negotiable 4 performed by the reporting layer.
 * - **`NOT RUN` next.** Of the two unknowns it is the larger hole: nothing executed, so there is
 *   not even a partial result. It is also the failure the register says has cost this repository
 *   the most, and it ranks above `COULD NOT CHECK` for that reason.
 * - **`COULD NOT CHECK`.** Something ran and could not conclude. Less than a result, more than
 *   silence.
 * - **`NEEDS JUDGEMENT`.** Not an absence: a question with a route to an answer and, by `LAD-4`,
 *   a layer waiting to take it. Weaker than `PASS` because nothing is settled yet.
 * - **`PASS` last**, so it wins only when every member is one.
 */
export const PRECEDENCE: readonly Verdict[] = [
  'FAIL',
  'NOT RUN',
  'COULD NOT CHECK',
  'NEEDS JUDGEMENT',
  'PASS',
];

export interface Member {
  name: string;
  verdict: Verdict;
}

export interface Aggregate {
  verdict: Verdict;
  /** The member the verdict came from, or `null` when every member passed. `VER-4`. */
  weakest: Member | null;
  /** One line naming the weakest member, for a report that must not read greener than it is. */
  because: string;
  /** Every member that is not `PASS`, strongest-first, so a summary can list them all. */
  notPassing: Member[];
}

/**
 * `VER-3` and `VER-4`: the verdict of a set, and the member it came from.
 *
 * **An empty set is `NOT RUN`, not `PASS`.** An aggregate over nothing has checked nothing, and
 * the alternative — a vacuous green — is how a gate comes to be trusted for something it never
 * ran. This is the same reasoning `./anchor.ts` applies to a missing anchor and `red-bar` to an
 * unprobed file, and it is the case a reader is least likely to think about.
 */
export function aggregate(members: readonly Member[]): Aggregate {
  if (members.length === 0) {
    return {
      verdict: 'NOT RUN',
      weakest: null,
      because:
        'nothing was aggregated, so nothing was checked — an aggregate over no members is not a pass',
      notPassing: [],
    };
  }

  /**
   * A member whose verdict is not one of the five becomes an undecided one, named.
   *
   * **The type says this cannot happen and the trust boundary says otherwise.** Verdicts are read
   * back from `record.jsonl`, from `gate.json` and from an archived ledger, where they are strings
   * a `JSON.parse` produced and a cast called `Verdict`. Without this, `PRECEDENCE.indexOf`
   * returns `-1` for such a string, which sorts ahead of `FAIL` and makes the unrecognised value
   * the aggregate's own verdict — a word outside the set leaving this function, which is the one
   * thing `VER-1` forbids.
   *
   * It degrades to `COULD NOT CHECK` rather than to `FAIL`: nobody measured anything, and a false
   * finding sends someone hunting what did not happen. The member keeps its name and gains the
   * value that was not understood, so the fix is findable rather than mysterious.
   */
  const understood: Member[] = members.map((member) =>
    isVerdict(member.verdict)
      ? member
      : {
          name: `${member.name} (unrecognised verdict ${JSON.stringify(member.verdict)})`,
          verdict: 'COULD NOT CHECK',
        },
  );

  const rank = (verdict: Verdict): number => PRECEDENCE.indexOf(verdict);
  const sorted = [...understood].sort((a, b) => rank(a.verdict) - rank(b.verdict));
  const first = sorted[0]!;
  const notPassing = sorted.filter((member) => member.verdict !== 'PASS');

  if (first.verdict === 'PASS') {
    return {
      verdict: 'PASS',
      weakest: null,
      because: `all ${understood.length} member(s) passed`,
      notPassing: [],
    };
  }

  return {
    verdict: first.verdict,
    weakest: first,
    because: `${first.verdict} — ${first.name}${notPassing.length > 1 ? `, and ${notPassing.length - 1} other member(s) that did not pass` : ''}`,
    notPassing,
  };
}

/**
 * The repository's exit convention, in one place: 0 PASS, 1 FAIL, 2 anything undecided.
 *
 * **It was in three places and that is how the `inject-check` summary came to lie.** That command
 * aggregated two verdicts with `Math.max` over their codes and then rebuilt a word from the
 * number — `exit === 0 ? 'PASS' : exit === 1 ? 'FAIL' : 'COULD NOT CHECK'` — so a `NOT RUN` or a
 * `NEEDS JUDGEMENT` printed as `COULD NOT CHECK`. Two distinct unknowns collapsed into one, by a
 * round trip through an integer that cannot tell them apart. An exit code is a projection of a
 * verdict and never a source of one; `aggregate` is how a set of verdicts is combined.
 */
export function exitCodeFor(verdict: Verdict): number {
  if (verdict === 'PASS') return 0;
  if (verdict === 'FAIL') return 1;
  return 2;
}
