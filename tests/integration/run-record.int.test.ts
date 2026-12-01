import { test, expect } from '@playwright/test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { anchorPath, closeRecord, judgeRecord, note, recordPath } from '../../src/qe/run-record.js';

/**
 * A record written to a real file, closed, and read back — which is the half of `AUD-1` and
 * `AUD-2` that unit tests over strings cannot reach.
 *
 * Both requirements were built, tested and committed while **nothing wrote a record**, and the
 * plan said so in those words: the mechanism is built and the requirement is not met, which are
 * different sentences. These are the tests that make them the same sentence.
 *
 * The register's own verification line for `AUD-2` asks for runs with the record removed,
 * redirected and made read-only. Removed and truncated are here. Redirected is the run runner's
 * business — the path is computed from the session home, not taken from anything the run says —
 * and read-only is exercised through the refusal path rather than by changing file permissions,
 * which behave differently enough across platforms to make the test about the platform.
 */

const home = (): string => mkdtempSync(join(tmpdir(), 'run-record-'));

test.describe('a run that writes its own record', () => {
  test('should produce a record that closes and verifies', async () => {
    const path = recordPath(home());
    expect(await note(path, { kind: 'run-opened', role: 'unit-coder' })).toBeNull();
    expect(await note(path, { kind: 'gate', passed: true })).toBeNull();
    expect(await closeRecord(path)).toBeNull();

    const verdict = await judgeRecord(path, ['src/qe/gate.ts']);
    expect(
      verdict,
      'this is the first time anything in this repository has written a record a check can accept',
    ).toEqual({ verdict: 'PASS', rows: 3 });
  });

  test('should create the folder it writes into, since a session home may not exist yet', async () => {
    const path = recordPath(join(home(), 'not', 'made', 'yet'));
    expect(await note(path, { kind: 'run-opened' })).toBeNull();
    expect(readFileSync(path, 'utf8').trim().split('\n')).toHaveLength(1);
  });

  test('should fail a run whose record was never written', async () => {
    const path = recordPath(home());
    const verdict = await judgeRecord(path, ['src/qe/gate.ts']);
    expect(verdict.verdict, 'a run with no record has no claims').toBe('FAIL');
    expect(verdict.verdict === 'FAIL' ? verdict.because : '').toContain('no record was written');
  });

  test('should fail a run whose record never closed, which is what a crash leaves', async () => {
    const path = recordPath(home());
    await note(path, { kind: 'run-opened' });
    await note(path, { kind: 'gate', passed: true });

    const verdict = await judgeRecord(path, ['src/qe/gate.ts']);
    expect(
      verdict.verdict,
      'the record is opened as soon as there is a worktree, so a run that dies mid-session leaves one with no closing row',
    ).toBe('FAIL');
    expect(verdict.verdict === 'FAIL' ? verdict.because : '').toContain('no closing row');
  });

  test('should fail a run whose record was truncated after it closed', async () => {
    const path = recordPath(home());
    await note(path, { kind: 'run-opened' });
    await note(path, { kind: 'gate', passed: true });
    await closeRecord(path);

    const lines = readFileSync(path, 'utf8').trim().split('\n');
    writeFileSync(path, `${lines[0] ?? ''}\n`, 'utf8');

    const verdict = await judgeRecord(path, ['src/qe/gate.ts']);
    expect(verdict.verdict, 'cutting the file short must show, however many rows survive').toBe(
      'FAIL',
    );
  });
});

test.describe('what the appender refuses', () => {
  test('should refuse to append to a record that has closed', async () => {
    const path = recordPath(home());
    await note(path, { kind: 'run-opened' });
    await closeRecord(path);

    expect(
      await note(path, { kind: 'gate', passed: true }),
      'a closed record is final; reopening one would make its own count a lie',
    ).toContain('already closed');
  });

  test('should refuse to append to a damaged record rather than bury the break', async () => {
    const path = recordPath(home());
    await note(path, { kind: 'run-opened' });
    await note(path, { kind: 'gate', passed: true });

    const lines = readFileSync(path, 'utf8').trim().split('\n');
    const row = JSON.parse(lines[1] ?? '') as Record<string, unknown>;
    row.payload = { kind: 'gate', passed: false };
    writeFileSync(path, [lines[0], JSON.stringify(row)].join('\n') + '\n', 'utf8');

    expect(
      await note(path, { kind: 'changed', paths: [] }),
      'appending onto a broken chain would hide the break under valid rows — the ambiguity a review caught before an appender existed',
    ).toContain('damaged');
  });

  test('should refuse to close a record that was never opened', async () => {
    expect(await closeRecord(recordPath(home())), 'there is nothing to declare complete').toContain(
      'no record to close',
    );
  });
});

test.describe('a record its own producer cannot quietly rewrite', () => {
  /**
   * **What the chain alone could not see, confirmed by reading the code on 2026-12-01.** The
   * chain catches a careless edit. It catches nothing from an actor who can recompute every hash,
   * and that actor is the run: the agent's file tools are confined to its worktree, but the shell
   * guard refuses only git writes, nested runs, `.env` reads, environment reassignment and
   * unapproved hosts — so a shell can write outside the worktree, and a forged record that
   * re-chains cleanly verified.
   *
   * The anchor is written as each row is appended, and judgement compares the two. Forging now
   * means forging both, in the same order, to the same length.
   *
   * **At its real strength, which is less than it sounds.** Both are bytes on a disk beside each
   * other; the bound is that the agent's declared tools are refused both, not cryptography. This
   * makes a careless forgery certain to show and a deliberate one more work. It does not make one
   * impossible, and a check believed stronger than it is would be worse than the gap.
   */
  test('should anchor every row as it is appended, without being asked to', async () => {
    const path = recordPath(home());
    await note(path, { kind: 'run-opened' });
    await note(path, { kind: 'gate', passed: true });

    const anchor = readFileSync(anchorPath(path), 'utf8').trim().split('\n');
    expect(
      anchor,
      'an anchor the caller has to remember to write is an anchor that will be forgotten, which is the quiet opt-out this requirement is about',
    ).toHaveLength(2);
    expect(anchor[0], 'each line fixes a row by position and hash').toMatch(/^1 [0-9a-f]{8,}$/);
  });

  test('should fail a forged record that re-chains cleanly', async () => {
    const path = recordPath(home());
    await note(path, { kind: 'run-opened' });
    await note(path, { kind: 'gate', passed: false, because: 'a defect was found' });
    await closeRecord(path);
    expect((await judgeRecord(path, ['src/qe/gate.ts'])).verdict).toBe('PASS');

    // A forgery of the shape this requirement exists for: the record is rebuilt from scratch so
    // every hash links, and the inconvenient verdict is gone.
    const honest = readFileSync(path, 'utf8');
    const forgedHome = home();
    const forged = recordPath(forgedHome);
    await note(forged, { kind: 'run-opened' });
    await note(forged, { kind: 'gate', passed: true });
    await closeRecord(forged);
    writeFileSync(path, readFileSync(forged, 'utf8'), 'utf8');
    expect(readFileSync(path, 'utf8'), 'the forgery must really differ').not.toBe(honest);

    const verdict = await judgeRecord(path, ['src/qe/gate.ts']);
    expect(
      verdict.verdict,
      'a record that relinks cleanly is exactly what an actor who can recompute hashes produces, and it passed before the anchor existed',
    ).toBe('FAIL');
  });

  test('should fail a record whose anchor was removed', async () => {
    const path = recordPath(home());
    await note(path, { kind: 'run-opened' });
    await closeRecord(path);
    rmSync(anchorPath(path));

    const verdict = await judgeRecord(path, ['src/qe/gate.ts']);
    expect(
      verdict.verdict,
      'a check that can be skipped by deleting its input is not a check — the shape AUD-2 already closes for the record itself',
    ).toBe('FAIL');
  });
});
