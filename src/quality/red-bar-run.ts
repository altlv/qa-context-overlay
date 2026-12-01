/**
 * Run the added tests against a tree that does not have this batch's changes.
 *
 * A detached worktree at `HEAD` is the tree as it was before the batch. Copying only the added
 * test files into it and running them answers the one question `src/quality/tdd-gate.ts` asks: can
 * each added test fail without the implementation?
 *
 * **Why a worktree and not the working tree.** The alternative is stashing the source changes,
 * running, and restoring — which manipulates a tree that may be half-staged at commit time, and
 * loses work if the process is killed between the two halves. A separate worktree touches nothing
 * the author has.
 *
 * **Cost, measured 2026-11-30 before this was written:** 594ms to create the worktree and link the
 * runner, 2.6s to run one unit test file. 3.2s in total, which is what a commit-time check can
 * afford.
 *
 * **Two honest limits.**
 *
 * A worktree has no `node_modules` of its own, so the repository's is linked in — a junction on
 * Windows, a directory symlink elsewhere, both from one `symlinkSync` call. If that link cannot be
 * made the probe reports `not-run` rather than guessing.
 *
 * And a test file that imports a *new test helper* rather than new source will be read as red
 * because the helper is absent, which is red for a reason other than the implementation. That is
 * over-generous in the direction of passing, and it is the known soft edge of this check.
 */

import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { NODE_MODULES_DIR, PLAYWRIGHT_CLI } from '../tool-paths.js';
import {
  combineReadings,
  interpretProbe,
  missingLocalImports,
  type FileReading,
  type ProbeReading,
} from './red-bar.js';

function quietly(command: string, args: readonly string[]): void {
  try {
    execFileSync(command, [...args], { stdio: 'ignore', windowsHide: true });
  } catch {
    // Cleanup is best-effort: a worktree left behind is noise, not a correctness problem, and
    // throwing here would mask the reading the caller came for.
  }
}

/**
 * @param addedTests repo-relative paths of the test files this batch adds.
 * @returns what running them without the batch's changes showed.
 */
export function probeWithoutChange(addedTests: readonly string[]): ProbeReading {
  if (addedTests.length === 0) {
    return { outcome: 'not-run', how: 'there are no added tests to probe' };
  }

  const probe = join(tmpdir(), `red-bar-${process.pid}-${Date.now()}`);
  try {
    execFileSync('git', ['worktree', 'add', '--detach', probe, 'HEAD'], {
      stdio: 'ignore',
      windowsHide: true,
    });
  } catch {
    return { outcome: 'not-run', how: 'a worktree at HEAD could not be created' };
  }

  try {
    try {
      // 'junction' is honoured on Windows, where a symlink would need elevation, and ignored
      // elsewhere.
      symlinkSync(NODE_MODULES_DIR, join(probe, 'node_modules'), 'junction');
    } catch {
      return { outcome: 'not-run', how: 'the test runner could not be linked into the worktree' };
    }

    // Each added test is read on its own. Running them together yields one exit code, and a
    // single failure in it would stand in for every file — the hole that let two of this batch's
    // five test files go unprobed on 2026-12-01.
    const readings: FileReading[] = [];
    for (const testPath of addedTests) {
      if (!existsSync(testPath)) continue;

      // Settled before any run: a test whose subject is absent cannot load, and that is the
      // strongest red bar there is.
      const missing = missingLocalImports(testPath, readFileSync(testPath, 'utf8'), (path) =>
        existsSync(join(probe, path)),
      );
      if (missing.length > 0) {
        readings.push({
          path: testPath,
          reading: {
            outcome: 'red',
            how: `cannot load without the change: it needs ${missing.join(', ')}`,
          },
        });
        continue;
      }

      mkdirSync(join(probe, dirname(testPath)), { recursive: true });
      copyFileSync(testPath, join(probe, testPath));
      const run = spawnSync(process.execPath, [PLAYWRIGHT_CLI, 'test', testPath], {
        cwd: probe,
        encoding: 'utf8',
        windowsHide: true,
      });
      readings.push({
        path: testPath,
        reading:
          run.error === undefined
            ? interpretProbe(run.status, `${run.stdout ?? ''}${run.stderr ?? ''}`)
            : { outcome: 'not-run', how: `the runner could not start: ${run.error.message}` },
      });
    }

    return combineReadings(readings);
  } finally {
    quietly('git', ['worktree', 'remove', '--force', probe]);
    try {
      rmSync(probe, { recursive: true, force: true });
    } catch {
      // Already gone, or held open by a virus scanner. `git worktree prune` tidies the rest.
    }
    quietly('git', ['worktree', 'prune']);
  }
}
