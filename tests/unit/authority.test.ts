import { test, expect } from '@playwright/test';
import {
  AUTHORITY,
  authorityFaults,
  rolesWithoutAuthority,
  type DeclaredAuthority,
  type GrantedAuthority,
} from '../../src/qe/authority.js';
import { roles } from '../../src/agents/roles.js';

/**
 * `ID-2` — a run declares which environments, which subjects and which tools it may use before it
 * starts, and the declaration is what the guards enforce.
 *
 * **What it prevents:** authority being an emergent property of whatever happened to be
 * configured. Least privilege cannot be checked against an intention nobody wrote down.
 *
 * **The gap it closes here, read out of the code on 2026-12-01.** A run's tool set is assembled at
 * the call site as `[...role.tools, ...browser.tools]`. The first half is declared in the role's
 * own file; the second is computed from a `BROWSER_ACCESS` lookup and the environment's policy. So
 * **the union handed to the SDK is stated nowhere in advance**, and nothing compares it with
 * anything. Environments and subjects are not declared at all: `policyFor(environment)` restricts
 * what a session may *do* in an environment, and nothing says a role may not run there.
 *
 * **Both directions are faults, which is the part worth testing.** A tool held but not declared is
 * authority nobody asked for. A tool declared but not granted is a role that cannot do its job and
 * will fail somewhere less obvious — and it also means the declaration has quietly stopped
 * describing the run, which is how a declaration becomes decoration.
 *
 * **What this does not establish.** The declarations pin today's authority; they are not an audit
 * of whether today's authority is least privilege. A role over-granted before this landed is
 * over-granted after it, and the check will defend that faithfully. What it stops is silent
 * *widening* from here. Saying otherwise would be the overclaim this requirement is about.
 */

const declared = (over: Partial<DeclaredAuthority> = {}): DeclaredAuthority => ({
  role: 'example',
  tools: ['Read', 'Grep'],
  browser: 'none',
  environments: ['local'],
  subjects: 'any-registered',
  ...over,
});

const granted = (over: Partial<GrantedAuthority> = {}): GrantedAuthority => ({
  tools: ['Read', 'Grep'],
  environment: 'local',
  subject: null,
  ...over,
});

test.describe('a run whose grant matches its declaration', () => {
  test('should report no fault', () => {
    expect(authorityFaults(declared(), granted(), [])).toEqual([]);
  });

  test('should allow the browser tools a declared browser level covers', () => {
    expect(
      authorityFaults(
        declared({ browser: 'observe' }),
        granted({ tools: ['Read', 'Grep', 'browser_snapshot'] }),
        ['browser_snapshot'],
      ),
      'the browser set is computed from the policy, so the check must be told which tools that level covers rather than guessing',
    ).toEqual([]);
  });
});

test.describe('a tool held but not declared', () => {
  test('should be a fault, naming the tool', () => {
    const faults = authorityFaults(declared(), granted({ tools: ['Read', 'Grep', 'Bash'] }), []);
    expect(
      faults.join(' '),
      'authority nobody asked for is the emergent-privilege failure this requirement names',
    ).toContain('Bash');
    expect(faults).toHaveLength(1);
  });

  test('should be a fault when a browser tool arrives for a role declaring none', () => {
    expect(
      authorityFaults(
        declared({ browser: 'none' }),
        granted({ tools: ['Read', 'Grep', 'browser_click'] }),
        ['browser_click'],
      ).join(' '),
      'a role that declared no browser must not be handed one because a lookup table and a policy agreed between themselves',
    ).toContain('browser_click');
  });
});

test.describe('a tool declared but not granted', () => {
  test('should be a fault in that direction too', () => {
    const faults = authorityFaults(declared({ tools: ['Read', 'Grep', 'Write'] }), granted(), []);
    expect(
      faults.join(' '),
      'the register asks for a refusal in either direction: a declaration that has stopped describing the run is how it becomes decoration',
    ).toContain('Write');
    expect(faults).toHaveLength(1);
  });
});

test.describe('an environment or subject outside the declaration', () => {
  test('should refuse an environment the role did not declare', () => {
    expect(
      authorityFaults(
        declared({ environments: ['local', 'test'] }),
        granted({ environment: 'prod' }),
        [],
      ).join(' '),
      'policyFor restricts what a session may do in an environment; nothing said whether the role may be there at all',
    ).toContain('prod');
  });

  test('should refuse a subject outside an explicit subject list', () => {
    expect(
      authorityFaults(
        declared({ subjects: ['todo-fixture'] }),
        granted({ subject: 'some-production-app' }),
        [],
      ).join(' '),
    ).toContain('some-production-app');
  });

  test('should allow any registered subject when that is what was declared', () => {
    expect(
      authorityFaults(
        declared({ subjects: 'any-registered' }),
        granted({ subject: 'eprimer' }),
        [],
      ),
      'any-registered is an explicit declaration, not an absent one — the registry is then the gate',
    ).toEqual([]);
  });

  test('should pass when a run has no target at all', () => {
    expect(
      authorityFaults(declared(), granted({ environment: null, subject: null }), []),
      'a run with no subject reaches no environment, and inventing a fault there would make the check noise',
    ).toEqual([]);
  });
});

test.describe('the declaration table as it stands', () => {
  test('should declare authority for every role that exists', () => {
    expect(
      rolesWithoutAuthority(Object.keys(roles), AUTHORITY),
      'a role added without declaring its authority is exactly the emergent-privilege case, and nothing else would notice',
    ).toEqual([]);
  });

  test('should declare at least one environment for every role', () => {
    for (const entry of Object.values(AUTHORITY)) {
      expect(
        entry.environments.length,
        `${entry.role} declares no environment, which reads as "nowhere" and would refuse every run`,
      ).toBeGreaterThan(0);
    }
  });
});

test.describe('a role that declared no authority at all', () => {
  /**
   * The negative case, added after noticing its absence while writing the mutation for
   * `rolesWithoutAuthority`: every assertion above compares the real table against the real roles
   * and expects an empty answer, so a version of this function that always returned nothing would
   * have satisfied all of them. A completeness rule that can only say "nothing is missing" is not
   * a completeness rule.
   */
  test('should be named, so a new role cannot skip declaring', () => {
    expect(
      rolesWithoutAuthority(['unit-coder', 'a-role-nobody-declared'], AUTHORITY),
      'this is the emergent-privilege case arriving by the simplest route — someone adds a role and nothing asks what it may do',
    ).toEqual(['a-role-nobody-declared']);
  });
});
