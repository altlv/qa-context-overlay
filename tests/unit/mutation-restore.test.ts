import { test, expect } from '@playwright/test';
import {
  IN_FLIGHT,
  inFlightFor,
  recoveryFor,
  sha256,
  withRetries,
  type InFlight,
} from '../../src/qe/mutation-restore.js';

/**
 * Putting a mutated file back when the sweep that mutated it dies.
 *
 * The defect, measured 2026-12-12: `npm run mutate -- --since` applied a mutation, had its
 * restore write fail with a transient Windows lock, and exited — leaving the sign-in-wall
 * detector disabled in a tree one command from being pushed, with nothing announcing it.
 *
 * Every test here is pointed at the two ways recovery goes wrong, which are opposites: failing to
 * put a file back, and overwriting a file it had no business touching. The second is the worse
 * one — a tidy-up that destroys a person's edit is a bigger failure than the crash it followed.
 */

const ORIGINAL = '  if (observed.passwords > 0 && observed.interactive < 15) {\n';
const MUTATED = '  if (false) {\n';

const record = (over: Partial<InFlight> = {}): InFlight => ({
  ...inFlightFor(
    {
      file: 'src/tools/interstitial.ts',
      breaks: 'A sign-in page must not be mistaken for the app',
    },
    ORIGINAL,
    MUTATED,
    new Date('2026-12-12T18:00:00.000Z'),
  ),
  ...over,
});

test.describe('what to do about a sweep that died mid-mutation', () => {
  test('a file still holding the mutation is restored, and the reason names the rule', () => {
    const recovery = recoveryFor(record(), MUTATED);
    expect(
      recovery.action,
      'this is the state the crash of 2026-12-12 left, and nothing announced it',
    ).toBe('restore');
    if (recovery.action !== 'restore') return;
    expect(recovery.original).toBe(ORIGINAL);
    expect(recovery.because).toContain('A sign-in page');
    expect(recovery.because).toContain('2026-12-12T18:00:00.000Z');
  });

  test('a file already back to the original needs nothing, and says the record is stale', () => {
    const recovery = recoveryFor(record(), ORIGINAL);
    expect(recovery.action).toBe('nothing-to-do');
    expect(
      recovery.because,
      'a sentinel outliving its mutation is harmless and must not read as a crash',
    ).toContain('already matches');
  });

  test('a file changed since the crash is refused, never overwritten', () => {
    /**
     * The worse of the two failures. A person may have edited that file after the crash, and a
     * recovery that overwrites their work to tidy up is a bigger loss than the mutation it was
     * cleaning. Only the exact bytes the sweep wrote are safe to replace — a state nobody edits
     * into by accident.
     */
    const edited = '  if (observed.passwords > 0 && observed.interactive < 20) {\n';
    const recovery = recoveryFor(record(), edited);
    expect(
      recovery.action,
      "a tidy-up that destroys a person's edit is a bigger failure than the crash it followed",
    ).toBe('refuse');
    expect(recovery.because).toContain('changed since');
    // The remedy has to be in the message, or a refusal is just an obstacle.
    expect(recovery.because).toContain(IN_FLIGHT);
  });

  test('a file that cannot be read is refused rather than written', () => {
    // Unreadable cannot be checked against the mutated hash, so the safe answer is to say so.
    const recovery = recoveryFor(record(), null);
    expect(
      recovery.action,
      'a path that cannot be read cannot be checked against the mutation, so writing it is a guess',
    ).toBe('refuse');
    expect(recovery.because).toContain('could not be read');
  });

  test('the record fixes both states, so neither can be confused for the other', () => {
    const saved = record();
    expect(
      saved.originalSha256,
      'recovery turns on telling the two states apart; one hash cannot do it',
    ).toBe(sha256(ORIGINAL));
    expect(saved.mutatedSha256).toBe(sha256(MUTATED));
    expect(saved.originalSha256).not.toBe(saved.mutatedSha256);
  });

  test('a mutation that changed nothing is still recorded with distinct intent', () => {
    // `String.replace` with an anchor that does not match leaves the file identical. The record
    // then has equal hashes, and the first branch wins: nothing to do, which is correct — no
    // mutation was applied, so there is nothing to put back.
    const unchanged = recoveryFor(record({ mutatedSha256: sha256(ORIGINAL) }), ORIGINAL);
    expect(unchanged.action).toBe('nothing-to-do');
  });

  test('the file path is forward-slashed, so a Windows sweep writes a portable record', () => {
    const windows = inFlightFor({ file: 'src\\tools\\interstitial.ts', breaks: 'x' }, 'a', 'b');
    expect(windows.file).toBe('src/tools/interstitial.ts');
  });
});

test.describe('retrying the restore write', () => {
  test('a write that succeeds first time is not retried', async () => {
    let calls = 0;
    const result = await withRetries(async () => {
      calls += 1;
      return 'written';
    });
    expect(
      result,
      'retrying a write that worked would make every sweep slower for nothing',
    ).toEqual({ value: 'written', attempts: 1 });
    expect(calls).toBe(1);
  });

  test('a transient failure is retried and the attempt count is reported', async () => {
    // The fault that caused this was transient — a lock from an indexer or a virus scanner. A
    // second attempt a moment later would have succeeded, and the sweep would not have broken.
    let calls = 0;
    const result = await withRetries(
      async () => {
        calls += 1;
        if (calls < 3) throw new Error('UNKNOWN: unknown error, open');
        return 'written';
      },
      { sleep: async () => undefined },
    );
    expect(result.attempts, 'the caller needs to know a restore was not clean').toBe(3);
  });

  test('a fault that never clears throws the last error rather than giving up quietly', async () => {
    // A restore that silently gave up would be the silent broken tree again, wearing a retry.
    await expect(
      withRetries(
        async () => {
          throw new Error('EPERM: operation not permitted');
        },
        { tries: 3, sleep: async () => undefined },
      ),
    ).rejects.toThrow('EPERM');
  });

  test('it waits longer each time, so a slow lock is still caught', async () => {
    const waited: number[] = [];
    let calls = 0;
    await withRetries(
      async () => {
        calls += 1;
        if (calls < 4) throw new Error('locked');
        return 'ok';
      },
      {
        delayMs: 10,
        sleep: async (ms) => {
          waited.push(ms);
        },
      },
    );
    expect(waited).toEqual([10, 20, 30]);
  });
});
