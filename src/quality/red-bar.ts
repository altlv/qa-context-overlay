/**
 * Reading the result of running an added test against a tree without the change.
 *
 * `src/quality/tdd-gate.ts` decides the verdict; this file decides what the probe actually
 * observed, which is the part an exit code gets wrong.
 *
 * **Measured on 2026-11-30, which is why these are rules and not a comparison against zero.** A
 * test file whose module does not exist in the probe tree reports `No tests found` and exits 1 —
 * the same exit code as a failed assertion, and the same output as a glob that matched nothing.
 * The first means the implementation is absent, the strongest red bar there is. The last means the
 * probe was mis-invoked and measured nothing. The same `No tests found` output was misread as a
 * failing spec earlier that day, so the conflation is not hypothetical.
 *
 * Since `red` is the outcome that makes the gate *pass*, an unreadable run must never take that
 * door: it is `not-run`, and the commit is held as `COULD NOT CHECK` until someone looks. The case
 * worth rescuing — a test importing a module that does not exist yet, which is exactly what
 * test-first looks like for new work — is settled before any run at all, by resolving the test's
 * own local imports against the probe tree.
 */

import { isLocalSpecifier, resolveSpecifier } from './repomap.js';
import type { SensitivityOutcome } from './tdd-gate.js';

export interface ProbeReading {
  outcome: SensitivityOutcome;
  /** What kind of answer this was, carried into the verdict so a reader can weigh it. */
  how: string;
}

export function interpretProbe(exitCode: number | null, output: string): ProbeReading {
  if (exitCode === null) {
    return { outcome: 'not-run', how: 'the test runner could not be started' };
  }

  // A test that could not LINK against the old tree is the strongest red bar there is, and it
  // reaches here disguised as an empty run: ESM reports a missing named export as a SyntaxError,
  // zero tests are then collected, and Playwright prints "No tests found". The short circuit
  // above this function only checks whether the imported FILE exists, so a test importing a new
  // export from an existing file was read as unmeasurable — measured 2026-12-10, when it turned
  // a provable red bar into COULD NOT CHECK.
  //
  // Deliberately narrow, because `red` is the outcome that lets a commit through. It requires
  // both halves of the evidence, and a RELATIVE specifier: a missing export from a package is an
  // environment fault and says nothing about whether this test needs this change, while a missing
  // export from a local file cannot happen once the change adding it is present.
  const unlinkable = /does not provide an export named/.test(output)
    ? /module '(\.[^']*)' does not provide an export named '([^']*)'/.exec(output)
    : null;
  if (unlinkable !== null && /no tests found/i.test(output)) {
    return {
      outcome: 'red',
      how: `cannot load without the change: ${unlinkable[1]} has no export ${unlinkable[2]}`,
    };
  }

  // Before the exit code, because this output exits non-zero and would otherwise read as red.
  if (/no tests found/i.test(output)) {
    return {
      outcome: 'not-run',
      how: 'the run matched no test, which is not a readable answer either way',
    };
  }

  if (exitCode === 0) {
    return { outcome: 'green', how: 'every added test passed without the change' };
  }

  return { outcome: 'red', how: 'an added test failed without the change' };
}

/**
 * The module specifiers a file really imports, as opposed to merely mentions.
 *
 * **Why not `extractSpecifiers` from the repo map.** That one reads raw text on purpose: the map
 * wants every mention, so it can say which test *names* a module it does not import. Reused here
 * it produced a false red bar, reported by this check about its own test file on 2026-12-01 —
 * `tests/unit/red-bar.test.ts` holds import-shaped text as fixture data, and the check announced
 * that it needed `src/quality/new.ts` and `src/quality/old.ts`, which do not exist and never
 * will. Since `red` is the outcome that lets a commit through, a loose reading here is a pass
 * nobody measured. The same confusion gave the repo map a wrong coverage figure the day before,
 * where it cost only a count.
 *
 * An import must therefore begin a line. A fixture string is preceded by the quote that opens it
 * and a commented-out import by its slashes, so both fall out without a special case. The cost is
 * that an import written after a semicolon on a shared line is missed, which no formatter in this
 * repository produces.
 */
const REAL_IMPORTS: RegExp[] = [
  /^[ \t]*import\s+[\w${},*\s]*?from\s*['"]([^'"\n]+)['"]/gm,
  /^[ \t]*import\s*['"]([^'"\n]+)['"]/gm,
  /^[ \t]*export\s+[\w${},*\s]*?from\s*['"]([^'"\n]+)['"]/gm,
  /^[ \t]*(?:const|let|var)\s[^=\n]*=\s*require\(\s*['"]([^'"\n]+)['"]\s*\)/gm,
];

function realImports(source: string): string[] {
  const found = new Set<string>();
  for (const pattern of REAL_IMPORTS) {
    for (const match of source.matchAll(pattern)) {
      if (match[1] !== undefined) found.add(match[1]);
    }
  }
  return [...found];
}

/**
 * The local modules an added test imports that do not exist without the change.
 *
 * A non-empty answer is the clearest red bar available and costs no run: the test cannot load
 * because its subject is not there yet. Packages are ignored — one missing from `node_modules` is
 * an environment fault, not an absent implementation.
 *
 * The reported path is the `.ts` source rather than the `.js` specifier, because NodeNext makes
 * this repository write `.js` for a TypeScript file, and the author is being told which file to
 * create.
 */
export function missingLocalImports(
  testPath: string,
  source: string,
  exists: (path: string) => boolean,
): string[] {
  const missing: string[] = [];
  for (const specifier of realImports(source)) {
    if (!isLocalSpecifier(specifier)) continue;
    if (resolveSpecifier(testPath, specifier, exists) !== null) continue;
    // Resolved against an `exists` that accepts everything, this yields the path as written,
    // which is the one the author would create.
    const wanted = resolveSpecifier(testPath, specifier, () => true);
    if (wanted !== null) missing.push(wanted.replace(/\.js$/, '.ts'));
  }
  return [...new Set(missing)];
}

export interface FileReading {
  path: string;
  reading: ProbeReading;
}

/**
 * One reading for a whole batch, taken from its weakest member.
 *
 * **The hole this closes, seen in this check's own output on 2026-12-01.** The first version
 * stopped at the first added test whose subject was absent, reported `red`, and ran nothing else.
 * Two of that batch's five test files were therefore never probed at all — both spawn a CLI rather
 * than importing it, so every import they named already resolved, and neither was ever asked
 * whether it could fail. One file's red bar passed the whole batch, which is the shape of a gate
 * that reports a pass it did not measure.
 *
 * `green` outranks `not-run`, which outranks `red`. A test that demonstrably proves nothing is a
 * worse fact than one nobody could measure, and both are worse than a red bar. The offending paths
 * are named, because "one of these five" is not something an author can act on.
 */
export function combineReadings(readings: readonly FileReading[]): ProbeReading {
  if (readings.length === 0) {
    return { outcome: 'not-run', how: 'there was nothing to read' };
  }

  for (const [outcome, describe] of [
    ['green', 'passes without the change'],
    ['not-run', 'could not be read'],
  ] as const) {
    const hits = readings.filter((entry) => entry.reading.outcome === outcome);
    if (hits.length > 0) {
      const named = hits.map((entry) => `${entry.path} (${entry.reading.how})`).join('; ');
      return { outcome, how: `${hits.length} added test(s) ${describe}: ${named}` };
    }
  }

  return {
    outcome: 'red',
    how: `all ${readings.length} added test(s) failed without the change — ${readings
      .map((entry) => `${entry.path}: ${entry.reading.how}`)
      .join('; ')}`,
  };
}

/**
 * The requirements an added test cites, counting only ids the register actually defines.
 *
 * **Why this sits beside the probe and is not part of its verdict.** The point of writing the test
 * first is that it states the requirement the code must meet. "It fails without the
 * implementation" is a weaker fact that follows from that and does not imply it: a test written
 * *about* the implementation — asserting an internal shape that does not exist yet — also fails
 * without it, passes the probe, and is maximally coupled to the code. So the probe is necessary and
 * not sufficient, and treating it as the goal rewards the very thing test-first exists to avoid.
 *
 * It is reported as information rather than enforced because enforcing it today would refuse
 * most of the suite: of 68 defined ids, 17 are named by any test, and 21 of 217 mutations trace to
 * one (2026-12-05; 9 and 0 of 193 four days earlier). Measuring it on every run is how that figure
 * stops being something nobody sees — and it is why these two moved at all.
 *
 * **An id-shaped string is not an id.** `UTF-8`, `GONE-4` and `CAL-9` all match the shape and are
 * not requirements — the register stops at `CAL-4`. Counting shapes is the same error that gave the
 * repo map a wrong coverage figure, made the probe announce a red bar for modules that will never
 * exist, and put a fixture path in the test inventory: three instances in one week, so the register
 * is the authority here, never the pattern.
 */
export function citedRequirements(source: string, defined: readonly string[]): string[] {
  const known = new Set(defined);
  const cited = new Set<string>();
  for (const match of source.matchAll(/\b[A-Z]{2,5}-\d+\b/g)) {
    if (known.has(match[0])) cited.add(match[0]);
  }
  return [...cited].sort();
}
