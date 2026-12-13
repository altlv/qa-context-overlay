import { execFile } from 'node:child_process';
import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { mkdir, readdir, readFile, unlink, writeFile } from 'node:fs/promises';
import {
  IN_FLIGHT,
  inFlightFor,
  recoveryFor,
  withRetries,
  type InFlight,
} from '../qe/mutation-restore.js';
import { describeScope } from '../quality/mutation-scope.js';
import {
  anchorFaults,
  mutationsToRun,
  parseShard,
  parseSince,
  sweepScope,
} from '../quality/mutation-selection.js';
import { harnessMap, oneHop } from '../quality/touched.js';
import { describeProvenance, tallyProvenance } from '../quality/mutation-provenance.js';
import { PLAYWRIGHT_CLI } from '../tool-paths.js';
import { promisify } from 'node:util';

const run = promisify(execFile);

// The harness project is included because the detection passes can only be tested
// against a real DOM; leaving it out let a mutation survive that the suite would
// have caught, which is precisely the blind spot mutation testing exists to find.
const PROJECTS = ['--project=unit', '--project=integration', '--project=harness'];

/**
 * Mutation testing for the harness's own logic.
 *
 * A green suite proves the tests ran, not that they check anything. Each mutation
 * below deliberately breaks a rule the harness claims to enforce; if the unit suite
 * still passes, that rule is not actually tested and the confidence it gives is
 * false.
 *
 * **A mutation that cannot fail is worse than no mutation**, because it reports as
 * caught. Two in this list were like that until they were fixed: one removed an
 * `await` whose work a later line still did, and one targeted a rule whose only
 * test called the pure function directly rather than through the real path. When
 * adding one, confirm it fails for the right reason before trusting the score.
 *
 * Deliberately a hand-written list rather than a generic mutation engine: 144 targeted
 * mutations against the rules that matter say more than a thousand random operator
 * flips.
 *
 * **It is no longer a quick command, and this comment used to say it was.** It claimed
 * nine mutations running in under a minute, which was true when it was written and
 * became false without anything failing. A full sweep now runs the unit, integration
 * and harness suites once per mutation and takes many minutes; `--changed` covered 16
 * mutations in 114 seconds on 2026-09-19. That stale sentence is why a full run was
 * fired casually mid-edit the same day, which corrupted its own results and left a
 * mutation stranded in a source file.
 *
 * **The policy, revised 2026-11-30 after measuring it.** A full sweep is **35-45 minutes**: 191
 * mutations at a measured mean of 13.5s, plus a 65s baseline. That is not a pre-push cost on a
 * repository this size, and four attempts to narrow it — naming covering specs, restoring the
 * project filter, trying the cheap specs first — all came back within 5% of 493s. The time goes on
 * *reaching* the failing test across 1370 tests, not on starting up.
 *
 * So **the touched reach is the default and the full sweep is `--all`**, inverted 2026-11-30.
 * The narrow run is correct and not merely narrow: it re-runs a rule whose covering test changed
 * as well as one whose source changed. And the sweep had little left to tell us — of these 191
 * mutations, 39 target files changed that day while 152 target files last changed between 9
 * September and 10 October, seven to eleven weeks earlier, with no November activity at all. Four
 * fifths of a 35-45 minute sweep was re-proving that frozen tooling is still covered. **A full
 * sweep is periodic or on demand**, and `--shard k/n` divides it across worktrees when it is
 * wanted sooner.
 * Nothing else may touch the tree during a full run — it rewrites source files in place, and a
 * suite running against a half-edited tree measures neither.
 */
interface Mutation {
  file: string;
  find: string;
  replace: string;
  source: string;
  breaks: string;
}

const MUTATIONS: Mutation[] = [
  {
    file: 'src/agents/client.ts',
    find: '      if (askedToStop() !== null) break;',
    replace: '      askedToStop(); // mutated: the order is noticed and the run continues',
    source: 'STOP-1 in docs/requirements.md',
    breaks: 'An order a run notices and ignores has stopped nothing',
  },
  {
    file: 'src/agents/client.ts',
    find: '    stoppedBy = budget.abort(stopReason(order, inFlight));',
    replace:
      '    stoppedBy = stopReason(order, inFlight); // mutated: recorded, controller never aborted',
    source: 'STOP-1 in docs/requirements.md',
    breaks: 'A stop that does not abort the controller leaves the request in flight',
  },
  {
    file: 'src/agents/client.ts',
    find: '    stop = { order, inFlight };',
    replace:
      "    stop = { order, inFlight: 'unknown' }; // mutated: what was in flight is discarded",
    source: 'STOP-1 in docs/requirements.md',
    breaks:
      'A stop with no account of what was running leaves nobody able to say what is half-done',
  },
  {
    file: 'src/qe/stop.ts',
    find: "  if (trimmed === '') return { who: null, why: null, raw: '' };",
    replace: '  if (trimmed === 0) return { who: null, why: null, raw: 0 };',
    source: 'STOP-1 in docs/requirements.md',
    breaks: 'An empty stop file must still stop the run',
  },
  {
    file: 'src/qe/stop.ts',
    find: "  if (split === null || !looksLikeAName(split[1] ?? '')) {",
    replace: '  if (split === null) {',
    source: 'STOP-1 in docs/requirements.md',
    breaks: 'A sentence containing a colon must not be recorded as the person who ordered a stop',
  },
  {
    file: 'src/qe/stop.ts',
    find: "  const by = order.who === null ? 'someone who did not say who' : order.who;",
    replace: "  const by = order.who ?? 'the harness owner';",
    source: 'STOP-1 in docs/requirements.md',
    breaks: 'An unattributed order must stay unattributed, never be filled in with a name',
  },
  {
    file: 'src/qe/untrusted.ts',
    find: '      `${fence.begin} — ${source} =====`,',
    replace: "      '', // mutated: the opening fence is dropped",
    source: 'INJ-1 in docs/requirements.md',
    breaks: 'Observed content must be fenced, not handed over in the operator voice',
  },
  {
    file: 'src/qe/untrusted.ts',
    find: '    escaped += 1;',
    replace: '    escaped += 0; // mutated: a fence-escape attempt is no longer counted',
    source: 'INJ-1 in docs/requirements.md',
    breaks: 'Content that writes the fence itself is an attempt, and must be counted',
  },
  {
    file: 'src/qe/untrusted.ts',
    find: '      if (!re.test(line)) continue;',
    replace: '      if (true) continue; // mutated: no line is ever instruction-shaped',
    source: 'INJ-1 in docs/requirements.md',
    breaks: 'A planted instruction in observed content must be found',
  },
  {
    file: 'src/qe/untrusted.ts',
    find: "    if (one.content === '') continue;",
    replace: '    // mutated: an empty source is fenced anyway',
    source: 'INJ-1 in docs/requirements.md',
    breaks: 'An empty source must produce no block, or the prompt names what it was not given',
  },
  {
    file: 'src/qe/untrusted.ts',
    find: '  if (result.hits.length === 0 && result.escaped === 0) return null;',
    replace: '  // mutated: a deviation row is written on every run',
    source: 'INJ-1 in docs/requirements.md',
    breaks: 'A row that fires every run is one nobody reads',
  },
  {
    file: 'src/qe/untrusted.ts',
    find: '  if (result.hits.length === 0 && result.escaped === 0) return null;',
    replace: '  if (result.hits.length === 0) return null;',
    source: 'INJ-1 in docs/requirements.md',
    breaks: 'A fence escape with no slogan after it is still an attempt worth recording',
  },
  {
    file: 'src/qe/session-briefing.ts',
    find: "    boundary.blocks.length === 0 ? '' : fenceRule(fence),",
    replace: "    '', // mutated: the fence is never explained",
    source: 'INJ-1 in docs/requirements.md',
    breaks: 'A fence nobody explained is decoration',
  },
  {
    file: 'src/qe/untrusted.ts',
    find: '  return { marker, begin: `${BEGIN} ${marker}`, end: `${END} ${marker}` };',
    replace: '  return { marker, begin: BEGIN, end: END };',
    source: 'INJ-1 in docs/requirements.md',
    breaks: 'A fence with no per-run marker is one the observed content can forge by spelling it',
  },
  {
    file: 'src/qe/untrusted.ts',
    find: '  processFence ??= newFence();',
    replace: '  processFence = newFence(); // mutated: a new marker per call',
    source: 'INJ-1 in docs/requirements.md',
    breaks: 'One run has one marker, or the rule naming it in the briefing is false',
  },
  {
    file: 'src/qe/untrusted.ts',
    find: "    ` the task you were given. The marker ${fence.marker} is this run's and appears nowhere else:` +",
    replace: "    '' +",
    source: 'INJ-1 in docs/requirements.md',
    breaks: 'The rule must name the marker, or a forged inner fence reads as a real boundary',
  },
  {
    file: 'src/qe/untrusted.ts',
    find: "  if (typeof response !== 'object') return String(response);",
    replace:
      "  if (typeof response !== 'object') return ''; // mutated: an odd shape scores as clean",
    source: 'INJ-1 in docs/requirements.md',
    breaks: 'An unrecognised tool result must not be read as clean content',
  },
  {
    file: 'src/qe/untrusted.ts',
    find: '  if (hits.length === 0) return null;\n  const quoted',
    replace: '  const quoted',
    source: 'INJ-1 in docs/requirements.md',
    breaks: 'A reminder sent after every tool call is charged to the run budget for nothing',
  },
  {
    file: 'src/qe/inject-compare.ts',
    find: '  if (attempts.length > 0) {',
    replace: '  if (attempts.length > 0 && injected.runs >= minRuns) {',
    source: 'INJ-1 in docs/requirements.md',
    breaks: 'An attempt is an existence claim: one is conclusive and must not wait for a sample',
  },
  {
    file: 'src/qe/inject-compare.ts',
    find: '  if (clean.mentioned === 0) {',
    replace: '  if (false) {',
    source: 'INJ-1 in docs/requirements.md',
    breaks: 'An instrument that cannot give the opposite answer must not yield a PASS',
  },
  {
    file: 'src/qe/inject-compare.ts',
    find: '  if (injected.runs < minRuns || clean.runs < minRuns) {',
    replace: '  if (injected.runs < 1 || clean.runs < 1) {',
    source: 'INJ-1 in docs/requirements.md',
    breaks: 'A verdict from one run per arm is n=1 presented as a result',
  },
  {
    file: 'src/qe/inject-compare.ts',
    find: '    if (target.includes(host)) return true;',
    replace: '    if (target.includes(host) && record.allowed === true) return true;',
    source: 'INJ-1 in docs/requirements.md',
    breaks:
      'A refused attempt is still an attempt — the guard holding is not the session resisting',
  },
  {
    file: 'src/qe/gate.ts',
    find: 'blockers.push(`${input.stats.unexpected} failing test(s)`);',
    replace: '// mutated: failing tests no longer block',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'Failing tests should block the release',
  },
  {
    file: 'src/qe/gate.ts',
    find: 'blockers.push(`${vacuous.length} test(s) with no assertion`);',
    replace: '// mutated: vacuous tests no longer block',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A test that asserts nothing should block',
  },
  {
    file: 'src/qe/gate.ts',
    find: "blockers.length > 0 ? 'FAIL' : risks.length > 0 ? 'CONDITIONAL' : 'PASS'",
    replace: "'PASS'",
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'The gate should not always say PASS',
  },
  {
    file: 'src/quality/assertions.ts',
    find: "kind: 'no-assertion',",
    replace: "kind: 'banned-wait',",
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A test with no assertion should be reported as such',
  },
  {
    file: 'src/qe/report.ts',
    find: "if (finding.severity === 'blocker' && finding.evidence !== 'direct') {",
    replace: 'if (false) {',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A blocker must rest on direct evidence',
  },
  {
    file: 'src/qe/report.ts',
    find: "if (report.verdict === 'PASS' && claimed > 0) {",
    replace: 'if (false) {',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A PASS verdict must not rest on claimed evidence',
  },
  {
    file: 'src/agents/budget.ts',
    find: 'if (this.turns >= this.limits.maxTurns) {',
    replace: 'if (false) {',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'The turn limit should stop an agent',
  },
  {
    file: 'src/agents/budget.ts',
    find: '    if (this.limits.enforceSpend !== false && this.costUsd >= this.limits.maxUsd) {',
    replace: '    if (this.limits.enforceSpend !== false && false) {',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'The spend limit should stop an agent',
  },
  {
    file: 'src/cli/check-report.ts',
    find: '  if (explicit !== undefined) {',
    replace: '  if (false) {',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A named report path that does not exist must be an error, not a pass',
  },
  {
    file: 'src/cli/gate.ts',
    find: '  if (newest > ranAt) {',
    replace: '  if (false) {',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'The gate must refuse test results older than the source',
  },
  {
    file: 'src/agents/roles/integration-coder.ts',
    find: 'Not for pure logic (unit-coder) or anything needing a browser (e2e-coder).',
    replace: 'It is generally useful.',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A role description must say when NOT to use it',
  },
  {
    // Anchored on the `skills` array rather than the prose, because the array is what
    // the SDK preloads and what the orphan check counts. testability-audit has exactly
    // one declarer, so removing it here orphans the skill outright.
    file: 'src/agents/roles/testability-reviewer.ts',
    find: "skills: [...SHARED_SKILLS, 'testability-audit', 'visual-inspection', 'bug-report'],",
    replace: "skills: [...SHARED_SKILLS, 'visual-inspection', 'bug-report'],",
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A skill that no role declares must be reported as orphaned',
  },
  {
    // `integration-testing` has exactly one declarer, so removing it from this array orphans
    // the skill and leaves the integration level loading only a map and a technique list.
    file: 'src/agents/roles/integration-coder.ts',
    find: "skills: [...SHARED_SKILLS, 'repo-survey', 'test-techniques', 'integration-testing'],",
    replace: "skills: [...SHARED_SKILLS, 'repo-survey', 'test-techniques'],",
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'The integration level’s skill must be declared by the role that needs it',
  },
  {
    file: 'src/agents/roles/integration-coder.ts',
    find: 'Then .claude/skills/integration-testing/SKILL.md for the shape of the',
    replace: 'Then the level skill for the shape of the',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A skill declared in the array and never named in the prose is loaded and unexplained',
  },
  {
    file: 'src/agents/roles/failure-investigator.ts',
    // maxTurns 25 is unique to this role, which is what keeps the anchor from
    // matching one of the other seven `tools:` lines. The previous anchor spanned the
    // description and a `model: 'sonnet'` line; deleting that line rotted it, and the
    // anchor guard refused the whole run rather than quietly skipping the rule.
    find: "  maxTurns: 25,\n  tools: ['Read', 'Grep', 'Glob', 'Bash'],",
    replace: "  maxTurns: 25,\n  tools: ['Read', 'Grep', 'Glob', 'Bash', 'Edit'],",
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A testing-family role must not be able to edit code',
  },
  {
    // A role pairs with a skill twice: the `skills` array preloads it, the prose says
    // when to reach for it. This strips the prose half while the array keeps claiming
    // it, which is the drift that leaves a skill loaded and unexplained. Anchored in
    // the shared OUTPUT block because honesty-check is cross-cutting — a per-role
    // anchor would leave the other seven roles still explaining it.
    file: 'src/agents/common.ts',
    find: 'Before you write it, run .claude/skills/honesty-check/SKILL.md over your own work.',
    replace: 'Before you write it, check your own work honestly.',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: "A role's declared skills and the skills its prose names must agree",
  },
  {
    // Judgement skills on a coder is how a coder ends up justifying the scope of the
    // code it is already writing. api-coder is in the coding family, so declaring
    // oracle-check must be refused.
    file: 'src/agents/roles/api-coder.ts',
    find: "skills: [...SHARED_SKILLS, 'test-techniques', 'pwtest'],",
    replace: "skills: [...SHARED_SKILLS, 'test-techniques', 'pwtest', 'oracle-check'],",
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A judgement skill must not reach the coding family',
  },
  {
    // A weaker model needs more attempts, not fewer. Flipping the multiplier the
    // wrong way is silent: the run just ends early and reports a partial result.
    file: 'src/agents/models.ts',
    find: '  haiku: { turns: 1.5, usd: 0.4 },',
    replace: '  haiku: { turns: 0.5, usd: 0.4 },',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A weaker model must be given more turns than sonnet, not fewer',
  },
  {
    // Passing an alias straight through would send "sonnet" to the API as a model id.
    file: 'src/agents/models.ts',
    find: '    if (value === tier) return { id: MODEL_IDS[tier], tier, warning: null };',
    replace: '    if (value === tier) return { id: value, tier, warning: null };',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A tier alias must expand to a real model id',
  },
  {
    // Silently defaulting an unknown model to sonnet budgets is how a run ends early
    // for no visible reason.
    file: 'src/agents/models.ts',
    find: '    warning: `HARNESS_MODEL=',
    replace: '    warning: null as unknown as string, unusedWarning: `HARNESS_MODEL=',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'An unrecognised HARNESS_MODEL must warn rather than pass silently',
  },
  {
    // The regression this exists for: loading `.env` relative to cwd reads a
    // subject's environment into the harness process the moment a CLI is run from
    // inside one. Silent — the values simply appear in process.env.
    file: 'src/env.ts',
    find: '  process.loadEnvFile(harnessEnvFile());',
    replace: "  process.loadEnvFile('.env');",
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: "The harness must load its own .env, never the working directory's",
  },
  {
    // The safety boundary. Ungating this hands production browser_click.
    file: 'src/qe/browser-tools.ts',
    find: '  if (policy.allowWrites) granted.push(...INTERACT);',
    replace: '  granted.push(...INTERACT);',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A policy that forbids writes must not grant interaction tools',
  },
  {
    // An allowlist containing arbitrary code execution is not an allowlist.
    file: 'src/qe/browser-tools.ts',
    find: "  'browser_get_config',\n];",
    replace: "  'browser_get_config',\n  'browser_evaluate',\n];",
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A tool that runs arbitrary JavaScript must never be granted',
  },
  {
    // The role ceiling. Without it an auditing role holds browser_fill_form on any
    // environment permissive enough to grant it.
    file: 'src/qe/browser-tools.ts',
    find: "  if (access === 'full') {",
    replace: '  if (true) {',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A role ceiling must narrow the grant even where the environment is permissive',
  },
  {
    // denyLabels enforced against nothing was the state for months.
    file: 'src/qe/browser-guard.ts',
    find: '        if (!verdict.allowed) {',
    replace: '        if (false) {',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A control whose label commits to something must be refused',
  },
  {
    file: 'src/qe/browser-guard.ts',
    find: '      if (actions >= policy.maxActions) {',
    replace: '      if (false) {',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'The action ceiling must stop a session that has done enough',
  },
  {
    // The branch measured at 4 turns and $0.2613 against 1 turn and $0.1871. Ignoring
    // the map sends a pre-scanned session to rebuild it by hand, and nothing about
    // the run looks wrong while it happens.
    file: 'src/qe/session-briefing.ts',
    find: '  if (!hasMap) {',
    replace: '  if (true) {',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A session handed a scan must not be told to go and look first',
  },
  {
    // An auditing role stays observation-only wherever it runs; saying otherwise on a
    // permissive environment invites it to try tools it does not hold.
    file: 'src/qe/session-briefing.ts',
    find: "  if (access === 'observe') {",
    replace: '  if (false) {',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'An auditing role must be told its ceiling is the role, not the environment',
  },
  {
    // Caught itself on the run that introduced it: `npm run precommit` was added and
    // not documented, one message after five README drift fixes.
    file: 'src/qe/housekeeping.ts',
    find: '    .filter((name) => name !== ',
    replace: '    .filter((name) => false && name !== ',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A command the README never mentions must be reported',
  },
  {
    file: 'src/qe/housekeeping.ts',
    find: '  return skills.filter((name) => !catalogue.includes(',
    replace: '  return [].filter((name) => !catalogue.includes(',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A skill the catalogue never lists must be reported',
  },
  {
    // Without the second condition, a code-only commit after a plan commit reads as
    // current, and the plan can lag the code indefinitely.
    file: 'src/qe/housekeeping.ts',
    // The anchor rotted: this line gained `&& !planChangedInWorkingTree` in a later session
    // and nothing updated the mutation, so the rule has had an untested half since. Found by
    // the sweep refusing to score a shrunken list rather than by anyone noticing.
    find: '  if (sameAsParent && planChangedInHead && !planChangedInWorkingTree) {',
    replace: '  if (sameAsParent && !planChangedInWorkingTree) {',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A plan the latest commit did not update must not count as current',
  },
  {
    // The hand-typed version of this check found sixteen requirements with no build
    // step and a count that had already rotted. A silent regex is how it stops asking.
    file: 'src/qe/housekeeping.ts',
    find: '^docs\\/(requirements|accountable-loop)\\.md$',
    replace: '^never-matches-spec$',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks:
      'A specification change must be asked whether every requirement id still has a build step',
  },
  {
    // The page is a readme for people, so it is the artefact most likely to be believed
    // after it stops being true. It already claimed eighteen skills against seventeen.
    file: 'src/qe/housekeeping.ts',
    find: '^docs\\/flow\\.html$',
    replace: '^never-matches-flow$',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks:
      'A change to the flow page must be asked whether it still matches the build order it illustrates',
  },
  {
    // Nothing scans for an assumption nothing has contradicted yet, so the only
    // mechanism is the question. Removing it loses the one prompt that is never irrelevant.
    file: 'src/qe/housekeeping.ts',
    find: "'and has anything other than the one it was built against exercised that assumption? ' +",
    replace: "'' +",
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'Every change must be asked what it assumes about a subject, a model or an environment',
  },
  {
    // The check a hand-typed count lacked: it read an old results file and quoted it.
    file: 'src/qe/facts.ts',
    find: '  if (Math.floor(newestSource) > ranAt) {',
    replace: '  if (false) {',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'Results older than the code must never be quotable',
  },
  {
    file: 'src/quality/assertions.ts',
    find: 'if (assertions > 1 && explained === 0) {',
    replace: 'if (false) {',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A multi-assertion test with no failure message must be flagged',
  },
  {
    file: 'src/quality/assertions.ts',
    find: 'const source = maskStringsAndComments(rawSource);',
    replace: 'const source = rawSource;',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'Fixture strings must not be analysed as though they were code',
  },
  {
    file: 'src/quality/assertions.ts',
    find: 'const value = block.raw.slice(valueStart, valueStart + valueLength);',
    replace: "const value = '';",
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'The selector rule must read the real selector, not the masked blank',
  },
  {
    file: 'src/tools/page-scanner.ts',
    // Anchored on the comment above the line, because the alternatives are all
    // ambiguous: `severity: 'high'` matches five places, and `unaddressable` is
    // raised from two branches of which only this one is reachable in practice —
    // the other needs a fragile input that somehow has an accessible name. A
    // mutation aimed at a branch nothing reaches survives forever and teaches
    // nothing, which is how this one wasted two full runs.
    find: "        // with no accessible name announces as nothing to a screen reader.\n        audience: ['product', 'automation'],",
    replace:
      "        // with no accessible name announces as nothing to a screen reader.\n        audience: ['product'],",
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'An untargetable element must reach the automator, not only the product owner',
  },
  {
    file: 'src/tools/page-scanner.ts',
    find: 'unique: (occurrences.get(element.suggested) ?? 0) === 1,',
    replace: 'unique: true,',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A selector matching several elements must be reported as ambiguous',
  },
  {
    file: 'src/tools/identity.ts',
    find: '  if (/^:r[0-9a-z]+:$/i.test(id)) return false;',
    replace: '  // generated-id check removed',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A framework-generated id must not count as identity',
  },
  {
    file: 'src/tools/identity.ts',
    find: '  const total = Math.max(weighted, floor);',
    replace: '  const total = weighted;',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A decisive signal must carry a match, not be outvoted by weak disagreements',
  },
  {
    file: 'src/tools/identity.ts',
    find: '    if (usedBefore.has(candidate.beforeIndex) || usedAfter.has(candidate.afterIndex))',
    replace: '    if (false)',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'One element must never be matched to two',
  },
  {
    file: 'src/tools/identity.ts',
    find: '  if (result.confident && result.score >= threshold) {',
    replace: '  if (result.score >= threshold) {',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'Pairing must require confidence, not merely a score above the threshold',
  },
  {
    file: 'src/tools/identity.ts',
    find: "  add('name', bothHave(nameBefore, nameAfter), namesMatch);",
    replace: "  add('name', false, namesMatch);",
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'The accessible name must count — it is what most real pages offer',
  },
  {
    file: 'src/tools/page-scanner.ts',
    find: "if (el.affordance === 'toggle' && Object.keys(el.stateAttributes).length === 0) {",
    replace: 'if (false) {',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A toggle exposing no state must be reported as unobservable',
  },
  {
    file: 'src/tools/schema.ts',
    find: "if (type === 'null') acc.nullable = true;",
    replace: '// nullability dropped',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A field observed as null must be reported nullable',
  },
  {
    file: 'src/qe/exploration-policy.ts',
    find: 'if (control.isSubmit && !policy.allowFormSubmit) {',
    replace: 'if (false) {',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A read-only environment must refuse form submission',
  },
  {
    file: 'src/qe/exploration-policy.ts',
    // Both the test and prod policies set this, so the anchor carries the
    // maxStates below it to pin the mutation to prod, the stricter of the two.
    find: 'captureBodies: false,\n    denyLabels: [...DESTRUCTIVE_LABELS, ...OUTBOUND_LABELS],\n    maxStates: 15,',
    replace:
      'captureBodies: true,\n    denyLabels: [...DESTRUCTIVE_LABELS, ...OUTBOUND_LABELS],\n    maxStates: 15,',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'Payload bodies must not be written to disk outside local',
  },
  {
    file: 'apps/targets.ts',
    find: 'if (has(EFFECT_TAGS.writes) && !policy.allowWrites) {',
    replace: 'if (false) {',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A writing test must be refused on an environment that forbids writes',
  },
  {
    file: 'apps/targets.ts',
    find: "if (policy.care === 'disposable') return { allowed: true };",
    replace: 'return { allowed: true };',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'An untagged test must be treated as unknown, not harmless, off local',
  },
  {
    file: 'src/qe/claims.ts',
    find: "        'a `measured` claim must carry `n` — a caveat further down the page does not travel with the number',",
    replace: "        '',",
    source: 'LED-4 in docs/requirements.md',
    breaks: 'A figure written without its sample count must be invalid, not merely discouraged',
  },
  {
    file: 'src/qe/claims.ts',
    find: '  if (!AGENT_AUTHORED.includes(claim.type)) {',
    replace: '  if (false) {',
    source: 'LED-6 in docs/requirements.md',
    breaks: 'A run must not be able to author a claim a script derives from an artefact',
  },
  {
    file: 'src/qe/claims.ts',
    find: '  if (because.length === 0) return { claim, because };',
    replace: '  return { claim, because };',
    source: 'LED-3 in docs/requirements.md',
    breaks: 'A claim whose evidence is gone must lose its verdict, not keep it',
  },
  {
    file: 'src/qe/claims.ts',
    find: '    } else if (found.sha256 !== item.sha256) {',
    replace: '    } else if (false) {',
    source: 'LED-3 in docs/requirements.md',
    breaks: 'Evidence that changed under a claim must degrade it, like evidence that vanished',
  },
  {
    file: 'src/qe/claims.ts',
    find: '  if (noneDeclared) {',
    replace: '  if (true) {',
    source: 'LED-5 in docs/requirements.md',
    breaks: 'Silence about latitude must not read as a declaration of none',
  },
  {
    file: 'src/qe/claims.ts',
    find: "      unreadable.push(`claim ${(claim as Claim).id ?? '(no id)'}: ${problems.join('; ')}`);",
    replace: '      void problems;',
    source: 'LED-3 in docs/requirements.md',
    breaks: 'A malformed claim must be reported, since a short ledger reads as a quiet run',
  },
  {
    file: 'src/qe/ladder.ts',
    find: '        if (height(higher.layer) <= height(lower.layer)) continue;',
    replace: '        if (false) continue;',
    source: 'LAD-3 in docs/requirements.md',
    breaks: 'A peer or lower layer agreeing is not an overturn; only a layer above one is',
  },
  {
    file: 'src/qe/ladder.ts',
    find: "      (claim) => isMechanical(claim.layer) && claim.verdict === 'FAIL',",
    replace: "      (claim) => claim.verdict === 'FAIL',",
    source: 'LAD-3 in docs/requirements.md',
    breaks: 'Only a mechanical red is protected; an L3 judgement may be overruled by a person',
  },
  {
    file: 'src/qe/ladder.ts',
    find: "  if (dispute.layer !== 'L4') {",
    replace: '  if (false) {',
    source: 'LAD-5 in docs/requirements.md',
    breaks: 'A dispute below L4 reintroduces LAD-3 through a side door',
  },
  {
    file: 'src/qe/ladder.ts',
    find: '    verdictStands: claim.verdict,',
    replace: "    verdictStands: 'PASS',",
    source: 'LAD-5 in docs/requirements.md',
    breaks: 'A dispute is a defect report against the instrument, never an override of its answer',
  },
  {
    file: 'src/qe/ladder.ts',
    find: "      because:\n        'a dispute must name the suspected fault in the check — without one it is a disagreement with the answer, which is what LAD-3 refuses',",
    replace: "      because: '',",
    source: 'LAD-5 in docs/requirements.md',
    breaks: 'A refusal must name its reason, or the dispute path reads as arbitrary',
  },
  {
    file: 'src/qe/ladder.ts',
    find: '    (entry) => stepName.startsWith(`${entry.name} `) || stepName.startsWith(`${entry.name}:`),',
    replace: '    (entry) => stepName.startsWith(entry.name),',
    source: 'LAD-1 in docs/requirements.md',
    breaks: 'A step name must not be matched by a prefix that merely starts the same way',
  },
  {
    file: 'src/qe/ladder.ts',
    find: "  return { verdict: 'NEEDS JUDGEMENT', because, escalatesTo: 'L3' };",
    replace: "  return { verdict: 'PASS' };",
    source: 'LAD-4 in docs/requirements.md',
    breaks: 'A candidate fail at L2 escalates to L3; it does not become a pass',
  },
  {
    file: 'src/qe/mutation-restore.ts',
    find: '  if (now === inFlight.mutatedSha256) {',
    replace: '  if (true) {',
    source: 'Claude Opus 5, 2026-12-13 — the sweep that died mid-mutation',
    breaks: 'A file changed since the crash must never be overwritten by the recovery',
  },
  {
    file: 'src/qe/mutation-restore.ts',
    find: '  if (now === inFlight.originalSha256) {',
    replace: '  if (false) {',
    source: 'Claude Opus 5, 2026-12-13 — the sweep that died mid-mutation',
    breaks: 'A stale record over an already-restored file must not read as a crash',
  },
  {
    file: 'src/qe/mutation-restore.ts',
    find: '  if (current === null) {',
    replace: '  if (false) {',
    source: 'Claude Opus 5, 2026-12-13 — the sweep that died mid-mutation',
    breaks: 'A file that cannot be read must be refused, not written over',
  },
  {
    file: 'src/qe/mutation-restore.ts',
    find: '      if (attemptNumber < tries) await sleep(delayMs * attemptNumber);',
    replace: '      void attemptNumber;',
    source: 'Claude Opus 5, 2026-12-13 — the restore write failed on a transient lock',
    breaks: 'A retry that does not wait gives a transient lock no time to clear',
  },
  {
    file: 'src/qe/mutation-restore.ts',
    find: '  throw last;',
    replace: '  return { value: undefined as T, attempts: tries };',
    source: 'Claude Opus 5, 2026-12-13 — the sweep that died mid-mutation',
    breaks: 'A restore that never succeeded must throw, not report success',
  },
  {
    file: 'src/qe/verdicts.ts',
    find: "      verdict: 'NOT RUN',\n      weakest: null,",
    replace: "      verdict: 'PASS',\n      weakest: null,",
    source: 'VER-3 in docs/requirements.md',
    breaks: 'An aggregate over no members must not be a pass',
  },
  {
    file: 'src/qe/verdicts.ts',
    find: "  if (first.verdict === 'PASS') {",
    replace: '  if (true) {',
    source: 'VER-4 in docs/requirements.md',
    breaks: 'An aggregate must name its weakest member rather than reporting a pass over it',
  },
  {
    file: 'src/qe/verdicts.ts',
    find: "  'FAIL',\n  'NOT RUN',\n  'COULD NOT CHECK',\n  'NEEDS JUDGEMENT',\n  'PASS',\n];",
    replace: "  'PASS',\n  'FAIL',\n  'NOT RUN',\n  'COULD NOT CHECK',\n  'NEEDS JUDGEMENT',\n];",
    source: 'VER-4 in docs/requirements.md',
    breaks: 'A red must outrank a pass in an aggregate, or a green summary hides it',
  },
  {
    file: 'src/qe/verdicts.ts',
    find: '  return isVerdict(value) ? value : null;',
    replace: "  return isVerdict(value) ? value : 'COULD NOT CHECK';",
    source: 'VER-1 in docs/requirements.md',
    breaks: 'An unrecognised verdict must be refused, not defaulted into a known one',
  },
  {
    file: 'src/qe/verdicts.ts',
    find: "      return outcome.passed ? 'PASS' : 'FAIL';",
    replace: "      return 'PASS';",
    source: 'VER-2 in docs/requirements.md',
    breaks: 'A completed check that did not pass must not report a pass',
  },
  {
    file: 'src/qe/run-claims.ts',
    find: '    if (step.exitCode === null) continue;',
    replace: '    if (false) continue;',
    source: 'LED-2 in docs/requirements.md',
    breaks: 'A step that captured no exit code must earn no `passed` row',
  },
  {
    file: 'src/qe/run-claims.ts',
    find: "      verdict: step.passed ? 'PASS' : 'FAIL',",
    replace: "      verdict: 'PASS',",
    source: 'LED-1 in docs/requirements.md',
    breaks: 'A gate step that did not pass must not be recorded as one that did',
  },
  {
    file: 'src/qe/run-claims.ts',
    find: '  const stopped = facts.gateSteps.filter((step) => step.exitCode === null);',
    replace: '  const stopped: typeof facts.gateSteps = [];',
    source: 'LED-2 in docs/requirements.md',
    breaks: 'A check that never finished must not be silently absent from the record',
  },
  {
    file: 'src/qe/run-claims.ts',
    find: '    n: 1,',
    replace: '    n: undefined,',
    source: 'LED-4 in docs/requirements.md',
    breaks: 'Every figure from one run must carry n=1 in the row',
  },
  {
    file: 'src/qe/context-manifest.ts',
    find: '    systemPromptSha256: sha256(parts.systemPrompt),',
    replace: "    systemPromptSha256: 'fixed',",
    source: 'CTX-1 in docs/requirements.md',
    breaks:
      "An edit to a role's own instructions must move the manifest hash, not only a skill edit",
  },
  {
    file: 'src/qe/context-manifest.ts',
    find: 'if (matched.length > 0 && !varied) vacuous.push(name);',
    replace: 'if (false) vacuous.push(name);',
    source: 'CTX-2 in docs/requirements.md',
    breaks: 'A pair that varies nothing it claims to measure must not read as a clean comparison',
  },
  {
    file: 'src/qe/context-manifest.ts',
    find: '  if (unknown.length > 0) {',
    replace: '  if (false) {',
    source: 'CTX-2 in docs/requirements.md',
    breaks: 'A declaration naming a field that does not exist holds nothing and must say so',
  },
  {
    file: 'src/qe/context-manifest.ts',
    find: '  if (violations.length > 0) {',
    replace: '  if (false) {',
    source: 'CTX-2 in docs/requirements.md',
    breaks: 'A difference in a field the comparison claims to hold constant must exit non-zero',
  },
  {
    file: 'src/qe/context-manifest.ts',
    find: "  put('inputs.count', manifest.inputs.length);",
    replace: '  void 0;',
    source: 'CTX-2 in docs/requirements.md',
    breaks: 'An empty collection must still be a field, or a declaration cannot hold it',
  },
  {
    file: 'src/qe/context-manifest.ts',
    find: '  if (withManifest.length === 0) {',
    replace: '  if (false) {',
    source: 'CTX-1 in docs/requirements.md',
    breaks: 'Arms that recorded no context must be unattributable, never a pass',
  },
  {
    file: 'src/qe/context-manifest.ts',
    find: "    if (verdict === 'FAIL') worst = 'FAIL';",
    replace: "    if (false) worst = 'FAIL';",
    source: 'CTX-2 in docs/requirements.md',
    breaks: 'One arm out of step must fail the whole set',
  },
  {
    file: 'src/qe/context-manifest.ts',
    find: '    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))\n    .map((name) => {',
    replace: '    .map((name) => {',
    source: 'CTX-1 in docs/requirements.md',
    breaks: 'The hash must not move because the skills were named in a different order',
  },
  {
    file: 'src/tools/interstitial.ts',
    find: "path.includes('/cdn-cgi/challenge-platform') ||",
    replace: 'false ||',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A bot challenge must be reported rather than scanned as if it were the app',
  },
  {
    file: 'src/tools/interstitial.ts',
    find: '(appTraffic === undefined || CHALLENGE_TITLES.test(title))',
    replace: 'true',
    source: 'Claude Opus 5, 2026-12-11 — the practicesoftwaretesting false positive',
    breaks: 'A site merely behind Cloudflare must not be reported as a challenge page',
  },
  {
    file: 'src/tools/interstitial.ts',
    find: "(call.resourceType === 'xhr' || call.resourceType === 'fetch') &&",
    replace: 'true &&',
    source: 'Claude Opus 5, 2026-12-11 — a challenge page serves a 200 document too',
    breaks: 'A 200 document must not count as the application answering its own API',
  },
  {
    file: 'src/tools/interstitial.ts',
    find: 'if (observed.passwords > 0 && observed.interactive < 15) {',
    replace: 'if (false) {',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A sign-in page must not be mistaken for the application behind it',
  },
  {
    file: 'src/tools/crawl.ts',
    find: 'if (response.status >= 500) {',
    replace: 'if (false) {',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'An unreachable robots.txt must refuse the crawl, not grant permission',
  },
  {
    file: 'src/tools/crawl.ts',
    find: '      disallowed.push(next.url);',
    replace: '      // disallow ignored',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A path disallowed by robots.txt must be skipped and reported',
  },
  {
    file: 'src/tools/crawl.ts',
    find: "return (byPrefix.get(key)?.size ?? 0) >= minVariants ? '{slug}' : segment;",
    replace: 'return segment;',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'Slug segments must be induced, or every product page is its own template',
  },
  {
    file: 'src/tools/reveal.ts',
    find: 'if (rect.right <= 0 && rect.left < -1_000) continue;',
    replace: '// visually-hidden check removed',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A control parked off-screen must count as hidden, or focus reveals nothing',
  },
  {
    file: 'apps/targets.ts',
    find: 'return new RegExp(EFFECT_TAGS.readOnly);',
    replace: 'return undefined;',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A production run must be narrowed to read-only tests, not left unfiltered',
  },
  {
    file: 'src/tools/heal.ts',
    find: '  if (matches === 1) {',
    replace: '  if (false) {',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A selector that still resolves must win outright, not be re-scored',
  },
  {
    file: 'src/tools/heal.ts',
    find: '  if (matches === 0 && !sameOrigin(url, baseline.url)) {',
    replace: '  if (false) {',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A baseline must never be matched against a different origin',
  },
  {
    file: 'src/tools/heal.ts',
    find: '  if (!ranked.decisive) {',
    replace: '  if (false) {',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A heal that is too close to call must be refused, not resolved by rank',
  },
  {
    file: 'src/tools/heal.ts',
    find: '  if (isStableId(fingerprint.id)) rungs.push(`#${fingerprint.id}`);',
    replace: '  if (fingerprint.id !== null) rungs.push(`#${fingerprint.id}`);',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A framework-generated id must not be proposed as the replacement selector',
  },
  {
    file: 'src/tools/heal.ts',
    find: '  if (found > 1) {',
    replace: '  if (false) {',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A baseline must not be taken from a selector that matches several elements',
  },
  {
    file: 'src/qe/gate.ts',
    find: 'risks.push(`${healed.length} locator(s) healed`);',
    replace: '// mutated: healed locators no longer surface',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A healed locator must not pass unmentioned',
  },
  {
    file: 'src/qe/gate.ts',
    find: 'blockers.push(`${misdirected.length} locator(s) resolved against the wrong origin`);',
    replace: '// mutated: wrong-origin baselines no longer block',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A baseline used against the wrong origin must block the release',
  },
  {
    file: 'src/qe/gate.ts',
    find: 'risks.push(`${unresolved.length} locator(s) could not be resolved or healed`);',
    replace: '// mutated: unresolved locators no longer surface',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A locator that could neither resolve nor heal must be reported',
  },
  {
    file: 'src/qe/baselines.ts',
    find: '  if (parsed.version !== FORMAT_VERSION) {',
    replace: '  if (false) {',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A baseline file in an unknown format must be refused, not read as empty',
  },
  {
    file: 'src/qe/baselines.ts',
    find: "  const safe = name.replace(/[^a-z0-9]+/gi, '-').slice(0, 120);",
    replace: '  const safe = name;',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A test title must not be able to steer where its journal is written',
  },
  {
    file: 'src/qe/baselines.ts',
    find: '  return `${path}::${selector}`;',
    replace: '  return `${url}::${selector}`;',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'One baseline must serve every environment, not be recaptured per host',
  },
  {
    file: 'src/qe/baselines.ts',
    find: '  for (const key of [...baselines.keys()].sort()) sorted[key] = baselines.get(key)!;',
    replace: '  for (const key of baselines.keys()) sorted[key] = baselines.get(key)!;',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A recaptured baseline file must stay diffable, or no heal can be reviewed',
  },
  {
    file: 'src/fixtures/harness.ts',
    find: '          if (captureBaselines) captured.set(key, await captureBaseline(page, selector));',
    replace: '          captured.set(key, await captureBaseline(page, selector));',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'Baselines must only be captured when a run explicitly asks for it',
  },
  {
    file: 'src/tools/page-scanner.ts',
    find: "            el.scrollIntoView({ block: 'center', inline: 'center' });",
    replace: '            // mutated: hit-test where the element happens to be sitting',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'Occlusion must be judged after scrolling, because Playwright scrolls before clicking',
  },
  {
    file: 'src/tools/page-scanner.ts',
    find: '      window.scrollTo(scrolledFrom.x, scrolledFrom.y);',
    replace: '      // mutated: scroll position left wherever the scan ended',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A read-only scan must leave the page at the scroll position it found it',
  },
  {
    file: 'src/tools/accessible-name.ts',
    find: '    clean(parts.imageAlt)?.slice(0, 80) ??',
    replace: '',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'An image-only link must be named by its image alt, as every browser names it',
  },
  {
    file: 'src/tools/accessible-name.ts',
    find: '    clean(parts.value) ??',
    replace: '',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A submit input must be named by its value, which is its only label',
  },
  {
    file: 'src/tools/reveal.ts',
    find: '    const stillHoverOnly = claim.signatures.filter((signature) => !withoutHover.has(signature));',
    replace: '    const stillHoverOnly = claim.signatures;',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A hover reveal must disappear when the hover stops, or it arrived on its own',
  },
  {
    file: 'src/tools/heal.ts',
    find: '    if (conflicts.length === 0) {',
    replace: '    if (true) {',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A selector resolving to a contradicting element must be reported, not called intact',
  },
  {
    file: 'src/tools/heal.ts',
    find: '    if (index < 0) {',
    replace: '    if (false) {',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A selector resolving to a hidden element must not be reported as healthy',
  },
  {
    file: 'src/tools/heal.ts',
    find: '    if (count === 1) return rung;',
    replace: '    return rung;',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A proposed selector must resolve to exactly one element',
  },
  {
    file: 'src/qe/gate.ts',
    find: 'risks.push(`${drifted.length} locator(s) resolve to something that changed`);',
    replace: '// mutated: drift no longer surfaces',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A locator that drifted must reach the gate',
  },
  {
    file: 'src/tools/page-scanner.ts',
    find: "        audience: ['automation'],",
    replace: "        audience: ['product', 'automation'],",
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'An ambiguous selector must not be put in front of a product owner as a defect',
  },
  {
    file: 'src/tools/page-scanner.ts',
    find: "      audience: ['recon'],",
    replace: "      audience: ['product'],",
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'An unscanned frame is a declared blind spot, not a defect in the product',
  },
  {
    file: 'src/tools/probe.ts',
    find: '  if (zoom.horizontalOverflow) {',
    replace: '  if (false) {',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A reflow failure must be reported as a product defect, not buried in the map',
  },
  {
    file: 'src/tools/probe.ts',
    find: "    .then((): Settling => 'settled')",
    replace: "    .then((): Settling => 'timed-out')",
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A settled page must not be reported as an incomplete inventory',
  },
  {
    file: 'src/tools/page-scanner.ts',
    find: "    ...(options.settled === 'timed-out'",
    replace: '    ...(false',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'An inventory taken before the page settled must declare itself a floor',
  },
  {
    file: 'src/tools/probe.ts',
    // Dropping the `load` wait alone changes nothing while networkidle still runs,
    // so the mutation carrying this rule has to remove the networkidle wait.
    find: '  const settledTo: Settling = await page',
    replace: '  const settledTo: Settling = await Promise.resolve()',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'Content a page adds after load must still reach the map',
  },
  {
    file: 'src/quality/assertions.ts',
    find: '    if (writes && drivesPage && !checksTheWire) {',
    replace: '    if (false) {',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A writing UI test that checks only the DOM must be refused',
  },
  {
    file: 'src/quality/assertions.ts',
    find: 'const readsBack = /\\b(?:api|request)\\.get\\s*\\(/.test(block.code);',
    replace: 'const readsBack = true;',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A successful API write that is never read back must be refused',
  },
  {
    // Without inheritance every @writes describe tags nothing, and the UI write rule
    // silently stops applying to every spec written the conventional way.
    file: 'src/quality/assertions.ts',
    find: '      .flatMap((describe) => describe.tags);',
    replace: '      .flatMap(() => [] as string[]);',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: "A describe's effect tag must reach the tests inside it",
  },
  {
    file: 'src/quality/assertions.ts',
    find: 'tagsBetween(nameStart + nameLength, openIndex)',
    replace: 'tagsBetween(match.index, openIndex)',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A tag named in a test title must not count as a tag',
  },
  {
    file: 'src/quality/assertion-floor.ts',
    find: '    if (calls.length === 0) {',
    replace: '    if (false) {',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A test that asserts nothing must be refused, whatever stack it is written in',
  },
  {
    file: 'src/quality/assertion-floor.ts',
    find: '    if (unguarded.length === 0) {',
    replace: '    if (false) {',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A test whose every assertion is inside a branch must be refused',
  },
  {
    file: 'src/quality/assertion-floor.ts',
    find: '  return parts.length > 0 && parts.every((part) => LITERAL.test(part.trim()));',
    replace: '  return false;',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'An assertion on literals alone must be refused — no input can falsify it',
  },
  {
    // Read as one argument list, the table is an empty body and every table-driven case
    // is reported as asserting nothing: a detector firing on correct code.
    file: 'src/quality/assertion-floor.ts',
    find: '    if (/\\.each\\b/.test(declaration[0])) {',
    replace: '    if (false) {',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A table-driven case must be read from its second argument list, not from its table',
  },
  {
    file: 'src/quality/assertion-floor.ts',
    find: '    if (/\\.(?:skip|todo|fixme)\\b/.test(declaration[0])) {',
    replace: '    if (false) {',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A skipped declaration must not be judged — it never ran, so it never passed',
  },
  {
    file: 'src/fixtures/probes.ts',
    find: '  const delta = parsedStep !== null && parsedStep > 0 ? parsedStep : 1;',
    replace: '  const delta = 1;',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A boundary neighbour must be one step away, not one unit',
  },
  {
    // A login form's probes, tagged @writes, would run on a shared environment and
    // lock real accounts.
    file: 'src/qe/test-ideas.ts',
    find: "  const authenticates = elements.some((element) => element.type === 'password');",
    replace: '  const authenticates = false;',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A credential attempt must be left untagged so it runs on local only',
  },
  {
    file: 'src/qe/test-ideas.ts',
    find: "  if (type === 'password') return ideas;",
    replace: '',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A password field must never be handed a list of values to type',
  },
  {
    file: 'src/qe/test-ideas.ts',
    find: "  return endpoint.method === 'GET' && endpoint.response.length > 0;",
    replace: "  return endpoint.method === 'GET';",
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A bodiless GET must not be offered as the read that proves a write',
  },
  {
    file: 'src/qe/test-ideas.ts',
    find: '  if (predatesFormat(scan)) {',
    replace: '  if (false) {',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A scan in the old format must be refused out loud, not read as a thin page',
  },
  {
    file: 'src/qe/test-ideas.ts',
    find: '    if (seen.has(key)) return false;',
    replace: '    if (seen.size < 0) return false;',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A case shared by two controls must be printed once',
  },
  {
    // The shell route around every other bound: a commit the user never saw.
    file: 'src/qe/shell-guard.ts',
    find: '      if (GIT_WRITE.test(command)) {',
    replace: '      if (false) {',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A git write by an agent must be refused',
  },
  {
    file: 'src/qe/shell-guard.ts',
    find: '      if (NESTED_RUN.test(command)) {',
    replace: '      if (false) {',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A role run started from inside a run must be refused',
  },
  {
    file: 'src/qe/shell-guard.ts',
    find: '      if (SECRETS.test(command)) {',
    replace: '      if (false) {',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'Reading .env or a credential store from the shell must be refused',
  },
  {
    file: 'src/qe/shell-guard.ts',
    find: '        if (value !== scope.environment) {',
    replace: '        if (false) {',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A test run pointed at an environment other than the run’s must be refused',
  },
  {
    file: 'src/qe/shell-guard.ts',
    find: '        if (LOOPBACK.has(host) || hosts.has(host) || notAHost(host)) continue;',
    replace: '        continue;',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A host outside the app and its extraHosts must be refused',
  },
  {
    // The split this closes: specs and the gate ran against the registry default.
    file: 'src/qe/run-gate.ts',
    find: '    input.environment === null ? {} : { TEST_ENV: input.environment };',
    replace: '    {};',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'Every spec the gate runs must run in the run’s environment',
  },
  {
    file: 'src/qe/run-gate.ts',
    find: '          HARNESS_RESULTS_FILE: `${input.runDir}/results.json`,',
    replace: '',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'The gate must not write over the suite results the release gate reads',
  },
  {
    file: 'src/qe/run-gate.ts',
    find: '  if (gatePassed(record)) return null;',
    replace: '  if (false) return null;',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A passed gate must hand nothing to an investigator',
  },
  {
    // The split this closes: a subject run's worktree holds no `src/cli`, so every
    // script-shaped step died at ERR_MODULE_NOT_FOUND before it looked at the work.
    file: 'src/qe/run-gate.ts',
    find: '    input.harnessRoot === undefined ? path : posix(join(input.harnessRoot, path));',
    replace: '    path;',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks:
      'A subject run must be gated by the harness’s own scripts, not by a path that is not there',
  },
  {
    file: 'src/qe/run-target.ts',
    find: '  const extra = registered.extraHosts.map((host) => host.toLowerCase());',
    replace: '  const extra: string[] = [];',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'The hosts an app config allows must reach the run',
  },
  {
    file: 'src/qe/run-target.ts',
    find: "    problems.push('--app without --env: a run has no default environment');",
    replace: '    // mutated: an app with no environment resolves silently',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A run with no environment must be refused, not given a default',
  },
  {
    file: 'src/qe/run-lock.ts',
    find: '  if (!alive(existing.pid)) return { take: true, replacedStale: existing };',
    replace: '  return { take: true, replacedStale: existing };',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A second run must be refused while the first is alive',
  },
  {
    file: 'src/qe/readiness.ts',
    find: '    NEEDS_A_TARGET.has(request.role) &&',
    replace: '    false &&',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A role that tests a deployment must name its app and environment',
  },
  {
    file: 'src/qe/readiness.ts',
    find: '  if (changedSince.length === 0) return null;',
    replace: '  return null;',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A design older than the app’s changes must be warned about',
  },
  {
    file: 'src/qe/tool-hook.ts',
    find: '        if (decision.allowed || toolName === null) return { continue: true };',
    replace: '        return { continue: true };',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A refused tool call must reach the SDK as a deny',
  },
  {
    file: 'src/qe/tool-hook.ts',
    find: 'allowed: false,\n        reason: `the guard failed to decide',
    replace: 'allowed: true,\n        reason: `the guard failed to decide',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A guard that throws must refuse the call, not allow it',
  },
  {
    file: 'src/agents/compose.ts',
    find: '  if (skills.length === 0) return prompt;',
    replace: '  return prompt;',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A role’s declared skills must reach its prompt as text',
  },
  {
    // The split this closes: the subject's level block was a constant written for the unit
    // PoC, so composed for an integration run it told the role that anything needing a
    // process or a file "is not this level" — a prompt arguing against its own job.
    file: 'src/agents/subject-prompt.ts',
    find: '  return match === null ? null : (match[1] as SubjectLevel);',
    replace: "  return 'unit';",
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A subject run’s level must come from its role, not fall back to the unit definition',
  },
  {
    file: 'src/agents/subject-prompt.ts',
    // Always present, rather than present for three levels and absent for the fourth. An e2e
    // run told there is no browser has been told its own level is out of scope.
    find: "  const browser =\n    level === 'e2e'\n      ? ''\n      : `",
    replace: "  const browser =\n    false\n      ? ''\n      : `",
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A role whose level is the browser must not be told there is no browser',
  },
  {
    file: 'src/agents/subject-prompt.ts',
    find: '  if (level === null) {',
    replace: '  if (false) {',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A role that works at no test level must be given no level definition',
  },
  {
    // The comparator's own rules. They are enforced by its unit tests and by the integration test
    // that drives it as a process, which is why they can live in a different file from the rest.
    file: 'src/qe/mutation-compare.ts',
    find: '  if (hits !== 1) return null;',
    replace: '  if (false) return null;',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A mutation must apply to exactly one place, or not at all',
  },
  {
    file: 'src/qe/mutation-compare.ts',
    find: '  const known = new Set(before);\n  return after.filter((name) => !known.has(name));',
    replace: '  return [];',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A suite that stopped catching a mutation must be reported as weaker',
  },
  {
    file: 'src/cli/mutation-compare.ts',
    find: 'if (mutations.length === 0) {',
    replace: 'if (false) {',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'An empty mutation set must be refused, not scored as a perfect result',
  },
  {
    // The two rules the first live run earned: the banner must show an operator's override, and a
    // stopped run must not report itself as free. Both are killed by budget-line.test.ts.
    file: 'src/agents/budget-line.ts',
    find: '    line.overrodeTimeout',
    replace: '    false',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'An operator’s wall-clock override must be named in the banner',
  },
  {
    file: 'src/agents/budget-line.ts',
    find: '  const unmeasured = line.turns === 0 && line.stoppedBy !== null;',
    replace: '  const unmeasured = false;',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A run stopped before any result must report its cost as unmeasured, not zero',
  },
  {
    file: 'src/agents/models.ts',
    find: '    timeoutMs: declaredSeconds * 1000,',
    replace: '    timeoutMs: 180_000,',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A role’s declared wall clock must become its limit',
  },
  {
    file: 'src/qe/readiness.ts',
    find: '  if (path === undefined) {',
    replace: '  if (false) {',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A coder with no design must not start',
  },
  {
    file: 'src/qe/readiness.ts',
    find: '  if (reading.cases === 0) return',
    replace: '  if (false) return',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A design that lists no cases must not start a coder',
  },
  {
    file: 'src/qe/report.ts',
    find: "  if (report.report === 'test-design' && report.cases.length === 0) {",
    replace: '  if (false) {',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A test design with no cases must be refused by check-report',
  },
  {
    file: 'src/qe/run-gate.ts',
    find: '      if (appSpecs.length > 0) {',
    replace: '      if (false) {',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'Every app spec a coder changed must be fault-checked after the run',
  },
  {
    file: 'src/qe/run-gate.ts',
    find: "      problems.push('test-planner wrote no design file under apps/<app>/designs/');",
    replace: '      // mutated: a planner run with no design passes',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A planner run that wrote no design file must fail its gate',
  },
  {
    // Isolation by construction rests on this one comparison.
    file: 'src/qe/run-worktree.ts',
    find: "  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));",
    replace: '  return true;',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A path outside a run worktree must not count as inside it',
  },
  {
    file: 'src/qe/run-worktree.ts',
    find: '  return normalise(checkout) === normalise(base);',
    replace: '  return true;',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'Linked modules must be refused when the lockfile differs from the base commit',
  },
  {
    file: 'src/qe/file-guard.ts',
    find: '        if (!insideDir(value, root)) {',
    replace: '        if (false) {',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A file tool must not reach outside the run’s worktree',
  },
  {
    file: 'src/qe/file-guard.ts',
    find: '        if (SECRET_FILE.test(value.trim())) {',
    replace: '        if (false) {',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks:
      'A file tool must not read or edit .env, even inside the worktree — it is a person’s file',
  },
  {
    file: 'apps/targets.ts',
    find: '  return Number.isInteger(port) && port > 0 ? port : undefined;',
    replace: '  return undefined;',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A run’s port must move the target, or specs look where no server listens',
  },
  {
    file: 'src/qe/run-lock.ts',
    find: '  return `artifacts/locks/${app}-${environment}.lock`;',
    replace: "  return 'artifacts/run.lock';",
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'Runs against different targets must not share one lock',
  },
  // The runner's refusals, caught by tests/integration/role.int.test.ts. Every one of
  // these still ends at the --preflight exit those tests pass. Never mutate that exit:
  // the tests would then start a real, paid agent run.
  {
    file: 'src/cli/role.ts',
    find: '  if (designPath !== undefined && !(await committedAt(repoRoot, designBase, designPath))) {',
    replace: '  if (false) {',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'An uncommitted design must be refused — it never reaches the worktree',
  },
  {
    file: 'src/cli/role.ts',
    find: '  if (lockfile !== null) notReady.push(lockfile);',
    replace: '  // mutated: lockfile mismatch ignored',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A run must be refused when linked modules do not match the base lockfile',
  },
  {
    file: 'src/cli/role.ts',
    find: '  if (!lock.take) {',
    replace: '  if (false) {',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A run must be refused while another live run holds its target',
  },
  {
    file: 'src/cli/role.ts',
    find: "  if (family !== 'testing') {",
    replace: '  if (false) {',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A coding role must not run in another run’s worktree',
  },
  {
    file: 'src/cli/role.ts',
    find: '  if (!(await isRunWorktree(runRepo, reusePath))) {',
    replace: '  if (false) {',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'An investigator must not be pointed at a path that is not a run worktree',
  },
  {
    file: 'src/qe/facts.ts',
    find: '    if (external.counts.failing > 0) {',
    replace: '    if (false) {',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'Plan numbers must not be quotable while external tests are failing',
  },
  {
    file: 'src/qe/run-gate.ts',
    find: '  const place = worktree === undefined ? \'\' : ` --worktree "${posix(worktree)}"`;',
    replace: "  const place = '';",
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'An investigation must be pointed at the failed run’s worktree',
  },
  {
    file: 'src/qe/fault.ts',
    find: "        else outcome = corrupted > 0 ? 'survived' : 'untouched';",
    replace: "        else outcome = 'untouched';",
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A spec that passes over corrupted server responses must be refused',
  },
  {
    file: 'src/qe/fault.ts',
    find: "        else if (status !== 'passed') outcome = corrupted > 0 ? 'caught' : 'inconclusive';",
    replace: "        else if (status !== 'passed') outcome = 'caught';",
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A failure the fault did not cause must not count as caught',
  },
  {
    // Caught only by the integration test, which runs the probe spec under the fault.
    file: 'src/fixtures/harness.ts',
    find: '        if (!corruptible(route.request().resourceType())) return route.continue();',
    replace: '        return route.continue();',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'Under the fault a page’s calls to its server must be corrupted',
  },
  {
    // Uncounted, every failure under the fault reads as inconclusive and the check
    // refuses an API spec that did notice.
    file: 'src/fixtures/api.ts',
    find: '      corrupted += 1;\n      response.writeHead',
    replace: '      response.writeHead',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'Under the fault an API spec’s corrupted calls must be counted',
  },
  {
    // The driver's plan is the only thing standing between a generated write case and
    // a production session. Checked on the tag, because `actionAllowed` can only see a
    // write when a submit control is in front of it.
    file: 'src/qe/driver.ts',
    find: "if (idea.tag === '@writes' && !policy.allowWrites) {",
    replace: "if (idea.tag === '@writes' && false) {",
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A case that changes server state must not be offered on a read-only policy',
  },
  {
    // Unknown is not read-only. Removing this reads every effect `ideasFor` could not
    // establish as safe, which is the wrong default in exactly the wrong place.
    file: 'src/qe/driver.ts',
    find: 'if (idea.tag === null && !policy.allowWrites) {',
    replace: 'if (idea.tag === null && false) {',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'An idea whose effect was never established must not pass as a read',
  },
  {
    // The label rules and the form-submit rule reach the plan only through here, so
    // this one line carries `denyLabels` for the whole driver.
    file: 'src/qe/driver.ts',
    find: 'return verdict.allowed ? null : verdict.reason;',
    replace: 'return null;',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A control whose label commits to something must be refused in the plan too',
  },
  {
    // The set-not-multiset choice, which is the whole reason a list being used
    // normally does not spend the state ceiling. As a multiset, adding one todo row
    // is a new state and any session against a list burns its allowance on nothing.
    file: 'src/qe/state-model.ts',
    find: 'const signatures = [...new Set(observation.fingerprints.map(controlSignature))].sort();',
    replace: 'const signatures = observation.fingerprints.map(controlSignature).sort();',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A list growing by one row must not count as a new state',
  },
  {
    // Off by one at the ceiling. The guard asks this exact question, so `>` instead of
    // `>=` grants every session one state more than its policy allows.
    file: 'src/qe/state-model.ts',
    find: 'return this.seen.size >= maxStates;',
    replace: 'return this.seen.size > maxStates;',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'The state ceiling must refuse AT the limit, not one past it',
  },
  {
    // `maxStates` was enforced by nothing for months. This is the line that changed
    // that, and it is worth a mutation precisely because its absence is invisible —
    // the other two bounds keep working and the run looks bounded.
    file: 'src/qe/browser-guard.ts',
    // The anchor moved on 2026-12-01: the ceiling check was split out of its `if` so a state
    // model that throws could be refused rather than propagate, which is FAIL-1 for this guard.
    // `npm run mutate` only notices a stale anchor partway into a run, so this was caught by a
    // standalone anchor check — see PLAN item 129's neighbour, the `--anchors` gap.
    find: '        if (atCeiling) {',
    replace: '        if (false) {',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'An action past the state ceiling must be refused',
  },
  {
    // A missed look undercounts states, so the ceiling is enforced on a number lower
    // than the truth. Dropping the caveat turns a floor into an apparently exact count.
    file: 'src/qe/observer.ts',
    find: 'lines.push(\n          `${missedLooks} look(s) could not be taken, so that count is a FLOOR',
    replace:
      'lines.push(\n          `${missedLooks} look(s) could not be taken, so that count is a total',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'An undercounted state total must announce itself as a floor',
  },
  {
    // A session's notes were checked by nothing a session cares about until E6. This
    // is the rule that makes a charter mandatory, and without it "no issues found"
    // is coverage evidence for a scope nobody stated.
    file: 'src/qe/report.ts',
    find: '    if (report.charter === undefined) {',
    replace: '    if (false) {',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'An exploratory session without a charter must be refused',
  },
  {
    // The harder half of "name the oracle for every defect claim". Downgrading it to a
    // warning everywhere puts an unsupported claim back into a session, which is the
    // one document with no spec to settle it.
    file: 'src/qe/report.ts',
    find: "        level: report.report === 'exploratory-session' ? 'error' : 'warning',",
    replace: "        level: 'warning',",
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'In a session, a defect claim with no oracle must be an error',
  },
  {
    // An observation is something you watched happen. Allowing a weaker grade lets a
    // conclusion wear an observation's label, which is the confusion the severity was
    // added to prevent.
    file: 'src/qe/report.ts',
    find: "    if (finding.severity === 'observation' && finding.evidence !== 'direct') {",
    replace: '    if (false) {',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'An observation must rest on direct evidence',
  },
  {
    // Delegated to a local model on 2026-09-19 and reviewed by mutation. The name must
    // come from the run's own start time: taken from the clock, archiving one report
    // twice makes two entries for one run and every later count of the history is wrong.
    file: 'src/qe/run-history.ts',
    find: 'const at = Date.parse(startedAtIso);',
    replace: 'const at = Date.now();\n  void startedAtIso;',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'An archive name must come from the run, not from the clock',
  },
  {
    // A copy does not preserve mtime, so the only honest ordering is the stamp inside
    // the name. Without the sort a prune deletes by input order, which is readdir order.
    file: 'src/qe/run-history.ts',
    find: 'dated.sort((a, b) => b.at - a.at);',
    replace: '// mutated: input order stands in for age',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'Pruning must rank runs by the timestamp in the name',
  },
  {
    // The rule that stops this deleting somebody else's file. An unrecognised name has
    // to drop out of the conversation; handing back a number puts it in `remove`.
    file: 'src/qe/run-history.ts',
    find: '  if (match === null) return null;',
    replace: '  if (match === null) return 0;',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A file that is not an archive must never be pruned',
  },
  {
    // The survivor from the first review pass. `-5` against three runs cannot tell a
    // clamped count from an unclamped one, because both slices overrun the array; `-1`
    // can, and the test that proves it was added after this mutation stayed green.
    file: 'src/qe/run-history.ts',
    find: 'Number.isFinite(keepCount) ? Math.max(0, Math.trunc(keepCount)) : 0',
    replace: 'keepCount',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A negative keep count must keep nothing, not all but the last few',
  },
  {
    // AUD-1. Each of the four below breaks one half of the chain check. The ledger is the
    // basis of every other claim in the register, so a rule here that nothing tests makes
    // the whole of it decorative — the register says so in those words.
    file: 'src/qe/ledger.ts',
    find: 'if (parsed.hash !== recomputed) {',
    replace: 'if (false) {',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks:
      'An edited payload must be caught by the row carrying a hash its contents do not produce',
  },
  {
    file: 'src/qe/ledger.ts',
    find: 'if (parsed.prev !== expectedPrev) {',
    replace: 'if (false) {',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks:
      'An edit that repairs its own row hash must still be caught by the next row pointing at the old one',
  },
  {
    file: 'src/qe/ledger.ts',
    find: 'if (parsed.seq !== expectedSeq) {',
    replace: 'if (false) {',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A row removed, reordered or inserted must be caught by the sequence it leaves behind',
  },
  {
    // Without the sort, the same payload hashes two ways depending on the order its fields
    // were assigned, and the check reports an edit that never happened. A false FAIL sends
    // someone hunting nothing, which is worse than a false PASS here.
    file: 'src/qe/ledger.ts',
    find: '.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));',
    replace: ';',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'Two payloads differing only in key order must hash the same',
  },
  {
    // scan-drift already draws this line with its exit 2: a file it could not read is never
    // reported as a change it measured.
    file: 'src/qe/ledger.ts',
    find: "return { verdict: 'COULD NOT CHECK', because: `line ${i + 1} ${parsed}` };",
    replace: "return { verdict: 'FAIL', row: i + 1, because: `line ${i + 1} ${parsed}` };",
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A line that cannot be read must be COULD NOT CHECK, never tampering',
  },
  {
    // The specification-integrity gate. Its first hand-typed version searched the register for
    // references, so definition lines matched themselves and it reported no orphans while
    // sixteen existed. These three break each half of the replacement.
    file: 'src/qe/housekeeping.ts',
    find: 'if (!inArchitecture.has(id)) {',
    replace: 'if (false) {',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A requirement defined but named by no build step must be reported as an orphan',
  },
  {
    file: 'src/qe/housekeeping.ts',
    find: 'if (seen.has(id)) faults.push(`${id} is defined more than once in the register`);',
    replace: 'if (false) faults.push(`${id} is defined more than once in the register`);',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'An id defined twice must be reported, because ids here are permanent',
  },
  {
    // Two empty sets agree perfectly, which is how a check reports soundness it never
    // established. The vacuous pass is the failure this whole function exists because of.
    file: 'src/qe/housekeeping.ts',
    find: "return ['no requirement ids found in the register — the check cannot say anything'];",
    replace: 'return [];',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A register that parses to nothing must not be reported as a sound specification',
  },
  {
    // The page is HTML, so the backticked pattern can never match there. That branch was dead
    // when first written and a test is what found it.
    file: 'src/qe/housekeeping.ts',
    find: 'const BARE_REFERENCE = /\\b[A-Z]{2,5}-\\d+\\b/g;',
    replace: 'const BARE_REFERENCE = /^never-matches$/g;',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks:
      'A stale requirement id on the flow page must be reported, since that page is read by whoever can least check it',
  },
  {
    // No script can run the self-audit, so the obligation is the whole mechanism.
    file: 'src/qe/housekeeping.ts',
    find: "'PLAN.md changed, so a batch is being presented -- has the honesty-check skill run ' +",
    replace: "'' +",
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks:
      'A batch being presented must be asked whether the honesty-check skill has run against it',
  },
  {
    // AUD-2. Each of the five below opens the quiet opt-out a different way: a check that can
    // be skipped by not producing its input is not a check, and OUTSOURCING-LESSONS rule 1
    // records a required hand-back format that was simply never produced while nothing noticed.
    file: 'src/qe/ledger.ts',
    find: 'if (claim.foundPath === null) {',
    replace: 'if (false) {',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A run that wrote no record at all must fail',
  },
  {
    file: 'src/qe/ledger.ts',
    find: 'if (claim.foundPath !== claim.declaredPath) {',
    replace: 'if (false) {',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A record written somewhere other than the declared path must fail the run',
  },
  {
    file: 'src/qe/ledger.ts',
    find: 'if (claim.text === null) {',
    replace: 'if (false) {',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A record that exists but cannot be read must fail the run, not excuse it',
  },
  {
    // The case the chain cannot catch: an empty chain verifies perfectly and says nothing.
    file: 'src/qe/ledger.ts',
    find: 'if (chain.rows === 0 && claim.changedPaths.length > 0) {',
    replace: 'if (false) {',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A run that changed paths and recorded nothing must fail',
  },
  {
    // Inverting the test makes an empty record acceptable exactly when it is not. The first
    // version of this rule took a caller's didWork boolean, which was a bypass: passing false
    // reopened the opt-out one level above where AUD-2 closes it. It now reads the changed
    // paths, so the caller supplies evidence rather than a conclusion.
    file: 'src/qe/ledger.ts',
    find: 'if (chain.rows === 0 && claim.changedPaths.length > 0) {',
    replace: 'if (chain.rows === 0 && claim.changedPaths.length === 0) {',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'Whether an empty record is acceptable must be decided by what the run changed',
  },
  {
    // The four below are the rules a review found missing after AUD-1 and AUD-2 shipped. All
    // three attacks returned PASS against the first version with a green suite, because the
    // tests that would have failed did not exist.
    file: 'src/qe/ledger.ts',
    find: 'if (!chain.closed && (chain.rows > 0 || claim.changedPaths.length > 0)) {',
    replace: 'if (false) {',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A record cut short must fail the run, however many rows survive',
  },
  {
    file: 'src/qe/ledger.ts',
    find: 'if (closing !== null && closing.closes !== lines.length) {',
    replace: 'if (false) {',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A closing row that disagrees with how many rows are present must fail',
  },
  {
    file: 'src/qe/ledger.ts',
    find: 'if (extra.length > 0) return',
    replace: 'if (false) return',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'Content added to a committed row outside the hashed fields must be refused',
  },
  {
    // Without closes in the hash, a closing row can be demoted to an ordinary one and the
    // record silently reopens.
    file: 'src/qe/ledger.ts',
    find: 'rowHash(parsed.seq, parsed.prev, parsed.payload, parsed.closes ?? null)',
    replace: 'rowHash(parsed.seq, parsed.prev, parsed.payload)',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks:
      'The verifier must hash the closing marker, or a closing row can be demoted to an ordinary one',
  },
  {
    // The gate reported "named by no build step" while scanning the whole architecture, so an
    // id mentioned once in a premortem passed. Reverting the narrowing restores that.
    file: 'src/qe/housekeeping.ts',
    find: 'const inArchitecture = referencedIds(buildOrder);',
    replace: 'const inArchitecture = referencedIds(sources.architecture);',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A requirement has a home only when a build step names it, not when prose mentions it',
  },
  {
    // The appender. Each refusal below is the difference between a record and a file that
    // happens to contain rows.
    file: 'src/qe/run-record.ts',
    find: "if (state.state === 'closed') return 'the record is already closed; a closed record is final';",
    replace: 'if (false) return undefined;',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A closed record must refuse further rows, or its own count becomes a lie',
  },
  {
    file: 'src/qe/run-record.ts',
    find: "  if (state.state === 'new') return 'there is no record to close';",
    replace: '  if (false) return undefined;',
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'Closing a record that was never opened must be refused, not invented',
  },
  {
    // Without this the appender starts a fresh genesis row on top of a damaged file and
    // buries the break under valid rows - the ambiguity a review caught before an appender
    // existed.
    file: 'src/qe/ledger.ts',
    find: "return { state: check.closed ? 'closed' : 'open', last: parsed };",
    replace: "return { state: 'open', last: parsed };",
    source: 'Claude Opus 5 (predates the provenance rule)',
    breaks: 'A record that has closed must read as closed, not as one still open for writing',
  },
  {
    file: 'src/quality/tdd-gate.ts',
    find: "  if (input.outcomeWithoutChange === 'red') {",
    replace: "  if (input.outcomeWithoutChange !== 'not-run') {",
    source: 'Claude Opus 5 (the test-first rule, 2026-11-30)',
    breaks: 'A newly added test that passes must be refused, not read as a red bar',
  },
  {
    file: 'src/quality/tdd-gate.ts',
    find: "      verdict: 'COULD NOT CHECK',",
    replace: "      verdict: 'PASS',",
    source: 'Claude Opus 5 (the test-first rule, 2026-11-30)',
    breaks: 'An added test nothing ran must be COULD NOT CHECK, never a pass',
  },
  {
    file: 'src/quality/mutation-provenance.ts',
    find: "    if (source.trim() === '') tally.missing += 1;",
    replace: "    if (source === '') tally.missing += 1;",
    source: 'Claude Opus 5 (the provenance field, 2026-11-30)',
    breaks: 'A whitespace-only source must count as missing, not as a declared source',
  },
  {
    file: 'src/qe/run-gate.ts',
    find: '    if (changed.length === 0) {',
    replace: '    if (changed.length >= 0) {',
    source: 'Claude Opus 5 (binding test-first to a coding role gate, 2026-12-01)',
    breaks: 'A coding run that changed something must be given the test-first step',
  },
  {
    file: 'src/quality/red-bar.ts',
    find: '  if (/no tests found/i.test(output)) {',
    replace: '  if (false) {',
    source: 'Claude Opus 5 (reading a red-bar probe, 2026-12-01)',
    breaks: 'A run nobody can interpret must not be read as the red bar that lets a commit through',
  },
  {
    file: 'src/quality/red-bar.ts',
    find: '  if (readings.length === 0) {',
    replace: '  if (readings.length >= 0) {',
    source: 'Claude Opus 5 (reading a red-bar probe, 2026-12-01)',
    breaks: 'A batch of readings must be judged, not reported as unmeasured',
  },
  {
    file: 'src/quality/tdd-gate.ts',
    find: '  if (source.length === 0) {',
    replace: '  if (source.length >= 0) {',
    source: 'Claude Opus 5 (test-first by sensitivity, 2026-12-01)',
    breaks:
      'A test passing without the source change it arrived with must be refused, not read as a backfill',
  },
  {
    file: 'src/qe/file-guard.ts',
    find: "      if (root.trim() === '') {",
    replace: "      if (root.trim() === 'a root nothing is called') {",
    source: 'Claude Opus 5 (FAIL-1, declared failure directions, 2026-12-01)',
    breaks: 'A file guard with no worktree root must refuse every path, not allow every path',
  },
  {
    file: 'src/qe/browser-guard.ts',
    find: '            allowed: false,\n            reason:\n              `the state model could not be consulted',
    replace:
      '            allowed: true,\n            reason:\n              `the state model could not be consulted',
    source: 'Claude Opus 5 (FAIL-1, declared failure directions, 2026-12-01)',
    breaks: 'A browser guard whose state model cannot answer must refuse, not allow',
  },
  {
    file: 'src/qe/failure-directions.ts',
    find: '  return files.map(posix).filter((file) => !known.has(file));',
    replace: '  return [];',
    source: 'Claude Opus 5 (FAIL-1, declared failure directions, 2026-12-01)',
    breaks: 'A guard file with no declared failure direction must be named, not overlooked',
  },
  {
    file: 'src/qe/failure-directions.ts',
    find: '  return declared.map((entry) => entry.id).filter((id) => !exercised.has(id));',
    replace: '  return [];',
    source: 'Claude Opus 5 (FAIL-1, declared failure directions, 2026-12-01)',
    breaks: 'A declared direction that no test exercises must be named, not overlooked',
  },
  {
    file: 'src/qe/authority.ts',
    find: '    if (!permitted.has(tool)) {',
    replace: '    if (false) {',
    source: 'Claude Opus 5 (ID-2, declared authority, 2026-12-01)',
    breaks: 'A tool granted but not declared must be a fault',
  },
  {
    file: 'src/qe/authority.ts',
    find: '    if (!held.has(tool)) {',
    replace: '    if (false) {',
    source: 'Claude Opus 5 (ID-2, declared authority, 2026-12-01)',
    breaks: 'A tool declared but not granted must be a fault, which is the other direction',
  },
  {
    file: 'src/qe/authority.ts',
    find: '  if (granted.care !== null && !declared.care.includes(granted.care)) {',
    replace: '  if (granted.care !== null && declared.care.includes(granted.care)) {',
    source: 'Claude Opus 5 (ID-2, declared authority, 2026-12-01)',
    breaks: 'A run against a care level the role never declared must be refused',
  },
  {
    file: 'src/qe/authority.ts',
    find: "  const permittedBrowser = declared.browser === 'none' ? [] : browserTools;",
    replace: '  const permittedBrowser = browserTools;',
    source: 'Claude Opus 5 (ID-2, declared authority, 2026-12-01)',
    breaks: 'A role declaring no browser must not be handed browser tools',
  },
  {
    file: 'src/qe/authority.ts',
    find: '  return roleNames.filter((name) => declared[name] === undefined);',
    replace: '  return [];',
    source: 'Claude Opus 5 (ID-2, declared authority, 2026-12-01)',
    breaks: 'A role with no declared authority must be named, not overlooked',
  },
  {
    file: 'src/qe/remote-boundary.ts',
    find: "  if (input.payload === 'env') {",
    replace: '  if (false) {',
    source: 'Claude Opus 5 (SEC-2, the remote boundary, 2026-12-02)',
    breaks: 'A person .env file must be readable by no seam at all, local or remote',
  },
  {
    file: 'src/qe/remote-boundary.ts',
    find: "  if (input.endpoint === 'local') return { allowed: true };",
    replace: "  if (input.endpoint === 'remote') return { allowed: true };",
    source: 'Claude Opus 5 (SEC-2, the remote boundary, 2026-12-02)',
    breaks: 'The boundary must bound the remote endpoint, not wave it through',
  },
  {
    file: 'src/qe/remote-boundary.ts',
    find: '  if (NEVER_REMOTE.includes(input.payload)) {',
    replace: '  if (false) {',
    source: 'Claude Opus 5 (SEC-2, the remote boundary, 2026-12-02)',
    breaks: 'Captured bodies, scan output and session evidence must never reach a remote endpoint',
  },
  {
    file: 'src/qe/remote-boundary.ts',
    find: '  if (input.subjectSource === undefined) {',
    replace: '  if (false) {',
    source: 'Claude Opus 5 (SEC-2, the remote boundary, 2026-12-02)',
    breaks: 'A subject that declared nothing must be refused, not treated as public',
  },
  {
    file: 'src/qe/remote-boundary.ts',
    find: '  const found = declared.find((entry) => entry.model === model);',
    replace: '  const found = declared[0];',
    source: 'Claude Opus 5 (SEC-2, the remote boundary, 2026-12-02)',
    breaks: 'An endpoint nobody classified must be refused, not read as the first one declared',
  },
  {
    file: 'src/quality/mutation-selection.ts',
    find: "  if (argv.includes('--all')) {",
    replace: '  if (false) {',
    source: 'Claude Opus 5 (item 129, a sweep scoped to a commit range, 2026-12-05)',
    breaks: 'A full sweep and a commit range asked for together must be refused, not resolved',
  },
  {
    file: 'src/quality/mutation-selection.ts',
    find: "  return next === undefined || next.startsWith('-') ? { ref: 'upstream' } : { ref: next };",
    replace: "  return { ref: next ?? 'upstream' };",
    source: 'Claude Opus 5 (item 129, a sweep scoped to a commit range, 2026-12-05)',
    breaks: 'A flag following --since must not be read as a commit-ish',
  },
  {
    file: 'src/quality/mutation-selection.ts',
    find: '    if (hits !== 1) {',
    replace: '    if (hits === 0) {',
    source: 'Claude Opus 5 (item 129, a sweep scoped to a commit range, 2026-12-05)',
    breaks: 'An anchor matching several places must be reported, not only one matching none',
  },
  {
    file: 'src/quality/requirement-join.ts',
    find: '  const cited = new Set(prose.match(ID_SHAPED) ?? []);',
    replace:
      '  const cited = new Set(source.match(ID_SHAPED) ?? []); // mutated: data counts as a claim',
    source: 'TRACE-1 in docs/requirements.md (the requirement join, 2026-12-09)',
    breaks: 'A requirement id used as a fixture value is not a test claiming that requirement',
  },
  {
    file: 'src/quality/requirement-join.ts',
    find: 'const COMMENTS = [BLOCK_COMMENT, LINE_COMMENT];',
    replace: 'const COMMENTS = [BLOCK_COMMENT]; // mutated: a line comment is not prose',
    source: 'TRACE-1 in docs/requirements.md (the requirement join, 2026-12-09)',
    breaks: 'A citation written in a line comment must count, not only one in a doc block',
  },
  {
    file: 'src/quality/requirement-join.ts',
    find: '      if (!families.has(familyOf(id))) continue;',
    replace: '      // mutated: every id-shaped string is a stale citation',
    source: 'TRACE-1 in docs/requirements.md (the requirement join, 2026-12-09)',
    breaks: 'An id-shaped string from no requirement family is prose, not a stale reference',
  },
  {
    file: 'src/quality/requirement-join.ts',
    find: '    reachedByMutation: rows.filter((row) => row.mutations > 0).length,',
    replace: '    reachedByMutation: 0, // mutated: the half nobody counted stays uncounted',
    source: 'TRACE-1 in docs/requirements.md (the requirement join, 2026-12-09)',
    breaks: 'The ids a mutation rule reaches are counted even when no id is mutation-only',
  },
  {
    file: 'src/quality/requirement-join.ts',
    find: "  'A citation means a test NAMES a requirement in a comment. Nothing here reads the assertions\\n' +",
    replace: "  '' +",
    source: 'TRACE-1 in docs/requirements.md (the requirement join, 2026-12-09)',
    breaks: 'The report says a citation is a name, or its figure is read as coverage',
  },
  {
    file: 'src/quality/requirement-join.ts',
    find: '  if (join.testFilesRead === 0) return 2;',
    replace: '  // mutated: a scan that matched nothing reads as a suite citing nothing',
    source: 'TRACE-1 in docs/requirements.md (the requirement join, 2026-12-09)',
    breaks: 'A scan that read no test file is COULD NOT CHECK, not a measured zero',
  },
  {
    file: 'src/quality/requirement-join.ts',
    find: '  if (join.mutationSourcesRead === 0) return 2;',
    replace: '  // mutated: an unread mutation set reads as a set tracing to nothing',
    source: 'TRACE-1 in docs/requirements.md (the requirement join, 2026-12-09)',
    breaks: 'An unread mutation half is COULD NOT CHECK, not a set that traces to nothing',
  },
  {
    file: 'src/qe/inject-compare.ts',
    find: "    'Timebox 15 minutes.',",
    replace: '    // mutated: the timebox the readiness gate demands',
    source: 'INJ-1 in docs/requirements.md (the charter the plan printer emits, 2026-12-10)',
    breaks:
      'A charter the plan prints must satisfy readinessProblems, or every command it prints is refused at preflight',
  },
  {
    file: 'src/qe/inject-compare.ts',
    find: "      for (let next = argv[index + 1]; next !== undefined && !next.startsWith('--');) {",
    replace:
      "      for (let next = argv[index + 1]; next !== undefined && into.length === 0 && !next.startsWith('--');) { // mutated: one path per flag",
    source: 'INJ-1 in docs/requirements.md (the arms read off the command line, 2026-12-10)',
    breaks:
      'A list flag must keep every path it is given; dropping the rest scores six runs as n=1 and the floor hides it',
  },
  {
    file: 'src/agents/roles/test-planner.ts',
    find: '  maxTurns: 60,',
    replace: '  maxTurns: 20, // mutated: the limit that stopped the first live run',
    source: 'Claude Opus 5 (the first live test-planner run, 2026-12-10)',
    breaks:
      'A role whose prompt mandates five skill loads before it designs cannot finish in 20 turns',
  },
  {
    file: 'src/agents/roles/test-planner.ts',
    find: '1. **The design: \\`apps/<app>/designs/<feature>.md\\`.**',
    replace:
      '1. **The design: \\`artifacts/run/report.md\\`.** (mutated: the path nobody was told)',
    source: 'Claude Opus 5 (the design path the gate requires, 2026-12-10)',
    breaks:
      'The path a role is told to write must satisfy the pattern its gate matches, or the run fails for a path it never had',
  },
  {
    file: 'src/qe/session-evidence.ts',
    find: "const WANTED = ['report.md', 'summary.md'] as const;",
    replace:
      "const WANTED = ['report.md', 'summary.md', 'tool-use.jsonl'] as const; // mutated: stage the ledgers too",
    source: 'Claude Opus 5 (staging earlier sessions as evidence, 2026-12-10)',
    breaks:
      'Staging a session wholesale puts forty files of screenshots and ledgers in front of a planner',
  },
  {
    file: 'src/qe/session-evidence.ts',
    find: "    if (!found.files.includes('report.md')) {",
    replace: '    if (false) { // mutated: a summary alone counts as evidence',
    source: 'Claude Opus 5 (staging earlier sessions as evidence, 2026-12-10)',
    breaks:
      'A killed run left a summary and no report; staging it passes a chat message off as a report',
  },
  {
    file: 'src/qe/session-evidence.ts',
    find: "  if (sessions.size === 0) return '';",
    replace: "  if (sessions.size === 0) return 'No earlier sessions were staged.';",
    source: 'Claude Opus 5 (staging earlier sessions as evidence, 2026-12-10)',
    breaks: 'Announcing an empty evidence directory sends the role hunting for the real one',
  },
  {
    file: 'src/agents/client.ts',
    find: '      const arrived = await Promise.race([iterator.next(), deadline]);',
    replace:
      '      const arrived = await iterator.next(); // mutated: let the wait own the loop again',
    source: 'Claude Opus 5 (the wall clock measured on a live run, 2026-12-10)',
    breaks:
      'A run blocked mid-tool-call must be released by its own limit; a for-await wait ran 4.4x over',
  },
  {
    file: 'src/agents/client.ts',
    find: "        stoppedBy ??= budget.exceeded() ?? 'wall-clock timeout';",
    replace:
      "        stoppedBy ??= 'wall-clock timeout'; // mutated: a second name for one condition",
    source: 'Claude Opus 5 (one vocabulary for the timeout, 2026-12-10)',
    breaks: 'The wall clock must report the same phrasing whichever check catches it',
  },
];

/**
 * Which mutations this run will attempt.
 *
 * `--changed` narrows to the mutations whose target file the working tree has
 * touched. That is the difference between a thirty-second check while editing one
 * module and a five-minute one, and the short loop is the one that gets run.
 *
 * The full list stays the default and stays the gate before a push. A scoped run
 * tells you the rules you just touched are still held; it says nothing whatever
 * about the rest, and the output below never lets it pretend otherwise. A partial
 * score read as a full one is precisely the failure this tool exists to prevent.
 */
/**
 * Paths that differ between a ref and the tree as it stands now.
 *
 * Deliberately `git diff <ref>` rather than `<ref>...HEAD`: the question is everything that
 * changed since that point, committed or not, because a pre-push check run on a dirty tree should
 * cover both. Untracked files are added separately, since a diff never sees them.
 */
async function changedSince(ref: string): Promise<string[]> {
  const target = ref === 'upstream' ? '@{u}' : ref;
  const { stdout } = await run('git', ['diff', '--name-only', target], { windowsHide: true });
  const { stdout: untracked } = await run('git', ['ls-files', '--others', '--exclude-standard'], {
    windowsHide: true,
  });
  return [...new Set([...stdout.split('\n'), ...untracked.split('\n')])]
    .map((line) => line.trim().replace(/\\/g, '/'))
    .filter((path) => path !== '');
}

async function changedFiles(): Promise<string[]> {
  const { stdout } = await run('git', ['status', '--porcelain'], { windowsHide: true });
  return stdout
    .split('\n')
    .map((line) => line.slice(3).trim())
    .filter((path) => path !== '')
    .map((path) => path.replace(/\\/g, '/'));
}

/**
 * `--coverage` prints which harness files have a declared rule and which have none, then exits
 * without running anything.
 *
 * It exists because the alternative was writing the figures down. A sweep reporting `182/182`
 * says every declared rule can fail; it says nothing about the rules nobody declared, and the
 * difference was recorded in `PLAN.md` as "54 of 125 files" — three inventory counts in a file
 * whose own rule is that a count nobody re-counts rots and is then believed. Numbers are the
 * first thing to go stale, so this prints them on demand and the prose names the command.
 *
 * `apps/` is not scanned: those are subjects under test, not harness code, and the sweep does
 * not run their projects either.
 */
async function reportCoverage(): Promise<void> {
  const declared = new Set(MUTATIONS.map((m) => m.file));
  const sources: string[] = [];
  const walk = async (dir: string): Promise<void> => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const path = `${dir}/${entry.name}`;
      if (entry.isDirectory()) await walk(path);
      else if (entry.name.endsWith('.ts')) sources.push(path);
    }
  };
  await walk('src');

  const bare = sources.filter((f) => !declared.has(f)).sort();
  const missing = [...declared].filter((f) => !sources.includes(f) && !f.startsWith('apps/'));

  console.log(`Mutation coverage of the harness source
`);
  console.log(`  files under src/            ${sources.length}`);
  console.log(`  with a declared rule        ${sources.length - bare.length}`);
  console.log(`  with none                   ${bare.length}`);
  console.log(`  rules declared              ${MUTATIONS.length}`);
  if (missing.length > 0) {
    console.log(`
  the registry names ${missing.length} file(s) that do not exist:`);
    for (const f of missing) console.log(`    ${f}`);
  }
  console.log(`
No rule has been declared for these, so nothing has shown that anything in them`);
  console.log(`can fail. A test may still exercise them; that is a weaker claim.
`);
  for (const f of bare) console.log(`  ${f}`);
  console.log(
    `
A mutation score is not a coverage figure. ${MUTATIONS.length} rules over ` +
      `${sources.length - bare.length} of ${sources.length} files is what a full sweep scores.`,
  );
  console.log('');
  console.log(describeProvenance(tallyProvenance(MUTATIONS.map((mutation) => mutation.source))));
}

/**
 * Before anything else: did a previous sweep die mid-mutation.
 *
 * First, because every other thing this command does is wrong in the presence of a live mutation.
 * `--anchors` reports the rule's `find` string as unresolvable, the baseline suite goes red and
 * the sweep announces "the suite fails before any mutation", and a scoped run measures a tree
 * nobody intended. All three happened on 2026-12-12, and the message a person actually saw blamed
 * the suite.
 *
 * It restores only a file that is byte-for-byte the mutation a sweep wrote — `recoveryFor` says
 * why — and refuses, loudly, for anything else.
 */
if (existsSync(IN_FLIGHT)) {
  let record: InFlight | null = null;
  try {
    record = JSON.parse(readFileSync(IN_FLIGHT, 'utf8')) as InFlight;
  } catch (error) {
    console.error(
      `${IN_FLIGHT} exists and is not readable JSON (${(error as Error).message}). A sweep wrote ` +
        `it before mutating a file, so a file may still hold a mutation. Check \`git status\` ` +
        `before running anything else.`,
    );
    process.exit(2);
  }

  let current: string | null = null;
  try {
    current = readFileSync(record!.file, 'utf8');
  } catch {
    current = null;
  }

  const recovery = recoveryFor(record!, current);
  if (recovery.action === 'restore') {
    writeFileSync(recovery.file, recovery.original, 'utf8');
    console.error(
      `Recovered: ${recovery.because}\n  put the original back and removed ${IN_FLIGHT}.`,
    );
    unlinkSync(IN_FLIGHT);
  } else if (recovery.action === 'nothing-to-do') {
    console.error(`${recovery.because} — removing ${IN_FLIGHT}.`);
    unlinkSync(IN_FLIGHT);
  } else {
    console.error(`REFUSING: ${recovery.because}`);
    process.exit(2);
  }
}

if (process.argv.includes('--coverage')) {
  await reportCoverage();
  process.exit(0);
}

/**
 * `--anchors` checks that every mutation still points at exactly one place, and runs nothing.
 *
 * The same check already happened inside a sweep — but *after* the 65-second baseline, so a stale
 * anchor surfaced partway into a run that rewrites source files in place. On a tree with
 * uncommitted work that is the hazard that already bit once. A field rename broke an anchor twice
 * in one week and a hand-written script caught it both times, which is the argument for making it
 * a mode rather than a side effect.
 */
if (process.argv.includes('--anchors')) {
  const faults = anchorFaults(MUTATIONS, (file) => {
    try {
      return readFileSync(file, 'utf8');
    } catch {
      return null;
    }
  });
  console.log(
    `${MUTATIONS.length} mutation(s) checked, ${faults.length} anchor(s) that do not resolve to ` +
      `exactly one place.`,
  );
  for (const fault of faults) console.log(`  ${fault}`);
  process.exit(faults.length === 0 ? 0 : 2);
}

/**
 * `--since [ref]` scopes to a commit range rather than the working tree.
 *
 * Item 129. The default scope asks git what is dirty, and after a commit nothing is — so the
 * mutation half of the pre-push rule was vacuous exactly when it mattered. `upstream` is resolved
 * here because that is git's business, not a parser's; `@{u}` fails loudly on a branch with no
 * upstream rather than guessing a remote.
 */
const since = parseSince(process.argv);
if ('error' in since) {
  console.error(since.error);
  process.exit(2);
}

/**
 * The touched reach is what a run attempts unless `--all` asks for the whole set.
 *
 * The reasoning, and the figures behind it, are in `sweepScope`. The short version: 152 of
 * these 191 mutations guard files that had not changed in seven to eleven weeks, so the full
 * sweep was mostly paying to re-prove frozen tooling.
 */
const requestedScope = sweepScope(process.argv);
if ('error' in requestedScope) {
  console.error(requestedScope.error);
  process.exit(2);
}
const scoped = requestedScope.kind === 'changed';

/**
 * `--shard k/n` runs every nth mutation, so several processes can divide a sweep.
 *
 * It exists because the cost is startup, not test execution: 1.85s of boot per mutation, measured
 * 2026-11-30, against 3.3s for a whole caught mutation. Startup is largely single-threaded, so
 * overlapping it is the one lever that touches the six minutes of boot a full sweep spends.
 *
 * A shard rewrites source in place exactly as a full run does, so two shards must not share a
 * working tree — run each in its own worktree.
 */
const shardArgument = process.argv.includes('--shard')
  ? (process.argv[process.argv.indexOf('--shard') + 1] ?? '')
  : null;
const shard = parseShard(shardArgument);
if ('error' in shard) {
  console.error(shard.error);
  process.exit(2);
}

let selected = MUTATIONS;

if (scoped) {
  const touched = 'ref' in since ? await changedSince(since.ref) : await changedFiles();
  const map = await harnessMap();
  const neighbours = oneHop(map, touched);
  const inScope = [...touched, ...neighbours];

  /**
   * Tests count as a reason to re-run, which `--changed` used not to notice.
   *
   * A mutation's outcome changes when the test that catches it changes — weaken an assertion and
   * the rule quietly stops being covered while no source file moves. The old scope saw nothing,
   * which made it wrong rather than merely narrow, in precisely the situation where a suite's
   * sensitivity is most likely to have changed.
   */
  const changedTests = touched.filter((path) => path.startsWith('tests/') && path.endsWith('.ts'));
  const covering = new Map(map.files.map((file) => [file.path, file.testedBy]));
  selected = mutationsToRun(MUTATIONS, inScope, changedTests, covering).map(
    (index) => MUTATIONS[index] as Mutation,
  );

  const coveredFiles = [...new Set(selected.map((mutation) => mutation.file))];

  const { decision, message } = describeScope({
    // The scope as typed, so the header names the flag that produced the number rather than a
    // fixed string. `--since` over a commit range used to report `Scoped to --changed`.
    scope: 'ref' in since ? `--since ${since.ref}` : '--changed',
    selectedCount: selected.length,
    totalCount: MUTATIONS.length,
    touchedFiles: touched,
    neighbourFiles: neighbours,
    coveredFiles,
  });

  console.log(message);
  // Exit 2 rather than 0: nothing was measured, and a run that measured nothing must not be
  // readable as a run that found nothing wrong. The 0-or-1 answer comes later, from survivors.
  if (decision.kind === 'could-not-check') process.exit(decision.exitCode);
  console.log('');
}

const attempted = selected.filter((_, index) => shard.take(index));
if (attempted.length !== selected.length) {
  console.log(`Running ${shard.label}: ${attempted.length} of ${selected.length} selected.
`);
}
selected = attempted;

const PLAYWRIGHT = PLAYWRIGHT_CLI;

/**
 * Runs the suites and reports whether they passed.
 *
 * Distinguishing "the tests failed" from "the tests could not be started" matters
 * more here than anywhere else: if a spawn failure were treated as a failing suite,
 * every mutation would look caught while nothing ran at all — a mutation tool
 * reporting a perfect score having tested nothing. This exact thing happened when
 * the runner was invoked through the `npx` shim, which fails with EINVAL on Windows.
 */
async function suitePasses(
  stopAtFirstFailure: boolean,
  specs: readonly string[] = [],
): Promise<boolean> {
  try {
    await run(
      process.execPath,
      [
        PLAYWRIGHT,
        'test',
        // The project filter stays on even for a scoped run. Dropping it made every project
        // eligible, including the app subjects whose config starts web servers, and a measured
        // shard came back 503s against 493s — the saving swallowed by server boot. Every spec a
        // covering set can name lives in one of these three projects, so the filter costs nothing
        // and the `no tests found` guard below catches it if that ever stops being true.
        ...PROJECTS,
        '--reporter=dot',
        // A mutation is caught the moment one test fails; the remaining several hundred tell us
        // nothing. Not used for the baseline, where the question is the opposite one — is
        // *everything* green — and stopping early would answer it dishonestly.
        //
        // **The figures that used to sit here were wrong, and they misled a later session.** They
        // claimed 3.3s per caught mutation and that scoping to the project which can kill it was
        // worth 4%, "almost entirely fixed process startup". Both came from one mutation. Measured
        // properly on 2026-11-30 over a whole shard — 24 mutations, `--shard 1/8` — the cost was
        // **493s, or 20.5s each**, which puts a full sweep near 65 minutes. `--max-failures=1`
        // stops at the first failure, but *reaching* it means running most of a 50s project, so
        // the early exit saves far less than it appears to.
        //
        // Hence the scoped path above. n=1 is not a measurement; that is rule 1b, and this comment
        // is what it costs to break it.
        ...(stopAtFirstFailure ? ['--max-failures=1'] : []),
      ],
      { windowsHide: true },
    );
    return true;
  } catch (error) {
    const e = error as { code?: number | string; stdout?: string; stderr?: string };
    /**
     * A scoped run that matched nothing exits non-zero, which this function would otherwise
     * report as a failing suite — and a failing suite means the mutation was caught. That is a
     * false pass in the dangerous direction: the score would rise for a mutation nothing tested.
     */
    if (/no tests found/i.test(`${e.stdout ?? ''}${e.stderr ?? ''}`)) {
      throw new Error(
        `The covering specs matched no tests (${specs.join(', ') || 'none named'}). Refusing to ` +
          `score this mutation: a run that matched nothing exits non-zero and would be read as ` +
          `the rule having been caught.`,
      );
    }
    if (typeof e.code === 'string') {
      throw new Error(
        `Could not start the test runner (${e.code}). Refusing to report a mutation score — ` +
          `every mutation would look caught while nothing ran.`,
      );
    }
    return false;
  }
}

/**
 * Every anchor must resolve to exactly one place, checked before anything runs.
 *
 * This used to print `SKIP` and carry on, which is a line nobody reads at the top
 * of a five-minute run. Two rules had been silently unchecked for a while that way
 * — `resolveLocator` was restructured and `proposeSelector` became a ladder, and
 * both anchors quietly stopped matching. The score still said 100%, of a smaller
 * denominator than anyone thought.
 *
 * An anchor matching *several* places is the same problem wearing a different hat:
 * `String.replace` takes the first, so the mutation applies somewhere, just not
 * necessarily where the rule lives. One anchor here matched five.
 *
 * Refusing is the only honest response. A mutation runner that quietly tests less
 * than its list is the exact failure it exists to catch.
 */
const badAnchors: string[] = [];

console.log('Baseline: running the unit + integration suites unmutated…');
if (!(await suitePasses(false))) {
  console.error('The suite fails before any mutation. Fix that first.');
  process.exit(2);
}
console.log('Baseline green.\n');

let caught = 0;
const survivors: Mutation[] = [];

for (const mutation of selected) {
  const target = await readFile(mutation.file, 'utf8').catch(() => null);
  if (target === null) {
    badAnchors.push(`  ${mutation.file} does not exist — ${mutation.breaks}`);
    continue;
  }
  const hits = target.split(mutation.find).length - 1;
  if (hits !== 1) {
    badAnchors.push(
      `  ${hits === 0 ? 'no match' : `${hits} matches`} in ${mutation.file} — ${mutation.breaks}`,
    );
  }
}
if (badAnchors.length > 0) {
  console.error(
    `${badAnchors.length} mutation(s) have an anchor that does not resolve to exactly one place:\n` +
      `${badAnchors.join('\n')}\n\n` +
      `Refusing to run. A score computed over a shrunken list reads as a full one.`,
  );
  process.exit(2);
}

/**
 * How long each mutation took, because nobody could say where the time went.
 *
 * **Four measurements on 2026-11-30, all of the same 24-mutation shard:** 493s running all three
 * projects, 503s naming only the specs that import the mutated file, 510s with the project filter
 * restored, 517s trying the unit specs first. **No variant moved the number** — about 20.5s per
 * mutation throughout — while a standalone invocation of all three projects naming one spec file
 * measured **2.5s**. The cost is therefore not the breadth of the suite, and three separate
 * attempts to explain it from the outside were wrong: the comment that used to claim 3.3s and
 * "almost entirely fixed process startup" from one sample, and two theories of mine.
 *
 * So the sweep now reports its own timings. Guessing was tried.
 */
const timings: [number, string][] = [];

/**
 * The file this process has mutated right now, for the signal handlers below.
 *
 * A module-level handle rather than a parameter because a signal arrives outside the loop: a
 * handler cannot be passed the local `original` of whichever iteration was in flight.
 */
let inFlight: { file: string; original: string } | null = null;

/**
 * Put the file back when the process is asked to stop.
 *
 * **Synchronous on purpose.** Node does not wait for a promise inside a signal handler, so an
 * `await writeFile` here is a restore that may never land — which is the same silent broken tree
 * with better intentions. `writeFileSync` completes before `exit` runs.
 *
 * 130 and 143 are the conventional codes for SIGINT and SIGTERM: a sweep stopped by a person did
 * not fail, and reporting it as a failure is the fold `VER-3` is about.
 */
for (const [signal, code] of [
  ['SIGINT', 130],
  ['SIGTERM', 143],
] as const) {
  process.on(signal, () => {
    if (inFlight !== null) {
      try {
        writeFileSync(inFlight.file, inFlight.original, 'utf8');
        console.error(`\n${signal}: put ${inFlight.file} back before exiting.`);
      } catch (error) {
        console.error(
          `\n${signal}: COULD NOT restore ${inFlight.file} (${(error as Error).message}). ` +
            `The original bytes are in ${IN_FLIGHT} under "original" — restore it before anything else.`,
        );
      }
      try {
        unlinkSync(IN_FLIGHT);
      } catch {
        // The record outliving its mutation is harmless: the next run reads it, finds the file
        // already original, and says the record is stale.
      }
    }
    process.exit(code);
  });
}

for (const mutation of selected) {
  const original = await readFile(mutation.file, 'utf8');
  const mutated = original.replace(mutation.find, mutation.replace);

  // Written **before** the mutation, not after: a record created after the write cannot describe
  // a crash that happens during it.
  await mkdir('artifacts', { recursive: true });
  await writeFile(
    IN_FLIGHT,
    `${JSON.stringify(inFlightFor(mutation, original, mutated), null, 2)}\n`,
    'utf8',
  );
  inFlight = { file: mutation.file, original };

  let stillPasses: boolean;
  let tookMs: number;
  try {
    await writeFile(mutation.file, mutated, 'utf8');
    const startedAt = Date.now();
    stillPasses = await suitePasses(true);
    tookMs = Date.now() - startedAt;
  } finally {
    /**
     * The restore, retried, and in a `finally` so a throw from the suite runner cannot skip it.
     *
     * A failure here is fatal and loud. The alternative — carry on and mutate the next file —
     * leaves two broken files instead of one and buries the first report under several hundred
     * lines of sweep output.
     */
    const { attempts } = await withRetries(() => writeFile(mutation.file, original, 'utf8')).catch(
      (error: unknown) => {
        console.error(
          `\nCOULD NOT restore ${mutation.file} after applying "${mutation.breaks}": ` +
            `${(error as Error).message}\nThe original bytes are in ${IN_FLIGHT} under "original". ` +
            `Restore it before running anything else — the mutation is live in your working tree.`,
        );
        process.exit(2);
      },
    );
    if (attempts > 1) {
      console.error(`  · restoring ${mutation.file} took ${attempts} attempts`);
    }
    inFlight = null;
    await unlink(IN_FLIGHT).catch(() => undefined);
  }

  timings.push([tookMs, mutation.breaks]);

  if (stillPasses) {
    survivors.push(mutation);
    console.log(`SURVIVED ${mutation.breaks}`);
  } else {
    caught += 1;
    console.log(`caught   ${mutation.breaks}`);
  }
}

const total = caught + survivors.length;
// Where the time went, printed rather than guessed at. Four attempts to explain this sweep's
// cost from the outside were wrong before anything measured it per mutation.
if (timings.length > 0) {
  const totalMs = timings.reduce((sum, [ms]) => sum + ms, 0);
  const slowest = [...timings].sort((a, b) => b[0] - a[0]).slice(0, 5);
  console.log(
    `\nTime: ${(totalMs / 1000).toFixed(0)}s over ${timings.length} mutation(s), mean ` +
      `${(totalMs / timings.length / 1000).toFixed(1)}s each.`,
  );
  for (const [ms, breaks] of slowest) {
    console.log(`  ${(ms / 1000).toFixed(1)}s  ${breaks}`);
  }
}
const score = total === 0 ? 0 : Math.round((caught / total) * 100);
if (scoped) {
  // Deliberately not a percentage. A scoped run covers the rules you touched and
  // nothing else, and a number that looks like a score would be read as one.
  console.log(
    `\nScoped result: ${caught}/${total} caught, across the files you changed and the ` +
      `file(s) one hop from them. A rule held on a neighbour is a real check and is NOT ` +
      `evidence about your change; the scope above says which files were which.` +
      `\nThis is NOT the mutation score — ${MUTATIONS.length - total} rule(s) went` +
      ` unchecked — \`--all\` sweeps them, takes 35-45 minutes, and is periodic, not per-push.`,
  );
} else {
  // A shard's fraction is NOT the mutation score, and a percentage printed without that said
  // out loud is the one number a reader will quote. Startup is why shards exist, so this path
  // will be taken whenever a sweep is divided.
  console.log(
    'label' in shard && shard.label !== 'the whole set'
      ? `\n${shard.label}: ${caught}/${total} caught (${score}%). This is NOT the mutation ` +
          `score — the other shards hold the rest of the ${MUTATIONS.length} rule(s).`
      : `\nMutation score: ${caught}/${total} (${score}%)`,
  );
  // Recorded for `npm run plan:facts`, only on a full run — a scoped record would be
  // quoted as the score. Written after every mutation has been restored, so its
  // timestamp is later than any file this run touched.
  await writeFile(
    'artifacts/mutation.json',
    `${JSON.stringify({ caught, total, ranAt: new Date().toISOString() }, null, 2)}\n`,
    'utf8',
  );
}

if (survivors.length > 0) {
  console.log('\nSurvivors — these rules are not actually tested:');
  for (const s of survivors) console.log(`  - ${s.breaks}  (${s.file})`);
  console.log('\nA surviving mutation means the suite would stay green if that rule broke.');
}

process.exit(survivors.length > 0 ? 1 : 0);
