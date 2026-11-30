/**
 * Where a mutation set came from, counted rather than claimed.
 *
 * **The structural problem this exists to keep visible.** Every rule in `src/cli/mutate.ts` was
 * chosen by the same agent that wrote the tests those rules score, and chosen *after* them. Such a
 * set measures the agreement between the tests and their author's own model of the system. A rule
 * the author never considered is missing from both halves, and the sweep still reports a perfect
 * score — so a high score is consistent with a large blind spot, which is close to the inverse of
 * what mutation testing is for.
 *
 * The repository already refuses to let an actor write its own record without a tamper-evident
 * chain (`AUD-1`). Nothing had said the equivalent about the instrument that scores its tests.
 * This does not fix that; it measures it, so the gap is printed beside every score instead of
 * being forgotten.
 *
 * **Conservative on purpose.** Only an uppercase requirement id counts as traced. Prose claiming a
 * defect or a review is unverifiable from here, and the one figure meant to be sceptical is the
 * wrong place to be generous.
 */

/** Ids in this repository are uppercase and permanent — `docs/requirements.md` fixes the shape. */
const REQUIREMENT_ID = /\b[A-Z]{2,5}-\d+\b/;

export interface ProvenanceTally {
  /** Every entry considered, so a proportion never has to be recomputed by hand. */
  total: number;
  /** Names a requirement id: traceable to something a reader can go and check. */
  traced: number;
  /** Names a person or a model and nothing checkable. Allowed, but it is not evidence. */
  authored: number;
  /** Declares nothing. Blank is not a source. */
  missing: number;
}

export function tallyProvenance(sources: readonly string[]): ProvenanceTally {
  const tally: ProvenanceTally = { total: sources.length, traced: 0, authored: 0, missing: 0 };

  for (const source of sources) {
    if (source.trim() === '') tally.missing += 1;
    else if (REQUIREMENT_ID.test(source)) tally.traced += 1;
    else tally.authored += 1;
  }

  return tally;
}

/** The line printed beside a score. Says what the figure is of, which a bare percentage does not. */
export function describeProvenance(tally: ProvenanceTally): string {
  if (tally.total === 0)
    return 'No mutation rules are declared, so there is no provenance to report.';

  return (
    `Provenance of the ${tally.total} declared rule(s): ${tally.traced} trace to a requirement ` +
    `id, ${tally.authored} name only their author, ${tally.missing} declare nothing.\n` +
    `A rule chosen by the same agent that wrote the tests it scores cannot find a rule that ` +
    `agent never considered, so the authored figure is the size of that blind spot, not a defect ` +
    `count.`
  );
}
