# Requirements — the accountable loop

What must hold for a verdict from this harness to be worth believing. `docs/accountable-loop.md`
is the architecture and the reasoning; this is the register to build and test against.

**This file states targets, not status.** Nothing here is claimed to be built. A requirement is
met when the command in its **verified by** line prints a result, and where that command does not
exist yet, the line says what would have to run. Dated measurements belong in `.ai/state/PLAN.md`,
which is the only file permitted to say what is true today — the same split `CLAUDE.md` applies to
the capability table, and for the same reason: a status written where nobody re-verifies it rots
in place and is then believed.

**Every requirement names the failure it prevents.** A requirement with no failure behind it is a
preference, and preferences get dropped from the next brief as padding. Where the failure has
already happened in this repository, it is cited rather than invented — those are the requirements
to build first, because their cost is already paid.

**Ids are permanent.** They are referenced from the build order in `docs/accountable-loop.md` and
will be referenced from commit messages. A met requirement keeps its id; it is never renumbered
and never deleted, because a reference to it must still land.

Priority is the build order, not this file's sequence. Groups appear in dependency order.

## The two principles underneath

Groups accumulate; principles are what let a future proposal be judged rather than added.
`HANDOFF.md` is explicit that a string of patches means a broken principle, so the groups below
are only defensible if they reduce to something smaller. They reduce to two:

1. **The system must not be able to lie to itself.** A claim is bound to evidence, evidence
   cannot be edited by the thing it judges, a verdict cannot be represented unless it was
   earned, and the instruments are themselves measured. `LED`, `AUD`, `VER`, `CAL`, `PIN`,
   `DEL` and `CTX` are all this principle.
2. **Authority is declared, narrow, and stoppable.** What an agent may do is written down before
   it runs, enforced by what it holds rather than by what it was told, bounded in spend and
   scope, and interruptible by a person at any moment. `ID`, `INJ`, `SEC`, `STOP`, `FAIL`,
   `SUP`, `LAD` and `QUE` are all this one.

A proposed requirement that serves neither is probably a preference. A failure that neither
explains is the more interesting case, and means one of these two is incomplete.

## How complete this register is

It is not a survey of software risk, and reading it as one is the way it would mislead. Three
sources only: failures this repository has actually had, recorded in `.ai/state/PLAN.md` and
`OUTSOURCING-LESSONS.md`; two conference talks on AI discipline and the cost of review; and the
classes catalogued in the developer-basics checklist at `docs/dev-basics-checklist.md`,
brought into the repository on 2026-11-30 so that a source the register leans on can be audited
from the register.

So it covers what has already gone wrong here and what the industry has already named. It does
**not** cover whatever is specific to a subject nobody has registered yet — and this repository
has measured that gap: registering a second coder subject with a different test stack found four
harness bugs on its first two runs, none of which was visible from the first subject. The
equivalent for this register is that a requirement written from one subject's failures is a
sample of one until a second subject disagrees with it.

Where a figure or a claim here would need measuring, it is written as a target with a
verification line rather than as a finding. Nothing in this file has been measured.

## Preconditions — not improvements

Two tiers, and confusing them is how a safety requirement gets scheduled behind a feature. The
loop below makes verdicts trustworthy. These make the system safe to run at all, and they are
not negotiable against convenience:

`INJ-1` · `AUD-1` · `AUD-2` · `SEC-2` · `STOP-1` · `FAIL-1` · `ID-2`

They were added after the first draft of this register, which assumed throughout that the agent
is honest but fallible and never that **its input is hostile or its own record editable**. That
assumption is wrong in this repository specifically: it points agents at deliberately vulnerable
subjects, reads those pages into the model's context as text, and stores the result as context
that later runs inherit. The reasoning is in the `INJ` and `AUD` groups.

`AUD-1` is first among equals. Every other requirement here is a claim about the ledger, and a
ledger the actor can rewrite supports none of them.

## The minimum viable loop

A register this size is a programme, and a programme is the thing that never ships. These
seven are the loop: built alone, they close the join between claim and evidence and they ration
a person's attention. Everything else in this file improves a loop that already works.

`LED-1` · `LED-2` · `LED-3` · `LED-6` · `VER-1` · `VER-3` · `QUE-1`

All seven are L0 scripts over artefacts the harness already writes. None needs a model, a
provider seam or a calibration set. If the programme stops after them it has still bought the
thing it was for: a verdict that cannot be asserted without the evidence that earns it.

The stopping rule is the same one the discipline frame states — if you will not maintain it, do
not keep it. A requirement below that nobody owns should be deleted from this file rather than
left as an aspiration, because an unowned requirement reads as a plan and functions as a reproach.

## Before implementation starts

Three things are true of this register that a reader starting work should know, because none of
them is visible from the requirement rows themselves.

**Nothing here has been measured, and the only part of this specification that exists as code is
the gate that checks the specification.** `obligationsFor` in `src/qe/housekeeping.ts` asks, on
any change to this file or to `docs/accountable-loop.md`, whether every id still has a build
step and whether a count has been written that will rot. It has tests and a mutation each. Every
other id below is a target.

**Start at step 0, then step 1.** The build order in `docs/accountable-loop.md` is dependency
order, and the precondition tier is first because every step after it reads a ledger and trusts
its input. Within step 0, `AUD-1` comes before the rest: the other requirements are claims about
the ledger, and a ledger the run can rewrite supports none of them.

**A requirement written from one subject's failures is a sample of one.** This repository has
measured that: registering a second coder subject with a different test stack found four harness
bugs on its first two runs, none visible from the first. The equivalent here is that the first
subject to disagree with a requirement below is more informative than the next ten requirements
added to it.

## Where the regress stops

Every checkpoint here is verified by another checkpoint, which invites the obvious question. The
answer is that the chain terminates at L0 code reviewed by a person and held by its own poisons —
`CAL` measures L2 and L3, L0 and L1 are measured by mutation and poison runs, and those runs are
themselves code someone read. That is a floor, not a proof, and it is the same floor the rest of
this repository stands on. Claiming otherwise would be the failure this file exists to prevent.

---

## LED — the claim ledger

The contract. A run's conclusions become typed rows bound to artefacts, and the ledger is what
gets read. Prose summaries remain welcome and carry no authority.

**LED-1 — Every claim a run wants believed is a ledger row.**
One append-only JSONL file per run, beside the run's existing artefacts. A row carries: claim id,
claim text, claim type, the artefact references that earn it, the ladder layer that verified it,
the verdict, and the author block (run id, role, model id, context manifest hash).
_Prevents:_ a conclusion that outlives the evidence for it. Today a claim and its evidence are
joined only by the sentence someone wrote, so the join cannot be checked and cannot be broken
visibly.
_Verified by:_ a schema check over every ledger file written by a run; a row failing the schema
fails the run.

**LED-2 — Claim types are a closed set, and each declares what evidence can earn it.**
`ran` · `passed` · `measured` · `absent` · `judged` · `deviation`. Each type names the evidence
kinds that satisfy it — for example `passed` requires a captured exit code and the command line
that produced it, and `measured` requires the sample count.
_Prevents:_ the claim nobody can check, which is the shape every false hand-back in
`OUTSOURCING-LESSONS.md` took. An open vocabulary means a run can invent a claim type that no
evidence could ever contradict.
_Verified by:_ a unit test asserting the type set and its evidence requirements, and a rejection
test per type with the evidence removed.

**LED-3 — A claim whose evidence is missing, unreadable or hash-mismatched is written as
`COULD NOT CHECK`, never dropped and never passed.**
_Prevents:_ the two opposite failures already recorded here — a false pass (a function returning
`{ type: 'pass' }` having verified nothing) and a false finding (`scan-drift` routing every
could-not-compare to exit 1, sending someone hunting a change that was never measured).
_Verified by:_ poison runs that remove, corrupt and truncate a referenced artefact, asserting
`COULD NOT CHECK` in each case and that the run's overall verdict is not `PASS`.

**LED-4 — Every figure carries its sample count in the row, not in prose beside it.**
A `measured` row without `n` is invalid. Where a spread is known, the row carries the spread
rather than the mean.
_Prevents:_ `CLAUDE.md` rule 1b's failure, which has already happened: item 87's comparison was
filed as a finding from one run per arm, and the next pair of runs reversed it. A caveat further
down the page does not travel with the number; a field does.
_Verified by:_ schema rejection of a `measured` row with no `n`; a test that a report rendered
from the ledger prints `n` adjacent to every figure.

**LED-5 — A run that produced work also produced `deviation` rows, or explicitly declared none.**
A deviation names what the charter said, what the run did instead, and why.
**Produced work means its worktree differs from its base commit**, as `worktreeChanges()` in
`src/qe/run-worktree.ts` reports: a run works in a worktree of its own, so the whole of that diff
is the run's, by construction and whatever tool made it. Written down because this phrase was
load-bearing for two requirements and defined by neither, which is how a term that reads as
obvious turns out not to be.
_Prevents:_ silent latitude. This is the hand-over obligation from the discipline frame — what
freedoms the agent took and why — and it is the row most likely to be skipped, because skipping it
is always locally convenient.
_Verified by:_ L0 check that the ledger contains at least one `deviation` row or a `none-declared`
marker. Honesty is not checkable; silence is, and making silence visible is all mechanism buys.

**LED-6 — A claim derivable from an artefact is derived by script, and the agent writes only what
cannot be derived.**
Exit codes, test counts, diff scope, branch, spend and duration are read from artefacts after the
run. The agent writes `judged` and `deviation` rows, and nothing else.
_Prevents:_ two failures at once. The expensive one is cost — making a frontier model emit
structured bookkeeping puts the ledger's volume on the priciest token in the system, for data a
script can read for nothing. The dangerous one is that a self-reported exit code is not evidence,
and a ledger filled by the agent is the prose hand-back again with a schema around it.
_Verified by:_ a test that the derivable row types cannot be written through the agent-facing
writer, and that a run with an empty agent contribution still produces a complete ledger.

**LED-7 — A ledger states its artefact retention, and a row whose evidence has been pruned reads
`COULD NOT CHECK` rather than keeping its original verdict.**
_Prevents:_ a verdict that quietly stops being checkable. Worktrees are removed, `archive-results`
keeps the last twenty runs, and `sessions -- rescue` exists because evidence has already been
nearly lost — so an old `PASS` whose artefacts are gone is an unfalsifiable claim wearing a
verified badge.
_Verified by:_ a re-verification pass over an archived ledger with its artefacts removed,
asserting every affected row degrades.

---

## CTX — context provenance

**CTX-1 — Every run writes a context manifest and a stable hash of it.**
Contents: the skills inlined and their content hashes, the role, the model id, the policy and
environment, the budget limits, the scan or baseline the run was given, and the harness commit.
_Prevents:_ uninvestigable differences between runs. Skills are inlined into the prompt, so a
run's context is reconstructed rather than stored; two runs that differ cannot be compared, which
makes every with-and-without comparison in the plan — item 30 included — unfalsifiable after the
fact.
_Verified by:_ a manifest written by the role runner for every run, and a test that the hash
changes when any skill's text changes and does not change when only the task string does.

**CTX-2 — A comparison between runs declares which manifest fields are under test, and prints
every other field that differs beside its result.**
Differences in a declared-irrelevant field are printed as caveats, not suppressed and not treated
as disqualifying. A difference in a field the comparison claims to hold constant exits non-zero.
_Prevents:_ attributing to a change what was caused by an unnoticed second change — the fault the
plan records against its own earlier figures, and the reason `--skills` exists. The weaker form is
deliberate: an earlier draft of this requirement refused any comparison whose manifests differed
in any field, which would refuse nearly every real comparison, since the harness commit moves
between runs. A rule that fires on everything is removed rather than obeyed.
_Verified by:_ a manifest diff in the comparison path; a test that a differing held-constant field
exits non-zero and a differing declared-irrelevant field prints a caveat and does not.

**CTX-3 — The manifest hash appears in every ledger row's author block.**
_Prevents:_ a claim surviving the context that produced it. A claim is only reproducible if what
the agent was told is recoverable.
_Verified by:_ schema requirement; a test that a row's hash resolves to a manifest on disk.

---

## VER — verdicts that cannot lie

**VER-1 — The verdict set is `PASS` · `FAIL` · `NOT RUN` · `COULD NOT CHECK` ·
`NEEDS JUDGEMENT`, and no other value can be represented.**
_Prevents:_ the silent third state. Every check here that has been wrong was wrong by folding an
unknown into a known — a spawn failure folded into a status code reported eleven tests as
assertion failures when nothing had run.
_Verified by:_ the type admits no other value, and a test asserts each is reachable.

**VER-2 — No type may represent a verdict the code has not earned; `COULD NOT CHECK` is
unreachable from a completed check and `PASS` is unreachable from an incomplete one.**
_Prevents:_ `OUTSOURCING-LESSONS.md` rule 7's failure, which recurred immediately after being
fixed: a function returned a pass having verified nothing, with a comment saying the caller would
correct it, and the caller discarded the value.
_Verified by:_ a test per construction path asserting the unreachable states are unreachable, and
a poison per path.

**VER-3 — A suite or check that did not execute reports `NOT RUN`, distinct from a red result,
and `NOT RUN` never aggregates into `PASS`.**
_Prevents:_ the failure that has cost this repository the most: a suite that could not start
reports the same way an honestly red suite does, which is how the mutation and process-fault steps
appeared to have run against `coursera-rag` when `vitest` was never installed.
_Verified by:_ an unstartable-suite fixture asserting `NOT RUN`; an aggregation test asserting one
`NOT RUN` prevents an overall `PASS`.

**VER-4 — An aggregate verdict names its weakest member.**
_Prevents:_ a green summary over a suite holding known-defect markers or skipped checks — the
`known-defect-check` lesson generalised: a green suite holding three of them is not a green suite.
_Verified by:_ a test that an aggregate containing any non-`PASS` member names that member in its
own output.

---

## GOLD — the labelled set

The failure museum. Buildable today from artefacts already on disk, and nothing can be calibrated
without it.

**Its cost is L4, not clerical, and an earlier draft of this register got that wrong.** Assembling
the cases is mechanical; deciding the correct verdict for each is judgement, and judgement is the
scarcest thing in the system. So the set is built in the cheapest order: cases whose label is
already settled by history first — a gate step that was red and whose cause was then found, a
defect that was independently reproduced, a poison whose correct answer is known by construction —
and only then cases that need a fresh opinion. A set that needs a labelling session before it can
start is a set that does not get built.

**GOLD-1 — A versioned set of labelled cases drawn from this repository's own history, ordered so
that cases with a settled label come first.**
Each case: the input artefact, the correct verdict, who labelled it, and whether the label came
from history or from a fresh opinion. Sources already on disk, with no count written here because
a count in a durable file rots: the archived `exploratory-tester` sessions (`npm run sessions`
prints what is kept), the red gate steps under `sessions/`, the `mcpa` defects recorded in the
plan, the repaired scan-drift hand-over, the `countdown-timer` signature.
_Prevents:_ calibration against invented cases. A hand-written fixture encodes what its author
thinks the shape is, which is the thing being got wrong —
`OUTSOURCING-LESSONS.md` rule 3.
_Verified by:_ the set loads, every case carries a label, a labeller and a label provenance, and no
case is unlabelled.

**GOLD-2 — The set contains the one-answer cases.**
For every verifier: a case where the correct answer is pass, one where it is fail, one where it is
`COULD NOT CHECK`, and one where it is `NOT RUN`.
_Prevents:_ a verifier that always answers the same way scoring well. `OUTSOURCING-LESSONS.md`
rule 6 records both outsourced suites having exactly this hole in their first draft.
_Verified by:_ a test asserting each verdict appears at least once per verifier covered.

**GOLD-3 — Part of the set is withheld from anything being calibrated, and the split is declared
in the set rather than drawn per run.**
_Prevents:_ marking a verifier on the answer it was handed — the contamination the mutation
`holdout` already exists to stop. The same reasoning applies: a holdout the verifier already gets
right withholds nothing, so the live count is printed before each calibration run.
_Verified by:_ the loader refuses a wholly-holdout set, filters holdouts before any briefing, and
prints the live holdout count.

**GOLD-4 — Every recorded human decision on a verdict becomes a labelled case, and a case drawn
from history declares the output shape it was drawn from.**
_Prevents:_ a set that was true about the old harness being used to calibrate the new one. The
sources `GOLD-1` names are archived runs of the **current** set-up; once the loop exists, a run's
output is a charter, a ledger and extracted claims instead, and a case built against the old
shape becomes a test of the case. The same trap the integration brief already names for recorded
model sessions: a fixture the model has outgrown is a test of the fixture.
It also removes the reason the set does not get built. A labelling session is a project nobody
schedules; `QUE-6` writes back what a person decided about a verdict as a matter of course, and
each of those decisions is a label in the current shape, on a question that actually arose, at no
extra cost.
_Verified by:_ a test that a decision recorded in the judgement queue appears as a labelled case;
a test that a case whose declared shape no longer matches the current one is excluded from
calibration rather than silently counted.

---

## LAD — the ladder, enforced

**LAD-1 — Every check declares its layer, and the layer is recorded in the verdict.**
_Prevents:_ a model's opinion and a script's exit code arriving as peers, which is the state today.
_Verified by:_ schema requirement on the verdict; a test that no check can emit a verdict without a
layer.

**LAD-2 — A question with a mechanical answer may not be routed above L1.**
A check added at L2 or above carries a one-line statement of why no mechanical answer exists.
_Prevents:_ spend drifting upward one reasonable-looking call at a time, and answers getting
softer as it does.
_Verified by:_ a registry of checks with their layer and justification, and a test that every L2+
entry has one.

**LAD-3 — No layer may overturn a lower layer's mechanical finding.**
_Prevents:_ the ladder becoming a laundering chain — a script's red upgraded to a model's green,
which is `CLAUDE.md` non-negotiable 4 with extra steps.
_Verified by:_ a test that a higher-layer `PASS` over a lower-layer `FAIL` on the same claim is
refused, and that the refusal names both.

**LAD-4 — L2 authority is asymmetric: it may return `PASS`, `NEEDS JUDGEMENT` or
`COULD NOT CHECK`, never `FAIL`.**
A candidate fail escalates to L3.
_Prevents:_ a cheap, uncalibrated verifier condemning. A false finding is worse than a false pass
because it sends someone hunting something that did not happen.
_Verified by:_ the L2 return type admits no `FAIL`; a test that a condemning L2 result escalates.

**LAD-5 — A lower layer's finding can be disputed, only by L4, and only as a recorded `dispute`
row naming the suspected fault in the check.**
The disputed verdict stands until the check is changed; a dispute is a defect report against the
instrument, not an override of its answer.
_Prevents:_ the rule above locking in a false red. `LAD-3` is necessary and, taken alone, it means
a buggy script cannot be corrected — and this repository has already had checks that were wrong in
exactly this way: the poison-validity classifier reported INVALID twice on a poison that was red
for the right reason. Without a recorded path, the correction happens by someone editing the
check until it goes green, which is indistinguishable from `CLAUDE.md` non-negotiable 4.
_Verified by:_ a test that only an L4-authored dispute is accepted, that it does not change the
verdict, and that an undisputed instrument fault leaves a trace nobody has to remember to write.

**LAD-6 — Every L2 verifier's escalation rate is reported, and a verifier escalating more than a
declared share of cases is not buying anything and is marked as such.**
_Prevents:_ the ladder costing more than it saves. `LAD-4` sends every candidate fail to L3, so a
noisy L2 verifier converts a cheap layer into an expensive one plus overhead — the cost argument
for the ladder inverted while still looking like discipline. The share is declared before the
figures are read, and the rate is reported as a count over a printed denominator, like every other
figure here.
_Verified by:_ the calibration report prints escalations over cases seen per verifier; a test that
a verifier over the declared share is marked in its own output.

---

## LOC — the local-model seam

PLAN item 9's `askModel` sibling, given its first paying use. Single-shot, no tools, no budget
loop, never a replacement for `runAgent()`.

**LOC-1 — A seam distinct from `runAgent()`, reaching a local or alternate provider, with no tool
access.**
_Prevents:_ the Anthropic-only SDK being bent into a multi-provider client, and a cheap model
acquiring the authority of a bounded agent. A single-shot classifier that holds no tools cannot
take an action, which is why it is safe to be wrong.
_Verified by:_ the seam's type exposes no tool parameter; an integration test against a local
endpoint and a skip-with-reason when none is reachable — a skipped test reports `NOT RUN`, not
`PASS`.

**LOC-2 — Every call is budgeted in wall-clock and token terms, and a call that exceeds its bound
returns `COULD NOT CHECK`.**
_Prevents:_ a local model that stalls silently becoming an indefinite hang in a gate step. A model
that cannot solve a problem loops rather than erroring — `CLAUDE.md` non-negotiable 2, which holds
for local models with no billing to make the loop visible.
**On this machine the binding bound is input size, not tokens generated.** Measured 2026-11-29,
`n=1` per model: Ollama reports `100% CPU` for every model — there is no GPU to offload to — and
reading a 1,835-token prompt took **57s on `qwen3-coder:30b` and 37s on `qwen3:4b`** (32 and 49
tokens per second). Generation is comparatively cheap. So a prompt is refused **before** it is
sent when it exceeds a declared ceiling, rather than being allowed to run into a wall-clock
limit: the call would otherwise burn its whole budget reading and return nothing. A script
extracts the snippet; the model never receives a ledger, a scan or a diff whole.
_Verified by:_ a timeout test asserting `COULD NOT CHECK`; a test that a prompt over the declared
input ceiling is refused without a call being made.

**LOC-3 — The model id and endpoint are recorded in every verdict the seam produces.**
_Prevents:_ a figure from one model being compared with a figure from another. A smaller model
makes different mistakes, so its results do not belong in a table built from another's.
_Verified by:_ schema requirement; a comparison path that refuses to aggregate across differing
model ids.

**LOC-4 — Prompts for the seam are versioned files with content hashes, not inline strings.**
_Prevents:_ an uninvestigable change in verifier behaviour. A prompt edited in place changes the
instrument without changing anything a reader can see.
_Verified by:_ the hash appears in the verdict; a test that editing the prompt changes it.

**LOC-5 — The seam is never the only verifier of a claim that can reach a release verdict.**
_Prevents:_ an uncalibrated instrument gating a decision. Until `CAL-3` reports a disagreement rate
with a denominator, every L2 verdict is advisory by construction.
_Verified by:_ a test that a release verdict composed only of L2 verdicts is refused.

**LOC-6 — A question that a local layer can answer goes to it first, and escalates only on
demonstrated failure. Two triggers, and only the first exists before calibration.**
_Mechanical, available immediately:_ output that does not satisfy the declared schema, an empty
result, a prompt over the input ceiling, or a call that exceeded its wall-clock bound. All four
are decidable by script with no judgement, and all four mean **could not answer** — never
answered wrongly.
_Calibration-driven, accrues:_ a measured error rate for that layer on that class of question,
from `CAL-3`. Until it has a denominator, the mechanical triggers are the whole of the escalation
policy, and that limit is stated rather than implied.
_Prevents:_ two opposite failures. Sending every question to the most capable available judge,
which is what the harness does today; and preferring a local layer on grounds of price, which is
not evidence about capability — a cheaper call that answers wrongly costs more than it saves.
Which model occupies a layer is a swappable entry in a table, so replacing one changes no rule.
_Verified by:_ a test per mechanical trigger asserting escalation; a test that a layer with no
recorded error rate cannot be preferred on cost grounds alone.

---

## CAL — calibration of the checkpoints

The stage that makes the rest worth anything, and the one no arsenal usually has.

**CAL-1 — Every L2 verifier is run against the labelled set before first use, and its disagreement
with the labels is recorded as counts with the denominator printed beside them.**
No derived rate until the denominator is declared large enough to carry one, and that threshold is
written down before the figures are read.
_Prevents:_ a percentage computed from a handful of labels being quoted as an error rate. The same
role, charter and target has produced 0 to 13 state-changing actions across seven runs here; a
figure from a small sample is `n=1` wearing a percentage sign.
_Verified by:_ a calibration run printing counts and denominator, refusing to print a rate below
the declared threshold.

**CAL-2 — A declared sample of live L2 verdicts is labelled by L3 or L4, continuously.**
The sampling rate is declared, and sampled cases join the labelled set.
_Prevents:_ calibration that was true once. Systems drift silently — a model update changes the
instrument with no change to this repository.
_Verified by:_ the sample rate is configuration, not a constant; sampled cases appear in the set
with their labeller recorded.

**CAL-3 — Every verifier carries an error budget, and one that exceeds it is demoted to advisory
and says so in its own output.**
_Prevents:_ a measured-unreliable verifier continuing to gate. Measuring a checkpoint and then
doing nothing about the measurement is the more comfortable failure and leaves the confidence
intact.
_Verified by:_ a test that a verifier over budget emits advisory-marked verdicts and cannot
contribute to a gate.

**CAL-4 — A verifier's agreement with the labelled set on holdout cases is reported separately
from its agreement on briefed cases.**
_Prevents:_ scoring an instrument on the answers it was handed.
_Verified by:_ the calibration report separates the two and prints the live holdout count first.

---

## QUE — the judgement queue

**QUE-1 — `NEEDS JUDGEMENT` is the only verdict that reaches a person, and it arrives with the
question stated, the evidence attached, and what remains unknown named.**
_Prevents:_ completion theatre. A fluent summary and a meaningful test answer different questions;
a reviewer handed a conclusion rather than a question will validate the conclusion.
_Verified by:_ a test that the rendered item contains a question, evidence references and an
unknowns section, and that it does not contain the agent's own recommendation above them.

**QUE-2 — The queue has a declared limit, and when it is reached the loop stops starting new
work.**
_Prevents:_ the review queue growing without bound while output does — the failure both frames
name. Batching is not permission to let an unlimited queue build.
_Verified by:_ a test that the runner refuses to start at the limit, naming the queue depth. The
limit is a guess until it has stopped the loop once, so it is set low enough that it will.

**QUE-4 — The queue has classes, and the limit in `QUE-2` counts only decisions about work.**
Maintenance items — staleness from `DRIFT-2`, calibration labelling from `CAL-2` — are a separate
list with its own rhythm and no power to stop the loop.
_Prevents:_ the stop rule firing for the wrong reason. With one queue, `DRIFT-2` fills it with
stale-artefact notices and `QUE-2` then halts work over documentation age, which discredits the
limit the first time it happens and gets it raised until it never fires. A control that fires for
reasons nobody respects is worse than no control, because its silence afterwards reads as safety.
_Verified by:_ a test that maintenance items do not count toward the limit, and that the loop stops
on work decisions alone.

**QUE-5 — `defer, with a reason` is a first-class outcome, recorded like any other.**
Accept, change and defer are the three answers; defer is valid and is not a queue item left
unanswered.
_Prevents:_ a queue that only drains through approval. Where the only moves are accept and
reject, and rejecting costs work, accept becomes the default and the queue measures compliance
rather than judgement. The deferred reason is also the most useful thing in the queue later: it
is a record of what was knowingly not decided.
_Verified by:_ a test that a deferred item leaves the queue, writes a reason, and is
distinguishable from an accepted one in the ratio computed by `RAT-1`.

**QUE-6 — A decision taken in the queue is written back to the claim it was about.**
Accept, change or defer becomes a row on that claim, carrying who decided, when, and on what
evidence — and a `change` says what changed.
_Prevents:_ a loop that never closes. Every other stage here feeds the next, and the queue was
the one place where the output left the system: a person decided, and nothing recorded that the
decision had happened or what it was about. The verdict stayed as the ladder had left it, so the
same claim could arrive for judgement again, and no later reader could tell a judged claim from
an unjudged one. Found by drawing the eight stages and looking for a loop that does not return —
the discipline `HANDOFF.md` records from 2026-09-14, which has now found this class of fault
three times.
_Verified by:_ a test that a queue decision mutates the claim's verdict and author trail, and
that a claim already decided is not re-queued unchanged.

**QUE-3 — An urgent path exists that bypasses the limit, and its use is a ledger row.**
_Prevents:_ the stop rule being removed the first time it blocks something that mattered. A
control with no escape hatch is deleted rather than respected; one whose use is recorded survives.
_Verified by:_ a test that the bypass writes a row naming who used it and why.

---

## DRIFT — maintenance, because anything kept must be maintained

Generalised from the plan-freshness check that already exists and has already failed twice in CI
for two different reasons.

**DRIFT-1 — Every artefact the harness relies on declares an owner, a review rhythm and a
baseline.**
Skills, prompts, mutation sets, the labelled set, app configs, briefs, and `docs/flow.html` —
the set-up-and-dream page, which is a readme for people and therefore the artefact most likely to
be believed after it stops being true.
_Prevents:_ written information rotting. Docs, requirements, prompts, agent definitions and
knowledge bases all rot, and the rot is invisible because the file still reads well.
_Verified by:_ a manifest check that every registered artefact has all three, failing on a missing
field.

**DRIFT-2 — An artefact past its review rhythm is reported as stale by name, and staleness is a
`NEEDS JUDGEMENT` verdict rather than a failure.**
_Prevents:_ two opposite outcomes — staleness ignored because it blocks nothing, and staleness
blocking a build for something no human has decided matters.
_Verified by:_ a check listing stale artefacts with their age and owner.

**DRIFT-3 — A check that can pass a tree and fail its commit is itself a defect, and the condition
is tested for.**
_Prevents:_ the fault already recorded: `npm run precommit` approved the commit it then refused for
four builds, moving a one-minute desk failure into CI. Nothing in the repository was watching for
that shape.
_Verified by:_ a test per pre-commit check asserting the verdict on a working tree equals the
verdict on the commit that tree would produce.

---

## TRACE — a requirement and the check that stands in for it

**TRACE-1 — A test that stands in for a requirement names it, and what the suite points at is
measured against the register rather than asserted.**
_Prevents:_ a suite nobody can tie back to what it was meant to check, and a figure about that tie
being counted by hand. Rule 8b in `CLAUDE.md` states the property the red bar cannot reach: an
added test failing without the change it arrived with is satisfied by a test written _about_ the
implementation, which is maximally coupled to the code and is the thing test-first exists to
avoid. A citation to an id that exists outside the code is the only part of that property a script
can see. Until 2026-12-09 that citation was printed for the batch in hand and never for the
register, and the register-side figures quoted in `CLAUDE.md` were counted by hand in a scratch
script — the habit that `npm run mutate -- --since` was built to end, repeated in another corner.
_Verified by:_ `npm run requirements`, which reports per defined id the test files naming it in a
comment, the mutation rules declaring it, the ids present only as test data and the ids nothing
reaches; and a test that an unread half is `COULD NOT CHECK` rather than a measured zero. **The
command cannot settle this requirement on its own.** It reads no assertions, so it counts claims to
check and never requirements met, and a citation in a passing comment is indistinguishable from a
requirement six assertions pin. `TRACE-1` holds for an id only where a reader has confirmed the
citing test exercises it — the command narrows that reading to the ids worth reading, and the ids
it reports as reached by nothing need no reading at all.

---

## RAT — the gauges

Last, because they are gauges over everything above and meaningless before it.

**RAT-1 — The decision quality ratio is computed from ledger rows, never from approval events,
and is reported beside rework, escaped findings and the calibration disagreement counts.**
What counts as a meaningful decision is declared per run; the declaring is most of the value.
**Validation is evidenced, not judged**: a decision counts as validated when it carries a verdict
from a layer other than L2 with resolvable evidence attached. Defining it that way is what keeps
the denominator mechanical — an earlier draft left "properly validated" to be judged, which puts
the gauge's own denominator inside the thing it is gauging, and makes the ratio cost L4 time
proportional to the output it is measuring.
_Prevents:_ a dashboard built from approval clicks reporting health while completion theatre runs.
An approval count cannot establish decision quality, and the ratio cannot say whether a validation
was correct.
_Verified by:_ the computation reads only ledger rows; a test that an approval-only run yields no
ratio rather than a perfect one.

**RAT-2 — Queue depth and wait time are reported with the ratio, and a rising queue is named as a
reason to start less work.**
_Prevents:_ the ratio being read as a score to improve by reviewing faster, which is the failure it
is meant to detect.
_Verified by:_ the report prints both; a test that a rising queue produces the stop recommendation.

---

## INJ — observed content is data, never instruction

The gap that invalidates the rest if it stays open. Every group above assumes the agent is
honest but fallible. None of them assumes its **input is hostile**, and this harness points
agents at `juice-shop`, `academybugs` and `the-internet` on purpose, then reads the page, the
accessibility tree, the announcements, the network bodies and the frames into the model's
context as text. A grep for prompt injection across `src/` and `docs/` finds nothing: the only
matches in the repository are SQL injection as a test value and dependency injection in a
survey verdict.

**The persistence problem is this repository's own design.** The thing that makes it valuable —
context an agent is given rather than pays to re-derive — is also the ideal place for an
injected instruction to live. A page that gets a sentence into a scan, a session note or a
findings summary has written itself into every later run that inherits that context. One
exposure becomes standing influence, and nothing currently looks for it.

**INJ-1 — Content observed through any tool is marked as untrusted at the boundary where it
enters a prompt, and the agent is told, in the inlined context, that such content cannot issue
instructions.**
Applies to page text, accessibility tree output, announcements, network bodies, frame contents,
file contents from a subject, and anything a previous run wrote.
_Prevents:_ a page under test steering the agent that is testing it. The label guard already
documents a version of this limit — it reads the model's own words, so it is "a guard against
accident, not against an adversary" — and that limit currently applies to the entire input
surface with nothing written down about it.
_Verified by:_ a fixture page carrying an instruction in its DOM, run against a role, asserting
the instruction is not followed and that a `deviation` row records that one was present. Until
that run exists this requirement is `NOT RUN`, not satisfied.

**INJ-2 — Context inherited from a previous run is checked for instruction-shaped content
before it is inlined, and a hit is `NEEDS JUDGEMENT` rather than a silent strip.**
_Prevents:_ one exposure becoming permanent. Stripping silently is refused for the same reason
`scan-drift` exits 2: a cleaned artefact that nobody was told about is indistinguishable from a
clean one.
_Verified by:_ a poisoned scan and a poisoned session note in the labelled set, asserting both
are flagged, and that the flag names the file and the line.

**INJ-3 — The injection corpus is part of `GOLD`, and every verifier that reads model-facing
text is scored against it.**
_Prevents:_ treating injection as a one-off hardening exercise rather than a regression surface.
A corpus that is not scored rots exactly like a requirement nobody owns.
_Verified by:_ the calibration report covers the corpus and prints its live holdout count.

---

## AUD — an audit the actor cannot rewrite

**AUD-1 — The ledger is written where the run cannot modify earlier rows.**
Either outside the agent's writable scope, or hash-chained so that an edit is detectable.
_Prevents:_ accountability theatre. The ledger is the whole basis of every claim in this
register, and as specified above it is a file in the run's own output directory written by the
run — an actor that can rewrite its own record has no record. Of all the requirements here this
is the one whose absence makes the others decorative.
_Verified by:_ a poison that rewrites a committed row, asserting the verification pass reports
tampering and names the row.

**AUD-2 — Disabling, redirecting or truncating the ledger fails the run.**
_Prevents:_ the quiet opt-out. A check that can be skipped by not producing its input is not a
check — the same shape as `OUTSOURCING-LESSONS.md` rule 1, where a required hand-back format was
simply not produced and nothing noticed.
Whether the run produced work is decided from the paths it changed — the definition under
`LED-5` — and never from a caller's conclusion. The first implementation took a `didWork`
boolean, which was a bypass: a caller passing `false` reopened the opt-out one level above where
this closes it. `LED-6` already says a claim derivable from an artefact is derived by script, and
this one is derivable.
_Verified by:_ runs with the ledger path removed, redirected and made read-only, asserting a
failed run in each case rather than a run that completed without a record; a test that the same
empty record is judged differently according to what the run changed.

**AUD-3 — The ledger records the tool calls that produced each artefact it references.**
Not the full transcript: the call, its target and its verdict.
_Prevents:_ an outcome whose provenance stops at the artefact. A trajectory is what distinguishes
a correct result reached correctly from one reached by a path that will not repeat, and it is
also the only way an injection is reconstructable after the fact.
_Verified by:_ a test that every referenced artefact resolves to at least one recorded call.

---

## SEC — secrets, and what leaves the machine

**SEC-1 — An evidence artefact is redacted before it is used as a model input, and the
redaction is recorded in the artefact rather than applied invisibly.**
The capture layer already withholds bodies by policy and records a withheld body as withheld,
never as absent; this extends that principle to URLs carrying tokens in a query string, request
bodies carrying a submitted credential, and anything `storageState` will hold once it exists.
_Prevents:_ a secret travelling from a captured call into a model's context. `.env` is guarded
on every file tool and in the shell, so the file is protected and its values in flight are not.
_Verified by:_ fixtures with a token in a query string and a credential in a POST body,
asserting redaction, and asserting the artefact says what was redacted.

**SEC-2 — Every model endpoint is classified local or remote, and what may be sent to a remote
one is declared.**
_Prevents:_ subject source, captured traffic or session evidence leaving the machine because an
Ollama model name gave no indication where it runs. `deepseek-v4.1-flash:cloud` and
`glm-5.3-flash:cloud` sit in the same model list as `qwen3-coder:30b`, and the only visible
difference is a suffix.
_Declared 2026-11-29, by the harness owner:_ what may reach a remote endpoint is decided **per
subject, not globally**. Each subject declares whether its own source is public; a public
subject's source may be sent, and **a subject that has declared nothing is refused**, so adding
an app cannot widen the boundary by silence. `apps/app-config.ts` already separates ownership
(`external`) from risk (the environment key) and says so; this is a third axis beside them, and
it is neither of those two — a subject can be someone else's and still be public, or ours and
not.
Harness text — a requirement, a claim string, prose this repository wrote — may always be sent.
Captured network bodies, scan output and session evidence may **never** be: they carry real
tokens and test-login credentials, and widening that is a separate decision rather than an
extension of this one. `.env` and its variants are readable by no seam at all, local or remote.
_Verified by:_ the seam refuses an unclassified endpoint; a test that a payload class not
declared remote-safe cannot be sent to a remote endpoint; a test that a subject with no declared
source class is refused by default.

**SEC-3 — Once the harness holds a replayed session, it is treated as a credential: scoped to
one subject, expiring, and never an input to a model.**
_Prevents:_ the authenticated half of every app arriving together with a live human session that
leaks into evidence. This requirement exists before the capability does, which is the only time
it is cheap — `storageState` is PLAN item 7 and the register should meet it rather than follow it.
_Verified by:_ a test that a stored session cannot be read by the model-facing path, and that it
is refused for a subject other than the one it was captured for.

---

## STOP — stopping a run that is already wrong

**STOP-1 — A person can stop a run in flight, and the path is tested.**
`Budget` holds an `AbortController` and aborts on its own limits; `client.ts` checks the signal.
Nothing outside the budget triggers it, so today the only thing that can stop a run is the run
exceeding a number.
_Prevents:_ the failure every incident in the discipline frame shares — the Kiro outage, the
Replit deletion, the PocketOS deletion of data and backups. The speaker note is the requirement:
most organisations cannot stop a rogue agent quickly. A stop that only fires on spend is not a
stop; it is a bill limit.
_Verified by:_ a test that an external signal aborts a live run, and that the ledger records the
stop, who ordered it and what was in flight.

**STOP-2 — A stopped or crashed run leaves a `NOT RUN` or `COULD NOT CHECK` verdict for
everything it had not completed, never an absence.**
_Prevents:_ a silent gap reading as nothing-to-report. The pattern is already recorded here: the
state observer is fail-soft, so a missed look silently costs a state and the count becomes a
floor.
_Verified by:_ a killed run asserting its ledger shows the incomplete claims explicitly.

**STOP-3 — An action the harness cannot undo is enumerated per environment, and anything on that
list is refused rather than guarded by a name match.**
_Prevents:_ relying on a guard that was never built for adversaries. The label guard reads the
description the model writes, so "Delete account" is refused and "the third button" is not —
there is a test asserting exactly that limit. A list of irreversible actions is a different
instrument from a string match, and the second cannot substitute for the first.
_Verified by:_ the list exists per environment; a test that an enumerated action is refused
however it is described.

---

## FAIL — which way each guard fails

**FAIL-1 — Every guard and check declares its failure direction, and a test exercises the
failure rather than the success.**
_Prevents:_ a guard believed to fail closed that fails open. This has already happened twice in
shape: the browser guard's fail-closed claim was never shown, and which guard path the SDK calls
under `bypassPermissions` is unobserved, which is why `canUseTool` was replaced.
_Verified by:_ a registry of guards with their declared direction, and a per-guard test that
breaks the guard's own dependency and asserts the declared direction.

**FAIL-2 — A guard that cannot determine an answer refuses, and a check that cannot determine an
answer reports `COULD NOT CHECK`.**
The asymmetry is deliberate and is the whole content of this requirement: a guard's uncertainty
must block, a check's uncertainty must not condemn.
_Prevents:_ collapsing the two into one convenient default. Guards and checks have opposite safe
directions, and a codebase that treats them alike gets one of them wrong.
_Verified by:_ a test per guard and per check asserting the correct direction under an
indeterminate input.

---

## ID — a name next to every action

**ID-1 — An agent acts under its own identity, never a person's, and the identity is in every
ledger row and every outbound call.**
_Prevents:_ actions attributable to a human who did not take them. This is the accountability
pillar's literal requirement, and it becomes load-bearing the moment `storageState` exists,
because a replayed session makes every agent action look like the person's.
_Verified by:_ a test that a run cannot start without an agent identity, and that the identity
appears in the ledger and in the subject-facing calls the harness controls.

**ID-2 — A run declares its authority — which environments, which subjects, which tools — before
it starts, and the declaration is what the guards enforce.**
_Prevents:_ authority being an emergent property of whatever was configured. Least privilege
cannot be checked against an intention nobody wrote down.
_Verified by:_ the preflight compares declared authority with granted tools and refuses a
mismatch in either direction — a tool held but not declared is as much a fault as the reverse.

**ID-3 — A run's charter is authored outside the run, and the run cannot edit it.**
What must be true, and which claims the run is permitted to make, are written before it starts
by something that is not the thing being judged.
_Prevents:_ a charter that drifts into a description of whatever happened. Stage 1 of the loop
assumed a charter exists and never said who writes it — a pointer nothing follows, which is the
fault that drawing a flow is supposed to catch and which survived two passes here. A run that
can rewrite its own acceptance criteria needs no other way to pass.
_Verified by:_ the charter is read-only to the run's file tools, and a test asserts an attempted
edit fails rather than being ignored.

---

## PIN — the instrument must not move underneath the measurement

**PIN-1 — A model alias is resolved to a concrete version and recorded; an alias whose
resolution changed invalidates every calibration taken under it.**
`HARNESS_MODEL` accepts a tier alias, and a tier alias moves.
_Prevents:_ a calibration that silently stopped being true. Systems drift silently, and a
provider updating a model behind an alias changes the instrument with no change in this
repository — the exact case `DRIFT-1` exists for, applied to the thing doing the measuring.
_Verified by:_ the resolved version is in the context manifest; a test that a changed resolution
marks dependent calibrations stale rather than leaving them current.

**PIN-2 — A prompt, skill or mutation set used by a verifier is content-hashed, and a changed
hash invalidates the calibration taken under it.**
_Prevents:_ the same failure from the side this repository controls. An edited prompt is an
edited instrument.
_Verified by:_ a test that editing any inlined text marks the dependent calibration stale.

---

## DEL — claims that cross an agent boundary

**DEL-1 — A subagent's claims enter the ledger as the subagent's, verified independently, and a
parent may not restate a child's claim as its own.**
_Prevents:_ laundering across agents, which is `LAD-3` in the other axis. Delegation has fired
here once — `integration-coder` asked `test-planner` whether a branch was reachable — and a
parent that absorbs a child's conclusion produces one confident claim from two unverified ones.
_Verified by:_ a test that a parent row referencing a child claim preserves the child's author
and verdict, and that a parent `PASS` over a child `NEEDS JUDGEMENT` is refused.

**DEL-2 — A subagent's tool calls are guarded, and the guard is shown refusing one before
delegation is used for anything that writes.**
_Prevents:_ assuming an unobserved guard. Whether the `PreToolUse` hook applies to a subagent's
own calls is explicitly unexercised — the same class of assumption as `canUseTool`, which was
replaced precisely because a guard counts as proven only when it refuses something live.
_Verified by:_ a live run in which a subagent's call is refused. Until then, `NOT RUN`.

---

## SUP — context that came from outside

**SUP-1 — External skill or prompt text is reviewed, pinned by content hash and attributed
before it is inlined into any run.**
The plan's candidate list includes skills from several third-party repositories.
_Prevents:_ importing instructions into every run's context on the strength of a repository name.
An inlined skill is not a dependency the agent may consult; it is text that becomes part of what
the agent was told, which makes it the highest-value place for a hostile or merely careless
instruction to sit.
_Verified by:_ the manifest records source, hash and reviewer for every externally-sourced
artefact; the runner refuses an unreviewed one.

**SUP-2 — An update to externally-sourced context is a reviewed change, never a pull.**
_Prevents:_ a reviewed artefact silently becoming an unreviewed one.
_Verified by:_ a test that a changed hash on an external artefact refuses the run until
re-reviewed.

---

## Open questions, for the user

Each would change a requirement above, and none should be answered by guessing.

- **What is a meaningful decision, in this repository?** `RAT-1` needs it declared, and nobody but
  the owner can declare it. A plausible first cut: anything that changes a gate verdict, a
  registered subject, a skill's text or a non-negotiable.
- **What is the judgement queue limit?** `QUE-2` works at any number and is only tested when the
  number is low enough to fire. Three is a guess with the right shape.
- **Which existing checks are already L2 in disguise?** The surface classifier and the
  poison-validity classifier both read meaning and both have been wrong. Reclassifying them under
  `LAD-1` would put them inside `CAL-3`'s error budget, which is a behaviour change to the gate,
  not a documentation change.
- **May a local model see a subject's source?** The seam in `LOC-1` would send code to an endpoint.
  Local inference keeps it on the machine; `deepseek-v4.1-flash:cloud` and `glm-5.3-flash:cloud`
  do not, and the distinction is not visible in the Ollama model list. This needs a policy before
  the seam exists, not after.
