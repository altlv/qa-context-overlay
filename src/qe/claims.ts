/**
 * `LED-1`–`LED-7`: the claim vocabulary, and what a run must put on disk for a claim to be
 * believed. Step 2 of `docs/accountable-loop.md`, and the contract every later step reads.
 *
 * **What this is, against what already exists.** `./ledger.ts` is the append-only hash chain and
 * `./run-record.ts` writes rows into it; neither says what a row may *claim*. That was deliberate
 * — `run-record.ts` calls its payload "provisional and deliberately small" and points here — and
 * it is the gap this file closes. A chain of unstructured payloads proves nothing was edited
 * afterwards and nothing at all about what was asserted.
 *
 * **Why a closed set of claim types.** `LED-2`: an open vocabulary lets a run invent a claim no
 * evidence could contradict, which is the shape every false hand-back in `OUTSOURCING-LESSONS.md`
 * took. Six types, each naming the evidence that earns it, and a type outside the set is rejected
 * rather than stored.
 *
 * **Why two writers.** `LED-6`: exit codes, counts, diff scope, spend and duration are readable
 * from artefacts by a script, so the agent writes `judged` and `deviation` and nothing else. The
 * expensive reason is cost — bookkeeping on the priciest token in the system — and the dangerous
 * one is that a self-reported exit code is not evidence. `agentClaim` refuses a derived type by
 * construction, so this is not a convention a tired run can forget.
 *
 * **Everything here fails towards `COULD NOT CHECK`.** `LED-3` and `LED-7` both say so, for the
 * two opposite failures already on record here: a function returning `{ type: 'pass' }` having
 * verified nothing, and `scan-drift` routing every could-not-compare to exit 1 and sending
 * someone hunting a change that was never measured. A claim whose evidence is gone is not a
 * `FAIL` — nobody measured anything — and it is certainly not a `PASS`.
 */

import { createHash } from 'node:crypto';
import { VERDICTS, type Verdict } from './verdicts.js';

/** `LED-2`. Closed: a type outside this set is rejected, not stored. */
export const CLAIM_TYPES = ['ran', 'passed', 'measured', 'absent', 'judged', 'deviation'] as const;
export type ClaimType = (typeof CLAIM_TYPES)[number];

/**
 * The verdict words, from `./verdicts.ts` rather than declared again here.
 *
 * This module used to carry its own copy with a note that `VER-1` came later in the build order.
 * It has arrived, and the copy is now the thing it warns about: one set declared twice is one set
 * that can disagree with itself, and the copy is always what drifts.
 */
export const CLAIM_VERDICTS = VERDICTS;
export type ClaimVerdict = Verdict;

/** The ladder of `docs/accountable-loop.md`: script, experiment, local model, frontier, person. */
export const LAYERS = ['L0', 'L1', 'L2', 'L3', 'L4'] as const;
export type Layer = (typeof LAYERS)[number];

/**
 * What a claim rests on.
 *
 * An artefact reference carries the hash of what was read, not only its path: `LED-3` makes a
 * hash mismatch degrade the row, and a reference with no hash cannot mismatch — it would be a
 * pointer to whatever is at that path today, which is the join this whole register exists to
 * make checkable.
 */
export type Evidence =
  | { kind: 'artefact'; path: string; sha256: string }
  | { kind: 'exit-code'; code: number }
  | { kind: 'command'; command: string };

/** `LED-1`, and `CTX-3`: the manifest hash is what ties a claim to the context that produced it. */
export interface Author {
  runId: string;
  role: string;
  modelId: string;
  contextManifestHash: string;
}

export interface Deviation {
  charterSaid: string;
  runDid: string;
  why: string;
}

export interface Claim {
  id: string;
  text: string;
  type: ClaimType;
  evidence: Evidence[];
  layer: Layer;
  verdict: ClaimVerdict;
  author: Author;
  /** `LED-4`: required on `measured`, and invalid anywhere else — a sample count on a claim that
   *  is not a figure is noise that makes the required case harder to see. */
  n?: number;
  /** `LED-4`: where a spread is known the row carries it, and a mean alone is the weaker form. */
  spread?: { low: number; high: number };
  /** `LAD-2`'s one line, required at `L2` and above. */
  whyNotMechanical?: string;
  /** Required on, and only on, `deviation`. */
  deviation?: Deviation;
}

/** `LED-5`: what a run writes instead of a deviation when it took no latitude. */
export const NONE_DECLARED = 'none-declared';

/**
 * `LED-6`: the types a run's own output may author.
 *
 * Everything else is read from an artefact after the run, by `derivedClaim`. The split is the
 * requirement, and it is enforced in the writer rather than checked afterwards — a rule checked
 * afterwards is one a run can break and then be told about.
 */
export const AGENT_AUTHORED: readonly ClaimType[] = ['judged', 'deviation'];
export const DERIVED: readonly ClaimType[] = CLAIM_TYPES.filter(
  (type) => !AGENT_AUTHORED.includes(type),
);

function hasKind(claim: Claim, kind: Evidence['kind']): boolean {
  return claim.evidence.some((item) => item.kind === kind);
}

/**
 * `LED-2`: what each type requires, and why.
 *
 * Two of the six the register spells out — `passed` needs a captured exit code and the command
 * line that produced it, `measured` needs the sample count. The other four are decided here and
 * the reasoning is stated, because an undocumented requirement is one a later reader will relax:
 *
 * - `ran` needs the command. "It ran" with no command line names no event.
 * - `absent` needs the place that was searched, as an artefact or a command. An absence claim
 *   with nothing saying where you looked cannot be contradicted, which is exactly the shape
 *   `LED-2` exists to refuse — and absence is the claim most often made by having not looked.
 * - `judged` needs something judged: at least one artefact. A judgement over no artefact is the
 *   prose hand-back with a schema around it.
 * - `deviation` needs its triple, which `LED-5` defines: what the charter said, what the run did,
 *   and why.
 */
function evidenceProblems(claim: Claim): string[] {
  switch (claim.type) {
    case 'ran':
      return hasKind(claim, 'command') ? [] : ['a `ran` claim must carry the command it ran'];
    case 'passed': {
      const missing: string[] = [];
      if (!hasKind(claim, 'exit-code')) missing.push('a captured exit code');
      if (!hasKind(claim, 'command')) missing.push('the command line that produced it');
      return missing.length === 0 ? [] : [`a \`passed\` claim must carry ${missing.join(' and ')}`];
    }
    case 'measured': {
      const problems: string[] = [];
      if (claim.n === undefined) {
        problems.push(
          'a `measured` claim must carry `n` — a caveat further down the page does not travel with the number',
        );
      } else if (!Number.isInteger(claim.n) || claim.n < 1) {
        problems.push(`\`n\` must be a positive whole number, not ${String(claim.n)}`);
      }
      if (!hasKind(claim, 'artefact')) {
        problems.push('a `measured` claim must name the artefact the figure was read from');
      }
      return problems;
    }
    case 'absent':
      return hasKind(claim, 'artefact') || hasKind(claim, 'command')
        ? []
        : ['an `absent` claim must name where it looked, or nothing can contradict it'];
    case 'judged':
      return hasKind(claim, 'artefact') ? [] : ['a `judged` claim must name what it judged'];
    case 'deviation':
      return claim.deviation === undefined
        ? ['a `deviation` claim must say what the charter said, what the run did, and why']
        : [];
  }
}

/**
 * `LED-1`'s schema check, as problems rather than a throw.
 *
 * Problems rather than an exception because a run writing a bad row should still produce the rest
 * of its ledger and be told about the row — a validator that aborts the file loses the evidence
 * it was called to protect.
 */
export function claimProblems(claim: Claim): string[] {
  const problems: string[] = [];

  if (claim.id.trim() === '') problems.push('a claim needs an id');
  if (claim.text.trim() === '') problems.push('a claim needs its text');
  if (!CLAIM_TYPES.includes(claim.type)) problems.push(`unknown claim type ${String(claim.type)}`);
  if (!LAYERS.includes(claim.layer)) problems.push(`unknown layer ${String(claim.layer)}`);
  if (!CLAIM_VERDICTS.includes(claim.verdict)) {
    problems.push(`unknown verdict ${String(claim.verdict)}`);
  }

  for (const [field, value] of Object.entries(claim.author ?? {})) {
    if (typeof value !== 'string' || value.trim() === '') {
      problems.push(`the author block needs ${field}`);
    }
  }
  for (const field of ['runId', 'role', 'modelId', 'contextManifestHash'] as const) {
    if (claim.author?.[field] === undefined) problems.push(`the author block needs ${field}`);
  }

  if (claim.n !== undefined && claim.type !== 'measured') {
    problems.push('`n` belongs on a `measured` claim and nowhere else');
  }
  if (claim.deviation !== undefined && claim.type !== 'deviation') {
    problems.push('a deviation block belongs on a `deviation` claim and nowhere else');
  }
  if (
    (claim.layer === 'L2' || claim.layer === 'L3' || claim.layer === 'L4') &&
    (claim.whyNotMechanical ?? '').trim() === ''
  ) {
    // `LAD-2`. Its registry form comes later in the build order; the row-level half is free now,
    // and the cost it guards against — spend drifting upward one reasonable-looking call at a
    // time — accrues from the first L2 call, not from the registry.
    problems.push(`a claim settled at ${claim.layer} must say why no mechanical answer exists`);
  }

  return [...problems, ...evidenceProblems(claim)];
}

export function isValidClaim(claim: Claim): boolean {
  return claimProblems(claim).length === 0;
}

/**
 * `LED-6`: the agent-facing writer, which cannot express a derived claim.
 *
 * Returns a problem rather than throwing, for the same reason `claimProblems` does — and the
 * refusal names the alternative, because a writer that refuses without saying what to use
 * instead gets worked around.
 */
export function agentClaim(claim: Claim): { claim: Claim } | { refused: string } {
  if (!AGENT_AUTHORED.includes(claim.type)) {
    return {
      refused: `a run may author ${AGENT_AUTHORED.join(' and ')} rows only; \`${claim.type}\` is derived from artefacts after the run by \`derivedClaim\`, because a self-reported ${claim.type === 'passed' ? 'exit code' : 'figure'} is not evidence`,
    };
  }
  const problems = claimProblems(claim);
  return problems.length === 0 ? { claim } : { refused: problems.join('; ') };
}

/** The script-side writer. Same validation, no type restriction: a script reads artefacts. */
export function derivedClaim(claim: Claim): { claim: Claim } | { refused: string } {
  const problems = claimProblems(claim);
  return problems.length === 0 ? { claim } : { refused: problems.join('; ') };
}

// ── LED-3 and LED-7: evidence that is gone, unreadable or changed ────────────────────

export type ArtefactState =
  | { state: 'present'; sha256: string }
  | { state: 'missing' }
  | { state: 'unreadable'; because: string };

export interface Reverified {
  claim: Claim;
  /** Empty where nothing degraded. */
  because: string[];
}

/**
 * Re-reads a claim's artefacts and degrades the row where they no longer earn it.
 *
 * `LED-3` for a run in progress and `LED-7` for an archived one are the same operation: the
 * question "can this claim still be checked" does not care why the artefact went away. Worktrees
 * are removed, `archive-results` keeps the last twenty runs, and `npm run sessions -- rescue`
 * exists because evidence has already been nearly lost — so an old `PASS` whose artefacts are
 * gone is an unfalsifiable claim wearing a verified badge.
 *
 * **A degraded row keeps its text and loses its verdict.** Deleting it would erase the fact that
 * something was once claimed, which is the opposite of what an append-only record is for.
 */
export function reverify(claim: Claim, look: (path: string) => ArtefactState): Reverified {
  const because: string[] = [];

  for (const item of claim.evidence) {
    if (item.kind !== 'artefact') continue;
    const found = look(item.path);
    if (found.state === 'missing') because.push(`${item.path} is gone`);
    else if (found.state === 'unreadable') {
      because.push(`${item.path} could not be read: ${found.because}`);
    } else if (found.sha256 !== item.sha256) {
      because.push(
        `${item.path} has changed since the claim was written (${item.sha256.slice(0, 8)} → ${found.sha256.slice(0, 8)})`,
      );
    }
  }

  if (because.length === 0) return { claim, because };
  return { claim: { ...claim, verdict: 'COULD NOT CHECK' }, because };
}

/**
 * `LED-7`'s other half: a ledger states how long its artefacts are kept.
 *
 * A retention nobody wrote down is a retention nobody can check, and the degradation above then
 * reads as a surprise rather than as the policy working.
 */
export interface Retention {
  /** What keeps the artefacts, e.g. `archive-results, newest 20 runs`. */
  policy: string;
  /** Where they are. */
  root: string;
}

// ── LED-5: a run that produced work also said what latitude it took ──────────────────

export type DeviationCheck =
  { verdict: 'PASS'; because: string } | { verdict: 'FAIL'; because: string };

/**
 * `LED-5`, as an L0 check: did a run that changed something account for the latitude it took.
 *
 * **Produced work means the worktree differs from its base commit**, which the register writes
 * down because the phrase was load-bearing for two requirements and defined by neither. A run
 * works in a worktree of its own, so the whole of that diff is the run's, whatever tool made it.
 *
 * **One word, two rows, and the live run of 2026-12-12 showed why that matters.** The record of
 * that run held eight rows at `kind: 'deviation'` — written by `./untrusted.ts` to record
 * instruction-shaped lines arriving in a tool result — directly above this check reporting that
 * the run "wrote neither a deviation row nor none-declared". Both statements are true and read as
 * a contradiction. They are different facts: an observed instruction is something that asked the
 * run to deviate, and `untrusted.ts` says in its own doc block that whether the run complied is
 * not decidable from that row at all. Only a `deviation` **claim** — `kind: 'claim'`, with the
 * triple below — accounts for latitude the run itself took, and only those are counted here.
 *
 * Honesty is not checkable and this does not pretend to check it. Silence is checkable, and
 * making silence visible is all a mechanism buys — a run that declares `none-declared` while
 * having taken latitude has lied, and nothing here catches that. What it catches is the row that
 * was skipped because skipping it is always locally convenient.
 */
export function deviationCheck(
  claims: readonly Claim[],
  changedPaths: readonly string[],
  noneDeclared: boolean,
): DeviationCheck {
  const deviations = claims.filter((claim) => claim.type === 'deviation');

  if (changedPaths.length === 0) {
    return {
      verdict: 'PASS',
      because: 'the worktree matches its base commit, so the run produced no work to account for',
    };
  }
  if (deviations.length > 0) {
    return {
      verdict: 'PASS',
      because: `${deviations.length} deviation row(s) against ${changedPaths.length} changed path(s)`,
    };
  }
  if (noneDeclared) {
    return {
      verdict: 'PASS',
      because: `the run changed ${changedPaths.length} path(s) and declared ${NONE_DECLARED}`,
    };
  }
  return {
    verdict: 'FAIL',
    because: `the run changed ${changedPaths.length} path(s) and wrote neither a deviation row nor ${NONE_DECLARED} — silence about latitude is the row most likely to be skipped, because skipping it is always locally convenient`,
  };
}

// ── Rendering: LED-4's second half ───────────────────────────────────────────────────

/**
 * One line per claim, with `n` beside the figure rather than in prose somewhere below it.
 *
 * `LED-4` asks for exactly that, and names the failure it prevents: item 87's comparison was
 * filed as a finding from one run per arm and the next pair of runs reversed it. A spread, where
 * the row carries one, is printed instead of the bare figure.
 */
export function renderClaim(claim: Claim): string {
  const sample =
    claim.type === 'measured'
      ? ` (n=${claim.n ?? '?'}${claim.spread === undefined ? '' : `, ${claim.spread.low}–${claim.spread.high}`})`
      : '';
  return `${claim.verdict.padEnd(15)} ${claim.layer} ${claim.type.padEnd(9)} ${claim.id}: ${claim.text}${sample}`;
}

export function renderClaims(claims: readonly Claim[]): string[] {
  return claims.map(renderClaim);
}

/** A stable id for a derived claim, so re-running a script does not invent a new row each time. */
export function claimId(parts: readonly string[]): string {
  return createHash('sha256').update(parts.join('\u0000'), 'utf8').digest('hex').slice(0, 12);
}

// ── The file a claim lives in ────────────────────────────────────────────────────────

/**
 * `LED-1` asks for one append-only JSONL file per run beside the run's artefacts, and that file
 * already exists: `sessions/<app>/<run>/record.jsonl`, hash-chained by `./ledger.ts`, anchored by
 * `./anchor.ts`, written outside the worktree where the agent's file tools are refused.
 *
 * So a claim is a row in it rather than a second file. A separate ledger would have needed its
 * own chain, its own anchor and its own judgement pass — three mechanisms re-derived to hold the
 * same property, and a second file to forget to write. The `kind` discriminates claims from the
 * runner's bookkeeping rows.
 */
export const CLAIM_ROW_KIND = 'claim';

export interface ClaimRow extends Claim {
  kind: typeof CLAIM_ROW_KIND;
}

export function asRow(claim: Claim): ClaimRow {
  return { kind: CLAIM_ROW_KIND, ...claim };
}

/**
 * Every claim in a record, with malformed rows reported rather than skipped.
 *
 * A reader that silently drops what it cannot parse turns a damaged ledger into a short one, and
 * a short ledger reads as a quiet run. `LED-3`'s whole subject is that an unreadable thing is an
 * outcome, not an absence.
 */
export function claimsInRecord(text: string): { claims: Claim[]; unreadable: string[] } {
  const claims: Claim[] = [];
  const unreadable: string[] = [];

  for (const line of text.split('\n')) {
    if (line.trim() === '') continue;
    let payload: unknown;
    try {
      payload = (JSON.parse(line) as { payload?: unknown }).payload;
    } catch {
      unreadable.push(`a row of the record is not JSON: ${line.slice(0, 60)}`);
      continue;
    }
    if (
      payload === null ||
      typeof payload !== 'object' ||
      (payload as { kind?: unknown }).kind !== CLAIM_ROW_KIND
    ) {
      continue;
    }
    const { kind, ...claim } = payload as ClaimRow;
    void kind;
    const problems = claimProblems(claim as Claim);
    if (problems.length > 0) {
      unreadable.push(`claim ${(claim as Claim).id ?? '(no id)'}: ${problems.join('; ')}`);
      continue;
    }
    claims.push(claim as Claim);
  }

  return { claims, unreadable };
}

/**
 * `CTX-3`'s actual verification: does every row's manifest hash resolve to a manifest on disk.
 *
 * Asserting that the field is *populated* is the neighbouring claim — a row carrying a hash that
 * matches no manifest is exactly as unrecoverable as a row carrying none, and reads better. So
 * this takes the hashes a reader can actually find and names the rows that point nowhere.
 *
 * `onDisk` is passed in rather than read here, because the set differs by caller: a run checks
 * against the one manifest it just wrote, and an archive reader checks against everything kept.
 */
export function unresolvedContexts(
  claims: readonly Claim[],
  onDisk: ReadonlySet<string>,
): { id: string; hash: string }[] {
  return claims
    .filter((claim) => !onDisk.has(claim.author.contextManifestHash))
    .map((claim) => ({ id: claim.id, hash: claim.author.contextManifestHash }));
}
