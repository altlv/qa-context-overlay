import { test, expect } from '@playwright/test';
import { anchorLine, compareToAnchor } from '../../src/qe/anchor.js';
import { nextRow, closeChain, serialise } from '../../src/qe/ledger.js';

/**
 * `AUD-1`'s missing half: a record its own producer cannot silently rewrite.
 *
 * **What the hash chain does and does not buy, measured by reading the code on 2026-12-01.**
 * `src/qe/ledger.ts` writes an append-only chain and `verifyChain` names the row where linking
 * stops, with sixteen tests and five mutations. It catches a careless edit. It catches nothing from
 * an actor who can recompute every hash — and the actor here is the run itself: the record sits at
 * `<repoRoot>/sessions/<app>/<run>/record.jsonl`, the agent's file tools are confined to its
 * worktree, but `src/qe/shell-guard.ts` refuses only git writes, nested runs, `.env` reads,
 * environment reassignment and unapproved hosts. A shell can still write outside the worktree. So
 * a forged record that re-chains cleanly verifies, which is the requirement's own phrasing:
 * nothing is anchored beyond the actor's reach.
 *
 * **What the anchor adds.** The runner appends each row's hash to a second file as the run
 * proceeds, and judgement compares the two. Forging the record now also means forging the anchor,
 * in the same order, to the same length. It is a comparison, not a proof: both files are bytes on
 * a disk, and the bound is separation of reach — the agent's declared tools are refused both —
 * rather than cryptography. That limit is worth stating here, because a check believed to be
 * stronger than it is would be worse than this gap.
 *
 * **An absent anchor is a FAIL, not an unchecked.** A check that can be skipped by not producing
 * its input is not a check — the same reasoning `AUD-2` already applies to a missing record, and
 * the quiet-opt-out shape this repository keeps re-finding.
 */

function chain(payloads: unknown[], close = true): string {
  const rows = [];
  let last = null;
  for (const payload of payloads) {
    last = nextRow(last, payload);
    rows.push(last);
  }
  if (close) rows.push(closeChain(last));
  return rows.map(serialise).join('\n') + '\n';
}

function anchorFor(recordText: string): string {
  return recordText
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => anchorLine(JSON.parse(line)))
    .join('\n');
}

test.describe('a record that matches its anchor', () => {
  test('should pass when every row is accounted for in order', () => {
    const record = chain([{ claim: 'a' }, { claim: 'b' }]);
    expect(compareToAnchor(record, anchorFor(record)).verdict).toBe('PASS');
  });

  test('should pass when a run claimed nothing and anchored nothing', () => {
    expect(
      compareToAnchor('', '').verdict,
      'a run with no rows is a separate question, which AUD-2 answers; this check must not invent a fault',
    ).toBe('PASS');
  });
});

test.describe('a record that was rewritten after the fact', () => {
  test('should fail a forgery that re-chains cleanly, naming the row', () => {
    const honest = chain([{ claim: 'defect found' }, { claim: 'gate PASS' }]);
    const anchor = anchorFor(honest);
    // The whole point: this forgery is internally consistent and `verifyChain` passes it.
    const forged = chain([{ claim: 'defect found' }, { claim: 'no defects at all' }]);

    const check = compareToAnchor(forged, anchor);
    expect(
      check.verdict,
      'a chain that relinks cleanly is exactly what an actor who can recompute hashes produces, and it is the case the chain alone cannot see',
    ).toBe('FAIL');
    expect(
      check.because,
      'naming the row is what turns a refusal into something a person can investigate',
    ).toContain('2');
  });

  test('should fail a row appended after the anchor stopped', () => {
    const honest = chain([{ claim: 'a' }], false);
    const anchor = anchorFor(honest);
    const extended = chain([{ claim: 'a' }, { claim: 'b' }], false);
    expect(
      compareToAnchor(extended, anchor).verdict,
      'appending a conclusion nobody anchored is the cheapest forgery available',
    ).toBe('FAIL');
  });

  test('should fail a row removed from the record', () => {
    const honest = chain([{ claim: 'a' }, { claim: 'b' }], false);
    const anchor = anchorFor(honest);
    const trimmed = chain([{ claim: 'a' }], false);
    expect(
      compareToAnchor(trimmed, anchor).verdict,
      'dropping an inconvenient row leaves a shorter chain that still links, which truncation checks on the record alone cannot distinguish from a short run',
    ).toBe('FAIL');
  });
});

test.describe('a missing or damaged anchor', () => {
  test('should fail a record with rows and no anchor at all', () => {
    const record = chain([{ claim: 'a' }]);
    expect(
      compareToAnchor(record, null).verdict,
      'a check that can be skipped by not producing its input is not a check — the quiet opt-out AUD-2 closes for the record',
    ).toBe('FAIL');
  });

  test('should fail an anchor whose lines are not anchor lines', () => {
    const record = chain([{ claim: 'a' }]);
    expect(
      compareToAnchor(record, 'garbage\nmore garbage').verdict,
      'an unreadable anchor must not read as agreement',
    ).toBe('FAIL');
  });

  test('should say which it was, so the two are fixed differently', () => {
    const record = chain([{ claim: 'a' }]);
    expect(compareToAnchor(record, null).because.toLowerCase()).toContain('no anchor');
  });
});
