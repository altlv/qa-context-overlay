import '../env.js';
import { execFileSync } from 'node:child_process';
import { harnessMap, oneHop, testsFor } from '../quality/touched.js';
import { PLAYWRIGHT_CLI } from '../tool-paths.js';

/**
 * The smoke set, plus the tests that speak for what changed.
 *
 * **Why this exists, precisely.** Twice in one session a suite was reported green while it was
 * red: its output was piped to `tail`, so the exit code that came back belonged to the pipe rather
 * than to the run. Nothing lied; the reading was wrong. The conclusion is not "be careful" — it is
 * that a verification whose result can only be recovered from an exit code will be misread again.
 * So this command ends in a sentence, names what it did **not** run, and treats "nothing was
 * measured" as its own outcome rather than as a pass.
 *
 * **The set.** Smoke is the `unit` project: every pure-logic test, broad and seconds long. Touched
 * is the slower specs — integration and harness — that import a changed file or a file one hop
 * from it. Tests under `tests/unit/` are not run twice; the smoke half already has them.
 *
 * **What it is not.** It is not the full suite and must never be read as one. `npm test` runs every
 * project including the app subjects, and the mutation sweep runs its own baseline. Before a push,
 * run those.
 */

const dryRun = process.argv.includes('--dry-run');

function changedPaths(): string[] {
  return execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8', windowsHide: true })
    .split('\n')
    .map((line) => line.slice(3).trim())
    .filter((path) => path !== '');
}

function playwright(args: string[]): boolean {
  try {
    execFileSync(process.execPath, [PLAYWRIGHT_CLI, 'test', ...args], {
      encoding: 'utf8',
      windowsHide: true,
      stdio: 'inherit',
    });
    return true;
  } catch {
    return false;
  }
}

const changed = changedPaths();
const map = await harnessMap();
const neighbours = oneHop(map, changed);
const inScope = [
  ...changed.filter((path) => path.startsWith('src/') && path.endsWith('.ts')),
  ...neighbours,
];
const set = testsFor(map.files, inScope);
// The smoke half already runs everything under tests/unit, so selecting them again would only
// double the cheapest part of the loop.
const slow = set.tests.filter((path) => !path.startsWith('tests/unit/'));

console.log('Verification set\n');
console.log(`  smoke            --project=unit`);
console.log(`  changed files    ${changed.length === 0 ? 'none' : changed.join(', ')}`);
console.log(`  one hop out      ${neighbours.length === 0 ? 'none' : neighbours.join(', ')}`);
console.log(`  touched specs    ${slow.length === 0 ? 'none' : slow.join(', ')}`);
if (set.weak.length > 0) {
  console.log(`
  Named by a spec but imported by none — covered weakly, usually a spawned CLI:`);
  for (const path of set.weak) console.log(`    ${path}`);
}
if (set.unspoken.length > 0) {
  console.log(`\n  No test imports these, so this set says nothing about them:`);
  for (const path of set.unspoken) console.log(`    ${path}`);
}
console.log(
  `\nNOT RUN by this command: the app subject projects, the harness project, and every` +
    ` integration spec that imports nothing in scope. Run \`npm test\` and \`npm run mutate\`` +
    ` before a push.\n`,
);

if (dryRun) {
  console.log('VERIFY: COULD NOT CHECK — --dry-run, nothing was executed.');
  process.exit(0);
}

const smokeOk = playwright(['--project=unit']);
const touchedOk = slow.length === 0 ? null : playwright(slow);

if (!smokeOk || touchedOk === false) {
  const which = [!smokeOk ? 'smoke' : null, touchedOk === false ? 'touched specs' : null]
    .filter((part) => part !== null)
    .join(' and ');
  console.log(`\nVERIFY: FAIL — ${which} failed. Read the run above; do not read the exit code.`);
  process.exit(1);
}

console.log(
  touchedOk === null
    ? '\nVERIFY: PASS — smoke only. Nothing in scope had a slower spec pointing at it.'
    : '\nVERIFY: PASS — smoke and the touched specs.',
);
