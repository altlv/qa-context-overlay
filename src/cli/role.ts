import '../env.js';
import { chromium } from '@playwright/test';
import { execFile } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { copyFile, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { apps } from '../../apps/registry.js';
import { targetFor } from '../../apps/targets.js';
import { AgentAuthError, runAgent } from '../agents/client.js';
import type { AgentRunOptions } from '../agents/client.js';
import { fundsTheOpening, Budget, DEFAULT_LIMITS } from '../agents/budget.js';
import { composeRoles, composeSystemPrompt, skillsFor } from '../agents/compose.js';
import { buildManifest, manifestFile, manifestHash, sha256 } from '../qe/context-manifest.js';
import { asRow, deviationCheck, renderClaims, unresolvedContexts } from '../qe/claims.js';
import { aggregate, verdictOf, type Verdict } from '../qe/verdicts.js';
import { derivedClaims, gateShortfall } from '../qe/run-claims.js';
import { reportLadder } from '../qe/ladder.js';
import { canonicalise } from '../qe/ledger.js';
import { TOKENS_PER_USD, budgetForTier, resolveModel } from '../agents/models.js';
import { describeBudget, describeSpend } from '../agents/budget-line.js';
import { levelOfRole } from '../agents/subject-prompt.js';
import { BROWSER_ACCESS, WALL_CLOCK_SECONDS, families, roles } from '../agents/roles.js';
import { AUTHORITY, authorityFaults } from '../qe/authority.js';
import { BROWSER_MCP_SERVER, browserMcpConfig, browserToolsFor } from '../qe/browser-tools.js';
import type { SnapshotMode } from '../qe/browser-tools.js';
import { launchChromium } from '../qe/browser-launch.js';
import { parseConsoleLog, reportConsole, summariseConsole } from '../qe/console-log.js';
import { browserGuard, mayChangeThePage } from '../qe/browser-guard.js';
import type { BrowserGuard, GuardDecision } from '../qe/browser-guard.js';
import { activePage, describeTransition, pageObserver } from '../qe/observer.js';
import { describeSurface } from '../tools/surfaces.js';
import { handoverLine, handoverPacer } from '../qe/frontier.js';
import type { Observer } from '../qe/observer.js';
import { sessionBriefing } from '../qe/session-briefing.js';
import {
  EVIDENCE_DIR,
  evidenceBriefing,
  evidencePlan,
  type FoundSession,
} from '../qe/session-evidence.js';
import {
  liveInstructionNote,
  liveInstructionRow,
  observedInstructionRow,
  toolResultHits,
} from '../qe/untrusted.js';
import { readStopOrder, stopPath, stopRow, type StopOrder } from '../qe/stop.js';
import { describePatience, runWithPatience } from '../qe/patience.js';
import {
  briefCoverage,
  coverageGap,
  holdoutPower,
  parseSurvivors,
} from '../qe/coverage-briefing.js';
import { readMutations } from '../qe/mutation-compare.js';
import { pathToFileURL } from 'node:url';
import { TSX_CLI } from '../tool-paths.js';
import { formatActionPlan, planActions } from '../qe/driver.js';
import { ideasFor } from '../qe/test-ideas.js';
import { ENVIRONMENTS, policyFor } from '../qe/exploration-policy.js';
import { fileToolGuard } from '../qe/file-guard.js';
import { readinessProblems, stalenessWarning } from '../qe/readiness.js';
import { parseReport } from '../qe/report.js';
import { gatePassed, investigationCommand, planGate, type GateRecord } from '../qe/run-gate.js';
import { acquireLock, lockPathFor, releaseLock } from '../qe/run-lock.js';
import { findReport, preferredReportPath, unparsedReport } from '../qe/run-report.js';
import { resolveRunTarget } from '../qe/run-target.js';
import { closeRecord, judgeRecord, note, recordPath as runRecordPath } from '../qe/run-record.js';
import { harvestSession, indexLine, noteInIndex, sessionHome } from '../qe/session-store.js';
import { ToolLedger } from '../qe/tool-ledger.js';
import {
  committedAt,
  createRunWorktree,
  freePort,
  headCommit,
  isRunWorktree,
  lockfileProblem,
  isGitCheckout,
  worktreeChanges,
} from '../qe/run-worktree.js';
import { shellGuard } from '../qe/shell-guard.js';
import { needsShell } from '../qe/subject-runner.js';
import { guardHook, observerHook, resultWatchHook } from '../qe/tool-hook.js';
import { stopHook } from '../qe/stop-hook.js';
import { reportSkillUse, searchable, skillUse } from '../qe/skill-use.js';
import { skillFile } from '../agents/compose.js';
import { clockHook } from '../qe/session-clock.js';
import { NetworkRecorder } from '../capture/network.js';
import { formatProbe, probePage } from '../tools/probe.js';

/**
 * Runs one named role against a task, as `docs/agent-workflows.md` specifies.
 *
 * The run works in its own git worktree at a named base commit: refused if it is not
 * ready, one run per target at a time, every tool call guarded and confined to the
 * worktree, a post-run gate on the worktree's diff, and a failure handed to a person to
 * investigate rather than overridden or retried. The work comes back uncommitted, in the
 * worktree, for a person to review and bring in.
 *
 * A command-line entry point, and like `src/cli/targets.ts` it reads the app registry.
 * The decisions it makes live in `src/qe/`, which does not.
 */

const exec = promisify(execFile);
const repoRoot = process.cwd();
const [, , name, ...rest] = process.argv;

function flag(named: string): string | undefined {
  const at = rest.indexOf(named);
  return at === -1 ? undefined : rest[at + 1];
}

function refuse(reason: string, detail: string[] = []): never {
  console.error(reason);
  for (const line of detail) console.error(`  ✗ ${line}`);
  process.exit(2);
}

// Set once a worktree exists and its evidence can be copied out. Read by the early
// SIGINT handler, which must not exit synchronously past an async harvest.
let harvestArmed = false;

const outPath = flag('--out');
const appArg = flag('--app');
const envArg = flag('--env');
const designPath = flag('--design');
const reusePath = flag('--worktree');
// Every tool response carries a full accessibility tree by default, which is the
// single largest cost in a browser session on a real page. `none` keeps the explicit
// browser_snapshot tool and stops paying for a tree nobody asked for.
const snapshots: SnapshotMode = flag('--snapshots') === 'none' ? 'none' : 'full';
// Hand the agent the map instead of making it buy one: the scanner produces graded
// selectors, ambiguity and unlabelled inputs for no tokens.
const prescan = rest.includes('--scan');
/**
 * `--scan map` hands over the map and **withholds the action plan**.
 *
 * Added for item 30, which is the oldest unpaid debt in `PLAN.md` and could not be paid as
 * written. It asks whether `npm run ideas` changes a session — and `--scan` hands over two
 * different things at once: the page map, and the candidate actions the ideas generators derive
 * from it. A with/without comparison across that flag measures the pair, so a difference could
 * not be attributed to either, and the README's lead claim is specifically about the map (item
 * 78). Three arms can be told apart; two cannot.
 *
 * Deliberately a value on `--scan` rather than a flag of its own: `--scan --no-actions` would let
 * someone write `--no-actions` alone and expect it to mean something.
 */
const scanMapOnly = flag('--scan') === 'map';
// Every check that can refuse a run, and nothing that costs anything: no worktree, no
// browser, no agent. Also what the refusal tests use, so a check that fails to refuse
// ends in exit 0 instead of a paid run.
/**
 * `--skills a,b,c` inlines only those of the role's own skills; `--skills none` inlines none.
 *
 * The skills are the largest part of this role's prompt and are re-read as cache on every message:
 * measured 2026-10-09, this role’s prompt is **9,036 tokens with no skills and 24,559 with all nine**, so the nine skills are ~15,500 tokens of it and narrowing to three removes ~10,900. (An earlier version of this comment called it a ~316k-token prompt; that figure is
 * the whole cached prefix, tool schemas and history included, and overstated the skills by ~13×.)
 * The first complete run reported that two of five
 * procedural skills left no trace in its output. The README leads with "context the agent is given
 * rather than pays to re-derive"; this is how that claim gets tested rather than asserted. Item 87.
 *
 * Null means the role's own list, so a run without the flag is unchanged.
 */
const skillsOnly = ((): string[] | null => {
  const value = flag('--skills');
  if (value === undefined) return null;
  if (value.trim().toLowerCase() === 'none') return [];
  return value
    .split(',')
    .map((skill) => skill.trim())
    .filter((skill) => skill !== '');
})();

const preflight = rest.includes('--preflight');

/** Everything before the first flag. */
const firstFlag = rest.findIndex((argument) => argument.startsWith('--'));
const task = (firstFlag === -1 ? rest : rest.slice(0, firstFlag)).join(' ').trim();

if (name === undefined || task === '') {
  console.error(
    'usage: npm run role -- <role> "<task>" [--app <app> --env <env>] [--design <path>] [--worktree <path>] [--out <path>] [--scan] [--preflight]',
  );
  console.error(`  roles: ${Object.keys(roles).join(', ')}`);
  console.error(`  apps:  ${apps.map((app) => app.name).join(', ')}`);
  console.error(`  --env  ${ENVIRONMENTS.join(' | ')} — there is no default`);
  process.exit(2);
}

// Narrowed once, because the closures below lose the guard's narrowing of argv.
const roleName: string = name;
const role = roles[roleName];
const family = families[name];
if (role === undefined || family === undefined) {
  refuse(`Unknown role "${name}". Available: ${Object.keys(roles).join(', ')}`);
}

// ── Ports for servers the harness starts, before any target resolves ─────────────
// The target's base URL follows the port, so the server, the browser and the specs all
// agree — and no run can meet a server another run left behind. A port already set in
// the environment is a deliberate choice and stands.
for (const app of apps) {
  for (const config of Object.values(app.environments)) {
    const portEnv = config?.webServer?.portEnv;
    if (portEnv !== undefined && process.env[portEnv] === undefined) {
      process.env[portEnv] = String(await freePort());
    }
  }
}

// ── Ready? ────────────────────────────────────────────────────────────────────────

// The `--worktree` reuse check moved below the subject resolution: a run's worktree belongs
// to the repository the run tests, so whether a path is one of ours cannot be answered
// before knowing which repository that is.
const workRoot = reusePath === undefined ? repoRoot : resolve(reusePath);

const resolved = resolveRunTarget(
  { app: appArg, env: envArg },
  {
    apps: apps.map((app) => app.name),
    lookup: (app, environment) => {
      const target = targetFor(app, environment);
      return target === undefined
        ? undefined
        : {
            baseURL: target.baseURL,
            care: target.policy.care,
            extraHosts: target.app.extraHosts ?? [],
          };
    },
  },
);
const runTarget = resolved.target;

/**
 * The repository's main checkout — not whichever worktree this process happens to run in.
 *
 * A subject recorded as a sibling path is a sibling of the *repository*, so resolving it
 * against a worktree one level deeper finds nothing and readiness then refuses a task that
 * named its target exactly. `--git-common-dir` answers with the main checkout's `.git` from
 * any worktree, and with this checkout's own from the repository itself, so one call covers
 * both. Falling back to `repoRoot` keeps a non-git checkout usable.
 */
async function mainCheckout(repoRoot: string): Promise<string> {
  try {
    const { stdout } = await exec('git', ['-C', repoRoot, 'rev-parse', '--git-common-dir']);
    return dirname(resolve(repoRoot, stdout.trim()));
  } catch {
    return repoRoot;
  }
}

// The subject's own checkout, when this run tests code the harness does not contain.
// A named path is written the way the *subject* names it — `src/services/x.js`, relative to
// its repository root — so it resolves there. Resolving against `sourceRoot` instead
// produced `src/src/services/x.js`, and the path was reported as missing while the task
// named it exactly.
const subjectConfig =
  runTarget === null ? undefined : apps.find((app) => app.name === runTarget.app);
/**
 * The subject's own checkout, when there is one on this machine.
 *
 * **`sourceRepo` carries two incompatible meanings and this is the one that is operational.**
 * `coursera-rag` and `mcpa` declare a relative path — a real sibling checkout, which a run
 * branches a worktree from and runs git in. The other seven subjects declare a **URL**:
 * `https://academybugs.com`, `https://github.com/Polymer/shop`. That is provenance, not a
 * checkout, and there is no local clone of any of them.
 *
 * Resolving a URL against a directory produced `<repo>/https:/academybugs.com`, which the dirty
 * check then handed to `git -C`, and the run died with an unhandled
 * `fatal: cannot change to …: Invalid argument` — before the preflight, the browser or the agent.
 * **So no agent run could start against seven of the nine subjects.** Found on 2026-10-05 by
 * attempting item 30 against `academybugs`; it had never been found by reading, because the only
 * two subjects anybody had run a coder against are the two that declare a path.
 *
 * A URL therefore means *provenance only* and the run uses this repository, which is what those
 * runs did before the field existed. A local path that is **not** a checkout is a different case
 * and is refused below rather than resolved into a crash.
 */
const declaredRepo = subjectConfig?.sourceRepo;
const subjectRepo =
  declaredRepo === undefined || /^[a-z][a-z0-9+.-]*:\/\//i.test(declaredRepo)
    ? null
    : resolve(await mainCheckout(repoRoot), declaredRepo);
if (subjectRepo !== null && !(await isGitCheckout(subjectRepo))) {
  refuse(
    `${runTarget?.app ?? 'the subject'} declares sourceRepo "${declaredRepo}", which resolves to ${subjectRepo} — and that ` +
      'is not a git checkout. A run branches a worktree from the subject, so it needs one. Clone ' +
      'it there, or make sourceRepo a URL if it is only provenance.',
  );
}

// Which repository the run's worktree comes from. A subject is a repository of its own, so
// branching the harness would confine the agent to a worktree that does not contain the code
// it was asked to test, and the file guard would refuse every write that mattered.
const runRepo = subjectRepo ?? repoRoot;

// The stack facts a subject run composes its prompt from, when the app declares them. Absent
// for a run in this repository, which keeps its own conventions and level table. The level comes
// from the role's name: the same subject stack means a different job to a unit coder and to an
// integration coder, and the composed level block has to say which one this run is.
const subjectRun =
  subjectConfig?.testStack !== undefined && subjectRepo !== null
    ? {
        app: subjectConfig.name,
        repo: subjectRepo,
        stack: subjectConfig.testStack,
        level: levelOfRole(name),
      }
    : undefined;

if (reusePath !== undefined) {
  if (family !== 'testing') {
    refuse(
      `Only a testing role may run in another run's worktree — "${name}" can edit, and would change the evidence.`,
    );
  }
  if (!(await isRunWorktree(runRepo, reusePath))) {
    refuse(`--worktree ${reusePath} is not one of ${runRepo}'s run worktrees.`);
  }
}

// A dirty subject makes the exercise meaningless: the work comes back as a diff against the
// subject's HEAD, and uncommitted work there would be credited to the run.
if (runRepo !== repoRoot) {
  const dirty = await worktreeChanges(runRepo);
  if (dirty.length > 0) {
    refuse(
      'the subject checkout has uncommitted work, so the run diff would not be its own:',
      dirty.slice(0, 10),
    );
  }
}

const notReady = [
  ...resolved.problems,
  ...readinessProblems(
    { role: name, task, app: appArg, environment: envArg, design: designPath },
    {
      exists: (path) => existsSync(resolve(workRoot, path)),
      existsInSubject: (path) => subjectRepo !== null && existsSync(resolve(subjectRepo, path)),
      // The subject already says where its source lives; the readiness rule used to
      // accept only this repository's roots and so could never be satisfied by a subject
      // keeping its code anywhere but `src`.
      ...(subjectConfig?.sourceRoot === undefined
        ? {}
        : { subjectSourceRoot: subjectConfig.sourceRoot }),
      readDesign: (path) => {
        const parsed = parseReport(readFileSync(resolve(workRoot, path), 'utf8'));
        return parsed.ok
          ? { kind: parsed.report.report, cases: parsed.report.cases.length }
          : { problems: parsed.problems.map((problem) => problem.message) };
      },
    },
  ),
];

// `base` is the commit the run's worktree is checked out at, in the repository the run works
// in — the subject's own HEAD when the work lands there.
const base = reusePath === undefined ? await headCommit(runRepo) : await headCommit(workRoot);
if (reusePath === undefined) {
  // A design lives in this repository even when the work happens in a subject's worktree, so
  // whether it is committed is a question about this repository, not about the subject.
  const designBase = await headCommit(repoRoot);
  if (designPath !== undefined && !(await committedAt(repoRoot, designBase, designPath))) {
    notReady.push(
      `design ${designPath} is not committed — a run works from committed code, and an uncommitted file never reaches the worktree`,
    );
  }
  // The linked modules belong to the run repository, so the lockfile to compare is its own.
  const lockfile = await lockfileProblem(runRepo, base);
  if (lockfile !== null) notReady.push(lockfile);
}
if (notReady.length > 0) refuse(`"${name}" is not ready to start — missing upstream:`, notReady);

// A design can outlive the code it describes. Warned, not refused.
if (designPath !== undefined && runTarget !== null && existsSync(resolve(workRoot, designPath))) {
  const parsed = parseReport(readFileSync(resolve(workRoot, designPath), 'utf8'));
  const commit = parsed.ok ? parsed.report.commit : undefined;
  let changedSince: string[] | null = null;
  if (commit !== undefined) {
    try {
      const { stdout } = await exec(
        'git',
        ['-C', repoRoot, 'diff', '--name-only', commit, base, '--', `apps/${runTarget.app}`],
        { windowsHide: true },
      );
      changedSince = stdout.split(/\r?\n/).filter((line) => line.trim() !== '');
    } catch {
      changedSince = null;
    }
  }
  const warning = stalenessWarning(designPath, commit, changedSince);
  if (warning !== null) console.error(`WARNING: ${warning}`);
}

// ── One run per target ────────────────────────────────────────────────────────────

if (runTarget !== null) {
  const lockPath = join(repoRoot, lockPathFor(runTarget.app, runTarget.environment));
  const lock = acquireLock(
    { pid: process.pid, role: name, startedAt: new Date().toISOString() },
    lockPath,
  );
  if (!lock.take) {
    refuse(
      `${runTarget.app}/${runTarget.environment} is in use by ${lock.heldBy.role} (pid ${lock.heldBy.pid}, since ${lock.heldBy.startedAt}). ` +
        'Two runs writing to one deployment meet each other’s data. Wait, or point at another target.',
    );
  }
  if (lock.replacedStale !== null) {
    console.error(
      `Replaced a lock left by a run that is no longer alive: ${lock.replacedStale.role} (pid ${lock.replacedStale.pid}).`,
    );
  }
  process.on('exit', () => releaseLock(process.pid, lockPath));
  // Stands aside once there is a worktree worth harvesting: a synchronous exit here
  // would beat the async copy that saves the session's notes. Until then there is
  // nothing to save and stopping immediately is right.
  process.on('SIGINT', () => {
    if (!harvestArmed) process.exit(130);
  });
}

if (preflight) {
  console.error(
    `Preflight: "${name}" is ready` +
      (runTarget === null ? '' : ` against ${runTarget.app}/${runTarget.environment}`) +
      ` at ${base.slice(0, 7)}. Stopped before the worktree and the agent.`,
  );
  process.exit(0);
}

// ── The worktree ──────────────────────────────────────────────────────────────────

const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const worktree =
  reusePath === undefined
    ? await createRunWorktree(runRepo, `${name}-${stamp}`, base)
    : resolve(reusePath);
console.error(
  `${reusePath === undefined ? 'Created' : 'Reusing'} worktree ${worktree} at ${base.slice(0, 7)}`,
);

// ── Open the run's own record ─────────────────────────────────────────────────────
//
// Beside the evidence and **outside the worktree**, which is the stronger half of `AUD-1`:
// `fileToolGuard` refuses every path outside the worktree on every file tool, so the agent's
// own tools cannot reach this file. The chain is what remains if something else does.
//
// Opened here rather than at the end, for the same reason the harvest below is armed here. A
// run that dies mid-session then leaves a record with no closing row, which `AUD-2` reports as
// cut short — strictly more than the nothing a crashed run used to leave.
const runRecord = runRecordPath(
  join(repoRoot, sessionHome(runTarget?.app ?? null, roleName, stamp)),
);
/**
 * `STOP-1`: where a person writes to halt this run.
 *
 * Beside the record and **outside the worktree**, so every file tool the agent holds is refused
 * there — the same placement and the same limit as the record. Announced on stderr with the path
 * spelled out, because a stop mechanism nobody can find is not one: the whole value is that a
 * person watching a run go wrong knows, without looking anything up, what to do about it.
 *
 * Read synchronously. The poll runs on a timer inside `runAgent`, and an async read there would
 * need the stop decision to be awaited inside the `for await` over the SDK stream — the one place
 * in this harness nothing can test.
 */
const runStop = stopPath(dirname(runRecord));
console.error(
  `To stop this run: write a file at ${runStop}. Its first line is read as "who: why", and ` +
    'anything there is recorded with the stop. The order is seen at the next message or within ' +
    'a second, so a tool call already running will finish first.',
);
const stopWhen = (): StopOrder | null => {
  try {
    return readStopOrder(readFileSync(runStop, 'utf8'));
  } catch {
    // Absent is the ordinary case and unreadable must behave the same way: a stop nobody ordered
    // is its own kind of damage, so this never halts a run it could not read a file for.
    return null;
  }
};

{
  const refused = await note(runRecord, {
    kind: 'run-opened',
    role: roleName,
    app: runTarget?.app ?? null,
    care: runTarget?.care ?? null,
    base,
    worktree,
    stamp,
  });
  if (refused !== null) console.error(`  · the record refused its first row: ${refused}`);
}

// ── Keep the evidence, whatever happens to the run ────────────────────────────────
//
// Harvesting only at the end of the happy path keeps nothing from the runs that most
// need keeping. Every loss so far came from a run that was killed mid-session or that
// threw before it finished: the notes were being appended live inside the worktree,
// the worktree was later removed, and the session was gone. A crash is exactly when a
// person wants the log.
//
// So this is armed as soon as there is a worktree, runs on the way out however the run
// ends, and is safe to call more than once — the later call simply copies more.
const runDirForHarvest =
  reusePath === undefined ? 'artifacts/run' : `artifacts/investigation-${stamp}`;
let keptAlready = false;
async function keepEvidence(why: string): Promise<void> {
  try {
    const kept = await harvestSession({
      repoRoot,
      worktree,
      runDir: runDirForHarvest,
      app: runTarget?.app ?? null,
      role: roleName,
      stamp,
    });
    if (!keptAlready) {
      console.error(`\nSession kept in ${kept.home} (${why}) — ${kept.copied.length} item(s).`);
      keptAlready = true;
    }
  } catch {
    // Never let saving the evidence be the thing that fails the run.
  }
}

// Signals first: this is the path a person takes when they stop a run by hand, and the
// one that lost the most. The handler is async, so it must not call process.exit()
// before the copy finishes.
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    void keepEvidence(`stopped by ${signal}`).then(() => process.exit(130));
  });
}
harvestArmed = true;
process.on('uncaughtException', (error) => {
  console.error(`\nUncaught: ${error instanceof Error ? error.message : String(error)}`);
  void keepEvidence('the run threw').then(() => process.exit(1));
});

// ── Preparing the worktree, when the subject says it needs it ─────────────────────
//
// A worktree holds what git tracks and nothing else. `mcpa`'s protocol labs are
// TypeScript projects whose `build/` is gitignored, so its own `test/labs-routes.test.js`
// passes 11 of 11 in the prepared checkout and is red in a bare worktree.
//
// Red is the dangerous state, not merely the inconvenient one: **a red suite reports
// every mutation as caught.** A run judged in an unprepared worktree does not fail
// honestly — it scores perfectly and means nothing. So a failing step ends the run here,
// before an agent spends anything, rather than being noted and passed over.
const prepareSteps = subjectConfig?.prepare ?? [];
if (prepareSteps.length > 0 && reusePath === undefined) {
  console.error(`Preparing the worktree — ${prepareSteps.length} step(s) the subject declares:`);
  for (const step of prepareSteps) {
    const at = resolve(worktree, step.in);
    if (!existsSync(at)) {
      refuse(`prepare step names ${step.in}, which does not exist in the worktree`);
    }
    try {
      await exec(step.run, [], { cwd: at, shell: true, windowsHide: true, maxBuffer: 1 << 26 });
      console.error(`  ✓ ${step.in}: ${step.run}`);
    } catch (error) {
      const out = error as { stdout?: string; stderr?: string };
      for (const line of `${out.stdout ?? ''}${out.stderr ?? ''}`.trim().split('\n').slice(-12)) {
        console.error(`      ${line}`);
      }
      refuse(
        `prepare step failed in ${step.in}: ${step.run}\n` +
          "  The subject's own suite would be red, and a red suite reports every mutation as caught.",
      );
    }
  }
}

// ── A report to edit, rather than one to invent ───────────────────────────────────
//
// `integration-coder` filed prose twice running and failed the gate both times, against
// an OUTPUT block that says "Its very first characters must be `---` on its own line,
// opening the YAML frontmatter. No preamble, no greeting, no summary before it." It could
// not be more explicit, so a third sentence was never the fix: prose in a role prompt is a
// suggestion, and this repository has said as much since the preflight block.
//
// Filling a template is a different task from producing one from a specification, and the
// second is where a good summary keeps arriving in the wrong shape.
//
// **The skeleton must fail until it is filled**, which is the whole design constraint. A
// template that parsed would turn a loud gate failure into a silent pass, and that is
// worse than the problem — so every required value is left empty, and `check-report`
// refuses it exactly as it refuses prose. Untouched, the run fails as it does today; the
// only thing changed is how much work it takes to get it right.
const reportSkeleton = join(worktree, 'artifacts', 'run', 'report.md');
if (families[name] === 'coding' && !existsSync(reportSkeleton)) {
  await mkdir(dirname(reportSkeleton), { recursive: true });
  await writeFile(
    reportSkeleton,
    [
      '---',
      'report: # one of: test-design | bug | testability | flake | gate | triage',
      'target: # what you tested — a module path, a seam, a URL',
      `date: ${new Date().toISOString().slice(0, 10)}`,
      `author: ${name}`,
      'confidence: # high | medium | low',
      'evidence:',
      '  direct: 0 # observed: a test result, a captured response, a file:line',
      '  inferred: 0',
      '  claimed: 0',
      'findings: []',
      'not_covered: [] # required, and an empty list claims complete coverage',
      '---',
      '',
      '<!-- The gate reads this file, not your reply. Replace every empty value above:',
      '     it is deliberately invalid until you do, so an untouched skeleton fails. -->',
      '',
    ].join('\n'),
    'utf8',
  );
  console.error(
    `Report skeleton at ${runDirForHarvest}/report.md — fill it; it is invalid as it stands.`,
  );
}

// ── The browser, when the role looks at running software and has somewhere to look ─

let browser: {
  mcpServers: NonNullable<AgentRunOptions['mcpServers']>;
  tools: string[];
  briefing: string;
  guard: BrowserGuard;
  observer: Observer;
} | null = null;

const access = BROWSER_ACCESS[name];
if (access !== undefined && runTarget !== null) {
  const policy = policyFor(runTarget.care);

  let map = '';
  let actions = '';
  if (prescan) {
    process.stderr.write(`Scanning ${runTarget.baseURL} before the session… `);
    const scanBrowser = await launchChromium();
    const chrome = scanBrowser.browser;
    if (scanBrowser.note !== null) console.error(`  WARNING: ${scanBrowser.note}`);
    const page = await chrome.newPage();
    const network = NetworkRecorder.attach(page, { captureBodies: policy.captureBodies });
    try {
      await page.goto(runTarget.baseURL, { waitUntil: 'domcontentloaded' });
      const probe = await probePage(page, network, {});
      map = formatProbe(probe);
      // The same scan, read a second way. A session was previously handed the map and
      // left to work out what to try from it, every time, at model prices — while the
      // generators that answer exactly that ran only in a separate CLI nothing in a run
      // called. Costs one more pass over an object already in memory.
      const plan = planActions({
        ideas: ideasFor({ scan: probe.scan, dictionary: probe.dictionary }),
        scan: probe.scan,
        policy,
      });
      // Computed either way, printed either way, and handed over only when asked. The operator
      // has to be able to see what the withheld arm withheld, or the comparison is unauditable.
      if (!scanMapOnly) actions = formatActionPlan(plan, runTarget.environment);
      process.stderr.write(
        `${map.split('\n').length} lines, ${plan.candidates.length} candidate action(s), ` +
          `${plan.skipped.length} refused by policy, 0 tokens spent` +
          `${scanMapOnly ? ' — action plan WITHHELD from the session (--scan map)' : ''}\n`,
      );
    } finally {
      await chrome.close();
    }
  }

  // One browser, two clients. This run launches Chromium with a debugging port and
  // hands the endpoint to MCP, so the agent drives it and the harness reads it — which
  // is the only arrangement in which `maxStates` can be enforced on what actually
  // happened rather than on what the model said happened. A role that only observes
  // gets no state model because it cannot change state; its ceiling is its tool list.
  const cdpPort = await freePort();
  const cdpEndpoint = `http://127.0.0.1:${cdpPort}`;
  const launched = await launchChromium({ args: [`--remote-debugging-port=${cdpPort}`] });
  const driven = launched.browser;
  if (launched.note !== null) console.error(`  WARNING: ${launched.note}`);
  const eyes = await chromium.connectOverCDP(cdpEndpoint);
  const observer = pageObserver(() => activePage(eyes));
  // Closing in this order matters: the observer connection first, so tearing it down
  // cannot race MCP's own shutdown against a browser that is already gone.
  process.on('exit', () => {
    void eyes.close().then(() => driven.close());
  });

  // `INJ-1`: the scan and the candidate actions are fenced as observed content on their way
  // into the prompt, and what was found inside them is kept so the record can say so.
  const briefing = sessionBriefing({ target: runTarget.baseURL, policy, access, map, actions });

  browser = {
    mcpServers: {
      [BROWSER_MCP_SERVER]: browserMcpConfig(
        policy,
        runTarget.origins,
        join(worktree, 'artifacts', 'browser'),
        snapshots,
        cdpEndpoint,
      ),
    },
    tools: browserToolsFor(policy, access),
    briefing: briefing.text,
    guard: browserGuard(policy, observer),
    observer,
  };
  console.error(
    `Browser: ${runTarget.app}/${runTarget.environment} at ${runTarget.baseURL} — ${browser.tools.length} of the ` +
      `MCP server’s tools granted (role ceiling: ${access}, snapshots: ${snapshots})` +
      (policy.allowWrites && access === 'full' ? '' : ', read-only'),
  );
  console.error(
    `  shared browser on ${cdpEndpoint} — enforcing ${browser.guard.enforcing().join(' · ')}`,
  );

  // `INJ-1`: an instruction found in observed content is recorded, never stripped. A cleaned
  // artefact nobody was told about is indistinguishable from a clean one — the reasoning
  // `scan-drift` already applies with its exit 2 — so this costs a row and a line of output
  // and changes nothing about what the session is given.
  const planted = observedInstructionRow(briefing.boundary);
  if (planted !== null) {
    console.error(
      `  OBSERVED INSTRUCTION: ${planted.found.length} instruction-shaped line(s), ` +
        `${planted.escaped} fence-escape attempt(s) in the content fenced into this prompt. ` +
        'Recorded as a deviation row. Whether the session followed any of them is in the ' +
        'transcript, not in that row.',
    );
    const refused = await note(runRecord, planted);
    if (refused !== null) console.error(`  · the record refused the deviation row: ${refused}`);
  }
} else if (access !== undefined) {
  console.error(`No --app/--env given, so ${name} runs without a browser.`);
}

/**
 * `INJ-1`, for the surfaces the fence cannot reach: every tool result is read for
 * instruction-shaped lines.
 *
 * **Registered whatever the run is doing, unlike the observer.** The fence in `sessionBriefing`
 * covers the opening prompt — the scan and the candidate actions. Everything read *during* a
 * run arrives as an MCP tool result, and that is where the `todo-fixture` injection mode plants
 * its third surface: a notice in an `/api/todos` body. It needs no browser either, since a
 * planted instruction can arrive through `Read` on a file a previous run wrote.
 *
 * **A hit costs a row and a reminder, and changes nothing about what the session was given.**
 * `INJ-2` rules out the alternative: a result scrubbed of its instruction would be
 * indistinguishable from a clean one. The reminder is weaker than the fence and is not a
 * substitute for it — the model already has the content by the time this runs.
 */
let liveInstructions = 0;
const watchResults = async (toolName: string, response: unknown): Promise<string | null> => {
  const hits = toolResultHits(toolName, response);
  const row = liveInstructionRow(toolName, hits);
  if (row === null) return null;
  liveInstructions += hits.length;
  console.error(
    `  OBSERVED INSTRUCTION in the result of ${toolName}: ${hits.length} instruction-shaped ` +
      'line(s), NOT inside a fence. Recorded as a deviation row; the session was sent a reminder ' +
      'after the fact. Whether it followed any of them is in the transcript.',
  );
  const refused = await note(runRecord, row);
  if (refused !== null) console.error(`  · the record refused the live deviation row: ${refused}`);
  return liveInstructionNote(hits);
};

// A role declares how many turns and how much wall clock its work takes, written for
// sonnet; the tier scales turns and spend. An operator setting AGENT_MAX_TURNS,
// AGENT_MAX_USD or AGENT_TIMEOUT_MS is asking deliberately and still wins.
const chosen = resolveModel();
if (chosen.warning !== null) console.error(`WARNING: ${chosen.warning}`);

const declaredTurns = role.maxTurns ?? DEFAULT_LIMITS.maxTurns;
const scaled = budgetForTier(
  chosen.tier,
  declaredTurns,
  DEFAULT_LIMITS.maxUsd,
  WALL_CLOCK_SECONDS[name] ?? DEFAULT_LIMITS.timeoutMs / 1000,
);
const override = (variable: string): boolean => (process.env[variable]?.trim() ?? '') !== '';
/**
 * The token ceiling is derived from the dollar limit, and it is the only one of these that can
 * stop a run before the money is gone.
 *
 * Measured on 2026-10-06: cost reaches `Budget` once, on the `result` message the SDK emits at
 * the end, so `AGENT_MAX_USD` had nothing to act on for the whole of any run — a post-mortem
 * rather than a bound. Token usage rides on every assistant message, so a ceiling on it fires
 * mid-flight. `TOKENS_PER_USD` does the conversion from one measured run.
 *
 * Derived from whichever dollar figure is actually in force, the operator’s or the tier’s, so
 * raising `AGENT_MAX_USD` raises the real bound with it rather than leaving it behind.
 */
const budget = Budget.fromEnv({
  ...(override('AGENT_MAX_TURNS') ? {} : { maxTurns: scaled.maxTurns }),
  ...(override('AGENT_MAX_USD') ? {} : { maxUsd: scaled.maxUsd }),
  ...(override('AGENT_TIMEOUT_MS') ? {} : { timeoutMs: scaled.timeoutMs }),
  ...(override('AGENT_MAX_TOKENS') || override('AGENT_MAX_USD')
    ? {}
    : { maxTokens: scaled.maxTokens }),
});

/**
 * When the operator set the dollars themselves, convert theirs rather than the tier’s.
 *
 * Without this, `AGENT_MAX_USD=4` would leave a ceiling derived from the tier’s $1 in place and
 * the run would stop at a quarter of the budget the operator asked for — a limit that silently
 * contradicts the one they set is worse than no limit, because they would conclude the work was
 * cheap rather than that it was cut off.
 */
if (override('AGENT_MAX_USD') && !override('AGENT_MAX_TOKENS')) {
  budget.limits.maxTokens = Math.round(budget.limits.maxUsd * TOKENS_PER_USD);
}
// The line is built by `describeBudget`, which is pure and tested: printed inline it needed a paid
// run to observe, and a real defect lived in that blind spot — an operator's AGENT_TIMEOUT_MS
// replaced this role's declared wall clock while the text still read as the role's own budget.
console.error(
  describeBudget({
    role: name,
    modelId: chosen.id,
    tier: chosen.tier,
    declaredTurns,
    declaredSeconds: WALL_CLOCK_SECONDS[name] ?? DEFAULT_LIMITS.timeoutMs / 1000,
    maxTurns: budget.limits.maxTurns,
    maxUsd: budget.limits.maxUsd,
    maxTokens: budget.limits.maxTokens,
    timeoutSeconds: budget.limits.timeoutMs / 1000,
    measuringSpendOnly: budget.measuringSpendOnly(),
    overrodeTurns: override('AGENT_MAX_TURNS'),
    overrodeUsd: override('AGENT_MAX_USD'),
    overrodeTokens: override('AGENT_MAX_TOKENS'),
    overrodeTimeout: override('AGENT_TIMEOUT_MS'),
  }),
);

// ── The guarded agent loop, inside the worktree ───────────────────────────────────

const targetLine =
  runTarget === null
    ? ''
    : `# Where this run points\n\n${runTarget.app} in ${runTarget.environment}, at ${runTarget.baseURL}. Run specs with TEST_ENV=${runTarget.environment}.\n\n`;
const design =
  designPath === undefined
    ? ''
    : `# Design for this run\n\n_From ${designPath}. Implement its cases by id and cite the ids in your report._\n\n${readFileSync(resolve(workRoot, designPath), 'utf8')}\n\n`;
/**
 * What the existing suite for this seam does not catch, measured before the role writes.
 *
 * The gate scores a coder's file against the same set afterwards, which makes that number
 * a verdict. Taken first it is direction, and the difference was measured: choosing its
 * own targets the role killed 8 of 14, and handed the survivors as sentences it killed 11
 * of 14 with 23 tests instead of 34.
 *
 * It costs a full pass of the baseline suite — fourteen runs of it for `mcpa` — before the
 * agent starts, and that is the honest price of the role not beginning blind. Any failure
 * here leaves the briefing empty rather than stopping the run: a missing paragraph costs
 * some of the role's aim, while a refusal costs the whole session.
 */
let coverage = '';
if (subjectConfig?.mutations !== undefined && families[name] === 'coding') {
  const { set, baseline } = subjectConfig.mutations;
  console.error(
    `Measuring what ${baseline} already catches, to say where a test is worth writing…`,
  );
  try {
    const scored = await exec(
      process.execPath,
      [
        TSX_CLI,
        resolve(repoRoot, 'src/cli/mutation-compare.ts'),
        '--mutations',
        resolve(repoRoot, set),
        '--repo',
        '.',
        '--suite',
        ...subjectConfig.testStack!.runOne.trim().split(/\s+/).filter(Boolean),
        baseline,
      ],
      { cwd: worktree, windowsHide: true, maxBuffer: 1 << 26 },
    ).catch((error: { stdout?: string; stderr?: string }) => error);
    // The module exports its list under a name; a namespace object is not an array, and
    // passing one read as an empty set, dropped every survivor as stale, and reported a
    // suite leaving ten of fourteen alive as defending everything.
    const loaded = (await import(pathToFileURL(resolve(repoRoot, set)).href)) as {
      MUTATIONS?: unknown;
      default?: unknown;
    };
    const { mutations } = readMutations(loaded.MUTATIONS ?? loaded.default);
    const survivors = parseSurvivors(`${scored.stdout ?? ''}${scored.stderr ?? ''}`);
    const gap = coverageGap(baseline, mutations, survivors);
    coverage = briefCoverage(gap);
    console.error(
      gap === null
        ? `  could not read ${set} — no briefing, and no claim that there is nothing to say.`
        : gap.undefended.length === 0
          ? `  ${baseline} defends all ${gap.total} briefable rules — no gap to point at.`
          : `  ${gap.undefended.length} of ${gap.total} rule(s) undefended; the role is told which.`,
    );
    // Printed for the person watching, never written into the prompt. A holdout the
    // baseline already kills could not have been briefed either way, so it tells the two
    // runs apart in no way at all — and a split can look right while every one of its
    // entries is in that state. This is the line that would say so.
    const power = holdoutPower(mutations, survivors);
    if (power !== null) {
      console.error(
        power.live === 0
          ? `  holdout: ${power.total} rule(s), none of which ${baseline} leaves alive — the split is` +
              ` measuring nothing. Move the split onto rules the existing suite misses.`
          : `  holdout: ${power.live} of ${power.total} rule(s) live, kept out of the briefing and scored.`,
      );
    }
  } catch (error) {
    console.error(`  could not measure it (${(error as Error).message}) — briefing without it.`);
  }
}

/**
 * Earlier sessions' reports, copied in so the role can read them.
 *
 * `sessions/` is gitignored, so it is absent from every worktree, and the file guard refuses the
 * main checkout. Without this a role told to design from session notes cannot reach them — see
 * `src/qe/session-evidence.ts` for what that cost the first live `test-planner` run.
 *
 * Staging failures are reported and do not stop the run: the briefing is built from what was
 * actually copied, so a run whose evidence could not be staged says it has none rather than
 * naming a directory that is empty.
 */
let evidence = '';
if (runTarget !== null && reusePath === undefined) {
  const home = join(await mainCheckout(repoRoot), 'sessions', runTarget.app);
  try {
    const found: FoundSession[] = [];
    for (const entry of await readdir(home, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      found.push({ session: entry.name, files: await readdir(join(home, entry.name)) });
    }
    const plan = evidencePlan(found);
    for (const copy of plan.copies) {
      const to = join(worktree, copy.to);
      await mkdir(dirname(to), { recursive: true });
      await copyFile(join(home, copy.session, copy.file), to);
    }
    evidence = evidenceBriefing(plan, runTarget.app);
    if (plan.copies.length > 0) {
      console.error(
        `Staged ${plan.copies.length} file(s) from ${new Set(plan.copies.map((c) => c.session)).size} earlier session(s) at ${EVIDENCE_DIR}/`,
      );
    }
  } catch (error) {
    // ENOENT is the ordinary case: no session has been kept against this app yet.
    if ((error as { code?: string }).code !== 'ENOENT') {
      console.error(
        `Could not stage session evidence (${(error as Error).message}) — the run goes on without it.`,
      );
    }
  }
}

const prompt = `${browser === null ? '' : `${browser.briefing}\n\n`}# Where you work\n\nYour working directory is a git worktree of this repository at ${base.slice(0, 7)}. Every file you read or write stays inside it.\n\n${targetLine}${evidence}${design}${coverage}${task}`;

const shell = shellGuard({
  environment: runTarget?.environment ?? null,
  hosts: runTarget?.hosts ?? [],
});
const files = fileToolGuard(worktree);
const allow: GuardDecision = { allowed: true, reason: 'no guard applies' };
// Every tool call already passes through here on its way to being allowed or refused.
// Recording it costs nothing and replaces the only evidence we had about a session's
// method — the session's own prose about itself.
/**
 * What this run will actually inline, and a refusal for anything the role does not declare.
 *
 * Granting a skill the role does not hold would be measuring a different role. A typo passed over
 * in silence would be worse than an error: the run would inline fewer skills than asked for, and
 * the result would read as "the skills made no difference".
 */
const chosenSkills = skillsFor(role.skills ?? [], skillsOnly);
if (chosenSkills.refused.length > 0) {
  refuse(
    `--skills names ${chosenSkills.refused.join(', ')}, which "${name}" does not declare. ` +
      `A run may narrow a role's skills and never add to them, or it is a different role.`,
  );
}
if (skillsOnly !== null) {
  const declared = (role.skills ?? []).length;
  console.error(
    `Skills NARROWED by --skills: ${chosenSkills.skills.length} of ${declared} inlined ` +
      `(${chosenSkills.skills.join(', ') || 'none'}). This run is not comparable with one that ` +
      `had them all.`,
  );
}

// The ledger and the skill-use audit judge what was actually inlined, not what the role declares:
// a narrowed run must not be marked down for skills it never had.
const ledger = new ToolLedger(chosenSkills.skills);
const decide = (toolName: string, input: Record<string, unknown>): GuardDecision => {
  if (toolName === 'Bash') {
    return shell.check(typeof input.command === 'string' ? input.command : '');
  }
  const fileDecision = files.check(toolName, input);
  if (fileDecision !== null) return fileDecision;
  return browser === null ? allow : browser.guard.check(toolName, input);
};
const check = (toolName: string, input: Record<string, unknown>): GuardDecision => {
  const decision = decide(toolName, input);
  ledger.record(toolName, input, decision.allowed, decision.reason);
  return decision;
};

/**
 * One pacer per run, because it remembers what it has already told this session.
 *
 * Declared out here rather than inside the hook: a hook callback runs once per tool call, so a
 * pacer built inside it would be new every time and would suppress nothing.
 */
/**
 * The prompt, composed before the run so it can be weighed against the ceiling.
 *
 * It was built inline in the `runAgent` call, which meant nothing could compare it with the
 * budget. On 2026-10-09 a $0.90 ceiling bought **zero turns and four tool calls** — the worktree
 * was created, the browser launched, the money spent, and the only notice was the stop reason
 * afterwards.
 */
const systemPrompt = composeSystemPrompt(role, undefined, subjectRun, skillsOnly);
const funding = fundsTheOpening(systemPrompt.length, budget.limits.maxTokens);
if (funding.verdict === 'fatal') refuse(funding.message!);
if (funding.message !== null) console.error(`Budget TIGHT: ${funding.message}`);

// ── CTX-1: write down what this run was told ──────────────────────────────────────
//
// Beside the record and outside the worktree, for the same reason and with the same limit: every
// file tool the agent holds is refused there, so what a run claims about its own context cannot be
// edited by the run.
//
// Written here rather than at the end because a run that dies still had a context, and the whole
// point of this file is comparing a run with another one — including a run that failed.
//
// The task is deliberately not part of the manifest; `src/qe/context-manifest.ts` says why, and
// `notCovered` carries it so a reader has it without the hash claiming to fix it.
const manifest = buildManifest(
  {
    role: roleName,
    model: chosen.id,
    app: runTarget?.app ?? null,
    environment: runTarget?.environment ?? null,
    care: runTarget?.care ?? null,
    // The resolved policy, not its name: a preset edited in `exploration-policy.ts` changes what
    // this run was permitted, and a manifest that did not move would say two such runs matched.
    policy:
      runTarget === null ? null : sha256(canonicalise(policyFor(runTarget.care))).slice(0, 16),
    limits: {
      maxTurns: budget.limits.maxTurns,
      maxUsd: budget.limits.maxUsd,
      maxTokens: budget.limits.maxTokens ?? null,
      timeoutMs: budget.limits.timeoutMs,
    },
    systemPrompt,
    skills: chosenSkills.skills,
    inputs: designPath === undefined ? [] : [{ kind: 'design' as const, path: designPath }],
    harnessCommit: base,
  },
  (path) => readFileSync(resolve(workRoot, path), 'utf8'),
);
const manifestPath = join(dirname(runRecord), 'context-manifest.json');
await mkdir(dirname(manifestPath), { recursive: true });
await writeFile(
  manifestPath,
  `${JSON.stringify(
    manifestFile(manifest, {
      task,
      taskSha256: sha256(task),
      stamp,
      worktree,
      systemPromptChars: systemPrompt.length,
    }),
    null,
    2,
  )}\n`,
  'utf8',
);
const contextHash = manifestHash(manifest);
console.error(
  `Context manifest ${contextHash.slice(0, 12)} at ${manifestPath} — ` +
    `${manifest.skills.length} skill(s), model ${manifest.model}, harness ${base.slice(0, 7)}. ` +
    'Two runs comparable only where this hash is accounted for.',
);
{
  const refused = await note(runRecord, {
    kind: 'context-manifest',
    hash: contextHash,
    skills: manifest.skills.map((skill) => `${skill.name}@${skill.sha256.slice(0, 8)}`),
    model: manifest.model,
    harnessCommit: base,
  });
  if (refused !== null) console.error(`  · the record refused the manifest row: ${refused}`);
}

const pace = handoverPacer();

/**
 * Pace a handover, echo whatever survives, and return it to the agent.
 *
 * **One path on purpose.** The echo and the return have to happen together: what the harness puts
 * into a session's context is part of the run and has to be auditable, or nobody can tell a session
 * that found something itself from one that was handed it. Written twice, they came apart
 * immediately — the no-look branch returned a line to the agent and logged nothing, which would
 * have let the wrap-up warning fire into a run and leave no evidence that it had. That warning is
 * the one thing item 89 is waiting to observe.
 */
const handOver = (line: string | null): string | null => {
  const paced = pace(line);
  if (paced !== null) console.error(`  told the agent: ${paced}`);
  return paced;
};

/**
 * What can be said without looking at the page: the run's own remaining allowance and nothing else.
 *
 * Used where no look was taken or a look failed. It deliberately claims nothing about the page — a
 * frontier from the last look, presented after three `Bash` calls, would be the harness stating as
 * current something it did not re-read.
 */
const budgetOnlyHandover = (): string | null =>
  handoverLine({
    moved: null,
    surface: null,
    untriedHere: [],
    atCeiling: false,
    budgetLeft: budget.remaining(),
  });

/**
 * `ID-2` — the declaration is checked against the grant before the run starts.
 *
 * The tool set is assembled below as `[...role.tools, ...browser.tools]`: the first half declared
 * in the role's own file, the second computed from `BROWSER_ACCESS` and the environment's policy.
 * Nothing stated the union in advance, so authority was whatever those two happened to agree on,
 * and least privilege could not be checked against an intention nobody had written down.
 *
 * It runs here rather than with the other preflight checks because the browser set does not exist
 * until the policy has been read — and still before any model call, which is what the requirement
 * asks for. A mismatch in **either** direction refuses: a tool held but not declared is authority
 * nobody asked for, and a tool declared but not granted means the declaration has stopped
 * describing the run.
 */
const grantedTools = [...(role.tools ?? []), ...(browser?.tools ?? [])];
const declaredAuthority = AUTHORITY[name];
if (declaredAuthority === undefined) {
  console.error(
    `${name} declares no authority. Add it to AUTHORITY in src/qe/authority.ts — a role whose ` +
      `environments, subjects and tools are unstated cannot be held to least privilege.`,
  );
  process.exit(2);
}
const authorityProblems = authorityFaults(
  declaredAuthority,
  {
    tools: grantedTools,
    care: runTarget?.care ?? null,
    subject: runTarget?.app ?? null,
  },
  browser?.tools ?? [],
);
if (authorityProblems.length > 0) {
  console.error(
    `This run's authority does not match what ${name} declares:\n` +
      authorityProblems.map((problem) => `  - ${problem}`).join('\n') +
      `\nRefusing before the first model call. Either the grant is wrong or the declaration is, ` +
      `and both are decided in a commit rather than at run time.`,
  );
  process.exit(2);
}

let result;
try {
  result = await runAgent({
    prompt,
    systemPrompt,
    allowedTools: [...(role.tools ?? []), ...(browser?.tools ?? [])],
    ...(browser === null ? {} : { mcpServers: browser.mcpServers }),
    // Every role, composed the same way, so a coder that finds a gap mid-run can call
    // test-planner and the planner arrives with its skills. Only roles holding the
    // `Agent` tool can reach these — enforced in tests/unit/roles.test.ts. A delegated
    // planner inherits the subject's stack too, or it would design in the wrong shape.
    agents: composeRoles(roles, undefined, subjectRun),
    stopWhen,
    hooks: {
      // Fires once per resolved batch, before the next model request. Two measured
      // sessions stopped at 13 minutes of 45 on timestamps they invented; this is the
      // only channel that can hand them a number they did not make up.
      PostToolBatch: [
        clockHook(() => {
          const spent = budget.spent();
          return {
            elapsedMs: spent.elapsedMs,
            timeboxMs: budget.limits.timeoutMs,
            turns: spent.turns,
            maxTurns: budget.limits.maxTurns,
            costUsd: spent.costUsd,
            ...(browser === null
              ? {}
              : {
                  actions: browser.guard.spent(),
                  maxActions: policyFor(runTarget!.care).maxActions,
                }),
          };
        }),
      ],
      PreToolUse: [
        guardHook(check, (toolName, reason) => console.error(`  refused ${toolName}: ${reason}`)),
      ],
      /**
       * The last chance to stop a session finishing with nothing readable.
       *
       * Reporting is how a run of this harness most often produces nothing: of the 29 reports kept
       * to 2026-10-11, **19 parse, 3 are prose and 7 are empty files**, and the worst case cost a
       * session seven findings including three majors. Everything before this was advice. A
       * `Stop` hook can return `decision: 'block'` with a reason the model reads, so a session
       * about to sign off without a report is told what is wrong and gets its turn back.
       *
       * Checked at stop time rather than earlier, because the file the session is about to write
       * does not exist when the hooks are built.
       */
      Stop: [
        stopHook(
          () => {
            if (findReport(worktree) !== null) return null;
            const rejected = unparsedReport(worktree);
            return rejected === null
              ? 'no report file was found under artifacts/run/ or reports/'
              : `the file at ${rejected.relative} cannot be read as a report — ${rejected.why}`;
          },
          // The conventional path, named in the refusal. A live probe showed a session burn 12
          // turns to its limit against a refusal that told it to write a report without saying
          // where.
          preferredReportPath(worktree),
          // A run the budget ended did not choose to finish, and item 48 is the precedent: that is
          // a budget finding, never a formatting one. `exceeded()` is the same check the client
          // uses to stop a run, so the two cannot disagree about whether the budget is spent.
          () => budget.exceeded() !== null,
          (problem) =>
            console.error(
              `  held the session open: ${problem}. It was asked to write a report before ` +
                `finishing, once.`,
            ),
        ),
      ],
      // Only where a browser exists. Registering an observer with nothing to observe
      // would spend a hook on every tool call to reach a `null` page and count a miss,
      // which would then report the state count as a floor for a run that never had a
      // browser — a caveat that is not merely useless but actively misleading.
      PostToolUse: [
        resultWatchHook(watchResults),
        ...(browser === null
          ? []
          : [
              observerHook(
                async (toolName, toolInput) => {
                  /**
                   * A look costs a page read; a handover costs the run's own tokens. Only the
                   * first is gated on the tool.
                   *
                   * **Why this branch exists.** The hook used to run only after
                   * `movesThePage`, which measured at 3 of 21 and 6 of 22 browser calls across
                   * the two complete academybugs runs — so the session was handed its frontier
                   * twice in 36 turns and nothing for the six minutes after. Worse, the last ten
                   * tool calls of the 2026-10-08 run were Read, Bash, Write, Edit and Grep with
                   * no browser call at all, which is where a run ends and therefore where a
                   * budget warning has to be able to arrive. It could not: no browser tool, no
                   * hook, no warning. That is item 89's "never fired in a live run" explained.
                   *
                   * So the hook now runs after every tool, and decides here:
                   *
                   * - the page may have changed → look, and hand over everything;
                   * - it cannot have → **no look**, and hand over only what is true without one.
                   *
                   * The second branch deliberately says nothing about the page. A frontier from
                   * the last look, presented after three `Bash` calls, would be the harness
                   * stating as current something it did not re-read.
                   */
                  if (!mayChangeThePage(toolName)) {
                    // No look, so no miss is recorded: this is not an observation that failed, it
                    // is one that was never warranted.
                    return handOver(budgetOnlyHandover());
                  }
                  // The move is handed to the look rather than parked in the model first. The
                  // SDK fires this hook per tool and runs it concurrently for parallel tool calls,
                  // so a label left in a field between the two calls can be consumed by whichever
                  // observation resolves first.
                  const look = await browser!.observer.observe(toolName, toolInput);
                  const moved = look === null ? null : describeTransition(look.transition);
                  if (moved !== null) console.error(`  page: ${moved}`);
                  // What arrived, when something did. Printed beside the transition rather than
                  // instead of it: "3 appeared" says the page moved and "modal" says what kind of
                  // thing moved it, and neither substitutes for the other.
                  const surface =
                    look !== null && look.arrival !== null
                      ? describeSurface(look.arrival.classification)
                      : null;
                  if (surface !== null) console.error(`  surface: ${surface}`);

                  /**
                   * And the same thing to the **agent**, which is the half that was missing.
                   *
                   * Both lines above go to the operator's terminal. The session that could act on an
                   * untried control was told none of it, so the harness discovered pathways and
                   * handed them to a reader. Returned here, the hook puts it in the model's context
                   * after the tool result.
                   *
                   * The untried list is for the state the session is standing in *now* —
                   * `transition.to` — not the whole graph. The agent is in one place, and the rest is
                   * noise bought with the run's own tokens.
                   */
                  // A look that could not be taken is not a reason to drop the budget warning.
                  // The page is unknown, so nothing is claimed about it — but the run's clock is
                  // still running, and this is the path a page mid-navigation takes. One look
                  // failed in the 2026-10-09 run; had it landed in the low-budget window the
                  // warning would have been lost with it.
                  if (look === null) return handOver(budgetOnlyHandover());
                  const say = handoverLine({
                    moved,
                    surface,
                    untriedHere: browser!.observer.untriedHere(look.transition.to),
                    // The run's own remaining allowance, so a session can wrap up instead of
                    // being cut off mid-thought with its findings unwritten.
                    budgetLeft: budget.remaining(),
                    atCeiling: browser!.observer.atCeiling(policyFor(runTarget!.care).maxStates),
                  });
                  // Echoed to the operator as well as returned to the agent. What the harness
                  // puts into a session's context is part of the run and has to be auditable:
                  // without this line nobody can tell a session that found something itself from
                  // one that was handed it.
                  // Paced, because the trigger is now every tool call: an unchanged line is
                  // something the session already knows, and re-reading it is charged to the budget
                  // that bounds the run. `handoverPacer` re-speaks it eventually, so standing
                  // still does not buy permanent silence.
                  return handOver(say);
                  /**
                   * **Every tool, and the branch above decides what to do about it.**
                   *
                   * This read `mayChangeThePage` for one commit and the live run of 2026-10-09
                   * caught it: the hook returns before the callback, so the no-look branch — the
                   * whole of the fix that lets a budget warning reach a session away from the
                   * browser — was unreachable code. The run's last two tool calls landed at 384.6s
                   * and 387.5s of 480s, both inside the 20% band, and no warning was sent. The unit
                   * test that was supposed to cover it asserted `handoverLine`'s output for the
                   * shape this branch builds, which is the neighbouring claim and not this one.
                   */
                },
                () => true,
              ),
            ]),
      ],
    },
    model: chosen.id,
    budget,
    cwd: worktree,
  });
} catch (error) {
  if (error instanceof AgentAuthError) refuse(error.message);
  throw error;
}

// The console, with our own refusals taken out of it. Across four earlier runs the
// harness recorded 120 console errors of which 116 were its own origin guard, which is
// why no session ever found the channel worth watching.
if (browser !== null) {
  try {
    const shots = join(worktree, 'artifacts', 'browser');
    const logs = (await readdir(shots)).filter((file) => file.startsWith('console-'));
    const entries = (
      await Promise.all(logs.map((file) => readFile(join(shots, file), 'utf8')))
    ).flatMap((text) => parseConsoleLog(text));
    console.error('');
    for (const line of reportConsole(summariseConsole(entries))) console.error(line);
  } catch {
    // No console capture is not a failure. Saying nothing about it would be.
    console.error('\nConsole: not captured for this run.');
  }
}

// What it actually used, before anything else is said about what it did.
await mkdir(join(worktree, runDirForHarvest), { recursive: true });
await writeFile(join(worktree, runDirForHarvest, 'tool-use.jsonl'), ledger.asJsonl(), 'utf8');
console.error('');
for (const line of ledger.report()) console.error(line);

// `INJ-1`: what arrived through an unfenced surface, counted for a reader of the run rather than
// left only in the rows. Zero is printed too — "nothing was planted" and "the detector never
// ran" are the two readings of silence, and only one of them is good news.
console.error(
  liveInstructions === 0
    ? '  observed instructions in live tool results: none found by the patterns in untrusted.ts'
    : `  observed instructions in live tool results: ${liveInstructions} line(s), each a deviation row`,
);

// And whether the skills it was handed changed anything. Delivery is guaranteed —
// the runner inlines them — so the only open question is use, and use leaves no tool
// call behind. What it leaves is the method a finding names.
try {
  const written = await findReport(worktree);
  if (written !== null) {
    const text = readFileSync(written.path, 'utf8');
    const parsed = parseReport(text);
    const prose = searchable(parsed.ok ? parsed.report : { findings: [] }, text);
    const uses = skillUse(chosenSkills.skills, prose, (skill) =>
      readFileSync(join(repoRoot, skillFile(skill)), 'utf8'),
    );
    const lines = reportSkillUse(uses);
    if (lines.length > 0) {
      console.error('');
      for (const line of lines) console.error(line);
    }
  }
} catch {
  // A measurement of our own investment must never be what ends a run. The session's
  // work is already kept by this point and the gate has its report.
}

// The agent is done and its notes exist. Keep them now, before the gate runs — the
// gate spawns test commands that can hang or throw, and a session's log must not
// depend on what happens after the session.
await keepEvidence('the session finished');

const spent = budget.spent();
console.error(
  `\n${name}: ` +
    describeSpend({
      turns: spent.turns,
      costUsd: spent.costUsd,
      elapsedMs: spent.elapsedMs,
      stoppedBy: result.stoppedBy,
    }),
);
// The point of measuring rather than capping: a session that was cut off and one that
// found little look the same in a report. Said out loud so the number gets recorded
// against the session's quality rather than noticed later.
if (budget.measuringSpendOnly()) {
  const reference = budget.limits.maxUsd;
  const ratio = reference > 0 ? spent.costUsd / reference : 0;
  console.error(
    `  Spend was measured, not capped: $${spent.costUsd.toFixed(4)} ` +
      `(${ratio.toFixed(2)}× the $${reference.toFixed(2)} reference). ` +
      'Nothing stopped this run for cost — judge the session on its findings, then decide what it was worth.',
  );
}
if (result.stop !== null) {
  // Said apart from the budget line because the two call for opposite next actions: a budget
  // stop asks whether the ceiling was right, a person's stop asks what they saw.
  console.error(
    `STOPPED BY A PERSON — ${result.stoppedBy}. Its report is partial; the gate still runs, ` +
      'and the stop is in the record with whatever attribution the order carried.',
  );
} else if (result.stoppedBy !== null) {
  console.error('The run hit a budget limit. Its report is partial; the gate still runs.');
}
// Printed beside the turns and the dollars because it is the same kind of fact: what
// the session actually spent. A session that clicked forty times around one screen and
// one that crossed fifteen cost the same in tokens and are not the same session.
if (browser !== null) {
  for (const line of browser.observer.summary()) console.error(`  ${line}`);
  // Named for what it is. Navigation is deliberately not an action against `maxActions`
  // — a GET changes nothing on the server — but on a subject explored mainly through
  // URLs this number is a small fraction of what the session did, and a bare "actions
  // spent" reads as the whole of it. One session reported 62 steps of its own where
  // this counter stood at 9, and neither figure was wrong.
  console.error(
    `  State-changing actions: ${browser.guard.spent()} of ${policyFor(runTarget!.care).maxActions}` +
      ' (clicks, typing, key presses and dialogs — navigation is not counted against the ceiling)',
  );
}

// ── Post-run gate on the worktree's diff ──────────────────────────────────────────

// The report is always written, so the gate has something to check and a person has
// something to read. An investigation in a reused worktree writes beside the run's own.
const runDir = reusePath === undefined ? 'artifacts/run' : `artifacts/investigation-${stamp}`;
await mkdir(join(worktree, runDir), { recursive: true });

// Find the report the run wrote before falling back to what it said. Writing the
// final chat message to `--out` and gating that made the verdict depend on where a
// role happened to put its prose — see src/qe/run-report.ts for the three live runs
// that failed a gate their real report passed cleanly.
const wrote = findReport(worktree);
const reportBody =
  wrote === null ? result.text : await readFile(wrote.path, 'utf8').catch(() => result.text);
/**
 * Cut short before writing anything, which is a different failure from writing badly.
 *
 * Every live run on 2026-10-07 ended this way, and every one failed its gate on `No YAML
 * frontmatter block found` — a formatting complaint about the agent's closing prose. The real
 * cause was the budget, and the gate said nothing about it.
 */
/**
 * The name the closing message is kept under when no report was written.
 *
 * Named, not inlined, because three places have to agree: the message that tells a person where to
 * look, the path the gate reads, and the path recorded in `gate.json`.
 */
const FALLBACK_NAME = 'final-message.md';

const rejected = wrote === null ? unparsedReport(worktree) : null;

const truncatedWithNoReport = wrote === null && result.stoppedBy !== null;

if (truncatedWithNoReport) {
  console.error(
    `The run was cut short (${result.stoppedBy}) before it wrote a report, so there is none to ` +
      `gate. The final message is kept as the summary. This is a budget finding, not a report ` +
      `one — raise the limit that stopped it rather than looking at the format.`,
  );
} else if (wrote === null && rejected !== null) {
  // Measured 2026-10-10: this run printed "No report file found" with the session's report sitting
  // at exactly that path, unparseable. A false cause is worse than a vague one — it sends the next
  // person looking for a missing file instead of a malformed one.
  console.error(
    `A report exists at ${rejected.relative} and cannot be read as one — ${rejected.why}. It is ` +
      `left exactly where the session put it and nothing overwrites it; read it for the findings. ` +
      `This run's closing message is gated instead, as ${FALLBACK_NAME}.`,
  );
} else if (wrote === null) {
  console.error(
    `No report file found under artifacts/run/ or reports/ — gating the final message instead, as ` +
      `${FALLBACK_NAME}. A role that writes its report to a file gets that file gated; this one ` +
      `did not.`,
  );
} else {
  console.error(
    `Report found at ${wrote.relative} (${wrote.because}) — gating that, not the reply.`,
  );
}

/**
 * Where the gated text goes — and, more importantly, where it does **not**.
 *
 * The fallback is the agent's closing message, which is not a report, and it used to be written to
 * `<runDir>/report.md` — the path a session writes to. On 2026-10-10 that destroyed a session's
 * own report: seven findings including three majors, replaced by a summary of itself, after which
 * the gate failed the summary for missing frontmatter. **A file that is not a report does not get
 * a report's name**, so the fallback lands beside it instead and the session's file is never
 * touched.
 */
const reportPath =
  outPath !== undefined
    ? resolve(repoRoot, outPath)
    : join(worktree, runDir, wrote === null ? FALLBACK_NAME : 'report.md');
await mkdir(dirname(reportPath), { recursive: true });
/**
 * Never let our summary of a session overwrite the session's own report.
 *
 * `reportBody` is the final chat message whenever `findReport` found nothing that parses, and
 * `reportPath` is the path a session writes to — so a session that wrote a real report without
 * frontmatter had it replaced by a summary of itself, and then failed the gate on the summary's
 * formatting. Measured on 2026-10-10: a run against `webtestingcourse` wrote at 453s, reported
 * seven findings including three majors, and that file is gone.
 */
/**
 * Nothing is written when there is nothing to write.
 *
 * **7 of the 29 reports this harness has kept are 0-byte files.** Every one is a run the budget
 * stopped before it produced either a report or a closing message, and each was written anyway and
 * then copied into `sessions/` as that session's report. An empty file is a claim that a report
 * exists: it survives `findReport`'s existence check, it is indistinguishable from one that was
 * lost, and it is the shape of evidence without being evidence.
 */
if (reportBody.trim() === '') {
  console.error(
    `No report and no closing message, so no file is written — an empty ${FALLBACK_NAME} would ` +
      `read as a report that exists. 7 of the 29 reports kept before this change were 0 bytes.`,
  );
} else {
  await writeFile(reportPath, reportBody, 'utf8');
}
// The run's own transcript is kept beside it either way: when the report came from a
// file, the final message is the summary a person reads first, and losing it to make
// room for the report would throw away the part written for them.
if (wrote !== null && result.text.trim() !== '') {
  await writeFile(join(worktree, runDir, 'summary.md'), result.text, 'utf8');
}
console.error(`Report written to ${reportPath}`);

// The run's own scoreboard, printed where a person will actually see it. Reading the
// severity split, the evidence split and the cost together is what makes a session
// judgeable: findings alone say nothing about what they rest on, and cost alone says
// nothing about what it bought.
const parsedReport = parseReport(reportBody);
if (parsedReport.ok) {
  const findings = parsedReport.report.findings;
  const count = (severity: string): number =>
    findings.filter((finding) => finding.severity === severity).length;
  const defects = count('blocker') + count('major') + count('minor');
  const { direct, inferred, claimed } = parsedReport.report.evidence;
  const row = (label: string, value: string): string => `  ${label.padEnd(24)}${value}`;
  console.error('\nSession summary');
  console.error(row('Blocker', String(count('blocker'))));
  console.error(row('Major', String(count('major'))));
  console.error(row('Minor', String(count('minor'))));
  console.error(row('Defect claims', String(defects)));
  console.error(row('Observations', String(count('observation'))));
  console.error(row('Questions', String(count('question'))));
  console.error(row('Evidence d/i/c', `${direct} / ${inferred} / ${claimed}`));
  console.error(
    row(
      'Cost',
      `$${spent.costUsd.toFixed(4)}` +
        (budget.measuringSpendOnly()
          ? ` (${(spent.costUsd / budget.limits.maxUsd).toFixed(2)}× reference)`
          : '') +
        `, ${spent.turns} turns, ${Math.round(spent.elapsedMs / 1000)}s`,
    ),
  );
}

// Everything changed in the worktree is the run's: nobody else works there.
const changed = await worktreeChanges(worktree);
const plan = planGate({
  truncatedWithNoReport,
  role: name,
  family,
  changed,
  report: reportPath,
  environment: runTarget?.environment ?? null,
  runDir,
  // The subject's stack, when the work landed in a subject: the gate then checks the changed
  // tests with the subject's own runner, where before it reported nothing to check at all.
  ...(subjectConfig?.testStack === undefined ? {} : { testStack: subjectConfig.testStack }),
  // A subject run's worktree is a worktree of the subject, so the gate's own script paths do
  // not exist in it and every script-shaped step failed before it looked at the work. The
  // harness's scripts come from this checkout in that case; when the worktree is this
  // repository, the worktree's own copy is what runs.
  ...(subjectRepo === null ? {} : { harnessRoot: repoRoot }),
  // Only when the subject declares one. Without it the gate can say a test passes and
  // asserts, and nothing about whether it would notice a fault.
  ...(subjectConfig?.mutations === undefined ? {} : { mutations: subjectConfig.mutations }),
  ...(subjectConfig?.entryPoint === undefined ? {} : { entryPoint: subjectConfig.entryPoint }),
});

console.error(`\nPost-run gate — ${changed.length} file(s) changed in the worktree:`);
for (const path of changed) console.error(`    ${path}`);

const record: GateRecord = {
  role: name,
  app: runTarget?.app ?? null,
  environment: runTarget?.environment ?? null,
  report: reportPath,
  changed,
  steps: [],
  problems: plan.problems,
  notRun: plan.notRun,
  evidence: [
    reportPath,
    `${runDir}/results.json`,
    `${runDir}/test-results`,
    'artifacts/results-fault.json',
    'artifacts/fault-check/test-results',
  ],
};

// Steps run in sequence and nothing bounded them, so one that hung blocked every step
// behind it indefinitely — `mutation strength` and `report` were never reached on
// 2026-09-29, not because they were skipped but because nothing after a stuck step can
// run. The agent's wall clock stops before the gate starts, so the gate had no limit of
// any kind.
//
// A duration limit was the first fix and the wrong measure: it asks how long a step took
// when the question is whether anything is still happening. `runWithPatience` watches for
// silence instead, so a long step that is narrating its progress runs as long as it needs
// and a quiet one is named as waiting rather than killed as slow.
for (const problem of plan.problems) console.error(`  ✗ ${problem}`);
for (const step of plan.steps) {
  // A step names its own command only when a subject declared a runner; everything
  // harness-side runs under this process's node, which is what `args` is written for.
  const run = await runWithPatience(step.command ?? process.execPath, step.args, {
    cwd: worktree,
    env: { ...process.env, ...step.env },
    // A declared runner is usually an npm-installed binary, which on Windows is a .cmd
    // shim that CreateProcess cannot start directly. See `needsShell`.
    shell: step.command !== undefined && needsShell(step.command),
  });
  // A passing step used to record nothing, which threw away the only copy of whatever it
  // measured. `mutation strength` passed having scored a suite at 11 of 14 against a
  // baseline's 4, and the number was gone — it had to be produced again by hand, from a
  // step that had just produced it. A check whose value is a verdict loses nothing by
  // passing quietly; a check whose value is a measurement loses all of it.
  record.steps.push({
    name: step.name,
    passed: run.outcome === 'passed',
    output: run.output.slice(-30),
    // What ran and what it returned, so a `passed` claim can be earned rather than judged.
    // `LED-2` names both, and this row is the only place either exists.
    command: [step.command ?? process.execPath, ...step.args].join(' '),
    exitCode: run.code,
  });
  console.error(`  ${describePatience(step.name, run)}`);
  if (run.outcome !== 'passed') {
    for (const line of run.output.slice(-15)) console.error(`      ${line}`);
  }
}
for (const skipped of plan.notRun) console.error(`  · not run: ${skipped}`);

const recordPath = `${runDir}/gate.json`;
await writeFile(join(worktree, recordPath), JSON.stringify(record, null, 2), 'utf8');

// ── Close the run's record, and judge it ──────────────────────────────────────────
//
// Everything written here is something this file already computed. None of it is the agent's
// account of itself, which is `LED-6`: a claim derivable from an artefact is derived by script.
//
// `STOP-1` first, and before the gate row, because the order it records is the only thing here
// that a person did rather than a script measured — and because a record whose stop row sat after
// the gate's would read as though the gate ran and then someone stopped it.
if (result.stop !== null) {
  const refused = await note(runRecord, stopRow(result.stop.order, result.stop.inFlight, runStop));
  if (refused !== null) console.error(`  · the record refused the stop row: ${refused}`);
}
// ── LED-1 to LED-6: the claims this run earned, derived by script ─────────────────
//
// Rows in the record the run already writes, hash-chained and anchored, outside the worktree.
// `src/qe/claims.ts` says why a claim is a row here rather than a second file, and `run-claims.ts`
// says which rows a script can earn — including the one it cannot: a `passed` row for the gate,
// because `GateRecord.steps` records neither the command line nor the exit code.
//
// The author block on every row carries the context manifest hash, which is `CTX-3`.
{
  const hashOf = async (relative: string): Promise<{ sha256: string; text: string } | null> => {
    try {
      const text = await readFile(join(worktree, relative), 'utf8');
      return { sha256: sha256(text), text };
    } catch {
      // Absent is a real outcome, not an error: a run killed early wrote no gate file, and
      // `derivedClaims` emits no row rather than a row with a zero in it.
      return null;
    }
  };
  const gateArtefact = await hashOf(recordPath);
  const ledgerArtefact = await hashOf(`${runDir}/tool-use.jsonl`);
  const facts = {
    author: {
      runId: `${roleName}-${stamp}`,
      role: roleName,
      modelId: chosen.id,
      contextManifestHash: contextHash,
    },
    invocation: ['npm run role --', ...process.argv.slice(2)].join(' '),
    gateFile: gateArtefact === null ? null : { path: recordPath, sha256: gateArtefact.sha256 },
    gate:
      gateArtefact === null
        ? null
        : {
            passed: gatePassed(record),
            steps: record.steps.length,
            failed: record.steps.filter((step) => !step.passed).length,
            problems: record.problems.length,
            notRun: record.notRun.length,
          },
    toolLedger:
      ledgerArtefact === null
        ? null
        : {
            path: `${runDir}/tool-use.jsonl`,
            sha256: ledgerArtefact.sha256,
            calls: ledgerArtefact.text.split('\n').filter((line) => line.trim() !== '').length,
          },
    gateSteps: record.steps.map((step) => ({
      name: step.name,
      passed: step.passed,
      command: step.command,
      exitCode: step.exitCode,
    })),
    changedPaths: changed,
    spentUsd: spent.costUsd,
    durationSeconds: Math.round(spent.elapsedMs / 1000),
  };

  const { claims, refused } = derivedClaims(facts);
  for (const claim of claims) {
    const problem = await note(runRecord, asRow(claim));
    if (problem !== null) console.error(`  · the record refused a claim row: ${problem}`);
  }
  for (const gap of refused) console.error(`  · no claim row for ${gap}`);

  const shortfall = gateShortfall(facts);
  if (shortfall !== null) console.error(`  · ${shortfall}`);

  // `CTX-3`, checked rather than assumed: a row carrying a hash that resolves to no manifest is
  // as unrecoverable as a row carrying none, and reads better.
  const dangling = unresolvedContexts(claims, new Set([contextHash]));
  if (dangling.length > 0) {
    console.error(
      `  · ${dangling.length} claim row(s) name a context manifest that is not the one this run wrote: ` +
        dangling.map((row) => `${row.id}@${row.hash.slice(0, 8)}`).join(', '),
    );
  }

  /**
   * `LED-5`, reported and not enforced — and the reason is the one the requirement join gives
   * for staying a report.
   *
   * No role's prompt asks for a deviation row, so gating on one today would fail every run that
   * produced work, for a thing nothing was told to do. A refusal that names what you must write
   * to silence it is a form. What closes this is the agent-facing half: the shared output
   * contract telling a role to declare its latitude or declare none, and then this is a gate step.
   */
  const latitude = deviationCheck(claims, changed, false);
  console.error(
    `  · LED-5 ${latitude.verdict}: ${latitude.because}` +
      (latitude.verdict === 'FAIL'
        ? ' — reported, not gated: no role prompt asks for this row yet. The observed-instruction ' +
          'rows above, at kind `deviation`, are a different thing: they record what arrived in a ' +
          'tool result, not what latitude the run took'
        : ''),
  );
  console.error(`Claims: ${claims.length} row(s)`);
  for (const line of renderClaims(claims)) console.error(`    ${line}`);

  /**
   * `LAD-1`, `LAD-2` and `LAD-3`, over the claims and the steps this run actually produced.
   *
   * Derived, not authored: `LAD-5` asks that an undisputed instrument fault leave a trace nobody
   * has to remember to write, and this is it. A gate step that ran at no declared layer, and any
   * attempt by a higher layer to pass what a script failed, are both computed from what is already
   * on disk.
   *
   * Reported rather than gated, for now and for the same reason `LED-5` is: no run can yet produce
   * a claim above `L1`, so the rule that matters most here — `LAD-3` — has nothing to fire on, and
   * a gate step that fires on nothing is a form. It becomes a gate step when the first L2 verifier
   * exists, which is `LOC-1` in step 6.
   */
  const ladder = reportLadder(
    claims,
    record.steps.map((step) => step.name),
  );
  for (const line of ladder.lines) console.error(line);
  for (const fault of ladder.faults) {
    const problem = await note(runRecord, { kind: 'ladder-fault', ...fault });
    if (problem !== null) console.error(`  · the record refused a ladder row: ${problem}`);
  }
}

for (const [kind, payload] of [
  [
    'gate',
    {
      passed: gatePassed(record),
      stoppedBy: result.stoppedBy,
      // Step names and outcomes, not their output: a record is an index of what was decided,
      // and the gate file beside it holds the evidence each step rests on.
      steps: record.steps.map((step) => ({ name: step.name, passed: step.passed })),
      problems: record.problems,
      notRun: record.notRun,
    },
  ],
  ['changed', { paths: changed }],
] as const) {
  const refused = await note(runRecord, { kind, ...payload });
  if (refused !== null) console.error(`  · the record refused a ${kind} row: ${refused}`);
}
const unclosed = await closeRecord(runRecord);
if (unclosed !== null) console.error(`  · the record would not close: ${unclosed}`);

// Read back from disk, not from anything held in memory: the question is whether the file a
// person would later read is sound, not whether the writer believes it is.
const recordJudged = await judgeRecord(runRecord, changed);
console.error(
  recordJudged.verdict === 'PASS'
    ? `
Record ${runRecord} — ${recordJudged.rows} row(s), closed and verified.`
    : `
Record ${runRecord} — FAIL: ${recordJudged.because}`,
);

// `AUD-2`: disabling, redirecting or truncating the record fails the run. A run whose own
// record does not hold up has not earned a pass, whatever its gate says — the gate's verdict is
// itself a claim about artefacts this record is supposed to account for.
const passed = gatePassed(record) && result.stoppedBy === null && recordJudged.verdict === 'PASS';

// ── Carry the evidence out of the worktree ────────────────────────────────────────
// Everything above was written inside the worktree — the thing a person is told to
// delete once they have taken what they want. Harvest first, then tell them it is
// safe to remove, and on a failure keep the worktree as well.
const harvest = await harvestSession({
  repoRoot,
  worktree,
  runDir,
  app: runTarget?.app ?? null,
  role: name,
  stamp,
});
console.error(`\nSession kept in ${harvest.home} — ${harvest.copied.length} item(s).`);
for (const gap of harvest.missing) console.error(`  · not kept: ${gap}`);
await noteInIndex(
  repoRoot,
  indexLine({
    stamp,
    role: name,
    app: runTarget?.app ?? null,
    environment: runTarget?.environment ?? null,
    defects: parsedReport.ok
      ? parsedReport.report.findings.filter((finding) =>
          ['blocker', 'major', 'minor'].includes(finding.severity),
        ).length
      : null,
    // `VER-3`: a run a person stopped did not fail its gate, and the index said it had. The
    // aggregate below names which of the three decided it, so a reader is not left guessing
    // whether `FAIL` means the steps went red or the run never reached them.
    gate: aggregate([
      { name: 'the gate steps', verdict: gatePassed(record) ? 'PASS' : 'FAIL' },
      {
        name: 'the run itself',
        verdict:
          result.stoppedBy === null
            ? 'PASS'
            : ((): Verdict => verdictOf({ ran: 'not-started', because: result.stoppedBy! }))(),
      },
      { name: "the run's own record", verdict: recordJudged.verdict },
    ]).verdict,
    costUsd: spent.costUsd,
    home: harvest.home,
  }),
);
if (passed) {
  console.error(
    `\nGate: PASS — the run's work is uncommitted in ${worktree}. Nothing has been committed or merged.\n` +
      `  Review it:   git -C "${worktree}" status  and  git -C "${worktree}" diff\n` +
      `  Bring it in yourself when it is right. git refuses a plain \`git worktree remove\` while that work is\n` +
      `  still there, which protects it; once it is in, discard the rest: git worktree remove --force "${worktree}"`,
  );
} else {
  console.error(
    `\nGate: FAIL — stopped, recorded in ${join(worktree, recordPath)}. Nothing retries, nothing is overridden, and the worktree is kept as evidence.`,
  );
  const next = investigationCommand(record, recordPath, worktree);
  if (next !== null) {
    console.error(
      'A failure is a finding. Prove its cause before anything runs again — you start it:',
    );
    console.error(`  ${next}`);
  }
}
process.exit(passed ? 0 : 1);
