import { test, expect } from '@playwright/test';
import { DESIGN } from '../../src/qe/run-gate.js';
import { testPlanner } from '../../src/agents/roles/test-planner.js';

/**
 * The path `test-planner` is told to write, held against the pattern its gate matches.
 *
 * On 2026-12-10 those were two unrelated strings: the shared output contract named
 * `artifacts/run/report.md`, the gate required `apps/<app>/designs/*.md`, and no role prompt
 * anywhere mentioned `designs/`. The first live run of the role failed for a path it had never
 * been given, and no test could have caught it because nothing read both.
 *
 * So this reads both. It does not assert that the prompt contains a string — that would re-assert
 * the instruction rather than check it. It extracts the path the prompt instructs, fills in the
 * placeholders, and asks the gate's own pattern whether that file would be found.
 */
test.describe('the design path the planner is told', () => {
  const concrete = (template: string): string =>
    template.replace('<app>', 'todo-fixture').replace('<feature>', 'adding-a-todo');

  test('is a path the gate would actually match', () => {
    const instructed = testPlanner.prompt.match(/apps\/<app>\/[a-z-]+\/<feature>\.md/);
    expect(instructed, 'the prompt must instruct a concrete design path').not.toBeNull();
    expect(
      DESIGN.test(concrete(instructed?.[0] ?? '')),
      `the path the role is told (${instructed?.[0]}) must satisfy the pattern the gate requires (${DESIGN.source})`,
    ).toBe(true);
  });

  test('is not the run report path, which the gate checks separately', () => {
    // Both are required and they are different checks; a role told only one of them fails the
    // other. The prompt has to name both, so assert the report path is still there too.
    expect(testPlanner.prompt, 'the run report path must also be named').toContain(
      'artifacts/run/report.md',
    );
  });

  test('allows enough turns for the method the prompt mandates', () => {
    // The first live run STOPPED at 20 turns in 109s with no design written, having spent them on
    // five skill loads and an evidence hunt. This is a floor, not a target: the spend cap and the
    // wall clock still bound the run.
    expect(
      testPlanner.maxTurns ?? 0,
      'a role whose own prompt mandates five skill loads before it thinks cannot run in 20 turns',
    ).toBeGreaterThan(40);
  });
});
