/**
 * `FAIL-1` — every guard and check declares which way it fails, and a test exercises the failure
 * rather than the success.
 *
 * **What it prevents, and what it has already cost.** A guard believed to fail closed that fails
 * open. `docs/requirements.md` names two instances in shape; 2026-12-01 produced three more in a
 * single session, none caught by any test:
 *
 * - the test-first probe read import-shaped text inside a string as a real import, and declared a
 *   red bar for modules that will never exist
 * - the same probe returned at the first file whose subject was absent, leaving two of five added
 *   tests unprobed, so one file's red bar passed the whole batch
 * - the first pre-commit gate extracted its command through a `python` that may not exist and fell
 *   through to "allow" whenever it was missing — fully configured, and on an image with only
 *   `python3` it would never once have run
 *
 * Each failed in the direction of *passing*. None was a guard nobody had considered; each was a
 * guard whose direction nobody had written down or exercised.
 *
 * **Closed and open, defined.** A guard fails *closed* when, unable to decide, it refuses — the
 * cost is work wrongly blocked. It fails *open* when, unable to decide, it allows — the cost is
 * the thing it exists to stop, unnoticed. Neither is universally right: a gate on a commit should
 * refuse what it cannot read, while a check that cannot run must not report a pass, which is why
 * `COULD NOT CHECK` exists as a word of its own. What this requirement forbids is not a direction
 * but an *undeclared* one.
 *
 * **Two completeness rules, because a registry rots in two ways.** A new guard can be added
 * without declaring (`guardFilesWithoutDeclaration`), and a declaration can sit here with nothing
 * exercising it (`declarationsWithoutExercise`). Either one alone leaves this file readable and
 * untrue, which is worse than having no registry at all.
 *
 * **The limit, stated rather than hidden.** Only files ending `-guard.ts` under `src/`, and the
 * hook scripts, are detected mechanically. The verdict-shaped checks below are declared by hand, because nothing
 * distinguishes a function that returns a verdict from one that returns a string. A new check of
 * that shape can still be added without declaring a direction, and closing that would need either
 * a naming convention or a type the checks share.
 */

export type FailureDirection = 'closed' | 'open';

export interface GuardDeclaration {
  /** Stable name a test uses to claim it exercises this entry. */
  id: string;
  /** Where the guard lives, repo-relative with forward slashes. */
  module: string;
  /** What it stands between. */
  guards: string;
  /** Which way it goes when it cannot decide. */
  direction: FailureDirection;
  /** What a test must break to make it undecidable. Without this nobody knows what to break. */
  dependency: string;
  /** Why that direction is right here, so it can be argued with rather than assumed. */
  because: string;
}

export const DECLARED: readonly GuardDeclaration[] = [
  {
    id: 'shell',
    module: 'src/qe/shell-guard.ts',
    guards: 'what a run may do in a shell: git writes, nested runs, secrets, hosts, its own record',
    direction: 'closed',
    dependency: 'the scope it is constructed with — environment and allowed hosts',
    because:
      'a run that declared no environment may not choose one, and a shell is the widest tool on ' +
      'offer: it could reach everything the browser was refused',
  },
  {
    id: 'file',
    module: 'src/qe/file-guard.ts',
    guards: 'which paths a file tool may touch — inside the worktree, and never a secret',
    direction: 'closed',
    dependency: 'the worktree root it is given',
    because:
      'a path it cannot place is a path outside the run, and the main checkout is someone else’s ' +
      'state',
  },
  {
    id: 'browser',
    module: 'src/qe/browser-guard.ts',
    guards: 'which browser tools a session may call, against its exploration policy',
    direction: 'closed',
    dependency: 'the policy and the state source it is constructed with',
    because:
      'the register records this guard’s fail-closed claim as never having been shown, which is ' +
      'one of the two instances FAIL-1 was written from',
  },
  {
    id: 'commit-filter',
    module: '.claude/hooks/commit-filter.sh',
    guards: 'whether a tool payload lands work in version control and must be gated',
    direction: 'closed',
    dependency: 'the payload on stdin, and the matcher it runs',
    because:
      'an unreadable payload is an unknown command. Its first version failed open when its ' +
      'interpreter was missing, which is the failure this whole requirement generalises',
  },
  {
    id: 'precommit-gate',
    module: '.claude/hooks/precommit-gate.sh',
    guards: 'a handover that the housekeeping pass has not approved',
    direction: 'closed',
    dependency: 'the classifier script it delegates to',
    because:
      'only exit 1 from the classifier means "leave it alone"; a missing or broken classifier ' +
      'lands anywhere else and is gated, because the alternative is failing open',
  },
  {
    id: 'record',
    module: 'src/qe/ledger.ts',
    guards: 'whether a run produced a record worth believing',
    direction: 'closed',
    dependency: 'the record file itself',
    because:
      'AUD-2: a check that can be skipped by not producing its input is not a check, so an absent ' +
      'record fails the run rather than passing quietly',
  },
  {
    id: 'anchor',
    module: 'src/qe/anchor.ts',
    guards: 'whether a record still matches the anchor written as the run proceeded',
    direction: 'closed',
    dependency: 'the anchor file',
    because:
      'an anchor that can be deleted to silence the comparison would be the same quiet opt-out ' +
      'one layer down',
  },
  {
    id: 'test-first',
    module: 'src/quality/tdd-gate.ts',
    guards: 'whether each added test can fail without the change it arrived with',
    direction: 'closed',
    dependency: 'the probe outcome handed in',
    because:
      'unmeasured is not verified: an outcome nobody ran is COULD NOT CHECK, kept apart from both ' +
      'a pass and a refusal because a person fixes them differently',
  },
  {
    id: 'probe-reading',
    module: 'src/quality/red-bar.ts',
    guards: 'what a probe run actually showed, as opposed to what its exit code suggests',
    direction: 'closed',
    dependency: 'the runner’s output',
    because:
      '`red` is the outcome that lets a commit through, so a run nobody can interpret must not ' +
      'take that door — the same output was misread as a failing spec the day before',
  },
  {
    id: 'plan-freshness',
    module: 'src/qe/housekeeping.ts',
    guards: 'whether PLAN.md was re-verified against the commit being prepared',
    direction: 'closed',
    dependency: 'the stamp read out of PLAN.md',
    because:
      'a plan with no readable stamp cannot be shown to be current, and this rule has already ' +
      'refused in CI what it had just approved locally',
  },
];

/** Forward slashes, so a declaration matches a path found on either platform. */
const posix = (path: string): string => path.replace(/\\/g, '/');

/**
 * Guard files on disk that no entry above declares.
 *
 * The mechanical half of the rule: a guard can be written and wired without anyone deciding which
 * way it fails, and nothing else in the repository would notice.
 */
export function guardFilesWithoutDeclaration(
  files: readonly string[],
  declared: readonly GuardDeclaration[],
): string[] {
  const known = new Set(declared.map((entry) => posix(entry.module)));
  return files.map(posix).filter((file) => !known.has(file));
}

/**
 * Declarations that no test claims to exercise.
 *
 * The other half: a direction written down and never shown is a claim about behaviour, and this
 * repository has measured what an unexercised claim is worth.
 */
export function declarationsWithoutExercise(
  declared: readonly GuardDeclaration[],
  exercisedIds: readonly string[],
): string[] {
  const exercised = new Set(exercisedIds);
  return declared.map((entry) => entry.id).filter((id) => !exercised.has(id));
}
