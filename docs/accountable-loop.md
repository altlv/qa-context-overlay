# The accountable loop — architecture

How a unit of work gets from "an agent did something" to "we know what is true, and at what
cost we found out". This is the architecture document; `docs/requirements.md` is the register
of what must hold, with an id per requirement. Neither file reports status: nothing here is
claimed to be built, and a requirement is a target until the command in its verification
column prints a result.

The harness already has most of the instruments. What it does not have is a **loop**: the
instruments are invoked by a person who remembers them, their verdicts live in prose, and
nothing measures whether a verdict was right. Three gaps follow from that, and they are the
whole subject of this document.

- A claim and its evidence are joined by a sentence someone wrote, so a claim can outlive the
  evidence that earned it. `CLAUDE.md` rule 1 and rule 1b are the discipline that stands in for
  the missing join, and they are enforced by reading.
- No checkpoint is itself measured. The gate, the report checker, the surface classifier and the
  poison-validity classifier have all been wrong — the validity classifier is recorded in
  `OUTSOURCING-LESSONS.md` rule 6 as having reported INVALID twice on a poison that was red for
  the right reason. An unmeasured checkpoint manufactures confidence, which is worse than no
  checkpoint, because the failure points the safe-looking way.
- Everything expensive is decided by the most expensive available judge. A question with a
  mechanical answer is routinely answered by a model, and a question of judgement reaches a
  person with no limit on how many arrive at once.

## Two frames this is built on

Both are credited in `docs/sources.md`, which is where attribution lives in this repository; what
follows is what each contributes, not who said it.

**The four pillars of discipline** — subdivisions, ranks, roads, expenditure — with two
additions: accountability means every agent, system and decision has a name next to it, and
anything kept must be maintained, because written information rots, systems drift silently and
context changes.

**The cost of review.**
Producing work and deciding about it are different kinds of work; AI surplus is spent on more
output, so the number of decisions grows while the capacity to validate them stays flat. Its
instruments are the decision quality ratio (decisions made ÷ decisions properly validated), a
limit on the queue of work awaiting judgement, and a short assumption check before reading an
agent's confident conclusion. Its warning is **completion theatre**: green tests, a fluent
summary, approval — the ritual of review without the substance. A green test can validate the
wrong requirement.

The two frames answer different halves. The pillars say how to bound a machine. The review
cost says the bounding is pointless if the human at the end has been reduced to clicking
approve. This architecture is the join: machines bounded so tightly that what reaches a person
is only what a person must decide, and little enough of it that they can.

## The loop

Eight stages. Each one's output is the next one's only input — there is no side channel, which
is the roads pillar applied to the harness itself.

1. **Charter.** Before work starts, what must be true is written down, together with the
   claims the work will be _permitted_ to make and the evidence each would require. A charter
   with no acceptance evidence named is refused. This is the assumption check, moved before
   the work rather than after it: stating the user intent before reading the agent's conclusion
   is worthless if it happens while the conclusion is on screen. **Authored outside the run and
   read-only to it** — `ID-3`, which this stage needed from the start and did not say.
2. **Bounded execution.** One agent, one bounded task, least privilege, contract-only
   communication, a budget. The harness enforces most of this today through `runAgent()`, the
   exploration policy and the `PreToolUse` guard.
3. **Evidence capture.** The run writes artefacts — exit codes, captured network calls, scans,
   diffs, session notes. Evidence is what the work _produced_, never what it _said about_
   what it produced. A hand-back is a view over artefacts, not a substitute for them.
4. **Claim extraction.** Every assertion the work wants believed becomes a typed row in the
   run's claim ledger, bound to the artefacts that earn it. A claim type that cannot be earned
   by any available evidence is refused at write time rather than at review time.
5. **The checkpoint ladder.** Each claim is settled at the cheapest layer that can settle it —
   five layers, below. A claim the ladder cannot settle is not thereby true.
6. **Verdict.** `PASS`, `FAIL`, `NOT RUN`, `COULD NOT CHECK`, `NEEDS JUDGEMENT`. No type may
   represent a verdict the code has not earned, and `COULD NOT CHECK` must be unreachable
   from a completed check and vice versa — `OUTSOURCING-LESSONS.md` rule 7, promoted from a
   brief instruction to an architectural constraint, because both outsourced tasks violated it
   and both violations pointed the safe-looking way.
7. **Judgement queue, and the decision coming back.** Only `NEEDS JUDGEMENT` reaches a person, with the question stated, the
   evidence attached and what remains unknown named. The queue has a declared limit. When it
   is full, the loop stops starting work rather than batching judgement deeper. **Accept,
   change or defer is then written back onto the claim** (`QUE-6`): until it is, this stage is
   where the loop leaks — a person decides and the system does not know it happened, so the
   verdict stands as the ladder left it and the same claim can arrive again. Defer is a valid
   answer and is recorded like the other two.
8. **Calibration and drift.** A declared sample of every verdict the ladder produced at layers
   L2 and L3 is labelled by the layer above it, and the disagreement rate is recorded with its
   n. Each artefact carries an owner, a review rhythm and a baseline. A verifier whose measured
   error exceeds its budget is demoted to advisory and says so in its own output.

Stage 8 is the one that makes the other seven worth anything, and it is the stage no QA
arsenal usually has. Without it the loop is a machine for producing confident verdicts of
unknown quality, which is the thing it was built to stop.

## The checkpoint ladder

The ordering principle: **a question is answered at the lowest layer that can answer it, and a
higher layer may never overturn a lower layer's mechanical finding.** A model does not talk a
script's red into green. The second half matters more than the first — the cost argument gets
the ladder adopted, and the authority rule is what stops it becoming a laundering chain.

| Layer  | What it is               | What it may settle                                                                                                            | What it must never settle                                   | Cost          |
| ------ | ------------------------ | ----------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- | ------------- |
| **L0** | Deterministic script     | Schema validity, exit codes, artefact existence, diff scope, assertion presence, staleness, budget overrun, branch            | Anything requiring a reading of meaning                     | Free          |
| **L1** | Deterministic experiment | Would the suite notice? — mutation, poison, fault injection, bug replay, sensitivity, holdout                                 | Whether noticing mattered                                   | Compute       |
| **L2** | Local model              | Bulk classification of language: does this report name an oracle, is this claim bound to evidence, does this test name a rule | A close call, a final FAIL, anything L0 or L1 answers       | Cents         |
| **L3** | Frontier model           | Judgement on evidence: is this risk real, is this requirement sufficient, is this finding a defect                            | Intent, trade-offs, release, destructive authorisation      | Dollars       |
| **L4** | A person                 | Intent, consequential trade-offs, release authority, authorising a destructive action                                         | Anything the layers below have already settled mechanically | Irreplaceable |

Three consequences worth stating, because each prevents a specific failure.

**L0 is the default, and the burden is on anything above it.** A new check is built as a script
unless the question provably has no mechanical answer. The failure this prevents: the harness
grows a model call for every question, and spend rises while answers get softer. Most of what
is wanted here is a file read, a string compared, an exit code checked.

**L2 is where the cost win lives, and it is the layer that must be calibrated before it is
trusted.** The bulk work of this harness is linguistic and repetitive — grading reports,
classifying surfaces, narrowing candidate actions, generating poison sets, checking that a
claim names its oracle. That is local-model work: `qwen3-coder:30b` and `gpt-oss:20b` are on
this machine and `deepseek-v4.1-flash` is reachable. It is also exactly where an unmeasured
verifier does its damage, which is why L2 may never issue a final `FAIL` — it may issue `PASS`,
`NEEDS JUDGEMENT`, or `COULD NOT CHECK`, and a candidate `FAIL` escalates to L3. An asymmetric
authority is deliberate: a cheap verifier that can only _raise_ a question is safe to be wrong,
and one that can condemn is not.

**L4's capacity is the system's real constraint.** Every design decision that saves a person's
attention is worth more than one that saves a dollar, and the reverse trade is almost never
worth taking. This is the review-cost frame in one line.

## The trust boundary, which the first draft of this document did not have

Everything above describes a loop around an agent that is honest but fallible. That is the wrong
threat model for this harness, and the omission is worth stating plainly rather than quietly
patching, because it is the kind of gap that survives review by being nobody's topic.

This harness **deliberately points agents at hostile input**. `juice-shop` is a deliberately
vulnerable application; `academybugs` and `the-internet` are pages nobody here controls. The
page text, the accessibility tree, the announcements projection, the network bodies and the
frame contents all arrive in the model's context as text, and text in a context window is
indistinguishable from instruction unless something makes the distinction. Nothing in the
repository currently does: searching `src/` and `docs/` for prompt injection returns only SQL
injection as a test value and dependency injection in a survey verdict.

Two things make this sharper here than in a general agent system.

**The context overlay is the persistence layer.** The repository's value is context an agent is
given rather than pays to re-derive. A page that gets a sentence into a scan, a session note or
a findings summary has written itself into every later run that inherits that context — one
exposure becomes standing influence. The feature and the vulnerability are the same mechanism.

**The ladder reads untrusted text at its cheapest layer.** L2 exists to grade reports, classify
surfaces and check that claims name their oracles — all of which means feeding a small model
text that may have been authored by the subject under test. A verifier is a target, and the
cheapest verifier is the least able to resist. `LAD-4`'s asymmetry helps by accident here: a
verifier that cannot condemn is also a verifier that cannot be made to condemn.

The `INJ` group states the requirements. The honest status is that `INJ-1` is `NOT RUN` rather
than open — the fixture page carrying an instruction in its DOM has never been run against a
role, so what an agent here does with an injected instruction is not known, in either direction.

## The four pillars, applied

**Subdivisions — divide the work so each part can be controlled.** Already strong: one role per
bounded task, worktrees per run, apps that never share code. The gap is the claim ledger as the
unit of division — today a run's conclusions are one undivided narrative, so a single wrong
sentence contaminates everything beside it. A ledger of typed claims can be partly right, and
the part that is wrong can be named. Context is the second gap: skills are inlined into the
prompt, so the run's context is reconstructed rather than stored, and **nothing records which
context a run actually had** — which makes a difference between two runs uninvestigable.

**Ranks — give each part only the authority it needs.** Strong on tools: the guard refuses by
name, the policy bounds states, `.env` is refused on every file tool. The gap is that authority
over _conclusions_ is unassigned. Any layer currently gets to decide anything it is asked, so a
model's opinion and a script's exit code arrive as peers. The ladder's authority column is the
missing half of this pillar.

**Roads — decide exactly how the parts talk; if it is not in the contract, it does not exist.**
The weakest pillar here. Hand-backs are prose, briefs are prose, findings are prose, the plan is
prose. Prose is the side channel: `OUTSOURCING-LESSONS.md` rule 1 records a required hand-back
format that was simply not produced, and no mechanism noticed. A contract that is only a request
is not a contract. The claim ledger is the contract, and what makes it one is that the ledger is
what gets read — a hand-back with no ledger is not reviewed, because there is nothing to review.

**Expenditure — stop the spending before the damage occurs.** Token and spend budgets exist per
agent. Three things do not: the cost of _verification_ is unbudgeted, so a checkpoint ladder can
quietly cost more than the work it checks; there is no error budget, so a verifier's measured
unreliability has no consequence; and there is no kill switch on the loop itself — the judgement
queue limit is that switch.

## Accountability, mechanically

"Every agent, every system, every decision needs a name next to it" is a schema requirement, not
a cultural one. Every ledger row carries its author: run id, role, model id, the context manifest
hash, and the layer that verified it. A claim whose author cannot be named does not enter the
ledger.

The hand-over obligation from the same deck — the agent reports how closely it followed the rules
and **what freedoms it took and why** — is the row type most likely to be skipped and the most
valuable when it is not. It is a `deviation` claim: what the charter said, what the run did
instead, and the reason. L0 can check that a run which produced work also produced deviation rows
or explicitly declared none; it cannot check honesty, and nothing can. What it can do is make
silence visible, which is the whole of what mechanism buys here.

## Measuring whether review is real

Two numbers, both from the review-cost frame, both carrying the same caution as every figure in
this repository: they are pressure gauges, not quality scores.

**Decision quality ratio** — meaningful decisions made ÷ decisions properly validated. It
requires declaring, per run, what counts as a meaningful decision and what evidence counts as
validation; the declaring is most of the value, and the ratio cannot say whether a validation was
_correct_. Read it beside escaped defects, rework and the calibration disagreement rate, never
alone.

**Judgement queue depth and wait.** A queue that grows means the loop is producing decisions
faster than they can be validated, which is the vampire exactly. The response is to start less
work, not to review faster.

Neither number may be computed from approval events. An approval click is not validation, and a
system that counts them will report health while completion theatre runs.

## What this architecture deliberately does not add

- **No new agent where a script will do.** Every stage above names its layer, and the layers
  below L2 are code.
- **No database.** The ledger is append-only JSONL per run beside the existing artefacts;
  calibration is a folder of labelled fixtures. Both are diffable, greppable and survive a
  machine with nothing running on it.
- **No scores with nothing behind them.** No confidence number, no composite health index, no
  ranking of candidate actions — the standing refusal in `heuristics.ts` holds here too.
- **No second plan file.** Build order lives below, by requirement id; status stays in
  `.ai/state/PLAN.md`, which is the only file allowed to say what is true today.

## Build order

Dependency order, not importance order — whatever heads this list must be startable today. Ids
refer to `docs/requirements.md`. The cheapest layer that proves each stage is named, because
building a stage at the wrong layer is the main way this architecture could get expensive.

**Step 0 is the precondition tier** — `INJ-1`, `AUD-1`, `AUD-2`, `SEC-2`, `STOP-1`, `FAIL-1`,
`ID-2`. It is not step 1 of the loop; it is what must hold for the loop to mean anything, and it
is ordered first because every step below it reads a ledger and trusts its input. `AUD-1`
especially: the steps below are all claims about the ledger, and a ledger the run can rewrite
supports none of them. All of step 0 is L0 except `STOP-1`, which needs a live run to be proven
and is `NOT RUN` until it has one.

| Step | Requirements                                           | Why here                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | Layer   |
| ---- | ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| 1    | `CTX-1`–`CTX-3`                                        | The context manifest, and the hook in `src/cli/role.ts` that writes it. **Ahead of the ledger because the ledger's author block carries the manifest hash** — an earlier version of this table had them the other way round, which made step 1 need a field step 2 produced. It is also what makes any two runs comparable at all: skills are inlined into the prompt, so a run's context is reconstructed rather than stored, and every with-and-without comparison in `PLAN.md` — item 30 included — is unfalsifiable without it | L0      |
| 2    | `LED-1`–`LED-7`, `ID-3`                                | The ledger is the contract. Nothing else can be built against prose, and every later step reads it. `LED-6` is what keeps it cheap: derivable rows are read from artefacts, so the ledger's volume never lands on a frontier token. `ID-3` ships with the charter rather than after it: a charter the run can edit is not an acceptance criterion. The row shape is fixed by `AUD-1` at step 0, since tamper-evidence means each row hashes the one before it                                                                      | L0      |
| 3    | `VER-1`–`VER-4`                                        | Verdict types and `NOT RUN` / `COULD NOT CHECK` as first-class outcomes, with the unreachability constraint. Cheap, and it closes the failure both outsourced tasks produced                                                                                                                                                                                                                                                                                                                                                       | L0      |
| 4    | `GOLD-1`–`GOLD-4`                                      | The labelled fixture set, built from findings already in `sessions/` and `artifacts/`. It must exist before any verifier can be calibrated against it. Assembly is mechanical; **the labels are L4**, so cases whose label history already settled come first. `GOLD-4` declares the output shape each case was drawn from, because these sources describe today's harness and not the loop; its other half, labels accruing from recorded decisions, cannot work until `QUE-6` at step 13                                         | L0 + L4 |
| 5    | `LAD-1`–`LAD-5`                                        | The ladder's routing and authority rules, enforced in code rather than documented — including `LAD-5`, the recorded dispute path, without which `LAD-3` locks in a wrong script                                                                                                                                                                                                                                                                                                                                                    | L0      |
| 6    | `LOC-1`–`LOC-6`                                        | The local-model seam — a sibling of `runAgent`, single-shot, budgeted, never a replacement. PLAN item 9 is this seam; this is its first paying use. `LOC-6` routes a question to a local layer first and escalates only on demonstrated failure; its mechanical triggers are scripts, so only its calibration-driven half waits for step 7                                                                                                                                                                                         | L0 + L2 |
| 7    | `CAL-1`–`CAL-4`, `LAD-6`                               | Calibration of the L2 verifiers against step 4's set, with an error budget and automatic demotion. `LAD-6` belongs here rather than at step 5: the escalation rate is what says whether a cheap layer saved anything                                                                                                                                                                                                                                                                                                               | L2/L3   |
| 8    | `QUE-1`–`QUE-4`                                        | Judgement queue, its classes, its limit and the stop rule                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | L0      |
| 9    | `DRIFT-1`–`DRIFT-3`                                    | Owner, rhythm and baseline per artefact — generalised from the plan-freshness check that already exists                                                                                                                                                                                                                                                                                                                                                                                                                            | L0      |
| 10   | `RAT-1`–`RAT-2`                                        | The decision quality ratio, last because it is a gauge over everything above and meaningless before them                                                                                                                                                                                                                                                                                                                                                                                                                           | L0      |
| 11   | `INJ-2`, `INJ-3`, `SUP-1`, `SUP-2`, `AUD-3`            | The rest of the trust boundary: inherited context checked before it is inlined, the injection corpus scored as a regression surface, external prompt text pinned and reviewed, and tool calls recorded beside the artefacts they produced. Step 0 stops the obvious case; this is the persistence case                                                                                                                                                                                                                             | L0 + L1 |
| 12   | `SEC-1`, `SEC-3`, `STOP-2`, `STOP-3`, `FAIL-2`, `ID-1` | Redaction before a model input, a replayed session treated as a credential, an interrupted run leaving explicit incompleteness, irreversible actions enumerated rather than name-matched, and an agent identity distinct from a person's. `SEC-3` and `ID-1` must land with PLAN item 7, not after it                                                                                                                                                                                                                              | L0 + L1 |
| 13   | `PIN-1`, `PIN-2`, `DEL-1`, `DEL-2`, `QUE-5`, `QUE-6`   | Version pinning that invalidates stale calibrations, claims that cross an agent boundary without being laundered, and the queue's two missing outcomes — defer, and the decision written back. `QUE-6` is also what feeds `GOLD-4`: a decision recorded here is a labelled case in the current shape, which is why the labelled set needs no labelling session                                                                                                                                                                     | L0      |

Steps 1–5 and 8–10 are scripts. Only steps 6 and 7 need a model, and the model they need is
local. That distribution is the cost argument: the accountable loop is mostly clerical, and the
reason it does not exist yet is not that it was expensive.

## What I tried to break in this architecture, and what broke

Recorded here because an architecture presented without its own failed attacks is the same
confident-summary problem one layer up.

**The ladder laundering attack — survived, after a change.** The first draft let any layer
answer any question, ordered only by cost. That makes the ladder a path for upgrading a script's
`FAIL` into a model's `PASS`, which is precisely non-negotiable 4 in `CLAUDE.md` with extra
steps. Fixed by the authority column and the rule that no higher layer may overturn a lower
layer's mechanical finding.

**L2 condemning falsely — survived, after a change.** A local model grading reports will produce
false `FAIL`s, and a false finding is worse than a false pass because it sends someone hunting
something that did not happen — the lesson `scan-drift`'s exit 2 already encodes. Fixed by making
L2's authority asymmetric: it may pass, question or abstain, never condemn.

**The ledger paid for in frontier tokens — survived, after a change.** The first draft had the
agent emit the ledger. That puts structured bookkeeping on the most expensive token in the system
to record data a script can read from an artefact for nothing, and it makes a self-reported exit
code into evidence — the prose hand-back with a schema around it. Fixed by `LED-6`: derivable rows
are derived, and the agent writes only `judged` and `deviation`.

**The labelled set costed as clerical work — survived, after a change.** The build order called
step 4 clerical. Assembling cases is; deciding the correct verdict for each is L4 judgement, which
this document itself calls the system's real constraint, so the plan spent the scarcest resource
while claiming to be cheap. Fixed by ordering the set so that cases whose label history already
settled come first, and by saying which layer pays.

**The build order inverted its own dependency — broke, and was reordered.** The ledger was step 1 and the context manifest step 2, while `LED-1`'s author block requires the manifest hash. So the first step needed a field the second produced, which is the fault the plan's **blocked by** column exists to catch and which it has already recorded twice in other shapes. Found by reading `CTX-1`'s verification line — _a manifest written by the role runner for every run_ — against `LED-1`'s row contents, after the user asked what was being forgotten. Fixed by putting the manifest first; it is the smaller script and it is the hook the rest hangs off.

**`LAD-3` locking in a wrong script — survived, after a change.** The no-overturning rule is
necessary against laundering and, alone, it means a buggy check can never be corrected — and
checks here have been wrong in exactly this way. Fixed by `LAD-5`: an L4-authored `dispute` row
that records a suspected instrument fault without changing the verdict. The alternative, which is
what happens today, is that someone edits the check until it goes green.

**Staleness flooding the judgement queue — survived, after a change.** `DRIFT-2` makes stale
artefacts `NEEDS JUDGEMENT` and `QUE-2` stops the loop when the queue is full, so documentation
age would halt work. The limit would then be raised until it never fired, and its silence
afterwards would read as safety. Fixed by `QUE-4`: maintenance is a separate class with no power
to stop the loop.

**The ladder costing more than it saves — survived, after a change.** `LAD-4` sends every
candidate fail up to L3, so a noisy L2 verifier is a cheap layer plus an expensive layer plus
overhead, while still looking like discipline. Fixed by `LAD-6`, which measures the escalation
rate and marks a verifier that is not buying anything. This is the attack most likely to succeed
quietly in practice, because every individual escalation looks prudent.

**The gauge's denominator inside the gauge — survived, after a change.** "Decisions properly
validated" was left to be judged, which makes the ratio cost L4 attention in proportion to the
output it measures — the vampire again, wearing a metric. Fixed by defining validation
mechanically: a non-L2 verdict with resolvable evidence attached.

**Over-engineering — partly survived.** A register this size is a programme, and a programme is
the thing that never ships. `docs/requirements.md` now names a minimum viable loop, all of it L0
scripts over artefacts that already exist, with everything else marked as improving a loop that
already works. What remains unresolved is that this document is still long, and a long
architecture is itself a maintenance liability by its own `DRIFT-1`.

**A count written into a durable file — not survived, caught later by the rule it broke.** The
two paragraphs above said "thirty-odd requirements" while the register held sixty-four, because
safety groups were added after the sentence was written. `CLAUDE.md` forbids inventory counts in
documentation for exactly this reason and the prohibition was still fresh in the same session.
Both are now phrased without a number, and `obligationsFor` asks about it on any change to
either file. A rule known, agreed and written down does not enforce itself.

**The threat model was wrong, and no attack in the list above found it.** Every attack recorded
above probes whether the loop produces correct verdicts from an agent doing its best. None asked
what happens when the input is hostile or when the actor can edit its own record — so the first
draft specified an audit log written by the run into its own output directory, and a context
overlay that inherits whatever a previous run observed, and called the result accountability.
The `INJ` and `AUD` groups and the precondition tier are the repair. What this says about the
method is worth more than the repair: a self-attack reliably finds the failures its author was
already thinking about, which is why it is not a substitute for someone else attacking it.

**The ledger as theatre — not fixed, and cannot be.** Nothing stops a run writing a ledger row
bound to an artefact that does not establish what the row claims. L0 can check that evidence
exists, is referenced and hashes to what was recorded; whether it _establishes_ the claim is L3
or L4 judgement, sampled, never exhaustive. So the ledger lowers the cost of catching a false
claim and does not make one impossible. Any stronger statement about it would be the illusion
this whole document is against.

**Calibration's own n — open, and the hardest problem here.** The disagreement rate between L2
and L3 is a figure from a sample, and this repository has measured that the same role, charter
and target produces 0 to 13 state-changing actions across seven runs. A calibration figure from a
handful of labels is `n=1` wearing a percentage sign. The honest form is a disagreement _count_
with its denominator printed beside it, the way `flake-rate` already prints its run count, and no
derived rate until the denominator is large enough to carry one. Which denominator is large
enough is not known, and claiming otherwise would be the first thing this architecture is meant
to prevent.

**The queue limit as a stop that never fires — open.** A limit nobody has reached is a limit
nobody has tested, and the same hazard is already recorded against `maxStates`, which was
proven only when it refused a live agent. The limit is a guess until it has stopped the loop
once, and it should be set low enough that it does.
