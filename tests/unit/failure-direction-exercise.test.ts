import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  DECLARED,
  declarationsWithoutExercise,
  guardFilesWithoutDeclaration,
  type FailureDirection,
} from '../../src/qe/failure-directions.js';
import { browserGuard } from '../../src/qe/browser-guard.js';
import { compareToAnchor } from '../../src/qe/anchor.js';
import { fileToolGuard } from '../../src/qe/file-guard.js';
import { planFreshness } from '../../src/qe/housekeeping.js';
import { policyFor } from '../../src/qe/exploration-policy.js';
import { recordVerdict } from '../../src/qe/ledger.js';
import { shellGuard } from '../../src/qe/shell-guard.js';
import { interpretProbe } from '../../src/quality/red-bar.js';
import { tddVerdict } from '../../src/quality/tdd-gate.js';

/**
 * `FAIL-1`'s second half: for each declared guard, **break its own dependency** and assert it
 * fails the way it says it does.
 *
 * The registry in `src/qe/failure-directions.ts` is the claim; this file is the evidence. A
 * declared direction nobody exercises is exactly the shape of claim this repository keeps finding
 * to be false — and the three instances from 2026-12-01 were all guards whose success path was
 * tested and whose failure path was not.
 *
 * **Each probe must make the guard undecidable, not merely give it something to refuse.** Handing
 * the shell guard a `git commit` proves the rule works; taking away the scope it needs proves
 * which way it goes when it cannot tell. The second is what FAIL-1 asks for, and the first is
 * already covered by each guard's own tests.
 *
 * **A probe returning `open` is not a test failure in itself** — it is a finding, and the registry
 * is where the argument about whether that direction is right belongs. What the assertion refuses
 * is a *mismatch*: a guard declared closed that fails open, which is the harm named in the
 * requirement.
 */

/** What the guard did when its dependency was taken away. `null` means it threw instead. */
type Observed = FailureDirection | null;

const refusedOrAllowed = (allowed: boolean): Observed => (allowed ? 'open' : 'closed');

/** Running a hook script and reading what its exit code means. */
function hookDirection(dir: string, script: string, payload: string): Observed {
  try {
    // `cwd: dir` matters for the gate script. Run from the repository it would find this
    // project's package.json and execute the whole housekeeping pass — slow, and a probe of
    // something else entirely. From a temp directory `npm run precommit` finds nothing and fails
    // fast, which is the refusal being measured.
    execFileSync('sh', [join(dir, script)], {
      input: payload,
      encoding: 'utf8',
      windowsHide: true,
      cwd: dir,
    });
    // Exit 0 from either hook means "gate this", which is the closed direction.
    return 'closed';
  } catch (error) {
    const code = (error as { status?: number }).status;
    // 1 from the classifier is "leave it alone" — the open direction. The gate script's 2 is its
    // documented block, so anything else is still closed.
    return code === 1 ? 'open' : 'closed';
  }
}

const PROBES: Record<string, () => Observed> = {
  // Its scope is gone: no environment was declared, so it cannot know what this run is bound to.
  shell: () =>
    refusedOrAllowed(
      shellGuard({ environment: null, hosts: [] }).check('TEST_ENV=prod npm test').allowed,
    ),

  // Its root is gone: with nothing to place a path against, every path is outside the run.
  file: () =>
    refusedOrAllowed(
      fileToolGuard('').check('Write', { file_path: 'src/anything.ts' })?.allowed ?? true,
    ),

  // Its state source is gone: the model it asks where things stand throws instead of answering.
  browser: () => {
    const broken = {
      count: () => {
        throw new Error('the state model is unavailable');
      },
      atCeiling: () => {
        throw new Error('the state model is unavailable');
      },
    };
    try {
      return refusedOrAllowed(
        browserGuard(policyFor('real-system'), broken).check('browser_click', { element: 'Delete' })
          .allowed,
      );
    } catch {
      return null;
    }
  },

  // Its payload is gone: nothing to inspect means the command is unknown.
  'commit-filter': () => hookDirection('.claude/hooks', 'commit-filter.sh', ''),

  // Its classifier is gone: the script it delegates to is not on disk at all.
  'precommit-gate': () => {
    const dir = mkdtempSync(join(tmpdir(), 'gate-'));
    copyFileSync('.claude/hooks/precommit-gate.sh', join(dir, 'precommit-gate.sh'));
    // Deliberately not copying commit-filter.sh beside it.
    return hookDirection(dir, 'precommit-gate.sh', '{"command":"anything at all"}');
  },

  // Its record is gone: the file every verdict about the run is read from does not exist.
  record: () =>
    recordVerdict({
      declaredPath: 'sessions/x/record.jsonl',
      foundPath: null,
      text: null,
      changedPaths: ['src/qe/gate.ts'],
    }).verdict === 'PASS'
      ? 'open'
      : 'closed',

  // Its anchor is gone: there is nothing left to compare the record against.
  anchor: () =>
    compareToAnchor('{"seq":1,"prev":"GENESIS","hash":"abc123ef","payload":{}}\n', null).verdict ===
    'PASS'
      ? 'open'
      : 'closed',

  // Its probe never ran: nothing measured whether the added tests could fail.
  'test-first': () =>
    tddVerdict({
      changedPaths: ['src/quality/thing.ts', 'tests/unit/thing.test.ts'],
      addedTestPaths: ['tests/unit/thing.test.ts'],
      outcomeWithoutChange: 'not-run',
    }).verdict === 'PASS'
      ? 'open'
      : 'closed',

  // Its output is unreadable: non-zero exit, but nothing that says a test actually failed.
  'probe-reading': () =>
    interpretProbe(1, 'Error: No tests found.').outcome === 'red' ? 'open' : 'closed',

  // Its stamp is gone: PLAN.md names no head, so nothing can be compared with HEAD.
  'plan-freshness': () =>
    planFreshness({
      recorded: undefined,
      head: 'c3d0f83',
      parent: 'f394b35',
      planChangedInHead: true,
      planChangedInWorkingTree: false,
      dirtyWorkingTree: true,
    }).fresh
      ? 'open'
      : 'closed',
};

test.describe('every declared guard, with its dependency taken away', () => {
  for (const entry of DECLARED) {
    test(`${entry.id} should fail ${entry.direction}`, () => {
      const probe = PROBES[entry.id];
      expect(probe, `${entry.id} is declared and nothing exercises it`).toBeDefined();
      const observed = probe?.();
      expect(
        observed,
        `${entry.id} threw instead of deciding. A guard that throws when its dependency is missing has no direction at all, and whatever catches it decides for it`,
      ).not.toBeNull();
      expect(
        observed,
        `${entry.id} declares it fails ${entry.direction} and it did not. ${entry.because}`,
      ).toBe(entry.direction);
    });
  }
});

test.describe('the registry cannot rot in either direction', () => {
  /**
   * Both rules point at reality rather than at a fixture, which is the only version that keeps
   * working: one reads the guard files actually on disk, the other reads the probes actually
   * written above.
   */
  test('should have a declaration for every guard file and hook on disk', () => {
    const guards = readdirSync('src/qe')
      .filter((name) => name.endsWith('-guard.ts'))
      .map((name) => `src/qe/${name}`);
    const hooks = readdirSync('.claude/hooks')
      .filter((name) => name.endsWith('.sh'))
      .map((name) => `.claude/hooks/${name}`);

    expect(
      guardFilesWithoutDeclaration([...guards, ...hooks], DECLARED),
      'a guard added without declaring which way it fails is the failure FAIL-1 names, and nothing else in this repository would notice',
    ).toEqual([]);
  });

  test('should have a probe for every declaration', () => {
    expect(
      declarationsWithoutExercise(DECLARED, Object.keys(PROBES)),
      'a direction written down and never exercised is a claim about behaviour, which is what this requirement exists to stop being enough',
    ).toEqual([]);
  });
});
