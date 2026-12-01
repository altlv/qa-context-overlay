import { appendFile, mkdir, readFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { anchorLine, compareToAnchor } from './anchor.js';
import {
  closeChain,
  nextRow,
  recordState,
  recordVerdict,
  serialise,
  type RecordVerdict,
} from './ledger.js';

/**
 * A run's own record, written beside its evidence and outside the worktree it works in.
 *
 * `AUD-1` offers two ways to make a record the actor cannot rewrite: put it beyond the actor's
 * writable scope, or hash-chain it so an edit shows. This does both, and neither is as strong as
 * an earlier version of this comment claimed. A run works in a worktree, and `fileToolGuard`
 * refuses every path outside it on every file tool, so the agent's *file* tools cannot reach this
 * record. But `sessionHome()` is `sessions/<app>/<run>` joined to the repository root — inside the
 * checkout, not "a sibling of the repository" as this comment used to say — and `shellGuard`
 * refuses git writes, nested runs, `.env` reads, environment reassignment and unapproved hosts,
 * not writes outside the worktree. A shell could reach it.
 *
 * So the chain is not a fallback here, it is the live defence, and on its own it only catches a
 * careless edit: a forgery that recomputes every hash verifies. `./anchor.ts` closes that by
 * keeping a second file of row hashes written as the run proceeds, which judgement compares. Its
 * strength is separation of reach rather than cryptography, and `./anchor.ts` states that limit.
 *
 * **The runner writes it, not the agent.** That is `LED-6` — a claim derivable from an artefact
 * is derived by script, and the agent writes only what cannot be derived. Everything here is
 * something `src/cli/role.ts` already computed: which paths the worktree changed, what the gate
 * decided, whether a stop fired. None of it is the agent's account of itself.
 *
 * **The payload shape here is provisional and deliberately small.** `LED-1` and `LED-2` define
 * the claim vocabulary and come later in the build order; inventing it here would mean inventing
 * it twice. A `kind` and the fields the runner has are enough to prove a run can produce a
 * record that verifies, which is the thing that has never been true before.
 */

/** Where a run's record lives, given the folder its evidence is kept in. */
export function recordPath(sessionHome: string): string {
  return `${sessionHome}/record.jsonl`.split('\\').join('/');
}

/**
 * The anchor beside a record, derived rather than passed in.
 *
 * Derived on purpose: an anchor the caller must remember to write is one that will be forgotten,
 * and a row that can be appended without being anchored is the quiet opt-out this requirement is
 * about. There is no way to call `note` and skip it.
 */
export function anchorPath(record: string): string {
  return record.replace(/record\.jsonl$/, 'record.anchor');
}

async function readIfPresent(path: string): Promise<string | null> {
  try {
    return await readFile(path, 'utf8');
  } catch {
    return null;
  }
}

/**
 * Appends one row, refusing a record that is finished or damaged.
 *
 * Returns the reason on a refusal rather than throwing: a run that cannot record something has
 * a problem worth reporting, and losing the run as well would be a poor trade. The refusal is
 * what `recordVerdict` then sees, because a record missing rows will not close.
 */
export async function note(path: string, payload: unknown): Promise<string | null> {
  const state = recordState(await readIfPresent(path));
  if (state.state === 'unusable') return `the record is damaged: ${state.because}`;
  if (state.state === 'closed') return 'the record is already closed; a closed record is final';

  await mkdir(dirname(path), { recursive: true });
  const row = nextRow(state.state === 'open' ? state.last : null, payload);
  await appendFile(path, `${serialise(row)}\n`, 'utf8');
  await appendFile(anchorPath(path), `${anchorLine(row)}\n`, 'utf8');
  return null;
}

/** Writes the row that says the record is complete. Truncation after this shows. */
export async function closeRecord(path: string): Promise<string | null> {
  const state = recordState(await readIfPresent(path));
  if (state.state === 'unusable') return `the record is damaged: ${state.because}`;
  if (state.state === 'closed') return 'the record is already closed';
  if (state.state === 'new') return 'there is no record to close';

  const closing = closeChain(state.last);
  await appendFile(path, `${serialise(closing)}\n`, 'utf8');
  await appendFile(anchorPath(path), `${anchorLine(closing)}\n`, 'utf8');
  return null;
}

/**
 * Reads the record back and judges it, which is `AUD-2`.
 *
 * Read from disk rather than from anything held in memory: the question is whether the file a
 * person would later read is sound, not whether the writer believes it is.
 */
export async function judgeRecord(
  path: string,
  changedPaths: readonly string[],
): Promise<RecordVerdict> {
  const text = await readIfPresent(path);
  const verdict = recordVerdict({
    declaredPath: path,
    foundPath: text === null ? null : path,
    text,
    changedPaths,
  });
  if (verdict.verdict !== 'PASS') return verdict;

  // Only once the record stands on its own terms: a damaged record has a better reason to fail
  // than a disagreement with its anchor, and reporting the weaker one would send someone looking
  // in the wrong place.
  const anchored = compareToAnchor(text ?? '', await readIfPresent(anchorPath(path)));
  if (anchored.verdict === 'FAIL') {
    return {
      verdict: 'FAIL',
      because: `the record does not match its anchor: ${anchored.because}`,
    };
  }
  return verdict;
}
