/**
 * What `mutate --changed` is entitled to conclude from the mutations it selected.
 *
 * **The failure this exists for.** `--changed` intersects the registered mutation list with the
 * files you have touched, and when that intersection was empty it printed "nothing to check here"
 * and exited **0**. A verification that checked nothing reported success — the false pass this
 * repo's non-negotiable 1 is written against, arriving from the tool whose job is to find exactly
 * that class of defect in everything else.
 *
 * **Caught on 2026-09-24**: four new source files landed, no mutation named any of them, and the
 * gate stayed green — recorded as item 58 in `PLAN.md`, which is where the date comes from.
 *
 * It is not an edge case. Measured 2026-10-27 against `b819220`: `160` registered mutations name
 * `54` distinct files, while `src/` holds `121` `.ts` files — so most of the tree has no mutation
 * at all, and the empty intersection is the *common* outcome of touching it. Reproduce the three
 * figures rather than trusting them here:
 *
 *     node -e "const s=require('fs').readFileSync('src/cli/mutate.ts','utf8');
 *       const f=[...s.matchAll(/file:\s*'([^']+)'/g)].map(m=>m[1]);
 *       console.log(f.length,'mutations,',new Set(f).size,'distinct files')"
 *     find src -name '*.ts' | wc -l
 *
 * **Why the decision lives here and not in the CLI.** It was unreachable by any test while it sat
 * in `mutate.ts` among local, unexported values at the end of a 1300-line module — which is why a
 * false pass survived there unnoticed. A pure function over counts and file lists can be poisoned
 * and watched, and `tests/unit/mutation-scope.test.ts` does that.
 *
 * **This decides two outcomes, not three, and the naming says so.** The command has three: a suite
 * that killed its mutations (`0`), one that let some live (`1`), and a run that checked nothing
 * (`2`). Only the last is knowable here — whether any mutation was *selected* says nothing about
 * whether the suite *kills* it, and that answer arrives later, from the survivor count. So this
 * returns `proceed` or `could-not-check` and carries an exit code only for the latter. An earlier
 * version returned `{ type: 'pass', exitCode: 0 }` for the proceed case with a comment saying the
 * caller would override it; the caller discarded it instead, leaving a function that announced a
 * pass having verified nothing. That is the original defect in a new place, so the vocabulary here
 * refuses to express it.
 */

/**
 * Why nothing could be checked. Two reasons, because a person fixes them differently: register a
 * mutation for the file you touched, or touch a file.
 */
export type NoScopeReason = 'no-mutation-covers-the-changes' | 'nothing-has-changed';

export type MutationScopeDecision =
  | { kind: 'proceed' }
  /** Nothing was measured. Exit 2 — "could not check", which is NOT a pass. */
  | { kind: 'could-not-check'; reason: NoScopeReason; exitCode: 2 };

export interface MutationScopeInput {
  /**
   * How the selection was scoped, as the caller would type it — `--changed`, or `--since <ref>`.
   *
   * Added 2026-12-05 after the first real use of `--since`: the header was the literal string
   * `Scoped to --changed`, so a run over a commit range reported a scope nobody had asked for. A
   * report that misnames its own scope is worse than a missing one, because the number beside it
   * looks answerable. Optional so existing callers keep working, and `--changed` is the default
   * because that is the scope that existed when the header was written.
   */
  scope?: string;
  /** Mutations whose file you touched. */
  selectedCount: number;
  /** Mutations registered in total, for the proportion. */
  totalCount: number;
  /** Every file the working tree reports as changed, tracked or not. */
  touchedFiles: readonly string[];
  /**
   * One hop out: the files that import a changed file or that it imports. A change reaches the
   * logic around it, so these are checked too — and counted apart, because a neighbour's mutation
   * is never evidence about the change itself.
   */
  neighbourFiles: readonly string[];
  /** The subset of those a selected mutation names. */
  coveredFiles: readonly string[];
}

export interface MutationScopeResult {
  decision: MutationScopeDecision;
  /** What the operator is told. Multi-line; printed verbatim. */
  message: string;
}

export function describeScope(input: MutationScopeInput): MutationScopeResult {
  const { selectedCount, totalCount, touchedFiles, neighbourFiles, coveredFiles } = input;

  if (touchedFiles.length === 0) {
    return {
      decision: { kind: 'could-not-check', reason: 'nothing-has-changed', exitCode: 2 },
      message:
        `Nothing changed in the scope given (${input.scope ?? '--changed'}), so it selected nothing. ` +
        'Nothing was checked, which is not the same as nothing being wrong: ' +
        'run `npm run mutate -- --all` to score the whole set.',
    };
  }

  if (selectedCount === 0) {
    const searched =
      neighbourFiles.length === 0
        ? listOf(touchedFiles)
        : `${listOf(touchedFiles)}\n` +
          `  and one hop out, the file(s) that call them or that they call:\n` +
          `${listOf(neighbourFiles)}`;
    return {
      decision: {
        kind: 'could-not-check',
        reason: 'no-mutation-covers-the-changes',
        exitCode: 2,
      },
      message:
        `None of the ${totalCount} registered mutation(s) names any of the ` +
        `${touchedFiles.length} file(s) that changed, so nothing was checked. ` +
        `This is NOT a pass — it is a gap in the mutation set.\n` +
        `${searched}\n` +
        `To check these, register a mutation against one of them in src/cli/mutate.ts; ` +
        `to score what the set does cover, run \`npm run mutate -- --all\`.`,
    };
  }

  /**
   * Three counts, each named for what it is.
   *
   * The line this replaces read `across ${coveredFiles.length} touched file(s)`, printing the size
   * of the intersection under the label of the input: touch six files, have one covered, and it
   * said "across 1 touched file(s)". A reader checking whether their change was covered was shown
   * a number that could not tell them, and the number that could was never printed.
   *
   * The same trap reappears with one hop out. A neighbour's mutation is a real check and is **not**
   * evidence about the change itself, so folding the two together would inflate the one figure a
   * reader goes looking for. Changed and neighbouring are counted and listed apart.
   */
  const coveredChanged = touchedFiles.filter((file) => coveredFiles.includes(file));
  const coveredNeighbours = neighbourFiles.filter((file) => coveredFiles.includes(file));
  const uncovered = touchedFiles.filter((file) => !coveredFiles.includes(file));

  let hop = '';
  if (neighbourFiles.length > 0) {
    hop =
      `\nAlso covering ${coveredNeighbours.length} of the ${neighbourFiles.length} ` +
      `file(s) that call them or that they call, since a change reaches the logic around it`;
    hop += coveredNeighbours.length > 0 ? `:\n${listOf(coveredNeighbours)}` : '.';
  }

  const gap =
    uncovered.length === 0
      ? ''
      : `\nNo mutation covers ` +
        // "the other N" only reads correctly when some were covered. With none covered it
        // describes a remainder of nothing, which is the mislabelling this module exists for.
        (coveredChanged.length > 0
          ? `the other ${uncovered.length} of them`
          : `${uncovered.length} of the file(s) that changed`) +
        `, so this run says nothing about ${uncovered.length === 1 ? 'it' : 'them'}:\n` +
        `${listOf(uncovered)}`;

  return {
    decision: { kind: 'proceed' },
    message:
      `Scoped to ${input.scope ?? '--changed'}: ${selectedCount} of ${totalCount} mutation(s), ` +
      `covering ${coveredChanged.length} of the ${touchedFiles.length} file(s) that changed` +
      (coveredChanged.length > 0 ? `:\n${listOf(coveredChanged)}` : '.') +
      `${hop}${gap}`,
  };
}

function listOf(files: readonly string[]): string {
  return files.map((file) => `  - ${file}`).join('\n');
}
