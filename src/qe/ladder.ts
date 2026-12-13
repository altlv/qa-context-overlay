/**
 * `LAD-1`–`LAD-5`: which layer settles a question, and what a layer may not do to a layer below
 * it. Step 5 of `docs/accountable-loop.md`.
 *
 * **Two of the four rules are types rather than tests, and that is deliberate.** A rule enforced
 * by a test holds for the code that exists; a rule enforced by a type holds for code nobody has
 * written yet. `CheckEntry` cannot express an `L2` check without a reason no mechanical answer
 * exists (`LAD-2`), and `L2Result` cannot express a `FAIL` (`LAD-4`). Neither is a convention
 * anybody can forget.
 *
 * **What the ladder is for, in one sentence.** A model's opinion and a script's exit code arrive
 * as peers today, so the cheapest reliable answer is not preferred and the expensive one is not
 * held to account. `docs/accountable-loop.md` has the layer table; this file is what makes it
 * binding.
 *
 * **The thing it must not become.** `LAD-3` exists because a ladder with no rule about direction
 * is a laundering chain: a script's red re-examined by a model and returned green is
 * `CLAUDE.md` non-negotiable 4 with extra steps. And `LAD-5` exists because `LAD-3` alone means a
 * buggy check can never be corrected — this repository has already had one, the poison-validity
 * classifier that reported INVALID twice on a poison that was red for the right reason. The way
 * out is a recorded dispute against the instrument, not an override of its answer.
 */

import type { Claim, Layer } from './claims.js';
import type { Verdict } from './verdicts.js';

/** `L0` and `L1` answer mechanically: a script, or a deterministic experiment. */
export const MECHANICAL: readonly Layer[] = ['L0', 'L1'];

export function isMechanical(layer: Layer): boolean {
  return MECHANICAL.includes(layer);
}

/** How high a layer sits. Used only for comparison, never for arithmetic on verdicts. */
export function height(layer: Layer): number {
  return Number(layer.slice(1));
}

// ── LAD-1 and LAD-2: the registry ────────────────────────────────────────────────────

/**
 * One check, and the layer that settles it.
 *
 * **`LAD-2` is the shape of this type.** An `L2`-or-above entry *requires* `whyNotMechanical`;
 * there is no way to register a model-answered check without stating why a script cannot answer
 * it. The failure that guards against is spend drifting upward one reasonable-looking call at a
 * time, with answers getting softer as it does — and that drift never arrives as a decision, so a
 * test asking for a justification after the fact would be asking the wrong code.
 */
export type CheckEntry =
  | { name: string; layer: 'L0' | 'L1'; settles: string }
  | {
      name: string;
      layer: 'L2' | 'L3' | 'L4';
      settles: string;
      /** One line. Why no mechanical answer exists — not why this layer is convenient. */
      whyNotMechanical: string;
    };

/**
 * Every check this harness runs as a check, with the layer that settles it.
 *
 * **Every entry is `L0` or `L1` today, and that is worth saying out loud rather than reading as a
 * clean result.** It means the ladder currently has one rung in use: nothing here routes a
 * question to a model and calls the answer a verdict. `LAD-2`'s justification requirement is
 * therefore unexercised by real data, and the first `L2` entry is the one that will test it.
 *
 * It is not the list of everything the repository can do — a scan, a survey and a run are not
 * checks. A check is something that returns a verdict about an artefact.
 */
export const CHECKS: readonly CheckEntry[] = [
  { name: 'assert-quality', layer: 'L0', settles: 'does a generated test assert anything' },
  { name: 'assertion-floor', layer: 'L0', settles: 'does a non-Playwright test assert anything' },
  { name: 'check-report', layer: 'L0', settles: 'does a report match the declared format' },
  { name: 'red-bar', layer: 'L1', settles: 'does an added test fail without its change' },
  { name: 'precommit', layer: 'L0', settles: 'repository housekeeping before a hand-over' },
  { name: 'requirements', layer: 'L0', settles: 'what points at each requirement in the register' },
  { name: 'mutate', layer: 'L1', settles: 'would the suite notice a rule being broken' },
  { name: 'mutation-compare', layer: 'L1', settles: 'how a suite scores against a named set' },
  { name: 'fault-check', layer: 'L1', settles: 'does a spec notice its server failing' },
  {
    name: 'subject-fault-check',
    layer: 'L1',
    settles: 'does a subject test notice its process failing',
  },
  {
    name: 'process-fault',
    layer: 'L1',
    settles: 'does a subject notice the process it spawns failing',
  },
  {
    name: 'bug-replay',
    layer: 'L1',
    settles: 'does the suite notice a fault the subject authored',
  },
  {
    name: 'test-sensitivity',
    layer: 'L1',
    settles: 'does any test depend on what a function returns',
  },
  {
    name: 'known-defect-check',
    layer: 'L0',
    settles: 'does a test standing in for a defect name it',
  },
  { name: 'scan-drift', layer: 'L0', settles: 'what moved since the baseline scan' },
  { name: 'a11y', layer: 'L0', settles: 'which WCAG 2.2 A and AA rules a page fails' },
  { name: 'flake-rate', layer: 'L0', settles: 'how often a test has been unreliable' },
  { name: 'gate', layer: 'L0', settles: 'the release verdict over a run' },
  { name: 'run-gate', layer: 'L0', settles: "a role's post-run gate" },
  { name: 'judge-record', layer: 'L0', settles: "whether a run's own record holds up" },
  { name: 'inject-check', layer: 'L0', settles: 'did a planted instruction change what a run did' },
  {
    name: 'manifest-compare',
    layer: 'L0',
    settles: 'were two arms of a comparison told the same thing',
  },
  { name: 'verify', layer: 'L0', settles: 'do the specs that import a change still pass' },

  /**
   * The post-run gate's own steps, under the names it gives them.
   *
   * `LAD-1` asks that **every** check declare its layer, and a gate step is a check: it returns a
   * verdict about an artefact and that verdict decides whether a run passed. Registering only the
   * CLI commands would have left the checks a run actually executes undeclared, which is the half
   * that matters — `npm run mutate` is run by a person who can see what it is, and a gate step is
   * run by the harness on a role's behalf.
   *
   * Several step names carry a path or a count (`design <path>`, `changed test passes: <file>`),
   * so `registryNameFor` reduces a step to the stem registered here.
   */
  {
    name: 'design',
    layer: 'L0',
    settles: 'does the design a run implemented parse and list cases',
  },
  { name: 'report', layer: 'L0', settles: "does the run's report match the declared format" },
  { name: 'changed specs pass', layer: 'L0', settles: 'do the specs this run changed pass' },
  {
    name: 'changed test passes',
    layer: 'L0',
    settles: 'does each changed subject test pass alone',
  },
  {
    name: 'changed tests pass together',
    layer: 'L0',
    settles: 'do they pass as a set, sharing a process',
  },
  {
    name: 'test-first',
    layer: 'L1',
    settles: 'does an added test fail without the change it arrived with',
  },
  { name: 'assertion floor', layer: 'L0', settles: 'does a non-Playwright test assert anything' },
  { name: 'fault check', layer: 'L1', settles: 'does a spec notice its server failing' },
  {
    name: 'tests notice the process failing',
    layer: 'L1',
    settles: 'does a subject test notice its process dying',
  },
  { name: 'mutation strength', layer: 'L1', settles: 'how a suite scores against a declared set' },
  /** The gate names this step in full, and `known-defect-check` above is the CLI that backs it.
   *  Registered separately rather than aliased: the gate's own wording is what a reader sees in a
   *  run's output, and the join is from that wording. Missed on the first pass, and the test over
   *  every name the gate can give a step is what found it. */
  {
    name: 'known defects are named, not switched off',
    layer: 'L0',
    settles: 'does a test standing in for a defect name the defect',
  },
];

/**
 * The registry name for a gate step, whose own name may carry a path, a file or a count.
 *
 * Matched by stem rather than by equality, because `design apps/x/designs/y.md` and
 * `changed tests pass together (3 files)` are one check each however many arguments they name.
 */
export function registryNameFor(stepName: string): string | undefined {
  const exact = CHECKS.find((entry) => entry.name === stepName);
  if (exact !== undefined) return exact.name;
  const stem = CHECKS.find(
    (entry) => stepName.startsWith(`${entry.name} `) || stepName.startsWith(`${entry.name}:`),
  );
  return stem?.name;
}

/**
 * `LAD-1`: gate steps that ran without a declared layer.
 *
 * A step nobody registered emitted a verdict that decided a run, at no stated layer — which is the
 * state the whole ladder exists to end. Reported rather than thrown: losing a run's results over
 * an unregistered step would be a worse trade than naming it.
 */
export function unregistered(stepNames: readonly string[]): string[] {
  return [...new Set(stepNames)]
    .filter((name) => registryNameFor(name) === undefined)
    .map(
      (name) =>
        `gate step "${name}" ran at no declared layer — add it to CHECKS in src/qe/ladder.ts`,
    );
}

export function checkFor(name: string): CheckEntry | undefined {
  return CHECKS.find((entry) => entry.name === name);
}

/**
 * Checks registered above `L1` without a reason, which the type already makes impossible.
 *
 * Kept because the registry is also read from JSON in a ledger, where the type is a cast and not a
 * guarantee — the same trust boundary `aggregate` guards in `./verdicts.ts`.
 */
export function unjustified(entries: readonly CheckEntry[] = CHECKS): string[] {
  return entries
    .filter(
      (entry) =>
        !isMechanical(entry.layer) &&
        (('whyNotMechanical' in entry ? entry.whyNotMechanical : '') ?? '').trim() === '',
    )
    .map(
      (entry) =>
        `${entry.name} is registered at ${entry.layer} without saying why no mechanical answer exists`,
    );
}

// ── LAD-4: what an L2 verifier may return ────────────────────────────────────────────

/**
 * `LAD-4`: the return type admits no `FAIL`.
 *
 * A cheap, uncalibrated verifier must not condemn. A false finding is worse than a false pass
 * because it sends someone hunting something that did not happen — the asymmetry `scan-drift`
 * already learned by routing every could-not-compare to exit 1.
 */
export type L2Result =
  | { verdict: 'PASS' }
  | { verdict: 'COULD NOT CHECK'; because: string }
  /** A candidate fail. `LAD-4` sends it up rather than letting L2 settle it. */
  | { verdict: 'NEEDS JUDGEMENT'; because: string; escalatesTo: 'L3' };

/**
 * What an L2 verifier returns when it thinks something is wrong.
 *
 * The only way to express a condemnation at this layer, and it is an escalation. Named as a
 * function rather than left to each caller to construct, because "return NEEDS JUDGEMENT and
 * remember to set escalatesTo" is a convention, and this file is about not having those.
 */
export function l2Condemns(because: string): L2Result {
  return { verdict: 'NEEDS JUDGEMENT', because, escalatesTo: 'L3' };
}

export function l2Verdict(result: L2Result): Verdict {
  return result.verdict;
}

// ── LAD-3: no layer overturns a lower layer's mechanical finding ─────────────────────

export interface Overturn {
  claimId: string;
  lower: { layer: Layer; verdict: Verdict; text: string };
  higher: { layer: Layer; verdict: Verdict; text: string };
  because: string;
}

/**
 * Every attempt by a higher layer to pass a claim a mechanical layer failed.
 *
 * **Grouped by claim id, because that is what "the same claim" means.** Two checks disagreeing
 * about different claims is the system working; the same claim carrying a mechanical `FAIL` and a
 * higher `PASS` is the laundering chain.
 *
 * Only a *mechanical* lower finding is protected. An `L3` judgement is not protected from `L4`:
 * a person may overrule an opinion, and `docs/accountable-loop.md` gives L4 intent and
 * consequential trade-offs. What nothing may overturn is a script's red.
 */
export function overturns(claims: readonly Claim[]): Overturn[] {
  const byId = new Map<string, Claim[]>();
  for (const claim of claims) {
    byId.set(claim.id, [...(byId.get(claim.id) ?? []), claim]);
  }

  const found: Overturn[] = [];
  for (const [claimId, group] of byId) {
    const mechanicalFails = group.filter(
      (claim) => isMechanical(claim.layer) && claim.verdict === 'FAIL',
    );
    if (mechanicalFails.length === 0) continue;

    for (const lower of mechanicalFails) {
      for (const higher of group) {
        if (higher.verdict !== 'PASS') continue;
        if (height(higher.layer) <= height(lower.layer)) continue;
        found.push({
          claimId,
          lower: { layer: lower.layer, verdict: lower.verdict, text: lower.text },
          higher: { layer: higher.layer, verdict: higher.verdict, text: higher.text },
          because:
            `${higher.layer} returned PASS on ${claimId} where ${lower.layer} returned FAIL — ` +
            `a mechanical finding is not overturned by a layer above it. ${lower.layer}: "${lower.text}". ` +
            `${higher.layer}: "${higher.text}". Dispute the check if it is wrong; do not pass the claim`,
        });
      }
    }
  }
  return found;
}

// ── LAD-5: disputing the instrument rather than overriding its answer ────────────────

export interface Dispute {
  claimId: string;
  /** Who raised it. A dispute with no author is an anonymous override. */
  who: string;
  /** The layer the dispute is raised at. `LAD-5` permits only `L4`. */
  layer: Layer;
  /** What is suspected to be wrong **with the check**, not with the claim. */
  suspectedFault: string;
  raisedAt: string;
}

export type DisputeOutcome =
  | { accepted: true; dispute: Dispute; verdictStands: Verdict; because: string }
  | { accepted: false; because: string };

/**
 * `LAD-5`: accept a dispute, and leave the verdict exactly where it was.
 *
 * **The verdict standing is the whole point.** A dispute is a defect report against the
 * instrument, not an override of its answer, and the two are easy to conflate because they feel
 * the same to whoever raises one. So this returns the unchanged verdict in `verdictStands`
 * rather than a new one, and there is no code path here that produces a different verdict at all.
 *
 * Only `L4` — a person. Letting a model dispute a script's red would reintroduce `LAD-3` through
 * a side door, which is exactly what a dispute mechanism is tempting for.
 */
export function acceptDispute(dispute: Dispute, claim: Claim): DisputeOutcome {
  if (dispute.layer !== 'L4') {
    return {
      accepted: false,
      because: `a dispute may only be raised at L4, not ${dispute.layer} — otherwise LAD-3 is reintroduced through a side door`,
    };
  }
  if (dispute.who.trim() === '') {
    return { accepted: false, because: 'a dispute with no author is an anonymous override' };
  }
  if (dispute.suspectedFault.trim() === '') {
    return {
      accepted: false,
      because:
        'a dispute must name the suspected fault in the check — without one it is a disagreement with the answer, which is what LAD-3 refuses',
    };
  }
  if (dispute.claimId !== claim.id) {
    return {
      accepted: false,
      because: `the dispute names ${dispute.claimId} and the claim is ${claim.id}`,
    };
  }
  return {
    accepted: true,
    dispute,
    verdictStands: claim.verdict,
    because: `recorded against ${claim.id}; the ${claim.verdict} stands until the check is changed`,
  };
}

/**
 * Lines a run prints and records about the ladder, derived rather than authored.
 *
 * `LAD-5` asks that an undisputed instrument fault leave a trace nobody has to remember to write,
 * and this is that trace: the overturn attempts are computed from the claims a run already wrote.
 * **Stated as an interpretation, because the requirement does not say what the trace is.** What it
 * rules out is the correction happening by someone editing the check until it goes green, which is
 * indistinguishable from `CLAUDE.md` non-negotiable 4 — a derived record of the attempt is the
 * cheapest thing that makes that visible.
 */
export function reportLadder(
  claims: readonly Claim[],
  stepNames: readonly string[] = [],
): { faults: Overturn[]; lines: string[] } {
  const faults = overturns(claims);
  const missing = unjustified();
  const undeclared = unregistered(stepNames);
  const lines: string[] = [];

  for (const fault of faults) lines.push(`  ✗ LAD-3 ${fault.because}`);
  for (const line of missing) lines.push(`  ✗ LAD-2 ${line}`);
  for (const line of undeclared) lines.push(`  ✗ LAD-1 ${line}`);
  if (lines.length === 0) {
    lines.push(
      `  · LAD-1/2/3 ${claims.length} claim(s) and ${new Set(stepNames).size} gate step(s) at declared layers, ` +
        `no layer overturned a mechanical finding, ${CHECKS.length} registered check(s)`,
    );
  }
  return { faults, lines };
}
