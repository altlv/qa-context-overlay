/**
 * A stop a person can order, and a record of who ordered it — `STOP-1`.
 *
 * **What was here before.** `Budget` owns the only `AbortController` in the harness and triggers
 * it on its own limits — turns, spend, tokens, wall clock. `src/agents/client.ts` checks the
 * signal. Nothing outside the budget could reach it, so the only thing that could stop a run was
 * the run exceeding a number. **That is a bill limit, not a stop.** The requirement's own note is
 * blunter than this comment: most organisations cannot stop a rogue agent quickly, and the
 * incidents behind it — the Kiro outage, the Replit deletion, the PocketOS deletion of data and
 * its backups — are all a run that nobody could halt while it was happening.
 *
 * **The mechanism is a file, and the reasons are worth stating because a signal looks obvious.**
 * A stop order is a file at `<sessionHome>/STOP`. Chosen over SIGINT and SIGTERM because:
 *
 *   - It carries attribution. `STOP-1` asks the ledger to record **who** ordered the stop, and a
 *     signal carries no payload at all. A person writing `guna: it is editing the base suite`
 *     answers that question in the same gesture that stops the run.
 *   - It works from another terminal, another session, or a script, without needing the run's
 *     pid. SIGINT reaches the process a person is sitting in front of; a run they walked away
 *     from is exactly the one worth stopping.
 *   - It is deliverable on Windows, where SIGTERM is not.
 *   - It is inspectable afterwards. A signal leaves nothing on disk, so "was this run stopped by
 *     a person or did it crash?" would be answerable only from prose.
 *
 * The file sits beside the run's record and **outside the worktree**, so every file tool the agent
 * holds is refused there by `fileToolGuard` — the same placement, and the same limit, as the
 * record itself: `shellGuard` refuses git writes, nested runs, `.env` reads and unapproved hosts,
 * not writes outside the worktree, so a shell could still reach it. The defence is separation of
 * reach, not impossibility, and an agent that removed its own stop order would leave the removal
 * visible in the record it cannot rewrite.
 *
 * **It is not instant, and saying so is the point.** The order is seen at the next message from
 * the SDK, or at the next poll tick, whichever comes first. A tool call already running finishes.
 * So the honest claim is "a person can stop a run within one tool call", not "immediately" — and
 * a stop that is believed to be instant is worse than one known to take a few seconds, because
 * the first would be trusted to prevent something it cannot.
 */

export interface StopOrder {
  /** What the person wrote as their identity, or null when the file said nothing. */
  who: string | null;
  /** Their reason, or null when none was given. */
  why: string | null;
  /** The file's text as found, so the record quotes rather than paraphrases. */
  raw: string;
}

/** Where a run's stop order would be, given the folder its evidence is kept in. */
export function stopPath(sessionHome: string): string {
  return `${sessionHome}/STOP`.split('\\').join('/');
}

/**
 * Read a stop order out of the file's text.
 *
 * **An empty file still stops the run.** A person reaching for this is in a hurry, and demanding
 * well-formed attribution before honouring a stop would make the mechanism fail exactly when it
 * is needed. So the file existing is the order; what it says is the attribution.
 *
 * **Attribution absent is recorded as absent.** `who` is null rather than the repository owner or
 * the logged-in user. Filling it in from the environment would produce a record that names a
 * person who may not have ordered anything — a false attribution in an audit trail is worse than
 * an acknowledged gap, and `LED-3` already says a claim whose evidence is missing is written as
 * such rather than guessed.
 *
 * `who: why` is the shape, because it is what a person types without being taught a format. Any
 * other text becomes the reason with no attribution, which is a better reading than refusing to
 * parse: the reason is the part that helps whoever reads the record later.
 */
/**
 * Whether the text before a colon is plausibly someone's name rather than part of a sentence.
 *
 * **Found by its own test, which is the only reason this rule exists.** The first version accepted
 * anything up to 60 characters before a colon, so
 * `the agent is stuck in a loop and the evidence is this: it clicked Add sixty times` parsed to
 * `who: "the agent is stuck in a loop and the evidence is this"` — a sentence fragment written
 * into an append-only audit trail as the person who ordered a stop. Writing a colon mid-
 * explanation is nothing unusual, so this was never a corner case.
 *
 * **It is a heuristic, and the failure direction is chosen rather than accidental.** Three words
 * and forty characters admits `guna`, `guna petrova` and `ci runner 3`, and refuses a sentence.
 * It will also refuse a real name written as four words. That trade is deliberate: refusing
 * attribution leaves the whole text as the reason and `who` null, which the record then states as
 * absent — whereas accepting too much puts a false name beside a real event. `LED-3` already says
 * a claim whose evidence is missing is written as missing rather than guessed, and an over-eager
 * parser here is a guess wearing a confident face.
 */
function looksLikeAName(candidate: string): boolean {
  const trimmed = candidate.trim();
  if (trimmed === '') return false;
  // Sentence punctuation is the giveaway: a name holds no comma and no full stop.
  if (/[.,;!?]/.test(trimmed)) return false;
  return trimmed.split(/\s+/).length <= 3;
}

export function readStopOrder(text: string | null): StopOrder | null {
  if (text === null) return null;
  const trimmed = text.trim();
  if (trimmed === '') return { who: null, why: null, raw: '' };

  // One line only for the attribution: a long explanation is welcome, and the colon that
  // separates it from a name has to be on the first line to count as one.
  const [first = '', ...rest] = trimmed.split(/\r?\n/);
  const split = /^([^:\n]{1,40}):\s*(.*)$/.exec(first);
  if (split === null || !looksLikeAName(split[1] ?? '')) {
    return { who: null, why: trimmed, raw: trimmed };
  }

  const why = [split[2] ?? '', ...rest].join('\n').trim();
  return {
    who: (split[1] ?? '').trim(),
    why: why === '' ? null : why,
    raw: trimmed,
  };
}

/**
 * The `stoppedBy` line for a stop a person ordered.
 *
 * Deliberately distinguishable from every budget reason: a reader of a run summary must be able
 * to tell "a person halted this" from "it ran out of money", because the two call for opposite
 * next actions. The budget reasons all name a limit and a number; this one names a person or says
 * it could not.
 */
export function stopReason(order: StopOrder, inFlight: string): string {
  const by = order.who === null ? 'someone who did not say who' : order.who;
  const because = order.why === null ? 'no reason given' : order.why;
  return `stopped by ${by} — ${because}. In flight when the order was seen: ${inFlight}`;
}

export interface StopRow {
  kind: 'stop';
  /** Null when the order carried no attribution. Never inferred — see `readStopOrder`. */
  who: string | null;
  why: string | null;
  /**
   * What the run was doing when the order was seen.
   *
   * Not what it was doing when the order was *written*: nothing here can know that, and the gap
   * between the two is however long the current tool call takes. A reader chasing what a stopped
   * run managed to do should read the record's other rows, not infer it from this field.
   */
  inFlight: string;
  /** The file's text as found, so a paraphrase cannot replace the order. */
  order: string;
  /** Where the order was read from, so it can be found again. */
  path: string;
}

/**
 * A stop as it happened: the order a person wrote, and what the run was doing when it was seen.
 *
 * **One type rather than two fields, so neither can arrive without the other.** The first version
 * of this returned only the order and had the runner recover `inFlight` by parsing it back out of
 * the `stoppedBy` sentence — re-deriving a structured fact from prose assembled for a human to
 * read. That is brittle in the direction that matters: a reworded sentence would silently produce
 * a record claiming the wrong thing was in flight, and nothing would fail.
 */
export interface StopRecord {
  order: StopOrder;
  inFlight: string;
}

export function stopRow(order: StopOrder, inFlight: string, path: string): StopRow {
  return {
    kind: 'stop',
    who: order.who,
    why: order.why,
    inFlight,
    order: order.raw,
    path,
  };
}
