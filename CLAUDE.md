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

| Capability                                        | Status                                                     | Entry point                      |
| ------------------------------------------------- | ---------------------------------------------------------- | -------------------------------- |
| Network capture                                   | built                                                      | `src/capture/network.ts`         |
| Page scanner + testability audit                  | built                                                      | `src/tools/page-scanner.ts`      |
| Test quality gate                                 | built                                                      | `src/quality/assertions.ts`      |
| Release gate verdict                              | built                                                      | `src/qe/gate.ts`                 |
| Failure triage agent                              | built, unverified against live API                         | `src/agents/triage.ts`           |
| Agent roles — coding family and testing family    | some have never run — `npm run sessions`                   | `src/agents/roles.ts`            |
| Self-healing selectors                            | built                                                      | `src/tools/heal.ts`              |
| Test ideas from a scan, heuristics catalogue      | built, reaches a run via the driver                        | `src/qe/test-ideas.ts`           |
| Driver (E5a) — candidate actions under a policy   | built, reaches a live session                              | `src/qe/driver.ts`               |
| State model (E5b) — shared browser over CDP       | built, has refused a live session                          | `src/qe/state-model.ts`          |
| Accessibility tree as a second element source     | built, in every scan                                       | `src/tools/aria.ts`              |
| Inside the frames — a third element source        | built, live on demoqa                                      | `src/tools/frames.ts`            |
| What the page says — announcements projection     | built, in every state key                                  | `src/tools/announcements.ts`     |
| What kind of surface arrived, derived not matched | built, reported after every action                         | `src/tools/surfaces.ts`          |
| Flake rate across archived runs                   | built — prints its run count before any figure             | `src/qe/flake-rate.ts`           |
| Role runner — preflight, guards, worktree, gate   | drives every run                                           | `src/cli/role.ts`                |
| Fault check — does a spec notice a 500            | built                                                      | `src/cli/fault-check.ts`         |
| Process fault — does a subject test notice        | built, a gate step where a subject declares an entry point | `src/qe/process-fault.ts`        |
| Subject test stack — a subject's own runner       | built, used where a subject declares one                   | `src/qe/test-stack.ts`           |
| Source map — units, callers, what tests point at  | built                                                      | `src/quality/repomap.ts`         |
| Assertion floor for a non-Playwright suite        | built                                                      | `src/quality/assertion-floor.ts` |
| Mutation comparator — a suite against a set       | built, a gate step where a subject declares a set          | `src/qe/mutation-compare.ts`     |
| Known defects — a test that fails for the product | built, a gate step for every subject                       | `src/qe/known-defect.ts`         |
| Replay a real fix from a subject's history        | built — `--candidates` ranks what is replayable            | `src/qe/bug-replay.ts`           |
| What a session has NOT tried — the state frontier | built, in every run summary                                | `src/qe/frontier.ts`             |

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

**8b. Test first, and the red bar is where a commit divides.** A test states the requirement the
code is about to meet, so it is written first and seen to fail before the implementation exists.
Because a commit-time check cannot verify a claim about the past — by then everything is green —
the discipline is mechanical instead: `npm run precommit` runs the test files a commit **adds** and
refuses the commit if they pass. So new work arrives as two commits, the failing test and then the
code. A test added onto code that already works is a backfill, which is allowed and must be
declared by naming the path and the reason in `.ai/state/tdd-exempt.json`, where both appear in
the diff and the exemption covers that one file rather than everything beside it. `src/quality/tdd-gate.ts` holds the rule and why it is shaped this way.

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
npm run a11y -- <url>     # hold a page to WCAG 2.2 A and AA — the rules it fails, with the
                          # clause for each. Exits 1 on any failure, 2 when it could not run:
                          # a refusal is NOT a pass, and a clean run is not an accessible page
npm run test-sensitivity -- <module.ts> [--export <name>]
                          # break each exported function in turn and see whether the tests notice:
                          # once with a throw (does anything reach it) and once returning nothing
                          # (does any test depend on what it returns). Refuses a file with
                          # uncommitted changes, since it rewrites the file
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
- Spawn a tool through `src/tool-paths.ts`, never `node_modules/...` relative to the
  working directory — a role's gate runs inside a worktree, which has none of its own.
