import { join } from 'node:path';
import type { RoleFamily } from '../agents/roles.js';
import { PLAYWRIGHT_CLI, TSX_CLI } from '../tool-paths.js';
import type { Environment } from './exploration-policy.js';
import { subjectTests, type TestStack } from './test-stack.js';

/**
 * The checks the runner makes after an agent finishes, on what the run changed.
 *
 * Before this, `role.ts` returned whatever the agent said and suggested running
 * `check-report`. Every quality check a role was told to run was a promise the agent
 * made about itself. The agent's report that its checks passed is claimed evidence;
 * these are direct. See `docs/agent-workflows.md`.
 *
 * A failed gate is not overridden and not retried. It is a finding, handed to
 * `failure-investigator` with its evidence, which must prove the cause — decided on
 * 2026-09-14.
 */

export interface GateStep {
  name: string;
  /**
   * What to run. Absent means this process's own `node`, which is what every
   * harness-side step wants: `args` then names a script path and its arguments.
   *
   * Present only when a subject declares a runner of its own. `TestStack` collects
   * `runner`, `runAll` and `runOne` precisely so a subject's runner is never assumed,
   * and this field is what lets the gate honour that — before it, the subject step was
   * built as `['--test', file]` and executed as `node --test <file>` whatever the stack
   * said. Harmless while the only declared stack was `node --test`, and silently wrong
   * for the first subject to declare vitest or jest: the step would either fail a run
   * that did nothing wrong, or pass without running a thing.
   */
  command?: string;
  /** Arguments for `command`, or for `node` when there is none. */
  args: string[];
  /** Added to the environment the step runs in. */
  env: Record<string, string>;
}

/**
 * A subject's `runOne` as an argv, with the file appended.
 *
 * Declared as a command line because that is how a person writes it in a config and how
 * the coder role's prompt shows it — `node --test `, `npx vitest run `. Splitting on
 * whitespace is enough for that, and a runner needing a quoted argument should be given
 * a wrapper script rather than a quoting dialect parsed here.
 */
function runOneArgv(
  runOne: string,
  ...files: string[]
): { command: string; args: string[]; all: string[] } {
  const parts = runOne
    .trim()
    .split(/\s+/)
    .filter((part) => part !== '');
  const command = parts[0] ?? process.execPath;
  const args = [...parts.slice(1), ...files];
  // `all` is the same thing as one command line, for a flag that takes a command rather
  // than running one — `mutation-compare --suite node --test <file>`.
  //
  // Variadic on purpose, and it was not. Callers used to map this over each changed file
  // and flatten, which repeats the whole runner once per file: five changed tests became
  // `npx vitest run a npx vitest run b npx vitest run c …`, and the step refused it as a
  // suite that fails before any fault. It worked for two live runs because each changed
  // exactly one test file — the arity was the bug, and one file hid it.
  return { command, args, all: [command, ...args] };
}

export interface GatePlan {
  steps: GateStep[];
  /** Failures decided without running anything. */
  problems: string[];
  /** Checks that apply and were not run, said out loud. */
  notRun: string[];
}

// Resolved paths, not paths relative to the working directory: the gate runs inside a
// run worktree, which has no node_modules of its own.
const TSX = TSX_CLI;
const PLAYWRIGHT = PLAYWRIGHT_CLI;

const SPEC = /\.(?:spec|test)\.ts$/;
const APP_SPEC = /^apps\/[^/]+\/tests\/.+\.spec\.ts$/;
/**
 * Where a design must be written for this gate to see it.
 *
 * Exported so a test can hold the pattern against the path `test-planner` is actually told, which
 * nothing did until 2026-12-10: the role was instructed to write `artifacts/run/report.md` and
 * gated on this, so its first live run failed for a path it had never been given.
 */
export const DESIGN = /^apps\/[^/]+\/designs\/.+\.md$/;

const posix = (path: string): string => path.replace(/\\/g, '/');

export function planGate(input: {
  role: string;
  family: RoleFamily;
  changed: string[];
  report: string;
  /**
   * True when the agent never wrote a report of its own and the run was cut short.
   *
   * These are two different failures that used to look identical. A role that wrote a bad
   * report is a finding about the role. A role that was **killed before it could write one** is
   * a finding about the budget, and gating its final chat message reports `No YAML frontmatter
   * block found` — a formatting complaint about prose nobody claimed was a report.
   *
   * Measured on 2026-10-07: every live run that day was stopped by a limit, none wrote a report,
   * and every one failed its gate on frontmatter. So this was the dominant failure mode rather
   * than an edge case, and the whole QA layer had only ever been exercised on truncated runs.
   */
  truncatedWithNoReport?: boolean;
  /** The run's environment. Every spec the gate runs, runs there. */
  environment: Environment | null;
  /** This run's own folder, so the gate never writes over another run's results. */
  runDir: string;
  /**
   * The subject's own test stack, when the run's work landed in a subject. Absent means this
   * repository's Playwright, which is what the spec-shaped steps below assume.
   */
  testStack?: TestStack;
  /**
   * The checkout holding this harness's own `src/cli` scripts, when the run's worktree is a
   * worktree of a subject.
   *
   * Every script-shaped step below names a path relative to this repository, and a subject
   * run's worktree does not contain it. The step then died at `ERR_MODULE_NOT_FOUND` before
   * the agent's work was looked at, so the run was failed by the harness's own path rather
   * than by anything a role did — reproduced from the subject worktree at
   * `mcpa-training-bot-runs/c8d7549` on 2026-09-24.
   *
   * Absent means the worktree *is* this repository, where the worktree's own copy is the one
   * that must run: a run may have changed the checker it is judged by.
   */
  harnessRoot?: string;
  /**
   * The subject's mutation set and the suite new work is held against, when it declares
   * one. Absent means the gate can say a test passes and asserts, and nothing about
   * whether it would notice a fault.
   */
  mutations?: { set: string; baseline: string };
  /**
   * The process the subject's tests spawn, when it declares one. Without it the gate
   * cannot ask whether a green suite would survive the application not starting.
   */
  entryPoint?: string;
}): GatePlan {
  const changed = input.changed.map(posix);
  const script = (path: string): string =>
    input.harnessRoot === undefined ? path : posix(join(input.harnessRoot, path));
  const steps: GateStep[] = [];
  const problems: string[] = [];
  const notRun: string[] = [];
  const targetEnv: Record<string, string> =
    input.environment === null ? {} : { TEST_ENV: input.environment };

  if (input.family === 'coding' && input.role !== 'testability-reviewer') {
    const specs = changed.filter((path) => SPEC.test(path));

    /**
     * Test-first, which bound only a person until 2026-12-01.
     *
     * This gate had twelve steps and none of them asked whether the run's added tests could have
     * failed; nothing in a role run called `precommit`, where the rule lived. So a coding agent
     * could write the implementation first and clear its gate — the one place the rule was meant
     * to bite, since the intent was always a precondition on a coding role rather than a check on
     * a human's handover. The step above it, `changed test passes`, confirms a test passes *with*
     * the implementation: the green half, which says nothing about whether it could ever go red.
     *
     * A subject with a test stack of its own is not covered. The probe runs this repository's
     * Playwright, which would read a `node --test` file as unrunnable and fail a run that did
     * nothing wrong, so it is declared skipped instead. An unstated omission is how a gate comes
     * to be trusted for something it never checked.
     */
    if (changed.length === 0) {
      // A run that changed nothing has nothing to probe, and the plan already says so under
      // `no spec file changed`. Adding a step that reports "nothing to probe" would be a second
      // way of saying it, and a passing step is a worse way.
    } else if (input.testStack === undefined) {
      steps.push({
        name: 'test-first',
        args: [TSX, script('src/cli/red-bar-check.ts')],
        env: {},
      });
    } else {
      notRun.push(
        'test-first — the probe runs this repository own Playwright, and this run worktree ' +
          'declares a test stack of its own',
      );
    }

    // A subject's tests are not specs. The run's worktree *is* a worktree of the subject, so
    // the changed paths are relative to it and the subject's own runner applies. Before this,
    // the gate reported nothing to check for every subject that does not use Playwright —
    // which is every subject we do not own.
    const subjectFiles =
      input.testStack === undefined ? [] : subjectTests(input.testStack, changed);
    for (const file of subjectFiles) {
      // The stack's own runner, not this process's node. See GateStep.command.
      const run = runOneArgv(input.testStack?.runOne ?? '', file);
      steps.push({
        name: `changed test passes: ${file}`,
        command: run.command,
        args: run.args,
        env: {},
      });
    }

    // Each file has now passed on its own, which is not the same as the suite passing.
    // Tests that share a port, a fixture directory, a module-level singleton or a stubbed
    // clock pass one at a time and collide when the runner loads them into one process —
    // and one at a time is the only way the gate had ever run them. A subject's own
    // developer runs the suite, so a suite that only works file by file is broken for
    // everyone but us. One step for all of them, because the question is about the set;
    // the per-file steps above stay, because they are what makes a red step name a file.
    if (subjectFiles.length > 1 && input.testStack !== undefined) {
      const together = runOneArgv(input.testStack.runOne, ...subjectFiles);
      steps.push({
        name: `changed tests pass together (${subjectFiles.length} files)`,
        command: together.command,
        args: together.args,
        env: {},
      });
    }

    if (subjectFiles.length > 0 && input.testStack !== undefined) {
      // The runner proves the tests pass; this proves they assert something. `assert-quality`
      // reads Playwright specs, so before it, a `node:test` file could wrap every assertion in
      // a conditional — or assert nothing — and clear the gate on both halves. The stack's own
      // import line is passed rather than assumed, so a subject that asserts through another
      // name is still read.
      steps.push({
        name: 'assertion floor',
        args: [
          TSX,
          script('src/cli/assertion-floor.ts'),
          '--assertions',
          input.testStack.assertions,
          ...subjectFiles,
        ],
        env: {},
      });

      // How many of these tests are standing in for a defect rather than proving behaviour.
      // Always, not only when the stack declares an idiom: a stack that declares none must
      // still be looked at, because the step would otherwise be absent exactly where a role
      // has no legitimate slot and the most pressure to invent one. The CLI reports the
      // count and fails only an unnamed marker.
      steps.push({
        name: 'known defects are named, not switched off',
        args: [
          TSX,
          script('src/cli/known-defect-check.ts'),
          ...(input.testStack.knownDefectPattern === undefined
            ? []
            : ['--pattern', input.testStack.knownDefectPattern]),
          ...subjectFiles,
        ],
        env: {},
      });

      // Would it notice a fault? Nothing above answers that. The runner proves the tests
      // pass and the floor proves they assert, and a suite asserting on values it computed
      // for itself clears both — the floor says so about itself in as many words.
      //
      // Held against the subject's own suite for that seam rather than a threshold, so the
      // bar is what already exists. Measured on mcpa: the hand-written suite kills 4 of 14
      // and the agent's file kills 8, while surviving one mutation the hand-written suite
      // catches. Twice as strong and weaker in one place — a regression no other step here
      // can see.
      // Would the suite notice there being no application at all? The mutation set asks
      // whether a rule being wrong is caught; this asks the cruder question underneath
      // it, and a suite that fails the crude one was never testing the wiring.
      if (input.entryPoint !== undefined) {
        steps.push({
          name: 'tests notice the process failing',
          args: [
            TSX,
            script('src/cli/subject-fault-check.ts'),
            '--entry',
            input.entryPoint,
            '--repo',
            '.',
            '--suite',
            ...runOneArgv(input.testStack.runOne, ...subjectFiles).all,
          ],
          env: {},
        });
      }

      if (input.mutations !== undefined) {
        steps.push({
          name: `mutation strength against ${input.mutations.baseline}`,
          args: [
            TSX,
            script('src/cli/mutation-compare.ts'),
            '--mutations',
            script(input.mutations.set),
            '--repo',
            '.',
            '--suite',
            ...runOneArgv(input.testStack.runOne, input.mutations.baseline).all,
            '--against',
            ...runOneArgv(input.testStack.runOne, ...subjectFiles).all,
          ],
          env: {},
        });
      }
    }

    if (specs.length === 0 && subjectFiles.length === 0) {
      notRun.push(
        input.testStack === undefined
          ? 'no spec file changed, so there was nothing for the coding gate to check'
          : `no test file changed, so there was nothing for the coding gate to check — this subject's tests match ${input.testStack.testFilePattern}`,
      );
    } else if (specs.length > 0) {
      steps.push({
        name: 'assert-quality',
        args: [TSX, script('src/cli/assert-quality.ts'), ...specs],
        env: {},
      });
      steps.push({
        name: 'changed specs pass',
        args: [PLAYWRIGHT, 'test', ...specs, '--output', `${input.runDir}/test-results`],
        env: {
          ...targetEnv,
          HARNESS_RESULTS_FILE: `${input.runDir}/results.json`,
          PLAYWRIGHT_HTML_OUTPUT_DIR: `${input.runDir}/report`,
        },
      });
      const appSpecs = specs.filter((path) => APP_SPEC.test(path));
      if (appSpecs.length > 0) {
        steps.push({
          name: 'fault check',
          args: [TSX, script('src/cli/fault-check.ts'), ...appSpecs],
          env: targetEnv,
        });
      } else {
        notRun.push('fault check: no app spec changed — it applies to specs under apps/*/tests');
      }
    }
  }

  if (input.role === 'test-planner') {
    const designs = changed.filter((path) => DESIGN.test(path));
    if (designs.length === 0) {
      problems.push('test-planner wrote no design file under apps/<app>/designs/');
    }
    for (const design of designs) {
      steps.push({
        name: `design ${design}`,
        args: [TSX, script('src/cli/check-report.ts'), design],
        env: {},
      });
    }
  }

  // A session's notes used to be listed here as not enforced. They are now checked by
  // the same `check-report` step every role runs, because the session rules live in
  // `auditReport` and fire on `report: exploratory-session` — a charter, an oracle
  // named for every defect claim, observations and questions kept apart from both. No
  // extra gate step: one command, one place the rules live.

  /**
   * Reported as NOT RUN rather than failed when there was nothing to check.
   *
   * CLAUDE.md rule 1: "Never claim a check ran when it did not — report NOT RUN explicitly." A
   * frontmatter failure against a chat message is a check that ran on the wrong thing, which is
   * worse than one that did not run, because it produces a confident finding about the wrong
   * subject. It must not pass either: a measurement that failed may never be indistinguishable
   * from one that came back clean.
   */
  if (input.truncatedWithNoReport === true) {
    notRun.push(
      'report: the run was cut short before it wrote one, so there is nothing of the role\u2019s to check. The budget ended this run, not the report format.',
    );
  } else {
    steps.push({
      name: 'report',
      args: [TSX, script('src/cli/check-report.ts'), posix(input.report)],
      env: {},
    });
  }
  return { steps, problems, notRun };
}

/** What a gate did, written beside the run's report so an investigation can start from it. */
export interface GateRecord {
  role: string;
  app: string | null;
  environment: Environment | null;
  report: string;
  /** Every file the run was counted as changing, including any a person edited meanwhile. */
  changed: string[];
  steps: {
    name: string;
    passed: boolean;
    output: string[];
    /**
     * The argv this step actually ran, as one line, and what it returned.
     *
     * **Added 2026-12-12, because `LED-2` refused a claim without them.** A `passed` claim needs
     * a captured exit code and the command line that produced it; this record carried a name, a
     * boolean and the tail of the output, so the strongest thing a script could say about a gate
     * step was a judgement over this file. The gate had spawned a real process with a real code
     * the whole time and thrown both away at the one site that writes this row.
     *
     * `exitCode` is `null` where the step was stopped rather than finished — `PatienceResult.code`
     * says so — and that is not foldable into a failure: a step killed for silence returned
     * nothing, and nothing is not zero and not one.
     */
    command: string;
    exitCode: number | null;
  }[];
  problems: string[];
  notRun: string[];
  /** Where the proof lives: results, traces, captures. */
  evidence: string[];
}

export function gatePassed(record: GateRecord): boolean {
  return record.problems.length === 0 && record.steps.every((step) => step.passed);
}

/**
 * The next command after a failed gate, or null when it passed.
 *
 * A failure is not overridden and not retried; it is a finding. The investigator is
 * asked to prove the cause, because "flaky" asserted without a measured rate is a
 * claim — and a claim is how a test-design mistake or a product defect gets waved on.
 */
export function investigationCommand(
  record: GateRecord,
  recordPath: string,
  worktree?: string,
): string | null {
  if (gatePassed(record)) return null;
  const target =
    record.app !== null && record.environment !== null
      ? ` --app ${record.app} --env ${record.environment}`
      : '';
  // The failing specs and their evidence exist only in the failed run's worktree.
  const place = worktree === undefined ? '' : ` --worktree "${posix(worktree)}"`;
  return (
    `npm run role -- failure-investigator "Localise the post-run gate failure recorded in ${posix(recordPath)}. ` +
    'Prove the cause with evidence: a test-design error, app behaviour with the oracle named, or flake with a measured rate."' +
    target +
    place
  );
}

/** Paths from `git status --porcelain -uall`, renames resolved to their new name. */
export function dirtyPaths(porcelain: string): string[] {
  return porcelain
    .split(/\r?\n/)
    .filter((line) => line.trim() !== '')
    .map((line) => {
      const path = line.slice(3);
      const renamed = path.split(' -> ').at(-1) ?? path;
      return posix(renamed.replace(/^"|"$/g, ''));
    });
}
