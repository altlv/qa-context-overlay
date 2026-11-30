import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { TSX_CLI } from '../../src/tool-paths.js';

/**
 * `npm run verify` — the smoke set plus the tests that speak for what changed.
 *
 * **Why this command exists.** Twice in one session a suite was reported green while it was red:
 * its output was piped to `tail`, and the exit code that came back belonged to the pipe. Nothing
 * lied — the reading was wrong, and a verification whose result can only be recovered from an exit
 * code will eventually be read wrong again. So this one states its verdict in words, names what it
 * did not run, and is checked here through `--dry-run` so the selection can be inspected without
 * running two suites inside a test.
 */

function verify(...args: string[]): { code: number; stdout: string } {
  try {
    return {
      code: 0,
      stdout: execFileSync(process.execPath, [TSX_CLI, 'src/cli/verify.ts', ...args], {
        encoding: 'utf8',
        windowsHide: true,
      }),
    };
  } catch (error) {
    const failure = error as { status?: number; stdout?: string };
    return { code: failure.status ?? 1, stdout: failure.stdout ?? '' };
  }
}

test.describe('the verification set', () => {
  test('should say what it would run without running it', () => {
    const result = verify('--dry-run');

    expect(result.code, 'listing a plan is not a failure').toBe(0);
    expect(
      result.stdout,
      'the smoke half must be named, or a reader cannot tell what breadth they got',
    ).toContain('unit');
    expect(result.stdout, 'and it must say it ran nothing').toContain('--dry-run');
  });

  test('should name what it does not cover, not only what it does', () => {
    const result = verify('--dry-run');

    expect(
      result.stdout.toLowerCase(),
      'a scoped set that never states its own limit is read as a full one, which is the failure mutation-scope.ts was built for',
    ).toContain('not run');
  });

  test('should print a verdict in words rather than only an exit code', () => {
    const result = verify('--dry-run');

    expect(
      result.stdout,
      'the whole reason this command exists is that an exit code was misread twice in one day',
    ).toMatch(/VERIFY: (PASS|FAIL|COULD NOT CHECK)/);
  });
});
