import { test, expect } from '@playwright/test';
import {
  citedRequirements,
  combineReadings,
  interpretProbe,
  missingLocalImports,
} from '../../src/quality/red-bar.js';

/**
 * Reading the result of running an added test against a tree without the change.
 *
 * **Why the reading needs its own rules rather than an exit code.** Probed on 2026-11-30: a test
 * file whose module does not exist in the probe tree does not report a failed assertion, it
 * reports `No tests found` and exits 1. By exit code that is indistinguishable from a glob that
 * matched nothing — and from the `fault-probe.ui.spec.ts` output misread as a failure earlier the
 * same day. One of those means the implementation is absent, which is the strongest red bar there
 * is; the other means the probe was mis-invoked and measured nothing.
 *
 * So an uninterpretable run is `not-run`, never `red`, because `red` is what makes the gate pass.
 * The case worth rescuing — a test importing a module that does not exist yet, which is what
 * test-first looks like for new work — is settled before any run, by resolving the test's own
 * local imports against the probe tree.
 */

test.describe('reading a probe run', () => {
  test('should read a clean exit as passing without the change', () => {
    const reading = interpretProbe(0, '3 passed');
    expect(reading.outcome).toBe('green');
  });

  test('should read a failed assertion as the red bar', () => {
    const reading = interpretProbe(1, '1 failed\n  expect(received).toEqual(expected)');
    expect(reading.outcome).toBe('red');
    expect(
      reading.how.toLowerCase(),
      'the verdict is read by a person deciding whether to trust it, so it must say what kind of red this was',
    ).toContain('failed');
  });

  test('should refuse to call an unreadable run red', () => {
    const reading = interpretProbe(1, 'Error: No tests found.\nMake sure that arguments are');
    expect(
      reading.outcome,
      'red is the outcome that makes this gate pass, so a run nobody can interpret must not take that door',
    ).toBe('not-run');
  });

  test('should treat a runner that could not start as unmeasured', () => {
    expect(interpretProbe(null, '').outcome).toBe('not-run');
  });
});

test.describe('a test whose module does not exist without the change', () => {
  const exists = (path: string) => path === 'src/quality/old.ts';

  test('should name the import that is absent, without running anything', () => {
    const source = "import { a } from '../../src/quality/new.js';";
    expect(
      missingLocalImports('tests/unit/new.test.ts', source, exists),
      'a test that cannot even load because its subject is absent is the clearest possible red bar, and resolving it costs no run at all',
    ).toEqual(['src/quality/new.ts']);
  });

  test('should find nothing when every local import resolves', () => {
    const source = "import { a } from '../../src/quality/old.js';";
    expect(missingLocalImports('tests/unit/old.test.ts', source, exists)).toEqual([]);
  });

  test('should ignore packages, which are not what this is asking about', () => {
    const source = "import { test } from '@playwright/test';\nimport { x } from 'node:fs';";
    expect(
      missingLocalImports('tests/unit/a.test.ts', source, exists),
      'a package resolves through node_modules and its absence is an environment fault, not a missing implementation',
    ).toEqual([]);
  });

  test('should find a wrapped import, which the map could not until today', () => {
    const source = "import {\n  a,\n} from '../../src/quality/new.js';\n";
    expect(
      missingLocalImports('tests/unit/new.test.ts', source, exists),
      'the commonest shape in this repo is a formatter-wrapped import, and missing it here would send the probe to a run it cannot interpret',
    ).toEqual(['src/quality/new.ts']);
  });

  /**
   * **Caught by this check reporting it about its own test file, on 2026-12-01.** The first version
   * reused `extractSpecifiers`, which reads raw text and is deliberately loose because the repo map
   * wants every *mention* of a module. A test file that holds import-shaped text as fixture data —
   * which this very file does, twice — was therefore read as importing modules that do not exist
   * and never will, and the gate declared a red bar without running anything.
   *
   * That is a false pass in the worst direction: the gate's `red` outcome is what makes a commit
   * allowed. The same fixture-string confusion produced a false coverage figure in the repo map
   * earlier the same day, where it was merely a wrong count.
   *
   * An import is therefore only an import when it begins a line. A quoted fixture is preceded by
   * the quote that opens it, and a commented-out import by the slashes, so both fall out for free.
   */
  test('should not read import-shaped text inside a string as an import', () => {
    const source = [
      "import { test } from '@playwright/test';",
      'const sample = "import { a } from \'../../src/quality/ghost.js\';";',
      "const wrapped = ['import {', '  a,', \"} from '../../src/quality/phantom.js';\"];",
    ].join('\n');
    expect(
      missingLocalImports('tests/unit/a.test.ts', source, exists),
      'declaring a red bar from fixture data is a pass the gate never measured, and red is the outcome that lets a commit through',
    ).toEqual([]);
  });

  test('should not read a commented-out import as an import', () => {
    const source = "// import { a } from '../../src/quality/ghost.js';\n";
    expect(missingLocalImports('tests/unit/a.test.ts', source, exists)).toEqual([]);
  });
});

test.describe('a batch of added tests, each read on its own', () => {
  /**
   * **The hole this closes, seen in the check's own output on 2026-12-01.** The first version
   * stopped at the first added test whose subject was absent, reported `red` for the batch, and
   * ran nothing else. Of the five test files in that batch, two were never probed: both spawn a
   * CLI rather than importing it, so every import they name already resolved and neither was ever
   * asked whether it could fail. One file's red bar passed the whole batch.
   *
   * A gate is only as strong as its weakest member, so the batch takes the weakest reading. Green
   * outranks not-run, which outranks red: a test that demonstrably proves nothing is a worse fact
   * than one nobody could measure, and both are worse than a red bar.
   */
  test('should take a single vacuous test over any number of red ones', () => {
    const combined = combineReadings([
      { path: 'tests/unit/a.test.ts', reading: { outcome: 'red', how: 'failed' } },
      { path: 'tests/unit/b.test.ts', reading: { outcome: 'green', how: 'passed' } },
      { path: 'tests/unit/c.test.ts', reading: { outcome: 'red', how: 'failed' } },
    ]);
    expect(
      combined.outcome,
      'one test that passes without the change is a requirement nobody stated, and burying it under two red bars is how a batch launders a vacuous test',
    ).toBe('green');
    expect(
      combined.how,
      'the author has to be told which file to look at, not merely that one of them is wrong',
    ).toContain('tests/unit/b.test.ts');
  });

  test('should prefer an unmeasured test over a red one, rather than rounding it down', () => {
    const combined = combineReadings([
      { path: 'tests/unit/a.test.ts', reading: { outcome: 'red', how: 'failed' } },
      { path: 'tests/unit/b.test.ts', reading: { outcome: 'not-run', how: 'could not read' } },
    ]);
    expect(
      combined.outcome,
      'unmeasured is not verified, and letting a neighbour’s red bar stand in for it is the pass this gate exists to refuse',
    ).toBe('not-run');
    expect(combined.how).toContain('tests/unit/b.test.ts');
  });

  test('should report red only when every added test failed without the change', () => {
    const combined = combineReadings([
      { path: 'tests/unit/a.test.ts', reading: { outcome: 'red', how: 'failed' } },
      { path: 'tests/unit/b.test.ts', reading: { outcome: 'red', how: 'subject absent' } },
    ]);
    expect(combined.outcome).toBe('red');
  });

  test('should be unmeasured when there was nothing to read', () => {
    expect(combineReadings([]).outcome).toBe('not-run');
  });
});

test.describe('whether an added test cites a requirement at all', () => {
  /**
   * **The distinction this measures, and why the sensitivity check does not reach it.** The point
   * of writing the test first is that it *states the requirement the code must meet*. "It fails
   * without the implementation" is a weaker fact that follows from that, and does not imply it: a
   * test written *about* the implementation — asserting an internal shape that does not exist yet —
   * fails without it too, and passes the probe while being maximally coupled to the code. Treating
   * the probe as the goal therefore rewards exactly the thing test-first exists to avoid.
   *
   * So this is reported beside the probe as information, never as a gate: of 68 defined ids only 9
   * are named by any test, and 0 of 193 mutations trace to one. A rule that refused every test
   * without a citation would refuse almost the whole suite.
   *
   * **Matching the shape is not enough, which is the third appearance of one error this week.**
   * `UTF-8`, `GONE-4` and `CAL-9` all match an id pattern and are not requirements — the register
   * stops at `CAL-4`. An id counts only when the register defines it.
   */
  const defined = ['LED-1', 'AUD-2', 'VER-3'];

  test('should name the requirements a test cites', () => {
    const source = 'test("x", () => {}); // covers `LED-1` and `AUD-2`';
    expect(
      citedRequirements(source, defined).sort(),
      'a test that names the requirement it came from is the only evidence that it states one rather than describing the code',
    ).toEqual(['AUD-2', 'LED-1']);
  });

  test('should not count an id-shaped string the register does not define', () => {
    const source = 'const encoding = "UTF-8"; // and `CAL-9`, `GONE-4`';
    expect(
      citedRequirements(source, defined),
      'counting a shape as a citation is how a coverage figure grows without any requirement being covered',
    ).toEqual([]);
  });

  test('should report nothing for a test that cites nothing', () => {
    expect(citedRequirements('expect(1).toBe(1);', defined)).toEqual([]);
  });

  test('should count each cited requirement once however often it appears', () => {
    const source = '`LED-1` `LED-1` `LED-1`';
    expect(citedRequirements(source, defined)).toEqual(['LED-1']);
  });
});

/**
 * A test that cannot LINK against the old tree, which reached the reader disguised as an empty run.
 *
 * Measured 2026-12-10: `tests/unit/design-path-join.test.ts` imports a named export added by the
 * same change. The file it imports from already existed, so the missing-import short circuit — which
 * asks only whether the FILE is there — passed it through to a real run. ESM then refused the link,
 * Playwright collected nothing and printed "No tests found", and the strongest red bar there is was
 * reported as COULD NOT CHECK.
 *
 * Every assertion below is about the narrowness of the rule, because `red` is the outcome that lets
 * a commit through.
 */
test.describe('reading a run that could not link', () => {
  const unlinkable = (specifier: string, name: string): string =>
    `SyntaxError: The requested module '${specifier}' does not provide an export named '${name}'\nError: No tests found.`;

  test('reads a missing local export as red, not as unmeasurable', () => {
    const reading = interpretProbe(1, unlinkable('../../src/qe/run-gate.js', 'DESIGN'));
    expect(reading.outcome, 'a test that cannot load without the change is red').toBe('red');
    expect(reading.how, 'and the reason names what was missing').toContain('DESIGN');
  });

  test('will not read a missing PACKAGE export as red', () => {
    // A bare specifier is a dependency problem in the probe worktree and says nothing about
    // whether this test needs this change. Reading it as red would be a pass nobody measured.
    const reading = interpretProbe(1, unlinkable('@playwright/test', 'test'));
    expect(reading.outcome, 'an environment fault is not evidence of sensitivity').toBe('not-run');
  });

  test('still reads a genuinely empty run as unmeasurable', () => {
    // No SyntaxError: nothing matched, which is not an answer either way. This is the behaviour
    // the new rule must not swallow.
    const reading = interpretProbe(1, 'Error: No tests found.');
    expect(reading.outcome, 'an empty run remains unreadable').toBe('not-run');
  });

  test('does not read a link error alone as red without an empty run', () => {
    // Both halves are required. A SyntaxError in output that still ran tests is a different
    // situation, and guessing at it is how a loose reading becomes a false red.
    const reading = interpretProbe(
      1,
      "SyntaxError: The requested module '../../src/x.js' does not provide an export named 'Y'\n  1 failed",
    );
    expect(reading.outcome, 'a failing run is read as the failure it is').toBe('red');
    expect(reading.how, 'but not via the unlinkable rule').toBe(
      'an added test failed without the change',
    );
  });
});
