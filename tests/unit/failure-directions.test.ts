import { test, expect } from '@playwright/test';
import {
  DECLARED,
  declarationsWithoutExercise,
  guardFilesWithoutDeclaration,
  type GuardDeclaration,
} from '../../src/qe/failure-directions.js';

/**
 * `FAIL-1` — every guard and check declares which way it fails, and a test exercises the failure
 * rather than the success.
 *
 * **What it prevents, and what it has already cost here.** A guard believed to fail closed that
 * fails open. The register names two instances in shape; 2026-12-01 produced three more in one
 * session, none caught by any test:
 *
 * - the test-first probe read import-shaped text inside a string as a real import and declared a
 *   red bar for modules that will never exist
 * - the same probe returned at the first file whose subject was absent, leaving two of five added
 *   tests unprobed, so one file's red bar passed the whole batch
 * - the first pre-commit gate extracted its command with a `python` that may not exist and fell
 *   through to "allow" whenever it was missing — fully configured, never once run
 *
 * Every one failed in the direction of *passing*. None was a guard nobody had thought about; each
 * was a guard whose direction nobody had written down or exercised.
 *
 * **Why a registry needs two completeness rules rather than one.** A list of declarations rots in
 * two independent ways. A new guard can be added without declaring (`guardFilesWithoutDeclaration`
 * catches that), and a declaration can sit there with nothing exercising it
 * (`declarationsWithoutExercise` catches that). Either alone leaves the registry readable and
 * untrue, which is worse than no registry — `PLAN.md` opens on precisely that failure.
 *
 * **The stated limit.** Only files ending `-guard.ts` under `src/`, and the hook scripts, are
 * detected mechanically.
 * The verdict-shaped checks — `tddVerdict`, `recordVerdict`, `compareToAnchor`, `interpretProbe`,
 * `planFreshness` — are declared by hand, because nothing distinguishes a function returning a
 * verdict from one returning a string. So a new check of that shape can still be added without
 * declaring a direction. That gap is real and written down rather than papered over.
 */

const declaration = (over: Partial<GuardDeclaration> = {}): GuardDeclaration => ({
  id: 'example',
  module: 'src/qe/example-guard.ts',
  guards: 'an example',
  direction: 'closed',
  dependency: 'its input',
  because: 'refusing is cheaper than being wrong',
  ...over,
});

test.describe('a guard that never declared a direction', () => {
  test('should be named when a guard file has no declaration', () => {
    expect(
      guardFilesWithoutDeclaration(['src/qe/new-guard.ts'], [declaration()]),
      'a guard added without declaring its direction is the whole failure this requirement is about, and nothing else would notice',
    ).toEqual(['src/qe/new-guard.ts']);
  });

  test('should name nothing when every guard file is declared', () => {
    expect(
      guardFilesWithoutDeclaration(
        ['src/qe/example-guard.ts'],
        [declaration({ module: 'src/qe/example-guard.ts' })],
      ),
    ).toEqual([]);
  });

  test('should compare paths regardless of separator, since this repo runs on Windows', () => {
    expect(
      guardFilesWithoutDeclaration(
        ['src\\qe\\example-guard.ts'],
        [declaration({ module: 'src/qe/example-guard.ts' })],
      ),
      'a check that reports every guard as undeclared on one platform is a check nobody will keep',
    ).toEqual([]);
  });
});

test.describe('a declaration nothing exercises', () => {
  test('should be named when no test claims to exercise it', () => {
    expect(
      declarationsWithoutExercise([declaration({ id: 'shell' })], ['file']),
      'a declared direction nobody exercises is a claim about behaviour, and this repository has learned what an unexercised claim is worth',
    ).toEqual(['shell']);
  });

  test('should name nothing when every declaration is exercised', () => {
    expect(declarationsWithoutExercise([declaration({ id: 'shell' })], ['shell', 'file'])).toEqual(
      [],
    );
  });
});

test.describe('the registry as it stands', () => {
  test('should declare a direction, a dependency and a reason for every entry', () => {
    for (const entry of DECLARED) {
      expect(['closed', 'open'], `${entry.id} declares an unknown direction`).toContain(
        entry.direction,
      );
      expect(
        entry.dependency.trim().length,
        `${entry.id} names no dependency, so no test can know what to break`,
      ).toBeGreaterThan(0);
      expect(
        entry.because.trim().length,
        `${entry.id} gives no reason, and a direction without one cannot be argued with`,
      ).toBeGreaterThan(0);
    }
  });

  test('should give every entry a unique id, since the id is how a test claims it', () => {
    const ids = DECLARED.map((entry) => entry.id);
    expect(
      new Set(ids).size,
      'two entries sharing an id means one of them is exercised by nothing while appearing to be',
    ).toBe(ids.length);
  });
});
