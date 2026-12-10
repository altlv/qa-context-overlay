import '../env.js';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { definedIds } from '../qe/housekeeping.js';
import { citedRequirements } from '../quality/red-bar.js';
import { tddVerdict } from '../quality/tdd-gate.js';
import { probeWithoutChange } from '../quality/red-bar-run.js';

/**
 * `npm run red-bar` — did each test this work adds fail without the change?
 *
 * The same question `npm run precommit` asks before a handover, as a command a role run's gate can
 * spawn. It exists because the rule bound only a person: `src/qe/run-gate.ts` had twelve steps and
 * none of them asked about test-first, and nothing in a role run called `precommit`, so a coding
 * agent could write the implementation first and clear its gate. The gate's first step is
 * `changed test passes`, which confirms a test passes *with* the implementation — the green half,
 * which says nothing about whether the test could ever have failed.
 *
 * **What it covers.** Test files this work adds under `tests/`, probed against a detached worktree
 * at `HEAD` by `src/quality/red-bar-run.ts`.
 *
 * **What it does not, printed rather than implied.** A browser-backed app spec under `apps/` needs
 * its web server, so probing one would measure the environment rather than the test; those are
 * named as NOT PROBED and left alone. A subject with a test stack of its own is not covered at all,
 * and `planGate` records that under `notRun` rather than running this.
 *
 * Exit 0 PASS, 1 FAIL, 2 COULD NOT CHECK — the unmeasured case kept apart from the refused one,
 * because a person fixes them differently.
 */

function git(...argv: string[]): string {
  try {
    return execFileSync('git', argv, { encoding: 'utf8', windowsHide: true }).trim();
  } catch {
    return '';
  }
}

const candidates = [
  ...git('diff', '--name-only', '--diff-filter=A', 'HEAD').split('\n'),
  ...git('ls-files', '--others', '--exclude-standard').split('\n'),
]
  .map((line) => line.trim().replace(/\\/g, '/'))
  .filter((path) => path !== '');

const addedTests = [...new Set(candidates.filter((path) => /^tests\/.+\.test\.ts$/.test(path)))];
const notProbed = [
  ...new Set(candidates.filter((path) => /^apps\/.+\.spec\.ts$/.test(path))),
].sort();

console.log('Test-first: does each added test fail without the change?');
console.log('');

for (const path of notProbed) {
  console.log(`  NOT PROBED  ${path} — a browser-backed app spec needs its web server`);
}

if (addedTests.length === 0) {
  console.log('  no added test file under tests/ to probe');
}

const reading =
  addedTests.length > 0
    ? probeWithoutChange(addedTests)
    : ({ outcome: 'not-run', how: 'there was nothing to probe' } as const);

const verdict = tddVerdict({
  changedPaths: git('diff', '--name-only', 'HEAD')
    .split('\n')
    .map((line) => line.trim().replace(/\\/g, '/'))
    .filter((path) => path !== '')
    .concat(candidates),
  addedTestPaths: addedTests,
  outcomeWithoutChange: reading.outcome,
});

/**
 * Whether each added test cites a requirement — reported, never enforced.
 *
 * The probe above asks whether a test is *sensitive* to the change. The point of writing a test
 * first is that it states the requirement the code must meet, and sensitivity does not establish
 * that: a test written about the implementation, asserting an internal shape that does not exist
 * yet, fails without it too and passes the probe while being maximally coupled to the code. So the
 * probe is a floor, and read as a goal it rewards implementation-shaped tests.
 *
 * This is the weaker but honest signal for the real property, printed every run so the figure is
 * not something only `mutate --coverage` ever shows. It is not a gate: 17 of 68 defined ids are
 * named by any test (2026-12-05, up from 9 on 2026-12-01), so refusing an uncited test would still
 * refuse most of the suite.
 */
const register = existsSync('docs/requirements.md')
  ? definedIds(readFileSync('docs/requirements.md', 'utf8'))
  : [];

if (addedTests.length > 0) {
  console.log('');
  if (register.length === 0) {
    console.log('  requirements: the register could not be read, so nothing is claimed about it');
  } else {
    for (const path of addedTests) {
      const cited = existsSync(path) ? citedRequirements(readFileSync(path, 'utf8'), register) : [];
      console.log(
        cited.length > 0
          ? `  cites ${cited.join(', ')}  ${path}`
          : `  cites no requirement       ${path} — sensitive to the change, but nothing says the change was required`,
      );
    }
  }
}

console.log('');
console.log(`RED BAR: ${verdict.verdict} — ${verdict.because}`);
if (addedTests.length > 0) console.log(`The probe reported: ${reading.how}`);

// PASS is the only exit that lets a run through, so the two failures are kept apart: FAIL means a
// test proves nothing, COULD NOT CHECK means nobody could tell, and neither is a pass.
process.exit(verdict.verdict === 'PASS' ? 0 : verdict.verdict === 'FAIL' ? 1 : 2);
