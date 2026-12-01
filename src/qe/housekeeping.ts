/**
 * The rules behind `npm run precommit`, as pure functions.
 *
 * They lived inside the CLI, where the only way to test one was to stage drift in the
 * real repository — and the first attempt at that left `docs/conventions.md` dirty
 * whenever a run was interrupted. Worse, a mutation disabling the undocumented-command
 * rule **survived**, because the only test asserted the README was currently honest
 * rather than that the rule could fail. A rule that cannot be given a bad input has
 * not been tested.
 */

/** Commands a document tells a reader to run. */
export function commandsNamedIn(text: string): string[] {
  return [...new Set([...text.matchAll(/npm run ([\w:-]+)/g)].map((match) => match[1] ?? ''))];
}

/**
 * Repo paths a document points at.
 *
 * Deliberately narrow. A detector that cries wolf is worse than none, so this only
 * accepts a path under a known root, skips globs, and requires a file extension —
 * `apps/<app>/coverage.md` is a pattern, not a claim.
 */
export function pathsNamedIn(text: string): string[] {
  const candidates = [
    ...[...text.matchAll(/`([^`\n]+)`/g)].map((match) => match[1] ?? ''),
    ...[...text.matchAll(/\]\(([^)\s]+)\)/g)].map((match) => match[1] ?? ''),
  ];
  return [
    ...new Set(
      candidates.filter(
        (candidate) =>
          /^(src|tests|apps|docs|scripts|\.claude|\.ai|\.github)\/[\w./-]+\.\w+$/.test(candidate) &&
          !candidate.includes('*'),
      ),
    ),
  ];
}

/**
 * Commands that exist and the README never mentions.
 *
 * The drift that actually happened, and the direction the first version of this gate
 * missed entirely: it checked that documented commands exist, not that existing
 * commands are documented. `npm run precommit` slipped through on the run that
 * introduced it, one message after five README fixes.
 *
 * `internal` is why this is not a blanket rule. Demanding a README entry for
 * `typecheck` and `format:check` — parts that `check` composes — would cry wolf on ten
 * commands to catch the one that matters, and then get ignored.
 */
export function undocumentedCommands(
  scripts: string[],
  readme: string,
  internal: Record<string, string>,
): string[] {
  return scripts
    .filter((name) => name !== 'test' && !(name in internal) && !readme.includes(`npm run ${name}`))
    .sort();
}

/**
 * Skills that exist and the catalogue never lists.
 *
 * The same drift as an undocumented command, and it happened twice in two messages:
 * `test-techniques` and `visual-inspection` were written, wired into roles, enforced
 * by a test that nothing is orphaned — and absent from both READMEs. Being loadable
 * is not the same as being findable.
 */
export function uncataloguedSkills(skills: string[], catalogue: string): string[] {
  return skills.filter((name) => !catalogue.includes(`\`${name}\``)).sort();
}

export interface Consequence {
  touches: RegExp;
  obligation: string;
}

/**
 * What changed, and which document talks about that kind of thing.
 *
 * A static checklist asks an agent to remember what it did, which is precisely what an
 * agent does not reliably do — this repo has the evidence. Reading the diff turns
 * "think about the README" into "you changed package.json, and the README lists
 * commands".
 */
export const CONSEQUENCES: Consequence[] = [
  {
    // The arsenal item that already existed and went unused. Its own description says to run it
    // after 3-5 items, before presenting a batch, at session boundaries, and whenever the human
    // questions quality. On 2026-11-29 all four conditions fired and it was invoked zero times;
    // run by hand afterwards it found a quadratic append in the new ledger that no gate had,
    // plus two gaps carried across sessions. No script can run it, so this prints the trigger at
    // the moment someone is already looking -- the same reason every other question here is
    // printed rather than enforced.
    touches: /^\.ai\/state\/PLAN\.md$/,
    obligation:
      'PLAN.md changed, so a batch is being presented -- has the honesty-check skill run ' +
      'against it? Not after the next batch: now, while the work is still in front of you',
  },
  {
    touches: /^package\.json$/,
    obligation:
      'package.json changed — a new command belongs in the README Commands table and ' +
      'usually in TOOLBOX (src/agents/common.ts); a new dependency may belong in the ' +
      'README Stack list, and in docs/sources.md if an idea came with it',
  },
  {
    touches: /^src\/agents\/roles\//,
    obligation:
      'a role changed — check families and BROWSER_ACCESS in roles.ts, the README ' +
      'status row, and whether PLAN.md still says how many roles have never run',
  },
  {
    touches: /^\.claude\/skills\/[^/]+\/SKILL\.md$/,
    obligation:
      'a skill changed — it must be declared by a role (roles.test.ts enforces it) ' +
      'and listed in .claude/skills/README.md and the README Practices paragraph',
  },
  {
    touches: /^src\/(cli|tools)\//,
    obligation:
      'a capability changed — if it is something a person or an agent would invoke, ' +
      'the README and TOOLBOX are where they will look for it',
  },
  {
    touches: /^\.env\.example$/,
    obligation:
      '.env.example changed — the README has repeated its values before, and was ' +
      'still recommending an AGENT_MAX_TURNS that had been deleted for good reason',
  },
  {
    touches: /^src\/qe\//,
    obligation:
      'a rule changed — does it have a mutation proving the test can fail, and does ' +
      'PLAN.md still describe it correctly under Proven or Not proven?',
  },
  {
    touches: /^docs\/(requirements|accountable-loop)\.md$|^docs\/flow\.html$/,
    obligation:
      'a specification changed — does every requirement id still appear in a build ' +
      'step, do the precondition lists in docs/requirements.md and ' +
      'docs/accountable-loop.md still name the same ids, does docs/flow.html still ' +
      'show the same build order and the same ids per stage, and did a count get ' +
      'written that will rot? The register said "thirty-odd requirements" while ' +
      'holding 64, sixteen ids had no build step at all, and the flow page claimed ' +
      'eighteen skills against seventeen on disk',
  },
];

export interface PlanStamp {
  /** The hash `PLAN.md` names as its head, if it names one. */
  recorded: string | undefined;
  head: string;
  /** HEAD's parent; absent on a repository's first commit. */
  parent: string | undefined;
  planChangedInHead: boolean;
  /**
   * Whether `PLAN.md` is edited in the working tree, and so part of the commit being prepared.
   *
   * Without this the check **passes the very commit it then refuses.** CI proved it on
   * `3b8cea1`: HEAD was `e9bc107`, which had updated `PLAN.md`, so `planChangedInHead` was true
   * and the parent-stamp branch below called a stamp of `ba8acf3` fresh — while `PLAN.md` sat
   * modified on disk, naming the commit before the one it was about to be committed on top of.
   * The commit went out green locally and failed in CI, where the same rule read the committed
   * tree instead of the prepared one.
   *
   * It bites whenever two consecutive commits touch the plan, which is the normal rhythm of
   * this file, so the gap had been open for as long as the rule has.
   */
  planChangedInWorkingTree: boolean;
  /**
   * Whether **anything** is staged or modified — i.e. whether a commit is actually being
   * prepared.
   *
   * Without it this check could not tell "about to commit code without the plan" from "just
   * looking at a clean tree", and refusing the second would make the command unusable for
   * asking whether the plan is current. Undefined means the caller did not say, and the
   * permissive reading is taken — a check that refuses a question it was not asked is worse
   * than one that answers it.
   */
  dirtyWorkingTree?: boolean;
}

/**
 * Whether `PLAN.md` was checked against the tree being committed.
 *
 * **A file cannot contain the hash of the commit that includes it.** The first version
 * of this rule demanded the stamp equal HEAD, so it failed on every plan that had just
 * been updated and committed, and forced a hash bump before every later commit whether
 * anything had changed or not. A check that fires every time gets satisfied by editing
 * the hash, not by re-verifying the plan.
 *
 * So there are two fresh states: updated against HEAD and not yet committed, or updated
 * in HEAD itself and stamped with its parent. A code-only commit after a plan commit is
 * neither, and that is the drift worth refusing.
 *
 * **The parent-stamp state is only fresh while the plan is unedited.** Once `PLAN.md` is
 * modified in the working tree it belongs to the commit being prepared, whose parent will be
 * the current HEAD — so it must name HEAD, and a stamp of HEAD's parent is stale by one. Before
 * that distinction existed, this function approved a tree and then refused the commit made from
 * it, which is the worst thing a pre-commit check can do: it moves a failure from the desk,
 * where it costs a minute, to CI, where it costs a red build and a second commit.
 */
export function planFreshness(stamp: PlanStamp): { fresh: boolean; reason: string } {
  const { recorded, head, parent, planChangedInHead, planChangedInWorkingTree, dirtyWorkingTree } =
    stamp;
  if (recorded === undefined) {
    return { fresh: false, reason: 'PLAN.md names no head — expected: Head is `<sha>`' };
  }
  if (sameCommit(recorded, head)) {
    return { fresh: true, reason: `updated against HEAD ${head}` };
  }
  const sameAsParent = parent !== undefined && sameCommit(recorded, parent);
  if (sameAsParent && planChangedInHead && !planChangedInWorkingTree) {
    /**
     * Fresh as a **committed** state and stale as a **pending** one, which is the distinction
     * that let this rule fail CI twice.
     *
     * The committed tree at HEAD is fine: the plan was updated in HEAD and names its parent. But
     * a commit made from here with the plan untouched produces a tree where the stamp names the
     * grandparent and the latest commit did not update the plan — the code-only-commit case this
     * rule exists to refuse. CI then refuses what this command had just approved, which is the
     * worst thing a pre-commit check can do.
     *
     * It happened on `3b8cea1` with a dirty plan, which `planChangedInWorkingTree` fixed, and
     * again on `27cdbf9` with a clean one, which it did not. So the honest form of the check is
     * about the commit being prepared rather than the one that exists: **the plan must be part of
     * it and must name HEAD.** That is also what this file's own first line asks for — before
     * every commit, every fact re-verified — so the rule and the doctrine now agree.
     */
    if (dirtyWorkingTree === true) {
      return {
        fresh: false,
        reason:
          `it names ${recorded}, which is HEAD's parent, and this commit does not touch it. ` +
          `Once committed, ${recorded} becomes the grandparent and the plan reads as left behind ` +
          `— the code-only-commit case. Re-verify it and name ${head} as the head.`,
      };
    }
    return { fresh: true, reason: `updated in HEAD ${head}, stamped with its parent` };
  }
  if (sameAsParent && planChangedInHead && planChangedInWorkingTree) {
    return {
      fresh: false,
      reason:
        `it names ${recorded}, which is HEAD's parent, and it is edited again in the working ` +
        `tree. The commit you are about to make has ${head} as its parent, so the stamp is ` +
        `stale by one — name ${head} as the head.`,
    };
  }
  return {
    fresh: false,
    reason:
      `it names ${recorded}, HEAD is ${head}, and the latest commit did not update it. ` +
      `Re-run the commands, update what changed, delete what is no longer true, and ` +
      `name ${head} as the head.`,
  };
}

/** Short hashes of different lengths name the same commit when one prefixes the other. */
function sameCommit(a: string, b: string): boolean {
  return a.startsWith(b) || b.startsWith(a);
}

/** Items that apply to any change at all, however small. */
/**
 * The specification-integrity check: does every requirement id still have a home, and does
 * every id anyone refers to still exist?
 *
 * Named rather than numbered, because "item 127" is an identifier only two people can decode.
 * It lives here beside `planFreshness` and exits non-zero from `npm run precommit`, so it is a
 * gate rather than advice — and advice with no gate gets skipped, which `HANDOFF.md` says and
 * this session demonstrated by quoting rules while breaking them.
 *
 * **Why it is a script.** It was hand-typed three times across two sessions, and the first
 * version was wrong in the worst available way: it searched the register for references, and the
 * definition lines matched, so every id looked referenced and it reported no orphans at all.
 * There were sixteen. A second hand-typed pass then produced a false positive by splitting on
 * inline bold. A check that has been wrong twice by hand is the definition of one that must be
 * written down and tested.
 *
 * **It takes the architecture as the source of references, not the register.** That is what
 * kills the original bug by construction: `docs/accountable-loop.md` contains no definition
 * lines, so there is nothing to strip and nothing that can accidentally match itself.
 */
export interface SpecSources {
  /** `docs/requirements.md` — the only place an id is defined. */
  register: string;
  /** `docs/accountable-loop.md` — where every id must appear in a build step. */
  architecture: string;
  /** `docs/flow.html` — a readme for people. Ids here must exist; it need not name them all. */
  page: string;
}

const DEFINITION = /^\*\*([A-Z]{2,5}-\d+) —/gm;
const REFERENCE = /`([A-Z]{2,5}-\d+)`/g;
/**
 * On the page, ids are plain text inside markup rather than backticked, so `REFERENCE` can
 * never match there. That branch was dead when written, and the test that asked it to find a
 * stale id on the page is what exposed it. Checked against all three documents: this pattern
 * produces no false matches — external catalogue references here are written `ISO 4217` and
 * `RFC 9110`, with a space rather than a hyphen.
 */
const BARE_REFERENCE = /\b[A-Z]{2,5}-\d+\b/g;

const RANGE = /`([A-Z]{2,5})-(\d+)`–`\1-(\d+)`/g;

/** Ids defined in the register, in order, including any defined more than once. */
/**
 * The requirement ids the register actually defines.
 *
 * Exported because an id-shaped string is not an id: UTF-8, GONE-4 and CAL-9 all match the shape
 * and none is a requirement. Anything asking whether a test cites a requirement has to ask the
 * register, never the pattern.
 */
export function definedIds(register: string): string[] {
  return [...register.matchAll(DEFINITION)].map((m) => m[1] ?? '');
}

/** Ids a document refers to, with `A-1`-`A-7` ranges expanded to every id they cover. */
function referencedIds(text: string): Set<string> {
  const found = new Set([...text.matchAll(REFERENCE)].map((m) => m[1] ?? ''));
  for (const m of text.matchAll(RANGE)) {
    const group = m[1] ?? '';
    const low = Number(m[2]);
    const high = Number(m[3]);
    for (let n = low; n <= high; n++) found.add(`${group}-${n}`);
  }
  found.delete('');
  return found;
}

/** The ids one passage names, used to hold the two precondition lists to each other. */
function idsIn(text: string): Set<string> {
  return new Set([...text.matchAll(REFERENCE)].map((m) => m[1] ?? ''));
}

function between(text: string, from: string, to: string): string {
  const start = text.indexOf(from);
  if (start === -1) return '';
  const end = text.indexOf(to, start + from.length);
  return text.slice(start, end === -1 ? undefined : end);
}

/**
 * Every fault found, one sentence each, so a caller can print them and exit non-zero. An empty
 * array means the three documents agree.
 */
export function specFaults(sources: SpecSources): string[] {
  const faults: string[] = [];
  const defined = definedIds(sources.register);

  if (defined.length === 0) {
    // A register that parses to nothing would otherwise report every other check as clean,
    // which is the vacuous pass this whole function exists because of.
    return ['no requirement ids found in the register — the check cannot say anything'];
  }

  const seen = new Set<string>();
  for (const id of defined) {
    if (seen.has(id)) faults.push(`${id} is defined more than once in the register`);
    seen.add(id);
  }

  // Only the build order counts as a home. Scanning the whole architecture made this report
  // "named by no build step" while measuring "appears anywhere in the document" — so a
  // requirement mentioned once in a premortem paragraph passed, which is this repository's
  // signature failure inside the gate built to catch it. Found by probing the gate with an id
  // that is defined, discussed in prose, and in no step.
  const buildOrder = between(sources.architecture, '## Build order', '\n## ');
  if (buildOrder === '') {
    return ['the build order could not be found, so no requirement was checked for a home'];
  }
  const inArchitecture = referencedIds(buildOrder);
  for (const id of seen) {
    if (!inArchitecture.has(id)) {
      faults.push(`${id} is defined but named by no build step — an aspiration, not a plan`);
    }
  }

  for (const id of referencedIds(sources.architecture)) {
    if (!seen.has(id))
      faults.push(`the architecture names ${id}, which the register does not define`);
  }
  for (const id of new Set(sources.page.match(BARE_REFERENCE) ?? [])) {
    if (!seen.has(id)) faults.push(`the flow page names ${id}, which the register does not define`);
  }

  // The two precondition lists are written out separately in two documents, so they are the
  // pair most likely to drift apart without either looking wrong on its own.
  const registerTier = idsIn(
    between(sources.register, '## Preconditions', '## The minimum viable loop'),
  );
  const architectureTier = idsIn(
    between(sources.architecture, 'Step 0 is the precondition tier', 'It is not step 1'),
  );
  if (registerTier.size === 0 || architectureTier.size === 0) {
    faults.push('one of the two precondition lists could not be found, so they were not compared');
  } else {
    for (const id of registerTier) {
      if (!architectureTier.has(id)) {
        faults.push(`${id} is a precondition in the register but not in the architecture's step 0`);
      }
    }
    for (const id of architectureTier) {
      if (!registerTier.has(id)) {
        faults.push(`${id} is in the architecture's step 0 but not a precondition in the register`);
      }
    }
  }

  return faults;
}

export const ALWAYS = [
  'README — does the Status table still describe what is true, in both columns?',
  'PLAN.md — did anything move between Proven and Not proven?',
  'HANDOFF.md — did this work earn a trap, or make one stop being true?',
  'Assumptions — what does this change assume about a subject, a model or an environment, ' +
    'and has anything other than the one it was built against exercised that assumption? ' +
    'Registering coursera-rag found four harness bugs by being the second test stack, ' +
    'and none of the four was visible from the first.',
];

export function obligationsFor(changed: string[]): string[] {
  const derived = CONSEQUENCES.filter((rule) =>
    changed.some((file) => rule.touches.test(file)),
  ).map((rule) => rule.obligation);
  return [...derived, ...ALWAYS];
}
