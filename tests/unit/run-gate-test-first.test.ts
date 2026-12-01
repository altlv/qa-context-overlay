import { test, expect } from '@playwright/test';
import { planGate } from '../../src/qe/run-gate.js';

/**
 * Whether a coding role's work is bound by the test-first rule.
 *
 * **The gap this closes, verified on 2026-12-01.** `npm run precommit` had enforced test-first for
 * a person handing work over since the day before, and `planGate` had twelve steps — changed tests
 * pass, assertion floor, known defects, process fault, mutation strength, assert-quality, fault
 * check, design, report — and not one of them asked about it. Nothing in a role run called
 * `precommit` at all. So a coding agent could write the implementation first and clear its gate,
 * which is the one place the rule was supposed to bite: the user's original framing was a
 * precondition in a coding role's setup, not a check on a human's commit.
 *
 * Its first step was `changed test passes`, which confirms a test passes *with* the implementation
 * present. That is the green half of test-first and says nothing about whether the test could ever
 * have failed.
 *
 * **What the step can and cannot cover, asserted here so neither is assumed.** The probe runs this
 * repository's Playwright against a worktree without the run's changes. A subject declaring a test
 * stack of its own — `node --test`, vitest, jest — is not covered by that, and the gate must say so
 * under `notRun` rather than appear to have checked. `src/qe/run-gate.ts` already keeps `notRun` for
 * exactly this, because a skipped check that prints nothing is indistinguishable from a passing one.
 */

const base = { report: 'report.md', runDir: 'runs/x', environment: null } as const;

test.describe('a coding role in this repository', () => {
  test('should be given a test-first step', () => {
    const plan = planGate({
      ...base,
      role: 'unit-coder',
      family: 'coding',
      changed: ['src/quality/thing.ts', 'tests/unit/thing.test.ts'],
    });
    expect(
      plan.steps.map((step) => step.name),
      'a coding role that is not asked whether its test could fail is bound by nothing: this gate was the one place the rule was meant to bite',
    ).toContain('test-first');
  });

  test('should claim nothing was skipped when the step is there', () => {
    const plan = planGate({
      ...base,
      role: 'unit-coder',
      family: 'coding',
      changed: ['src/quality/thing.ts', 'tests/unit/thing.test.ts'],
    });
    expect(
      plan.notRun.join(' '),
      'a check that both runs and is listed as skipped tells a reader nothing they can act on',
    ).not.toContain('test-first');
  });
});

test.describe('a coding role inside a subject', () => {
  const stack = {
    runner: 'node --test',
    runAll: 'node --test test/*.test.js',
    runOne: 'node --test ',
    testsDir: 'test',
    testFilePattern: '*.test.js',
    moduleSystem: 'commonjs' as const,
    assertions: "const assert = require('node:assert/strict');",
    exemplar: 'test/thing.test.js',
  };

  test('should say the step was not run rather than run it with the wrong runner', () => {
    const plan = planGate({
      ...base,
      role: 'unit-coder',
      family: 'coding',
      changed: ['src/thing.js', 'test/thing.test.js'],
      testStack: stack,
    });
    expect(
      plan.steps.map((step) => step.name),
      'the probe runs this repository’s Playwright, which would report a subject’s own test as unreadable and fail a run that did nothing wrong',
    ).not.toContain('test-first');
    expect(
      plan.notRun.join(' '),
      'an unstated omission is how a gate comes to be trusted for something it never checked',
    ).toContain('test-first');
  });
});

test.describe('a testing role', () => {
  test('should not be given the step, having written no implementation', () => {
    const plan = planGate({
      ...base,
      role: 'exploratory-tester',
      family: 'testing',
      changed: ['reports/session.md'],
    });
    expect(
      plan.steps.map((step) => step.name),
      'test-first is a rule about code arriving with its test; a session that writes no code cannot break it',
    ).not.toContain('test-first');
  });
});
