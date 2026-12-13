/**
 * Putting a mutated file back, including when the sweep that mutated it dies.
 *
 * **The failure this exists for, measured on 2026-12-12.** `npm run mutate -- --since` applies a
 * mutation in place, runs the suite, and writes the original back. The restore write failed with
 * `UNKNOWN: unknown error, open src/tools/interstitial.ts` — a transient Windows lock — and the
 * process exited there, leaving `if (observed.passwords > 0 && observed.interactive < 15)` as
 * `if (false)`: the sign-in-wall detector disabled, in a tree one command from being pushed.
 * Nothing announced it. `git status` was the only witness, and only because someone looked.
 *
 * **Three layers, because each catches what the one before it cannot.**
 *
 * 1. A **retry** around the restore write, since the fault that caused this was transient and a
 *    second attempt a moment later would have succeeded.
 * 2. A **`finally`**, so a throw anywhere between applying and restoring still restores. This
 *    covers the suite runner throwing, which the original code did not.
 * 3. A **sentinel on disk**, because neither of the above survives `SIGKILL`, a power cut, or a
 *    crash inside the restore itself. It records the file, the original bytes and the hash of
 *    both states before the mutation is applied, so the *next* run can see that a sweep died
 *    mid-mutation and say exactly what to put back.
 *
 * **Why the sentinel does not simply restore whatever it finds.** A person may have edited that
 * file in the meantime, and overwriting their work to tidy up after a crash would be a worse
 * failure than the one being fixed. So recovery is permitted only when the file on disk is
 * *byte-for-byte the mutated text this sweep wrote* — a state nobody edits into by accident.
 * Anything else is reported and left alone, which is the same reasoning `scan-drift` uses when it
 * refuses to diff a scan it could not read.
 */

import { createHash } from 'node:crypto';

/** Where a sweep records the mutation it is in the middle of. Under `artifacts/`, which is
 *  gitignored: a sweep's bookkeeping is not a change to the repository. */
export const IN_FLIGHT = 'artifacts/mutation-in-flight.json';

export interface InFlight {
  /** Repository-relative, forward-slashed. */
  file: string;
  /** Which rule, so the report names the mutation rather than only the file. */
  breaks: string;
  appliedAt: string;
  /** The bytes to put back. Held in full: a recovery that needs a second file is one that fails
   *  when the second file is the one that went missing. */
  original: string;
  originalSha256: string;
  /** What this sweep wrote. Recovery proceeds only if the file still looks exactly like this. */
  mutatedSha256: string;
}

export function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

export function inFlightFor(
  mutation: { file: string; breaks: string },
  original: string,
  mutated: string,
  now: Date = new Date(),
): InFlight {
  return {
    file: mutation.file.split('\\').join('/'),
    breaks: mutation.breaks,
    appliedAt: now.toISOString(),
    original,
    originalSha256: sha256(original),
    mutatedSha256: sha256(mutated),
  };
}

export type Recovery =
  /** The file is already the original. The sweep restored it and only the sentinel is stale. */
  | { action: 'nothing-to-do'; because: string }
  /** The file is exactly what the sweep wrote. Safe to put the original back. */
  | { action: 'restore'; file: string; original: string; because: string }
  /** It is neither, so something else has happened to the file. Reported, never overwritten. */
  | { action: 'refuse'; because: string };

/**
 * What to do about a sentinel found at startup, given what the file now holds.
 *
 * `current` is `null` where the file could not be read — which is itself not a reason to write:
 * a path that cannot be read cannot be checked against the mutated hash, so the safe answer is to
 * say so and stop.
 */
export function recoveryFor(inFlight: InFlight, current: string | null): Recovery {
  if (current === null) {
    return {
      action: 'refuse',
      because: `${inFlight.file} could not be read, so it cannot be checked against the mutation this sweep applied. The original bytes are in ${IN_FLIGHT} under "original"`,
    };
  }
  const now = sha256(current);
  if (now === inFlight.originalSha256) {
    return {
      action: 'nothing-to-do',
      because: `${inFlight.file} already matches the original, so the restore did happen and the record is stale`,
    };
  }
  if (now === inFlight.mutatedSha256) {
    return {
      action: 'restore',
      file: inFlight.file,
      original: inFlight.original,
      because: `${inFlight.file} still holds the mutation applied at ${inFlight.appliedAt} for "${inFlight.breaks}" — a sweep died between applying it and putting it back`,
    };
  }
  return {
    action: 'refuse',
    because: `${inFlight.file} is neither the original nor the mutation this sweep wrote — it has been changed since. Nothing here will overwrite that; the original bytes are in ${IN_FLIGHT} under "original", and the mutation was "${inFlight.breaks}"`,
  };
}

/**
 * Retries a write, because the fault that caused all this was transient.
 *
 * Linear rather than exponential, and a handful of attempts rather than many: a file lock from an
 * indexer or a virus scanner clears in tens of milliseconds, and a fault that is still there after
 * a second is not one waiting helps with. The last error is thrown, not swallowed — a restore that
 * quietly gave up would be the silent broken tree again, wearing a retry.
 */
export async function withRetries<T>(
  attempt: () => Promise<T>,
  options: { tries?: number; delayMs?: number; sleep?: (ms: number) => Promise<void> } = {},
): Promise<{ value: T; attempts: number }> {
  const tries = options.tries ?? 5;
  const delayMs = options.delayMs ?? 100;
  const sleep = options.sleep ?? ((ms: number) => new Promise((done) => setTimeout(done, ms)));

  let last: unknown;
  for (let attemptNumber = 1; attemptNumber <= tries; attemptNumber += 1) {
    try {
      return { value: await attempt(), attempts: attemptNumber };
    } catch (error) {
      last = error;
      if (attemptNumber < tries) await sleep(delayMs * attemptNumber);
    }
  }
  throw last;
}
