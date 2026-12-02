/**
 * `ID-2` — a run declares which environments, which subjects and which tools it may use before it
 * starts, and the declaration is what the guards enforce.
 *
 * **What it prevents:** authority as an emergent property of whatever happened to be configured.
 * Least privilege cannot be checked against an intention nobody wrote down.
 *
 * **The gap, read out of the code on 2026-12-01.** A run's tool set is assembled at the call site
 * as `[...role.tools, ...browser.tools]`. The first half is declared in the role's own file; the
 * second is computed from the `BROWSER_ACCESS` lookup and the environment's policy. The union
 * handed to the SDK was therefore **stated nowhere in advance**, and nothing compared it with
 * anything. Environments and subjects were not declared at all — `policyFor(environment)`
 * restricts what a session may *do* somewhere, and nothing said whether a role may be there.
 *
 * **Both directions are faults.** A tool held but not declared is authority nobody asked for. A
 * tool declared but not granted means the declaration has quietly stopped describing the run,
 * which is how a declaration becomes decoration — and the register asks for a refusal either way.
 *
 * **Why the table lives here rather than in each role file.** A declaration derived from the thing
 * it checks is a tautology. `tools` already sits in the role definition and `BROWSER_ACCESS` in
 * another table; reading the declaration from those would compare the grant with itself. Stated
 * separately, the two can disagree, which is the only state worth detecting.
 *
 * **What this does not establish, stated because it would be easy to imply otherwise.** These
 * declarations pin *today's* authority. They are not an audit of whether today's authority is
 * least privilege: a role over-granted before this landed is over-granted after it, and this check
 * will defend that faithfully. What it stops is silent widening from here.
 *
 * **The `environments` values are a proposal, not a measurement.** Nothing in the repository
 * recorded which environments a role may run in, so there was nothing to read. The reasoning is
 * written against each entry and it needs the user's review: a coder edits code and runs suites,
 * so production is meaningless for it, while observing a production page's testability is ordinary
 * and valuable work. Anything here could be wrong in the direction of too narrow, which shows up
 * as a refused run rather than as a widened one.
 */

import type { Care } from './exploration-policy.js';

/** Which browser tools a role may hold, mirroring `BROWSER_ACCESS` without deriving from it. */
export type BrowserLevel = 'none' | 'observe' | 'full';

export interface DeclaredAuthority {
  role: string;
  /** Tools other than the browser's, which arrive from the policy and are covered by `browser`. */
  tools: readonly string[];
  browser: BrowserLevel;
  /**
   * Which care levels this role may run against — what a mistake may cost where it works.
   *
   * Care rather than the deployment slot, corrected 2026-12-02. Declaring slot names said
   * "may run against whatever `prod` points at", and for `countdown-timer` that was a public
   * practice site while for a real system it would be users' data. The question a role's
   * authority turns on is the cost, not the address.
   */
  care: readonly Care[];
  /**
   * `any-registered` is an explicit declaration rather than an absent one: the registry is then
   * the gate on what exists at all. A list narrows it further.
   */
  subjects: 'any-registered' | readonly string[];
}

export interface GrantedAuthority {
  /** Exactly what the runner is about to hand the SDK, browser tools included. */
  tools: readonly string[];
  /** The care level the subject declared for this run's target, or null when it has none. */
  care: Care | null;
  /** The subject under test, or null when the run has none. */
  subject: string | null;
}

/**
 * Each role's authority, declared.
 *
 * `tools` and `browser` restate what the role definitions and `BROWSER_ACCESS` grant today, on
 * purpose — see the note above on why a derived declaration checks nothing. `environments` is new
 * and is a proposal.
 */
export const AUTHORITY: Record<string, DeclaredAuthority> = {
  'unit-coder': {
    role: 'unit-coder',
    tools: ['Read', 'Grep', 'Glob', 'Edit', 'Write', 'Bash', 'Agent'],
    browser: 'none',
    // Edits code and runs a suite. There is nothing for it to do against production, and a
    // coder that could reach one is a coder that could edit against one.
    care: ['disposable', 'shared'],
    subjects: 'any-registered',
  },
  'integration-coder': {
    role: 'integration-coder',
    tools: ['Read', 'Grep', 'Glob', 'Edit', 'Write', 'Bash', 'Agent'],
    browser: 'none',
    care: ['disposable', 'shared'],
    subjects: 'any-registered',
  },
  'api-coder': {
    role: 'api-coder',
    tools: ['Read', 'Grep', 'Glob', 'Edit', 'Write', 'Bash', 'Agent'],
    browser: 'none',
    care: ['disposable', 'shared'],
    subjects: 'any-registered',
  },
  'e2e-coder': {
    role: 'e2e-coder',
    tools: ['Read', 'Grep', 'Glob', 'Edit', 'Write', 'Bash', 'Agent'],
    browser: 'full',
    // Writes specs and runs them against a browser. Against production it would be driving a
    // real system while editing the tests that judge it.
    care: ['disposable', 'shared'],
    subjects: 'any-registered',
  },
  'test-planner': {
    role: 'test-planner',
    tools: ['Read', 'Grep', 'Glob', 'Bash', 'Write'],
    browser: 'none',
    care: ['disposable', 'shared'],
    subjects: 'any-registered',
  },
  'testability-reviewer': {
    role: 'testability-reviewer',
    tools: ['Read', 'Grep', 'Glob', 'Bash'],
    browser: 'observe',
    // The one role production is defensible for: it observes and writes findings, and whether a
    // live page is addressable is a question about the live page.
    care: ['disposable', 'shared', 'real-system'],
    subjects: 'any-registered',
  },
  'exploratory-tester': {
    role: 'exploratory-tester',
    tools: ['Read', 'Grep', 'Glob', 'Bash', 'Write'],
    browser: 'full',
    // `policyFor('real-system')` exists precisely so a chartered session can explore a live system with
    // writes, form submission and destructive controls off.
    care: ['disposable', 'shared', 'real-system'],
    subjects: 'any-registered',
  },
  'failure-investigator': {
    role: 'failure-investigator',
    tools: ['Read', 'Grep', 'Glob', 'Bash'],
    browser: 'full',
    // Localises a failure the harness already recorded, which is a local artefact. Investigating
    // a production incident is a different task with different authority, not this one widened.
    care: ['disposable', 'shared'],
    subjects: 'any-registered',
  },
};

/** Roles with no declaration — the mechanical half, so a new role cannot skip declaring. */
export function rolesWithoutAuthority(
  roleNames: readonly string[],
  declared: Record<string, DeclaredAuthority>,
): string[] {
  return roleNames.filter((name) => declared[name] === undefined);
}

/**
 * Every disagreement between what a run declared and what it is about to be given.
 *
 * `browserTools` is passed in rather than computed: the browser set comes from the policy and the
 * snapshot mode, and a check that recomputed it would be agreeing with its own copy of the rule
 * instead of with the grant.
 */
export function authorityFaults(
  declared: DeclaredAuthority,
  granted: GrantedAuthority,
  browserTools: readonly string[],
): string[] {
  const faults: string[] = [];

  const permittedBrowser = declared.browser === 'none' ? [] : browserTools;
  const permitted = new Set([...declared.tools, ...permittedBrowser]);
  for (const tool of granted.tools) {
    if (!permitted.has(tool)) {
      faults.push(
        `${tool} is granted and ${declared.role} does not declare it` +
          (browserTools.includes(tool) && declared.browser === 'none'
            ? ' — it declares no browser at all'
            : ''),
      );
    }
  }

  const held = new Set(granted.tools);
  for (const tool of declared.tools) {
    if (!held.has(tool)) {
      faults.push(
        `${tool} is declared for ${declared.role} and not granted, so the declaration has stopped describing the run`,
      );
    }
  }

  if (granted.care !== null && !declared.care.includes(granted.care)) {
    faults.push(
      `${declared.role} is running against a ${granted.care} target and declares only ` +
        `${declared.care.join(', ')}`,
    );
  }

  if (
    granted.subject !== null &&
    declared.subjects !== 'any-registered' &&
    !declared.subjects.includes(granted.subject)
  ) {
    faults.push(
      `${declared.role} is running against ${granted.subject} and declares only ` +
        `${declared.subjects.join(', ')}`,
    );
  }

  return faults;
}
