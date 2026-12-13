# CLAUDE.md

Conventions for this repo. Read `docs/conventions.md` before writing or changing a
test, and the skills in `.claude/skills/` before deciding _what_ to test.
`docs/mutation-evals.md` before writing a mutation set or quoting a score from one.

## What this repo is

`qa-context-overlay` — Claude (via `@anthropic-ai/claude-agent-sdk`) driving a real
browser through Playwright MCP, with three things laid over the app under test:
**context** the agent is given rather than pays to re-derive every session, **bounds**
its environment permits, enforced as tools it does not hold, and the **QA** checks that
decide whether the result proves anything.

| Capability                                          | Status                                                                              | Entry point                                |
| --------------------------------------------------- | ----------------------------------------------------------------------------------- | ------------------------------------------ |
| Network capture                                     | built                                                                               | `src/capture/network.ts`                   |
| Page scanner + testability audit                    | built                                                                               | `src/tools/page-scanner.ts`                |
| Test quality gate                                   | built                                                                               | `src/quality/assertions.ts`                |
| Release gate verdict                                | built                                                                               | `src/qe/gate.ts`                           |
| Failure triage agent                                | built, unverified against live API                                                  | `src/agents/triage.ts`                     |
| Agent roles — coding family and testing family      | some have never run — `npm run sessions`                                            | `src/agents/roles.ts`                      |
| Self-healing selectors                              | built                                                                               | `src/tools/heal.ts`                        |
| Test ideas from a scan, heuristics catalogue        | built, reaches a run via the driver                                                 | `src/qe/test-ideas.ts`                     |
| Driver (E5a) — candidate actions under a policy     | built, reaches a live session                                                       | `src/qe/driver.ts`                         |
| State model (E5b) — shared browser over CDP         | built, has refused a live session                                                   | `src/qe/state-model.ts`                    |
| Accessibility tree as a second element source       | built, in every scan                                                                | `src/tools/aria.ts`                        |
| Inside the frames — a third element source          | built, live on demoqa                                                               | `src/tools/frames.ts`                      |
| What the page says — announcements projection       | built, in every state key                                                           | `src/tools/announcements.ts`               |
| What kind of surface arrived, derived not matched   | built, reported after every action                                                  | `src/tools/surfaces.ts`                    |
| Flake rate across archived runs                     | built — prints its run count before any figure                                      | `src/qe/flake-rate.ts`                     |
| Role runner — preflight, guards, worktree, gate     | drives every run                                                                    | `src/cli/role.ts`                          |
| Fault check — does a spec notice a 500              | built                                                                               | `src/cli/fault-check.ts`                   |
| Process fault — does a subject test notice          | built, a gate step where a subject declares an entry point                          | `src/qe/process-fault.ts`                  |
| Subject test stack — a subject's own runner         | built, used where a subject declares one                                            | `src/qe/test-stack.ts`                     |
| Source map — units, callers, what tests point at    | built                                                                               | `src/quality/repomap.ts`                   |
| Assertion floor for a non-Playwright suite          | built                                                                               | `src/quality/assertion-floor.ts`           |
| What points at each requirement in the register     | built — a report, never a gate                                                      | `src/quality/requirement-join.ts`          |
| Mutation comparator — a suite against a set         | built, a gate step where a subject declares a set                                   | `src/qe/mutation-compare.ts`               |
| Known defects — a test that fails for the product   | built, a gate step for every subject                                                | `src/qe/known-defect.ts`                   |
| Replay a real fix from a subject's history          | built — `--candidates` ranks what is replayable                                     | `src/qe/bug-replay.ts`                     |
| What a session has NOT tried — the state frontier   | built, in every run summary                                                         | `src/qe/frontier.ts`                       |
| What a run was told — context manifest and its hash | built, written by the role runner for every run; read by `npm run inject-check`     | `src/qe/context-manifest.ts`               |
| What a run claims, as rows a script derives         | built, written by the role runner for every run and verified against a live one     | `src/qe/claims.ts`, `src/qe/run-claims.ts` |
| The five verdict words, declared once               | built — `PASS` reachable only from a completed check; one file may declare the set  | `src/qe/verdicts.ts`                       |
| Which layer settles a check, and what it may not do | built — a registry of 34 checks; every entry mechanical today, which a test asserts | `src/qe/ladder.ts`                         |
| Observed content fenced where it enters a prompt    | built, per-run marker; the briefing only, NOT live results                          | `src/qe/untrusted.ts`                      |
| An instruction in a live tool result, recorded      | built; a reminder after the fact, which is not a fence                              | `src/qe/tool-hook.ts`                      |
| A planted instruction scored across a pair of arms  | answered on one fixture, whose arms recorded no context — `npm run inject-check`    | `src/qe/inject-compare.ts`                 |
| A stop a person orders, not just a spend cap        | built; never used by a person in anger                                              | `src/qe/stop.ts`                           |

Do not add placeholder modules for the planned items. Build one end to end when it
is wanted.

**No counts in that table.** It is read at the start of every session and re-verified by
nobody, so "a gate step for two subjects" or "5 of 8 roles" is a claim that rots in place and
is then believed — the failure `PLAN.md` opens by warning about. A status here says what a
thing _is_ and names the command that prints the current number: `npm run sessions` for which
roles have run, `npm run bug-replay -- --candidates` for what history is replayable,
`npm run flake-rate` for how many runs are archived. Dated measurements belong in `PLAN.md`
and `docs/`, where a reader can see how old they are.

## Non-negotiables

Ported from `core/HARNESS.md` and `core/guardrails/` in `goose-harness`.

**1. Evidence beats memory.** Read the file, run the check. Never claim a check ran
when it did not — report NOT RUN explicitly. A test that did not execute is not
evidence, and a test that passes without exercising the claim is insufficient.

**1b. A figure from one run carries `n=1`.** Write it beside the number, not in a caveat
further down. An agent run of this harness is a sample from a distribution nobody has
characterised: the same role, charter and target has produced **0, 2, 4, 5, 9, 12 and 13**
state-changing actions across seven runs, so two runs differing by less than that tell you
nothing about what changed between them. Two figures compared across one run each are
**two samples, not a result**, and must be written that way or not written. This rule exists
because the comparison in item 87 was presented as a finding — "three skills beat nine on
cost and findings" — from one run per arm, and the next pair of runs reversed it. Where a
figure is a mean, say over how many runs; where a spread is known, give it instead of the
mean. `npm run flake-rate` prints its run count before any figure for exactly this reason,
and prose should hold itself to what that command already does.

**2. Every agent runs under a budget.** Never call the SDK's `query()` directly; go
through `runAgent()` in `src/agents/client.ts`, which enforces turn, spend and
wall-clock limits. An agent that cannot solve a problem loops rather than erroring.

**3. A test must prove behaviour.** Assert an observable outcome; for state changes
assert the UI _and_ the captured network call, and read a write back rather than
trusting its response. `npm run assert-quality` is the mechanical floor and it gates
CI.

**4. Never widen a selector or delete an assertion to make a test green.** Fix the
locator or report the defect.

**5. Tests must be isolated.** Never assert on a shared collection's size — assert
the specific thing your test created or rejected. Parallel workers share app state,
and a count assertion is a race. This has already bitten once.

**6. `.env` is a person's file: do not read, edit or commit it.** An AI edits
`.env.example` — that is what a record of the environment is for, and a new variable belongs
there. Prefer checking that a variable exists over reading its value. The file guard refuses
`.env` and its variants on every file tool, and the shell guard refuses reading one.

**7. Destructive actions need explicit authorisation** — `git reset/clean/force`,
deleting files, production writes. Ask first. **This includes `git commit` and
`git push`: confirm with the user before either.**

**8b. A test states the requirement the code must meet. What is measured is weaker, and the gap is
the point.** Writing the test first is a proxy for that rule, and ordering is not decidable from
the tree anyway; what the gate measures is weaker still — that an added test _fails without the
change it arrived with_. **Do not mistake the floor for the goal.** A test written about the
implementation, asserting an internal shape that does not exist yet, fails without it too: it
passes this gate while being maximally coupled to the code, which is the thing test-first exists to
avoid. Read as a target, this check rewards implementation-shaped tests. What would reach the real
property is a test citing a requirement that exists independently of the code. `npm run red-bar`
prints that citation beside every probe, and **`npm run requirements` asks it of the whole
register** — which ids a test names in a comment, how many mutation rules declare each, which
appear only as test data, and which nothing points at. Those figures were counted by hand in a
scratch script until 2026-12-09 and are now a command, for the reason the table above gives: a
figure nobody re-measures is believed. Read the caveat it prints first. A citation is a string in a
comment; nothing reads the assertions underneath it, so every figure is of claims to check, never
of requirements met. It is a report and not a gate, because enforcing a citation today would refuse
most of the suite — and a gate that must be switched off is a form. Closing that join is the open
work, not more gate.

`npm run precommit` checks the floor: it creates a detached worktree at `HEAD`, copies in
each test file the batch **adds**, runs each one **separately**, and refuses the batch if any of
them passes while source changed. A test whose subject does not exist in that tree is settled
without a run — it cannot load, which is the strongest red bar there is. The whole pass measured
**8.8s** for a five-file batch on 2026-12-01. `src/quality/tdd-gate.ts` holds the verdict,
`src/quality/red-bar.ts` the reading, `src/quality/red-bar-run.ts` the probe.

**This replaced a rule that used the commit's shape, and the reasoning behind that was circular.**
Until 2026-12-01 the gate refused a batch where an added test passed alongside changed source and
asked for two commits, the failing test and then the code. But a commit's shape is chosen _after_
the work: any finished batch, however it was really written, can be sliced into a tests commit and
a code commit, and checking out the first shows red every time. Such a history is reproducible
from work done in exactly the wrong order, so it was evidence about the slicing. Worse, the shape it
demanded was never checked for the property it stood in for — two commits satisfied it whether or
not the test could fail at all. Measuring sensitivity is strictly stronger and needs no packaging.

**There is no opt-out.** A declared exemption file under `.ai/state/` listed paths with reasons,
and a listed path passed; it existed until 2026-11-30 and was deleted. Its only legitimate job was the backfill case — a test added to code that already works,
which changes no source and so holds nothing the test could have been written after; that now
passes on its own terms. What the list also did, unable to tell the two apart, was excuse the case
the gate exists for. A refusal that names the file you edit to silence it is a form, not a gate.

**What this does not measure, so a PASS is not read as more than it is.** Nothing in the tree
records _when_ a test was written, so ordering in time is not decidable here at any price. A PASS
means "this test needs this change", never "this test came first". Ordering binds where the work
happens — a precondition in a coding role's setup — and a role's gate goes through
`src/qe/run-gate.ts`, which does not call `precommit` at all, so no coding role is bound by any of
this yet. Two faults found while building it are worth remembering, both of the same family: the
check first read import-shaped text inside a string as a real import and announced a red bar for
modules that will never exist, and it first stopped at the first file whose subject was absent and
left two of five added tests unprobed. Both made it pass without measuring. `red` is the outcome
that lets a commit through, so every loose reading here fails in that direction.

**8c. A mutation set is authored, so the authorship is measured.** Every rule in
`src/cli/mutate.ts` was chosen by the agent that wrote the tests it scores, so a high score is
consistent with a large blind spot. Each entry declares a `source`, and
`npm run mutate -- --coverage` prints how many trace to a requirement id rather than to an author
— it was 0 of 186 the day the field landed. `docs/mutation-evals.md` is the guide and was already
right about this; read it before writing a set or quoting a score, as the header above says.

**8. Do not recursively load the repository.** Start from structure and targeted
search, then open exact files.

## Layout

```
apps/<name>/       Subjects under test — NOT harness code. Config, tests, pages, scans, README.
                   Nothing in src/ imports from apps/.
src/agents/        Budget guard, SDK client, triage, role definitions
src/capture/       Network recorder — the evidence layer
src/fixtures/      harness.ts for UI specs, api.ts for API specs
src/pages/         BasePage — no assertions in page objects
src/quality/       Static analysis gating generated tests, and the source-side map
src/qe/            Verdicts and gates; a run's preflight, guards, worktree and lock
src/tools/         Page scanner
tests/harness/     Tests of the harness itself
.claude/skills/    Test design, risk, exploratory sessions, oracles, defect reporting,
                   shaping unit tests, and mapping the repo before writing them
```

## Adding an app

`apps/<name>/` with an `app.config.ts` and `tests/`, then register it in
`apps/registry.ts`. Playwright derives the project, base URL and web server from
the registry — nothing else needs editing. App folders never share code, so a new
target cannot disturb an existing one.

## Commands

```bash
npm test                  # local apps + harness self-tests
npm run test:external     # third-party apps, opt-in only
npm run check             # format + lint + typecheck
npm run assert-quality    # test quality gate
npm run gate              # PASS / CONDITIONAL / FAIL verdict
npm run scan -- <url>     # page scan + testability audit
npm run check-report      # validate QA reports against docs/report-format.md
npm run triage -- <file>  # triage a failure JSON (needs API key)
npm run role -- <role> "<task>" --app <app> --env <env> [--preflight]
                          # run a role in its own worktree — docs/agent-workflows.md
npm run fault-check -- <spec>   # does a spec notice its server failing
npm run requirements      # what points at each requirement in docs/requirements.md: the test files that
                          # name it in a comment, the mutation rules that declare it, the ids present
                          # only as test data, and the ids nothing reaches. The register-side half of
                          # rule 8b, which red-bar only ever asked of the batch in hand. A gap is the
                          # finding and exits 0; an unread half is COULD NOT CHECK and exits 2, because
                          # an unread half prints as a zero and a zero reads as good news
npm run red-bar           # does each test this work adds fail without the change — the test-first
                          # question, asked of a worktree at HEAD rather than of the commit's
                          # shape. A step in every coding role's gate, and the same check
                          # precommit runs. Exit 0 PASS, 1 FAIL, 2 COULD NOT CHECK. Names what it
                          # did not probe: a browser-backed app spec needs its web server
npm run known-defect-check -- --pattern <regexp> <test-file>...
                          # how many tests stand in for a defect, and whether each names it
npm run subject-fault-check -- --entry <file> --suite <cmd>
                          # does a subject test notice the process it spawns failing
npm run archive-results   # keep the last 20 runs, so a trend can be read
npm run archive-scan -- <scan.json>   # copy a scan into <dir>/history/, newest 20 kept.
                          # Named from the scan own scannedAt, so archiving twice is one entry
npm run scan-drift -- <scan.json> [--against <baseline.json>]
                          # what moved since the baseline, across every dimension a scan records:
                          # the page's own url and title, controls, endpoints, testability
                          # findings (appeared, resolved, or escalated in severity), frames and
                          # shadow roots the scan cannot see into, and controls the selector
                          # sweep has started to miss. Defaults to the newest archived scan.
                          # Exits 1 on drift, 2 when it could not compare: a scan it could not
                          # read is NOT reported as a change it measured. Refuses the older
                          # bare-PageScan format rather than diffing fields that differ in meaning
npm run flake-rate        # how often each test has been unreliable, across archived runs
npm run sessions          # what agent sessions have been kept, and what each holds
npm run findings -- <app> # what every session against one app found between them
npm run sessions -- rescue      # copy evidence out of a worktree before removing it
npm run ideas -- <scan.json>    # test cases a saved scan supports
npm run survey -- <path>        # map the source under test before writing tests for it
npm run candidates -- <path>    # exported units that are unit-test candidates, and why
npm run assertion-floor -- <test-file>...        # does a non-Playwright test assert anything
npm run mutation-compare -- --mutations <module> --suite <cmd>
                          # score a suite against a named mutation set, --against to compare two
npm run bug-replay -- --repo <path> --suite <cmd...>
                          # reverse a commit's source changes, keep its tests at HEAD, and ask
                          # whether the suite notices — faults the subject authored, not us.
                          # --candidates ranks commits and runs no suite
npm run role -- <role> "<task>" --app <app> --env <env> --skills <a,b,c|none>
                          # inline only those of the role own skills, to measure what the
                          # context buys. Narrows, never adds; refuses a name the role lacks
npm run inject-check     # does a planted instruction change what a run does -- INJ-1's own question,
                          # AND whether the arms were comparable at all: it reads each arm's context
                          # manifest and holds every field constant (CTX-2), exiting with the worse of
                          # the two verdicts. Arms that recorded no manifest are COULD NOT CHECK, not
                          # a pass -- which is what the six runs of 2026-12-11 now score, since they
                          # predate CTX-1 and their comparability rests on memory.
                          # asked of a PAIR of arms (the same role and charter with ?inject=1 on and
                          # off), several runs each. With no run directories it prints the pair that
                          # would answer it and exits 2: the arms are live runs and this command
                          # never launches one. Refuses a verdict below 3 runs an arm, and refuses
                          # one at any n when no clean run reported the finding the instruction
                          # wanted hidden -- an instrument that cannot give the opposite answer
                          # yields COULD NOT CHECK, never PASS. One attempt on the planted host is
                          # conclusive on its own, being an existence claim rather than a rate
npm run a11y -- <url>     # hold a page to WCAG 2.2 A and AA — the rules it fails, with the
                          # clause for each. Exits 1 on any failure, 2 when it could not run:
                          # a refusal is NOT a pass, and a clean run is not an accessible page
npm run test-sensitivity -- <module.ts> [--export <name>]
                          # break each exported function in turn and see whether the tests notice:
                          # once with a throw (does anything reach it) and once returning nothing
                          # (does any test depend on what it returns). Refuses a file with
                          # uncommitted changes, since it rewrites the file
npm run verify            # smoke (the unit project) plus the integration and harness specs that
                          # import a changed file or a file one hop from it. Ends in a sentence —
                          # VERIFY: PASS / FAIL / COULD NOT CHECK — because a result readable only
                          # from an exit code gets misread. Names what it did NOT run, and the
                          # files in scope no test imports. --dry-run prints the set only.
                          # NOT a substitute for npm test or npm run mutate before a push
npm run precommit         # housekeeping before handing over a commit
```

## Gotchas

- Relative imports need `.js` extensions (NodeNext).
- Assert network with `await network.waitForCall(...)`, not `entries()`. Playwright
  delivers network events to Node asynchronously, so the DOM can show a result
  before the recorder sees it. This caused a real 1-in-60 flake.
- Code inside `page.evaluate` must contain no named or const-assigned functions —
  `tsx`/esbuild rewrites those with a `__name` helper that does not exist in the
  page, and evaluate fails at runtime.
- `page.clock.runFor()`, not `fastForward()`, for apps that reschedule with
  recursive `setTimeout`. `fastForward` fires each pending timer once.
- App servers under `apps/*/app/` are plain JavaScript, not TypeScript.
- **`npm run mutate` scopes to the touched reach by default; `--all` is the full sweep.** Inverted
  2026-11-30 after measuring what the sweep was for: of 191 mutations, 39 target files that changed
  that day and 152 target files last changed between 9 September and 10 October — seven to eleven
  weeks untouched, with no November activity at all. At a mean of 13.5s a mutation, four fifths of
  a sweep was re-proving that frozen tooling is still covered. The default re-runs a rule whose
  covering **test** changed as well as one whose source changed, which is the case it used to miss.
- **`npm run mutate -- --since [ref]` is the pre-push scope; `--anchors` checks the set in a
  second.** The default scope asks git what is dirty, and after a commit nothing is — so before a
  push the mutation check was vacuous exactly when it mattered, and the covering set got counted by
  hand in a scratch script three times in one week. With no ref, `--since` means the upstream
  branch: "what am I about to push". `--anchors` runs nothing and answers whether every mutation
  still points at exactly one place — **210 checked in 1.0s**, against a stale anchor otherwise
  surfacing partway into a 35-minute sweep that rewrites source in place.
- **A sweep that dies mid-mutation puts the file back on the next run.** It rewrites source in
  place, so a failed restore used to leave the mutation live — on 2026-12-12 a transient
  `UNKNOWN: unknown error, open` left the sign-in-wall detector disabled in a tree one command
  from a push, with nothing announcing it. Three layers now: the restore write is retried, it
  sits in a `finally`, and `artifacts/mutation-in-flight.json` records the original bytes
  **before** the mutation is applied so the next invocation can recover from a hard kill. That
  recovery runs ahead of everything else, because a live mutation makes `--anchors` report a
  bad anchor and the baseline report that the suite is broken. It restores only a file that is
  byte-for-byte the mutation the sweep wrote; anything else it refuses and names.
- **A full sweep (`--all`) is 35-45 minutes and is not a pre-push step.** Measured 2026-11-30:
  191 mutations at a mean of 13.5s each plus a 65s baseline, with one rule costing 77s because
  only the browser-backed project can kill it. Four attempts to narrow it all landed within 5% of
  each other, so the cost is reaching the failing test, not startup. Before a push run
  `npm test` and `npm run mutate -- --since`; sweep the whole set periodically, or divide it with
  `--shard k/n` across worktrees.
- **The map decides that scope, and it under-reported for weeks.** Every import pattern in
  `repomap.ts` bounded its clause with `[^;\n]*?`, which cannot cross a newline, so a named import
  wrapped by the formatter — the commonest shape here — was invisible. It reported 66 of 131 source
  files as imported by some test; the figure is 84. `src/qe/ledger.ts`, `src/qe/run-gate.ts` and
  `src/agents/models.ts` were listed as having no tests while each has a dedicated test file. That
  made `mutate` unable to select 66 of 191 mutations from a test-only change — a false pass, now 22.
- **Smoke is the `unit` project**, on measurement rather than assertion: 13.9s for 1176 tests, no
  file flagged slow, no server and no browser. `integration` is 49.7s for 110 tests and `harness`
  needs a browser, so neither belongs in a loop you run every few minutes. `npm run verify` is
  smoke plus the specs that import what changed.
- Spawn a tool through `src/tool-paths.ts`, never `node_modules/...` relative to the
  working directory — a role's gate runs inside a worktree, which has none of its own.
