import { createHash } from 'node:crypto';

/**
 * An append-only record whose earlier rows cannot be edited without the edit showing.
 *
 * `AUD-1` in `docs/requirements.md`, and the first plank of the build order, because every
 * other requirement in that register is a claim *about* this file. A run writes its own
 * evidence into its own output directory, so without this an actor can rewrite its own
 * record — and an actor that can rewrite its own record has no record. The register says it
 * plainly: of all the requirements there, this is the one whose absence makes the others
 * decorative.
 *
 * Each row carries the hash of the row before it. Editing row _n_ breaks row _n_'s own hash;
 * repairing that breaks row _n+1_'s `prev`. Either way a verification pass can name the row
 * where the chain stops linking, which is what makes the record checkable by something other
 * than trust.
 *
 * **What this cannot do, said rather than implied.** A hash chain detects an edit that does
 * not re-chain. An actor that rewrites the whole file and recomputes every hash produces a
 * chain that verifies, because nothing here is anchored anywhere the actor cannot reach.
 * Closing that needs either an append-only medium or a head hash held outside the run, and
 * `file-guard.ts` already records why "outside the run" is weaker than it sounds: `Bash` is
 * not a file tool, so a shell can leave the worktree. So this module stops the careless edit
 * and the accidental truncation-in-place; it does not stop a deliberate forgery. That gap is
 * `NOT RUN`, not `PASS`, and it belongs in `PLAN.md` under _Not proven_ rather than in a
 * comment that reads as reassurance.
 *
 * **The payload shape is deliberately not this module's business.** What a row claims is
 * `LED-1` and `LED-2`, which come later in the build order. Mixing the two would mean the
 * chain could not be tested until the claim vocabulary existed, and the chain is what the
 * claim vocabulary is written into.
 */

/** The `prev` of the first row. A literal rather than an empty string, so a truncated file
 *  cannot pass as a well-formed beginning. */
export const GENESIS = 'genesis';

export interface LedgerRow {
  /** Position in the chain, from 1. */
  seq: number;
  /** `hash` of row `seq - 1`, or `GENESIS` for the first row. */
  prev: string;
  /** Over `seq`, `prev` and the canonical payload. */
  hash: string;
  /** What the row claims. Its shape is declared by `LED-1`, not here. */
  payload: unknown;
}

export type ChainCheck =
  /** The chain links from first row to last. `rows` of 0 means an empty chain, which is
   *  intact and says nothing — see `AUD-2` for what makes an absent record fail a run. */
  | { verdict: 'PASS'; rows: number }
  /** The chain reads but does not link. `row` is where it stops. */
  | { verdict: 'FAIL'; row: number; because: string }
  /** Something could not be read. Never reported as a change that was measured — the
   *  distinction `scan-drift` already draws with its exit 2. */
  | { verdict: 'COULD NOT CHECK'; because: string };

/**
 * JSON with object keys in a fixed order, recursively.
 *
 * `JSON.stringify` preserves insertion order, so two payloads that differ only in the order
 * their fields were assigned would hash differently and the chain would report tampering
 * where nothing had been tampered with. A false `FAIL` is worse than a false `PASS` here: it
 * sends someone hunting an edit that never happened, which is the lesson `scan-drift`'s exit 2
 * already encodes.
 */
export function canonicalise(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(canonicalise).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalise(v)}`).join(',')}}`;
}

/** The hash a row at this position with this payload must carry. */
export function rowHash(seq: number, prev: string, payload: unknown): string {
  // The separator is a character JSON cannot produce unescaped, so no combination of seq,
  // prev and payload can be re-split to look like a different row.
  return createHash('sha256')
    .update(`${seq}\u0000${prev}\u0000${canonicalise(payload)}`)
    .digest('hex');
}

/** The next row for a chain whose last row is `last` — or the first row, when there is none. */
export function nextRow(last: LedgerRow | null, payload: unknown): LedgerRow {
  const seq = last === null ? 1 : last.seq + 1;
  const prev = last === null ? GENESIS : last.hash;
  return { seq, prev, hash: rowHash(seq, prev, payload), payload };
}

/** One row per line, which is what makes the file appendable without rewriting it. */
export function serialise(row: LedgerRow): string {
  return JSON.stringify(row);
}

function parseRow(line: string): LedgerRow | string {
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    return 'is not JSON';
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value))
    return 'is not an object';
  const row = value as Record<string, unknown>;
  if (typeof row.seq !== 'number' || !Number.isInteger(row.seq)) return 'has no integer seq';
  if (typeof row.prev !== 'string' || row.prev === '') return 'has no prev';
  if (typeof row.hash !== 'string' || row.hash === '') return 'has no hash';
  if (!('payload' in row)) return 'has no payload';
  return { seq: row.seq, prev: row.prev, hash: row.hash, payload: row.payload };
}

/**
 * Walks a chain and says whether it links, naming the row where it stops.
 *
 * Takes the file's text rather than its path, so the check is exercisable without a run —
 * the thing that stopped the first outsourced scan-drift tool from ever being tested against
 * what the harness actually writes (`OUTSOURCING-LESSONS.md` rule 3).
 */
export function verifyChain(text: string): ChainCheck {
  const lines = text.split('\n').filter((l) => l.trim() !== '');
  let last: LedgerRow | null = null;

  for (let i = 0; i < lines.length; i++) {
    const parsed = parseRow(lines[i] ?? '');
    if (typeof parsed === 'string') {
      return { verdict: 'COULD NOT CHECK', because: `line ${i + 1} ${parsed}` };
    }
    const expectedSeq = last === null ? 1 : last.seq + 1;
    if (parsed.seq !== expectedSeq) {
      return {
        verdict: 'FAIL',
        row: parsed.seq,
        because: `row at line ${i + 1} says seq ${parsed.seq} where the chain is at ${expectedSeq} — a row was removed, reordered or inserted`,
      };
    }
    const expectedPrev = last === null ? GENESIS : last.hash;
    if (parsed.prev !== expectedPrev) {
      return {
        verdict: 'FAIL',
        row: parsed.seq,
        because: `row ${parsed.seq} points at ${parsed.prev.slice(0, 12)} where row ${parsed.seq - 1} hashes to ${expectedPrev.slice(0, 12)} — the row before it was edited`,
      };
    }
    const recomputed = rowHash(parsed.seq, parsed.prev, parsed.payload);
    if (parsed.hash !== recomputed) {
      return {
        verdict: 'FAIL',
        row: parsed.seq,
        because: `row ${parsed.seq} carries ${parsed.hash.slice(0, 12)} but its own contents hash to ${recomputed.slice(0, 12)} — this row's payload was edited`,
      };
    }
    last = parsed;
  }

  return { verdict: 'PASS', rows: lines.length };
}

/** The chain's last row, for appending to a file already on disk. `COULD NOT CHECK` and
 *  `FAIL` both return null: a chain that does not verify is not one to append to. */
export function lastRow(text: string): LedgerRow | null {
  if (verifyChain(text).verdict !== 'PASS') return null;
  const lines = text.split('\n').filter((l) => l.trim() !== '');
  if (lines.length === 0) return null;
  const parsed = parseRow(lines[lines.length - 1] ?? '');
  return typeof parsed === 'string' ? null : parsed;
}
