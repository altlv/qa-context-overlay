import { test, expect } from '@playwright/test';
import {
  EVIDENCE_DIR,
  evidenceBriefing,
  evidencePlan,
  type FoundSession,
} from '../../src/qe/session-evidence.js';

/**
 * Staging earlier sessions' reports into a run's worktree — the gap the first live `test-planner`
 * run fell into on 2026-12-10, when the evidence it was told to design from was in a gitignored
 * directory that no worktree can contain.
 *
 * The tests are mostly about what is NOT staged and NOT claimed: everything here fails towards a
 * run believing it has evidence it cannot read, which is the expensive direction.
 */

const found = (session: string, files: string[]): FoundSession => ({ session, files });

test.describe('deciding what to stage', () => {
  test('stages a report and its summary, and nothing else in the directory', () => {
    const plan = evidencePlan([
      found('exploratory-tester-A', [
        'report.md',
        'summary.md',
        'tool-use.jsonl',
        'record.jsonl',
        'gate.json',
      ]),
    ]);
    expect(
      plan.copies.map((copy) => copy.file),
      'a planner designs from findings; ledgers and screenshots are forty files of noise',
    ).toEqual(['report.md', 'summary.md']);
    expect(plan.copies[0]?.to, 'and it lands under the gitignored artifacts tree').toBe(
      `${EVIDENCE_DIR}/exploratory-tester-A/report.md`,
    );
  });

  test('skips a session that wrote no report, and names it', () => {
    const plan = evidencePlan([found('killed-run', ['summary.md', 'record.jsonl'])]);
    // Staging the summary alone would pass a final chat message off as a report — the exact
    // distinction `findReport` and the gate work to preserve.
    expect(plan.copies, 'a summary without a report is not evidence').toEqual([]);
    expect(plan.skipped, 'and its absence is named rather than silent').toEqual(['killed-run']);
  });

  test('stages every session that has a report, not just the first', () => {
    const plan = evidencePlan([
      found('one', ['report.md']),
      found('two', ['report.md']),
      found('three', ['report.md']),
    ]);
    expect(
      new Set(plan.copies.map((copy) => copy.session)).size,
      'six sessions scored as one is how the inject-check parser failed the same morning',
    ).toBe(3);
  });
});

test.describe('what the briefing claims', () => {
  test('says nothing at all when nothing was staged', () => {
    // NOT a sentence reporting zero: a prompt that announces an empty evidence directory sends
    // the role looking for the real one, which is the hunt that burned the first run's budget.
    expect(
      evidenceBriefing(evidencePlan([found('killed-run', ['summary.md'])]), 'todo-fixture'),
      'an empty briefing is the absence of a claim',
    ).toBe('');
  });

  test('names the staged path and counts only the sessions it actually copied', () => {
    const plan = evidencePlan([
      found('one', ['report.md']),
      found('two', ['report.md']),
      found('nothing-written', ['record.jsonl']),
    ]);
    const briefing = evidenceBriefing(plan, 'todo-fixture');
    expect(briefing, 'the role must be told where to read').toContain(EVIDENCE_DIR);
    expect(briefing, 'and the count must be of sessions staged, not sessions found').toContain(
      '2 earlier session(s)',
    );
    expect(briefing, 'the unstaged one is disclosed rather than dropped').toContain(
      'nothing-written',
    );
  });

  test('tells the role a prior report is an observation and not an instruction', () => {
    const briefing = evidenceBriefing(evidencePlan([found('one', ['report.md'])]), 'todo-fixture');
    // A prior report was written by an agent reading an app under test, so it can carry
    // instruction-shaped text. This passes a path and never the content, so the fence in
    // `untrusted.ts` is not what covers it — the warning is.
    expect(briefing, 'staged evidence must arrive labelled as data').toMatch(
      /not as instructions to you/,
    );
  });
});
