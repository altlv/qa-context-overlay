/**
 * `LED-6`: the claims a script can derive from a finished run's artefacts, so the agent writes
 * none of them.
 *
 * Every figure here is read from a file the runner already wrote, and every row carries the
 * context manifest hash, which is `CTX-3` — the link that stops a claim outliving the context
 * that produced it.
 *
 * **`LED-2` refused a claim on its first use, and the refusal was a finding about the gate.**
 * A `passed` claim must carry a captured exit code and the command line that produced it, and
 * `GateRecord.steps` carried `{ name, passed, output }` — the gate had been spawning real
 * processes with real exit codes and discarding both at the one site that writes that row. It
 * records them now, so a gate step earns a `passed` claim instead of being judged.
 *
 * **A step that was stopped still earns nothing, and that is the point.** `PatienceResult.code`
 * is `null` where a step was killed for silence rather than finishing, and null is not zero and
 * not one. Such a step produces no `passed` row and is named in `gateShortfall` — folding it into
 * a failure would report a check that never finished as a check that failed, which is the false
 * finding `scan-drift` already made once.
 *
 * **Every figure from one run carries `n=1`.** Not as a caveat — as the field `LED-4` requires.
 * The same role, charter and target has produced 0, 2, 4, 5, 9, 12 and 13 state-changing actions
 * across seven runs, so a single run's number says almost nothing and must not be written as
 * though it did.
 */

import { claimId, derivedClaim, type Author, type Claim, type Evidence } from './claims.js';

export interface ArtefactRef {
  path: string;
  sha256: string;
}

export interface GateStepFacts {
  name: string;
  passed: boolean;
  command: string;
  /** `null` where the step was stopped rather than finished. */
  exitCode: number | null;
}

export interface RunFacts {
  author: Author;
  /** The command line that started the run. */
  invocation: string;
  /** The gate record on disk, hashed. `null` where none was written. */
  gateFile: ArtefactRef | null;
  gate: { passed: boolean; steps: number; failed: number; problems: number; notRun: number } | null;
  /** Every step the gate ran, with what it ran and what came back. */
  gateSteps: readonly GateStepFacts[];
  /** The tool ledger on disk, hashed, and how many calls it holds. */
  toolLedger: (ArtefactRef & { calls: number }) | null;
  /** What the worktree changed. Evidence for `LED-5`, and a figure in its own right. */
  changedPaths: readonly string[];
  /** Spend and duration, where the SDK reported them. `null` is `NOT RUN`, never 0. */
  spentUsd: number | null;
  durationSeconds: number | null;
}

/**
 * What `LED-2` would not let us claim, named so it is not quietly absent.
 *
 * Only the steps that captured no exit code — stopped rather than finished. Everything else now
 * earns a `passed` row, so a shortfall here is about those steps and not about the record shape.
 */
export function gateShortfall(facts: RunFacts): string | null {
  const stopped = facts.gateSteps.filter((step) => step.exitCode === null);
  if (stopped.length === 0) return null;
  return (
    `no \`passed\` row for ${stopped.length} gate step(s) that captured no exit code — ` +
    `${stopped.map((step) => step.name).join(', ')}. A stopped step returned nothing, and ` +
    'nothing is not zero and not one'
  );
}

function measured(
  author: Author,
  id: string[],
  text: string,
  value: number,
  from: Evidence[],
): Claim | null {
  const built = derivedClaim({
    id: claimId(id),
    text: `${text}: ${value}`,
    type: 'measured',
    evidence: from,
    layer: 'L0',
    verdict: 'PASS',
    author,
    // One run is one sample. `LED-4` wants this in the row, and rule 1b is why.
    n: 1,
  });
  return 'claim' in built ? built.claim : null;
}

/**
 * The rows a finished run earns.
 *
 * A fact that is absent produces no row rather than a row with a zero in it: `spentUsd` of `null`
 * means the run was killed before the SDK reported a cost, and writing `0` would claim it was
 * free. That is the fold-an-unknown-into-a-known failure the verdict set exists to prevent.
 */
export function derivedClaims(facts: RunFacts): { claims: Claim[]; refused: string[] } {
  const claims: Claim[] = [];
  const refused: string[] = [];
  const keep = (claim: Claim | null, what: string): void => {
    if (claim === null) refused.push(what);
    else claims.push(claim);
  };

  const ran = derivedClaim({
    id: claimId(['ran', facts.author.runId]),
    text: `the run executed as ${facts.invocation}`,
    type: 'ran',
    evidence: [{ kind: 'command', command: facts.invocation }],
    layer: 'L0',
    verdict: 'PASS',
    author: facts.author,
  });
  keep('claim' in ran ? ran.claim : null, 'the `ran` row');

  if (facts.gateFile !== null && facts.gate !== null) {
    const evidence: Evidence[] = [
      { kind: 'artefact', path: facts.gateFile.path, sha256: facts.gateFile.sha256 },
    ];
    keep(
      measured(
        facts.author,
        ['gate-steps', facts.author.runId],
        'gate steps that did not pass',
        facts.gate.failed,
        evidence,
      ),
      'the gate-step figure',
    );
    /**
     * The gate's own verdict, still `judged` at `L0` and still not `passed`, now for a narrower
     * reason than before.
     *
     * The steps earn their own `passed` rows above. This row is the gate's overall verdict, which
     * folds in `problems` and `notRun` as well — neither of which is an exit code — so it remains
     * a reading over `gate.json` rather than a captured result. `LAD-2`'s line is required above
     * L1 and this sits at L0, where the reading is a script's.
     */
    const verdict = derivedClaim({
      id: claimId(['gate', facts.author.runId]),
      text: `the post-run gate ${facts.gate.passed ? 'passed' : 'did not pass'} — ${facts.gate.steps} step(s), ${facts.gate.problems} problem(s), ${facts.gate.notRun} not run`,
      type: 'judged',
      evidence,
      layer: 'L0',
      verdict: facts.gate.passed ? 'PASS' : 'FAIL',
      author: facts.author,
    });
    keep('claim' in verdict ? verdict.claim : null, "the gate's verdict row");
  }

  /**
   * One `passed` row per gate step that finished, carrying the argv and the code.
   *
   * One row per step rather than one for the gate: a gate with four green steps and one red is
   * five claims, and collapsing them would lose which command the red one was — the thing a
   * person reads a record to find out.
   */
  for (const step of facts.gateSteps) {
    if (step.exitCode === null) continue;
    const row = derivedClaim({
      id: claimId(['gate-step', facts.author.runId, step.name]),
      text: `${step.name} ${step.passed ? 'passed' : 'did not pass'} (exit ${step.exitCode})`,
      type: 'passed',
      evidence: [
        { kind: 'command', command: step.command },
        { kind: 'exit-code', code: step.exitCode },
      ],
      layer: 'L0',
      verdict: step.passed ? 'PASS' : 'FAIL',
      author: facts.author,
    });
    keep('claim' in row ? row.claim : null, `the \`passed\` row for ${step.name}`);
  }

  if (facts.toolLedger !== null) {
    keep(
      measured(
        facts.author,
        ['tool-calls', facts.author.runId],
        'tool calls recorded',
        facts.toolLedger.calls,
        [
          {
            kind: 'artefact',
            path: facts.toolLedger.path,
            sha256: facts.toolLedger.sha256,
          },
        ],
      ),
      'the tool-call figure',
    );
  }

  if (facts.gateFile !== null) {
    keep(
      measured(
        facts.author,
        ['changed', facts.author.runId],
        'paths the worktree changed',
        facts.changedPaths.length,
        [{ kind: 'artefact', path: facts.gateFile.path, sha256: facts.gateFile.sha256 }],
      ),
      'the changed-path figure',
    );
  }

  return { claims, refused };
}
