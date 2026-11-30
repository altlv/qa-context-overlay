/**
 * Which mutations a run should attempt, and how a sweep divides across processes.
 *
 * **Measured before any of this was written, on 2026-11-30.** A bare Playwright boot is **1.85s**.
 * A caught mutation costs **3.3s**, because `--max-failures=1` stops the suite at the first
 * failure — which also means the browser-backed project usually never boots. So about
 * `191 × 1.85s`, roughly six minutes, is fixed process startup that no narrowing *inside* a run
 * can remove, and `mutate.ts` already records that scoping each mutation to the project that can
 * kill it was worth **4%** for that reason.
 *
 * Two levers survive that arithmetic, and they are the two things here: attempt fewer mutations
 * when little has changed, and overlap the startup across processes.
 *
 * **The correctness gap `mutationsToRun` closes.** `--changed` selected mutations whose *file* the
 * working tree had touched. A mutation's outcome also changes when the **test** that catches it
 * changes: weaken an assertion and a rule quietly stops being covered, while a scoped sweep
 * reports nothing because no source file moved. That is the one case where the narrow gate was not
 * merely narrow but wrong, and it is the case a scoped sweep most needs to catch, since editing
 * tests is exactly when a suite's sensitivity changes.
 */

/**
 * **What this scope does not yet do, stated so it is not mistaken for finished.**
 *
 * The test-only case below is a correctness fix, not the measure that matters. The job the scope
 * is really for is the other direction: detect a *meaningful* change to the code and map it to the
 * logic and the test areas it puts at risk. Against that, three gaps are known and unaddressed:
 *
 * - **Any diff counts as a change.** `changedFiles()` in `mutate.ts` asks the working tree which
 *   paths moved, so reformatting, a renamed local or an edited comment selects mutations exactly
 *   as a changed condition does. The scope is therefore a file-level proxy for meaning, and it
 *   over-selects in the harmless direction and says nothing about significance.
 * - **The reach is exactly one hop.** `oneHop` takes callers and callees of a changed file. The
 *   working definition of touched is wider than that — the flow around the change, meaning what
 *   feeds the altered code and what consumes its output — and such a flow routinely runs further
 *   than one edge in either direction. Where it does, a mutation on the logic a change actually
 *   endangers is not selected.
 * - **Nothing here knows what a change *means*.** A requirement id would be the join between a
 *   change and the rules it threatens, and `mutation-provenance.ts` reports that 0 of these
 *   mutations trace to one. Until they do, the scope can only follow imports.
 */

/** A mutation, reduced to the one field selection needs. */
export interface Targeted {
  file: string;
}

export type Shard = { take: (index: number) => boolean; label: string } | { error: string };

/**
 * `k/n` — take every nth mutation starting at k.
 *
 * Striding rather than slicing into blocks, so each shard draws from across the whole registry.
 * The registry is grouped by file, so contiguous blocks would hand one shard all the
 * browser-backed rules and another all the pure ones, and the slowest shard would set the wall
 * clock. Striding also keeps the shards within one of each other in size for free.
 */
export function parseShard(argument: string | null): Shard {
  if (argument === null) return { take: () => true, label: 'the whole set' };

  const match = /^(\d+)\/(\d+)$/.exec(argument);
  if (match === null) {
    return { error: `--shard wants k/n, for example 2/4; got ${JSON.stringify(argument)}` };
  }

  const index = Number(match[1]);
  const count = Number(match[2]);
  if (count < 1) return { error: '--shard count must be at least 1' };
  if (index < 1 || index > count) {
    return { error: `--shard ${argument} is out of range: k must be between 1 and ${count}` };
  }

  return {
    take: (position: number) => position % count === index - 1,
    label: `shard ${index} of ${count}`,
  };
}

/**
 * The indices worth re-running, given what the tree changed.
 *
 * Returns indices rather than the mutations themselves so a caller can report "3 of 191" with the
 * registry's own numbering, which is what makes a scoped result traceable back to a rule.
 */
export function mutationsToRun(
  mutations: readonly Targeted[],
  filesInScope: readonly string[],
  changedTests: readonly string[],
  coveringTests: ReadonlyMap<string, readonly string[]>,
): number[] {
  const inScope = new Set(filesInScope);
  const touchedTests = new Set(changedTests);
  const selected: number[] = [];

  for (const [index, mutation] of mutations.entries()) {
    if (inScope.has(mutation.file)) {
      selected.push(index);
      continue;
    }
    // Not `else if` for its own sake: a mutation whose file *and* whose test both changed must be
    // named once. Scoring it twice would inflate both halves of the fraction.
    const covering = coveringTests.get(mutation.file) ?? [];
    if (covering.some((test) => touchedTests.has(test))) selected.push(index);
  }

  return selected;
}

/**
 * How much of the set a run attempts: the touched reach, or everything.
 *
 * **The narrow run is the default and the full sweep is asked for, which is the reverse of how
 * this started.** Measured 2026-11-30: of 191 mutations, 39 target files changed that day and 152
 * target files last changed between 9 September and 10 October — seven to eleven weeks untouched,
 * with no November activity at all until that day. At a measured mean of 13.5s a mutation, four
 * fifths of every full sweep was spent re-proving that frozen tooling is still covered. That is
 * cost carrying no information, and it was the default purely because `--changed` had to be typed,
 * which is how a 35-45 minute gate stops being run at all.
 *
 * `--changed` is kept because it is written down in the README, in CLAUDE.md and in this repo's
 * own history; it now names what already happens. Both flags together is refused rather than
 * resolved, because guessing hands back a score for a scope the caller did not choose.
 */
export type SweepScope = { kind: 'all' } | { kind: 'changed' } | { error: string };

export function sweepScope(argv: readonly string[]): SweepScope {
  const all = argv.includes('--all');
  const changed = argv.includes('--changed');
  if (all && changed) {
    return {
      error:
        '--all and --changed ask for different scopes. Pass one: --all sweeps the whole set, ' +
        'and the default is already the touched reach.',
    };
  }
  return all ? { kind: 'all' } : { kind: 'changed' };
}
