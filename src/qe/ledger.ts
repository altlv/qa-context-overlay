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
 * **What this cannot do, said rather than implied — and the first version of this paragraph
 * was wrong in the direction of reassurance.** It claimed a forgery needed the whole file
 * rewritten with every hash recomputed. A review found two cheaper attacks and both
 * reproduced: a three-row record cut to one row verified, and editing one row, repairing that
 * row's own hash and deleting the row after it verified too — because a repaired edit is caught
 * only by the next row's `prev`. `closeChain` closes both, by making a record declare its own
 * end so that anything removed from the end shows.
 *
 * What remains open is the deliberate case: an actor who re-chains from the edited row and
 * writes a fresh closing row with a matching count produces a record that verifies. That needs
 * a head hash held where the run cannot reach it, and `file-guard.ts` already records why
 * "outside the run" is weaker than it sounds, since `Bash` is not a file tool and a shell can
 * leave the worktree. So this raises the price of a forgery; it does not make one impossible,
 * and that is `NOT RUN` in `PLAN.md` rather than a reassurance here.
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
  /** Present only on the row that closes the record, carrying the total number of rows
   *  including itself. A record with no closing row is incomplete, which is what makes
   *  truncation visible — see `closeChain`. */
  closes?: number;
}

export type ChainCheck =
  /** The chain links from first row to last. `rows` of 0 means an empty chain, which is
   *  intact and says nothing — see `AUD-2` for what makes an absent record fail a run. */
  | { verdict: 'PASS'; rows: number; closed: boolean }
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
export function rowHash(
  seq: number,
  prev: string,
  payload: unknown,
  closes: number | null = null,
): string {
  // The separator is a character JSON cannot produce unescaped, so no combination of the
  // fields can be re-split to look like a different row. `closes` is inside the hash, so a
  // closing row cannot be demoted to an ordinary one without breaking it.
  return createHash('sha256')
    .update(`${seq}\u0000${prev}\u0000${canonicalise(payload)}\u0000${closes ?? ''}`)
    .digest('hex');
}

/** The next row for a chain whose last row is `last` — or the first row, when there is none. */
export function nextRow(last: LedgerRow | null, payload: unknown): LedgerRow {
  const seq = last === null ? 1 : last.seq + 1;
  const prev = last === null ? GENESIS : last.hash;
  return { seq, prev, hash: rowHash(seq, prev, payload), payload };
}

/**
 * The row that says the record is complete.
 *
 * **Why a record has to declare its own end.** `verifyChain` walks forward from genesis and,
 * without this, has no idea how long the chain should be — so anything removed from the end is
 * invisible. Two attacks followed, both reproduced before this existed: truncating a three-row
 * record to one row returned `PASS`, and editing a row, repairing that row's own hash and then
 * deleting the row after it returned `PASS` as well. The second is the cheap one — a repaired
 * edit is caught only by the next row's `prev`, so deleting that row removes the only thing
 * that would have caught it. `AUD-2` says in as many words that truncating the record fails the
 * run, and before this it was unmet for every case except truncating to nothing.
 *
 * **What it still does not stop.** An actor who re-chains from the edited row and writes a
 * fresh closing row with a matching count produces a record that verifies. That needs a head
 * hash held where the run cannot reach it, which nothing here provides. So this closes the
 * careless and the opportunistic case and raises the price of the deliberate one.
 */
export function closeChain(last: LedgerRow | null): LedgerRow {
  const seq = last === null ? 1 : last.seq + 1;
  const prev = last === null ? GENESIS : last.hash;
  return { seq, prev, hash: rowHash(seq, prev, null, seq), payload: null, closes: seq };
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
  // Only these five are hashed, so anything else is content nobody signed. Adding a `verdict`
  // field to a committed row used to leave the chain verifying, which contradicts the whole
  // contract: an edit must show.
  const KNOWN = new Set(['seq', 'prev', 'hash', 'payload', 'closes']);
  const extra = Object.keys(row).filter((k) => !KNOWN.has(k));
  if (extra.length > 0) return `carries unsigned field(s): ${extra.join(', ')}`;
  if ('closes' in row && (typeof row.closes !== 'number' || !Number.isInteger(row.closes)))
    return 'has a closes that is not an integer';
  return {
    seq: row.seq,
    prev: row.prev,
    hash: row.hash,
    payload: row.payload,
    ...('closes' in row ? { closes: row.closes as number } : {}),
  };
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
    const recomputed = rowHash(parsed.seq, parsed.prev, parsed.payload, parsed.closes ?? null);
    if (parsed.hash !== recomputed) {
      return {
        verdict: 'FAIL',
        row: parsed.seq,
        because: `row ${parsed.seq} carries ${parsed.hash.slice(0, 12)} but its own contents hash to ${recomputed.slice(0, 12)} — this row's payload was edited`,
      };
    }
    last = parsed;
  }

  // A closing row must be the last one and must agree with how many rows there are. Without
  // this, a record could carry a closing row in the middle and keep going after it.
  const closing = last !== null && last.closes !== undefined ? last : null;
  if (closing !== null && closing.closes !== lines.length) {
    return {
      verdict: 'FAIL',
      row: closing.seq,
      because: `the closing row says ${String(closing.closes)} rows where ${lines.length} are present — the record is not the length it claims`,
    };
  }
  return { verdict: 'PASS', rows: lines.length, closed: closing !== null };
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

/**
 * Whether a run is entitled to be believed at all, which is a different question from whether
 * its chain links.
 *
 * `AUD-2` in `docs/requirements.md`: disabling, redirecting or truncating the record fails the
 * run. The failure it prevents is the quiet opt-out — a check that can be skipped by not
 * producing its input is not a check. `OUTSOURCING-LESSONS.md` rule 1 records the shape from
 * life: a required hand-back format was designed so a false claim would be impossible, and it
 * was simply never produced. Nothing noticed.
 *
 * **Why this is separate from `verifyChain`.** The chain answers "does this record hold
 * together", and when it cannot read a line it says `COULD NOT CHECK`, because a file it could
 * not read is not a change it measured. This answers "may this run's claims be believed", and
 * there an unreadable record is a plain `FAIL` — the run was asked for a record and did not
 * supply one that can be read. Same evidence, two questions, two vocabularies. Collapsing them
 * would mean either a chain that cries tampering over a truncated file, or a run that passes
 * because its record could not be checked.
 *
 * **Zero rows is the hard case, and it is decided by evidence rather than by a conclusion.** An
 * empty record is intact and says nothing. A run that changed nothing and recorded nothing is
 * honest; a run that did work and recorded nothing is the opt-out. So this takes the paths the
 * run changed and decides for itself, rather than taking a caller's `didWork` boolean.
 *
 * **The first version did take that boolean, and it was a bypass.** A caller passing `false`
 * turned the opt-out straight back on, one level above where this closes it — the failure
 * `AUD-2` exists to prevent, reintroduced by the check meant to prevent it. The register's own
 * rule says a claim derivable from an artefact is derived by script and the agent writes only
 * what cannot be derived (`LED-6`), and whether a run changed anything is derivable: a run
 * works in its own worktree, so its diff from the base commit is its work, whatever tool made
 * it. `worktreeChanges()` in `src/qe/run-worktree.ts` already returns exactly that.
 *
 * It is still not tamper-proof — a caller can pass an empty array — but an empty list of
 * changed paths is a falsifiable statement about the worktree, where `didWork: false` was an
 * opinion. That is the difference between evidence and a conclusion.
 */
export interface RecordClaim {
  /** Where the run was told to write its record. */
  declaredPath: string;
  /** Where a record was actually found, or null when none was. */
  foundPath: string | null;
  /** The record's text, or null when it exists but could not be read. */
  text: string | null;
  /** Everything the run changed in its worktree, from `worktreeChanges()`. Evidence, not a
   *  verdict: this module decides from it whether an empty record is honest. An empty array
   *  says the run changed nothing, which is a claim about the worktree that can be checked. */
  changedPaths: readonly string[];
}

export type RecordVerdict =
  { verdict: 'PASS'; rows: number } | { verdict: 'FAIL'; because: string };

/** The three cases `AUD-2` names, plus a chain that does not verify, in the order a reader
 *  would check them: is there a record, is it the one we asked for, can it be read, does it
 *  hold together, and does it account for the work. */
export function recordVerdict(claim: RecordClaim): RecordVerdict {
  if (claim.foundPath === null) {
    return {
      verdict: 'FAIL',
      because: `no record was written at ${claim.declaredPath} — a run with no record has no claims`,
    };
  }
  if (claim.foundPath !== claim.declaredPath) {
    return {
      verdict: 'FAIL',
      because: `the record was written to ${claim.foundPath}, not the declared ${claim.declaredPath} — a record somewhere else is a record nothing reads`,
    };
  }
  if (claim.text === null) {
    return {
      verdict: 'FAIL',
      because: `the record at ${claim.declaredPath} could not be read — the run was asked for a record and supplied none that can be`,
    };
  }

  const chain = verifyChain(claim.text);
  if (chain.verdict !== 'PASS') {
    return {
      verdict: 'FAIL',
      because:
        chain.verdict === 'FAIL'
          ? `the record does not hold together: ${chain.because}`
          : `the record could not be checked: ${chain.because}`,
    };
  }

  if (chain.rows === 0 && claim.changedPaths.length > 0) {
    return {
      verdict: 'FAIL',
      because: `the run changed ${claim.changedPaths.length} path(s) and recorded nothing at ${claim.declaredPath} — this is the opt-out AUD-2 exists to close`,
    };
  }

  // Truncation from the end: the record never declared itself finished. This is the clause
  // `AUD-2` names and the chain alone cannot see, because a chain walked forward from genesis
  // has no idea how long it should be. Reproduced before `closeChain` existed: a three-row
  // record cut to one row passed, as did an edited row whose own hash was repaired and whose
  // successor was then deleted.
  if (!chain.closed && (chain.rows > 0 || claim.changedPaths.length > 0)) {
    return {
      verdict: 'FAIL',
      because: `the record at ${claim.declaredPath} has no closing row — it was cut short, or the run never finished writing it`,
    };
  }

  return { verdict: 'PASS', rows: chain.rows };
}

/**
 * What state a record on disk is in, which `lastRow` could not say.
 *
 * `lastRow` returns null for "there is no record" and for "the record is broken", and an
 * appender handed null cannot tell them apart: it would start a fresh genesis row on top of a
 * damaged file, burying the break under valid rows. A review caught that before an appender
 * existed, which is the only reason it was cheap to fix.
 *
 * `closed` is a state an appender must refuse as firmly as `unusable`. A record that has
 * declared its own end cannot be reopened without invalidating the count in its closing row,
 * and an appender that quietly reopened one would make the end marker meaningless.
 */
export type RecordState =
  | { state: 'new' }
  | { state: 'open'; last: LedgerRow }
  | { state: 'closed'; last: LedgerRow }
  | { state: 'unusable'; because: string };

export function recordState(text: string | null): RecordState {
  if (text === null) return { state: 'new' };
  const check = verifyChain(text);
  if (check.verdict === 'FAIL') return { state: 'unusable', because: check.because };
  if (check.verdict === 'COULD NOT CHECK') return { state: 'unusable', because: check.because };
  if (check.rows === 0) return { state: 'new' };

  const lines = text.split('\n').filter((l) => l.trim() !== '');
  const parsed = parseRow(lines[lines.length - 1] ?? '');
  if (typeof parsed === 'string') return { state: 'unusable', because: parsed };
  return { state: check.closed ? 'closed' : 'open', last: parsed };
}
